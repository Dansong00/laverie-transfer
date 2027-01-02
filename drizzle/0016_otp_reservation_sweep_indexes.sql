CREATE INDEX IF NOT EXISTS "otp_verify_reservations_expires_at_idx" ON "otp_verify_reservations" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "otp_verify_reservations_outcome_created_idx" ON "otp_verify_reservations" USING btree ("outcome","created_at");
