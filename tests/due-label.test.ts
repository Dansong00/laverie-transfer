import { expect, test } from "vitest";
import { dueLabel } from "../i18n/dates";

const now = new Date("2026-12-14T15:00:00Z");

test("due chips use today, a weekday inside six days, a date from day seven, and a red overdue form", () => {
  expect(dueLabel("en", null, now)).toBe("No due date");
  expect(dueLabel("en", new Date("2026-12-14T18:00:00Z"), now)).toBe("Due today");
  expect(dueLabel("en", new Date("2026-12-16T15:00:00Z"), now)).toBe("Due Wed");
  expect(dueLabel("en", new Date("2026-12-20T15:00:00Z"), now)).toBe("Due Sun");
  expect(dueLabel("en", new Date("2026-12-21T15:00:00Z"), now)).toBe("Due Mon, Dec 21");
  expect(dueLabel("en", new Date("2026-12-07T15:00:00Z"), now)).toBe("Overdue since Mon, Dec 7");
  expect(dueLabel("es", new Date("2026-12-14T18:00:00Z"), now)).toBe("Para hoy");
  expect(dueLabel("es", new Date("2026-12-16T15:00:00Z"), now)).toBe("Para el mié");
  expect(dueLabel("es", new Date("2026-12-21T15:00:00Z"), now)).toBe("Para el lun, 21 dic");
  expect(dueLabel("es", new Date("2026-12-07T15:00:00Z"), now)).toBe("Vencido desde el lun, 7 dic");
});
