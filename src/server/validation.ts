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
    if (
      /^\/api\/images\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value)
    )
      return true;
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
    fulfillmentType: z.enum(["dine_in", "pickup", "delivery"]).default("dine_in"),
    tableId: uuidSchema.optional(),
    deliveryAddress: z.string().trim().min(10).max(500).optional(),
    expectedDeliveryFee: z.number().int().min(0).max(100_000_000).optional(),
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
  .strict()
  .superRefine((body, context) => {
    if (body.fulfillmentType === "dine_in" ? !body.tableId : body.tableId !== undefined)
      context.addIssue({
        code: "custom",
        path: ["tableId"],
        message: "میز فقط برای سرو در رستوران لازم است.",
      });
    if (body.fulfillmentType === "delivery") {
      if (body.deliveryAddress === undefined)
        context.addIssue({
          code: "custom",
          path: ["deliveryAddress"],
          message: "آدرس ارسال لازم است.",
        });
      if (body.expectedDeliveryFee === undefined)
        context.addIssue({
          code: "custom",
          path: ["expectedDeliveryFee"],
          message: "هزینهٔ پیک را تأیید کنید.",
        });
    } else if (body.deliveryAddress !== undefined || body.expectedDeliveryFee !== undefined) {
      context.addIssue({
        code: "custom",
        message: "آدرس و هزینهٔ پیک فقط برای ارسال با پیک مجاز است.",
      });
    }
  });
export const updateRestaurantSchema = z
  .object({ deliveryFee: z.number().int().min(0).max(100_000_000) })
  .strict();
export const loginSchema = z
  .object({ username: usernameSchema, password: z.string().min(1).max(128) })
  .strict();
export const updateOrderSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("status"),
      status: z.enum([
        "pending",
        "preparing",
        "ready",
        "out_for_delivery",
        "delivered",
        "rejected",
        "cancelled",
      ]),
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

export function latinDigits(value: string): string {
  return value.replace(/[۰-۹٠-٩]/g, (digit) =>
    String(digit.charCodeAt(0) - (digit >= "۰" ? 1776 : 1632)),
  );
}
export function canonicalPhone(value: string): string {
  const normalized = latinDigits(value).replace(/\s/g, "");
  if (/^09[0-9]{9}$/.test(normalized)) return "+98" + normalized.slice(1);
  if (/^989[0-9]{9}$/.test(normalized)) return "+" + normalized;
  return normalized;
}
export const requestOtpSchema = z
  .object({
    phone: z
      .string()
      .max(40)
      .transform(canonicalPhone)
      .pipe(z.string().regex(/^\+989[0-9]{9}$/)),
  })
  .strict();
export const verifyOtpSchema = z
  .object({
    challengeId: uuidSchema,
    code: z
      .string()
      .max(12)
      .transform(latinDigits)
      .pipe(z.string().regex(/^[0-9]{6}$/)),
  })
  .strict();
export const readNotificationSchema = z.object({ read: z.literal(true) }).strict();
