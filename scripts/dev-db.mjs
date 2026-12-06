import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

// Development only: an isolated local cluster, never an existing production DB.
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const local = join(root, ".local");
const data = join(local, "postgres");
const socket = join(local, "socket");
const envFile = join(root, ".env.local");
const binaryDir = process.env.POSTGRES_BIN ?? "/usr/lib/postgresql/16/bin";
const run = (binary, args) => execFileSync(join(binaryDir, binary), args, { stdio: "pipe" });
const action = process.argv[2] ?? "start";

if (action === "stop") {
  if (existsSync(join(data, "postmaster.pid")))
    run("pg_ctl", ["-D", data, "stop", "-m", "fast", "-w"]);
  console.log("پایگاه دادهٔ توسعه متوقف شد.");
  process.exit(0);
}
if (action !== "start") throw new Error("Use: node scripts/dev-db.mjs start|stop");
if (!existsSync(join(binaryDir, "initdb"))) {
  throw new Error(
    "PostgreSQL binaries are missing. Set POSTGRES_BIN or use docker compose up -d db.",
  );
}
mkdirSync(local, { recursive: true, mode: 0o700 });
mkdirSync(socket, { recursive: true, mode: 0o700 });
if (!existsSync(envFile)) {
  const password = randomBytes(32).toString("base64url");
  const ownerPassword = randomBytes(24).toString("base64url");
  writeFileSync(
    envFile,
    [
      `DATABASE_URL=postgresql://narvan:${password}@127.0.0.1:55432/narvan`,
      `TEST_DATABASE_URL=postgresql://narvan:${password}@127.0.0.1:55432/narvan_test`,
      "APP_ORIGIN=http://127.0.0.1:3000",
      "SEED_OWNER_USERNAME=owner",
      `SEED_OWNER_PASSWORD=${ownerPassword}`,
      "SEED_OWNER_DISPLAY_NAME=مدیر رستوران",
      "SMS_PROVIDER=local",
      `OTP_HASH_SECRET=${randomBytes(32).toString("hex")}`,
      "",
    ].join("\n"),
    { mode: 0o600, flag: "wx" },
  );
}
const values = Object.fromEntries(
  readFileSync(envFile, "utf8")
    .split("\n")
    .filter((line) => /^[A-Z_]+=/.test(line))
    .map((line) => {
      const i = line.indexOf("=");
      return [line.slice(0, i), line.slice(i + 1).replace(/^['"]|['"]$/g, "")];
    }),
);
const connection = new URL(values.DATABASE_URL);
if (
  connection.hostname !== "127.0.0.1" ||
  connection.port !== "55432" ||
  connection.username !== "narvan" ||
  connection.pathname !== "/narvan"
) {
  throw new Error(
    "Local cluster setup requires its own narvan database on 127.0.0.1:55432. Existing DATABASE_URL was preserved.",
  );
}
if (!existsSync(join(data, "PG_VERSION"))) {
  const passwordFile = join(local, "init-password");
  writeFileSync(passwordFile, decodeURIComponent(connection.password), { mode: 0o600 });
  try {
    run("initdb", [
      "-D",
      data,
      "-U",
      "narvan",
      "--pwfile",
      passwordFile,
      "--auth-host=scram-sha-256",
      "--auth-local=scram-sha-256",
      "--encoding=UTF8",
      "--locale=C.UTF-8",
    ]);
  } finally {
    unlinkSync(passwordFile);
  }
}
let running = false;
try {
  run("pg_ctl", ["-D", data, "status"]);
  running = true;
} catch {
  /* start this owned cluster */
}
if (!running)
  run("pg_ctl", [
    "-D",
    data,
    "-l",
    join(local, "postgres.log"),
    "-o",
    `-h 127.0.0.1 -p 55432 -k ${socket}`,
    "-w",
    "-t",
    "15",
    "start",
  ]);
const admin = new URL(connection);
admin.pathname = "/postgres";
const client = new pg.Client({ connectionString: admin.toString() });
await client.connect();
try {
  for (const database of ["narvan", "narvan_test"]) {
    const result = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [database]);
    if (result.rowCount === 0) await client.query(`CREATE DATABASE "${database}"`); // fixed internal names only
  }
} finally {
  await client.end();
}
console.log(
  "پایگاه دادهٔ توسعه و تست آماده‌اند. اطلاعات ورود محلی فقط در .env.local ذخیره شده‌اند.",
);
