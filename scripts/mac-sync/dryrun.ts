// Verifikasi read-only: doSync({dryRun:true}) — fetch + partition TANPA tulisan.
// npx tsx --env-file=.env --env-file=.env.local scripts/mac-sync/dryrun.ts
import { doSync } from "../../src/lib/rts-sync";

const TARGET = process.argv[2] ?? "3067662600340369";

(async () => {
  const r = (await doSync({ dryRun: true })) as Record<string, unknown> & {
    toCreateResis?: string[]; wouldDeleteResis?: string[];
  };
  const createResis = r.toCreateResis ?? [];
  console.log(JSON.stringify({
    fetchComplete: r.fetchComplete,
    stoppedBy: r.stoppedBy,
    pages: r.pages,
    unique: r.unique,
    fetched: r.fetched,
    wouldCreate: r.wouldCreate,
    wouldFullUpdate: r.wouldFullUpdate,
    wouldTouch: r.wouldTouch,
    wouldDelete: r.wouldDelete,
    skippedNotArrived: r.skippedNotArrived,
    skippedNoWarehouse: r.skippedNoWarehouse,
    skippedNoMapping: r.skippedNoMapping,
    targetInCreate: createResis.includes(TARGET),
    sampleCreateResis: createResis.slice(0, 10),
    sampleDeleteResis: (r.wouldDeleteResis ?? []).slice(0, 10),
  }, null, 2));
  process.exit(0);
})().catch((e) => { console.error("ERR:", e); process.exit(1); });
