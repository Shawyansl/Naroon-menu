import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import type { StaffUser } from "../lib/contracts";
import { query, transaction } from "./db";
import { ApiError } from "./errors";
import { applicationOrigin } from "./http";

export const GUEST_COOKIE = "narvan_guest";
export const STAFF_COOKIE = "narvan_staff";
const GUEST_SECONDS = 30 * 24 * 3600;
const STAFF_SECONDS = 12 * 3600;
function scryptAsync(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, scryptOptions, (error, derived) =>
      error ? reject(error) : resolve(derived),
    );
  });
}
const scryptOptions = { N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
// A non-user credential with the same work factor prevents a cheap username-existence oracle.
const DUMMY_HASH = `scrypt$131072$8$1$${"a".repeat(32)}$${"0".repeat(128)}`;
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = await scryptAsync(password, salt);
  return `scrypt$131072$8$1$${salt}$${derived.toString("hex")}`;
}
export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  const match = /^scrypt\$131072\$8\$1\$([a-f0-9]{32})\$([a-f0-9]{128})$/.exec(encoded);
  const usable =
    match || /^scrypt\$131072\$8\$1\$([a-f0-9]{32})\$([a-f0-9]{128})$/.exec(DUMMY_HASH)!;
  const derived = await scryptAsync(password, usable[1]);
  return timingSafeEqual(derived, Buffer.from(usable[2], "hex")) && !!match;
}
export const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");
export function readToken(request: NextRequest, name: string): string | null {
  const value = request.cookies.get(name)?.value;
  return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}
export function setCookie(response: NextResponse, name: string, token: string, maxAge: number) {
  response.cookies.set(name, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: new URL(applicationOrigin()).protocol === "https:",
    path: "/",
    maxAge,
  });
}
export function clearStaffCookie(response: NextResponse) {
  setCookie(response, STAFF_COOKIE, "", 0);
}
export async function guestId(request: NextRequest): Promise<string | null> {
  const token = readToken(request, GUEST_COOKIE);
  if (!token) return null;
  const result = await query<{ id: string }>(
    "SELECT id FROM guest_sessions WHERE token_hash=$1 AND expires_at > now()",
    [tokenHash(token)],
  );
  return result.rows[0]?.id || null;
}
export async function requireGuest(request: NextRequest) {
  const id = await guestId(request);
  if (!id) throw new ApiError(401, "UNAUTHORIZED", "برای شروع سفارش، منو را دوباره باز کنید.");
  return id;
}
export async function establishGuest(request: NextRequest, response: NextResponse) {
  const existing = await guestId(request);
  if (existing) return existing;
  await rateLimit(`guest-create:${networkKey(request)}`, 240, 60);
  const token = randomBytes(32).toString("base64url");
  const id = randomUUID();
  await query(
    "INSERT INTO guest_sessions(id,token_hash,expires_at) VALUES($1,$2,now()+$3 * interval '1 second')",
    [id, tokenHash(token), GUEST_SECONDS],
  );
  setCookie(response, GUEST_COOKIE, token, GUEST_SECONDS);
  return id;
}
export function staffDto(row: Record<string, unknown>): StaffUser {
  return {
    id: String(row.id),
    username: String(row.username),
    displayName: String(row.display_name),
    role: row.role as StaffUser["role"],
    isActive: Boolean(row.is_active),
  };
}
export async function currentStaff(request: NextRequest): Promise<StaffUser | null> {
  const token = readToken(request, STAFF_COOKIE);
  if (!token) return null;
  const result = await query(
    `SELECT u.id,u.username,u.display_name,u.role,u.is_active FROM staff_sessions s
    JOIN staff_users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at > now() AND u.is_active`,
    [tokenHash(token)],
  );
  return result.rows[0] ? staffDto(result.rows[0]) : null;
}
export async function requireStaff(request: NextRequest, ownerOnly = false) {
  const user = await currentStaff(request);
  if (!user) throw new ApiError(401, "UNAUTHORIZED", "برای ادامه وارد حساب کارکنان شوید.");
  if (ownerOnly && user.role !== "owner")
    throw new ApiError(403, "FORBIDDEN", "اجازهٔ انجام این عملیات را ندارید.");
  return user;
}
export async function login(
  username: string,
  password: string,
): Promise<{ user: StaffUser; credentialHash: string }> {
  const result = await query("SELECT * FROM staff_users WHERE username=$1", [username]);
  const row = result.rows[0];
  const valid = await verifyPassword(password, row?.password_hash || DUMMY_HASH);
  if (!valid || !row?.is_active)
    throw new ApiError(401, "UNAUTHORIZED", "نام کاربری یا رمز عبور صحیح نیست.");
  return { user: staffDto(row), credentialHash: row.password_hash };
}
export async function issueStaffSession(
  request: NextRequest,
  response: NextResponse,
  user: StaffUser,
  credentialHash: string,
) {
  const token = randomBytes(32).toString("base64url");
  await transaction(async (client) => {
    // Serialize issuing a session with password/role/deactivation updates. A concurrent
    // revocation either sees and removes this session or makes this proof stale.
    const current = (
      await client.query(
        "SELECT password_hash,role,is_active FROM staff_users WHERE id=$1 FOR SHARE",
        [user.id],
      )
    ).rows[0];
    if (
      !current?.is_active ||
      current.password_hash !== credentialHash ||
      current.role !== user.role
    ) {
      throw new ApiError(401, "UNAUTHORIZED", "نام کاربری یا رمز عبور صحیح نیست.");
    }
    const old = readToken(request, STAFF_COOKIE);
    if (old) await client.query("DELETE FROM staff_sessions WHERE token_hash=$1", [tokenHash(old)]);
    await client.query(
      `INSERT INTO staff_sessions(token_hash,user_id,expires_at)
      VALUES($1,$2,now()+$3 * interval '1 second')`,
      [tokenHash(token), user.id, STAFF_SECONDS],
    );
  });
  setCookie(response, STAFF_COOKIE, token, STAFF_SECONDS);
}
export async function revokeStaffSession(request: NextRequest) {
  const token = readToken(request, STAFF_COOKIE);
  if (token) await query("DELETE FROM staff_sessions WHERE token_hash=$1", [tokenHash(token)]);
}
export function networkKey(request: NextRequest): string {
  // Forwarded headers are attacker-controlled unless a deployment explicitly enables a trusted ingress.
  const address =
    process.env.TRUST_PROXY === "true"
      ? request.headers.get("x-forwarded-for")?.split(",")[0].trim()
      : null;
  return tokenHash(address?.slice(0, 100) || "shared-untrusted-network");
}
export async function rateLimit(key: string, maximum: number, windowSeconds: number) {
  const result = await query<{ count: number; retry_after: number }>(
    `INSERT INTO rate_limits(key,count,reset_at)
    VALUES($1,1,now()+$2 * interval '1 second') ON CONFLICT(key) DO UPDATE SET
    count=CASE WHEN rate_limits.reset_at <= now() THEN 1 ELSE rate_limits.count+1 END,
    reset_at=CASE WHEN rate_limits.reset_at <= now() THEN now()+$2 * interval '1 second' ELSE rate_limits.reset_at END
    RETURNING count, GREATEST(1,CEIL(EXTRACT(EPOCH FROM (reset_at-now()))))::integer AS retry_after`,
    [key, windowSeconds],
  );
  if (result.rows[0].count > maximum)
    throw new ApiError(
      429,
      "RATE_LIMITED",
      "تعداد درخواست‌ها زیاد است؛ کمی صبر کنید.",
      result.rows[0].retry_after,
    );
}
