"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet, SheetContent, SheetHeader, SheetTitle, SheetFooter,
} from "@/components/ui/sheet";
import { defaultPageFeatures, FEATURES } from "@/lib/features";
import { displayRoleLabel, isWarehouseScopedRole, userFeatureMode } from "@/lib/roles";

export interface RoleOption {
  key: string;
  label: string;
  active: boolean;
  warehouseScoped: boolean;
  assignableFromHq?: boolean;
}

export function UserFormSheet(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editing: { id: string } | null;
  editingSsoInternal: boolean;
  isSelf: boolean;
  name: string;
  onNameChange: (v: string) => void;
  email: string;
  onEmailChange: (v: string) => void;
  password: string;
  onPasswordChange: (v: string) => void;
  role: string;
  onRoleChange: (v: string) => void;
  formRoleChoices: RoleOption[];
  selectedRole: RoleOption | undefined;
  warehouseId: string;
  onWarehouseIdChange: (v: string) => void;
  warehouses: { id: string; name: string }[];
  features: Set<string>;
  onResetFeatures: (next: Set<string>) => void;
  onToggleFeature: (key: string) => void;
  isActive: boolean;
  onIsActiveChange: (v: boolean) => void;
  saving: boolean;
  onSave: () => void;
}) {
  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-md overflow-y-auto">
        <SheetHeader>
          <SheetTitle>{props.editing ? "Edit Pengguna" : "Tambah Pengguna"}</SheetTitle>
        </SheetHeader>

        <div className="space-y-4 px-4 py-2">
          {props.editingSsoInternal && (
            <p className="text-[12px] text-muted-foreground rounded-md bg-muted/50 px-3 py-2">
              Nama, email, peran, dan status akun internal diatur di Bosbot HQ. Di sini hanya penugasan gudang yang dapat diubah.
            </p>
          )}
          <div className="space-y-1.5">
            <Label className="text-xs">Nama</Label>
            <Input value={props.name} disabled={props.editingSsoInternal} onChange={(e) => props.onNameChange(e.target.value)} className="h-9" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Email</Label>
            <Input type="email" value={props.email} disabled={props.editingSsoInternal} onChange={(e) => props.onEmailChange(e.target.value)} className="h-9" />
          </div>
          {props.editing ? (
            !props.editingSsoInternal && (
              <p className="text-[12px] text-muted-foreground rounded-md bg-muted/50 px-3 py-2">
                Untuk mengganti password, pakai tombol Reset Password di daftar pengguna. Password baru hanya ditampilkan sekali.
              </p>
            )
          ) : (
            <div className="space-y-1.5">
              <Label className="text-xs">Password</Label>
              <Input type="password" value={props.password} onChange={(e) => props.onPasswordChange(e.target.value)} className="h-9"
                placeholder="min. 8 karakter" autoComplete="new-password" />
            </div>
          )}
          <div className="space-y-1.5">
            <Label className="text-xs">Role</Label>
            <select value={props.role} disabled={props.editingSsoInternal} onChange={(e) => props.onRoleChange(e.target.value)}
              className="w-full h-9 rounded-md border border-border bg-background px-2 text-sm disabled:opacity-60">
              {props.formRoleChoices.map((item) => (
                <option key={item.key} value={item.key}>{item.label || displayRoleLabel(item.key)}</option>
              ))}
            </select>
          </div>
          {(props.selectedRole ? props.selectedRole.warehouseScoped : isWarehouseScopedRole(props.role)) && (
            <div className="space-y-1.5">
              <Label className="text-xs">Gudang</Label>
              <select value={props.warehouseId} onChange={(e) => props.onWarehouseIdChange(e.target.value)}
                className="w-full h-9 rounded-md border border-border bg-background px-2 text-sm">
                <option value="">— pilih gudang —</option>
                {props.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </div>
          )}

          {props.editingSsoInternal ? (
            <p className="text-[12px] text-muted-foreground rounded-md bg-muted/50 px-3 py-2">Hak akses halaman akun internal mengikuti peran yang ditetapkan di Bosbot HQ.</p>
          ) : userFeatureMode(props.role) === "full" ? (
            <p className="text-[12px] text-muted-foreground rounded-md bg-muted/50 px-3 py-2">Super Admin punya akses penuh ke semua fitur.</p>
          ) : userFeatureMode(props.role) === "locked" ? (
            <p className="text-[12px] text-muted-foreground rounded-md bg-muted/50 px-3 py-2">Viewer Stok hanya dapat melihat stok seluruh gudang. Akses ini tidak dapat diperluas.</p>
          ) : userFeatureMode(props.role) === "editable" ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs">Fitur yang bisa diakses</Label>
                <button type="button" className="text-[11px] text-primary hover:underline"
                  onClick={() => props.onResetFeatures(new Set(defaultPageFeatures(props.role)))}>
                  Reset ke default role
                </button>
              </div>
              <p className="text-[11px] text-muted-foreground">Default mengikuti role; centang/uncentang untuk override.</p>
              <div className="grid grid-cols-1 gap-1 rounded-md border border-border/60 p-2 max-h-64 overflow-y-auto">
                {FEATURES.map((f) => (
                  <label key={f.key} className="flex items-center gap-2 text-sm px-1 py-1 rounded hover:bg-muted/50 cursor-pointer">
                    <input type="checkbox" checked={props.features.has(f.key)} onChange={() => props.onToggleFeature(f.key)} className="h-3.5 w-3.5" />
                    {f.label}
                  </label>
                ))}
              </div>
            </div>
          ) : null}

          {props.editing && (
            <label className={`flex items-center gap-2 text-sm ${props.isSelf || props.editingSsoInternal ? "opacity-50" : "cursor-pointer"}`}>
              <input type="checkbox" checked={props.isActive} disabled={props.isSelf || props.editingSsoInternal}
                onChange={(e) => props.onIsActiveChange(e.target.checked)} className="h-3.5 w-3.5" />
              Akun aktif {props.isSelf && <span className="text-[10px] text-muted-foreground">(tidak bisa nonaktifkan diri sendiri)</span>}
            </label>
          )}
        </div>

        <SheetFooter>
          <Button onClick={props.onSave} disabled={props.saving}>{props.saving ? "Menyimpan..." : props.editing ? "Simpan" : "Buat Pengguna"}</Button>
          <Button variant="outline" onClick={() => props.onOpenChange(false)}>Batal</Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
