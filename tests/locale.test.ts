import { expect, test } from "vitest";
import { preferredLocale } from "../staff/locale";

test("the saved language wins over a stale locale cookie", () => {
  expect(preferredLocale("es", "en")).toBe("es");
  expect(preferredLocale("en", "es")).toBe("en");
  expect(preferredLocale(null, "es")).toBe("es");
  expect(preferredLocale(undefined, "nope")).toBe("en");
});
