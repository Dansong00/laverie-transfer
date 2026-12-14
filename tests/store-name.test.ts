import { ESLint } from "eslint";
import { expect, test } from "vitest";

const message =
  "Use stores.soho or stores.east_village from db/stores so a store's display name stays in one place.";

test("a copied store display name in the UI fails lint", async () => {
  const eslint = new ESLint({ cwd: process.cwd() });
  const [result] = await eslint.lintText(
    'const soho = "SoHo";\nconst east = "East Village";\nconst sentence = "Transfer board for SoHo and East Village.";\nexport const label = <>{soho}{east}{sentence}<h1>SoHo</h1></>;\n',
    { filePath: "app/copied-store.tsx" },
  );
  expect(result?.messages.map((item) => item.message)).toEqual([message, message, message]);
});

test("db/stores is the allowed source for the display names", async () => {
  const eslint = new ESLint({ cwd: process.cwd() });
  const [result] = await eslint.lintFiles(["db/stores.ts"]);
  expect(result?.messages.filter((item) => item.severity === 2)).toEqual([]);
});
