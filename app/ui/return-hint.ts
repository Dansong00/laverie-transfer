import { t, type Locale } from "../../i18n";

export function returnPanelCopy(locale: Locale, ready: number, total: number) {
  if (total > 0 && ready >= total) return t(locale, "boardAllReady", { count: total });
  return t(locale, "boardSendReturnOnce", { total, ready });
}
