import { createHash, randomInt } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";
import { expect, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import type { MenuResponse, OtpChallengeResponse, OrderResponse } from "../../src/lib/contracts";

export const e2eOrigin = () => `http://127.0.0.1:${process.env.E2E_PORT || 3107}`;

export function ownerCredentials() {
  const username = process.env.SEED_OWNER_USERNAME;
  const password = process.env.SEED_OWNER_PASSWORD;
  if (!username || !password)
    throw new Error("E2E requires SEED_OWNER_USERNAME and SEED_OWNER_PASSWORD.");
  return { username, password };
}

export async function assertNoHorizontalOverflow(page: Page) {
  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
  }));
  expect(dimensions.content).toBeLessThanOrEqual(dimensions.viewport + 1);
}

export async function openMenu(page: Page) {
  const response = page
    .waitForResponse((response) => response.url().endsWith("/api/menu") && response.ok())
    .then((response) => response.json() as Promise<MenuResponse>);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const menu = await response;
  await expect(page.getByRole("heading", { name: /منوی نارون/ })).toBeVisible();
  return menu;
}

/** Fictitious local-provider fixtures only; no external SMS service is used. */
export const customerPhoneFixture = () => `+98915${String(randomInt(10_000_000)).padStart(7, "0")}`;

export async function localOtp(challengeId: string): Promise<string> {
  const outbox = process.env.SMS_OUTBOX_PATH || path.resolve(".local/e2e-sms-outbox.jsonl");
  for (let attempt = 0; attempt < 30; attempt++) {
    const lines = await readFile(outbox, "utf8").catch(() => "");
    const message = lines
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { challengeId: string; code: string })
      .find((value) => value.challengeId === challengeId);
    if (message && /^\d{6}$/.test(message.code)) return message.code;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("The test-only SMS outbox did not receive a valid challenge delivery.");
}

export async function authenticateCustomer(
  request: APIRequestContext,
  phone = customerPhoneFixture(),
) {
  const headers = { Origin: e2eOrigin() };
  const sent = await request.post("/api/customer/otp/request", { data: { phone }, headers });
  expect(sent.status(), "Local OTP request must succeed.").toBe(200);
  const challenge = (await sent.json()) as OtpChallengeResponse;
  const code = await localOtp(challenge.challengeId);
  const verified = await request.post("/api/customer/otp/verify", {
    data: { challengeId: challenge.challengeId, code },
    headers,
  });
  expect(verified.status(), "Local OTP verification must succeed.").toBe(200);
  return phone;
}

/** Backdate only this test fixture's cooldown, in the explicit test DB, for a second device. */
export async function releaseOtpCooldown(phone: string) {
  const database = process.env.TEST_DATABASE_URL;
  if (!database || !new URL(database).pathname.includes("test"))
    throw new Error("OTP fixture setup requires the dedicated test database.");
  const pool = new Pool({ connectionString: database });
  try {
    await pool.query(
      "UPDATE customer_otp_challenges SET created_at=clock_timestamp()-interval '61 seconds' WHERE phone=$1",
      [phone],
    );
  } finally {
    await pool.end();
  }
}

export async function customerLoginThroughUI(
  page: Page,
  scope: Locator,
  phone: string,
  validate = false,
) {
  await scope.getByLabel("شمارهٔ موبایل", { exact: true }).fill(phone);
  if (validate) {
    await scope.getByLabel("شمارهٔ موبایل", { exact: true }).fill("123");
    await scope.getByRole("button", { name: "دریافت کد ورود", exact: true }).click();
    await expect(scope.getByRole("alert")).toContainText("شمارهٔ موبایل معتبر");
    await scope.getByLabel("شمارهٔ موبایل", { exact: true }).fill(phone);
  }
  const response = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/customer/otp/request") &&
      response.request().method() === "POST",
  );
  await scope.getByRole("button", { name: "دریافت کد ورود", exact: true }).click();
  const sent = await response;
  expect(sent.status()).toBe(200);
  const challenge = (await sent.json()) as OtpChallengeResponse;
  expect(challenge.delivery).toBe("local");
  expect(Object.keys(challenge).sort()).toEqual([
    "challengeId",
    "delivery",
    "expiresAt",
    "resendAt",
  ]);
  await expect(
    scope.getByText("ارسال پیامک واقعی هنوز فعال نیست.", { exact: false }),
  ).toBeVisible();
  const field = scope.getByLabel("کد تأیید شش‌رقمی", { exact: true });
  if (validate) {
    await field.fill("123");
    await scope.getByRole("button", { name: "تأیید و ورود", exact: true }).click();
    await expect(scope.getByRole("alert")).toContainText("کد شش‌رقمی را کامل");
  }
  const code = await localOtp(challenge.challengeId);
  const verified = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/customer/otp/verify") && response.request().method() === "POST",
  );
  try {
    await field.fill(code);
    await scope.getByRole("button", { name: "تأیید و ورود", exact: true }).click();
    expect((await verified).status()).toBe(200);
  } finally {
    // Never leave a live OTP in an input if the test fails.
    if (await field.count()) await field.fill("").catch(() => undefined);
  }
  await expect(field).toHaveCount(0);
}

export async function placeThreeItemOrder(
  page: Page,
  options: { uiLogin?: boolean; phone?: string } = {},
) {
  const phone = options.phone || customerPhoneFixture();
  if (!options.uiLogin) await authenticateCustomer(page.request, phone);
  const menu = await openMenu(page);
  const names = [/پیتزا/, /سزار/, /نوشابه/];
  const chosen = names.map((name) =>
    menu.items.find((item) => name.test(item.name) && item.isAvailable),
  );
  expect(
    chosen.every(Boolean),
    "Seed must provide available pizza, Caesar salad and soft drink.",
  ).toBe(true);
  for (const item of chosen) {
    await page.getByRole("button", { name: `افزودن ${item!.name}`, exact: true }).click();
  }
  await page.getByRole("button", { name: /سبد شما/ }).click();
  const cart = page.getByRole("dialog", { name: "سبد سفارش شما" });
  await expect(cart).toBeVisible();
  await cart.getByRole("button", { name: "انتخاب روش دریافت و ثبت سفارش" }).click();
  const checkout = page.getByRole("dialog", { name: "یک قدم تا یک طعم خوب" });
  const table = menu.tables[0];
  expect(table, "Seed must provide at least one active table.").toBeTruthy();
  await expect(checkout.getByRole("button", { name: /^ثبت سفارش/ })).toBeDisabled();
  await checkout.getByRole("combobox").selectOption(table.id);
  if (options.uiLogin) {
    await expect(checkout.getByRole("button", { name: /^ثبت سفارش/ })).toBeDisabled();
    await customerLoginThroughUI(page, checkout, phone, true);
    await expect(checkout.getByRole("combobox")).toHaveValue(table.id);
    for (const item of chosen) await expect(checkout).toContainText(item!.name);
  }
  const response = page.waitForResponse(
    (response) => response.url().endsWith("/api/orders") && response.request().method() === "POST",
  );
  await checkout.getByRole("button", { name: /^ثبت سفارش/ }).click();
  const created = await response;
  expect(created.status()).toBe(201);
  const { order } = (await created.json()) as OrderResponse;
  await expect(page).toHaveURL(`/orders/${order.id}`);
  await expect(page.getByRole("heading", { name: "سفارش شما ثبت شد." })).toBeVisible();
  expect(order.items).toHaveLength(3);
  expect(order.tableId).toBe(table.id);
  expect(order.total).toBe(chosen.reduce((sum, item) => sum + item!.price, 0));
  expect(order.status).toBe("pending");
  expect(order.paymentStatus).toBe("unpaid");
  return { order, chosen, table, phone };
}

export async function loginThroughUI(page: Page, credentials = ownerCredentials()) {
  // Valid-login scenarios share a seeded username; isolate their fixture-only quota.
  // Rate-limit behavior itself is covered by backend tests, with no server bypass.
  const database = process.env.TEST_DATABASE_URL;
  if (!database || !new URL(database).pathname.includes("test"))
    throw new Error("Login fixture setup requires the dedicated test database.");
  const pool = new Pool({ connectionString: database });
  try {
    await pool.query("DELETE FROM rate_limits WHERE key=$1", [
      `login-user:${createHash("sha256").update(credentials.username).digest("hex")}`,
    ]);
  } finally {
    await pool.end();
  }
  await page.goto("/admin/login");
  await page.getByLabel("نام کاربری", { exact: true }).fill(credentials.username);
  const password = page.getByLabel("گذرواژه", { exact: true });
  await expect(password).toHaveAttribute("type", "password");
  try {
    await password.fill(credentials.password);
    await page.getByRole("button", { name: "ورود به پنل", exact: true }).click();
    await expect(page).toHaveURL("/admin");
    await expect(password).toHaveCount(0);
  } finally {
    if (await password.count()) await password.fill("").catch(() => undefined);
  }
}
