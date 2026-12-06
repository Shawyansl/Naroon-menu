import Link from "next/link";
import { Brand } from "@/components/ui";
export default function NotFound() {
  return (
    <main id="main" className="receipt-wrap">
      <Brand />
      <div className="empty">
        <span className="eyebrow">۴۰۴</span>
        <h1>این صفحه پیدا نشد.</h1>
        <p>از منوی رستوران، انتخاب خوشمزه‌تان را شروع کنید.</p>
        <Link className="button button-primary" href="/">
          بازگشت به منو
        </Link>
      </div>
    </main>
  );
}
