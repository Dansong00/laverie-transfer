import { sql } from "drizzle-orm";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { drizzle } from "drizzle-orm/node-postgres";
import { expect, test } from "vitest";
import { createPool } from "../db/client";
import { readHealth } from "../db/health";
import {
  setupDisposableTestDatabase,
  withMissingDrizzleMigrations,
} from "./helpers/disposable-database";

const pool = setupDisposableTestDatabase("health_test");
const db = drizzle(pool);
const migrationsFolder = "./drizzle";

test("reads SELECT 1 and the applied migration version from Postgres", async () => {
  const migrations = readMigrationFiles({ migrationsFolder });
  const migration = migrations.at(-1);
  if (!migration) {
    throw new Error("bootstrap migration is missing");
  }
  const latestId = migrations.length;

  const report = await readHealth(db);

  expect(report).toEqual({
    ok: true,
    database: "up",
    migrationVersion: {
      id: latestId,
      hash: migration.hash,
      createdAt: String(migration.folderMillis),
    },
  });

  await db.execute(
    sql`update drizzle.__drizzle_migrations set created_at = 42 where id = ${latestId}`,
  );
  try {
    const changed = await readHealth(db);
    expect(changed.migrationVersion?.createdAt).toBe("42");
  } finally {
    await db.execute(
      sql`update drizzle.__drizzle_migrations set created_at = ${migration.folderMillis} where id = ${latestId}`,
    );
  }
});

test("reports the database up with no migration version before migrations exist", async () => {
  await withMissingDrizzleMigrations(pool, async () => {
    const report = await readHealth(db);
    expect(report).toEqual({
      ok: true,
      database: "up",
      migrationVersion: null,
    });
  });
});

test("reports the database down when Postgres refuses the connection", async () => {
  const closed = createPool("postgresql://laverie:laverie@127.0.0.1:1/laverie", {
    connectionTimeoutMillis: 1000,
    max: 1,
  });
  try {
    const report = await readHealth(drizzle(closed));
    expect(report).toEqual({
      ok: false,
      database: "down",
      migrationVersion: null,
    });
  } finally {
    await closed.end();
  }
});

