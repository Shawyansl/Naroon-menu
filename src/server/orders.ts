import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import {
  ORDER_TRANSITIONS,
  type AdminOrder,
  type AdminOrdersResponse,
  type CreateOrderRequest,
  type OrderReceipt,
  type OrderStatus,
  type StaffUser,
  type UpdateOrderRequest,
} from "../lib/contracts";
import { transaction } from "./db";
import { ApiError, invalid, missing } from "./errors";
import { parse, uuidSchema } from "./validation";

const iso = (value: unknown) => new Date(value as string | Date).toISOString();
export function orderBodyHash(body: CreateOrderRequest): string {
  // Normalize field order and line order while retaining every semantic input.
  const normalized = {
    tableId: body.tableId,
    note: body.note || "",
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
    tableId: row.table_id,
    tableName: row.table_name,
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
): Promise<{ order: OrderReceipt; replay: boolean }> {
  const bodyHash = orderBodyHash(body);
  return transaction(async (client) => {
    // Serializes identical keys before checking, including across workers/processes.
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
      `order:${guest}:${key}`,
    ]);
    const prior = await client.query(
      "SELECT body_hash,order_id FROM order_idempotency WHERE guest_id=$1 AND key=$2",
      [guest, key],
    );
    if (prior.rows[0]) {
      if (prior.rows[0].body_hash !== bodyHash)
        throw new ApiError(
          409,
          "IDEMPOTENCY_CONFLICT",
          "این کلید ثبت قبلاً برای سفارش دیگری استفاده شده است.",
        );
      return { order: receipt(await readOrder(client, prior.rows[0].order_id)), replay: true };
    }
    const table = (
      await client.query("SELECT * FROM restaurant_tables WHERE id=$1 FOR SHARE", [body.tableId])
    ).rows[0];
    if (!table?.is_active)
      throw new ApiError(409, "TABLE_UNAVAILABLE", "میز انتخاب‌شده در دسترس نیست.");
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
    let total = 0;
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
      total += lineTotal;
      return { ...input, name: item.name, unitPrice: item.price, lineTotal };
    });
    if (!Number.isSafeInteger(total) || total < 1 || total > 60_000_000_000) throw invalid();
    const id = randomUUID();
    await client.query(
      `INSERT INTO orders(id,guest_id,table_id,table_name,subtotal,total,note) VALUES($1,$2,$3,$4,$5,$5,$6)`,
      [id, guest, table.id, table.name, total, body.note || ""],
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
export async function guestReceipt(guest: string, id: string): Promise<OrderReceipt> {
  return transaction(async (client) => {
    await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const found = await client.query("SELECT id FROM orders WHERE id=$1 AND guest_id=$2", [
      id,
      guest,
    ]);
    if (!found.rows[0]) throw missing();
    return receipt(await readOrder(client, id));
  });
}
export function assertOrderChange(
  current: { status: OrderStatus; paymentStatus: string; version: number },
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
      { status: current.status, paymentStatus: current.payment_status, version: current.version },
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
}): Promise<AdminOrdersResponse> {
  const values: unknown[] = [];
  const conditions: string[] = [];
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
