"use client";
/* eslint-disable @next/next/no-img-element */
import { useCallback, useDeferredValue, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUpLeft,
  Check,
  ChefHat,
  Coffee,
  Leaf,
  MapPin,
  Pizza,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Trash2,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { api, ApiError, errorMessage } from "@/lib/client";
import { money, number } from "@/lib/format";
import type { CreateOrderRequest, MenuItem, MenuResponse, OrderResponse } from "@/lib/contracts";
import { Brand, Dialog, Empty, ErrorNotice, Loading, Quantity } from "./ui";

type CartLine = { itemId: string; quantity: number; expectedUnitPrice: number };
type Attempt = { key: string; body: CreateOrderRequest };
const CART_KEY = "narvan.cart.v1";
const ATTEMPT_KEY = "narvan.pending-order.v1";
function validLine(value: unknown): value is CartLine {
  if (!value || typeof value !== "object") return false;
  const line = value as CartLine;
  return (
    typeof line.itemId === "string" &&
    line.itemId.length < 100 &&
    Number.isInteger(line.quantity) &&
    line.quantity >= 1 &&
    line.quantity <= 20 &&
    Number.isInteger(line.expectedUnitPrice) &&
    line.expectedUnitPrice > 0 &&
    line.expectedUnitPrice <= 100000000
  );
}
function readCart(): CartLine[] {
  try {
    const saved = JSON.parse(localStorage.getItem(CART_KEY) || "null");
    return saved?.version === 1 && Array.isArray(saved.items)
      ? saved.items
          .filter(validLine)
          .slice(0, 30)
          .filter(
            (line: CartLine, index: number, all: CartLine[]) =>
              all.findIndex((other) => other.itemId === line.itemId) === index,
          )
      : [];
  } catch {
    return [];
  }
}
function readAttempt(): Attempt | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(ATTEMPT_KEY) || "null");
    return value &&
      typeof value.key === "string" &&
      /^[0-9a-f-]{36}$/i.test(value.key) &&
      typeof value.body?.tableId === "string" &&
      Array.isArray(value.body?.items) &&
      value.body.items.length > 0 &&
      value.body.items.length <= 30 &&
      value.body.items.every(validLine) &&
      (value.body.note === undefined ||
        (typeof value.body.note === "string" && value.body.note.length <= 500))
      ? value
      : null;
  } catch {
    return null;
  }
}
const hero =
  "https://images.unsplash.com/photo-1555939594-58d7cb561ad1?auto=format&fit=crop&w=1800&q=85";
export function RestaurantMenu() {
  const router = useRouter();
  const [menu, setMenu] = useState<MenuResponse | null>(null);
  const [loadError, setLoadError] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [category, setCategory] = useState("all");
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search.trim());
  const [popular, setPopular] = useState(false);
  const [detail, setDetail] = useState<MenuItem | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [checkout, setCheckout] = useState(false);
  const [table, setTable] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [orderError, setOrderError] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const sending = useRef(false);
  const loadMenu = useCallback(async () => {
    setLoadError("");
    try {
      const response = await api<MenuResponse>("/api/menu");
      setMenu(response);
      return response;
    } catch (error) {
      setLoadError(errorMessage(error));
      return null;
    }
  }, []);
  useEffect(() => {
    // Browser persistence is restored after hydration to keep server and first client output identical.
    const pending = readAttempt();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCart(pending ? pending.body.items : readCart());
    setAttempt(pending);
    if (pending) {
      setCartOpen(true);
      setCheckout(true);
      setTable(pending.body.tableId);
      setNote(pending.body.note || "");
      setOrderError(
        "پاسخ سفارش قبلی هنوز مشخص نیست. «بررسی و تلاش مجدد» را بزنید؛ سفارش تکراری ثبت نمی‌شود.",
      );
    }
    const selected = new URLSearchParams(location.search).get("category");
    if (selected) setCategory(selected);
    setHydrated(true);
    void loadMenu();
  }, [loadMenu]);
  useEffect(() => {
    if (hydrated) {
      try {
        localStorage.setItem(CART_KEY, JSON.stringify({ version: 1, items: cart }));
      } catch {
        /* Storage may be disabled; in-memory ordering remains usable. */
      }
    }
  }, [cart, hydrated]);
  const itemMap = new Map(menu?.items.map((item) => [item.id, item]));
  const count = cart.reduce((total, line) => total + line.quantity, 0);
  const total = cart.reduce((sum, line) => sum + line.quantity * line.expectedUnitPrice, 0);
  const changes = cart.filter((line) => {
    const item = itemMap.get(line.itemId);
    return !item || !item.isAvailable || item.price !== line.expectedUnitPrice;
  });
  const shown = (menu?.items || []).filter(
    (item) =>
      (category === "all" || item.categoryId === category) &&
      (!popular || item.tags.includes("محبوب")) &&
      (!deferredSearch || `${item.name} ${item.description}`.includes(deferredSearch)),
  );
  function selectCategory(id: string) {
    setCategory(id);
    const url = new URL(location.href);
    if (id === "all") url.searchParams.delete("category");
    else url.searchParams.set("category", id);
    history.replaceState(null, "", url);
  }
  function changeQuantity(item: MenuItem, quantity: number) {
    if (attempt || busy) return;
    if (quantity > 0 && !item.isAvailable) return;
    setCart((current) => {
      const existing = current.find((line) => line.itemId === item.id);
      if (!existing && quantity > 0 && current.length >= 30) {
        setAnnouncement("حداکثر ۳۰ غذای متفاوت می‌توانید انتخاب کنید.");
        return current;
      }
      return quantity <= 0
        ? current.filter((line) => line.itemId !== item.id)
        : existing
          ? current.map((line) =>
              line.itemId === item.id ? { ...line, quantity: Math.min(quantity, 20) } : line,
            )
          : [
              ...current,
              { itemId: item.id, quantity: Math.min(quantity, 20), expectedUnitPrice: item.price },
            ];
    });
    setAnnouncement(
      quantity > 0 ? `${item.name}، ${number(quantity)} عدد در سبد` : `${item.name} از سبد حذف شد`,
    );
    setOrderError("");
  }
  function acceptChanges() {
    setCart((current) =>
      current.flatMap((line) => {
        const item = itemMap.get(line.itemId);
        return item?.isAvailable ? [{ ...line, expectedUnitPrice: item.price }] : [];
      }),
    );
    setOrderError("");
  }
  function saveAttempt(value: Attempt | null) {
    setAttempt(value);
    try {
      if (value) sessionStorage.setItem(ATTEMPT_KEY, JSON.stringify(value));
      else sessionStorage.removeItem(ATTEMPT_KEY);
    } catch {
      /* UUID remains in memory if storage is unavailable. */
    }
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (sending.current || !menu) return;
    if (
      !attempt &&
      (changes.length || !cart.length || !menu.tables.some((value) => value.id === table))
    ) {
      setOrderError("میز و تغییرات سبد را بررسی کنید.");
      return;
    }
    sending.current = true;
    setBusy(true);
    setOrderError("");
    const request = attempt || {
      key: crypto.randomUUID(),
      body: {
        tableId: table,
        items: cart.map((line) => ({ ...line })),
        ...(note.trim() ? { note: note.trim() } : {}),
      },
    };
    saveAttempt(request);
    try {
      const result = await api<OrderResponse>("/api/orders", {
        method: "POST",
        headers: { "Idempotency-Key": request.key },
        body: JSON.stringify(request.body),
      });
      saveAttempt(null);
      setCart([]);
      try {
        localStorage.removeItem(CART_KEY);
      } catch {
        /* optional browser persistence */
      }
      router.push(`/orders/${encodeURIComponent(result.order.id)}`);
    } catch (error) {
      const uncertain =
        !(error instanceof ApiError) ||
        error.status === 0 ||
        error.status === 429 ||
        error.status >= 500;
      if (!uncertain) saveAttempt(null);
      setOrderError(
        error instanceof ApiError && error.status === 429
          ? "محدودیت موقت درخواست؛ کمی صبر کنید و سپس با «بررسی و تلاش مجدد» همین سفارش را بررسی کنید."
          : uncertain
            ? "پاسخ ثبت دریافت نشد؛ وضعیت سفارش نامشخص است. با «بررسی و تلاش مجدد» همان درخواست را امن بررسی کنید."
            : errorMessage(error),
      );
      if (
        error instanceof ApiError &&
        ["PRICE_CHANGED", "ITEM_UNAVAILABLE", "TABLE_UNAVAILABLE"].includes(error.code)
      )
        await loadMenu();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  function cartContents() {
    return cart.length ? (
      <>
        <div className="cart-lines">
          {cart.map((line) => {
            const item = itemMap.get(line.itemId);
            return (
              <div className="cart-line" key={line.itemId}>
                <div className="cart-line-top">
                  <strong>{item?.name || "غذای خارج از منو"}</strong>
                  <button
                    className="icon-button"
                    type="button"
                    disabled={!!attempt || busy}
                    aria-label={`حذف ${item?.name || "غذا"}`}
                    onClick={() => {
                      setCart((current) => current.filter((value) => value.itemId !== line.itemId));
                      setOrderError("");
                    }}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
                <small>{money(line.expectedUnitPrice)} / هر عدد</small>
                <div className="cart-line-bottom">
                  {item ? (
                    <Quantity
                      name={item.name}
                      value={line.quantity}
                      onChange={(quantity) => changeQuantity(item, quantity)}
                      disabled={!!attempt || busy}
                    />
                  ) : (
                    <span>{number(line.quantity)} عدد</span>
                  )}
                  <strong>{money(line.expectedUnitPrice * line.quantity)}</strong>
                </div>
              </div>
            );
          })}
        </div>
        <div className="cart-total">
          <span>جمع سفارش</span>
          <strong>{money(total)}</strong>
        </div>
      </>
    ) : (
      <Empty
        title="سبد شما هنوز خالی است"
        description="از طعم‌های منو شروع کنید؛ یک انتخاب خوشمزه منتظر شماست."
      />
    );
  }
  const chooseTable = menu?.tables.find((value) => value.id === table);
  return (
    <>
      <header className="site-header container">
        <Brand />
        <nav className="desktop-nav" aria-label="ناوبری اصلی">
          <a href="#menu">منوی غذا</a>
          <a href="#about">دربارهٔ نارون</a>
          <span className="nav-dot" /> <span>سرو در رستوران</span>
        </nav>
        <button
          className="button button-outline header-cart"
          aria-label={`سبد شما، ${number(count)} قلم`}
          onClick={() => setCartOpen(true)}
        >
          <ShoppingBag size={18} />
          <span>سبد شما</span>
          <span className="count-bubble">{number(count)}</span>
        </button>
      </header>
      <main id="main">
        <section className="hero container">
          <div className="hero-copy">
            <span className="eyebrow">
              <span />
              به میز نارون خوش آمدید
            </span>
            <h1>
              یک میز،
              <br />
              <span>چند طعم خوب.</span>
            </h1>
            <p>
              برای لحظه‌هایی که کنار هم خوش می‌گذرند.
              <br />
              غذای دلخواهتان را انتخاب کنید؛ باقی‌اش با ما.
            </p>
            <a className="button button-primary hero-cta" href="#menu">
              کشف منوی نارون <ArrowDown size={18} />
            </a>
            <div className="hero-detail">
              <span>
                <UtensilsCrossed size={17} /> سفارش آسان از سر میز
              </span>
              <i />
              <span>پرداخت حضوری</span>
            </div>
          </div>
          <div className="hero-visual">
            <img src={hero} alt="" width={1800} height={1200} fetchPriority="high" />
            <div className="photo-shade" />
            <span className="photo-note">
              با حوصله آماده می‌شود،
              <br />
              <strong>با عشق سرو می‌شود.</strong>
            </span>
            <div className="hero-stamp">
              <Leaf size={22} strokeWidth={1.4} />
              <span>
                طعمِ خوبِ
                <br />
                <strong>کنار هم بودن</strong>
              </span>
            </div>
          </div>
        </section>
        <div className="values-strip container">
          <span>
            <ChefHat size={20} /> آماده‌سازی پس از تأیید صندوق
          </span>
          <span>
            <Leaf size={20} /> انتخابی برای هر سلیقه
          </span>
          <span>
            <ShieldCheck size={20} /> پرداخت امن و حضوری
          </span>
        </div>
        <section id="menu" className="menu-section container" aria-labelledby="menu-title">
          <div className="section-heading">
            <div>
              <span className="eyebrow">با اشتها انتخاب کنید</span>
              <h2 id="menu-title">
                منوی نارون<span className="heading-dot">.</span>
              </h2>
            </div>
            <label className="search-field">
              <Search size={20} />
              <span className="sr-only">جست‌وجو در منو</span>
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="چی میل دارید؟ مثلاً پیتزا…"
                type="search"
              />
              {search ? (
                <button
                  className="icon-button"
                  type="button"
                  aria-label="پاک‌کردن جست‌وجو"
                  onClick={() => setSearch("")}
                >
                  <X size={16} />
                </button>
              ) : null}
            </label>
          </div>
          {loadError ? <ErrorNotice message={loadError} retry={() => void loadMenu()} /> : null}
          {!menu && !loadError ? (
            <>
              <Loading label="در حال دریافت منوی تازهٔ نارون…" />
              <div className="food-grid skeleton-grid" aria-hidden="true">
                {[1, 2, 3].map((key) => (
                  <div className="skeleton" key={key} />
                ))}
              </div>
            </>
          ) : null}
          {menu ? (
            <>
              <div className="menu-filters">
                <div className="categories" aria-label="دسته‌بندی غذا">
                  <button
                    type="button"
                    aria-pressed={category === "all"}
                    onClick={() => selectCategory("all")}
                  >
                    <UtensilsCrossed size={18} /> همهٔ طعم‌ها
                  </button>
                  {menu.categories.map((value, index) => {
                    const Icon = [Pizza, Leaf, Coffee, UtensilsCrossed][index % 4];
                    return (
                      <button
                        key={value.id}
                        type="button"
                        aria-pressed={category === value.id}
                        onClick={() => selectCategory(value.id)}
                      >
                        <Icon size={18} />
                        {value.name}
                      </button>
                    );
                  })}
                </div>
                <button
                  className={`popular-filter ${popular ? "selected" : ""}`}
                  type="button"
                  aria-pressed={popular}
                  onClick={() => setPopular((value) => !value)}
                >
                  <Sparkles size={16} /> محبوب‌ها
                </button>
              </div>
              <div className="menu-with-cart">
                <div>
                  <div className="results-heading">
                    <h3>
                      {menu.categories.find((value) => value.id === category)?.name ||
                        "یک انتخاب خوشمزه"}
                    </h3>
                    <span>{number(shown.length)} طعم برای انتخاب</span>
                  </div>
                  {shown.length ? (
                    <div className="food-grid">
                      {shown.map((item) => {
                        const quantity =
                          cart.find((line) => line.itemId === item.id)?.quantity || 0;
                        return (
                          <article
                            className={`food-card ${!item.isAvailable ? "sold-out" : ""}`}
                            key={item.id}
                          >
                            <button
                              className="food-image"
                              onClick={() => setDetail(item)}
                              aria-label={`مشاهده جزئیات ${item.name}`}
                            >
                              <img
                                src={item.imageUrl}
                                alt={item.name}
                                width={600}
                                height={450}
                                loading="lazy"
                                onError={(event) => {
                                  event.currentTarget.style.visibility = "hidden";
                                }}
                              />
                              {!item.isAvailable ? (
                                <span className="food-tag">فعلاً ناموجود</span>
                              ) : item.tags[0] ? (
                                <span className="food-tag">{item.tags[0]}</span>
                              ) : null}
                            </button>
                            <div className="food-content">
                              <button className="food-title" onClick={() => setDetail(item)}>
                                <h4>{item.name}</h4>
                                <ArrowUpLeft size={18} />
                              </button>
                              <p>{item.description}</p>
                              <div className="food-bottom">
                                <span className="food-price">
                                  <strong>{number(item.price)}</strong>
                                  <small>تومان</small>
                                </span>
                                {quantity > 0 ? (
                                  <Quantity
                                    name={item.name}
                                    value={quantity}
                                    onChange={(value) => changeQuantity(item, value)}
                                    disabled={!!attempt || busy}
                                  />
                                ) : (
                                  <button
                                    className="add-button"
                                    disabled={!item.isAvailable || !!attempt || busy}
                                    onClick={() => changeQuantity(item, 1)}
                                    aria-label={`افزودن ${item.name}`}
                                  >
                                    <span>افزودن</span>
                                    <span aria-hidden="true">+</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  ) : (
                    <Empty
                      title={
                        menu.items.length
                          ? "غذایی با این انتخاب پیدا نشد"
                          : "منو در حال آماده‌سازی است"
                      }
                      description={
                        menu.items.length
                          ? "جست‌وجو یا دسته‌بندی را تغییر دهید."
                          : "برای اطلاع از غذاهای امروز با صندوق هماهنگ کنید."
                      }
                    >
                      {menu.items.length ? (
                        <button
                          className="button button-outline"
                          onClick={() => {
                            setSearch("");
                            selectCategory("all");
                            setPopular(false);
                          }}
                        >
                          نمایش همهٔ غذاها
                        </button>
                      ) : null}
                    </Empty>
                  )}
                </div>
                <aside className="desktop-cart">
                  <div className="cart-heading">
                    <ShoppingBag size={20} />
                    <h3>سفارش شما</h3>
                    <span>{number(count)} انتخاب</span>
                  </div>
                  {cartContents()}
                  {cart.length ? (
                    <button
                      className="button button-primary full-width"
                      onClick={() => {
                        setCheckout(true);
                        setCartOpen(true);
                      }}
                    >
                      انتخاب میز و ثبت سفارش <ArrowLeft size={18} />
                    </button>
                  ) : null}
                  <p className="subtle center">با خیال راحت انتخاب کنید.</p>
                </aside>
              </div>
            </>
          ) : null}
        </section>
        <section id="about" className="about-section container">
          <div className="about-mark">
            <Leaf size={42} strokeWidth={1} />
          </div>
          <div>
            <span className="eyebrow">قرار ما، یک حال خوب</span>
            <h2>خوشحالیم که مهمان مایید.</h2>
            <p>{menu?.restaurant.description || "غذا بهانه‌ای است برای لحظه‌های خوش کنار هم."}</p>
          </div>
          <a href="#menu" className="text-button">
            هنوز جا برای یک طعم دیگر هست؟ <ArrowLeft size={18} />
          </a>
        </section>
      </main>
      <footer className="site-footer container">
        <Brand small />
        <div>
          {menu?.restaurant.address ? (
            <span>
              <MapPin size={15} />
              {menu.restaurant.address}
            </span>
          ) : null}
          {menu?.restaurant.phone ? (
            <a href={`tel:${menu.restaurant.phone}`}>
              <bdi>{menu.restaurant.phone}</bdi>
            </a>
          ) : null}
        </div>
        <LinkToAdmin />
      </footer>
      <div className="sr-only" role="status" aria-live="polite">
        {announcement}
      </div>
      {count > 0 ? (
        <div className="mobile-cart-bar">
          <button className="button button-primary" onClick={() => setCartOpen(true)}>
            <span className="count-bubble">{number(count)}</span>
            <span>مشاهده سبد</span>
            <strong>{money(total)}</strong>
            <ArrowLeft size={19} />
          </button>
        </div>
      ) : null}
      <Dialog
        open={!!detail}
        onClose={() => setDetail(null)}
        title={detail?.name || "جزئیات غذا"}
        className="food-dialog"
      >
        {detail ? (
          <>
            <img
              className="detail-image"
              src={detail.imageUrl}
              alt={detail.name}
              width={600}
              height={400}
            />
            <div className="detail-tags">
              {detail.tags.map((tag) => (
                <span className="badge" key={tag}>
                  {tag}
                </span>
              ))}
            </div>
            <p>{detail.description}</p>
            <div className="detail-bottom">
              <strong>{money(detail.price)}</strong>
              {cart.find((line) => line.itemId === detail.id) ? (
                <Quantity
                  name={detail.name}
                  value={cart.find((line) => line.itemId === detail.id)!.quantity}
                  onChange={(value) => changeQuantity(detail, value)}
                  disabled={!!attempt || busy}
                />
              ) : (
                <button
                  className="button button-primary"
                  disabled={!detail.isAvailable || !!attempt || busy}
                  onClick={() => changeQuantity(detail, 1)}
                >
                  {detail.isAvailable ? "افزودن به سفارش" : "فعلاً ناموجود"}
                  <ShoppingBag size={18} />
                </button>
              )}
            </div>
          </>
        ) : null}
      </Dialog>
      <Dialog
        open={cartOpen}
        onClose={() => {
          if (!busy) {
            setCartOpen(false);
            setCheckout(false);
          }
        }}
        title={checkout ? "یک قدم تا یک طعم خوب" : "سبد سفارش شما"}
        className="cart-dialog"
      >
        <form onSubmit={submit}>
          {cartContents()}
          {changes.length && !attempt ? (
            <div className="notice warning-notice">
              <strong>منو تغییر کرده؛ لطفاً بررسی کنید.</strong>
              {changes.map((line) => {
                const item = itemMap.get(line.itemId);
                return (
                  <p key={line.itemId}>
                    {item?.name || "یک غذا"}:{" "}
                    {!item || !item.isAvailable
                      ? "دیگر قابل سفارش نیست و حذف می‌شود"
                      : `قیمت جدید ${money(item.price)} (قبلی ${money(line.expectedUnitPrice)})`}
                  </p>
                );
              })}
              <button className="button button-outline" type="button" onClick={acceptChanges}>
                <Check size={17} /> پذیرش تغییرات سبد
              </button>
            </div>
          ) : null}
          {checkout && cart.length ? (
            <fieldset disabled={busy || !!attempt} className="checkout-fields">
              <label htmlFor="table">
                میز شما کدام است؟ <span aria-hidden="true">*</span>
              </label>
              <select
                required
                id="table"
                value={table}
                onChange={(event) => {
                  setTable(event.target.value);
                  setOrderError("");
                }}
              >
                <option value="">میز خود را انتخاب کنید</option>
                {menu?.tables.map((value) => (
                  <option value={value.id} key={value.id}>
                    {value.name}
                  </option>
                ))}
              </select>
              {!menu?.tables.length ? (
                <p className="form-error">فعلاً امکان ثبت سفارش نیست؛ با صندوق هماهنگ کنید.</p>
              ) : null}
              <label htmlFor="order-note">
                توضیح برای سفارش <span className="subtle">(اختیاری)</span>
              </label>
              <textarea
                id="order-note"
                maxLength={500}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="اگر نکته‌ای دربارهٔ سفارشتان هست، اینجا بنویسید."
                rows={3}
              />
              <small className="subtle">{number(note.length)} از ۵۰۰ نویسه</small>
            </fieldset>
          ) : null}
          {orderError ? <ErrorNotice message={orderError} /> : null}
          {cart.length ? (
            <div className="checkout-action">
              <p>
                <ShieldCheck size={16} />
                پرداخت پس از ثبت سفارش، نزد صندوق انجام می‌شود.
              </p>
              {checkout ? (
                <>
                  <div className="checkout-summary">
                    <span>
                      {chooseTable?.name || (attempt ? "میز سفارش قبلی" : "میز انتخاب نشده")}
                    </span>
                    <strong>{money(total)}</strong>
                  </div>
                  <button
                    className="button button-primary full-width"
                    type="submit"
                    disabled={
                      busy || (!attempt && (!table || !menu?.tables.length || changes.length > 0))
                    }
                  >
                    {busy ? (
                      <>
                        <span className="spinner" /> در حال بررسی و ثبت…
                      </>
                    ) : attempt ? (
                      "بررسی و تلاش مجدد"
                    ) : (
                      <>
                        ثبت سفارش · {money(total)} <ArrowLeft size={18} />
                      </>
                    )}
                  </button>
                </>
              ) : (
                <button
                  className="button button-primary full-width"
                  type="button"
                  onClick={() => setCheckout(true)}
                >
                  انتخاب میز و ثبت سفارش <ArrowLeft size={18} />
                </button>
              )}
            </div>
          ) : (
            <button
              className="button button-primary full-width"
              type="button"
              onClick={() => setCartOpen(false)}
            >
              برگشت به منوی غذا
            </button>
          )}
        </form>
      </Dialog>
    </>
  );
}
function LinkToAdmin() {
  return (
    <a className="staff-link" href="/admin/login">
      ورود کارکنان <ArrowUpLeft size={14} />
    </a>
  );
}
