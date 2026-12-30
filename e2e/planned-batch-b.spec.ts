import { mkdir } from "node:fs/promises";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { createSafeTestPool } from "../tests/helpers/safe-test-database";
import { t } from "../i18n";
import { en } from "../i18n/en";
import { cleanTransfers, sendPlannedBatch, signIn } from "./transfer-fixtures";

test("planned batch direction B: create, add, remove, undo, retry, cancel, and send", async ({ page, context }) => {
  const pool = createSafeTestPool();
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

    await page.goto("/board?store=soho");
    const card = page.getByRole("listitem").filter({ has: page.getByRole("link", { name: batch, exact: true }) });
    await expect(card.getByRole("link", { name: en.boardEditPlan, exact: true })).toBeVisible();
    await card.getByRole("link", { name: batch, exact: true }).click();
    await expect(page).toHaveURL(/\/orders\?store=soho&batch=/);
    await expect(page.getByText(en.dueToday)).toBeVisible();
    await expect(page.locator(".plan-edit .prog")).toHaveCount(0);
    await page.screenshot({ path: `${shots}/390-detail.png` });
    await page.setViewportSize({ width: 320, height: 700 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: `${shots}/320-detail.png` });
    await page.setViewportSize({ width: 390, height: 844 });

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
    await expect(page.locator(".rb-toast")).toContainText(second);
    await expect(page.getByRole("button", { name: t("en", "removeFromBatch", { id: second }) })).toHaveCount(0);
    await expect(page.getByText(t("en", "eligibleMany", { count: 0, store: "SoHo" }))).toBeVisible();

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

async function openPlan(page: Page, context: BrowserContext, phone: string, numbers: string[]) {
  const pool = createSafeTestPool();
  const staff: string[] = [];
  await signIn(context, pool, staff, phone);
  await pool.query(
    `insert into cents_orders
      (store_id, order_number, status, due_at, source, customer_first_name, customer_last_name, customer_last_initial, created_at, updated_at)
     select 'soho', n, 'SUBMITTED', now(), 'fixture', 'Ada', 'Okafor', 'O', now(), now() from unnest($1::text[]) n`,
    [numbers],
  );
  await page.goto("/orders?store=soho");
  await page.getByRole("checkbox", { name: "#" + numbers[0], exact: true }).check();
  await page.getByRole("button", { name: en.ordersCreatePlan }).click();
  const batch = (await page.getByRole("heading", { name: /^SOHO-B/ }).innerText()).trim();
  return {
    pool, staff, batch,
    async cleanup() { await cleanTransfers(pool, staff, numbers); },
  };
}

test("a rejected add keeps picks until retry, and a hard 409 rolls the row back", async ({ page, context }) => {
  const first = "RB-ADD-1";
  const second = "RB-ADD-2";
  const plan = await openPlan(page, context, "+12125550172", [first, second]);
  try {
    await page.getByRole("button", { name: en.addOrders, exact: true }).click();
    const sheet = page.getByRole("dialog", { name: en.addOrders });
    await sheet.getByRole("button", { name: t("en", "pickOrder", { id: second }) }).click();
    await sheet.getByRole("button", { name: en.closeKeepsPicks }).click();
    await expect(page.getByText(t("en", "pickedOne", { count: 1 }))).toBeVisible();
    await page.route("**/api/batches", (route) => route.abort(), { times: 1 });
    await page.getByRole("button", { name: en.addOrders, exact: true }).click();
    await sheet.getByRole("button", { name: t("en", "addOneOrder") }).click();
    await expect(page.getByRole("button", { name: en.retrySave, exact: true })).toBeVisible();
    await expect(page.getByText(t("en", "pickedOne", { count: 1 }))).toBeVisible();
    await page.getByRole("button", { name: en.retrySave, exact: true }).click();
    await expect(page.getByRole("button", { name: t("en", "removeFromBatch", { id: second }) })).toBeVisible();
    await expect(page.getByText(t("en", "pickedOne", { count: 1 }))).toHaveCount(0);

    await page.route("**/api/batches", (route) => route.fulfill({
      status: 409,
      contentType: "application/json",
      body: JSON.stringify({ error: "BATCH_ORDERS_INELIGIBLE", message: "Orders no longer eligible: " + second, values: { orders: second } }),
    }), { times: 1 });
    await page.getByRole("button", { name: t("en", "removeFromBatch", { id: second }) }).click();
    await expect(page.getByText(en.notSaved)).toBeVisible();
    await expect(page.getByText("Orders no longer eligible: " + second)).toBeVisible();
    await expect(page.getByRole("button", { name: t("en", "removeFromBatch", { id: second }) })).toBeVisible();
    await page.getByRole("button", { name: en.retrySave, exact: true }).click();
    await expect(page.getByRole("button", { name: t("en", "removeFromBatch", { id: second }) })).toHaveCount(0);
  } finally {
    await plan.cleanup();
  }
});

test("a save in flight locks add, cancel, and send, and undo does not post twice", async ({ page, context }) => {
  const first = "RB-LOCK-1";
  const plan = await openPlan(page, context, "+12125550173", [first, "RB-LOCK-2"]);
  try {
    let release = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    await page.route("**/api/batches", async (route) => {
      await gate;
      await route.continue();
    }, { times: 1 });
    await page.getByRole("button", { name: t("en", "removeFromBatch", { id: first }) }).click();
    await expect(page.getByText(en.savingChanges)).toBeVisible();
    await expect(page.getByRole("button", { name: en.addOrders, exact: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: en.ordersCancelBatch, exact: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: en.ordersMarkSent, exact: true })).toBeDisabled();
    release();
    const toast = page.locator(".rb-toast");
    await expect(toast).toBeVisible();
    let posts = 0;
    const countPosts = (request: { method: () => string; url: () => string }) => {
      if (request.method() === "POST" && request.url().includes("/api/batches")) posts += 1;
    };
    page.on("request", countPosts);
    await page.route("**/api/batches", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      await route.continue();
    }, { times: 1 });
    await toast.getByRole("button", { name: en.undo, exact: true }).click();
    await expect(toast.getByRole("button", { name: en.undo, exact: true })).toBeDisabled();
    await toast.getByRole("button", { name: en.undo, exact: true }).click({ force: true }).catch(() => undefined);
    await expect(page.getByRole("status").filter({ hasText: en.savedChanges })).toBeVisible();
    expect(posts).toBe(1);
    page.off("request", countPosts);
    await expect(page.getByRole("button", { name: t("en", "removeFromBatch", { id: first }) })).toBeVisible();
  } finally {
    await plan.cleanup();
  }
});

test("closed picks survive back, and swiping the grabber keeps them", async ({ page, context }) => {
  const first = "RB-PICK-1";
  const second = "RB-PICK-2";
  const plan = await openPlan(page, context, "+12125550174", [first, second]);
  try {
    await page.getByRole("button", { name: en.addOrders, exact: true }).click();
    const sheet = page.getByRole("dialog", { name: en.addOrders });
    await sheet.getByRole("button", { name: t("en", "pickOrder", { id: second }) }).click();
    const grab = sheet.locator(".rb-grab");
    const box = await grab.boundingBox();
    if (!box) throw new Error("missing grabber");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + 90, { steps: 5 });
    await page.mouse.up();
    await expect(sheet).toBeHidden();
    await expect(page.getByText(t("en", "pickedOne", { count: 1 }))).toBeVisible();
    await page.getByRole("link", { name: t("en", "boardBackToStore", { store: "SoHo" }), exact: true }).click();
    await expect(page).toHaveURL(/\/board\?store=soho$/);
    await page.getByRole("link", { name: en.boardEditPlan, exact: true }).click();
    await expect(page.getByText(t("en", "pickedOne", { count: 1 }))).toBeVisible();
  } finally {
    await plan.cleanup();
  }
});

test("leaving during a save can finish it later, and a stale version retries on the latest one", async ({ page, context }) => {
  const first = "RB-LEAVE-1";
  const second = "RB-LEAVE-2";
  const plan = await openPlan(page, context, "+12125550175", [first, second]);
  try {
    await page.route("**/api/batches", async (route) => {
      const result = await route.fetch();
      expect(result.status()).toBe(200);
      await route.abort();
    }, { times: 1 });
    await page.getByRole("button", { name: t("en", "removeFromBatch", { id: first }) }).click();
    await expect(page.getByText(en.retryToCheck)).toBeVisible();
    expect(await page.evaluate(() => Object.keys(localStorage).some((key) => key.startsWith("planned-batch:")))).toBe(true);
    await page.getByRole("link", { name: t("en", "boardBackToStore", { store: "SoHo" }), exact: true }).click();
    await expect(page).toHaveURL(/\/board/);
    await page.getByRole("link", { name: en.boardEditPlan, exact: true }).click();
    await expect(page.getByRole("button", { name: en.retrySave, exact: true })).toBeVisible();
    await page.getByRole("button", { name: en.retrySave, exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: en.savedChanges })).toBeVisible();
    await expect(page.getByRole("button", { name: t("en", "removeFromBatch", { id: first }) })).toHaveCount(0);
  } finally {
    await page.unroute("**/api/batches");
    await plan.cleanup();
  }
});

test("retry reapplies a change onto the version another edit just saved", async ({ page, context }) => {
  const first = "RB-VER-1";
  const second = "RB-VER-2";
  const third = "RB-VER-3";
  const plan = await openPlan(page, context, "+12125550176", [first, second, third]);
  try {
    await page.evaluate(async ({ batch, order }) => {
      const response = await fetch("/api/batches", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          operationId: crypto.randomUUID(),
          kind: "updateBatch",
          origin: "soho",
          batchId: batch,
          expectedVersion: 1,
          add: [order],
          remove: [],
        }),
      });
      if (!response.ok) throw new Error(await response.text());
    }, { batch: plan.batch, order: second });
    await page.getByRole("button", { name: t("en", "removeFromBatch", { id: first }) }).click();
    await expect(page.getByText(en.notSaved)).toBeVisible();
    await expect(page.getByText("This batch changed, refresh.")).toBeVisible();
    await page.getByRole("button", { name: en.retrySave, exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: en.savedChanges })).toBeVisible();
    await expect(page.getByRole("button", { name: t("en", "removeFromBatch", { id: first }) })).toHaveCount(0);
    await expect(page.getByRole("button", { name: t("en", "removeFromBatch", { id: second }) })).toBeVisible();
    await page.getByRole("button", { name: en.addOrders, exact: true }).click();
    await page.getByRole("dialog", { name: en.addOrders }).getByRole("button", { name: t("en", "pickOrder", { id: third }) }).click();
    await page.getByRole("button", { name: en.addOneOrder }).click();
    await expect(page.getByRole("button", { name: t("en", "removeFromBatch", { id: third }) })).toBeVisible();
    const removed = await page.evaluate(async ({ batch, order }) => {
      const response = await fetch("/api/batches", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          operationId: crypto.randomUUID(),
          kind: "updateBatch",
          origin: "soho",
          batchId: batch,
          expectedVersion: 4,
          add: [],
          remove: [{ orderNumber: order, note: "planned-removal" }],
        }),
      });
      return response.ok ? "" : await response.text();
    }, { batch: plan.batch, order: second });
    expect(removed).toBe("");
    await page.getByRole("button", { name: t("en", "removeFromBatch", { id: third }) }).click();
    await expect(page.getByText(en.notSaved)).toBeVisible();
    await page.getByRole("button", { name: en.retrySave, exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: en.savedChanges })).toBeVisible();
    await expect(page.getByRole("button", { name: t("en", "removeFromBatch", { id: second }) })).toHaveCount(0);
    await expect(page.getByRole("button", { name: t("en", "removeFromBatch", { id: third }) })).toHaveCount(0);
  } finally {
    await plan.cleanup();
  }
});

test("undo after a lost removal is not undone by retry", async ({ page, context }) => {
  const first = "RB-UNDO-1";
  const plan = await openPlan(page, context, "+12125550177", [first, "RB-UNDO-2"]);
  try {
    await page.route("**/api/batches", async (route) => {
      const result = await route.fetch();
      expect(result.status()).toBe(200);
      await route.abort();
    }, { times: 1 });
    await page.getByRole("button", { name: t("en", "removeFromBatch", { id: first }) }).click();
    await expect(page.getByText(en.retryToCheck)).toBeVisible();
    await page.reload();
    const toast = page.locator(".rb-toast");
    await expect(toast).toContainText(first);
    await toast.getByRole("button", { name: en.undo, exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: en.savedChanges })).toBeVisible();
    await expect(page.getByRole("button", { name: t("en", "removeFromBatch", { id: first }) })).toBeVisible();
    await expect(page.getByRole("button", { name: en.retrySave, exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: en.checkPending, exact: true })).toHaveCount(0);
    const kept = await plan.pool.query(
      "select order_number from batch_orders where batch_id=$1 and active and removed_at is null",
      [plan.batch],
    );
    expect(kept.rows.map((row) => row.order_number)).toContain(first);
  } finally {
    await page.unroute("**/api/batches");
    await plan.cleanup();
  }
});

test("a recovered undo stays on the batch that lost the removal", async ({ page, context }) => {
  const first = "RB-Y-1";
  const second = "RB-Y-2";
  const plan = await openPlan(page, context, "+12125550178", [first, second]);
  try {
    await page.goto("/orders?store=soho");
    await page.getByRole("checkbox", { name: "#" + second, exact: true }).check();
    await page.getByRole("button", { name: en.ordersCreatePlan }).click();
    const other = (await page.getByRole("heading", { name: /^SOHO-B/ }).innerText()).trim();
    expect(other).not.toBe(plan.batch);
    await page.goto(`/orders?store=soho&batch=${encodeURIComponent(plan.batch)}`);
    await expect(page.getByRole("heading", { name: plan.batch, exact: true })).toBeVisible();
    await page.route("**/api/batches", async (route) => {
      const result = await route.fetch();
      expect(result.status()).toBe(200);
      await route.abort();
    }, { times: 1 });
    await page.getByRole("button", { name: t("en", "removeFromBatch", { id: first }) }).click();
    await expect(page.getByText(en.retryToCheck)).toBeVisible();
    const stored = await page.evaluate(() => {
      const key = Object.keys(localStorage).find((item) => item.startsWith("planned-batch:"));
      return key ? { key, body: localStorage.getItem(key) } : null;
    });
    if (!stored?.key || !stored.body?.includes(`"batchId":"${plan.batch}"`)) throw new Error("stored removal missing");
    await page.goto(`/orders?store=soho&batch=${encodeURIComponent(other)}`);
    await expect(page.getByRole("heading", { name: other, exact: true })).toBeVisible();
    await expect(page.getByText(en.previousUnconfirmed)).toHaveCount(0);
    await expect(page.locator(".rb-toast")).toHaveCount(0);
    await expect(page.getByRole("button", { name: t("en", "removeFromBatch", { id: second }) })).toBeEnabled();
    expect(await page.evaluate((key) => localStorage.getItem(key), stored.key)).toBe(stored.body);
    await page.goto(`/orders?store=soho&batch=${encodeURIComponent(plan.batch)}`);
    await expect(page.getByRole("heading", { name: plan.batch, exact: true })).toBeVisible();
    await expect(page.getByText(en.previousUnconfirmed)).toBeVisible();
  } finally {
    await page.unroute("**/api/batches");
    await plan.cleanup();
  }
});

test("a version conflict on Mark sent refreshes the batch and requires confirmation again", async ({ page, context }) => {
  const first = "RB-SEND-1";
  const second = "RB-SEND-2";
  const plan = await openPlan(page, context, "+12125550179", [first, second]);
  try {
    await page.evaluate(async ({ batch, order }) => {
      const response = await fetch("/api/batches", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          operationId: crypto.randomUUID(),
          kind: "updateBatch",
          origin: "soho",
          batchId: batch,
          expectedVersion: 1,
          add: [order],
          remove: [],
        }),
      });
      if (!response.ok) throw new Error(await response.text());
    }, { batch: plan.batch, order: second });

    const posts: { action?: string; expectedVersion?: number }[] = [];
    page.on("request", (request) => {
      if (request.method() !== "POST" || new URL(request.url()).pathname !== "/api/batches") return;
      try {
        posts.push(request.postDataJSON() as { action?: string; expectedVersion?: number });
      } catch {
        posts.push({});
      }
    });

    await page.locator(".dock-pin").getByRole("button", { name: en.ordersMarkSent, exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: en.ordersMarkSent, exact: true }).click();
    await expect(page.getByText(en.batchChangedReview, { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: t("en", "removeFromBatch", { id: second }) })).toBeVisible();
    await expect(page.getByRole("button", { name: en.retrySave, exact: true })).toHaveCount(0);
    expect(posts.filter((post) => post.action === "send")).toEqual([
      expect.objectContaining({ action: "send", expectedVersion: 1 }),
    ]);

    await page.locator(".dock-pin").getByRole("button", { name: en.ordersMarkSent, exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: en.ordersMarkSent, exact: true }).click();
    await expect(page.getByText(t("en", "ordersSentStatus", { batch: plan.batch }))).toBeVisible();
  } finally {
    await plan.cleanup();
  }
});

test("a version conflict on Cancel batch refreshes the batch and requires confirmation again", async ({ page, context }) => {
  const first = "RB-CAN-1";
  const second = "RB-CAN-2";
  const plan = await openPlan(page, context, "+12125550180", [first, second]);
  try {
    await page.evaluate(async ({ batch, order }) => {
      const response = await fetch("/api/batches", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          operationId: crypto.randomUUID(),
          kind: "updateBatch",
          origin: "soho",
          batchId: batch,
          expectedVersion: 1,
          add: [order],
          remove: [],
        }),
      });
      if (!response.ok) throw new Error(await response.text());
    }, { batch: plan.batch, order: second });

    await page.getByRole("button", { name: en.ordersCancelBatch, exact: true }).click();
    await page.getByRole("button", { name: en.yesCancelBatch, exact: true }).click();
    await expect(page.getByText(en.batchChangedReview, { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: plan.batch, exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: t("en", "removeFromBatch", { id: second }) })).toBeVisible();
    await expect(page.getByRole("button", { name: en.retrySave, exact: true })).toHaveCount(0);
    expect((await plan.pool.query("select cancelled_at from batches where id=$1", [plan.batch])).rows[0].cancelled_at).toBeNull();
  } finally {
    await plan.cleanup();
  }
});

test("opening or dismissing Send or Cancel after a failed save keeps Not saved and Retry", async ({ page, context }) => {
  const first = "RB-FAIL-1";
  const second = "RB-FAIL-2";
  const plan = await openPlan(page, context, "+12125550185", [first, second]);
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route("**/api/batches", (route) => route.fulfill({
      status: 409,
      contentType: "application/json",
      body: JSON.stringify({
        error: "BATCH_ORDERS_INELIGIBLE",
        message: "Orders no longer eligible: " + first,
        values: { orders: first },
      }),
    }), { times: 1 });
    await page.getByRole("button", { name: t("en", "removeFromBatch", { id: first }) }).click();
    await expect(page.getByText(en.notSaved)).toBeVisible();
    await expect(page.getByRole("button", { name: en.retrySave, exact: true })).toBeVisible();

    await page.locator(".dock-pin").getByRole("button", { name: en.ordersMarkSent, exact: true }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByText(en.notSaved)).toBeVisible();
    await expect(page.getByRole("button", { name: en.retrySave, exact: true })).toBeVisible();
    await page.getByRole("button", { name: en.notYet, exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByText(en.notSaved)).toBeVisible();
    await expect(page.getByRole("button", { name: en.retrySave, exact: true })).toBeVisible();
    await expect(page.locator(".rb-status.is-error")).toBeVisible();

    await page.getByRole("button", { name: en.ordersCancelBatch, exact: true }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByText(en.notSaved)).toBeVisible();
    await expect(page.getByRole("button", { name: en.retrySave, exact: true })).toBeVisible();
    await page.getByRole("button", { name: en.keepBatch, exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByText(en.notSaved)).toBeVisible();
    await expect(page.getByRole("button", { name: en.retrySave, exact: true })).toBeVisible();
    await expect(page.locator(".rb-status.is-error")).toBeVisible();
  } finally {
    await page.unroute("**/api/batches");
    await plan.cleanup();
  }
});

async function expectFailedCommandRecoverable(page: Page) {
  await expect(page.getByText(en.notSaved)).toBeVisible();
  await expect(page.getByRole("button", { name: en.retrySave, exact: true })).toBeVisible();
  await expect(page.getByText(en.savingChanges)).toHaveCount(0);
  await expect(page.getByRole("button", { name: en.addOrders, exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: en.ordersCancelBatch, exact: true })).toBeEnabled();
  await expect(page.locator(".dock-pin").getByRole("button", { name: en.ordersMarkSent, exact: true })).toBeEnabled();
}

test("a network failure on Send shows Not saved and Retry, and Retry reuses the same operation", async ({ page, context }) => {
  const first = "RB-SEND-NET-1";
  const plan = await openPlan(page, context, "+12125550186", [first, "RB-SEND-NET-2"]);
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    const operationIds: string[] = [];
    page.on("request", (request) => {
      if (request.method() !== "POST" || new URL(request.url()).pathname !== "/api/batches") return;
      try {
        const body = request.postDataJSON() as { action?: string; operationId?: string };
        if (body.action === "send" && body.operationId) operationIds.push(body.operationId);
      } catch { /* Ignore unreadable posts. */ }
    });
    await page.route("**/api/batches", (route) => route.abort(), { times: 1 });
    await page.locator(".dock-pin").getByRole("button", { name: en.ordersMarkSent, exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: en.ordersMarkSent, exact: true }).click();
    await expectFailedCommandRecoverable(page);
    await expect(page.getByRole("button", { name: en.checkPending, exact: true })).toBeVisible();
    await page.getByRole("button", { name: en.retrySave, exact: true }).click();
    await expect(page.getByText(t("en", "ordersSentStatus", { batch: plan.batch }))).toBeVisible();
    expect(operationIds.length).toBeGreaterThanOrEqual(2);
    expect(operationIds[1]).toBe(operationIds[0]);
  } finally {
    await page.unroute("**/api/batches");
    await plan.cleanup();
  }
});

test("a hard non-conflict failure on Send shows Not saved and Retry", async ({ page, context }) => {
  const first = "RB-SEND-HARD-1";
  const plan = await openPlan(page, context, "+12125550187", [first, "RB-SEND-HARD-2"]);
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route("**/api/batches", (route) => route.fulfill({
      status: 409,
      contentType: "application/json",
      body: JSON.stringify({ error: "BATCH_EMPTY_SEND", message: "Add an order before marking this batch sent." }),
    }), { times: 1 });
    await page.locator(".dock-pin").getByRole("button", { name: en.ordersMarkSent, exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: en.ordersMarkSent, exact: true }).click();
    await expectFailedCommandRecoverable(page);
    await page.getByRole("button", { name: en.retrySave, exact: true }).click();
    await expect(page.getByText(t("en", "ordersSentStatus", { batch: plan.batch }))).toBeVisible();
  } finally {
    await page.unroute("**/api/batches");
    await plan.cleanup();
  }
});

test("a network failure on Cancel shows Not saved and Retry, and Retry reuses the same operation", async ({ page, context }) => {
  const first = "RB-CAN-NET-1";
  const plan = await openPlan(page, context, "+12125550188", [first, "RB-CAN-NET-2"]);
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    const operationIds: string[] = [];
    page.on("request", (request) => {
      if (request.method() !== "POST" || new URL(request.url()).pathname !== "/api/batches") return;
      try {
        const body = request.postDataJSON() as { kind?: string; operationId?: string };
        if (body.kind === "deleteBatch" && body.operationId) operationIds.push(body.operationId);
      } catch { /* Ignore unreadable posts. */ }
    });
    await page.route("**/api/batches", (route) => route.abort(), { times: 1 });
    await page.getByRole("button", { name: en.ordersCancelBatch, exact: true }).click();
    await page.getByRole("button", { name: en.yesCancelBatch, exact: true }).click();
    await expectFailedCommandRecoverable(page);
    await expect(page.getByRole("button", { name: en.checkPending, exact: true })).toBeVisible();
    await page.getByRole("button", { name: en.retrySave, exact: true }).click();
    await expect(page.getByRole("checkbox", { name: "#" + first })).toBeVisible();
    expect(operationIds.length).toBeGreaterThanOrEqual(2);
    expect(operationIds[1]).toBe(operationIds[0]);
  } finally {
    await page.unroute("**/api/batches");
    await plan.cleanup();
  }
});

test("a hard non-conflict failure on Cancel shows Not saved and Retry", async ({ page, context }) => {
  const first = "RB-CAN-HARD-1";
  const plan = await openPlan(page, context, "+12125550189", [first, "RB-CAN-HARD-2"]);
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route("**/api/batches", (route) => route.fulfill({
      status: 409,
      contentType: "application/json",
      body: JSON.stringify({ error: "BATCH_UNSENT_REQUIRED", message: "Only unsent batches can be changed." }),
    }), { times: 1 });
    await page.getByRole("button", { name: en.ordersCancelBatch, exact: true }).click();
    await page.getByRole("button", { name: en.yesCancelBatch, exact: true }).click();
    await expectFailedCommandRecoverable(page);
    await page.getByRole("button", { name: en.retrySave, exact: true }).click();
    await expect(page.getByRole("checkbox", { name: "#" + first })).toBeVisible();
  } finally {
    await page.unroute("**/api/batches");
    await plan.cleanup();
  }
});
