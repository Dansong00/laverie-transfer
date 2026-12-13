"use client";

import { useId, useState } from "react";
import { correctionReasonLimit } from "../../transfer/commands";
import { t, type Locale, type MessageKey } from "../../i18n";
import { Sheet } from "./sheet";

type Props = {
  locale: Locale; title: string; description: string; disabled: boolean;
  onClose: () => void; onSave: (reason: string) => void; chips?: boolean;
};

const reasons = ["reasonMislabeled", "reasonWrongOrder", "reasonOther"] as const satisfies readonly MessageKey[];

export function StepBackSheet({ locale, title, description, disabled, onClose, onSave, chips = false }: Props) {
  const [reason, setReason] = useState("");
  const [chip, setChip] = useState<(typeof reasons)[number] | "">("");
  const [note, setNote] = useState("");
  const field = useId();
  const other = chip === "reasonOther";
  const noteLabel = t(locale, other ? "moveBackNoteRequired" : "moveBackNoteOptional");
  const chipReady = chip === "reasonMislabeled" || chip === "reasonWrongOrder" || (other && note.trim().length > 0);
  const saved = other
    ? note.trim()
    : note.trim()
      ? `${t(locale, chip || "reasonOther")} — ${note.trim()}`
      : chip ? t(locale, chip) : "";
  return <Sheet open title={title} closeLabel={t(locale, "cancel")} onClose={onClose}>
    <p>{description}</p>
    {chips ? <form onSubmit={event => {
      event.preventDefault();
      if (chipReady && saved && !disabled) onSave(saved);
    }}>
      <span className="field-label" id={field + "-reason"}>{t(locale, "boardCorrectionReason")}</span>
      <div className="rchips" role="group" aria-labelledby={field + "-reason"}>
        {reasons.map(key => <button key={key} type="button" className={chip === key ? "rchip is-on" : "rchip"}
          aria-pressed={chip === key} onClick={() => setChip(key)}>{t(locale, key)}</button>)}
      </div>
      <label className="field-label" htmlFor={field}>{noteLabel}</label>
      <input id={field} className="input note-input" maxLength={correctionReasonLimit} value={note}
        required={other} aria-label={noteLabel} placeholder={noteLabel}
        onChange={event => setNote(event.target.value)} />
      <button className="btn btn-ink" disabled={disabled || !chipReady}>{t(locale, "moveBack")}</button>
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
