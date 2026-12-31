import { listEligibleOrders } from "../../db/eligible-orders";
import type { StoreId } from "../../db/stores";
import { contentsHistory, sentBatchesAt } from "../../transfer/contents";
import { plannedBatches, plannedMemberDetails } from "../../transfer/planned";

export type OrdersViewQuery = {
  batch?: string | string[];
  contents?: string | string[];
};

type EligibleOrder = Awaited<ReturnType<typeof listEligibleOrders>>[number];
type PlannedBatch = Awaited<ReturnType<typeof plannedBatches>>[number];
type SentTrip = Awaited<ReturnType<typeof sentBatchesAt>>[number];
type ContentsHistory = Awaited<ReturnType<typeof contentsHistory>>;
type PlanMember = Awaited<ReturnType<typeof plannedMemberDetails>>[number];

export type OrdersViewData =
  | { kind: "notFound" }
  | { kind: "redirect"; href: string }
  | { kind: "plan"; orders: EligibleOrder[]; plan: PlannedBatch; details: PlanMember[] }
  | { kind: "list"; orders: EligibleOrder[]; plans: PlannedBatch[]; trips: SentTrip[] }
  | {
      kind: "contents";
      orders: EligibleOrder[];
      plans: PlannedBatch[];
      trips: SentTrip[];
      trip: SentTrip;
      history: ContentsHistory;
    };

function requested(value: string | string[] | undefined) {
  return Boolean(value);
}

export async function loadOrdersView(store: StoreId, query: OrdersViewQuery): Promise<OrdersViewData> {
  const wantsContents = requested(query.contents);
  const wantsPlan = requested(query.batch);
  // Mixed query strings keep both lookups so the existing 404 and redirect checks stay in order.
  const loadEligible = !wantsContents || wantsPlan;
  const loadTrips = !wantsPlan || wantsContents;

  const [orders, plans, trips] = await Promise.all([
    loadEligible ? listEligibleOrders(store) : Promise.resolve([] as EligibleOrder[]),
    plannedBatches(store),
    loadTrips ? sentBatchesAt(store) : Promise.resolve([] as SentTrip[]),
  ]);

  const trip = wantsContents ? trips.find((item) => item.id === query.contents) : undefined;
  if (wantsContents && !trip) return { kind: "notFound" };

  const plan = wantsPlan ? plans.find((batch) => batch.id === query.batch) : undefined;
  if (wantsPlan && !plan) return { kind: "redirect", href: "/orders?store=" + store };

  if (plan) {
    const details = await plannedMemberDetails(plan.id);
    return { kind: "plan", orders, plan, details };
  }

  if (trip) {
    const history = await contentsHistory(trip.id);
    return { kind: "contents", orders, plans, trips, trip, history };
  }

  return { kind: "list", orders, plans, trips };
}
