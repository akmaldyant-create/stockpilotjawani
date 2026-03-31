import Papa from "papaparse";
import * as XLSX from "xlsx";

export type UploadDataType = "sales" | "stock" | "unknown";

export interface ParsedRow {
  [key: string]: string;
}

export interface ParseResult {
  headers: string[];
  rows: ParsedRow[];
  detectedType: UploadDataType;
}

const SALES_INDICATORS = ["qty_sold", "qty_terjual", "quantity_sold", "jumlah_terjual", "sold"];
const STOCK_INDICATORS = ["stock_kediri", "stock_bogor", "stock_depok", "stok_kediri", "stok_bogor", "stok_depok"];

function detectDataType(headers: string[]): UploadDataType {
  const lower = headers.map((h) => h.toLowerCase().trim());

  if (STOCK_INDICATORS.some((s) => lower.includes(s))) return "stock";
  if (SALES_INDICATORS.some((s) => lower.includes(s))) return "sales";

  return "unknown";
}

function normalizeHeaders(headers: string[]): string[] {
  return headers.map((h) => h.trim());
}

export function parseCSV(file: File): Promise<ParseResult> {
  return new Promise((resolve, reject) => {
    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      complete(results) {
        const headers = normalizeHeaders(results.meta.fields ?? []);
        const rows = results.data as ParsedRow[];
        resolve({
          headers,
          rows,
          detectedType: detectDataType(headers),
        });
      },
      error(error) {
        reject(error);
      },
    });
  });
}

export function parseExcel(file: File): Promise<ParseResult> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = e.target?.result;
        const workbook = XLSX.read(data, { type: "array" });
        const sheetName = workbook.SheetNames[0];
        const sheet = workbook.Sheets[sheetName];
        const json = XLSX.utils.sheet_to_json<ParsedRow>(sheet, {
          defval: "",
        });

        if (json.length === 0) {
          resolve({ headers: [], rows: [], detectedType: "unknown" });
          return;
        }

        const headers = normalizeHeaders(Object.keys(json[0]));
        resolve({
          headers,
          rows: json.map((row) => {
            const normalized: ParsedRow = {};
            for (const [key, value] of Object.entries(row)) {
              normalized[key.trim()] = String(value);
            }
            return normalized;
          }),
          detectedType: detectDataType(headers),
        });
      } catch (err) {
        reject(err);
      }
    };
    reader.onerror = reject;
    reader.readAsArrayBuffer(file);
  });
}

export async function parseFile(file: File): Promise<ParseResult> {
  const ext = file.name.split(".").pop()?.toLowerCase();
  if (ext === "csv") return parseCSV(file);
  if (ext === "xlsx" || ext === "xls") return parseExcel(file);
  throw new Error("Format file tidak didukung. Gunakan CSV atau Excel (.xlsx/.xls)");
}
