"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { t, type Locale } from "../i18n";
import { translateApiError } from "../i18n/api-errors";
import type { StoreId } from "../db/eligible-orders";
import type { BatchChange } from "../transfer/commands";

function canCheck(command: BatchChange) {
  return (
    command.kind === "runAction" ||
    command.kind === "correctTravelPhase" ||
    command.kind === "stepBackOrder" ||
    command.kind === "confirmContents" ||
    command.kind === "correctSentMembership"
  );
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
  | { ok: true; version: number; batchId: string; replayed: boolean; sent: boolean; cancelled: boolean; members?: PlannedMemberResult[] }
  | { ok: false; pending?: boolean; code?: string; version?: number };

export function useBatchChange(staffId: string, origin: StoreId, locale: Locale) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const pending = useRef(false);
  const prefix = `planned-batch:${staffId}:${origin}:`;

  const submit = useCallback(
    async (change?: BatchChange, checkOnly = false, stay = false): Promise<BatchSubmitResult> => {
      if (pending.current) return { ok: false, pending: true };
      pending.current = true;
      let navigating = false;
      try {
        const outstanding = Object.keys(localStorage).find((item) => item.startsWith(prefix));
        if (change && outstanding) {
          setUncertain(true);
          setMessage(t(locale, "checkBeforeAnother"));
          return { ok: false };
        }
        const key = outstanding ?? prefix + crypto.randomUUID();
        const body = change
          ? JSON.stringify({ operationId: key.slice(prefix.length), ...change })
          : localStorage.getItem(key);
        if (!body) {
          setUncertain(false);
          setMessage("");
          return { ok: false };
        }
        const command = JSON.parse(body);
        const autoCheck = canCheck(command);
        if (change) localStorage.setItem(key, body);
        setBusy(true);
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
        if (response.status === 401) {
          // A status check can follow a committed write even when the initial response was lost.
          if (change && !checkOnly) localStorage.removeItem(key);
          navigating = true;
          window.location.replace("/");
          return { ok: false };
        }
        const result = await response.json();
        localStorage.removeItem(key);
        setUncertain(false);
        if (!response.ok || !result.result || typeof result.result.version !== "number") {
          setMessage(translateApiError(locale, result));
          const reported = Number(result.values?.version);
          return {
            ok: false,
            code: typeof result.error === "string" ? result.error : undefined,
            ...(Number.isInteger(reported) && { version: reported }),
          };
        }
        const saved = {
          ok: true,
          version: result.result.version,
          batchId: result.result.batchId,
          replayed: Boolean(result.replayed),
          sent: Boolean(result.result.sent),
          cancelled: Boolean(result.result.cancelled),
          ...(Array.isArray(result.result.members) && { members: result.result.members }),
        };
        if (stay && !saved.sent && !saved.cancelled && !result.result.board && !result.result.contents) {
          setMessage("");
          return saved;
        }
        const params = new URLSearchParams({ store: origin });
        if (result.result.contents) params.set("contents", result.result.batchId);
        else if (result.result.sent) params.set("sent", result.result.batchId);
        else if (!result.result.cancelled) params.set("batch", result.result.batchId);
        if (result.replayed) params.set("saved", "again");
        const onBoard = Boolean(result.result.board || result.result.sent);
        if (result.result.board && !result.replayed) {
          // Carry confirmed success across the full-page navigation.
          try { sessionStorage.setItem(`board-saved:${staffId}:${origin}`, result.result.batchId); }
          catch { /* Feedback is optional when tab storage is unavailable. */ }
        }
        navigating = true;
        window.location.replace((onBoard ? "/board?" : "/orders?") + params);
        return saved;
      } catch {
        setUncertain(true);
        setMessage(t(locale, "retryToCheck"));
        return { ok: false };
      } finally {
        if (!navigating) {
          pending.current = false;
          setBusy(false);
        }
      }
    },
    [locale, origin, prefix, staffId],
  );

  useEffect(() => {
    const recovery = window.setTimeout(() => {
      const key = Object.keys(localStorage).find((item) => item.startsWith(prefix));
      if (!key) return;
      setUncertain(true);
      const body = localStorage.getItem(key);
      const command = body && JSON.parse(body);
      if (command && canCheck(command)) {
        setMessage(t(locale, "checkingChange"));
        void submit(undefined, true);
      } else {
        setMessage(t(locale, "previousUnconfirmed"));
      }
    }, 0);
    return () => window.clearTimeout(recovery);
  }, [locale, prefix, submit]);

  return { busy, message, setMessage, uncertain, submit };
}
