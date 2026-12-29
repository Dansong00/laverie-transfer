import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { BatchJourney } from "../app/board/batch-journey";

type Trip = Parameters<typeof BatchJourney>[0]["trip"];
const mixed: Trip = {
  section: "processing", origin: "soho", destination: "east_village",
  phaseCounts: { received: 1, processing: 2, ready_for_return: 1 },
  total: 4, ready: 1, contentsChanged: false,
};

function render(overrides: Partial<Trip>, locale: "en" | "es" = "en") {
  return renderToStaticMarkup(createElement(BatchJourney, { trip: { ...mixed, ...overrides }, locale }));
}

test("mixed progress distinguishes waiting, in progress and ready", () => {
  const html = render({});
  expect(html).toContain("Processing</li>");
  expect(render({}, "es")).toContain("En proceso</li>");
  expect(html).toContain("1 of 4 ready");
  expect(html).toContain("1 waiting · 2 in progress");
  expect(html.match(/aria-current="step"/g)).toHaveLength(1);
  expect(html).not.toContain("Ready to send back");
});

test("an outstanding correction takes priority even when every active order is ready", () => {
  const ready = { section: "ready_for_return", ready: 4, phaseCounts: { ready_for_return: 4 } } as const;
  expect(render(ready)).toContain("Ready to send back to SoHo");
  const blocked = render({ ...ready, contentsChanged: true });
  expect(blocked).toContain("East Village must confirm");
  expect(blocked).not.toContain("Ready to send back");
});

test("an empty received batch still requires confirmation after a departure correction", () => {
  const empty = render({ section: "received", contentsChanged: true, total: 0, ready: 0, phaseCounts: {} });
  expect(empty).toContain("0 of 0 ready");
  expect(empty).toContain("East Village must confirm");
  expect(empty).not.toContain("0 waiting");
});

test("return and acknowledgment use the origin in both directions", () => {
  const route = { origin: "east_village", destination: "soho" };
  expect(render({ ...route, section: "returning" })).toContain("Awaiting return confirmation at East Village");
  expect(render({ ...route, section: "recently_returned", phaseCounts: { returned: 4 } }, "es")).toContain("De vuelta en East Village");
  expect(render({ ...route, section: "arriving" })).toContain("Awaiting receipt at SoHo");
});

test("rolled back and inactive batches do not retain later milestones", () => {
  expect(render({ section: "arriving" }).match(/data-reached="true"/g)).toHaveLength(1);
  expect(render({ section: "received" }).match(/data-reached="true"/g)).toHaveLength(2);
  expect(render({ section: "planned" })).toBe("");
  expect(render({ section: null })).toBe("");
});
