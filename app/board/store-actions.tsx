"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { t, type Locale } from "../../i18n";
import { phaseLabel } from "../../i18n/transfer";
import type { StoreId } from "../../db/stores";
import type { StoreAction, PhaseCorrection } from "../../transfer/commands";
import { ConfirmSheet } from "../ui/confirm-sheet";
import { OrderNumber } from "../ui/order-number";
import { StepBackSheet } from "../ui/stepback-sheet";
import { Banner } from "../ui/banner";
import { Toast } from "../ui/toast";
import { useBatchChange } from "../use-batch-change";

const Changes = createContext<(ReturnType<typeof useBatchChange> & { locale: Locale }) | null>(null);

export function useBoardChanges() {
  const changes = useContext(Changes);
  if (!changes) throw new Error("Board change controls require BoardChanges");
  return changes;
}

export function BoardChanges({ staffId, store, children, locale, batchId, replayed }: {
  locale: Locale; staffId: string; store: StoreId; children: ReactNode; batchId?: string; replayed: boolean;
}) {
  const changes = useBatchChange(staffId, store, locale, batchId);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    const key = `board-saved:${staffId}:${store}`;
    const timer = window.setTimeout(() => {
      try {
        const target = sessionStorage.getItem(key);
        sessionStorage.removeItem(key);
        if (target && target === batchId) setSaved(true);
      } catch { /* Tab storage is optional. */ }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [staffId, store, batchId]);
  return <Changes.Provider value={{ ...changes, locale }}>
    {children}
    {changes.message || changes.uncertain ? <Banner>
      <p>{changes.message}</p>
      {changes.uncertain
        ? <button className="btn btn-outline" disabled={changes.busy} onClick={() => void changes.submit()}>{t(locale, "checkPending")}</button>
        : <button className="btn btn-outline" onClick={() => window.location.reload()}>{t(locale, "refreshBatch")}</button>}
    </Banner> : <Toast message={replayed ? t(locale, "alreadySaved") : saved ? t(locale, "saved") : ""} />}
  </Changes.Provider>;
}

type ConfirmOrder = { number: string; name: string; phase: string };

function commandIdentity(command: { batchId: string; expectedVersion: number; kind: string; action?: string; orderKeys?: { orderNumber: string }[] }) {
  const orders = command.orderKeys?.map((order) => order.orderNumber).join(",") ?? "";
  return `${command.kind}:${command.action ?? ""}:${command.batchId}:${command.expectedVersion}:${orders}`;
}

export function StoreButton({ command, label, outline = false, className = "", prompt, orders }: {
  command: StoreAction; label: string; outline?: boolean; className?: string; prompt?: string; orders?: ConfirmOrder[];
}) {
  const { locale, submit, uncertain, busy } = useBoardChanges();
  const [locked, setLocked] = useState<null | {
    command: StoreAction;
    label: string;
    prompt: string;
    orders?: ConfirmOrder[];
  }>(null);
  const disabled = uncertain || busy;
  const livePrompt = prompt ?? t(locale, "boardConfirmAction", { action: label, id: command.batchId });
  const dialog = locked && commandIdentity(locked.command) === commandIdentity(command) ? locked : null;
  return <>
    <button className={`${outline ? "btn btn-outline" : "btn"} ${className}`.trim()} type="button" disabled={disabled} onClick={() => setLocked({ command, label, prompt: livePrompt, orders })}>{label}</button>
    {dialog && <ConfirmSheet open title={dialog.label} prompt={dialog.prompt}
      disabled={disabled} cancelLabel={t(locale, "cancel")} onClose={() => setLocked(null)}
      onConfirm={() => { if (!disabled) void submit(dialog.command); }}>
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
  const { locale, uncertain, busy, submit } = useBoardChanges();
  const [locked, setLocked] = useState<null | {
    command: Omit<Extract<PhaseCorrection, { kind: "correctTravelPhase" }>, "reason">;
    label: string;
  }>(null);
  const dialog = locked && commandIdentity(locked.command) === commandIdentity(command) ? locked : null;
  return <>
    <button className="btn btn-outline" disabled={uncertain || busy} onClick={() => setLocked({ command, label })}>{label}</button>
    {dialog && <StepBackSheet locale={locale} title={dialog.label} description={t(locale, "boardConfirmAction", { action: dialog.label, id: dialog.command.batchId })}
      disabled={uncertain || busy} onClose={() => setLocked(null)} onSave={reason => { const current = dialog.command; setLocked(null); void submit({ ...current, reason }); }} />}
  </>;
}
