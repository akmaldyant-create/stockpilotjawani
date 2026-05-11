// Env di-load via flag --env-file=.env.local (lihat plist). Native Node 20.6+, no dotenv dep.
import { doSync } from "../../src/lib/rts-sync";

(async () => {
  const stats = await doSync({
    backfill: true,
    backfillCutoff: new Date("2026-04-01T00:00:00.000Z"),
  });
  console.log(JSON.stringify(stats));
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
