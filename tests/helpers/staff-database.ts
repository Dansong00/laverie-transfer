import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, beforeEach, vi } from "vitest";
import * as client from "../../db/client";
import {
  assertSafeTestDatabaseUrl,
  requireSafeTestDatabaseUrl,
} from "./safe-test-database";

// Concurrent requests need independent connections to the same isolated tables.
export function setupStaffTestDatabase() {
  const parentUrl = requireSafeTestDatabaseUrl();
  const parent = client.createPool(parentUrl);
  const name = "staff_test_" + randomUUID().replaceAll("-", "");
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
    if (rows[0].name !== name) throw new Error("Expected a disposable staff test database");
    const db = drizzle(pool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    vi.spyOn(client, "getDb").mockReturnValue(db);
  });
  beforeEach(async () => {
    await pool.query("truncate staff, otp_codes, otp_requests, otp_failures, otp_traffic, otp_verify_reservations cascade");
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
