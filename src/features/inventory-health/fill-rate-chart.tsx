"use client";

import { useEffect, useRef, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { InfoTip } from "@/components/info-tip";
import type { DailyFillRatePoint } from "@/domains/inventory-health/types";
import { formatDate } from "@/lib/format";

interface FillRateChartProps {
  data: DailyFillRatePoint[];
}

const fmt = new Intl.NumberFormat("id-ID");

export function FillRateChart({ data }: FillRateChartProps) {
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

  const safeHover = hoverIdx !== null && hoverIdx < data.length ? hoverIdx : null;
  const active = safeHover !== null ? data[safeHover] : data[data.length - 1] ?? null;

  const height = 196;
  const padL = 38;
  const padR = 14;
  const padT = 14;
  const padB = 26;
  const plotW = Math.max(width - padL - padR, 100);
  const plotH = height - padT - padB;
  const step = data.length > 1 ? plotW / (data.length - 1) : 0;

  const toX = (i: number) => padL + (data.length > 1 ? i * step : plotW / 2);
  const toY = (pct: number) => padT + (1 - Math.min(100, Math.max(0, pct)) / 100) * plotH;

  const winPath = data
    .map((d, i) => `${i === 0 ? "M" : "L"}${toX(i).toFixed(1)},${toY(d.winningPct).toFixed(1)}`)
    .join(" ");
  const allPath = data
    .map((d, i) => `${i === 0 ? "M" : "L"}${toX(i).toFixed(1)},${toY(d.allPct).toFixed(1)}`)
    .join(" ");
  const targetY = toY(90);
  const labelStride = data.length <= 15 ? 2 : data.length <= 35 ? 5 : 10;

  return (
    <Card className="py-0">
      <CardContent className="p-4">
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <InfoTip
              tip="Persentase permintaan harian yang langsung terpenuhi tanpa kehabisan stok. Garis biru = Winning & Cepat (>=3 pcs/hr); garis abu = Semua SKU; target sehat >= 90%."
              className="cursor-help"
            >
              <h2 className="text-[14px] font-semibold text-foreground">
                Fill Rate Harian
              </h2>
            </InfoTip>
            <div className="flex shrink-0 items-center gap-3 whitespace-nowrap text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <span className="h-0.5 w-3 bg-[var(--bos-accent)]" /> Winning
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-0.5 w-3 border-t border-dashed border-neutral-solid" /> Semua
              </span>
            </div>
          </div>
          {active && (
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-[11px] tabular-nums">
              <span className="font-medium text-foreground">{formatDate(active.date, false)}</span>
              <span className="font-semibold text-info">
                Winning {active.winningPct.toFixed(1)}%
              </span>
              <span className="text-muted-foreground">
                Semua {active.allPct.toFixed(1)}%
              </span>
              {active.unfulfilledUnits > 0 && (
                <span className="text-warning">
                  Kurang {fmt.format(active.unfulfilledUnits)} pcs
                </span>
              )}
            </div>
          )}
        </div>

        <div ref={wrapRef} className="relative mt-2 w-full">
          <svg
            width={width}
            height={height}
            viewBox={`0 0 ${width} ${height}`}
            className="block w-full select-none"
            role="img"
            aria-label="Grafik fill rate harian produk winning vs semua SKU"
            onMouseLeave={() => setHoverIdx(null)}
          >
            {[0, 50, 100].map((v) => {
              const y = toY(v);
              return (
                <g key={v}>
                  <line
                    x1={padL}
                    y1={y}
                    x2={width - padR}
                    y2={y}
                    stroke="var(--bos-border)"
                    strokeDasharray={v === 0 ? undefined : "3 3"}
                  />
                  <text
                    x={padL - 6}
                    y={y + 3.5}
                    textAnchor="end"
                    className="fill-muted-foreground font-mono text-[10px]"
                  >
                    {v}%
                  </text>
                </g>
              );
            })}

            <line
              x1={padL}
              y1={targetY}
              x2={width - padR}
              y2={targetY}
              stroke="#65A30D"
              strokeOpacity="0.65"
              strokeDasharray="4 3"
            />
            <text
              x={width - padR}
              y={targetY - 4}
              textAnchor="end"
              className="fill-success font-mono text-[9.5px]"
            >
              Target 90%
            </text>

            {allPath && (
              <path
                d={allPath}
                fill="none"
                stroke="#71717A"
                strokeWidth="1.5"
                strokeDasharray="4 3"
              />
            )}
            {winPath && (
              <path
                d={winPath}
                fill="none"
                stroke="#0284C7"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}

            {safeHover !== null && (
              <>
                <line
                  x1={toX(safeHover)}
                  y1={padT}
                  x2={toX(safeHover)}
                  y2={padT + plotH}
                  stroke="#0284C7"
                  strokeOpacity="0.35"
                  strokeDasharray="3 3"
                />
                <circle
                  cx={toX(safeHover)}
                  cy={toY(data[safeHover].winningPct)}
                  r={4}
                  fill="#0284C7"
                  stroke="#FFFFFF"
                  strokeWidth="1.5"
                />
              </>
            )}

            {data.map((d, i) => {
              const x = toX(i);
              const hitW = data.length > 1 ? step : plotW;
              const showLabel = i % labelStride === 0 || i === data.length - 1;
              const tooClose =
                i !== data.length - 1 &&
                data.length - 1 - i < Math.max(1, Math.floor(labelStride / 2));
              return (
                <g key={d.date} onMouseEnter={() => setHoverIdx(i)} className="cursor-pointer">
                  <rect
                    x={x - hitW / 2}
                    y={padT}
                    width={hitW}
                    height={plotH + padB}
                    fill="transparent"
                  />
                  {showLabel && !tooClose && (
                    <text
                      x={x}
                      y={height - 6}
                      textAnchor="middle"
                      className={`font-mono text-[10px] ${
                        safeHover === i ? "fill-foreground font-semibold" : "fill-muted-foreground"
                      }`}
                    >
                      {d.date.slice(8, 10)}/{d.date.slice(5, 7)}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>

        {active && active.topStockoutSkus.length > 0 && (
          <div className="mt-2 rounded-lg border border-warning-border bg-warning-muted/60 px-2.5 py-1.5 text-[11px] text-warning">
            <span className="font-semibold">Penyebab kosong ({formatDate(active.date, false)}):</span>{" "}
            {active.topStockoutSkus
              .map((s) => `${s.sku} (-${fmt.format(s.lostUnits)} pcs)`)
              .join(" · ")}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
