"use client";

import { useId, useState } from "react";
import { correctionReasonLimit } from "../../transfer/commands";
import { t, type Locale, type MessageKey } from "../../i18n";
import { Sheet } from "./sheet";

type Props = {
  locale: Locale; title: string; description: string; disabled: boolean;
  onClose: () => void; onSave: (reason: string) => void; chips?: boolean;
  alert?: string; uncertain?: boolean; recoverBusy?: boolean; onRecover?: () => void;
};

const reasons = ["reasonMislabeled", "reasonWrongOrder", "reasonOther"] as const satisfies readonly MessageKey[];
const reasonJoin = " — ";

function noteLimit(chipLabel: string | undefined, other: boolean) {
  if (other || !chipLabel) return correctionReasonLimit;
  return Math.max(0, correctionReasonLimit - (chipLabel + reasonJoin).length);
}

export function StepBackSheet({ locale, title, description, disabled, onClose, onSave, chips = false, alert, uncertain = false, recoverBusy = false, onRecover }: Props) {
  const [reason, setReason] = useState("");
  const [chip, setChip] = useState<(typeof reasons)[number] | "">("");
  const [note, setNote] = useState("");
  const field = useId();
  const other = chip === "reasonOther";
  const noteLabel = t(locale, other ? "moveBackNoteRequired" : "moveBackNoteOptional");
  const chipLabel = chip && !other ? t(locale, chip) : undefined;
  const noteMax = noteLimit(chipLabel, other);
  const trimmed = note.trim().slice(0, noteMax);
  const saved = other ? trimmed : trimmed && chipLabel ? chipLabel + reasonJoin + trimmed : chipLabel ?? "";
  const chipReady = saved.length > 0 && saved.length <= correctionReasonLimit
    && (chip === "reasonMislabeled" || chip === "reasonWrongOrder" || (other && trimmed.length > 0));
  const hold = Boolean(alert) && !uncertain;
  return <Sheet open title={title} closeLabel={t(locale, "cancel")} onClose={onClose}>
    {alert ? <div className="banner banner-warn" role="alert">
      <p>{alert}</p>
      <button type="button" className="btn btn-outline" disabled={recoverBusy} onClick={onRecover}>
        {t(locale, uncertain ? "checkPending" : "refreshBatch")}
      </button>
    </div> : null}
    <p>{description}</p>
    {chips ? <form onSubmit={event => {
      event.preventDefault();
      if (chipReady && saved && !disabled && !hold) onSave(saved);
    }}>
      <span className="field-label" id={field + "-reason"}>{t(locale, "boardCorrectionReason")}</span>
      <div className="rchips" role="group" aria-labelledby={field + "-reason"}>
        {reasons.map(key => <button key={key} type="button" className={chip === key ? "rchip is-on" : "rchip"}
          aria-pressed={chip === key} onClick={() => {
            const label = key === "reasonOther" ? undefined : t(locale, key);
            const max = noteLimit(label, key === "reasonOther");
            setChip(key);
            setNote(current => current.slice(0, max));
          }}>{t(locale, key)}</button>)}
      </div>
      <label className="field-label" htmlFor={field}>{noteLabel}</label>
      <input id={field} className="input note-input" maxLength={noteMax} value={note}
        required={other} aria-label={noteLabel} placeholder={noteLabel}
        onChange={event => setNote(event.target.value.slice(0, noteMax))} />
      <button className="btn btn-ink" disabled={disabled || !chipReady || hold}>{t(locale, "moveBack")}</button>
    </form> : <form onSubmit={event => {
      event.preventDefault();
      if (reason.trim() && !disabled) onSave(reason.trim());
    }}>
      <label className="field-label" htmlFor={field}>{t(locale, "boardCorrectionReason")}</label>
      <textarea id={field} required maxLength={correctionReasonLimit} value={reason}
        onChange={event => setReason(event.target.value)} />
      <button className="btn" disabled={disabled || !reason.trim()}>{t(locale, "boardSaveCorrection")}</button>
    </form>}
  </Sheet>;
}
