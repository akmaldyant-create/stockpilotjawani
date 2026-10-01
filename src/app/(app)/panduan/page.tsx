"use client";

import { useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import {
  BookOpen, Upload, ShoppingCart, Warehouse, BarChart3,
  Activity, Link2, ChevronDown, ChevronRight, CheckCircle,
} from "lucide-react";

type Section = "implementasi" | "upload" | "sales" | "pembelian" | "mutasi" | "mapping" | "dashboard" | "stok" | "faq";

interface GuideSection {
  id: Section;
  icon: React.ElementType;
  title: string;
  subtitle: string;
}

const sections: GuideSection[] = [
  { id: "implementasi", icon: BookOpen, title: "Alur Implementasi", subtitle: "Langkah-langkah memulai StockPilot" },
  { id: "upload", icon: Upload, title: "Upload Data", subtitle: "Sales, stok gudang, barang keluar" },
  { id: "dashboard", icon: BarChart3, title: "Dashboard", subtitle: "Cara baca data dan status produk" },
  { id: "pembelian", icon: ShoppingCart, title: "Pembelian (PO)", subtitle: "Buat PO, bayar, terima barang" },
  { id: "stok", icon: Warehouse, title: "Stok & Inventory", subtitle: "Lihat stok per gudang" },
  { id: "sales", icon: BarChart3, title: "Sales", subtitle: "Data penjualan per channel" },
  { id: "mutasi", icon: Activity, title: "Mutasi Stok", subtitle: "Barang masuk/keluar, picking list" },
  { id: "mapping", icon: Link2, title: "Mapping Produk", subtitle: "Hubungkan nama Scalev/Shopee ke SKU" },
  { id: "faq", icon: BookOpen, title: "FAQ", subtitle: "Pertanyaan umum" },
];

function Step({ no, children }: { no: number; children: React.ReactNode }) {
  return (
    <div className="flex gap-3 mb-3">
      <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-white text-xs font-bold mt-0.5">{no}</div>
      <div className="text-sm leading-relaxed">{children}</div>
    </div>
  );
}

function Tip({ children }: { children: React.ReactNode }) {
  return (
    <div className="bg-primary/5 border-l-3 border-primary px-4 py-3 rounded-r-lg my-3 text-sm">
      <strong className="text-primary">Tip:</strong> {children}
    </div>
  );
}

function Warning({ children }: { children: React.ReactNode }) {
  return (
    <div className="bg-warning-muted border-l-3 border-warning px-4 py-3 rounded-r-lg my-3 text-sm">
      <strong className="text-warning">Penting:</strong> {children}
    </div>
  );
}

function Term({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="mb-2">
      <span className="font-semibold text-primary">{label}</span>
      <span className="text-muted-foreground"> — </span>
      <span className="text-sm">{children}</span>
    </div>
  );
}

export default function PanduanPage() {
  const [active, setActive] = useState<Section>("implementasi");
  const [expanded, setExpanded] = useState<Set<string>>(new Set(["phase1"]));

  function toggle(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  return (
    <div className="flex gap-6 h-full">
      {/* Sidebar navigation */}
      <div className="w-64 shrink-0 hidden md:block">
        <h2 className="text-lg font-bold mb-4">Panduan</h2>
        <nav className="space-y-1">
          {sections.map((s) => (
            <button
              key={s.id}
              onClick={() => setActive(s.id)}
              className={`flex items-center gap-2.5 w-full text-left px-3 py-2 rounded-lg text-sm transition-colors ${
                active === s.id ? "bg-primary/10 text-primary font-medium" : "text-muted-foreground hover:bg-muted"
              }`}
            >
              <s.icon className="h-4 w-4 shrink-0" />
              {s.title}
            </button>
          ))}
        </nav>
      </div>

      {/* Mobile nav */}
      <div className="md:hidden mb-4 w-full">
        <select className="w-full h-10 rounded-lg border border-input px-3 text-sm" value={active} onChange={(e) => setActive(e.target.value as Section)}>
          {sections.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
        </select>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-auto pb-8">
        <h1 className="text-[22px] font-extrabold tracking-tight mb-1">{sections.find(s => s.id === active)?.title}</h1>
        <p className="text-[12px] text-muted-foreground mb-6">{sections.find(s => s.id === active)?.subtitle}</p>

        {/* ===== IMPLEMENTASI ===== */}
        {active === "implementasi" && (
          <div className="space-y-4">
            <p className="text-sm">Ikuti langkah-langkah berikut untuk memulai StockPilot di tim kamu.</p>

            {/* Phase 1 */}
            <Card className="border-border/60">
              <button className="w-full text-left px-4 py-3 flex items-center gap-2" onClick={() => toggle("phase1")}>
                {expanded.has("phase1") ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                <span className="font-semibold">Minggu 1: Persiapan Data</span>
              </button>
              {expanded.has("phase1") && (
                <CardContent className="pt-0">
                  <Step no={1}><strong>SO seluruh gudang</strong> — Hitung stok fisik real di Kediri, Bogor, dan Depok. Catat dalam format Excel (SKU + Gudang + Stock Sekarang).</Step>
                  <Step no={2}><strong>Upload stok ke StockPilot</strong> — Buka Quick Upload &gt; tab Stok Gudang. Upload file hasil SO. Ini jadi titik nol stok.</Step>
                  <Step no={3}><strong>Mapping produk</strong> — Buka Mapping. Pastikan semua produk Scalev dan Mengantar sudah terhubung ke SKU. Produk yang belum mapping tidak akan tercatat.</Step>
                  <Step no={4}><strong>Input supplier</strong> — Buka Pembelian &gt; tab Supplier. Tambahkan supplier yang sering dipakai beserta link Shopee-nya.</Step>
                  <Step no={5}><strong>Test upload 1 hari</strong> — Upload 1 file data sales Scalev + 1 file data mengantar. Cek angka di Dashboard dan Sales apakah masuk akal.</Step>
                  <Warning>Jangan upload data sales sebelum upload stok gudang. Urutan penting agar stok tidak minus.</Warning>
                </CardContent>
              )}
            </Card>

            {/* Phase 2 */}
            <Card className="border-border/60">
              <button className="w-full text-left px-4 py-3 flex items-center gap-2" onClick={() => toggle("phase2")}>
                {expanded.has("phase2") ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                <span className="font-semibold">Minggu 2: Training Tim</span>
              </button>
              {expanded.has("phase2") && (
                <CardContent className="pt-0">
                  <p className="text-sm mb-3">Training dilakukan <strong>per role</strong>, bukan rame-rame. Setiap orang hanya perlu tahu bagian yang relevan.</p>
                  <div className="space-y-3">
                    <div className="bg-info-muted rounded-lg p-3 border border-info-border">
                      <p className="font-semibold text-sm mb-1 text-info">Inventory Control (30 menit)</p>
                      <ul className="text-sm text-muted-foreground space-y-1">
                        <li>• <strong>Upload data sales harian</strong> — Quick Upload &gt; tab Data Sales &gt; upload CSV Scalev</li>
                        <li>• <strong>Upload data barang keluar</strong> — Quick Upload &gt; tab Barang Keluar &gt; upload data mengantar</li>
                        <li>• <strong>Buat PO baru</strong> — Pembelian &gt; tab Perlu Beli &gt; centang produk &gt; klik Beli &gt; isi supplier, gudang, no pesanan, harga beli</li>
                        <li>• <strong>Mapping produk baru</strong> — Mapping &gt; tab Scalev/Mengantar &gt; hubungkan nama produk ke SKU</li>
                        <li>• <strong>Monitoring dashboard</strong> — Cek produk slow moving, stok habis, follow up PO belum bayar ke Finance</li>
                      </ul>
                    </div>
                    <div className="bg-warning-muted rounded-lg p-3 border border-warning-border">
                      <p className="font-semibold text-sm mb-1 text-warning">Finance (15 menit)</p>
                      <ul className="text-sm text-muted-foreground space-y-1">
                        <li>• Buka Pembelian &gt; tab PO Aktif</li>
                        <li>• Cek pesanan di Shopee berdasarkan No. Pesanan (klik ikon copy)</li>
                        <li>• Bayar pesanan via VA BCA</li>
                        <li>• Klik tombol <strong>&quot;Bayar&quot;</strong> pada PO yang sudah dibayar &rarr; status jadi Paid</li>
                        <li>• Klik ikon Invoice &gt; masukkan <strong>total bayar aktual</strong> &rarr; selisih harga otomatis didistribusikan ke HPP</li>
                      </ul>
                    </div>
                    <div className="bg-success-muted rounded-lg p-3 border border-success-border">
                      <p className="font-semibold text-sm mb-1 text-success">Warehouse / Gudang (20 menit)</p>
                      <ul className="text-sm text-muted-foreground space-y-1">
                        <li>• <strong>Terima barang</strong> — Pembelian &gt; PO Aktif &gt; filter status Paid &gt; klik &quot;Terima&quot;</li>
                        <li>• <strong>QC &amp; adjust qty</strong> — Input qty diterima per item (kurangi jika rusak/kurang)</li>
                        <li>• Stok otomatis bertambah setelah konfirmasi</li>
                        <li>• <strong>Stock Opname mingguan</strong> — Stock Opname &gt; Mulai SO &gt; pilih gudang &gt; input stok fisik per produk</li>
                        <li>• Review selisih &gt; Selesaikan SO &gt; stok otomatis di-adjust</li>
                      </ul>
                    </div>
                    <div className="bg-violet-muted rounded-lg p-3 border border-violet-border">
                      <p className="font-semibold text-sm mb-1 text-violet">Head of Advertising</p>
                      <ul className="text-sm text-muted-foreground space-y-1">
                        <li>• <strong>HANYA role ini</strong> yang boleh menambah SKU baru di halaman Produk</li>
                        <li>• Buka Produk &gt; Tambah Produk &gt; pilih kategori &gt; isi SKU sesuai standar penamaan</li>
                        <li>• Standar SKU: [KAT]-[PRODUK]-[VARIAN] — maks 15 karakter, tanpa spasi</li>
                      </ul>
                    </div>
                    <div className="bg-danger-muted rounded-lg p-3 border border-danger-border">
                      <p className="font-semibold text-sm mb-1 text-danger">Head of Operational</p>
                      <ul className="text-sm text-muted-foreground space-y-1">
                        <li>• <strong>HANYA role ini</strong> yang boleh input manual mutasi stok (tambah/kurangi)</li>
                        <li>• Mutasi Stok &gt; Input Manual &gt; pilih produk, gudang, qty, tipe (masuk/keluar)</li>
                        <li>• Digunakan untuk koreksi stok yang tidak bisa melalui upload/PO (retur, barang hilang, dll)</li>
                        <li>• Setiap input manual wajib disertai catatan alasan</li>
                      </ul>
                    </div>
                  </div>
                </CardContent>
              )}
            </Card>

            {/* Phase 3 */}
            <Card className="border-border/60">
              <button className="w-full text-left px-4 py-3 flex items-center gap-2" onClick={() => toggle("phase3")}>
                {expanded.has("phase3") ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                <span className="font-semibold">Minggu 3: Jalankan Paralel</span>
              </button>
              {expanded.has("phase3") && (
                <CardContent className="pt-0">
                  <Step no={1}>Jalankan StockPilot <strong>bersamaan</strong> dengan spreadsheet lama selama 1-2 minggu.</Step>
                  <Step no={2}>Bandingkan angka stok, sales, dan mutasi antara keduanya.</Step>
                  <Step no={3}>Kalau data <strong>cocok dan konsisten</strong> selama 1 minggu &gt; matikan spreadsheet.</Step>
                  <Warning>Jangan matikan spreadsheet sebelum yakin data StockPilot akurat. Lebih baik paralel lebih lama daripada kehilangan data.</Warning>
                </CardContent>
              )}
            </Card>

            {/* Rutinitas harian */}
            <Card className="border-border/60">
              <button className="w-full text-left px-4 py-3 flex items-center gap-2" onClick={() => toggle("daily")}>
                {expanded.has("daily") ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                <span className="font-semibold">Rutinitas Harian Setelah Go-Live</span>
              </button>
              {expanded.has("daily") && (
                <CardContent className="pt-0">
                  <div className="space-y-2 text-sm">
                    <div className="flex items-start gap-2"><CheckCircle className="h-4 w-4 text-info mt-0.5 shrink-0" /><span><strong>Pagi — Inventory Control:</strong> Upload data sales Scalev (tab Data Sales) + data mengantar (tab Barang Keluar)</span></div>
                    <div className="flex items-start gap-2"><CheckCircle className="h-4 w-4 text-info mt-0.5 shrink-0" /><span><strong>Pagi — Inventory Control:</strong> Cek Dashboard &gt; tab Perlu Beli. Buat PO untuk produk urgent.</span></div>
                    <div className="flex items-start gap-2"><CheckCircle className="h-4 w-4 text-info mt-0.5 shrink-0" /><span><strong>Pagi — Inventory Control:</strong> Follow up PO yang sudah lama berstatus Ordered ke Finance</span></div>
                    <div className="flex items-start gap-2"><CheckCircle className="h-4 w-4 text-warning mt-0.5 shrink-0" /><span><strong>Siang — Finance:</strong> Bayar PO di Shopee &gt; klik &quot;Bayar&quot; &gt; input invoice</span></div>
                    <div className="flex items-start gap-2"><CheckCircle className="h-4 w-4 text-success mt-0.5 shrink-0" /><span><strong>Kapan saja — Warehouse:</strong> Barang datang &gt; QC &gt; klik &quot;Terima&quot; di PO Paid &gt; adjust qty</span></div>
                    <div className="flex items-start gap-2"><CheckCircle className="h-4 w-4 text-success mt-0.5 shrink-0" /><span><strong>Mingguan — Warehouse:</strong> Stock Opname per gudang &gt; input stok fisik &gt; selesaikan SO</span></div>
                  </div>
                </CardContent>
              )}
            </Card>
          </div>
        )}

        {/* ===== UPLOAD ===== */}
        {active === "upload" && (
          <div className="space-y-4">
            <p className="text-sm">Halaman Quick Upload memiliki 3 tab untuk jenis data yang berbeda.</p>

            <Card className="border-border/60"><CardContent className="py-4">
              <h3 className="font-semibold mb-2">Tab: Data Sales</h3>
              <p className="text-sm text-muted-foreground mb-2">Upload file CSV dari Scalev. Sistem otomatis mendeteksi format.</p>
              <Step no={1}>Buka Quick Upload &gt; tab <strong>Data Sales</strong></Step>
              <Step no={2}>Drag & drop file CSV Scalev atau klik untuk upload</Step>
              <Step no={3}>Isi <strong>periode tanggal</strong> (Dari - Sampai)</Step>
              <Step no={4}>Klik Upload. Sistem preview dulu &gt; mapping jika ada produk baru &gt; baru submit</Step>
              <Warning>Data sales lama di periode yang sama akan dihapus dan diganti data baru. Ini mencegah double-counting.</Warning>
            </CardContent></Card>

            <Card className="border-border/60"><CardContent className="py-4">
              <h3 className="font-semibold mb-2">Tab: Stok Gudang</h3>
              <p className="text-sm text-muted-foreground mb-2">Upload snapshot stok terkini per gudang. Stok di-overwrite.</p>
              <Step no={1}>Buka Quick Upload &gt; tab <strong>Stok Gudang</strong></Step>
              <Step no={2}>Upload file Excel/CSV dengan kolom: SKU, Gudang, Stock Sekarang</Step>
              <Step no={3}>Sistem otomatis detect kolom dan update stok</Step>
              <Tip>Upload stok gudang idealnya setelah SO (Stock Opname) agar data akurat.</Tip>
            </CardContent></Card>

            <Card className="border-border/60"><CardContent className="py-4">
              <h3 className="font-semibold mb-2">Tab: Barang Keluar</h3>
              <p className="text-sm text-muted-foreground mb-2">Upload data shipped untuk mutasi barang keluar. Mendukung Scalev CSV dan Data Mengantar.</p>
              <Step no={1}>Buka Quick Upload &gt; tab <strong>Barang Keluar</strong></Step>
              <Step no={2}>Upload file (Scalev CSV atau Excel Mengantar)</Step>
              <Step no={3}>Isi periode &gt; Upload</Step>
              <p className="text-sm mt-2"><strong>Data Mengantar:</strong> Gudang asal otomatis dari kolom &quot;Sender Name&quot; (HAVANA STORE KEDIRI/BOGOR/DEPOK).</p>
              <p className="text-sm"><strong>Data Scalev:</strong> Gudang dari kolom &quot;origin&quot;.</p>
            </CardContent></Card>
          </div>
        )}

        {/* ===== DASHBOARD ===== */}
        {active === "dashboard" && (
          <div className="space-y-4">
            <p className="text-sm">Dashboard menampilkan ringkasan inventory dan status produk. Hover di header kolom untuk penjelasan.</p>

            <Card className="border-border/60"><CardContent className="py-4">
              <h3 className="font-semibold mb-3">Istilah Penting</h3>
              <Term label="WMA">Weighted Moving Average — rata-rata penjualan per hari. 7 hari terakhir diberi bobot lebih besar.</Term>
              <Term label="ROP">Reorder Point — titik stok minimum. Jika stok di bawah ROP, sistem sarankan untuk beli.</Term>
              <Term label="DOI">Days of Inventory — stok cukup untuk berapa hari. Merah jika ≤3 hari, kuning jika &gt;20 hari (overstocked).</Term>
              <Term label="Order Qty">Jumlah yang disarankan untuk dibeli. Rumus: WMA &times; Target Days - Stok - PO Aktif.</Term>
              <Term label="PO Aktif">Jumlah unit yang sudah dipesan tapi belum diterima di gudang.</Term>
            </CardContent></Card>

            <Card className="border-border/60"><CardContent className="py-4">
              <h3 className="font-semibold mb-3">Status Produk</h3>
              <div className="space-y-2 text-sm">
                <div className="flex items-center gap-2"><span className="px-2 py-0.5 rounded text-xs font-medium bg-danger-solid text-white">Habis</span> Stok 0, ada data penjualan. Perlu beli segera.</div>
                <div className="flex items-center gap-2"><span className="px-2 py-0.5 rounded text-xs font-medium bg-danger-muted text-danger">Reorder</span> Order Qty &gt; 0. Stok tidak cukup untuk target days.</div>
                <div className="flex items-center gap-2"><span className="px-2 py-0.5 rounded text-xs font-medium bg-warning-muted text-warning">Slow Moving</span> Demand turun (falling) + DOI &gt; 20 hari. Jangan beli, awasi.</div>
                <div className="flex items-center gap-2"><span className="px-2 py-0.5 rounded text-xs font-medium bg-orange-muted text-orange">Overstock</span> DOI &gt; 30 hari. Stok terlalu banyak dibanding demand.</div>
                <div className="flex items-center gap-2"><span className="px-2 py-0.5 rounded text-xs font-medium bg-success-muted text-success">Aman</span> Stok cukup, tidak perlu aksi.</div>
                <div className="flex items-center gap-2"><span className="px-2 py-0.5 rounded text-xs font-medium bg-neutral-muted text-muted-foreground">No Data</span> Belum ada data penjualan. Belum bisa dihitung.</div>
              </div>
            </CardContent></Card>

            <Card className="border-border/60"><CardContent className="py-4">
              <h3 className="font-semibold mb-3">Target Days berdasarkan Momentum</h3>
              <p className="text-sm text-muted-foreground mb-2">Momentum dihitung dari perbandingan rata-rata 7 hari vs 14 hari terakhir.</p>
              <div className="text-sm space-y-1">
                <p><strong>Rising</strong> (demand naik &gt;20%) &rarr; target 10 hari stok</p>
                <p><strong>Stable</strong> (normal) &rarr; target 7 hari stok</p>
                <p><strong>Falling</strong> (demand turun &gt;20%) &rarr; target 5 hari stok — minimalisir dead stock</p>
                <p><strong>New</strong> (belum ada data) &rarr; target 3 hari stok</p>
              </div>
            </CardContent></Card>
          </div>
        )}

        {/* ===== PEMBELIAN ===== */}
        {active === "pembelian" && (
          <div className="space-y-4">
            <Card className="border-border/60"><CardContent className="py-4">
              <h3 className="font-semibold mb-3">Alur Pembelian (Purchase Order)</h3>
              <div className="flex items-center gap-2 text-sm mb-4 flex-wrap">
                <span className="px-2 py-1 rounded bg-info-muted text-info font-medium">Ordered</span>
                <span>&rarr;</span>
                <span className="px-2 py-1 rounded bg-warning-muted text-warning font-medium">Paid</span>
                <span>&rarr;</span>
                <span className="px-2 py-1 rounded bg-success-muted text-success font-medium">Diterima</span>
              </div>
              <Step no={1}><strong>Purchasing:</strong> Pilih produk di tab Perlu Beli &gt; centang &gt; klik &quot;Beli&quot;</Step>
              <Step no={2}>Isi supplier, gudang tujuan, no pesanan Shopee (14 karakter), harga beli per produk</Step>
              <Step no={3}>Klik nama produk untuk buka link CO di marketplace</Step>
              <Step no={4}><strong>Finance:</strong> Cek PO di tab PO Aktif &gt; bayar di Shopee &gt; klik &quot;Bayar&quot;</Step>
              <Step no={5}>Klik ikon Invoice &gt; masukkan total bayar. Selisih otomatis didistribusikan ke HPP per item.</Step>
              <Step no={6}><strong>Gudang:</strong> Barang datang &gt; klik &quot;Terima&quot; &gt; adjust qty jika ada rusak/kurang</Step>
              <Tip>Stok otomatis bertambah setelah klik Terima. Tidak perlu upload stok lagi.</Tip>
            </CardContent></Card>

            <Card className="border-border/60"><CardContent className="py-4">
              <h3 className="font-semibold mb-3">Tab Supplier</h3>
              <p className="text-sm text-muted-foreground mb-2">Kelola daftar supplier. Klik supplier untuk lihat SKU yang pernah dibeli beserta harga rata-rata.</p>
              <p className="text-sm">Paste link Shopee saat tambah supplier &rarr; nama toko otomatis terisi dari URL.</p>
            </CardContent></Card>
          </div>
        )}

        {/* ===== STOK ===== */}
        {active === "stok" && (
          <div className="space-y-4">
            <Card className="border-border/60"><CardContent className="py-4">
              <h3 className="font-semibold mb-3">Halaman Stok</h3>
              <p className="text-sm text-muted-foreground mb-2">Menampilkan stok per produk per gudang. Bisa filter per gudang dan search.</p>
              <p className="text-sm">Stok diupdate dari:</p>
              <ul className="text-sm space-y-1 mt-1 ml-4">
                <li>• <strong>Upload stok gudang</strong> (snapshot) &rarr; overwrite stok</li>
                <li>• <strong>Upload barang keluar</strong> (mengantar/scalev) &rarr; stok berkurang</li>
                <li>• <strong>PO diterima</strong> &rarr; stok bertambah</li>
              </ul>
              <Warning>Lakukan SO (Stock Opname) minimal 1x seminggu untuk memastikan stok di sistem sesuai stok fisik.</Warning>
            </CardContent></Card>
          </div>
        )}

        {/* ===== SALES ===== */}
        {active === "sales" && (
          <div className="space-y-4">
            <Card className="border-border/60"><CardContent className="py-4">
              <h3 className="font-semibold mb-3">Halaman Sales</h3>
              <p className="text-sm text-muted-foreground mb-2">Data penjualan 14 hari terakhir per produk, dengan breakdown per channel (Scalev, Shopee).</p>
              <p className="text-sm mb-2"><strong>Trend:</strong> Perbandingan rata-rata 7 hari terakhir vs 7 hari sebelumnya.</p>
              <p className="text-sm text-success">+43% = demand naik</p>
              <p className="text-sm text-danger">-25% = demand turun</p>
              <p className="text-sm text-muted-foreground">Stabil = selisih &lt; 1%</p>
              <Tip>Klik baris produk untuk expand dan lihat detail penjualan per hari.</Tip>
            </CardContent></Card>
          </div>
        )}

        {/* ===== MUTASI ===== */}
        {active === "mutasi" && (
          <div className="space-y-4">
            <Card className="border-border/60"><CardContent className="py-4">
              <h3 className="font-semibold mb-3">Halaman Mutasi Stok</h3>
              <p className="text-sm text-muted-foreground mb-2">Lihat barang masuk dan keluar per gudang. Bisa filter tanggal dan gudang.</p>
              <Step no={1}>Set tanggal (default hari ini)</Step>
              <Step no={2}>Pilih gudang (atau semua)</Step>
              <Step no={3}>Klik <strong>Download Picking List</strong> &rarr; PDF siap print untuk tim gudang</Step>
              <h4 className="font-semibold mt-4 mb-2">Input Manual</h4>
              <p className="text-sm text-muted-foreground mb-2">Untuk mencatat mutasi yang tidak otomatis (misal: barang keluar dari Shopee, retur).</p>
              <Step no={1}>Klik <strong>Input Manual</strong></Step>
              <Step no={2}>Pilih Barang Keluar atau Barang Masuk</Step>
              <Step no={3}>Pilih produk, gudang, qty, tanggal, catatan</Step>
            </CardContent></Card>
          </div>
        )}

        {/* ===== MAPPING ===== */}
        {active === "mapping" && (
          <div className="space-y-4">
            <Card className="border-border/60"><CardContent className="py-4">
              <h3 className="font-semibold mb-3">Mapping Produk</h3>
              <p className="text-sm text-muted-foreground mb-2">Nama produk di Scalev/Mengantar/Shopee berbeda dari SKU di StockPilot. Mapping menghubungkan keduanya.</p>
              <p className="text-sm mb-3">Ada 3 tab: <strong>Scalev</strong>, <strong>Mengantar</strong>, <strong>Shopee</strong>.</p>
              <h4 className="font-semibold mb-2">Scalev & Mengantar</h4>
              <p className="text-sm text-muted-foreground mb-2">Nama produk sama. Mapping shared — sekali mapping berlaku untuk keduanya.</p>
              <Step no={1}>Upload file Scalev/Mengantar &gt; produk yang tidak ditemukan masuk ke &quot;Belum Mapping&quot;</Step>
              <Step no={2}>Ketik SKU di kolom &quot;Pilih Produk&quot; &gt; klik untuk mapping</Step>
              <Step no={3}>Jika produk belum ada, klik ikon + untuk tambah produk baru</Step>
              <h4 className="font-semibold mt-4 mb-2">Shopee</h4>
              <p className="text-sm text-muted-foreground mb-2">Mapping berdasarkan SKU Induk + Nama Variasi. Gudang boleh dikosongkan: stok dipotong dari gudang akun yang men-scan. Kalau gudang diisi, akun yang scan harus gudang yang sama.</p>
            </CardContent></Card>
          </div>
        )}

        {/* ===== FAQ ===== */}
        {active === "faq" && (
          <div className="space-y-3">
            {[
              ["Kenapa stok bisa minus?", "Stok berkurang dari upload barang keluar. Jika belum upload stok gudang terbaru (SO), stok bisa minus. Solusi: upload snapshot stok gudang untuk reset ke angka real."],
              ["Kenapa ada produk 'Belum Mapping'?", "Nama produk di file Scalev/Mengantar/Shopee belum dihubungkan ke SKU di StockPilot. Buka halaman Mapping untuk menyelesaikan."],
              ["Apa bedanya upload di tab Data Sales vs Barang Keluar?", "Data Sales hanya simpan data penjualan (untuk analisa demand). Barang Keluar mengurangi stok gudang (untuk tracking inventory). File bisa sama, tapi efeknya berbeda."],
              ["Kalau upload ulang file yang sama, apa yang terjadi?", "Data lama di periode yang sama dihapus dan diganti data baru. Tidak akan double-counting."],
              ["Kapan harus SO gudang?", "Minimal 1x seminggu. SO memastikan stok di sistem sesuai stok fisik. Semakin sering, semakin akurat."],
              ["PO sudah diterima tapi stok tidak bertambah?", "Pastikan PO punya gudang tujuan. Jika tidak ada, sistem tidak tahu harus tambah stok di gudang mana."],
              ["Bagaimana kalau barang yang diterima rusak?", "Saat klik Terima, adjust qty per item sesuai yang benar-benar diterima. Stok yang masuk = qty diterima, bukan qty dipesan."],
            ].map(([q, a]) => (
              <Card key={q} className="border-border/60">
                <CardContent className="py-3">
                  <p className="font-semibold text-sm">{q}</p>
                  <p className="text-sm text-muted-foreground mt-1">{a}</p>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
