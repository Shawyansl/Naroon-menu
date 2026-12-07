import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { NextRequest } from "next/server";
import { migrate } from "../scripts/migrate";
import { closePool, query } from "../src/server/db";
import { GUEST_COOKIE } from "../src/server/auth";
import { CUSTOMER_COOKIE } from "../src/server/customer";
import {
  getCustomerNotifications,
  getCustomerOrders,
  getCustomerSession,
  patchCustomerNotification,
  postCustomerLogout,
  postCustomerOtpRequest,
  postCustomerOtpVerify,
} from "../src/server/customer-api";
import { getMenu, getReceipt, postOrder } from "../src/server/api";
import { createOrder, updateOrder } from "../src/server/orders";
import { canonicalPhone, imageSchema, parse } from "../src/server/validation";
import type { StaffUser } from "../src/lib/contracts";

const testUrl = process.env.TEST_DATABASE_URL;
const schema = `customer_test_${randomUUID().replaceAll("-", "")}`;
const origin = "http://127.0.0.1:3000";
let control: Pool | undefined;
let directory: string;
const category = randomUUID(),
  item = randomUUID(),
  table = randomUUID(),
  ownerId = randomUUID();
const actor: StaffUser = {
  id: ownerId,
  username: "customer_test_owner",
  displayName: "صندوق",
  role: "owner",
  isActive: true,
};
const orderBody = {
  tableId: table,
  items: [{ itemId: item, quantity: 1, expectedUnitPrice: 100 }],
};
function req(
  path: string,
  method = "GET",
  body?: unknown,
  cookie?: string,
  headers: Record<string, string> = {},
) {
  return new NextRequest(origin + path, {
    method,
    headers: {
      ...(method !== "GET" ? { origin, "content-type": "application/json" } : {}),
      ...(cookie ? { cookie } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}
function cookie(response: Response, name: string) {
  const match = response.headers.get("set-cookie")?.match(new RegExp(`(?:^|, )(${name}=[^;]+)`));
  assert.ok(match, `${name} cookie required`);
  return match[1];
}
async function challenge(phone: string, guest?: string) {
  const response = await postCustomerOtpRequest(
    req("/api/customer/otp/request", "POST", { phone }, guest),
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal("code" in body, false);
  const records = (await readFile(process.env.SMS_OUTBOX_PATH!, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  return {
    ...body,
    code: records.find((record) => record.challengeId === body.challengeId).code as string,
    guest: guest || cookie(response, GUEST_COOKIE),
  };
}
async function verify(c: Awaited<ReturnType<typeof challenge>>, cookies = c.guest) {
  return postCustomerOtpVerify(
    req("/api/customer/otp/verify", "POST", { challengeId: c.challengeId, code: c.code }, cookies),
  );
}
async function login(phone: string, guest?: string, oldSession?: string) {
  const c = await challenge(phone, guest);
  const response = await verify(c, [c.guest, oldSession].filter(Boolean).join("; "));
  assert.equal(response.status, 200);
  return {
    guest: c.guest,
    session: cookie(response, CUSTOMER_COOKIE),
    customer: (await response.json()).customer,
  };
}
before(async () => {
  if (!testUrl) return;
  const url = new URL(testUrl);
  assert.match(url.pathname, /_test$/);
  assert.notEqual(testUrl, process.env.DATABASE_URL);
  control = new Pool({ connectionString: testUrl });
  await control.query(`CREATE SCHEMA ${schema}`);
  url.searchParams.set("options", `-c search_path=${schema}`);
  process.env.DATABASE_URL = url.toString();
  process.env.APP_ORIGIN = origin;
  process.env.OTP_HASH_SECRET = randomBytes(32).toString("hex");
  process.env.SMS_PROVIDER = "local";
  directory = await mkdtemp(join(tmpdir(), "narvan-otp-test-"));
  process.env.SMS_OUTBOX_PATH = join(directory, "outbox.jsonl");
  await migrate();
  await query(
    "INSERT INTO restaurant(singleton,name,description,address,phone) VALUES(true,'آزمون','','','')",
  );
  await query("INSERT INTO categories(id,name) VALUES($1,'غذا')", [category]);
  await query(
    "INSERT INTO menu_items(id,category_id,name,description,price,image_url) VALUES($1,$2,'پیتزا','',100,'/images/menu/pizza.webp')",
    [item, category],
  );
  await query("INSERT INTO restaurant_tables(id,name) VALUES($1,'میز ۱')", [table]);
  await query(
    "INSERT INTO staff_users(id,username,display_name,password_hash,role) VALUES($1,'customer_test_owner','صندوق','unused','owner')",
    [ownerId],
  );
});
after(async () => {
  await closePool();
  if (control) {
    await control.query(`DROP SCHEMA ${schema} CASCADE`);
    await control.end();
  }
  if (directory) await rm(directory, { recursive: true, force: true });
});
test("Iranian phone and upload URL normalization", () => {
  for (const phone of [
    "۰۹۱۲۳۴۵۶۷۸۹",
    "٠٩١٢٣٤٥٦٧٨٩",
    "09 123456789",
    "989123456789",
    "+989123456789",
  ])
    assert.equal(canonicalPhone(phone), "+989123456789");
  assert.equal(parse(imageSchema, `/api/images/${randomUUID()}`).startsWith("/api/images/"), true);
  assert.throws(() => parse(imageSchema, "/api/images/../secret"));
});
test("customer OTP, isolation, history, cancellation and logout", { skip: !testUrl }, async (t) => {
  await t.test("delivery is private and cooldown canonicalized across guests", async () => {
    const c = await challenge("۰۹۱۲۳۴۵۶۷۸۹");
    assert.match(c.code, /^[0-9]{6}$/);
    assert.equal((await stat(process.env.SMS_OUTBOX_PATH!)).mode & 0o777, 0o600);
    const again = await postCustomerOtpRequest(
      req("/api/customer/otp/request", "POST", { phone: "+989123456789" }),
    );
    assert.equal(again.status, 429);
    assert.ok(Number(again.headers.get("retry-after")) > 0);
    const rows = (
      await query("SELECT code_hash FROM customer_otp_challenges WHERE id=$1", [c.challengeId])
    ).rows;
    assert.notEqual(rows[0].code_hash, c.code);
    const evil = await postCustomerOtpRequest(
      req("/api/customer/otp/request", "POST", { phone: "09120000000" }, undefined, {
        origin: "https://evil.test",
      }),
    );
    assert.equal(evil.status, 403);
  });
  await t.test("wrong codes persist attempts and exhausted challenges cannot succeed", async () => {
    const c = await challenge("09120000001");
    const wrong = c.code === "000000" ? "000001" : "000000";
    for (let i = 0; i < 5; i++)
      assert.equal(
        (
          await postCustomerOtpVerify(
            req(
              "/api/customer/otp/verify",
              "POST",
              { challengeId: c.challengeId, code: wrong },
              c.guest,
            ),
          )
        ).status,
        400,
      );
    assert.equal(
      (await query("SELECT attempts FROM customer_otp_challenges WHERE id=$1", [c.challengeId]))
        .rows[0].attempts,
      5,
    );
    assert.equal((await verify(c)).status, 400);
  });
  await t.test(
    "expired and guest-unbound proofs fail; concurrent proof consumed once",
    async () => {
      const expired = await challenge("09120000002");
      await query(
        "UPDATE customer_otp_challenges SET expires_at=now()-interval '1 second' WHERE id=$1",
        [expired.challengeId],
      );
      assert.equal((await (await verify(expired)).json()).error.code, "OTP_EXPIRED");
      const c = await challenge("09120000003");
      const guest2 = cookie(await getMenu(req("/api/menu")), GUEST_COOKIE);
      assert.equal((await verify(c, guest2)).status, 400);
      const attempts = (
        await query("SELECT attempts FROM customer_otp_challenges WHERE id=$1", [c.challengeId])
      ).rows[0].attempts;
      assert.equal(attempts, 0);
      const responses = await Promise.all([verify(c), verify(c)]);
      assert.deepEqual(responses.map((r) => r.status).sort(), [200, 400]);
      assert.equal((await verify(c)).status, 400);
    },
  );
  await t.test(
    "legacy claim, authenticated orders, other-account replay, history and notifications",
    async () => {
      const guestCookie = cookie(await getMenu(req("/api/menu")), GUEST_COOKIE);
      const token = guestCookie.split("=")[1];
      const { tokenHash } = await import("../src/server/auth");
      const guest = (
        await query("SELECT id FROM guest_sessions WHERE token_hash=$1", [tokenHash(token)])
      ).rows[0].id;
      const legacy = await createOrder(guest, randomUUID(), orderBody);
      const a = await login("09120000004", guestCookie);
      const aCookies = `${a.guest}; ${a.session}`;
      assert.equal(
        (
          await getReceipt(legacy.order.id)(
            req(`/api/orders/${legacy.order.id}`, "GET", undefined, guestCookie),
          )
        ).status,
        404,
      );
      assert.equal(
        (
          await getReceipt(legacy.order.id)(
            req(`/api/orders/${legacy.order.id}`, "GET", undefined, a.session),
          )
        ).status,
        200,
      );
      const key = randomUUID();
      const submit = () =>
        postOrder(req("/api/orders", "POST", orderBody, aCookies, { "idempotency-key": key }));
      const submitted = await submit();
      assert.equal(submitted.status, 201);
      const order = (await submitted.json()).order;
      assert.equal((await submit()).status, 200);
      assert.equal(
        (
          await postOrder(
            req("/api/orders", "POST", orderBody, guestCookie, { "idempotency-key": randomUUID() }),
          )
        ).status,
        401,
      );
      const b = await login("09120000005", guestCookie, a.session);
      const bCookies = `${b.guest}; ${b.session}`;
      assert.equal(
        (await getReceipt(order.id)(req(`/api/orders/${order.id}`, "GET", undefined, bCookies)))
          .status,
        404,
      );
      assert.equal(
        (
          await postOrder(
            req("/api/orders", "POST", orderBody, bCookies, { "idempotency-key": key }),
          )
        ).status,
        404,
      );
      assert.equal(
        (
          await (
            await getCustomerOrders(req("/api/customer/orders", "GET", undefined, bCookies))
          ).json()
        ).orders.length,
        0,
      );
      // An independent device authenticates the same account and restores all orders.
      await query(
        "UPDATE customer_otp_challenges SET created_at=now()-interval '61 seconds' WHERE phone=$1",
        [a.customer.phone],
      );
      const aDevice = await login(a.customer.phone);
      const history = await (
        await getCustomerOrders(
          req("/api/customer/orders?limit=1", "GET", undefined, aDevice.session),
        )
      ).json();
      assert.equal(history.orders.length, 1);
      assert.ok(history.nextCursor);
      const next = await (
        await getCustomerOrders(
          req(
            `/api/customer/orders?limit=1&cursor=${history.nextCursor}`,
            "GET",
            undefined,
            aDevice.session,
          ),
        )
      ).json();
      assert.equal(next.orders.length, 1);
      assert.notEqual(next.orders[0].id, history.orders[0].id);
      await updateOrder(
        order.id,
        {
          action: "status",
          status: "cancelled",
          reason: "مواد اولیه تمام شده",
          expectedVersion: order.version,
        },
        actor,
      );
      await updateOrder(
        order.id,
        {
          action: "status",
          status: "cancelled",
          reason: "مواد اولیه تمام شده",
          expectedVersion: order.version + 1,
        },
        actor,
      );
      const notifications = await (
        await getCustomerNotifications(
          req("/api/customer/notifications", "GET", undefined, aDevice.session),
        )
      ).json();
      assert.equal(notifications.unreadCount, 1);
      const note = notifications.notifications[0];
      assert.equal(note.status, "cancelled");
      assert.equal(note.reason, "مواد اولیه تمام شده");
      assert.equal(
        (
          await patchCustomerNotification(note.id)(
            req(`/api/customer/notifications/${note.id}`, "PATCH", { read: true }, b.session),
          )
        ).status,
        404,
      );
      assert.equal(
        (
          await patchCustomerNotification(note.id)(
            req(`/api/customer/notifications/${note.id}`, "PATCH", { read: true }, aDevice.session),
          )
        ).status,
        204,
      );
      assert.equal(
        (
          await (
            await getCustomerNotifications(
              req("/api/customer/notifications", "GET", undefined, aDevice.session),
            )
          ).json()
        ).unreadCount,
        0,
      );
      assert.equal(
        (await postCustomerLogout(req("/api/customer/logout", "POST", undefined, aDevice.session)))
          .status,
        204,
      );
      assert.equal(
        (
          await (
            await getCustomerSession(
              req("/api/customer/session", "GET", undefined, aDevice.session),
            )
          ).json()
        ).customer,
        null,
      );
      assert.equal(
        (await getReceipt(order.id)(req(`/api/orders/${order.id}`, "GET", undefined, guestCookie)))
          .status,
        404,
      );
    },
  );
  await t.test(
    "SMS.ir proof commits before send; rejected sends keep cooldown and cannot verify",
    async () => {
      const saved = Object.fromEntries(
        [
          "SMS_PROVIDER",
          "NODE_ENV",
          "SMSIR_API_KEY",
          "SMSIR_TEMPLATE_ID",
          "SMSIR_CODE_PARAMETER",
        ].map((key) => [key, process.env[key]]),
      );
      const originalFetch = globalThis.fetch;
      const originalWarn = console.warn;
      const outbox = await readFile(process.env.SMS_OUTBOX_PATH!, "utf8");
      Object.assign(process.env, {
        SMS_PROVIDER: "smsir",
        NODE_ENV: "production",
        SMSIR_API_KEY: "test-only-key",
        SMSIR_TEMPLATE_ID: "789012",
        SMSIR_CODE_PARAMETER: "Code",
      });
      try {
        let code = "";
        globalThis.fetch = async (_url, init) => {
          code = JSON.parse(String(init?.body)).parameters[0].value;
          const proof = await query("SELECT id FROM customer_otp_challenges WHERE phone=$1", [
            "+989120000007",
          ]);
          assert.equal(proof.rowCount, 1);
          return Response.json({ status: 1, data: { messageId: 42 } });
        };
        const response = await postCustomerOtpRequest(
          req("/api/customer/otp/request", "POST", { phone: "09120000007" }),
        );
        assert.equal(response.status, 200);
        const body = await response.json();
        assert.equal(body.delivery, "sms");
        assert.equal("code" in body, false);
        assert.equal("createdAt" in body, false);
        const verified = await postCustomerOtpVerify(
          req(
            "/api/customer/otp/verify",
            "POST",
            { challengeId: body.challengeId, code },
            cookie(response, GUEST_COOKIE),
          ),
        );
        assert.equal(verified.status, 200);
        let calls = 0;
        console.warn = () => {};
        globalThis.fetch = async () => {
          calls++;
          return new Response("private-provider-body", { status: 500 });
        };
        const failed = await postCustomerOtpRequest(
          req("/api/customer/otp/request", "POST", { phone: "09120000008" }),
        );
        assert.equal(failed.status, 503);
        assert.equal((await failed.text()).includes("private-provider-body"), false);
        const proof = await query(
          "SELECT consumed_at FROM customer_otp_challenges WHERE phone=$1",
          ["+989120000008"],
        );
        assert.ok(proof.rows[0].consumed_at);
        assert.equal(
          (
            await postCustomerOtpRequest(
              req("/api/customer/otp/request", "POST", { phone: "09120000008" }),
            )
          ).status,
          429,
        );
        assert.equal(calls, 1);
        assert.equal(await readFile(process.env.SMS_OUTBOX_PATH!, "utf8"), outbox);
      } finally {
        globalThis.fetch = originalFetch;
        console.warn = originalWarn;
        for (const [key, value] of Object.entries(saved)) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
    },
  );
  await t.test("unconfigured provider and production local provider fail closed", async () => {
    process.env.SMS_PROVIDER = "unconfigured";
    assert.equal(
      (
        await postCustomerOtpRequest(
          req("/api/customer/otp/request", "POST", { phone: "09120000006" }),
        )
      ).status,
      503,
    );
    process.env.SMS_PROVIDER = "local";
    const old = process.env.NODE_ENV;
    Object.assign(process.env, { NODE_ENV: "production" });
    try {
      assert.equal(
        (
          await postCustomerOtpRequest(
            req("/api/customer/otp/request", "POST", { phone: "09120000006" }),
          )
        ).status,
        503,
      );
    } finally {
      Object.assign(process.env, { NODE_ENV: old || "test" });
    }
  });
});
