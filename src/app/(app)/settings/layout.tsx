import { SettingsTabs } from "@/components/layout/section-tabs";

export default function SettingsSectionLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-4">
      <SettingsTabs />
      {children}
    </div>
  );
}
