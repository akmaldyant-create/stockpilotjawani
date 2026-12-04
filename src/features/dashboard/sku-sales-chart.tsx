"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, TrendingUp } from "lucide-react";
import type { DailySalesPoint } from "@/domains/rop/daily-sales-series";
import { formatDate } from "@/lib/format";
import type { RopResult } from "./types";

interface SkuSalesChartProps {
  data: DailySalesPoint[];
  loading: boolean;
  error: boolean;
  smartAvg: number;
  unit: string;
  momentum: RopResult["momentum"];
  onRetry: () => void;
}

type RangeDays = 7 | 14 | 30;

const RANGE_OPTIONS: RangeDays[] = [7, 14, 30];
const fmt = new Intl.NumberFormat("id-ID");

export function SkuSalesChart({
  data,
  loading,
  error,
  smartAvg,
  unit,
  momentum,
  onRetry,
}: SkuSalesChartProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(400);
  const [range, setRange] = useState<RangeDays>(14);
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
  }, [loading, error]);

  const visibleData = data.slice(-range);
  const safeHoverIdx = hoverIdx !== null && hoverIdx < visibleData.length ? hoverIdx : null;

  const totalSold = visibleData.reduce((sum, d) => sum + d.quantity, 0);
  const peak = visibleData.reduce((best, d) => Math.max(best, d.quantity), 0);
  const max = Math.max(...visibleData.map((d) => d.quantity), smartAvg > 0 ? smartAvg : 0, 1);

  const height = 152;
  const padL = 32;
  const padR = 14;
  const padT = 14;
  const padB = 24;
  const plotW = Math.max(width - padL - padR, 80);
  const plotH = height - padT - padB;
  const step = visibleData.length > 1 ? plotW / (visibleData.length - 1) : 0;

  const pts = visibleData.map((d, i) => ({
    x: padL + (visibleData.length > 1 ? i * step : plotW / 2),
    y: padT + (1 - d.quantity / max) * plotH,
    d,
  }));

  const linePath = pts
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ");
  const areaPath =
    pts.length > 0
      ? `${linePath} L${pts[pts.length - 1].x.toFixed(1)},${padT + plotH} L${pts[0].x.toFixed(1)},${padT + plotH} Z`
      : "";

  const ticks = [0, 0.5, 1];
  const hovered = safeHoverIdx !== null ? pts[safeHoverIdx] : null;
  const labelStride = range === 7 ? 1 : range === 14 ? 2 : 6;
  const wmaY = smartAvg > 0 ? padT + (1 - smartAvg / max) * plotH : null;

  const momentumLabel =
    momentum === "rising" ? "Naik" : momentum === "falling" ? "Turun" : "Stabil";

  return (
    <div className="rounded-xl border border-border bg-card p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-1.5 text-[12.5px] font-semibold text-foreground">
            <TrendingUp className="size-3.5 text-[#0284C7]" aria-hidden="true" />
            Tren Penjualan Harian
          </h3>
          <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
            Momentum: {momentumLabel}
          </p>
        </div>
        <div
          role="group"
          aria-label="Pilih rentang hari grafik"
          className="inline-flex items-center rounded-lg border border-border bg-background/70 p-0.5"
        >
          {RANGE_OPTIONS.map((opt) => {
            const active = range === opt;
            return (
              <button
                key={opt}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setRange(opt);
                  setHoverIdx(null);
                }}
                className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-medium transition-colors ${
                  active
                    ? "bg-card text-[#0284C7] shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {opt}h
              </button>
            );
          })}
        </div>
      </div>

      {loading ? (
        <div className="mt-2.5 flex h-[176px] items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-background/40 text-[12px] text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
          Memuat grafik penjualan…
        </div>
      ) : error ? (
        <div className="mt-2.5 flex h-[176px] flex-col items-center justify-center gap-2 rounded-lg border border-danger-border bg-danger-muted/50 px-3 text-center text-[12px] text-danger">
          <span>Gagal memuat grafik penjualan.</span>
          <button
            type="button"
            onClick={onRetry}
            className="rounded-lg border border-danger-border bg-card px-2.5 py-1 text-[11.5px] font-medium text-danger hover:bg-danger-muted"
          >
            Coba lagi
          </button>
        </div>
      ) : (
        <>
          <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground">
            {hovered ? (
              <span className="font-mono text-foreground tabular-nums">
                {formatDate(hovered.d.date, false)} ·{" "}
                <strong className="text-[#0284C7]">{fmt.format(hovered.d.quantity)}</strong> {unit}
              </span>
            ) : totalSold > 0 ? (
              <span className="font-mono tabular-nums">
                Total {fmt.format(totalSold)} {unit} · Puncak {fmt.format(peak)}/hr
              </span>
            ) : (
              <span>Belum ada penjualan dalam {range} hari terakhir</span>
            )}
          </div>

          <div ref={wrapRef} className="relative mt-1 w-full">
            <svg
              width={width}
              height={height}
              viewBox={`0 0 ${width} ${height}`}
              className="block w-full select-none"
              role="img"
              aria-label={`Grafik tren penjualan harian ${range} hari`}
              onMouseLeave={() => setHoverIdx(null)}
            >
              <defs>
                <linearGradient id="skuSalesSkyArea" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#0284C7" stopOpacity="0.16" />
                  <stop offset="100%" stopColor="#0284C7" stopOpacity="0" />
                </linearGradient>
              </defs>

              {ticks.map((r) => {
                const y = padT + (1 - r) * plotH;
                const val = Math.round(max * r);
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
                      {fmt.format(val)}
                    </text>
                  </g>
                );
              })}

              {wmaY !== null && (
                <g>
                  <line
                    x1={padL}
                    y1={wmaY}
                    x2={width - padR}
                    y2={wmaY}
                    stroke="var(--bos-ink-muted)"
                    strokeOpacity="0.5"
                    strokeDasharray="4 3"
                  />
                  <text
                    x={width - padR}
                    y={Math.max(wmaY - 4, padT + 9)}
                    textAnchor="end"
                    className="fill-muted-foreground font-mono text-[9.5px]"
                  >
                    WMA {smartAvg.toFixed(1)}
                  </text>
                </g>
              )}

              {areaPath && <path d={areaPath} fill="url(#skuSalesSkyArea)" />}
              {linePath && (
                <path
                  d={linePath}
                  fill="none"
                  stroke="#0284C7"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}

              {hovered && (
                <line
                  x1={hovered.x}
                  y1={padT}
                  x2={hovered.x}
                  y2={padT + plotH}
                  stroke="#0284C7"
                  strokeOpacity="0.35"
                  strokeDasharray="3 3"
                />
              )}

              {pts.map((p, i) => {
                const isHover = safeHoverIdx === i;
                const hitW = visibleData.length > 1 ? step : plotW;
                const showDot = range !== 30 || isHover || p.d.quantity > 0;
                const showXLabel =
                  i % labelStride === 0 || i === pts.length - 1;
                // Hindari tabrakan label terakhir dengan label sebelumnya di 14h / 30h
                const tooCloseToEnd =
                  i !== pts.length - 1 &&
                  pts.length - 1 - i < Math.max(1, Math.floor(labelStride / 2));

                return (
                  <g
                    key={p.d.date}
                    onMouseEnter={() => setHoverIdx(i)}
                    className="cursor-pointer"
                  >
                    <rect
                      x={p.x - hitW / 2}
                      y={padT}
                      width={hitW}
                      height={plotH + padB}
                      fill="transparent"
                    />
                    {isHover && (
                      <circle cx={p.x} cy={p.y} r={8} fill="#0284C7" fillOpacity={0.14} />
                    )}
                    {showDot && (
                      <circle
                        cx={p.x}
                        cy={p.y}
                        r={isHover ? 4.5 : range === 30 ? 2 : 3}
                        fill={isHover ? "#0284C7" : "#FFFFFF"}
                        stroke="#0284C7"
                        strokeWidth="2"
                      />
                    )}
                    {showXLabel && !tooCloseToEnd && (
                      <text
                        x={p.x}
                        y={height - 6}
                        textAnchor="middle"
                        className={`font-mono text-[10px] ${
                          isHover ? "fill-foreground font-medium" : "fill-muted-foreground"
                        }`}
                      >
                        {p.d.date.slice(8, 10)}/{p.d.date.slice(5, 7)}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>
        </>
      )}
    </div>
  );
}
