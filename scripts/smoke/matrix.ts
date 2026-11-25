export interface PageSpec {
  id: string;
  path: string;
  /** Salah satu teks harus muncul di heading h1. */
  headingIncludes: string[];
}

export interface ApiSpec {
  id: string;
  path: string;
  shape: "inventory" | "object" | "array";
  keys: string[];
}

export interface WriteScenario {
  id: string;
  area: string;
  scenario: string;
  expected: string;
  request: string;
}

/** Halaman matrix §3 yang dibuka setelah login. Tidak termasuk halaman publik. */
export const AUTH_PAGES: PageSpec[] = [
  { id: "K2", path: "/dashboard", headingIncludes: ["Dashboard"] },
  { id: "B1", path: "/packing-scan", headingIncludes: ["Scan Packing", "Antrian Packing"] },
  { id: "B3", path: "/packing-scan/riwayat", headingIncludes: ["Riwayat Packing"] },
  { id: "C1", path: "/packing-scan/retur", headingIncludes: ["Scan Retur"] },
  { id: "C4", path: "/packing-scan/retur/riwayat", headingIncludes: ["Riwayat Retur"] },
  { id: "E1", path: "/input-mengantar", headingIncludes: ["Input Mengantar"] },
  { id: "E3", path: "/input-mengantar/handler-mapping", headingIncludes: ["Mapping Handler"] },
  { id: "E3b", path: "/input-mengantar/riwayat", headingIncludes: ["Riwayat Input Mengantar"] },
  { id: "H1", path: "/inventory", headingIncludes: ["Stok"] },
  { id: "H2", path: "/transfer-stok", headingIncludes: ["Transfer Stok"] },
  { id: "H3", path: "/stock-opname", headingIncludes: ["Stock Opname"] },
  { id: "H4", path: "/movements", headingIncludes: ["Riwayat Pergerakan Stok"] },
  { id: "H4b", path: "/mutasi", headingIncludes: ["Mutasi Stok"] },
  { id: "H4c", path: "/audit", headingIncludes: ["Audit Stok"] },
  { id: "I1", path: "/pembelian", headingIncludes: ["Pembelian"] },
  { id: "I2", path: "/approval", headingIncludes: ["Approval Pembelian"] },
  { id: "J1", path: "/import", headingIncludes: ["Import Produk"] },
  { id: "J2", path: "/upload", headingIncludes: ["Upload Data"] },
  { id: "J2b", path: "/mapping", headingIncludes: ["Mapping"] },
  { id: "K1", path: "/products", headingIncludes: ["Produk"] },
  { id: "K1b", path: "/settings/scalev-stores", headingIncludes: ["Toko Scalev"] },
  { id: "K1c", path: "/settings/users", headingIncludes: ["Pengguna"] },
  { id: "K2s", path: "/sales", headingIncludes: ["Penjualan"] },
];

/**
 * GET read-only. limit=1 menjaga payload kecil.
 * Tidak ada path cron di daftar ini.
 */
export const READ_APIS: ApiSpec[] = [
  { id: "H1", path: "/api/inventory?page=1&limit=1", shape: "inventory", keys: ["data", "total", "page", "limit", "totalPages", "negativeCount"] },
  { id: "K1", path: "/api/products?page=1&limit=1", shape: "object", keys: ["products", "total", "page", "totalPages"] },
  { id: "K1b", path: "/api/warehouses", shape: "array", keys: ["id", "name"] },
  { id: "K1c", path: "/api/users", shape: "array", keys: ["id", "email", "role"] },
  { id: "K1d", path: "/api/scalev-stores", shape: "array", keys: ["id", "name"] },
  { id: "B3", path: "/api/packing-scan?status=SCANNED&page=1&limit=1", shape: "object", keys: ["orders", "total", "page", "totalPages"] },
  { id: "C4", path: "/api/returns?status=pending&page=1&limit=1", shape: "object", keys: ["rows", "total", "page"] },
  { id: "K2", path: "/api/sales", shape: "object", keys: ["products", "categories", "overall"] },
  { id: "K2b", path: "/api/rop", shape: "object", keys: ["items"] },
  { id: "H4", path: "/api/stock-movements?page=1&limit=1", shape: "object", keys: ["movements", "total", "page", "totalPages"] },
  { id: "H4b", path: "/api/stock-mutations?days=1", shape: "object", keys: ["mutations", "summary"] },
  { id: "H2", path: "/api/stock-transfers?page=1&limit=1", shape: "object", keys: ["data", "total", "page", "limit", "totalPages"] },
  { id: "H3", path: "/api/opname?page=1&limit=1", shape: "object", keys: ["data", "total", "page", "summary"] },
  { id: "I1", path: "/api/purchase-orders?page=1&limit=1", shape: "object", keys: ["data", "total", "page", "limit", "totalPages"] },
  { id: "E1", path: "/api/input-mengantar/list", shape: "object", keys: ["buckets", "counts"] },
  { id: "E3", path: "/api/input-mengantar/handler-mappings", shape: "object", keys: ["handlers", "assignees"] },
  { id: "J2", path: "/api/mapping?view=summary", shape: "object", keys: ["products", "channels"] },
  { id: "K2c", path: "/api/sidebar-alerts", shape: "object", keys: ["pembelian", "stokMinus", "mapping"] },
];

export const CRON_PATHS = [
  "/api/mengantar/returns/sync",
  "/api/mengantar/sync",
  "/api/scalev/sync",
] as const;

/** Skenario tulis matrix §3. Kerangka saja: tidak pernah dikirim di S0. */
export const WRITE_SCENARIOS: WriteScenario[] = [
  {
    id: "A1",
    area: "Login",
    scenario: "Password salah dan user nonaktif",
    expected: "Tetap di halaman login / akun ditolak",
    request: "POST /api/auth/callback/credentials",
  },
  {
    id: "B1",
    area: "Packing-scan",
    scenario: "Scan resi valid lalu simpan",
    expected: "Tersimpan dan stok berkurang sesuai order",
    request: "POST /api/packing-scan",
  },
  {
    id: "B2",
    area: "Packing-scan",
    scenario: "Resi dobel atau tidak dikenal",
    expected: "Pesan error sama dengan produksi, tanpa mutasi stok baru",
    request: "POST /api/packing-scan",
  },
  {
    id: "C1",
    area: "Retur",
    scenario: "Resi ada di PendingReturn, preview, lalu simpan",
    expected: "ReturnLog dibuat dan stok masuk",
    request: "POST /api/returns",
  },
  {
    id: "C2",
    area: "Retur",
    scenario: "Lookup resi arsip tanpa simpan",
    expected: "Siap scan atau 409 non-RTS, tanpa menulis ReturnLog",
    request: "GET /api/returns/lookup (butuh resi contoh, tidak dijalankan di S0)",
  },
  {
    id: "D1",
    area: "Sync RTS",
    scenario: "Tombol Sync RTS sampai selesai",
    expected: "Job selesai dan jumlah upsert masuk akal",
    request: "POST /api/mengantar/returns/sync",
  },
  {
    id: "D2",
    area: "Sync RTS",
    scenario: "Dua klik atau dua tab",
    expected: "Satu job saja",
    request: "POST /api/mengantar/returns/sync dua kali",
  },
  {
    id: "E1",
    area: "Input Mengantar",
    scenario: "Tarik antrian",
    expected: "Jumlah dan klasifikasi sama dengan run pembanding",
    request: "POST /api/input-mengantar/pull",
  },
  {
    id: "E2",
    area: "Input Mengantar",
    scenario: "Kirim (preview: kirim mati)",
    expected: "Dry-run benar. Produksi tidak diuji otomatis",
    request: "POST /api/input-mengantar/send",
  },
  {
    id: "E3",
    area: "Handler mapping",
    scenario: "Simpan mapping handler",
    expected: "Mapping tersimpan",
    request: "POST /api/input-mengantar/handler-mappings",
  },
  {
    id: "F1",
    area: "Scalev",
    scenario: "Tombol sync Scalev",
    expected: "Sales masuk tanpa duplikat",
    request: "POST /api/scalev/sync",
  },
  {
    id: "G1",
    area: "Cron",
    scenario: "Trigger cron manual di preview",
    expected: "Job cron selesai. Bearer tidak disimpan di skrip ini",
    request: "GET cron dengan bearer, hanya di preview",
  },
  {
    id: "H2",
    area: "Transfer",
    scenario: "Buat transfer lalu terima",
    expected: "Stok kedua gudang benar",
    request: "POST /api/stock-transfers lalu terima",
  },
  {
    id: "H3",
    area: "Stock opname",
    scenario: "Input hitung lalu selesaikan",
    expected: "Selisih tercatat",
    request: "POST /api/opname",
  },
  {
    id: "I1",
    area: "Pembelian",
    scenario: "Buat PO, unggah lampiran, terima barang",
    expected: "Stok masuk dan file terbuka",
    request: "POST /api/purchase-orders",
  },
  {
    id: "I2",
    area: "Approval",
    scenario: "Setujui atau tolak",
    expected: "Status dan stok benar",
    request: "POST /api/purchase-orders/[id]/approve",
  },
  {
    id: "J1",
    area: "Import",
    scenario: "Unggah CSV dan XLSX",
    expected: "Preview parse sama, simpan benar",
    request: "POST /api/import",
  },
  {
    id: "J2",
    area: "Upload",
    scenario: "Unggah file dan mapping SKU",
    expected: "Data tersimpan",
    request: "POST /api/upload/*",
  },
  {
    id: "K1",
    area: "Master",
    scenario: "CRUD produk, pengguna, atau gudang di preview",
    expected: "Tersimpan. Di produksi cukup baca",
    request: "POST /api/products atau /api/users",
  },
];

export const ERROR_MARKERS = [
  "Application error",
  "client-side exception",
  "Unhandled Runtime Error",
];

export const SYNC_BODY_KEYS = ["success", "upserted", "fetchComplete", "dryRun", "stats"];
