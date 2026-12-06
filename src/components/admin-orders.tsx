"use client";
import { useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  Banknote,
  Check,
  CheckCheck,
  ChefHat,
  CircleDot,
  Clock3,
  RefreshCw,
  Search,
} from "lucide-react";
import { api, ApiError, errorMessage, usePolling } from "@/lib/client";
import { date, money, number, statusLabel } from "@/lib/format";
import {
  FULFILLMENT_LABELS,
  ORDER_STATUSES,
  ORDER_TRANSITIONS,
  type AdminOrder,
  type AdminOrderResponse,
  type AdminOrdersResponse,
  type OrderStatus,
} from "@/lib/contracts";
import { customerPhone } from "./customer-session";
import { Dialog, Empty, ErrorNotice, Loading, Payment, Status } from "./ui";
const actions: Partial<Record<OrderStatus, string>> = {
  preparing: "تأیید و شروع آماده‌سازی",
  ready: "آماده شد",
  delivered: "تحویل شد",
  out_for_delivery: "تحویل به پیک",
  rejected: "رد سفارش",
  cancelled: "لغو سفارش",
};
export function AdminOrders() {
  const { data, error, updatedAt, refresh } = usePolling<AdminOrdersResponse>(
    "/api/admin/orders?limit=50",
  );
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [payment, setPayment] = useState("all");
  const [selected, setSelected] = useState<AdminOrder | null>(null);
  const [action, setAction] = useState<OrderStatus | "payment" | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [older, setOlder] = useState<AdminOrder[]>([]);
  const [cursor, setCursor] = useState<string | null | undefined>(undefined);
  const [moreBusy, setMoreBusy] = useState(false);
  const [moreError, setMoreError] = useState("");
  const orderMap = new Map(older.map((order) => [order.id, order]));
  for (const order of data?.orders || []) orderMap.set(order.id, order);
  if (selected && (orderMap.get(selected.id)?.version || 0) < selected.version)
    orderMap.set(selected.id, selected);
  const all = [...orderMap.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const shown = all.filter(
    (order) =>
      (filter === "all" || order.status === filter) &&
      (payment === "all" || order.paymentStatus === payment) &&
      (!search.trim() ||
        `${order.orderNumber} ${order.tableName} ${order.customerPhone || ""} ${order.deliveryAddress || ""} ${FULFILLMENT_LABELS[order.fulfillmentType]}`.includes(
          search.trim(),
        )),
  );
  const next = cursor === undefined ? data?.nextCursor : cursor;
  async function loadMore() {
    if (!next || moreBusy) return;
    setMoreBusy(true);
    setMoreError("");
    try {
      const page = await api<AdminOrdersResponse>(
        `/api/admin/orders?limit=50&cursor=${encodeURIComponent(next)}`,
      );
      setOlder((current) => [...current, ...page.orders]);
      setCursor(page.nextCursor);
    } catch (err) {
      setMoreError(errorMessage(err));
    } finally {
      setMoreBusy(false);
    }
  }
  async function apply(event: React.FormEvent) {
    event.preventDefault();
    if (!selected || !action || busy) return;
    setBusy(true);
    setActionError("");
    try {
      const body =
        action === "payment"
          ? { action: "payment", paymentStatus: "paid", expectedVersion: selected.version }
          : {
              action: "status",
              status: action,
              expectedVersion: selected.version,
              ...(["cancelled", "rejected"].includes(action) ? { reason: reason.trim() } : {}),
            };
      const response = await api<AdminOrderResponse>(
        `/api/admin/orders/${encodeURIComponent(selected.id)}`,
        { method: "PATCH", body: JSON.stringify(body) },
      );
      setSelected(response.order);
      setAction(null);
      setReason("");
      setNotice("تغییرات سفارش ذخیره شد.");
      refresh();
    } catch (err) {
      setActionError(
        err instanceof ApiError && err.code === "VERSION_CONFLICT"
          ? "این سفارش توسط همکارتان تغییر کرده؛ پنجره را ببندید و وضعیت تازه را بررسی کنید."
          : errorMessage(err),
      );
      if (err instanceof ApiError && err.code === "VERSION_CONFLICT") refresh();
    } finally {
      setBusy(false);
    }
  }
  function open(order: AdminOrder) {
    setSelected(order);
    setAction(null);
    setReason("");
    setActionError("");
  }
  return (
    <>
      <div className="admin-page-title">
        <div>
          <span className="eyebrow">هر سفارش، یک مهمان</span>
          <h1>سفارش‌ها</h1>
          <p>از انتخاب اول تا آخرین لقمه، کنار مهمانان باشید.</p>
        </div>
        <button className="button button-outline" onClick={refresh}>
          <RefreshCw size={17} />
          تازه‌سازی
        </button>
      </div>
      <div className="stats-grid">
        {(
          [
            { status: "pending", title: "در انتظار تأیید", Icon: CircleDot },
            { status: "preparing", title: "در حال آماده‌سازی", Icon: ChefHat },
            { status: "ready", title: "آمادهٔ تحویل", Icon: CheckCheck },
            { status: "delivered", title: "تحویل‌شده", Icon: Check },
          ] as const
        ).map(({ status, title, Icon }) => (
          <button
            className={`stat-card ${filter === status ? "stat-active" : ""}`}
            aria-pressed={filter === status}
            key={status}
            onClick={() => setFilter(filter === status ? "all" : status)}
          >
            <span className={`stat-icon status-${status}`}>
              <Icon size={20} />
            </span>
            <span>
              {title}
              <strong>{number(all.filter((order) => order.status === status).length)}</strong>
            </span>
          </button>
        ))}
      </div>
      <div className="orders-panel">
        <div className="orders-toolbar">
          <label className="search-field">
            <Search size={18} />
            <span className="sr-only">جست‌وجوی سفارش، میز یا موبایل</span>
            <input
              type="search"
              placeholder="سفارش، میز یا موبایل…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <label className="compact-field">
            <span className="sr-only">فیلتر وضعیت سفارش</span>
            <select value={filter} onChange={(event) => setFilter(event.target.value)}>
              <option value="all">همهٔ وضعیت‌ها</option>
              {ORDER_STATUSES.map((value) => (
                <option value={value} key={value}>
                  {statusLabel(value)}
                </option>
              ))}
            </select>
          </label>
          <label className="compact-field">
            <span className="sr-only">فیلتر پرداخت</span>
            <select value={payment} onChange={(event) => setPayment(event.target.value)}>
              <option value="all">همهٔ پرداخت‌ها</option>
              <option value="unpaid">پرداخت‌نشده</option>
              <option value="paid">پرداخت‌شده</option>
            </select>
          </label>
        </div>
        {error ? (
          <ErrorNotice message={`دریافت سفارش‌های تازه متوقف شده است. ${error}`} retry={refresh} />
        ) : null}
        <div className="list-meta">
          <span>{number(shown.length)} سفارش دریافت‌شده</span>
          {updatedAt ? (
            <span>
              <span className={`live-dot ${error ? "offline" : ""}`} />
              {error ? "آخرین ارتباط" : "به‌روزرسانی خودکار"} · {date(updatedAt)}
            </span>
          ) : null}
        </div>
        {!data && !error ? (
          <Loading label="در حال دریافت سفارش‌ها…" />
        ) : shown.length ? (
          <>
            <div className="orders-table-wrap">
              <table className="orders-table">
                <thead>
                  <tr>
                    <th>سفارش / روش دریافت</th>
                    <th>اقلام</th>
                    <th>مبلغ</th>
                    <th>وضعیت</th>
                    <th>پرداخت</th>
                    <th>
                      <span className="sr-only">عملیات</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((order) => (
                    <tr key={order.id} className={order.status === "pending" ? "new-order" : ""}>
                      <td>
                        <button className="order-number text-button" onClick={() => open(order)}>
                          <bdi>#{order.orderNumber}</bdi>
                        </button>
                        <strong className="table-name">
                          {FULFILLMENT_LABELS[order.fulfillmentType]}
                          {order.fulfillmentType === "dine_in" ? ` · ${order.tableName}` : ""}
                        </strong>
                        <small>{date(order.createdAt)}</small>
                      </td>
                      <td>
                        <span className="order-summary">
                          {order.items
                            .map((line) => `${number(line.quantity)} × ${line.name}`)
                            .join("، ")}
                        </span>
                      </td>
                      <td>
                        <strong className="nowrap">{money(order.total)}</strong>
                      </td>
                      <td>
                        <Status status={order.status} />
                      </td>
                      <td>
                        <Payment value={order.paymentStatus} />
                      </td>
                      <td>
                        <button
                          className="button button-small button-outline"
                          onClick={() => open(order)}
                        >
                          جزئیات <ArrowLeft size={15} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mobile-orders">
              {shown.map((order) => (
                <article key={order.id} className="mobile-order-card">
                  <div>
                    <strong>
                      <bdi>#{order.orderNumber}</bdi> · {FULFILLMENT_LABELS[order.fulfillmentType]}
                      {order.fulfillmentType === "dine_in" ? ` · ${order.tableName}` : ""}
                    </strong>
                    <Status status={order.status} />
                  </div>
                  <small>{date(order.createdAt)}</small>
                  <p>
                    {order.items
                      .map((line) => `${number(line.quantity)} × ${line.name}`)
                      .join("، ")}
                  </p>
                  <div>
                    <strong>{money(order.total)}</strong>
                    <Payment value={order.paymentStatus} />
                  </div>
                  <button className="button button-outline full-width" onClick={() => open(order)}>
                    مشاهدهٔ سفارش <ArrowLeft size={16} />
                  </button>
                </article>
              ))}
            </div>
          </>
        ) : data ? (
          <Empty
            title={all.length ? "سفارشی با این فیلتر نیست" : "هنوز سفارشی ثبت نشده"}
            description="سفارش‌های جدید پس از ثبت مهمانان، اینجا نمایش داده می‌شوند."
          />
        ) : null}
        {moreError ? <ErrorNotice message={moreError} /> : null}
        {next ? (
          <button
            className="button button-outline load-more"
            onClick={() => void loadMore()}
            disabled={moreBusy}
          >
            {moreBusy ? "در حال دریافت…" : "سفارش‌های قدیمی‌تر"}
            <ArrowDown size={16} />
          </button>
        ) : null}
      </div>
      <p className="subtle">شمارنده‌ها مربوط به سفارش‌های دریافت‌شده در این صفحه هستند.</p>
      <div className="sr-only" role="status">
        {notice}
        {data ? ` ${number(data.orders.length)} سفارش دریافت شد.` : ""}
      </div>
      <Dialog
        open={!!selected}
        onClose={() => {
          if (!busy) {
            setSelected(null);
            setAction(null);
          }
        }}
        title={selected ? `سفارش #${selected.orderNumber}` : "جزئیات سفارش"}
        className="order-detail-dialog"
      >
        {selected ? (
          <>
            <div className="order-detail-meta">
              <h3>
                {FULFILLMENT_LABELS[selected.fulfillmentType]}
                {selected.fulfillmentType === "dine_in" ? ` · ${selected.tableName}` : ""}
              </h3>
              <span>{date(selected.createdAt)}</span>
            </div>
            <div className="status-row">
              <Status status={selected.status} />
              <Payment value={selected.paymentStatus} />
            </div>
            {selected.customerPhone || selected.deliveryAddress ? (
              <div className="notice delivery-details">
                {selected.customerPhone ? (
                  <p>
                    <strong>شمارهٔ مشتری: </strong>
                    <a href={`tel:${selected.customerPhone}`}>
                      <bdi>{customerPhone(selected.customerPhone)}</bdi>
                    </a>
                  </p>
                ) : null}
                {selected.deliveryAddress ? (
                  <p>
                    <strong>آدرس تحویل: </strong>
                    {selected.deliveryAddress}
                  </p>
                ) : null}
              </div>
            ) : null}
            <div className="receipt-items">
              {selected.items.map((line, index) => (
                <div className="receipt-item" key={`${line.itemId}-${index}`}>
                  <div>
                    <strong>
                      <span className="item-quantity">{number(line.quantity)} ×</span> {line.name}
                    </strong>
                    <small>{money(line.unitPrice)} / هر عدد</small>
                  </div>
                  <strong>{money(line.lineTotal)}</strong>
                </div>
              ))}
            </div>
            {selected.fulfillmentType === "delivery" ? (
              <div className="fee-breakdown">
                <div>
                  <span>جمع غذاها</span>
                  <strong>{money(selected.subtotal)}</strong>
                </div>
                <div>
                  <span>هزینهٔ پیک</span>
                  <strong>{money(selected.deliveryFee)}</strong>
                </div>
              </div>
            ) : null}
            <div className="cart-total">
              <span>مبلغ سفارش</span>
              <strong>{money(selected.total)}</strong>
            </div>
            {selected.note ? (
              <div className="notice">
                <strong>توضیح مهمان</strong>
                <p>{selected.note}</p>
              </div>
            ) : null}
            {selected.statusReason ? (
              <div className="notice warning-notice">
                <strong>علت {statusLabel(selected.status)}</strong>
                <p>{selected.statusReason}</p>
              </div>
            ) : null}
            {!action ? (
              <div className="order-actions">
                {ORDER_TRANSITIONS[selected.status]
                  .filter(
                    (value) =>
                      (value !== "out_for_delivery" || selected.fulfillmentType === "delivery") &&
                      (selected.paymentStatus !== "paid" ||
                        !["rejected", "cancelled"].includes(value)),
                  )
                  .map((value) => (
                    <button
                      className={`button ${["rejected", "cancelled"].includes(value) ? "button-danger-outline" : "button-primary"}`}
                      key={value}
                      onClick={() => {
                        setAction(value);
                        setReason("");
                        setActionError("");
                      }}
                    >
                      {actions[value]}
                    </button>
                  ))}
                {selected.paymentStatus === "unpaid" &&
                !["rejected", "cancelled"].includes(selected.status) ? (
                  <button
                    className="button button-outline"
                    onClick={() => {
                      setAction("payment");
                      setActionError("");
                    }}
                  >
                    <Banknote size={19} />
                    ثبت پرداخت حضوری
                  </button>
                ) : null}
              </div>
            ) : (
              <form className="action-confirm" onSubmit={apply}>
                <h3>{action === "payment" ? "تأیید دریافت وجه" : actions[action]}</h3>
                <p>
                  {action === "payment"
                    ? `آیا مبلغ ${money(selected.total)} برای سفارش ${selected.orderNumber}، ${selected.tableName} دریافت شد؟`
                    : `وضعیت سفارش ${selected.orderNumber}، ${selected.tableName} به «${statusLabel(action)}» تغییر می‌کند.`}
                </p>
                {["rejected", "cancelled"].includes(action) ? (
                  <>
                    <label htmlFor="status-reason">علت (به مهمان نمایش داده می‌شود)</label>
                    <textarea
                      id="status-reason"
                      required
                      maxLength={500}
                      minLength={1}
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                      rows={3}
                    />
                  </>
                ) : null}
                {actionError ? <ErrorNotice message={actionError} /> : null}
                <div className="form-actions">
                  <button
                    className="button button-primary"
                    disabled={
                      busy || (["rejected", "cancelled"].includes(action) && !reason.trim())
                    }
                    type="submit"
                  >
                    {busy ? "در حال ثبت…" : "تأیید و ذخیره"}
                  </button>
                  <button
                    className="button button-outline"
                    disabled={busy}
                    type="button"
                    onClick={() => {
                      setAction(null);
                      setActionError("");
                    }}
                  >
                    انصراف
                  </button>
                </div>
              </form>
            )}
            <h3 className="history-title">
              <Clock3 size={17} /> سابقهٔ سفارش
            </h3>
            <ol className="order-history">
              {selected.history.map((event) => (
                <li key={event.id}>
                  <span className="history-dot" />
                  <div>
                    <strong>
                      {event.type === "created"
                        ? "سفارش ثبت شد"
                        : event.type === "payment_recorded"
                          ? "پرداخت ثبت شد"
                          : statusLabel(event.status)}
                    </strong>
                    <small>
                      {event.actorName} · {date(event.createdAt)}
                    </small>
                    {event.reason ? <p>{event.reason}</p> : null}
                  </div>
                </li>
              ))}
            </ol>
          </>
        ) : null}
      </Dialog>
    </>
  );
}
