import { sql } from "drizzle-orm";
import { openTransferStatuses } from "./statuses";

const knownStores = new Set(["soho", "east_village"]);

export function storeMapping() {
  const raw: unknown = JSON.parse(process.env.CENTS_STORE_ALLOWLIST ?? "");
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Invalid Cents store mapping");
  }
  const mapping = new Map<string, string>();
  for (const [store, id] of Object.entries(raw)) {
    if (!knownStores.has(store) || (typeof id !== "string" && typeof id !== "number")
      || !String(id).trim() || mapping.has(String(id))) {
      throw new Error("Invalid Cents store mapping");
    }
    mapping.set(String(id), store);
  }
  return mapping;
}

// Both writers use the external store ID so a webhook can race the first import.
export function orderLock(storeHint: string | null, orderNumber: string | null) {
  return sql`select pg_advisory_xact_lock(hashtextextended(
    jsonb_build_array(${storeHint}::text, cents_order_identity(${orderNumber}::text))::text, 0))`;
}

export function orderCode(value: unknown) {
  if (typeof value === "number" && Number.isSafeInteger(value)) return String(value);
  if (typeof value !== "string") return null;
  return value.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "") || null;
}

export type CustomerNameParts = {
  firstName?: string;
  lastName?: string;
  lastInitial?: string;
};

// Both writers share this so a webhook and a backfill store the same name.
// lastName is the trimmed full last name. A blank last name stores nothing,
// because a one-letter stand-in would look like a real surname.
function presentName(value: unknown) {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed || undefined;
}

export function customerName(first: unknown, last: unknown): CustomerNameParts {
  const firstName = presentName(first);
  const lastName = presentName(last);
  return {
    firstName,
    lastName,
    lastInitial: lastName ? Array.from(lastName)[0] : undefined,
  };
}

// Start with statuses covered by webhook fixtures/tests. Extend only with a
// confirmed mapping from a Cents export to a webhook status.
const statuses = new Map(Object.entries({
  SUBMITTED: "SUBMITTED", IN_PROGRESS: "IN_PROGRESS", READY_FOR_PICKUP: "READY_FOR_PICKUP",
  COMPLETED: "COMPLETED", COMPLETE: "COMPLETED", CANCELLED: "CANCELLED", CANCELED: "CANCELLED",
}));

export function mappedStatus(value: string) {
  return statuses.get(value.trim().toUpperCase().replace(/[\s-]+/g, "_"));
}

const openStatuses = new Set<string>(openTransferStatuses);

export function isTerminalStatus(value: string | undefined) {
  if (!value) return false;
  const canonical = mappedStatus(value);
  return canonical !== undefined && !openStatuses.has(canonical);
}
