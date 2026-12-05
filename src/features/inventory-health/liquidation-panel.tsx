"use client";

import { useEffect, useRef, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { InfoTip } from "@/components/info-tip";
import type { MonthlyLiquidationRow } from "@/domains/inventory-health/types";
import { formatRpCompact } from "@/lib/format";

interface LiquidationPanelProps {
  months: MonthlyLiquidationRow[];
}

const fmt = new Intl.NumberFormat("id-ID");

export function LiquidationPanel({ months }: LiquidationPanelProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(440);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => {
      const next = Math.round(el.getBoundingClientRect().width);
      if (next > 0) setWidth(next);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const totalHpp = months.reduce((s, m) => s + m.hppCair, 0);
  const totalCash = months.reduce((s, m) => s + m.estNetCash, 0);
  const totalUnits = months.reduce((s, m) => s + m.liquidatedUnits, 0);
  const safeHover = hoverIdx !== null && hoverIdx < months.length ? hoverIdx : null;
  const active = safeHover !== null ? months[safeHover] : months[months.length - 1] ?? null;

  const maxVal = Math.max(
    1,
    ...months.map((m) => Math.max(m.hppCair, m.estNetCash)),
  );

  const height = 186;
  const padL = 52;
  const padR = 12;
  const padT = 14;
  const padB = 26;
  const plotW = Math.max(width - padL - padR, 120);
  const plotH = height - padT - padB;
  const groupW = months.length > 0 ? plotW / months.length : plotW;
  const barW = Math.min(18, Math.max(8, groupW * 0.28));

  const toY = (v: number) => padT + (1 - Math.min(1, Math.max(0, v / maxVal))) * plotH;

  return (
    <Card className="py-0">
      <CardContent className="flex h-full flex-col justify-between gap-2.5 p-4">
        <div>
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <InfoTip
                tip="Penjualan bulanan dari produk yang sebelumnya tidur (>=30 hari 0 penjualan). Membandingkan HPP modal yang cair vs estimasi kas bersih masuk (COD bersih atau estimasi 85%)."
                className="cursor-help"
              >
                <h2 className="text-[14px] font-semibold text-foreground">
                  Pencairan Dead Stock
                </h2>
              </InfoTip>
              <div className="flex shrink-0 items-center gap-3 whitespace-nowrap text-[11px] text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <span className="size-2.5 rounded-xs bg-neutral-solid/65" /> HPP
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="size-2.5 rounded-xs bg-[var(--bos-accent)]" /> Kas
                </span>
              </div>
            </div>
            {active && (
              <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
                {active.label} ·{" "}
                <strong className="text-foreground">Kas Rp {formatRpCompact(active.estNetCash)}</strong> vs{" "}
                <strong className="text-foreground">HPP Rp {formatRpCompact(active.hppCair)}</strong>
                {active.liquidatedUnits > 0 ? ` (${fmt.format(active.liquidatedUnits)} pcs)` : ""}
              </p>
            )}
          </div>

          <div ref={wrapRef} className="relative mt-2 w-full">
            <svg
              width={width}
              height={height}
              viewBox={`0 0 ${width} ${height}`}
              className="block w-full select-none"
              role="img"
              aria-label="Grafik pencairan dead stock bulanan"
              onMouseLeave={() => setHoverIdx(null)}
            >
              {[0, 0.5, 1].map((r) => {
                const y = padT + (1 - r) * plotH;
                return (
                  <g key={r}>
                    <line
                      x1={padL}
                      y1={y}
                      x2={width - padR}
                      y2={y}
                      stroke="var(--bos-border)"
                      strokeDasharray={r === 0 ? undefined : "3 3"}
                    />
                    <text
                      x={padL - 6}
                      y={y + 3.5}
                      textAnchor="end"
                      className="fill-muted-foreground font-mono text-[10px]"
                    >
                      {formatRpCompact(maxVal * r)}
                    </text>
                  </g>
                );
              })}

              {months.map((m, i) => {
                const cx = padL + i * groupW + groupW / 2;
                const hppY = toY(m.hppCair);
                const cashY = toY(m.estNetCash);
                const hppH = Math.max(0, padT + plotH - hppY);
                const cashH = Math.max(0, padT + plotH - cashY);
                const isHover = safeHover === i;

                return (
                  <g
                    key={m.month}
                    onMouseEnter={() => setHoverIdx(i)}
                    className="cursor-pointer"
                  >
                    <rect
                      x={padL + i * groupW}
                      y={padT}
                      width={groupW}
                      height={plotH + padB}
                      fill={isHover ? "var(--bos-surface-sub)" : "transparent"}
                      fillOpacity={isHover ? 0.5 : 0}
                    />
                    <rect
                      x={cx - barW - 2}
                      y={hppY}
                      width={barW}
                      height={hppH}
                      rx={3}
                      fill="#71717A"
                      fillOpacity={0.65}
                    />
                    <rect
                      x={cx + 2}
                      y={cashY}
                      width={barW}
                      height={cashH}
                      rx={3}
                      fill="#0284C7"
                    />
                    <text
                      x={cx}
                      y={height - 6}
                      textAnchor="middle"
                      className={`font-mono text-[10px] ${
                        isHover ? "fill-foreground font-semibold" : "fill-muted-foreground"
                      }`}
                    >
                      {m.label}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-secondary/45 px-3 py-2 text-[11.5px]">
          <span className="text-muted-foreground">
            6 bulan: <b className="font-mono text-foreground">{fmt.format(totalUnits)} pcs</b>
          </span>
          <span className="whitespace-nowrap font-mono font-semibold tabular-nums text-foreground">
            Kas Rp {formatRpCompact(totalCash)} · HPP Rp {formatRpCompact(totalHpp)}
          </span>
        </div>
      </CardContent>
    </Card>
  );
}
