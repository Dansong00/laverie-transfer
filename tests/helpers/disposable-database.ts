import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type pg from "pg";
import { afterAll, beforeAll, beforeEach, vi } from "vitest";
import * as client from "../../db/client";
import {
  assertSafeTestDatabaseUrl,
  requireSafeTestDatabaseUrl,
} from "./safe-test-database";

const DOMAIN_TABLES = `
  handoffs,
  batch_orders,
  operations,
  batches,
  batch_counters,
  staff_preferences,
  sessions,
  otp_codes,
  otp_requests,
  otp_failures,
  otp_verify_reservations,
  otp_traffic,
  cents_orders,
  cents_raw_events,
  staff
`;

export async function truncateCentsFixtures(pool: pg.Pool): Promise<void> {
  await pool.query("truncate cents_orders, batch_counters cascade");
}

async function truncateDomainTables(pool: pg.Pool): Promise<void> {
  const present = await pool.query<{ orders: string | null }>(
    "select to_regclass('public.cents_orders') as orders",
  );
  if (!present.rows[0]?.orders) {
    return;
  }
  await pool.query(`truncate ${DOMAIN_TABLES} restart identity cascade`);
}

export async function withMissingDrizzleMigrations<T>(
  pool: pg.Pool,
  run: () => Promise<T>,
): Promise<T> {
  const saved = await pool.query<{
    id: number;
    hash: string;
    created_at: string;
  }>(`
    select id, hash, created_at
    from drizzle.__drizzle_migrations
    order by id
  `);
  await pool.query("drop schema if exists drizzle cascade");
  try {
    return await run();
  } finally {
    await pool.query("create schema if not exists drizzle");
    await pool.query(`
      create table if not exists drizzle.__drizzle_migrations (
        id serial primary key,
        hash text not null,
        created_at bigint
      )
    `);
    for (const row of saved.rows) {
      await pool.query(
        `insert into drizzle.__drizzle_migrations (id, hash, created_at)
         values ($1, $2, $3)`,
        [row.id, row.hash, row.created_at],
      );
    }
    await pool.query(`
      select setval(
        pg_get_serial_sequence('drizzle.__drizzle_migrations', 'id'),
        (select max(id) from drizzle.__drizzle_migrations)
      )
    `);
  }
}

export function setupDisposableTestDatabase(prefix = "laverie_test") {
  const parentUrl = requireSafeTestDatabaseUrl();
  const parent = client.createPool(parentUrl);
  const name = `${prefix}_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(parentUrl);
  url.pathname = "/" + name;
  url.searchParams.delete("dbname");
  url.searchParams.delete("database");
  const childUrl = url.toString();
  assertSafeTestDatabaseUrl(childUrl);
  const pool = client.createPool(childUrl);
  let created = false;

  beforeAll(async () => {
    await parent.query(`CREATE DATABASE "${name}"`);
    created = true;
    const { rows } = await pool.query("select current_database() as name");
    if (rows[0].name !== name) {
      throw new Error("Expected a disposable test database");
    }
    const db = drizzle(pool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    vi.stubEnv("DATABASE_URL", childUrl);
    vi.spyOn(client, "getDb").mockReturnValue(db);
  });

  beforeEach(async () => {
    await truncateDomainTables(pool);
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    try {
      await pool.end();
      if (created) await parent.query(`DROP DATABASE "${name}"`);
    } finally {
      await parent.end();
    }
  });

  return pool;
}
