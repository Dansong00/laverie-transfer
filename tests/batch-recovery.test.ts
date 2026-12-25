import { expect, test, vi } from "vitest";
import {
  pendingBatchPrefix,
  pendingStorePrefix,
  readPendingOperation,
  recoverPendingOperations,
} from "../app/batch-pending";
import { retryEditorAction } from "../app/editor-retry";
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
