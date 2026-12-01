"use client";

import { useState, useEffect, useCallback } from "react";
import { useSession } from "next-auth/react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Sheet, SheetContent, SheetHeader, SheetTitle, SheetFooter,
} from "@/components/ui/sheet";
import { Users as UsersIcon, Plus, ShieldAlert, KeyRound, Copy } from "lucide-react";
import { toast } from "sonner";
import { defaultPageFeatures, FEATURES } from "@/lib/features";
import {
  ALL_USER_ROLES,
  NEW_USER_ROLE,
  ROLE_LABEL,
  displayRoleLabel,
  isSuperAdmin,
  isWarehouseScopedRole,
  userFeatureMode,
  type AppUserRole,
} from "@/lib/roles";
import { userFormSaveFields } from "@/lib/user-admin-patch";

type Role = AppUserRole;

interface UserRow {
  id: string;
  name: string;
  email: string;
  role: Role;
  roleKey?: string | null;
  warehouseId: string | null;
  warehouse: { id: string; name: string } | null;
  isActive: boolean;
  allowedFeatures: string[];
}
interface Wh { id: string; name: string }
interface RoleOption { key: string; label: string; active: boolean; warehouseScoped: boolean }

const ROLE_BADGE: Record<Role, string> = {
  OWNER: "bg-foreground text-background",
  OPS_ADMIN: "bg-primary/10 text-primary border-primary/20",
  WAREHOUSE_STAFF: "bg-info-muted text-info border-info-border",
  PACKER: "bg-info-muted text-info border-info-border",
  INPUT_STAFF: "bg-violet-muted text-violet border-violet-border",
  HEAD_ADVERTISER: "bg-violet-muted text-violet border-violet-border",
  FINANCE: "bg-success-muted text-success border-success-border",
  STOCK_VIEWER: "bg-muted text-muted-foreground border-border",
};

export default function UsersPage() {
  const { data: session } = useSession();
  const meId = session?.user?.id;
  const isOwner = isSuperAdmin(session?.user);

  const [users, setUsers] = useState<UserRow[]>([]);
  const [warehouses, setWarehouses] = useState<Wh[]>([]);
  const [loading, setLoading] = useState(true);

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<UserRow | null>(null);
  const [saving, setSaving] = useState(false);

  // form state
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<string>(NEW_USER_ROLE);
  const [roleOptions, setRoleOptions] = useState<RoleOption[]>([]);
  const [warehouseId, setWarehouseId] = useState("");
  const [features, setFeatures] = useState<Set<string>>(new Set());
  const [isActive, setIsActive] = useState(true);

  const [resetTarget, setResetTarget] = useState<UserRow | null>(null);
  const [resetPasswordInput, setResetPasswordInput] = useState("");
  const [resettingPassword, setResettingPassword] = useState(false);
  const [revealedPassword, setRevealedPassword] = useState<string | null>(null);

  const fetchUsers = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch("/api/users");
      if (!r.ok) throw new Error();
      setUsers(await r.json());
    } catch {
      toast.error("Gagal memuat daftar user");
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchUsers();
    fetch("/api/warehouses").then((r) => (r.ok ? r.json() : [])).then(setWarehouses).catch(() => {});
    fetch("/api/roles").then((r) => (r.ok ? r.json() : null)).then((rows) => {
      if (Array.isArray(rows)) setRoleOptions(rows);
    }).catch(() => {});
  }, [fetchUsers]);

  function openCreate() {
    setEditing(null);
    setName(""); setEmail(""); setPassword("");
    setRole(NEW_USER_ROLE); setWarehouseId("");
    setFeatures(new Set(defaultPageFeatures(NEW_USER_ROLE)));
    setIsActive(true);
    setOpen(true);
  }
  function openEdit(u: UserRow) {
    setEditing(u);
    setName(u.name); setEmail(u.email); setPassword("");
    const key = u.roleKey?.trim() || u.role;
    setRole(key); setWarehouseId(u.warehouseId ?? "");
    setFeatures(new Set(u.allowedFeatures.length > 0 ? u.allowedFeatures : defaultPageFeatures(u.role)));
    setIsActive(u.isActive);
    setOpen(true);
  }
  function changeRole(next: string) {
    setRole(next);
    const option = roleOptions.find((item) => item.key === next);
    const scoped = option ? option.warehouseScoped : isWarehouseScopedRole(next);
    if (!scoped) setWarehouseId("");
    if (userFeatureMode(next) === "editable") setFeatures(new Set(defaultPageFeatures(next)));
  }

  const roleChoices = (roleOptions.length > 0 ? roleOptions : ALL_USER_ROLES.map((key) => ({
    key,
    label: ROLE_LABEL[key],
    active: true,
    warehouseScoped: isWarehouseScopedRole(key),
  }))).filter((item) => item.active || item.key === role);
  const selectedRole = roleChoices.find((item) => item.key === role);
  function toggleFeature(k: string) {
    setFeatures((prev) => {
      const n = new Set(prev);
      if (n.has(k)) n.delete(k); else n.add(k);
      return n;
    });
  }

  function openReset(u: UserRow) {
    setResetTarget(u);
    setResetPasswordInput("");
    setRevealedPassword(null);
  }
  function closeReset() {
    setResetTarget(null);
    setResetPasswordInput("");
    setRevealedPassword(null);
  }

  async function submitReset() {
    if (!resetTarget) return;
    if (resetPasswordInput && resetPasswordInput.length < 8) {
      toast.error("Password minimal 8 karakter");
      return;
    }
    setResettingPassword(true);
    try {
      const res = await fetch(`/api/users/${resetTarget.id}/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(resetPasswordInput ? { password: resetPasswordInput } : {}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || "Gagal reset password");
      if (typeof data.password !== "string" || !data.password) throw new Error("Password baru tidak diterima");
      setRevealedPassword(data.password);
      setResetPasswordInput("");
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : "Gagal reset password");
    }
    setResettingPassword(false);
  }

  async function copyRevealedPassword() {
    if (!revealedPassword) return;
    try {
      await navigator.clipboard.writeText(revealedPassword);
      toast.success("Password disalin");
    } catch {
      toast.error("Gagal menyalin");
    }
  }

  async function save() {
    if (!name.trim() || !email.trim()) { toast.error("Nama & email wajib diisi"); return; }
    if (!editing && password.length < 8) { toast.error("Password minimal 8 karakter"); return; }
    if (editing && password && password.length < 8) { toast.error("Password minimal 8 karakter"); return; }
    const needsWarehouse = selectedRole ? selectedRole.warehouseScoped : isWarehouseScopedRole(role);
    if (needsWarehouse && !warehouseId) { toast.error("Peran yang terikat gudang wajib pilih gudang"); return; }

    setSaving(true);
    try {
      const fields = userFormSaveFields({
        editing: editing ? { role: editing.role, roleKey: editing.roleKey } : null,
        role,
        features: Array.from(features),
      });
      const payload: Record<string, unknown> = {
        name: name.trim(),
        email: email.trim(),
        warehouseId: warehouseId || null,
        allowedFeatures: fields.allowedFeatures,
        isActive,
      };
      if (fields.role) payload.role = fields.role;
      if (password) payload.password = password;

      const res = editing
        ? await fetch(`/api/users/${editing.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })
        : await fetch("/api/users", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error);
      toast.success(editing ? "User diperbarui" : "User dibuat");
      setOpen(false);
      fetchUsers();
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : "Gagal menyimpan");
    }
    setSaving(false);
  }

  if (session && !isOwner) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 py-20 text-center text-muted-foreground">
        <ShieldAlert className="h-8 w-8" />
        <p className="text-sm">Hanya Super Admin yang bisa mengelola pengguna.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-muted shrink-0">
            <UsersIcon className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-[22px] font-semibold tracking-tight">Pengguna</h1>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" onClick={openCreate}><Plus className="h-4 w-4 mr-1" />Tambah Pengguna</Button>
        </div>
      </div>

      <Card className="rounded-2xl border border-border/60 overflow-hidden py-0">
        <CardContent className="p-0">
          <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Nama</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Gudang</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Aksi</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow><TableCell colSpan={6} className="text-center py-10 text-muted-foreground">Memuat...</TableCell></TableRow>
              ) : users.length === 0 ? (
                <TableRow><TableCell colSpan={6} className="text-center py-10 text-muted-foreground">Belum ada user</TableCell></TableRow>
              ) : users.map((u) => (
                <TableRow key={u.id} className={u.isActive ? "" : "opacity-55"}>
                  <TableCell className="font-medium">{u.name}{u.id === meId && <span className="text-[10px] text-muted-foreground ml-1">(kamu)</span>}</TableCell>
                  <TableCell className="text-muted-foreground">{u.email}</TableCell>
                  <TableCell>
                    <Badge className={`text-[10px] ${ROLE_BADGE[u.role] ?? ""}`}>
                      {roleOptions.find((item) => item.key === (u.roleKey?.trim() || u.role))?.label || displayRoleLabel(u.roleKey || u.role)}
                    </Badge>
                  </TableCell>
                  <TableCell>{u.warehouse?.name ?? "-"}</TableCell>
                  <TableCell>
                    {u.isActive
                      ? <Badge className="text-[10px] bg-success-muted text-success border-success-border">Aktif</Badge>
                      : <Badge variant="outline" className="text-[10px]">Nonaktif</Badge>}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => openReset(u)}>
                        <KeyRound className="h-3 w-3 mr-1" />Reset Password
                      </Button>
                      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => openEdit(u)}>Edit</Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {resetTarget && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-20" onClick={closeReset}>
          <div className="bg-card rounded-xl shadow-xl w-full max-w-sm p-5" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-bold mb-1 flex items-center gap-1.5"><KeyRound className="h-4 w-4" />Reset Password</h3>
            <p className="text-[12px] text-muted-foreground mb-3">
              Password baru untuk <span className="font-medium text-foreground">{resetTarget.name}</span>.
              Kosongkan untuk membuat password acak yang kuat.
            </p>
            {resetTarget.id === meId && (
              <p className="text-[12px] rounded-md bg-warning-muted text-warning border border-warning-border px-3 py-2 mb-3">
                Ini akun kamu. Setelah reset, masuk lagi dengan password baru.
              </p>
            )}
            {revealedPassword ? (
              <div className="space-y-3">
                <p className="text-[12px] text-muted-foreground">Password ini hanya ditampilkan sekali. Salin dan simpan sekarang.</p>
                <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2">
                  <span className="font-mono text-sm break-all flex-1">{revealedPassword}</span>
                  <button type="button" onClick={copyRevealedPassword} className="text-muted-foreground hover:text-primary shrink-0" title="Salin">
                    <Copy className="h-4 w-4" />
                  </button>
                </div>
                <Button type="button" className="w-full" onClick={closeReset}>Tutup</Button>
              </div>
            ) : (
              <form onSubmit={(e) => { e.preventDefault(); submitReset(); }} className="space-y-3">
                <div className="space-y-1.5">
                  <Label className="text-xs">Password baru (opsional)</Label>
                  <Input
                    type="text"
                    value={resetPasswordInput}
                    onChange={(e) => setResetPasswordInput(e.target.value)}
                    placeholder="min. 8 karakter, atau kosongkan"
                    autoComplete="off"
                    autoFocus
                    className="h-9 font-mono"
                  />
                </div>
                <div className="flex gap-2">
                  <Button type="submit" disabled={resettingPassword} className="flex-1">
                    {resettingPassword ? "Mereset..." : "Reset Password"}
                  </Button>
                  <Button type="button" variant="outline" onClick={closeReset}>Batal</Button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="w-full sm:max-w-md overflow-y-auto">
          <SheetHeader>
            <SheetTitle>{editing ? "Edit Pengguna" : "Tambah Pengguna"}</SheetTitle>
          </SheetHeader>

          <div className="space-y-4 px-4 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs">Nama</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} className="h-9" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Email</Label>
              <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="h-9" />
            </div>
            {editing ? (
              <p className="text-[12px] text-muted-foreground rounded-md bg-muted/50 px-3 py-2">
                Untuk mengganti password, pakai tombol Reset Password di daftar pengguna. Password baru hanya ditampilkan sekali.
              </p>
            ) : (
              <div className="space-y-1.5">
                <Label className="text-xs">Password</Label>
                <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} className="h-9"
                  placeholder="min. 8 karakter" autoComplete="new-password" />
              </div>
            )}
            <div className="space-y-1.5">
              <Label className="text-xs">Role</Label>
              <select value={role} onChange={(e) => changeRole(e.target.value)}
                className="w-full h-9 rounded-md border border-border bg-background px-2 text-sm">
                {roleChoices.map((item) => (
                  <option key={item.key} value={item.key}>{item.label || displayRoleLabel(item.key)}</option>
                ))}
              </select>
            </div>
            {(selectedRole ? selectedRole.warehouseScoped : isWarehouseScopedRole(role)) && (
              <div className="space-y-1.5">
                <Label className="text-xs">Gudang</Label>
                <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}
                  className="w-full h-9 rounded-md border border-border bg-background px-2 text-sm">
                  <option value="">— pilih gudang —</option>
                  {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </div>
            )}

            {userFeatureMode(role) === "full" ? (
              <p className="text-[12px] text-muted-foreground rounded-md bg-muted/50 px-3 py-2">Super Admin punya akses penuh ke semua fitur.</p>
            ) : userFeatureMode(role) === "locked" ? (
              <p className="text-[12px] text-muted-foreground rounded-md bg-muted/50 px-3 py-2">Viewer Stok hanya dapat melihat stok seluruh gudang. Akses ini tidak dapat diperluas.</p>
            ) : userFeatureMode(role) === "editable" ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="text-xs">Fitur yang bisa diakses</Label>
                  <button type="button" className="text-[11px] text-primary hover:underline"
                    onClick={() => setFeatures(new Set(defaultPageFeatures(role)))}>
                    Reset ke default role
                  </button>
                </div>
                <p className="text-[11px] text-muted-foreground">Default mengikuti role; centang/uncentang untuk override.</p>
                <div className="grid grid-cols-1 gap-1 rounded-md border border-border/60 p-2 max-h-64 overflow-y-auto">
                  {FEATURES.map((f) => (
                    <label key={f.key} className="flex items-center gap-2 text-sm px-1 py-1 rounded hover:bg-muted/50 cursor-pointer">
                      <input type="checkbox" checked={features.has(f.key)} onChange={() => toggleFeature(f.key)} className="h-3.5 w-3.5" />
                      {f.label}
                    </label>
                  ))}
                </div>
              </div>
            ) : null}

            {editing && (
              <label className={`flex items-center gap-2 text-sm ${editing.id === meId ? "opacity-50" : "cursor-pointer"}`}>
                <input type="checkbox" checked={isActive} disabled={editing.id === meId}
                  onChange={(e) => setIsActive(e.target.checked)} className="h-3.5 w-3.5" />
                Akun aktif {editing.id === meId && <span className="text-[10px] text-muted-foreground">(tidak bisa nonaktifkan diri sendiri)</span>}
              </label>
            )}
          </div>

          <SheetFooter>
            <Button onClick={save} disabled={saving}>{saving ? "Menyimpan..." : editing ? "Simpan" : "Buat Pengguna"}</Button>
            <Button variant="outline" onClick={() => setOpen(false)}>Batal</Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  );
}
