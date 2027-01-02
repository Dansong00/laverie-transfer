import { expect, test } from "vitest";
import {
  batchDetailReducer,
  initialBatchDetailState,
  withSavingOptimism,
} from "../app/board/batch-detail-state";
import type { BoardSnapshot } from "../transfer/board-snapshot";
import { applyOptimisticCommand } from "../transfer/board-snapshot";

function snapshot(overrides: Partial<BoardSnapshot> = {}): BoardSnapshot {
  return {
    id: "SOHO-B001",
    version: 4,
    origin: "soho",
    destination: "east_village",
    cancelledAt: null,
    contentsChanged: false,
    contentsConfirmedAt: null,
    travel: "received",
    section: "processing",
    displayPhase: "processing",
    phaseCounts: { processing: 2, ready_for_return: 1 },
    total: 3,
    ready: 1,
    orders: [
      order("A", "processing"),
      order("B", "processing"),
      order("C", "ready_for_return"),
    ],
    history: [],
    emptyCorrections: [],
    ...overrides,
  };
}

function order(orderNumber: string, phase: string) {
  return {
    membershipId: orderNumber,
    active: true,
    phase,
    orderNumber,
    dueAt: null,
    customerFirstName: "Sam",
    customerLastName: "Lee",
    customerLastInitial: "L",
    isPersonalDetergent: false,
  };
}

const markReadyA = {
  kind: "runAction" as const,
  action: "markReady" as const,
  origin: "soho" as const,
  store: "east_village" as const,
  batchId: "SOHO-B001",
  expectedVersion: 4,
  orderKeys: [{ storeId: "soho" as const, orderNumber: "A" }],
};

test("a save starts by switching the row chip and bumping the optimistic version", () => {
  const started = batchDetailReducer(initialBatchDetailState(snapshot()), {
    type: "saveStarted",
    seq: 1,
    command: markReadyA,
    orderNumbers: ["A"],
    operationId: "op-1",
  });
  expect(started.snapshot.orders.find((item) => item.orderNumber === "A")?.phase).toBe("ready_for_return");
  expect(started.snapshot.ready).toBe(2);
  expect(started.snapshot.version).toBe(5);
  expect(started.rows.A.status).toBe("saving");
});

test("a confirmed save applies the server snapshot and tints the changed row", () => {
  const started = batchDetailReducer(initialBatchDetailState(snapshot()), {
    type: "saveStarted",
    seq: 1,
    command: markReadyA,
    orderNumbers: ["A"],
    operationId: "op-1",
  });
  const saved = batchDetailReducer(started, {
    type: "saveSucceeded",
    seq: 1,
    snapshot: snapshot({ version: 5, ready: 2, phaseCounts: { processing: 1, ready_for_return: 2 }, orders: [
      order("A", "ready_for_return"),
      order("B", "processing"),
      order("C", "ready_for_return"),
    ] }),
    replayed: false,
    orderNumbers: ["A"],
  });
  expect(saved.confirmed.version).toBe(5);
  expect(saved.rows.A.status).toBe("idle");
  expect(saved.tinted).toEqual(["A"]);
});

test("a failed save rolls the chip back and keeps a retry command", () => {
  const started = batchDetailReducer(initialBatchDetailState(snapshot()), {
    type: "saveStarted",
    seq: 1,
    command: markReadyA,
    orderNumbers: ["A"],
    operationId: "op-1",
  });
  const failed = batchDetailReducer(started, {
    type: "saveFailed",
    seq: 1,
    orderNumbers: ["A"],
    operationId: "op-1",
    command: markReadyA,
  });
  expect(failed.snapshot.orders.find((item) => item.orderNumber === "A")?.phase).toBe("processing");
  expect(failed.snapshot.version).toBe(4);
  expect(failed.rows.A).toMatchObject({ status: "failed", operationId: "op-1" });
});

test("a version conflict restores the confirmed snapshot and locks the dock", () => {
  const started = batchDetailReducer(initialBatchDetailState(snapshot()), {
    type: "saveStarted",
    seq: 1,
    command: markReadyA,
    orderNumbers: ["A"],
    operationId: "op-1",
  });
  const conflict = batchDetailReducer(started, { type: "saveConflict", seq: 1, orderNumbers: ["A"] });
  expect(conflict.snapshot.orders.find((item) => item.orderNumber === "A")?.phase).toBe("processing");
  expect(conflict.conflict).toBe(true);
  expect(conflict.dockLocked).toBe(true);
});

test("a late success does not clear a newer conflict until Review", () => {
  const first = batchDetailReducer(initialBatchDetailState(snapshot()), {
    type: "saveStarted",
    seq: 1,
    command: markReadyA,
    orderNumbers: ["A"],
    operationId: "op-1",
  });
  const secondCommand = { ...markReadyA, expectedVersion: 5, orderKeys: [{ storeId: "soho" as const, orderNumber: "B" }] };
  const second = batchDetailReducer(first, {
    type: "saveStarted",
    seq: 2,
    command: secondCommand,
    orderNumbers: ["B"],
    operationId: "op-2",
  });
  const conflicted = batchDetailReducer(second, { type: "saveConflict", seq: 2, orderNumbers: ["B"] });
  expect(conflicted.conflict).toBe(true);
  expect(conflicted.dockLocked).toBe(true);

  const lateSuccess = batchDetailReducer(conflicted, {
    type: "saveSucceeded",
    seq: 1,
    snapshot: snapshot({
      version: 5,
      ready: 2,
      phaseCounts: { processing: 1, ready_for_return: 2 },
      orders: [order("A", "ready_for_return"), order("B", "processing"), order("C", "ready_for_return")],
    }),
    replayed: false,
    orderNumbers: ["A"],
  });
  expect(lateSuccess.conflict).toBe(true);
  expect(lateSuccess.dockLocked).toBe(true);
  expect(lateSuccess.tinted).toEqual([]);
  expect(lateSuccess.confirmed.version).toBe(5);
  expect(lateSuccess.confirmed.orders.find((item) => item.orderNumber === "A")?.phase).toBe("ready_for_return");

  const reviewed = batchDetailReducer(lateSuccess, {
    type: "reviewed",
    snapshot: snapshot({
      version: 6,
      ready: 2,
      phaseCounts: { processing: 1, ready_for_return: 2 },
      orders: [order("A", "ready_for_return"), order("B", "processing"), order("C", "ready_for_return")],
    }),
    tinted: ["A"],
  });
  expect(reviewed.conflict).toBe(false);
  expect(reviewed.dockLocked).toBe(false);
});

test("an older success does not overwrite a newer confirmed snapshot", () => {
  const first = batchDetailReducer(initialBatchDetailState(snapshot()), {
    type: "saveStarted",
    seq: 1,
    command: markReadyA,
    orderNumbers: ["A"],
    operationId: "op-1",
  });
  const secondCommand = { ...markReadyA, expectedVersion: 5, orderKeys: [{ storeId: "soho" as const, orderNumber: "B" }] };
  const second = batchDetailReducer(first, {
    type: "saveStarted",
    seq: 2,
    command: secondCommand,
    orderNumbers: ["B"],
    operationId: "op-2",
  });
  const newer = snapshot({
    version: 6,
    ready: 3,
    section: "ready_for_return",
    displayPhase: "ready_for_return",
    phaseCounts: { ready_for_return: 3 },
    orders: [order("A", "ready_for_return"), order("B", "ready_for_return"), order("C", "ready_for_return")],
  });
  const afterSecond = batchDetailReducer(second, {
    type: "saveSucceeded",
    seq: 2,
    snapshot: newer,
    replayed: false,
    orderNumbers: ["B"],
  });
  const afterFirst = batchDetailReducer(afterSecond, {
    type: "saveSucceeded",
    seq: 1,
    snapshot: snapshot({ version: 5, ready: 2, orders: [
      order("A", "ready_for_return"),
      order("B", "processing"),
      order("C", "ready_for_return"),
    ] }),
    replayed: false,
    orderNumbers: ["A"],
  });
  expect(afterFirst.confirmed.version).toBe(6);
  expect(afterFirst.snapshot.orders.find((item) => item.orderNumber === "B")?.phase).toBe("ready_for_return");
  expect(afterFirst.rows.A.status).toBe("idle");
});

test("an earlier success arriving after a later conflict leaves the conflict until Review", () => {
  const first = batchDetailReducer(initialBatchDetailState(snapshot()), {
    type: "saveStarted",
    seq: 1,
    command: markReadyA,
    orderNumbers: ["A"],
    operationId: "op-1",
  });
  const secondCommand = { ...markReadyA, expectedVersion: 5, orderKeys: [{ storeId: "soho" as const, orderNumber: "B" }] };
  const second = batchDetailReducer(first, {
    type: "saveStarted",
    seq: 2,
    command: secondCommand,
    orderNumbers: ["B"],
    operationId: "op-2",
  });
  const conflict = batchDetailReducer(second, { type: "saveConflict", seq: 2, orderNumbers: ["B"] });
  const late = batchDetailReducer(conflict, {
    type: "saveSucceeded",
    seq: 1,
    snapshot: snapshot({ version: 5, ready: 2, orders: [
      order("A", "ready_for_return"),
      order("B", "processing"),
      order("C", "ready_for_return"),
    ] }),
    replayed: false,
    orderNumbers: ["A"],
  });
  expect(late.conflict).toBe(true);
  expect(late.dockLocked).toBe(true);
  expect(late.tinted).toEqual([]);
  const reviewed = batchDetailReducer(late, {
    type: "reviewed",
    snapshot: snapshot({ version: 5 }),
    tinted: [],
  });
  expect(reviewed.conflict).toBe(false);
});

test("a cancelled batch keeps the dock locked", () => {
  const cancelled = batchDetailReducer(initialBatchDetailState(snapshot()), { type: "saveCancelled" });
  expect(cancelled.cancelled).toBe(true);
  expect(cancelled.dockLocked).toBe(true);
});

test("a confirmed save keeps the optimistic chip of a still-queued sibling", () => {
  const first = batchDetailReducer(initialBatchDetailState(snapshot()), {
    type: "saveStarted",
    seq: 1,
    command: markReadyA,
    orderNumbers: ["A"],
    operationId: "op-1",
  });
  const secondCommand = { ...markReadyA, expectedVersion: 5, orderKeys: [{ storeId: "soho" as const, orderNumber: "B" }] };
  const second = batchDetailReducer(first, {
    type: "saveStarted",
    seq: 2,
    command: secondCommand,
    orderNumbers: ["B"],
    operationId: "op-2",
  });
  const saved = batchDetailReducer(second, {
    type: "saveSucceeded",
    seq: 1,
    snapshot: snapshot({
      version: 5,
      ready: 2,
      phaseCounts: { processing: 1, ready_for_return: 2 },
      orders: [order("A", "ready_for_return"), order("B", "processing"), order("C", "ready_for_return")],
    }),
    replayed: false,
    orderNumbers: ["A"],
  });
  expect(saved.rows.B.status).toBe("saving");
  expect(withSavingOptimism(saved.snapshot, saved.rows).orders.find((item) => item.orderNumber === "B")?.phase).toBe("ready_for_return");
});

test("a business-rule rejection restores the real status and keeps no retry operation", () => {
  const started = batchDetailReducer(initialBatchDetailState(snapshot()), {
    type: "saveStarted",
    seq: 1,
    command: markReadyA,
    orderNumbers: ["A"],
    operationId: "op-1",
  });
  const rejected = batchDetailReducer(started, {
    type: "saveRejected",
    seq: 1,
    orderNumbers: ["A"],
    reasons: { A: "Can't mark ready: this order is now Ready for return." },
    snapshot: snapshot({
      version: 5,
      orders: [order("A", "ready_for_return"), order("B", "processing"), order("C", "ready_for_return")],
    }),
  });
  expect(rejected.snapshot.orders.find((item) => item.orderNumber === "A")?.phase).toBe("ready_for_return");
  expect(rejected.rows.A).toMatchObject({ status: "rejected", operationId: null });
});

test("moving an order back from ready for return updates the optimistic chip", () => {
  const moved = applyOptimisticCommand(snapshot(), {
    kind: "stepBackOrder",
    origin: "soho",
    store: "east_village",
    batchId: "SOHO-B001",
    expectedVersion: 4,
    orderKey: { storeId: "soho", orderNumber: "C" },
    reason: "Needs more drying",
  });
  expect(moved.orders.find((item) => item.orderNumber === "C")?.phase).toBe("processing");
  expect(moved.ready).toBe(0);
  expect(moved.section).toBe("processing");
});
