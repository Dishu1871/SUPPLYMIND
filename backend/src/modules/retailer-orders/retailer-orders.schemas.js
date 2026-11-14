import { z } from "zod";

const optionalText = (max) => z.string().trim().max(max).optional().default("");

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(value + "T00:00:00.000Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, "Enter a valid delivery date.");

export const retailerOrderSchema = z.object({
  wholesaleOrganizationId: z.string().uuid(),
  recipientName: z.string().trim().min(2).max(120),
  deliveryAddressLine1: z.string().trim().min(2).max(200),
  deliveryAddressLine2: optionalText(200),
  deliveryCity: z.string().trim().min(2).max(100),
  deliveryState: optionalText(100),
  deliveryPostalCode: optionalText(20),
  deliveryPhone: optionalText(30),
  note: optionalText(1000),
  lines: z.array(z.object({
    productId: z.string().uuid(),
    quantity: z.number().int().positive().max(1000000),
  })).min(1).max(100),
}).superRefine((value, context) => {
  const ids = value.lines.map((line) => line.productId);
  if (new Set(ids).size !== ids.length) context.addIssue({ code: "custom", message: "Each product can appear only once in an order." });
});

export const retailerOrderResponseSchema = z.object({
  decision: z.enum(["ACCEPT", "REJECT"]),
  warehouseId: z.string().uuid().optional().nullable(),
  responseNote: optionalText(1000),
  lines: z.array(z.object({
    lineId: z.string().uuid(),
    acceptedQuantity: z.number().int().min(0).max(1000000),
  })).min(1).max(100),
}).superRefine((value, context) => {
  const ids = value.lines.map((line) => line.lineId);
  if (new Set(ids).size !== ids.length) context.addIssue({ code: "custom", message: "Each order line can appear only once in a response." });
  if (value.decision === "ACCEPT" && !value.warehouseId) context.addIssue({ code: "custom", message: "Choose a warehouse for the accepted stock." });
  if (value.decision === "REJECT" && value.lines.some((line) => line.acceptedQuantity !== 0)) context.addIssue({ code: "custom", message: "Rejected order lines must have an accepted quantity of zero." });
});

export const retailerShipmentSchema = z.object({
  transporterName: z.string().trim().min(2).max(100),
  trackingReference: optionalText(120),
  estimatedDeliveryDate: dateSchema.optional(),
  note: optionalText(1000),
});

export const retailerShipmentStatusSchema = z.object({
  status: z.enum(["IN_TRANSIT", "DELIVERED"]),
  note: optionalText(1000),
  location: optionalText(200),
});

export const retailerShipmentReceiptSchema = z.object({
  note: optionalText(1000),
});
