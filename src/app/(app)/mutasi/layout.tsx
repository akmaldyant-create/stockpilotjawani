import { StokTabs } from "@/components/layout/section-tabs";

export default function MutasiLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-0 min-w-0 flex-col gap-3 md:h-full">
      <StokTabs />
      <div className="min-h-0 min-w-0 flex-1">{children}</div>
    </div>
  );
}
