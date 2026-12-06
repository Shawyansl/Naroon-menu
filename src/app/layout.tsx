import type { Metadata } from "next";
import { CustomerProvider } from "@/components/customer-session";
import "@fontsource/vazirmatn/400.css";
import "@fontsource/vazirmatn/500.css";
import "@fontsource/vazirmatn/700.css";
import "./globals.css";
export const metadata: Metadata = {
  title: { default: "نارون | یک میز، چند طعم خوب", template: "%s | نارون" },
  description: "منوی رستوران نارون؛ غذای دلخواهتان را انتخاب کنید و سر میز سفارش بدهید.",
  robots: { index: false, follow: false },
};
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="fa" dir="rtl" data-scroll-behavior="smooth">
      <body>
        <a className="skip-link" href="#main">
          رفتن به محتوای اصلی
        </a>
        <CustomerProvider>{children}</CustomerProvider>
      </body>
    </html>
  );
}
