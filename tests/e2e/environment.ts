import { existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import path from "node:path";

/** Load local settings without ever falling back to the development database. */
export function testEnvironment() {
  const localEnv = path.resolve(process.cwd(), ".env.local");
  if (existsSync(localEnv)) process.loadEnvFile(localEnv);

  const databaseUrl = process.env.TEST_DATABASE_URL;
  if (!databaseUrl)
    throw new Error(
      "E2E requires an explicit TEST_DATABASE_URL; DATABASE_URL is never a fallback.",
    );
  let database: URL;
  try {
    database = new URL(databaseUrl);
  } catch {
    throw new Error("TEST_DATABASE_URL must be a valid PostgreSQL URL.");
  }
  if (
    !["postgres:", "postgresql:"].includes(database.protocol) ||
    !database.pathname.includes("test")
  ) {
    throw new Error(
      "TEST_DATABASE_URL must point to a dedicated PostgreSQL database whose name contains test.",
    );
  }
  const port = Number(process.env.E2E_PORT || 3107);
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw new Error("E2E_PORT must be an integer from 1024 to 65535.");
  const origin = `http://127.0.0.1:${port}`;

  // The E2E server must never share development OTP deliveries or uploaded images.
  process.env.OTP_HASH_SECRET ||= randomBytes(32).toString("hex");
  process.env.SMS_PROVIDER = "local";
  // Playwright's automatic AI error-context may include even password input values.
  process.env.PLAYWRIGHT_NO_COPY_PROMPT = "1";
  process.env.SMS_OUTBOX_PATH = path.resolve(process.cwd(), ".local/e2e-sms-outbox.jsonl");
  process.env.UPLOAD_DIR = path.resolve(process.cwd(), ".local/e2e-uploads");
  process.env.DATABASE_URL = databaseUrl;
  process.env.APP_ORIGIN = origin;
  process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve(process.cwd(), ".local/browsers");
  return {
    ...process.env,
    DATABASE_URL: databaseUrl,
    APP_ORIGIN: origin,
    E2E_PORT: String(port),
    NEXT_DIST_DIR: ".next-e2e",
    OTP_HASH_SECRET: process.env.OTP_HASH_SECRET,
    SMS_PROVIDER: process.env.SMS_PROVIDER,
    SMS_OUTBOX_PATH: process.env.SMS_OUTBOX_PATH,
    UPLOAD_DIR: process.env.UPLOAD_DIR,
    PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH,
  };
}
