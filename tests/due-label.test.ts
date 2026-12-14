import { expect, test } from "vitest";
import { dueLabel } from "../i18n/dates";

const now = new Date("2026-12-14T15:00:00Z");

test("due chips say today or a weekday, with no trailing period", () => {
  expect(dueLabel("en", null, now)).toBe("No due date");
  expect(dueLabel("en", new Date("2026-12-14T18:00:00Z"), now)).toBe("Due today");
  expect(dueLabel("en", new Date("2026-12-16T15:00:00Z"), now)).toBe("Due Wed");
  expect(dueLabel("es", new Date("2026-12-14T18:00:00Z"), now)).toBe("Vence hoy");
  expect(dueLabel("es", new Date("2026-12-16T15:00:00Z"), now)).toBe("Vence el mié");
});
