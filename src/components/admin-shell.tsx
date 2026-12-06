"use client";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowUpLeft,
  ClipboardList,
  LayoutGrid,
  LogOut,
  Menu,
  QrCode,
  Users,
  X,
} from "lucide-react";
import { api, errorMessage } from "@/lib/client";
import type { SessionResponse, StaffUser } from "@/lib/contracts";
import { Brand, ErrorNotice, Loading } from "./ui";
const StaffContext = createContext<StaffUser | null>(null);
export const useStaff = () => useContext(StaffContext);
const navigation = [
  { href: "/admin", label: "سفارش‌ها", icon: ClipboardList, owner: false },
  { href: "/admin/menu", label: "منو و میزها", icon: LayoutGrid, owner: true },
  { href: "/admin/team", label: "کارکنان", icon: Users, owner: true },
  { href: "/admin/qr", label: "کد QR منو", icon: QrCode, owner: true },
];
export function AdminShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const isLogin = path === "/admin/login";
  const [user, setUser] = useState<StaffUser | null>(null);
  const [error, setError] = useState("");
  const [mobile, setMobile] = useState(false);
  const [logoutBusy, setLogoutBusy] = useState(false);
  const loadSession = useCallback(async () => {
    try {
      const result = await api<SessionResponse>("/api/auth/me");
      setError("");
      if (!result.user) {
        setUser(null);
        router.replace(`/admin/login?next=${encodeURIComponent(path)}`);
      } else setUser(result.user);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [path, router]);
  useEffect(() => {
    if (isLogin) return;
    let alive = true;
    api<SessionResponse>("/api/auth/me")
      .then((result) => {
        if (!alive) return;
        setError("");
        if (result.user) setUser(result.user);
        else {
          setUser(null);
          router.replace(`/admin/login?next=${encodeURIComponent(path)}`);
        }
      })
      .catch((err) => {
        if (alive) setError(errorMessage(err));
      });
    const expired = () => {
      setUser(null);
      router.replace(`/admin/login?next=${encodeURIComponent(path)}`);
    };
    window.addEventListener("narvan:session-expired", expired);
    return () => {
      alive = false;
      window.removeEventListener("narvan:session-expired", expired);
    };
  }, [isLogin, path, router]);
  async function logout() {
    setLogoutBusy(true);
    try {
      await api("/api/auth/logout", { method: "POST" });
      setUser(null);
      router.replace("/admin/login");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLogoutBusy(false);
    }
  }
  if (isLogin) return <>{children}</>;
  if (!user)
    return (
      <main id="main" className="container auth-loading">
        {error ? (
          <ErrorNotice message={error} retry={() => void loadSession()} />
        ) : (
          <Loading label="در حال بررسی نشست کارکنان…" />
        )}
      </main>
    );
  const ownerPage = navigation.some((item) => item.owner && path === item.href);
  return (
    <StaffContext value={user}>
      <div className="admin-shell">
        <aside className={`admin-sidebar ${mobile ? "mobile-open" : ""}`} aria-label="منوی مدیریت">
          <div className="sidebar-brand">
            <Brand small />
            <button
              className="icon-button mobile-nav-close"
              aria-label="بستن منوی مدیریت"
              onClick={() => setMobile(false)}
            >
              <X size={20} />
            </button>
          </div>
          <span className="sidebar-caption">فضای مدیریت رستوران</span>
          <nav>
            {navigation
              .filter((item) => !item.owner || user.role === "owner")
              .map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={path === item.href ? "page" : undefined}
                  onClick={() => setMobile(false)}
                >
                  <item.icon size={20} />
                  {item.label}
                </Link>
              ))}
          </nav>
          <div className="sidebar-bottom">
            <span className="avatar">{user.displayName.slice(0, 1)}</span>
            <div>
              <strong>{user.displayName}</strong>
              <small>{user.role === "owner" ? "مدیر رستوران" : "حسابدار"}</small>
            </div>
            <button
              className="icon-button"
              aria-label="خروج از حساب"
              disabled={logoutBusy}
              onClick={() => void logout()}
            >
              <LogOut size={18} />
            </button>
          </div>
        </aside>
        {mobile ? (
          <button
            className="sidebar-backdrop"
            aria-label="بستن منو"
            onClick={() => setMobile(false)}
          />
        ) : null}
        <div className="admin-main">
          <header className="admin-topbar">
            <button
              className="icon-button mobile-nav-toggle"
              aria-label="بازکردن منوی مدیریت"
              onClick={() => setMobile(true)}
            >
              <Menu size={23} />
            </button>
            <span>
              نارون <span className="subtle">/ پنل مدیریت</span>
            </span>
            <Link className="text-button" href="/" target="_blank" rel="noopener">
              مشاهدهٔ منو <ArrowUpLeft size={17} />
            </Link>
          </header>
          <main id="main" className="admin-content">
            {error ? <ErrorNotice message={error} /> : null}
            {ownerPage && user.role !== "owner" ? (
              <ErrorNotice message="این بخش فقط برای مدیر رستوران در دسترس است." />
            ) : (
              children
            )}
          </main>
          <footer className="admin-footer">نارون؛ مدیریت یک تجربهٔ خوش‌طعم</footer>
        </div>
      </div>
    </StaffContext>
  );
}
