import pg from "pg";

export function createPool(connectionString, options = {}) {
  if (typeof connectionString !== "string" || connectionString.length === 0) {
    throw new Error("DATABASE_URL is not set");
  }
  const pool = new pg.Pool({
    max: 5,
    allowExitOnIdle: true,
    connectionTimeoutMillis: 10_000,
    query_timeout: 5_000,
    ...options,
    connectionString,
  });
  pool.on("error", (error) => {
    console.error("idle postgres client error", error.code ?? "unknown");
  });
  return pool;
}
