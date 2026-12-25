import { ESLint } from "eslint";
import { expect, test } from "vitest";
import {
  assertSafeTestDatabaseUrl,
  SAFE_TEST_DATABASE_CONVENTION,
} from "./helpers/safe-test-database";

const loopbackTestUrl = "postgresql://laverie:laverie@127.0.0.1:5432/laverie_transfer_test";

function refusal(url: string | undefined): string {
  try {
    assertSafeTestDatabaseUrl(url);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error(`expected ${String(url)} to be refused`);
}

test("accepts a loopback URL whose database name is a dedicated test database", () => {
  expect(() => assertSafeTestDatabaseUrl(loopbackTestUrl)).not.toThrow();
  expect(() =>
    assertSafeTestDatabaseUrl("postgresql://laverie:laverie@localhost:5432/laverie_test"),
  ).not.toThrow();
  expect(() =>
    assertSafeTestDatabaseUrl("postgres://laverie:laverie@[::1]:5432/cents_test_ab12"),
  ).not.toThrow();
  expect(() =>
    assertSafeTestDatabaseUrl("postgresql://laverie:laverie@127.0.0.1:5432/test"),
  ).not.toThrow();
  expect(() =>
    assertSafeTestDatabaseUrl("postgresql://laverie:laverie@127.0.0.1:5432/test_orders"),
  ).not.toThrow();
});

test("requires a loopback host", () => {
  const message = refusal("postgresql://laverie:laverie@192.168.1.20:5432/laverie_transfer_test");
  expect(message).toContain(SAFE_TEST_DATABASE_CONVENTION);
  expect(message.toLowerCase()).toMatch(/loopback|127\.0\.0\.1|localhost/);
});

test("refuses Neon and other remote hosts", () => {
  const message = refusal(
    "postgresql://laverie:secret@ep-example-123456.us-east-2.aws.neon.tech/laverie_transfer_test?sslmode=require",
  );
  expect(message).toContain(SAFE_TEST_DATABASE_CONVENTION);
  expect(message.toLowerCase()).toMatch(/loopback|remote|neon|host/);
});

test("refuses query-parameter overrides for host, hostname, database, and dbname", () => {
  for (const param of ["host", "hostname", "database", "dbname"]) {
    const message = refusal(`${loopbackTestUrl}?${param}=elsewhere`);
    expect(message).toContain(SAFE_TEST_DATABASE_CONVENTION);
    expect(message.toLowerCase()).toContain(param);
  }
});

test("requires a dedicated test database name and refuses lookalikes", () => {
  for (const name of ["laverie_transfer", "laverie", "contest", "testing", "latest", "attest"]) {
    const message = refusal(`postgresql://laverie:laverie@127.0.0.1:5432/${name}`);
    expect(message).toContain(SAFE_TEST_DATABASE_CONVENTION);
    expect(message).toContain(name);
  }
});

test("refuses malformed URLs", () => {
  for (const url of ["", "not-a-url", "http://127.0.0.1:5432/laverie_transfer_test", "postgresql://"]) {
    const message = refusal(url);
    expect(message).toContain(SAFE_TEST_DATABASE_CONVENTION);
  }
  expect(refusal(undefined)).toContain(SAFE_TEST_DATABASE_CONVENTION);
});

test("a raw process.env.DATABASE_URL in a test fails lint", async () => {
  const eslint = new ESLint({ cwd: process.cwd() });
  const [result] = await eslint.lintText(
    "const databaseUrl = process.env.DATABASE_URL;\nvoid databaseUrl;\n",
    { filePath: "tests/forgotten-database-url.test.ts" },
  );
  expect(result?.messages.map((message) => message.message).join("\n")).toMatch(
    /safe-test-database|requireSafeTestDatabaseUrl|setupDisposableTestDatabase/,
  );
});

test("dropping or truncating schemas in a test fails lint", async () => {
  const eslint = new ESLint({ cwd: process.cwd() });
  const dropSql = ["drop", "schema", "if exists public cascade"].join(" ");
  const truncateSql = ["truncate", "staff", "restart identity cascade"].join(" ");
  const [drop] = await eslint.lintText(
    `await pool.query(${JSON.stringify(dropSql)});\n`,
    { filePath: "tests/forgotten-drop.test.ts" },
  );
  const [truncate] = await eslint.lintText(
    `await pool.query(${JSON.stringify(truncateSql)});\n`,
    { filePath: "tests/forgotten-truncate.test.ts" },
  );
  expect(drop?.messages.map((message) => message.message).join("\n")).toMatch(
    /safe-test-database|setupDisposableTestDatabase/,
  );
  expect(truncate?.messages.map((message) => message.message).join("\n")).toMatch(
    /safe-test-database|setupDisposableTestDatabase/,
  );
});

test("the safe test-DB helper may read DATABASE_URL and reset a disposable database", async () => {
  const eslint = new ESLint({ cwd: process.cwd() });
  const [result] = await eslint.lintFiles(["tests/helpers/safe-test-database.ts"]);
  expect(result?.messages.filter((message) => message.severity === 2)).toEqual([]);
});
