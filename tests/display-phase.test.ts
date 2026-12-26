import { ESLint } from "eslint";
import { expect, test } from "vitest";
import { deriveBatchState } from "../transfer/batch-state";

const message =
  "Use displayPhase from transfer/batch-state. derivedPhase was a leftover alias and can drift from the section label.";

test("deriveBatchState exposes one display phase for the section label", () => {
  const state = deriveBatchState({
    cancelledAt: null,
    contentsChanged: true,
    contentsConfirmedAt: null,
    origin: "soho",
    destination: "east_village",
    phaseCounts: {},
    received: false,
  });
  expect(state.displayPhase).toBe("sent");
  expect(state).not.toHaveProperty("derivedPhase");
});

test("the leftover derivedPhase alias fails lint", async () => {
  const eslint = new ESLint({ cwd: process.cwd() });
  const [result] = await eslint.lintText(
    'export const label = card.derivedPhase ?? "planned";\n',
    { filePath: "app/copied-derived-phase.ts" },
  );
  expect(result?.messages.map((item) => item.message)).toEqual([message]);
});

test("board cards and batch state use displayPhase", async () => {
  const eslint = new ESLint({ cwd: process.cwd() });
  const results = await eslint.lintFiles([
    "transfer/batch-state.ts",
    "transfer/board.ts",
    "app/board/batch-card.tsx",
    "app/board/page.tsx",
  ]);
  expect(results.flatMap((result) => result.messages.filter((item) => item.severity === 2))).toEqual([]);
});
