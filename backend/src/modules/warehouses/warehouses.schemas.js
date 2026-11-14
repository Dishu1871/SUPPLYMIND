import { z } from "zod";

const optionalText = (max) => z.string().trim().max(max).optional().default("");

export const warehouseSchema = z.object({
  name: z.string().trim().min(2).max(120),
  addressLine1: optionalText(200),
  addressLine2: optionalText(200),
  city: z.string().trim().min(2).max(100),
  state: optionalText(100),
  postalCode: optionalText(20),
  capacityUnits: z.number().int().positive().max(100000000).nullable().optional().default(null),
});

export const inventoryTransferSchema = z.object({
  manufacturerOrganizationId: z.string().uuid(),
  productId: z.string().uuid(),
  sourceWarehouseId: z.string().uuid().nullable().optional().default(null),
  destinationWarehouseId: z.string().uuid(),
  quantity: z.number().int().positive().max(1000000),
  note: optionalText(1000),
}).superRefine((value, context) => {
  if (value.sourceWarehouseId && value.sourceWarehouseId === value.destinationWarehouseId) {
    context.addIssue({ code: "custom", message: "Choose a different source and destination warehouse." });
  }
});
