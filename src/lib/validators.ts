import { z } from "zod";

export const productSchema = z.object({
  sku: z.string().min(1, "SKU wajib diisi"),
  name: z.string().min(1, "Nama produk wajib diisi"),
  category: z.string().optional(),
  description: z.string().optional(),
  unit: z.string().default("pcs"),
  imageUrl: z.string().url().optional().or(z.literal("")),
  leadTimeDays: z.coerce.number().int().min(0).default(5),
  safetyStock: z.coerce.number().int().min(0).default(0),
});

export const stockAdjustmentSchema = z.object({
  productId: z.string().min(1),
  warehouseId: z.string().min(1),
  type: z.enum(["IN", "OUT", "ADJUSTMENT"]),
  quantity: z.coerce.number().int().positive("Jumlah harus lebih dari 0"),
  note: z.string().optional(),
});

export const salesUploadRowSchema = z.object({
  sku: z.string().min(1),
  quantity: z.coerce.number().int().positive(),
  date: z.string().optional(),
});

export const stockUploadRowSchema = z.object({
  sku: z.string().min(1),
  stock_kediri: z.coerce.number().int().min(0).optional(),
  stock_bogor: z.coerce.number().int().min(0).optional(),
  stock_depok: z.coerce.number().int().min(0).optional(),
});

export type ProductInput = z.infer<typeof productSchema>;
export type StockAdjustmentInput = z.infer<typeof stockAdjustmentSchema>;
export type SalesUploadRow = z.infer<typeof salesUploadRowSchema>;
export type StockUploadRow = z.infer<typeof stockUploadRowSchema>;
