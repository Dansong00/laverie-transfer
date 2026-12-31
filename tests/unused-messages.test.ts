import { expect, test } from "vitest";
import { localeKeyDrift, unusedMessageKeys } from "../scripts/unused-messages";

const root = process.cwd();

test("every translation key is used, and both locales define the same keys", () => {
  const unused = unusedMessageKeys(root);
  expect(
    unused,
    unused.map((key) => `Unused translation key "${key}". Delete it from i18n/en.ts and i18n/es.ts, or reference it from code.`).join(" "),
  ).toEqual([]);

  const drift = localeKeyDrift();
  expect(
    drift.missingFromEs,
    drift.missingFromEs.map((key) => `Translation key "${key}" is missing from i18n/es.ts. Add the Spanish string, or delete the key from i18n/en.ts.`).join(" "),
  ).toEqual([]);
  expect(
    drift.missingFromEn,
    drift.missingFromEn.map((key) => `Translation key "${key}" is missing from i18n/en.ts. Add the English string, or delete the key from i18n/es.ts.`).join(" "),
  ).toEqual([]);
});
