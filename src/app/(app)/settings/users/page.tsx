"use client";

import { useState, useEffect, useCallback } from "react";
import { useSession } from "next-auth/react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Users as UsersIcon, Plus, ShieldAlert, KeyRound } from "lucide-react";
import { UserFormSheet, type RoleOption } from "@/components/settings/user-form-sheet";
import { UserResetModal } from "@/components/settings/user-reset-modal";
import { toast } from "sonner";
import { defaultPageFeatures } from "@/lib/features";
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
  const [ssoManaged, setSsoManaged] = useState(false);

  const applyUsersResponse = useCallback(async (r: Response) => {
    setSsoManaged(r.headers.get("X-Bosbot-SSO-Managed") === "1");
    const warn = r.headers.get("X-Bosbot-Sync-Warning");
    if (warn) toast.warning(`Sinkronisasi Bosbot HQ tertunda: ${warn}`);
    setUsers(await r.json());
  }, []);

  const fetchUsers = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch("/api/users");
      if (!r.ok) throw new Error();
      await applyUsersResponse(r);
    } catch {
      toast.error("Gagal memuat daftar user");
    }
    setLoading(false);
  }, [applyUsersResponse]);

  useEffect(() => {
    let active = true;
    fetch("/api/users")
      .then(async (r) => {
        if (!r.ok) throw new Error();
        if (active) await applyUsersResponse(r);
      })
      .catch(() => {
        if (active) toast.error("Gagal memuat daftar user");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    fetch("/api/warehouses").then((r) => (r.ok ? r.json() : [])).then(setWarehouses).catch(() => {});
    fetch("/api/roles").then((r) => (r.ok ? r.json() : null)).then((rows) => {
      if (Array.isArray(rows)) setRoleOptions(rows);
    }).catch(() => {});
    return () => { active = false; };
  }, [applyUsersResponse]);

  function openCreate() {
    setEditing(null);
    setName(""); setEmail(""); setPassword("");
    const extRole = roleOptions.find((item) => item.active && item.assignableFromHq === false)?.key;
    const defaultRole = ssoManaged ? (extRole || "GUDANG_LUAR") : NEW_USER_ROLE;
    setRole(defaultRole); setWarehouseId("");
    setFeatures(new Set(defaultPageFeatures(defaultRole)));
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
    assignableFromHq: true,
  }))).filter((item) => item.active || item.key === role);
  const externalRoles = roleChoices.filter((item) => item.assignableFromHq === false);
  const formRoleChoices = ssoManaged && !editing ? externalRoles : roleChoices;
  const selectedRole = roleChoices.find((item) => item.key === role);
  const isExternalRow = (u: UserRow) => roleOptions.find((item) => item.key === (u.roleKey?.trim() || u.role))?.assignableFromHq === false;
  const editingSsoInternal = Boolean(editing && ssoManaged && !isExternalRow(editing));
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
    if (!editingSsoInternal && (!name.trim() || !email.trim())) { toast.error("Nama & email wajib diisi"); return; }
    if (!editing && password.length < 8) { toast.error("Password minimal 8 karakter"); return; }
    if (editing && !editingSsoInternal && password && password.length < 8) { toast.error("Password minimal 8 karakter"); return; }
    const needsWarehouse = selectedRole ? selectedRole.warehouseScoped : isWarehouseScopedRole(role);
    if (needsWarehouse && !warehouseId) { toast.error("Peran yang terikat gudang wajib pilih gudang"); return; }

    setSaving(true);
    try {
      const fields = userFormSaveFields({
        editing: editing ? { role: editing.role, roleKey: editing.roleKey } : null,
        role,
        features: Array.from(features),
      });
      const payload: Record<string, unknown> = editingSsoInternal
        ? { warehouseId: warehouseId || null, allowedFeatures: fields.allowedFeatures }
        : {
            name: name.trim(),
            email: email.trim().toLowerCase(),
            warehouseId: warehouseId || null,
            allowedFeatures: fields.allowedFeatures,
            isActive,
            ...(fields.role ? { role: fields.role } : {}),
            ...(password ? { password } : {}),
          };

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
          {ssoManaged ? (
            <>
              <Button size="sm" variant="outline" onClick={fetchUsers}>Sinkronkan HQ</Button>
              <a href="https://app.bosbot.id/" target="_blank" rel="noopener noreferrer"
                className="inline-flex h-8 items-center rounded-md border border-border px-3 text-xs font-medium hover:bg-muted">
                Kelola tim di Bosbot HQ
              </a>
              {externalRoles.length > 0 && (
                <Button size="sm" onClick={openCreate}><Plus className="h-4 w-4 mr-1" />Mitra Eksternal</Button>
              )}
            </>
          ) : (
            <Button size="sm" onClick={openCreate}><Plus className="h-4 w-4 mr-1" />Tambah Pengguna</Button>
          )}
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
                      {(!ssoManaged || isExternalRow(u)) && (
                        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => openReset(u)}>
                          <KeyRound className="h-3 w-3 mr-1" />Reset Password
                        </Button>
                      )}
                      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => openEdit(u)}>
                        {ssoManaged && !isExternalRow(u) ? "Gudang" : "Edit"}
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {resetTarget && (
        <UserResetModal
          targetName={resetTarget.name}
          isSelf={resetTarget.id === meId}
          passwordInput={resetPasswordInput}
          onPasswordInputChange={setResetPasswordInput}
          revealedPassword={revealedPassword}
          resetting={resettingPassword}
          onSubmit={submitReset}
          onCopy={copyRevealedPassword}
          onClose={closeReset}
        />
      )}

      <UserFormSheet
        open={open}
        onOpenChange={setOpen}
        editing={editing}
        editingSsoInternal={editingSsoInternal}
        isSelf={editing?.id === meId}
        name={name}
        onNameChange={setName}
        email={email}
        onEmailChange={setEmail}
        password={password}
        onPasswordChange={setPassword}
        role={role}
        onRoleChange={changeRole}
        formRoleChoices={formRoleChoices}
        selectedRole={selectedRole}
        warehouseId={warehouseId}
        onWarehouseIdChange={setWarehouseId}
        warehouses={warehouses}
        features={features}
        onResetFeatures={setFeatures}
        onToggleFeature={toggleFeature}
        isActive={isActive}
        onIsActiveChange={setIsActive}
        saving={saving}
        onSave={save}
      />
    </div>
  );
}
