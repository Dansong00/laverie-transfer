"use client";

import { useState, type ReactNode } from "react";
import { customerAccessibleLabel, type CustomerDisplay } from "../../cents/customer-display";
import { t, type Locale } from "../../i18n";
import { phaseLabel } from "../../i18n/transfer";
import type { StoreAction, PhaseCorrection } from "../../transfer/commands";
import { useBoardChanges } from "../board/store-actions";
import { Sheet } from "./sheet";
import { StepBackSheet } from "./stepback-sheet";
import { ConfirmSheet } from "./confirm-sheet";

type Props = {
  locale: Locale; number: string; name: CustomerDisplay; batch: string; origin: string; destination: string;
  phase: string; detergent: boolean; bags?: number;
  showReturnHint: boolean; ready: number; total: number;
  latest?: string; latestTime?: string;
  advance?: StoreAction; back?: Omit<Extract<PhaseCorrection, { kind: "stepBackOrder" }>, "reason">; children: ReactNode;
};

function Dots() {
  return <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2.2" /><circle cx="12" cy="12" r="2.2" /><circle cx="19" cy="12" r="2.2" /></svg>;
}

export function OrderSheet({ locale, number, name, batch, origin, destination, phase, detergent, showReturnHint, ready, total, latest, latestTime, advance, back, children }: Props) {
  const [view, setView] = useState<"closed" | "order" | "advance" | "back">("closed");
  const [menu, setMenu] = useState(false);
  const { submit, busy, uncertain, message, setMessage } = useBoardChanges();
  const disabled = busy || uncertain;
  const close = () => { setMenu(false); setView("closed"); };
  const title = customerAccessibleLabel(number, name);
  const forwardLabel = t(locale, phase === "received" ? "boardStartProcessing" : "boardMarkReady");
  const backPhase = phase === "processing" ? "received" : "processing";
  const backLabel = t(locale, phase === "processing" ? "boardBackToReceived" : "boardBackToProcessing");
  const badge = phase === "ready_for_return" ? "ready" : phase.replaceAll("_", "-");
  const step = ["planned", "sent", "received", "processing", "ready_for_return", "return_sent", "returned"].indexOf(phase) + 1;
  return <>
    <button className="ord order-row" aria-label={title} onClick={() => setView("order")}>
      <span className="ord-main">
        <span className="ord-num">#{number}</span>
        <span className="ord-who">
          {name.primary && <span className="ord-name">{name.primary}</span>}
          {name.secondary && <span className="ord-first">{name.secondary}</span>}
        </span>
      </span>
      <span className="ord-sub">
        <span className={`badge badge-${badge}`}>{phaseLabel(locale, phase)}</span>
        {detergent && <span className="badge badge-hold">{t(locale, "personalDetergent")}</span>}
      </span>
      <span className="chev" aria-hidden="true">›</span>
    </button>
    {view === "order" && <Sheet open hideTitle title={title} onClose={close} closeLabel={t(locale, "close")}>
      <p className="back-row sheet-back"><button type="button" className="back-btn" onClick={close}>
        <span className="back-arrow" aria-hidden="true">←</span> {batch}
      </button></p>
      <article className="ocard">
        <div className="ocard-id">
          <span className="ocard-num">#{number}</span>
          <div className="ocard-who">
            {name.primary && <h3 className="ocard-name">{name.primary}</h3>}
            {name.secondary && <span className="ocard-first">{name.secondary}</span>}
          </div>
        </div>
        <div className="ocard-status">
          <span className={`badge badge-${badge}`}>{phaseLabel(locale, phase)}</span>
          {step > 0 && <span className="step-text">{t(locale, "historyStep", { current: step, total: 7 })}</span>}
        </div>
        <dl className="ocard-facts">
          <div className="fact"><dt>{t(locale, "route")}</dt><dd>{origin} → {destination}</dd></div>
        </dl>
        {latest && <div className="ocard-last"><span className="av" aria-hidden="true">{latest.slice(0, 1)}</span><div><b>{latest}</b>{latestTime && <small>{latestTime}</small>}</div></div>}
        <div className="ocard-next">
          {showReturnHint && <div className="info-band">{phaseLabel(locale, "ready_for_return")}<small>{t(locale, "boardSendReturnOnce", { total, ready })}</small></div>}
          {advance && <div className="act-row">
            <button className="btn btn-order" disabled={disabled} onClick={() => setView("advance")}>{forwardLabel}</button>
            {back && <button type="button" className="more-btn" aria-haspopup="menu" aria-expanded={menu}
              aria-label={t(locale, "moreOrderActions")} onClick={() => setMenu(!menu)}><Dots /></button>}
          </div>}
          {!advance && back && <div className="act-row">
            <button type="button" className="more-btn" aria-haspopup="menu" aria-expanded={menu}
              aria-label={t(locale, "moreOrderActions")} onClick={() => setMenu(!menu)}><Dots /></button>
          </div>}
          {menu && back && <div className="more-menu" role="menu">
            <button type="button" role="menuitem" onClick={() => { setMessage(""); setMenu(false); setView("back"); }}>{backLabel}</button>
          </div>}
        </div>
      </article>
      {children}
    </Sheet>}
    {view === "advance" && advance && <ConfirmSheet open title={forwardLabel} disabled={disabled}
      prompt={t(locale, "boardConfirmAction", { action: forwardLabel, id: batch })} cancelLabel={t(locale, "cancel")}
      onClose={() => setView("order")} onConfirm={() => { if (!disabled) { close(); void submit(advance); } }} />}
    {view === "back" && back && <StepBackSheet chips title={t(locale, "moveBackTitle", { phase: phaseLabel(locale, backPhase) })} locale={locale} disabled={disabled}
      description={t(locale, "moveBackNeedReason", { from: phaseLabel(locale, phase), to: phaseLabel(locale, backPhase) })}
      alert={message} uncertain={uncertain} recoverBusy={busy}
      onRecover={() => { if (uncertain) void submit(); else window.location.reload(); }}
      onClose={() => { setMessage(""); setView("order"); }} onSave={reason => { void submit({ ...back, reason }); }} />}
  </>;
}
