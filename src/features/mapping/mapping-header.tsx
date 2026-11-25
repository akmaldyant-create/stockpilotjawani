"use client";

import {
  FileSpreadsheet,
  Link2,
  RefreshCw,
  Upload,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { SearchInput } from "@/components/ui/search-input";
import { InfoTip } from "@/components/info-tip";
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
  onChannelChange: (channel: MappingChannel) => void;
  onTabChange: (tab: MappingTab) => void;
  onSearchChange: (value: string) => void;
  onPullToday: () => void;
  onFileUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
}

export function MappingHeader({
  channel,
  tab,
  search,
  summary,
  pullingToday,
  onChannelChange,
  onTabChange,
  onSearchChange,
  onPullToday,
  onFileUpload,
}: MappingHeaderProps) {
  const channelSummary = summary?.channels[channel];
  const mappedTotal = channelSummary?.mappedRows ?? 0;
  const unmappedTotal = channelSummary?.unmappedGroups ?? 0;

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
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-1.5">
            <h1 className="text-[22px] font-semibold tracking-tight text-foreground">
              {CHANNEL_LABELS[channel]} Mapping
            </h1>
            <InfoTip label={`Info ${CHANNEL_LABELS[channel]} Mapping`}>
              {CHANNEL_DESCRIPTIONS[channel]}
            </InfoTip>
          </div>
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

      <div className="grid gap-3 grid-cols-3">
        <Card className="border-border/60 py-0">
          <CardContent className="flex items-center justify-between px-4 py-3.5">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Sudah Mapping</p>
              <p className="text-[22px] font-semibold tabular-nums mt-0.5 leading-tight">{mappedTotal.toLocaleString("id-ID")}</p>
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
              <p className="text-[22px] font-semibold tabular-nums mt-0.5 leading-tight text-danger">{unmappedTotal.toLocaleString("id-ID")}</p>
            </div>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-danger-muted text-danger">
              <X className="h-4 w-4" />
            </div>
          </CardContent>
        </Card>
        <Card className="border-border/60 py-0">
          <CardContent className="flex items-center justify-between px-4 py-3.5">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Total Produk</p>
              <p className="text-[22px] font-semibold tabular-nums mt-0.5 leading-tight">{(summary?.products ?? 0).toLocaleString("id-ID")}</p>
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
            onClick={() => onTabChange("unmapped")}
            className={`px-3 py-1.5 text-sm font-medium rounded-md transition-colors ${
              tab === "unmapped" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"
            }`}
          >
            Belum Mapping {unmappedTotal > 0 ? `(${unmappedTotal.toLocaleString("id-ID")})` : ""}
          </button>
          <button
            onClick={() => onTabChange("mapped")}
            className={`px-3 py-1.5 text-sm font-medium rounded-md transition-colors ${
              tab === "mapped" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"
            }`}
          >
            Sudah Mapping ({mappedTotal.toLocaleString("id-ID")})
          </button>
        </div>
      </div>
    </>
  );
}
