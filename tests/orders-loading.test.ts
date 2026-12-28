import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { OrdersLoading } from "../app/orders/orders-loading";
import { t } from "../i18n";

for (const locale of ["en", "es"] as const) {
  test(locale + " announces one loading status without reading the decorative washer", () => {
    const html = renderToStaticMarkup(createElement(OrdersLoading, { locale }));
    expect(html.match(/role="status"/g)).toHaveLength(1);
    expect(html).toContain(t(locale, "ordersLoading"));
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"[^>]*focusable="false"/);
  });
}
