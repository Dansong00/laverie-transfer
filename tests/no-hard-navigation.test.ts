import { ESLint } from "eslint";
import { expect, test } from "vitest";

const message = "Apply the result in place, or use router.refresh() inside startTransition.";

test("hard location replace and reload are banned under app/", async () => {
  const eslint = new ESLint({ cwd: process.cwd() });
  const [replace] = await eslint.lintText("window.location.replace('/board');\n", {
    filePath: "app/board/example.tsx",
  });
  const [reload] = await eslint.lintText("location.reload();\n", {
    filePath: "app/ui/example.tsx",
  });
  const [documentReload] = await eslint.lintText("document.location.reload();\n", {
    filePath: "app/board/example.tsx",
  });
  const [computedReload] = await eslint.lintText('window.location["reload"]();\n', {
    filePath: "app/board/example.tsx",
  });
  expect(replace?.messages.map((item) => item.message)).toEqual([message]);
  expect(reload?.messages.map((item) => item.message)).toEqual([message]);
  expect(documentReload?.messages.map((item) => item.message)).toEqual([message]);
  expect(computedReload?.messages.map((item) => item.message)).toEqual([message]);
});

test("the sign-out button remains the only app exemption", async () => {
  const eslint = new ESLint({ cwd: process.cwd() });
  const [result] = await eslint.lintText("window.location.replace('/');\n", {
    filePath: "app/ui/sign-out-button.tsx",
  });
  expect(result?.messages.filter((item) => item.ruleId === "laverie/no-hard-navigation")).toEqual([]);
});

test("board and order sheets no longer hard-reload", async () => {
  const eslint = new ESLint({ cwd: process.cwd() });
  const results = await eslint.lintFiles([
    "app/use-batch-change.ts",
    "app/board/store-actions.tsx",
    "app/ui/order-sheet.tsx",
    "app/orders/planner.tsx",
    "app/staff/directory.tsx",
  ]);
  expect(results.flatMap((result) => result.messages.filter((item) => item.ruleId === "laverie/no-hard-navigation"))).toEqual([]);
});
