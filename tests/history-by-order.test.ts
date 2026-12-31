import { expect, test } from "vitest";
import { historyByOrderNumber, type BoardHistoryEntry } from "../transfer/board-snapshot";

function entry(orderNumber: string, action: string, id: string): BoardHistoryEntry {
  return {
    staffName: "Taylor",
    reason: null,
    handoff: {
      id,
      operationId: "op-" + id,
      batchId: "SOHO-B001",
      storeId: "soho",
      orderNumber,
      staffId: "staff-1",
      at: "2026-12-01T16:00:00.000Z",
      action,
      fromPhase: "planned",
      toPhase: "sent",
      corrects: null,
    },
  };
}

const history = [
  entry("2", "send", "h1"),
  entry("1", "send", "h2"),
  entry("2", "receive", "h3"),
  entry("3", "send", "h4"),
  entry("1", "receive", "h5"),
  entry("1", "startProcessing", "h6"),
  entry("2", "correctSentMembership", "h7"),
];

function filtered(orderNumber: string, rows = history) {
  return rows.filter((item) => item.handoff.orderNumber === orderNumber);
}

test("grouping history once keeps each order's entries in the original scan order", () => {
  const grouped = historyByOrderNumber(history);
  for (const orderNumber of ["1", "2", "3", "4"]) {
    expect(grouped.get(orderNumber) ?? []).toEqual(filtered(orderNumber));
  }
  expect([...grouped.keys()]).toEqual(["2", "1", "3"]);
});

test("a later in-place snapshot regroups to the same per-order history as a fresh filter", () => {
  const updated = [...history, entry("3", "receive", "h8"), entry("1", "markReady", "h9")];
  const grouped = historyByOrderNumber(updated);
  for (const orderNumber of ["1", "2", "3"]) {
    expect(grouped.get(orderNumber) ?? []).toEqual(filtered(orderNumber, updated));
  }
});
