"use client";

import { useEffect, useRef, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { InfoTip } from "@/components/info-tip";
import type { DailyPoQualityPoint } from "@/domains/inventory-health/types";
import { formatDate, formatRpCompact } from "@/lib/format";

interface PoStuckOverrideChartProps {
  data: DailyPoQualityPoint[];
}

export function PoStuckOverrideChart({ data }: PoStuckOverrideChartProps) {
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

  const maxPct = Math.max(
    25,
    ...data.map((d) => Math.max(d.stuckPct ?? 0, d.overridePct ?? 0)),
  );
  const ceilMax = Math.min(100, Math.ceil(maxPct / 10) * 10);

  const height = 196;
  const padL = 38;
  const padR = 14;
  const padT = 14;
  const padB = 26;
  const plotW = Math.max(width - padL - padR, 100);
  const plotH = height - padT - padB;
  const step = data.length > 1 ? plotW / (data.length - 1) : 0;

  const toX = (i: number) => padL + (data.length > 1 ? i * step : plotW / 2);
  const toY = (pct: number) => padT + (1 - Math.min(ceilMax, Math.max(0, pct)) / ceilMax) * plotH;

  function buildLine(getter: (d: DailyPoQualityPoint) => number | null): string {
    const parts: string[] = [];
    data.forEach((d, i) => {
      const v = getter(d);
      if (v === null) return;
      parts.push(`${parts.length === 0 ? "M" : "L"}${toX(i).toFixed(1)},${toY(v).toFixed(1)}`);
    });
    return parts.join(" ");
  }

  const stuckPath = buildLine((d) => d.stuckPct);
  const overridePath = buildLine((d) => d.overridePct);
  const targetY = toY(10);
  const labelStride = data.length <= 15 ? 2 : data.length <= 35 ? 5 : 10;

  return (
    <Card className="py-0">
      <CardContent className="p-4">
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <InfoTip
              tip="% Rp PO Nyangkut dihitung dari batch PO yang sudah matang >=14 hari dalam jendela 30 hari bergulir dan terjual <50%. Garis kuning = % nilai PO Override (di luar/di atas saran ROP)."
              className="cursor-help"
            >
              <h2 className="text-[14px] font-semibold text-foreground">
                PO Nyangkut &amp; Override
              </h2>
            </InfoTip>
            <div className="flex shrink-0 items-center gap-3 whitespace-nowrap text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <span className="h-0.5 w-3 bg-danger-solid" /> Nyangkut
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-0.5 w-3 bg-warning-solid" /> Override
              </span>
            </div>
          </div>
          {active && (
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-[11px] tabular-nums">
              <span className="font-medium text-foreground">{formatDate(active.date, false)}</span>
              <span className="font-semibold text-danger">
                Nyangkut {active.stuckPct != null ? `${active.stuckPct.toFixed(1)}%` : "–"}
                {active.stuckValue > 0 ? ` (Rp ${formatRpCompact(active.stuckValue)})` : ""}
              </span>
              <span className="font-semibold text-warning">
                Override {active.overridePct != null ? `${active.overridePct.toFixed(1)}%` : "–"}
                {active.overrideValue > 0 ? ` (Rp ${formatRpCompact(active.overrideValue)})` : ""}
              </span>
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
            aria-label="Grafik persentase PO nyangkut dan PO override harian"
            onMouseLeave={() => setHoverIdx(null)}
          >
            {[0, Math.round(ceilMax / 2), ceilMax].map((v) => {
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

            {10 <= ceilMax && (
              <>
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
                  Target &lt;10%
                </text>
              </>
            )}

            {overridePath && (
              <path
                d={overridePath}
                fill="none"
                stroke="#D97706"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
            {stuckPath && (
              <path
                d={stuckPath}
                fill="none"
                stroke="#DC2626"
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
                  stroke="var(--bos-ink)"
                  strokeOpacity="0.28"
                  strokeDasharray="3 3"
                />
                {data[safeHover].stuckPct !== null && (
                  <circle
                    cx={toX(safeHover)}
                    cy={toY(data[safeHover].stuckPct!)}
                    r={4}
                    fill="#DC2626"
                    stroke="#FFFFFF"
                    strokeWidth="1.5"
                  />
                )}
                {data[safeHover].overridePct !== null && (
                  <circle
                    cx={toX(safeHover)}
                    cy={toY(data[safeHover].overridePct!)}
                    r={3.5}
                    fill="#D97706"
                    stroke="#FFFFFF"
                    strokeWidth="1.5"
                  />
                )}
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
      </CardContent>
    </Card>
  );
}
