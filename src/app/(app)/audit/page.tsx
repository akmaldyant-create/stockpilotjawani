"use client";

import { useState, useMemo } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ShieldAlert, ArrowDownRight, CheckCircle2 } from "lucide-react";
import { audits, type Severity, type Finding } from "./audit-data";
import { formatDate } from "@/lib/format";

const SEV: Record<Severity, { label: string; border: string; badge: string; text: string; bg: string }> = {
  critical: { label: "Critical", border: "border-l-red-500", badge: "bg-red-100 text-red-700 border-red-200", text: "text-red-700", bg: "bg-red-50/40" },
  high: { label: "High", border: "border-l-orange-500", badge: "bg-orange-100 text-orange-700 border-orange-200", text: "text-orange-700", bg: "bg-orange-50/40" },
  medium: { label: "Medium", border: "border-l-amber-400", badge: "bg-amber-100 text-amber-700 border-amber-200", text: "text-amber-700", bg: "" },
  low: { label: "Low", border: "border-l-slate-300", badge: "bg-slate-100 text-slate-600 border-slate-200", text: "text-slate-600", bg: "" },
};

const SEV_ORDER: Severity[] = ["critical", "high", "medium", "low"];

function FindingCard({ f }: { f: Finding }) {
  const s = SEV[f.severity];
  return (
    <Card className={`border-border/60 border-l-4 ${s.border} ${s.bg}`}>
      <CardContent className="py-3.5 px-4 space-y-2">
        <div className="flex items-start justify-between gap-3">
          <p className="font-semibold text-sm leading-snug">{f.title}</p>
          <Badge className={`shrink-0 ${s.badge}`}>{s.label}</Badge>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
          <span className="font-mono">{f.location}</span>
          <span className="px-1.5 py-0.5 rounded bg-muted text-[10px]">{f.category}</span>
          <span>conf {f.confidence}</span>
        </div>
        <div className="text-[13px] space-y-1.5 pt-0.5">
          <p><span className="font-medium text-foreground/80">Dampak: </span><span className="text-muted-foreground">{f.consequence}</span></p>
          <p><span className="font-medium text-green-700">Fix: </span><span className="text-muted-foreground">{f.fix}</span></p>
          {f.note && <p className="text-[12px] italic text-muted-foreground/80">Catatan: {f.note}</p>}
        </div>
      </CardContent>
    </Card>
  );
}

export default function AuditPage() {
  const report = audits[0];
  const [filter, setFilter] = useState<Severity | "all">("all");

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: report.findings.length, critical: 0, high: 0, medium: 0, low: 0 };
    for (const f of report.findings) c[f.severity]++;
    return c;
  }, [report.findings]);

  const visible = filter === "all" ? report.findings : report.findings.filter((f) => f.severity === filter);

  return (
    <div className="space-y-5 max-w-4xl pb-10">
      {/* Header */}
      <div className="flex items-start gap-3">
        <div className="mt-0.5 shrink-0 rounded-lg bg-red-50 p-2 text-red-600">
          <ShieldAlert className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <h1 className="text-lg md:text-[22px] font-semibold tracking-tight">Audit Warehouse — {report.title}</h1>
          <p className="text-[12px] text-muted-foreground mt-0.5">
            {formatDate(report.date)} • {report.method}
          </p>
          <p className="text-[11px] text-muted-foreground/80 mt-1">Scope: {report.scopeCommit}</p>
        </div>
      </div>

      {/* Summary stats */}
      <div className="grid gap-3 grid-cols-2 md:grid-cols-4">
        <Card className="border-border/60">
          <CardContent className="py-3 px-3.5">
            <p className="text-xs text-muted-foreground">Terverifikasi</p>
            <p className="text-[22px] font-semibold tracking-tight mt-1">
              {report.confirmedCount} <span className="text-sm font-normal text-muted-foreground">/ {report.rawCount} mentah</span>
            </p>
          </CardContent>
        </Card>
        {(["critical", "high", "medium"] as Severity[]).map((sev) => (
          <Card key={sev} className={`border-border/60 ${counts[sev] > 0 && sev !== "medium" ? SEV[sev].bg : ""}`}>
            <CardContent className="py-3 px-3.5">
              <p className={`text-xs ${counts[sev] > 0 && sev === "critical" ? "text-red-600" : counts[sev] > 0 && sev === "high" ? "text-orange-600" : "text-muted-foreground"}`}>{SEV[sev].label}</p>
              <p className={`text-[22px] font-semibold tracking-tight mt-1 ${counts[sev] > 0 ? SEV[sev].text : ""}`}>{counts[sev]}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Verdict */}
      <section className="space-y-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Putusan</h2>
        <Card className="border-border/60">
          <CardContent className="py-4 px-4 space-y-2.5 text-[13px] leading-relaxed text-foreground/90">
            {report.verdict.map((p, i) => <p key={i}>{p}</p>)}
          </CardContent>
        </Card>
      </section>

      {/* Flow */}
      <section className="space-y-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Alur stok end-to-end</h2>
        <Card className="border-border/60">
          <CardContent className="py-4 px-4 space-y-3">
            <pre className="text-[10px] md:text-[11px] leading-tight overflow-x-auto bg-muted/50 rounded-lg p-3 font-mono">{report.flowDiagram}</pre>
            <div className="space-y-2.5">
              {report.flowNotes.map((n, i) => (
                <div key={i} className="text-[13px]">
                  <span className="font-medium">{n.title}: </span>
                  <span className="text-muted-foreground">{n.body}</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </section>

      {/* Findings */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Temuan terverifikasi</h2>
          <div className="flex flex-wrap gap-1.5">
            <button
              onClick={() => setFilter("all")}
              className={`text-[12px] px-2.5 py-1 rounded-full border transition-colors ${filter === "all" ? "bg-foreground text-background border-foreground" : "border-input hover:bg-muted"}`}
            >
              Semua ({counts.all})
            </button>
            {SEV_ORDER.map((sev) => (
              <button
                key={sev}
                onClick={() => setFilter(sev)}
                className={`text-[12px] px-2.5 py-1 rounded-full border transition-colors ${filter === sev ? `${SEV[sev].badge} border` : "border-input hover:bg-muted"}`}
              >
                {SEV[sev].label} ({counts[sev]})
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-2.5">
          {visible.map((f, i) => <FindingCard key={i} f={f} />)}
        </div>
      </section>

      {/* Opname assessment */}
      <section className="space-y-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Stock Opname — penilaian proses</h2>
        <Card className="border-border/60">
          <CardContent className="py-4 px-4 space-y-3">
            {report.opnameAssessment.map((n, i) => (
              <div key={i} className="text-[13px]">
                <p className="font-medium">{n.title}</p>
                <p className="text-muted-foreground mt-0.5">{n.body}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      </section>

      {/* Recommendations */}
      <section className="space-y-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground flex items-center gap-1.5">
          <ArrowDownRight className="h-4 w-4" /> Rekomendasi proses (ranked by ROI)
        </h2>
        <div className="space-y-2.5">
          {report.recommendations.map((n, i) => (
            <Card key={i} className="border-border/60">
              <CardContent className="py-3.5 px-4 text-[13px]">
                <p className="font-semibold">{n.title}</p>
                <p className="text-muted-foreground mt-1">{n.body}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      {/* Do not touch */}
      <Card className="border-green-200 bg-green-50/40">
        <CardContent className="py-4 px-4">
          <p className="text-sm font-semibold text-green-700 flex items-center gap-1.5">
            <CheckCircle2 className="h-4 w-4" /> Sudah fine — jangan diutak-atik
          </p>
          <p className="text-[13px] text-muted-foreground mt-1.5">{report.doNotTouch}</p>
        </CardContent>
      </Card>
    </div>
  );
}
