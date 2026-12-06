import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import type { APIRequestContext, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import type {
  AdminMenuResponse,
  AdminOrderResponse,
  ImageUploadResponse,
  MenuItemResponse,
  StaffUserResponse,
  TableResponse,
} from "../../src/lib/contracts";
import {
  assertNoHorizontalOverflow,
  e2eOrigin,
  loginThroughUI,
  ownerCredentials,
  placeThreeItemOrder,
} from "./helpers";

let ownerApi: APIRequestContext;
let cashierId: string;
let restoreDeliveryFee: number | undefined;
const cleanupItems: string[] = [];
const cleanupTables: string[] = [];
const cashier = {
  username: `e2e_${randomBytes(6).toString("hex")}`,
  password: `Aa1!${randomBytes(16).toString("hex")}`,
};

test.beforeAll(async ({ playwright }) => {
  ownerApi = await playwright.request.newContext({
    baseURL: e2eOrigin(),
    extraHTTPHeaders: { Origin: e2eOrigin() },
  });
  const login = await ownerApi.post("/api/auth/login", { data: ownerCredentials() });
  expect(login.status(), "Owner fixture authentication must succeed.").toBe(200);
  const response = await ownerApi.post("/api/admin/users", {
    data: { ...cashier, displayName: "حسابدار آزمون مرورگر", role: "cashier" },
  });
  expect(response.status()).toBe(201);
  cashierId = ((await response.json()) as StaffUserResponse).user.id;
});

test.afterAll(async () => {
  if (ownerApi) {
    if (restoreDeliveryFee !== undefined)
      await ownerApi.patch("/api/admin/restaurant", { data: { deliveryFee: restoreDeliveryFee } });
    for (const id of cleanupItems)
      await ownerApi.patch(`/api/admin/menu/items/${id}`, { data: { isActive: false } });
    for (const id of cleanupTables)
      await ownerApi.patch(`/api/admin/tables/${id}`, { data: { isActive: false } });
    if (cashierId)
      await ownerApi.patch(`/api/admin/users/${cashierId}`, { data: { isActive: false } });
    await ownerApi.dispose();
  }
});

async function applyOrderAction(page: Page, action: string) {
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: action, exact: true }).click();
  const response = page.waitForResponse(
    (response) =>
      response.request().method() === "PATCH" && /\/api\/admin\/orders\//.test(response.url()),
  );
  await dialog.getByRole("button", { name: "تأیید و ذخیره", exact: true }).click();
  const changed = await response;
  expect(changed.status()).toBe(200);
  return ((await changed.json()) as AdminOrderResponse).order;
}

test("cashier signs in, accepts a real order, prepares, delivers and records payment independently", async ({
  page,
}, testInfo) => {
  const { order, phone } = await placeThreeItemOrder(page);
  expect(order.fulfillmentType).toBe("dine_in");
  expect(order.deliveryFee).toBe(0);
  expect(order.customerPhone).toBe(phone);
  await loginThroughUI(page, cashier);
  await expect(page.getByRole("heading", { name: "سفارش‌ها", exact: true })).toBeVisible();
  await page
    .getByRole("searchbox", { name: "جست‌وجوی سفارش، میز یا موبایل" })
    .fill(order.orderNumber);
  if (testInfo.project.name === "mobile360") {
    const card = page.locator(".mobile-order-card").filter({ hasText: order.orderNumber });
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "مشاهدهٔ سفارش" }).click();
  } else {
    await page.getByRole("button", { name: `#${order.orderNumber}`, exact: true }).click();
  }
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("dialog")).toContainText(`0${phone.slice(3)}`);
  const preparing = await applyOrderAction(page, "تأیید و شروع آماده‌سازی");
  expect(preparing.status).toBe("preparing");
  expect(preparing.paymentStatus).toBe("unpaid");
  const ready = await applyOrderAction(page, "آماده شد");
  expect(ready.status).toBe("ready");
  expect(ready.paymentStatus).toBe("unpaid");
  const delivered = await applyOrderAction(page, "تحویل شد");
  expect(delivered.status).toBe("delivered");
  expect(delivered.paymentStatus).toBe("unpaid");
  const paid = await applyOrderAction(page, "ثبت پرداخت حضوری");
  expect(paid.status).toBe("delivered");
  expect(paid.paymentStatus).toBe("paid");
  await expect(page.getByRole("dialog").getByText("پرداخت‌شده", { exact: true })).toBeVisible();
  await assertNoHorizontalOverflow(page);
  await testInfo.attach("cashier-completed-order", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });
  await page.keyboard.press("Escape");
  await page.goto(`/orders/${order.id}`);
  await expect(page.locator(".receipt-paper")).toContainText("پرداخت‌شده");
  await expect(page.locator(".receipt-paper .receipt-status")).toContainText("تحویل‌شده");
});

test("cashier cannot open owner-only pages or use their APIs", async ({ page }) => {
  await loginThroughUI(page, cashier);
  const forbiddenUpload = await page.request.post("/api/admin/uploads", {
    headers: { Origin: e2eOrigin() },
    multipart: { file: { name: "fake.png", mimeType: "image/png", buffer: Buffer.from("denied") } },
  });
  expect(forbiddenUpload.status()).toBe(403);
  expect((await forbiddenUpload.json()).error.code).toBe("FORBIDDEN");
  for (const endpoint of ["/api/admin/menu", "/api/admin/users"]) {
    const response = await page.request.get(endpoint);
    expect(response.status()).toBe(403);
    expect((await response.json()).error.code).toBe("FORBIDDEN");
  }
  for (const path of ["/admin/menu", "/admin/team", "/admin/qr"]) {
    await page.goto(path);
    await expect(page.locator('.error-notice[role="alert"]')).toContainText(
      "فقط برای مدیر رستوران",
    );
    await expect(page.getByRole("link", { name: "منو و میزها", exact: true })).toHaveCount(0);
    await assertNoHorizontalOverflow(page);
  }
});

test("owner manages menu and active tables and downloads the common QR", async ({
  page,
}, testInfo) => {
  await loginThroughUI(page);
  await page.goto("/admin/menu");
  await expect(page.getByRole("heading", { name: "منو و میزها", exact: true })).toBeVisible();
  const menu = (await (await ownerApi.get("/api/admin/menu")).json()) as AdminMenuResponse;
  const foodName = `غذای آزمون ${randomBytes(4).toString("hex")}`;
  await page.getByRole("button", { name: "افزودن غذا", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "افزودن غذا", exact: true });
  await editor.getByLabel("نام غذا", { exact: true }).fill(foodName);
  await editor
    .getByLabel("توضیحات غذا", { exact: true })
    .fill("غذای ساخته‌شده با جریان واقعی پنل مدیریت در آزمون مرورگر");
  await editor
    .getByLabel("دسته‌بندی", { exact: true })
    .selectOption(menu.categories.find((category) => category.isActive)!.id);
  await editor.getByLabel("قیمت (تومان)", { exact: true }).fill("123000");
  await expect(editor.getByLabel("آدرس تصویر", { exact: true })).toHaveCount(0);
  const photo = await sharp({
    create: { width: 96, height: 64, channels: 3, background: "#bc5b3b" },
  })
    .png()
    .toBuffer();
  const uploadResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/admin/uploads") && response.request().method() === "POST",
  );
  await editor
    .locator('input[type="file"]')
    .setInputFiles({ name: "pizza-from-phone.png", mimeType: "image/png", buffer: photo });
  const uploaded = await uploadResponse;
  expect(uploaded.status()).toBe(201);
  const image = (await uploaded.json()) as ImageUploadResponse;
  expect(image.imageUrl).toMatch(/^\/api\/images\/[a-f0-9-]+$/);
  const imageDownload = await page.request.get(image.imageUrl);
  expect(imageDownload.status()).toBe(200);
  expect(imageDownload.headers()["content-type"]).toContain("image/webp");
  expect(imageDownload.headers()["x-content-type-options"]).toBe("nosniff");
  expect((await sharp(await imageDownload.body()).metadata()).format).toBe("webp");
  await expect(editor.locator('input[name="imageUrl"]')).toHaveValue(image.imageUrl);
  await assertNoHorizontalOverflow(page);
  await page.screenshot({
    path: `output/playwright/upload-editor-${testInfo.project.name}.png`,
    fullPage: true,
  });
  const save = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" && response.url().endsWith("/api/admin/menu/items"),
  );
  await editor.getByRole("button", { name: "ذخیرهٔ تغییرات", exact: true }).click();
  const saved = await save;
  expect(saved.status()).toBe(201);
  const { item } = (await saved.json()) as MenuItemResponse;
  cleanupItems.push(item.id);
  expect(item.price).toBe(123000);
  expect(item.imageUrl).toBe(image.imageUrl);
  const persisted = await ownerApi.get("/api/admin/menu");
  expect(
    ((await persisted.json()) as AdminMenuResponse).items.find((value) => value.id === item.id)
      ?.imageUrl,
  ).toBe(image.imageUrl);
  await expect(editor).not.toBeVisible();
  await page.getByRole("searchbox", { name: "جست‌وجوی غذا" }).fill(foodName);
  await expect(page.getByRole("heading", { name: foodName, exact: true })).toBeVisible();
  const stock = page.waitForResponse(
    (response) =>
      response.request().method() === "PATCH" &&
      response.url().endsWith(`/api/admin/menu/items/${item.id}`),
  );
  await page.getByRole("button", { name: `تغییر موجودی ${foodName}`, exact: true }).click();
  const changedStock = await stock;
  expect(changedStock.status()).toBe(200);
  expect(((await changedStock.json()) as MenuItemResponse).item.isAvailable).toBe(false);
  await expect(
    page.getByRole("button", { name: `تغییر موجودی ${foodName}`, exact: true }),
  ).toHaveText("ناموجود");
  await assertNoHorizontalOverflow(page);

  await page.getByRole("button", { name: "میزها", exact: true }).click();
  await page.getByRole("button", { name: "افزودن میز", exact: true }).click();
  const tableEditor = page.getByRole("dialog", { name: "افزودن میز", exact: true });
  const tableName = `میز آزمون ${randomBytes(4).toString("hex")}`;
  await tableEditor.getByLabel("نام میز", { exact: true }).fill(tableName);
  const saveTable = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" && response.url().endsWith("/api/admin/tables"),
  );
  await tableEditor.getByRole("button", { name: "ذخیرهٔ تغییرات", exact: true }).click();
  const savedTable = await saveTable;
  expect(savedTable.status()).toBe(201);
  const { table } = (await savedTable.json()) as TableResponse;
  cleanupTables.push(table.id);
  await expect(page.getByRole("heading", { name: tableName, exact: true })).toBeVisible();
  const publicMenu = await (await page.request.get("/api/menu")).json();
  expect(publicMenu.tables.some((entry: { id: string }) => entry.id === table.id)).toBe(true);
  expect(publicMenu.items.find((entry: { id: string }) => entry.id === item.id).isAvailable).toBe(
    false,
  );

  restoreDeliveryFee = menu.restaurant.deliveryFee;
  await page
    .getByLabel("هزینهٔ پیک (تومان)", { exact: true })
    .fill(String(restoreDeliveryFee + 1000));
  const feeSaved = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/admin/restaurant") && response.request().method() === "PATCH",
  );
  await page.getByRole("button", { name: "ذخیرهٔ هزینه", exact: true }).click();
  expect((await feeSaved).status()).toBe(200);
  expect((await (await page.request.get("/api/menu")).json()).restaurant.deliveryFee).toBe(
    restoreDeliveryFee + 1000,
  );
  await ownerApi.patch("/api/admin/restaurant", { data: { deliveryFee: restoreDeliveryFee } });
  restoreDeliveryFee = undefined;

  await page.goto("/admin/qr");
  await expect(page.getByRole("heading", { name: "کد QR منو", exact: true })).toBeVisible();
  await expect(page.getByRole("img", { name: "کد QR مشترک منوی رستوران نارون" })).toHaveAttribute(
    "src",
    /^data:image\/png;base64,/,
  );
  await expect(page.getByRole("link", { name: "باز کردن مقصد QR" })).toHaveAttribute(
    "href",
    `${e2eOrigin()}/`,
  );
  const svgDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "دریافت SVG برای چاپ" }).click();
  const svg = await svgDownload;
  expect(svg.suggestedFilename()).toBe("narvan-menu-qr.svg");
  expect(await readFile((await svg.path())!, "utf8")).toContain("<svg");
  const pngDownload = page.waitForEvent("download");
  await page.getByRole("link", { name: "دریافت PNG" }).click();
  const png = await pngDownload;
  expect(png.suggestedFilename()).toBe("narvan-menu-qr.png");
  expect((await readFile((await png.path())!)).subarray(0, 8).toString("hex")).toBe(
    "89504e470d0a1a0a",
  );
  await assertNoHorizontalOverflow(page);
  await testInfo.attach("common-menu-qr", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });
});

test("owner sees clear upload errors for oversized and disguised active files", async ({
  page,
}) => {
  await loginThroughUI(page);
  await page.goto("/admin/menu");
  await page.getByRole("button", { name: "افزودن غذا", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "افزودن غذا", exact: true });
  const file = editor.locator('input[type="file"]');
  let attempted = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/admin/uploads") && request.method() === "POST") attempted++;
  });
  await file.setInputFiles({
    name: "too-large.png",
    mimeType: "image/png",
    buffer: Buffer.alloc(8 * 1024 * 1024 + 1),
  });
  await expect(editor.getByRole("alert")).toContainText("۸ مگابایت");
  expect(attempted).toBe(0);
  const rejected = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/admin/uploads") && response.request().method() === "POST",
  );
  await file.setInputFiles({
    name: "looks-like-pizza.png",
    mimeType: "image/png",
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
  });
  const response = await rejected;
  expect(response.status()).toBe(400);
  expect((await response.json()).error.code).toBe("VALIDATION_ERROR");
  await expect(editor.getByRole("alert")).toContainText("عکس");
  await expect(editor.locator('input[name="imageUrl"]')).toHaveValue("");
  await expect(editor.getByRole("button", { name: "ذخیرهٔ تغییرات", exact: true })).toBeDisabled();
  await assertNoHorizontalOverflow(page);
});
