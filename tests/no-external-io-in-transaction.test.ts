import { ESLint } from "eslint";
import { expect, test } from "vitest";

const message =
  "Keep Twilio, fetch, and other external IO outside db.transaction() so a slow provider cannot hold a database lock.";

test("fetch inside a database transaction fails lint", async () => {
  const eslint = new ESLint({ cwd: process.cwd() });
  const [result] = await eslint.lintText(
    `export async function save(db: { transaction: (fn: () => Promise<void>) => Promise<void> }) {
  await db.transaction(async () => {
    await fetch("https://verify.twilio.com/");
  });
}
`,
    { filePath: "staff/copied-transaction-fetch.ts" },
  );
  expect(result?.messages.map((item) => item.message)).toEqual([message]);
});

test("Twilio verification inside a database transaction fails lint", async () => {
  const eslint = new ESLint({ cwd: process.cwd() });
  const [result] = await eslint.lintText(
    `import { checkVerification } from "./verify";
export async function verify(db: { transaction: (fn: () => Promise<void>) => Promise<void> }) {
  await db.transaction(async () => {
    await checkVerification("+12125550100", "123456", "VEaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
  });
}
`,
    { filePath: "staff/copied-transaction-verify.ts" },
  );
  expect(result?.messages.map((item) => item.message)).toEqual([message]);
});

test("staff sign-in keeps Twilio calls outside transactions", async () => {
  const eslint = new ESLint({ cwd: process.cwd() });
  const [result] = await eslint.lintFiles(["staff/codes.ts", "staff/verify.ts"]);
  expect(result?.messages.filter((item) => item.severity === 2)).toEqual([]);
});
