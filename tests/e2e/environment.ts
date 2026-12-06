import { existsSync } from "node:fs";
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

  process.env.DATABASE_URL = databaseUrl;
  process.env.APP_ORIGIN = origin;
  process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve(process.cwd(), ".local/browsers");
  return {
    ...process.env,
    DATABASE_URL: databaseUrl,
    APP_ORIGIN: origin,
    E2E_PORT: String(port),
    NEXT_DIST_DIR: ".next-e2e",
    PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH,
  };
}
