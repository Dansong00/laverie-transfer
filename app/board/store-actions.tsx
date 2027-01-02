"use client";

import { createContext, startTransition, useContext, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { t, type Locale } from "../../i18n";
import { phaseLabel } from "../../i18n/transfer";
import type { StoreId } from "../../db/stores";
import type { StoreAction, PhaseCorrection } from "../../transfer/commands";
import { ConfirmSheet } from "../ui/confirm-sheet";
import { OrderNumber } from "../ui/order-number";
import { StepBackSheet } from "../ui/stepback-sheet";
import { Banner } from "../ui/banner";
import { Toast } from "../ui/toast";
import { commandIdentity } from "../command-identity";
import { useBatchChange, type BatchSubmitOptions, type BatchSubmitResult } from "../use-batch-change";
import type { BatchChange } from "../../transfer/commands";
import type { BatchDetailState } from "./batch-detail-state";

type BoardChangeApi = ReturnType<typeof useBatchChange> & {
  locale: Locale;
  dockLocked: boolean;
  signedOut: boolean;
  signInAgain: () => void;
  detail: BatchDetailState | null;
  runCommand: (change: BatchChange, options?: BatchSubmitOptions) => Promise<BatchSubmitResult>;
  retryRow: (orderNumber: string) => Promise<void>;
  reviewConflict: () => Promise<void>;
  recoverPending: () => Promise<BatchSubmitResult>;
};

const Changes = createContext<BoardChangeApi | null>(null);

export function useBoardChanges() {
  const changes = useContext(Changes);
  if (!changes) throw new Error("Board change controls require BoardChanges");
  return changes;
}

export function BoardChanges({ staffId, store, children, locale, batchId, replayed }: {
  locale: Locale; staffId: string; store: StoreId; children: ReactNode; batchId?: string; replayed: boolean;
}) {
  const changes = useBatchChange(staffId, store, locale, batchId);
  return <Changes.Provider value={{
    ...changes,
    locale,
    dockLocked: false,
    signedOut: false,
    signInAgain: () => undefined,
    detail: null,
    runCommand: (change, options) => changes.submit(change, false, Boolean(batchId), options),
    retryRow: async () => undefined,
    reviewConflict: async () => undefined,
    recoverPending: () => changes.submit(undefined, false, Boolean(batchId)),
  }}>
    {children}
    {!batchId && (changes.message || changes.uncertain) ? <Banner>
      <p>{changes.message}</p>
      {changes.uncertain
        ? <button className="btn btn-outline" disabled={changes.busy} onClick={() => void changes.submit(undefined, true)}>{t(locale, "checkPending")}</button>
        : <RefreshBatchButton locale={locale} />}
    </Banner> : !batchId ? <Toast message={replayed ? t(locale, "alreadySaved") : ""} /> : null}
  </Changes.Provider>;
}

export function BoardChangesOverride({ value, children }: { value: BoardChangeApi; children: ReactNode }) {
  return <Changes.Provider value={value}>{children}</Changes.Provider>;
}

function RefreshBatchButton({ locale }: { locale: Locale }) {
  const router = useRouter();
  return <button className="btn btn-outline" onClick={() => {
    startTransition(() => {
      router.refresh();
    });
  }}>{t(locale, "refreshBatch")}</button>;
}

type ConfirmOrder = { number: string; name: string; phase: string };

export function StoreButton({ command, label, outline = false, className = "", prompt, orders }: {
  command: StoreAction; label: string; outline?: boolean; className?: string; prompt?: string; orders?: ConfirmOrder[];
}) {
  const { locale, runCommand, uncertain, busy, dockLocked, signedOut, signInAgain } = useBoardChanges();
  const [locked, setLocked] = useState<null | {
    command: StoreAction;
    label: string;
    prompt: string;
    orders?: ConfirmOrder[];
  }>(null);
  const disabled = uncertain || busy || dockLocked;
  const livePrompt = prompt ?? t(locale, "boardConfirmAction", { action: label, id: command.batchId });
  const dialog = locked && commandIdentity(locked.command) === commandIdentity(command) ? locked : null;
  return <>
    <button className={`${outline ? "btn btn-outline" : "btn"} ${className}`.trim()} type="button" disabled={disabled} onClick={() => {
      if (signedOut) {
        signInAgain();
        return;
      }
      setLocked({ command, label, prompt: livePrompt, orders });
    }}>{label}</button>
    {dialog && <ConfirmSheet open title={dialog.label} prompt={dialog.prompt}
      disabled={disabled} cancelLabel={t(locale, "cancel")} onClose={() => setLocked(null)}
      onConfirm={() => { if (!disabled) void runCommand(dialog.command); }}>
      {dialog.orders && <ul className="cf-list">{dialog.orders.map(order => <li key={order.number}>
        <OrderNumber className="cf-num" value={order.number} />
        <span className="cf-nm"><b>{order.name}</b></span>
        <span className={`badge badge-${order.phase === "ready_for_return" ? "ready" : order.phase.replaceAll("_", "-")}`}>{phaseLabel(locale, order.phase)}</span>
      </li>)}</ul>}
      {!dialog.orders && "orderKeys" in dialog.command && <ul className="confirm-orders">
        {dialog.command.orderKeys.map(order => <li key={order.orderNumber}><OrderNumber value={order.orderNumber} /></li>)}
      </ul>}
    </ConfirmSheet>}
  </>;
}

export function TravelCorrection({ command, label }: {
  command: Omit<Extract<PhaseCorrection, { kind: "correctTravelPhase" }>, "reason">; label: string;
}) {
  const { locale, uncertain, busy, dockLocked, signedOut, signInAgain, runCommand } = useBoardChanges();
  const [locked, setLocked] = useState<null | {
    command: Omit<Extract<PhaseCorrection, { kind: "correctTravelPhase" }>, "reason">;
    label: string;
  }>(null);
  const dialog = locked && commandIdentity(locked.command) === commandIdentity(command) ? locked : null;
  return <>
    <button className="btn btn-outline" disabled={uncertain || busy || dockLocked} onClick={() => {
      if (signedOut) {
        signInAgain();
        return;
      }
      setLocked({ command, label });
    }}>{label}</button>
    {dialog && <StepBackSheet locale={locale} title={dialog.label} description={t(locale, "boardConfirmAction", { action: dialog.label, id: dialog.command.batchId })}
      disabled={uncertain || busy || dockLocked} onClose={() => setLocked(null)} onSave={reason => { const current = dialog.command; setLocked(null); void runCommand({ ...current, reason }); }} />}
  </>;
}
