import { expect, test } from "./fixtures";
import {
  assertNoHorizontalOverflow,
  authenticateCustomer,
  customerLoginThroughUI,
  e2eOrigin,
  ownerCredentials,
  openMenu,
  placeThreeItemOrder,
  releaseOtpCooldown,
} from "./helpers";

test("checkout verifies a phone, cancellation is visible and another device recovers history", async ({
  page,
  browser,
  playwright,
}, testInfo) => {
  const { order, phone } = await placeThreeItemOrder(page, { uiLogin: true });
  const owner = await playwright.request.newContext({
    baseURL: e2eOrigin(),
    extraHTTPHeaders: { Origin: e2eOrigin() },
  });
  const reason = "مواد اولیهٔ این سفارش تمام شده است؛ لطفاً با صندوق هماهنگ کنید.";
  try {
    expect((await owner.post("/api/auth/login", { data: ownerCredentials() })).status()).toBe(200);
    const cancelled = await owner.patch(`/api/admin/orders/${order.id}`, {
      data: { action: "status", status: "cancelled", expectedVersion: order.version, reason },
    });
    expect(cancelled.status()).toBe(200);
    // The customer's already-open receipt must update through its real polling API.
    await expect(page.getByRole("heading", { level: 1 })).toContainText("لغو");
    await expect(page.locator(".receipt-paper")).toContainText(reason);
    await expect(page.locator(".receipt-status")).toContainText("لغوشده");
    await expect(page.getByRole("heading", { name: "سفارش شما ثبت شد." })).toHaveCount(0);
    await assertNoHorizontalOverflow(page);

    await page.goto("/account");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("سفارش‌های من");
    await page.getByRole("button", { name: /سفارش‌های قبلی/ }).click();
    const card = page.locator(".customer-order-card").filter({ hasText: order.orderNumber });
    await expect(card).toContainText("این سفارش لغو شده است.");
    await expect(card).toContainText(reason);
    const notification = page.locator(".notification-item").filter({ hasText: reason });
    await expect(notification).toBeVisible();
    await expect(notification).toContainText(order.orderNumber);
    await assertNoHorizontalOverflow(page);
    await page.screenshot({
      path: `output/playwright/account-cancelled-${testInfo.project.name}.png`,
      fullPage: true,
    });
    const markRead = page.waitForResponse(
      (response) =>
        /\/api\/customer\/notifications\//.test(response.url()) &&
        response.request().method() === "PATCH",
    );
    await notification.getByRole("button", { name: "خواندم", exact: true }).click();
    expect((await markRead).status()).toBe(204);
    await expect(notification.getByRole("button", { name: "خواندم", exact: true })).toHaveCount(0);

    await page.getByRole("button", { name: "خروج از حساب", exact: true }).click();
    await expect(page.getByLabel("شمارهٔ موبایل", { exact: true })).toBeVisible();
    await expect(page.locator(".customer-order-card")).toHaveCount(0);
    expect((await page.request.get(`/api/orders/${order.id}`)).status()).toBe(404);
    expect((await page.request.get("/api/customer/orders")).status()).toBe(401);

    // Reusing the same guest browser as a different verified customer must not reveal A.
    await authenticateCustomer(page.request);
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "سفارش جاری ندارید", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: /سفارش‌های قبلی/ }).click();
    await expect(page.locator(".customer-order-card")).toHaveCount(0);
    expect((await page.request.get(`/api/orders/${order.id}`)).status()).toBe(404);
    const foreign = await page.request.get("/api/customer/notifications");
    expect(
      (await foreign.json()).notifications.some(
        (entry: { orderId: string }) => entry.orderId === order.id,
      ),
    ).toBe(false);

    await releaseOtpCooldown(phone);
    const device = await browser.newContext({
      baseURL: e2eOrigin(),
      viewport: page.viewportSize() || undefined,
      locale: "fa-IR",
    });
    try {
      const secondPage = await device.newPage();
      const runtimeErrors: string[] = [];
      secondPage.on("pageerror", (error) => runtimeErrors.push(error.message));
      await secondPage.goto("/account");
      await customerLoginThroughUI(secondPage, secondPage.locator(".account-login-card"), phone);
      await expect(secondPage.getByRole("heading", { level: 1 })).toContainText("سفارش‌های من");
      await secondPage.getByRole("button", { name: /سفارش‌های قبلی/ }).click();
      const historical = secondPage
        .locator(".customer-order-card")
        .filter({ hasText: order.orderNumber });
      await expect(historical).toContainText(reason);
      await historical.getByRole("link", { name: "مشاهدهٔ رسید و جزئیات", exact: true }).click();
      await expect(secondPage).toHaveURL(`/orders/${order.id}`);
      await expect(secondPage.getByRole("heading", { level: 1 })).toContainText("لغو");
      await expect(secondPage.locator(".receipt-paper")).toContainText(order.orderNumber);
      await assertNoHorizontalOverflow(secondPage);
      expect(runtimeErrors).toEqual([]);
    } finally {
      await device.close();
    }
  } finally {
    await owner.dispose();
  }
});

test("changing customer clears a delivery address and private note from an unsubmitted checkout", async ({
  page,
}) => {
  await authenticateCustomer(page.request);
  const menu = await openMenu(page);
  const item = menu.items.find((value) => value.isAvailable)!;
  await page.getByRole("button", { name: `افزودن ${item.name}`, exact: true }).click();
  await page.getByRole("button", { name: /سبد شما/ }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "انتخاب روش دریافت و ثبت سفارش", exact: true })
    .click();
  let checkout = page.getByRole("dialog");
  await checkout.getByRole("radio", { name: /ارسال با پیک/ }).check();
  const address = "آدرس خصوصی مشتری الف، خیابان محرمانهٔ آزمون، پلاک ۷";
  const note = "یادداشت خصوصی مشتری الف برای تحویل کنار در ورودی";
  await checkout.getByLabel("آدرس کامل تحویل", { exact: false }).fill(address);
  await checkout.getByLabel("توضیح برای سفارش", { exact: false }).fill(note);
  await expect(checkout.getByRole("button", { name: /^ثبت سفارش/ })).toBeEnabled();
  await page.goto("/account");
  await page.getByRole("button", { name: "خروج از حساب", exact: true }).click();
  await expect(page.getByLabel("شمارهٔ موبایل", { exact: true })).toBeVisible();
  await authenticateCustomer(page.request);
  await openMenu(page);
  await page.getByRole("button", { name: /سبد شما/ }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "انتخاب روش دریافت و ثبت سفارش", exact: true })
    .click();
  checkout = page.getByRole("dialog");
  await checkout.getByRole("radio", { name: /ارسال با پیک/ }).check();
  await expect(checkout.getByLabel("آدرس کامل تحویل", { exact: false })).toHaveValue("");
  await expect(checkout.getByLabel("توضیح برای سفارش", { exact: false })).toHaveValue("");
  await expect(checkout).not.toContainText(address);
  await expect(checkout).not.toContainText(note);
  await expect(checkout.getByRole("button", { name: /^ثبت سفارش/ })).toBeDisabled();
  await assertNoHorizontalOverflow(page);
});

test("logout in another tab hides cached customer history even when session refresh is offline", async ({
  page,
}) => {
  const { order, phone } = await placeThreeItemOrder(page);
  const otherTab = await page.context().newPage();
  const runtimeErrors: string[] = [];
  otherTab.on("pageerror", (error) => runtimeErrors.push(error.message));
  otherTab.on("console", (message) => {
    if (message.type() === "error" && !/^Failed to load resource:|^net::ERR_/.test(message.text()))
      runtimeErrors.push(message.text());
  });
  try {
    await otherTab.goto("/account");
    await otherTab.bringToFront();
    await expect(
      otherTab.locator(".customer-order-card").filter({ hasText: order.orderNumber }),
    ).toBeVisible();
    let offlineSessionRequests = 0;
    await otherTab.route("**/api/customer/**", async (route) => {
      if (route.request().url().endsWith("/api/customer/session")) offlineSessionRequests++;
      await route.abort("failed");
    });
    await page.bringToFront();
    await page.goto("/account");
    await page.getByRole("button", { name: "خروج از حساب", exact: true }).click();
    await expect(page.getByLabel("شمارهٔ موبایل", { exact: true })).toBeVisible();
    // Broadcast invalidation must remove cached A data without waiting for a network success.
    await expect(otherTab.locator(".customer-order-card")).toHaveCount(0);
    await expect(otherTab.locator(".notification-item")).toHaveCount(0);
    await expect(otherTab.locator("body")).not.toContainText(`0${phone.slice(3)}`);
    await otherTab.bringToFront();
    await expect.poll(() => offlineSessionRequests).toBeGreaterThan(0);
    await expect(otherTab.getByLabel("شمارهٔ موبایل", { exact: true })).toBeVisible();
    await expect(otherTab.locator(".error-notice")).toBeVisible();
    await expect(otherTab.locator(".customer-order-card")).toHaveCount(0);
    await expect(otherTab.locator("body")).not.toContainText(order.orderNumber);
    await assertNoHorizontalOverflow(otherTab);
    expect(runtimeErrors).toEqual([]);
  } finally {
    await otherTab.close();
  }
});
