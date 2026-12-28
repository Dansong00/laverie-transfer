import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { ContentsForm, correctionReview, type SentTrip } from "../app/orders/contents-form";
import { t } from "../i18n";

const numbers = ["001", "002"];
const trip: SentTrip = {
  id: "demo", origin: "soho", version: 2, changed: false, received: false,
  emptyCorrections: [], confirmations: [],
  members: numbers.map(number => ({
    number, phase: "sent", active: true, removedAt: null, removalKind: null, removedBy: null, reason: null,
  })),
  custody: ["event-a", "event-b"].flatMap(operationId => numbers.map(number => ({
    id: operationId + number, operationId, number, action: "send", toPhase: "sent",
    name: "Sample Person", at: new Date("2026-01-01T15:00:00Z"), corrects: null, reason: null,
  }))),
};

for (const locale of ["en", "es"] as const) {
  test(locale + " keeps equal-size handoffs distinct with their order and operation IDs", () => {
    const render = (admin: boolean) => renderToStaticMarkup(createElement(ContentsForm, {
      locale, trip, store: "soho", admin, disabled: false, confirm: () => {},
    }));
    const staff = render(false);
    expect(staff).not.toContain('type="checkbox"');
    expect(render(true)).toContain('type="checkbox"');
    const events = staff.split('<details class="event-orders">').slice(1);
    expect(events).toHaveLength(2);
    events.forEach((html, index) => {
      const [summary, detail] = html.split("</details>")[0].split("</summary>");
      expect(summary).toContain(t(locale, "ordersEvent", { index: index + 1 }));
      expect(summary).toContain(t(locale, "ordersMarkedSent"));
      expect(detail).toContain(index ? "event-b" : "event-a");
      for (const number of numbers) expect(detail).toContain(number);
    });
  });
}

test("the correction dialog identifies exactly the orders and reasons in the versioned command", () => {
  const data = new FormData();
  data.set("reason-001", " Still on shelf ");
  data.set("reason-002", "Wrong bag");
  data.set("reason-003", "Not selected");
  const review = correctionReview("en", trip, numbers, data);
  const html = renderToStaticMarkup(review.details);
  expect(html).toContain("demo · 2 orders");
  expect(html).toContain("#001 — Still on shelf");
  expect(html).toContain("#002 — Wrong bag");
  expect(html).not.toContain("Not selected");
  expect(review.change).toEqual({
    kind: "correctSentMembership", origin: "soho", batchId: "demo", expectedVersion: 2,
    remove: [
      { orderKey: { storeId: "soho", orderNumber: "001" }, reason: "Still on shelf" },
      { orderKey: { storeId: "soho", orderNumber: "002" }, reason: "Wrong bag" },
    ],
  });
});
