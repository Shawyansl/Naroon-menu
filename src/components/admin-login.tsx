"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Eye, EyeOff, Leaf, LockKeyhole } from "lucide-react";
import { api, errorMessage } from "@/lib/client";
import type { LoginResponse } from "@/lib/contracts";
import { Brand, ErrorNotice } from "./ui";
export function AdminLogin() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function login(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await api<LoginResponse>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ username: username.trim(), password }),
      });
      setPassword("");
      const next = new URLSearchParams(location.search).get("next");
      const allowed =
        result.user.role === "owner"
          ? ["/admin", "/admin/menu", "/admin/team", "/admin/qr"]
          : ["/admin"];
      router.replace(next && allowed.includes(next) ? next : "/admin");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="login-page">
      <div className="login-art">
        <Leaf size={90} strokeWidth={0.7} />
        <span className="eyebrow">رستوران نارون</span>
        <h2>
          پشت هر میز خوب،
          <br />
          یک تیم خوب است.
        </h2>
        <p>به فضای مدیریت نارون خوش آمدید.</p>
        <span className="login-art-foot">طعمِ خوبِ کنار هم بودن</span>
      </div>
      <main id="main" className="login-main">
        <Brand />
        <div className="login-form-wrap">
          <span className="login-lock">
            <LockKeyhole size={23} />
          </span>
          <h1>خوش برگشتید.</h1>
          <p className="subtle">برای رسیدگی به سفارش‌ها وارد حساب خود شوید.</p>
          <form onSubmit={login}>
            <label htmlFor="username">نام کاربری</label>
            <input
              id="username"
              autoComplete="username"
              autoCapitalize="none"
              dir="ltr"
              required
              maxLength={100}
              value={username}
              onChange={(event) => setUsername(event.target.value)}
            />
            <label htmlFor="password">گذرواژه</label>
            <div className="password-field">
              <input
                id="password"
                type={show ? "text" : "password"}
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                dir="ltr"
              />
              <button
                className="icon-button"
                type="button"
                aria-label={show ? "پنهان‌کردن گذرواژه" : "نمایش گذرواژه"}
                aria-pressed={show}
                onClick={() => setShow((value) => !value)}
              >
                {show ? <EyeOff size={19} /> : <Eye size={19} />}
              </button>
            </div>
            {error ? <ErrorNotice message={error} /> : null}
            <button className="button button-primary full-width" type="submit" disabled={busy}>
              {busy ? (
                <>
                  <span className="spinner" />
                  در حال ورود…
                </>
              ) : (
                <>
                  ورود به پنل <ArrowLeft size={18} />
                </>
              )}
            </button>
          </form>
          <Link className="text-button return-menu" href="/">
            <ArrowRight size={16} /> بازگشت به منوی رستوران
          </Link>
        </div>
        <p className="login-bottom">دسترسی این بخش ویژهٔ کارکنان رستوران است.</p>
      </main>
    </div>
  );
}
