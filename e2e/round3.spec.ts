import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { createSafeTestPool } from "../tests/helpers/safe-test-database";
import { batchErrors } from "../i18n/batch-errors";
import { t } from "../i18n";
import { en } from "../i18n/en";
import { cleanTransfers, confirmAction, sendPlannedBatch, signIn } from "./transfer-fixtures";

const reasonJoin = " — ";

async function contrast(page: Page) {
  const results = await new AxeBuilder({ page }).withRules(["color-contrast"]).analyze();
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
}

test("Round 3 move-back, dock, history and return hint", async ({ page, context }) => {
  const pool = createSafeTestPool();
  const staff: string[] = [];
  const first = "R3-2401";
  const second = "R3-2402";
  await page.setViewportSize({ width: 390, height: 844 });
  try {
    await signIn(context, pool, staff, "+12125550188");
    await pool.query(
      `insert into cents_orders
        (store_id, order_number, status, source, customer_first_name, customer_last_name, customer_last_initial, created_at, updated_at)
       values
        ('soho',$1,'SUBMITTED','webhook','Dana','Whitfield','W',now(),now()),
        ('soho',$2,'SUBMITTED','webhook','Tomas','Marchetti','M',now(),now())`,
      [first, second],
    );
    await page.goto("/orders?store=soho");
    await page.getByRole("checkbox", { name: "#" + first, exact: true }).check();
    await page.getByRole("checkbox", { name: "#" + second, exact: true }).check();
    await page.getByRole("button", { name: en.ordersCreatePlan }).click();
    const batch = (await page.getByRole("heading", { name: /^SOHO-B/ }).innerText()).trim();
    await sendPlannedBatch(page, en.ordersMarkSent);
    await expect(page.getByText(t("en", "ordersSentStatus", { batch }))).toBeVisible();
    await page.goto("/board?store=east_village&batch=" + encodeURIComponent(batch));
    await expect(page.getByRole("heading", { name: batch, exact: true })).toBeVisible();

    const dock = page.locator(".dock-pin");
    const receive = dock.getByRole("button", { name: en.boardMarkBatchReceived, exact: true });
    await expect(receive).toBeVisible();
    expect(await dock.evaluate(node => getComputedStyle(node).position)).toBe("fixed");
    const box = await dock.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.y + box!.height).toBeGreaterThan(820);
    expect(box!.y + box!.height).toBeLessThanOrEqual(844);
    expect(await receive.evaluate(node => Number.parseFloat(getComputedStyle(node).minHeight))).toBeGreaterThanOrEqual(56);

    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const history = page.locator("details.acc");
    const summary = history.locator("> summary");
    const summaryBox = await summary.boundingBox();
    const dockTop = (await dock.boundingBox())!.y;
    expect(summaryBox).toBeTruthy();
    expect(summaryBox!.y + summaryBox!.height).toBeLessThanOrEqual(dockTop);
    const secondary = page.locator(".secondary-actions").getByRole("link").last();
    const secondaryBox = await secondary.boundingBox();
    expect(secondaryBox).toBeTruthy();
    expect(secondaryBox!.y + secondaryBox!.height).toBeLessThanOrEqual(dockTop);
    await expect(secondary).toHaveText(en.boardCheckSent);
    const ordersBox = await page.locator(".card.ords").boundingBox();
    expect(ordersBox).toBeTruthy();
    expect(secondaryBox!.y - (ordersBox!.y + ordersBox!.height)).toBeGreaterThanOrEqual(16);
    expect(summaryBox!.y - (secondaryBox!.y + secondaryBox!.height)).toBeGreaterThanOrEqual(16);
    const summaryText = (await summary.innerText()).replace(/\s+/g, " ");
    expect(summaryText.toLowerCase()).toContain(en.handoffHistory.toLowerCase());
    expect(summaryText).toMatch(/Step \d+ of 7/);
    expect(summaryText.toLowerCase()).not.toContain("sent the batch");
    await expect(history).toHaveJSProperty("open", false);
    expect(await summary.evaluate(node => getComputedStyle(node).borderBottomWidth)).toBe("0px");
    expect(await summary.evaluate(node => getComputedStyle(node).paddingTop)).toBe(
      await summary.evaluate(node => getComputedStyle(node).paddingBottom),
    );
    await summary.click();
    await expect(history).toHaveJSProperty("open", true);
    expect(await summary.evaluate(node => getComputedStyle(node).borderBottomWidth)).toBe("1px");
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const lastHistory = history.locator(".tl li").last();
    await expect(lastHistory).toContainText(en.phaseReturned);
    const lastHistoryBox = await lastHistory.boundingBox();
    const dockAfterOpen = await dock.boundingBox();
    expect(lastHistoryBox).toBeTruthy();
    expect(dockAfterOpen).toBeTruthy();
    expect(lastHistoryBox!.y + lastHistoryBox!.height).toBeLessThanOrEqual(dockAfterOpen!.y);
    const bodyPad = await page.locator(".e2e-body.has-dock").evaluate(node => Number.parseFloat(getComputedStyle(node).paddingBottom));
    expect(bodyPad).toBeGreaterThanOrEqual(dockAfterOpen!.height);
    await contrast(page);

    await confirmAction(page, en.boardMarkBatchReceived);
    await expect(page.locator(".bd-head .badge")).toHaveText(en.phaseReceived);
    const row = page.locator("button.order-row").filter({ hasText: first });
    await expect(row).toHaveAccessibleName(new RegExp("#" + first));
    await expect(row).toHaveAccessibleName(new RegExp(first));
    await row.click();
    const order = page.getByRole("dialog");
    await expect(order.getByRole("button", { name: en.close, exact: true })).toBeVisible();
    await expect(order.getByText(t("en", "orderInBatch", { batch }))).toBeVisible();
    await expect(order.getByRole("button", { name: batch, exact: true })).toHaveCount(0);
    const visibleNumber = await order.locator(".ocard-num").evaluate(node => {
      const copy = node.cloneNode(true) as HTMLElement;
      copy.querySelectorAll(".sr-only").forEach(item => item.remove());
      return (copy.textContent ?? "").replace(/\s+/g, "");
    });
    expect(visibleNumber).toBe(first);
    await expect(order.locator(".acc-order > summary")).not.toContainText("received the batch");
    await expect(order.locator("details.acc-order")).toHaveJSProperty("open", false);
    expect(await order.locator(".acc-order > summary").evaluate(node => getComputedStyle(node).borderBottomWidth)).toBe("0px");
    await expect(order.locator(".ocard-last")).toContainText("received the batch");
    await expect(order.getByRole("button", { name: en.boardStartProcessing })).toBeVisible();
    await contrast(page);
    await confirmAction(page, en.boardStartProcessing);
    await expect(page.locator("button.order-row").filter({ hasText: first })).toContainText(en.phaseProcessing);

    await page.locator("button.order-row").filter({ hasText: first }).click();
    await page.getByRole("button", { name: en.moreOrderActions }).click();
    await page.getByRole("menuitem", { name: en.boardBackToReceived }).click();
    const moveBack = page.getByRole("dialog", { name: t("en", "moveBackTitle", { phase: en.phaseReceived }) });
    await expect(moveBack.getByRole("button", { name: en.moveBack })).toBeDisabled();
    await moveBack.getByRole("button", { name: en.reasonMislabeled }).click();
    await expect(moveBack.getByRole("button", { name: en.moveBack })).toBeEnabled();
    await expect(moveBack.getByLabel(en.moveBackNoteOptional)).toBeVisible();
    await moveBack.getByRole("button", { name: en.reasonOther }).click();
    await expect(moveBack.getByRole("button", { name: en.moveBack })).toBeDisabled();
    await expect(moveBack.getByLabel(en.moveBackNoteRequired)).toBeVisible();
    await moveBack.getByLabel(en.moveBackNoteRequired).fill("x".repeat(1200));
    await expect(moveBack.getByLabel(en.moveBackNoteRequired)).toHaveValue("x".repeat(1000));
    await moveBack.getByRole("button", { name: en.reasonMislabeled }).click();
    const capped = 1000 - ("Mislabeled" + reasonJoin).length;
    await expect(moveBack.getByLabel(en.moveBackNoteOptional)).toHaveValue("x".repeat(capped));
    await moveBack.getByLabel(en.moveBackNoteOptional).fill("");
    await expect(moveBack.getByRole("button", { name: en.moveBack })).toBeEnabled();
    await contrast(page);
    await moveBack.getByRole("button", { name: en.moveBack }).click();
    await expect(page.getByRole("heading", { name: batch, exact: true })).toBeVisible();

    await page.locator("button.order-row").filter({ hasText: first }).click();
    const returned = page.getByRole("dialog");
    await returned.locator("details.acc > summary").click();
    await expect(returned.locator(".exc .exc-tag")).toHaveText(en.exception);
    await expect(returned.locator(".exc .ph")).toContainText(t("en", "movedBackTo", { phase: en.phaseReceived }));
    await contrast(page);
    await returned.getByRole("button", { name: en.close }).click();
    await expect(page.locator("button.order-row").filter({ hasText: first })).toBeFocused();

    await confirmAction(page, t("en", "boardStartProcessingMany", { count: 2 }));
    await expect(page.locator(".bd-head .badge")).toHaveText(en.phaseProcessing);
    await confirmAction(page, t("en", "boardMarkRemainingReady", { count: 2 }));
    await expect(page.locator(".bd-head .badge")).toHaveText(en.phaseReady);
    await page.locator("button.order-row").filter({ hasText: first }).click();
    await expect(page.locator(".info-band")).toHaveCount(1);
    await expect(page.locator(".info-band")).toHaveText(t("en", "boardAllReady", { count: 2 }));
    await expect(page.locator(".info-band")).not.toContainText(en.phaseReady);
    await page.getByRole("button", { name: en.close }).click();
    await page.locator("button.order-row").filter({ hasText: second }).click();
    await expect(page.locator(".info-band")).toHaveCount(0);
  } finally {
    await cleanTransfers(pool, staff, [first, second]);
  }
});

test("a stale move-back shows the error inside the sheet and refresh recovers", async ({ page, context }) => {
  const pool = createSafeTestPool();
  const staff: string[] = [];
  const ticket = "R3-409";
  await page.setViewportSize({ width: 390, height: 844 });
  try {
    await signIn(context, pool, staff, "+12125550189");
    await pool.query(
      `insert into cents_orders
        (store_id, order_number, status, source, customer_first_name, customer_last_name, customer_last_initial, created_at, updated_at)
       values ('soho',$1,'SUBMITTED','webhook','Dana','Whitfield','W',now(),now())`,
      [ticket],
    );
    await page.goto("/orders?store=soho");
    await page.getByRole("checkbox", { name: "#" + ticket, exact: true }).check();
    await page.getByRole("button", { name: en.ordersCreatePlan }).click();
    const batch = (await page.getByRole("heading", { name: /^SOHO-B/ }).innerText()).trim();
    await sendPlannedBatch(page, en.ordersMarkSent);
    await page.goto("/board?store=east_village&batch=" + encodeURIComponent(batch));
    await confirmAction(page, en.boardMarkBatchReceived);
    await expect(page.locator(".bd-head .badge")).toHaveText(en.phaseReceived);
    await page.locator("button.order-row").filter({ hasText: ticket }).click();
    await confirmAction(page, en.boardStartProcessing);
    await expect(page.locator("button.order-row").filter({ hasText: ticket })).toContainText(en.phaseProcessing);
    await page.locator("button.order-row").filter({ hasText: ticket }).click();
    await page.getByRole("button", { name: en.moreOrderActions }).click();
    await page.getByRole("menuitem", { name: en.boardBackToReceived }).click();
    const moveBack = page.getByRole("dialog", { name: t("en", "moveBackTitle", { phase: en.phaseReceived }) });
    await moveBack.getByRole("button", { name: en.reasonMislabeled }).click();
    await moveBack.getByLabel(en.moveBackNoteOptional).fill("keep this note");
    await pool.query("update batches set version = version + 1 where id = $1", [batch]);
    await moveBack.getByRole("button", { name: en.moveBack }).click();
    const alert = moveBack.getByRole("alert");
    await expect(alert).toBeVisible();
    await expect(alert).toContainText(batchErrors.BATCH_VERSION_CONFLICT.en);
    await expect(moveBack.getByRole("button", { name: en.moveBack })).toBeDisabled();
    await expect(moveBack.getByRole("button", { name: en.reasonMislabeled })).toHaveAttribute("aria-pressed", "true");
    await expect(moveBack.getByLabel(en.moveBackNoteOptional)).toHaveValue("keep this note");
    await alert.getByRole("button", { name: en.refreshBatch }).click();
    await expect(page.getByRole("heading", { name: batch, exact: true })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator("button.order-row").filter({ hasText: ticket })).toContainText(en.phaseProcessing);
  } finally {
    await cleanTransfers(pool, staff, [ticket]);
  }
});

test("an order sheet still closes while a change is uncertain", async ({ page, context }) => {
  const pool = createSafeTestPool();
  const staff: string[] = [];
  const ticket = "R3-UNCERTAIN";
  await page.setViewportSize({ width: 390, height: 844 });
  try {
    await signIn(context, pool, staff, "+12125550187");
    await pool.query(
      `insert into cents_orders
        (store_id, order_number, status, source, customer_first_name, customer_last_name, customer_last_initial, created_at, updated_at)
        values ('soho',$1,'SUBMITTED','webhook','Dana','Whitfield','W',now(),now())`,
      [ticket],
    );
    await page.goto("/orders?store=soho");
    await page.getByRole("checkbox", { name: "#" + ticket, exact: true }).check();
    await page.getByRole("button", { name: en.ordersCreatePlan }).click();
    const batch = (await page.getByRole("heading", { name: /^SOHO-B/ }).innerText()).trim();
    await sendPlannedBatch(page, en.ordersMarkSent);
    await page.goto("/board?store=east_village&batch=" + encodeURIComponent(batch));
    await page.route("**/api/batches**", route => route.abort());
    await confirmAction(page, en.boardMarkBatchReceived);
    await expect(page.getByText(en.retryToCheck)).toBeVisible();
    await page.locator("button.order-row").click();
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByRole("button", { name: en.close, exact: true })).toBeEnabled();
    await sheet.getByRole("button", { name: en.close, exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("button", { name: en.checkPending })).toBeVisible();
  } finally {
    await page.unroute("**/api/batches**").catch(() => undefined);
    await cleanTransfers(pool, staff, [ticket]);
  }
});
