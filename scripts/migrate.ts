import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { Pool } from "pg";
import { closePool, getPool } from "../src/server/db";

export async function migrate(pool: Pool = getPool()) {
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock(92841002)");
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    const directory = resolve(process.cwd(), "db/migrations");
    for (const name of (await readdir(directory))
      .filter((name) => /^\d+_[a-z0-9_]+\.sql$/.test(name))
      .sort()) {
      const sql = await readFile(resolve(directory, name), "utf8");
      const checksum = createHash("sha256").update(sql).digest("hex");
      const existing = (
        await client.query("SELECT checksum FROM schema_migrations WHERE name=$1", [name])
      ).rows[0];
      if (existing) {
        if (existing.checksum !== checksum)
          throw new Error(`Applied migration checksum mismatch: ${name}`);
        continue;
      }
      try {
        await client.query("BEGIN");
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations(name,checksum) VALUES($1,$2)", [
          name,
          checksum,
        ]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    }
  } finally {
    await client.query("SELECT pg_advisory_unlock(92841002)");
    client.release();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  migrate()
    .then(() => console.log("Database migrations complete."))
    .catch(() => {
      console.error("Migration failed; verify database access and migration checksums.");
      process.exitCode = 1;
    })
    .finally(closePool);
}
