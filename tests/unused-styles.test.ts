import { expect, test } from "vitest";
import { phaseIds } from "../i18n/transfer";
import { dropUnusedSelectors, dynamicSuffixes, unusedStyleClasses } from "../scripts/unused-styles";

const root = process.cwd();

test("style classes are referenced by the UI, or follow a transfer phase", () => {
  expect(dynamicSuffixes["s-"]).toEqual(phaseIds.map((phase) => phase.replaceAll("_", "-")));
  const unused = [...unusedStyleClasses(root).entries()].flatMap(([file, names]) => names.map((name) => `${file} .${name}`));
  expect(unused, "Delete the class, or add it to a className. s- and badge- classes have to match a transfer phase.").toEqual([]);
});

test("an unreferenced class selector is removed and a referenced one stays", () => {
  const css = ".pin-card, .btn { color: black; }\n.pin-card { padding: 0; }\n@media (max-width: 1px) { .pin-dot { width: 1px; } }\n";
  expect(dropUnusedSelectors(css, new Set(["pin-card", "pin-dot"]))).toBe(".btn { color: black; }\n");
});
