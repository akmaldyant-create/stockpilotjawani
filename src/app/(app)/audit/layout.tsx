import { StokTabs } from "@/components/layout/section-tabs";

export default function AuditLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-4">
      <StokTabs />
      {children}
    </div>
  );
}
