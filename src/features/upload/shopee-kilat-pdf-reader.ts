"use client";

import {
  parseShopeeKilatPdfPages,
  type ParseKilatPdfOutcome,
  type PdfTextSpan,
} from "@/lib/shopee-kilat-pdf-extract";

export interface ReadPdfFilesOutcome extends ParseKilatPdfOutcome {
  fileCount: number;
}

export async function readShopeeKilatPdfFiles(files: File[]): Promise<ReadPdfFilesOutcome> {
  const pdfjs = await import("pdfjs-dist");
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  }

  const allPages: PdfTextSpan[][] = [];

  for (const file of files) {
    const buffer = await file.arrayBuffer();
    const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer) }).promise;

    for (let pageNo = 1; pageNo <= doc.numPages; pageNo++) {
      const page = await doc.getPage(pageNo);
      const content = await page.getTextContent();
      const spans: PdfTextSpan[] = [];

      for (const rawItem of content.items) {
        if (!("str" in rawItem) || typeof rawItem.str !== "string") continue;
        if (!rawItem.str.trim()) continue;
        const transform = Array.isArray(rawItem.transform) ? rawItem.transform : [];
        spans.push({
          str: rawItem.str,
          x: Number(transform[4] ?? 0),
          y: Number(transform[5] ?? 0),
          width: typeof rawItem.width === "number" ? rawItem.width : undefined,
        });
      }

      allPages.push(spans);
    }
  }

  const parsed = parseShopeeKilatPdfPages(allPages);
  return {
    ...parsed,
    fileCount: files.length,
  };
}
