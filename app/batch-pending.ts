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
};

export type PendingRead =
  | { status: "missing" }
  | { status: "corrupt"; key: string }
  | { status: "ok"; key: string; raw: string; command: PendingCommand };

export function pendingStorePrefix(staffId: string, origin: string) {
  return `planned-batch:${staffId}:${origin}:`;
}

function pendingBatchSlot(batchId?: string | null) {
  return batchId && batchId !== "new" ? batchId : "new";
}

export function pendingBatchPrefix(staffId: string, origin: string, batchId?: string | null) {
  return `${pendingStorePrefix(staffId, origin)}${pendingBatchSlot(batchId)}:`;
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

function parseCommand(raw: string): PendingCommand | null {
  try {
    const value = JSON.parse(raw) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    return value as PendingCommand;
  } catch {
    return null;
  }
}

function legacyOperationId(storePrefix: string, key: string) {
  if (!key.startsWith(storePrefix)) return null;
  const rest = key.slice(storePrefix.length);
  return operationIdPattern.test(rest) ? rest : null;
}

function pendingSlot(command: PendingCommand) {
  return typeof command.batchId === "string" && command.batchId ? command.batchId : "new";
}

export function migrateLegacyPendingOperations(storage: PendingStorage, storePrefix: string) {
  try {
    for (const key of storageKeys(storage)) {
      const operationId = legacyOperationId(storePrefix, key);
      if (!operationId) continue;
      const raw = storage.getItem(key);
      if (!raw) {
        storage.removeItem(key);
        continue;
      }
      const command = parseCommand(raw);
      if (!command) {
        storage.removeItem(key);
        continue;
      }
      const nextKey = `${storePrefix}${pendingSlot(command)}:${operationId}`;
      if (!writePendingOperation(storage, nextKey, raw)) continue;
      storage.removeItem(key);
    }
  } catch {
    /* Leave any remaining legacy keys for the next recovery pass. */
  }
}

export function readPendingOperation(storage: PendingStorage, prefix: string): PendingRead {
  try {
    for (const key of storageKeys(storage)) {
      if (!key.startsWith(prefix)) continue;
      const raw = storage.getItem(key);
      if (!raw) {
        storage.removeItem(key);
        continue;
      }
      const command = parseCommand(raw);
      if (!command) {
        storage.removeItem(key);
        return { status: "corrupt", key };
      }
      return { status: "ok", key, raw, command };
    }
  } catch {
    return { status: "missing" };
  }
  return { status: "missing" };
}

export function recoverPendingOperations(storage: PendingStorage, prefix: string) {
  const pending: { key: string; raw: string; command: PendingCommand }[] = [];
  const corruptKeys: string[] = [];
  try {
    for (const key of storageKeys(storage)) {
      if (!key.startsWith(prefix)) continue;
      const raw = storage.getItem(key);
      if (!raw) {
        storage.removeItem(key);
        continue;
      }
      const command = parseCommand(raw);
      if (!command) {
        storage.removeItem(key);
        corruptKeys.push(key);
        continue;
      }
      pending.push({ key, raw, command });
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

export function persistOutgoingChange(storage: PendingStorage | null, key: string, body: string) {
  if (!storage) return false;
  return writePendingOperation(storage, key, body);
}

export function clearPendingOperation(storage: PendingStorage, key: string) {
  try {
    storage.removeItem(key);
  } catch {
    /* Recovery storage is optional when the browser blocks it. */
  }
}
