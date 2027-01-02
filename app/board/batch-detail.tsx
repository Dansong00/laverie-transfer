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
import { BatchJourney } from "./batch-journey";
import { TravelCorrection, StoreButton, useBoardChanges, BoardChangesOverride } from "./store-actions";
import {
  batchDetailReducer,
  initialBatchDetailState,
  reviewTint,
  withExpectedVersion,
  withSavingOptimism,
} from "./batch-detail-state";
import { classifySaveFailure, rowRejectionReason } from "./save-failure";
import { loadBoardBatch } from "./actions";
import type { BatchSubmitResult } from "../use-batch-change";
import { openPendingStorage, pendingBatchPrefix, recoverPendingOperations } from "../batch-pending";
import { clearBatchPendingOperations, pendingExpectedVersion } from "../batch-command-recovery";

function asStore(value: string): StoreId {
  return value === "east_village" ? "east_village" : "soho";
}

type QueuedSave = {
  seq: number;
  command: BatchChange;
  operationId: string;
  orderNumbers: string[];
  retry: boolean;
};

function asBatchChange(command: unknown): BatchChange | null {
  if (!command || typeof command !== "object" || Array.isArray(command)) return null;
  if (!("kind" in command) || typeof command.kind !== "string") return null;
  return command as BatchChange;
}

function browserPendingStorage() {
  return openPendingStorage(() => window.localStorage);
}

export function BatchDetail({
  locale,
  store,
  admin,
  staffId,
  initial,
}: {
  locale: Locale;
  store: StoreId;
  admin: boolean;
  staffId: string;
  initial: BoardSnapshot;
}) {
  const parent = useBoardChanges();
  const router = useRouter();
  const [state, dispatch] = useReducer(batchDetailReducer, initial, initialBatchDetailState);
  const [handoffOpen, setHandoffOpen] = useState(false);
  const [orderHistoryOpen, setOrderHistoryOpen] = useState<Record<string, boolean>>({});
  const stateRef = useRef(state);
  const seqRef = useRef(0);
  const queueRef = useRef<QueuedSave[]>([]);
  const drainingRef = useRef(false);
  const haltRef = useRef(false);
  const mountedRef = useRef(true);
  const confirmedVersionRef = useRef(initial.version);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      queueRef.current = [];
    };
  }, []);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    dispatch({ type: "hydrate", snapshot: initial });
    if (initial.version >= confirmedVersionRef.current) confirmedVersionRef.current = initial.version;
  }, [initial]);

  useEffect(() => {
    if (!state.tinted.length) return;
    const timer = window.setTimeout(() => dispatch({ type: "clearTint" }), 1000);
    return () => window.clearTimeout(timer);
  }, [state.tinted]);

  function queuedOrderNumbers() {
    return queueRef.current.flatMap((item) => item.orderNumbers);
  }

  function rollbackUnsent() {
    const orderNumbers = queuedOrderNumbers();
    queueRef.current = [];
    if (orderNumbers.length) dispatch({ type: "rollbackQueued", orderNumbers });
  }

  async function applyOutcome(item: QueuedSave, outcome: BatchSubmitResult) {
    if (outcome.ok && outcome.snapshot) {
      confirmedVersionRef.current = outcome.snapshot.version;
      dispatch({
        type: "saveSucceeded",
        seq: item.seq,
        snapshot: outcome.snapshot,
        replayed: outcome.replayed,
        orderNumbers: item.orderNumbers,
      });
      if (outcome.snapshot.section === "planned") {
        router.replace(store === asStore(outcome.snapshot.origin)
          ? `/orders?store=${store}&batch=${encodeURIComponent(outcome.snapshot.id)}`
          : `/board?store=${store}`);
      }
      return "ok" as const;
    }
    const kind = classifySaveFailure(outcome);
    if (kind === "conflict") {
      parent.setMessage("");
      rollbackUnsent();
      const snapshot = !outcome.ok ? outcome.snapshot : undefined;
      if (snapshot) confirmedVersionRef.current = snapshot.version;
      dispatch({ type: "saveConflict", seq: item.seq, orderNumbers: item.orderNumbers, snapshot });
      haltRef.current = true;
      return kind;
    }
    if (kind === "cancelled") {
      parent.setMessage("");
      rollbackUnsent();
      dispatch({ type: "saveCancelled" });
      haltRef.current = true;
      return kind;
    }
    if (kind === "auth") {
      parent.setMessage("");
      parent.setUncertain(false);
      rollbackUnsent();
      dispatch({ type: "saveSignedOut", seq: item.seq, orderNumbers: item.orderNumbers });
      haltRef.current = true;
      return kind;
    }
    if (kind === "rejected" && !outcome.ok) {
      parent.setMessage("");
      parent.setUncertain(false);
      const latest = outcome.snapshot ?? (await loadBoardBatch(stateRef.current.snapshot.id)) ?? stateRef.current.confirmed;
      confirmedVersionRef.current = latest.version;
      const reasons = Object.fromEntries(
        item.orderNumbers.map((orderNumber) => [
          orderNumber,
          rowRejectionReason(locale, outcome.code, latest, orderNumber, stores[asStore(latest.destination)]),
        ]),
      );
      dispatch({
        type: "saveRejected",
        seq: item.seq,
        orderNumbers: item.orderNumbers,
        reasons,
        snapshot: latest,
      });
      return kind;
    }
    parent.setUncertain(false);
    rollbackUnsent();
    dispatch({
      type: "saveFailed",
      seq: item.seq,
      orderNumbers: item.orderNumbers,
      operationId: (!outcome.ok && outcome.operationId) || item.operationId,
      command: item.command,
    });
    return "unknown" as const;
  }

  async function drainQueue() {
    if (drainingRef.current) return;
    drainingRef.current = true;
    try {
      while (queueRef.current.length) {
        if (!mountedRef.current) {
          queueRef.current = [];
          break;
        }
        if (haltRef.current || stateRef.current.conflict || stateRef.current.cancelled) {
          rollbackUnsent();
          break;
        }
        const item = queueRef.current[0];
        const command = withExpectedVersion(item.command, confirmedVersionRef.current);
        let outcome = await parent.submit(command, false, true, {
          operationId: item.operationId,
          retry: item.retry,
          allowAlongside: !item.retry,
        });
        if (!outcome.ok && outcome.pending) {
          outcome = await parent.submit(undefined, true, true, {
            operationId: item.operationId,
            retry: true,
          });
        }
        if (!mountedRef.current) {
          queueRef.current = [];
          break;
        }
        queueRef.current.shift();
        const result = await applyOutcome(item, outcome);
        if (result === "ok" || result === "conflict") await reconcileLeftoverPending();
        if (result !== "ok" && result !== "rejected") break;
      }
    } finally {
      drainingRef.current = false;
    }
  }

  function enqueue(command: BatchChange, operationId: string, orderNumbers: string[], retry = false) {
    const seq = ++seqRef.current;
    dispatch({ type: "saveStarted", seq, command, orderNumbers, operationId });
    queueRef.current.push({ seq, command, operationId, orderNumbers, retry });
    void drainQueue();
  }

  async function runCommand(command: BatchChange) {
    if (Object.values(stateRef.current.rows).some((row) => row.status === "signedOut")) {
      signInAgain();
      return { ok: false as const };
    }
    if (haltRef.current || stateRef.current.conflict || stateRef.current.cancelled) {
      return { ok: false as const };
    }
    const orderNumbers = commandOrderNumbers(command);
    const targets = orderNumbers.length
      ? orderNumbers
      : stateRef.current.snapshot.orders.filter((order) => order.active).map((order) => order.orderNumber);
    enqueue(command, crypto.randomUUID(), targets);
    return { ok: true as const, version: stateRef.current.confirmed.version, batchId: stateRef.current.snapshot.id, replayed: false, sent: false, cancelled: false };
  }

  async function retryRow(orderNumber: string) {
    const row = stateRef.current.rows[orderNumber];
    if (!row?.command || !row.operationId || row.status !== "failed") return;
    const named = commandOrderNumbers(row.command);
    const orderNumbers = named.length
      ? named
      : stateRef.current.snapshot.orders.filter((order) => order.active).map((order) => order.orderNumber);
    const storage = browserPendingStorage();
    const stored = storage
      ? recoverPendingOperations(storage, pendingBatchPrefix(staffId, store, stateRef.current.snapshot.id))
          .pending.find((item) => item.key.endsWith(":" + row.operationId))
      : undefined;
    const expected = pendingExpectedVersion(stored?.command ?? row.command);
    if (expected !== null && confirmedVersionRef.current > expected) {
      parent.setMessage("");
      rollbackUnsent();
      dispatch({ type: "saveConflict", seq: ++seqRef.current, orderNumbers });
      haltRef.current = true;
      return;
    }
    enqueue(row.command, row.operationId, orderNumbers, true);
  }

  async function reconcileLeftoverPending() {
    const storage = browserPendingStorage();
    if (!storage) return;
    const pending = recoverPendingOperations(
      storage,
      pendingBatchPrefix(staffId, store, stateRef.current.snapshot.id),
    ).pending;
    for (const item of pending) {
      const operationId = item.key.slice(item.key.lastIndexOf(":") + 1);
      const outcome = await parent.submit(undefined, true, true, { operationId, retry: true });
      if (!mountedRef.current) return;
      const command = asBatchChange(item.command);
      const named = command ? commandOrderNumbers(command) : [];
      const orderNumbers = named.length
        ? named
        : stateRef.current.snapshot.orders.filter((order) => order.active).map((order) => order.orderNumber);
      if (outcome.ok && outcome.snapshot) {
        if (outcome.snapshot.version >= confirmedVersionRef.current) {
          confirmedVersionRef.current = outcome.snapshot.version;
        }
        dispatch({
          type: "saveSucceeded",
          seq: ++seqRef.current,
          snapshot: outcome.snapshot,
          replayed: outcome.replayed,
          orderNumbers,
        });
        continue;
      }
      if (!outcome.ok && outcome.code && outcome.code !== "BATCH_VERSION_CONFLICT" && outcome.code !== "BATCH_SIGN_IN_REQUIRED") {
        const latest = outcome.snapshot ?? stateRef.current.confirmed;
        dispatch({
          type: "saveRejected",
          seq: ++seqRef.current,
          orderNumbers,
          reasons: Object.fromEntries(orderNumbers.map((orderNumber) => [orderNumber, rowRejectionReason(locale, outcome.code, latest, orderNumber, stores[asStore(latest.destination)])])),
          snapshot: latest,
        });
      }
    }
  }

  async function recoverPending() {
    const outcome = await parent.submit(undefined, true, true);
    if (outcome.ok && outcome.snapshot) {
      confirmedVersionRef.current = outcome.snapshot.version;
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
    haltRef.current = Boolean(latest.cancelledAt);
    queueRef.current = [];
    confirmedVersionRef.current = latest.version;
    const storage = browserPendingStorage();
    if (storage) clearBatchPendingOperations(storage, staffId, store, latest.id);
    dispatch({ type: "reviewed", snapshot: latest, tinted: reviewTint(stateRef.current.confirmed, latest) });
  }

  function signInAgain() {
    const next = `/board?store=${store}&batch=${encodeURIComponent(state.snapshot.id)}`;
    router.replace("/?next=" + encodeURIComponent(next));
  }

  const recoveredRef = useRef(false);
  const restoredOperationRef = useRef<string | null>(null);
  useEffect(() => {
    if (parent.uncertain) {
      recoveredRef.current = true;
      return;
    }
    if (!recoveredRef.current) return;
    recoveredRef.current = false;
    if (Object.values(stateRef.current.rows).some((row) => row.status === "failed" || row.status === "signedOut" || row.status === "rejected")) {
      return;
    }
    startTransition(() => router.refresh());
  }, [parent.uncertain, router]);

  useEffect(() => {
    const recovered = parent.recoveredPending;
    if (!recovered || restoredOperationRef.current === recovered.operationId) return;
    const command = asBatchChange(recovered.command);
    if (!command) return;
    restoredOperationRef.current = recovered.operationId;
    const named = commandOrderNumbers(command);
    const orderNumbers = named.length
      ? named
      : stateRef.current.snapshot.orders.filter((order) => order.active).map((order) => order.orderNumber);
    if (orderNumbers.some((orderNumber) => stateRef.current.rows[orderNumber]?.operationId === recovered.operationId)) {
      parent.setUncertain(false);
      return;
    }
    const seq = ++seqRef.current;
    if (recovered.signedOut) {
      dispatch({ type: "saveStarted", seq, command, orderNumbers, operationId: recovered.operationId });
      dispatch({ type: "saveSignedOut", seq, orderNumbers });
      parent.setUncertain(false);
      return;
    }
    dispatch({
      type: "saveFailed",
      seq,
      orderNumbers,
      operationId: recovered.operationId,
      command,
    });
    parent.setUncertain(false);
  }, [parent]);

  const signedOut = Object.values(state.rows).some((row) => row.status === "signedOut");
  const value = {
    ...parent,
    dockLocked: state.dockLocked || state.conflict || state.cancelled,
    signedOut,
    signInAgain,
    detail: state,
    runCommand,
    retryRow,
    reviewConflict,
    recoverPending,
  };

  const snapshot = state.snapshot;
  const display = withSavingOptimism(snapshot, state.rows);
  const origin = asStore(snapshot.origin);
  const destination = asStore(snapshot.destination);
  const cancelled = state.cancelled || Boolean(snapshot.cancelledAt);
  const atDestination = destination === store && !cancelled;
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
    !cancelled &&
    (travel === "sent" || travel === "received") &&
    snapshot.orders.every((order) => order.active && order.phase === travel);
  const section = snapshot.section;
  const canCheck = atDestination && !!section && section !== "returning" && section !== "recently_returned";
  const destinationName = stores[destination];
  const chipPhase = cancelled ? null : snapshot.displayPhase ?? section;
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
  if (!cancelled && atDestination && section === "arriving") {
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
  const hint = !cancelled && atDestination && snapshot.total > 0 && (section === "received" || section === "processing")
    ? t(locale, "boardSendReturnHint", { total: snapshot.total }) : "";
  const firstReady = display.orders.find((order) => order.phase === "ready_for_return")?.orderNumber;
  const history = snapshot.history;
  const historyByOrder = useMemo(() => historyByOrderNumber(history), [history]);
  const rowAlert = Object.values(state.rows).some((row) => row.status === "failed" || row.status === "rejected" || row.status === "signedOut");

  return <BoardChangesOverride value={value}>
    {!state.conflict && !state.cancelled && !rowAlert && (parent.message || parent.uncertain) && <div className="banner banner-warn" role="alert">
      <p>{parent.message}</p>
      {parent.uncertain
        ? <button className="btn btn-outline" disabled={parent.busy} onClick={() => void recoverPending()}>{t(locale, "checkPending")}</button>
        : <button className="btn btn-outline" onClick={() => startTransition(() => router.refresh())}>{t(locale, "refreshBatch")}</button>}
    </div>}
    <div className="store-band" />
    <div className={`e2e-body${dock || hint ? " has-dock" : ""}`}>
      {state.cancelled && <div className="conflict-banner" role="alert">
        <p>{t(locale, "boardBatchCancelled")}</p>
        <Link className="conflict-review" href={"/board?store=" + store}>{t(locale, "boardBackToBoard")}</Link>
      </div>}
      {state.conflict && !state.cancelled && <div className="conflict-banner" role="alert">
        <p>{t(locale, "boardSomeoneElseChanged")}</p>
        <button type="button" className="conflict-review" onClick={() => void reviewConflict()}>{t(locale, "boardReviewConflict")}</button>
      </div>}
      <div className="back-row"><BackButton href={"/board?store=" + store}
        label={t(locale, "batchStoreBoard", { store: stores[store] })}
        ariaLabel={t(locale, "boardBackToStore", { store: stores[store] })} /></div>
      <div className="bd-head">
        <h1 className="flow-title">{snapshot.id}</h1>
        {chipPhase && <span className={`badge badge-${chipPhase === "ready_for_return" ? "ready" : String(chipPhase).replaceAll("_", "-")}`}>{phaseLabel(locale, chipPhase)}</span>}
        {!chipPhase && <span className="badge">{t(locale, cancelled ? "boardCancelled" : "boardNoRemaining")}</span>}
      </div>
      <p className="meta-line">
        <span className="route">{stores[origin]} <span className="arrow">→</span> {destinationName}</span>
        <span>{t(locale, snapshot.total === 1 ? "boardOneOrder" : "boardManyOrders", { count: snapshot.total })}</span>
      </p>
      {!cancelled && <BatchJourney trip={snapshot} locale={locale} />}
      {!cancelled && section && travel !== "sent" && <p className="lock-line">
        <span className="lock-lbl"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 018 0v3" /></svg>{t(locale, "batchLocked")}</span>
        <span className="lock-why">{t(locale, "batchLockedShort")}</span>
      </p>}
      {snapshot.contentsChanged && <div className="banner banner-warn" role="alert">{t(locale, "contentsChanged")}</div>}
      <div className="card ords">
        <h2 className="group-label">{t(locale, "boardOrders")}</h2>
        {snapshot.orders.length ? snapshot.orders.map((order) => {
          const phase = display.orders.find((item) => item.orderNumber === order.orderNumber)?.phase ?? order.phase;
          const editable = atDestination && order.active && !cancelled;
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
            ready={display.ready} total={display.total}
            latest={event ? { who: event.who, verb: event.verb, store: event.store } : undefined} latestTime={event?.time}
            saveStatus={row?.status ?? "idle"}
            rejectReason={row?.reason ?? undefined}
            tinted={state.tinted.includes(order.orderNumber)}
            historyOpen={Boolean(orderHistoryOpen[order.orderNumber])}
            onHistoryToggle={open => setOrderHistoryOpen(current => ({ ...current, [order.orderNumber]: open }))}
            onRetry={() => void retryRow(order.orderNumber)}
            onSignInAgain={signInAgain}
            advance={editable && (phase === "received" || phase === "processing") ? { ...command, action, orderKeys: [orderKey] } : undefined}
            back={editable && (phase === "processing" || phase === "ready_for_return") ? { ...correction, kind: "stepBackOrder", store, orderKey } : undefined}>
            <OrderHistory locale={locale} phase={phase} origin={origin} destination={snapshot.destination}
              entries={orderHistory} open={Boolean(orderHistoryOpen[order.orderNumber])}
              onToggle={open => setOrderHistoryOpen(current => ({ ...current, [order.orderNumber]: open }))} />
          </OrderSheet>;
        }) : <p className="empty-group">{t(locale, "boardNoRemainingSentence")}</p>}
      </div>
      {!cancelled && (canCheck || canCorrectTravel || (atDestination && waiting.length > 1 && processing.length > 0)) && <div className="btn-row secondary-actions">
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
  </BoardChangesOverride>;
}
