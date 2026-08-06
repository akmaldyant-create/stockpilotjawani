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

export type MengantarAssigneeResolution = {
  assigneeId: string | null;
  issue: string | null;
};

function normalizeEmail(value: unknown): string {
  return String(value ?? "").trim().toLocaleLowerCase("id-ID");
}

function handlerLabel(handler: ScalevHandlerIdentity | null | undefined): string {
  return handler?.fullname?.trim() || handler?.email?.trim() || "handler Scalev";
}

/**
 * Cocokkan handler Scalev ke user Mengantar memakai email eksak. ID kedua sistem tidak
 * saling berhubungan dan nama bisa sama/berubah, jadi keduanya tidak aman untuk mapping.
 */
export function resolveMengantarAssignee(
  handler: ScalevHandlerIdentity | null | undefined,
  assignees: MengantarAssignee[],
): MengantarAssigneeResolution {
  if (!handler) {
    return { assigneeId: null, issue: "Order belum memiliki handler/CS di Scalev." };
  }

  const email = normalizeEmail(handler.email);
  if (!email) {
    return {
      assigneeId: null,
      issue: `Email ${handlerLabel(handler)} kosong di Scalev; CS tidak dapat dipetakan ke Mengantar.`,
    };
  }

  const matches = assignees.filter((assignee) => normalizeEmail(assignee.email) === email && assignee._id?.trim());
  if (matches.length === 0) {
    return {
      assigneeId: null,
      issue: `CS ${handlerLabel(handler)} (${handler.email?.trim()}) belum ditemukan di Mengantar. Samakan email user Scalev dan Mengantar.`,
    };
  }
  if (matches.length > 1) {
    return {
      assigneeId: null,
      issue: `Email CS ${handler.email?.trim()} terduplikasi di Mengantar; penugasan tidak dapat dipilih dengan aman.`,
    };
  }

  return { assigneeId: matches[0]._id, issue: null };
}

/** Bentuk ulang alasan blokir dari data staging untuk semua jalur perbaikan/reprioritas. */
export function getStoredAssigneeIssue(row: {
  scalevHandlerName?: string | null;
  scalevHandlerEmail?: string | null;
  mengantarAssigneeId?: string | null;
}): string | null {
  if (row.mengantarAssigneeId?.trim()) return null;
  const name = row.scalevHandlerName?.trim();
  const email = row.scalevHandlerEmail?.trim();
  if (!name && !email) return "Order belum memiliki handler/CS di Scalev.";
  if (!email) return `Email ${name || "handler Scalev"} kosong di Scalev; CS tidak dapat dipetakan ke Mengantar.`;
  return `CS ${name || email} (${email}) belum dipetakan ke user Mengantar. Tarik ulang order setelah email user disamakan.`;
}
