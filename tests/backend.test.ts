import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { NextRequest } from "next/server";
import { migrate } from "../scripts/migrate";
import { closePool, query } from "../src/server/db";
import {
  hashPassword,
  GUEST_COOKIE,
  STAFF_COOKIE,
  tokenHash,
  verifyPassword,
} from "../src/server/auth";
import {
  assertOrderChange,
  createOrder,
  guestReceipt,
  listOrders,
  orderBodyHash,
  updateOrder,
} from "../src/server/orders";
import { createOrderSchema, imageSchema, parse } from "../src/server/validation";
import { ApiError } from "../src/server/errors";
import {
  getMenu,
  getMe,
  getReceipt,
  getAdminOrders,
  getAdminMenu,
  postLogin,
  postLogout,
  postOrder,
  postUser,
  patchMenuRecord,
} from "../src/server/api";
import { createStaff, updateStaff } from "../src/server/staff";
import { readMenu, updateMenuRecord } from "../src/server/menu";
import type { CreateOrderRequest, StaffUser } from "../src/lib/contracts";

import { CUSTOMER_COOKIE } from "../src/server/customer";

const testUrl = process.env.TEST_DATABASE_URL;
const enabled = Boolean(testUrl);
const schema = `backend_test_${randomUUID().replaceAll("-", "")}`;
let control: Pool | undefined;
const ownerId = randomUUID();
const categoryId = randomUUID();
const itemId = randomUUID();
const tableId = randomUUID();
const guestA = randomUUID();
const guestB = randomUUID();
const guestToken = Buffer.from(randomUUID() + randomUUID())
  .toString("base64url")
  .slice(0, 43);
const staffToken = Buffer.from(randomUUID() + randomUUID())
  .toString("base64url")
  .slice(0, 43);
const owner: StaffUser = {
  id: ownerId,
  username: "test_owner",
  displayName: "مدیر آزمون",
  role: "owner",
  isActive: true,
};
const origin = "http://127.0.0.1:3000";
const validBody = (): CreateOrderRequest => ({
  tableId,
  items: [{ itemId, quantity: 2, expectedUnitPrice: 100000 }],
  note: "بدون پیاز",
});
function request(
  path: string,
  method = "GET",
  body?: unknown,
  cookie?: string,
  headers: Record<string, string> = {},
) {
  return new NextRequest(`${origin}${path}`, {
    method,
    headers: {
      ...(method !== "GET" ? { "content-type": "application/json", origin } : {}),
      ...(cookie ? { cookie } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}
function code(expected: string) {
  return (error: unknown) => error instanceof ApiError && error.code === expected;
}

before(async () => {
  if (!testUrl) return;
  const url = new URL(testUrl);
  assert.ok(
    /_test$/.test(url.pathname),
    "TEST_DATABASE_URL must point to a database ending in _test",
  );
  assert.notEqual(
    testUrl,
    process.env.DATABASE_URL,
    "Test and development databases must be distinct",
  );
  control = new Pool({ connectionString: testUrl });
  await control.query(`CREATE SCHEMA ${schema}`);
  url.searchParams.set("options", `-c search_path=${schema}`);
  process.env.DATABASE_URL = url.toString();
  process.env.APP_ORIGIN = origin;
  await migrate();
  const encoded = await hashPassword("a-test-password-with-entropy");
  await query(
    "INSERT INTO restaurant(singleton,name,description,address,phone) VALUES(true,'آزمون','','','')",
  );
  await query(
    "INSERT INTO staff_users(id,username,display_name,password_hash,role) VALUES($1,'test_owner','مدیر آزمون',$2,'owner')",
    [ownerId, encoded],
  );
  await query("INSERT INTO categories(id,name) VALUES($1,$2)", [categoryId, "پیتزا"]);
  await query(
    "INSERT INTO menu_items(id,category_id,name,description,price,image_url) VALUES($1,$2,$3,$4,100000,$5)",
    [
      itemId,
      categoryId,
      "پیتزا",
      "توضیح",
      "https://images.unsplash.com/photo-1513104890138-7c749659a591",
    ],
  );
  await query("INSERT INTO restaurant_tables(id,name) VALUES($1,'میز آزمون')", [tableId]);
  await query(
    "INSERT INTO guest_sessions(id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 day'),($3,$4,now()+interval '1 day')",
    [guestA, tokenHash(guestToken), guestB, tokenHash(randomUUID())],
  );
  await query(
    "INSERT INTO staff_sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 day')",
    [tokenHash(staffToken), ownerId],
  );
});
after(async () => {
  await closePool();
  if (control) {
    // Only the random schema created by this process is removed; public/user data is untouched.
    assert.match(schema, /^backend_test_[a-f0-9]{32}$/);
    await control.query(`DROP SCHEMA ${schema} CASCADE`);
    await control.end();
  }
});

test("validation bounds and image allowlist reject invalid input", () => {
  assert.throws(
    () =>
      parse(createOrderSchema, {
        ...validBody(),
        items: [{ itemId, quantity: -1, expectedUnitPrice: 100000 }],
      }),
    code("VALIDATION_ERROR"),
  );
  assert.throws(
    () =>
      parse(createOrderSchema, {
        ...validBody(),
        items: [...validBody().items, ...validBody().items],
      }),
    code("VALIDATION_ERROR"),
  );
  assert.throws(
    () => parse(createOrderSchema, { ...validBody(), extra: true }),
    code("VALIDATION_ERROR"),
  );
  for (const url of [
    "http://127.0.0.1/private",
    "https://evil.test/image.jpg",
    "https://images.unsplash.com.evil.test/a",
    "/images/../private.png",
    "data:image/png;base64,abc",
  ]) {
    assert.equal(imageSchema.safeParse(url).success, false);
  }
  assert.equal(imageSchema.safeParse("/images/food.webp").success, true);
});
test("transition graph, version, payment and required cancellation reason are enforced", () => {
  const current = { status: "pending" as const, paymentStatus: "unpaid", version: 1 };
  assert.equal(
    assertOrderChange(current, { action: "status", status: "preparing", expectedVersion: 1 }),
    true,
  );
  assert.equal(
    assertOrderChange(current, { action: "status", status: "pending", expectedVersion: 1 }),
    false,
  );
  assert.throws(
    () => assertOrderChange(current, { action: "status", status: "delivered", expectedVersion: 1 }),
    code("INVALID_TRANSITION"),
  );
  assert.throws(
    () => assertOrderChange(current, { action: "status", status: "cancelled", expectedVersion: 1 }),
    code("VALIDATION_ERROR"),
  );
  assert.throws(
    () =>
      assertOrderChange(current, { action: "payment", paymentStatus: "paid", expectedVersion: 2 }),
    code("VERSION_CONFLICT"),
  );
  assert.throws(
    () =>
      assertOrderChange(
        { ...current, paymentStatus: "paid" },
        { action: "status", status: "cancelled", expectedVersion: 1, reason: "آزمون" },
      ),
    code("INVALID_TRANSITION"),
  );
});
test("body hash has canonical item and property ordering", () => {
  const body = validBody();
  assert.equal(
    orderBodyHash(body),
    orderBodyHash({ note: body.note, items: [...body.items], tableId }),
  );
  assert.notEqual(orderBodyHash(body), orderBodyHash({ ...body, note: "متفاوت" }));
});
test("real PostgreSQL invariants and HTTP access controls", { skip: !enabled }, async (t) => {
  await t.test(
    "readiness rejects incomplete enabled SMS configuration even with a healthy database",
    async () => {
      const { GET } = await import("../src/app/api/health/route");
      const values = {
        SMS_PROVIDER: "smsir",
        SMSIR_API_KEY: "test-only-key",
        SMSIR_TEMPLATE_ID: "789012",
        SMSIR_CODE_PARAMETER: "Code",
        OTP_HASH_SECRET: "ab".repeat(32),
      };
      const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async () => {
        throw new Error("Readiness must not send SMS");
      };
      try {
        Object.assign(process.env, values);
        assert.equal((await GET()).status, 200);
        for (const key of [
          "SMSIR_API_KEY",
          "SMSIR_TEMPLATE_ID",
          "SMSIR_CODE_PARAMETER",
          "OTP_HASH_SECRET",
        ]) {
          const valid = process.env[key];
          process.env[key] = "";
          const response = await GET();
          assert.equal(response.status, 503);
          assert.deepEqual(await response.json(), { status: "unavailable" });
          assert.equal(response.headers.get("cache-control"), "no-store");
          process.env[key] = valid;
        }
        assert.equal((await GET()).status, 200);
        process.env.SMS_PROVIDER = "unconfigured";
        delete process.env.SMSIR_API_KEY;
        assert.equal((await GET()).status, 200);
      } finally {
        globalThis.fetch = originalFetch;
        for (const [key, value] of Object.entries(saved)) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
    },
  );
  await t.test("migration is repeatable and password hashing works", async () => {
    await migrate();
    const stored = (await query("SELECT password_hash FROM staff_users WHERE id=$1", [ownerId]))
      .rows[0].password_hash;
    assert.equal(await verifyPassword("a-test-password-with-entropy", stored), true);
    assert.equal(await verifyPassword("wrong", stored), false);
  });
  let firstOrderId: string;
  await t.test(
    "concurrent retries create one persisted order; changed body conflicts",
    async () => {
      const key = randomUUID();
      const results = await Promise.all([
        createOrder(guestA, key, validBody()),
        createOrder(guestA, key, validBody()),
      ]);
      assert.equal(results[0].order.id, results[1].order.id);
      assert.equal(results.filter((result) => result.replay).length, 1);
      assert.equal(results[0].order.total, 200000);
      firstOrderId = results[0].order.id;
      await assert.rejects(
        createOrder(guestA, key, { ...validBody(), note: "متفاوت" }),
        code("IDEMPOTENCY_CONFLICT"),
      );
      const count = (
        await query(
          "SELECT count(*)::integer AS n FROM order_idempotency WHERE guest_id=$1 AND key=$2",
          [guestA, key],
        )
      ).rows[0].n;
      assert.equal(count, 1);
    },
  );
  await t.test(
    "guest ownership is enforced and snapshots survive menu and table edits",
    async () => {
      await assert.rejects(guestReceipt(guestB, firstOrderId), code("NOT_FOUND"));
      await updateMenuRecord("item", itemId, { price: 120000, name: "نام جدید" });
      await updateMenuRecord("table", tableId, { name: "میز جدید" });
      const receipt = await guestReceipt(guestA, firstOrderId);
      assert.equal(receipt.items[0].unitPrice, 100000);
      assert.equal(receipt.items[0].name, "پیتزا");
      assert.equal(receipt.tableName, "میز آزمون");
      await assert.rejects(createOrder(guestA, randomUUID(), validBody()), code("PRICE_CHANGED"));
      await updateMenuRecord("item", itemId, { price: 100000, name: "پیتزا" });
    },
  );
  await t.test(
    "sold-out items, hidden categories and inactive tables reject atomic orders",
    async () => {
      await updateMenuRecord("item", itemId, { isAvailable: false });
      await assert.rejects(
        createOrder(guestA, randomUUID(), validBody()),
        code("ITEM_UNAVAILABLE"),
      );
      await updateMenuRecord("item", itemId, { isAvailable: true });
      await updateMenuRecord("category", categoryId, { isActive: false });
      await assert.rejects(
        createOrder(guestA, randomUUID(), validBody()),
        code("ITEM_UNAVAILABLE"),
      );
      assert.equal((await readMenu()).items.length, 0);
      await updateMenuRecord("category", categoryId, { isActive: true });
      await updateMenuRecord("table", tableId, { isActive: false });
      await assert.rejects(
        createOrder(guestA, randomUUID(), validBody()),
        code("TABLE_UNAVAILABLE"),
      );
      await updateMenuRecord("table", tableId, { isActive: true });
    },
  );
  await t.test(
    "concurrent status writes respect version and audit history; payment blocks cancellation",
    async () => {
      const changes = await Promise.allSettled([
        updateOrder(
          firstOrderId,
          { action: "status", status: "preparing", expectedVersion: 1 },
          owner,
        ),
        updateOrder(
          firstOrderId,
          { action: "status", status: "rejected", expectedVersion: 1, reason: "آزمون" },
          owner,
        ),
      ]);
      assert.equal(changes.filter((change) => change.status === "fulfilled").length, 1);
      const rejected = changes.find(
        (change) => change.status === "rejected",
      ) as PromiseRejectedResult;
      assert.equal(rejected.reason.code, "VERSION_CONFLICT");
      const current = await guestReceipt(guestA, firstOrderId);
      // Whichever concurrent update won, verify history is complete and no stale write leaked through.
      const row = (await listOrders({ limit: 50 })).orders.find(
        (order) => order.id === firstOrderId,
      )!;
      assert.equal(row.history.length, 2);
      assert.equal(row.version, 2);
      if (current.status === "preparing") {
        const paid = await updateOrder(
          firstOrderId,
          { action: "payment", paymentStatus: "paid", expectedVersion: 2 },
          owner,
        );
        assert.equal(paid.version, 3);
        const replay = await updateOrder(
          firstOrderId,
          { action: "payment", paymentStatus: "paid", expectedVersion: 3 },
          owner,
        );
        assert.equal(replay.history.length, 3);
        await assert.rejects(
          updateOrder(
            firstOrderId,
            { action: "status", status: "cancelled", expectedVersion: 3, reason: "لغو" },
            owner,
          ),
          code("INVALID_TRANSITION"),
        );
      }
    },
  );
  await t.test("keyset pagination does not skip microsecond-resolution timestamps", async () => {
    for (let index = 0; index < 3; index++) await createOrder(guestA, randomUUID(), validBody());
    const seen = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await listOrders({ limit: 1, cursor });
      for (const order of page.orders) {
        assert.equal(seen.has(order.id), false);
        seen.add(order.id);
      }
      cursor = page.nextCursor || undefined;
    } while (cursor);
    assert.equal(seen.size, (await query("SELECT count(*)::integer AS n FROM orders")).rows[0].n);
  });
  await t.test(
    "HTTP origin/body limits, guest cookie, receipt confidentiality and owner RBAC",
    async () => {
      const menu = await getMenu(request("/api/menu"));
      assert.equal(menu.status, 200);
      assert.match(menu.headers.get("set-cookie") || "", /HttpOnly/i);
      const customerToken = Buffer.from(randomUUID() + randomUUID())
        .toString("base64url")
        .slice(0, 43);
      const customerId = randomUUID();
      await query("INSERT INTO customers(id,phone) VALUES($1,'+989121111111')", [customerId]);
      await query(
        "INSERT INTO customer_sessions(token_hash,customer_id,expires_at) VALUES($1,$2,now()+interval '1 day')",
        [tokenHash(customerToken), customerId],
      );
      const customerCookie = `${GUEST_COOKIE}=${guestToken}; ${CUSTOMER_COOKIE}=${customerToken}`;
      const created = await postOrder(
        request("/api/orders", "POST", validBody(), customerCookie, {
          "idempotency-key": randomUUID(),
        }),
      );
      assert.equal(created.status, 201);
      const id = (await created.json()).order.id;
      const own = await getReceipt(id)(
        request(`/api/orders/${id}`, "GET", undefined, customerCookie),
      );
      assert.equal(own.status, 200);
      assert.equal("history" in (await own.json()).order, false);
      assert.match(own.headers.get("cache-control") || "", /no-store/);
      assert.equal((await getReceipt(id)(request(`/api/orders/${id}`))).status, 404);
      assert.equal(
        (
          await postOrder(
            request("/api/orders", "POST", validBody(), `${GUEST_COOKIE}=${guestToken}`, {
              origin: "https://evil.test",
              "idempotency-key": randomUUID(),
            }),
          )
        ).status,
        403,
      );
      const oversized = request(
        "/api/orders",
        "POST",
        { note: "x".repeat(17000) },
        `${GUEST_COOKIE}=${guestToken}`,
      );
      assert.equal((await postOrder(oversized)).status, 400);
      assert.equal((await getAdminOrders(request("/api/admin/orders"))).status, 401);
      const cashier = await createStaff({
        username: "test_cashier",
        displayName: "صندوق",
        password: "cashier-test-password-strong",
        role: "cashier",
      });
      const cashierToken = Buffer.from(randomUUID() + randomUUID())
        .toString("base64url")
        .slice(0, 43);
      await query(
        "INSERT INTO staff_sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')",
        [tokenHash(cashierToken), cashier.id],
      );
      const cookie = `${STAFF_COOKIE}=${cashierToken}`;
      assert.equal(
        (await getAdminOrders(request("/api/admin/orders", "GET", undefined, cookie))).status,
        200,
      );
      assert.equal(
        (await getAdminMenu(request("/api/admin/menu", "GET", undefined, cookie))).status,
        403,
      );
      assert.equal((await postUser(request("/api/admin/users", "POST", {}, cookie))).status, 403);
      assert.equal(
        (
          await patchMenuRecord(
            "item",
            itemId,
          )(request(`/api/admin/menu/items/${itemId}`, "PATCH", { price: 1 }, cookie))
        ).status,
        403,
      );
      await updateStaff(cashier.id, { isActive: false });
      assert.equal((await getMe(request("/api/auth/me", "GET", undefined, cookie))).status, 200);
      assert.equal(
        (await (await getMe(request("/api/auth/me", "GET", undefined, cookie))).json()).user,
        null,
      );
    },
  );
  await t.test(
    "last owner invariant is serialized and password updates revoke existing sessions",
    async () => {
      await assert.rejects(updateStaff(ownerId, { isActive: false }), code("CONFLICT"));
      const second = await createStaff({
        username: "second_owner",
        displayName: "مدیر دوم",
        password: "another-owner-password-strong",
        role: "owner",
      });
      const changes = await Promise.allSettled([
        updateStaff(ownerId, { role: "cashier" }),
        updateStaff(second.id, { role: "cashier" }),
      ]);
      assert.equal(changes.filter((result) => result.status === "fulfilled").length, 1);
      assert.equal(
        (
          await query(
            "SELECT count(*)::integer AS n FROM staff_users WHERE role='owner' AND is_active",
          )
        ).rows[0].n,
        1,
      );
      await updateStaff(ownerId, { password: "changed-password-for-test" });
      assert.equal(
        (
          await query("SELECT count(*)::integer AS n FROM staff_sessions WHERE user_id=$1", [
            ownerId,
          ])
        ).rows[0].n,
        0,
      );
    },
  );
  await t.test(
    "login has generic failures, rotates session, logout invalidates it and rate limits persist",
    async () => {
      const fail = await postLogin(
        request("/api/auth/login", "POST", { username: "missing_user", password: "wrong" }),
      );
      assert.equal(fail.status, 401);
      assert.equal((await fail.json()).error.message, "نام کاربری یا رمز عبور صحیح نیست.");
      const success = await postLogin(
        request("/api/auth/login", "POST", {
          username: "test_owner",
          password: "changed-password-for-test",
        }),
      );
      assert.equal(success.status, 200);
      assert.equal("password_hash" in (await success.json()).user, false);
      const cookie = success.headers.get("set-cookie")!.split(";")[0];
      assert.ok(
        (await (await getMe(request("/api/auth/me", "GET", undefined, cookie))).json()).user,
      );
      assert.equal(
        (await postLogout(request("/api/auth/logout", "POST", undefined, cookie))).status,
        204,
      );
      assert.equal(
        (await (await getMe(request("/api/auth/me", "GET", undefined, cookie))).json()).user,
        null,
      );
      await query(
        "INSERT INTO rate_limits(key,count,reset_at) VALUES($1,10,now()+interval '15 minutes') ON CONFLICT(key) DO UPDATE SET count=10",
        [`login-user:${tokenHash("limited_user")}`],
      );
      const limited = await postLogin(
        request("/api/auth/login", "POST", { username: "limited_user", password: "wrong" }),
      );
      assert.equal(limited.status, 429);
      assert.ok(Number(limited.headers.get("retry-after")) > 0);
    },
  );
});
