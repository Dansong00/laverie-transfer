"use client";

import { startTransition, useCallback, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { StoreId } from "../../db/stores";
import { t, type Locale } from "../../i18n";
import type { BatchChange } from "../../transfer/commands";
import { ConfirmSheet } from "../ui/confirm-sheet";
import { useBatchChange } from "../use-batch-change";
import { eligibleSelection } from "./selection";
import { ContentsForm, type SentTrip } from "./contents-form";

export type OrderConfirmation = {
  title: string;
  prompt: string;
  change: BatchChange;
  details?: ReactNode;
};

type Props = {
  locale: Locale;
  eligibleNumbers: string[];
  staffId: string;
  origin: StoreId;
  storeName: string;
  children: ReactNode;
  trip?: SentTrip;
  admin: boolean;
};

function checkedOrders(form: HTMLFormElement) {
  return new FormData(form).getAll("add").map(String);
}

export function Planner({ eligibleNumbers, locale, staffId, origin, storeName, children, trip, admin }: Props) {
  const router = useRouter();
  const { busy, message, uncertain, submit } = useBatchChange(staffId, origin, locale, trip?.id ?? "new");
  const [selection, setSelection] = useState<string[]>([]);
  const [removed, setRemoved] = useState(false);
  // Server-rendered checkboxes can be checked before React attaches onChange.
  const syncInitialSelection = useCallback((form: HTMLFormElement | null) => {
    if (form) setSelection(checkedOrders(form));
  }, []);
  const add = eligibleSelection(eligibleNumbers, selection);
  // Forget orders that left the list, even if they become eligible again later.
  if (add.length !== selection.length) {
    setSelection(add);
    setRemoved(true);
  }
  const count = add.length;
  const [confirmation, setConfirmation] = useState<OrderConfirmation | null>(null);
  const disabled = busy || uncertain;

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    const checked = eligibleSelection(eligibleNumbers, checkedOrders(event.currentTarget));
    if (checked.length && checked.length === count && checked.every((id, i) => id === add[i])) {
      void submit({ kind: "createBatch", origin, add: checked });
    } else {
      setSelection(checked);
    }
  }

  return (
    <>
      {trip ? (
        <ContentsForm locale={locale} trip={trip} store={origin} admin={admin} disabled={disabled} confirm={setConfirmation} />
      ) : (
        <form ref={syncInitialSelection} onSubmit={save} onChange={event => {
          setRemoved(false);
          setSelection(checkedOrders(event.currentTarget));
        }}>
          <fieldset disabled={disabled}>
            {removed && <p role="status" className="banner banner-warn">{t(locale, "ordersSelectionChanged")}</p>}
            {eligibleNumbers.length > 0 && (
              <p className="selection-note" aria-live="polite">
                {t(locale, count === 0 ? "ordersSelectedNone" : count === 1 ? "ordersSelectedOne" : "ordersSelectedMany", { store: storeName, count })}
              </p>
            )}
            {children}
            {count > 0 ? (
              <div className="dock-pin">
                <button className="btn" type="submit">{t(locale, "ordersCreatePlan")} ({count})</button>
              </div>
            ) : (
              <button className="empty-plan-action" type="button" onClick={event => {
                const form = event.currentTarget.form;
                if (!form || disabled) return;
                const checked = checkedOrders(form);
                if (checked.length) {
                  setSelection(checked);
                  return;
                }
                setConfirmation({
                  title: t(locale, "ordersCreatePlan"),
                  prompt: t(locale, "ordersConfirmEmptyPlan"),
                  change: { kind: "createBatch", origin, add: [] },
                });
              }}>{t(locale, "ordersEmptyAction")}</button>
            )}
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
      {uncertain && <button className="btn btn-outline" disabled={busy} onClick={() => void submit(undefined, true)}>{t(locale, "checkPending")}</button>}
      {message && !uncertain && <button className="btn btn-outline" onClick={() => { startTransition(() => { router.refresh(); }); }}>{t(locale, "ordersRefresh")}</button>}
    </>
  );
}
