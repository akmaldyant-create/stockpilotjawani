"use client";

import {
  AlertCircle,
  CheckCircle2,
  FileSpreadsheet,
  Link2,
  RefreshCw,
  Upload,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { SearchInput } from "@/components/ui/search-input";
import { PageTabs } from "@/components/layout/page-tabs";
import {
  CHANNEL_DESCRIPTIONS,
  CHANNEL_LABELS,
  MappingChannel,
  MappingSummary,
  MappingTab,
} from "./types";

interface MappingHeaderProps {
  channel: MappingChannel;
  tab: MappingTab;
  search: string;
  summary: MappingSummary | null;
  pullingToday: boolean;
  uploadedMode: boolean;
  onChannelChange: (channel: MappingChannel) => void;
  onTabChange: (tab: MappingTab) => void;
  onSearchChange: (value: string) => void;
  onPullToday: () => void;
  onFileUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onExitUploadMode: () => void;
}

export function MappingHeader({
  channel,
  tab,
  search,
  summary,
  pullingToday,
  uploadedMode,
  onChannelChange,
  onTabChange,
  onSearchChange,
  onPullToday,
  onFileUpload,
  onExitUploadMode,
}: MappingHeaderProps) {
  const channelSummary = summary?.channels[channel];
  const mappedTotal = channelSummary?.mappedRows ?? 0;
  const unmappedTotal = channelSummary?.unmappedGroups ?? 0;
  const ignoredTotal = channelSummary?.ignoredGroups ?? 0;

  return (
    <>
      <PageTabs
        ariaLabel="Pilih channel mapping"
        items={(["scalev", "mengantar", "gudang", "shopee"] as const).map((item) => {
          const count = summary?.channels[item].unmappedGroups ?? 0;
          return {
            key: item,
            label: CHANNEL_LABELS[item],
            active: channel === item,
            count: count > 0 ? count : null,
            badgeTone: "danger" as const,
            onClick: () => onChannelChange(item),
          };
        })}
      />

      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 max-w-2xl">
          <h1 className="text-[22px] font-semibold tracking-tight text-foreground">
            {CHANNEL_LABELS[channel]} Mapping
          </h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {CHANNEL_DESCRIPTIONS[channel]}
          </p>
        </div>
        <div className="flex max-w-full flex-wrap gap-2">
          {channel === "scalev" && (
            <>
              <Button
                variant="outline"
                disabled={pullingToday}
                onClick={onPullToday}
                title="Ambil order Scalev tanggal hari ini (WIB) supaya item baru muncul di Belum Mapping. Tidak mengganti cron jam 03:00 untuk kemarin."
              >
                <RefreshCw className={`mr-2 h-4 w-4 ${pullingToday ? "animate-spin" : ""}`} />
                {pullingToday ? "Menarik…" : "Tarik closing hari ini"}
              </Button>
              <Button onClick={() => document.getElementById("scalev-file")?.click()}>
                <Upload className="mr-2 h-4 w-4" />
                Upload Scalev CSV
              </Button>
              <input
                id="scalev-file"
                type="file"
                accept=".csv,.xlsx,.xls"
                className="hidden"
                onChange={onFileUpload}
              />
            </>
          )}
        </div>
      </div>

      {uploadedMode && channel === "scalev" && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-info-border bg-info-muted px-3.5 py-2 text-sm text-info">
          <span>Menampilkan hasil cek dari file CSV lokal (belum tersimpan ke daftar sistem).</span>
          <Button variant="outline" size="sm" onClick={onExitUploadMode}>
            Kembali ke data sistem
          </Button>
        </div>
      )}

      <div className="grid grid-cols-3 gap-3">
        <Card className="border-border/60 py-0">
          <CardContent className="flex items-center justify-between px-4 py-3.5">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Sudah Mapping</p>
              <p className="mt-0.5 text-[22px] font-semibold font-mono tabular-nums leading-tight">
                {mappedTotal.toLocaleString("id-ID")}
              </p>
            </div>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-info-muted text-info">
              <Link2 className="h-4 w-4" />
            </div>
          </CardContent>
        </Card>
        <Card className="border-border/60 py-0">
          <CardContent className="flex items-center justify-between px-4 py-3.5">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Belum Mapping</p>
              <p className={`mt-0.5 text-[22px] font-semibold font-mono tabular-nums leading-tight ${unmappedTotal > 0 ? "text-danger" : "text-success"}`}>
                {unmappedTotal.toLocaleString("id-ID")}
              </p>
            </div>
            <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${unmappedTotal > 0 ? "bg-danger-muted text-danger" : "bg-success-muted text-success"}`}>
              {unmappedTotal > 0 ? <AlertCircle className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
            </div>
          </CardContent>
        </Card>
        <Card className="border-border/60 py-0">
          <CardContent className="flex items-center justify-between px-4 py-3.5">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Total Produk</p>
              <p className="mt-0.5 text-[22px] font-semibold font-mono tabular-nums leading-tight">
                {(summary?.products ?? 0).toLocaleString("id-ID")}
              </p>
            </div>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-info-muted text-info">
              <FileSpreadsheet className="h-4 w-4" />
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <SearchInput
          size="default"
          containerClassName="flex-1 min-w-[200px] max-w-sm"
          aria-label="Cari item name atau SKU"
          placeholder="Cari item name atau SKU"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          onClear={() => onSearchChange("")}
        />
        <div className="flex max-w-full flex-wrap gap-1 rounded-lg bg-muted p-1">
          <button
            type="button"
            onClick={() => onTabChange("unmapped")}
            className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
              tab === "unmapped" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"
            }`}
          >
            Belum Mapping {unmappedTotal > 0 ? `(${unmappedTotal.toLocaleString("id-ID")})` : ""}
          </button>
          <button
            type="button"
            onClick={() => onTabChange("mapped")}
            className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
              tab === "mapped" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"
            }`}
          >
            Sudah Mapping ({mappedTotal.toLocaleString("id-ID")})
          </button>
          <button
            type="button"
            onClick={() => onTabChange("ignored")}
            className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
              tab === "ignored" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"
            }`}
          >
            Diabaikan ({ignoredTotal.toLocaleString("id-ID")})
          </button>
        </div>
      </div>
    </>
  );
}
