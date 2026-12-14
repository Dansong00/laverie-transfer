import { HistoryTimeline, OrderHistory, latestEvent } from "../ui/history-timeline";
import { OrderSheet } from "../ui/order-sheet";
import { BackButton } from "../ui/back-button";
import { Banner } from "../ui/banner";
import { Toast } from "../ui/toast";
import { AppHeader } from "../ui/app-header";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { dueLabel, formatLocalDate, isOverdue } from "../../i18n/dates";
import { t, type Locale } from "../../i18n";
import { phaseLabel } from "../../i18n/transfer";
import { displayCustomerName } from "../../cents/customer-display";
import { stores, type StoreId } from "../../db/eligible-orders";
import { boardSections } from "../../db/schema";
import { staffLabel } from "../../staff/label";
import { requestLocale, requestProfile } from "../../staff/request-profile";
import { getStaffPreferences } from "../../staff/preferences";
import { getBatch, listBatchesForStore, type Section } from "../../transfer/board";
import { BatchCard } from "./batch-card";
import { BoardChanges, TravelCorrection, StoreButton } from "./store-actions";
import { BoardRefresh, SectionFilter } from "./controls";

function sectionLabel(locale: Locale, section: Section) {
  switch (section) {
    case "arriving":
      return t(locale, "boardArriving");
    case "returning":
      return t(locale, "boardReturning");
    case "recently_returned":
      return t(locale, "boardRecentlyReturned");
    default:
      return phaseLabel(locale, section);
  }
}

export default async function BoardPage(props: PageProps<"/board">) {
  const locale = await requestLocale();
  return (
    <Suspense fallback={<p>{t(locale, "boardLoading")}</p>}>
      <Board {...props} locale={locale} />
    </Suspense>
  );
}

async function Board({ searchParams, locale }: PageProps<"/board"> & { locale: Locale }) {
  const actor = await requestProfile();
  if (!actor) redirect("/");
  const query = await searchParams;
  const store = query.store ?? "soho";
  if (store !== "soho" && store !== "east_village") notFound();
  if (query.batch && typeof query.batch !== "string") notFound();
  return (
    <>
      <AppHeader actor={actor} locale={locale} store={store} />
      <main className={`${query.batch ? "e2e-page batch-screen" : "board-list"} ${store === "soho" ? "store-soho" : "store-ev"}`}
        data-screen={query.batch ? "batch-detail" : undefined}>
        <BoardRefresh />
        {!query.batch && <h1 className="sr-only">{t(locale, "board")}</h1>}
        {typeof query.sent === "string" && !query.batch && <Toast message={t(locale, "ordersSentStatus", { batch: query.sent })} />}
        <BoardChanges locale={locale} key={actor.staffId + store + (query.batch ?? "")} staffId={actor.staffId} store={store}
          batchId={query.batch} replayed={query.saved === "again"}>
          {query.batch ? (
            <BatchDetail locale={locale} id={query.batch} store={store} admin={actor.role === "admin"} />
          ) : (
            <Sections locale={locale} store={store} staffId={actor.staffId} />
          )}
        </BoardChanges>
      </main>
    </>
  );
}

async function boardSnapshot(store: StoreId, staffId: string) {
  const [cards, visible] = await Promise.all([listBatchesForStore(store), getStaffPreferences(staffId)]);
  return { cards, visible, updatedAt: Date.now() };
}

async function Sections({ store, staffId, locale }: { store: StoreId; staffId: string; locale: Locale }) {
  const { cards, visible, updatedAt } = await boardSnapshot(store, staffId);
  const sentItems = cards.filter(card => card.section === "sent");
  const sent = {
    id: "sent" as const,
    name: t(locale, "phaseSent"),
    content: sentItems.length ? <ul className="bt-grid">
      {sentItems.map(card => <BatchCard key={card.id} card={card} store={store} locale={locale} />)}
    </ul> : <p className="empty-group r5-none">{t(locale, "boardNothingOnTheWay")}</p>,
  };
  const groups = boardSections.flatMap(id => {
    const items = cards.filter(card => card.section === id);
    const content = items.length ? <ul className="bt-grid">
      {items.map(card => <BatchCard key={card.id} card={card} store={store} locale={locale} />)}
    </ul> : <p className="empty-group">{t(locale, "boardNoBatches")}</p>;
    const group = { id, name: sectionLabel(locale, id), content };
    return id === "arriving" ? [sent, group] : [group];
  });
  return <SectionFilter groups={groups} visible={visible} staffId={staffId}
    store={store} names={stores} locale={locale} updatedAt={updatedAt} />;
}

async function BatchDetail({ id, store, admin, locale }: {
  id: string;
  store: StoreId;
  admin: boolean;
  locale: Locale;
}) {
  const detail = await getBatch(id);
  if (!detail || ![detail.origin, detail.destination].includes(store)) notFound();
  const { section, orders, history } = detail;
  const origin = detail.origin as StoreId;
  if (section === "planned") {
    redirect(store === origin
      ? `/orders?store=${store}&batch=${encodeURIComponent(id)}`
      : `/board?store=${store}`);
  }
  const command = { kind: "runAction", origin, store, batchId: id, expectedVersion: detail.version } as const;
  const waiting = orders
    .filter(({ membership }) => membership.active && membership.phase === "received")
    .map(({ order }) => ({ storeId: origin, orderNumber: order.orderNumber }));
  const processing = orders
    .filter(({ membership }) => membership.active && membership.phase === "processing")
    .map(({ order }) => ({ storeId: origin, orderNumber: order.orderNumber }));
  const atDestination = detail.destination === store && !detail.batch.cancelledAt;
  const correction = { origin, batchId: id, expectedVersion: detail.version };
  const travel = detail.travel;
  const canCorrectTravel =
    admin &&
    !detail.batch.cancelledAt &&
    (travel === "sent" || travel === "received") &&
    orders.every(({ membership }) => membership.active && membership.phase === travel);
  const progress = section === "recently_returned"
    ? t(locale, "boardReturnedCount", { count: detail.phaseCounts.returned ?? 0, total: detail.total })
    : section === "returning" ? t(locale, "boardReturningCount", { total: detail.total })
    : t(locale, "boardReadyCount", { count: detail.ready, total: detail.total });
  const canCheck = atDestination && !!section && section !== "returning" && section !== "recently_returned";
  const destinationName = stores[detail.destination as StoreId];
  const showCount = section === "received" || section === "processing" || section === "ready_for_return" || section === "returning" || section === "recently_returned";
  const chipPhase = detail.derivedPhase ?? section;
  const listed = orders.map(({ membership, order }) => ({
    number: order.orderNumber,
    name: displayCustomerName({
      firstName: order.customerFirstName,
      lastName: order.customerLastName,
      lastInitial: order.customerLastInitial,
    }).primary,
    phase: membership.phase,
  }));
  let dock: { node: ReactNode } | null = null;
  if (atDestination && section === "arriving") {
    dock = { node: <StoreButton className="dock-btn" label={t(locale, "boardMarkBatchReceived")} prompt={t(locale, "boardReceiveAll", { count: detail.total, batch: id, store: stores[store] })} orders={listed} command={{ ...command, action: "receive" }} /> };
  } else if (atDestination && processing.length > 0) {
    dock = { node: <StoreButton className="dock-btn" label={t(locale, "boardMarkRemainingReady", { count: processing.length })} command={{ ...command, action: "markReady", orderKeys: processing }} /> };
  } else if (atDestination && waiting.length > 1) {
    dock = { node: <StoreButton className="dock-btn" label={t(locale, "boardStartProcessingMany", { count: waiting.length })} command={{ ...command, action: "startProcessing", orderKeys: waiting }} /> };
  } else if (atDestination && section === "ready_for_return" && !detail.contentsChanged) {
    dock = { node: <StoreButton className="dock-btn" label={t(locale, "boardSendReturn")} command={{ ...command, action: "sendReturn" }} /> };
  } else if (store === origin && section === "returning") {
    dock = { node: <StoreButton className="dock-btn" label={t(locale, "boardAcknowledgeReturn")} command={{ ...command, action: "acknowledgeReturn" }} /> };
  }
  const hint = atDestination && detail.total > 0 && (section === "received" || section === "processing")
    ? t(locale, "boardSendReturnHint", { total: detail.total }) : "";
  const firstReady = orders.find(({ membership }) => membership.phase === "ready_for_return")?.order.orderNumber;
  return <>
    <div className="store-band" />
    <div className={`e2e-body${dock || hint ? " has-dock" : ""}`}>
      <div className="back-row"><BackButton href={"/board?store=" + store}
        label={t(locale, "batchStoreBoard", { store: stores[store] })}
        ariaLabel={t(locale, "boardBackToStore", { store: stores[store] })} /></div>
      <div className="bd-head">
        <h1 className="flow-title">{id}</h1>
        {chipPhase && <span className={`badge badge-${chipPhase === "ready_for_return" ? "ready" : String(chipPhase).replaceAll("_", "-")}`}>{phaseLabel(locale, chipPhase)}</span>}
        {!chipPhase && <span className="badge">{t(locale, detail.batch.cancelledAt ? "boardCancelled" : "boardNoRemaining")}</span>}
      </div>
      <p className="meta-line">
        <span className="route">{stores[origin]} <span className="arrow">→</span> {destinationName}</span>
        <span>{t(locale, detail.total === 1 ? "boardOneOrder" : "boardManyOrders", { count: detail.total })}</span>
      </p>
      {section && travel !== "sent" && <p className="lock-line">
        <span className="lock-lbl"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 018 0v3" /></svg>{t(locale, "batchLocked")}</span>
        <span className="lock-why">{t(locale, "batchLockedShort")}</span>
      </p>}
      {showCount && <div className="prog" role="img" aria-label={progress}>
        <div className="prog-top"><span>{progress}</span></div>
        {detail.total > 0 && <div className="prog-bar" aria-hidden="true">
          {Array.from({ length: detail.total }, (_, index) => <i key={index} className={index < detail.ready ? "on" : undefined} />)}
        </div>}
      </div>}
      {detail.contentsChanged && <Banner>{t(locale, "contentsChanged")}</Banner>}
      <div className="card ords">
        <h2 className="group-label">{t(locale, "boardOrders")}</h2>
        {orders.length && !detail.batch.cancelledAt ? orders.map(({ membership, order }) => {
          const { orderNumber, customerFirstName, customerLastName, customerLastInitial } = order;
          const phase = membership.phase;
          const editable = atDestination && membership.active;
          const orderKey = { storeId: origin, orderNumber };
          const action = phase === "received" ? "startProcessing" : "markReady";
          const orderHistory = history.filter(entry => entry.handoff.orderNumber === orderNumber);
          const newest = [...orderHistory].reverse().find(entry => entry.handoff.action !== "correctSentMembership");
          const event = newest ? latestEvent(locale, newest, origin, detail.destination) : null;
          return <OrderSheet key={membership.id} locale={locale} number={orderNumber}
            name={displayCustomerName({ firstName: customerFirstName, lastName: customerLastName, lastInitial: customerLastInitial })}
            origin={stores[origin]} destination={destinationName} batch={id} phase={phase}
            detergent={order.isPersonalDetergent === true}
            due={phase === "sent" ? dueLabel(locale, order.dueAt) : undefined}
            overdue={phase === "sent" && isOverdue(order.dueAt ? order.dueAt.toISOString() : null)}
            showReturnHint={orderNumber === firstReady}
            ready={detail.ready} total={detail.total}
            latest={event ? { who: event.who, verb: event.verb, store: event.store } : undefined} latestTime={event?.time}
            advance={editable && (phase === "received" || phase === "processing") ? { ...command, action, orderKeys: [orderKey] } : undefined}
            back={editable && (phase === "processing" || phase === "ready_for_return") ? { ...correction, kind: "stepBackOrder", store, orderKey } : undefined}>
            <OrderHistory locale={locale} phase={phase} origin={origin} destination={detail.destination}
              entries={orderHistory} />
          </OrderSheet>;
        }) : <p className="empty-group">{t(locale, "boardNoRemainingSentence")}</p>}
      </div>
      <HistoryTimeline locale={locale} origin={origin} destination={detail.destination} entries={history}
        currentPhases={section ? orders.length ? orders.map(item => item.membership.phase) : [travel ?? "planned"] : []} />
      {detail.emptyCorrections.length > 0 && <section>
        <h2 className="group-label">{t(locale, "emptyCorrections")}</h2>
        {detail.emptyCorrections.map(c => <div className="correction-callout" key={c.operationId}>
          <strong>{phaseLabel(locale, c.fromPhase)} → {phaseLabel(locale, c.toPhase)}</strong> · {c.reason}
          <small>{staffLabel(c.staffName)} · {formatLocalDate(locale, c.at)}</small>
          <small className="op-id">{t(locale, "operationIdLabel", { id: c.operationId })}</small>
        </div>)}
      </section>}
      {(canCheck || canCorrectTravel || (atDestination && waiting.length > 1 && processing.length > 0)) && <div className="btn-row secondary-actions">
        {atDestination && waiting.length > 1 && processing.length > 0 && <StoreButton outline label={t(locale, "boardStartProcessingMany", { count: waiting.length })} command={{ ...command, action: "startProcessing", orderKeys: waiting }} />}
        {canCheck && <Link className="btn btn-outline" href={`/orders?store=${store}&contents=${encodeURIComponent(id)}`}>{t(locale, "boardCheckSent")}</Link>}
        {canCorrectTravel && <TravelCorrection key={detail.version} command={{ ...correction, kind: "correctTravelPhase" }}
          label={t(locale, travel === "sent" ? "boardBackToPlanned" : "boardBackToSent")} />}
      </div>}
      {(dock || hint) && <div className="dock-pin">
        {dock?.node}
        {hint && <p className="btn-hint">{hint}</p>}
      </div>}
    </div>
  </>;
}
