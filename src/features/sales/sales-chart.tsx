"use client";

import { useEffect, useRef, useState } from "react";
import { BarChart3 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate } from "@/lib/format";

export interface DailyTotal {
  date: string;
  quantity: number;
}

const fmt = new Intl.NumberFormat("id-ID");

export function SalesChart({ data }: { data: DailyTotal[] }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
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

  const max = Math.max(...data.map((d) => d.quantity), 1);
  const height = 196;
  const padL = 42;
  const padR = 16;
  const padT = 16;
  const padB = 26;
  const plotW = Math.max(width - padL - padR, 80);
  const plotH = height - padT - padB;
  const step = data.length > 1 ? plotW / (data.length - 1) : 0;

  const pts = data.map((d, i) => ({
    x: padL + (data.length > 1 ? i * step : plotW / 2),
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
  const hovered = hoverIdx != null ? pts[hoverIdx] : null;
  const labelStride = width < 520 && data.length > 8 ? 2 : 1;

  return (
    <Card className="rounded-2xl border border-border/60 py-0 gap-0">
      <CardHeader className="flex flex-row items-center justify-between px-4 pt-3.5 pb-1 md:px-5">
        <CardTitle className="flex items-center gap-1.5 text-[13.5px] font-semibold">
          <BarChart3 className="h-4 w-4 text-[#0284C7]" aria-hidden="true" />
          Trend Sales 14 Hari
        </CardTitle>
        {hovered ? (
          <span className="font-mono text-xs text-foreground tabular-nums">
            {formatDate(hovered.d.date, false)} · <strong className="text-[#0284C7]">{fmt.format(hovered.d.quantity)}</strong> unit
          </span>
        ) : (
          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
            Puncak {fmt.format(max)} unit/hari
          </span>
        )}
      </CardHeader>
      <CardContent className="px-4 pb-3.5 pt-1 md:px-5">
        <div ref={wrapRef} className="relative w-full">
          <svg
            width={width}
            height={height}
            viewBox={`0 0 ${width} ${height}`}
            className="block w-full select-none"
            role="img"
            aria-label="Grafik tren penjualan 14 hari"
            onMouseLeave={() => setHoverIdx(null)}
          >
            <defs>
              <linearGradient id="salesSkyArea" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#0284C7" stopOpacity="0.16" />
                <stop offset="100%" stopColor="#0284C7" stopOpacity="0" />
              </linearGradient>
            </defs>

            {/* Horizontal grid & Y-axis ticks */}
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
                    x={padL - 8}
                    y={y + 3.5}
                    textAnchor="end"
                    className="fill-muted-foreground font-mono text-[10px]"
                  >
                    {fmt.format(val)}
                  </text>
                </g>
              );
            })}

            {/* Area fill & Sky Blue line */}
            {areaPath && <path d={areaPath} fill="url(#salesSkyArea)" />}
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

            {/* Vertical hover guide */}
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

            {/* Points, X labels & hover hitboxes */}
            {pts.map((p, i) => {
              const isHover = hoverIdx === i;
              const hitW = data.length > 1 ? step : plotW;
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
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={isHover ? 4.5 : 3}
                    fill={isHover ? "#0284C7" : "#FFFFFF"}
                    stroke="#0284C7"
                    strokeWidth="2"
                  />
                  {(i % labelStride === 0 || i === pts.length - 1) && (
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
      </CardContent>
    </Card>
  );
}
