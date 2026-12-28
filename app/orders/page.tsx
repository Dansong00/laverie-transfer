import { LaundryEmpty } from "../ui/laundry-empty";
import { OrdersLoading } from "./orders-loading";
import { OrderNumber } from "../ui/order-number";
import { AppHeader } from "../ui/app-header";
import { BackButton } from "../ui/back-button";
import { Toast } from "../ui/toast";
import { sentBatchesAt, contentsHistory } from "../../transfer/contents";
import { plannedBatches, plannedMemberDetails } from "../../transfer/planned";
import { BatchEditor, type PlanOrder } from "./batch-editor";
import { Planner } from "./planner";
import { RememberBoard } from "../board/remember-board";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { displayCustomerName } from "../../cents/customer-display";
import { listEligibleOrders } from "../../db/eligible-orders";
import { stores } from "../../db/stores";
import { dueLabel, formatLocalDate } from "../../i18n/dates";
import { t, type Locale } from "../../i18n";
import { requestLocale, requestProfile } from "../../staff/request-profile";

function toPlanOrder(locale: Locale, order: {
  orderNumber: string;
  dueAt: Date | null;
  customerFirstName: string | null;
  customerLastName: string | null;
  customerLastInitial: string | null;
  isPersonalDetergent: boolean | null;
}): PlanOrder {
  const name = displayCustomerName({
    firstName: order.customerFirstName,
    lastName: order.customerLastName,
    lastInitial: order.customerLastInitial,
  });
  return {
    orderNumber: order.orderNumber,
    primary: name.primary,
    secondary: name.secondary,
    due: dueLabel(locale, order.dueAt),
    dueAt: order.dueAt ? order.dueAt.toISOString() : null,
    bags: null,
    detergent: order.isPersonalDetergent === true,
  };
}

function NameLines({ name }: { name: ReturnType<typeof displayCustomerName> }) {
  if (!name.primary && !name.secondary) return null;
  return <span className="customer-name">
    {name.primary && <span className="name-primary">{name.primary}</span>}
    {name.secondary && <span className="name-secondary">{name.secondary}</span>}
  </span>;
}

export default async function Orders(props: PageProps<"/orders">) {
  const locale = await requestLocale();
  return (
    <Suspense fallback={<OrdersLoading locale={locale} />}>
      <EligibleOrders {...props} locale={locale} />
    </Suspense>
  );
}

async function EligibleOrders({ searchParams, locale }: PageProps<"/orders"> & { locale: Locale }) {
  const actor = await requestProfile();
  if (!actor) redirect("/");
  const query = await searchParams;
  const store = query.store ?? "soho";
  if (store !== "soho" && store !== "east_village") notFound();
  const [orders, plans, trips] = await Promise.all([
    listEligibleOrders(store),
    plannedBatches(store),
    sentBatchesAt(store),
  ]);
  const listedTrips = trips.filter((t) => !t.confirmedEmpty);
  const trip = trips.find((t) => t.id === query.contents);
  if (query.contents && !trip) notFound();
  const history = trip ? await contentsHistory(trip.id) : undefined;
  const plan = plans.find((batch) => batch.id === query.batch);
  if (query.batch && !plan) redirect("/orders?store=" + store);
  if (plan) {
    const destination = store === "soho" ? "east_village" : "soho";
    const details = await plannedMemberDetails(plan.id);
    const savedAgain = query.saved === "again" ? t(locale, "alreadySaved") : "";
    return <>
      <RememberBoard store={store} />
      <AppHeader actor={actor} locale={locale} store={store} />
      <div className={store === "soho" ? "store-soho" : "store-ev"}>
        <div className="store-band" />
        {savedAgain && <Toast message={savedAgain} />}
        <BatchEditor
          key={`${plan.id}:${plan.version}`}
          locale={locale}
          staffId={actor.staffId}
          origin={store}
          storeName={stores[store]}
          destinationName={stores[destination]}
          plan={plan}
          members={details.map((order) => toPlanOrder(locale, order))}
          eligible={orders.map((order) => toPlanOrder(locale, order))}
        />
      </div>
    </>;
  }

  const origin = trip ? (trip.origin === "east_village" ? "east_village" : "soho") : store;
  const count = trip ? history?.members.filter(member => !member.removedAt).length : undefined;
  const sentMessage = typeof query.sent === "string" ? t(locale, "ordersSentStatus", { batch: query.sent }) : "";

  return (
    <>
      <RememberBoard store={store} />
      <AppHeader actor={actor} locale={locale} store={store} />
      <div className={store === "soho" ? "store-soho" : "store-ev"}>
        <div className="store-band" />
        <main className="e2e-body orders-screen">
          <div className="back-row">
            <BackButton href={`/board?store=${store}${trip ? "&batch=" + encodeURIComponent(trip.id) : ""}`}
              label={t(locale, "batchStoreBoard", { store: stores[store] })} />
          </div>
          <h1 className="flow-title">{trip?.id ?? t(locale, "boardCreateTransfer")}</h1>
          <p className="flow-sub">
            {stores[origin]} → {stores[origin === "soho" ? "east_village" : "soho"]}
            {count !== undefined && <> · {t(locale, count === 1 ? "boardOneOrder" : "boardManyOrders", { count })}</>}
          </p>
          <Toast message={sentMessage || (query.saved === "again" ? t(locale, "alreadySaved") : "")}
            detail={sentMessage && query.saved === "again" ? t(locale, "alreadySaved") : undefined} />
          <Planner
            key={JSON.stringify([store, trip?.id, trip?.version, trip ? actor.role : null])}
            eligibleNumbers={trip ? [] : orders.map(order => order.orderNumber)}
            locale={locale}
            trip={
              trip && history
                ? { ...trip, origin, ...history }
                : undefined
            }
            admin={actor.role === "admin"}
            staffId={actor.staffId}
            origin={store}
            storeName={stores[store]}
          >
            <section className="card orders-card">
              {orders.length > 0 && <h2 className="group-label">{t(locale, "ordersEligibleAt", { store: stores[store] })}</h2>}
              {orders.length === 0 ? (
                <LaundryEmpty kind="orders" locale={locale} store={stores[store]} />
              ) : (
                <ul>
                  {orders.map((order) => (
                    <li key={order.orderNumber}>
                      <label className="order-row selectable">
                        <input aria-label={"#" + order.orderNumber} className="check" type="checkbox" name="add" value={order.orderNumber} />
                        <OrderNumber className="onum" value={order.orderNumber} />
                        <NameLines name={displayCustomerName({
                          firstName: order.customerFirstName,
                          lastName: order.customerLastName,
                          lastInitial: order.customerLastInitial,
                        })} />
                        {order.isPersonalDetergent && <span className="badge badge-hold">{t(locale, "personalDetergent")}</span>}
                        <small className="due">
                          {order.dueAt ? (
                            <time dateTime={order.dueAt.toISOString()}>{t(locale, "ordersDue", { date: formatLocalDate(locale, order.dueAt) })}</time>
                          ) : t(locale, "ordersNoDueDate")}
                        </small>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </Planner>
          {listedTrips.length > 0 && (
            <section className="card orders-card">
              <h2 className="group-label">{t(locale, "ordersSentTo", { store: stores[store] })}</h2>
              <ul>
                {listedTrips.map((trip) => (
                  <li key={trip.id}>
                    <Link className="orders-link" href={`/orders?store=${store}&contents=${trip.id}`}>{trip.id}</Link>
                    {trip.changed && <> · {t(locale, "contentsChanged")}</>}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {trip && <Link className="orders-link" href={`/orders?store=${store}`}>{t(locale, "ordersBackToEligible")}</Link>}
          {plans.length > 0 && (
            <section className="card orders-card">
              <h2 className="group-label">{t(locale, "ordersPlannedBatches")}</h2>
              <ul>
                {plans.map((batch) => (
                  <li key={batch.id}>
                    <Link className="orders-link" href={`/orders?store=${store}&batch=${batch.id}`}>{batch.id}</Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <nav className="switch" aria-label={t(locale, "store")}>
            {Object.entries(stores).map(([id, name]) => (
              <Link key={id} href={`/orders?store=${id}`} aria-current={id === store ? "page" : undefined}>{name}</Link>
            ))}
          </nav>
        </main>
      </div>
    </>
  );
}
