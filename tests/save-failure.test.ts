import { expect, test } from "vitest";
import { classifySaveFailure, rowRejectionReason } from "../app/board/save-failure";
import type { BoardSnapshot } from "../transfer/board-snapshot";

const snapshot: BoardSnapshot = {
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
  phaseCounts: { processing: 1 },
  total: 1,
  ready: 0,
  orders: [{
    membershipId: "A",
    active: true,
    phase: "ready_for_return",
    orderNumber: "A",
    dueAt: null,
    customerFirstName: "Sam",
    customerLastName: "Lee",
    customerLastInitial: "L",
    isPersonalDetergent: false,
  }],
  history: [],
  emptyCorrections: [],
};

test("unknown outcomes stay retryable and business-rule codes do not", () => {
  expect(classifySaveFailure({ ok: false, operationId: "op-1" })).toBe("unknown");
  expect(classifySaveFailure({ ok: false, pending: true, operationId: "op-1" })).toBe("unknown");
  expect(classifySaveFailure({ ok: false, code: "BATCH_VERSION_CONFLICT" })).toBe("conflict");
  expect(classifySaveFailure({ ok: false, code: "BATCH_CANCELLED" })).toBe("cancelled");
  expect(classifySaveFailure({ ok: false, code: "BATCH_SIGN_IN_REQUIRED" })).toBe("auth");
  expect(classifySaveFailure({ ok: false, code: "BATCH_ORDERS_CANNOT_MARK_READY" })).toBe("rejected");
});

test("row rejection copy uses the latest status of that order", () => {
  const mixed = {
    ...snapshot,
    orders: [
      { ...snapshot.orders[0], orderNumber: "A", phase: "processing" },
      { ...snapshot.orders[0], membershipId: "B", orderNumber: "B", phase: "ready_for_return" },
    ],
  };
  expect(rowRejectionReason("en", "BATCH_ORDERS_CANNOT_MARK_READY", mixed, "B", "East Village"))
    .toBe("Can't mark ready: this order is now Ready for return.");
  expect(rowRejectionReason("en", "BATCH_ORDERS_CANNOT_MARK_READY", mixed, "A", "East Village"))
    .toBe("Can't mark ready: this order is now Processing.");
});

test("row rejection copy uses the latest status and receiving store", () => {
  expect(rowRejectionReason("en", "BATCH_ORDERS_CANNOT_MARK_READY", snapshot, "A", "East Village"))
    .toBe("Can't mark ready: this order is now Ready for return.");
  expect(rowRejectionReason("es", "BATCH_ORDERS_CANNOT_START_PROCESSING", snapshot, "A", "East Village"))
    .toBe("No se puede iniciar: este pedido ahora está Listo para devolver.");
  expect(rowRejectionReason("en", "BATCH_RECEIVING_STORE_REQUIRED", snapshot, "A", "East Village"))
    .toBe("Only East Village can update these orders.");
  expect(rowRejectionReason("en", "BATCH_STAFF_REQUIRED", snapshot, "A", "East Village"))
    .toBe("You don't have access to this anymore.");
});
