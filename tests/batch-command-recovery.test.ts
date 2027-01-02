import { expect, test } from "vitest";
import {
  pendingBatchPrefix,
  pendingStorePrefix,
  persistOutgoingChange,
} from "../app/batch-pending";
import {
  canAutoCheck,
  clearBatchPendingOperations,
  clearPendingOperationsForOrders,
  finishPendingOperation,
  pendingExpectedVersion,
  preparePendingSubmit,
  recoverScopedPending,
} from "../app/batch-command-recovery";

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
  };
}

test("recovery stays on the current batch and ignores another batch", () => {
  const storage = memoryStorage();
  persistOutgoingChange(
    storage,
    "planned-batch:staff-1:soho:SOHO-B001:op-a",
    JSON.stringify({ kind: "updateBatch", batchId: "SOHO-B001", add: [], remove: [{ orderNumber: "1" }] }),
  );
  persistOutgoingChange(
    storage,
    "planned-batch:staff-1:soho:SOHO-B002:op-b",
    JSON.stringify({ kind: "runAction", action: "send", batchId: "SOHO-B002" }),
  );
  const recovered = recoverScopedPending({
    storage,
    staffId: "staff-1",
    origin: "soho",
    batchId: "SOHO-B001",
  });
  expect(recovered.status).toBe("pending");
  if (recovered.status !== "pending") return;
  expect(recovered.command).toMatchObject({ kind: "updateBatch", batchId: "SOHO-B001" });
  expect(recovered.autoCheck).toBe(false);
});

test("create-page recovery can finish a lost send without adopting another batch edit", () => {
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
  const recovered = recoverScopedPending({
    storage,
    staffId: "staff-1",
    origin: "soho",
    batchId: "new",
  });
  expect(recovered.status).toBe("pending");
  if (recovered.status !== "pending") return;
  expect(recovered.command).toMatchObject({ kind: "runAction", action: "send", batchId: "SOHO-B002" });
  expect(recovered.autoCheck).toBe(true);
  expect(canAutoCheck(recovered.command)).toBe(true);
});

test("prepare refuses a second change while a pending operation is outstanding", () => {
  const storage = memoryStorage();
  persistOutgoingChange(
    storage,
    pendingBatchPrefix("staff-1", "soho", "SOHO-B001") + "op-a",
    JSON.stringify({ kind: "updateBatch", batchId: "SOHO-B001", add: ["2"], remove: [] }),
  );
  const prepared = preparePendingSubmit({
    storage,
    staffId: "staff-1",
    origin: "soho",
    batchId: "SOHO-B001",
    change: {
      kind: "updateBatch",
      origin: "soho",
      batchId: "SOHO-B001",
      expectedVersion: 2,
      add: ["3"],
      remove: [],
    },
    operationId: "op-b",
  });
  expect(prepared).toEqual({ ok: false, reason: "outstanding" });
});

test("prepare persists a new outgoing change with savedAt and finish clears it", () => {
  const storage = memoryStorage();
  const prepared = preparePendingSubmit({
    storage,
    staffId: "staff-1",
    origin: "soho",
    batchId: "SOHO-B001",
    change: {
      kind: "updateBatch",
      origin: "soho",
      batchId: "SOHO-B001",
      expectedVersion: 1,
      add: [],
      remove: [{ orderNumber: "1", note: "Removed" }],
    },
    operationId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    now: 1_700_000_000_000,
  });
  expect(prepared.ok).toBe(true);
  if (!prepared.ok) return;
  expect(storage.getItem(prepared.key)).toContain('"savedAt":1700000000000');
  finishPendingOperation(storage, prepared.key);
  expect(storage.getItem(prepared.key)).toBeNull();
  expect(pendingStorePrefix("staff-1", "soho")).toBe("planned-batch:staff-1:soho:");
});

test("retry reuses the outstanding idempotency key and stored body", () => {
  const storage = memoryStorage();
  const first = preparePendingSubmit({
    storage,
    staffId: "staff-1",
    origin: "soho",
    batchId: "SOHO-B001",
    change: {
      kind: "updateBatch",
      origin: "soho",
      batchId: "SOHO-B001",
      expectedVersion: 1,
      add: [],
      remove: [{ orderNumber: "1", note: "Removed" }],
    },
    operationId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    now: 1_700_000_000_000,
  });
  expect(first.ok).toBe(true);
  if (!first.ok) return;
  const retry = preparePendingSubmit({
    storage,
    staffId: "staff-1",
    origin: "soho",
    batchId: "SOHO-B001",
    operationId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    retry: true,
    now: 1_700_000_000_000,
  });
  expect(retry.ok).toBe(true);
  if (!retry.ok) return;
  expect(retry.key).toBe(first.key);
  expect(retry.body).toBe(first.body);
  expect(retry.body).toContain('"operationId":"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"');
});

test("a missing savedAt entry is kept so a legacy pending change can still recover", () => {
  const storage = memoryStorage({
    "planned-batch:staff-1:soho:SOHO-B001:legacy": JSON.stringify({
      kind: "updateBatch",
      batchId: "SOHO-B001",
      add: [],
      remove: [{ orderNumber: "1" }],
    }),
  });
  const recovered = recoverScopedPending({
    storage,
    staffId: "staff-1",
    origin: "soho",
    batchId: "SOHO-B001",
  });
  expect(recovered.status).toBe("pending");
  if (recovered.status !== "pending") return;
  expect(recovered.command).toMatchObject({ batchId: "SOHO-B001", remove: [{ orderNumber: "1" }] });
});

test("an invalid savedAt entry is kept so a pending change can still recover", () => {
  const storage = memoryStorage({
    "planned-batch:staff-1:soho:SOHO-B002:invalid": JSON.stringify({
      kind: "updateBatch",
      batchId: "SOHO-B002",
      add: ["2"],
      remove: [],
      savedAt: "yesterday",
    }),
  });
  const recovered = recoverScopedPending({
    storage,
    staffId: "staff-1",
    origin: "soho",
    batchId: "SOHO-B002",
  });
  expect(recovered.status).toBe("pending");
  if (recovered.status !== "pending") return;
  expect(recovered.command).toMatchObject({ batchId: "SOHO-B002", add: ["2"] });
});

test("batch detail can persist a new save beside a failed pending operation", () => {
  const storage = memoryStorage();
  persistOutgoingChange(
    storage,
    pendingBatchPrefix("staff-1", "soho", "SOHO-B001") + "op-a",
    JSON.stringify({ operationId: "op-a", kind: "runAction", action: "markReady", batchId: "SOHO-B001" }),
  );
  const prepared = preparePendingSubmit({
    storage,
    staffId: "staff-1",
    origin: "soho",
    batchId: "SOHO-B001",
    change: {
      kind: "runAction",
      action: "markReady",
      origin: "soho",
      store: "east_village",
      batchId: "SOHO-B001",
      expectedVersion: 4,
      orderKeys: [{ storeId: "soho", orderNumber: "B" }],
    },
    operationId: "op-b",
    allowAlongside: true,
  });
  expect(prepared.ok).toBe(true);
  if (!prepared.ok) return;
  expect(prepared.key.endsWith("op-b")).toBe(true);
  expect(storage.getItem(pendingBatchPrefix("staff-1", "soho", "SOHO-B001") + "op-a")).toContain("op-a");
});

test("a second board save is refused while one operation is outstanding", () => {
  const storage = memoryStorage();
  persistOutgoingChange(
    storage,
    pendingBatchPrefix("staff-1", "soho", "SOHO-B001") + "op-a",
    JSON.stringify({ kind: "runAction", action: "markReady", batchId: "SOHO-B001" }),
  );
  const prepared = preparePendingSubmit({
    storage,
    staffId: "staff-1",
    origin: "soho",
    batchId: "SOHO-B001",
    change: {
      kind: "runAction",
      action: "markReady",
      origin: "soho",
      store: "soho",
      batchId: "SOHO-B001",
      expectedVersion: 2,
      orderKeys: [{ storeId: "soho", orderNumber: "2" }],
    },
    operationId: "op-b",
  });
  expect(prepared).toEqual({ ok: false, reason: "outstanding" });
});

test("a board retry reuses the failed operation id", () => {
  const storage = memoryStorage();
  const prepared = preparePendingSubmit({
    storage,
    staffId: "staff-1",
    origin: "soho",
    batchId: "SOHO-B001",
    change: {
      kind: "runAction",
      action: "markReady",
      origin: "soho",
      store: "soho",
      batchId: "SOHO-B001",
      expectedVersion: 2,
      orderKeys: [{ storeId: "soho", orderNumber: "1" }],
    },
    operationId: "retry-op",
  });
  expect(prepared.ok).toBe(true);
  if (!prepared.ok) return;
  expect(prepared.key.endsWith("retry-op")).toBe(true);
  expect(prepared.body).toContain('"operationId":"retry-op"');
});

test("two unresolved operations followed by a targeted row retry submit exactly that operation", () => {
  const storage = memoryStorage();
  persistOutgoingChange(
    storage,
    pendingBatchPrefix("staff-1", "soho", "SOHO-B001") + "op-a",
    JSON.stringify({
      operationId: "op-a",
      kind: "runAction",
      action: "markReady",
      batchId: "SOHO-B001",
      orderKeys: [{ storeId: "soho", orderNumber: "A" }],
    }),
  );
  persistOutgoingChange(
    storage,
    pendingBatchPrefix("staff-1", "soho", "SOHO-B001") + "op-b",
    JSON.stringify({
      operationId: "op-b",
      kind: "runAction",
      action: "markReady",
      batchId: "SOHO-B001",
      orderKeys: [{ storeId: "soho", orderNumber: "B" }],
    }),
  );
  const retry = preparePendingSubmit({
    storage,
    staffId: "staff-1",
    origin: "soho",
    batchId: "SOHO-B001",
    change: {
      kind: "runAction",
      action: "markReady",
      origin: "soho",
      store: "east_village",
      batchId: "SOHO-B001",
      expectedVersion: 2,
      orderKeys: [{ storeId: "soho", orderNumber: "B" }],
    },
    operationId: "op-b",
    retry: true,
  });
  expect(retry.ok).toBe(true);
  if (!retry.ok) return;
  expect(retry.key.endsWith("op-b")).toBe(true);
  expect(retry.body).toContain('"operationId":"op-b"');
  expect(retry.body).toContain('"orderNumber":"B"');
  expect(retry.body).not.toContain('"orderNumber":"A"');
});

test("recovery and submission pick the same operation when creation and transfer are both pending", () => {
  const storage = memoryStorage();
  persistOutgoingChange(
    storage,
    "planned-batch:staff-1:soho:SOHO-B002:op-send",
    JSON.stringify({ operationId: "op-send", kind: "runAction", action: "send", batchId: "SOHO-B002" }),
  );
  persistOutgoingChange(
    storage,
    "planned-batch:staff-1:soho:new:op-create",
    JSON.stringify({ operationId: "op-create", kind: "createBatch", origin: "soho", add: ["1"] }),
  );
  const recovered = recoverScopedPending({
    storage,
    staffId: "staff-1",
    origin: "soho",
    batchId: "new",
  });
  const submitted = preparePendingSubmit({
    storage,
    staffId: "staff-1",
    origin: "soho",
    batchId: "new",
    operationId: "unused",
  });
  expect(recovered.status).toBe("pending");
  expect(submitted.ok).toBe(true);
  if (recovered.status !== "pending" || !submitted.ok) return;
  expect(submitted.key).toBe(recovered.key);
  expect(submitted.body).toBe(recovered.raw);
});

test("a create-page retry finds the recovered transfer in its original batch slot", () => {
  const storage = memoryStorage();
  persistOutgoingChange(
    storage,
    "planned-batch:staff-1:soho:SOHO-B002:op-send",
    JSON.stringify({ operationId: "op-send", kind: "runAction", action: "send", batchId: "SOHO-B002" }),
  );
  const recovered = recoverScopedPending({
    storage,
    staffId: "staff-1",
    origin: "soho",
    batchId: "new",
  });
  expect(recovered.status).toBe("pending");
  if (recovered.status !== "pending") return;
  const retry = preparePendingSubmit({
    storage,
    staffId: "staff-1",
    origin: "soho",
    batchId: "new",
    operationId: "op-send",
    retry: true,
  });
  expect(retry.ok).toBe(true);
  if (!retry.ok) return;
  expect(retry.key).toBe(recovered.key);
  expect(retry.body).toBe(recovered.raw);
});

test("a retry without an operation id is refused", () => {
  const storage = memoryStorage();
  persistOutgoingChange(
    storage,
    pendingBatchPrefix("staff-1", "soho", "SOHO-B001") + "op-a",
    JSON.stringify({ operationId: "op-a", kind: "runAction", action: "markReady", batchId: "SOHO-B001" }),
  );
  expect(
    preparePendingSubmit({
      storage,
      staffId: "staff-1",
      origin: "soho",
      batchId: "SOHO-B001",
      operationId: "",
      retry: true,
    }),
  ).toEqual({ ok: false, reason: "missing" });
});

test("a later save clears only pending commands for the orders it touched", () => {
  const storage = memoryStorage();
  persistOutgoingChange(
    storage,
    pendingBatchPrefix("staff-1", "soho", "SOHO-B001") + "op-a",
    JSON.stringify({
      operationId: "op-a",
      kind: "runAction",
      action: "markReady",
      batchId: "SOHO-B001",
      orderKeys: [{ storeId: "soho", orderNumber: "A" }],
    }),
  );
  persistOutgoingChange(
    storage,
    pendingBatchPrefix("staff-1", "soho", "SOHO-B001") + "op-b",
    JSON.stringify({
      operationId: "op-b",
      kind: "runAction",
      action: "startProcessing",
      batchId: "SOHO-B001",
      orderKeys: [{ storeId: "soho", orderNumber: "B" }],
    }),
  );
  clearPendingOperationsForOrders(storage, "staff-1", "soho", "SOHO-B001", ["B"]);
  expect(storage.getItem(pendingBatchPrefix("staff-1", "soho", "SOHO-B001") + "op-a")).toContain("op-a");
  expect(storage.getItem(pendingBatchPrefix("staff-1", "soho", "SOHO-B001") + "op-b")).toBeNull();
});

test("clearing a batch drops leftover pending commands for that batch only", () => {
  const storage = memoryStorage();
  persistOutgoingChange(
    storage,
    pendingBatchPrefix("staff-1", "soho", "SOHO-B001") + "op-a",
    JSON.stringify({ operationId: "op-a", kind: "runAction", action: "markReady", batchId: "SOHO-B001", expectedVersion: 4 }),
  );
  persistOutgoingChange(
    storage,
    pendingBatchPrefix("staff-1", "soho", "SOHO-B002") + "op-b",
    JSON.stringify({ operationId: "op-b", kind: "runAction", action: "markReady", batchId: "SOHO-B002", expectedVersion: 2 }),
  );
  clearBatchPendingOperations(storage, "staff-1", "soho", "SOHO-B001");
  expect(storage.getItem(pendingBatchPrefix("staff-1", "soho", "SOHO-B001") + "op-a")).toBeNull();
  expect(storage.getItem(pendingBatchPrefix("staff-1", "soho", "SOHO-B002") + "op-b")).toContain("op-b");
  expect(pendingExpectedVersion({ expectedVersion: 4 })).toBe(4);
  expect(pendingExpectedVersion({ expectedVersion: "4" })).toBeNull();
});

test("expired pending operations are not recovered", () => {
  const now = Date.UTC(2026, 11, 28, 12, 0, 0);
  const storage = memoryStorage();
  persistOutgoingChange(
    storage,
    "planned-batch:staff-1:soho:SOHO-B001:stale",
    JSON.stringify({ kind: "updateBatch", batchId: "SOHO-B001", add: [], remove: [] }),
    now - 24 * 60 * 60 * 1000 - 1,
  );
  expect(
    recoverScopedPending({
      storage,
      staffId: "staff-1",
      origin: "soho",
      batchId: "SOHO-B001",
      now,
    }).status,
  ).toBe("none");
});
