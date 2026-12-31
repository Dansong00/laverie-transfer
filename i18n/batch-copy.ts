import { t } from "./index";
import type { Locale } from "./locales";

function orderPhrase(locale: Locale, count: number) {
  return t(locale, count === 1 ? "boardOneOrder" : "boardManyOrders", { count });
}

export function sendConfirm(locale: Locale, batch: string, orders: number, store: string) {
  const orderText = orderPhrase(locale, orders);
  return {
    title: t(locale, orders === 1 ? "sendAskOne" : "sendAskMany", { count: orders, store }),
    body: t(locale, "sendBody", { batch, orders: orderText }),
  };
}

export function cancelBody(locale: Locale, orders: number, store: string) {
  if (orders === 0) return t(locale, "cancelBatchNone");
  return t(locale, orders === 1 ? "cancelBatchOne" : "cancelBatchMany", { count: orders, store });
}

export function dockHint(locale: Locale, orders: number, store: string) {
  if (orders === 0) return t(locale, "sendNeedOrder");
  return t(locale, orders === 1 ? "sendHintOne" : "sendHintMany", { count: orders, store });
}
