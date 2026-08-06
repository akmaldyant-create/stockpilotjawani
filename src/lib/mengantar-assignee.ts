export type MengantarAssignee = {
  _id: string;
  name?: string | null;
  email?: string | null;
};

export type ScalevHandlerIdentity = {
  id?: string | number | null;
  fullname?: string | null;
  email?: string | null;
  phone?: string | null;
};

export type StoredAssigneeMapping = {
  scalevHandlerId: string;
  mengantarAssigneeId: string;
};

export type MengantarAssigneeResolution = {
  assigneeId: string | null;
  issue: string | null;
};

function handlerLabel(handler: ScalevHandlerIdentity | null | undefined): string {
  return handler?.fullname?.trim() || handler?.email?.trim() || String(handler?.id ?? "").trim() || "handler Scalev";
}

/** Normalisasi nama hanya untuk SARAN awal di UI, bukan identitas mapping order. */
export function normalizeHandlerName(value: unknown): string {
  return String(value ?? "")
    .toLocaleLowerCase("id-ID")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/^cs\s+/, "");
}

/** Beri saran hanya jika nama eksak-normal memiliki tepat satu kandidat yang belum dipakai. */
export function suggestMengantarAssigneeId(
  scalevHandlerName: string | null | undefined,
  assignees: MengantarAssignee[],
  unavailableAssigneeIds: ReadonlySet<string> = new Set(),
): string | null {
  const target = normalizeHandlerName(scalevHandlerName);
  if (!target) return null;
  const matches = assignees.filter(
    (assignee) =>
      assignee._id?.trim() &&
      !unavailableAssigneeIds.has(assignee._id.trim()) &&
      normalizeHandlerName(assignee.name) === target,
  );
  return matches.length === 1 ? matches[0]._id.trim() : null;
}

/**
 * Resolve handler Scalev melalui mapping ID permanen, lalu pastikan `_id` tujuan masih
 * tersedia di Mengantar. Nama/email tidak pernah menjadi kunci saat memproses order.
 */
export function resolveMengantarAssignee(
  handler: ScalevHandlerIdentity | null | undefined,
  mappings: StoredAssigneeMapping[],
  assignees: MengantarAssignee[],
): MengantarAssigneeResolution {
  if (!handler) {
    return { assigneeId: null, issue: "Order belum memiliki handler/CS di Scalev." };
  }

  const handlerId = String(handler.id ?? "").trim();
  if (!handlerId) {
    return {
      assigneeId: null,
      issue: `ID ${handlerLabel(handler)} kosong di Scalev; CS tidak dapat dipetakan ke Mengantar.`,
    };
  }

  const mapped = mappings.filter((mapping) => mapping.scalevHandlerId.trim() === handlerId);
  if (mapped.length === 0) {
    return {
      assigneeId: null,
      issue: `CS ${handlerLabel(handler)} belum dipetakan ke user Mengantar. Buka Mapping Handler.`,
    };
  }
  if (mapped.length > 1) {
    return {
      assigneeId: null,
      issue: `CS ${handlerLabel(handler)} memiliki mapping ganda; penugasan tidak dapat dipilih dengan aman.`,
    };
  }

  const assigneeId = mapped[0].mengantarAssigneeId.trim();
  const targets = assignees.filter((assignee) => assignee._id?.trim() === assigneeId);
  if (targets.length !== 1) {
    return {
      assigneeId: null,
      issue: `Mapping CS ${handlerLabel(handler)} mengarah ke user Mengantar yang sudah tidak tersedia. Perbarui Mapping Handler.`,
    };
  }

  return { assigneeId, issue: null };
}

/** Bentuk ulang alasan blokir dari data staging untuk semua jalur perbaikan/reprioritas. */
export function getStoredAssigneeIssue(row: {
  scalevHandlerId?: string | null;
  scalevHandlerName?: string | null;
  scalevHandlerEmail?: string | null;
  mengantarAssigneeId?: string | null;
}, validation?: {
  mappingByScalevHandlerId?: ReadonlyMap<string, string>;
  activeAssigneeIds?: ReadonlySet<string>;
}): string | null {
  const name = row.scalevHandlerName?.trim();
  const email = row.scalevHandlerEmail?.trim();
  const label = name || email || "handler Scalev";
  const handlerId = row.scalevHandlerId?.trim();
  const storedAssigneeId = row.mengantarAssigneeId?.trim();

  if (!name && !email && !handlerId) return "Order belum memiliki handler/CS di Scalev.";
  if (validation?.mappingByScalevHandlerId) {
    if (!handlerId) return `ID ${label} kosong di Scalev; CS tidak dapat dipetakan ke Mengantar.`;
    const expectedAssigneeId = validation.mappingByScalevHandlerId.get(handlerId)?.trim();
    if (!expectedAssigneeId) return `CS ${label} belum dipetakan ke user Mengantar. Buka Mapping Handler.`;
    if (storedAssigneeId !== expectedAssigneeId) {
      return `Mapping CS ${label} belum diterapkan ke order ini. Simpan ulang Mapping Handler atau tarik ulang order.`;
    }
  }
  if (!storedAssigneeId) return `CS ${label} belum dipetakan ke user Mengantar. Buka Mapping Handler.`;
  if (validation?.activeAssigneeIds && !validation.activeAssigneeIds.has(storedAssigneeId)) {
    return `Mapping CS ${label} mengarah ke user Mengantar yang sudah tidak tersedia. Perbarui Mapping Handler.`;
  }
  return null;
}
