"use client";
import { useState } from "react";
import { Check, Edit3, Plus, ShieldCheck } from "lucide-react";
import { api, errorMessage, usePolling } from "@/lib/client";
import type { StaffUser, StaffUsersResponse } from "@/lib/contracts";
import { useStaff } from "./admin-shell";
import { Dialog, Empty, ErrorNotice, Loading } from "./ui";
export function AdminTeam() {
  const me = useStaff();
  const { data, error, refresh } = usePolling<StaffUsersResponse>("/api/admin/users", 30000);
  const [editor, setEditor] = useState<{ value: StaffUser | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [notice, setNotice] = useState("");
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || busy) return;
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password") || "");
    const common = {
      displayName: String(form.get("displayName") || "").trim(),
      role: String(form.get("role")),
    };
    const body = editor.value
      ? { ...common, isActive: form.has("isActive"), ...(password ? { password } : {}) }
      : { ...common, username: String(form.get("username") || "").trim(), password };
    setBusy(true);
    setSaveError("");
    try {
      await api(
        `/api/admin/users${editor.value ? `/${encodeURIComponent(editor.value.id)}` : ""}`,
        { method: editor.value ? "PATCH" : "POST", body: JSON.stringify(body) },
      );
      setEditor(null);
      setNotice("اطلاعات کارمند ذخیره شد.");
      refresh();
    } catch (err) {
      setSaveError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  function open(value: StaffUser | null) {
    setEditor({ value });
    setSaveError("");
  }
  return (
    <>
      <div className="admin-page-title">
        <div>
          <span className="eyebrow">تیم خوب، مهمان خوشحال</span>
          <h1>کارکنان نارون</h1>
          <p>حساب‌ها و سطح دسترسی اعضای تیم را مدیریت کنید.</p>
        </div>
        <button className="button button-primary" onClick={() => open(null)}>
          <Plus size={17} />
          افزودن کارمند
        </button>
      </div>
      <div className="notice">
        <ShieldCheck size={18} /> مدیر به تمام بخش‌ها دسترسی دارد؛ حسابدار فقط سفارش‌ها و پرداخت
        حضوری را مدیریت می‌کند.
      </div>
      {notice ? (
        <div className="notice success-notice" role="status">
          {notice}
        </div>
      ) : null}
      {error ? <ErrorNotice message={error} retry={refresh} /> : null}
      {!data && !error ? <Loading /> : null}
      <div className="management-list staff-list">
        {data?.users.map((user) => (
          <article
            className={`management-row ${!user.isActive ? "inactive-row" : ""}`}
            key={user.id}
          >
            <span className="avatar">{user.displayName.slice(0, 1)}</span>
            <div className="management-info">
              <h3>
                {user.displayName}
                {user.id === me?.id ? " (شما)" : ""}
              </h3>
              <p>
                <bdi>{user.username}</bdi>
              </p>
            </div>
            <span className={`badge ${user.isActive ? "status-delivered" : ""}`}>
              {user.isActive ? (user.role === "owner" ? "مدیر" : "حسابدار") : "غیرفعال"}
            </span>
            <button
              className="button button-outline"
              aria-label={`ویرایش ${user.displayName}`}
              onClick={() => open(user)}
            >
              <Edit3 size={15} />
              ویرایش
            </button>
          </article>
        ))}
      </div>
      {data && !data.users.length ? <Empty title="کارمندی برای نمایش نیست" /> : null}
      <Dialog
        open={!!editor}
        onClose={() => {
          if (!busy) setEditor(null);
        }}
        title={editor?.value ? "ویرایش کارمند" : "افزودن کارمند"}
      >
        {editor ? (
          <form key={editor.value?.id || "new"} className="editor-form" onSubmit={save}>
            <label htmlFor="staff-name">نام نمایشی</label>
            <input
              id="staff-name"
              name="displayName"
              required
              maxLength={100}
              defaultValue={editor.value?.displayName || ""}
            />
            {!editor.value ? (
              <>
                <label htmlFor="staff-username">نام کاربری</label>
                <input
                  id="staff-username"
                  name="username"
                  autoComplete="off"
                  dir="ltr"
                  required
                  minLength={3}
                  maxLength={100}
                />
              </>
            ) : (
              <p className="subtle">
                نام کاربری: <bdi>{editor.value.username}</bdi>
              </p>
            )}
            <label htmlFor="staff-password">
              {editor.value ? "گذرواژهٔ جدید (اختیاری)" : "گذرواژه"}
            </label>
            <input
              id="staff-password"
              name="password"
              type="password"
              autoComplete="new-password"
              dir="ltr"
              required={!editor.value}
              minLength={12}
              maxLength={128}
            />
            <small>
              {editor.value ? "برای حفظ گذرواژهٔ فعلی، این فیلد را خالی بگذارید. " : ""}گذرواژه حداقل
              ۱۲ نویسه باشد.
            </small>
            <label htmlFor="staff-role">سطح دسترسی</label>
            <select name="role" id="staff-role" defaultValue={editor.value?.role || "cashier"}>
              <option value="cashier">حسابدار</option>
              <option value="owner">مدیر رستوران</option>
            </select>
            {editor.value ? (
              <>
                <label className="checkbox-label">
                  <input name="isActive" type="checkbox" defaultChecked={editor.value.isActive} />
                  حساب فعال باشد
                </label>
                <div className="notice">
                  تغییر گذرواژه یا غیرفعال‌کردن حساب، نشست‌های قبلی این کارمند را باطل می‌کند. حداقل
                  یک مدیر فعال باید باقی بماند.
                </div>
              </>
            ) : null}
            {saveError ? <ErrorNotice message={saveError} /> : null}
            <div className="form-actions">
              <button className="button button-primary" disabled={busy} type="submit">
                {busy ? (
                  "در حال ذخیره…"
                ) : (
                  <>
                    <Check size={17} />
                    ذخیرهٔ کارمند
                  </>
                )}
              </button>
              <button
                className="button button-outline"
                type="button"
                disabled={busy}
                onClick={() => setEditor(null)}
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
