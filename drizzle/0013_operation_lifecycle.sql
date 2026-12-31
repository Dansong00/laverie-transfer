-- Additive lifecycle columns on operations. Old app versions ignore them.
-- Production deploys run this migration automatically.
ALTER TABLE "operations" ADD COLUMN "succeeded" boolean;--> statement-breakpoint
ALTER TABLE "operations" ADD COLUMN "batch_version" integer;--> statement-breakpoint
ALTER TABLE "operations" ADD COLUMN "travel_to_phase" text;--> statement-breakpoint
ALTER TABLE "operations" ADD COLUMN "correction_from_phase" text;--> statement-breakpoint
ALTER TABLE "operations" ADD COLUMN "correction_order_count" integer;--> statement-breakpoint
ALTER TABLE "operations" ADD COLUMN "correction_reason" text;--> statement-breakpoint
-- Backfill typed lifecycle facts from historical API result JSON.
-- transfer/historical-operation-result.ts remains the compatibility read for
-- any row this update cannot fill, including rows written by the previous
-- app version during a rolling deploy. Retire that module after every
-- completed batch operation has succeeded IS NOT NULL.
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
WHERE "result" ? 'ok';
