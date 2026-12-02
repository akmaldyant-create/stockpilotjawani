"use client";

import { KeyRound, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function UserResetModal(props: {
  targetName: string;
  isSelf: boolean;
  passwordInput: string;
  onPasswordInputChange: (v: string) => void;
  revealedPassword: string | null;
  resetting: boolean;
  onSubmit: () => void;
  onCopy: () => void;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-20" onClick={props.onClose}>
      <div className="bg-card rounded-xl shadow-xl w-full max-w-sm p-5" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-base font-bold mb-1 flex items-center gap-1.5"><KeyRound className="h-4 w-4" />Reset Password</h3>
        <p className="text-[12px] text-muted-foreground mb-3">
          Password baru untuk <span className="font-medium text-foreground">{props.targetName}</span>.
          Kosongkan untuk membuat password acak yang kuat.
        </p>
        {props.isSelf && (
          <p className="text-[12px] rounded-md bg-warning-muted text-warning border border-warning-border px-3 py-2 mb-3">
            Ini akun kamu. Setelah reset, masuk lagi dengan password baru.
          </p>
        )}
        {props.revealedPassword ? (
          <div className="space-y-3">
            <p className="text-[12px] text-muted-foreground">Password ini hanya ditampilkan sekali. Salin dan simpan sekarang.</p>
            <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2">
              <span className="font-mono text-sm break-all flex-1">{props.revealedPassword}</span>
              <button type="button" onClick={props.onCopy} className="text-muted-foreground hover:text-primary shrink-0" title="Salin">
                <Copy className="h-4 w-4" />
              </button>
            </div>
            <Button type="button" className="w-full" onClick={props.onClose}>Tutup</Button>
          </div>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); props.onSubmit(); }} className="space-y-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Password baru (opsional)</Label>
              <Input
                type="text"
                value={props.passwordInput}
                onChange={(e) => props.onPasswordInputChange(e.target.value)}
                placeholder="min. 8 karakter, atau kosongkan"
                autoComplete="off"
                autoFocus
                className="h-9 font-mono"
              />
            </div>
            <div className="flex gap-2">
              <Button type="submit" disabled={props.resetting} className="flex-1">
                {props.resetting ? "Mereset..." : "Reset Password"}
              </Button>
              <Button type="button" variant="outline" onClick={props.onClose}>Batal</Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
