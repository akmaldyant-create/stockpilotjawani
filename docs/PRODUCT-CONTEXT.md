# PRODUCT-CONTEXT.md — Stokin (`stockpilotjawani`)

Aturan bisnis operasional gudang, HPP, integrasi JDM/Gacor, ROP v4-D Hybrid, dan model peran RBAC di **Stokin**.

---

## 1. Aturan Stok, Mutasi, Opname & Transfer

- **Gudang Aktif:** **Kediri**, **Bogor**, **Depok** (gudang fisik) dan **Shopee Kilat** (gudang konsinyasi virtual).
- **Identitas & Pemotongan Stok:**
  - Stok disimpan per `(productId, warehouseId)`. Kuantitas `0` adalah kondisi valid.
  - Mutasi utama memakai `recordOutflow` & `recordInflow` di `src/lib/stock-mutation.ts` yang memperbarui `Inventory` sekaligus mencatat `StockMutation` (agregat HPP harian) & `StockMovement` (jurnal).
  - **Hard Stock-Gate Permanen (`src/lib/stock-mutation.ts`):** Tidak ada toggle ON/OFF maupun bypass env; setiap pemotongan stok wajib memiliki saldo mencukupi dan ditolak (`InsufficientStockError`) bila saldo gudang kurang.
  - **Sumber Mutasi Masuk & Keluar Disiplin:** Seluruh mutasi stok keluar barang jualan (`recordOutflow`) hanya berasal dari **Scan Packing** (`POST /api/packing-scan`). Khusus SKU bertanda **Kemasan / Habis Pakai** (`Product.isConsumable = true`, seperti kardus), pemakaian harian dicatat lewat tab **Pemakaian Kemasan** (`/packing-scan/kemasan`, `POST /api/packing-scan/consumables`) yang memanggil `recordOutflow` (tetap non-negative) + audit `StockMovement`, dengan izin `packing.scan`, cakupan gudang masing-masing, serta batas input susulan maksimal H-2 WIB (SKU jualan ditolak keras). Halaman **Mutasi Stok** (`/mutasi`) memisahkan tampilan & total HPP antara `Produk Jualan` (default `kind=sellable`) dan `Kemasan / Habis Pakai` (`kind=consumable`). Seluruh mutasi stok masuk (`recordInflow`) hanya berasal dari **Terima PO** (`PUT /api/purchase-orders/[id]` status `RECEIVED`) dan **Scan Retur layak jual** (`POST /api/returns` kondisi `GOOD` / `DIFFERENT`).
  - **Pintu Belakang Dinonaktifkan:** Input mutasi manual (`POST /api/stock-mutations`), penyesuaian manual (`POST /api/inventory/adjust`), reset mutasi (`/api/reset` `type="mutations"`), serta pengisian stok awal di Import Produk (`POST /api/import` — semua produk baru selalu mulai dari `0`) dinonaktifkan.
- **Scan Retur (`POST /api/returns`):**
  - Kondisi `GOOD` dan `DIFFERENT` memanggil `recordInflow` (menambah stok kembali); kondisi `DAMAGED` hanya dicatat ke log tanpa menambah stok siap jual. Resi yang cocok otomatis tertaut ke `PendingReturn`.
- **Umpan Balik Suara Scan Packing & Scan Retur:**
  - Kedua halaman memakai mesin audio Web Audio yang membedakan nada berhasil (double-beep naik) dan gagal/resi tidak ketemu/validasi gagal (double-buzz turun), menyediakan banner pengingat aktivasi audio bila browser masih mengunci suara serta bunyi tes saat tombol speaker/banner ditekan, dan menyimpan status mute di `localStorage`.
- **Stock Opname (`DRAFT` → `COMPLETED`):** Menyimpan jumlah fisik aktual (`setInventoryQuantities`), menulis jurnal `ADJUSTMENT`, dan mendukung koreksi 1× setelah selesai (`correct-once`).
- **Transfer Stok (`IN_TRANSIT` → `RECEIVED` / `CANCELLED`):** Mengurangi gudang asal saat dibuat dan menambah gudang tujuan saat diterima oleh staf gudang tujuan / OPS_ADMIN / OWNER. Transfer **hanya** mengubah `Inventory` per gudang dan **tidak** menulis `StockMutation`.

---

## 2. Purchase Order (PO) & Prioritas HPP

- **Alur PO & Rem Override:**
  1. Buat PO (`PENDING_APPROVAL`, nomor `PO-YYYYMMDD-XXX`) oleh pemilik izin `po.create`.
  2. **Rem PO Spekulatif / Override (`src/domains/rop/po-override.ts`):** Jika ada SKU dibeli di luar/di atas saran ROP (termasuk PO manual atau SKU mode Pending-Only), UI menampilkan peringatan merah dan wajib mengisi **Alasan Override** + **Nama Peminta** (tanpa blokir keras). Alasan & ringkasan override disematkan terstruktur ke `PurchaseOrder.note` (`[PO_OVERRIDE]`) sehingga tampil otomatis di Approval, daftar PO, dan metrik **PO Override Rate** tanpa mengubah skema database.
  3. Approval (`POST /api/purchase-orders/[id]/approve` oleh `po.approve`): item yang disetujui ditandai `APPROVED` (item ditolak dihapus), dan header langsung berpindah ke **`ORDERED`** (melewati status `APPROVED` yang tetap disimpan di enum). Jika semua item ditolak, status menjadi `CANCELLED`.
  4. Bayar (`PUT` status `PAID` oleh `po.pay`, sumber `wa` wajib punya `paymentProofUrl`).
  5. Terima (`PUT` status `RECEIVED` oleh `po.receive`): mencatat `receivedQty` / `damagedQty` dan langsung memanggil `recordInflow` per item.
- **Prioritas HPP Saat Ini (untuk `sku-search` & reporting):**
  1. `manualHpp` (override manual Finance),
  2. Rata-rata tertimbang PO (`RECEIVED`, atau PO aktif selain `CANCELLED` jika belum ada penerimaan),
  3. `initialHpp`.
  *(Kosong/`0` dilewati; ketiganya kosong → `null`, bukan `0`.)*
- **Rekonstruksi HPP Historis (`view=ads-reporting-costs&asOf=YYYY-MM-DD`):**
  - Urutan: weighted PO `RECEIVED` hingga akhir hari `asOf` (WIB, baris `receivedQty=0` diabaikan) → `manual_current` → PO `committed` → `initial`.
  - Kualitas: `received` berstatus `reconstructed`, fallback bernilai berstatus `estimated`, tanpa biaya berstatus `missing` (`value: null`) lengkap dengan hash deterministik `sourceRef`.

---

## 3. Input Mengantar, Scalev & Shopee Sync

- **Mapping Bundle & Soft-Ignore:** `ScalevMapping` (dipakai bersama oleh Scalev & Mengantar) dan `ShopeeMapping` mendukung 1 item/varian jualan dipetakan ke banyak `Product` fisik (`qtyPerOrder`), sedangkan `GudangMapping` memetakan kode SKU file gudang 1:1 ke `Product`. Item pada `UnmappedItem` dan `UnmappedShopeeItem` yang lama/sampah dapat diarsipkan lewat `ignoredAt` (tab `Diabaikan`) agar tidak muncul lagi saat sinkronisasi ulang maupun menumpuk di badge sidebar, dan dapat dipulihkan sewaktu-waktu. Badge sidebar memakai aturan yang sama dengan halaman `/mapping` (Scalev hanya menghitung toko `requireMapping = true`, mengecualikan item yang sudah tercakup `scalevVariantUniqueId` atau `ignoredAt`).
- **Input Mengantar:** Menarik order `in_process` Scalev (`pull`), mengecek alokasi stok, validasi kode pos (`KodeposRef`, termasuk varian tanpa spasi dan fallback kota+kodepos untuk kecamatan pemekaran saat nama kecamatan belum terdaftar di `KodeposRef`), catatan & CS handler (`InputMengantarHandlerMapping`), lalu mengirim order ke Mengantar (`send/route.ts` hanya aktif bila `INPUT_MENGANTAR_SEND_ENABLED === "1"`, selain itu dry-run). Seluruh mutasi siklus (`reprioritize`, `fix-gudang`, `restore`, `exclude`, `handler-mappings`, `reconcile`, dan klaim kirim atomik `ready` → `sending`) diserialisasi lewat advisory lock `input_mengantar_cycle` untuk mencegah alokasi atau pengiriman ganda. Order berstatus `send_uncertain` / `sending` otomatis dipindahkan ke `sent` saat resinya di-scan di Packing (`markInputMengantarAllocationPacked`), dan yang masih tersisa ditampilkan di banner peringatan Antrian Order serta tab `Perlu Cek Mengantar` pada Riwayat lengkap dengan aksi rekonsiliasi manual (`Terkirim` / `Lepas Stok`).
- **Upload Data Khusus Shopee (`POST /api/upload/shopee`, `POST /api/upload/shopee-kilat-pdf`, & `/api/upload/preview`):** Upload massal Scalev, Mengantar, snapshot stok, stok gudang, dan sales format lama dinonaktifkan (`410`). Satu kali upload export pesanan Shopee otomatis mencatat `DailySales` (`channel = "shopee"`) untuk semua pesanan non-batal **sekaligus** memasukkan pesanan reguler `"Perlu Dikirim"` ber-resi ke antrian `OutboundOrder` (`PENDING`) untuk Scan Packing, tanpa memotong stok langsung dan tanpa `reverseOutflowsInRange`. Import Produk (`/api/import`) hanya membuat master produk dengan saldo awal `0` di semua gudang aktif.
- **Konsinyasi Shopee Kilat (`ShopeeKilatParcel` & gudang virtual `Shopee Kilat`):**
  1. **Kirim Titipan:** Admin mengunggah **PDF resi Shopee Pengiriman Kilat** di tab `PDF Shopee Kilat` (`/upload`, diekstrak client-side memakai `ShopeeMapping`) untuk membentuk antrian `PENDING_SEND`. Saat paket fisik dikirim dari gudang fisik (gudang akun untuk staf bercakupan gudang, atau pilihan gudang fisik untuk `OWNER`/`OPS_ADMIN`), staf scan barcode di tab **Shopee Kilat** (`/packing-scan/shopee-kilat`, `POST /api/packing-scan/shopee-kilat`) → memindahkan `Inventory` dari gudang pengirim ke gudang virtual `Shopee Kilat` (`IN_CONSIGNMENT`) **tanpa** menulis `StockMutation` (belum HPP keluar).
  2. **Laku Terjual:** Saat upload Excel `Order.all` Shopee (`POST /api/upload/shopee`), resi yang cocok dengan `ShopeeKilatParcel` tidak masuk antrian packing fisik; jika berstatus `IN_CONSIGNMENT`, status diubah menjadi `SOLD` secara idempoten dan memanggil `recordOutflow` pada gudang virtual `Shopee Kilat` (`Inventory` berkurang + `StockMutation.outQty` HPP tercatat). Pesanan lama sebelum fitur aktif diabaikan oleh jalur konsinyasi.
  3. **Retur Fisik ke Depok (`lookupShopeeKilatReturn` + `tryProcessShopeeKilatReturn`):** Semua retur fisik Shopee Kilat—baik **retur tak laku 21–30 hari** (`IN_CONSIGNMENT` → `RETURNED_UNSOLD`, channel `shopee_kilat_unsold`) maupun **retur pembeli / RTS** (`SOLD` → `RETURNED_RTS`, channel `shopee_kilat`)—selalu diarahkan ke **Gudang Depok**. Retur tak laku hanya memindahkan `Inventory` dari `Shopee Kilat` kembali ke `Depok` (untuk `GOOD`/`DIFFERENT`) tanpa `StockMutation`, sedangkan retur RTS memanggil `recordInflow` di `Depok`.

---

## 4. Mesin ROP v4-D Hybrid (`src/domains/rop/rop-v4-engine.ts`)

- **Stok Efektif Bersih & Pending Order (`src/domains/rop/pending-orders.ts`):**
  - `Stok Efektif Bersih = totalStock + poActiveQty + poPendingQty - pendingOrderQty` (DOI fisik memakai stok bebas `max(0, totalStock - pendingOrderQty)`).
  - `pendingOrderQty` menggabungkan antrian run terbaru `InputMengantarOrder` yang belum terkirim (`stok_kurang`, `ready`, `sending`, `send_uncertain`) ditambah `OutboundOrder` berstatus `PENDING` (sudah ber-resi, belum Scan Packing), dengan deduplikasi seluruh `OutboundOrder` ber-resi sama agar order yang sudah di-Scan Packing tidak terhitung ganda.
  - **Otomatisasi Status `Iklan Mati` (10:00, 13:00, & 18:00 WIB):** Diperbarui otomatis oleh `runAutoRestockSync` (`src/domains/rop/auto-restock-sync.ts`) berdasarkan `spendToday` dari Gacor. Produk Meta Ads (dalam jendela sinyal 30 hari) dengan `spendToday === 0` otomatis berstatus `reorderEnabled = false` dan tampil di stage **`IKLAN_MATI`** (0 forecast, hanya menutup defisit `pendingOrderQty > totalStock + poActiveQty + poPendingQty` dengan penanda `Tutup antre`); bila `spendToday > 0`, `reorderEnabled` otomatis aktif kembali dan label `Iklan Mati` hilang. Produk Non-Ads murni dan channel upload manual 7 hari terakhir (TikTok/Google/SnackVideo) dilindungi, dan update ditahan aman jika Gacor tidak terjangkau atau `totalSpendToday <= 0`.
- **Calendar WMA (Hari Selesai `1..30`):** Menghitung rata-rata berbobot harian berdasarkan jumlah hari kalender sejak `firstSaleDate` (jendela `daysAgo 1..30` agar hari berjalan tidak memicu *off-by-one*).
- **Lead Time Efektif (`resolveEffectiveLeadTimeDays`):** Memakai persentil aktual PO diterima dalam 90 hari terakhir (dibulatkan ke atas `Math.ceil`, clamp `2..30` hari; `P90` untuk `WINNING` cepat, `P75` untuk `WINNING` reguler & `NON_ADS` Evergreen, median untuk lainnya), atau fallback `3` hari bila master masih default `5`.
- **Integrasi Sinyal Gacor (`/api/ads-reporting/rop-signals`) — Aturan Fase 1 (Pareto Small-Batch + Winning Aman):** Mencocokkan `parentSku` produk (atau prefix SKU multi-segmen terpanjang ke terpendek — PR #76) ke 4 fase iklan (`TESTING`, `WINNING`, `WATCH_BONCOS`, `IKLAN_MATI`) + `NON_ADS` (plus policy `CONSUMABLE` khusus SKU kemasan):
  - `WINNING`: tetap aman (`LT P75/P90 + 1h` safety, buffer nyaman `4h` naik / `3h` stabil / `1h` turun).
  - `NON_ADS` Evergreen (umur aktif jual `>= 30` hari & `>= 2` pcs/hari): `LT_P75` + buffer tipis (`3h` naik / `2h` stabil / `1h` turun).
  - `CONSUMABLE` (`Product.isConsumable = true`): membaca pemakaian harian dari `StockMutation.outQty` (bukan `DailySales`), langsung aktif memakai `LT_P75` + buffer tipis (`3h`/`2h`/`1h`) tanpa menunggu umur 30 hari, serta tidak pernah dimatikan oleh sinkronisasi sinyal iklan Gacor.
  - `TESTING`: ketat (`ROP 2 hari`, `Target 3 hari`) jika ada penjualan 3 hari terakhir.
  - `IKLAN_MATI`, `WATCH_BONCOS`, & `NON_ADS` pelan (`< 2` pcs/hari atau umur `< 30` hari): mode **Pending-Only** (`0` forecast, hanya beli pas menutup defisit pending order).
- **5 Status MECE:** `REORDER`, `HEALTHY`, `SLOW_MOVING` (termasuk sisa stok produk `IKLAN_MATI`), `DEAD_STOCK`, `INACTIVE` + sinyal peringatan (`adOffHint` khusus non-`IKLAN_MATI`, `resumeHint`, `velocitySpikeHint`).
- **Halaman Kesehatan Stok (`/kesehatan-stok`, khusus `cost.view`):** Menyajikan KPI `% PO Nyangkut (<50% terjual, matang >=14h, rolling 30h)`, `PO Override Rate`, `Fill Rate Winning & Est. Margin Hilang`, `DIO Stok Aktif`, grafik harian Komposisi Modal (toggle Semua vs Tanpa Fosil `>90h`, `Rp` vs `%`), Fill Rate, PO Nyangkut vs Override, serta panel Aging Bucket + RTS ke stok lambat/mati, Pencairan Dead Stock bulanan, serta daftar PO Nyangkut & PO Override (evaluasi performa supplier dipusatkan di tab Supplier halaman Pembelian dengan periode 90 hari / semua waktu tanpa metrik P75).
- Bila Gacor tidak terhubung (`GACOR_BASE_URL` / `GACOR_ROP_SIGNALS_TOKEN` kosong), ROP tetap berjalan dengan klasifikasi `NON_ADS` / fallback aman.

---

## 5. Kontrak Integrasi JDM ADS (Gacor)

- **Baca Katalog SKU (`GET /api/products?view=sku-catalog` & `view=sku-search`):** Dijaga `STOCKPILOT_READONLY_TOKEN`. Mengembalikan SKU aktif maupun nonaktif agar tidak terjadi penggunaan ulang SKU lama.
- **Provisioning Produk (`POST|DELETE /api/integrations/jdm/product-provisioning`):** Dijaga `STOCKPILOT_JDM_WRITE_TOKEN`, idempotency key, duplicate guard transaksional, dan sakelar `STOCKPILOT_JDM_WRITE_MODE` (hanya `live` yang menulis; lainnya dry-run). Kode offer Scalev bersifat virtual dan tidak dibuat sebagai `Product` fisik.

---

## 6. Model RBAC & Peran (Fase 1a–1c)

Sistem menggunakan **42 izin granular** (`RoleDefinition` + `RolePermission` di `src/lib/permissions.ts`):
- **6 Peran Aktif Internal (Bosbot HQ) + 1 Peran Mitra Eksternal:** `OWNER` (Admin penuh), `INVENTORY_CONTROL`, `HEAD_ADVERTISER`, `FINANCE`, `OPS_ADMIN`, `CS` (dikelola di Bosbot HQ), dan peran mitra eksternal `GUDANG_LUAR` (`assignableFromHq: false`, login email+password khusus mitra eksternal yang dikelola di Stokin — digunakan oleh gudang eksternal Bogor & Depok).
- **4 Peran Lama (Dipensiunkan):** `WAREHOUSE_STAFF`, `PACKER`, `INPUT_STAFF`, `STOCK_VIEWER` berstatus `active: false` dan `assignableFromHq: false` (disembunyikan dari UI pengaturan peran & pengguna serta ditolak di Bosbot HQ).
- **Terpusat di Bosbot HQ:** Anggota tim internal (`assignableFromHq !== false`) disinkronkan dari Bosbot HQ (`GET /api/bosbot/apps/stokin/members`); Stokin hanya mengatur penugasan gudang (`warehouseId`), sementara pembuatan/ubah/nonaktif akun & reset password internal dilakukan di Bosbot HQ.
- **Masking HPP & Supplier (`cost.view`):** Peran tanpa `cost.view` (termasuk `WAREHOUSE_STAFF`, `STOCK_VIEWER`, `PACKER`, `CS`, `GUDANG_LUAR`) tidak boleh menerima kolom HPP, `supplier`, harga beli, atau `gacorSignal` dari API maupun UI, dan seluruh akses/mutasi stok maupun PO terkunci ke gudang masing-masing.
