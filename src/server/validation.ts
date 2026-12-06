import { z } from "zod";
import { invalid } from "./errors";

export const uuidSchema = z.uuid();
const name = z.string().trim().min(1).max(100);
const description = z.string().trim().max(1000);
const sortOrder = z.number().int().min(0).max(100_000);
const price = z.number().int().min(1).max(100_000_000);
export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(64)
  .regex(/^[a-z0-9._-]+$/);
export const passwordSchema = z.string().min(12).max(128);
export const imageSchema = z
  .string()
  .max(2048)
  .refine((value) => {
    if (/^\/images\/[a-zA-Z0-9/_-]+\.(?:png|jpe?g|webp|avif)$/i.test(value)) return true;
    try {
      const url = new URL(value);
      return (
        url.protocol === "https:" &&
        url.hostname === "images.unsplash.com" &&
        !url.username &&
        !url.password &&
        !url.port
      );
    } catch {
      return false;
    }
  }, "آدرس تصویر مجاز نیست.");
export const createOrderSchema = z
  .object({
    tableId: uuidSchema,
    items: z
      .array(
        z
          .object({
            itemId: uuidSchema,
            quantity: z.number().int().min(1).max(20),
            expectedUnitPrice: price,
          })
          .strict(),
      )
      .min(1)
      .max(30)
      .refine((items) => new Set(items.map((item) => item.itemId)).size === items.length),
    note: z.string().trim().max(500).optional(),
  })
  .strict();
export const loginSchema = z
  .object({ username: usernameSchema, password: z.string().min(1).max(128) })
  .strict();
export const updateOrderSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("status"),
      status: z.enum(["pending", "preparing", "ready", "delivered", "rejected", "cancelled"]),
      expectedVersion: z.number().int().min(1).max(2_147_483_646),
      reason: z.string().trim().max(500).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("payment"),
      paymentStatus: z.literal("paid"),
      expectedVersion: z.number().int().min(1).max(2_147_483_646),
    })
    .strict(),
]);
export const createCategorySchema = z
  .object({
    name,
    description: description.optional(),
    sortOrder: sortOrder.optional(),
    isActive: z.boolean().optional(),
  })
  .strict();
export const createItemSchema = z
  .object({
    categoryId: uuidSchema,
    name,
    description,
    price,
    imageUrl: imageSchema,
    isAvailable: z.boolean().optional(),
    isActive: z.boolean().optional(),
    tags: z.array(z.string().trim().min(1).max(30)).max(8).optional(),
    sortOrder: sortOrder.optional(),
  })
  .strict();
export const createTableSchema = z
  .object({ name, sortOrder: sortOrder.optional(), isActive: z.boolean().optional() })
  .strict();
export const createUserSchema = z
  .object({
    username: usernameSchema,
    displayName: name,
    password: passwordSchema,
    role: z.enum(["owner", "cashier"]),
  })
  .strict();
export const updateUserSchema = z
  .object({
    displayName: name.optional(),
    password: passwordSchema.optional(),
    role: z.enum(["owner", "cashier"]).optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0);
export const updateCategorySchema = createCategorySchema
  .partial()
  .refine((value) => Object.keys(value).length > 0);
export const updateItemSchema = createItemSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0);
export const updateTableSchema = createTableSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0);
export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw invalid();
  return result.data;
}
