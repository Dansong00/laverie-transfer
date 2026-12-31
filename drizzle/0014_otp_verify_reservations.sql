-- Preview databases may already have this table from an earlier deploy of this
-- branch, when the reservation migration was recorded ahead of 0013.
CREATE TABLE IF NOT EXISTS "otp_verify_reservations" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"phone" text NOT NULL,
	"otp_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"outcome" text,
	CONSTRAINT "otp_verify_reservations_outcome_valid" CHECK ("otp_verify_reservations"."outcome" is null or "otp_verify_reservations"."outcome" in ('denied', 'approved', 'error'))
);
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "otp_verify_reservations" ADD CONSTRAINT "otp_verify_reservations_otp_id_otp_codes_id_fk" FOREIGN KEY ("otp_id") REFERENCES "public"."otp_codes"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
	WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "otp_verify_reservations_phone_expires_idx" ON "otp_verify_reservations" USING btree ("phone","expires_at");
