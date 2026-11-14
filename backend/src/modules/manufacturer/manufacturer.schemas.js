import { z } from "zod";

export const createBrandSchema = z.object({
  name: z.string().trim().min(2).max(100),
});

export const updateBrandSchema = createBrandSchema;

const optionalText = (max) => z.string().trim().max(max).optional().default("");

export const createProductSchema = z.object({
  brandId: z.string().uuid(),
  sku: z.string().trim().min(1).max(64),
  name: z.string().trim().min(2).max(160),
  description: optionalText(1000),
  packSize: optionalText(80),
  unitOfMeasure: z.string().trim().min(1).max(24).default("units"),
  barcode: optionalText(80),
});

export const updateProductSchema = z.object({
  brandId: z.string().uuid(),
  sku: z.string().trim().min(1).max(64),
  name: z.string().trim().min(2).max(160),
  description: optionalText(1000),
  packSize: optionalText(80),
  barcode: optionalText(80),
});

export const productStatusSchema = z.object({
  isActive: z.boolean(),
});

export const stockAdjustmentSchema = z.object({
  movementType: z.enum(["INCREASE", "DECREASE"]),
  quantity: z.number().int().positive().max(100000000),
  reason: z.string().trim().min(3).max(300),
});
