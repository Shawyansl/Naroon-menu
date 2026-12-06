"use client";
import { useEffect, useId, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, KeyRound, Smartphone } from "lucide-react";
import { api, ApiError, errorMessage } from "@/lib/client";
import { number } from "@/lib/format";
import type { CustomerSessionResponse, OtpChallengeResponse } from "@/lib/contracts";
import { customerPhone, useCustomer } from "./customer-session";
import { ErrorNotice } from "./ui";
function latinDigits(value: string) {
  return value
    .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));
}
export function CustomerLogin({
  embedded = false,
  onSuccess,
}: {
  embedded?: boolean;
  onSuccess?: () => void;
}) {
  const { authenticated } = useCustomer();
  const id = useId();
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [challenge, setChallenge] = useState<OtpChallengeResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(0);
  const [blockedUntil, setBlockedUntil] = useState(0);
  const phoneRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);
  useEffect(() => {
    if (!challenge && !blockedUntil) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [challenge, blockedUntil]);
  const resendSeconds = Math.max(
    0,
    Math.ceil(
      (Math.max(challenge ? new Date(challenge.resendAt).getTime() : 0, blockedUntil) - now) / 1000,
    ),
  );
  const expiresSeconds = challenge
    ? Math.max(0, Math.ceil((new Date(challenge.expiresAt).getTime() - now) / 1000))
    : 0;
  async function requestCode() {
    if (inFlight.current || resendSeconds > 0) return;
    const normalized = latinDigits(phone).replace(/[\s()-]/g, "");
    if (!/^(09\d{9}|\+?989\d{9})$/.test(normalized)) {
      setError("شمارهٔ موبایل معتبر وارد کنید؛ مثلاً ۰۹۱۲۳۴۵۶۷۸۹.");
      phoneRef.current?.focus();
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await api<OtpChallengeResponse>("/api/customer/otp/request", {
        method: "POST",
        body: JSON.stringify({ phone: normalized }),
      });
      setChallenge(result);
      setCode("");
      setNow(Date.now());
      setBlockedUntil(0);
    } catch (err) {
      setError(errorMessage(err));
      if (err instanceof ApiError && err.status === 429) {
        const current = Date.now();
        setNow(current);
        setBlockedUntil(
          current + (err.retryAfter && err.retryAfter > 0 ? err.retryAfter : 60) * 1000,
        );
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  async function verifyCode() {
    if (!challenge || inFlight.current || !expiresSeconds) return;
    const normalized = latinDigits(code).trim();
    if (!/^\d{6}$/.test(normalized)) {
      setError("کد شش‌رقمی را کامل وارد کنید.");
      codeRef.current?.focus();
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await api<CustomerSessionResponse>("/api/customer/otp/verify", {
        method: "POST",
        body: JSON.stringify({ challengeId: challenge.challengeId, code: normalized }),
      });
      if (!result.customer) throw new Error("ورود تأیید نشد؛ دوباره تلاش کنید.");
      setCode("");
      authenticated(result.customer);
      onSuccess?.();
    } catch (err) {
      setError(errorMessage(err));
      codeRef.current?.focus();
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  async function submit(event?: React.FormEvent) {
    event?.preventDefault();
    if (challenge) await verifyCode();
    else await requestCode();
  }
  const Wrapper = embedded ? "div" : "form";
  return (
    <Wrapper
      className="customer-login"
      onSubmit={embedded ? undefined : submit}
      aria-label="ورود با شمارهٔ موبایل"
    >
      <div className="customer-login-heading">
        <span className="login-lock">
          {challenge ? <KeyRound size={22} /> : <Smartphone size={22} />}
        </span>
        <div>
          <h3>{challenge ? "کد ورود را وارد کنید" : "سفارش‌هایتان همیشه همراه شما"}</h3>
          <p>
            {challenge ? (
              <>
                برای شمارهٔ <bdi>{customerPhone(latinDigits(phone).replace(/\s/g, ""))}</bdi>
              </>
            ) : (
              "شمارهٔ موبایل خود را تأیید کنید تا رسید و سفارش‌های قبلی‌تان را داشته باشید."
            )}
          </p>
        </div>
      </div>
      {challenge ? (
        <>
          <label htmlFor={`${id}-code`}>کد تأیید شش‌رقمی</label>
          <input
            ref={codeRef}
            id={`${id}-code`}
            name="one-time-code"
            className="otp-input"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            dir="ltr"
            maxLength={6}
            value={code}
            onChange={(event) =>
              setCode(latinDigits(event.target.value).replace(/\D/g, "").slice(0, 6))
            }
            onKeyDown={(event) => {
              if (embedded && event.key === "Enter") {
                event.preventDefault();
                void verifyCode();
              }
            }}
            aria-invalid={!!error}
            aria-describedby={error ? `${id}-error` : `${id}-expiry`}
            disabled={busy}
          />
          <p
            id={`${id}-expiry`}
            className={`otp-expiry ${expiresSeconds === 0 ? "form-error" : ""}`}
            role="status"
          >
            {expiresSeconds > 0
              ? `اعتبار کد: ${number(Math.floor(expiresSeconds / 60))}:${String(expiresSeconds % 60)
                  .padStart(2, "0")
                  .replace(/\d/g, (digit) => number(Number(digit)))}`
              : "اعتبار کد تمام شده است؛ کد تازه بگیرید."}
          </p>
          {challenge.delivery === "local" ? (
            <div className="notice warning-notice local-sms-notice">
              <strong>این نسخه آزمایشی است.</strong>
              <p>
                ارسال پیامک واقعی هنوز فعال نیست. برای ورود آزمایشی با مسئول راه‌اندازی هماهنگ کنید.
              </p>
            </div>
          ) : (
            <p className="subtle">کد به شمارهٔ موبایل شما پیامک شده است.</p>
          )}
        </>
      ) : (
        <>
          <label htmlFor={`${id}-phone`}>شمارهٔ موبایل</label>
          <input
            ref={phoneRef}
            id={`${id}-phone`}
            name="tel"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            dir="ltr"
            placeholder="۰۹۱۲۳۴۵۶۷۸۹"
            maxLength={20}
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            onKeyDown={(event) => {
              if (embedded && event.key === "Enter") {
                event.preventDefault();
                void requestCode();
              }
            }}
            aria-invalid={!!error}
            aria-describedby={error ? `${id}-error` : undefined}
            disabled={busy}
          />
        </>
      )}
      {error ? (
        <div id={`${id}-error`}>
          <ErrorNotice message={error} />
        </div>
      ) : null}
      <button
        className="button button-primary full-width"
        type={embedded ? "button" : "submit"}
        onClick={embedded ? () => void submit() : undefined}
        disabled={busy || (challenge ? expiresSeconds === 0 : resendSeconds > 0)}
      >
        {busy ? (
          <>
            <span className="spinner" />
            {challenge ? "در حال تأیید…" : "در حال درخواست کد…"}
          </>
        ) : challenge ? (
          <>
            تأیید و ورود <ArrowLeft size={17} />
          </>
        ) : resendSeconds > 0 ? (
          `تلاش دوباره تا ${number(resendSeconds)} ثانیه`
        ) : (
          <>
            دریافت کد ورود <ArrowLeft size={17} />
          </>
        )}
      </button>
      {challenge ? (
        <div className="otp-alternatives">
          <button
            type="button"
            className="text-button"
            disabled={busy}
            onClick={() => {
              setChallenge(null);
              setCode("");
              setError("");
            }}
          >
            <ArrowRight size={15} />
            تغییر شماره
          </button>
          <button
            type="button"
            className="text-button"
            disabled={busy || resendSeconds > 0}
            onClick={() => void requestCode()}
          >
            {resendSeconds > 0 ? `ارسال مجدد تا ${number(resendSeconds)} ثانیه` : "ارسال دوبارهٔ کد"}
          </button>
        </div>
      ) : (
        <p className="subtle customer-login-note">
          مرور منو آزاد است. ورود فقط برای ثبت و پیگیری سفارش انجام می‌شود.
        </p>
      )}
    </Wrapper>
  );
}
