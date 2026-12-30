import { deriveBatchState } from "./batch-state";
import type { BatchChange } from "./commands";

export type BoardHistoryEntry = {
  handoff: {
    id: string;
    operationId: string;
    batchId: string;
    storeId: string;
    orderNumber: string;
    staffId: string;
    at: string;
    action: string;
    fromPhase: string;
    toPhase: string;
    corrects: string | null;
  };
  staffName: string;
  reason: string | null;
};

export type BoardOrderSnapshot = {
  membershipId: string;
  active: boolean;
  phase: string;
  orderNumber: string;
  dueAt: string | null;
  customerFirstName: string | null;
  customerLastName: string | null;
  customerLastInitial: string | null;
  isPersonalDetergent: boolean | null;
};

type BoardEmptyCorrection = {
  operationId: string;
  at: string;
  staffName: string;
  reason: string | null;
  fromPhase: string;
  toPhase: string;
};

export type BoardSnapshot = {
  id: string;
  version: number;
  origin: string;
  destination: string;
  cancelledAt: string | null;
  contentsChanged: boolean;
  contentsConfirmedAt: string | null;
  travel: string | null;
  section: string | null;
  displayPhase: string | null;
  phaseCounts: Record<string, number>;
  total: number;
  ready: number;
  orders: BoardOrderSnapshot[];
  history: BoardHistoryEntry[];
  emptyCorrections: BoardEmptyCorrection[];
};

type DateLike = Date | string | null | undefined;

function iso(value: DateLike) {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : value;
}

function requiredIso(value: Date | string) {
  return value instanceof Date ? value.toISOString() : value;
}

export function toBoardSnapshot(detail: {
  id: string;
  version: number;
  origin: string;
  destination: string;
  contentsChanged: boolean;
  travel: string | null;
  section: string | null;
  displayPhase: string | null;
  phaseCounts: Record<string, number>;
  total: number;
  ready: number;
  batch: { cancelledAt: DateLike; contentsConfirmedAt: DateLike };
  orders: {
    membership: { id: string; active: boolean; phase: string };
    order: {
      orderNumber: string;
      dueAt: DateLike;
      customerFirstName: string | null;
      customerLastName: string | null;
      customerLastInitial: string | null;
      isPersonalDetergent: boolean | null;
    };
  }[];
  history: {
    handoff: {
      id: string;
      operationId: string;
      batchId: string;
      storeId: string;
      orderNumber: string;
      staffId: string;
      at: Date | string;
      action: string;
      fromPhase: string;
      toPhase: string;
      corrects: string | null;
    };
    staffName: string;
    reason: string | null;
  }[];
  emptyCorrections: {
    operationId: string;
    at: Date | string;
    staffName: string;
    reason: string | null;
    fromPhase: string;
    toPhase: string;
  }[];
}): BoardSnapshot {
  return {
    id: detail.id,
    version: detail.version,
    origin: detail.origin,
    destination: detail.destination,
    cancelledAt: iso(detail.batch.cancelledAt),
    contentsChanged: detail.contentsChanged,
    contentsConfirmedAt: iso(detail.batch.contentsConfirmedAt),
    travel: detail.travel,
    section: detail.section,
    displayPhase: detail.displayPhase,
    phaseCounts: { ...detail.phaseCounts },
    total: detail.total,
    ready: detail.ready,
    orders: detail.orders.map(({ membership, order }) => ({
      membershipId: membership.id,
      active: membership.active,
      phase: membership.phase,
      orderNumber: order.orderNumber,
      dueAt: iso(order.dueAt),
      customerFirstName: order.customerFirstName,
      customerLastName: order.customerLastName,
      customerLastInitial: order.customerLastInitial,
      isPersonalDetergent: order.isPersonalDetergent,
    })),
    history: detail.history.map((entry) => ({
      staffName: entry.staffName,
      reason: entry.reason,
      handoff: {
        ...entry.handoff,
        at: requiredIso(entry.handoff.at),
      },
    })),
    emptyCorrections: detail.emptyCorrections.map((entry) => ({
      ...entry,
      at: requiredIso(entry.at),
    })),
  };
}

export function historyByOrderNumber(history: BoardHistoryEntry[]) {
  const grouped = new Map<string, BoardHistoryEntry[]>();
  for (const entry of history) {
    const orderNumber = entry.handoff.orderNumber;
    const entries = grouped.get(orderNumber);
    if (entries) entries.push(entry);
    else grouped.set(orderNumber, [entry]);
  }
  return grouped;
}

export function recountSnapshot(snapshot: BoardSnapshot, orders: BoardOrderSnapshot[]): BoardSnapshot {
  const phaseCounts: Record<string, number> = {};
  for (const order of orders) {
    if (!order.active) continue;
    phaseCounts[order.phase] = (phaseCounts[order.phase] ?? 0) + 1;
  }
  const received = snapshot.travel === "received" || snapshot.travel === "returned"
    || Object.keys(phaseCounts).some((phase) => phase !== "planned" && phase !== "sent");
  const state = deriveBatchState({
    cancelledAt: snapshot.cancelledAt,
    contentsChanged: snapshot.contentsChanged,
    contentsConfirmedAt: snapshot.contentsConfirmedAt,
    origin: snapshot.origin,
    destination: snapshot.destination,
    phaseCounts,
    received: Boolean(received && snapshot.travel !== "sent" && snapshot.travel !== "planned"),
  });
  return {
    ...snapshot,
    orders,
    phaseCounts,
    section: state.section,
    displayPhase: state.displayPhase,
    total: state.total,
    ready: state.ready,
  };
}

function nextPhase(command: BatchChange, phase: string) {
  if (command.kind === "stepBackOrder") {
    if (phase === "ready_for_return") return "processing";
    if (phase === "processing") return "received";
    return phase;
  }
  if (command.kind !== "runAction") return phase;
  if (command.action === "receive" && phase === "sent") return "received";
  if (command.action === "startProcessing" && phase === "received") return "processing";
  if (command.action === "markReady" && phase === "processing") return "ready_for_return";
  if (command.action === "sendReturn" && phase === "ready_for_return") return "return_sent";
  if (command.action === "acknowledgeReturn" && phase === "return_sent") return "returned";
  return phase;
}

export function commandOrderNumbers(command: BatchChange): string[] {
  if (command.kind === "stepBackOrder") return [command.orderKey.orderNumber];
  if (command.kind === "runAction" && (command.action === "startProcessing" || command.action === "markReady")) {
    return command.orderKeys.map((key) => key.orderNumber);
  }
  return [];
}

export function applyOptimisticCommand(snapshot: BoardSnapshot, command: BatchChange): BoardSnapshot {
  const selected = new Set(commandOrderNumbers(command));
  const wholeBatch = command.kind === "runAction"
    && (command.action === "receive" || command.action === "sendReturn" || command.action === "acknowledgeReturn");
  const orders = snapshot.orders.map((order) => {
    if (!order.active) return order;
    if (!wholeBatch && selected.size && !selected.has(order.orderNumber)) return order;
    if (!wholeBatch && !selected.size) return order;
    return { ...order, phase: nextPhase(command, order.phase) };
  });
  const next = recountSnapshot(snapshot, orders);
  if (command.kind === "runAction" && command.action === "receive") {
    return { ...next, travel: "received" };
  }
  return next;
}

export function changedOrderNumbers(before: BoardSnapshot, after: BoardSnapshot) {
  const previous = new Map(before.orders.map((order) => [order.orderNumber, order.phase]));
  return after.orders
    .filter((order) => previous.get(order.orderNumber) !== order.phase)
    .map((order) => order.orderNumber);
}
