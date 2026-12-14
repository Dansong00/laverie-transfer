"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { t, type Locale } from "../../i18n";
import type { StoreId } from "../../db/eligible-orders";
import { BackButton } from "../ui/back-button";
import { OrderNumber } from "../ui/order-number";
import { Sheet } from "../ui/sheet";
import { useBatchChange } from "../use-batch-change";

export type PlanOrder = {
  orderNumber: string;
  primary: string;
  secondary: string;
  due: string;
  detergent: boolean;
};

type Change = { add: string[]; remove: { orderNumber: string; note: string }[] };

const undoMs = 6000;
// The planning API still requires a removal note. This screen does not ask for one.
const removalNote = "Removed";

function byNumber(orders: PlanOrder[]) {
  return [...orders].sort((a, b) => (a.orderNumber < b.orderNumber ? -1 : a.orderNumber > b.orderNumber ? 1 : 0));
}

function StopIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M8 12h8" /></svg>;
}

function PlusIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>;
}

function CheckIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;
}

function CloseIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>;
}

function TrashIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>;
}

export function BatchEditor({ locale, staffId, origin, storeName, destinationName, plan, members: initialMembers, eligible }: {
  locale: Locale;
  staffId: string;
  origin: StoreId;
  storeName: string;
  destinationName: string;
  plan: { id: string; version: number };
  members: PlanOrder[];
  eligible: PlanOrder[];
}) {
  const { busy, message, uncertain, submit } = useBatchChange(staffId, origin, locale);
  const [members, setMembers] = useState(initialMembers);
  const [picks, setPicks] = useState<string[]>([]);
  const [picker, setPicker] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [save, setSave] = useState<"saved" | "saving" | "error">("saved");
  const [held, setHeld] = useState<Set<string>>(new Set());
  const [undo, setUndo] = useState<{ id: string; until: number } | null>(null);
  const version = useRef(plan.version);
  const committed = useRef(initialMembers);
  const failed = useRef<Change | null>(null);
  const pendingView = useRef<PlanOrder[] | null>(null);
  const known = useMemo(() => {
    const map = new Map<string, PlanOrder>();
    for (const order of [...initialMembers, ...eligible]) map.set(order.orderNumber, order);
    return map;
  }, [initialMembers, eligible]);

  useEffect(() => {
    if (!undo) return;
    const timer = window.setTimeout(() => {
      setHeld((current) => {
        if (!current.has(undo.id)) return current;
        const next = new Set(current);
        next.delete(undo.id);
        return next;
      });
      setUndo(null);
    }, Math.max(0, undo.until - Date.now()));
    return () => window.clearTimeout(timer);
  }, [undo]);

  const shown = busy || save === "saving" ? "saving" : uncertain || save === "error" ? "error" : "saved";

  function release(id: string) {
    setHeld((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  }

  function commitToast() {
    if (!undo) return;
    release(undo.id);
    setUndo(null);
  }

  const visibleEligible = byNumber([...known.values()].filter((order) => !members.some((member) => member.orderNumber === order.orderNumber) && !held.has(order.orderNumber)));

  async function persist(change: Change, next: PlanOrder[]) {
    pendingView.current = next;
    failed.current = change;
    setSave("saving");
    const outcome = await submit({
      kind: "updateBatch",
      origin,
      batchId: plan.id,
      expectedVersion: version.current,
      add: change.add,
      remove: change.remove,
    }, false, true);
    if (!outcome.ok) {
      setMembers(committed.current);
      setSave("error");
      return false;
    }
    version.current = outcome.version;
    committed.current = next;
    setMembers(next);
    failed.current = null;
    pendingView.current = null;
    setSave("saved");
    return true;
  }

  async function remove(id: string) {
    if (shown === "saving") return;
    commitToast();
    const next = members.filter((order) => order.orderNumber !== id);
    setMembers(next);
    setHeld((current) => new Set(current).add(id));
    const ok = await persist({ add: [], remove: [{ orderNumber: id, note: removalNote }] }, next);
    if (ok) setUndo({ id, until: Date.now() + undoMs });
    else release(id);
  }

  async function undoRemove() {
    if (!undo || shown === "saving") return;
    const id = undo.id;
    const order = known.get(id);
    setUndo(null);
    release(id);
    if (!order) return;
    const next = byNumber([...members, order]);
    setMembers(next);
    const ok = await persist({ add: [id], remove: [] }, next);
    if (!ok) setMembers(committed.current);
  }

  function toggle(id: string) {
    setPicks((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }

  async function addPicked() {
    if (!picks.length || shown === "saving") return;
    commitToast();
    const chosen = [...picks];
    const next = byNumber([...members, ...chosen.map((id) => known.get(id)).filter((order): order is PlanOrder => Boolean(order))]);
    setMembers(next);
    setPicker(false);
    setPicks([]);
    const ok = await persist({ add: chosen, remove: [] }, next);
    if (!ok) setPicks(chosen);
  }

  async function retry() {
    if (shown === "saving") return;
    if (uncertain) {
      setSave("saving");
      const outcome = await submit();
      if (!outcome.ok) setSave("error");
      return;
    }
    const change = failed.current;
    const next = pendingView.current;
    if (!change || !next) return;
    setMembers(next);
    const ok = await persist(change, next);
    if (ok && change.add.length === 0 && change.remove.length === 1) {
      const id = change.remove[0].orderNumber;
      setHeld((current) => new Set(current).add(id));
      setUndo({ id, until: Date.now() + undoMs });
    }
  }

  async function send() {
    if (!members.length || shown === "saving") return;
    commitToast();
    setSave("saving");
    const outcome = await submit({
      kind: "runAction",
      action: "send",
      origin,
      batchId: plan.id,
      expectedVersion: version.current,
    });
    if (!outcome.ok) setSave("error");
  }

  async function confirmCancel() {
    setCanceling(false);
    commitToast();
    setSave("saving");
    const outcome = await submit({
      kind: "deleteBatch",
      origin,
      batchId: plan.id,
      expectedVersion: version.current,
    });
    if (!outcome.ok) setSave("error");
  }

  const count = members.length;
  const pickedNote = !picker && picks.length > 0;
  const eligibleNote = t(locale, visibleEligible.length === 1 ? "eligibleOne" : "eligibleMany", { count: visibleEligible.length, store: storeName });

  return <main className={`e2e-body orders-screen plan-edit has-dock${undo ? " has-toast" : ""}`}>
    <div className="back-row">
      <BackButton href={`/board?store=${origin}&batch=${encodeURIComponent(plan.id)}`} label={plan.id} />
    </div>
    <div className="bd-head">
      <h1 className="flow-title">{plan.id}</h1>
      <span className="badge badge-planned">{t(locale, "phasePlanned")}</span>
    </div>
    <p className="meta-line">
      <span className="route">{storeName} <span className="arrow">→</span> {destinationName}</span>
      <span><b>{count}</b> {t(locale, count === 1 ? "orderWord" : "ordersWord")}</span>
    </p>
    <div className="r4-card">
      <div className="r4-cardhead">
        <h2 className="group-label">{t(locale, "inThisBatch", { count })}</h2>
        <SaveStatus locale={locale} state={shown} onRetry={() => void retry()} />
      </div>
      {members.length ? members.map((order) => (
        <div className="r4row" key={order.orderNumber}>
          <OrderLine order={order} detergentLabel={t(locale, "personalDetergent")} />
          <button type="button" className="r4-icon" aria-label={t(locale, "removeFromBatch", { id: order.orderNumber })} disabled={shown === "saving"} onClick={() => void remove(order.orderNumber)}>
            <StopIcon />
          </button>
        </div>
      )) : <p className="r4-empty">{t(locale, "noOrdersInBatch")}</p>}
    </div>
    <button type="button" className="btn btn-outline r4-add" onClick={() => { commitToast(); setPicker(true); }}>
      <PlusIcon />{t(locale, "addOrders")}
    </button>
    <p className="r4-note">
      {pickedNote && <><span className="rb-picked">{t(locale, picks.length === 1 ? "pickedOne" : "pickedMany", { count: picks.length })}</span>{" · "}</>}
      {eligibleNote}
    </p>
    <button type="button" className="r4-cancel" onClick={() => setCanceling(true)}>
      <TrashIcon />{t(locale, "ordersCancelBatch")}
    </button>
    {message && <p className="banner banner-warn" role="status">{message}</p>}
    {uncertain && <button type="button" className="btn btn-outline" disabled={busy} onClick={() => void submit()}>{t(locale, "checkPending")}</button>}
    <div className="dock-pin">
      {undo && <UndoToast locale={locale} id={undo.id} onUndo={() => void undoRemove()} />}
      <button type="button" className="btn" disabled={!count || shown === "saving"} onClick={() => void send()}>{t(locale, "ordersMarkSent")}</button>
      <p className="btn-hint">{count ? t(locale, count === 1 ? "sendHintOne" : "sendHintMany", { count, store: destinationName }) : t(locale, "sendNeedOrder")}</p>
    </div>
    {picker && <Sheet open hideTitle hideCancel className="sheet-add" title={t(locale, "addOrders")} closeLabel={t(locale, "close")} onClose={() => setPicker(false)}>
      <div className="sheet-grab rb-grab" aria-hidden="true" />
      <div className="r4-sheethead">
        <h2>{t(locale, "addOrders")}</h2>
        <button type="button" className="r4-icon" aria-label={t(locale, "closeKeepsPicks")} onClick={() => setPicker(false)}><CloseIcon /></button>
      </div>
      <p className="r4-sub">{t(locale, "ordersEligibleAt", { store: storeName })} · {visibleEligible.length}</p>
      <div className="sheet-scroll">
        <div className="r4-card">
          {visibleEligible.length ? visibleEligible.map((order) => {
            const on = picks.includes(order.orderNumber);
            return <div className={`r4row${on ? " is-sel" : ""}`} key={order.orderNumber} onClick={() => toggle(order.orderNumber)}>
              <OrderLine order={order} detergentLabel={t(locale, "personalDetergent")} />
              <button type="button" className={`r4-plus${on ? " is-on" : ""}`} aria-pressed={on} aria-label={t(locale, on ? "unpickOrder" : "pickOrder", { id: order.orderNumber })} onClick={(event) => { event.stopPropagation(); toggle(order.orderNumber); }}>
                <i>{on ? <CheckIcon /> : <PlusIcon />}</i>
              </button>
            </div>;
          }) : <p className="r4-empty">{t(locale, "noEligibleLeft", { store: storeName })}</p>}
        </div>
      </div>
      <div className="sheet-foot">
        <button type="button" className="btn" disabled={!picks.length || shown === "saving"} onClick={() => void addPicked()}>
          {picks.length ? t(locale, picks.length === 1 ? "addOneOrder" : "addManyOrders", { count: picks.length }) : t(locale, "pickOrdersToAdd")}
        </button>
      </div>
    </Sheet>}
    {canceling && <Sheet open hideCancel className="sheet-cancel" title={t(locale, "cancelBatchAsk", { batch: plan.id })} closeLabel={t(locale, "keepBatch")} onClose={() => setCanceling(false)}>
      <p>{t(locale, count === 0 ? "cancelBatchNone" : count === 1 ? "cancelBatchOne" : "cancelBatchMany", { count, store: storeName })}</p>
      <ul className="cf-list">
        <li className="cf-h"><span>{t(locale, "goingBackTo", { store: storeName })}</span><span>{count}</span></li>
        {members.map((order) => <li key={order.orderNumber}>
          <OrderNumber className="cf-num" value={order.orderNumber} />
          <span className="cf-nm"><b>{order.primary}</b></span>
        </li>)}
      </ul>
      <button type="button" className="rb-keep" onClick={() => setCanceling(false)}>{t(locale, "keepBatch")}</button>
      <button type="button" className="r4-btn-danger" onClick={() => void confirmCancel()}>{t(locale, "yesCancelBatch")}</button>
    </Sheet>}
  </main>;
}

function OrderLine({ order, detergentLabel }: { order: PlanOrder; detergentLabel: string }) {
  return <div className="r4-body">
    <div className="ord-main">
      <OrderNumber className="ord-num" value={order.orderNumber} />
      <span className="ord-who">
        {order.primary && <span className="ord-name">{order.primary}</span>}
        {order.secondary && <span className="ord-first">{order.secondary}</span>}
      </span>
    </div>
    <div className="ord-sub">
      <span className="r4-due">{order.due}</span>
      {order.detergent && <span className="badge badge-hold">{detergentLabel}</span>}
    </div>
  </div>;
}

function UndoToast({ locale, id, onUndo }: { locale: Locale; id: string; onUndo: () => void }) {
  const [before, after] = t(locale, "removedToast", { id: "\u0000" }).split("\u0000");
  return <div className="rb-toast" role="status">
    <span>{before}<b className="id"><OrderNumber value={id} /></b>{after}</span>
    <button type="button" onClick={onUndo}>{t(locale, "undo")}</button>
    <i aria-hidden="true" />
  </div>;
}

function SaveStatus({ locale, state, onRetry }: { locale: Locale; state: "saved" | "saving" | "error"; onRetry: () => void }) {
  if (state === "saving") {
    return <span className="rb-status" role="status"><span className="rb-dot" aria-hidden="true" />{t(locale, "savingChanges")}</span>;
  }
  if (state === "error") {
    return <span className="rb-status is-error" role="status">
      {t(locale, "notSaved")}
      <button type="button" className="rb-retry" onClick={onRetry}>{t(locale, "retrySave")}</button>
    </span>;
  }
  return <span className="rb-status" role="status"><CheckIcon />{t(locale, "savedChanges")}</span>;
}
