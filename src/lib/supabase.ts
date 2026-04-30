import { createClient, SupabaseClient } from "@supabase/supabase-js";

const globalForSupabase = globalThis as unknown as {
  supabaseAdmin: SupabaseClient | undefined;
};

export function getSupabaseAdmin(): SupabaseClient {
  if (globalForSupabase.supabaseAdmin) return globalForSupabase.supabaseAdmin;

  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error(
      "SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY harus diisi di .env"
    );
  }
  const client = createClient(url, serviceKey, {
    auth: { persistSession: false },
  });
  if (process.env.NODE_ENV !== "production") {
    globalForSupabase.supabaseAdmin = client;
  }
  return client;
}

export const PO_BUCKET = "po-attachments";
