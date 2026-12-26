import { ESLint } from "eslint";
import { expect, test } from "vitest";

const message =
  "Parse due dates with parseDueInstant() so a date-only string cannot become UTC midnight and roll back a New York calendar day.";

test("new Date(dueAt) fails lint", async () => {
  const eslint = new ESLint({ cwd: process.cwd() });
  const [result] = await eslint.lintText(
    'export function overdue(dueAt: string) { return new Date(dueAt); }\n',
    { filePath: "i18n/copied-due-parse.ts" },
  );
  expect(result?.messages.map((item) => item.message)).toEqual([message]);
});

test("new Date(row.dueAt) fails lint", async () => {
  const eslint = new ESLint({ cwd: process.cwd() });
  const [result] = await eslint.lintText(
    "export function label(row: { dueAt: string }) { return new Date(row.dueAt); }\n",
    { filePath: "app/copied-due-parse.ts" },
  );
  expect(result?.messages.map((item) => item.message)).toEqual([message]);
});

test("parseDueInstant remains the allowed due-date parser", async () => {
  const eslint = new ESLint({ cwd: process.cwd() });
  const [result] = await eslint.lintFiles(["i18n/dates.ts", "app/plan-membership.ts"]);
  expect(result?.messages.filter((item) => item.severity === 2)).toEqual([]);
});
