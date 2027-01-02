import type { StoreId } from "../db/stores";
import type { BatchChange } from "../transfer/commands";
import { commandOrderNumbers } from "../transfer/board-snapshot";
import {
  clearPendingOperation,
  migrateLegacyPendingOperations,
  pendingBatchPrefix,
  pendingOperationSlot,
  pendingStorePrefix,
  persistOutgoingChange,
  recoverPendingOperations,
  type PendingCommand,
  type PendingStorage,
} from "./batch-pending";

export function canAutoCheck(command: { kind?: unknown }) {
  return (
    command.kind === "runAction" ||
    command.kind === "correctTravelPhase" ||
    command.kind === "stepBackOrder" ||
    command.kind === "confirmContents" ||
    command.kind === "correctSentMembership"
  );
}

function commandBatchId(change?: BatchChange, fallback?: string) {
  if (change && "batchId" in change && typeof change.batchId === "string") return change.batchId;
  return fallback;
}

function pendingSlot(change: BatchChange | undefined, batchId: string | undefined) {
  const named = commandBatchId(change, batchId);
  if (named) return named;
  if (change?.kind === "createBatch" || batchId === "new" || !batchId) return "new";
  return batchId;
}

function sortPending<T extends { key: string }>(pending: T[]) {
  return [...pending].sort((left, right) => left.key.localeCompare(right.key));
}

function selectPendingOperation(input: {
  storage: PendingStorage;
  staffId: string;
  origin: string;
  batchId?: string;
  now?: number;
}):
  | { status: "none" }
  | { status: "corrupt" }
  | { status: "pending"; key: string; raw: string; command: PendingCommand; autoCheck: boolean } {
  const storePrefix = pendingStorePrefix(input.staffId, input.origin);
  migrateLegacyPendingOperations(input.storage, storePrefix, input.now);
  const scopedPrefix =
    input.batchId === "new" || !input.batchId ? storePrefix : pendingBatchPrefix(input.staffId, input.origin, input.batchId);
  const recovered = recoverPendingOperations(input.storage, scopedPrefix, input.now);
  const pending = sortPending(
    input.batchId === "new"
      ? recovered.pending.filter(
          (item) => pendingOperationSlot(item.key, storePrefix) === "new" || canAutoCheck(item.command),
        )
      : recovered.pending,
  );
  const next = pending[0];
  if (!next) return recovered.corruptKeys.length ? { status: "corrupt" } : { status: "none" };
  return {
    status: "pending",
    key: next.key,
    raw: next.raw,
    command: next.command,
    autoCheck: canAutoCheck(next.command),
  };
}

export function recoverScopedPending(input: {
  storage: PendingStorage;
  staffId: string;
  origin: string;
  batchId?: string;
  now?: number;
}) {
  return selectPendingOperation(input);
}

function readPendingByOperationId(
  storage: PendingStorage,
  staffId: string,
  origin: StoreId,
  slot: string,
  operationId: string,
  now?: number,
) {
  const key = pendingBatchPrefix(staffId, origin, slot) + operationId;
  const recovered = recoverPendingOperations(storage, pendingBatchPrefix(staffId, origin, slot), now);
  if (recovered.corruptKeys.includes(key)) return { status: "corrupt" as const, key };
  const match = recovered.pending.find((item) => item.key === key);
  if (match) return { status: "ok" as const, key: match.key, raw: match.raw, command: match.command };

  const storePrefix = pendingStorePrefix(staffId, origin);
  const scoped = recoverPendingOperations(storage, storePrefix, now);
  const suffix = ":" + operationId;
  if (scoped.corruptKeys.some((item) => item.endsWith(suffix))) {
    return { status: "corrupt" as const, key };
  }
  const found = scoped.pending.find((item) => item.key.endsWith(suffix));
  if (!found) return { status: "missing" as const, key };
  return { status: "ok" as const, key: found.key, raw: found.raw, command: found.command };
}

export function preparePendingSubmit(input: {
  storage: PendingStorage | null;
  staffId: string;
  origin: StoreId;
  batchId?: string;
  change?: BatchChange;
  checkOnly?: boolean;
  operationId: string;
  retry?: boolean;
  allowAlongside?: boolean;
  now?: number;
}):
  | { ok: false; reason: "storage" | "corrupt" | "outstanding" | "missing" }
  | {
      ok: true;
      key: string;
      body: string;
      command: { kind?: unknown };
      autoCheck: boolean;
      checkOnly: boolean;
    } {
  if (!input.storage) return { ok: false, reason: "storage" };
  if (!input.operationId) return { ok: false, reason: "missing" };
  const storePrefix = pendingStorePrefix(input.staffId, input.origin);
  migrateLegacyPendingOperations(input.storage, storePrefix, input.now);
  const slot = pendingSlot(input.change, input.batchId);
  const writePrefix = pendingBatchPrefix(input.staffId, input.origin, slot);
  const selected = selectPendingOperation({
    storage: input.storage,
    staffId: input.staffId,
    origin: input.origin,
    batchId: input.batchId ?? slot,
    now: input.now,
  });
  if (selected.status === "corrupt") return { ok: false, reason: "corrupt" };

  if (input.retry) {
    const targeted = readPendingByOperationId(
      input.storage,
      input.staffId,
      input.origin,
      slot,
      input.operationId,
      input.now,
    );
    if (targeted.status === "corrupt") return { ok: false, reason: "corrupt" };
    if (targeted.status === "ok") {
      return {
        ok: true,
        key: targeted.key,
        body: targeted.raw,
        command: targeted.command,
        autoCheck: canAutoCheck(targeted.command),
        checkOnly: Boolean(input.checkOnly),
      };
    }
    if (!input.change) return { ok: false, reason: "missing" };
  } else if (!input.change) {
    if (selected.status !== "pending") return { ok: false, reason: "missing" };
    return {
      ok: true,
      key: selected.key,
      body: selected.raw,
      command: selected.command,
      autoCheck: selected.autoCheck,
      checkOnly: Boolean(input.checkOnly),
    };
  } else if (selected.status === "pending" && !input.allowAlongside) {
    return { ok: false, reason: "outstanding" };
  }

  const key = writePrefix + input.operationId;
  const body = JSON.stringify({ operationId: input.operationId, ...input.change });
  let command: { kind?: unknown };
  try {
    command = JSON.parse(body) as { kind?: unknown };
  } catch {
    return { ok: false, reason: "corrupt" };
  }
  if (!persistOutgoingChange(input.storage, key, body, input.now)) {
    return { ok: false, reason: "storage" };
  }
  return {
    ok: true,
    key,
    body,
    command,
    autoCheck: canAutoCheck(command),
    checkOnly: Boolean(input.checkOnly),
  };
}

export function finishPendingOperation(storage: PendingStorage, key: string) {
  clearPendingOperation(storage, key);
}

export function pendingExpectedVersion(command: unknown) {
  if (!command || typeof command !== "object" || Array.isArray(command)) return null;
  const version = (command as { expectedVersion?: unknown }).expectedVersion;
  return typeof version === "number" && Number.isInteger(version) ? version : null;
}

export function clearBatchPendingOperations(
  storage: PendingStorage,
  staffId: string,
  origin: string,
  batchId: string,
  now?: number,
) {
  const recovered = recoverPendingOperations(storage, pendingBatchPrefix(staffId, origin, batchId), now);
  for (const item of recovered.pending) clearPendingOperation(storage, item.key);
  for (const key of recovered.corruptKeys) clearPendingOperation(storage, key);
}

function pendingTouchesOrders(command: PendingCommand, orderNumbers: string[]) {
  const named = commandOrderNumbers(command as BatchChange);
  if (!named.length) return orderNumbers.length === 0;
  return named.some((orderNumber) => orderNumbers.includes(orderNumber));
}

export function clearPendingOperationsForOrders(
  storage: PendingStorage,
  staffId: string,
  origin: string,
  batchId: string,
  orderNumbers: string[],
  now?: number,
) {
  const recovered = recoverPendingOperations(storage, pendingBatchPrefix(staffId, origin, batchId), now);
  for (const item of recovered.pending) {
    if (pendingTouchesOrders(item.command, orderNumbers)) clearPendingOperation(storage, item.key);
  }
}
