import { appendFile, chmod, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { ApiError } from "./errors";

export function smsDelivery(): "local" {
  if (process.env.NODE_ENV === "production" || process.env.SMS_PROVIDER !== "local")
    throw new ApiError(
      503,
      "SMS_UNAVAILABLE",
      "ارسال پیامک هنوز فعال نشده است؛ با صندوق تماس بگیرید.",
    );
  return "local";
}
export async function deliverOtp(message: {
  challengeId: string;
  phone: string;
  code: string;
  createdAt: string;
}) {
  smsDelivery();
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
