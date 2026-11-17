"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ScalevHistoryChoice } from "@/lib/scalev-mapping-history";

const OPTIONS: { value: ScalevHistoryChoice; label: string }[] = [
  { value: "new-only", label: "Tidak, hanya pesanan baru (default)" },
  { value: "all-history", label: "Ya, koreksi semua pesanan lama" },
  { value: "from-date", label: "Ya, mulai tanggal" },
];

export function ScalevHistoryScopeDialog({
  itemLabel,
  choice,
  fromDate,
  saving,
  notice,
  onChoiceChange,
  onFromDateChange,
  onCancel,
  onConfirm,
}: {
  itemLabel: string;
  choice: ScalevHistoryChoice;
  fromDate: string;
  saving: boolean;
  notice?: string;
  onChoiceChange: (choice: ScalevHistoryChoice) => void;
  onFromDateChange: (value: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="scalev-history-title"
        className="bg-card mx-4 w-full max-w-md rounded-xl p-6 shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <h3 id="scalev-history-title" className="text-lg font-bold">
          Berlaku juga untuk pesanan lama?
        </h3>
        <div className="mt-1 mb-4 space-y-2">
          <p className="text-sm text-muted-foreground">
            Item: <span className="font-medium break-words text-foreground">{itemLabel}</span>
          </p>
          {notice ? <p className="text-sm text-muted-foreground">{notice}</p> : null}
        </div>
        <div className="space-y-2">
          {OPTIONS.map((option) => {
            const selected = choice === option.value;
            return (
              <div
                key={option.value}
                className={`rounded-lg border p-3 ${selected ? "border-primary bg-indigo-muted" : "border-border"}`}
              >
                <label className="flex cursor-pointer items-start gap-3">
                  <input
                    type="radio"
                    name="scalev-history-scope"
                    className="mt-1 shrink-0 accent-primary"
                    checked={selected}
                    onChange={() => onChoiceChange(option.value)}
                  />
                  <span className="min-w-0 text-sm leading-5">{option.label}</span>
                </label>
                {option.value === "from-date" ? (
                  <div className="mt-2 pl-7">
                    <Input
                      type="date"
                      aria-label="Tanggal mulai koreksi"
                      value={fromDate}
                      disabled={!selected || saving}
                      onChange={(event) => onFromDateChange(event.target.value)}
                      className="h-9 w-full"
                    />
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
        <div className="mt-4 flex gap-2">
          <Button
            type="button"
            className="flex-1"
            disabled={saving || (choice === "from-date" && !fromDate)}
            onClick={onConfirm}
          >
            {saving ? "Menyimpan..." : "Simpan"}
          </Button>
          <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>
            Batal
          </Button>
        </div>
      </div>
    </div>
  );
}
