import { t, type Locale } from "../i18n";

// Stored on planned-batch removals. The planning API still requires a non-empty note.
export const plannedRemovalNote = "planned-removal";

export function removalReasonText(locale: Locale, reason: string | null | undefined) {
  if (!reason) return "";
  if (reason === plannedRemovalNote || reason === "Removed") return t(locale, "plannedRemovalNote");
  return reason;
}
