import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  clearStaffCookie,
  currentStaff,
  establishGuest,
  guestId,
  issueStaffSession,
  login,
  networkKey,
  rateLimit,
  requireGuest,
  requireStaff,
  revokeStaffSession,
  tokenHash,
} from "./auth";
import { endpoint, json, readJson, requireOrigin } from "./http";
import { missing } from "./errors";
import {
  createMenuRecord,
  readMenu,
  updateMenuRecord,
  updateRestaurant,
  type MenuEntity,
} from "./menu";
import { createOrder, guestReceipt, listOrders, updateOrder } from "./orders";
import { currentCustomer, requireCustomer } from "./customer";
import { createStaff, listStaff, updateStaff } from "./staff";
import {
  createCategorySchema,
  createItemSchema,
  createOrderSchema,
  createTableSchema,
  createUserSchema,
  loginSchema,
  parse,
  updateCategorySchema,
  updateItemSchema,
  updateOrderSchema,
  updateRestaurantSchema,
  updateTableSchema,
  updateUserSchema,
  uuidSchema,
} from "./validation";

export const getMenu = endpoint(async (request) => {
  const response = json(await readMenu());
  await establishGuest(request, response);
  return response;
});
export const postOrder = endpoint(async (request) => {
  const body = parse(createOrderSchema, await readJson(request));
  const customer = await requireCustomer(request);
  const guest = await requireGuest(request);
  const key = parse(uuidSchema, request.headers.get("idempotency-key"));
  await rateLimit(`order-network:${networkKey(request)}`, 120, 60);
  await rateLimit(`order-guest:${guest}`, 12, 60);
  const result = await createOrder(guest, key, body, customer.id);
  return json({ order: result.order }, result.replay ? 200 : 201);
});
export function getReceipt(id: string) {
  return endpoint(async (request) => {
    parse(uuidSchema, id);
    const guest = await guestId(request);
    const customer = await currentCustomer(request);
    if (!guest && !customer) throw missing();
    return json({ order: await guestReceipt(guest, id, customer?.id) });
  });
}
export const postLogin = endpoint(async (request) => {
  const body = parse(loginSchema, await readJson(request));
  await rateLimit(`login-network:${networkKey(request)}`, 100, 15 * 60);
  await rateLimit(`login-user:${tokenHash(body.username)}`, 10, 15 * 60);
  const { user, credentialHash } = await login(body.username, body.password);
  const response = json({ user });
  await issueStaffSession(request, response, user, credentialHash);
  return response;
});
export const postLogout = endpoint(async (request) => {
  requireOrigin(request);
  await revokeStaffSession(request);
  const response = new NextResponse(null, { status: 204 });
  clearStaffCookie(response);
  return response;
});
export const getMe = endpoint(async (request) => json({ user: await currentStaff(request) }));
export const getAdminOrders = endpoint(async (request) => {
  await requireStaff(request);
  const params = request.nextUrl.searchParams;
  const statusValue = params.get("status");
  const status =
    statusValue === null
      ? undefined
      : parse(
          z.enum([
            "pending",
            "preparing",
            "ready",
            "out_for_delivery",
            "delivered",
            "rejected",
            "cancelled",
          ]),
          statusValue,
        );
  const limit = parse(z.coerce.number().int().min(1).max(100), params.get("limit") ?? 50);
  return json(await listOrders({ status, limit, cursor: params.get("cursor") ?? undefined }));
});
export function patchOrder(id: string) {
  return endpoint(async (request) => {
    const actor = await requireStaff(request);
    parse(uuidSchema, id);
    const body = parse(updateOrderSchema, await readJson(request));
    return json({ order: await updateOrder(id, body, actor) });
  });
}
export const getAdminMenu = endpoint(async (request) => {
  await requireStaff(request, true);
  return json(await readMenu(true));
});
export const patchRestaurant = endpoint(async (request) => {
  await requireStaff(request, true);
  const body = parse(updateRestaurantSchema, await readJson(request));
  return json({ restaurant: await updateRestaurant(body.deliveryFee) });
});
const schemas = {
  category: { create: createCategorySchema, update: updateCategorySchema, key: "category" },
  item: { create: createItemSchema, update: updateItemSchema, key: "item" },
  table: { create: createTableSchema, update: updateTableSchema, key: "table" },
} as const;
export function postMenuRecord(kind: MenuEntity) {
  return endpoint(async (request) => {
    await requireStaff(request, true);
    const body = parse(schemas[kind].create as z.ZodType<object>, await readJson(request));
    return json({ [schemas[kind].key]: await createMenuRecord(kind, body) }, 201);
  });
}
export function patchMenuRecord(kind: MenuEntity, id: string) {
  return endpoint(async (request) => {
    await requireStaff(request, true);
    parse(uuidSchema, id);
    const body = parse(schemas[kind].update as z.ZodType<object>, await readJson(request));
    return json({ [schemas[kind].key]: await updateMenuRecord(kind, id, body) });
  });
}
export const getUsers = endpoint(async (request) => {
  await requireStaff(request, true);
  return json({ users: await listStaff() });
});
export const postUser = endpoint(async (request) => {
  await requireStaff(request, true);
  const body = parse(createUserSchema, await readJson(request));
  return json({ user: await createStaff(body) }, 201);
});
export function patchUser(id: string) {
  return endpoint(async (request) => {
    await requireStaff(request, true);
    parse(uuidSchema, id);
    const body = parse(updateUserSchema, await readJson(request));
    return json({ user: await updateStaff(id, body) });
  });
}
export type RouteContext = { params: Promise<{ id: string }> };
export type ApiRequest = NextRequest;
