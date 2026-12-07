import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
try {
  writeFileSync(
    resolve(root, ".env"),
    [
      "# Private Docker Compose settings. Never commit or share this file.",
      `POSTGRES_PASSWORD=${randomBytes(32).toString("hex")}`,
      "SEED_OWNER_USERNAME=owner",
      `SEED_OWNER_PASSWORD=${randomBytes(24).toString("base64url")}`,
      "SEED_OWNER_DISPLAY_NAME=مدیر رستوران",
      `OTP_HASH_SECRET=${randomBytes(32).toString("hex")}`,
      "SMS_PROVIDER=unconfigured",
      "SMSIR_API_KEY=",
      "SMSIR_TEMPLATE_ID=",
      "SMSIR_CODE_PARAMETER=Code",
      "APP_BIND_ADDRESS=127.0.0.1",
      "APP_PORT=3000",
      "APP_ORIGIN=http://127.0.0.1:3000",
      "",
    ].join("\n"),
    { flag: "wx", mode: 0o600 },
  );
  console.log("تنظیمات خصوصی Docker در .env ساخته شد؛ اطلاعات مدیر را در ویرایشگر محلی ببینید.");
} catch (error) {
  if (error?.code !== "EEXIST") throw error;
  console.log(
    "فایل .env از قبل وجود دارد و بدون تغییر حفظ شد؛ مقادیر را با compose.env.example بررسی کنید.",
  );
}
