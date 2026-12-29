"use client";

import { useState, type FormEvent } from "react";
import { stores, type StoreId } from "../../db/stores";
import { formatLocalDate } from "../../i18n/dates";
import { t, type Locale } from "../../i18n";
import { phaseLabel } from "../../i18n/transfer";
import { eligibleSelection } from "./selection";
import type { OrderConfirmation } from "./planner";
import { removalReasonText } from "../../transfer/removal-note";
import { staffLabel } from "../../staff/label";
import { OrderNumber } from "../ui/order-number";
import type { contentsHistory } from "../../transfer/contents";

export type SentTrip = Awaited<ReturnType<typeof contentsHistory>> & {
  id: string;
  origin: StoreId;
  version: number;
  changed: boolean;
  received: boolean;
};

function HistoryTime({ locale, at }: { locale: Locale; at: Date | string }) {
  const date = new Date(at);
  return (
    <time dateTime={date.toISOString()} suppressHydrationWarning>
      {formatLocalDate(locale, date, "medium")}
    </time>
  );
}

export function correctionReview(locale: Locale, trip: SentTrip, selected: string[], data: FormData): OrderConfirmation {
  const remove = selected.map(orderNumber => ({
    orderKey: { storeId: trip.origin, orderNumber },
    reason: String(data.get("reason-" + orderNumber) ?? "").trim(),
  }));
  return {
    title: t(locale, "ordersRecordCorrection"), prompt: t(locale, "ordersConfirmMissing"),
    details: <div className="correction-review">
      <strong>{trip.id} · {t(locale, selected.length === 1 ? "boardOneOrder" : "boardManyOrders", { count: selected.length })}</strong>
      <ul>{remove.map(({ orderKey, reason }) => (
        <li key={orderKey.orderNumber}>#{orderKey.orderNumber} — {reason}</li>
      ))}</ul>
    </div>,
    change: {
      kind: "correctSentMembership", origin: trip.origin, batchId: trip.id, expectedVersion: trip.version, remove,
    },
  };
}

export function ContentsForm({
  locale,
  trip,
  store,
  admin,
  disabled,
  confirm,
}: {
  locale: Locale;
  trip: SentTrip;
  store: StoreId;
  admin: boolean;
  disabled: boolean;
  confirm: (confirmation: OrderConfirmation) => void;
}) {
  const [selection, setSelected] = useState<string[]>([]);
  const remaining = trip.members.filter((m) => !m.removedAt);
  const removed = trip.members.filter(m => m.removedAt);
  const canCorrect =
    remaining.length > 0 &&
    remaining.every(
      (m) => m.active && ["sent", "received", "processing", "ready_for_return"].includes(m.phase),
    );
  const selected = admin && canCorrect
    ? eligibleSelection(remaining.map(member => member.number), selection)
    : [];
  if (selected.length !== selection.length) setSelected(selected);
  const events = new Map<string, SentTrip["custody"]>();
  for (const row of trip.custody) {
    const key = JSON.stringify([row.operationId, row.action, row.toPhase, row.name, row.at, row.reason]);
    const group = events.get(key);
    if (group) group.push(row);
    else events.set(key, [row]);
  }
  const command = { origin: trip.origin, batchId: trip.id, expectedVersion: trip.version };
  function correct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (!admin || !canCorrect || disabled || !selected.length) return;
    confirm(correctionReview(locale, trip, selected, data));
  }
  return (
    <section>
      {trip.changed && <p className="banner banner-warn" role="status">{t(locale, "contentsChanged")}</p>}
      <form onSubmit={correct}>
        <fieldset disabled={disabled}>
          <section className="card orders-card">
            <h2 className="group-label">{t(locale, "ordersRemaining")}</h2>
            {admin && canCorrect && <p className="selection-note">{t(locale, "ordersCorrectionHelp")}</p>}
            {!remaining.length && <p className="empty-group">{t(locale, "ordersNoneRemaining")}</p>}
            <ul>
              {remaining.map((m) => (
                <li key={m.number}>
                  <div className="order-row member-row"><OrderNumber className="onum" value={m.number} /> <span>{phaseLabel(locale, m.phase)}</span>
                    {admin && canCorrect && (
                      <label className="remove-toggle">
                        <input
                          type="checkbox"
                          aria-label={t(locale, "didNotTravel") + " #" + m.number}
                          checked={selected.includes(m.number)}
                          onChange={(e) =>
                            setSelected(
                              e.target.checked ? [...selected, m.number] : selected.filter((n) => n !== m.number),
                            )
                          }
                        />{" "}
                        {t(locale, "didNotTravel")}
                      </label>
                    )}
                  </div>
                  {selected.includes(m.number) && (
                    <label className="removal-note">
                      {t(locale, "ordersReasonFor", { number: m.number })}
                      <input name={"reason-" + m.number} required pattern=".*\S.*" />
                    </label>
                  )}
                </li>
              ))}
            </ul>
          </section>
          {admin && canCorrect && (
            <button className="btn btn-outline btn-danger" disabled={!selected.length}>{t(locale, "ordersRecordCorrection")}</button>
          )}
        </fieldset>
      </form>
      {trip.changed && !trip.received && (
        <p className="btn-hint">{t(locale, "ordersReceiveBeforeConfirm")}</p>
      )}
      {trip.changed && trip.received && !remaining.some((m) => m.phase === "sent") && (
        <button className="btn confirm-contents"
          disabled={disabled || selected.length > 0}
          onClick={() => {
            const prompt = t(locale, "ordersConfirmRemaining", {
              batch: trip.id,
              store: stores[store],
            });
            confirm({
              title: t(locale, "ordersConfirmContents"), prompt,
              change: { ...command, kind: "confirmContents", store },
              details: <dl className="contents-diff">
                <dt>{t(locale, "ordersRemaining")}</dt>
                <dd>{remaining.length ? remaining.map((m, index) => <span key={m.number}>{index > 0 && ", "}<OrderNumber value={m.number} /></span>) : t(locale, "ordersNoneRemaining")}</dd>
                {removed.length > 0 && <><dt>{t(locale, "ordersRemoved")}</dt>
                  <dd><del>{removed.map((m, index) => <span key={m.number}>{index > 0 && ", "}<OrderNumber value={m.number} /></span>)}</del></dd></>}
              </dl>,
            });
          }}
        >
          {t(locale, "ordersConfirmContents")}
        </button>
      )}
      {removed.length > 0 && (
        <section className="card orders-card">
          <h2 className="group-label">{t(locale, "ordersRemoved")}</h2>
          <ul>
            {removed.map((m) => (
              <li className="history-entry" key={m.number + String(m.removedAt)}>
                <del className="onum"><OrderNumber value={m.number} /></del> ·{" "}
                {t(locale,
                  m.removalKind === "correctSentMembership" ? "didNotTravel" : "ordersRemovedBeforeDeparture",
                )}
                {removalReasonText(locale, m.reason) && <>{" · "}{removalReasonText(locale, m.reason)}</>}
                {" · "}{m.removedBy ? staffLabel(m.removedBy) : ""} · <HistoryTime locale={locale} at={m.removedAt!} />
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="card history-card">
        <h2 className="group-label">{t(locale, "handoffHistory")}</h2>
        <ol className="timeline">
          {Array.from(events.values(), (group, index) => {
            const h = group[0];
            const action = h.action === "correctSentMembership"
              ? t(locale, "ordersDepartureCorrected")
              : h.action === "send"
                ? t(locale, "ordersMarkedSent")
                : h.reason
                  ? t(locale, "ordersMovedBack", { phase: phaseLabel(locale, h.toPhase), reason: h.reason })
                  : phaseLabel(locale, h.toPhase);
            return (
              <li className="step is-done" key={h.id}>
                <span className="dot" aria-hidden="true" />
                <div className="contents-step">
                  {action}{" "}
                  <span className="step-who">{staffLabel(h.name)} · <HistoryTime locale={locale} at={h.at} /></span>
                  <details className="event-orders">
                    <summary>
                      {t(locale, group.length === 1 ? "boardOneOrder" : "boardManyOrders", { count: group.length })}
                      {" · "}{t(locale, "ordersEvent", { index: index + 1 })}
                      <span className="sr-only"> · {action} · {staffLabel(h.name)}</span>
                    </summary>
                    {group.map(row => <OrderNumber key={row.id} className="onum" value={row.number} />)}
                    <small>{t(locale, "operationIdLabel", { id: h.operationId })}</small>
                  </details>
                </div>
              </li>
            );
          })}
        </ol>
      </section>
      {trip.emptyCorrections.length > 0 && (
        <>
          <h2 className="group-label">{t(locale, "emptyCorrections")}</h2>
          <ul>
            {trip.emptyCorrections.map((c) => (
              <li className="correction-callout" key={c.operationId}>
                {phaseLabel(locale, c.fromPhase)} → {phaseLabel(locale, c.toPhase)} · {c.reason} · {staffLabel(c.staffName)}
                {" · "}<HistoryTime locale={locale} at={c.at} />
                {" · "}{t(locale, "operationIdLabel", { id: c.operationId })}
              </li>
            ))}
          </ul>
        </>
      )}
      {trip.confirmations.length > 0 && (
        <>
          <h2 className="group-label">{t(locale, "ordersContentsConfirmations")}</h2>
          <ul>
            {trip.confirmations.map((c) => (
              <li className="stamp" key={c.at}>
                {c.orderKeys.length
                  ? t(locale, "ordersConfirmed", {
                      name: staffLabel(c.name),
                      numbers: c.orderKeys.map((key) => key.orderNumber).join(", "),
                    })
                  : t(locale, "ordersConfirmedEmpty", { name: staffLabel(c.name) })}
                {" · "}<HistoryTime locale={locale} at={c.at} />
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
