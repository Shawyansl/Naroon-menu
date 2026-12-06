"use client";
/* eslint-disable @next/next/no-img-element */
import { useEffect, useState } from "react";
import { Download, ExternalLink, QrCode } from "lucide-react";
import { Brand, ErrorNotice, Loading } from "./ui";
export function AdminQR() {
  const [url, setUrl] = useState("");
  const [png, setPng] = useState("");
  const [svg, setSvg] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    async function generate() {
      try {
        const QR = await import("qrcode");
        const content = `${window.location.origin}/`;
        const options = {
          errorCorrectionLevel: "M" as const,
          margin: 3,
          width: 900,
          color: { dark: "#292620", light: "#ffffff" },
        };
        const [pngValue, svgValue] = await Promise.all([
          QR.toDataURL(content, options),
          QR.toString(content, { ...options, type: "svg" }),
        ]);
        if (alive) {
          setUrl(content);
          setPng(pngValue);
          setSvg(svgValue);
        }
      } catch {
        if (alive) setError("ساخت کد QR انجام نشد. صفحه را دوباره باز کنید.");
      }
    }
    void generate();
    return () => {
      alive = false;
    };
  }, []);
  function downloadSvg() {
    const objectUrl = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = "narvan-menu-qr.svg";
    link.click();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }
  return (
    <>
      <div className="admin-page-title">
        <div>
          <span className="eyebrow">اولین قدم، یک اسکن ساده</span>
          <h1>کد QR منو</h1>
          <p>یک کد مشترک برای تمام میزهای رستوران.</p>
        </div>
        <span className="stat-icon">
          <QrCode size={25} />
        </span>
      </div>
      {error ? <ErrorNotice message={error} /> : null}
      <div className="qr-layout">
        <div>
          <div className="qr-card">
            <Brand />
            {png ? (
              <img src={png} width={230} height={230} alt="کد QR مشترک منوی رستوران نارون" />
            ) : !error ? (
              <Loading label="در حال ساخت کد QR…" />
            ) : null}
            <h2>منو همین‌جاست.</h2>
            <p>
              دوربین گوشی را روی کد بگیرید،
              <br />
              غذای دلخواهتان را انتخاب کنید.
            </p>
            {url ? (
              <div className="qr-url">
                <bdi>{url}</bdi>
              </div>
            ) : null}
          </div>
          <div className="qr-buttons">
            <button className="button button-primary" disabled={!svg} onClick={downloadSvg}>
              <Download size={17} />
              دریافت SVG برای چاپ
            </button>
            <a
              className="button button-outline"
              href={png || undefined}
              download="narvan-menu-qr.png"
              aria-disabled={!png}
              onClick={(event) => {
                if (!png) event.preventDefault();
              }}
            >
              <Download size={17} />
              دریافت PNG
            </a>
          </div>
        </div>
        <div className="qr-help">
          <h2>خوش‌آمدگویی روی هر میز.</h2>
          <p>
            این کد مشتری را مستقیم به صفحهٔ منو می‌برد. مشتری پیش از ثبت سفارش، شمارهٔ میز را خودش
            انتخاب می‌کند.
          </p>
          <ol>
            <li>فایل SVG را برای چاپ باکیفیت دریافت کنید.</li>
            <li>کد را با حاشیهٔ سفید و کنتراست مناسب چاپ کنید.</li>
            <li>پیش از قرار دادن روی میز، با گوشی اسکن و بررسی کنید.</li>
          </ol>
          <div className="notice warning-notice">
            QR آدرس همین سایت را نگه می‌دارد. نسخهٔ نهایی چاپ را پس از استقرار روی آدرس اصلی رستوران
            دریافت کنید؛ آدرس محلی روی گوشی مهمانان باز نمی‌شود.
          </div>
          {url ? (
            <a className="text-button" href={url} target="_blank" rel="noopener">
              باز کردن مقصد QR <ExternalLink size={16} />
            </a>
          ) : null}
        </div>
      </div>
    </>
  );
}
