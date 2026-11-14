import { z } from "zod";

const emailSchema = z.string().trim().email().max(254).transform((value) => value.toLowerCase());

export const registerSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  email: emailSchema,
  password: z.string().min(12).max(128),
  businessType: z.enum(["MANUFACTURER", "WHOLESALE", "RETAILER"]),
  businessName: z.string().trim().min(2).max(160),
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
});
