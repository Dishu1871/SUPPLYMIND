import { z } from "zod";

const optionalText = (max) => z.string().trim().max(max).optional().default("");

const deliveryDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(value + "T00:00:00.000Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, "Enter a valid delivery date.");

export const createShipmentSchema = z.object({
  transporterName: z.string().trim().min(2).max(100),
  trackingReference: optionalText(120),
  estimatedDeliveryDate: deliveryDateSchema.optional(),
  note: optionalText(1000),
  lines: z.array(z.object({
    purchaseOrderLineId: z.string().uuid(),
    quantity: z.number().int().positive().max(1000000),
  })).min(1).max(100),
}).superRefine((value, context) => {
  const ids = value.lines.map((line) => line.purchaseOrderLineId);
  if (new Set(ids).size !== ids.length) {
    context.addIssue({ code: "custom", message: "Each purchase order line can appear only once in a shipment." });
  }
});

export const shipmentStatusSchema = z.object({
  status: z.enum(["IN_TRANSIT", "DELIVERED"]),
  note: optionalText(1000),
  location: optionalText(200),
});

export const shipmentReceiptSchema = z.object({
  warehouseId: z.string().uuid(),
  note: optionalText(1000),
  location: optionalText(200),
  lines: z.array(z.object({
    shipmentLineId: z.string().uuid(),
    quantity: z.number().int().min(0).max(1000000),
  })).min(1).max(100),
}).superRefine((value, context) => {
  const ids = value.lines.map((line) => line.shipmentLineId);
  if (new Set(ids).size !== ids.length) {
    context.addIssue({ code: "custom", message: "Each shipment line can be recorded only once per receipt." });
  }
  if (!value.lines.some((line) => line.quantity > 0)) {
    context.addIssue({ code: "custom", message: "Enter at least one received quantity." });
  }
});
