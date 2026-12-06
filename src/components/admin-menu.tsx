"use client";
/* eslint-disable @next/next/no-img-element */
import { useEffect, useState } from "react";
import { Check, Edit3, LayoutGrid, Plus, Search, UtensilsCrossed } from "lucide-react";
import { api, errorMessage, usePolling } from "@/lib/client";
import { money, number } from "@/lib/format";
import type { AdminCategory, AdminMenuItem, AdminMenuResponse, AdminTable } from "@/lib/contracts";
import { Dialog, Empty, ErrorNotice, Loading } from "./ui";
type Editor =
  | { type: "item"; value: AdminMenuItem | null }
  | { type: "category"; value: AdminCategory | null }
  | { type: "table"; value: AdminTable | null };
export function AdminMenu() {
  const { data, error, refresh } = usePolling<AdminMenuResponse>("/api/admin/menu", 30000);
  const [tab, setTab] = useState<"item" | "category" | "table">("item");
  const [search, setSearch] = useState("");
  const [editor, setEditor] = useState<Editor | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toggling, setToggling] = useState<string | null>(null);
  const [saveError, setSaveError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (!dirty) return;
    const leave = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, [dirty]);
  function open(value: Editor) {
    setEditor(value);
    setDirty(false);
    setSaveError("");
  }
  function close() {
    if (busy) return;
    if (dirty && !window.confirm("تغییرات ذخیره نشده‌اند. بدون ذخیره خارج می‌شوید؟")) return;
    setEditor(null);
    setDirty(false);
  }
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || busy) return;
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) || "").trim();
    const common = {
      name: text("name"),
      sortOrder: Number(form.get("sortOrder") || 0),
      isActive: form.has("isActive"),
    };
    const body =
      editor.type === "item"
        ? {
            ...common,
            categoryId: text("categoryId"),
            description: text("description"),
            price: Number(form.get("price")),
            imageUrl: text("imageUrl"),
            tags: text("tags")
              .split("،")
              .map((tag) => tag.trim())
              .filter(Boolean),
            isAvailable: form.has("isAvailable"),
          }
        : editor.type === "category"
          ? { ...common, description: text("description") }
          : common;
    const endpoint =
      editor.type === "table"
        ? "/api/admin/tables"
        : `/api/admin/menu/${editor.type === "item" ? "items" : "categories"}`;
    setBusy(true);
    setSaveError("");
    try {
      await api(`${endpoint}${editor.value ? `/${encodeURIComponent(editor.value.id)}` : ""}`, {
        method: editor.value ? "PATCH" : "POST",
        body: JSON.stringify(body),
      });
      setDirty(false);
      setEditor(null);
      setNotice("تغییرات ذخیره شد.");
      refresh();
    } catch (err) {
      setSaveError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  async function toggleStock(item: AdminMenuItem) {
    if (toggling) return;
    setToggling(item.id);
    setNotice("");
    try {
      await api(`/api/admin/menu/items/${encodeURIComponent(item.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ isAvailable: !item.isAvailable }),
      });
      setNotice("موجودی غذا ذخیره شد.");
      refresh();
    } catch (err) {
      setNotice("");
      setSaveError(errorMessage(err));
    } finally {
      setToggling(null);
    }
  }
  const label = tab === "item" ? "غذا" : tab === "category" ? "دسته" : "میز";
  const items =
    data?.items.filter((item) => `${item.name} ${item.description}`.includes(search.trim())) || [];
  return (
    <>
      <div className="admin-page-title">
        <div>
          <span className="eyebrow">جزئیات یک تجربهٔ خوب</span>
          <h1>منو و میزها</h1>
          <p>طعم‌ها، قیمت‌ها و فضای میزبانی را مدیریت کنید.</p>
        </div>
        <button
          className="button button-primary"
          disabled={!data}
          onClick={() =>
            open(
              tab === "item"
                ? { type: "item", value: null }
                : tab === "category"
                  ? { type: "category", value: null }
                  : { type: "table", value: null },
            )
          }
        >
          <Plus size={18} /> افزودن {label}
        </button>
      </div>
      <div className="management-tabs" aria-label="بخش‌های مدیریت منو">
        {(
          [
            { id: "item", name: "غذاها" },
            { id: "category", name: "دسته‌بندی‌ها" },
            { id: "table", name: "میزها" },
          ] as const
        ).map((value) => (
          <button
            key={value.id}
            aria-pressed={tab === value.id}
            onClick={() => {
              setTab(value.id);
              setSearch("");
              setSaveError("");
            }}
          >
            {value.name}
          </button>
        ))}
      </div>
      {error ? <ErrorNotice message={error} retry={refresh} /> : null}
      {saveError && !editor ? <ErrorNotice message={saveError} /> : null}
      {notice ? (
        <div className="notice success-notice" role="status">
          {notice}
        </div>
      ) : null}
      {!data && !error ? <Loading /> : null}
      {data ? (
        <>
          {tab === "item" ? (
            <>
              <label className="search-field management-search">
                <Search size={18} />
                <span className="sr-only">جست‌وجوی غذا</span>
                <input
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="جست‌وجو در غذاها…"
                />
              </label>
              <div className="management-list">
                {items.map((item) => (
                  <article
                    className={`management-row ${!item.isActive ? "inactive-row" : ""}`}
                    key={item.id}
                  >
                    <img
                      src={item.imageUrl}
                      alt=""
                      width={72}
                      height={66}
                      loading="lazy"
                      onError={(event) => {
                        event.currentTarget.style.visibility = "hidden";
                      }}
                    />
                    <div className="management-info">
                      <h3>{item.name}</h3>
                      <p>
                        {data.categories.find((category) => category.id === item.categoryId)?.name}
                      </p>
                      {!item.isActive ? <span className="badge">غیرفعال در منو</span> : null}
                    </div>
                    <strong className="management-price">{money(item.price)}</strong>
                    <button
                      className={`button button-small ${item.isAvailable ? "button-outline" : "button-danger-outline"}`}
                      disabled={!!toggling}
                      onClick={() => void toggleStock(item)}
                      aria-label={`تغییر موجودی ${item.name}`}
                    >
                      {toggling === item.id
                        ? "در حال ذخیره…"
                        : item.isAvailable
                          ? "موجود"
                          : "ناموجود"}
                    </button>
                    <button
                      className="button button-outline"
                      onClick={() => open({ type: "item", value: item })}
                      aria-label={`ویرایش ${item.name}`}
                    >
                      <Edit3 size={15} />
                      ویرایش
                    </button>
                  </article>
                ))}
              </div>
              {!items.length ? (
                <Empty
                  title="غذایی برای نمایش نیست"
                  description="اولین غذا را اضافه کنید یا جست‌وجو را تغییر دهید."
                />
              ) : null}
            </>
          ) : tab === "category" ? (
            <div className="management-list">
              {data.categories.map((category) => (
                <article
                  className={`management-row ${!category.isActive ? "inactive-row" : ""}`}
                  key={category.id}
                >
                  <span className="stat-icon">
                    <LayoutGrid size={24} />
                  </span>
                  <div className="management-info">
                    <h3>{category.name}</h3>
                    <p>
                      {category.description ||
                        `${number(data.items.filter((item) => item.categoryId === category.id).length)} غذا در این دسته`}
                    </p>
                  </div>
                  <span className={`badge ${category.isActive ? "status-delivered" : ""}`}>
                    {category.isActive ? "فعال" : "غیرفعال"}
                  </span>
                  <button
                    className="button button-outline"
                    onClick={() => open({ type: "category", value: category })}
                    aria-label={`ویرایش دسته ${category.name}`}
                  >
                    <Edit3 size={15} />
                    ویرایش
                  </button>
                </article>
              ))}
              {!data.categories.length ? (
                <Empty
                  title="هنوز دسته‌ای نساخته‌اید"
                  description="برای شروع، دسته‌بندی غذاها را بسازید."
                />
              ) : null}
            </div>
          ) : (
            <>
              <div className="notice">
                مشتری پس از اسکن QR مشترک، میز خود را از بین میزهای فعال انتخاب می‌کند. میز غیرفعال
                برای سفارش جدید نمایش داده نمی‌شود.
              </div>
              <div className="management-list">
                {data.tables.map((table) => (
                  <article
                    className={`management-row ${!table.isActive ? "inactive-row" : ""}`}
                    key={table.id}
                  >
                    <span className="stat-icon">
                      <UtensilsCrossed size={23} />
                    </span>
                    <div className="management-info">
                      <h3>{table.name}</h3>
                      <p>ترتیب نمایش: {number(table.sortOrder)}</p>
                    </div>
                    <span className={`badge ${table.isActive ? "status-delivered" : ""}`}>
                      {table.isActive ? "فعال" : "غیرفعال"}
                    </span>
                    <button
                      className="button button-outline"
                      onClick={() => open({ type: "table", value: table })}
                      aria-label={`ویرایش ${table.name}`}
                    >
                      <Edit3 size={15} />
                      ویرایش
                    </button>
                  </article>
                ))}
                {!data.tables.length ? (
                  <Empty
                    title="هنوز میزی تعریف نشده است"
                    description="برای ثبت سفارش مشتریان، حداقل یک میز فعال اضافه کنید."
                  />
                ) : null}
              </div>
            </>
          )}
        </>
      ) : null}
      <Dialog
        open={!!editor}
        onClose={close}
        title={
          editor
            ? `${editor.value ? "ویرایش" : "افزودن"} ${editor.type === "item" ? "غذا" : editor.type === "category" ? "دسته‌بندی" : "میز"}`
            : "ویرایش"
        }
      >
        {editor ? (
          <form
            key={`${editor.type}-${editor.value?.id || "new"}`}
            className="editor-form"
            onSubmit={save}
            onChange={() => setDirty(true)}
          >
            <label htmlFor="entity-name">
              {editor.type === "item"
                ? "نام غذا"
                : editor.type === "category"
                  ? "نام دسته"
                  : "نام میز"}
            </label>
            <input
              id="entity-name"
              name="name"
              required
              maxLength={100}
              defaultValue={editor.value?.name || ""}
            />
            {editor.type !== "table" ? (
              <>
                <label htmlFor="entity-description">
                  توضیحات {editor.type === "item" ? "غذا" : "دسته"}
                </label>
                <textarea
                  id="entity-description"
                  name="description"
                  required={editor.type === "item"}
                  maxLength={1000}
                  rows={3}
                  defaultValue={editor.value?.description || ""}
                />
              </>
            ) : null}
            {editor.type === "item" ? (
              <>
                <div className="form-grid">
                  <div>
                    <label htmlFor="item-category">دسته‌بندی</label>
                    <select
                      required
                      name="categoryId"
                      id="item-category"
                      defaultValue={editor.value?.categoryId || ""}
                    >
                      <option value="">انتخاب دسته</option>
                      {data?.categories.map((category) => (
                        <option value={category.id} key={category.id}>
                          {category.name}
                          {!category.isActive ? " (غیرفعال)" : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="item-price">قیمت (تومان)</label>
                    <input
                      id="item-price"
                      name="price"
                      type="number"
                      dir="ltr"
                      inputMode="numeric"
                      min={1}
                      max={100000000}
                      step={1}
                      required
                      defaultValue={editor.value?.price || ""}
                    />
                  </div>
                </div>
                <label htmlFor="item-image">آدرس تصویر</label>
                <input
                  id="item-image"
                  name="imageUrl"
                  type="text"
                  dir="ltr"
                  maxLength={2048}
                  required
                  defaultValue={editor.value?.imageUrl || ""}
                  placeholder="https://…"
                />
                <small>لینک HTTPS یا مسیر تصویر محلی مانند /images/pizza.jpg وارد کنید.</small>
                <label htmlFor="item-tags">برچسب‌ها (اختیاری)</label>
                <input
                  id="item-tags"
                  name="tags"
                  maxLength={300}
                  defaultValue={editor.value?.tags.join("، ") || ""}
                  placeholder="محبوب، پیشنهاد سرآشپز"
                />
                <small>برچسب‌ها را با ویرگول فارسی «،» جدا کنید.</small>
              </>
            ) : null}
            <label htmlFor="entity-sort">ترتیب نمایش</label>
            <input
              name="sortOrder"
              id="entity-sort"
              type="number"
              dir="ltr"
              min={0}
              step={1}
              max={10000}
              defaultValue={editor.value?.sortOrder || 0}
            />
            <div className="form-checkboxes">
              <label className="checkbox-label">
                <input
                  name="isActive"
                  type="checkbox"
                  defaultChecked={editor.value?.isActive ?? true}
                />
                فعال و قابل نمایش
              </label>
              {editor.type === "item" ? (
                <label className="checkbox-label">
                  <input
                    name="isAvailable"
                    type="checkbox"
                    defaultChecked={editor.value?.isAvailable ?? true}
                  />
                  موجود و قابل سفارش
                </label>
              ) : null}
            </div>
            <div className="notice">
              غیرفعال‌کردن، این{" "}
              {editor.type === "item"
                ? "غذا"
                : editor.type === "category"
                  ? "دسته و غذاهای آن"
                  : "میز"}{" "}
              را از انتخاب‌های جدید مشتری حذف می‌کند. رسیدهای قبلی حفظ می‌شوند.
            </div>
            {saveError ? <ErrorNotice message={saveError} /> : null}
            <div className="form-actions">
              <button className="button button-primary" disabled={busy} type="submit">
                {busy ? (
                  "در حال ذخیره…"
                ) : (
                  <>
                    <Check size={18} />
                    ذخیرهٔ تغییرات
                  </>
                )}
              </button>
              <button
                className="button button-outline"
                disabled={busy}
                type="button"
                onClick={close}
              >
                انصراف
              </button>
            </div>
          </form>
        ) : null}
      </Dialog>
    </>
  );
}
