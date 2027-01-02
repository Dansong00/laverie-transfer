"use client";

import { startTransition, useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { customerAccessibleLabel, type CustomerDisplay } from "../../cents/customer-display";
import { t, type Locale } from "../../i18n";
import { phaseLabel } from "../../i18n/transfer";
import { travelPhaseIndex, travelPhases } from "../../transfer/phases";
import type { StoreAction, PhaseCorrection } from "../../transfer/commands";
import { confirmationStillCurrent } from "../command-identity";
import { useBoardChanges } from "../board/store-actions";
import { OrderNumber } from "./order-number";
import { returnPanelCopy } from "./return-hint";
import { Sheet } from "./sheet";
import { StepBackSheet } from "./stepback-sheet";
import { ConfirmSheet } from "./confirm-sheet";

type Props = {
  locale: Locale; number: string; name: CustomerDisplay; batch: string; origin: string; destination: string;
  phase: string; detergent: boolean; due?: string; overdue?: boolean;
  showReturnHint: boolean; ready: number; total: number;
  latest?: { who: string; verb: string; store: string }; latestTime?: string;
  advance?: StoreAction; back?: Omit<Extract<PhaseCorrection, { kind: "stepBackOrder" }>, "reason">; children: ReactNode;
  saveStatus?: "idle" | "saving" | "failed" | "rejected" | "signedOut"; tinted?: boolean;
  rejectReason?: string;
  historyOpen?: boolean; onHistoryToggle?: (open: boolean) => void; onRetry?: () => void;
  onSignInAgain?: () => void;
};

function Dots() {
  return <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2.2" /><circle cx="12" cy="12" r="2.2" /><circle cx="19" cy="12" r="2.2" /></svg>;
}

function RowChevron() {
  return <svg className="row-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>;
}

function CloseIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="#1C1917" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>;
}

function useSwipeClose(onClose: () => void, enabled: boolean) {
  const start = useRef<{ y: number; id: number } | null>(null);
  const reset = () => { start.current = null; };
  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (!enabled || event.button !== 0) return;
    if (event.target instanceof Element && event.target.closest("button")) return;
    start.current = { y: event.clientY, id: event.pointerId };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerUp = (event: PointerEvent<HTMLElement>) => {
    if (!start.current || start.current.id !== event.pointerId) return;
    const distance = event.clientY - start.current.y;
    reset();
    if (enabled && distance > 56) onClose();
  };
  const onPointerCancel = (event: PointerEvent<HTMLElement>) => {
    if (start.current?.id === event.pointerId) reset();
  };
  return { onPointerDown, onPointerUp, onPointerCancel };
}

export function OrderSheet({ locale, number, name, batch, origin, destination, phase, detergent, due, overdue, showReturnHint, ready, total, latest, latestTime, advance, back, children, saveStatus = "idle", rejectReason, tinted = false, onRetry, onSignInAgain }: Props) {
  const [view, setView] = useState<"closed" | "order" | "advance" | "back">("closed");
  const [lockedAdvance, setLockedAdvance] = useState<StoreAction | null>(null);
  const [lockedBack, setLockedBack] = useState<Omit<Extract<PhaseCorrection, { kind: "stepBackOrder" }>, "reason"> | null>(null);
  const [menu, setMenu] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const router = useRouter();
  useEffect(() => {
    if (view !== "closed") wasOpen.current = true;
    else if (wasOpen.current) {
      wasOpen.current = false;
      const button = opener.current;
      window.setTimeout(() => button?.focus({ preventScroll: true }), 0);
    }
  }, [view]);
  const { runCommand, recoverPending, busy, uncertain, message, setMessage, detail } = useBoardChanges();
  const disabled = uncertain || Boolean(detail?.conflict || detail?.cancelled) || saveStatus === "saving" || saveStatus === "signedOut";
  const close = () => {
    setMenu(false);
    setLockedAdvance(null);
    setLockedBack(null);
    setView("closed");
  };
  const advanceDialog = confirmationStillCurrent(lockedAdvance, advance) ? lockedAdvance : null;
  const backDialog = confirmationStillCurrent(lockedBack, back) ? lockedBack : null;
  if (view === "advance" && lockedAdvance && !advanceDialog) {
    setLockedAdvance(null);
    setView("closed");
  }
  if (view === "back" && lockedBack && !backDialog) {
    setLockedBack(null);
    setView("order");
  }
  const title = [customerAccessibleLabel(number, name), due].filter(Boolean).join(", ");
  const forwardLabel = t(locale, phase === "received" ? "boardStartProcessing" : "boardMarkReady");
  const backPhase = phase === "processing" ? "received" : "processing";
  const backLabel = t(locale, phase === "processing" ? "boardBackToReceived" : "boardBackToProcessing");
  const badge = phase === "ready_for_return" ? "ready" : phase.replaceAll("_", "-");
  const step = travelPhaseIndex(phase) + 1;
  const swipe = useSwipeClose(close, true);
  return <div className={`ord-wrap${tinted ? " is-tinted" : ""}`} data-order={number} data-phase={phase} data-save={saveStatus}>
    <button ref={opener} className="ord order-row" aria-label={title} onClick={() => setView("order")}>
      <span className="ord-main">
        <OrderNumber className="ord-num" value={number} />
        <span className="ord-who">
          {name.primary && <span className="ord-name">{name.primary}</span>}
          {name.secondary && <span className="ord-first">{name.secondary}</span>}
        </span>
      </span>
      <span className="ord-sub">
        {due ? <span className={`r4-due${overdue ? " is-over" : ""}`}>{due}</span> : <span className={`badge badge-${badge}`}>{phaseLabel(locale, phase)}</span>}
        {detergent && <span className="badge badge-hold">{t(locale, "personalDetergent")}</span>}
        {saveStatus === "saving" && <span className="row-saving">{t(locale, "savingChanges")}</span>}
        {saveStatus === "failed" && <span className="row-failed">{t(locale, "notSaved")}</span>}
        {saveStatus === "signedOut" && <span className="row-failed">{t(locale, "boardSignedOut")}</span>}
      </span>
      <span className="chev" aria-hidden="true"><RowChevron /></span>
    </button>
    {saveStatus === "failed" && onRetry && <button type="button" className="row-retry" onClick={onRetry}>{t(locale, "retrySave")}</button>}
    {saveStatus === "rejected" && rejectReason && <p className="row-reject">{rejectReason}</p>}
    {saveStatus === "signedOut" && onSignInAgain && <button type="button" className="row-retry" onClick={onSignInAgain}>{t(locale, "boardSignInAgain")}</button>}
    {view === "order" && <Sheet open hideTitle hideCancel className="sheet-order" title={title} onClose={close} closeLabel={t(locale, "close")}>
      <header className="sheet-head" {...swipe}>
        <div className="sheet-grab" aria-hidden="true" />
        <div className="sheet-bar">
          <p className="sheet-context">{t(locale, "orderInBatch", { batch })}</p>
          <button type="button" className="sheet-x" aria-label={t(locale, "close")} onClick={close}><CloseIcon /></button>
        </div>
      </header>
      <article className="ocard">
        <div className="ocard-id">
          <OrderNumber className="ocard-num" value={number} />
          <div className="ocard-who">
            {name.primary && <h3 className="ocard-name">{name.primary}</h3>}
            {name.secondary && <span className="ocard-first">{name.secondary}</span>}
          </div>
          {back && <button type="button" className="more-btn" aria-haspopup="menu" aria-expanded={menu}
            aria-label={t(locale, "moreOrderActions")} onClick={() => setMenu(!menu)}><Dots /></button>}
          {menu && back && <div className="more-menu" role="menu">
            <button type="button" role="menuitem" onClick={() => { setMessage(""); setMenu(false); setLockedBack(back); setView("back"); }}>{backLabel}</button>
          </div>}
        </div>
        <div className="ocard-status">
          <span className={`badge badge-${badge}`}>{phaseLabel(locale, phase)}</span>
          {step > 0 && <span className="step-text">{t(locale, "historyStep", { current: step, total: travelPhases.length })}</span>}
        </div>
        <dl className="ocard-facts">
          <div className="fact"><dt>{t(locale, "route")}</dt><dd>{origin} → {destination}</dd></div>
        </dl>
        {latest && <div className="ocard-last"><span className="av" aria-hidden="true">{latest.who.slice(0, 1)}</span><div><b>{latest.who}</b> {latest.verb} {t(locale, "atStore", { store: latest.store })}{latestTime && <small>{latestTime}</small>}</div></div>}
        <div className="ocard-next">
          {showReturnHint && <p className="info-band">{returnPanelCopy(locale, ready, total)}</p>}
          {advance && <div className="act-row">
            <button className="btn btn-order" disabled={disabled} onClick={() => { if (!advance) return; setLockedAdvance(advance); setView("advance"); }}>{forwardLabel}</button>
          </div>}
        </div>
      </article>
      {children}
    </Sheet>}
    {view === "advance" && advanceDialog && <ConfirmSheet open title={t(locale, advanceDialog.action === "startProcessing" ? "boardStartProcessing" : "boardMarkReady")} disabled={disabled}
      prompt={t(locale, "boardConfirmAction", { action: t(locale, advanceDialog.action === "startProcessing" ? "boardStartProcessing" : "boardMarkReady"), id: advanceDialog.batchId })} cancelLabel={t(locale, "cancel")}
      onClose={() => { setLockedAdvance(null); setView("order"); }} onConfirm={() => { if (!disabled) { const command = advanceDialog; close(); void runCommand(command); } }} />}
    {view === "back" && backDialog && <StepBackSheet chips title={t(locale, "moveBackTitle", { phase: phaseLabel(locale, backPhase) })} locale={locale} disabled={disabled}
      description={t(locale, "moveBackNeedReason", { from: phaseLabel(locale, phase), to: phaseLabel(locale, backPhase) })}
      alert={message} uncertain={uncertain} recoverBusy={busy}
      onRecover={() => { if (uncertain) void recoverPending(); else startTransition(() => router.refresh()); }}
      onClose={() => { setMessage(""); setLockedBack(null); setView("order"); }} onSave={reason => { const command = { ...backDialog, reason }; close(); void runCommand(command); }} />}
  </div>;
}
