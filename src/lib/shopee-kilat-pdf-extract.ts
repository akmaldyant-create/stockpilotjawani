import { normalizeResi } from "@/lib/rts-courier-rules";

export interface PdfTextSpan {
  str: string;
  x: number;
  y: number;
  width?: number;
}

export interface ParsedKilatPdfRow {
  pageNumber: number;
  resi: string;
  reservationNo: string | null;
  skuInduk: string;
  namaVariasi: string;
  qty: number;
}

export interface RejectedKilatPdfPage {
  pageNumber: number;
  reason: string;
}

export interface ParseKilatPdfOutcome {
  rows: ParsedKilatPdfRow[];
  rejectedPages: RejectedKilatPdfPage[];
  duplicateResis: string[];
  totalPages: number;
}

function cleanText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** Gabungkan span berdasarkan urutan posisi baca (baris atas→bawah, lalu kiri→kanan). */
function sortSpansReadingOrder(spans: readonly PdfTextSpan[]): PdfTextSpan[] {
  return [...spans].sort((a, b) => {
    if (Math.abs(b.y - a.y) > 3) return b.y - a.y;
    return a.x - b.x;
  });
}

function joinPageText(spans: readonly PdfTextSpan[]): string {
  return cleanText(sortSpansReadingOrder(spans).map((s) => s.str).join(" "));
}

function isShopeeKilatPage(pageText: string): boolean {
  const lower = pageText.toLowerCase();
  return (
    lower.includes("pengiriman kilat") ||
    lower.includes("no.reservasi") ||
    lower.includes("no. reservasi") ||
    lower.includes("cl-cache")
  );
}

function extractIdentifiers(pageText: string): { resi: string | null; reservationNo: string | null } {
  const pesanMatch = pageText.match(
    /Pesan\s*:\s*\(\s*([A-Z0-9]+)\s*\)\s*\(\s*(SPXID[A-Z0-9]+)\s*\)/i,
  );
  if (pesanMatch) {
    return {
      reservationNo: pesanMatch[1].toUpperCase(),
      resi: normalizeResi(pesanMatch[2]),
    };
  }

  let resi: string | null = null;
  const fullResiMatch = pageText.match(/\b(SPXID[A-Z0-9]{10,})\b/i);
  if (fullResiMatch) {
    resi = normalizeResi(fullResiMatch[1]);
  } else {
    const wrappedResiMatch = pageText.match(/Resi\s*:\s*(SPXID[A-Z0-9]+)\s*([A-Z0-9])?/i);
    if (wrappedResiMatch) {
      resi = normalizeResi(`${wrappedResiMatch[1]}${wrappedResiMatch[2] ?? ""}`);
    }
  }

  let reservationNo: string | null = null;
  const resvMatch = pageText.match(/No\.?\s*Reservasi\s*:\s*([A-Z0-9]+(?:\s+[A-Z0-9]{1,6})?)/i);
  if (resvMatch) {
    const candidate = resvMatch[1].replace(/\s+/g, "").toUpperCase();
    if (candidate.length >= 10) reservationNo = candidate;
  }

  return { resi, reservationNo };
}

interface TableBounds {
  headerY: number;
  bottomY: number;
  skuStartX: number;
  variasiStartX: number;
  qtyStartX: number;
}

function findTableBounds(spans: readonly PdfTextSpan[]): TableBounds | null {
  const candidates = spans.filter((s) => s.str.trim().length > 0);
  const skuHeaders = candidates.filter((s) => s.str.trim().toLowerCase() === "sku");
  const varHeaders = candidates.filter((s) => s.str.trim().toLowerCase() === "variasi");
  const qtyHeaders = candidates.filter((s) => s.str.trim().toLowerCase() === "qty");

  for (const skuH of skuHeaders) {
    const varH = varHeaders.find((v) => Math.abs(v.y - skuH.y) <= 5 && v.x > skuH.x);
    const qtyH = qtyHeaders.find((q) => Math.abs(q.y - skuH.y) <= 5 && q.x > (varH?.x ?? skuH.x));
    if (!varH || !qtyH) continue;

    const footerSpan = candidates.find(
      (s) => s.y < skuH.y - 4 && s.str.trim().toLowerCase().startsWith("pesan:"),
    );
    const bottomY = footerSpan ? footerSpan.y + 4 : skuH.y - 160;

    return {
      headerY: skuH.y,
      bottomY,
      skuStartX: skuH.x - 10,
      variasiStartX: varH.x - 10,
      qtyStartX: qtyH.x - 12,
    };
  }
  return null;
}

function extractTableProduct(
  spans: readonly PdfTextSpan[],
  resi: string,
): { skuInduk: string; namaVariasi: string; qty: number } | null {
  const bounds = findTableBounds(spans);
  if (!bounds) return null;

  const resiUpper = resi.toUpperCase();
  const bodySpans = spans.filter((s) => {
    const t = s.str.trim();
    if (!t) return false;
    if (t.toUpperCase() === resiUpper) return false;
    // Di koordinat PDF, Y makin ke atas makin besar.
    return s.y < bounds.headerY - 4 && s.y > bounds.bottomY;
  });

  const skuSpans: PdfTextSpan[] = [];
  const varSpans: PdfTextSpan[] = [];
  const qtySpans: PdfTextSpan[] = [];

  for (const span of bodySpans) {
    if (span.x >= bounds.qtyStartX) {
      qtySpans.push(span);
    } else if (span.x >= bounds.variasiStartX) {
      varSpans.push(span);
    } else if (span.x >= bounds.skuStartX) {
      skuSpans.push(span);
    }
  }

  const skuInduk = cleanText(sortSpansReadingOrder(skuSpans).map((s) => s.str).join(" "));
  const namaVariasi = cleanText(sortSpansReadingOrder(varSpans).map((s) => s.str).join(" "));
  const qtyText = cleanText(sortSpansReadingOrder(qtySpans).map((s) => s.str).join(" "));
  const qtyMatch = qtyText.match(/\d+/);
  const qty = qtyMatch ? parseInt(qtyMatch[0], 10) : 1;

  if (!skuInduk || !(qty > 0)) return null;
  return { skuInduk, namaVariasi, qty };
}

export function parseShopeeKilatPdfPages(pages: readonly PdfTextSpan[][]): ParseKilatPdfOutcome {
  const rows: ParsedKilatPdfRow[] = [];
  const rejectedPages: RejectedKilatPdfPage[] = [];
  const duplicateResis: string[] = [];
  const seenResis = new Set<string>();

  for (let idx = 0; idx < pages.length; idx++) {
    const pageNumber = idx + 1;
    const spans = pages[idx] ?? [];
    const pageText = joinPageText(spans);

    if (!pageText || !isShopeeKilatPage(pageText)) {
      rejectedPages.push({
        pageNumber,
        reason: "Bukan resi Shopee Pengiriman Kilat (penanda tidak ditemukan)",
      });
      continue;
    }

    const { resi, reservationNo } = extractIdentifiers(pageText);
    if (!resi) {
      rejectedPages.push({
        pageNumber,
        reason: "Nomor resi SPXID tidak terbaca di halaman ini",
      });
      continue;
    }

    if (seenResis.has(resi)) {
      if (!duplicateResis.includes(resi)) duplicateResis.push(resi);
      continue;
    }

    const product = extractTableProduct(spans, resi);
    if (!product) {
      rejectedPages.push({
        pageNumber,
        reason: `Tabel SKU/Variasi untuk resi ${resi} tidak terbaca`,
      });
      continue;
    }

    seenResis.add(resi);
    rows.push({
      pageNumber,
      resi,
      reservationNo,
      skuInduk: product.skuInduk,
      namaVariasi: product.namaVariasi,
      qty: product.qty,
    });
  }

  return {
    rows,
    rejectedPages,
    duplicateResis,
    totalPages: pages.length,
  };
}
