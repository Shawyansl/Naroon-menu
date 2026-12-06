"use client";
import Link from "next/link";
import {
  ArrowRight,
  Check,
  Clock3,
  Printer,
  ReceiptText,
  ShieldCheck,
  TriangleAlert,
  ChefHat,
  CheckCheck,
  Truck,
  UtensilsCrossed,
} from "lucide-react";
import { usePolling } from "@/lib/client";
import { date, money, number, statusLabel } from "@/lib/format";
import { FULFILLMENT_LABELS, type OrderResponse, type OrderStatus } from "@/lib/contracts";
import { Brand, ErrorNotice, Loading, Payment, Status } from "./ui";
import { CustomerActions, customerPhone, useCustomer } from "./customer-session";

export function OrderReceiptView({ id }: { id: string }) {
  const { customer, revision, loading: customerLoading } = useCustomer();
  const { data, error, updatedAt, refresh } = usePolling<OrderResponse>(
    customerLoading ? null : `/api/orders/${encodeURIComponent(id)}`,
    5000,
    `${customer?.id || "guest"}:${revision}`,
  );
  const order = data?.order;
  const steps: OrderStatus[] =
    order?.fulfillmentType === "delivery"
      ? ["pending", "preparing", "ready", "out_for_delivery", "delivered"]
      : ["pending", "preparing", "ready", "delivered"];
  const cancelled = order?.status === "cancelled" || order?.status === "rejected";
  const intro = order
    ? {
        pending: {
          title: "سفارش شما ثبت شد.",
          description:
            "پس از تأیید صندوق، آماده‌سازی آغاز می‌شود. با خیال راحت، از کنار هم بودن لذت ببرید.",
          Icon: Check,
        },
        preparing: {
          title: "سفارش شما در حال آماده‌سازی است.",
          description: "صندوق سفارش شما را تأیید کرده و تیم آشپزخانه مشغول آماده‌کردن آن است.",
          Icon: ChefHat,
        },
        ready: {
          title: "سفارش شما آمادهٔ تحویل است.",
          description:
            order.fulfillmentType === "pickup"
              ? "غذای شما آماده است؛ سفارش خود را از صندوق رستوران دریافت کنید."
              : order.fulfillmentType === "delivery"
                ? "غذای شما آماده است و به‌زودی به پیک تحویل داده می‌شود."
                : "غذای شما آماده است؛ برای سرو با کارکنان رستوران هماهنگ کنید.",
          Icon: CheckCheck,
        },
        out_for_delivery: {
          title: "سفارش شما تحویل پیک شد.",
          description:
            "پیک در مسیر آدرس شماست. لطفاً برای هماهنگی تحویل، تلفن خود را در دسترس نگه دارید.",
          Icon: Truck,
        },
        delivered: {
          title: "نوش جان؛ سفارش تحویل شد.",
          description: "از اینکه مهمان نارون بودید خوشحالیم. رسید این سفارش در حساب شما می‌ماند.",
          Icon: UtensilsCrossed,
        },
        cancelled: {
          title: "سفارش شما لغو شد.",
          description: order.statusReason || "برای توضیح بیشتر با صندوق هماهنگ کنید.",
          Icon: TriangleAlert,
        },
        rejected: {
          title: "سفارش شما تأیید نشد.",
          description: order.statusReason || "برای توضیح بیشتر با صندوق هماهنگ کنید.",
          Icon: TriangleAlert,
        },
      }[order.status]
    : null;
  return (
    <div className="receipt-page">
      <header className="container simple-header">
        <Brand />
        <div className="public-header-actions">
          <CustomerActions />
          <Link className="text-button" href="/">
            <ArrowRight size={17} />
            بازگشت به منو
          </Link>
        </div>
      </header>
      <main id="main" className="receipt-wrap">
        {!order ? (
          error ? (
            <ErrorNotice
              message="این رسید در دسترس نیست. اگر از حساب خارج شده‌اید، از «سفارش‌های من» دوباره وارد شوید؛ در صورت مشکل ارتباط، تلاش مجدد کنید."
              retry={refresh}
            />
          ) : (
            <Loading label="در حال دریافت رسید سفارش…" />
          )
        ) : (
          <>
            {intro ? (
              <div
                className={`receipt-intro no-print ${cancelled ? "receipt-intro-cancelled" : ""}`}
                role={cancelled ? "alert" : "status"}
                aria-live={cancelled ? "assertive" : "polite"}
                aria-atomic="true"
              >
                <div className={cancelled ? "cancellation-icon" : "success-icon"}>
                  <intro.Icon size={30} />
                </div>
                <span className="eyebrow">مهمان عزیز نارون</span>
                <h1>{intro.title}</h1>
                {cancelled ? (
                  <span className="cancellation-reason-label">علت اعلام‌شده از صندوق</span>
                ) : null}
                <p>{intro.description}</p>
              </div>
            ) : null}
            {error ? (
              <ErrorNotice
                message="ارتباط قطع است؛ آخرین وضعیت دریافت‌شده نمایش داده می‌شود."
                retry={refresh}
              />
            ) : null}
            <article className="receipt-paper">
              <div className="receipt-paper-heading">
                <ReceiptText size={29} strokeWidth={1.4} />
                <span>رسید سفارش نارون</span>
                <h2>
                  <bdi>#{order.orderNumber}</bdi>
                </h2>
                <div className="receipt-meta">
                  <strong>
                    {FULFILLMENT_LABELS[order.fulfillmentType]}
                    {order.fulfillmentType === "dine_in" ? ` · ${order.tableName}` : ""}
                  </strong>
                  <span>{date(order.createdAt)}</span>
                </div>
              </div>
              <div className="receipt-status">
                <Status status={order.status} />
                <Payment value={order.paymentStatus} />
              </div>
              {steps.includes(order.status) ? (
                <ol
                  className={`order-progress ${order.fulfillmentType === "delivery" ? "delivery-progress" : ""}`}
                  aria-label="مراحل آماده‌سازی"
                >
                  {steps.map((step, index) => (
                    <li
                      className={index <= steps.indexOf(order.status) ? "complete" : ""}
                      aria-current={order.status === step ? "step" : undefined}
                      key={step}
                    >
                      <span>
                        {index < steps.indexOf(order.status) ? (
                          <Check size={13} />
                        ) : (
                          number(index + 1)
                        )}
                      </span>
                      <small>{statusLabel(step)}</small>
                    </li>
                  ))}
                </ol>
              ) : (
                <div className="notice warning-notice print-only">
                  <strong>{statusLabel(order.status)}</strong>
                  {order.statusReason ? <p>{order.statusReason}</p> : null}
                </div>
              )}
              <div className="receipt-items">
                {order.items.map((line, index) => (
                  <div className="receipt-item" key={`${line.itemId}-${index}`}>
                    <div>
                      <strong>{line.name}</strong>
                      <small>
                        {number(line.quantity)} × {money(line.unitPrice)}
                      </small>
                    </div>
                    <strong>{money(line.lineTotal)}</strong>
                  </div>
                ))}
              </div>
              {order.fulfillmentType === "delivery" ? (
                <div className="receipt-note delivery-details">
                  <strong>آدرس تحویل</strong>
                  <p>{order.deliveryAddress}</p>
                  {order.customerPhone ? (
                    <p>
                      شمارهٔ هماهنگی: <bdi>{customerPhone(order.customerPhone)}</bdi>
                    </p>
                  ) : null}
                </div>
              ) : null}
              {order.note ? (
                <div className="receipt-note">
                  <strong>توضیحات سفارش</strong>
                  <p>{order.note}</p>
                </div>
              ) : null}
              {order.fulfillmentType === "delivery" ? (
                <div className="fee-breakdown receipt-fees">
                  <div>
                    <span>جمع غذاها</span>
                    <strong>{money(order.subtotal)}</strong>
                  </div>
                  <div>
                    <span>هزینهٔ پیک</span>
                    <strong>{money(order.deliveryFee)}</strong>
                  </div>
                </div>
              ) : null}
              <div className="receipt-total">
                <span>مبلغ کل سفارش</span>
                <strong>{money(order.total)}</strong>
              </div>
              <p className="receipt-payment-note">
                <ShieldCheck size={16} />
                {order.paymentStatus === "paid"
                  ? "پرداخت حضوری توسط صندوق ثبت شده است."
                  : cancelled
                    ? "این سفارش قابل پرداخت نیست و وجهی برای آن ثبت نشده است."
                    : order.fulfillmentType === "delivery"
                      ? "پرداخت این سفارش به‌صورت حضوری هنگام تحویل است."
                      : "پرداخت این سفارش به‌صورت حضوری نزد صندوق است."}
              </p>
              <div className="receipt-bottom">
                <span>از انتخاب شما ممنونیم.</span>
                <span className="receipt-perforation" />
              </div>
            </article>
            <div className="receipt-actions no-print">
              <button className="button button-outline" onClick={() => window.print()}>
                <Printer size={18} /> چاپ رسید
              </button>
              <Link className="button button-primary" href="/">
                بازگشت به منو <ArrowRight size={18} />
              </Link>
            </div>
            {updatedAt ? (
              <p className="updated-at no-print">
                <Clock3 size={13} />
                آخرین دریافت: {date(updatedAt)} · به‌روزرسانی خودکار
              </p>
            ) : null}
          </>
        )}
      </main>
    </div>
  );
}
