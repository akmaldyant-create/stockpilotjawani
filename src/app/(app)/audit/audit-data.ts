// Data audit warehouse correctness. Setiap entri = satu laporan audit.
// Halaman /audit me-render audit terbaru (paling atas). Untuk audit baru,
// tambahkan objek baru di awal array `audits`.

export type Severity = "critical" | "high" | "medium" | "low";

export interface Finding {
  severity: Severity;
  title: string;
  confidence: string; // mis. "0.9" atau "0.85–0.9"
  category: string; // double-count | reversal | race | idempotency | integrity | process | data | security
  location: string; // file:lines
  consequence: string; // dampak nyata ke gudang
  fix: string;
  note?: string; // catatan verifier (mis. sebagian REFUTED / dead code)
}

export interface AuditSection {
  title: string;
  body: string;
}

export interface AuditReport {
  id: string;
  title: string;
  date: string; // ISO
  method: string;
  scopeCommit: string;
  rawCount: number;
  confirmedCount: number;
  verdict: string[]; // paragraf
  flowDiagram: string;
  flowNotes: AuditSection[];
  findings: Finding[];
  opnameAssessment: AuditSection[];
  recommendations: AuditSection[];
  doNotTouch: string;
}

export const audits: AuditReport[] = [
  {
    id: "2026-05-29",
    title: "Review Holistik Warehouse Correctness",
    date: "2026-05-29",
    method: "Review multi-agent (8 subsistem) + verifikasi adversarial tiap temuan",
    scopeCommit: "02f59c4 — hapus card Total Selisih, hapus kolom Selisih lembar cetak, tombol hapus draft SO",
    rawCount: 52,
    confirmedCount: 32,
    verdict: [
      "Alur stok inti secara mekanik solid tapi belum bisa dipercaya sebagai system-of-record tanpa perbaikan. Pondasinya bagus: recordOutflow/recordInflow atomic, dual-write StockMutation+Inventory, unique keys benar, dan reversal bundle math simetris untuk happy path.",
      "Tapi ada lubang struktural yang bikin stok drift diam-diam: penerimaan PO tidak idempotent (double-count saat retry), opname menimpa stok absolut terhadap snapshot basi (menghapus penjualan yang terjadi saat hitung), dan retur kondisi DIFFERENT cuma nambah SKU yang diterima tanpa mengembalikan SKU yang dikirim.",
      "Risiko tunggal terbesar: retur DIFFERENT (critical, conf 0.9) — terjadi pada event rutin gudang (salah pack), tiap kejadian merusak dua saldo SKU permanen tanpa error, UI malah kasih toast sukses. Disusul ketat /api/reset tanpa auth (critical) yang bisa menghapus seluruh ledger satu klik.",
      "Kesimpulan: ini bukan 'rapikan sedikit' — ada beberapa cara stok jadi salah yang baru ketahuan saat opname, dan opname sendiri punya bug yang justru bikin angkanya makin salah.",
    ],
    flowDiagram: `INBOUND PO          SALE OUTFLOW            RETURN/RTS              OPNAME
(recordInflow)      (mapping × qty)         (recordInflow)          (set absolut)
     │                    │                      │                      │
     ▼                    ▼                      ▼                      ▼
Inventory +qty      Inventory -qty         Inventory +qty         Inventory = fisik
StockMutation.inQty StockMutation.outQty   StockMutation.inQty    StockMovement ADJ`,
    flowNotes: [
      {
        title: "Inbound (PO RECEIVED)",
        body: "PUT set status=RECEIVED → recordInflow per item, atomic. DRIFT: tidak ada cek status saat ini → re-PUT/retry/double-click = inflow dobel. Cancel/delete PO yang sudah RECEIVED tidak reverse inflow → +qty nyangkut selamanya.",
      },
      {
        title: "Sale outflow",
        body: "raw qty × qtyPerOrder (bundle fan-out ke N produk). Shopee/Mengantar → recordOutflow langsung atau OutboundOrder PENDING yang baru decrement saat packing-scan. Scalev = sales-only (DailySales, tidak sentuh Inventory). DRIFT: re-upload satu channel memanggil reverseOutflowsInRange yang men-zero SELURUH outQty hari itu (lintas channel + packing-scan), lalu cuma re-apply channel itu → outflow channel lain hilang.",
      },
      {
        title: "Return / RTS",
        body: "PendingReturn dibangun dari API RTS × mapping sekarang, restock via recordInflow. Bundle reversal benar untuk path GOOD. DRIFT: (a) DIFFERENT cuma +SKU diterima, SKU asli yang dikirim tetap ter-decrement; (b) tidak ada bukti outflow sebelumnya → bisa restock barang yang tidak pernah keluar; (c) tidak ada cap qty server-side.",
      },
      {
        title: "Opname",
        body: "snapshot systemQty saat SO dibuat, staff hitung, complete menulis Inventory = physicalQty absolut. DRIFT: snapshot basi → penjualan/inbound selama window hitung tertimpa; guard COMPLETED di luar transaction → complete bisa dobel-log; baris kosong & difference==0 di-skip walau stok live sudah bergeser.",
      },
      {
        title: "Akar masalah berulang",
        body: "Tiga sumber kebenaran yang tidak pernah didamaikan — StockMutation (ledger in/out, dibaca ROP & reversal) vs StockMovement (audit log, dibaca opname/adjust/import) vs Inventory.quantity. Tiga angka ini by-design tidak bisa di-tie-out, jadi noise-nya menutupi bug double-count yang nyata.",
      },
    ],
    findings: [
      // ---- CRITICAL ----
      {
        severity: "critical",
        title: "Retur DIFFERENT = phantom inflow dua arah",
        confidence: "0.9",
        category: "reversal",
        location: "src/app/api/returns/route.ts:134-140",
        consequence:
          "Dari satu retur salah-pack, SKU asli baca kekurangan permanen (memicu reorder sia-sia) DAN SKU yang masuk baca kelebihan (phantom, suppress reorder, oversell). Fires rutin di gudang sibuk, silent, toast bilang sukses.",
        fix: "Untuk DIFFERENT, setelah restock SKU diterima, juga recordInflow SKU yang asli dikirim (lookup OutboundOrder/PendingReturn item by resi) dalam transaction yang sama.",
      },
      {
        severity: "critical",
        title: "/api/reset tanpa auth + mutasi stok",
        confidence: "0.97",
        category: "security",
        location: "src/app/api/reset/route.ts:4-48",
        consequence:
          "POST tanpa cek role; type=sales hapus SEMUA DailySales, type=mutations restore+hapus SEMUA StockMutation, global lintas 3 gudang. Satu POST nyasar/jahat memusnahkan seluruh sales history atau audit ledger, no undo, no scope.",
        fix: "getAccess() + require OWNER di awal handler; scope per-warehouse; pertimbangkan archive bukan deleteMany().",
      },
      // ---- HIGH ----
      {
        severity: "high",
        title: "PO receive tidak idempotent",
        confidence: "0.85–0.9",
        category: "idempotency",
        location: "src/app/api/purchase-orders/[id]/route.ts:50-98",
        consequence:
          "Re-PUT status=RECEIVED re-inflow penuh tanpa cek status sekarang. Trigger: retry setelah response timeout/hilang, atau replay API langsung → stok masuk dobel.",
        fix: "Di dalam tx, re-read status; hanya inflow saat transisi ORDERED/PAID→RECEIVED.",
      },
      {
        severity: "high",
        title: "Cancel/delete PO setelah RECEIVED tidak reverse stok",
        confidence: "0.92",
        category: "reversal",
        location: "src/app/api/purchase-orders/[id]/route.ts:63-67,140-152",
        consequence:
          "CANCELLED cuma flip status, DELETE cuma hapus row. +qty nyangkut permanen; HPP juga exclude CANCELLED jadi cost & qty divergen.",
        fix: "Saat RECEIVED→CANCELLED, recordOutflow qty yang diterima; block/reverse di DELETE.",
      },
      {
        severity: "high",
        title: "Opname complete menimpa stok absolut vs snapshot basi",
        confidence: "0.9",
        category: "race",
        location: "src/app/api/opname/[id]/complete/route.ts:47-82 + opname/route.ts:142-159",
        consequence:
          "Inventory = physicalQty (bukan delta) terhadap systemQty yang di-freeze saat SO dibuat → semua sale/inbound selama window hitung terhapus diam-diam.",
        fix: "Rekonsiliasi by DELTA — di dalam tx re-read Inventory live, realDifference = physicalQty - liveQty, apply increment/decrement.",
      },
      {
        severity: "high",
        title: "Opname complete tidak idempotent",
        confidence: "0.9",
        category: "idempotency",
        location: "src/app/api/opname/[id]/complete/route.ts:18-29 vs 47-90",
        consequence:
          "Guard COMPLETED dibaca di luar transaction, tidak di-recheck/lock di dalam. Dua complete konkuren keduanya lolos → StockMovement ADJUSTMENT dobel (variance -30 jadi -60).",
        fix: "Klaim atomik via tx.stockOpname.updateMany({where:{id,status:'DRAFT'}, data:{status:'COMPLETED'}}); kalau count===0 abort.",
      },
      {
        severity: "high",
        title: "reverseOutflowsInRange lintas channel",
        confidence: "0.9",
        category: "double-count",
        location: "src/lib/upload-helpers.ts:10-37",
        consequence:
          "StockMutation tidak punya kolom channel; reversal men-zero outQty gabungan (Shopee+Mengantar+packing-scan) untuk hari itu lalu re-apply satu channel. Re-upload satu channel meng-'un-ship' outflow channel/packer lain → Inventory menggelembung, oversell.",
        fix: "Scope reversal per-channel (tambah kolom source di ledger, reverse kontribusi channel itu saja).",
        note: "Bug utamanya kena di re-upload tanggal overlap dengan mapping yang sama persis (bukan sekadar ganti qtyPerOrder).",
      },
      {
        severity: "high",
        title: "reset mutations double-restore + non-transactional",
        confidence: "0.9",
        category: "idempotency",
        location: "src/app/api/reset/route.ts:20-40",
        consequence:
          "Restore loop terpisah dari deleteMany → retry partial inflate; inQty tidak pernah di-reverse jadi Inventory tidak rekonsiliasi ledger pada SETIAP run sukses.",
        fix: "Bungkus restore+delete dalam satu $transaction; recompute Inventory from scratch, bukan increment.",
      },
      {
        severity: "high",
        title: "Retur Mengantar restock barang yang mungkin tak pernah keluar",
        confidence: "0.78",
        category: "reversal",
        location: "src/lib/rts-sync.ts:196-246 + returns/route.ts:84-90",
        consequence:
          "PendingReturn dibangun dari API RTS tanpa cek outflow sebelumnya; path non-Mengantar punya guard status==='SCANNED', Mengantar tidak. Untuk SKU yang outflow-nya tak terekam → restock = phantom inflow, baru ketahuan di opname sebagai variance negatif besar.",
        fix: "Wajibkan bukti outflow (OutboundOrder SCANNED / StockMutation outQty) sebelum inflow; restock min(returned, outflowed); kalau tak ada, log audit tapi skip inflow.",
      },
      {
        severity: "high",
        title: "Upload gudang/stock SET Inventory absolut",
        confidence: "0.85",
        category: "data",
        location: "src/app/api/upload/gudang/route.ts:148-160 (+upload/stock)",
        consequence:
          "update:{quantity:qty} menimpa row yang sama yang di-mutate increment/decrement → sale/receipt di window export→upload hilang; per-chunk tx partial bisa setengah jadi; ledger StockMutation tidak ikut berubah.",
        fix: "Kalau ini snapshot otoritatif, hitung delta vs current dan tulis ADJUSTMENT ledger; kalau bukan, tulis ke StockSnapshot saja, jangan SET Inventory live.",
      },
      {
        severity: "high",
        title: "Manual mutation skip audit row tanpa note + tanpa auth",
        confidence: "0.95",
        category: "integrity",
        location: "src/app/api/stock-mutations/route.ts:109-126",
        consequence:
          "recordOutflow/recordInflow jalan unconditional, tapi StockMovement.create di dalam if(note); note opsional & default kosong. Endpoint tanpa session. Stok bergerak tanpa siapa/kapan; saat investigasi selisih, no trail.",
        fix: "Selalu tulis StockMovement, require session, tambah auth.",
      },
      {
        severity: "high",
        title: "WMA denominator hitung hari-ada-data, bukan hari kalender",
        confidence: "0.95",
        category: "data",
        location: "src/lib/rop.ts:136-149",
        consequence:
          "weightedDays = jumlah hari yang punya row penjualan, bukan ukuran window. Karena DailySales cuma simpan hari yang ada penjualan, seller intermittent over-estimate 2-4× → velocity → ROP → orderQty membengkak → over-order, cash terkunci.",
        fix: "Denominator fixed calendar-day per bucket (mis. 30d = 7×3+7×2+16×1=51), atau expand ke array per-hari padat (0 untuk hari kosong) sebelum hitung.",
      },
      // ---- MEDIUM ----
      {
        severity: "medium",
        title: "Dua audit system tidak ada linkage",
        confidence: "0.92",
        category: "integrity",
        location: "src/lib/stock-mutation.ts:30-41",
        consequence: "StockMutation vs StockMovement ditulis tidak konsisten per path, tidak ada FK. Tiga angka tak bisa di-tie-out.",
        fix: "Satu path yang tulis keduanya dengan reference.",
        note: "Auditability, bukan korupsi stok langsung.",
      },
      {
        severity: "medium",
        title: "Non-atomic read-modify-write di adjust",
        confidence: "0.82",
        category: "race",
        location: "src/app/api/inventory/adjust/route.ts:26-47",
        consequence: "Read qty di JS lalu tulis absolut tanpa row lock; race dengan sync/upload = lost update.",
        fix: "Pakai {decrement/increment} atomik (route lewat recordOutflow/Inflow).",
      },
      {
        severity: "medium",
        title: "/upload/sales deleteMany semua channel, re-insert scalev saja",
        confidence: "0.85",
        category: "double-count",
        location: "src/app/api/sales/route.ts:27-38,69-73",
        consequence: "Menghapus Shopee DailySales di range.",
        fix: "Filter delete ke channel='scalev'.",
        note: "Currently dead code (no caller), tapi reachable.",
      },
      {
        severity: "medium",
        title: "Shopee pending OutboundOrder tidak di-reverse saat re-upload",
        confidence: "0.85",
        category: "double-count",
        location: "src/app/api/upload/shopee/route.ts:46-66",
        consequence: "Dedup by resi saja, koreksi qty/produk dijatuhkan.",
        fix: "Delete PENDING outbound sebelum recreate (cermin mengantar sync).",
      },
      {
        severity: "medium",
        title: "Mengantar unmapped outflow di-drop, no parking lot",
        confidence: "0.82",
        category: "data",
        location: "src/app/api/upload/mengantar/route.ts:147-154",
        consequence: "Outflow item unmapped hilang, tidak auto-backfill saat mapping dibuat belakangan.",
        fix: "Parking table yang recreate outflow saat mapping dibuat.",
      },
      {
        severity: "medium",
        title: "No qty cap server-side di returns",
        confidence: "0.85",
        category: "integrity",
        location: "src/app/api/returns/route.ts:37,108-140",
        consequence: "Client bisa restock > yang dikirim.",
        fix: "Clamp ke qty PendingReturn/OutboundOrder.",
      },
      {
        severity: "medium",
        title: "Edit mapping tidak recompute history",
        confidence: "0.7",
        category: "data",
        location: "src/app/api/scalev-mapping/route.ts:80-87",
        consequence: "Ganti qtyPerOrder: history pakai faktor lama, data baru faktor baru → drift demand silent.",
        fix: "Refuse edit atau reconcile + warning UI.",
        note: "Sub-claim 'ganti warehouse → restock salah gudang' REFUTED (ScalevMapping tak punya warehouseId; warehouse return dari shipper origin).",
      },
      {
        severity: "medium",
        title: "ROP gross, tak net retur",
        confidence: "0.82",
        category: "data",
        location: "src/lib/rop.ts:107-126",
        consequence: "Return restock Inventory tapi tak decrement DailySales; demand over-stated by return rate (20-40% COD/RTS).",
        fix: "Net demand series atau decrement DailySales saat retur.",
        note: "Sebagian self-correct via effectiveStock di orderQty; tapi velocity tetap bias naik.",
      },
      {
        severity: "medium",
        title: "Opname: EMPTY=dianggap sesuai + difference==0 di-skip walau drift",
        confidence: "0.7",
        category: "process",
        location: "src/app/api/opname/[id]/complete/route.ts:31-40",
        consequence: "SKU yang tidak sempat dihitung di-stempel 'verified'. Slow mover yang paling rawan drift justru paling sering di-skip.",
        fix: "Pisahkan 'tidak dihitung' dari 'dihitung & cocok' pakai flag countedAt/verified eksplisit; laporkan coverage dan warn kalau rendah.",
      },
      {
        severity: "medium",
        title: "Opname PUT difference dihitung vs snapshot basi",
        confidence: "0.78",
        category: "race",
        location: "src/app/api/opname/[id]/route.ts:69-82",
        consequence: "difference disimpan = physicalQty - systemQty(snapshot), bukan vs stok live → angka selisih tersimpan bisa salah saat ada mutasi.",
        fix: "Hitung difference vs Inventory live (lihat fix DELTA reconcile).",
      },
      {
        severity: "medium",
        title: "Anchoring: lembar cetak masih tampilkan Stok Sistem (blind count)",
        confidence: "0.72",
        category: "process",
        location: "src/app/(app)/stock-opname/[id]/page.tsx:141-166",
        consequence: "Counter lihat '100' cenderung tulis '100' → audit fisik jadi confirmation exercise, drift tak ketahuan.",
        fix: "Cetak blind sheet murni (SKU+nama+bin, tanpa qty sistem). Munculkan sistem & selisih hanya di app saat entry.",
      },
      {
        severity: "medium",
        title: "Enum state machine tidak one-way di DB",
        confidence: "0.74",
        category: "integrity",
        location: "schema + per-route guard",
        consequence: "Guard cuma app-layer per route; PO satu-satunya yang benar-benar tak ter-guard (sudah dicakup di temuan PO).",
        fix: "Enforce transisi di DB/constraint atau helper terpusat.",
      },
      // ---- LOW ----
      {
        severity: "low",
        title: "recordOutflow boleh negatif tanpa floor/alert",
        confidence: "0.9",
        category: "integrity",
        location: "src/lib/stock-mutation.ts",
        consequence: "Stok bisa minus diam-diam.",
        fix: "Alert saat stok mau negatif (jangan clamp — clamp malah salah).",
        note: "Symptom detector, bukan bug independen.",
      },
      {
        severity: "low",
        title: "PO receivedQty tanpa validasi server",
        confidence: "0.7",
        category: "integrity",
        location: "src/app/api/purchase-orders/[id]/route.ts",
        consequence: "Negatif/over-ordered masuk, no-op inflow tapi PO flip RECEIVED + HPP korup.",
        fix: "Validasi receivedQty >= 0 dan <= ordered di server.",
      },
      {
        severity: "low",
        title: "qtyPerOrder terima 0/negatif tanpa validasi",
        confidence: "0.7",
        category: "integrity",
        location: "src/app/api/scalev-mapping/route.ts",
        consequence: "UI clamp min=1, tapi API bare.",
        fix: "Validasi qtyPerOrder >= 1 di server.",
      },
      {
        severity: "low",
        title: "GudangMapping many-to-one productId → upsert absolut saling timpa",
        confidence: "0.78",
        category: "data",
        location: "src/app/api/upload/gudang/route.ts",
        consequence: "Understatement saat dua sumber map ke satu produk dalam satu upload.",
        fix: "Akumulasi qty, bukan upsert absolut.",
        note: "Edge case.",
      },
      {
        severity: "low",
        title: "RTS sync rebuild PendingReturn non-atomic",
        confidence: "0.85",
        category: "race",
        location: "src/lib/rts-sync.ts",
        consequence: "Window inkonsisten saat rebuild.",
        fix: "Bungkus rebuild dalam transaction.",
        note: "Cuma preview data, tidak sentuh stok, largely self-heal.",
      },
      {
        severity: "low",
        title: "Prisma retry-on-error bisa replay write non-idempotent",
        confidence: "0.6",
        category: "idempotency",
        location: "src/lib/prisma.ts",
        consequence: "Window commit-tanpa-ack bisa double-apply.",
        fix: "Idempotency key per operasi (lihat rekomendasi #2).",
        note: "Mostly aman karena increment dalam $transaction batch.",
      },
    ],
    opnameAssessment: [
      {
        title: "1. Blind-count vs print Stok Sistem (conf 0.72)",
        body: "Sheet cetak menaruh 'Stok Sistem' persis di sebelah kotak kosong 'Stok Fisik'. Kolom Selisih sudah benar dihapus, tapi angka sistem dibiarkan = anchor. Counter lihat '100' cenderung tulis '100'. Cetak blind sheet murni (SKU + nama + bin), munculkan sistem & selisih hanya di app saat entry.",
      },
      {
        title: "2. EMPTY = 'dianggap sesuai sistem' (conf 0.7)",
        body: "Baris physicalQty=null di-skip, SO finalize dengan minimal 1 baris terisi. SKU yang tak sempat dihitung di-stempel 'verified'. Slow mover yang paling rawan drift justru paling sering di-skip. Pisahkan 'tidak dihitung' dari 'dihitung & cocok' pakai flag eksplisit + coverage report.",
      },
      {
        title: "3. Snapshot staleness (conf 0.9 — HIGH) — paling serius",
        body: "systemQty di-freeze saat SO dibuat, difference dihitung sekali vs snapshot itu, complete menulis Inventory = physicalQty absolut. Selama window hitung (berjam-jam) sale & inbound terus mutate Inventory lalu tertimpa. WAJIB rekonsiliasi by DELTA: re-read Inventory live di dalam tx, realDifference = physicalQty - liveQty, apply increment/decrement, catat StockMovement = delta riil.",
      },
      {
        title: "4. Audit trail rekonsiliasi",
        body: "complete nulis StockMovement type=ADJUSTMENT TAPI tidak menyentuh StockMutation — ledger yang dibaca semua report & ROP & logika reversal. Jadi koreksi opname invisible ke mutation-based reporting dan bisa diam-diam ter-undo oleh re-upload. Plus complete non-idempotent bisa dobel-log ADJUSTMENT.",
      },
      {
        title: "Prioritas opname",
        body: "#1 = ubah complete jadi DELTA-based + tulis ke StockMutation (bukan cuma StockMovement) + klaim status atomik. Itu sekaligus benerin staleness, idempotency, dan visibility audit. #2 = blind sheet + coverage flag.",
      },
    ],
    recommendations: [
      {
        title: "1. Count freeze / cutoff window saat opname",
        body: "ROI tertinggi. Bekukan outflow/inflow untuk produk yang sedang dihitung (atau snapshot-cutoff timestamp + reconcile delta setelahnya). Akar seluruh kelas staleness; tanpa ini, delta-fix pun masih balapan dengan sale live.",
      },
      {
        title: "2. Idempotency key di SEMUA operasi mutasi stok",
        body: "PO receive, opname complete, upload, webhook. Kunci tunggal yang membunuh seantero kelas double-count: PO double-receive, complete dobel, reset replay. Append-only receipt record per delivery dengan unique id > flip status mutable.",
      },
      {
        title: "3. Satu source-of-truth ledger",
        body: "Gabungkan StockMutation + StockMovement jadi satu movement ledger append-only ber-channel/source + reference, turunkan Inventory.quantity & report dari situ. Menghilangkan noise tiga-angka-tak-tie-out yang menyembunyikan bug nyata, dan otomatis benerin reversal lintas-channel.",
      },
      {
        title: "4. Cycle counting (ABC), bukan cuma full opname",
        body: "Hitung fast-mover (kelas A) mingguan, slow-mover bulanan. Full SO sekali-kali yang anchored + partial-filled 'verified' malah palsu. Cycle count menangkap drift lebih cepat dan tidak butuh freeze besar.",
      },
      {
        title: "5. Variance approval threshold",
        body: "Selisih opname di atas ambang (mis. >X unit atau >Y rupiah) butuh approval manager + alasan sebelum di-commit; negatif-stock + restock-tanpa-outflow harus nge-flag, bukan diam. Mengubah opname dari 'auto-overwrite' jadi kontrol nyata.",
      },
      {
        title: "6. Net-of-returns demand untuk ROP + benerin denominator WMA",
        body: "Langsung ke keputusan beli: saat ini sistem over-order karena velocity dihitung gross & per-hari-ada-data. Dua perbaikan ini menurunkan cash yang terkunci di slow mover.",
      },
    ],
    doNotTouch:
      "Core recordOutflow/recordInflow atomic + dual-write, unique keys (StockMutation/DailySales/Inventory/StockSnapshot), bundle fan-out math (konsisten & simetris outflow↔return untuk GOOD), Scalev sync atomic delete+insert, dan atomicity single PO receive. Pondasinya benar — masalahnya di guard idempotency, reversal DIFFERENT, staleness opname, dan auth/reset.",
  },
];
