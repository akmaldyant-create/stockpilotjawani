import { prisma } from "@/lib/prisma";

// Runtime toggle hard stock-gate (packing-scan). Disimpan di KV MengantarSyncState
// (tabel generik key/value yang sudah ada — zero schema change di DB shared).
// Absent = ON. Env STOCK_GATE=off tetap jadi kill-switch level-deploy (override DB).
// Kalau nanti ada setting runtime ke-3, ekstrak ke tabel AppSetting proper.
const KEY = "stock_gate";

export async function isStockGateOn(): Promise<boolean> {
  if (process.env.STOCK_GATE === "off") return false;
  const row = await prisma.mengantarSyncState.findUnique({ where: { key: KEY } });
  return row?.value !== "off";
}

export async function setStockGate(on: boolean): Promise<void> {
  const value = on ? "on" : "off";
  await prisma.mengantarSyncState.upsert({
    where: { key: KEY },
    create: { key: KEY, value },
    update: { value },
  });
}
