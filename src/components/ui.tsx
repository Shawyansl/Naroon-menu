"use client";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { Leaf, Minus, Plus, RefreshCw, X, ShoppingBag } from "lucide-react";
import Link from "next/link";
import { number, statusLabel } from "@/lib/format";
import type { OrderStatus, PaymentStatus } from "@/lib/contracts";
export function Brand({ small = false }: { small?: boolean }) {
  return (
    <Link href="/" className={`brand ${small ? "brand-small" : ""}`} aria-label="نارون، صفحهٔ منو">
      <span className="brand-mark">
        <Leaf size={29} strokeWidth={1.4} />
      </span>
      <span>
        <strong>نارون</strong>
        <small>خوش‌طعم، مثل یک دورهمی</small>
      </span>
    </Link>
  );
}
export function Dialog({
  open,
  onClose,
  title,
  children,
  className = "",
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  className?: string;
  footer?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!open || !dialog) return;
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      dialog.close();
      document.body.style.overflow = overflow;
      previous?.focus();
    };
  }, [open]);
  return (
    <dialog
      ref={ref}
      className={`dialog ${className}`}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          const rect = event.currentTarget.getBoundingClientRect();
          if (
            event.clientX < rect.left ||
            event.clientX > rect.right ||
            event.clientY < rect.top ||
            event.clientY > rect.bottom
          )
            onClose();
        }
      }}
    >
      <header className="dialog-header">
        <h2 id={id}>{title}</h2>
        <button className="icon-button" type="button" aria-label="بستن" onClick={onClose}>
          <X size={21} />
        </button>
      </header>
      <div className="dialog-body">{children}</div>
      {footer ? <footer className="dialog-footer">{footer}</footer> : null}
    </dialog>
  );
}
export function Quantity({
  name,
  value,
  onChange,
  disabled = false,
}: {
  name: string;
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
}) {
  return (
    <div className="quantity">
      <button
        type="button"
        disabled={disabled || value >= 20}
        aria-label={`افزایش تعداد ${name}`}
        onClick={() => onChange(value + 1)}
      >
        <Plus size={16} />
      </button>
      <span aria-live="polite">{number(value)}</span>
      <button
        type="button"
        disabled={disabled || value <= 0}
        aria-label={`کاهش تعداد ${name}`}
        onClick={() => onChange(value - 1)}
      >
        <Minus size={16} />
      </button>
    </div>
  );
}
export function Status({ status }: { status: OrderStatus }) {
  return <span className={`badge status-${status}`}>{statusLabel(status)}</span>;
}
export function Payment({ value }: { value: PaymentStatus }) {
  return (
    <span className={`badge ${value === "paid" ? "status-delivered" : "status-pending"}`}>
      {value === "paid" ? "پرداخت‌شده" : "پرداخت‌نشده"}
    </span>
  );
}
export function ErrorNotice({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <div className="notice error-notice" role="alert">
      <span>{message}</span>
      {retry ? (
        <button className="text-button" type="button" onClick={retry}>
          <RefreshCw size={16} /> تلاش مجدد
        </button>
      ) : null}
    </div>
  );
}
export function Empty({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <ShoppingBag size={36} strokeWidth={1.2} />
      <h3>{title}</h3>
      {description ? <p>{description}</p> : null}
      {children}
    </div>
  );
}
export function Loading({ label = "در حال دریافت اطلاعات…" }: { label?: string }) {
  return (
    <div className="loading" role="status">
      <span className="spinner" />
      {label}
    </div>
  );
}
