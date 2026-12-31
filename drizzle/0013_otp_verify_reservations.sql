CREATE TABLE "otp_verify_reservations" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"phone" text NOT NULL,
	"otp_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"outcome" text,
	CONSTRAINT "otp_verify_reservations_outcome_valid" CHECK ("otp_verify_reservations"."outcome" is null or "otp_verify_reservations"."outcome" in ('denied', 'approved', 'error'))
);
--> statement-breakpoint
ALTER TABLE "otp_verify_reservations" ADD CONSTRAINT "otp_verify_reservations_otp_id_otp_codes_id_fk" FOREIGN KEY ("otp_id") REFERENCES "public"."otp_codes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "otp_verify_reservations_phone_expires_idx" ON "otp_verify_reservations" USING btree ("phone","expires_at");