"use client";

import { useState } from "react";
import { useSession } from "next-auth/react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { canResetData } from "@/lib/roles";

export function ResetSalesAction() {
  const { data: session } = useSession();
  const isOwner = canResetData(session?.user);
  const [open, setOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [phrase, setPhrase] = useState("");

  if (!isOwner) return null;

  async function submitReset() {
    if (phrase.trim() !== "HAPUS") {
      toast.error("Ketik HAPUS untuk konfirmasi");
      return;
    }
    setResetting(true);
    try {
      const res = await fetch("/api/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "sales", confirm: "HAPUS" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      toast.success(data.message);
      setOpen(false);
      setPhrase("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Reset gagal");
    }
    setResetting(false);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setPhrase("");
          setOpen(true);
        }}
        disabled={resetting}
        className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:bg-danger-muted/60 hover:text-danger transition-colors"
      >
        <Trash2 className="h-3.5 w-3.5" />
        {resetting ? "Mereset..." : "Reset data sales"}
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => !resetting && setOpen(false)}
        >
          <div
            className="bg-card rounded-2xl border border-border shadow-xl w-full max-w-sm p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-semibold mb-1">Reset data sales</h3>
            <p className="text-[12px] text-muted-foreground mb-3">
              Tindakan ini menghapus semua data sales dan tidak bisa dibatalkan. Ketik HAPUS untuk melanjutkan.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitReset();
              }}
              className="space-y-3"
            >
              <Input
                value={phrase}
                onChange={(e) => setPhrase(e.target.value)}
                placeholder="HAPUS"
                autoComplete="off"
                autoFocus
                className="h-9 font-mono"
              />
              <div className="flex gap-2">
                <Button
                  type="submit"
                  variant="destructive"
                  disabled={resetting || phrase.trim() !== "HAPUS"}
                  className="flex-1"
                >
                  {resetting ? "Mereset..." : "Hapus data"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setOpen(false)}
                  disabled={resetting}
                >
                  Batal
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
