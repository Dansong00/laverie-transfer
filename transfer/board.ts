import { and, asc, count, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import type { StoreId } from "../db/stores";
import { batches, batchOrders, centsOrders, handoffs, operations, staff, type BoardSectionChoice } from "../db/schema";

import { correctionReason, listEmptyCorrections } from "./corrections";
import { cardActionFor, deriveBatchState, displayPhaseForSection, type CardAction } from "./batch-state";
import { receiptRecorded, travelPhase } from "./processing";

export type Section = BoardSectionChoice;

type Batch = typeof batches.$inferSelect;
type Counts = Record<string, number>;

function summarize(batch: Batch, phaseCounts: Counts, received: boolean) {
  const state = deriveBatchState({
    cancelledAt: batch.cancelledAt,
    contentsChanged: batch.contentsChanged,
    contentsConfirmedAt: batch.contentsConfirmedAt,
    origin: batch.origin,
    destination: batch.destination,
    phaseCounts,
    received,
  });
  return {
    displayPhase: state.displayPhase,
    id: batch.id,
    origin: batch.origin,
    destination: batch.destination,
    version: batch.version,
    contentsChanged: batch.contentsChanged,
    section: state.section,
    phaseCounts,
    total: state.total,
    ready: state.ready,
    createdBy: batch.createdBy,
    createdAt: batch.createdAt,
  };
}

type CardActivity = {
  staffName: string;
  at: Date;
  toPhase: string;
  fromPhase: string;
  action: string;
};
type Summary = ReturnType<typeof summarize>;
type BoardCard = Omit<Summary, "section"> & { section: Section | null; cardAction: CardAction | null };

const recentlyReturnedDays = 7;

export async function listBatchesForStore(store: StoreId) {
  const rows = await getDb()
    .select({
      batch: batches,
      received: receiptRecorded(batches.id),
      phase: batchOrders.phase,
      members: count(batchOrders.id),
    })
    .from(batches)
    .leftJoin(batchOrders, and(eq(batchOrders.batchId, batches.id), isNull(batchOrders.removedAt)))
    .where(
      and(
        isNull(batches.cancelledAt),
        or(eq(batches.origin, store), eq(batches.destination, store)),
        or(
          isNull(batches.returnAcknowledgedAt),
          sql`${batches.returnAcknowledgedAt} >= now() - ${recentlyReturnedDays} * interval '1 day'`,
        ),
      ),
    )
    .groupBy(batches.id, batchOrders.phase)
    .orderBy(desc(batches.returnAcknowledgedAt), desc(batches.createdAt), asc(batches.id));
  const counts = new Map<string, { batch: Batch; received: boolean; phases: Counts }>();
  for (const { batch, received, phase, members } of rows) {
    const item = counts.get(batch.id) ?? { batch, received, phases: {} };
    if (phase) item.phases[phase] = members;
    counts.set(batch.id, item);
  }
  const cards: BoardCard[] = [];
  for (const { batch, received, phases } of counts.values()) {
    const card = summarize(batch, phases, received);
    if (!card.section) continue;
    // In transit, the origin sees Sent and the destination still sees Arriving.
    if (card.section === "arriving" && (phases.sent ?? 0) > 0 && card.origin === store && card.destination !== store) {
      const section = "sent" as const;
      cards.push({
        ...card,
        section,
        displayPhase: displayPhaseForSection(section),
        cardAction: cardActionFor(section, { ...card, store }),
      });
      continue;
    }
    if (card.section === "planned" && card.origin !== store) continue;
    if (
      card.section !== "planned" &&
      card.section !== "recently_returned" &&
      card.section !== "returning" &&
      card.destination !== store
    )
      continue;
    cards.push({ ...card, cardAction: cardActionFor(card.section, { ...card, store }) });
  }
  return withActivity(cards);
}

async function withActivity(cards: BoardCard[]) {
  if (!cards.length) return cards.map(card => ({ ...card, activity: null as CardActivity | null }));
  const db = getDb();
  const ids = cards.map(card => card.id);
  const handoffRows = await db.selectDistinctOn([handoffs.batchId], {
    batchId: handoffs.batchId,
    toPhase: handoffs.toPhase,
    fromPhase: handoffs.fromPhase,
    action: handoffs.action,
    at: handoffs.at,
    staffName: staff.name,
  }).from(handoffs)
    .innerJoin(staff, eq(staff.id, handoffs.staffId))
    .where(inArray(handoffs.batchId, ids))
    .orderBy(handoffs.batchId, desc(handoffs.at), desc(handoffs.id));
  const latest = new Map<string, CardActivity>(handoffRows.map(row => [row.batchId, {
    staffName: row.staffName,
    at: row.at,
    toPhase: row.toPhase,
    fromPhase: row.fromPhase,
    action: row.action,
  }]));
  const missing = cards.filter(card => !latest.has(card.id));
  const creatorIds = [...new Set(missing.map(card => card.createdBy))];
  const creators = creatorIds.length
    ? await db.select({ id: staff.id, name: staff.name }).from(staff).where(inArray(staff.id, creatorIds))
    : [];
  const creatorName = new Map(creators.map(person => [person.id, person.name]));
  return cards.map(card => ({
    ...card,
    activity: latest.get(card.id) ?? (creatorName.has(card.createdBy) ? {
      staffName: creatorName.get(card.createdBy) ?? "",
      at: card.createdAt,
      toPhase: "planned",
      fromPhase: "planned",
      action: "create",
    } : null),
  }));
}

export async function getBatch(batchId: string) {
  return getDb().transaction(
    async (tx) => {
      const [row] = await tx
        .select({ batch: batches, travel: travelPhase(batches.id) })
        .from(batches)
        .where(eq(batches.id, batchId));
      if (!row) return null;
      const { batch, travel } = row;
      const orders = await tx
        .select({
          membership: batchOrders,
          order: {
            orderNumber: centsOrders.orderNumber,
            dueAt: centsOrders.dueAt,
            customerFirstName: centsOrders.customerFirstName,
            customerLastName: centsOrders.customerLastName,
            customerLastInitial: centsOrders.customerLastInitial,
            isPersonalDetergent: centsOrders.isPersonalDetergent,
          },
        })
        .from(batchOrders)
        .innerJoin(
          centsOrders,
          and(
            eq(batchOrders.storeId, centsOrders.storeId),
            eq(batchOrders.orderNumber, centsOrders.orderNumber),
          ),
        )
        .where(and(eq(batchOrders.batchId, batchId), isNull(batchOrders.removedAt)))
        .orderBy(asc(batchOrders.orderNumber));
      const history = await tx
        .select({
          handoff: handoffs,
          staffName: staff.name,
          reason: correctionReason,
        })
        .from(handoffs)
        .innerJoin(operations, eq(operations.operationId, handoffs.operationId))
        .innerJoin(staff, eq(staff.id, handoffs.staffId))
        .where(eq(handoffs.batchId, batchId))
        .orderBy(asc(handoffs.at), asc(handoffs.orderNumber), asc(handoffs.id));
      const emptyCorrections = await listEmptyCorrections(tx, batchId);
      const phases: Counts = {};
      for (const { membership } of orders) phases[membership.phase] = (phases[membership.phase] ?? 0) + 1;
      const summary = summarize(batch, phases, travel === "received");
      return {
        batch,
        orders,
        history,
        emptyCorrections,
        travel,
        ...summary,
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
