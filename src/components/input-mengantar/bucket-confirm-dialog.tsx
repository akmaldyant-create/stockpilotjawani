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
}: {
  confirmState: ConfirmDialogState;
  onClose: () => void;
  onConfirmExclude: (scalevOrderId: string, orderId: string) => void;
  onConfirmFixGudang: (scalevOrderId: string, warehouseName: string) => void;
}) {
  return (
    <AlertDialog open={confirmState !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {confirmState?.kind === "exclude"
              ? `Keluarkan order ${confirmState.orderId}?`
              : `Pindah order ${confirmState?.orderId ?? ""} ke ${confirmState?.kind === "fix_gudang" ? confirmState.warehouseName : ""}?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {confirmState?.kind === "exclude"
              ? "Slot stoknya langsung diberikan ke prioritas berikutnya. Order masih dapat dinilai ulang pada tarikan berikutnya."
              : "Setelah gudang dipindahkan, seluruh gerbang pemeriksaan akan dijalankan ulang secara otomatis."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Batal</AlertDialogCancel>
          <AlertDialogAction
            className={confirmState?.kind === "exclude" ? buttonVariants({ variant: "destructive" }) : undefined}
            onClick={() => {
              const current = confirmState;
              onClose();
              if (!current) return;
              if (current.kind === "exclude") onConfirmExclude(current.scalevOrderId, current.orderId);
              else onConfirmFixGudang(current.scalevOrderId, current.warehouseName);
            }}
          >
            {confirmState?.kind === "exclude" ? "Ya, Keluarkan" : "Ya, Pindahkan"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
