import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { SectionFilter } from "../app/board/controls";
import { LaundryEmpty } from "../app/ui/laundry-empty";
import { stores } from "../db/stores";
import { t } from "../i18n";

const state = vi.hoisted(() => ({ busy: false, uncertain: false, message: "" }));
vi.mock("../app/board/store-actions", () => ({ useBoardChanges: () => state }));
vi.mock("../app/board/actions", () => ({ saveSections: vi.fn() }));

const stages = ["arriving", "sent", "planned", "received", "processing", "ready_for_return", "returning", "recently_returned"] as const;
type Stage = typeof stages[number];

function board(populated: Stage[], visible: readonly Stage[] = stages, locale: "en" | "es" = "en") {
  return renderToStaticMarkup(createElement(SectionFilter, {
    groups: stages.map(id => ({ id, name: id, count: Number(populated.includes(id)), content: id })),
    visible: [...visible], staffId: "demo", store: "soho", names: stores, locale, updatedAt: 0,
  }));
}

for (const locale of ["en", "es"] as const) {
  test(locale + " clear board retains stage controls, history and create", () => {
    for (const populated of [[], ["recently_returned"]] as Stage[][]) {
      const html = board(populated, stages, locale);
      expect(html).toContain(t(locale, "boardCaughtUp"));
      expect(html).toContain(t(locale, "boardNoActive", { store: stores.soho }));
      expect(html).toContain(t(locale, "boardCreateTransfer"));
      expect(html).toContain('class="empty-stage"');
    }
  });

  test(locale + " basket names the origin and has no extra controls", () => {
    const html = renderToStaticMarkup(createElement(LaundryEmpty, { locale, kind: "orders", store: stores.east_village }));
    expect(html).toContain(t(locale, "ordersEmptyTitle"));
    expect(html).toContain(stores.east_village);
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toMatch(/<button|<a |<input/);
  });
}

test("no active stage can be filtered into a false all-clear", () => {
  for (const id of stages.filter(stage => stage !== "recently_returned")) {
    expect(board([id])).not.toContain(t("en", "boardCaughtUp"));
    const hidden = board([id], stages.filter(stage => stage !== id));
    expect(hidden).not.toContain(t("en", "boardCaughtUp"));
    expect(hidden).toContain(t("en", "boardFilteredWork"));
  }
  expect(board([], [])).toContain(t("en", "boardHiddenSections"));
  expect(board([], [])).not.toContain(t("en", "boardCaughtUp"));
});

test("pending and failed actions cannot show a success illustration", () => {
  for (const key of ["busy", "uncertain", "message"] as const) {
    const initial = { ...state };
    try {
      Object.assign(state, { [key]: key === "message" ? "Failed" : true });
      expect(board([])).not.toContain(t("en", "boardCaughtUp"));
    } finally {
      Object.assign(state, initial);
    }
  }
});
