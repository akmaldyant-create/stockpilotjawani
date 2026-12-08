#!/usr/bin/env node
/**
 * One-off migration script to copy existing PO attachments from Supabase Storage (`po-attachments`)
 * into Cloudflare R2 (`_stokin-po-attachments/<path>`).
 *
 * Dry-run by default. Pass `--apply` to upload objects to R2.
 *
 * Required env vars:
 * - NEXT_PUBLIC_SUPABASE_URL
 * - SUPABASE_SERVICE_ROLE_KEY
 * - CLOUDFLARE_ACCOUNT_ID (required for --apply)
 * - CLOUDFLARE_API_TOKEN (required for --apply)
 * - R2_BUCKET_NAME (defaults to "stockpilot-inc-cache-production-apac")
 */

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()?.replace(/\/+$/, "");
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
const CF_ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
const CF_API_TOKEN = process.env.CLOUDFLARE_API_TOKEN?.trim();
const R2_BUCKET = process.env.R2_BUCKET_NAME?.trim() || "stockpilot-inc-cache-production-apac";
const SUPABASE_BUCKET = "po-attachments";
const R2_PREFIX = "_stokin-po-attachments/";
const APPLY = process.argv.includes("--apply");

function requireEnv(name, value) {
  if (!value) {
    console.error(`Missing required environment variable: ${name}`);
    process.exit(1);
  }
}

async function listSupabaseFolder(prefix = "") {
  const objects = [];
  let offset = 0;
  const limit = 100;

  while (true) {
    const res = await fetch(`${SUPABASE_URL}/storage/v1/object/list/${SUPABASE_BUCKET}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
        apikey: SUPABASE_SERVICE_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ prefix, limit, offset, sortBy: { column: "name", order: "asc" } }),
    });
    if (!res.ok) {
      throw new Error(`Supabase list failed (${res.status}): ${await res.text()}`);
    }
    const items = await res.json();
    if (!Array.isArray(items) || items.length === 0) break;

    for (const item of items) {
      const fullPath = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.id === null) {
        objects.push(...(await listSupabaseFolder(fullPath)));
      } else {
        objects.push({
          path: fullPath,
          mimeType: item.metadata?.mimetype || "application/octet-stream",
          size: item.metadata?.size ?? 0,
        });
      }
    }
    if (items.length < limit) break;
    offset += limit;
  }

  return objects;
}

async function r2ObjectExists(key) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT_ID}/r2/buckets/${R2_BUCKET}/objects/${encodeURIComponent(key)}`;
  const res = await fetch(url, {
    method: "HEAD",
    headers: { Authorization: `Bearer ${CF_API_TOKEN}` },
  });
  return res.ok;
}

async function downloadSupabaseObject(path) {
  const encodedPath = path.split("/").map(encodeURIComponent).join("/");
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${SUPABASE_BUCKET}/${encodedPath}`, {
    headers: {
      Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
      apikey: SUPABASE_SERVICE_KEY,
    },
  });
  if (!res.ok) {
    throw new Error(`Download failed for ${path} (${res.status})`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

async function uploadR2Object(key, bytes, contentType) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT_ID}/r2/buckets/${R2_BUCKET}/objects/${encodeURIComponent(key)}`;
  const res = await fetch(url, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${CF_API_TOKEN}`,
      "Content-Type": contentType,
    },
    body: bytes,
  });
  if (!res.ok) {
    throw new Error(`R2 upload failed for ${key} (${res.status}): ${await res.text()}`);
  }
}

async function main() {
  requireEnv("NEXT_PUBLIC_SUPABASE_URL", SUPABASE_URL);
  requireEnv("SUPABASE_SERVICE_ROLE_KEY", SUPABASE_SERVICE_KEY);
  if (APPLY) {
    requireEnv("CLOUDFLARE_ACCOUNT_ID", CF_ACCOUNT_ID);
    requireEnv("CLOUDFLARE_API_TOKEN", CF_API_TOKEN);
  }

  const objects = await listSupabaseFolder("");
  const totalBytes = objects.reduce((sum, item) => sum + Number(item.size || 0), 0);
  console.log(`Found ${objects.length} objects in "${SUPABASE_BUCKET}" (${(totalBytes / (1024 * 1024)).toFixed(2)} MB).`);

  if (!APPLY) {
    console.log("Dry-run mode. Re-run with --apply to copy objects into R2:", `${R2_BUCKET}/${R2_PREFIX}`);
    return;
  }

  let copied = 0;
  let skipped = 0;
  for (const obj of objects) {
    const r2Key = `${R2_PREFIX}${obj.path}`;
    if (await r2ObjectExists(r2Key)) {
      skipped += 1;
      continue;
    }
    const bytes = await downloadSupabaseObject(obj.path);
    await uploadR2Object(r2Key, bytes, obj.mimeType);
    copied += 1;
    if (copied % 25 === 0) {
      console.log(`Copied ${copied} objects (skipped ${skipped})...`);
    }
  }
  console.log(`Done. Copied: ${copied}, already existed: ${skipped}, total: ${objects.length}.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
