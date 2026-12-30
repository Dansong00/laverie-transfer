"use client";

import { useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type PointerEvent } from "react";
import { useRouter } from "next/navigation";
import { cancelBody, dockHint, knownBags, sendConfirm } from "../../i18n/batch-copy";
import { t, type Locale } from "../../i18n";
import { isOverdue, sortEligible } from "../../i18n/dates";
import type { StoreId } from "../../db/stores";
import { plannedRemovalNote } from "../../transfer/removal-note";
import { migrateLegacyPendingOperations, pendingBatchPrefix, pendingStorePrefix, readPendingOperation } from "../batch-pending";
import { rememberFailedEditorAction, retryFailedEditorAction, type FailedEditorAction } from "../editor-retry";
import { refreshPlanMembers, type PlanMember } from "../plan-membership";
import type { PlannedMemberResult } from "../use-batch-change";
import { BackButton } from "../ui/back-button";
import { OrderNumber } from "../ui/order-number";
import { Sheet } from "../ui/sheet";
import { useBatchChange } from "../use-batch-change";
import {
  batchEditorReducer,
  editorConfirmingCancel,
  editorConfirmingSend,
  editorSaveStatus,
  initialBatchEditorState,
} from "./batch-editor-state";

export type PlanOrder = PlanMember;

type Change = { add: string[]; remove: { orderNumber: string; note: string }[] };

const undoMs = 6000;

function picksKey(staffId: string, batchId: string) {
  return `planned-picks:${staffId}:${batchId}`;
}

function readStoredUpdate(prefix: string, batchId: string, storePrefix: string) {
  try {
    migrateLegacyPendingOperations(localStorage, storePrefix);
    const pending = readPendingOperation(localStorage, prefix);
    if (pending.status !== "ok") return null;
    const body = pending.command;
    if (body.kind !== "updateBatch" || body.batchId !== batchId) return null;
    const add = Array.isArray(body.add) ? body.add.filter((id): id is string => typeof id === "string") : [];
    const remove = Array.isArray(body.remove)
      ? body.remove.filter((item): item is { orderNumber: string } => Boolean(item) && typeof item === "object" && typeof (item as { orderNumber?: unknown }).orderNumber === "string")
      : [];
    return { key: pending.key, raw: pending.raw, add, remove };
  } catch {
    return null;
  }
}

const pickListeners = new Set<() => void>();

function writePicks(key: string, ids: string[]) {
  try {
    if (ids.length) localStorage.setItem(key, JSON.stringify(ids));
    else localStorage.removeItem(key);
  } catch { /* Picks are optional when tab storage is unavailable. */ }
  for (const listener of pickListeners) listener();
}

function subscribePicks(listener: () => void) {
  pickListeners.add(listener);
  return () => { pickListeners.delete(listener); };
}

function useSwipeClose(onClose: () => void) {
  const start = useRef<{ y: number; id: number } | null>(null);
  const reset = () => { start.current = null; };
  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    start.current = { y: event.clientY, id: event.pointerId };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerUp = (event: PointerEvent<HTMLElement>) => {
    if (!start.current || start.current.id !== event.pointerId) return;
    const distance = event.clientY - start.current.y;
    reset();
    if (distance > 56) onClose();
  };
  const onPointerCancel = (event: PointerEvent<HTMLElement>) => {
    if (start.current?.id === event.pointerId) reset();
  };
  return { onPointerDown, onPointerUp, onPointerCancel };
}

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
  const router = useRouter();
  const { busy, message, uncertain, submit } = useBatchChange(staffId, origin, locale, plan.id);
  const [members, setMembers] = useState(initialMembers);
  const [review, setReview] = useState("");
  const [picker, setPicker] = useState(false);
  const [machine, dispatch] = useReducer(batchEditorReducer, undefined, initialBatchEditorState);
  const canceling = editorConfirmingCancel(machine);
  const confirming = editorConfirmingSend(machine);
  const save = editorSaveStatus(machine);
  const [opened, setOpened] = useState<PlanOrder | null>(null);
  const [recent, setRecent] = useState<string | null>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const [held, setHeld] = useState<Set<string>>(new Set());
  const [undo, setUndo] = useState<{ id: string; until: number } | null>(null);
  const version = useRef(plan.version);
  const committed = useRef(initialMembers);
  const failed = useRef<Change | null>(null);
  const failedAction = useRef<FailedEditorAction | null>(null);
  const pendingView = useRef<PlanOrder[] | null>(null);
  const known = useMemo(() => {
    const map = new Map<string, PlanOrder>();
    for (const order of [...initialMembers, ...eligible]) map.set(order.orderNumber, order);
    return map;
  }, [initialMembers, eligible]);
  const storedPicks = picksKey(staffId, plan.id);
  const picksRaw = useSyncExternalStore(
    subscribePicks,
    () => { try { return localStorage.getItem(storedPicks) || "[]"; } catch { return "[]"; } },
    () => "[]",
  );
  const picks = useMemo(() => {
    try {
      const parsed = JSON.parse(picksRaw);
      return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string" && known.has(item)) : [];
    } catch {
      return [];
    }
  }, [picksRaw, known]);
  const conflictVersion = useRef<number | null>(null);
  const reviewKey = `batch-review:${staffId}:${plan.id}`;
  function closePicker() {
    setRecent(null);
    setPicker(false);
  }
  const swipe = useSwipeClose(closePicker);
  const orderSwipe = useSwipeClose(() => setOpened(null));
  const storePrefix = pendingStorePrefix(staffId, origin);
  const storagePrefix = pendingBatchPrefix(staffId, origin, plan.id);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      if (!active) return;
      const stored = readStoredUpdate(storagePrefix, plan.id, storePrefix);
      const id = stored && stored.add.length === 0 && stored.remove.length === 1 ? stored.remove[0].orderNumber : "";
      if (!id || initialMembers.some((order) => order.orderNumber === id) || !known.has(id)) return;
      setHeld((current) => current.has(id) ? current : new Set(current).add(id));
      setUndo((current) => current?.id === id ? current : { id, until: Date.now() + undoMs });
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [initialMembers, known, plan.id, storagePrefix, storePrefix]);

  useEffect(() => {
    if (!undo) return;
    const timer = window.setTimeout(() => {
      setRecent(null);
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

  useEffect(() => {
    if (!confirming) return;
    const timer = window.setTimeout(() => confirmButton.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [confirming]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const stored = sessionStorage.getItem(reviewKey);
        if (!stored) return;
        sessionStorage.removeItem(reviewKey);
        setReview(stored);
      } catch { /* Review copy is optional when tab storage is unavailable. */ }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [reviewKey]);

  const shown = busy || save === "saving" ? "saving" : uncertain || save === "error" ? "error" : "saved";

  function clearReview() {
    setReview("");
    try { sessionStorage.removeItem(reviewKey); } catch { /* Review copy is optional when tab storage is unavailable. */ }
  }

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

  function rememberPicks(ids: string[]) {
    writePicks(storedPicks, ids);
  }

  function thisBatchUpdate() {
    return readStoredUpdate(storagePrefix, plan.id, storePrefix);
  }

  function membershipFrom(rows: PlannedMemberResult[] | undefined, fallback: PlanOrder[]) {
    return refreshPlanMembers(rows, known, locale, fallback);
  }

  function applyMembership(base: PlanOrder[], change: { add: string[]; remove: { orderNumber: string }[] }) {
    const removed = new Set(change.remove.map((item) => item.orderNumber));
    const kept = base.filter((order) => !removed.has(order.orderNumber));
    const added = change.add
      .map((id) => known.get(id))
      .filter((order): order is PlanOrder => Boolean(order) && !kept.some((member) => member.orderNumber === order!.orderNumber));
    return byNumber([...kept, ...added]);
  }

  const visibleEligible = sortEligible(
    [...known.values()].filter((order) => !members.some((member) => member.orderNumber === order.orderNumber) && !held.has(order.orderNumber)),
    recent,
  );

  async function persist(change: Change, next: PlanOrder[]) {
    pendingView.current = next;
    failed.current = change;
    failedAction.current = null;
    dispatch({ type: "saveStarted", rowIds: [...change.add, ...change.remove.map((item) => item.orderNumber)] });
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
      if (outcome.pending) return false;
      if (typeof outcome.version === "number") conflictVersion.current = outcome.version;
      dispatch({ type: "saveFailed" });
      return false;
    }
    version.current = outcome.version;
    conflictVersion.current = null;
    const resolved = membershipFrom(outcome.members, next);
    committed.current = resolved;
    setMembers(resolved);
    failed.current = null;
    failedAction.current = null;
    pendingView.current = null;
    dispatch({ type: "saveSucceeded", rowIds: resolved.map((order) => order.orderNumber) });
    return resolved;
  }

  async function remove(id: string) {
    if (shown === "saving") return;
    commitToast();
    const next = members.filter((order) => order.orderNumber !== id);
    setMembers(next);
    setHeld((current) => new Set(current).add(id));
    const resolved = await persist({ add: [], remove: [{ orderNumber: id, note: plannedRemovalNote }] }, next);
    if (resolved) setUndo({ id, until: Date.now() + undoMs });
    else release(id);
  }

  function discardStoredRemoval(id: string) {
    const stored = thisBatchUpdate();
    if (!stored || stored.add.length || !stored.remove.some((item) => item.orderNumber === id)) return null;
    localStorage.removeItem(stored.key);
    return { key: stored.key, body: stored.raw };
  }

  async function undoRemove() {
    if (!undo || shown === "saving") return;
    const id = undo.id;
    const order = known.get(id);
    if (!order) return;
    const parked = discardStoredRemoval(id);
    const next = byNumber([...members, order]);
    setMembers(next);
    const resolved = await persist({ add: [id], remove: [] }, next);
    if (!resolved) {
      if (parked?.body) localStorage.setItem(parked.key, parked.body);
      setMembers(committed.current);
      return;
    }
    release(id);
    setUndo(null);
    setRecent(null);
  }

  function toggle(id: string) {
    const next = picks.includes(id) ? picks.filter((item) => item !== id) : [...picks, id];
    rememberPicks(next);
  }

  async function addPicked() {
    const chosen = picks.filter((id) => !members.some((order) => order.orderNumber === id));
    if (!chosen.length || shown === "saving") return;
    commitToast();
    const next = byNumber([...members, ...chosen.map((id) => known.get(id)).filter((order): order is PlanOrder => Boolean(order))]);
    setMembers(next);
    closePicker();
    rememberPicks([]);
    const resolved = await persist({ add: chosen, remove: [] }, next);
    if (!resolved) rememberPicks(chosen);
  }

  function finishMembership(change: { add: string[]; remove: { orderNumber: string }[] }, next: PlanOrder[]) {
    committed.current = next;
    setMembers(next);
    if (change.add.length) rememberPicks(picks.filter((id) => !change.add.includes(id)));
    if (change.add.length === 0 && change.remove.length === 1) {
      const id = change.remove[0].orderNumber;
      if (!next.some((order) => order.orderNumber === id)) {
        setHeld((current) => new Set(current).add(id));
        setUndo({ id, until: Date.now() + undoMs });
      }
    }
    dispatch({ type: "saveSucceeded", rowIds: next.map((order) => order.orderNumber) });
  }

  async function retry() {
    if (shown === "saving") return;
    if (uncertain) {
      const stored = thisBatchUpdate();
      dispatch({ type: "saveStarted", rowIds: [] });
      const outcome = await submit(undefined, false, Boolean(stored));
      if (!outcome.ok) {
        if (!outcome.pending) dispatch({ type: "saveFailed" });
        return;
      }
      version.current = outcome.version;
      const list = outcome.replayed
        ? membershipFrom(outcome.members, committed.current)
        : membershipFrom(outcome.members, stored ? applyMembership(committed.current, stored) : committed.current);
      if (stored && !outcome.replayed) finishMembership(stored, list);
      else {
        committed.current = list;
        setMembers(list);
        dispatch({ type: "saveSucceeded", rowIds: list.map((order) => order.orderNumber) });
      }
      return;
    }
    if (failedAction.current) {
      dispatch({ type: "saveStarted", rowIds: [] });
      const outcome = await retryFailedEditorAction({
        uncertain: false,
        failed: failedAction.current,
        conflictVersion: conflictVersion.current,
        submit,
      });
      if (!outcome.ok) {
        if ("pending" in outcome && outcome.pending) return;
        const remembered = rememberFailedEditorAction({
          ...failedAction.current,
          outcome,
        });
        if (remembered.needsReview) {
          await refreshAfterConflict(remembered.version, "members" in outcome ? outcome.members : undefined);
          return;
        }
        failedAction.current = remembered.failed;
        dispatch({ type: "saveFailed" });
      }
      return;
    }
    const change = failed.current;
    const next = pendingView.current;
    if (!change || !next) return;
    if (conflictVersion.current) version.current = conflictVersion.current;
    setMembers(next);
    const resolved = await persist(change, next);
    if (resolved) finishMembership(change, resolved);
  }

  async function refreshAfterConflict(nextVersion: number | undefined, rows: PlannedMemberResult[] | undefined) {
    failedAction.current = null;
    conflictVersion.current = null;
    if (typeof nextVersion === "number") version.current = nextVersion;
    if (rows) {
      const resolved = membershipFrom(rows, committed.current);
      committed.current = resolved;
      setMembers(resolved);
    }
    const text = t(locale, "batchChangedReview");
    setReview(text);
    try { sessionStorage.setItem(reviewKey, text); } catch { /* Review copy is optional when tab storage is unavailable. */ }
    dispatch({ type: "conflict", version: nextVersion });
    dispatch({ type: "conflictSettled" });
    router.refresh();
  }

  async function finishSendOrCancel(
    kind: "send" | "cancel",
    outcome: Awaited<ReturnType<typeof submit>>,
  ) {
    if (outcome.ok) return;
    if (outcome.pending) {
      dispatch({ type: "saveFailed" });
      return;
    }
    const remembered = rememberFailedEditorAction({
      kind,
      origin,
      batchId: plan.id,
      expectedVersion: version.current,
      outcome,
    });
    if (remembered.needsReview) {
      await refreshAfterConflict(remembered.version, outcome.members);
      return;
    }
    failedAction.current = remembered.failed;
    dispatch({ type: "saveFailed" });
  }

  async function send() {
    if (!members.length || shown === "saving") return;
    dispatch({ type: "sendStarted" });
    commitToast();
    failed.current = null;
    pendingView.current = null;
    failedAction.current = null;
    conflictVersion.current = null;
    clearReview();
    const outcome = await submit({
      kind: "runAction",
      action: "send",
      origin,
      batchId: plan.id,
      expectedVersion: version.current,
    });
    await finishSendOrCancel("send", outcome);
  }

  async function confirmCancel() {
    if (shown === "saving") return;
    dispatch({ type: "cancelStarted" });
    commitToast();
    failed.current = null;
    pendingView.current = null;
    failedAction.current = null;
    conflictVersion.current = null;
    clearReview();
    const outcome = await submit({
      kind: "deleteBatch",
      origin,
      batchId: plan.id,
      expectedVersion: version.current,
    });
    await finishSendOrCancel("cancel", outcome);
  }

  const count = members.length;
  const bags = knownBags(members.map((order) => order.bags));
  const openPicks = picks.filter((id) => !members.some((order) => order.orderNumber === id));
  const pickedNote = !picker && openPicks.length > 0;
  const saving = shown === "saving";
  const eligibleNote = t(locale, visibleEligible.length === 1 ? "eligibleOne" : "eligibleMany", { count: visibleEligible.length, store: storeName });
  const confirmCopy = sendConfirm(locale, plan.id, count, bags, destinationName);

  return <main className={`e2e-body orders-screen plan-edit has-dock${undo ? " has-toast" : ""}`}>
    <div className="back-row">
      <BackButton href={`/board?store=${origin}`} label={t(locale, "batchStoreBoard", { store: storeName })}
        ariaLabel={t(locale, "boardBackToStore", { store: storeName })} />
    </div>
    <div className="bd-head">
      <h1 className="flow-title">{plan.id}</h1>
      <span className="badge badge-planned">{t(locale, "phasePlanned")}</span>
    </div>
    <p className="meta-line">
      <span className="route">{storeName} <span className="arrow">→</span> {destinationName}</span>
      <span><b>{count}</b> {t(locale, count === 1 ? "orderWord" : "ordersWord")}</span>
      {bags !== null && <span><b>{bags}</b> {t(locale, bags === 1 ? "bagWord" : "bagsWord")}</span>}
    </p>
    <div className="r4-card">
      <div className="r4-cardhead">
        <h2 className="group-label">{t(locale, "inThisBatch", { count })}</h2>
        <SaveStatus locale={locale} state={shown} onRetry={() => void retry()} />
      </div>
      {members.length ? members.map((order) => (
        <div className="r4row r5-row" key={order.orderNumber}>
          <button type="button" className="r5-rowhit" aria-label={t(locale, "openOrder", { id: order.orderNumber, name: order.primary || order.orderNumber })} onClick={() => setOpened(order)} />
          <OrderLine locale={locale} order={order} detergentLabel={t(locale, "personalDetergent")} />
          <button type="button" className="r4-icon r5-rm" aria-label={t(locale, "removeFromBatch", { id: order.orderNumber })} disabled={saving} onClick={() => void remove(order.orderNumber)}>
            <StopIcon />
          </button>
        </div>
      )) : <p className="r4-empty">{t(locale, "noOrdersInBatch")}</p>}
    </div>
    <button type="button" className="btn btn-outline r4-add" disabled={saving} onClick={() => { setRecent(undo?.id ?? null); commitToast(); setPicker(true); }}>
      <PlusIcon />{t(locale, "addOrders")}
    </button>
    <p className="r4-note">
      {pickedNote && <><span className="rb-picked">{t(locale, openPicks.length === 1 ? "pickedOne" : "pickedMany", { count: openPicks.length })}</span>{" · "}</>}
      {eligibleNote}
    </p>
    <button type="button" className="r4-cancel" disabled={saving} onClick={() => dispatch({ type: "askCancel" })}>
      <TrashIcon />{t(locale, "ordersCancelBatch")}
    </button>
    {review && <p className="banner banner-warn" role="status">{review}</p>}
    {message && <p className="banner banner-warn" role="status">{message}</p>}
    {uncertain && <button type="button" className="btn btn-outline" disabled={busy} onClick={() => void retry()}>{t(locale, "checkPending")}</button>}
    <div className="dock-pin">
      {undo && <UndoToast locale={locale} id={undo.id} disabled={saving} onUndo={() => void undoRemove()} />}
      <button type="button" className="btn" disabled={!count || saving} onClick={() => { commitToast(); dispatch({ type: "askSend" }); }}>{t(locale, "ordersMarkSent")}</button>
      <p className="btn-hint">{dockHint(locale, count, bags, destinationName)}</p>
    </div>
    {picker && <Sheet open hideTitle hideCancel className="sheet-add" title={t(locale, "addOrders")} closeLabel={t(locale, "close")} onClose={closePicker}>
      <div className="sheet-grab rb-grab" aria-hidden="true" {...swipe} />
      <div className="r4-sheethead">
        <h2>{t(locale, "addOrders")}</h2>
        <button type="button" className="r4-icon" aria-label={t(locale, "closeKeepsPicks")} onClick={closePicker}><CloseIcon /></button>
      </div>
      <p className="r4-sub">{t(locale, "ordersEligibleAt", { store: storeName })} · {visibleEligible.length}</p>
      <div className="sheet-scroll">
        <div className="r4-card">
          {visibleEligible.length ? visibleEligible.map((order) => {
            const on = picks.includes(order.orderNumber);
            return <div className={`r4row${on ? " is-sel" : ""}`} key={order.orderNumber} onClick={() => toggle(order.orderNumber)}>
              <OrderLine locale={locale} order={order} detergentLabel={t(locale, "personalDetergent")} />
              <button type="button" className={`r4-plus${on ? " is-on" : ""}`} aria-pressed={on} aria-label={t(locale, on ? "unpickOrder" : "pickOrder", { id: order.orderNumber })} onClick={(event) => { event.stopPropagation(); toggle(order.orderNumber); }}>
                <i>{on ? <CheckIcon /> : <PlusIcon />}</i>
              </button>
            </div>;
          }) : <p className="r4-empty">{t(locale, "noEligibleLeft", { store: storeName })}</p>}
        </div>
      </div>
      <div className="sheet-foot">
        <button type="button" className="btn" disabled={!openPicks.length || saving} onClick={() => void addPicked()}>
          {openPicks.length ? t(locale, openPicks.length === 1 ? "addOneOrder" : "addManyOrders", { count: openPicks.length }) : t(locale, "pickOrdersToAdd")}
        </button>
      </div>
    </Sheet>}
    {canceling && <Sheet open hideCancel className="sheet-cancel" title={t(locale, "cancelBatchAsk", { batch: plan.id })} closeLabel={t(locale, "keepBatch")} onClose={() => dispatch({ type: "dismissConfirm" })}>
      <p>{cancelBody(locale, count, bags, storeName)}</p>
      <ul className="cf-list">
        <li className="cf-h"><span>{t(locale, "goingBackTo", { store: storeName })}</span><span>{count}</span></li>
        {members.map((order) => <li key={order.orderNumber}>
          <OrderNumber className="cf-num" value={order.orderNumber} />
          <span className="cf-nm"><b>{order.primary}</b></span>
        </li>)}
      </ul>
      <button type="button" className="rb-keep" onClick={() => dispatch({ type: "dismissConfirm" })}>{t(locale, "keepBatch")}</button>
      <button type="button" className="r4-btn-danger" disabled={saving} onClick={() => void confirmCancel()}>{t(locale, "yesCancelBatch")}</button>
    </Sheet>}
    {confirming && <Sheet open hideCancel className="sheet-cancel r5-confirm" title={confirmCopy.title} closeLabel={t(locale, "notYet")} onClose={() => dispatch({ type: "dismissConfirm" })}>
      <p>{confirmCopy.body}</p>
      <button ref={confirmButton} type="button" className="btn" disabled={saving} onClick={() => void send()}>{t(locale, "ordersMarkSent")}</button>
      <button type="button" className="rb-keep" onClick={() => dispatch({ type: "dismissConfirm" })}>{t(locale, "notYet")}</button>
    </Sheet>}
    {opened && <OrderStub locale={locale} order={opened} batch={plan.id} onClose={() => setOpened(null)} swipe={orderSwipe} />}
  </main>;
}

function OrderLine({ locale, order, detergentLabel }: { locale: Locale; order: PlanOrder; detergentLabel: string }) {
  return <div className="r4-body">
    <div className="ord-main">
      <OrderNumber className="ord-num" value={order.orderNumber} />
      <span className="ord-who">
        {order.primary && <span className="ord-name">{order.primary}</span>}
        {order.secondary && <span className="ord-first">{order.secondary}</span>}
      </span>
    </div>
    <div className="ord-sub">
      {order.bags !== null && <span className="r5-bags"><b>{order.bags}</b> {t(locale, order.bags === 1 ? "bagWord" : "bagsWord")}</span>}
      <span className={`r4-due${isOverdue(order.dueAt) ? " is-over" : ""}`}>{order.due}</span>
      {order.detergent && <span className="badge badge-hold">{detergentLabel}</span>}
    </div>
  </div>;
}

function OrderStub({ locale, order, batch, onClose, swipe }: {
  locale: Locale;
  order: PlanOrder;
  batch: string;
  onClose: () => void;
  swipe: ReturnType<typeof useSwipeClose>;
}) {
  const name = [order.primary, order.secondary].filter(Boolean).join(", ");
  return <Sheet open hideTitle hideCancel className="sheet-order r5-order" title={order.orderNumber} closeLabel={t(locale, "close")} onClose={onClose}>
    <div className="sheet-grab rb-grab" aria-hidden="true" {...swipe} />
    <div className="r5-ohead">
      <span className="r5-oin">{t(locale, "orderInBatch", { batch })}</span>
      <button type="button" className="r4-icon" aria-label={t(locale, "close")} onClick={onClose}><CloseIcon /></button>
    </div>
    <div className="r4-card r5-ocard">
      <div className="r5-otop">
        <h2 className="ord-num">{order.orderNumber}</h2>
        {name && <span className="ord-name">{name}</span>}
      </div>
      {order.bags !== null && <div className="r5-orow"><span className="k">{t(locale, "orderBags")}</span><span>{order.bags}</span></div>}
      <div className="r5-orow"><span className="k">{t(locale, "orderDue")}</span><span className={`r4-due${isOverdue(order.dueAt) ? " is-over" : ""}`}>{order.due}</span></div>
      <div className="r5-orow"><span className="k">{t(locale, "orderStatus")}</span><span>{t(locale, "phasePlanned")}</span></div>
    </div>
  </Sheet>;
}

function UndoToast({ locale, id, disabled, onUndo }: { locale: Locale; id: string; disabled: boolean; onUndo: () => void }) {
  const [before, after] = t(locale, "removedToast", { id: "\u0000" }).split("\u0000");
  return <div className="rb-toast" role="status">
    <span>{before}<b className="id"><OrderNumber value={id} /></b>{after}</span>
    <button type="button" disabled={disabled} onClick={onUndo}>{t(locale, "undo")}</button>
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
