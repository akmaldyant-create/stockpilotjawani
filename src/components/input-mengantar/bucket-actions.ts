import { toast } from "sonner";
import { TAB_META, type Bucket, type Row } from "./types";

function labelForBucket(value: string): string {
  return value in TAB_META ? TAB_META[value as Bucket].label : value;
}

export async function runExcludeOrder(scalevOrderId: string, orderId: string): Promise<boolean> {
  try {
    const res = await fetch("/api/input-mengantar/exclude", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scalevOrderId }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error ?? "Gagal");
    const replacements = Array.isArray(json.promoted) ? json.promoted : [];
    const replacementText =
      replacements.length > 0
        ? ` ${replacements.map((item: { orderId: string; bucket: string }) => `${item.orderId} menggantikan → ${labelForBucket(item.bucket)}`).join(", ")}.`
        : " Belum ada order pengganti yang seluruh SKU-nya muat.";
    toast.success(`Order ${orderId} dikeluarkan dari siklus.${replacementText}`);
    return true;
  } catch (e) {
    toast.error(e instanceof Error ? e.message : "Gagal menghapus order");
    return false;
  }
}

export async function runRestoreOrder(scalevOrderId: string, orderId: string): Promise<boolean> {
  try {
    const res = await fetch("/api/input-mengantar/restore", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scalevOrderId }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error ?? "Gagal");
    toast.success(`Order ${orderId} dikembalikan ke ${labelForBucket(json.bucket)}`);
    return true;
  } catch (e) {
    toast.error(e instanceof Error ? e.message : "Gagal mengembalikan order");
    return false;
  }
}

export async function runFixGudangOrder(scalevOrderId: string, warehouseName: string): Promise<boolean> {
  try {
    const res = await fetch("/api/input-mengantar/fix-gudang", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scalevOrderId, warehouseName }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error ?? "Gagal");
    toast.success(`Gudang diubah ke ${json.origin} → ${labelForBucket(json.bucket)}`);
    return true;
  } catch (e) {
    toast.error(e instanceof Error ? e.message : "Gagal memindahkan gudang");
    return false;
  }
}

export async function runBulkKodepos(
  targetRows: Row[],
  edits: Record<string, string>,
): Promise<boolean> {
  if (targetRows.length === 0) {
    toast.error("Pilih minimal satu order");
    return false;
  }
  const editsToSave = targetRows.map((row) => ({
    scalevOrderId: row.scalevOrderId,
    postalCode: (edits[row.scalevOrderId] ?? row.suggestedKodepos ?? row.kodeposCandidates[0]?.kodepos ?? "").trim(),
  }));
  const invalidCount = editsToSave.filter((item) => !/^\d{5}$/.test(item.postalCode)).length;
  if (invalidCount > 0) {
    toast.error(`${invalidCount} order belum memiliki kodepos 5 digit`);
    return false;
  }
  try {
    const res = await fetch("/api/input-mengantar/fix-kodepos/bulk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ edits: editsToSave }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error ?? "Gagal");
    toast.success(`${json.moved?.length ?? 0} order lanjut, ${json.invalid?.length ?? 0} kodepos masih perlu diperbaiki`);
    return true;
  } catch (error) {
    toast.error(error instanceof Error ? error.message : "Gagal menyimpan kodepos");
    return false;
  }
}

export async function runBulkNotes(targetRows: Row[]): Promise<boolean> {
  if (targetRows.length === 0) {
    toast.error("Pilih minimal satu order");
    return false;
  }
  try {
    const res = await fetch("/api/input-mengantar/move/bulk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scalevOrderIds: targetRows.map((row) => row.scalevOrderId) }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error ?? "Gagal");
    toast.success(`${json.moved?.length ?? 0} order sudah dicek → Siap Input`);
    if ((json.diverted?.length ?? 0) > 0) toast.warning(`${json.diverted.length} order kembali ke Kodepos Bermasalah`);
    if ((json.blockedAssignee?.length ?? 0) > 0) toast.warning(`${json.blockedAssignee.length} order masih menunggu mapping CS Mengantar`);
    return true;
  } catch (error) {
    toast.error(error instanceof Error ? error.message : "Gagal menandai notes");
    return false;
  }
}

export async function runReconcileUncertain(
  scalevOrderId: string,
  orderId: string,
  action: "mark_sent" | "release_failed",
): Promise<boolean> {
  try {
    const res = await fetch("/api/input-mengantar/reconcile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scalevOrderId, action }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error ?? "Gagal");
    if (action === "mark_sent") {
      toast.success(`Order ${orderId} ditandai Terkirim`);
    } else {
      const promotedCount = Array.isArray(json.promoted) ? json.promoted.length : 0;
      const suffix = promotedCount > 0 ? ` ${promotedCount} order menunggu stok ikut terisi.` : "";
      toast.success(`Alokasi stok order ${orderId} dilepas → Gagal Kirim.${suffix}`);
    }
    return true;
  } catch (error) {
    toast.error(error instanceof Error ? error.message : "Gagal merekonsiliasi order");
    return false;
  }
}
