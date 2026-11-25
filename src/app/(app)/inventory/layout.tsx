import type { Metadata } from "next";
import { StokTabs } from "@/components/layout/section-tabs";

export const metadata: Metadata = {
  title: "Stok",
};

export default function InventoryLayout({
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
