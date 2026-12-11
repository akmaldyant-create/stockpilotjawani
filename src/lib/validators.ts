import { z } from "zod";
import { ROLE_KEY_PATTERN } from "@/lib/permissions";

export function normalizeProductSku(value: string) {
  return value.trim().toUpperCase();
}

export const productSchema = z.object({
  sku: z.string().trim().min(1, "SKU wajib diisi").transform(normalizeProductSku),
  name: z.string().min(1, "Nama produk wajib diisi"),
  category: z.string().optional(),
  description: z.string().optional(),
  unit: z.string().default("pcs"),
  imageUrl: z.string().url().optional().or(z.literal("")),
  leadTimeDays: z.coerce.number().int().min(0).default(5),
  safetyStock: z.coerce.number().int().min(0).default(0),
  isConsumable: z.boolean().optional().default(false),
});

export const stockAdjustmentSchema = z.object({
  productId: z.string().min(1),
  warehouseId: z.string().min(1),
  type: z.enum(["IN", "OUT", "ADJUSTMENT"]),
  quantity: z.coerce.number().int().positive("Jumlah harus lebih dari 0"),
  note: z.string().optional(),
});

export const userCreateSchema = z.object({
  name: z.string().min(1, "Nama wajib diisi"),
  email: z.string().email("Email tidak valid"),
  password: z.string().min(8, "Password minimal 8 karakter"),
  role: z.string().trim().regex(ROLE_KEY_PATTERN, "Peran tidak valid"),
  warehouseId: z.string().nullable().optional(),
  allowedFeatures: z.array(z.string()).default([]),
});

export const userUpdateSchema = z.object({
  name: z.string().min(1, "Nama wajib diisi").optional(),
  email: z.string().email("Email tidak valid").optional(),
  password: z.string().min(8, "Password minimal 8 karakter").optional().or(z.literal("")),
  role: z.string().trim().regex(ROLE_KEY_PATTERN, "Peran tidak valid").optional(),
  warehouseId: z.string().nullable().optional(),
  allowedFeatures: z.array(z.string()).optional(),
  isActive: z.boolean().optional(),
});
