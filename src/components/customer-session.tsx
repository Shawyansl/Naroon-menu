"use client";
import {
  createContext,
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, UserRound } from "lucide-react";
import { api, errorMessage, usePolling } from "@/lib/client";
import { number } from "@/lib/format";
import type {
  CustomerNotification,
  CustomerNotificationsResponse,
  CustomerSessionResponse,
  CustomerUser,
} from "@/lib/contracts";

type CustomerContextValue = {
  customer: CustomerUser | null;
  loading: boolean;
  sessionError: string;
  revision: number;
  notifications: CustomerNotification[];
  unreadCount: number;
  notificationError: string;
  refreshSession: () => Promise<CustomerUser | null>;
  authenticated: (customer: CustomerUser) => void;
  logout: () => Promise<void>;
  markRead: (notification: CustomerNotification) => Promise<void>;
};
const CustomerContext = createContext<CustomerContextValue | null>(null);
export function useCustomer() {
  const value = useContext(CustomerContext);
  if (!value) throw new Error("CustomerProvider is required");
  return value;
}
export function customerPhone(phone: string) {
  return phone.startsWith("+98") ? `0${phone.slice(3)}` : phone;
}
export function CustomerProvider({ children }: { children: ReactNode }) {
  const path = usePathname();
  const publicPage = !path.startsWith("/admin");
  const [customer, setCustomer] = useState<CustomerUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [sessionError, setSessionError] = useState("");
  const [revision, setRevision] = useState(0);
  const [privacyEpoch, setPrivacyEpoch] = useState(0);
  const generation = useRef(0);
  const channel = useRef<BroadcastChannel | null>(null);
  const identity = useRef<string | null>(null);
  const adopt = useCallback((value: CustomerUser | null) => {
    const changed = identity.current !== (value?.id || null);
    if (identity.current && identity.current !== (value?.id || null)) {
      try {
        sessionStorage.removeItem("narvan.checkout.v1");
      } catch {
        /* Optional storage. */
      }
    }
    identity.current = value?.id || null;
    setCustomer(value);
    setLoading(false);
    setSessionError("");
    if (changed) setRevision((current) => current + 1);
  }, []);
  const refreshSession = useCallback(async () => {
    const request = ++generation.current;
    try {
      const result = await api<CustomerSessionResponse>("/api/customer/session");
      if (request === generation.current) adopt(result.customer);
      return result.customer;
    } catch (err) {
      if (request === generation.current) {
        setSessionError(errorMessage(err));
        setLoading(false);
      }
      return null;
    }
  }, [adopt]);
  useEffect(() => {
    if (!publicPage) return;
    let alive = true;
    const load = () => {
      if (alive && !document.hidden) void refreshSession();
    };
    const expired = () => {
      generation.current++;
      adopt(null);
    };
    const broadcast =
      typeof BroadcastChannel !== "undefined"
        ? new BroadcastChannel("narvan-customer-session")
        : null;
    channel.current = broadcast;
    const changedElsewhere = () => {
      if (!alive) return;
      // A cross-tab signal makes the cached identity untrustworthy even when
      // this tab is hidden or the subsequent session request cannot complete.
      generation.current++;
      adopt(null);
      setLoading(true);
      setRevision((current) => current + 1);
      // Reset private draft state held by descendants before another account
      // can use the tab. Account-bound uncertain requests stay in sessionStorage.
      setPrivacyEpoch((current) => current + 1);
      load();
    };
    if (broadcast) broadcast.onmessage = changedElsewhere;
    window.addEventListener("narvan:customer-session-refresh", load);
    window.addEventListener("narvan:customer-expired", expired);
    window.addEventListener("pageshow", load);
    document.addEventListener("visibilitychange", load);
    load();
    return () => {
      alive = false;
      // Invalidate pending network requests when leaving the public surface.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      generation.current++;
      // Staff pages do not subscribe to customer-session broadcasts. Drop the
      // public identity on departure so returning cannot reveal a stale account.
      adopt(null);
      setLoading(true);
      setRevision((current) => current + 1);
      setPrivacyEpoch((current) => current + 1);
      broadcast?.close();
      channel.current = null;
      window.removeEventListener("narvan:customer-session-refresh", load);
      window.removeEventListener("narvan:customer-expired", expired);
      window.removeEventListener("pageshow", load);
      document.removeEventListener("visibilitychange", load);
    };
  }, [publicPage, adopt, refreshSession]);
  const notificationFeed = usePolling<CustomerNotificationsResponse>(
    publicPage && customer ? "/api/customer/notifications?limit=20" : null,
    5000,
    `${customer?.id || "signed-out"}:${revision}`,
  );
  function authenticated(value: CustomerUser) {
    generation.current++;
    adopt(value);
    channel.current?.postMessage("refresh");
    window.dispatchEvent(new Event("narvan:customer-session-refresh"));
  }
  async function logout() {
    await api("/api/customer/logout", { method: "POST" });
    try {
      sessionStorage.removeItem("narvan.checkout.v1");
    } catch {
      /* Optional storage. */
    }
    generation.current++;
    adopt(null);
    setRevision((current) => current + 1);
    channel.current?.postMessage("refresh");
    window.dispatchEvent(new Event("narvan:customer-session-refresh"));
  }
  async function markRead(notification: CustomerNotification) {
    if (notification.readAt) return;
    await api(`/api/customer/notifications/${encodeURIComponent(notification.id)}`, {
      method: "PATCH",
      body: JSON.stringify({ read: true }),
    });
    notificationFeed.refresh();
  }
  return (
    <CustomerContext
      value={{
        customer,
        loading,
        sessionError,
        revision,
        notifications: customer ? notificationFeed.data?.notifications || [] : [],
        unreadCount: customer ? notificationFeed.data?.unreadCount || 0 : 0,
        notificationError: customer ? notificationFeed.error : "",
        refreshSession,
        authenticated,
        logout,
        markRead,
      }}
    >
      <Fragment key={privacyEpoch}>{children}</Fragment>
    </CustomerContext>
  );
}
export function CustomerActions() {
  const { customer, unreadCount, loading } = useCustomer();
  return (
    <Link
      href="/account"
      className="button button-outline customer-account-button"
      aria-label={`${customer ? "سفارش‌های من" : "ورود و سفارش‌های من"}${unreadCount ? `، ${number(unreadCount)} اعلان خوانده‌نشده` : ""}`}
    >
      <UserRound size={18} />
      <span>{loading ? "حساب من" : customer ? "سفارش‌های من" : "ورود / سفارش‌های من"}</span>
      {unreadCount > 0 ? <span className="notification-badge">{number(unreadCount)}</span> : null}
    </Link>
  );
}
export function CustomerAlerts() {
  const { customer, notifications, markRead } = useCustomer();
  const alert = notifications.find(
    (value) => !value.readAt && ["cancelled", "rejected"].includes(value.status),
  );
  if (!customer || !alert) return null;
  return (
    <aside className="customer-alert container" role="alert">
      <Bell size={20} />
      <div>
        <strong>
          سفارش #{alert.orderNumber} {alert.status === "cancelled" ? "لغو شد" : "رد شد"}.
        </strong>
        <p>{alert.reason || alert.message}</p>
      </div>
      <Link href={`/orders/${encodeURIComponent(alert.orderId)}`} className="text-button">
        مشاهدهٔ سفارش
      </Link>
      <button
        className="text-button"
        onClick={() => {
          void markRead(alert).catch(() => undefined);
        }}
      >
        متوجه شدم
      </button>
    </aside>
  );
}
