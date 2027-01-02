import type { BatchChange } from "../../transfer/commands";
import {
  applyOptimisticCommand,
  changedOrderNumbers,
  commandOrderNumbers,
  recountSnapshot,
  type BoardSnapshot,
} from "../../transfer/board-snapshot";

export const SHOW_BOARD_SAVED_TOAST = true;

type RowSaveStatus = "idle" | "saving" | "failed";

type RowSave = {
  status: RowSaveStatus;
  seq: number;
  command: BatchChange | null;
  operationId: string | null;
  fromPhase: string;
};

export type BatchDetailState = {
  snapshot: BoardSnapshot;
  confirmed: BoardSnapshot;
  rows: Record<string, RowSave>;
  tinted: string[];
  conflict: boolean;
  dockLocked: boolean;
  toast: "saved" | "again" | null;
  seq: number;
};

export type BatchDetailEvent =
  | { type: "saveStarted"; seq: number; command: BatchChange; orderNumbers: string[] }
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
      operationId: string | null;
      command: BatchChange;
    }
  | { type: "saveConflict"; seq: number; orderNumbers: string[] }
  | { type: "retryStarted"; orderNumber: string }
  | { type: "reviewed"; snapshot: BoardSnapshot; tinted: string[] }
  | { type: "clearTint" }
  | { type: "clearToast" }
  | { type: "hydrate"; snapshot: BoardSnapshot };

function idleRow(fromPhase: string): RowSave {
  return { status: "idle", seq: 0, command: null, operationId: null, fromPhase };
}

export function initialBatchDetailState(snapshot: BoardSnapshot): BatchDetailState {
  return {
    snapshot,
    confirmed: snapshot,
    rows: {},
    tinted: [],
    conflict: false,
    dockLocked: false,
    toast: null,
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

export function batchDetailReducer(state: BatchDetailState, event: BatchDetailEvent): BatchDetailState {
  switch (event.type) {
    case "hydrate":
      if (event.snapshot.version < state.confirmed.version) return state;
      if (state.conflict) return state;
      if (Object.values(state.rows).some((row) => row.status === "saving")) return state;
      return { ...state, snapshot: event.snapshot, confirmed: event.snapshot };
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
          operationId: current?.operationId ?? null,
          fromPhase:
            current?.status === "saving" || current?.status === "failed"
              ? current.fromPhase
              : confirmedPhase,
        };
      }
      return {
        ...state,
        seq,
        snapshot: { ...applyOptimisticCommand(state.snapshot, event.command), version: state.snapshot.version + 1 },
        tinted: state.tinted.filter((id) => !orderNumbers.includes(id)),
        rows,
        toast: null,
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
      return {
        ...state,
        snapshot: event.snapshot,
        confirmed: event.snapshot,
        rows,
        tinted: [...new Set([...state.tinted.filter((id) => !event.orderNumbers.includes(id)), ...event.orderNumbers])],
        conflict: state.conflict,
        dockLocked: state.conflict,
        toast: SHOW_BOARD_SAVED_TOAST ? (event.replayed ? "again" : "saved") : null,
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
        };
      }
      return {
        ...state,
        snapshot: { ...rollbackOrders(state, event.orderNumbers), version: state.confirmed.version },
        rows,
        toast: null,
      };
    }
    case "saveConflict": {
      if (newerRow(state, event.orderNumbers, event.seq)) return state;
      const rows = { ...state.rows };
      for (const orderNumber of event.orderNumbers) {
        rows[orderNumber] = idleRow(
          state.confirmed.orders.find((order) => order.orderNumber === orderNumber)?.phase ?? "",
        );
      }
      return {
        ...state,
        snapshot: state.confirmed,
        rows,
        conflict: true,
        dockLocked: true,
        tinted: [],
        toast: null,
      };
    }
    case "retryStarted": {
      const row = state.rows[event.orderNumber];
      if (!row?.command) return state;
      return batchDetailReducer(state, {
        type: "saveStarted",
        seq: state.seq + 1,
        command: row.command,
        orderNumbers: targetOrders(row.command, state.snapshot, []),
      });
    }
    case "reviewed":
      return {
        ...state,
        snapshot: event.snapshot,
        confirmed: event.snapshot,
        rows: {},
        conflict: false,
        dockLocked: false,
        tinted: event.tinted,
        toast: null,
      };
    case "clearTint":
      return { ...state, tinted: [] };
    case "clearToast":
      return { ...state, toast: null };
    default: {
      const exhaustive: never = event;
      return exhaustive;
    }
  }
}

export function reviewTint(before: BoardSnapshot, after: BoardSnapshot) {
  return changedOrderNumbers(before, after);
}
