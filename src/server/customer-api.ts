import { NextResponse } from "next/server";
import { z } from "zod";
import { establishGuest, requireGuest } from "./auth";
import {
  currentCustomer,
  customerNotifications,
  logoutCustomer,
  markCustomerNotificationRead,
  requestCustomerOtp,
  requireCustomer,
  verifyCustomerOtp,
} from "./customer";
import { endpoint, json, readJson, requireOrigin } from "./http";
import { listCustomerOrders } from "./orders";
import {
  parse,
  readNotificationSchema,
  requestOtpSchema,
  uuidSchema,
  verifyOtpSchema,
} from "./validation";

export const postCustomerOtpRequest = endpoint(async (request) => {
  const body = parse(requestOtpSchema, await readJson(request));
  const response = json({});
  const guest = await establishGuest(request, response);
  const challenge = await requestCustomerOtp(request, guest, body.phone);
  const result = json(challenge);
  for (const cookie of response.cookies.getAll()) result.cookies.set(cookie);
  return result;
});
export const postCustomerOtpVerify = endpoint(async (request) => {
  const body = parse(verifyOtpSchema, await readJson(request));
  const guest = await requireGuest(request);
  const response = json({});
  const customer = await verifyCustomerOtp(request, response, guest, body.challengeId, body.code);
  const result = json({ customer });
  for (const cookie of response.cookies.getAll()) result.cookies.set(cookie);
  return result;
});
export const getCustomerSession = endpoint(async (request) =>
  json({ customer: await currentCustomer(request) }),
);
export const postCustomerLogout = endpoint(async (request) => {
  requireOrigin(request);
  const response = new NextResponse(null, { status: 204 });
  await logoutCustomer(request, response);
  return response;
});
export const getCustomerOrders = endpoint(async (request) => {
  const customer = await requireCustomer(request);
  const params = request.nextUrl.searchParams;
  const limit = parse(z.coerce.number().int().min(1).max(100), params.get("limit") ?? 20);
  return json(
    await listCustomerOrders(customer.id, { limit, cursor: params.get("cursor") ?? undefined }),
  );
});
export const getCustomerNotifications = endpoint(async (request) => {
  const customer = await requireCustomer(request);
  const limit = parse(
    z.coerce.number().int().min(1).max(50),
    request.nextUrl.searchParams.get("limit") ?? 20,
  );
  return json(await customerNotifications(customer.id, limit));
});
export function patchCustomerNotification(id: string) {
  return endpoint(async (request) => {
    const customer = await requireCustomer(request);
    parse(uuidSchema, id);
    parse(readNotificationSchema, await readJson(request));
    await markCustomerNotificationRead(customer.id, id);
    return new NextResponse(null, { status: 204 });
  });
}
