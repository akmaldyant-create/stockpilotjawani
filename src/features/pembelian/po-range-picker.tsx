"use client";

import React from "react";
import { Calendar } from "lucide-react";
import { Button } from "@/components/ui/button";
import { todayStr } from "./types";

interface PoRangePickerProps {
  from: string;
  to: string;
  emptyLabel: string;
  onChange: (from: string, to: string) => void;
  onClear: () => void;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const DAYS = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];

function formatShort(value: string) {
  const d = new Date(value + "T00:00:00");
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

function toIsoDate(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function PoRangePicker({ from, to, emptyLabel, onChange, onClear }: PoRangePickerProps) {
  const [open, setOpen] = React.useState(false);
  const [anchor, setAnchor] = React.useState<string | null>(null);
  const start = from ? new Date(from + "T00:00:00") : new Date();
  const [cursor, setCursor] = React.useState(new Date(start.getFullYear(), start.getMonth(), 1));

  const label = !from && !to
    ? emptyLabel
    : from === to
      ? (from === todayStr() ? "Hari ini" : formatShort(from))
      : `${formatShort(from)} – ${formatShort(to)}`;

  const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
  const pad = (first.getDay() + 6) % 7;
  const count = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
  const cells: Array<Date | null> = Array(pad).fill(null);
  for (let day = 1; day <= count; day += 1) {
    cells.push(new Date(cursor.getFullYear(), cursor.getMonth(), day));
  }

  return (
    <div className="relative ml-auto">
      <Button type="button" variant="outline" className="h-8 gap-2 px-2.5 text-[12px] font-medium" onClick={() => setOpen((v) => !v)}>
        <Calendar className="h-3.5 w-3.5" />
        {label}
      </Button>
      {open && (
        <>
          <button
            type="button"
            className="fixed inset-0 z-30"
            aria-label="Tutup kalender"
            onClick={() => { setOpen(false); setAnchor(null); }}
          />
          <div className="absolute right-0 top-9 z-40 w-[280px] rounded-xl border border-border bg-card p-3 shadow-xs">
            <div className="mb-2 flex items-center justify-between">
              <button
                type="button"
                className="rounded-md px-2 py-1 hover:bg-muted"
                onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}
              >
                ‹
              </button>
              <span className="text-[13px] font-semibold">
                {MONTHS[cursor.getMonth()]} {cursor.getFullYear()}
              </span>
              <button
                type="button"
                className="rounded-md px-2 py-1 hover:bg-muted"
                onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}
              >
                ›
              </button>
            </div>
            <div className="grid grid-cols-7 text-center text-[10px] font-semibold text-muted-foreground">
              {DAYS.map((d) => <span key={d} className="py-1">{d}</span>)}
            </div>
            <div className="grid grid-cols-7">
              {cells.map((day, index) => day ? (
                <button
                  key={toIsoDate(day)}
                  type="button"
                  className={`mx-auto my-0.5 grid size-8 place-items-center rounded-full text-[12px] ${
                    toIsoDate(day) === from || toIsoDate(day) === to || (toIsoDate(day) > from && toIsoDate(day) < to)
                      ? "bg-primary font-semibold text-white"
                      : "hover:bg-muted"
                  }`}
                  onClick={() => {
                    const picked = toIsoDate(day);
                    if (!anchor) {
                      setAnchor(picked);
                      onChange(picked, picked);
                      return;
                    }
                    const rangeStart = picked < anchor ? picked : anchor;
                    const rangeEnd = picked < anchor ? anchor : picked;
                    onChange(rangeStart, rangeEnd);
                    setAnchor(null);
                    setOpen(false);
                  }}
                >
                  {day.getDate()}
                </button>
              ) : <span key={`e-${index}`} />)}
            </div>
            <p className="mt-2 text-[11px] text-muted-foreground">Klik satu tanggal, atau dua tanggal untuk rentang.</p>
            <button
              type="button"
              className="mt-2 h-7 px-1 text-[12px] font-medium text-primary"
              onClick={() => { onClear(); setAnchor(null); setOpen(false); }}
            >
              {emptyLabel === "Semua tanggal" ? "Tampilkan semua" : "Reset ke hari ini"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
