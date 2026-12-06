import { rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { Pool } from "pg";
import { testEnvironment } from "./environment";

export default async function globalSetup() {
  const env = testEnvironment();
  // These scripts receive only the explicit test DB override, never the dev URL.
  for (const script of ["scripts/migrate.ts", "scripts/seed.ts"]) {
    try {
      execFileSync(process.execPath, ["--import", "tsx", script], {
        cwd: process.cwd(),
        env,
        stdio: "pipe",
        timeout: 90_000,
      });
    } catch {
      // Avoid echoing environment variables or database credentials on setup failure.
      throw new Error(
        `E2E setup failed in ${script}; verify the dedicated test database and seed environment.`,
      );
    }
  }
  await rm(env.SMS_OUTBOX_PATH, { force: true });
  // Repeatable suites should not inherit login throttling from a prior local run.
  const pool = new Pool({ connectionString: env.DATABASE_URL });
  try {
    await pool.query("DELETE FROM rate_limits");
  } finally {
    await pool.end();
  }
}
