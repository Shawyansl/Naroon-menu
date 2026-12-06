import { expect, test } from "./fixtures";
import {
  assertNoHorizontalOverflow,
  authenticateCustomer,
  e2eOrigin,
  openMenu,
  placeThreeItemOrder,
} from "./helpers";

test("customer places three items, selects a table and retains the receipt after reload", async ({
  page,
  browser,
}, testInfo) => {
  const { order, chosen, table } = await placeThreeItemOrder(page);
  const receipt = page.locator(".receipt-paper");
  await expect(receipt).toContainText(order.orderNumber);
  await expect(receipt).toContainText(table.name);
  await expect(receipt).toContainText("پرداخت‌نشده");
  for (const item of chosen) await expect(receipt).toContainText(item!.name);
  await assertNoHorizontalOverflow(page);
  await page.reload();
  await expect(page.getByRole("heading", { name: "سفارش شما ثبت شد." })).toBeVisible();
  await expect(receipt).toContainText(order.orderNumber);
  await testInfo.attach("customer-receipt", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });

  // A second browser session must not read the customer's receipt using its ID.
  const stranger = await browser.newContext();
  try {
    const response = await stranger.request.get(`${e2eOrigin()}/api/orders/${order.id}`);
    expect(response.status()).toBe(404);
    expect((await response.json()).error.code).toBe("NOT_FOUND");
  } finally {
    await stranger.close();
  }
});

test("menu search, empty cart and keyboard dialog behavior work without overflow", async ({
  page,
}, testInfo) => {
  const menu = await openMenu(page);
  await expect(page.locator("html")).toHaveAttribute("lang", "fa");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await assertNoHorizontalOverflow(page);
  await page.evaluate(async () => {
    window.scrollTo(0, 0);
    await document.fonts.ready;
    await Promise.all(
      [...document.images]
        .filter((image) => {
          const rect = image.getBoundingClientRect();
          return rect.top < innerHeight && rect.bottom > 0;
        })
        .map((image) => image.decode().catch(() => undefined)),
    );
  });
  await testInfo.attach("menu", {
    body: await page.screenshot({ path: `output/playwright/menu-${testInfo.project.name}.png` }),
    contentType: "image/png",
  });
  await page.getByRole("button", { name: /سبد شما/ }).click();
  const emptyCart = page.getByRole("dialog", { name: "سبد سفارش شما" });
  await expect(emptyCart).toContainText("سبد شما هنوز خالی است");
  await page.keyboard.press("Escape");
  await expect(emptyCart).not.toBeVisible();

  const search = page.getByRole("searchbox", { name: "جست‌وجو در منو" });
  await search.fill("غذای ناموجود در آزمون");
  await expect(page.getByRole("heading", { name: "غذایی با این انتخاب پیدا نشد" })).toBeVisible();
  await page.getByRole("button", { name: "پاک‌کردن جست‌وجو" }).click();
  const item = menu.items.find((item) => item.isAvailable)!;
  const detailButton = page.getByRole("button", {
    name: `مشاهده جزئیات ${item.name}`,
    exact: true,
  });
  await detailButton.focus();
  await page.keyboard.press("Enter");
  const detail = page.getByRole("dialog", { name: item.name, exact: true });
  await expect(detail).toBeVisible();
  let browserChromeGaps = 0;
  for (let index = 0; index < 8; index++) {
    await page.keyboard.press("Tab");
    const focus = await page.evaluate(() => ({
      within: !!document.activeElement?.closest("dialog[open]"),
      tag: document.activeElement?.tagName,
      label: document.activeElement?.getAttribute("aria-label"),
    }));
    if (!focus.within) {
      // Native Chrome dialogs may momentarily move to browser chrome (BODY), never a background control.
      expect(focus.tag).toBe("BODY");
      browserChromeGaps++;
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => !!document.activeElement?.closest("dialog[open]"))).toBe(
        true,
      );
    }
  }
  expect(browserChromeGaps).toBeLessThanOrEqual(4);
  await page.keyboard.press("Escape");
  await expect(detail).not.toBeVisible();
  await expect(detailButton).toBeFocused();
  await assertNoHorizontalOverflow(page);
});

test("menu loading failure offers a working retry and does not claim success", async ({ page }) => {
  let failing = true;
  await page.route("**/api/menu", async (route) => {
    // React development strict mode may make more than one initial request.
    if (failing) await route.abort("failed");
    else await route.continue();
  });
  await page.goto("/");
  await expect(page.locator('.error-notice[role="alert"]')).toContainText("ارتباط");
  await expect(page.getByRole("button", { name: /^افزودن / })).toHaveCount(0);
  failing = false;
  await page.getByRole("button", { name: "تلاش مجدد" }).click();
  await expect(page.getByRole("button", { name: /^افزودن / }).first()).toBeVisible();
  await expect(page.locator('.error-notice[role="alert"]')).toHaveCount(0);
  await assertNoHorizontalOverflow(page);
});

test("lost order response preserves the cart and retries the same order safely", async ({
  page,
}) => {
  await authenticateCustomer(page.request);
  const menu = await openMenu(page);
  const item = menu.items.find((item) => item.isAvailable)!;
  await page.getByRole("button", { name: `افزودن ${item.name}`, exact: true }).click();
  await page.getByRole("button", { name: /سبد شما/ }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "انتخاب روش دریافت و ثبت سفارش" })
    .click();
  await page.getByRole("dialog").getByRole("combobox").selectOption(menu.tables[0].id);
  let savedId = "";
  let firstKey = "";
  let firstBody = "";
  let attempts = 0;
  await page.route("**/api/orders", async (route) => {
    attempts++;
    const request = route.request();
    if (attempts === 1) {
      firstKey = request.headers()["idempotency-key"];
      firstBody = request.postData()!;
      // Commit on the real server, then simulate losing only the response.
      const response = await route.fetch();
      expect(response.status()).toBe(201);
      savedId = (await response.json()).order.id;
      await route.abort("failed");
    } else if (attempts === 2) {
      expect(request.headers()["idempotency-key"]).toBe(firstKey);
      expect(request.postData()).toBe(firstBody);
      await route.fulfill({
        status: 429,
        headers: { "Retry-After": "1" },
        contentType: "application/json",
        body: JSON.stringify({
          error: {
            code: "RATE_LIMITED",
            message: "تعداد درخواست‌ها زیاد است؛ دوباره تلاش کنید.",
            requestId: "e2e-rate-limit",
          },
        }),
      });
    } else {
      expect(request.headers()["idempotency-key"]).toBe(firstKey);
      expect(request.postData()).toBe(firstBody);
      await route.continue();
    }
  });
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^ثبت سفارش/ })
    .click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("نامشخص");
  await expect(page.getByRole("dialog")).toContainText(item.name);
  await page.getByRole("button", { name: "بررسی و تلاش مجدد", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();
  await expect(page.getByRole("button", { name: "بررسی و تلاش مجدد", exact: true })).toBeVisible();
  const replay = page.waitForResponse(
    (response) => response.url().endsWith("/api/orders") && response.ok(),
  );
  await page.getByRole("button", { name: "بررسی و تلاش مجدد", exact: true }).click();
  const response = await replay;
  expect(response.status()).toBe(200);
  expect((await response.json()).order.id).toBe(savedId);
  await expect(page).toHaveURL(`/orders/${savedId}`);
  await expect(page.getByRole("heading", { name: "سفارش شما ثبت شد." })).toBeVisible();
  expect(attempts).toBe(3);
});
