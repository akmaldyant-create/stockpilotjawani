"use client";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { buttonVariants } from "@/components/ui/button";
import type { ConfirmDialogState } from "./bucket-table-row";

export function BucketConfirmDialog({
  confirmState,
  onClose,
  onConfirmExclude,
  onConfirmFixGudang,
  onConfirmReconcile,
}: {
  confirmState: ConfirmDialogState;
  onClose: () => void;
  onConfirmExclude: (scalevOrderId: string, orderId: string) => void;
  onConfirmFixGudang: (scalevOrderId: string, warehouseName: string) => void;
  onConfirmReconcile: (scalevOrderId: string, orderId: string, action: "mark_sent" | "release_failed") => void;
}) {
  const isDestructive = confirmState?.kind === "exclude" || confirmState?.kind === "reconcile_failed";
  const title =
    confirmState?.kind === "exclude"
      ? `Keluarkan order ${confirmState.orderId}?`
      : confirmState?.kind === "fix_gudang"
        ? `Pindah order ${confirmState.orderId} ke ${confirmState.warehouseName}?`
        : confirmState?.kind === "reconcile_sent"
          ? `Tandai order ${confirmState.orderId} sudah terkirim?`
          : confirmState?.kind === "reconcile_failed"
            ? `Lepas alokasi stok order ${confirmState.orderId}?`
            : "";
  const description =
    confirmState?.kind === "exclude"
      ? "Slot stoknya langsung diberikan ke prioritas berikutnya. Order masih dapat dinilai ulang pada tarikan berikutnya."
      : confirmState?.kind === "fix_gudang"
        ? "Setelah gudang dipindahkan, seluruh gerbang pemeriksaan akan dijalankan ulang secara otomatis."
        : confirmState?.kind === "reconcile_sent"
          ? "Order akan dipindahkan ke riwayat Terkirim setelah Anda memastikan paketnya sudah tercatat di Mengantar dan Scalev."
          : "Order dipindahkan ke Gagal Kirim dan alokasi stoknya dilepas agar bisa dipakai order lain.";
  const actionLabel =
    confirmState?.kind === "exclude"
      ? "Ya, Keluarkan"
      : confirmState?.kind === "fix_gudang"
        ? "Ya, Pindahkan"
        : confirmState?.kind === "reconcile_sent"
          ? "Ya, Tandai Terkirim"
          : "Ya, Lepas Stok";

  return (
    <AlertDialog open={confirmState !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Batal</AlertDialogCancel>
          <AlertDialogAction
            className={isDestructive ? buttonVariants({ variant: "destructive" }) : undefined}
            onClick={() => {
              const current = confirmState;
              onClose();
              if (!current) return;
              if (current.kind === "exclude") onConfirmExclude(current.scalevOrderId, current.orderId);
              else if (current.kind === "fix_gudang") onConfirmFixGudang(current.scalevOrderId, current.warehouseName);
              else if (current.kind === "reconcile_sent") onConfirmReconcile(current.scalevOrderId, current.orderId, "mark_sent");
              else onConfirmReconcile(current.scalevOrderId, current.orderId, "release_failed");
            }}
          >
            {actionLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
