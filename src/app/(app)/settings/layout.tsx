import { getAccess } from "@/lib/access";
import { can } from "@/lib/permissions";
import { SettingsTabs } from "@/components/layout/section-tabs";

export default async function SettingsSectionLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const access = await getAccess();
  const showRoles = Boolean(access && can(access, "roles.manage"));
  return (
    <div className="space-y-4">
      <SettingsTabs showRoles={showRoles} />
      {children}
    </div>
  );
}
