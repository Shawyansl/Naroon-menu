import { randomUUID } from "node:crypto";
import type {
  AdminCategory,
  AdminMenuItem,
  AdminTable,
  AdminMenuResponse,
  MenuResponse,
  RestaurantInfo,
} from "../lib/contracts";
import { query, transaction } from "./db";
import { conflict, missing } from "./errors";

export function categoryDto(row: Record<string, unknown>): AdminCategory {
  return {
    id: String(row.id),
    name: String(row.name),
    description: String(row.description),
    sortOrder: Number(row.sort_order),
    isActive: Boolean(row.is_active),
  };
}
export function itemDto(row: Record<string, unknown>): AdminMenuItem {
  return {
    id: String(row.id),
    categoryId: String(row.category_id),
    name: String(row.name),
    description: String(row.description),
    price: Number(row.price),
    imageUrl: String(row.image_url),
    isAvailable: Boolean(row.is_available),
    isActive: Boolean(row.is_active),
    tags: row.tags as string[],
    sortOrder: Number(row.sort_order),
  };
}
export function tableDto(row: Record<string, unknown>): AdminTable {
  return {
    id: String(row.id),
    name: String(row.name),
    sortOrder: Number(row.sort_order),
    isActive: Boolean(row.is_active),
  };
}
export function restaurantDto(row: Record<string, unknown>): RestaurantInfo {
  return {
    name: String(row.name),
    description: String(row.description),
    address: String(row.address),
    phone: String(row.phone),
    currency: "TOMAN",
    deliveryFee: Number(row.delivery_fee),
  };
}
export async function updateRestaurant(deliveryFee: number): Promise<RestaurantInfo> {
  const result = await query("UPDATE restaurant SET delivery_fee=$1 WHERE singleton RETURNING *", [
    deliveryFee,
  ]);
  if (!result.rows[0]) throw missing();
  return restaurantDto(result.rows[0]);
}
export async function readMenu(admin: true): Promise<AdminMenuResponse>;
export async function readMenu(admin?: false): Promise<MenuResponse>;
export async function readMenu(admin = false): Promise<AdminMenuResponse | MenuResponse> {
  // One snapshot prevents inconsistent category/item views during concurrent edits.
  return transaction(async (client) => {
    await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const restaurantResult = await client.query(
      "SELECT name,description,address,phone,currency,delivery_fee FROM restaurant WHERE singleton",
    );
    if (!restaurantResult.rows[0]) throw new Error("Restaurant has not been seeded");
    const restaurant = restaurantDto(restaurantResult.rows[0]);
    const categories = (
      await client.query(
        `SELECT * FROM categories ${admin ? "" : "WHERE is_active"} ORDER BY sort_order,id`,
      )
    ).rows.map(categoryDto);
    const items = (
      await client.query(`SELECT i.* FROM menu_items i JOIN categories c ON c.id=i.category_id
      ${admin ? "" : "WHERE i.is_active AND c.is_active"} ORDER BY i.sort_order,i.id`)
    ).rows.map(itemDto);
    const tables = (
      await client.query(
        `SELECT * FROM restaurant_tables ${admin ? "" : "WHERE is_active"} ORDER BY sort_order,id`,
      )
    ).rows.map(tableDto);
    if (admin) return { restaurant, categories, items, tables };
    return {
      restaurant,
      categories: categories.map((category) => ({
        id: category.id,
        name: category.name,
        description: category.description,
        sortOrder: category.sortOrder,
      })),
      items: items.map((item) => ({
        id: item.id,
        categoryId: item.categoryId,
        name: item.name,
        description: item.description,
        price: item.price,
        imageUrl: item.imageUrl,
        isAvailable: item.isAvailable,
        tags: item.tags,
        sortOrder: item.sortOrder,
      })),
      tables: tables.map((table) => ({
        id: table.id,
        name: table.name,
        sortOrder: table.sortOrder,
      })),
    };
  });
}
const entities = {
  category: {
    table: "categories",
    columns: {
      name: "name",
      description: "description",
      sortOrder: "sort_order",
      isActive: "is_active",
    },
    max: 50,
    dto: categoryDto,
  },
  item: {
    table: "menu_items",
    columns: {
      categoryId: "category_id",
      name: "name",
      description: "description",
      price: "price",
      imageUrl: "image_url",
      isAvailable: "is_available",
      isActive: "is_active",
      tags: "tags",
      sortOrder: "sort_order",
    },
    max: 500,
    dto: itemDto,
  },
  table: {
    table: "restaurant_tables",
    columns: { name: "name", sortOrder: "sort_order", isActive: "is_active" },
    max: 100,
    dto: tableDto,
  },
} as const;
export type MenuEntity = keyof typeof entities;
export async function createMenuRecord(kind: MenuEntity, input: object) {
  const entity = entities[kind];
  const entries = Object.entries(input).filter(([, value]) => value !== undefined);
  const columns = entity.columns as Record<string, string>;
  return transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`menu-capacity:${kind}`]);
    const count = await client.query(`SELECT count(*)::integer AS n FROM ${entity.table}`);
    if (count.rows[0].n >= entity.max) throw conflict("تعداد رکوردها به سقف مجاز رسیده است.");
    const values: unknown[] = [randomUUID(), ...entries.map(([, value]) => value)];
    const result = await client.query(
      `INSERT INTO ${entity.table}(id,${entries.map(([key]) => columns[key]).join(",")})
      VALUES(${values.map((_, index) => `$${index + 1}`).join(",")}) RETURNING *`,
      values,
    );
    return entity.dto(result.rows[0]);
  });
}
export async function updateMenuRecord(kind: MenuEntity, id: string, input: object) {
  const entity = entities[kind];
  const columns = entity.columns as Record<string, string>;
  const entries = Object.entries(input).filter(([, value]) => value !== undefined);
  const result = await query(
    `UPDATE ${entity.table} SET ${entries.map(([key], index) => `${columns[key]}=$${index + 2}`).join(",")}
    WHERE id=$1 RETURNING *`,
    [id, ...entries.map(([, value]) => value)],
  );
  if (!result.rows[0]) throw missing();
  return entity.dto(result.rows[0]);
}
