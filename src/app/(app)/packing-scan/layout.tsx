import { PackingReturTabs } from "@/components/layout/section-tabs";

export default function PackingReturSectionLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-4">
      <PackingReturTabs />
      {children}
    </div>
  );
}
