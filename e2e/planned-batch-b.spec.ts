import { mkdir } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { createPool } from "../db/client";
import { t } from "../i18n";
import { en } from "../i18n/en";
import { cleanTransfers, sendPlannedBatch, signIn } from "./transfer-fixtures";

test("planned batch direction B: create, add, remove, undo, retry, cancel, and send", async ({ page, context }) => {
  const pool = createPool(process.env.DATABASE_URL);
  const staff: string[] = [];
  const first = "B-005";
  const second = "B-008";
  const third = "B-010";
  const shots = "test-results/b-states";
  await mkdir(shots, { recursive: true });
  await page.setViewportSize({ width: 390, height: 844 });
  try {
    await signIn(context, pool, staff, "+12125550171");
    await pool.query("update staff set name='Daniel Ansong', role='admin' where id=$1", [staff[0]]);
    const dueToday = new Date();
    const dueWed = new Date(dueToday.getTime() + 2 * 24 * 60 * 60 * 1000);
    await pool.query(
      `insert into cents_orders
        (store_id, order_number, status, due_at, source, customer_first_name, customer_last_name, customer_last_initial, created_at, updated_at)
       values
        ('soho',$1,'SUBMITTED',$4,'fixture','Ada','Okafor','O',now(),now()),
        ('soho',$2,'SUBMITTED',$4,'fixture','Karin','Lindqvist','L',now(),now()),
        ('soho',$3,'SUBMITTED',$5,'fixture','Tomas','Marchetti','M',now(),now())`,
      [first, second, third, dueToday, dueWed],
    );
    await page.goto("/orders?store=soho");
    await expect(page.locator(".who-role")).toHaveText("Admin");
    await expect(page.locator(".who-stack strong")).toHaveText("Daniel A");
    await page.getByRole("checkbox", { name: "#" + first, exact: true }).check();
    await page.getByRole("button", { name: en.ordersCreatePlan }).click();
    const batch = (await page.getByRole("heading", { name: /^SOHO-B/ }).innerText()).trim();
    await expect(page.getByRole("status").filter({ hasText: en.savedChanges })).toBeVisible();
    await page.screenshot({ path: `${shots}/390-edit.png` });

    await page.goto(`/board?store=soho&batch=${encodeURIComponent(batch)}`);
    await expect(page.locator(".plan-screen .prog")).toHaveCount(0);
    await expect(page.getByText(en.boardNoHandoffs)).toBeVisible();
    await page.screenshot({ path: `${shots}/390-detail.png` });
    await page.setViewportSize({ width: 320, height: 700 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: `${shots}/320-detail.png` });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("link", { name: en.boardEditPlan, exact: true }).click();

    const add = page.getByRole("dialog", { name: en.addOrders });
    await page.getByRole("button", { name: en.addOrders, exact: true }).click();
    await add.getByRole("button", { name: t("en", "pickOrder", { id: second }) }).click();
    await add.getByRole("button", { name: t("en", "pickOrder", { id: third }) }).click();
    await page.screenshot({ path: `${shots}/390-selected.png` });
    await add.getByRole("button", { name: en.closeKeepsPicks }).click();
    await expect(page.getByText(t("en", "pickedMany", { count: 2 }))).toBeVisible();
    await page.screenshot({ path: `${shots}/390-picked-closed.png` });
    await page.getByRole("button", { name: en.addOrders, exact: true }).click();
    await expect(add.getByRole("button", { name: t("en", "unpickOrder", { id: second }) })).toHaveAttribute("aria-pressed", "true");
    await page.screenshot({ path: `${shots}/390-reopen.png` });
    await add.getByRole("button", { name: t("en", "addManyOrders", { count: 2 }) }).click();
    await expect(page.getByRole("button", { name: t("en", "removeFromBatch", { id: third }) })).toBeVisible();
    await expect(page.getByText(t("en", "eligibleMany", { count: 0, store: "SoHo" }))).toBeVisible();

    await page.route("**/api/batches", (route) => route.abort(), { times: 1 });
    await page.getByRole("button", { name: t("en", "removeFromBatch", { id: second }) }).click();
    await expect(page.getByRole("button", { name: en.retrySave, exact: true })).toBeVisible();
    await expect(page.getByText(en.notSaved)).toBeVisible();
    await expect(page.getByRole("button", { name: t("en", "removeFromBatch", { id: second }) })).toBeVisible();
    await page.screenshot({ path: `${shots}/390-error.png` });
    await page.getByRole("button", { name: en.retrySave, exact: true }).click();
    await expect(page.getByRole("button", { name: t("en", "removeFromBatch", { id: second }) })).toHaveCount(0);
    await expect(page.getByText(t("en", "eligibleOne", { count: 1, store: "SoHo" }))).toBeVisible();

    await page.getByRole("button", { name: t("en", "removeFromBatch", { id: third }) }).click();
    const toast = page.locator(".rb-toast");
    await expect(toast).toContainText(third);
    await expect(page.getByText(t("en", "eligibleOne", { count: 1, store: "SoHo" }))).toBeVisible();
    await page.screenshot({ path: `${shots}/390-removed.png` });
    await toast.getByRole("button", { name: en.undo, exact: true }).click();
    await expect(toast).toHaveCount(0);
    await expect(page.getByRole("button", { name: t("en", "removeFromBatch", { id: third }) })).toBeVisible();

    await page.getByRole("button", { name: t("en", "removeFromBatch", { id: third }) }).click();
    await expect(page.getByText(t("en", "eligibleOne", { count: 1, store: "SoHo" }))).toBeVisible();
    await expect(page.getByText(t("en", "eligibleMany", { count: 2, store: "SoHo" }))).toBeVisible({ timeout: 8000 });

    await page.getByRole("button", { name: en.ordersCancelBatch, exact: true }).click();
    const cancel = page.getByRole("dialog", { name: t("en", "cancelBatchAsk", { batch }) });
    await expect(cancel.getByRole("button", { name: en.keepBatch })).toBeVisible();
    await page.screenshot({ path: `${shots}/390-cancel.png` });
    await cancel.getByRole("button", { name: en.keepBatch, exact: true }).click();
    await expect(cancel).toBeHidden();

    let release = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    await page.route("**/api/batches", async (route) => {
      await gate;
      await route.continue();
    }, { times: 1 });
    await page.getByRole("button", { name: t("en", "removeFromBatch", { id: first }) }).click();
    await expect(page.getByText(en.savingChanges)).toBeVisible();
    await page.screenshot({ path: `${shots}/390-saving.png` });
    release();
    await expect(page.getByRole("status").filter({ hasText: en.savedChanges })).toBeVisible();

    await page.setViewportSize({ width: 320, height: 700 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: `${shots}/320-edit.png` });
    await page.getByRole("button", { name: en.addOrders, exact: true }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: `${shots}/320-selected.png` });
    await page.getByRole("button", { name: en.closeKeepsPicks }).click();
    await page.setViewportSize({ width: 390, height: 844 });

    await page.getByRole("button", { name: en.ordersCancelBatch, exact: true }).click();
    await page.getByRole("button", { name: en.yesCancelBatch, exact: true }).click();
    await expect(page.getByRole("checkbox", { name: "#" + second })).toBeVisible();
    await page.getByRole("checkbox", { name: "#" + second, exact: true }).check();
    await page.getByRole("button", { name: en.ordersCreatePlan }).click();
    await sendPlannedBatch(page, en.ordersMarkSent);
    await expect(page.getByText(/Marked SOHO-B/)).toBeVisible();
  } finally {
    await cleanTransfers(pool, staff, [first, second, third]);
  }
});
