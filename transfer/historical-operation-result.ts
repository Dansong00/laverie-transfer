import { sql } from "drizzle-orm";
import { operations } from "../db/schema";

// Compatibility read for operations rows that still only have the historical
// API result JSON: succeeded / batch_version / travel_to_phase / correction_*
// are null. New writes fill those typed columns, and migration 0013 backfills
// existing rows. Retire this module after every remaining reader uses the
// typed columns and no operations row still has succeeded IS NULL with a
// completed batch result.

export const historicalOperationSucceeded = sql<boolean>`${operations.result}->>'ok' = 'true'`;

export const historicalBatchVersion = sql<number>`(${operations.result} #>> '{result,version}')::integer`;

export const historicalTravelToPhase = sql<string>`case ${operations.kind}
  when 'send' then 'sent'
  when 'receive' then 'received'
  else ${operations.result} #>> '{result,correction,toPhase}'
end`;

export const historicalCorrectionFromPhase = sql<string | null>`${operations.result} #>> '{result,correction,fromPhase}'`;

export const historicalCorrectionOrderCount = sql<
  string | null
>`${operations.result} #>> '{result,correction,orderCount}'`;

export const historicalCorrectionReason = sql<string | null>`${operations.result} #>> '{result,correction,reason}'`;
