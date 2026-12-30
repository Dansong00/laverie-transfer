"use client";

import { startTransition, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { dueLabel, formatLocalDate, isOverdue, parseDueInstant } from "../../i18n/dates";
import { t, type Locale } from "../../i18n";
import { phaseLabel } from "../../i18n/transfer";
import { displayCustomerName } from "../../cents/customer-display";
import { stores, type StoreId } from "../../db/stores";
import { staffLabel } from "../../staff/label";
import type { BatchChange } from "../../transfer/commands";
import { commandOrderNumbers, historyByOrderNumber, type BoardSnapshot } from "../../transfer/board-snapshot";
import { HistoryTimeline, OrderHistory, latestEvent } from "../ui/history-timeline";
import { OrderSheet } from "../ui/order-sheet";
import { BackButton } from "../ui/back-button";
import { Toast } from "../ui/toast";
import { BatchJourney } from "./batch-journey";
import { TravelCorrection, StoreButton, useBoardChanges, BoardChangesOverride } from "./store-actions";
import {
  batchDetailReducer,
  initialBatchDetailState,
  reviewTint,
  SHOW_BOARD_SAVED_TOAST,
} from "./batch-detail-state";
import { loadBoardBatch } from "./actions";
import type { BatchSubmitResult } from "../use-batch-change";

function asStore(value: string): StoreId {
  return value === "east_village" ? "east_village" : "soho";
}

export function BatchDetail({
  locale,
  store,
  admin,
  initial,
}: {
  locale: Locale;
  store: StoreId;
  admin: boolean;
  initial: BoardSnapshot;
}) {
  const parent = useBoardChanges();
  const router = useRouter();
  const [state, dispatch] = useReducer(batchDetailReducer, initial, initialBatchDetailState);
  const [handoffOpen, setHandoffOpen] = useState(false);
  const [orderHistoryOpen, setOrderHistoryOpen] = useState<Record<string, boolean>>({});
  const stateRef = useRef(state);
  const seqRef = useRef(0);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    dispatch({ type: "hydrate", snapshot: initial });
  }, [initial]);

  useEffect(() => {
    if (!state.tinted.length) return;
    const timer = window.setTimeout(() => dispatch({ type: "clearTint" }), 1000);
    return () => window.clearTimeout(timer);
  }, [state.tinted]);

  async function finish(command: BatchChange, seq: number, orderNumbers: string[], outcome: BatchSubmitResult) {
    if (outcome.ok && outcome.snapshot) {
      dispatch({
        type: "saveSucceeded",
        seq,
        snapshot: outcome.snapshot,
        replayed: outcome.replayed,
        orderNumbers,
      });
      return outcome;
    }
    if (!outcome.ok && outcome.code === "BATCH_VERSION_CONFLICT") {
      parent.setMessage("");
      dispatch({ type: "saveConflict", seq, orderNumbers });
      return outcome;
    }
    if (!outcome.ok && !outcome.pending) {
      dispatch({
        type: "saveFailed",
        seq,
        orderNumbers,
        operationId: outcome.operationId ?? null,
        command,
      });
    }
    return outcome;
  }

  async function runCommand(command: BatchChange) {
    const orderNumbers = commandOrderNumbers(command);
    const targets = orderNumbers.length
      ? orderNumbers
      : stateRef.current.snapshot.orders.filter((order) => order.active).map((order) => order.orderNumber);
    const seq = ++seqRef.current;
    dispatch({ type: "saveStarted", seq, command, orderNumbers: targets });
    const outcome = await parent.submit(command, false, true, { parallel: true });
    if (outcome.ok && outcome.snapshot?.section === "planned") {
      router.replace(store === asStore(outcome.snapshot.origin)
        ? `/orders?store=${store}&batch=${encodeURIComponent(outcome.snapshot.id)}`
        : `/board?store=${store}`);
    }
    return finish(command, seq, targets, outcome);
  }

  async function retryRow(orderNumber: string) {
    const row = stateRef.current.rows[orderNumber];
    if (!row?.command) return;
    const seq = ++seqRef.current;
    const named = commandOrderNumbers(row.command);
    const orderNumbers = named.length
      ? named
      : stateRef.current.snapshot.orders.filter((order) => order.active).map((order) => order.orderNumber);
    dispatch({ type: "saveStarted", seq, command: row.command, orderNumbers });
    const outcome = row.operationId
      ? await parent.submit(row.command, false, true, { parallel: true, operationId: row.operationId })
      : await parent.submit(undefined, false, true, { parallel: true });
    await finish(row.command, seq, orderNumbers, outcome);
  }

  async function recoverPending() {
    const outcome = await parent.submit(undefined, false, true, { parallel: true });
    if (outcome.ok && outcome.snapshot) {
      dispatch({
        type: "reviewed",
        snapshot: outcome.snapshot,
        tinted: reviewTint(stateRef.current.confirmed, outcome.snapshot),
      });
    }
    return outcome;
  }

  async function reviewConflict() {
    const latest = await loadBoardBatch(state.snapshot.id);
    if (!latest) {
      startTransition(() => router.refresh());
      return;
    }
    parent.setMessage("");
    dispatch({ type: "reviewed", snapshot: latest, tinted: reviewTint(stateRef.current.confirmed, latest) });
  }

  const value = {
    ...parent,
    dockLocked: state.dockLocked || Object.values(state.rows).some((row) => row.status === "saving"),
    detail: state,
    runCommand,
    retryRow,
    reviewConflict,
    recoverPending,
  };

  const snapshot = state.snapshot;
  const origin = asStore(snapshot.origin);
  const destination = asStore(snapshot.destination);
  const atDestination = destination === store && !snapshot.cancelledAt;
  const command = { kind: "runAction" as const, origin, store, batchId: snapshot.id, expectedVersion: snapshot.version };
  const waiting = snapshot.orders
    .filter((order) => order.active && order.phase === "received")
    .map((order) => ({ storeId: origin, orderNumber: order.orderNumber }));
  const processing = snapshot.orders
    .filter((order) => order.active && order.phase === "processing")
    .map((order) => ({ storeId: origin, orderNumber: order.orderNumber }));
  const correction = { origin, batchId: snapshot.id, expectedVersion: snapshot.version };
  const travel = snapshot.travel;
  const canCorrectTravel =
    admin &&
    !snapshot.cancelledAt &&
    (travel === "sent" || travel === "received") &&
    snapshot.orders.every((order) => order.active && order.phase === travel);
  const section = snapshot.section;
  const canCheck = atDestination && !!section && section !== "returning" && section !== "recently_returned";
  const destinationName = stores[destination];
  const chipPhase = snapshot.displayPhase ?? section;
  const listed = snapshot.orders.map((order) => ({
    number: order.orderNumber,
    name: displayCustomerName({
      firstName: order.customerFirstName,
      lastName: order.customerLastName,
      lastInitial: order.customerLastInitial,
    }).primary,
    phase: order.phase,
  }));
  let dock: { node: ReactNode } | null = null;
  if (atDestination && section === "arriving") {
    dock = { node: <StoreButton className="dock-btn" label={t(locale, "boardMarkBatchReceived")} prompt={t(locale, "boardReceiveAll", { count: snapshot.total, batch: snapshot.id, store: stores[store] })} orders={listed} command={{ ...command, action: "receive" }} /> };
  } else if (atDestination && processing.length > 0) {
    dock = { node: <StoreButton className="dock-btn" label={t(locale, "boardMarkRemainingReady", { count: processing.length })} command={{ ...command, action: "markReady", orderKeys: processing }} /> };
  } else if (atDestination && waiting.length > 1) {
    dock = { node: <StoreButton className="dock-btn" label={t(locale, "boardStartProcessingMany", { count: waiting.length })} command={{ ...command, action: "startProcessing", orderKeys: waiting }} /> };
  } else if (atDestination && section === "ready_for_return" && !snapshot.contentsChanged) {
    dock = { node: <StoreButton className="dock-btn" label={t(locale, "boardSendReturn")} command={{ ...command, action: "sendReturn" }} /> };
  } else if (store === origin && section === "returning") {
    dock = { node: <StoreButton className="dock-btn" label={t(locale, "boardAcknowledgeReturn")} command={{ ...command, action: "acknowledgeReturn" }} /> };
  }
  const hint = atDestination && snapshot.total > 0 && (section === "received" || section === "processing")
    ? t(locale, "boardSendReturnHint", { total: snapshot.total }) : "";
  const firstReady = snapshot.orders.find((order) => order.phase === "ready_for_return")?.orderNumber;
  const history = snapshot.history;
  const historyByOrder = useMemo(() => historyByOrderNumber(history), [history]);

  return <BoardChangesOverride value={value}>
    {!state.conflict && (parent.message || parent.uncertain) && <div className="banner banner-warn" role="alert">
      <p>{parent.message}</p>
      {parent.uncertain
        ? <button className="btn btn-outline" disabled={parent.busy} onClick={() => void recoverPending()}>{t(locale, "checkPending")}</button>
        : <button className="btn btn-outline" onClick={() => startTransition(() => router.refresh())}>{t(locale, "refreshBatch")}</button>}
    </div>}
    <div className="store-band" />
    <div className={`e2e-body${dock || hint ? " has-dock" : ""}`}>
      {state.conflict && <div className="conflict-banner" role="alert">
        <p>{t(locale, "boardSomeoneElseChanged")}</p>
        <button type="button" className="conflict-review" onClick={() => void reviewConflict()}>{t(locale, "boardReviewConflict")}</button>
      </div>}
      <div className="back-row"><BackButton href={"/board?store=" + store}
        label={t(locale, "batchStoreBoard", { store: stores[store] })}
        ariaLabel={t(locale, "boardBackToStore", { store: stores[store] })} /></div>
      <div className="bd-head">
        <h1 className="flow-title">{snapshot.id}</h1>
        {chipPhase && <span className={`badge badge-${chipPhase === "ready_for_return" ? "ready" : String(chipPhase).replaceAll("_", "-")}`}>{phaseLabel(locale, chipPhase)}</span>}
        {!chipPhase && <span className="badge">{t(locale, snapshot.cancelledAt ? "boardCancelled" : "boardNoRemaining")}</span>}
      </div>
      <p className="meta-line">
        <span className="route">{stores[origin]} <span className="arrow">→</span> {destinationName}</span>
        <span>{t(locale, snapshot.total === 1 ? "boardOneOrder" : "boardManyOrders", { count: snapshot.total })}</span>
      </p>
      <BatchJourney trip={snapshot} locale={locale} />
      {section && travel !== "sent" && <p className="lock-line">
        <span className="lock-lbl"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 018 0v3" /></svg>{t(locale, "batchLocked")}</span>
        <span className="lock-why">{t(locale, "batchLockedShort")}</span>
      </p>}
      {snapshot.contentsChanged && <div className="banner banner-warn" role="alert">{t(locale, "contentsChanged")}</div>}
      <div className="card ords">
        <h2 className="group-label">{t(locale, "boardOrders")}</h2>
        {snapshot.orders.length && !snapshot.cancelledAt ? snapshot.orders.map((order) => {
          const phase = order.phase;
          const editable = atDestination && order.active;
          const orderKey = { storeId: origin, orderNumber: order.orderNumber };
          const action = phase === "received" ? "startProcessing" : "markReady";
          const orderHistory = historyByOrder.get(order.orderNumber) ?? [];
          const newest = [...orderHistory].reverse().find(entry => entry.handoff.action !== "correctSentMembership");
          const event = newest ? latestEvent(locale, newest, origin, snapshot.destination) : null;
          const row = state.rows[order.orderNumber];
          return <OrderSheet key={order.membershipId} locale={locale} number={order.orderNumber}
            name={displayCustomerName({ firstName: order.customerFirstName, lastName: order.customerLastName, lastInitial: order.customerLastInitial })}
            origin={stores[origin]} destination={destinationName} batch={snapshot.id} phase={phase}
            detergent={order.isPersonalDetergent === true}
            due={phase === "sent" ? dueLabel(locale, parseDueInstant(order.dueAt)) : undefined}
            overdue={phase === "sent" && isOverdue(order.dueAt)}
            showReturnHint={order.orderNumber === firstReady}
            ready={snapshot.ready} total={snapshot.total}
            latest={event ? { who: event.who, verb: event.verb, store: event.store } : undefined} latestTime={event?.time}
            saveStatus={row?.status ?? "idle"}
            tinted={state.tinted.includes(order.orderNumber)}
            historyOpen={Boolean(orderHistoryOpen[order.orderNumber])}
            onHistoryToggle={open => setOrderHistoryOpen(current => ({ ...current, [order.orderNumber]: open }))}
            onRetry={() => void retryRow(order.orderNumber)}
            advance={editable && (phase === "received" || phase === "processing") ? { ...command, action, orderKeys: [orderKey] } : undefined}
            back={editable && (phase === "processing" || phase === "ready_for_return") ? { ...correction, kind: "stepBackOrder", store, orderKey } : undefined}>
            <OrderHistory locale={locale} phase={phase} origin={origin} destination={snapshot.destination}
              entries={orderHistory} open={Boolean(orderHistoryOpen[order.orderNumber])}
              onToggle={open => setOrderHistoryOpen(current => ({ ...current, [order.orderNumber]: open }))} />
          </OrderSheet>;
        }) : <p className="empty-group">{t(locale, "boardNoRemainingSentence")}</p>}
      </div>
      {(canCheck || canCorrectTravel || (atDestination && waiting.length > 1 && processing.length > 0)) && <div className="btn-row secondary-actions">
        {atDestination && waiting.length > 1 && processing.length > 0 && <StoreButton outline label={t(locale, "boardStartProcessingMany", { count: waiting.length })} command={{ ...command, action: "startProcessing", orderKeys: waiting }} />}
        {canCheck && <Link className="btn btn-outline" href={`/orders?store=${store}&contents=${encodeURIComponent(snapshot.id)}`}>{t(locale, "boardCheckSent")}</Link>}
        {canCorrectTravel && <TravelCorrection key={snapshot.version} command={{ ...correction, kind: "correctTravelPhase" }}
          label={t(locale, travel === "sent" ? "boardBackToPlanned" : "boardBackToSent")} />}
      </div>}
      <HistoryTimeline locale={locale} origin={origin} destination={snapshot.destination} entries={history}
        currentPhases={section ? snapshot.orders.length ? snapshot.orders.map(item => item.phase) : [travel ?? "planned"] : []}
        open={handoffOpen} onToggle={setHandoffOpen} />
      {snapshot.emptyCorrections.length > 0 && <section>
        <h2 className="group-label">{t(locale, "emptyCorrections")}</h2>
        {snapshot.emptyCorrections.map(c => <div className="correction-callout" key={c.operationId}>
          <strong>{phaseLabel(locale, c.fromPhase)} → {phaseLabel(locale, c.toPhase)}</strong> · {c.reason}
          <small>{staffLabel(c.staffName)} · {formatLocalDate(locale, new Date(c.at))}</small>
          <small className="op-id">{t(locale, "operationIdLabel", { id: c.operationId })}</small>
        </div>)}
      </section>}
      {(dock || hint) && <div className="dock-pin">
        {dock?.node}
        {hint && <p className="btn-hint">{hint}</p>}
      </div>}
    </div>
    {SHOW_BOARD_SAVED_TOAST && state.toast && parent.message === "" && !parent.uncertain
      ? <Toast message={state.toast === "again" ? t(locale, "alreadySaved") : t(locale, "saved")} />
      : null}
  </BoardChangesOverride>;
}
