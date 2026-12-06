"use client";
import { useState } from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  Bell,
  Check,
  Clock3,
  LogOut,
  RefreshCw,
  Smartphone,
  UserRound,
} from "lucide-react";
import { api, errorMessage, usePolling } from "@/lib/client";
import { date, money, number } from "@/lib/format";
import {
  FULFILLMENT_LABELS,
  type CustomerNotification,
  type CustomerOrdersResponse,
  type OrderReceipt,
} from "@/lib/contracts";
import { CustomerLogin } from "./customer-login";
import { customerPhone, useCustomer } from "./customer-session";
import { Brand, Empty, ErrorNotice, Loading, Payment, Status } from "./ui";
export function CustomerAccount() {
  const { customer, loading, sessionError, refreshSession, logout, revision } = useCustomer();
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [error, setError] = useState("");
  async function signOut() {
    setLogoutBusy(true);
    setError("");
    try {
      await logout();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLogoutBusy(false);
    }
  }
  return (
    <div className="account-page">
      <header className="container simple-header">
        <Brand />
        <Link className="text-button" href="/">
          <ArrowRight size={17} />
          بازگشت به منو
        </Link>
      </header>
      <main id="main" className="container account-main">
        {loading ? (
          <Loading label="در حال بررسی حساب شما…" />
        ) : customer ? (
          <>
            <div className="account-page-heading">
              <div>
                <span className="eyebrow">مهمان همیشگی نارون</span>
                <h1>
                  سفارش‌های من<span className="heading-dot">.</span>
                </h1>
                <p>
                  <Smartphone size={15} />
                  <bdi>{customerPhone(customer.phone)}</bdi>
                  <span>شمارهٔ تأییدشده</span>
                </p>
              </div>
              <button
                className="button button-outline"
                disabled={logoutBusy}
                onClick={() => void signOut()}
              >
                <LogOut size={16} />
                {logoutBusy ? "در حال خروج…" : "خروج از حساب"}
              </button>
            </div>
            {error ? <ErrorNotice message={error} /> : null}
            <AccountContent
              key={`${customer.id}:${revision}`}
              scope={`${customer.id}:${revision}`}
            />
          </>
        ) : (
          <div className="account-signin">
            <div className="account-signin-copy">
              <span className="eyebrow">رسیدها گم نمی‌شوند</span>
              <h1>
                همهٔ سفارش‌ها،
                <br />
                <span>همیشه کنار شما.</span>
              </h1>
              <p>
                با تأیید شمارهٔ موبایل، سفارش‌های جاری، رسیدهای قبلی و خبرهای تازهٔ سفارشتان را اینجا
                ببینید؛ حتی با یک گوشی دیگر.
              </p>
              <div className="account-benefits">
                <span>
                  <Clock3 size={18} />
                  پیگیری وضعیت سفارش
                </span>
                <span>
                  <Bell size={18} />
                  اطلاع از تغییرات و لغو
                </span>
                <span>
                  <UserRound size={18} />
                  تاریخچهٔ حساب شما
                </span>
              </div>
            </div>
            <div className="account-login-card">
              {sessionError ? (
                <ErrorNotice message={sessionError} retry={() => void refreshSession()} />
              ) : null}
              <CustomerLogin />
            </div>
          </div>
        )}
      </main>
      <footer className="container account-footer">نارون؛ طعمِ خوبِ کنار هم بودن</footer>
    </div>
  );
}
function AccountContent({ scope }: { scope: string }) {
  const { notifications, unreadCount, notificationError, markRead } = useCustomer();
  const { data, error, updatedAt, refresh } = usePolling<CustomerOrdersResponse>(
    "/api/customer/orders?limit=20",
    5000,
    scope,
  );
  const [tab, setTab] = useState<"active" | "past">("active");
  const [older, setOlder] = useState<OrderReceipt[]>([]);
  const [cursor, setCursor] = useState<string | null | undefined>(undefined);
  const [moreBusy, setMoreBusy] = useState(false);
  const [moreError, setMoreError] = useState("");
  const [noticeError, setNoticeError] = useState("");
  const [reading, setReading] = useState<string | null>(null);
  const orders = new Map(older.map((order) => [order.id, order]));
  for (const order of data?.orders || []) orders.set(order.id, order);
  const all = [...orders.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const isActive = (order: OrderReceipt) =>
    ["pending", "preparing", "ready", "out_for_delivery"].includes(order.status);
  const shown = all.filter((order) => (tab === "active" ? isActive(order) : !isActive(order)));
  const next = cursor === undefined ? data?.nextCursor : cursor;
  async function more() {
    if (!next || moreBusy) return;
    setMoreBusy(true);
    setMoreError("");
    try {
      const result = await api<CustomerOrdersResponse>(
        `/api/customer/orders?limit=20&cursor=${encodeURIComponent(next)}`,
      );
      setOlder((current) => [...current, ...result.orders]);
      setCursor(result.nextCursor);
    } catch (err) {
      setMoreError(errorMessage(err));
    } finally {
      setMoreBusy(false);
    }
  }
  async function read(notification: CustomerNotification) {
    if (reading) return;
    setReading(notification.id);
    setNoticeError("");
    try {
      await markRead(notification);
    } catch (err) {
      setNoticeError(errorMessage(err));
    } finally {
      setReading(null);
    }
  }
  return (
    <div className="account-layout">
      <section className="account-orders" aria-labelledby="account-orders-title">
        <div className="account-section-heading">
          <h2 id="account-orders-title">از اولین انتخاب تا آخرین لقمه</h2>
          <button className="icon-button" aria-label="تازه‌سازی سفارش‌های من" onClick={refresh}>
            <RefreshCw size={18} />
          </button>
        </div>
        <div className="account-tabs">
          <button aria-pressed={tab === "active"} onClick={() => setTab("active")}>
            سفارش‌های جاری <span>{number(all.filter(isActive).length)}</span>
          </button>
          <button aria-pressed={tab === "past"} onClick={() => setTab("past")}>
            سفارش‌های قبلی <span>{number(all.filter((order) => !isActive(order)).length)}</span>
          </button>
        </div>
        {error ? (
          <ErrorNotice message={`دریافت سفارش‌های تازه متوقف شده است. ${error}`} retry={refresh} />
        ) : null}
        {!data && !error ? (
          <Loading label="در حال دریافت سفارش‌های شما…" />
        ) : shown.length ? (
          <div className="customer-order-list">
            {shown.map((order) => (
              <article
                key={order.id}
                className={`customer-order-card ${["cancelled", "rejected"].includes(order.status) ? "customer-order-cancelled" : ""}`}
              >
                <div className="customer-order-heading">
                  <div>
                    <span>
                      سفارش <bdi>#{order.orderNumber}</bdi>
                    </span>
                    <strong>
                      {FULFILLMENT_LABELS[order.fulfillmentType]}
                      {order.fulfillmentType === "dine_in" ? ` · ${order.tableName}` : ""}
                    </strong>
                  </div>
                  <Status status={order.status} />
                </div>
                <p className="customer-order-time">{date(order.createdAt)}</p>
                {order.deliveryAddress ? (
                  <p className="customer-order-address">{order.deliveryAddress}</p>
                ) : null}
                <p className="customer-order-items">
                  {order.items.map((line) => `${number(line.quantity)} × ${line.name}`).join("، ")}
                </p>
                {["cancelled", "rejected"].includes(order.status) ? (
                  <div className="order-cancellation-note">
                    <strong>
                      {order.status === "cancelled"
                        ? "این سفارش لغو شده است."
                        : "این سفارش رد شده است."}
                    </strong>
                    <p>{order.statusReason || "برای توضیح بیشتر با صندوق هماهنگ کنید."}</p>
                  </div>
                ) : null}
                <div className="customer-order-total">
                  <strong>{money(order.total)}</strong>
                  <Payment value={order.paymentStatus} />
                </div>
                <Link
                  className="button button-outline full-width"
                  href={`/orders/${encodeURIComponent(order.id)}`}
                >
                  مشاهدهٔ رسید و جزئیات <ArrowLeft size={16} />
                </Link>
              </article>
            ))}
          </div>
        ) : data ? (
          <Empty
            title={tab === "active" ? "سفارش جاری ندارید" : "هنوز سفارشی در تاریخچه نیست"}
            description={
              tab === "active"
                ? "سفارش تازهٔ شما بعد از ثبت، اینجا قابل پیگیری است."
                : "سفارش‌های تحویل‌شده، لغوشده و ردشده اینجا می‌مانند."
            }
          >
            <Link href="/" className="button button-primary">
              انتخاب از منو <ArrowLeft size={16} />
            </Link>
          </Empty>
        ) : null}
        {moreError ? <ErrorNotice message={moreError} /> : null}
        {next ? (
          <button
            className="button button-outline load-more"
            onClick={() => void more()}
            disabled={moreBusy}
          >
            {moreBusy ? "در حال دریافت…" : "دریافت سفارش‌های قدیمی‌تر"}
            <ArrowDown size={16} />
          </button>
        ) : null}
        {updatedAt ? (
          <p className="updated-at">
            <Clock3 size={13} /> آخرین دریافت: {date(updatedAt)}
          </p>
        ) : null}
      </section>
      <aside className="account-notifications" aria-labelledby="account-notifications-title">
        <div className="account-section-heading">
          <h2 id="account-notifications-title">
            <Bell size={18} />
            خبرهای سفارش
          </h2>
          {unreadCount ? <span className="notification-badge">{number(unreadCount)}</span> : null}
        </div>
        {notificationError ? (
          <ErrorNotice message="دریافت اعلان‌های تازه متوقف شده است؛ ارتباط دوباره بررسی می‌شود." />
        ) : null}
        {noticeError ? <ErrorNotice message={noticeError} /> : null}
        {notifications.length ? (
          <div className="notification-list">
            {notifications.map((notification) => (
              <article
                className={`notification-item ${!notification.readAt ? "notification-unread" : ""} ${["cancelled", "rejected"].includes(notification.status) ? "notification-important" : ""}`}
                key={notification.id}
              >
                <span className="notification-dot" />
                <div>
                  <strong>{notification.message}</strong>
                  {notification.reason ? (
                    <p className="notification-reason">علت: {notification.reason}</p>
                  ) : null}
                  <small>{date(notification.createdAt)}</small>
                  <div className="notification-actions">
                    <Link
                      className="text-button"
                      href={`/orders/${encodeURIComponent(notification.orderId)}`}
                    >
                      مشاهدهٔ سفارش <ArrowLeft size={14} />
                    </Link>
                    {!notification.readAt ? (
                      <button
                        className="text-button"
                        disabled={!!reading}
                        onClick={() => void read(notification)}
                      >
                        <Check size={14} />
                        {reading === notification.id ? "در حال ثبت…" : "خواندم"}
                      </button>
                    ) : null}
                  </div>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="notifications-empty">
            <Bell size={28} strokeWidth={1.2} />
            <p>خبرهای تازهٔ سفارش شما اینجا می‌رسند.</p>
          </div>
        )}
      </aside>
      <div className="sr-only" role="status">
        {unreadCount ? `${number(unreadCount)} اعلان خوانده‌نشده دارید.` : ""}
      </div>
    </div>
  );
}
