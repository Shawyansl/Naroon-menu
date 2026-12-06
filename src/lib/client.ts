"use client";
import { useCallback, useEffect, useState } from "react";
import type { ApiErrorCode, ApiErrorResponse } from "./contracts";
export class ApiError extends Error {
  constructor(
    message: string,
    public code: ApiErrorCode | "NETWORK_ERROR",
    public status: number,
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
      headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers },
    });
    if (!response.ok) {
      if (
        response.status === 401 &&
        location.pathname.startsWith("/admin") &&
        location.pathname !== "/admin/login"
      )
        window.dispatchEvent(new Event("narvan:session-expired"));
      const body = (await response.json().catch(() => null)) as ApiErrorResponse | null;
      throw new ApiError(
        body?.error?.message || "دریافت اطلاعات انجام نشد. دوباره تلاش کنید.",
        body?.error?.code || "INTERNAL_ERROR",
        response.status,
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
/** One in-flight request; hidden tabs stop polling. Failed requests back off to 30s. */
export function usePolling<T>(url: string | null, interval = 5000) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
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
        setData(result);
        setError("");
        failures = 0;
        setUpdatedAt(new Date().toISOString());
      } catch (err) {
        if (!alive) return;
        setError(errorMessage(err));
        failures++;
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
  }, [url, interval, revision]);
  return { data, error, updatedAt, refresh };
}
