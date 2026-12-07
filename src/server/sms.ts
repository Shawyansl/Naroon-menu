import { appendFile, chmod, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { ApiError } from "./errors";
import { z } from "zod";

const VERIFY_URL = "https://api.sms.ir/v1/send/verify";
const successResponse = z.object({
  status: z.literal(1),
  data: z.object({ messageId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) }),
});
const unavailable = () =>
  new ApiError(503, "SMS_UNAVAILABLE", "ارسال کد فعلاً ممکن نیست؛ یک دقیقهٔ دیگر تلاش کنید.", 60);

function smsirSettings() {
  const apiKey = process.env.SMSIR_API_KEY?.trim() || "";
  const template = process.env.SMSIR_TEMPLATE_ID?.trim() || "";
  const parameter = process.env.SMSIR_CODE_PARAMETER?.trim() || "";
  if (
    !/^[\x21-\x7e]{1,512}$/.test(apiKey) ||
    !/^[1-9][0-9]{0,9}$/.test(template) ||
    Number(template) > 2_147_483_647 ||
    !parameter ||
    parameter.length > 100 ||
    /[#\x00-\x1f\x7f]/.test(parameter)
  ) {
    throw new ApiError(503, "SMS_UNAVAILABLE", "ورود پیامکی هنوز پیکربندی نشده است.");
  }
  return { apiKey, templateId: Number(template), parameter };
}

export function smsDelivery(): "local" | "sms" {
  if (process.env.SMS_PROVIDER === "smsir") {
    smsirSettings();
    return "sms";
  }
  if (process.env.NODE_ENV !== "production" && process.env.SMS_PROVIDER === "local") return "local";
  throw new ApiError(
    503,
    "SMS_UNAVAILABLE",
    "ارسال پیامک هنوز فعال نشده است؛ با صندوق تماس بگیرید.",
  );
}

async function sendViaSmsir(phone: string, code: string) {
  const settings = smsirSettings();
  try {
    const response = await fetch(VERIFY_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "x-api-key": settings.apiKey,
      },
      body: JSON.stringify({
        mobile: phone.slice(3),
        templateId: settings.templateId,
        parameters: [{ name: settings.parameter, value: code }],
      }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      console.warn(
        JSON.stringify({ event: "smsir_send_failed", kind: "http", status: response.status }),
      );
      throw unavailable();
    }
    if (!successResponse.safeParse(await response.json()).success) {
      console.warn(JSON.stringify({ event: "smsir_send_failed", kind: "response" }));
      throw unavailable();
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    // Exceptions and provider response bodies can contain the API key, phone or OTP.
    console.warn(JSON.stringify({ event: "smsir_send_failed", kind: "network_or_format" }));
    throw unavailable();
  }
}
export async function deliverOtp(message: {
  challengeId: string;
  phone: string;
  code: string;
  createdAt: string;
}) {
  const delivery = smsDelivery();
  if (!/^\+989[0-9]{9}$/.test(message.phone) || !/^[0-9]{6}$/.test(message.code))
    throw unavailable();
  if (delivery === "sms") {
    // One attempt only: an ambiguous timeout must never trigger a second paid send.
    await sendViaSmsir(message.phone, message.code);
    return;
  }
  // Runtime development data is never part of the production server bundle.
  const path = resolve(
    /* turbopackIgnore: true */ process.env.SMS_OUTBOX_PATH || ".local/sms-outbox.jsonl",
  );
  try {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    await appendFile(path, JSON.stringify(message) + "\n", { mode: 0o600 });
    await chmod(path, 0o600);
  } catch {
    throw new ApiError(503, "SMS_UNAVAILABLE", "ارسال کد فعلاً ممکن نیست؛ دوباره تلاش کنید.");
  }
}
