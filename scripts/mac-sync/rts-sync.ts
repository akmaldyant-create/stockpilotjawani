// Env di-load via flag --env-file flags (lihat plist). Native Node 20.6+, no dotenv dep.
import { doSync } from "../../src/lib/rts-sync";

const FONNTE_TARGET = "6281388309274";
const FONNTE_URL = "https://api.fonnte.com/send";

async function notifyError(message: string) {
  const token = process.env.FONNTE_API_TOKEN;
  if (!token) {
    console.error("FONNTE_API_TOKEN kosong, ga bisa kirim notif");
    return;
  }
  try {
    const body = new URLSearchParams({ target: FONNTE_TARGET, message });
    const res = await fetch(FONNTE_URL, {
      method: "POST",
      headers: { Authorization: token, "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const text = await res.text().catch(() => "");
    console.error(`Fonnte notify status=${res.status} body=${text.slice(0, 200)}`);
  } catch (err) {
    console.error("Fonnte notify exception:", err);
  }
}

(async () => {
  try {
    const stats = await doSync({
      backfill: true,
      backfillCutoff: new Date("2026-04-01T00:00:00.000Z"),
    });
    console.log(JSON.stringify(stats));
    process.exit(0);
  } catch (err) {
    const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    console.error("RTS sync crashed:", msg);
    await notifyError(`🚨 Stockpilot RTS sync GAGAL\n\n${msg}\n\nHost: Mac Mini\nCek log: ~/Library/Logs/stockpilot-rts-sync.stderr.log`);
    process.exit(1);
  }
})();
