"use client";
import { useCallback, useEffect, useState } from "react";
import type { ApiErrorCode, ApiErrorResponse } from "./contracts";
export class ApiError extends Error {
  constructor(
    message: string,
    public code: ApiErrorCode | "NETWORK_ERROR",
    public status: number,
    public retryAfter: number | null = null,
  ) {
    super(message);
  }
}
export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 20000);
  const abort = () => controller.abort();
  init?.signal?.addEventListener("abort", abort, { once: true });
  try {
    const response = await fetch(url, {
      ...init,
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal,
      headers: {
        ...(init?.body && !(init.body instanceof FormData)
          ? { "Content-Type": "application/json" }
          : {}),
        ...init?.headers,
      },
    });
    if (!response.ok) {
      if (
        response.status === 401 &&
        location.pathname.startsWith("/admin") &&
        location.pathname !== "/admin/login"
      )
        window.dispatchEvent(new Event("narvan:session-expired"));
      const body = (await response.json().catch(() => null)) as ApiErrorResponse | null;
      if (
        response.status === 401 &&
        (url.startsWith("/api/customer/") || body?.error?.code === "CUSTOMER_AUTH_REQUIRED")
      )
        window.dispatchEvent(new Event("narvan:customer-expired"));
      throw new ApiError(
        body?.error?.message || "دریافت اطلاعات انجام نشد. دوباره تلاش کنید.",
        body?.error?.code || "INTERNAL_ERROR",
        response.status,
        response.headers.has("Retry-After") ? Number(response.headers.get("Retry-After")) : null,
      );
    }
    return (response.status === 204 ? undefined : await response.json()) as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(
      "ارتباط با رستوران برقرار نشد. اتصال اینترنت را بررسی و دوباره تلاش کنید.",
      "NETWORK_ERROR",
      0,
    );
  } finally {
    window.clearTimeout(timeout);
    init?.signal?.removeEventListener("abort", abort);
  }
}
export const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : "عملیات انجام نشد. دوباره تلاش کنید.";
/** One request per scope, no cached identity data after logout, visibility-aware backoff. */
export function usePolling<T>(url: string | null, interval = 5000, scope = "") {
  const key = `${scope}:${url || ""}`;
  const [state, setState] = useState<{
    key: string;
    data: T | null;
    error: string;
    updatedAt: string | null;
  }>({ key, data: null, error: "", updatedAt: null });
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  useEffect(() => {
    if (!url) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    let failures = 0;
    let inFlight = false;
    const controller = new AbortController();
    const poll = async () => {
      if (document.hidden || !alive || inFlight) return;
      inFlight = true;
      try {
        const result = await api<T>(url, { signal: controller.signal });
        if (!alive) return;
        failures = 0;
        setState({ key, data: result, error: "", updatedAt: new Date().toISOString() });
      } catch (err) {
        if (!alive) return;
        failures++;
        const accessDenied = err instanceof ApiError && [401, 403, 404].includes(err.status);
        setState((previous) => ({
          key,
          data: !accessDenied && previous.key === key ? previous.data : null,
          error: errorMessage(err),
          updatedAt: previous.key === key ? previous.updatedAt : null,
        }));
      } finally {
        inFlight = false;
      }
      if (alive) timer = setTimeout(poll, Math.min(interval * 2 ** failures, 30000));
    };
    const visibility = () => {
      clearTimeout(timer);
      if (!document.hidden) void poll();
    };
    document.addEventListener("visibilitychange", visibility);
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
      controller.abort();
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [url, interval, revision, key]);
  const current = state.key === key && url ? state : { data: null, error: "", updatedAt: null };
  return { data: current.data, error: current.error, updatedAt: current.updatedAt, refresh };
}
