import { createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import type {
  CustomerUser,
  OtpChallengeResponse,
  CustomerNotificationsResponse,
} from "../lib/contracts";
import { networkKey, rateLimit, readToken, setCookie, tokenHash } from "./auth";
import { query, transaction } from "./db";
import { ApiError, missing } from "./errors";
import { deliverOtp, smsDelivery } from "./sms";

export const CUSTOMER_COOKIE = "narvan_customer";
const CUSTOMER_SECONDS = 30 * 24 * 3600;
const iso = (value: string | Date) => new Date(value).toISOString();
function customerDto(row: Record<string, unknown>): CustomerUser {
  return { id: String(row.id), phone: String(row.phone), createdAt: iso(row.created_at as Date) };
}
function codeHash(id: string, phone: string, code: string): string {
  const secret = process.env.OTP_HASH_SECRET;
  if (!secret || !/^[a-f0-9]{64}$/i.test(secret))
    throw new ApiError(503, "SMS_UNAVAILABLE", "ورود پیامکی هنوز پیکربندی نشده است.");
  return createHmac("sha256", Buffer.from(secret, "hex"))
    .update(`${id}:${phone}:${code}`)
    .digest("hex");
}
export async function currentCustomer(request: NextRequest): Promise<CustomerUser | null> {
  const token = readToken(request, CUSTOMER_COOKIE);
  if (!token) return null;
  const result = await query(
    `SELECT c.* FROM customer_sessions s JOIN customers c ON c.id=s.customer_id
    WHERE s.token_hash=$1 AND s.expires_at>now()`,
    [tokenHash(token)],
  );
  return result.rows[0] ? customerDto(result.rows[0]) : null;
}
export async function requireCustomer(request: NextRequest): Promise<CustomerUser> {
  const customer = await currentCustomer(request);
  if (!customer)
    throw new ApiError(
      401,
      "CUSTOMER_AUTH_REQUIRED",
      "برای ثبت و پیگیری سفارش، شمارهٔ همراه خود را تأیید کنید.",
    );
  return customer;
}
export async function requestCustomerOtp(
  request: NextRequest,
  guest: string,
  phone: string,
): Promise<OtpChallengeResponse> {
  const delivery = smsDelivery();
  const id = randomUUID();
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const hash = codeHash(id, phone, code);
  await rateLimit(`otp-network:${networkKey(request)}`, 30, 3600);
  await rateLimit(`otp-phone:${tokenHash(phone)}`, 10, 3600);
  const challenge = await transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`otp:${phone}`]);
    const last = (
      await client.query(
        `SELECT GREATEST(0,CEIL(EXTRACT(EPOCH FROM (created_at+interval '60 seconds'-clock_timestamp()))))::integer AS retry_after
      FROM customer_otp_challenges WHERE phone=$1 ORDER BY created_at DESC LIMIT 1`,
        [phone],
      )
    ).rows[0];
    if (last?.retry_after > 0)
      throw new ApiError(
        429,
        "RATE_LIMITED",
        "برای دریافت دوبارهٔ کد کمی صبر کنید.",
        last.retry_after,
      );
    // New challenges supersede all earlier challenges for this number.
    await client.query(
      "UPDATE customer_otp_challenges SET consumed_at=clock_timestamp() WHERE phone=$1 AND consumed_at IS NULL",
      [phone],
    );
    const row = (
      await client.query(
        `INSERT INTO customer_otp_challenges(id,guest_id,phone,code_hash,expires_at)
      VALUES($1,$2,$3,$4,clock_timestamp()+interval '300 seconds') RETURNING created_at,expires_at,created_at+interval '60 seconds' AS resend_at`,
        [id, guest, phone, hash],
      )
    ).rows[0];
    return {
      challengeId: id,
      createdAt: iso(row.created_at),
      expiresAt: iso(row.expires_at),
      resendAt: iso(row.resend_at),
    };
  });
  try {
    // Commit the proof and cooldown first; never hold DB locks across the provider request.
    await deliverOtp({ challengeId: id, phone, code, createdAt: challenge.createdAt });
  } catch (error) {
    // An uncertain or rejected send cannot be used to sign in. Keep its cooldown
    // so repeated clicks cannot cause duplicate paid requests after a timeout.
    try {
      await query("UPDATE customer_otp_challenges SET consumed_at=clock_timestamp() WHERE id=$1", [
        id,
      ]);
    } catch {
      console.warn(JSON.stringify({ event: "otp_failure_cleanup_failed" }));
    }
    throw error;
  }
  return {
    challengeId: id,
    expiresAt: challenge.expiresAt,
    resendAt: challenge.resendAt,
    delivery,
  };
}
export async function verifyCustomerOtp(
  request: NextRequest,
  response: NextResponse,
  guest: string,
  id: string,
  code: string,
): Promise<CustomerUser> {
  smsDelivery();
  await rateLimit(`otp-verify-network:${networkKey(request)}`, 100, 15 * 60);
  const token = randomBytes(32).toString("base64url");
  const result = await transaction(async (client): Promise<CustomerUser | ApiError> => {
    // Serialize by phone in the same order as issuing challenges, then lock the proof.
    const lookup = (
      await client.query("SELECT phone FROM customer_otp_challenges WHERE id=$1 AND guest_id=$2", [
        id,
        guest,
      ])
    ).rows[0];
    if (!lookup) return new ApiError(400, "INVALID_OTP", "کد واردشده معتبر نیست.");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
      `otp:${lookup.phone}`,
    ]);
    const row = (
      await client.query(
        "SELECT *,expires_at<=clock_timestamp() AS expired FROM customer_otp_challenges WHERE id=$1 AND guest_id=$2 FOR UPDATE",
        [id, guest],
      )
    ).rows[0];
    if (!row || row.consumed_at || row.attempts >= 5)
      return new ApiError(400, "INVALID_OTP", "کد واردشده معتبر نیست؛ کد تازه بگیرید.");
    if (row.expired)
      return new ApiError(400, "OTP_EXPIRED", "مهلت کد تمام شده است؛ کد تازه بگیرید.");
    const expected = Buffer.from(row.code_hash, "hex");
    const actual = Buffer.from(codeHash(id, row.phone, code), "hex");
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      await client.query("UPDATE customer_otp_challenges SET attempts=attempts+1 WHERE id=$1", [
        id,
      ]);
      // Return the error instead of throwing: failed attempts must commit.
      return new ApiError(400, "INVALID_OTP", "کد واردشده صحیح نیست.");
    }
    await client.query(
      "UPDATE customer_otp_challenges SET consumed_at=clock_timestamp() WHERE id=$1",
      [id],
    );
    const customer = customerDto(
      (
        await client.query(
          `INSERT INTO customers(id,phone) VALUES($1,$2)
      ON CONFLICT(phone) DO UPDATE SET phone=EXCLUDED.phone RETURNING *`,
          [randomUUID(), row.phone],
        )
      ).rows[0],
    );
    await client.query(
      "UPDATE orders SET customer_id=$1 WHERE guest_id=$2 AND customer_id IS NULL",
      [customer.id, guest],
    );
    const previous = readToken(request, CUSTOMER_COOKIE);
    if (previous)
      await client.query("DELETE FROM customer_sessions WHERE token_hash=$1", [
        tokenHash(previous),
      ]);
    await client.query(
      "INSERT INTO customer_sessions(token_hash,customer_id,expires_at) VALUES($1,$2,clock_timestamp()+$3*interval '1 second')",
      [tokenHash(token), customer.id, CUSTOMER_SECONDS],
    );
    return customer;
  });
  if (result instanceof ApiError) throw result;
  setCookie(response, CUSTOMER_COOKIE, token, CUSTOMER_SECONDS);
  return result;
}
export async function logoutCustomer(request: NextRequest, response: NextResponse) {
  const token = readToken(request, CUSTOMER_COOKIE);
  if (token) await query("DELETE FROM customer_sessions WHERE token_hash=$1", [tokenHash(token)]);
  setCookie(response, CUSTOMER_COOKIE, "", 0);
}
export async function customerNotifications(
  customer: string,
  limit: number,
): Promise<CustomerNotificationsResponse> {
  return transaction(async (client) => {
    await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const rows = (
      await client.query(
        `SELECT n.*,o.order_number FROM customer_notifications n JOIN orders o ON o.id=n.order_id
      WHERE n.customer_id=$1 ORDER BY n.created_at DESC,n.id DESC LIMIT $2`,
        [customer, limit],
      )
    ).rows;
    const count = (
      await client.query(
        "SELECT count(*)::integer AS count FROM customer_notifications WHERE customer_id=$1 AND read_at IS NULL",
        [customer],
      )
    ).rows[0].count;
    return {
      notifications: rows.map((row) => ({
        id: row.id,
        orderId: row.order_id,
        orderNumber: String(row.order_number).padStart(4, "0"),
        status: row.status,
        message: row.message,
        reason: row.reason,
        createdAt: iso(row.created_at),
        readAt: row.read_at ? iso(row.read_at) : null,
      })),
      unreadCount: count,
    };
  });
}
export async function markCustomerNotificationRead(customer: string, id: string) {
  const result = await query(
    "UPDATE customer_notifications SET read_at=COALESCE(read_at,clock_timestamp()) WHERE id=$1 AND customer_id=$2 RETURNING id",
    [id, customer],
  );
  if (!result.rows[0]) throw missing();
}
