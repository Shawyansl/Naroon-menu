import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { ApiError, invalid } from "./errors";
import type { ApiErrorResponse } from "../lib/contracts";

export const MAX_BODY_BYTES = 16 * 1024;
export function applicationOrigin(): string {
  const configured = process.env.APP_ORIGIN;
  if (!configured && process.env.NODE_ENV === "production")
    throw new Error("APP_ORIGIN is required");
  return new URL(configured || "http://127.0.0.1:3000").origin;
}
export function requireOrigin(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin || origin !== applicationOrigin())
    throw new ApiError(403, "FORBIDDEN", "مبدأ درخواست معتبر نیست.");
}
export async function readJson(request: NextRequest): Promise<unknown> {
  requireOrigin(request);
  if (
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json"
  ) {
    throw invalid("درخواست باید با قالب JSON ارسال شود.");
  }
  const contentLength = request.headers.get("content-length");
  if (contentLength && (!/^\d+$/.test(contentLength) || Number(contentLength) > MAX_BODY_BYTES))
    throw invalid("حجم درخواست بیش از حد مجاز است.");
  if (!request.body) throw invalid();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_BODY_BYTES) {
        await reader.cancel();
        throw invalid("حجم درخواست بیش از حد مجاز است.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw invalid("قالب درخواست معتبر نیست.");
  }
}
export function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status });
}
export function endpoint(handler: (request: NextRequest) => Promise<NextResponse>) {
  return async (request: NextRequest): Promise<NextResponse> => {
    const requestId = randomUUID();
    let response: NextResponse;
    try {
      response = await handler(request);
    } catch (error) {
      let apiError = error instanceof ApiError ? error : null;
      const dbCode =
        error && typeof error === "object" && "code" in error ? String(error.code) : "";
      if (!apiError && dbCode === "23505")
        apiError = new ApiError(409, "CONFLICT", "این اطلاعات قبلاً ثبت شده است.");
      if (!apiError && ["23503", "40001", "40P01", "55P03"].includes(dbCode))
        apiError = new ApiError(
          409,
          "CONFLICT",
          "اطلاعات هم‌زمان تغییر کرده است؛ دوباره تلاش کنید.",
        );
      if (!apiError) {
        // Never expose or log request bodies, connection strings or credential errors.
        console.error(
          JSON.stringify({
            event: "api_internal_error",
            requestId,
            databaseCode: /^\w{5}$/.test(dbCode) ? dbCode : undefined,
          }),
        );
        apiError = new ApiError(500, "INTERNAL_ERROR", "خطایی رخ داد. لطفاً دوباره تلاش کنید.");
      }
      const body: ApiErrorResponse = {
        error: { code: apiError.code, message: apiError.message, requestId },
      };
      response = json(body, apiError.status);
      if (apiError.retryAfter) response.headers.set("Retry-After", String(apiError.retryAfter));
    }
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("X-Request-Id", requestId);
    response.headers.set("X-Content-Type-Options", "nosniff");
    return response;
  };
}
