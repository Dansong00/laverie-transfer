import Link from "next/link";
import { stores, type StoreId } from "../../db/eligible-orders";
import { t, type Locale } from "../../i18n";
import { formatEasternTime } from "../../i18n/dates";
import { phaseLabel } from "../../i18n/transfer";
import type { listBatchesForStore } from "../../transfer/board";
import { staffLabel } from "../../staff/label";
import { StoreButton } from "./store-actions";

type Card = Awaited<ReturnType<typeof listBatchesForStore>>[number];

function slug(phase: string) {
  return phase.replaceAll("_", "-");
}

function actorTime(locale: Locale, name: string, time: string) {
  const [before, after = ""] = t(locale, "boardByActor", { name, time: "\u0000" }).split("\u0000");
  return <>{before}<span className="bt-when">{time}</span>{after}</>;
}

export function BatchCard({ card, store, locale }: { card: Card; store: StoreId; locale: Locale }) {
  const detailHref = `/board?store=${store}&batch=${encodeURIComponent(card.id)}`;
  const editorHref = `/orders?store=${store}&batch=${encodeURIComponent(card.id)}`;
  const plannedHere = card.section === "planned" && card.origin === store;
  const href = plannedHere ? editorHref : detailHref;
  const phase = card.derivedPhase ?? "planned";
  const origin = card.origin as StoreId;
  const destination = card.destination as StoreId;
  const command = { kind: "runAction" as const, origin, store, batchId: card.id, expectedVersion: card.version };
  const mixed = card.ready > 0 && card.ready < card.total;
  const actor = card.activity ? staffLabel(card.activity.staffName) : "";
  const when = card.activity ? formatEasternTime(locale, card.activity.at) : "";
  const sentLine = card.section === "sent";
  return <li className={`bt s-${slug(phase)}`}>
    <Link className="bt-body" href={href} aria-label={card.id}>
      <div className="bt-top">
        <span className="bt-id">{card.id}</span>
        <span className="bt-chev" aria-hidden="true">›</span>
      </div>
      <p className="bt-line bt-status">
        {sentLine ? <span><i className="sdot" aria-hidden="true" /><b>{phaseLabel(locale, phase)}</b>{actor ? <> {actorTime(locale, actor, when)}</> : ""}</span> : <>
          <span><i className="sdot" aria-hidden="true" /><b>{phaseLabel(locale, phase)}</b></span>
          {actor && <span>{t(locale, "boardByActor", { name: actor, time: when })}</span>}
        </>}
      </p>
      <p className="bt-line">
        <span>{stores[origin]} → {stores[destination]}</span>
        <span><b>{card.total}</b> {t(locale, card.total === 1 ? "orderWord" : "ordersWord")}</span>
      </p>
      {(card.section === "planned" && !card.total) || card.contentsChanged || card.section === "recently_returned" ? <p className="bt-line bt-extra">
        {card.section === "planned" && !card.total && <span>{t(locale, "emptyPlan")}</span>}
        {card.section === "recently_returned" && <span>{t(locale, "boardReturnedCount", { count: card.phaseCounts.returned ?? 0, total: card.total })}</span>}
        {card.contentsChanged && <span className="anomaly">{t(locale, "contentsChanged")}</span>}
      </p> : null}
    </Link>
    {mixed && <div className="prog" role="img" aria-label={t(locale, "boardReadyCount", { count: card.ready, total: card.total })}>
      <div className="prog-top"><span>{t(locale, "boardReadyCount", { count: card.ready, total: card.total })}</span></div>
      <div className="prog-bar" aria-hidden="true">
        {Array.from({ length: card.total }, (_, index) => <i key={index} className={index < card.ready ? "on" : undefined} />)}
      </div>
    </div>}
    {plannedHere && <Link className="btn btn-outline bt-act" href={editorHref}>
      {t(locale, "boardEditPlan")}
    </Link>}
    {card.section === "arriving" && destination === store && <StoreButton outline className="bt-act" label={t(locale, "boardReceive")} command={{ ...command, action: "receive" }} />}
    {card.section === "ready_for_return" && destination === store && !card.contentsChanged && <StoreButton outline className="bt-act" label={t(locale, "boardSendReturn")} command={{ ...command, action: "sendReturn" }} />}
    {card.section === "returning" && origin === store && <StoreButton outline className="bt-act" label={t(locale, "boardAcknowledgeReturn")} command={{ ...command, action: "acknowledgeReturn" }} />}
  </li>;
}
