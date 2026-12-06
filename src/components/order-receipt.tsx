"use client";
import Link from "next/link";
import { ArrowRight, Check, Clock3, Printer, ReceiptText, ShieldCheck } from "lucide-react";
import { usePolling } from "@/lib/client";
import { date, money, number, statusLabel } from "@/lib/format";
import type { OrderResponse, OrderStatus } from "@/lib/contracts";
import { Brand, ErrorNotice, Loading, Payment, Status } from "./ui";
const steps: OrderStatus[] = ["pending", "preparing", "ready", "delivered"];
export function OrderReceiptView({ id }: { id: string }) {
  const { data, error, updatedAt, refresh } = usePolling<OrderResponse>(
    `/api/orders/${encodeURIComponent(id)}`,
  );
  const order = data?.order;
  return (
    <div className="receipt-page">
      <header className="container simple-header">
        <Brand />
        <Link className="text-button" href="/">
          <ArrowRight size={17} />
          بازگشت به منو
        </Link>
      </header>
      <main id="main" className="receipt-wrap">
        {!order ? (
          error ? (
            <ErrorNotice
              message="این رسید در دسترس نیست یا ارتباط برقرار نشد. برای بررسی دوباره تلاش کنید."
              retry={refresh}
            />
          ) : (
            <Loading label="در حال دریافت رسید سفارش…" />
          )
        ) : (
          <>
            <div className="receipt-intro no-print">
              <div className="success-icon">
                <Check size={30} />
              </div>
              <span className="eyebrow">مهمان عزیز نارون</span>
              <h1>سفارش شما ثبت شد.</h1>
              <p>
                پس از تأیید صندوق، آماده‌سازی آغاز می‌شود.
                <br />
                با خیال راحت، از کنار هم بودن لذت ببرید.
              </p>
            </div>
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
                  <strong>{order.tableName}</strong>
                  <span>{date(order.createdAt)}</span>
                </div>
              </div>
              <div className="receipt-status">
                <Status status={order.status} />
                <Payment value={order.paymentStatus} />
              </div>
              {steps.includes(order.status) ? (
                <ol className="order-progress" aria-label="مراحل آماده‌سازی">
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
                <div className="notice warning-notice">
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
              {order.note ? (
                <div className="receipt-note">
                  <strong>توضیحات سفارش</strong>
                  <p>{order.note}</p>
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
