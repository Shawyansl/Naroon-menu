import { Pool, type PoolClient, type QueryResultRow } from "pg";
import { getConnectionString } from "@netlify/database";

let pool: Pool | undefined;
export function getPool(): Pool {
  if (!pool) {
    const connectionString =
      process.env.DATABASE_URL || (process.env.NETLIFY_DB_URL ? getConnectionString() : undefined);
    if (!connectionString) throw new Error("DATABASE_URL is required");
    pool = new Pool({
      connectionString,
      max: process.env.NETLIFY_DB_URL ? 3 : 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      statement_timeout: 10_000,
    });
    // Do not log connection configuration, SQL values, or database error details.
    pool.on("error", () => console.error("database_idle_connection_error"));
  }
  return pool;
}
export async function query<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  values: unknown[] = [],
) {
  return getPool().query<T>(sql, values);
}
export async function transaction<T>(
  work: (client: PoolClient) => Promise<T>,
  connectionPool: Pool = getPool(),
): Promise<T> {
  const client = await connectionPool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '5s'");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
export async function closePool() {
  if (pool) {
    await pool.end();
    pool = undefined;
  }
}
