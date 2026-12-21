import { ESLint } from "eslint";
import { expect, test } from "vitest";

const message =
  "Import stores and StoreId from db/stores. db/eligible-orders only exports eligibility queries.";

test("importing store identity from eligible-orders fails lint", async () => {
  const eslint = new ESLint({ cwd: process.cwd() });
  const [result] = await eslint.lintText(
    'import { stores, type StoreId } from "../db/eligible-orders";\nexport const id: StoreId = "soho";\nvoid stores;\n',
    { filePath: "app/copied-store-id.ts" },
  );
  expect(result?.messages.map((item) => item.message)).toEqual([message]);
});

test("re-exporting store identity from eligible-orders fails lint", async () => {
  const eslint = new ESLint({ cwd: process.cwd() });
  const [result] = await eslint.lintText(
    'export { stores, type StoreId } from "./stores";\n',
    { filePath: "db/eligible-orders.ts" },
  );
  expect(result?.messages.map((item) => item.message)).toEqual([message]);
});

test("db/stores remains the allowed store identity module", async () => {
  const eslint = new ESLint({ cwd: process.cwd() });
  const [result] = await eslint.lintFiles(["db/stores.ts", "db/eligible-orders.ts"]);
  expect(result?.messages.filter((item) => item.severity === 2)).toEqual([]);
});
