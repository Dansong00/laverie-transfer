"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { t, type Locale } from "../i18n";
import { translateApiError } from "../i18n/api-errors";
import type { StoreId } from "../db/stores";
import type { BatchChange } from "../transfer/commands";
import type { BoardSnapshot } from "../transfer/board-snapshot";
import {
  clearPendingOperation,
  migrateLegacyPendingOperations,
  openPendingStorage,
  pendingBatchPrefix,
  pendingOperationSlot,
  pendingStorePrefix,
  persistOutgoingChange,
  readPendingOperation,
  recoverPendingOperations,
} from "./batch-pending";

function canCheck(command: { kind?: unknown }) {
  return (
    command.kind === "runAction" ||
    command.kind === "correctTravelPhase" ||
    command.kind === "stepBackOrder" ||
    command.kind === "confirmContents" ||
    command.kind === "correctSentMembership"
  );
}

function browserStorage() {
  return openPendingStorage(() => window.localStorage);
}

function commandBatchId(change?: BatchChange, fallback?: string) {
  if (change && "batchId" in change && typeof change.batchId === "string") return change.batchId;
  return fallback;
}

function readOutstandingOperation(
  storage: NonNullable<ReturnType<typeof browserStorage>>,
  staffId: string,
  origin: StoreId,
  batchId: string | undefined,
  change: BatchChange | undefined,
  storePrefix: string,
  scopedPrefix: string,
) {
  const slot = change
    ? commandBatchId(change, batchId) ?? (change.kind === "createBatch" ? "new" : undefined)
    : undefined;
  if (slot) return { slot, outstanding: readPendingOperation(storage, pendingBatchPrefix(staffId, origin, slot)) };
  if (batchId && batchId !== "new") {
    return { slot: batchId, outstanding: readPendingOperation(storage, pendingBatchPrefix(staffId, origin, batchId)) };
  }
  if (batchId === "new") {
    const created = readPendingOperation(storage, pendingBatchPrefix(staffId, origin, "new"));
    if (created.status !== "missing") return { slot: "new", outstanding: created };
    const recovered = recoverPendingOperations(storage, storePrefix).pending.find((item) => canCheck(item.command));
    if (recovered) {
      return {
        slot: pendingOperationSlot(recovered.key, storePrefix) ?? "new",
        outstanding: { status: "ok" as const, key: recovered.key, raw: recovered.raw, command: recovered.command },
      };
    }
    return { slot: "new", outstanding: created };
  }
  return { slot, outstanding: readPendingOperation(storage, scopedPrefix) };
}

export type PlannedMemberResult = {
  orderNumber: string;
  dueAt: string | null;
  customerFirstName: string | null;
  customerLastName: string | null;
  customerLastInitial: string | null;
  isPersonalDetergent: boolean | null;
};
export type BatchSubmitResult =
  | {
      ok: true;
      version: number;
      batchId: string;
      replayed: boolean;
      sent: boolean;
      cancelled: boolean;
      members?: PlannedMemberResult[];
      snapshot?: BoardSnapshot;
      operationId?: string;
    }
  | {
      ok: false;
      pending?: boolean;
      code?: string;
      version?: number;
      members?: PlannedMemberResult[];
      snapshot?: BoardSnapshot;
      operationId?: string;
    };

export type BatchSubmitOptions = { operationId?: string; parallel?: boolean };

export function useBatchChange(staffId: string, origin: StoreId, locale: Locale, batchId?: string) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const pending = useRef(false);
  const inflight = useRef(0);
  const storePrefix = pendingStorePrefix(staffId, origin);
  const scopedPrefix = batchId ? pendingBatchPrefix(staffId, origin, batchId) : storePrefix;

  const submit = useCallback(
    async (
      change?: BatchChange,
      checkOnly = false,
      stay = false,
      options?: BatchSubmitOptions,
    ): Promise<BatchSubmitResult> => {
      const parallel = Boolean(options?.parallel);
      if (!parallel && pending.current) return { ok: false, pending: true };
      pending.current = true;
      inflight.current += 1;
      try {
        const storage = browserStorage();
        if (!storage) {
          setUncertain(false);
          setMessage(t(locale, "storageUnavailable"));
          return { ok: false };
        }
        migrateLegacyPendingOperations(storage, storePrefix);
        const { slot, outstanding } = readOutstandingOperation(
          storage,
          staffId,
          origin,
          batchId,
          change,
          storePrefix,
          scopedPrefix,
        );
        if (outstanding.status === "corrupt") {
          setUncertain(false);
          setMessage(t(locale, "previousUnconfirmed"));
          return { ok: false };
        }
        if (change && outstanding.status === "ok" && !parallel) {
          setUncertain(true);
          setMessage(t(locale, "checkBeforeAnother"));
          return { ok: false };
        }
        const writePrefix = pendingBatchPrefix(staffId, origin, slot ?? "new");
        const retryId = options?.operationId;
        const key =
          outstanding.status === "ok" && !parallel
            ? outstanding.key
            : writePrefix + (retryId ?? crypto.randomUUID());
        const operationPrefix = outstanding.status === "ok"
          ? key.slice(0, key.lastIndexOf(":") + 1)
          : writePrefix;
        const body = change
          ? JSON.stringify({ operationId: key.slice(operationPrefix.length), ...change })
          : outstanding.status === "ok"
            ? outstanding.raw
            : storage.getItem(key);
        if (!body) {
          setUncertain(false);
          setMessage("");
          return { ok: false };
        }
        let command: { kind?: unknown };
        try {
          command = JSON.parse(body) as { kind?: unknown };
        } catch {
          clearPendingOperation(storage, key);
          setUncertain(false);
          setMessage(t(locale, "previousUnconfirmed"));
          return { ok: false };
        }
        const autoCheck = canCheck(command);
        if (change && !persistOutgoingChange(storage, key, body)) {
          setUncertain(false);
          setMessage(t(locale, "storageUnavailable"));
          return { ok: false };
        }
        if (!parallel) setBusy(true);
        async function request(statusOnly: boolean) {
          const response = await fetch(statusOnly ? "/api/batches?check=1" : "/api/batches", {
            method: "POST",
            signal: AbortSignal.timeout(15_000),
            headers: { "content-type": "application/json" },
            body,
          });
          if (response.status >= 500) throw new Error("Unconfirmed");
          return response;
        }
        let response: Response;
        try {
          response = await request(checkOnly);
        } catch (error) {
          if (!autoCheck || checkOnly) throw error;
          setUncertain(true);
          setMessage(t(locale, "checkingChange"));
          checkOnly = true;
          response = await request(true);
        }
        if (response.status === 202) {
          setUncertain(true);
          setMessage(t(locale, "retryToFinish"));
          return { ok: false };
        }
        const operationId = key.slice(key.lastIndexOf(":") + 1);
        if (response.status === 401) {
          // A status check can follow a committed write even when the initial response was lost.
          if (change && !checkOnly) clearPendingOperation(storage, key);
          router.replace("/");
          return { ok: false, operationId };
        }
        const result = await response.json();
        clearPendingOperation(storage, key);
        setUncertain(false);
        if (!response.ok || !result.result || typeof result.result.version !== "number") {
          setMessage(translateApiError(locale, result));
          const reported = Number(result.values?.version);
          return {
            ok: false,
            operationId,
            code: typeof result.error === "string" ? result.error : undefined,
            ...(Number.isInteger(reported) && { version: reported }),
            ...(Array.isArray(result.members) && { members: result.members }),
            ...(result.snapshot && { snapshot: result.snapshot as BoardSnapshot }),
          };
        }
        const saved = {
          ok: true as const,
          version: result.result.version,
          batchId: result.result.batchId,
          replayed: Boolean(result.replayed),
          sent: Boolean(result.result.sent),
          cancelled: Boolean(result.result.cancelled),
          operationId,
          ...(Array.isArray(result.result.members) && { members: result.result.members }),
          ...(result.result.snapshot && { snapshot: result.result.snapshot as BoardSnapshot }),
        };
        if (stay && !saved.sent && !saved.cancelled && !result.result.contents) {
          setMessage("");
          return saved;
        }
        const params = new URLSearchParams({ store: origin });
        if (result.result.contents) params.set("contents", result.result.batchId);
        else if (result.result.sent) params.set("sent", result.result.batchId);
        else if (!result.result.cancelled) params.set("batch", result.result.batchId);
        if (result.replayed) params.set("saved", "again");
        const onBoard = Boolean(result.result.board || result.result.sent);
        router.replace((onBoard ? "/board?" : "/orders?") + params);
        return saved;
      } catch {
        setUncertain(true);
        setMessage(t(locale, "retryToCheck"));
        return { ok: false };
      } finally {
        inflight.current = Math.max(0, inflight.current - 1);
        if (inflight.current === 0) {
          pending.current = false;
          setBusy(false);
        }
      }
    },
    [batchId, locale, origin, router, scopedPrefix, staffId, storePrefix],
  );

  useEffect(() => {
    const recovery = window.setTimeout(() => {
      const storage = browserStorage();
      if (!storage) return;
      migrateLegacyPendingOperations(storage, storePrefix);
      const recovered = recoverPendingOperations(
        storage,
        batchId === "new" ? storePrefix : scopedPrefix,
      );
      const pending = batchId === "new"
        ? recovered.pending.filter((item) => pendingOperationSlot(item.key, storePrefix) === "new" || canCheck(item.command))
        : recovered.pending;
      const next = pending[0];
      if (!next) {
        if (recovered.corruptKeys.length) {
          setUncertain(false);
          setMessage("");
        }
        return;
      }
      setUncertain(true);
      if (canCheck(next.command)) {
        setMessage(t(locale, "checkingChange"));
        void submit(undefined, true, Boolean(batchId && batchId !== "new"));
      } else {
        setMessage(t(locale, "previousUnconfirmed"));
      }
    }, 0);
    return () => window.clearTimeout(recovery);
  }, [batchId, locale, scopedPrefix, storePrefix, submit]);

  return { busy, message, setMessage, uncertain, submit };
}
