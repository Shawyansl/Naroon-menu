import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { NextRequest } from "next/server";
import { migrate } from "../scripts/migrate";
import { closePool, query } from "../src/server/db";
import { STAFF_COOKIE, tokenHash } from "../src/server/auth";
import { createOrder, guestReceipt, orderBodyHash, updateOrder } from "../src/server/orders";
import { readMenu, updateRestaurant } from "../src/server/menu";
import { createOrderSchema, parse } from "../src/server/validation";
import { getAdminOrders, patchRestaurant } from "../src/server/api";
import { ApiError } from "../src/server/errors";
import type { CreateOrderRequest, StaffUser } from "../src/lib/contracts";

const testUrl = process.env.TEST_DATABASE_URL;
const schema = `fulfillment_test_${randomUUID().replaceAll("-", "")}`;
let control: Pool | undefined;
const guest = randomUUID(),
  customer = randomUUID(),
  category = randomUUID(),
  item = randomUUID(),
  table = randomUUID(),
  ownerId = randomUUID(),
  cashierId = randomUUID(),
  oldOrder = randomUUID();
const ownerToken = randomBytes(32).toString("base64url"),
  cashierToken = randomBytes(32).toString("base64url");
const origin = "http://127.0.0.1:3000";
const actor: StaffUser = {
  id: ownerId,
  username: "fulfillment_owner",
  displayName: "مدیر",
  role: "owner",
  isActive: true,
};
const lines = [{ itemId: item, quantity: 2, expectedUnitPrice: 100000 }];
const dineIn = (): CreateOrderRequest => ({ tableId: table, items: lines });
const pickup = (): CreateOrderRequest => ({ fulfillmentType: "pickup", items: lines });
const delivery = (): CreateOrderRequest => ({
  fulfillmentType: "delivery",
  deliveryAddress: "تهران، خیابان نمونه، پلاک ۱۲",
  expectedDeliveryFee: 20000,
  items: lines,
});
const code = (expected: string) => (error: unknown) =>
  error instanceof ApiError && error.code === expected;
function request(
  path: string,
  method: string,
  body?: unknown,
  token = ownerToken,
  requestOrigin = origin,
) {
  return new NextRequest(origin + path, {
    method,
    headers: {
      origin: requestOrigin,
      "content-type": "application/json",
      cookie: `${STAFF_COOKIE}=${token}`,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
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
  // Materialize an existing installation with a real pre-upgrade order.
  await query(
    "CREATE TABLE schema_migrations(name text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())",
  );
  for (const name of ["001_initial.sql", "002_customer_accounts.sql"]) {
    const sql = await readFile(new URL(`../db/migrations/${name}`, import.meta.url), "utf8");
    await query(sql);
    await query("INSERT INTO schema_migrations(name,checksum) VALUES($1,$2)", [
      name,
      createHash("sha256").update(sql).digest("hex"),
    ]);
  }
  await query(
    "INSERT INTO restaurant(singleton,name,description,address,phone) VALUES(true,'آزمون','','','')",
  );
  await query("INSERT INTO categories(id,name) VALUES($1,'غذا')", [category]);
  await query(
    "INSERT INTO menu_items(id,category_id,name,price,image_url) VALUES($1,$2,'پیتزا',100000,'/images/pizza.webp')",
    [item, category],
  );
  await query("INSERT INTO restaurant_tables(id,name) VALUES($1,'میز ۱')", [table]);
  await query(
    "INSERT INTO guest_sessions(id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 day')",
    [guest, tokenHash(randomUUID())],
  );
  await query("INSERT INTO customers(id,phone) VALUES($1,'+989121234567')", [customer]);
  await query(
    "INSERT INTO orders(id,guest_id,table_id,table_name,subtotal,total) VALUES($1,$2,$3,'میز ۱',500,500)",
    [oldOrder, guest, table],
  );
  await migrate();
  await query(
    "INSERT INTO staff_users(id,username,display_name,password_hash,role) VALUES($1,'fulfillment_owner','مدیر','unused','owner'),($2,'fulfillment_cashier','صندوق','unused','cashier')",
    [ownerId, cashierId],
  );
  for (const [token, id] of [
    [ownerToken, ownerId],
    [cashierToken, cashierId],
  ])
    await query(
      "INSERT INTO staff_sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 day')",
      [tokenHash(token), id],
    );
});
after(async () => {
  await closePool();
  if (control) {
    assert.match(schema, /^fulfillment_test_[a-f0-9]{32}$/);
    await control.query(`DROP SCHEMA ${schema} CASCADE`);
    await control.end();
  }
});

test("fulfillment validates mode-specific fields and canonical retry hashes", () => {
  for (const body of [dineIn(), pickup(), delivery()]) assert.ok(parse(createOrderSchema, body));
  for (const body of [
    { items: lines },
    { ...dineIn(), deliveryAddress: "تهران خیابان نمونه" },
    { ...pickup(), tableId: table },
    { ...pickup(), expectedDeliveryFee: 0 },
    { ...delivery(), tableId: table },
    { ...delivery(), deliveryAddress: "کوتاه" },
    { ...delivery(), deliveryAddress: "x".repeat(501) },
    { ...delivery(), expectedDeliveryFee: undefined },
    { ...delivery(), expectedDeliveryFee: -1 },
    { ...delivery(), expectedDeliveryFee: 100000001 },
    { ...delivery(), customerPhone: "+989123456789" },
    { ...delivery(), fulfillmentType: "unknown" },
  ])
    assert.throws(() => parse(createOrderSchema, body), code("VALIDATION_ERROR"));
  assert.equal(orderBodyHash(dineIn()), orderBodyHash({ ...dineIn(), fulfillmentType: "dine_in" }));
  assert.notEqual(orderBodyHash(dineIn()), orderBodyHash(pickup()));
  assert.notEqual(
    orderBodyHash(delivery()),
    orderBodyHash({ ...delivery(), expectedDeliveryFee: 0 }),
  );
  assert.notEqual(
    orderBodyHash(delivery()),
    orderBodyHash({ ...delivery(), deliveryAddress: "آدرس دیگری برای ارسال" }),
  );
  assert.equal(
    orderBodyHash(delivery()),
    orderBodyHash({ ...delivery(), deliveryAddress: ` ${delivery().deliveryAddress} ` }),
  );
});

test(
  "fulfillment persistence, upgrade, pricing, RBAC and courier workflow",
  { skip: !testUrl },
  async (t) => {
    await t.test(
      "incremental migration preserves existing orders and menu starts at approved fee",
      async () => {
        await migrate();
        const old = await guestReceipt(guest, oldOrder);
        assert.equal(old.fulfillmentType, "dine_in");
        assert.equal(old.tableId, table);
        assert.equal(old.deliveryFee, 0);
        assert.equal(old.total, 500);
        assert.equal(old.customerPhone, null);
        assert.equal((await readMenu()).restaurant.deliveryFee, 20000);
      },
    );
    await t.test(
      "all three modes snapshot authoritative prices, verified phone and address",
      async () => {
        for (const [body, mode, fee] of [
          [dineIn(), "dine_in", 0],
          [pickup(), "pickup", 0],
          [delivery(), "delivery", 20000],
        ] as const) {
          const { order } = await createOrder(guest, randomUUID(), body, customer);
          assert.equal(order.fulfillmentType, mode);
          assert.equal(order.tableId, mode === "dine_in" ? table : null);
          assert.equal(
            order.deliveryAddress,
            mode === "delivery" ? delivery().deliveryAddress : null,
          );
          assert.equal(order.customerPhone, "+989121234567");
          assert.equal(order.subtotal, 200000);
          assert.equal(order.deliveryFee, fee);
          assert.equal(order.total, 200000 + fee);
        }
      },
    );
    await t.test(
      "fee changes require explicit acceptance while retries retain original snapshot",
      async () => {
        const key = randomUUID();
        const created = await createOrder(guest, key, delivery(), customer);
        await updateRestaurant(30000);
        assert.equal((await readMenu()).restaurant.deliveryFee, 30000);
        await assert.rejects(
          createOrder(guest, randomUUID(), delivery(), customer),
          code("PRICE_CHANGED"),
        );
        const replay = await createOrder(guest, key, delivery(), customer);
        assert.equal(replay.replay, true);
        assert.equal(replay.order.id, created.order.id);
        assert.equal(replay.order.deliveryFee, 20000);
        assert.equal(replay.order.total, 220000);
        await assert.rejects(
          createOrder(guest, key, { ...delivery(), expectedDeliveryFee: 30000 }, customer),
          code("IDEMPOTENCY_CONFLICT"),
        );
        const changed = await createOrder(
          guest,
          randomUUID(),
          { ...delivery(), expectedDeliveryFee: 30000 },
          customer,
        );
        assert.equal(changed.order.total, 230000);
        assert.equal(
          (await createOrder(guest, randomUUID(), pickup(), customer)).order.deliveryFee,
          0,
        );
        await updateRestaurant(20000);
      },
    );
    await t.test(
      "courier state only accepts delivery and notifications commit with transitions",
      async () => {
        for (const body of [dineIn(), pickup(), delivery()]) {
          let order = (await createOrder(guest, randomUUID(), body, customer)).order;
          for (const status of ["preparing", "ready"] as const)
            order = await updateOrder(
              order.id,
              { action: "status", status, expectedVersion: order.version },
              actor,
            );
          if (body.fulfillmentType === "delivery") {
            order = await updateOrder(
              order.id,
              { action: "status", status: "out_for_delivery", expectedVersion: order.version },
              actor,
            );
            const notification = (
              await query(
                "SELECT * FROM customer_notifications WHERE order_id=$1 AND status='out_for_delivery'",
                [order.id],
              )
            ).rows;
            assert.equal(notification.length, 1);
            assert.equal(
              (await getAdminOrders(request("/api/admin/orders?status=out_for_delivery", "GET")))
                .status,
              200,
            );
          } else {
            await assert.rejects(
              updateOrder(
                order.id,
                { action: "status", status: "out_for_delivery", expectedVersion: order.version },
                actor,
              ),
              code("INVALID_TRANSITION"),
            );
          }
          order = await updateOrder(
            order.id,
            { action: "status", status: "delivered", expectedVersion: order.version },
            actor,
          );
          assert.equal(order.status, "delivered");
        }
        let order = (await createOrder(guest, randomUUID(), delivery(), customer)).order;
        for (const status of ["preparing", "ready", "out_for_delivery"] as const)
          order = await updateOrder(
            order.id,
            { action: "status", status, expectedVersion: order.version },
            actor,
          );
        order = await updateOrder(
          order.id,
          { action: "payment", paymentStatus: "paid", expectedVersion: order.version },
          actor,
        );
        await assert.rejects(
          updateOrder(
            order.id,
            {
              action: "status",
              status: "cancelled",
              expectedVersion: order.version,
              reason: "لغو",
            },
            actor,
          ),
          code("INVALID_TRANSITION"),
        );
      },
    );
    await t.test(
      "database constraints reject inconsistent fulfillment and total snapshots",
      async () => {
        const order = (await createOrder(guest, randomUUID(), pickup(), customer)).order;
        for (const sql of [
          "UPDATE orders SET delivery_fee=1 WHERE id=$1",
          "UPDATE orders SET total=subtotal+1 WHERE id=$1",
          "UPDATE orders SET table_id='" + table + "' WHERE id=$1",
          "UPDATE orders SET status='out_for_delivery' WHERE id=$1",
        ])
          await assert.rejects(
            query(sql, [order.id]),
            (error: unknown) => (error as { code: string }).code === "23514",
          );
      },
    );
    await t.test(
      "restaurant fee update requires owner, origin and strict bounded JSON",
      async () => {
        for (const body of [
          { deliveryFee: -1 },
          { deliveryFee: 100000001 },
          { deliveryFee: 1.5 },
          { deliveryFee: "20000" },
          { deliveryFee: 1, name: "bad" },
        ])
          assert.equal(
            (await patchRestaurant(request("/api/admin/restaurant", "PATCH", body))).status,
            400,
          );
        assert.equal(
          (
            await patchRestaurant(
              request("/api/admin/restaurant", "PATCH", { deliveryFee: 0 }, cashierToken),
            )
          ).status,
          403,
        );
        assert.equal(
          (
            await patchRestaurant(
              request(
                "/api/admin/restaurant",
                "PATCH",
                { deliveryFee: 0 },
                ownerToken,
                "https://evil.test",
              ),
            )
          ).status,
          403,
        );
        const result = await patchRestaurant(
          request("/api/admin/restaurant", "PATCH", { deliveryFee: 0 }),
        );
        assert.equal(result.status, 200);
        assert.equal((await result.json()).restaurant.deliveryFee, 0);
        const free = (
          await createOrder(
            guest,
            randomUUID(),
            { ...delivery(), expectedDeliveryFee: 0 },
            customer,
          )
        ).order;
        assert.equal(free.deliveryFee, 0);
        assert.equal(free.total, free.subtotal);
      },
    );
  },
);
