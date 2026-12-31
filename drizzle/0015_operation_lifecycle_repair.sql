-- A preview database that applied this branch's earlier reservation migration
-- can skip 0013, because Drizzle only applies a journal entry newer than the
-- last recorded migration. Add the lifecycle columns when they are missing.
ALTER TABLE "operations" ADD COLUMN IF NOT EXISTS "succeeded" boolean;--> statement-breakpoint
ALTER TABLE "operations" ADD COLUMN IF NOT EXISTS "batch_version" integer;--> statement-breakpoint
ALTER TABLE "operations" ADD COLUMN IF NOT EXISTS "travel_to_phase" text;--> statement-breakpoint
ALTER TABLE "operations" ADD COLUMN IF NOT EXISTS "correction_from_phase" text;--> statement-breakpoint
ALTER TABLE "operations" ADD COLUMN IF NOT EXISTS "correction_order_count" integer;--> statement-breakpoint
ALTER TABLE "operations" ADD COLUMN IF NOT EXISTS "correction_reason" text;--> statement-breakpoint
UPDATE "operations"
SET
  "succeeded" = ("result"->>'ok') = 'true',
  "batch_version" = CASE
    WHEN ("result"->>'ok') = 'true' THEN
      CASE
        WHEN ("result"#>>'{result,version}') ~ '^-?[0-9]+$' THEN
          CASE
            WHEN ("result"#>>'{result,version}')::numeric BETWEEN -2147483648 AND 2147483647
              THEN ("result"#>>'{result,version}')::integer
            ELSE NULL
          END
        ELSE NULL
      END
    ELSE NULL
  END,
  "travel_to_phase" = CASE
    WHEN ("result"->>'ok') IS DISTINCT FROM 'true' THEN NULL
    WHEN "kind" = 'send' THEN 'sent'
    WHEN "kind" = 'receive' THEN 'received'
    WHEN "kind" = 'correctTravelPhase' THEN "result"#>>'{result,correction,toPhase}'
    ELSE NULL
  END,
  "correction_from_phase" = CASE
    WHEN ("result"->>'ok') = 'true' THEN "result"#>>'{result,correction,fromPhase}'
    ELSE NULL
  END,
  "correction_order_count" = CASE
    WHEN ("result"->>'ok') = 'true' THEN
      CASE
        WHEN ("result"#>>'{result,correction,orderCount}') ~ '^-?[0-9]+$' THEN
          CASE
            WHEN ("result"#>>'{result,correction,orderCount}')::numeric BETWEEN -2147483648 AND 2147483647
              THEN ("result"#>>'{result,correction,orderCount}')::integer
            ELSE NULL
          END
        ELSE NULL
      END
    ELSE NULL
  END,
  "correction_reason" = CASE
    WHEN ("result"->>'ok') = 'true' THEN "result"#>>'{result,correction,reason}'
    ELSE NULL
  END
WHERE "succeeded" IS NULL AND "result" ? 'ok';
