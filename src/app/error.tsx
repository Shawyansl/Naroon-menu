"use client";
import { Brand, ErrorNotice } from "@/components/ui";
export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main id="main" className="receipt-wrap">
      <Brand />
      <div className="empty">
        <h1>دریافت صفحه انجام نشد.</h1>
        <p>دوباره تلاش کنید؛ در صورت تداوم مشکل با صندوق هماهنگ کنید.</p>
        <ErrorNotice message="خطایی در نمایش صفحه رخ داده است." retry={reset} />
      </div>
    </main>
  );
}
