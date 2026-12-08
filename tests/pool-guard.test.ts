import { ESLint } from "eslint";
import { expect, test } from "vitest";

test("a direct pg.Pool outside the shared factory fails lint", async () => {
  const eslint = new ESLint({ cwd: process.cwd() });
  const [result] = await eslint.lintText(
    'import pg from "pg";\nconst pool = new pg.Pool({ connectionString: "postgres://localhost/laverie" });\nvoid pool;\n',
    { filePath: "scripts/forgotten-pool.mjs" },
  );
  expect(result?.messages.map((message) => message.message)).toEqual([
    "Use createPool() so an idle client error is logged and connection and query waits stay bounded. Do not construct pg.Pool directly.",
  ]);
});

test("the shared factory is allowed to construct the pool", async () => {
  const eslint = new ESLint({ cwd: process.cwd() });
  const [result] = await eslint.lintFiles(["db/pool.mjs"]);
  expect(result?.messages.filter((message) => message.severity === 2)).toEqual([]);
});
