import { expect, test } from "vitest";
import { isCalendarDate, parseCalendarDate } from "../cents/report-date";
import { isOverdue, parseDueInstant, sortEligible } from "../i18n/dates";

const christmasAfternoonNy = new Date("2026-12-25T20:00:00.000Z");

test("a calendar day is a real YYYY-MM-DD value, not a rolled-over Date", () => {
  expect(parseCalendarDate("2026-12-25")).toBe("2026-12-25");
  expect(isCalendarDate("2026-12-25")).toBe(true);
  expect(parseCalendarDate("2026-02-30")).toBeNull();
  expect(parseCalendarDate("2026-12-25T05:00:00.000Z")).toBeNull();
});

test("parseDueInstant accepts stored ISO instants and rejects date-only calendar days", () => {
  expect(parseDueInstant("2026-12-25T05:00:00.000Z")?.toISOString()).toBe("2026-12-25T05:00:00.000Z");
  expect(parseDueInstant(new Date("2026-12-25T05:00:00.000Z"))?.toISOString()).toBe("2026-12-25T05:00:00.000Z");
  expect(parseDueInstant("2026-12-25")).toBeNull();
  expect(parseDueInstant("2026-12-25T00:00:00")).toBeNull();
});

test("a date-only due string is not overdue on that New York calendar day", () => {
  expect(isOverdue("2026-12-25", christmasAfternoonNy)).toBe(false);
  expect(isOverdue("2026-12-25T05:00:00.000Z", christmasAfternoonNy)).toBe(false);
  expect(isOverdue(new Date("2026-12-25T05:00:00.000Z"), christmasAfternoonNy)).toBe(false);
});

test("sortEligible does not treat a date-only due string as the previous New York day", () => {
  const sorted = sortEligible(
    [
      { orderNumber: "dated", dueAt: "2026-12-25" },
      { orderNumber: "instant", dueAt: "2026-12-25T05:00:00.000Z" },
    ],
    null,
    christmasAfternoonNy,
  );
  expect(sorted.map((row) => row.orderNumber)).toEqual(["instant", "dated"]);
});
