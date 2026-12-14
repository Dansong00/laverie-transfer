import Link from "next/link";
import { stores, type StoreId } from "../../db/eligible-orders";
import { t, type Locale } from "../../i18n";
import { phaseLabel } from "../../i18n/transfer";
import type { listBatchesForStore } from "../../transfer/board";
import { staffLabel } from "../../staff/label";
import { StoreButton } from "./store-actions";

type Card = Awaited<ReturnType<typeof listBatchesForStore>>[number];

const clocks = {
  en: new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", timeStyle: "short" }),
  es: new Intl.DateTimeFormat("es-US", { timeZone: "America/New_York", timeStyle: "short" }),
};

function slug(phase: string) {
  return phase.replaceAll("_", "-");
}

export function BatchCard({ card, store, locale }: { card: Card; store: StoreId; locale: Locale }) {
  const href = `/board?store=${store}&batch=${encodeURIComponent(card.id)}`;
  const phase = card.derivedPhase ?? "planned";
  const origin = card.origin as StoreId;
  const destination = card.destination as StoreId;
  const command = { kind: "runAction" as const, origin, store, batchId: card.id, expectedVersion: card.version };
  const mixed = card.ready > 0 && card.ready < card.total;
  const actor = card.activity ? staffLabel(card.activity.staffName) : "";
  const when = card.activity ? `${clocks[locale].format(card.activity.at)} ET` : "";
  return <li className={`bt s-${slug(phase)}`}>
    <Link className="bt-body" href={href} aria-label={card.id}>
      <div className="bt-top">
        <span className="bt-id">{card.id}</span>
        <span className="bt-chev" aria-hidden="true">›</span>
      </div>
      <p className="bt-line bt-status">
        <span><i className="sdot" aria-hidden="true" /><b>{phaseLabel(locale, phase)}</b></span>
        {actor && <span>{t(locale, "boardByActor", { name: actor, time: when })}</span>}
      </p>
      <p className="bt-line">
        <span>{stores[origin]} → {stores[destination]}</span>
        <span>{t(locale, card.total === 1 ? "boardOneOrder" : "boardManyOrders", { count: card.total })}</span>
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
    {card.section === "planned" && origin === store && <Link className="btn btn-outline bt-act" href={href}>
      {t(locale, "boardReviewSend")}<span aria-hidden="true">›</span>
    </Link>}
    {card.section === "arriving" && destination === store && <StoreButton outline className="bt-act" label={t(locale, "boardReceive")} command={{ ...command, action: "receive" }} />}
    {card.section === "ready_for_return" && destination === store && !card.contentsChanged && <StoreButton outline className="bt-act" label={t(locale, "boardSendReturn")} command={{ ...command, action: "sendReturn" }} />}
    {card.section === "returning" && origin === store && <StoreButton outline className="bt-act" label={t(locale, "boardAcknowledgeReturn")} command={{ ...command, action: "acknowledgeReturn" }} />}
  </li>;
}
