"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { t, type Locale } from "../i18n";
import { translateApiError } from "../i18n/api-errors";
import type { StoreId } from "../db/stores";
import type { BatchChange } from "../transfer/commands";
import type { BoardSnapshot } from "../transfer/board-snapshot";
import { openPendingStorage } from "./batch-pending";
import {
  finishPendingOperation,
  preparePendingSubmit,
  recoverScopedPending,
} from "./batch-command-recovery";
import type { PendingCommand } from "./batch-pending";

function browserStorage() {
  return openPendingStorage(() => window.localStorage);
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

export type BatchSubmitOptions = { operationId?: string; retry?: boolean; allowAlongside?: boolean };

export type RecoveredPending = {
  operationId: string;
  command: PendingCommand;
  signedOut: boolean;
};

export function useBatchChange(staffId: string, origin: StoreId, locale: Locale, batchId?: string) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [recoveredPending, setRecoveredPending] = useState<RecoveredPending | null>(null);
  const pending = useRef(false);
  const inflight = useRef(0);

  const submit = useCallback(
    async (
      change?: BatchChange,
      checkOnly = false,
      stay = false,
      options?: BatchSubmitOptions,
    ): Promise<BatchSubmitResult> => {
      if (pending.current) return { ok: false, pending: true, operationId: options?.operationId };
      pending.current = true;
      inflight.current += 1;
      const operationId = options?.operationId ?? crypto.randomUUID();
      try {
        const storage = browserStorage();
        const prepared = preparePendingSubmit({
          storage,
          staffId,
          origin,
          batchId,
          change,
          checkOnly,
          operationId,
          retry: Boolean(options?.retry),
          allowAlongside: Boolean(options?.allowAlongside),
        });
        if (!prepared.ok) {
          if (prepared.reason === "storage") {
            setUncertain(false);
            setMessage(t(locale, "storageUnavailable"));
            return { ok: false, operationId };
          }
          if (prepared.reason === "corrupt") {
            setUncertain(false);
            setMessage(t(locale, "previousUnconfirmed"));
            return { ok: false, operationId };
          }
          if (prepared.reason === "outstanding") {
            setUncertain(true);
            setMessage(t(locale, "checkBeforeAnother"));
            return { ok: false, operationId };
          }
          setUncertain(false);
          setMessage("");
          return { ok: false, operationId };
        }
        const { key, body, autoCheck } = prepared;
        let statusOnly = prepared.checkOnly;
        const submittedId = key.slice(key.lastIndexOf(":") + 1);
        setBusy(true);
        async function request(check: boolean) {
          const response = await fetch(check ? "/api/batches?check=1" : "/api/batches", {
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
          response = await request(statusOnly);
        } catch (error) {
          if (!autoCheck || statusOnly) throw error;
          setUncertain(true);
          setMessage(t(locale, "checkingChange"));
          statusOnly = true;
          response = await request(true);
        }
        if (response.status === 202) {
          setUncertain(true);
          setMessage(t(locale, "retryToFinish"));
          setRecoveredPending({
            operationId: submittedId,
            command: prepared.command,
            signedOut: false,
          });
          return { ok: false, pending: true, operationId: submittedId };
        }
        if (response.status === 401) {
          if (storage && change && !statusOnly && !options?.retry) finishPendingOperation(storage, key);
          if (!stay) router.replace("/");
          if (statusOnly || options?.retry) {
            setRecoveredPending({
              operationId: submittedId,
              command: prepared.command,
              signedOut: true,
            });
          }
          return { ok: false, operationId: submittedId, code: "BATCH_SIGN_IN_REQUIRED" };
        }
        const result = await response.json();
        if (storage) finishPendingOperation(storage, key);
        setRecoveredPending(null);
        setUncertain(false);
        if (!response.ok || !result.result || typeof result.result.version !== "number") {
          setMessage(translateApiError(locale, result));
          const reported = Number(result.values?.version);
          return {
            ok: false,
            operationId: submittedId,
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
          operationId: submittedId,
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
        return { ok: false, operationId };
      } finally {
        inflight.current = Math.max(0, inflight.current - 1);
        if (inflight.current === 0) {
          pending.current = false;
          setBusy(false);
        }
      }
    },
    [batchId, locale, origin, router, staffId],
  );

  useEffect(() => {
    const recovery = window.setTimeout(() => {
      const storage = browserStorage();
      if (!storage) return;
      const recovered = recoverScopedPending({ storage, staffId, origin, batchId });
      if (recovered.status === "none") return;
      if (recovered.status === "corrupt") {
        setUncertain(false);
        setMessage("");
        return;
      }
      setUncertain(true);
      if (recovered.autoCheck) {
        setMessage(t(locale, "checkingChange"));
        const operationId = recovered.key.slice(recovered.key.lastIndexOf(":") + 1);
        const stay = Boolean(batchId && batchId !== "new");
        void submit(undefined, true, stay, { operationId }).then((outcome) => {
          if (outcome.ok) {
            setRecoveredPending(null);
            return outcome;
          }
          setRecoveredPending({
            operationId,
            command: recovered.command,
            signedOut: outcome.code === "BATCH_SIGN_IN_REQUIRED",
          });
          return outcome;
        });
      } else {
        setMessage(t(locale, "previousUnconfirmed"));
        setRecoveredPending({
          operationId: recovered.key.slice(recovered.key.lastIndexOf(":") + 1),
          command: recovered.command,
          signedOut: false,
        });
      }
    }, 0);
    return () => window.clearTimeout(recovery);
  }, [batchId, locale, origin, staffId, submit]);

  return { busy, message, setMessage, uncertain, setUncertain, submit, recoveredPending };
}
