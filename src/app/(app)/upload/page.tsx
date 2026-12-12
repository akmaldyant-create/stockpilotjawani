"use client";

import { useState } from "react";
import { FileSpreadsheet, FileText } from "lucide-react";
import { PageTabs } from "@/components/layout/page-tabs";
import { ResetSalesAction } from "@/features/upload/reset-sales-dialog";
import { ShopeeExcelTab } from "@/features/upload/shopee-excel-tab";
import { ShopeeKilatPdfTab } from "@/features/upload/shopee-kilat-pdf-tab";

type UploadTab = "excel" | "kilat-pdf";

export default function QuickUploadPage() {
  const [activeTab, setActiveTab] = useState<UploadTab>("excel");

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h1 className="text-[22px] font-semibold tracking-tight text-foreground">
          Upload Data Shopee
        </h1>
        <ResetSalesAction />
      </div>

      <PageTabs
        ariaLabel="Jenis file upload Shopee"
        items={[
          {
            key: "excel",
            label: "Excel Pesanan",
            icon: FileSpreadsheet,
            active: activeTab === "excel",
            onClick: () => setActiveTab("excel"),
          },
          {
            key: "kilat-pdf",
            label: "PDF Shopee Kilat",
            icon: FileText,
            active: activeTab === "kilat-pdf",
            onClick: () => setActiveTab("kilat-pdf"),
          },
        ]}
      />

      {activeTab === "excel" ? <ShopeeExcelTab /> : <ShopeeKilatPdfTab />}
    </div>
  );
}
