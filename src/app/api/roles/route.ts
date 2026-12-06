import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAccess, type AccessSession } from "@/lib/access";
import { can } from "@/lib/permissions";
import { invalidateTokenUserCache } from "@/lib/token-user-cache";
import { RoleAdminError, createRole, listRoles } from "@/domains/roles/role-admin";

const createSchema = z.object({
  label: z.string().trim().min(1, "Label wajib diisi").max(80),
  description: z.string().trim().max(500).optional(),
  warehouseScoped: z.boolean().optional(),
  assignableFromHq: z.boolean().optional(),
  permissions: z.array(z.string()).optional(),
});

function gate(access: AccessSession | null, mode: "read" | "write") {
  if (!access) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const allowed = mode === "read"
    ? can(access, "roles.manage") || can(access, "users.manage")
    : can(access, "roles.manage");
  if (!allowed) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  return null;
}

export async function GET() {
  const blocked = gate(await getAccess(), "read");
  if (blocked) return blocked;
  try {
    return NextResponse.json(await listRoles());
  } catch (error) {
    console.error("List roles error:", error);
    return NextResponse.json({ error: "Gagal memuat peran" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const blocked = gate(await getAccess(), "write");
  if (blocked) return blocked;
  const parsed = createSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Data tidak valid" }, { status: 400 });
  }
  try {
    const created = await createRole(parsed.data);
    invalidateTokenUserCache();
    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    if (error instanceof RoleAdminError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Create role error:", error);
    return NextResponse.json({ error: "Gagal membuat peran" }, { status: 500 });
  }
}
