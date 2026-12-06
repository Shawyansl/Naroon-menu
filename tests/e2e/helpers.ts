import { expect, type Page } from "@playwright/test";
import type { MenuResponse, OrderResponse } from "../../src/lib/contracts";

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

export async function placeThreeItemOrder(page: Page) {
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
  await cart.getByRole("button", { name: "انتخاب میز و ثبت سفارش" }).click();
  const checkout = page.getByRole("dialog", { name: "یک قدم تا یک طعم خوب" });
  const table = menu.tables[0];
  expect(table, "Seed must provide at least one active table.").toBeTruthy();
  await expect(checkout.getByRole("button", { name: /^ثبت سفارش/ })).toBeDisabled();
  await checkout.getByRole("combobox").selectOption(table.id);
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
  return { order, chosen, table };
}

export async function loginThroughUI(page: Page, credentials = ownerCredentials()) {
  await page.goto("/admin/login");
  await page.getByLabel("نام کاربری", { exact: true }).fill(credentials.username);
  const password = page.getByLabel("گذرواژه", { exact: true });
  await expect(password).toHaveAttribute("type", "password");
  await password.fill(credentials.password);
  await page.getByRole("button", { name: "ورود به پنل", exact: true }).click();
  await expect(page).toHaveURL("/admin");
  await expect(password).toHaveCount(0);
}
