import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type pg from "pg";
import { createPool as openPool } from "./pool.mjs";

let database: NodePgDatabase | undefined;

export function createPool(
  connectionString: string | undefined,
  options?: Omit<pg.PoolConfig, "connectionString">,
): pg.Pool {
  return openPool(connectionString, options);
}

export function getDb(): NodePgDatabase {
  if (database) {
    return database;
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is not set");
  }

  database = drizzle(createPool(connectionString));
  return database;
}
