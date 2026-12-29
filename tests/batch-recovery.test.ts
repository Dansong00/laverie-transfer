import { expect, test, vi } from "vitest";
import {
  migrateLegacyPendingOperations,
  openPendingStorage,
  pendingBatchPrefix,
  pendingOperationSlot,
  pendingOperationTtlMs,
  pendingStorePrefix,
  persistOutgoingChange,
  plannerRecoveryPrefix,
  readPendingOperation,
  recoverPendingOperations,
  writePendingOperation,
} from "../app/batch-pending";
import { commandIdentity, confirmationStillCurrent } from "../app/command-identity";
import {
  rememberFailedEditorAction,
  retryEditorAction,
  retryFailedEditorAction,
} from "../app/editor-retry";
import { refreshPlanMembers } from "../app/plan-membership";
import { dueLabel } from "../i18n/dates";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    get length() {
      return Object.keys(data).length;
    },
    key(index: number) {
      return Object.keys(data)[index] ?? null;
    },
    getItem(key: string) {
      return Object.hasOwn(data, key) ? data[key] : null;
    },
    setItem(key: string, value: string) {
      data[key] = value;
    },
    removeItem(key: string) {
      delete data[key];
    },
    snapshot() {
      return { ...data };
    },
  };
}

test("pending operations are keyed by batch so concurrent edits do not collide", () => {
  const staffId = "staff-1";
  const origin = "soho";
  expect(pendingStorePrefix(staffId, origin)).toBe("planned-batch:staff-1:soho:");
  expect(pendingBatchPrefix(staffId, origin, "SOHO-B001")).toBe("planned-batch:staff-1:soho:SOHO-B001:");
  expect(pendingBatchPrefix(staffId, origin, "SOHO-B002")).not.toBe(
    pendingBatchPrefix(staffId, origin, "SOHO-B001"),
  );

  const storage = memoryStorage({
    "planned-batch:staff-1:soho:SOHO-B001:op-a": JSON.stringify({
      kind: "updateBatch",
      batchId: "SOHO-B001",
      add: [],
      remove: [{ orderNumber: "1" }],
    }),
    "planned-batch:staff-1:soho:SOHO-B002:op-b": JSON.stringify({
      kind: "runAction",
      action: "send",
      batchId: "SOHO-B002",
    }),
  });

  expect(readPendingOperation(storage, pendingBatchPrefix(staffId, origin, "SOHO-B001"))).toMatchObject({
    status: "ok",
    command: { batchId: "SOHO-B001", kind: "updateBatch" },
  });
  expect(readPendingOperation(storage, pendingBatchPrefix(staffId, origin, "SOHO-B002"))).toMatchObject({
    status: "ok",
    command: { batchId: "SOHO-B002", action: "send" },
  });
});

test("corrupted browser storage is ignored without throwing during recovery", () => {
  const storage = memoryStorage({
    "planned-batch:staff-1:soho:SOHO-B001:bad": "{not-json",
    "planned-batch:staff-1:soho:SOHO-B002:ok": JSON.stringify({
      kind: "deleteBatch",
      batchId: "SOHO-B002",
    }),
  });

  let recovered: ReturnType<typeof recoverPendingOperations> | undefined;
  expect(() => {
    recovered = recoverPendingOperations(storage, pendingStorePrefix("staff-1", "soho"));
  }).not.toThrow();
  expect(recovered?.corruptKeys).toEqual(["planned-batch:staff-1:soho:SOHO-B001:bad"]);
  expect(recovered?.pending).toMatchObject([{ command: { kind: "deleteBatch", batchId: "SOHO-B002" } }]);
  expect(storage.getItem("planned-batch:staff-1:soho:SOHO-B001:bad")).toBeNull();
});

test("Retry after a rejected Mark sent issues a send request", async () => {
  const submit = vi.fn(async () => ({ ok: true as const, version: 3, batchId: "SOHO-B001", replayed: false, sent: true, cancelled: false }));
  await retryEditorAction({
    uncertain: false,
    failed: { kind: "send", origin: "soho", batchId: "SOHO-B001", expectedVersion: 2 },
    submit,
  });
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submit).toHaveBeenCalledWith({
    kind: "runAction",
    action: "send",
    origin: "soho",
    batchId: "SOHO-B001",
    expectedVersion: 2,
  });
});

test("Retry after a rejected Cancel batch issues a cancel request", async () => {
  const submit = vi.fn(async () => ({ ok: true as const, version: 3, batchId: "SOHO-B001", replayed: false, sent: false, cancelled: true }));
  await retryEditorAction({
    uncertain: false,
    failed: { kind: "cancel", origin: "soho", batchId: "SOHO-B001", expectedVersion: 4 },
    submit,
  });
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submit).toHaveBeenCalledWith({
    kind: "deleteBatch",
    origin: "soho",
    batchId: "SOHO-B001",
    expectedVersion: 4,
  });
});

test("a version conflict on Mark sent does not keep a retry target at the newer version", async () => {
  const remembered = rememberFailedEditorAction({
    kind: "send",
    origin: "soho",
    batchId: "SOHO-B001",
    expectedVersion: 4,
    outcome: { ok: false, code: "BATCH_VERSION_CONFLICT", version: 5 },
  });
  expect(remembered).toEqual({ failed: null, needsReview: true, version: 5 });

  const submit = vi.fn(async () => ({ ok: true as const, version: 6, batchId: "SOHO-B001", replayed: false, sent: true, cancelled: false }));
  await retryFailedEditorAction({
    uncertain: false,
    failed: remembered.failed,
    conflictVersion: 5,
    submit,
  });
  expect(submit).not.toHaveBeenCalled();
});

test("a version conflict on Cancel batch does not keep a retry target at the newer version", async () => {
  const remembered = rememberFailedEditorAction({
    kind: "cancel",
    origin: "soho",
    batchId: "SOHO-B001",
    expectedVersion: 4,
    outcome: { ok: false, code: "BATCH_VERSION_CONFLICT", version: 5 },
  });
  expect(remembered).toEqual({ failed: null, needsReview: true, version: 5 });

  const submit = vi.fn(async () => ({ ok: true as const, version: 6, batchId: "SOHO-B001", replayed: false, sent: false, cancelled: true }));
  await retryFailedEditorAction({
    uncertain: false,
    failed: remembered.failed,
    conflictVersion: 5,
    submit,
  });
  expect(submit).not.toHaveBeenCalled();
});

test("a transport failure on Mark sent still retries the original send", async () => {
  const remembered = rememberFailedEditorAction({
    kind: "send",
    origin: "soho",
    batchId: "SOHO-B001",
    expectedVersion: 4,
    outcome: { ok: false },
  });
  expect(remembered.needsReview).toBe(false);
  expect(remembered.failed).toEqual({
    kind: "send",
    origin: "soho",
    batchId: "SOHO-B001",
    expectedVersion: 4,
  });

  const submit = vi.fn(async () => ({ ok: true as const, version: 5, batchId: "SOHO-B001", replayed: false, sent: true, cancelled: false }));
  await retryFailedEditorAction({
    uncertain: true,
    failed: remembered.failed,
    conflictVersion: null,
    submit,
  });
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submit).toHaveBeenCalledWith(undefined, false, undefined);
});

test("a captured Start processing confirmation is stale after the live action becomes Mark ready", () => {
  const captured = {
    kind: "runAction",
    action: "startProcessing",
    batchId: "EV-B001",
    expectedVersion: 3,
    orderKeys: [{ orderNumber: "CF-1" }],
  };
  const live = { ...captured, action: "markReady", expectedVersion: 4 };
  expect(commandIdentity(captured)).not.toBe(commandIdentity(live));
  expect(confirmationStillCurrent(captured, live)).toBe(false);
  expect(confirmationStillCurrent(captured, captured)).toBe(true);
  expect(confirmationStillCurrent(captured, undefined)).toBe(false);
});

test("legacy store-scoped pending operations migrate into the batch namespace", () => {
  const staffId = "staff-1";
  const origin = "soho";
  const operationId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
  const storage = memoryStorage({
    [`planned-batch:staff-1:soho:${operationId}`]: JSON.stringify({
      kind: "updateBatch",
      batchId: "SOHO-B001",
      add: [],
      remove: [{ orderNumber: "1" }],
    }),
  });

  migrateLegacyPendingOperations(storage, pendingStorePrefix(staffId, origin));
  expect(storage.getItem(`planned-batch:staff-1:soho:${operationId}`)).toBeNull();
  expect(readPendingOperation(storage, pendingBatchPrefix(staffId, origin, "SOHO-B001"))).toMatchObject({
    status: "ok",
    key: `planned-batch:staff-1:soho:SOHO-B001:${operationId}`,
    command: { batchId: "SOHO-B001", kind: "updateBatch" },
  });
  expect(readPendingOperation(storage, pendingBatchPrefix(staffId, origin, "SOHO-B002"))).toEqual({
    status: "missing",
  });
});

test("a QuotaExceededError write is reported so the mutation is not sent", () => {
  const storage = memoryStorage();
  storage.setItem = () => {
    throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
  };
  expect(writePendingOperation(storage, "planned-batch:staff-1:soho:SOHO-B001:op", "{}")).toBe(false);
  expect(persistOutgoingChange(storage, "planned-batch:staff-1:soho:SOHO-B001:op", "{}")).toBe(false);
});

test("blocked localStorage is treated as unavailable before a mutation is sent", () => {
  expect(openPendingStorage(() => {
    throw new DOMException("Access is denied for this document.", "SecurityError");
  })).toBeNull();
  expect(persistOutgoingChange(null, "planned-batch:staff-1:soho:SOHO-B001:op", "{}")).toBe(false);
});

test("create-page recovery can finish a lost send without adopting another batch edit", () => {
  const staffId = "staff-1";
  const origin = "soho";
  const storePrefix = pendingStorePrefix(staffId, origin);
  const storage = memoryStorage({
    "planned-batch:staff-1:soho:SOHO-B001:op-edit": JSON.stringify({
      kind: "updateBatch",
      batchId: "SOHO-B001",
      add: ["9"],
      remove: [],
    }),
    "planned-batch:staff-1:soho:SOHO-B002:op-send": JSON.stringify({
      kind: "runAction",
      action: "send",
      batchId: "SOHO-B002",
    }),
  });
  const recovered = recoverPendingOperations(storage, storePrefix).pending.filter((item) => {
    const slot = pendingOperationSlot(item.key, storePrefix);
    return slot === "new" || item.command.kind === "runAction";
  });
  expect(recovered).toMatchObject([{ command: { kind: "runAction", action: "send", batchId: "SOHO-B002" } }]);
});

test("planner recovery stays on the current trip and ignores another batch", () => {
  const staffId = "staff-1";
  const origin = "soho";
  const storage = memoryStorage({
    "planned-batch:staff-1:soho:SOHO-B001:op-a": JSON.stringify({
      kind: "updateBatch",
      batchId: "SOHO-B001",
      add: [],
      remove: [{ orderNumber: "1", note: "Removed" }],
    }),
    "planned-batch:staff-1:soho:SOHO-B002:op-b": JSON.stringify({
      kind: "correctSentMembership",
      batchId: "SOHO-B002",
      remove: [{ orderKey: { storeId: "soho", orderNumber: "2" }, reason: "Left at origin" }],
    }),
    "planned-batch:staff-1:soho:new:op-c": JSON.stringify({
      kind: "createBatch",
      add: ["3"],
    }),
  });

  expect(plannerRecoveryPrefix(staffId, origin, "SOHO-B002")).toBe("planned-batch:staff-1:soho:SOHO-B002:");
  expect(recoverPendingOperations(storage, plannerRecoveryPrefix(staffId, origin, "SOHO-B002")).pending).toMatchObject([
    { command: { kind: "correctSentMembership", batchId: "SOHO-B002" } },
  ]);
  expect(recoverPendingOperations(storage, plannerRecoveryPrefix(staffId, origin)).pending).toMatchObject([
    { command: { kind: "createBatch" } },
  ]);
  expect(recoverPendingOperations(storage, plannerRecoveryPrefix(staffId, origin, "SOHO-B001")).pending).toHaveLength(1);
  expect(pendingOperationSlot("planned-batch:staff-1:soho:new:op-c", pendingStorePrefix(staffId, origin))).toBe("new");
  expect(pendingOperationSlot("planned-batch:staff-1:soho:SOHO-B002:op-b", pendingStorePrefix(staffId, origin))).toBe("SOHO-B002");
});

test("pending operations older than 24 hours expire and are purged", () => {
  const now = Date.UTC(2026, 11, 28, 12, 0, 0);
  const storage = memoryStorage();
  persistOutgoingChange(
    storage,
    "planned-batch:staff-1:soho:SOHO-B001:fresh",
    JSON.stringify({
      operationId: "fresh",
      kind: "stepBackOrder",
      batchId: "SOHO-B001",
      reason: "Mislabeled — keep until reconciled",
    }),
    now,
  );
  persistOutgoingChange(
    storage,
    "planned-batch:staff-1:soho:SOHO-B001:stale",
    JSON.stringify({
      operationId: "stale",
      kind: "correctTravelPhase",
      batchId: "SOHO-B001",
      reason: "Receipt recorded for the wrong trip",
    }),
    now - pendingOperationTtlMs - 1,
  );

  const recovered = recoverPendingOperations(storage, pendingBatchPrefix("staff-1", "soho", "SOHO-B001"), now);
  expect(recovered.pending).toMatchObject([{ command: { operationId: "fresh", kind: "stepBackOrder" } }]);
  expect(storage.getItem("planned-batch:staff-1:soho:SOHO-B001:stale")).toBeNull();
  expect(readPendingOperation(storage, pendingBatchPrefix("staff-1", "soho", "SOHO-B001"), now)).toMatchObject({
    status: "ok",
    command: { operationId: "fresh" },
  });
});

test("persisted pending operations remain recoverable for the same batch", () => {
  const storage = memoryStorage();
  const key = "planned-batch:staff-1:soho:new:aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
  const body = JSON.stringify({
    operationId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    kind: "createBatch",
    origin: "soho",
    add: ["S8-BROWSER-1"],
  });
  expect(persistOutgoingChange(storage, key, body)).toBe(true);
  expect(recoverPendingOperations(storage, plannerRecoveryPrefix("staff-1", "soho")).pending).toMatchObject([
    { raw: body, command: { kind: "createBatch", add: ["S8-BROWSER-1"] } },
  ]);
  expect(storage.getItem(key)).toContain('"kind":"createBatch"');
});

test("cleared pending operations do not leave correction reasons in storage", () => {
  const storage = memoryStorage();
  const key = "planned-batch:staff-1:soho:SOHO-B001:op-reason";
  persistOutgoingChange(
    storage,
    key,
    JSON.stringify({
      operationId: "op-reason",
      kind: "stepBackOrder",
      batchId: "SOHO-B001",
      reason: "Wrong order — ticket 19",
    }),
  );
  expect(storage.snapshot()[key]).toContain("Wrong order");
  storage.removeItem(key);
  expect(JSON.stringify(storage.snapshot())).not.toContain("Wrong order");
});

test("membership updates replace outdated customer and due-date details", () => {
  const known = new Map([
    [
      "1",
      {
        orderNumber: "1",
        primary: "Old",
        secondary: "Name",
        due: "Due Mon",
        dueAt: "2026-12-01T05:00:00.000Z",
        bags: 2,
        detergent: false,
      },
    ],
  ]);
  const refreshed = refreshPlanMembers(
    [
      {
        orderNumber: "1",
        dueAt: "2026-12-25T05:00:00.000Z",
        customerFirstName: "Ada",
        customerLastName: "Okafor",
        customerLastInitial: "O",
        isPersonalDetergent: true,
      },
    ],
    known,
    "en",
  );
  expect(refreshed).toEqual([
    {
      orderNumber: "1",
      primary: "Okafor",
      secondary: "Ada",
      due: dueLabel("en", new Date("2026-12-25T05:00:00.000Z")),
      dueAt: "2026-12-25T05:00:00.000Z",
      bags: 2,
      detergent: true,
    },
  ]);
});
