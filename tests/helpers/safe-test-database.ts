import type pg from "pg";
import { createPool } from "../../db/client";

export const SAFE_TEST_DATABASE_CONVENTION =
  "Use a dedicated loopback test database whose name matches /(?:^|_)test(?:$|_)/i, for example laverie_transfer_test. Point DATABASE_URL at that database and open it through tests/helpers/safe-test-database.ts (assertSafeTestDatabaseUrl / requireSafeTestDatabaseUrl / createSafeTestPool) or the disposable helper setupDisposableTestDatabase().";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const OVERRIDE_PARAMS = ["host", "hostname", "database", "dbname"] as const;
const TEST_DATABASE_NAME = /(?:^|_)test(?:$|_)/i;

function refuse(detail: string): never {
  throw new Error(`${detail} ${SAFE_TEST_DATABASE_CONVENTION}`);
}

function hostnameOf(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
}

function databaseNameOf(url: URL): string {
  const raw = url.pathname.replace(/^\//, "");
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function assertSafeTestDatabaseUrl(
  databaseUrl: string | undefined,
): asserts databaseUrl is string {
  if (typeof databaseUrl !== "string" || databaseUrl.trim() === "") {
    refuse("DATABASE_URL is missing or empty.");
  }

  let parsed: URL;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    refuse("DATABASE_URL is malformed.");
  }

  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    refuse("DATABASE_URL must be a postgres:// or postgresql:// URL.");
  }

  const host = hostnameOf(parsed);
  if (!LOOPBACK_HOSTS.has(host)) {
    refuse(
      `Refusing non-loopback database host "${parsed.hostname || "(empty)"}". Tests may only use 127.0.0.1, localhost, or ::1.`,
    );
  }

  for (const [key] of parsed.searchParams) {
    const normalized = key.toLowerCase();
    if ((OVERRIDE_PARAMS as readonly string[]).includes(normalized)) {
      refuse(
        `Refusing DATABASE_URL query parameter "${key}" because it can override the host or database name.`,
      );
    }
  }

  const databaseName = databaseNameOf(parsed);
  if (!databaseName || databaseName.includes("/")) {
    refuse("DATABASE_URL is missing a database name.");
  }
  if (!TEST_DATABASE_NAME.test(databaseName)) {
    refuse(
      `Refusing database "${databaseName}" because it is not a dedicated test database.`,
    );
  }
}

const DEFAULT_TEST_DATABASE_URL =
  "postgresql://laverie:laverie@127.0.0.1:5432/laverie_test";

export function requireSafeTestDatabaseUrl(): string {
  if (!process.env.DATABASE_URL) {
    process.env.DATABASE_URL = DEFAULT_TEST_DATABASE_URL;
  }
  const databaseUrl = process.env.DATABASE_URL;
  assertSafeTestDatabaseUrl(databaseUrl);
  return databaseUrl;
}

export function createSafeTestPool(
  options?: Omit<pg.PoolConfig, "connectionString">,
): pg.Pool {
  return createPool(requireSafeTestDatabaseUrl(), options);
}
