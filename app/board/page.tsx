import { Toast } from "../ui/toast";
import { AppHeader } from "../ui/app-header";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { t, type Locale } from "../../i18n";
import { phaseLabel } from "../../i18n/transfer";
import { stores, type StoreId } from "../../db/stores";
import { boardSectionChoices } from "../../db/schema";
import { requestBoardSections, requestLocale, requestProfile } from "../../staff/request-profile";
import { getBatch, listBatchesForStore, type Section } from "../../transfer/board";
import { toBoardSnapshot } from "../../transfer/board-snapshot";
import { BatchCard } from "./batch-card";
import { BoardChanges } from "./store-actions";
import { BoardRefresh, SectionFilter } from "./controls";
import { RememberBoard } from "./remember-board";
import { BatchDetail as BatchDetailScreen } from "./batch-detail";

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
    <Suspense fallback={<p role="status">{t(locale, "boardLoading")}</p>}>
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
      <RememberBoard store={store} />
      <AppHeader actor={actor} locale={locale} store={store} />
      <main className={`${query.batch ? "e2e-page batch-screen" : "board-list"} ${store === "soho" ? "store-soho" : "store-ev"}`}
        data-screen={query.batch ? "batch-detail" : undefined}>
        <BoardRefresh />
        {!query.batch && <h1 className="sr-only">{t(locale, "board")}</h1>}
        {typeof query.sent === "string" && !query.batch && <Toast message={t(locale, "ordersSentStatus", { batch: query.sent })} />}
        <BoardChanges locale={locale} key={actor.staffId + store + (query.batch ?? "")} staffId={actor.staffId} store={store}
          batchId={query.batch} replayed={query.saved === "again"}>
          {query.batch ? (
            <BatchDetail locale={locale} id={query.batch} store={store} admin={actor.role === "admin"} staffId={actor.staffId} />
          ) : (
            <Sections locale={locale} store={store} staffId={actor.staffId} />
          )}
        </BoardChanges>
      </main>
    </>
  );
}

async function boardSnapshot(store: StoreId) {
  const [cards, visible] = await Promise.all([listBatchesForStore(store), requestBoardSections()]);
  return { cards, visible, updatedAt: Date.now() };
}

async function Sections({ store, staffId, locale }: { store: StoreId; staffId: string; locale: Locale }) {
  const { cards, visible, updatedAt } = await boardSnapshot(store);
  const groups = boardSectionChoices.map(id => {
    const items = cards.filter(card => card.section === id);
    const content = items.length ? <ul className="bt-grid">
      {items.map(card => <BatchCard key={card.id} card={card} store={store} locale={locale} />)}
    </ul> : <p className="empty-group">{t(locale, "boardNoBatches")}</p>;
    return { id, count: items.length, name: sectionLabel(locale, id), content };
  });
  return <SectionFilter groups={groups} visible={visible} staffId={staffId}
    store={store} names={stores} locale={locale} updatedAt={updatedAt} />;
}

async function BatchDetail({ id, store, admin, locale, staffId }: {
  id: string;
  store: StoreId;
  admin: boolean;
  locale: Locale;
  staffId: string;
}) {
  const detail = await getBatch(id);
  if (!detail || ![detail.origin, detail.destination].includes(store)) notFound();
  const origin = detail.origin as StoreId;
  if (detail.section === "planned") {
    redirect(store === origin
      ? `/orders?store=${store}&batch=${encodeURIComponent(id)}`
      : `/board?store=${store}`);
  }
  return <BatchDetailScreen locale={locale} store={store} admin={admin} staffId={staffId} initial={toBoardSnapshot(detail)} />;
}
