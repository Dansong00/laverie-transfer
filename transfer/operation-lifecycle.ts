import { sql } from "drizzle-orm";
import { operations } from "../db/schema";
import {
  historicalBatchVersion,
  historicalCorrectionFromPhase,
  historicalCorrectionOrderCount,
  historicalCorrectionReason,
  historicalOperationSucceeded,
  historicalTravelToPhase,
} from "./historical-operation-result";

export const operationSucceeded = sql<boolean>`coalesce(${operations.succeeded}, ${historicalOperationSucceeded})`;

export const operationBatchVersion = sql<number>`coalesce(${operations.batchVersion}, ${historicalBatchVersion})`;

export const operationTravelToPhase = sql<string>`coalesce(${operations.travelToPhase}, ${historicalTravelToPhase})`;

export const correctionFromPhase = sql<
  string | null
>`coalesce(${operations.correctionFromPhase}, ${historicalCorrectionFromPhase})`;

export const correctionOrderCount = sql<
  number | null
>`coalesce(${operations.correctionOrderCount}, (${historicalCorrectionOrderCount})::integer)`;

export const correctionReason = sql<
  string | null
>`coalesce(${operations.correctionReason}, ${historicalCorrectionReason})`;

type CorrectionWrite = {
  fromPhase: string;
  toPhase: string;
  reason: string;
  orderCount: number;
};

export function lifecycleWrite(
  kind: string,
  outcome:
    | { ok: true; result: { version: number; correction?: CorrectionWrite } }
    | { ok: false },
) {
  if (!outcome.ok) return { succeeded: false as const };
  const correction = outcome.result.correction;
  return {
    succeeded: true as const,
    batchVersion: outcome.result.version,
    travelToPhase: travelToPhaseFor(kind, correction),
    correctionFromPhase: correction?.fromPhase ?? null,
    correctionOrderCount: correction?.orderCount ?? null,
    correctionReason: correction?.reason ?? null,
  };
}

function travelToPhaseFor(kind: string, correction: CorrectionWrite | undefined) {
  if (kind === "send") return "sent";
  if (kind === "receive") return "received";
  if (kind === "correctTravelPhase") return correction?.toPhase ?? null;
  return null;
}
