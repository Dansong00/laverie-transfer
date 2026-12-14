import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

test("the health example follows the journal instead of naming one migration", () => {
  const readme = readFileSync("README.md", "utf8");
  const example = readme.match(/```json\n([\s\S]*?)```/)?.[1] ?? "";
  expect(example).toContain('"migrationVersion"');
  expect(example).toContain("drizzle/meta/_journal.json");
  expect(
    example,
    "Describe the hash from drizzle/meta/_journal.json. Do not paste a drizzle/NNNN_ filename.",
  ).not.toMatch(/\d{4}_[a-z0-9_]+/);
  expect(
    example,
    "Describe id as the count of entries in drizzle/meta/_journal.json. Do not paste a migration number.",
  ).not.toMatch(/"id"\s*:\s*\d+/);
});
