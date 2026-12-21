import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import { travelPhaseIndex, travelPhases } from "../transfer/phases";

const copiedOrder =
  /["']planned["']\s*,\s*["']sent["']\s*,\s*["']received["']\s*,\s*["']processing["']\s*,\s*["']ready_for_return["']\s*,\s*["']return_sent["']\s*,\s*["']returned["']/;

async function sourceFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await sourceFiles(path)));
    else if (/\.(ts|tsx)$/.test(entry.name)) files.push(path);
  }
  return files;
}

test("travel phases stay in lifecycle order", () => {
  expect([...travelPhases]).toEqual([
    "planned",
    "sent",
    "received",
    "processing",
    "ready_for_return",
    "return_sent",
    "returned",
  ]);
  expect(travelPhaseIndex("planned")).toBe(0);
  expect(travelPhaseIndex("returned")).toBe(6);
  expect(travelPhaseIndex("did_not_travel")).toBe(-1);
});

test("the travel phase list is not copied outside transfer/phases", async () => {
  const root = process.cwd();
  const copies: string[] = [];
  for (const dir of ["app", "i18n", "transfer", "staff"]) {
    for (const file of await sourceFiles(join(root, dir))) {
      if (file.endsWith("/transfer/phases.ts")) continue;
      if (copiedOrder.test(await readFile(file, "utf8"))) copies.push(file.slice(root.length + 1));
    }
  }
  expect(copies, "Use travelPhases from transfer/phases so step order stays in one list.").toEqual([]);
});
