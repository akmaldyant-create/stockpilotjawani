import { getAccess } from "@/lib/access";
import { can } from "@/lib/permissions";
import { listRoles } from "@/domains/roles/role-admin";
import { RoleManager } from "@/features/settings/role-manager";

export default async function RolesPage() {
  const access = await getAccess();
  if (!access || !can(access, "roles.manage")) {
    return <p className="text-sm text-muted-foreground">Anda tidak punya akses untuk mengelola peran.</p>;
  }
  const loaded = await listRoles().then(
    (roles) => ({ roles, error: "" }),
    (error: unknown) => {
      console.error("Roles page error:", error);
      return { roles: [] as Awaited<ReturnType<typeof listRoles>>, error: "Gagal memuat daftar peran" };
    },
  );
  return <RoleManager initialRoles={loaded.roles} initialError={loaded.error} />;
}
