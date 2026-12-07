import { ApiError } from "./errors";
import { smsDelivery } from "./sms";

export function otpHashSecret(): string {
  const secret = process.env.OTP_HASH_SECRET;
  if (!secret || !/^[a-f0-9]{64}$/i.test(secret))
    throw new ApiError(503, "SMS_UNAVAILABLE", "ورود پیامکی هنوز پیکربندی نشده است.");
  return secret;
}

/** Validate enabled login without generating a code or contacting the provider. */
export function assertCustomerLoginConfigured() {
  smsDelivery();
  otpHashSecret();
}
