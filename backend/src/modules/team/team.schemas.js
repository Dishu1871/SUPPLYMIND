import { z } from "zod";

const emailSchema = z.string().trim().email().max(254).transform((value) => value.toLowerCase());

export const createInvitationSchema = z.object({
  email: emailSchema,
  jobRole: z.enum(["MANAGER", "INVENTORY", "DISPATCH", "PROCUREMENT", "WAREHOUSE", "SALES", "BUYER", "STAFF"]),
});

export const acceptInvitationSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  password: z.string().min(12).max(128),
});

export const updateMemberRoleSchema = z.object({
  jobRole: z.enum(["MANAGER", "INVENTORY", "DISPATCH", "PROCUREMENT", "WAREHOUSE", "SALES", "BUYER", "STAFF"]),
});
