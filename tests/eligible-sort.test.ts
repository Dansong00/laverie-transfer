import { expect, test } from "vitest";
import { sortEligible } from "../i18n/dates";

const now = new Date("2026-12-14T15:00:00Z");

function order(orderNumber: string, dueAt: string | null) {
  return { orderNumber, dueAt };
}

test("eligible orders sort overdue first, then by due date, then by id", () => {
  const sorted = sortEligible([
    order("TSOH002", "2026-12-14T18:00:00Z"),
    order("TSOH012", "2026-12-22T15:00:00Z"),
    order("TSOH001", "2026-12-14T18:00:00Z"),
    order("TSOH014", "2026-12-07T15:00:00Z"),
    order("TSOH011", "2026-12-19T15:00:00Z"),
    order("TSOH009", null),
  ], null, now);
  expect(sorted.map(item => item.orderNumber)).toEqual([
    "TSOH014",
    "TSOH001",
    "TSOH002",
    "TSOH011",
    "TSOH012",
    "TSOH009",
  ]);
});

test("an order removed during the undo window stays at the top after the sort", () => {
  const sorted = sortEligible([
    order("TSOH014", "2026-12-07T15:00:00Z"),
    order("TSOH008", "2026-12-16T15:00:00Z"),
  ], "TSOH008", now);
  expect(sorted.map(item => item.orderNumber)).toEqual(["TSOH008", "TSOH014"]);
});
