import { displayCustomerName } from "../cents/customer-display";
import { dueLabel, parseDueInstant } from "../i18n/dates";
import type { Locale } from "../i18n";
import type { PlannedMemberResult } from "./use-batch-change";

export type PlanMember = {
  orderNumber: string;
  primary: string;
  secondary: string;
  due: string;
  dueAt: string | null;
  bags: number | null;
  detergent: boolean;
};

function byNumber(orders: PlanMember[]) {
  return [...orders].sort((a, b) => (a.orderNumber < b.orderNumber ? -1 : a.orderNumber > b.orderNumber ? 1 : 0));
}

export function refreshPlanMembers(
  rows: PlannedMemberResult[] | undefined,
  known: Map<string, PlanMember>,
  locale: Locale,
  fallback: PlanMember[] = [],
) {
  if (!rows) return fallback;
  return byNumber(
    rows.map((row) => {
      const existing = known.get(row.orderNumber);
      const name = displayCustomerName({
        firstName: row.customerFirstName,
        lastName: row.customerLastName,
        lastInitial: row.customerLastInitial,
      });
      return {
        orderNumber: row.orderNumber,
        primary: name.primary,
        secondary: name.secondary,
        due: dueLabel(locale, parseDueInstant(row.dueAt)),
        dueAt: row.dueAt,
        bags: existing?.bags ?? null,
        detergent: row.isPersonalDetergent === true,
      };
    }),
  );
}
