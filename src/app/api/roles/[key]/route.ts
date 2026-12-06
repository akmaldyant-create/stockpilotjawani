import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAccess, type AccessSession } from "@/lib/access";
import { can } from "@/lib/permissions";
import { invalidateTokenUserCache } from "@/lib/token-user-cache";
import { RoleAdminError, deleteRole, updateRole } from "@/domains/roles/role-admin";

const patchSchema = z.object({
  label: z.string().trim().min(1, "Label wajib diisi").max(80).optional(),
  description: z.string().trim().max(500).optional(),
  warehouseScoped: z.boolean().optional(),
  assignableFromHq: z.boolean().optional(),
  active: z.boolean().optional(),
  permissions: z.array(z.string()).optional(),
}).refine((value) => Object.keys(value).length > 0, { message: "Tidak ada perubahan" });

function gate(access: AccessSession | null) {
  if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!can(access, "roles.manage")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  return null;
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ key: string }> },
) {
  const blocked = gate(await getAccess());
  if (blocked) return blocked;
  const { key } = await params;
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Data tidak valid" }, { status: 400 });
  }
  try {
    const updated = await updateRole(decodeURIComponent(key), parsed.data);
    invalidateTokenUserCache();
    return NextResponse.json(updated);
  } catch (error) {
    if (error instanceof RoleAdminError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Update role error:", error);
    return NextResponse.json({ error: "Gagal menyimpan peran" }, { status: 500 });
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ key: string }> },
) {
  const blocked = gate(await getAccess());
  if (blocked) return blocked;
  const { key } = await params;
  try {
    await deleteRole(decodeURIComponent(key));
    invalidateTokenUserCache();
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof RoleAdminError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Delete role error:", error);
    return NextResponse.json({ error: "Gagal menghapus peran" }, { status: 500 });
  }
}
