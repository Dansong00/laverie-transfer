import type { getBatch } from "../../transfer/board";
import { stores, type StoreId } from "../../db/eligible-orders";
import { t, type Locale, type MessageKey } from "../../i18n";
import { phaseLabel } from "../../i18n/transfer";
import { formatLocalDate } from "../../i18n/dates";
import { staffLabel } from "../../staff/label";

type History = NonNullable<Awaited<ReturnType<typeof getBatch>>>["history"];
export type HistoryEntry = History[number];

const clocks = {
  en: new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", timeStyle: "short" }),
  es: new Intl.DateTimeFormat("es-US", { timeZone: "America/New_York", timeStyle: "short" }),
};
const handoffPhases = ["planned", "sent", "received", "processing", "ready_for_return", "return_sent", "returned"];
const destinationPhases = new Set(["received", "processing", "ready_for_return", "return_sent"]);

function stepOf(phase: string) {
  const index = handoffPhases.indexOf(phase);
  return index < 0 ? 0 : index + 1;
}

function actingStore(origin: string, destination: string, toPhase: string) {
  return (destinationPhases.has(toPhase) ? destination : origin) as StoreId;
}

function isMoveBack(entry: HistoryEntry) {
  if (entry.handoff.action === "correctSentMembership" || entry.handoff.toPhase === "did_not_travel") return false;
  return entry.handoff.action === "stepBackOrder"
    || handoffPhases.indexOf(entry.handoff.toPhase) < handoffPhases.indexOf(entry.handoff.fromPhase);
}

function verb(locale: Locale, entry: HistoryEntry) {
  if (isMoveBack(entry)) {
    const phase = phaseLabel(locale, entry.handoff.toPhase);
    return entry.reason
      ? t(locale, "eventMovedBack", { phase, reason: entry.reason })
      : t(locale, "eventMovedBackPlain", { phase });
  }
  const key: Record<string, MessageKey> = {
    startProcessing: "eventStarted",
    markReady: "eventReady",
    receive: "eventReceived",
    send: "eventSent",
    sendReturn: "eventReturn",
    acknowledgeReturn: "eventReturned",
    create: "eventPlanned",
  };
  const named = key[entry.handoff.action];
  return named ? t(locale, named) : phaseLabel(locale, entry.handoff.toPhase);
}

export function latestEvent(locale: Locale, entry: HistoryEntry, origin: string, destination: string) {
  const store = stores[actingStore(origin, destination, entry.handoff.toPhase)];
  const who = staffLabel(entry.staffName);
  return {
    who,
    store,
    verb: verb(locale, entry),
    time: `${clocks[locale].format(entry.handoff.at)} ET`,
    line: `${who} · ${store} ${verb(locale, entry)}`,
  };
}

function Chevron() {
  return <svg className="acc-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>;
}

function description(locale: Locale, entry: HistoryEntry) {
  if (entry.handoff.action === "correctSentMembership") return t(locale, "didNotTravel");
  if (isMoveBack(entry)) return t(locale, "movedBackTo", { phase: phaseLabel(locale, entry.handoff.toPhase) });
  return entry.reason
    ? `${phaseLabel(locale, entry.handoff.fromPhase)} → ${phaseLabel(locale, entry.handoff.toPhase)}`
    : phaseLabel(locale, entry.handoff.toPhase);
}

export function OrderHistory({ entries, locale, origin, destination, phase }: {
  entries: History; locale: Locale; origin: string; destination: string; phase: string;
}) {
  const latest = entries.at(-1);
  const step = stepOf(phase);
  const count = t(locale, "historyStep", { current: step || entries.length, total: handoffPhases.length });
  if (!entries.length) {
    return <div className="acc acc-empty">
      <h2 className="acc-kicker">{t(locale, "orderHistory")}</h2>
      <span>{t(locale, "boardNoHandoffs")}</span>
    </div>;
  }
  const event = latest ? latestEvent(locale, latest, origin, destination) : null;
  return <details className="acc acc-order">
    <summary aria-label={`${t(locale, "orderHistory")}, ${count}`}>
      <span className="acc-full">
        <span className="acc-kicker"><h2>{t(locale, "orderHistory")}</h2></span>
        {event && <span className="acc-latest"><span className="al1">{event.line}</span><span className="al3">{event.time}</span></span>}
        <span className="acc-right"><span className="acc-count">{count}</span><Chevron /></span>
      </span>
      <span className="acc-slim"><span className="acc-right"><span className="acc-count">{count}</span><Chevron /></span></span>
    </summary>
    <ol className="tl order-history">
      {entries.map(entry => {
        const place = stores[actingStore(origin, destination, entry.handoff.toPhase)];
        const back = isMoveBack(entry);
        return <li key={entry.handoff.id} className={back ? "exc" : "done"}>
          <span className="d" aria-hidden="true" />
          <div>
            <div className="ph">{description(locale, entry)}{back && <span className="exc-tag">{t(locale, "exception")}</span>}</div>
            <div className="by"><b>{staffLabel(entry.staffName)}</b> · {place}</div>
            {entry.reason && <div className="exc-note">{t(locale, "boardReason", { reason: entry.reason })}</div>}
          </div>
          <time className="at" dateTime={entry.handoff.at.toISOString()}>{clocks[locale].format(entry.handoff.at)} ET</time>
        </li>;
      })}
    </ol>
  </details>;
}

export function HistoryTimeline({ entries, currentPhases, locale, origin, destination }: {
  entries: History; currentPhases: string[]; locale: Locale; origin: string; destination: string;
}) {
  const operations = new Map<string, History>();
  for (const entry of entries) {
    const id = entry.handoff.operationId;
    const group = operations.get(id);
    if (group) group.push(entry);
    else operations.set(id, [entry]);
  }
  const groups = Array.from(operations, ([id, group]) => ({ id, group }));
  const latestPhase = Math.max(-1, ...currentPhases.map(phase => handoffPhases.indexOf(phase)));
  const pending = latestPhase < 0 ? [] : handoffPhases.slice(latestPhase + 1);
  const current = groups.at(-1);
  const step = t(locale, "historyStep", { current: Math.max(latestPhase + 1, 0), total: handoffPhases.length });
  if (!entries.length) {
    return <div className="acc acc-empty">
      <h2 className="acc-kicker">{t(locale, "handoffHistory")}</h2>
      <span>{t(locale, "boardNoHandoffs")}</span>
    </div>;
  }
  const first = current?.group[0];
  const event = first ? latestEvent(locale, first, origin, destination) : null;
  return <details className="acc">
    <summary aria-label={`${t(locale, "handoffHistory")}, ${event ? `${event.line}, ${event.time}, ` : ""}${step}`}>
      <span className="acc-full">
        <span className="acc-kicker"><h2>{t(locale, "handoffHistory")}</h2></span>
        <span className="dot" aria-hidden="true" />
        {event && <span className="acc-latest">
          <span className="al1">{description(locale, first!)}</span>
          <span className="al2"><b>{event.who}</b> · {event.store}</span>
          <span className="al3">{event.time}</span>
        </span>}
        <span className="acc-right"><span className="acc-count">{step}</span><Chevron /></span>
      </span>
      <span className="acc-slim"><span className="acc-right"><span className="acc-count">{step}</span><Chevron /></span></span>
    </summary>
    <ol className="tl">
      {groups.map(({ id, group }, index) => {
        const item = group[0];
        const place = stores[actingStore(origin, destination, item.handoff.toPhase)];
        const commonReason = group.every(entry => entry.reason === item.reason) ? item.reason : null;
        const currentStep = index + 1 === groups.length;
        return <li className={currentStep ? "cur" : "done"} key={id}>
          <span className="d" aria-hidden="true" />
          <div>
            <div className="ph">{description(locale, item)}</div>
            <div className="by"><b>{staffLabel(item.staffName)}</b> · {place}</div>
            {commonReason && <div className="exc-note">{t(locale, "boardReason", { reason: commonReason })}</div>}
            <details className="handoff-step">
              <summary>{t(locale, "operationIdLabel", { id })}</summary>
              <time className="handoff-date" dateTime={item.handoff.at.toISOString()}>{formatLocalDate(locale, item.handoff.at)}</time>
              <div className="handoff-orders">{group.map(entry => <span key={entry.handoff.id}>#{entry.handoff.orderNumber}{entry.reason && !commonReason && <> · {t(locale, "boardReason", { reason: entry.reason })}</>}</span>)}</div>
            </details>
          </div>
          <time className="at" dateTime={item.handoff.at.toISOString()}>{clocks[locale].format(item.handoff.at)} ET</time>
        </li>;
      })}
      {pending.map(phase => <li key={phase} className="todo"><span className="d" aria-hidden="true" /><div><div className="ph">{phaseLabel(locale, phase)}</div></div></li>)}
    </ol>
  </details>;
}
