import { expect, test } from "./fixtures";
import { money } from "../../src/lib/format";
import type { FulfillmentType, OrderResponse } from "../../src/lib/contracts";
import {
  assertNoHorizontalOverflow,
  authenticateCustomer,
  loginThroughUI,
  openMenu,
} from "./helpers";

for (const fulfillmentType of ["pickup", "delivery"] as const) {
  test(`${fulfillmentType} checkout stores its mode and shows contact, address and the fee correctly`, async ({
    page,
  }, testInfo) => {
    const phone = await authenticateCustomer(page.request);
    const menu = await openMenu(page);
    const item = menu.items.find((value) => value.isAvailable)!;
    await page.getByRole("button", { name: `افزودن ${item.name}`, exact: true }).click();
    await page.getByRole("button", { name: /سبد شما/ }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "انتخاب روش دریافت و ثبت سفارش", exact: true })
      .click();
    const checkout = page.getByRole("dialog");
    const labels: Record<FulfillmentType, string> = {
      dine_in: "سرو در رستوران",
      pickup: "بیرون‌بر",
      delivery: "ارسال با پیک",
    };
    await checkout.getByRole("radio", { name: new RegExp(labels[fulfillmentType]) }).check();
    await expect(checkout.getByRole("combobox")).toHaveCount(0);
    const address = "مشهد، خیابان آزمون، کوچهٔ تست، پلاک ۱۲، طبقهٔ دوم، واحد ۳";
    if (fulfillmentType === "delivery") {
      await expect(checkout.getByRole("button", { name: /^ثبت سفارش/ })).toBeDisabled();
      await checkout.getByLabel("آدرس کامل تحویل", { exact: false }).fill("کوتاه");
      await expect(checkout.getByRole("button", { name: /^ثبت سفارش/ })).toBeDisabled();
      await checkout.getByLabel("آدرس کامل تحویل", { exact: false }).fill(address);
      await expect(checkout.locator(".fee-breakdown")).toContainText(
        money(menu.restaurant.deliveryFee),
      );
      await expect(checkout).toContainText(money(item.price + menu.restaurant.deliveryFee));
      await assertNoHorizontalOverflow(page);
      await checkout.evaluate((element) => element.scrollTo(0, 0));
      await checkout.screenshot({
        path: `output/playwright/delivery-checkout-${testInfo.project.name}.png`,
      });
    }
    const response = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/orders") && response.request().method() === "POST",
    );
    await checkout.getByRole("button", { name: /^ثبت سفارش/ }).click();
    const created = await response;
    expect(created.status()).toBe(201);
    const { order } = (await created.json()) as OrderResponse;
    expect(order.fulfillmentType).toBe(fulfillmentType);
    expect(order.tableId).toBeNull();
    expect(order.customerPhone).toBe(phone);
    expect(order.deliveryAddress).toBe(fulfillmentType === "delivery" ? address : null);
    expect(order.deliveryFee).toBe(
      fulfillmentType === "delivery" ? menu.restaurant.deliveryFee : 0,
    );
    expect(order.total).toBe(item.price + order.deliveryFee);
    await expect(page).toHaveURL(`/orders/${order.id}`);
    const receipt = page.locator(".receipt-paper");
    await expect(receipt).toContainText(labels[fulfillmentType]);
    if (fulfillmentType === "delivery") {
      await expect(receipt).toContainText(address);
      await expect(receipt).toContainText("هزینهٔ پیک");
      await expect(receipt).toContainText(money(menu.restaurant.deliveryFee));
    }
    await assertNoHorizontalOverflow(page);
    await page.screenshot({
      path: `output/playwright/${fulfillmentType}-receipt-${testInfo.project.name}.png`,
      fullPage: true,
    });

    await loginThroughUI(page);
    await page
      .getByRole("searchbox", { name: "جست‌وجوی سفارش، میز یا موبایل" })
      .fill(order.orderNumber);
    if (testInfo.project.name === "mobile360") {
      await page
        .locator(".mobile-order-card")
        .filter({ hasText: order.orderNumber })
        .getByRole("button", { name: "مشاهدهٔ سفارش", exact: true })
        .click();
    } else await page.getByRole("button", { name: `#${order.orderNumber}`, exact: true }).click();
    const adminOrder = page.getByRole("dialog");
    await expect(adminOrder).toContainText(labels[fulfillmentType]);
    await expect(adminOrder).toContainText(`0${phone.slice(3)}`);
    if (fulfillmentType === "delivery") {
      await expect(adminOrder).toContainText(address);
      await expect(adminOrder).toContainText(money(menu.restaurant.deliveryFee));
      for (const action of ["تأیید و شروع آماده‌سازی", "آماده شد", "تحویل به پیک"]) {
        await adminOrder.getByRole("button", { name: action, exact: true }).click();
        const changed = page.waitForResponse(
          (response) =>
            response.url().endsWith(`/api/admin/orders/${order.id}`) &&
            response.request().method() === "PATCH",
        );
        await adminOrder.getByRole("button", { name: "تأیید و ذخیره", exact: true }).click();
        expect((await changed).status()).toBe(200);
      }
      await page.goto(`/orders/${order.id}`);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("سفارش شما تحویل پیک شد.");
      await expect(page.locator(".receipt-status")).toContainText("تحویل به پیک");
      await page.goto("/account");
      // A courier handoff remains an active order until delivery is confirmed.
      await expect(
        page.locator(".customer-order-card").filter({ hasText: order.orderNumber }),
      ).toContainText("تحویل به پیک");
      await expect(
        page.locator(".notification-item").filter({ hasText: order.orderNumber }).first(),
      ).toContainText("پیک");
    }
    await assertNoHorizontalOverflow(page);
  });
}
