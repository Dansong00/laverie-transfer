export type PendingStorage = {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem?(key: string, value: string): void;
  removeItem(key: string): void;
};

export type PendingCommand = {
  kind?: unknown;
  action?: unknown;
  batchId?: unknown;
  add?: unknown;
  remove?: unknown;
  reason?: unknown;
};

export type PendingRead =
  | { status: "missing" }
  | { status: "corrupt"; key: string }
  | { status: "ok"; key: string; raw: string; command: PendingCommand };

export const pendingOperationTtlMs = 24 * 60 * 60 * 1000;

type StoredPending = PendingCommand & {
  savedAt?: unknown;
};

export function pendingStorePrefix(staffId: string, origin: string) {
  return `planned-batch:${staffId}:${origin}:`;
}

function pendingBatchSlot(batchId?: string | null) {
  return batchId && batchId !== "new" ? batchId : "new";
}

export function pendingBatchPrefix(staffId: string, origin: string, batchId?: string | null) {
  return `${pendingStorePrefix(staffId, origin)}${pendingBatchSlot(batchId)}:`;
}

export function plannerRecoveryPrefix(staffId: string, origin: string, batchId?: string | null) {
  return pendingBatchPrefix(staffId, origin, batchId ?? "new");
}

export function pendingOperationSlot(key: string, storePrefix: string) {
  if (!key.startsWith(storePrefix)) return null;
  const rest = key.slice(storePrefix.length);
  const split = rest.lastIndexOf(":");
  return split === -1 ? rest : rest.slice(0, split);
}

function storageKeys(storage: PendingStorage) {
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key) keys.push(key);
  }
  return keys;
}

const operationIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function asCommand(value: unknown): PendingCommand | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as PendingCommand;
}

function unwrapPending(raw: string): { raw: string; command: PendingCommand; savedAt: number | null } | null {
  const value = parseJson(raw);
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as StoredPending & { body?: unknown };
  if (typeof record.body === "string" && typeof record.savedAt === "number") {
    const command = asCommand(parseJson(record.body));
    if (!command) return null;
    return { raw: record.body, command, savedAt: record.savedAt };
  }
  const command = asCommand(record);
  if (!command) return null;
  const savedAt = typeof record.savedAt === "number" ? record.savedAt : null;
  if (savedAt === null) return { raw, command, savedAt };
  const commandBody = { ...record };
  delete commandBody.savedAt;
  return { raw: JSON.stringify(commandBody), command, savedAt };
}

function expired(savedAt: number | null, now: number) {
  return savedAt !== null && now - savedAt > pendingOperationTtlMs;
}

function wrapPendingBody(body: string, now: number) {
  const command = asCommand(parseJson(body));
  if (!command) return body;
  return JSON.stringify({ ...command, savedAt: now });
}

function legacyOperationId(storePrefix: string, key: string) {
  if (!key.startsWith(storePrefix)) return null;
  const rest = key.slice(storePrefix.length);
  return operationIdPattern.test(rest) ? rest : null;
}

function pendingSlot(command: PendingCommand) {
  return typeof command.batchId === "string" && command.batchId ? command.batchId : "new";
}

// Writes moved from planned-batch:${staffId}:${origin}:${operationId} to
// planned-batch:${staffId}:${origin}:${batchId}:${operationId} on 2026-12-25.
// Keep this rewrite until 2027-03-25: localStorage has no TTL, and a leftover
// UUID key can sit on a staff phone until the next recovery pass. After that
// date, delete migrateLegacyPendingOperations if recoveries no longer rewrite
// those keys.
export function migrateLegacyPendingOperations(storage: PendingStorage, storePrefix: string, now = Date.now()) {
  try {
    for (const key of storageKeys(storage)) {
      const operationId = legacyOperationId(storePrefix, key);
      if (!operationId) continue;
      const raw = storage.getItem(key);
      if (!raw) {
        storage.removeItem(key);
        continue;
      }
      const pending = unwrapPending(raw);
      if (!pending || expired(pending.savedAt, now)) {
        storage.removeItem(key);
        continue;
      }
      const nextKey = `${storePrefix}${pendingSlot(pending.command)}:${operationId}`;
      if (!writePendingOperation(storage, nextKey, raw)) continue;
      storage.removeItem(key);
    }
  } catch {
    /* Leave any remaining legacy keys for the next recovery pass. */
  }
}

// Shared by readPendingOperation and recoverPendingOperations so empty values
// and corrupt JSON are cleaned up in one place.
function readStored(storage: PendingStorage, key: string, now: number) {
  const raw = storage.getItem(key);
  if (!raw) {
    storage.removeItem(key);
    return { status: "missing" as const };
  }
  const pending = unwrapPending(raw);
  if (!pending) {
    storage.removeItem(key);
    return { status: "corrupt" as const, key };
  }
  if (expired(pending.savedAt, now)) {
    storage.removeItem(key);
    return { status: "missing" as const };
  }
  return { status: "ok" as const, key, raw: pending.raw, command: pending.command };
}

export function readPendingOperation(storage: PendingStorage, prefix: string, now = Date.now()): PendingRead {
  try {
    for (const key of storageKeys(storage)) {
      if (!key.startsWith(prefix)) continue;
      const stored = readStored(storage, key, now);
      if (stored.status === "missing") continue;
      return stored;
    }
  } catch {
    return { status: "missing" };
  }
  return { status: "missing" };
}

export function recoverPendingOperations(storage: PendingStorage, prefix: string, now = Date.now()) {
  const pending: { key: string; raw: string; command: PendingCommand }[] = [];
  const corruptKeys: string[] = [];
  try {
    for (const key of storageKeys(storage)) {
      if (!key.startsWith(prefix)) continue;
      const stored = readStored(storage, key, now);
      if (stored.status === "corrupt") {
        corruptKeys.push(stored.key);
        continue;
      }
      if (stored.status === "ok") pending.push({ key: stored.key, raw: stored.raw, command: stored.command });
    }
  } catch {
    return { pending: [], corruptKeys };
  }
  return { pending, corruptKeys };
}

export function writePendingOperation(storage: PendingStorage, key: string, body: string) {
  try {
    if (!storage.setItem) return false;
    storage.setItem(key, body);
    return storage.getItem(key) === body;
  } catch {
    return false;
  }
}

export function openPendingStorage(open: () => PendingStorage): PendingStorage | null {
  try {
    return open();
  } catch {
    return null;
  }
}

export function persistOutgoingChange(
  storage: PendingStorage | null,
  key: string,
  body: string,
  now = Date.now(),
) {
  if (!storage) return false;
  return writePendingOperation(storage, key, wrapPendingBody(body, now));
}

export function clearPendingOperation(storage: PendingStorage, key: string) {
  try {
    storage.removeItem(key);
  } catch {
    /* Recovery storage is optional when the browser blocks it. */
  }
}
