import { expect, test } from "@playwright/test";
import { createSafeTestPool } from "../tests/helpers/safe-test-database";
import { t, type Locale } from "../i18n";
import { en } from "../i18n/en";
import { es } from "../i18n/es";
import { cleanTransfers, signIn } from "./transfer-fixtures";

function filterLabels(locale: Locale) {
  return [
    t(locale, "phasePlanned"),
    t(locale, "phaseSent"),
    t(locale, "boardArriving"),
    t(locale, "phaseReceived"),
    t(locale, "phaseProcessing"),
    t(locale, "phaseReady"),
    t(locale, "boardReturning"),
    t(locale, "boardRecentlyReturned"),
  ];
}

test("Sent can be hidden from the board section filter and stays in lifecycle order", async ({ page, context }) => {
  const pool = createSafeTestPool();
  const staff: string[] = [];
  await page.setViewportSize({ width: 390, height: 844 });
  try {
    await signIn(context, pool, staff, "+12125550163");
    await page.goto("/board?store=soho");
    const sent = page.getByRole("region", { name: en.phaseSent });
    await expect(sent).toContainText(en.boardNoBatches);

    await page.locator("summary").filter({ hasText: en.boardSections }).click();
    const options = page.locator(".view-panel .view-option");
    await expect(options).toHaveText(filterLabels("en"));
    await expect(page.getByRole("checkbox", { name: en.phaseSent, exact: true })).toBeChecked();
    await page.screenshot({ path: "/opt/cursor/artifacts/sent-section-filter-390.png" });

    await page.getByRole("checkbox", { name: en.phaseSent, exact: true }).uncheck();
    await page.getByRole("button", { name: en.boardSaveSections }).click();
    await expect(page.getByText(en.boardSectionsSaved, { exact: true })).toBeVisible();
    await expect(sent).toHaveCount(0);
    const badge = page.getByRole("img", { name: t("en", "boardHiddenBadge", { count: 1 }) });
    await expect(badge).toHaveText("1");

    await page.reload();
    await expect(page.getByRole("region", { name: en.phaseSent })).toHaveCount(0);
    await expect(badge).toHaveText("1");

    await page.locator("summary").filter({ hasText: en.boardSections }).click();
    await page.getByRole("checkbox", { name: en.phaseSent, exact: true }).check();
    await expect(page.getByRole("region", { name: en.phaseSent })).toContainText(en.boardNoBatches);
    await page.getByRole("button", { name: en.boardSaveSections }).click();
    await expect(page.getByText(en.boardSectionsSaved, { exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: en.phaseSent })).toContainText(en.boardNoBatches);
    await expect(badge).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("region", { name: en.phaseSent })).toContainText(en.boardNoBatches);
    await expect(page.getByRole("img", { name: t("en", "boardHiddenBadge", { count: 1 }) })).toHaveCount(0);

    await page.goto("/");
    await page.getByLabel(en.language).selectOption("es");
    await page.getByRole("button", { name: en.saveLanguage }).click();
    await expect(page.getByRole("heading", { name: es.profile, exact: true })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "es");
    await page.goto("/board?store=soho");
    await page.locator("summary").filter({ hasText: t("es", "boardSections") }).click();
    await expect(page.locator(".view-panel .view-option")).toHaveText(filterLabels("es"));
    await expect(page.getByRole("checkbox", { name: t("es", "phaseSent"), exact: true })).toBeChecked();
  } finally {
    await cleanTransfers(pool, staff, []);
  }
});
