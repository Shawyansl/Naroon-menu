import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import {
  ORDER_TRANSITIONS,
  ORDER_STATUS_LABELS,
  FULFILLMENT_LABELS,
  type AdminOrder,
  type AdminOrdersResponse,
  type CreateOrderRequest,
  type FulfillmentType,
  type OrderReceipt,
  type OrderStatus,
  type StaffUser,
  type UpdateOrderRequest,
} from "../lib/contracts";
import { transaction } from "./db";
import { ApiError, invalid, missing } from "./errors";
import { createOrderSchema, parse, uuidSchema } from "./validation";

const iso = (value: unknown) => new Date(value as string | Date).toISOString();
export function orderBodyHash(body: CreateOrderRequest): string {
  // Normalize field order and line order while retaining every semantic input.
  const normalized = {
    // Keep dine-in hashes compatible with persisted keys from before fulfillment modes.
    ...((body.fulfillmentType || "dine_in") === "dine_in"
      ? { tableId: body.tableId }
      : {
          fulfillmentType: body.fulfillmentType,
          deliveryAddress: body.deliveryAddress?.trim() || null,
          expectedDeliveryFee: body.expectedDeliveryFee ?? null,
        }),
    note: body.note?.trim() || "",
    items: [...body.items]
      .sort((a, b) => a.itemId.localeCompare(b.itemId))
      .map((item) => ({
        itemId: item.itemId,
        quantity: item.quantity,
        expectedUnitPrice: item.expectedUnitPrice,
      })),
  };
  return createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
}
async function readOrder(
  client: Pick<PoolClient, "query">,
  id: string,
  withHistory = false,
): Promise<AdminOrder> {
  const result = await client.query("SELECT * FROM orders WHERE id=$1", [id]);
  const row = result.rows[0];
  if (!row) throw missing();
  const lines = await client.query(
    "SELECT * FROM order_lines WHERE order_id=$1 ORDER BY position",
    [id],
  );
  const history = withHistory
    ? (
        await client.query("SELECT * FROM order_events WHERE order_id=$1 ORDER BY created_at,id", [
          id,
        ])
      ).rows
    : [];
  return {
    id: row.id,
    orderNumber: String(row.order_number).padStart(4, "0"),
    fulfillmentType: row.fulfillment_type,
    tableId: row.table_id,
    tableName: row.table_name,
    deliveryAddress: row.delivery_address,
    customerPhone: row.customer_phone,
    deliveryFee: Number(row.delivery_fee),
    status: row.status,
    paymentStatus: row.payment_status,
    note: row.note,
    statusReason: row.status_reason,
    subtotal: Number(row.subtotal),
    total: Number(row.total),
    version: row.version,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    paidAt: row.paid_at ? iso(row.paid_at) : null,
    items: lines.rows.map((line) => ({
      itemId: line.item_id,
      name: line.name,
      unitPrice: line.unit_price,
      quantity: line.quantity,
      lineTotal: Number(line.line_total),
    })),
    history: history.map((event) => ({
      id: event.id,
      actorName: event.actor_name,
      type: event.type,
      status: event.status,
      paymentStatus: event.payment_status,
      reason: event.reason,
      createdAt: iso(event.created_at),
    })),
  };
}
function receipt(order: AdminOrder): OrderReceipt {
  const { history, ...publicOrder } = order;
  void history;
  return publicOrder;
}
export async function createOrder(
  guest: string,
  key: string,
  body: CreateOrderRequest,
  customerId?: string,
): Promise<{ order: OrderReceipt; replay: boolean }> {
  body = parse(createOrderSchema, body);
  const fulfillmentType = body.fulfillmentType || "dine_in";
  const bodyHash = orderBodyHash(body);
  return transaction(async (client) => {
    // Serializes identical keys before checking, including across workers/processes.
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
      `order:${guest}:${key}`,
    ]);
    const prior = await client.query(
      "SELECT i.body_hash,i.order_id,o.customer_id FROM order_idempotency i JOIN orders o ON o.id=i.order_id WHERE i.guest_id=$1 AND i.key=$2",
      [guest, key],
    );
    if (prior.rows[0]) {
      if (prior.rows[0].customer_id && prior.rows[0].customer_id !== customerId) throw missing();
      if (prior.rows[0].body_hash !== bodyHash)
        throw new ApiError(
          409,
          "IDEMPOTENCY_CONFLICT",
          "این کلید ثبت قبلاً برای سفارش دیگری استفاده شده است.",
        );
      return { order: receipt(await readOrder(client, prior.rows[0].order_id)), replay: true };
    }
    const table =
      fulfillmentType === "dine_in"
        ? (
            await client.query("SELECT * FROM restaurant_tables WHERE id=$1 FOR SHARE", [
              body.tableId,
            ])
          ).rows[0]
        : null;
    if (fulfillmentType === "dine_in" && !table?.is_active)
      throw new ApiError(409, "TABLE_UNAVAILABLE", "میز انتخاب‌شده در دسترس نیست.");
    const restaurant =
      fulfillmentType === "delivery"
        ? (await client.query("SELECT delivery_fee FROM restaurant WHERE singleton FOR SHARE"))
            .rows[0]
        : null;
    if (fulfillmentType === "delivery" && !restaurant)
      throw new Error("Restaurant has not been seeded");
    const deliveryFee = fulfillmentType === "delivery" ? restaurant.delivery_fee : 0;
    if (fulfillmentType === "delivery" && deliveryFee !== body.expectedDeliveryFee)
      throw new ApiError(
        409,
        "PRICE_CHANGED",
        "هزینهٔ پیک تغییر کرده است. مبلغ جدید را بررسی کنید.",
      );
    const customer = customerId
      ? (await client.query("SELECT phone FROM customers WHERE id=$1 FOR SHARE", [customerId]))
          .rows[0]
      : null;
    if (customerId && !customer) throw missing();
    const ids = body.items.map((item) => item.itemId).sort();
    // Lock categories before items consistently so owner edits cannot invalidate a checked menu snapshot.
    const categoryIds = (
      await client.query("SELECT DISTINCT category_id FROM menu_items WHERE id=ANY($1::uuid[])", [
        ids,
      ])
    ).rows.map((row) => row.category_id);
    const categories = (
      await client.query(
        "SELECT * FROM categories WHERE id=ANY($1::uuid[]) ORDER BY id FOR SHARE",
        [categoryIds],
      )
    ).rows;
    const activeCategories = new Set(
      categories.filter((row) => row.is_active).map((row) => row.id),
    );
    const items = (
      await client.query(
        "SELECT * FROM menu_items WHERE id=ANY($1::uuid[]) ORDER BY id FOR SHARE",
        [ids],
      )
    ).rows;
    const menu = new Map(items.map((item) => [item.id, item]));
    let subtotal = 0;
    const lines = body.items.map((input) => {
      const item = menu.get(input.itemId);
      if (!item?.is_active || !item.is_available || !activeCategories.has(item.category_id)) {
        throw new ApiError(
          409,
          "ITEM_UNAVAILABLE",
          "یکی از غذاهای انتخاب‌شده دیگر موجود نیست. لطفاً منو را تازه کنید.",
        );
      }
      if (item.price !== input.expectedUnitPrice)
        throw new ApiError(
          409,
          "PRICE_CHANGED",
          "قیمت یکی از اقلام تغییر کرده است. مبلغ جدید را بررسی کنید.",
        );
      const lineTotal = item.price * input.quantity;
      subtotal += lineTotal;
      return { ...input, name: item.name, unitPrice: item.price, lineTotal };
    });
    if (!Number.isSafeInteger(subtotal) || subtotal < 1 || subtotal > 60_000_000_000)
      throw invalid();
    const total = subtotal + deliveryFee;
    const id = randomUUID();
    await client.query(
      `INSERT INTO orders(id,guest_id,table_id,table_name,subtotal,total,note,customer_id,fulfillment_type,delivery_address,delivery_fee,customer_phone)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        id,
        guest,
        table?.id || null,
        table?.name || FULFILLMENT_LABELS[fulfillmentType],
        subtotal,
        total,
        body.note || "",
        customerId || null,
        fulfillmentType,
        body.deliveryAddress || null,
        deliveryFee,
        customer?.phone || null,
      ],
    );
    for (const [position, line] of lines.entries()) {
      await client.query(
        "INSERT INTO order_lines(order_id,item_id,name,unit_price,quantity,line_total,position) VALUES($1,$2,$3,$4,$5,$6,$7)",
        [id, line.itemId, line.name, line.unitPrice, line.quantity, line.lineTotal, position],
      );
    }
    await client.query(
      "INSERT INTO order_idempotency(guest_id,key,body_hash,order_id) VALUES($1,$2,$3,$4)",
      [guest, key, bodyHash, id],
    );
    await client.query(
      `INSERT INTO order_events(id,order_id,actor_name,type,status,payment_status)
      VALUES($1,$2,'مشتری','created','pending','unpaid')`,
      [randomUUID(), id],
    );
    return { order: receipt(await readOrder(client, id)), replay: false };
  });
}
export async function guestReceipt(
  guest: string | null,
  id: string,
  customerId?: string | null,
): Promise<OrderReceipt> {
  return transaction(async (client) => {
    await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const found = await client.query(
      "SELECT id FROM orders WHERE id=$1 AND ((customer_id IS NOT NULL AND customer_id=$3) OR (customer_id IS NULL AND guest_id=$2))",
      [id, guest, customerId || null],
    );
    if (!found.rows[0]) throw missing();
    return receipt(await readOrder(client, id));
  });
}
export function assertOrderChange(
  current: {
    status: OrderStatus;
    paymentStatus: string;
    version: number;
    fulfillmentType?: FulfillmentType;
  },
  input: UpdateOrderRequest,
): boolean {
  if (current.version !== input.expectedVersion)
    throw new ApiError(
      409,
      "VERSION_CONFLICT",
      "سفارش توسط همکار دیگری تغییر کرده است؛ فهرست را تازه کنید.",
    );
  if (input.action === "payment") {
    if (["rejected", "cancelled"].includes(current.status))
      throw new ApiError(409, "INVALID_TRANSITION", "سفارش رد یا لغوشده قابل پرداخت نیست.");
    return current.paymentStatus !== "paid";
  }
  if (["cancelled", "rejected"].includes(input.status) && !input.reason?.trim())
    throw invalid("برای لغو یا رد سفارش، دلیل بنویسید.");
  if (input.status === current.status) return false;
  if (
    !ORDER_TRANSITIONS[current.status].includes(input.status) ||
    (input.status === "out_for_delivery" && current.fulfillmentType !== "delivery") ||
    (current.paymentStatus === "paid" && ["cancelled", "rejected"].includes(input.status))
  ) {
    throw new ApiError(409, "INVALID_TRANSITION", "این تغییر وضعیت برای سفارش مجاز نیست.");
  }
  return true;
}
export async function updateOrder(
  id: string,
  input: UpdateOrderRequest,
  actor: StaffUser,
): Promise<AdminOrder> {
  return transaction(async (client) => {
    const current = (await client.query("SELECT * FROM orders WHERE id=$1 FOR UPDATE", [id]))
      .rows[0];
    if (!current) throw missing();
    const change = assertOrderChange(
      {
        status: current.status,
        paymentStatus: current.payment_status,
        version: current.version,
        fulfillmentType: current.fulfillment_type,
      },
      input,
    );
    if (change) {
      if (input.action === "status") {
        await client.query(
          "UPDATE orders SET status=$2,status_reason=$3,version=version+1,updated_at=clock_timestamp() WHERE id=$1 AND version=$4",
          [id, input.status, input.reason || null, input.expectedVersion],
        );
      } else {
        await client.query(
          "UPDATE orders SET payment_status='paid',paid_at=clock_timestamp(),updated_at=clock_timestamp(),version=version+1 WHERE id=$1 AND version=$2",
          [id, input.expectedVersion],
        );
      }
      if (input.action === "status" && current.customer_id) {
        await client.query(
          `INSERT INTO customer_notifications(id,customer_id,order_id,status,message,reason)
          VALUES($1,$2,$3,$4,$5,$6)`,
          [
            randomUUID(),
            current.customer_id,
            id,
            input.status,
            `سفارش ${String(current.order_number).padStart(4, "0")} ${ORDER_STATUS_LABELS[input.status]} است.`,
            input.reason || null,
          ],
        );
      }
      await client.query(
        `INSERT INTO order_events(id,order_id,actor_id,actor_name,type,status,payment_status,reason)
        SELECT $1,id,$3,$4,$5,status,payment_status,$6 FROM orders WHERE id=$2`,
        [
          randomUUID(),
          id,
          actor.id,
          actor.displayName,
          input.action === "status" ? "status_changed" : "payment_recorded",
          input.action === "status" ? input.reason || null : null,
        ],
      );
    }
    return readOrder(client, id, true);
  });
}
export async function listOrders(options: {
  status?: OrderStatus;
  limit: number;
  cursor?: string;
  customerId?: string;
}): Promise<AdminOrdersResponse> {
  const values: unknown[] = [];
  const conditions: string[] = [];
  if (options.customerId) {
    values.push(options.customerId);
    conditions.push(`customer_id=$${values.length}`);
  }
  if (options.status) {
    values.push(options.status);
    conditions.push(`status=$${values.length}`);
  }
  if (options.cursor) {
    let cursor: { createdAt: string; id: string };
    try {
      if (options.cursor.length > 300 || !/^[A-Za-z0-9_-]+$/.test(options.cursor)) throw invalid();
      cursor = JSON.parse(Buffer.from(options.cursor, "base64url").toString("utf8"));
      parse(uuidSchema, cursor.id);
      if (
        typeof cursor.createdAt !== "string" ||
        cursor.createdAt.length > 50 ||
        !Number.isFinite(Date.parse(cursor.createdAt))
      )
        throw invalid();
    } catch {
      throw invalid("نشانی صفحه معتبر نیست.");
    }
    values.push(cursor.createdAt, cursor.id);
    conditions.push(`(created_at,id)<($${values.length - 1}::timestamptz,$${values.length}::uuid)`);
  }
  values.push(options.limit + 1);
  return transaction(async (client) => {
    await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const rows = (
      await client.query(
        `SELECT id,created_at::text AS cursor_created_at FROM orders
      ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""} ORDER BY created_at DESC,id DESC LIMIT $${values.length}`,
        values,
      )
    ).rows;
    const selected = rows.slice(0, options.limit);
    const orders: AdminOrder[] = [];
    for (const row of selected) orders.push(await readOrder(client, row.id, true));
    const last = selected.at(-1);
    const nextCursor =
      rows.length > options.limit && last
        ? Buffer.from(JSON.stringify({ createdAt: last.cursor_created_at, id: last.id })).toString(
            "base64url",
          )
        : null;
    return { orders, nextCursor };
  });
}

export async function listCustomerOrders(
  customerId: string,
  options: { limit: number; cursor?: string },
) {
  const result = await listOrders({ ...options, customerId });
  return { orders: result.orders.map(receipt), nextCursor: result.nextCursor };
}
