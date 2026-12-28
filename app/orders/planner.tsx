"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import type { StoreId } from "../../db/stores";
import { t, type Locale } from "../../i18n";
import type { BatchChange } from "../../transfer/commands";
import { ConfirmSheet } from "../ui/confirm-sheet";
import { useBatchChange } from "../use-batch-change";
import { ContentsForm, type SentTrip } from "./contents-form";

export type OrderConfirmation = {
  title: string;
  prompt: string;
  change: BatchChange;
  details?: ReactNode;
};

type Props = {
  locale: Locale;
  staffId: string;
  origin: StoreId;
  storeName: string;
  children: ReactNode;
  trip?: SentTrip;
  admin: boolean;
};

export function Planner({ locale, staffId, origin, storeName, children, trip, admin }: Props) {
  const { busy, message, uncertain, submit } = useBatchChange(staffId, origin, locale, trip?.id ?? "new");
  const [count, setCount] = useState(0);
  const [confirmation, setConfirmation] = useState<OrderConfirmation | null>(null);
  const disabled = busy || uncertain;

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const add = new FormData(event.currentTarget).getAll("add").map(String);
    const change = { kind: "createBatch", origin, add } as const;
    if (add.length) void submit(change);
    else setConfirmation({ title: t(locale, "ordersCreatePlan"), prompt: t(locale, "ordersConfirmEmptyPlan"), change });
  }

  return (
    <>
      {trip ? (
        <ContentsForm locale={locale} trip={trip} store={origin} admin={admin} disabled={disabled} confirm={setConfirmation} />
      ) : (
        <form onSubmit={save} onChange={event => setCount(new FormData(event.currentTarget).getAll("add").length)}>
          <fieldset disabled={disabled}>
            {children}
            <div className="dock-pin">
              <p className="orders-summary dock-sum" aria-live="polite">
                {t(locale, count === 0 ? "ordersSelectedNone" : count === 1 ? "ordersSelectedOne" : "ordersSelectedMany", { store: storeName, count })}
              </p>
              <button className="btn" type="submit">{t(locale, "ordersCreatePlan")}</button>
            </div>
          </fieldset>
        </form>
      )}
      {confirmation && (
        <ConfirmSheet open title={confirmation.title} prompt={confirmation.prompt} disabled={disabled}
          cancelLabel={t(locale, "cancel")} onClose={() => setConfirmation(null)} onConfirm={() => void submit(confirmation.change)}>
          {confirmation.details}
        </ConfirmSheet>
      )}
      {message && <p className="banner banner-warn" role="status">{message}</p>}
      {uncertain && <button className="btn btn-outline" disabled={busy} onClick={() => void submit()}>{t(locale, "checkPending")}</button>}
      {message && !uncertain && <button className="btn btn-outline" onClick={() => window.location.reload()}>{t(locale, "ordersRefresh")}</button>}
    </>
  );
}
