"use client";

import {
  FileSpreadsheet,
  Link2,
  RefreshCw,
  Search,
  Upload,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { InfoTip } from "@/components/info-tip";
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
      <div className="flex max-w-full flex-wrap gap-2 rounded-lg bg-muted p-1">
        {(["scalev", "mengantar", "gudang", "shopee"] as const).map((item) => {
          const count = summary?.channels[item].unmappedGroups ?? 0;
          return (
            <button
              key={item}
              onClick={() => onChannelChange(item)}
              className={`px-4 py-2 text-sm font-medium rounded-md transition-colors ${
                channel === item ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"
              }`}
            >
              {CHANNEL_LABELS[item]}{count > 0 ? ` (${count.toLocaleString("id-ID")})` : ""}
            </button>
          );
        })}
      </div>

      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-1.5">
            <h1 className="text-[22px] font-extrabold tracking-tight text-foreground">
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

      <div className="grid gap-4 md:grid-cols-3">
        <Card className="border-border/60">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Sudah Mapping</p>
                <p className="text-[22px] font-semibold tabular-nums mt-1">{mappedTotal.toLocaleString("id-ID")}</p>
              </div>
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10">
                <Link2 className="h-5 w-5 text-primary" />
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Belum Mapping</p>
                <p className="text-[22px] font-semibold tabular-nums mt-1 text-danger">{unmappedTotal.toLocaleString("id-ID")}</p>
              </div>
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-danger-muted">
                <X className="h-5 w-5 text-danger" />
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-border/60">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Total Produk</p>
                <p className="text-[22px] font-semibold tabular-nums mt-1">{(summary?.products ?? 0).toLocaleString("id-ID")}</p>
              </div>
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10">
                <FileSpreadsheet className="h-5 w-5 text-primary" />
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Cari item name atau SKU..."
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            className="pl-9 h-10"
          />
        </div>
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
