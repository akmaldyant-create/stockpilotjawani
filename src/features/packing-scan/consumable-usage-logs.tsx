"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDate } from "@/lib/format";

export interface ConsumableUsageLogRow {
  id: string;
  usageDate: string | null;
  createdAt: string;
  userName: string;
  sku: string;
  name: string;
  unit: string;
  quantity: number;
  note: string | null;
}

function formatTimeWib(iso: string): string {
  return new Date(iso).toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function ConsumableUsageLogs({ logs }: { logs: ConsumableUsageLogRow[] }) {
  return (
    <Card className="rounded-2xl border border-border shadow-sm overflow-hidden py-0 gap-0">
      <CardHeader className="border-b border-border/60 py-3 px-4 [.border-b]:pb-3">
        <CardTitle className="text-[14px] font-semibold">Riwayat Input Terakhir</CardTitle>
      </CardHeader>
      <CardContent className="p-0 overflow-x-auto">
        <Table className="[&_th]:h-9 [&_th]:px-3 [&_td]:px-3 [&_td]:py-2.5 [&_th:first-child]:pl-4 [&_td:first-child]:pl-4 [&_th:last-child]:pr-4 [&_td:last-child]:pr-4">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Tanggal Pakai</TableHead>
              <TableHead>Waktu Input</TableHead>
              <TableHead>Penginput</TableHead>
              <TableHead>SKU</TableHead>
              <TableHead>Kemasan</TableHead>
              <TableHead className="text-right">Qty</TableHead>
              <TableHead className="pl-5">Catatan</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {logs.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="text-center py-8 text-[12px] text-muted-foreground">
                  Belum ada riwayat input kemasan di gudang ini
                </TableCell>
              </TableRow>
            ) : (
              logs.map((log) => (
                <TableRow key={log.id} className="hover:bg-muted/30">
                  <TableCell className="text-[12px] whitespace-nowrap">
                    {log.usageDate ? formatDate(log.usageDate) : "-"}
                  </TableCell>
                  <TableCell className="text-[12px] text-muted-foreground whitespace-nowrap">
                    {formatTimeWib(log.createdAt)}
                  </TableCell>
                  <TableCell className="text-[12px]">{log.userName}</TableCell>
                  <TableCell className="font-mono text-[11px] text-primary whitespace-nowrap">
                    {log.sku}
                  </TableCell>
                  <TableCell className="text-[12px]">{log.name}</TableCell>
                  <TableCell className="text-right font-mono text-[12px] font-semibold text-danger tabular-nums whitespace-nowrap">
                    -{log.quantity.toLocaleString("id-ID")} {log.unit}
                  </TableCell>
                  <TableCell className="text-[12px] text-muted-foreground max-w-[240px] truncate pl-5">
                    {log.note ?? "-"}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
