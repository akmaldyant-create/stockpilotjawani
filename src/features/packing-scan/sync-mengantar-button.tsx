"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Loader2, RefreshCw } from "lucide-react";

export function SyncMengantarButton({
  syncing,
  onConfirm,
}: {
  syncing: boolean;
  onConfirm: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (next && syncing) return;
        setOpen(next);
      }}
    >
      <AlertDialogTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 px-2.5 text-[11px] aria-disabled:opacity-60"
            aria-disabled={syncing || undefined}
            aria-busy={syncing || undefined}
          />
        }
      >
        {syncing ? (
          <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        ) : (
          <RefreshCw className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
        )}
        {syncing ? "Memproses…" : "Sinkron"}
      </AlertDialogTrigger>
      <AlertDialogContent initialFocus={() => cancelRef.current}>
        <AlertDialogHeader>
          <AlertDialogTitle>Sinkron dari Mengantar?</AlertDialogTitle>
          <AlertDialogDescription>
            Data pending pickup 30 hari terakhir diambil dari Mengantar. Resi yang tidak ada di Mengantar dihapus dari antrian.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel ref={cancelRef}>Batal</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>Sinkron sekarang</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
