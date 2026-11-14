import { z } from "zod";

export const purchaseOrderSchema = z.object({
  manufacturerOrganizationId: z.string().uuid(),
  note: z.string().trim().max(1000).optional().default(""),
  lines: z.array(z.object({
    productId: z.string().uuid(),
    quantity: z.number().int().positive().max(1000000),
  })).min(1).max(100),
}).superRefine((value, context) => {
  const ids = value.lines.map((line) => line.productId);
  if (new Set(ids).size !== ids.length) {
    context.addIssue({ code: "custom", message: "Each product can appear only once in a purchase order." });
  }
});

export const manufacturerOrderResponseSchema = z.object({
  responseNote: z.string().trim().max(1000).optional().default(""),
  lines: z.array(z.object({
    lineId: z.string().uuid(),
    acceptedQuantity: z.number().int().min(0).max(1000000),
  })).min(1).max(100),
}).superRefine((value, context) => {
  const ids = value.lines.map((line) => line.lineId);
  if (new Set(ids).size !== ids.length) {
    context.addIssue({ code: "custom", message: "Each purchase order line can be answered only once." });
  }
});
