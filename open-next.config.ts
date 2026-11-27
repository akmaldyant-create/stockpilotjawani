import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import r2IncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/r2-incremental-cache";
import doQueue from "@opennextjs/cloudflare/overrides/queue/do-queue";
import doShardedTagCache from "@opennextjs/cloudflare/overrides/tag-cache/do-sharded-tag-cache";

// `/api/rop` memakai `revalidate = 60`, dan produk memanggil `revalidatePath`.
// Cache incremental ada di R2. Antrian Durable Object menghidupkan revalidasi
// berwaktu. Tag cache Durable Object menghidupkan revalidatePath.
// KV tidak dipakai: OpenNext menandai KV eventually consistent.
export default defineCloudflareConfig({
  incrementalCache: r2IncrementalCache,
  queue: doQueue,
  tagCache: doShardedTagCache({ baseShardSize: 12 }),
});
