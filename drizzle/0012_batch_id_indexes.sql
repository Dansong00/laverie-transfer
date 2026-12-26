CREATE INDEX "batch_orders_batch_id_idx" ON "batch_orders" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "handoffs_batch_id_at_idx" ON "handoffs" USING btree ("batch_id","at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "operations_batch_id_created_at_idx" ON "operations" USING btree ("batch_id","created_at" DESC NULLS LAST);