"use client";

import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { PERMISSION_KEYS, roleKeyFromLabel, validateRolePolicy, type RolePolicyInput } from "@/lib/permissions";
import { Plus, Shield } from "lucide-react";
import { toast } from "sonner";

type RoleRow = {
  key: string;
  label: string;
  description: string;
  builtin: boolean;
  legacy: boolean;
  active: boolean;
  assignableFromHq: boolean;
  warehouseScoped: boolean;
  permissions: string[];
  memberCount: number;
};

const GROUPS: { label: string; keys: string[] }[] = [
  { label: "Halaman", keys: PERMISSION_KEYS.filter((key) => key.startsWith("page.")) },
  { label: "PO", keys: PERMISSION_KEYS.filter((key) => key.startsWith("po.")) },
  { label: "Gudang", keys: ["packing.scan", "transfer.manage", "transfer.delete", "opname.manage", "opname.correct", "stock.adjust", "stock.mutate", "mengantar.input", "warehouse.all"] },
  { label: "Data & master", keys: ["cost.view", "master.manage", "catalog.view", "movements.view", "reorder.manage"] },
  { label: "Admin", keys: ["users.manage", "roles.manage", "data.reset"] },
];

const PERMISSION_LABEL: Record<string, string> = {
  "page.dashboard": "Dashboard",
  "page.packing-scan": "Scan packing",
  "page.input-mengantar": "Input Mengantar",
  "page.upload": "Upload data",
  "page.inventory": "Stok",
  "page.products": "Produk",
  "page.mutasi": "Mutasi stok",
  "page.stock-opname": "Stock opname",
  "page.stock-transfer": "Transfer stok",
  "page.sales": "Penjualan",
  "page.pembelian": "Pembelian",
  "page.approval": "Approval",
  "page.mapping": "Mapping",
  "page.scalev-stores": "Toko Scalev",
  "page.import": "Import",
  "page.panduan": "Panduan",
  "page.audit": "Audit stok",
  "page.user-management": "Pengguna",
  "cost.view": "Lihat HPP",
  "po.create": "Buat PO",
  "po.approve": "Setujui PO",
  "po.pay": "Bayar PO",
  "po.receive": "Terima PO",
  "po.attach_invoice": "Lampirkan invoice",
  "po.attach_proof": "Lampirkan bukti bayar",
  "po.delete": "Hapus PO",
  "packing.scan": "Scan packing",
  "transfer.manage": "Kelola transfer",
  "transfer.delete": "Hapus transfer",
  "opname.manage": "Kelola opname",
  "opname.correct": "Koreksi opname",
  "stock.adjust": "Sesuaikan stok",
  "stock.mutate": "Mutasi manual",
  "mengantar.input": "Input Mengantar",
  "master.manage": "Kelola master",
  "catalog.view": "Lihat katalog",
  "movements.view": "Lihat pergerakan",
  "warehouse.all": "Semua gudang",
  "reorder.manage": "Atur saran beli",
  "users.manage": "Kelola pengguna",
  "roles.manage": "Kelola peran",
  "data.reset": "Reset data",
};

const LOCK_CODES = new Set(["owner_only_permission", "owner_lock", "sod_approve_pay", "sod_create_approve", "external_forbidden", "warehouse_scope"]);

function draftOf(role: RoleRow | null, label: string, warehouseScoped: boolean, assignableFromHq: boolean, permissions: string[]): RolePolicyInput {
  return {
    key: role?.key || roleKeyFromLabel(label) || "X",
    permissions,
    assignableFromHq,
    warehouseScoped,
    active: role ? role.active : true,
    builtin: role?.builtin ?? false,
  };
}

function lockReason(draft: RolePolicyInput, permission: string): string | null {
  const has = draft.permissions.includes(permission);
  const permissions = has ? draft.permissions.filter((item) => item !== permission) : [...draft.permissions, permission];
  const before = new Set(validateRolePolicy({ action: "update", next: draft }).map((issue) => issue.code));
  const introduced = validateRolePolicy({ action: "update", next: { ...draft, permissions } }).find((issue) => LOCK_CODES.has(issue.code) && !before.has(issue.code));
  return introduced?.message ?? null;
}

export function RoleManager({ initialRoles, initialError = "" }: { initialRoles: RoleRow[]; initialError?: string }) {
  const [roles, setRoles] = useState<RoleRow[]>(initialRoles);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(initialError);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<RoleRow | null>(null);
  const [saving, setSaving] = useState(false);
  const [label, setLabel] = useState("");
  const [description, setDescription] = useState("");
  const [warehouseScoped, setWarehouseScoped] = useState(false);
  const [assignableFromHq, setAssignableFromHq] = useState(true);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/roles");
      if (!response.ok) throw new Error();
      setRoles(await response.json());
    } catch {
      setError("Gagal memuat daftar peran");
      toast.error("Gagal memuat daftar peran");
    }
    setLoading(false);
  }

  const previewKey = editing?.key || roleKeyFromLabel(label);
  const draft = useMemo(
    () => draftOf(editing, label, warehouseScoped, assignableFromHq, permissions),
    [editing, label, warehouseScoped, assignableFromHq, permissions],
  );

  function openCreate() {
    setEditing(null);
    setLabel("");
    setDescription("");
    setWarehouseScoped(false);
    setAssignableFromHq(true);
    setPermissions([]);
    setOpen(true);
  }

  function openEdit(role: RoleRow) {
    setEditing(role);
    setLabel(role.label);
    setDescription(role.description);
    setWarehouseScoped(role.warehouseScoped);
    setAssignableFromHq(role.assignableFromHq);
    setPermissions(role.permissions);
    setOpen(true);
  }

  function togglePermission(permission: string) {
    setPermissions((current) => current.includes(permission) ? current.filter((item) => item !== permission) : [...current, permission]);
  }

  async function save() {
    const issues = validateRolePolicy({
      action: editing ? "update" : "create",
      next: { ...draft, key: previewKey || draft.key, active: editing ? editing.active : true, builtin: editing?.builtin ?? false },
      existingKeys: roles.map((role) => role.key),
    });
    if (issues.length > 0) {
      toast.error(issues[0].message);
      return;
    }
    setSaving(true);
    const payload = { label, description, warehouseScoped, assignableFromHq, permissions };
    const response = await fetch(editing ? `/api/roles/${encodeURIComponent(editing.key)}` : "/api/roles", {
      method: editing ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    setSaving(false);
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      toast.error(body?.error ?? "Gagal menyimpan peran");
      return;
    }
    toast.success(editing ? "Peran disimpan" : "Peran dibuat");
    setOpen(false);
    await load();
  }

  async function setActive(role: RoleRow, active: boolean) {
    const response = await fetch(`/api/roles/${encodeURIComponent(role.key)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active }),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      toast.error(body?.error ?? "Gagal mengubah status peran");
      return;
    }
    toast.success(active ? "Peran diaktifkan" : "Peran dinonaktifkan");
    await load();
  }

  async function remove(role: RoleRow) {
    const response = await fetch(`/api/roles/${encodeURIComponent(role.key)}`, { method: "DELETE" });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      toast.error(body?.error ?? "Gagal menghapus peran");
      return;
    }
    toast.success("Peran dihapus");
    setConfirmDelete(null);
    await load();
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-muted shrink-0">
            <Shield className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-[22px] font-semibold tracking-tight">Peran</h1>
            <p className="text-[13px] text-muted-foreground">Kelola peran dan izin. Peran bawaan tidak bisa dinonaktifkan atau dihapus.</p>
          </div>
        </div>
        <Button size="sm" onClick={openCreate}><Plus className="h-4 w-4 mr-1" />Buat peran</Button>
      </div>

      <Card className="rounded-2xl border border-border shadow-sm overflow-hidden py-0">
        <CardContent className="p-0">
          <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-2">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Peran</TableHead>
                <TableHead>Kunci</TableHead>
                <TableHead>Anggota</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Aksi</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow><TableCell colSpan={5} className="py-10 text-center text-muted-foreground">Memuat...</TableCell></TableRow>
              ) : error ? (
                <TableRow><TableCell colSpan={5} className="py-10 text-center text-muted-foreground">{error}</TableCell></TableRow>
              ) : roles.length === 0 ? (
                <TableRow><TableCell colSpan={5} className="py-10 text-center text-muted-foreground">Belum ada peran</TableCell></TableRow>
              ) : roles.map((role) => (
                <TableRow key={role.key} className={role.active ? "" : "opacity-55"}>
                  <TableCell>
                    <div className="font-medium">{role.label}</div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {role.builtin ? <Badge variant="info">Built-in</Badge> : <Badge variant="violet">Custom</Badge>}
                      {role.legacy && <Badge variant="neutral">Lama</Badge>}
                      {!role.active && <Badge variant="warning">Nonaktif</Badge>}
                      {!role.assignableFromHq && <Badge variant="orange">Eksternal</Badge>}
                      {role.warehouseScoped && <Badge variant="neutral">Terikat gudang</Badge>}
                    </div>
                  </TableCell>
                  <TableCell className="font-mono text-xs">{role.key}</TableCell>
                  <TableCell className="font-mono text-xs">{role.memberCount}</TableCell>
                  <TableCell>{role.active ? <Badge variant="success">Aktif</Badge> : <Badge variant="neutral">Nonaktif</Badge>}</TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => openEdit(role)}>Edit</Button>
                      {!role.builtin && (
                        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setActive(role, !role.active)}>
                          {role.active ? "Nonaktifkan" : "Aktifkan kembali"}
                        </Button>
                      )}
                      {!role.builtin && role.memberCount === 0 && (
                        confirmDelete === role.key ? (
                          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => remove(role)}>Yakin hapus</Button>
                        ) : (
                          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setConfirmDelete(role.key)}>Hapus</Button>
                        )
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="w-full sm:max-w-lg overflow-y-auto">
          <SheetHeader>
            <SheetTitle>{editing ? "Edit peran" : "Buat peran"}</SheetTitle>
          </SheetHeader>
          <div className="space-y-4 px-4 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs">Label</Label>
              <Input value={label} onChange={(event) => setLabel(event.target.value)} className="h-10 rounded-[10px]" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Kunci</Label>
              <Input value={previewKey || "Label belum cukup untuk kunci"} readOnly className="h-10 rounded-[10px] font-mono" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Deskripsi</Label>
              <Textarea value={description} onChange={(event) => setDescription(event.target.value)} rows={3} />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="h-3.5 w-3.5" checked={warehouseScoped} onChange={(event) => setWarehouseScoped(event.target.checked)} />
              Terikat 1 gudang
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="h-3.5 w-3.5" checked={assignableFromHq} onChange={(event) => setAssignableFromHq(event.target.checked)} />
              Bisa di-assign dari HQ
            </label>
            {GROUPS.map((group) => (
              <div key={group.label} className="space-y-1.5">
                <Label className="text-xs">{group.label}</Label>
                <div className="grid grid-cols-1 gap-1 rounded-2xl border border-border p-2">
                  {group.keys.map((permission) => {
                    const reason = lockReason(draft, permission);
                    const checked = permissions.includes(permission);
                    return (
                      <label key={permission} className={`flex items-start gap-2 rounded px-1 py-1 text-sm ${reason ? "opacity-60" : ""}`} title={reason ?? undefined}>
                        <input type="checkbox" className="mt-0.5 h-3.5 w-3.5" checked={checked} disabled={Boolean(reason)} onChange={() => togglePermission(permission)} />
                        <span>
                          {PERMISSION_LABEL[permission] ?? permission}
                          {reason && <span className="block text-[11px] text-muted-foreground">Terkunci</span>}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          <SheetFooter>
            <Button onClick={save} disabled={saving || !label.trim() || !previewKey}>{saving ? "Menyimpan..." : editing ? "Simpan" : "Buat peran"}</Button>
            <Button variant="outline" onClick={() => setOpen(false)}>Batal</Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  );
}
