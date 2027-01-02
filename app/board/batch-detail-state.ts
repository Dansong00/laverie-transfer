import type { BatchChange } from "../../transfer/commands";
import {
  applyOptimisticCommand,
  changedOrderNumbers,
  commandOrderNumbers,
  recountSnapshot,
  type BoardSnapshot,
} from "../../transfer/board-snapshot";

type RowSaveStatus = "idle" | "saving" | "failed" | "rejected" | "signedOut";

type RowSave = {
  status: RowSaveStatus;
  seq: number;
  command: BatchChange | null;
  operationId: string | null;
  fromPhase: string;
  reason: string | null;
};

export type BatchDetailState = {
  snapshot: BoardSnapshot;
  confirmed: BoardSnapshot;
  rows: Record<string, RowSave>;
  tinted: string[];
  conflict: boolean;
  cancelled: boolean;
  dockLocked: boolean;
  seq: number;
};

export type BatchDetailEvent =
  | { type: "saveStarted"; seq: number; command: BatchChange; orderNumbers: string[]; operationId: string }
  | {
      type: "saveSucceeded";
      seq: number;
      snapshot: BoardSnapshot;
      replayed: boolean;
      orderNumbers: string[];
    }
  | {
      type: "saveFailed";
      seq: number;
      orderNumbers: string[];
      operationId: string;
      command: BatchChange;
    }
  | {
      type: "saveRejected";
      seq: number;
      orderNumbers: string[];
      reasons: Record<string, string>;
      snapshot?: BoardSnapshot;
    }
  | { type: "saveSignedOut"; seq: number; orderNumbers: string[] }
  | { type: "saveConflict"; seq: number; orderNumbers: string[]; snapshot?: BoardSnapshot }
  | { type: "saveCancelled" }
  | { type: "rollbackQueued"; orderNumbers: string[] }
  | { type: "reviewed"; snapshot: BoardSnapshot; tinted: string[] }
  | { type: "clearTint" }
  | { type: "hydrate"; snapshot: BoardSnapshot };

function idleRow(fromPhase: string): RowSave {
  return { status: "idle", seq: 0, command: null, operationId: null, fromPhase, reason: null };
}

export function initialBatchDetailState(snapshot: BoardSnapshot): BatchDetailState {
  return {
    snapshot,
    confirmed: snapshot,
    rows: {},
    tinted: [],
    conflict: false,
    cancelled: Boolean(snapshot.cancelledAt),
    dockLocked: Boolean(snapshot.cancelledAt),
    seq: 0,
  };
}

function targetOrders(command: BatchChange, snapshot: BoardSnapshot, orderNumbers: string[]) {
  if (orderNumbers.length) return orderNumbers;
  const named = commandOrderNumbers(command);
  if (named.length) return named;
  return snapshot.orders.filter((order) => order.active).map((order) => order.orderNumber);
}

function rollbackOrders(state: BatchDetailState, orderNumbers: string[]) {
  const wanted = new Set(orderNumbers);
  const orders = state.snapshot.orders.map((order) => {
    if (!wanted.has(order.orderNumber)) return order;
    return state.confirmed.orders.find((item) => item.orderNumber === order.orderNumber) ?? order;
  });
  return recountSnapshot(state.confirmed, orders);
}

function newerRow(state: BatchDetailState, orderNumbers: string[], seq: number) {
  return orderNumbers.some((orderNumber) => (state.rows[orderNumber]?.seq ?? 0) > seq);
}

function commandSettled(row: RowSave, snapshot: BoardSnapshot, orderNumber: string) {
  if (row.status !== "failed" || !row.command) return false;
  const current = snapshot.orders.find((order) => order.orderNumber === orderNumber)?.phase;
  if (!current || current === row.fromPhase) return false;
  const probe = {
    ...snapshot,
    orders: snapshot.orders.map((order) =>
      order.orderNumber === orderNumber ? { ...order, phase: row.fromPhase } : order,
    ),
  };
  const applied = applyOptimisticCommand(probe, row.command);
  return applied.orders.find((order) => order.orderNumber === orderNumber)?.phase === current;
}

function settleCommittedFailures(rows: Record<string, RowSave>, snapshot: BoardSnapshot) {
  const next = { ...rows };
  for (const [orderNumber, row] of Object.entries(next)) {
    if (!commandSettled(row, snapshot, orderNumber)) continue;
    next[orderNumber] = idleRow(snapshot.orders.find((order) => order.orderNumber === orderNumber)?.phase ?? "");
  }
  return next;
}

export function withSavingOptimism(snapshot: BoardSnapshot, rows: Record<string, RowSave>): BoardSnapshot {
  const pending = Object.values(rows)
    .filter((row) => row.status === "saving" && row.command)
    .sort((left, right) => left.seq - right.seq);
  let next = snapshot;
  for (const row of pending) {
    if (row.command) next = applyOptimisticCommand(next, row.command);
  }
  return pending.length ? { ...next, version: snapshot.version } : snapshot;
}

function lockAfter(state: BatchDetailState, extra: Partial<BatchDetailState> = {}): boolean {
  const next = { ...state, ...extra };
  return next.conflict || next.cancelled;
}

export function batchDetailReducer(state: BatchDetailState, event: BatchDetailEvent): BatchDetailState {
  switch (event.type) {
    case "hydrate":
      if (event.snapshot.version < state.confirmed.version) return state;
      if (state.conflict || state.cancelled) return state;
      if (Object.values(state.rows).some((row) => row.status === "saving")) return state;
      return {
        ...state,
        snapshot: event.snapshot,
        confirmed: event.snapshot,
        cancelled: Boolean(event.snapshot.cancelledAt),
        dockLocked: Boolean(event.snapshot.cancelledAt) || state.dockLocked,
      };
    case "saveStarted": {
      const seq = event.seq;
      const orderNumbers = targetOrders(event.command, state.snapshot, event.orderNumbers);
      const rows = { ...state.rows };
      for (const orderNumber of orderNumbers) {
        const current = rows[orderNumber];
        const confirmedPhase =
          state.confirmed.orders.find((order) => order.orderNumber === orderNumber)?.phase ?? "";
        rows[orderNumber] = {
          status: "saving",
          seq,
          command: event.command,
          operationId: event.operationId,
          fromPhase:
            current?.status === "saving" || current?.status === "failed"
              ? current.fromPhase
              : confirmedPhase,
          reason: null,
        };
      }
      return {
        ...state,
        seq,
        snapshot: { ...applyOptimisticCommand(state.snapshot, event.command), version: state.snapshot.version + 1 },
        tinted: state.tinted.filter((id) => !orderNumbers.includes(id)),
        rows,
      };
    }
    case "saveSucceeded": {
      const rows = { ...state.rows };
      for (const orderNumber of event.orderNumbers) {
        if ((rows[orderNumber]?.seq ?? 0) > event.seq) continue;
        rows[orderNumber] = idleRow(
          (event.snapshot.version >= state.confirmed.version ? event.snapshot : state.snapshot)
            .orders.find((order) => order.orderNumber === orderNumber)?.phase ?? "",
        );
      }
      if (event.snapshot.version < state.confirmed.version) {
        return { ...state, rows };
      }
      if (state.conflict || state.cancelled) {
        return {
          ...state,
          snapshot: event.snapshot,
          confirmed: event.snapshot,
          rows: settleCommittedFailures(rows, event.snapshot),
          tinted: [],
          dockLocked: true,
        };
      }
      const settled = settleCommittedFailures(rows, event.snapshot);
      return {
        ...state,
        snapshot: event.snapshot,
        confirmed: event.snapshot,
        rows: settled,
        tinted: [...new Set([...state.tinted.filter((id) => !event.orderNumbers.includes(id)), ...event.orderNumbers])],
        conflict: false,
        dockLocked: lockAfter(state, { rows: settled, conflict: false }),
      };
    }
    case "saveFailed": {
      if (newerRow(state, event.orderNumbers, event.seq)) return state;
      const rows = { ...state.rows };
      for (const orderNumber of event.orderNumbers) {
        const current = rows[orderNumber] ?? idleRow("");
        rows[orderNumber] = {
          ...current,
          status: "failed",
          command: event.command,
          operationId: event.operationId,
          reason: null,
        };
      }
      return {
        ...state,
        snapshot: { ...rollbackOrders(state, event.orderNumbers), version: state.confirmed.version },
        rows,
      };
    }
    case "saveRejected": {
      if (newerRow(state, event.orderNumbers, event.seq)) return state;
      const confirmed = event.snapshot && event.snapshot.version >= state.confirmed.version ? event.snapshot : state.confirmed;
      const rows = { ...state.rows };
      for (const orderNumber of event.orderNumbers) {
        rows[orderNumber] = {
          ...idleRow(confirmed.orders.find((order) => order.orderNumber === orderNumber)?.phase ?? ""),
          status: "rejected",
          seq: event.seq,
          reason: event.reasons[orderNumber] ?? null,
        };
      }
      return {
        ...state,
        snapshot: confirmed,
        confirmed,
        rows,
        dockLocked: lockAfter(state, { confirmed, rows }),
      };
    }
    case "saveSignedOut": {
      if (newerRow(state, event.orderNumbers, event.seq)) return state;
      const rows = { ...state.rows };
      for (const orderNumber of event.orderNumbers) {
        const current = rows[orderNumber] ?? idleRow("");
        rows[orderNumber] = {
          ...current,
          status: "signedOut",
          command: null,
          operationId: current.operationId,
          reason: null,
        };
      }
      return {
        ...state,
        snapshot: { ...rollbackOrders(state, event.orderNumbers), version: state.confirmed.version },
        rows,
        dockLocked: lockAfter(state, { rows }),
      };
    }
    case "saveConflict": {
      if (newerRow(state, event.orderNumbers, event.seq) && !state.conflict) return state;
      const confirmed =
        event.snapshot && event.snapshot.version >= state.confirmed.version ? event.snapshot : state.confirmed;
      const rows = { ...state.rows };
      for (const orderNumber of Object.keys(rows)) {
        rows[orderNumber] = idleRow(
          confirmed.orders.find((order) => order.orderNumber === orderNumber)?.phase ?? "",
        );
      }
      return {
        ...state,
        snapshot: confirmed,
        confirmed,
        rows: settleCommittedFailures(rows, confirmed),
        conflict: true,
        dockLocked: true,
        tinted: [],
      };
    }
    case "saveCancelled":
      return {
        ...state,
        snapshot: state.confirmed,
        rows: {},
        cancelled: true,
        dockLocked: true,
        tinted: [],
      };
    case "rollbackQueued": {
      const rows = { ...state.rows };
      for (const orderNumber of event.orderNumbers) {
        if (rows[orderNumber]?.status !== "saving") continue;
        rows[orderNumber] = idleRow(
          state.confirmed.orders.find((order) => order.orderNumber === orderNumber)?.phase ?? "",
        );
      }
      return {
        ...state,
        snapshot: { ...rollbackOrders(state, event.orderNumbers), version: state.confirmed.version },
        rows,
      };
    }
    case "reviewed":
      return {
        ...state,
        snapshot: event.snapshot,
        confirmed: event.snapshot,
        rows: {},
        conflict: false,
        cancelled: Boolean(event.snapshot.cancelledAt),
        dockLocked: Boolean(event.snapshot.cancelledAt),
        tinted: event.tinted,
      };
    case "clearTint":
      return { ...state, tinted: [] };
    default: {
      const exhaustive: never = event;
      return exhaustive;
    }
  }
}

export function reviewTint(before: BoardSnapshot, after: BoardSnapshot) {
  return changedOrderNumbers(before, after);
}

export function withExpectedVersion(command: BatchChange, version: number): BatchChange {
  if (!("expectedVersion" in command)) return command;
  return { ...command, expectedVersion: version };
}
