import { t } from "./index";
import type { Locale } from "./locales";

function orderPhrase(locale: Locale, count: number) {
  return t(locale, count === 1 ? "boardOneOrder" : "boardManyOrders", { count });
}

function bagPhrase(locale: Locale, count: number) {
  return t(locale, count === 1 ? "bagOne" : "bagMany", { count });
}

// Bag totals render only when every order in the set has a known count.
export function knownBags(counts: Array<number | null>) {
  if (!counts.length) return null;
  let total = 0;
  for (const count of counts) {
    if (count === null) return null;
    total += count;
  }
  return total;
}

export function sendConfirm(locale: Locale, batch: string, orders: number, bags: number | null, store: string) {
  const orderText = orderPhrase(locale, orders);
  return {
    title: t(locale, orders === 1 ? "sendAskOne" : "sendAskMany", { count: orders, store }),
    body: bags === null
      ? t(locale, "sendBody", { batch, orders: orderText })
      : t(locale, "sendBodyWithBags", { batch, orders: orderText, bags: bagPhrase(locale, bags) }),
  };
}

export function cancelBody(locale: Locale, orders: number, bags: number | null, store: string) {
  if (orders === 0) return t(locale, "cancelBatchNone");
  if (bags === null) return t(locale, orders === 1 ? "cancelBatchOne" : "cancelBatchMany", { count: orders, store });
  return t(locale, "cancelBatchBags", {
    orders: orderPhrase(locale, orders),
    bags: bagPhrase(locale, bags),
    store,
  });
}

export function dockHint(locale: Locale, orders: number, bags: number | null, store: string) {
  if (orders === 0) return t(locale, "sendNeedOrder");
  if (bags === null) return t(locale, orders === 1 ? "sendHintOne" : "sendHintMany", { count: orders, store });
  return t(locale, "sendHintWithBags", {
    orders: orderPhrase(locale, orders),
    bags: bagPhrase(locale, bags),
    store,
  });
}
