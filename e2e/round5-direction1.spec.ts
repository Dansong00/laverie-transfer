import { expect, test, type Locator, type Page } from "@playwright/test";
import { createSafeTestPool } from "../tests/helpers/safe-test-database";
import { t } from "../i18n";
import { dueLabel } from "../i18n/dates";
import { en } from "../i18n/en";
import { cleanTransfers, signIn } from "./transfer-fixtures";

const nyCalendar = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function dueOn(offsetDays: number) {
  const [year, month, day] = nyCalendar.format(new Date()).split("-").map(Number);
  if (!year || !month || !day) throw new Error("New York calendar date was unreadable");
  return new Date(Date.UTC(year, month - 1, day + offsetDays, 17, 0, 0));
}

async function overflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

async function orderIds(dialog: Locator) {
  return dialog.locator(".ord-num").evaluateAll(nodes => nodes.map(node => (node.textContent ?? "").replace("#", "").trim()));
}

async function expectOpaque(dialog: Locator) {
  const color = await dialog.evaluate(node => getComputedStyle(node).backgroundColor);
  expect(color).toBe("rgb(255, 255, 255)");
}

test("planned cards open the editor, rows open or remove, and send confirms onto Sent", async ({ page, context }) => {
  test.setTimeout(120_000);
  const pool = createSafeTestPool();
  const staff: string[] = [];
  const kept = "R5-KEEP";
  const gone = "R5-GONE";
  const overdue = "R5-OVER";
  const today = "R5-TODAY";
  const wedA = "R5-WEDA";
  const wedB = "R5-WEDB";
  const later = "R5-LATER";
  const numbers = [kept, gone, overdue, today, wedA, wedB, later];
  await page.setViewportSize({ width: 390, height: 844 });
  try {
    await signIn(context, pool, staff, "+12125550161");
    await pool.query("update staff set name='Daniel Ansong' where id=$1", [staff[0]]);
    const overdueAt = dueOn(-10);
    await pool.query(
      `insert into cents_orders
        (store_id, order_number, status, due_at, source, customer_first_name, customer_last_name, customer_last_initial, created_at, updated_at)
       values
        ('soho',$1,'SUBMITTED',$8,'fixture','Ada','Okafor','O',now(),now()),
        ('soho',$2,'SUBMITTED',$9,'fixture','Karin','Lindqvist','L',now(),now()),
        ('soho',$3,'SUBMITTED',$10,'fixture','Jordan','Phelps','P',now(),now()),
        ('soho',$4,'SUBMITTED',$11,'fixture','Dana','Whitfield','W',now(),now()),
        ('soho',$5,'SUBMITTED',$12,'fixture','Mateo','Castillo','C',now(),now()),
        ('soho',$6,'SUBMITTED',$13,'fixture','Astrid','Berg','B',now(),now()),
        ('soho',$7,'SUBMITTED',$14,'fixture','Elena','Novak','N',now(),now())`,
      [...numbers, dueOn(0), dueOn(2), overdueAt, dueOn(0), dueOn(2), dueOn(2), dueOn(8)],
    );
    await page.goto("/board?store=soho");
    await expect(page.getByRole("region", { name: en.phaseSent })).toContainText(en.boardNoBatches);
    const emptySent = page.getByRole("region", { name: en.phaseSent });
    await expect(emptySent.getByText(en.boardNoBatches)).toBeHidden();
    await emptySent.locator("summary").press("Enter");
    await expect(emptySent.getByText(en.boardNoBatches)).toBeVisible();
    await emptySent.locator("summary").press("Space");
    await expect(emptySent.getByText(en.boardNoBatches)).toBeHidden();
    await page.screenshot({ path: "/opt/cursor/artifacts/board-empty-sent-390.png", fullPage: true });

    await page.goto("/orders?store=soho");
    await expect(page.getByRole("button", { name: en.ordersCreatePlan })).toHaveCount(0);
    await expect(page.getByRole("button", { name: en.ordersEmptyAction })).toBeVisible();
    await page.getByRole("button", { name: en.ordersEmptyAction }).press("Enter");
    const emptyPlan = page.getByRole("dialog", { name: en.ordersCreatePlan });
    await expect(emptyPlan).toContainText(en.ordersConfirmEmptyPlan);
    await emptyPlan.press("Escape");
    await expect(emptyPlan).toHaveCount(0);
    await page.getByRole("checkbox", { name: "#" + kept, exact: true }).check();
    await expect(page.getByRole("button", { name: en.ordersEmptyAction })).toHaveCount(0);
    await page.getByRole("checkbox", { name: "#" + gone, exact: true }).check();
    await page.getByRole("button", { name: en.ordersCreatePlan }).click();
    const batch = (await page.getByRole("heading", { name: /^SOHO-B/ }).innerText()).trim();

    const cardhead = page.locator(".r4-cardhead");
    await expect(cardhead).toBeVisible();
    expect(await cardhead.evaluate(node => getComputedStyle(node).paddingLeft)).toBe("16px");
    expect(await page.locator(".r4row").first().evaluate(node => getComputedStyle(node).paddingLeft)).toBe("16px");
    await expect(page.getByRole("heading", { name: t("en", "inThisBatch", { count: 2 }) })).toBeVisible();
    await expect(page.getByRole("link", { name: t("en", "boardBackToStore", { store: "SoHo" }) })).toBeVisible();
    await page.screenshot({ path: "/opt/cursor/artifacts/edit-390.png", fullPage: true });
    await page.goto("/board?store=soho");
    await expect(page.getByRole("link", { name: en.boardEditPlan, exact: true })).toBeVisible();
    await page.screenshot({ path: "/opt/cursor/artifacts/board-390.png", fullPage: true });
    await page.getByRole("link", { name: batch, exact: true }).click();
    await expect(page).toHaveURL(/\/orders\?store=soho&batch=/);

    await page.getByRole("button", { name: t("en", "openOrder", { id: kept, name: "Okafor" }) }).click();
    const order = page.getByRole("dialog", { name: kept });
    await expect(order.getByText(t("en", "orderInBatch", { batch }))).toBeVisible();
    await expect(order.getByText(en.dueToday)).toBeVisible();
    await expect(order.getByText(en.phasePlanned)).toBeVisible();
    await order.getByRole("button", { name: en.close }).click();
    await expect(order).toBeHidden();
    await expect(page.getByRole("button", { name: t("en", "removeFromBatch", { id: kept }) })).toBeVisible();

    await page.getByRole("button", { name: t("en", "removeFromBatch", { id: gone }) }).click();
    const toast = page.locator(".rb-toast");
    await expect(toast).toContainText(gone);
    await page.getByRole("button", { name: en.addOrders, exact: true }).click();
    await expect(toast).toHaveCount(0);
    const add = page.getByRole("dialog", { name: en.addOrders });
    const ids = await orderIds(add);
    await page.screenshot({ path: "/opt/cursor/artifacts/add-sheet-390.png" });
    expect(ids[0]).toBe(gone);
    expect(ids.slice(1)).toEqual([overdue, today, wedA, wedB, later]);
    await expect(add.locator(".r4-due.is-over")).toHaveText(dueLabel("en", overdueAt));
    await add.getByRole("button", { name: en.closeKeepsPicks }).click();

    await page.getByRole("button", { name: en.addOrders, exact: true }).click();
    const reopened = page.getByRole("dialog", { name: en.addOrders });
    const afterClose = await orderIds(reopened);
    expect(afterClose[0]).toBe(overdue);
    expect(afterClose).toContain(gone);
    await reopened.getByRole("button", { name: en.closeKeepsPicks }).click();

    await page.getByRole("button", { name: t("en", "removeFromBatch", { id: kept }) }).click();
    const expired = page.locator(".rb-toast");
    await expect(expired).toContainText(kept);
    await expect(expired).toHaveCount(0, { timeout: 8_000 });
    await page.getByRole("button", { name: en.addOrders, exact: true }).click();
    const afterExpiry = page.getByRole("dialog", { name: en.addOrders });
    const expiredIds = await orderIds(afterExpiry);
    expect(expiredIds[0]).toBe(overdue);
    expect(expiredIds).toContain(kept);
    await afterExpiry.getByRole("button", { name: t("en", "pickOrder", { id: kept }) }).click();
    await afterExpiry.getByRole("button", { name: en.addOneOrder }).click();
    await expect(page.getByRole("button", { name: t("en", "removeFromBatch", { id: kept }) })).toBeVisible();
    await expect(page.getByRole("button", { name: en.ordersMarkSent, exact: true })).toBeEnabled();

    await page.getByRole("button", { name: en.ordersMarkSent, exact: true }).click();
    const confirm = page.getByRole("dialog", { name: t("en", "sendAskOne", { store: "East Village" }) });
    await expect(confirm).toContainText(t("en", "sendBody", { batch, orders: "1 order" }));
    await expectOpaque(confirm);
    await page.screenshot({ path: "/opt/cursor/artifacts/send-confirm-390.png" });
    await page.keyboard.press("Escape");
    await expect(confirm).toBeHidden();
    await expect(page.getByRole("heading", { name: batch, exact: true })).toBeVisible();

    await page.getByRole("button", { name: en.ordersMarkSent, exact: true }).click();
    await page.mouse.click(200, 80);
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await page.getByRole("button", { name: en.ordersMarkSent, exact: true }).click();
    await page.getByRole("button", { name: en.notYet, exact: true }).click();
    await expect(page.getByRole("heading", { name: batch, exact: true })).toBeVisible();

    await page.getByRole("button", { name: en.ordersMarkSent, exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: en.ordersMarkSent, exact: true }).click();
    await expect(page.getByRole("region", { name: en.phaseSent }).getByRole("link", { name: batch, exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: en.phaseSent }).getByRole("button")).toHaveCount(0);

    await page.screenshot({ path: "/opt/cursor/artifacts/board-sent-390.png", fullPage: true });
    await page.goto(`/board?store=soho&batch=${encodeURIComponent(batch)}`);
    await expect(page.getByRole("heading", { name: batch, exact: true })).toBeVisible();
    await expect(page.locator(".lock-line")).toHaveCount(0);
    const sentRow = page.locator("button.order-row");
    await expect(sentRow.locator(".r4-due")).toHaveText(en.dueToday);
    await expect(sentRow.locator(".badge")).toHaveCount(0);
    await expect(page.getByRole("button", { name: t("en", "removeFromBatch", { id: kept }) })).toHaveCount(0);
    await page.screenshot({ path: "/opt/cursor/artifacts/sent-view-390.png", fullPage: true });
    await expect(page.getByRole("heading", { name: en.handoffHistory })).toBeVisible();
    await expect(page.getByRole("button", { name: en.boardMarkBatchReceived })).toHaveCount(0);
    await expect(page.getByRole("button", { name: en.addOrders })).toHaveCount(0);
    expect(await page.locator(".acc > summary, .acc-empty").first().evaluate(node => getComputedStyle(node).paddingLeft)).toBe("16px");

    await page.goto(`/board?store=east_village&batch=${encodeURIComponent(batch)}`);
    await expect(page.getByRole("button", { name: en.boardMarkBatchReceived })).toBeVisible();
    await expect(page.locator(".lock-line")).toHaveCount(0);
    await expect(page.locator("button.order-row .r4-due")).toHaveText(en.dueToday);

    await page.goto("/orders?store=soho");
    await page.getByRole("checkbox", { name: "#" + overdue, exact: true }).check();
    await page.getByRole("button", { name: en.ordersCreatePlan }).click();
    const planned = (await page.getByRole("heading", { name: /^SOHO-B/ }).innerText()).trim();
    await page.goto(`/board?store=soho&batch=${encodeURIComponent(planned)}`);
    await expect(page).toHaveURL(new RegExp(`/orders\\?store=soho&batch=${planned}`));

    const cancel = page.getByRole("button", { name: en.ordersCancelBatch, exact: true });
    const style = await cancel.evaluate(node => {
      const computed = getComputedStyle(node);
      return {
        border: computed.borderTopWidth,
        transform: computed.textTransform,
        weight: computed.fontWeight,
        size: computed.fontSize,
        color: computed.color,
        marginTop: computed.marginTop,
        marginBottom: computed.marginBottom,
        height: node.getBoundingClientRect().height,
      };
    });
    expect(style.border).toBe("0px");
    expect(style.transform).toBe("none");
    expect(style.weight).toBe("600");
    expect(style.size).toBe("16px");
    expect(style.color).toBe("rgb(194, 65, 12)");
    expect(style.marginTop).toBe("20px");
    expect(Number.parseFloat(style.marginBottom)).toBeGreaterThanOrEqual(24);
    expect(style.height).toBeGreaterThanOrEqual(44);
    await cancel.click();
    const cancelSheet = page.getByRole("dialog", { name: t("en", "cancelBatchAsk", { batch: planned }) });
    await expect(cancelSheet.getByRole("button", { name: en.keepBatch })).toBeVisible();
    await expectOpaque(cancelSheet);
    await page.screenshot({ path: "/opt/cursor/artifacts/cancel-confirm-390.png" });
    await expect(cancelSheet.getByRole("button", { name: en.yesCancelBatch })).toBeVisible();
    await cancelSheet.getByRole("button", { name: en.keepBatch, exact: true }).click();

    await page.setViewportSize({ width: 320, height: 700 });
    expect(await overflow(page)).toBeLessThanOrEqual(1);
    const chip = page.locator(".r4-due.is-over");
    const lines = await chip.evaluate(node => node.getClientRects().length);
    expect(lines).toBe(1);

    const family = await page.locator(".ord-num").first().evaluate(node => getComputedStyle(node).fontFamily);
    expect(family.toLowerCase()).toContain("anton id");
    expect(await page.evaluate(() => document.fonts.check('16px "Anton ID"'))).toBe(true);
  } finally {
    await cleanTransfers(pool, staff, numbers);
  }
});

test("Spanish edit copy fits at 320px, including Not saved", async ({ page, context }) => {
  test.setTimeout(120_000);
  const pool = createSafeTestPool();
  const staff: string[] = [];
  const ticket = "R5-ES";
  const sentTicket = "R5-ES2";
  try {
    await signIn(context, pool, staff, "+12125550162");
    await pool.query(
      `insert into cents_orders
        (store_id, order_number, status, due_at, source, customer_first_name, customer_last_name, customer_last_initial, created_at, updated_at)
       values ('soho',$1,'SUBMITTED',$2,'fixture','Ada','Okafor','O',now(),now())`,
      [ticket, dueOn(0)],
    );
    await page.goto("/");
    await page.getByLabel(en.language).selectOption("es");
    await page.getByRole("button", { name: en.saveLanguage }).click();
    await expect(page.getByRole("heading", { name: t("es", "profile"), exact: true })).toBeVisible();
    await page.goto("/orders?store=soho");
    await page.getByRole("checkbox", { name: "#" + ticket, exact: true }).check();
    await page.getByRole("button", { name: t("es", "ordersCreatePlan") }).click();
    await expect(page.getByRole("status").filter({ hasText: t("es", "savedChanges") })).toBeVisible();
    await expect(page.getByRole("heading", { name: /En este lote/ })).toBeVisible();
    await expect(page.getByText(t("es", "dueToday"))).toBeVisible();
    await expect(page.getByRole("button", { name: t("es", "ordersCancelBatch"), exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: t("es", "batchStoreBoard", { store: "SoHo" }) })).toBeVisible();

    await page.setViewportSize({ width: 320, height: 700 });
    expect(await overflow(page)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: "/opt/cursor/artifacts/edit-es-320.png", fullPage: true });
    await page.getByRole("button", { name: t("es", "ordersMarkSent"), exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: t("es", "ordersMarkSent"), exact: true }).click();
    const sent = page.getByRole("region", { name: t("es", "phaseSent") });
    const when = sent.locator(".bt-when");
    await expect(when).toBeVisible();
    expect(await when.evaluate(node => node.getClientRects().length)).toBe(1);
    expect(await when.innerText()).toMatch(/\u00a0ET$/);
    await page.screenshot({ path: "/opt/cursor/artifacts/sent-card-es-320.png" });

    await pool.query(
      `insert into cents_orders
        (store_id, order_number, status, due_at, source, customer_first_name, customer_last_name, customer_last_initial, created_at, updated_at)
       values ('soho',$1,'SUBMITTED',$2,'fixture','Ada','Okafor','O',now(),now())`,
      [sentTicket, dueOn(0)],
    );
    await page.goto("/orders?store=soho");
    await page.getByRole("checkbox", { name: "#" + sentTicket, exact: true }).check();
    await page.getByRole("button", { name: t("es", "ordersCreatePlan") }).click();
    await expect(page.getByRole("heading", { name: /En este lote/ })).toBeVisible();
    await page.route("**/api/batches", route => route.abort(), { times: 1 });
    await page.getByRole("button", { name: t("es", "removeFromBatch", { id: sentTicket }) }).click();
    await expect(page.getByText(t("es", "notSaved"))).toBeVisible();
    await expect(page.getByRole("button", { name: t("es", "retrySave"), exact: true })).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(1);
    const status = page.locator(".rb-status.is-error");
    const label = page.locator(".r4-cardhead .group-label");
    const stacked = await status.evaluate((node, selector) => {
      const other = document.querySelector(selector);
      if (!other) return false;
      return node.getBoundingClientRect().top >= other.getBoundingClientRect().bottom - 2;
    }, ".r4-cardhead .group-label");
    expect(stacked).toBe(true);
    expect(await label.evaluate(node => getComputedStyle(node).whiteSpace)).toBe("nowrap");
  } finally {
    await cleanTransfers(pool, staff, [ticket, sentTicket]);
  }
});
