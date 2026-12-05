"use client";

import { useEffect, useRef, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { InfoTip } from "@/components/info-tip";
import type { DailyCapitalPoint } from "@/domains/inventory-health/types";
import { formatDate, formatRp, formatRpCompact } from "@/lib/format";

interface CapitalCompositionChartProps {
  data: DailyCapitalPoint[];
}

type ScopeMode = "all" | "no_fossil";
type UnitMode = "rp" | "pct";

export function CapitalCompositionChart({ data }: CapitalCompositionChartProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  const [scope, setScope] = useState<ScopeMode>("all");
  const [unit, setUnit] = useState<UnitMode>("rp");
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

  const rows = data.map((d) => {
    const deadShown =
      scope === "no_fossil" ? Math.max(0, d.deadValue - d.fossilValue) : d.deadValue;
    const totalShown = d.activeValue + d.slowValue + deadShown;
    if (unit === "pct") {
      const a = totalShown > 0 ? (d.activeValue / totalShown) * 100 : 0;
      const s = totalShown > 0 ? (d.slowValue / totalShown) * 100 : 0;
      const dead = totalShown > 0 ? (deadShown / totalShown) * 100 : 0;
      return {
        date: d.date,
        active: a,
        slow: s,
        dead,
        total: 100,
        rawActive: d.activeValue,
        rawSlow: d.slowValue,
        rawDead: deadShown,
        rawFossil: d.fossilValue,
      };
    }
    return {
      date: d.date,
      active: d.activeValue,
      slow: d.slowValue,
      dead: deadShown,
      total: totalShown,
      rawActive: d.activeValue,
      rawSlow: d.slowValue,
      rawDead: deadShown,
      rawFossil: d.fossilValue,
    };
  });

  const safeHover = hoverIdx !== null && hoverIdx < rows.length ? hoverIdx : null;
  const latest = rows[rows.length - 1] ?? null;
  const activeRow = safeHover !== null ? rows[safeHover] : latest;

  const maxY = unit === "pct" ? 100 : Math.max(...rows.map((r) => r.total), 1);
  const height = 220;
  const padL = 56;
  const padR = 16;
  const padT = 14;
  const padB = 26;
  const plotW = Math.max(width - padL - padR, 120);
  const plotH = height - padT - padB;
  const step = rows.length > 1 ? plotW / (rows.length - 1) : 0;

  const toX = (i: number) => padL + (rows.length > 1 ? i * step : plotW / 2);
  const toY = (v: number) => padT + (1 - Math.min(1, Math.max(0, v / maxY))) * plotH;

  function buildBandArea(
    lowerValues: number[],
    upperValues: number[],
  ): string {
    if (rows.length === 0) return "";
    const topPts = upperValues.map((v, i) => `${toX(i).toFixed(1)},${toY(v).toFixed(1)}`);
    const botPts = lowerValues
      .map((v, i) => `${toX(i).toFixed(1)},${toY(v).toFixed(1)}`)
      .reverse();
    return `M${topPts.join(" L")} L${botPts.join(" L")} Z`;
  }

  const zeroBase = rows.map(() => 0);
  const activeTop = rows.map((r) => r.active);
  const slowTop = rows.map((r) => r.active + r.slow);
  const deadTop = rows.map((r) => r.active + r.slow + r.dead);

  const areaActive = buildBandArea(zeroBase, activeTop);
  const areaSlow = buildBandArea(activeTop, slowTop);
  const areaDead = buildBandArea(slowTop, deadTop);

  const labelStride = rows.length <= 15 ? 2 : rows.length <= 35 ? 5 : 10;
  const ticks = [0, 0.5, 1];

  return (
    <Card className="py-0">
      <CardContent className="p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5">
              <InfoTip
                tip="Perkembangan nilai modal di gudang setiap hari: Stok Lancar (DOI <=30h), Lambat Laku (DOI >30h), dan Dead Stock (0 penjualan 30h). Gunakan Tanpa Fosil >90h untuk fokus pada perputaran modal aktif."
                className="cursor-help"
              >
                <h2 className="text-[14px] font-semibold text-foreground">
                  Komposisi Modal Gudang
                </h2>
              </InfoTip>
            </div>
            {activeRow && (
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums">
                <span className="font-medium text-foreground">
                  {formatDate(activeRow.date, false)}
                </span>
                <span className="inline-flex items-center gap-1 text-info">
                  <span className="size-2 rounded-full bg-[var(--bos-accent)]" />
                  Lancar Rp {formatRp(activeRow.rawActive)}
                </span>
                <span className="inline-flex items-center gap-1 text-warning">
                  <span className="size-2 rounded-full bg-warning-solid" />
                  Lambat Rp {formatRp(activeRow.rawSlow)}
                </span>
                <span className="inline-flex items-center gap-1 text-neutral">
                  <span className="size-2 rounded-full bg-neutral-solid" />
                  Dead Rp {formatRp(activeRow.rawDead)}
                </span>
                {scope === "no_fossil" && activeRow.rawFossil > 0 && (
                  <span className="text-muted-foreground">
                    · Tanpa fosil Rp {formatRpCompact(activeRow.rawFossil)}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Filter fosil stok"
              className="inline-flex items-center rounded-lg border border-border bg-secondary/70 p-0.5"
            >
              <button
                type="button"
                aria-pressed={scope === "all"}
                onClick={() => setScope("all")}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  scope === "all"
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Semua
              </button>
              <button
                type="button"
                aria-pressed={scope === "no_fossil"}
                onClick={() => setScope("no_fossil")}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  scope === "no_fossil"
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Tanpa Fosil &gt;90h
              </button>
            </div>

            <div
              role="group"
              aria-label="Satuan grafik komposisi"
              className="inline-flex items-center rounded-lg border border-border bg-secondary/70 p-0.5"
            >
              <button
                type="button"
                aria-pressed={unit === "rp"}
                onClick={() => setUnit("rp")}
                className={`rounded-md px-2.5 py-1 font-mono text-[11px] font-medium transition-colors ${
                  unit === "rp"
                    ? "bg-card text-[var(--bos-accent)] shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Rp
              </button>
              <button
                type="button"
                aria-pressed={unit === "pct"}
                onClick={() => setUnit("pct")}
                className={`rounded-md px-2.5 py-1 font-mono text-[11px] font-medium transition-colors ${
                  unit === "pct"
                    ? "bg-card text-[var(--bos-accent)] shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                %
              </button>
            </div>
          </div>
        </div>

        <div ref={wrapRef} className="relative mt-2 w-full">
          <svg
            width={width}
            height={height}
            viewBox={`0 0 ${width} ${height}`}
            className="block w-full select-none"
            role="img"
            aria-label="Grafik tren harian komposisi modal gudang"
            onMouseLeave={() => setHoverIdx(null)}
          >
            {ticks.map((r) => {
              const y = padT + (1 - r) * plotH;
              const label =
                unit === "pct"
                  ? `${Math.round(r * 100)}%`
                  : formatRpCompact(maxY * r);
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
                    {label}
                  </text>
                </g>
              );
            })}

            {areaDead && <path d={areaDead} fill="#71717A" fillOpacity="0.28" />}
            {areaSlow && <path d={areaSlow} fill="#D97706" fillOpacity="0.35" />}
            {areaActive && <path d={areaActive} fill="#0284C7" fillOpacity="0.45" />}

            {rows.length > 0 && (
              <>
                <path
                  d={activeTop.map((v, i) => `${i === 0 ? "M" : "L"}${toX(i).toFixed(1)},${toY(v).toFixed(1)}`).join(" ")}
                  fill="none"
                  stroke="#0284C7"
                  strokeWidth="1.75"
                />
                <path
                  d={slowTop.map((v, i) => `${i === 0 ? "M" : "L"}${toX(i).toFixed(1)},${toY(v).toFixed(1)}`).join(" ")}
                  fill="none"
                  stroke="#D97706"
                  strokeWidth="1.5"
                />
                <path
                  d={deadTop.map((v, i) => `${i === 0 ? "M" : "L"}${toX(i).toFixed(1)},${toY(v).toFixed(1)}`).join(" ")}
                  fill="none"
                  stroke="#71717A"
                  strokeWidth="1.25"
                />
              </>
            )}

            {safeHover !== null && (
              <line
                x1={toX(safeHover)}
                y1={padT}
                x2={toX(safeHover)}
                y2={padT + plotH}
                stroke="var(--bos-ink)"
                strokeOpacity="0.28"
                strokeDasharray="3 3"
              />
            )}

            {rows.map((r, i) => {
              const x = toX(i);
              const hitW = rows.length > 1 ? step : plotW;
              const isHover = safeHover === i;
              const showLabel =
                i % labelStride === 0 || i === rows.length - 1;
              const tooClose =
                i !== rows.length - 1 &&
                rows.length - 1 - i < Math.max(1, Math.floor(labelStride / 2));

              return (
                <g
                  key={r.date}
                  onMouseEnter={() => setHoverIdx(i)}
                  className="cursor-pointer"
                >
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
                        isHover ? "fill-foreground font-semibold" : "fill-muted-foreground"
                      }`}
                    >
                      {r.date.slice(8, 10)}/{r.date.slice(5, 7)}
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
