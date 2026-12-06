"use client";
/* eslint-disable @next/next/no-img-element */
import { useEffect, useRef, useState } from "react";
import {
  Check,
  Edit3,
  ImagePlus,
  LayoutGrid,
  Plus,
  Search,
  Truck,
  Upload,
  UtensilsCrossed,
} from "lucide-react";
import { api, errorMessage, usePolling } from "@/lib/client";
import { money, number } from "@/lib/format";
import type {
  AdminCategory,
  AdminMenuItem,
  AdminMenuResponse,
  AdminTable,
  ImageUploadResponse,
  RestaurantResponse,
} from "@/lib/contracts";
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
  const [uploading, setUploading] = useState(false);
  const [imageReady, setImageReady] = useState(false);
  const [feeBusy, setFeeBusy] = useState(false);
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
    setImageReady(value.type === "item" && !!value.value?.imageUrl);
    setDirty(false);
    setSaveError("");
  }
  function close() {
    if (busy || uploading) return;
    if (dirty && !window.confirm("تغییرات ذخیره نشده‌اند. بدون ذخیره خارج می‌شوید؟")) return;
    setEditor(null);
    setDirty(false);
  }
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || busy || uploading) return;
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) || "").trim();
    if (editor.type === "item" && !text("imageUrl")) {
      setSaveError("یک عکس برای غذا انتخاب و بارگذاری کنید.");
      return;
    }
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
  async function saveDeliveryFee(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (feeBusy) return;
    const form = new FormData(event.currentTarget);
    const fee = Number(form.get("deliveryFee"));
    if (!Number.isInteger(fee) || fee < 0 || fee > 100000000) {
      setSaveError("هزینهٔ پیک را به تومان و بدون اعشار وارد کنید.");
      return;
    }
    setFeeBusy(true);
    setSaveError("");
    try {
      await api<RestaurantResponse>("/api/admin/restaurant", {
        method: "PATCH",
        body: JSON.stringify({ deliveryFee: fee }),
      });
      setNotice("هزینهٔ پیک ذخیره شد.");
      refresh();
    } catch (err) {
      setSaveError(errorMessage(err));
    } finally {
      setFeeBusy(false);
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
          <form className="delivery-fee-settings" onSubmit={saveDeliveryFee}>
            <span className="stat-icon">
              <Truck size={23} />
            </span>
            <div>
              <h2>ارسال با پیک</h2>
              <p>این مبلغ پیش از ثبت سفارش به مشتری نمایش داده می‌شود.</p>
            </div>
            <label htmlFor="delivery-fee">
              هزینهٔ پیک (تومان)
              <input
                key={data.restaurant.deliveryFee}
                id="delivery-fee"
                name="deliveryFee"
                type="number"
                dir="ltr"
                inputMode="numeric"
                min={0}
                max={100000000}
                step={1}
                required
                defaultValue={data.restaurant.deliveryFee}
                disabled={feeBusy}
              />
            </label>
            <button type="submit" className="button button-outline" disabled={feeBusy}>
              {feeBusy ? "در حال ذخیره…" : "ذخیرهٔ هزینه"}
            </button>
          </form>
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
                <ImageUploader
                  key={editor.value?.id || "new-image"}
                  initialUrl={editor.value?.imageUrl || ""}
                  disabled={busy}
                  onBusy={setUploading}
                  onReady={setImageReady}
                  onChange={() => setDirty(true)}
                />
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
              <button
                className="button button-primary"
                disabled={busy || uploading || (editor.type === "item" && !imageReady)}
                type="submit"
              >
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
                disabled={busy || uploading}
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

function ImageUploader({
  initialUrl,
  disabled,
  onBusy,
  onReady,
  onChange,
}: {
  initialUrl: string;
  disabled: boolean;
  onBusy: (busy: boolean) => void;
  onReady: (ready: boolean) => void;
  onChange: () => void;
}) {
  const [imageUrl, setImageUrl] = useState(initialUrl);
  const [preview, setPreview] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );
  async function choose(file?: File) {
    if (!file || busy || disabled) return;
    setError("");
    onReady(false);
    if (file.size > 8 * 1024 * 1024) {
      setError("حجم عکس باید حداکثر ۸ مگابایت باشد.");
      if (input.current) input.current.value = "";
      return;
    }
    if (!/\.(jpe?g|png|webp|gif|avif|heic|heif)$/i.test(file.name)) {
      setError("یک فایل عکس با قالب JPG، PNG، WebP، GIF، AVIF یا HEIC انتخاب کنید.");
      if (input.current) input.current.value = "";
      return;
    }
    setPreview(URL.createObjectURL(file));
    setBusy(true);
    onBusy(true);
    onChange();
    try {
      const body = new FormData();
      body.append("file", file);
      const result = await api<ImageUploadResponse>("/api/admin/uploads", { method: "POST", body });
      if (alive.current) {
        setImageUrl(result.imageUrl);
        onReady(true);
        setPreview("");
      }
    } catch (err) {
      if (alive.current) {
        setError(errorMessage(err));
        setPreview("");
      }
    } finally {
      if (alive.current) {
        setBusy(false);
        onBusy(false);
        if (input.current) input.current.value = "";
      }
    }
  }
  return (
    <div className="image-upload-field">
      <label htmlFor="item-image-file">عکس غذا</label>
      <input type="hidden" name="imageUrl" value={imageUrl} />
      <div className={`image-upload-card ${busy ? "is-uploading" : ""}`} aria-busy={busy}>
        <div className="image-upload-preview">
          {preview || imageUrl ? (
            <img src={preview || imageUrl} alt="پیش‌نمایش عکس غذا" width={160} height={120} />
          ) : (
            <ImagePlus size={32} strokeWidth={1.4} />
          )}
        </div>
        <div>
          <strong>
            {busy
              ? "در حال آماده‌کردن و بارگذاری عکس…"
              : imageUrl
                ? "عکس غذا آماده است"
                : "از غذایتان عکس دارید؟"}
          </strong>
          <p>عکس را از گالری گوشی یا فایل‌های کامپیوتر انتخاب کنید.</p>
          <label
            className={`button button-outline ${busy || disabled ? "upload-disabled" : ""}`}
            htmlFor="item-image-file"
          >
            <Upload size={16} />
            {imageUrl ? "انتخاب عکس دیگر" : "انتخاب و بارگذاری عکس"}
          </label>
          <input
            ref={input}
            id="item-image-file"
            className="file-input"
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif,image/avif,image/heic,image/heif,.heic,.heif"
            onChange={(event) => void choose(event.target.files?.[0])}
            disabled={disabled || busy}
          />
        </div>
      </div>
      <small>
        حداکثر ۸ مگابایت؛ JPG، PNG، WebP، GIF، AVIF یا HEIC. عکس پس از بررسی برای منو بهینه می‌شود.
      </small>
      {busy ? (
        <p className="upload-status" role="status">
          <span className="spinner" />
          تا پایان بارگذاری صبر کنید؛ سپس تغییرات غذا را ذخیره کنید.
        </p>
      ) : null}
      {error ? <ErrorNotice message={error} /> : null}
    </div>
  );
}
