import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { createSafeTestPool } from "../tests/helpers/safe-test-database";
import { t } from "../i18n";
import { en } from "../i18n/en";
import { cleanTransfers, signIn } from "./transfer-fixtures";

const artifacts = "/opt/cursor/artifacts";

async function seedReceivedBatch(context: Parameters<typeof signIn>[0], pool: ReturnType<typeof createSafeTestPool>, tickets: string[]) {
  await pool.query(
    "insert into cents_orders(store_id,order_number,status,source,created_at,updated_at) select 'soho',n,'SUBMITTED','webhook',now(),now() from unnest($1::text[]) n",
    [tickets],
  );
  const created = await context.request.post("/api/batches", {
    data: { kind: "createBatch", operationId: randomUUID(), origin: "soho", add: tickets },
  });
  expect(created.ok()).toBeTruthy();
  const batchId = (await created.json()).result.batchId as string;
  expect((await context.request.post("/api/batches", {
    data: { kind: "runAction", action: "send", origin: "soho", batchId, expectedVersion: 1, operationId: randomUUID() },
  })).ok()).toBeTruthy();
  expect((await context.request.post("/api/batches", {
    data: { kind: "runAction", action: "receive", origin: "soho", store: "east_village", batchId, expectedVersion: 2, operationId: randomUUID() },
  })).ok()).toBeTruthy();
  return batchId;
}

async function openBatch(page: Page, batchId: string) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/board?store=east_village&batch=" + batchId);
  await expect(page.locator("h1.flow-title")).toHaveText(batchId);
}

async function expectStableBoard(page: Page, scrollY: number) {
  await expect(page.getByText(en.boardLoading)).toHaveCount(0);
  await expect(page.locator("h1.flow-title")).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);
}

async function markReady(page: Page, ticket: string, waitForIdle = true) {
  await page.locator("button.order-row").filter({ hasText: ticket }).click();
  await page.getByRole("button", { name: en.boardMarkReady, exact: true }).click();
  const sheet = page.getByRole("dialog", { name: en.boardMarkReady, exact: true });
  await sheet.getByRole("button", { name: en.boardMarkReady, exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  if (waitForIdle) await expect(page.locator(`[data-order="${ticket}"]`)).toHaveAttribute("data-save", "idle");
}

async function startProcessing(page: Page, ticket: string) {
  await page.locator("button.order-row").filter({ hasText: ticket }).click();
  await page.getByRole("button", { name: en.boardStartProcessing, exact: true }).click();
  const sheet = page.getByRole("dialog", { name: en.boardStartProcessing, exact: true });
  await sheet.getByRole("button", { name: en.boardStartProcessing, exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(`[data-order="${ticket}"]`)).toHaveAttribute("data-save", "idle");
}

async function moveBackToProcessing(page: Page, ticket: string) {
  await page.locator("button.order-row").filter({ hasText: ticket }).click();
  await page.getByRole("button", { name: en.moreOrderActions }).click();
  await page.getByRole("menuitem", { name: en.boardBackToProcessing }).click();
  await page.getByRole("button", { name: en.reasonMislabeled }).click();
  await page.getByRole("button", { name: en.moveBack }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(`[data-order="${ticket}"]`)).toHaveAttribute("data-save", "idle");
}

async function confirmScrollY(page: Page) {
  return page.evaluate(() => window.scrollY);
}

type BatchPost = {
  check: boolean;
  operationId?: string;
  expectedVersion?: number;
  action?: string;
};

function watchBatchPosts(page: Page) {
  const posts: BatchPost[] = [];
  const onRequest = (request: { method: () => string; url: () => string; postDataJSON: () => unknown }) => {
    if (request.method() !== "POST") return;
    const url = new URL(request.url());
    if (url.pathname !== "/api/batches") return;
    let body: { operationId?: string; expectedVersion?: number; action?: string } = {};
    try {
      body = request.postDataJSON() as typeof body;
    } catch { /* Ignore unreadable posts. */ }
    posts.push({
      check: url.searchParams.get("check") === "1",
      operationId: body.operationId,
      expectedVersion: body.expectedVersion,
      action: body.action,
    });
  };
  page.on("request", onRequest);
  return {
    posts,
    commandPosts: () => posts.filter((post) => !post.check),
    checks: () => posts.filter((post) => post.check),
    stop: () => page.off("request", onRequest),
  };
}

async function pendingBatchKeys(page: Page) {
  return page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("planned-batch:")));
}

async function expectRecoveryNeverPostsCommand(page: Page, remount: () => Promise<void>) {
  const watch = watchBatchPosts(page);
  await remount();
  await page.waitForTimeout(800);
  expect(watch.commandPosts(), "recovery must not POST a stored command").toEqual([]);
  watch.stop();
  return watch;
}

test("batch detail order saves stay in place at 390px", async ({ page, context }) => {
  const pool = createSafeTestPool();
  const ids: string[] = [];
  const tickets = ["IP-" + randomUUID(), "IP-" + randomUUID(), "IP-" + randomUUID()];
  try {
    await signIn(context, pool, ids, "+12125550201");
    const batchId = await seedReceivedBatch(context, pool, tickets);
    await openBatch(page, batchId);
    await page.evaluate(() => {
      document.body.style.minHeight = "1800px";
      window.scrollTo(0, 180);
    });

    await page.locator("button.order-row").filter({ hasText: tickets[0] }).click();
    await page.getByRole("button", { name: en.boardStartProcessing, exact: true }).click();
    let scrollY = await confirmScrollY(page);
    await page.getByRole("dialog", { name: en.boardStartProcessing, exact: true }).getByRole("button", { name: en.boardStartProcessing, exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(`[data-order="${tickets[0]}"]`)).toHaveAttribute("data-phase", "processing");
    await expectStableBoard(page, scrollY);

    await page.locator("button.order-row").filter({ hasText: tickets[0] }).click();
    await page.getByRole("button", { name: en.boardMarkReady, exact: true }).click();
    scrollY = await confirmScrollY(page);
    await page.getByRole("dialog", { name: en.boardMarkReady, exact: true }).getByRole("button", { name: en.boardMarkReady, exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(`[data-order="${tickets[0]}"]`)).toHaveAttribute("data-phase", "ready_for_return");
    await expect(page.getByText(t("en", "boardReadyCount", { count: 1, total: 3 }))).toBeVisible();
    await expectStableBoard(page, scrollY);

    await startProcessing(page, tickets[1]);
    await expect(page.getByRole("button", { name: t("en", "boardMarkRemainingReady", { count: 1 }), exact: true })).toBeVisible();
    await page.locator("button.order-row").filter({ hasText: tickets[0] }).click();
    await page.getByRole("button", { name: en.moreOrderActions }).click();
    await page.getByRole("menuitem", { name: en.boardBackToProcessing }).click();
    await page.getByRole("button", { name: en.reasonMislabeled }).click();
    scrollY = await confirmScrollY(page);
    await page.getByRole("button", { name: en.moveBack }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(`[data-order="${tickets[0]}"]`)).toContainText(en.phaseProcessing);
    await expect(page.locator(`[data-order="${tickets[0]}"]`)).toHaveAttribute("data-phase", "processing");
    await expect(page.getByText(t("en", "boardReadyCount", { count: 0, total: 3 }))).toBeVisible();
    await expect(page.getByRole("button", { name: t("en", "boardMarkRemainingReady", { count: 2 }), exact: true })).toBeVisible();
    await expectStableBoard(page, scrollY);
    const persisted = await pool.query(
      "select phase from batch_orders where batch_id=$1 and order_number=$2",
      [batchId, tickets[0]],
    );
    expect(persisted.rows).toEqual([{ phase: "processing" }]);

    await page.locator("button.order-row").filter({ hasText: tickets[1] }).click();
    await page.getByRole("button", { name: en.boardMarkReady, exact: true }).click();
    scrollY = await confirmScrollY(page);
    await page.getByRole("dialog", { name: en.boardMarkReady, exact: true }).getByRole("button", { name: en.boardMarkReady, exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(`[data-order="${tickets[1]}"]`)).toHaveAttribute("data-phase", "ready_for_return");
    await expectStableBoard(page, scrollY);
    await expect(page.getByText(en.saved, { exact: true })).toHaveCount(0);
  } finally {
    await cleanTransfers(pool, ids, tickets);
  }
});

test("move back from ready for return persists and shows Processing", async ({ page, context }) => {
  const pool = createSafeTestPool();
  const ids: string[] = [];
  const tickets = ["MB-" + randomUUID(), "MB-" + randomUUID(), "MB-" + randomUUID()];
  try {
    await signIn(context, pool, ids, "+12125550202");
    const batchId = await seedReceivedBatch(context, pool, tickets);
    await openBatch(page, batchId);
    await startProcessing(page, tickets[0]);
    await markReady(page, tickets[0]);
    await expect(page.locator(`[data-order="${tickets[0]}"]`)).toContainText(en.phaseReady);
    await moveBackToProcessing(page, tickets[0]);
    await expect(page.locator(`[data-order="${tickets[0]}"] .badge`)).toHaveText(en.phaseProcessing);
    const persisted = await pool.query(
      "select phase from batch_orders where batch_id=$1 and order_number=$2",
      [batchId, tickets[0]],
    );
    expect(persisted.rows).toEqual([{ phase: "processing" }]);
  } finally {
    await cleanTransfers(pool, ids, tickets);
  }
});

test("a second tab conflict rolls back, shows the banner, and waits for Review", async ({ browser, page, context }) => {
  const pool = createSafeTestPool();
  const other = await browser.newContext({ baseURL: "http://127.0.0.1:3000" });
  const ids: string[] = [];
  const tickets = ["TSOH201", "TSOH202", "TSOH203"];
  try {
    await signIn(context, pool, ids, "+12125550203");
    await signIn(other, pool, ids, "+12125550204");
    const batchId = await seedReceivedBatch(context, pool, tickets);
    await openBatch(page, batchId);
    const otherPage = await other.newPage();
    await openBatch(otherPage, batchId);
    await startProcessing(page, tickets[0]);
    await startProcessing(page, tickets[1]);
    await otherPage.reload();
    await expect(otherPage.locator("h1.flow-title")).toHaveText(batchId);
    await markReady(page, tickets[0]);
    await expect(page.locator(`[data-order="${tickets[0]}"]`)).toHaveAttribute("data-phase", "ready_for_return");
    await otherPage.locator("button.order-row").filter({ hasText: tickets[1] }).click();
    await otherPage.getByRole("button", { name: en.boardMarkReady, exact: true }).click();
    await otherPage.getByRole("dialog").getByRole("button", { name: en.boardMarkReady, exact: true }).click();
    await expect(otherPage.getByText(en.boardSomeoneElseChanged)).toBeVisible();
    await expect(otherPage.locator(".ord-wrap.is-tinted")).toHaveCount(0);
    await expect(otherPage.getByRole("button", { name: en.boardReviewConflict, exact: true })).toBeVisible();
    await expect(otherPage.getByText("This batch changed, refresh.")).toHaveCount(0);
    await expect(otherPage.getByRole("button", { name: en.refreshBatch, exact: true })).toHaveCount(0);
    await expect(otherPage.locator(`[data-order="${tickets[1]}"]`)).toHaveAttribute("data-phase", "processing");
    await expect(otherPage.locator(".dock-pin .btn")).toBeDisabled();
    await mkdir(artifacts, { recursive: true });
    await otherPage.evaluate(() => window.scrollTo(0, 0));
    await otherPage.screenshot({ path: artifacts + "/conflict-banner-390.png" });
    await otherPage.getByRole("button", { name: en.boardReviewConflict, exact: true }).click();
    await expect(otherPage.getByText(en.boardSomeoneElseChanged)).toHaveCount(0);
    await expect(otherPage.getByText("This batch changed, refresh.")).toHaveCount(0);
    await expect(otherPage.getByRole("button", { name: en.refreshBatch, exact: true })).toHaveCount(0);
    await expect(otherPage.locator(`[data-order="${tickets[0]}"]`)).toHaveAttribute("data-phase", "ready_for_return");
    await expect(otherPage.locator(".dock-pin .btn")).toBeEnabled();
  } finally {
    await other.close();
    await cleanTransfers(pool, ids, tickets);
  }
});

test("an older delayed response does not overwrite a newer save", async ({ page, context }) => {
  const pool = createSafeTestPool();
  const ids: string[] = [];
  const tickets = ["OO-" + randomUUID(), "OO-" + randomUUID(), "OO-" + randomUUID()];
  try {
    await signIn(context, pool, ids, "+12125550215");
    const batchId = await seedReceivedBatch(context, pool, tickets);
    await openBatch(page, batchId);
    await startProcessing(page, tickets[0]);
    await startProcessing(page, tickets[1]);
    let releaseFirst: (() => void) | undefined;
    const firstHeld = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let seen = 0;
    await page.route("**/api/batches", async (route) => {
      const response = await route.fetch();
      seen += 1;
      if (seen === 1) await firstHeld;
      await route.fulfill({ response });
    });
    const first = markReady(page, tickets[0], false);
    await expect.poll(() => seen).toBe(1);
    await expect.poll(async () => {
      const row = await pool.query("select phase from batch_orders where batch_id=$1 and order_number=$2", [batchId, tickets[0]]);
      return row.rows[0]?.phase;
    }).toBe("ready_for_return");
    const second = markReady(page, tickets[1], false);
    await expect(page.locator(`[data-order="${tickets[1]}"]`)).toHaveAttribute("data-save", "saving");
    await expect(page.locator(`[data-order="${tickets[0]}"]`)).toHaveAttribute("data-save", "saving");
    expect(seen).toBe(1);
    releaseFirst?.();
    await first;
    await second;
    await expect(page.locator(`[data-order="${tickets[0]}"]`)).toHaveAttribute("data-phase", "ready_for_return");
    await expect(page.locator(`[data-order="${tickets[1]}"]`)).toHaveAttribute("data-phase", "ready_for_return");
    await expect(page.getByText(t("en", "boardReadyCount", { count: 2, total: 3 }))).toBeVisible();
  } finally {
    await page.unroute("**/api/batches");
    await cleanTransfers(pool, ids, tickets);
  }
});

test("failed saves revert the row and Retry reuses the same operation", async ({ page, context }) => {
  const pool = createSafeTestPool();
  const ids: string[] = [];
  const tickets = ["TSOH101", "TSOH102", "TSOH103"];
  try {
    await signIn(context, pool, ids, "+12125550206");
    const batchId = await seedReceivedBatch(context, pool, tickets);
    await openBatch(page, batchId);
    await startProcessing(page, tickets[0]);
    await mkdir(artifacts, { recursive: true });

    const operationIds: string[] = [];
    page.on("request", (request) => {
      if (request.method() !== "POST" || new URL(request.url()).pathname !== "/api/batches") return;
      try {
        const body = request.postDataJSON() as { action?: string; operationId?: string };
        if (body.action === "markReady" && body.operationId) operationIds.push(body.operationId);
      } catch { /* Ignore unreadable posts. */ }
    });

    await page.route("**/api/batches**", (route) => route.abort());
    await page.locator("button.order-row").filter({ hasText: tickets[0] }).click();
    await page.getByRole("button", { name: en.boardMarkReady, exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: en.boardMarkReady, exact: true }).click();
    await expect(page.locator(`[data-order="${tickets[0]}"]`)).toHaveAttribute("data-phase", "processing");
    await expect(page.getByText(en.notSaved)).toBeVisible();
    await expect(page.getByRole("button", { name: en.retrySave, exact: true })).toBeVisible();
    await expect(page.locator(".dock-pin .btn")).toBeEnabled();
    await page.screenshot({ path: artifacts + "/row-failed-retry-390.png" });
    await page.unroute("**/api/batches**");
    await page.getByRole("button", { name: en.retrySave, exact: true }).click();
    await expect(page.locator(`[data-order="${tickets[0]}"]`)).toHaveAttribute("data-phase", "ready_for_return");
    expect(operationIds.length).toBeGreaterThanOrEqual(2);
    expect(operationIds[1]).toBe(operationIds[0]);

    await startProcessing(page, tickets[1]);
    await pool.query(
      "update batch_orders set phase='ready_for_return' where batch_id=$1 and order_number=$2",
      [batchId, tickets[1]],
    );
    await markReady(page, tickets[1], false);
    await expect(page.locator(`[data-order="${tickets[1]}"]`)).toHaveAttribute("data-phase", "ready_for_return");
    await expect(page.getByText("Can't mark ready: this order is now Ready for return.")).toBeVisible();
    await expect(page.getByRole("button", { name: en.retrySave, exact: true })).toHaveCount(0);
    await page.screenshot({ path: artifacts + "/row-rejected-390.png" });

    await startProcessing(page, tickets[2]);
    await page.route("**/api/batches", (route) => route.fulfill({
      status: 409,
      contentType: "application/json",
      body: JSON.stringify({ error: "BATCH_ORDERS_CANNOT_MARK_READY", message: "Orders cannot move from processing: " + tickets[2] }),
    }), { times: 1 });
    await markReady(page, tickets[2], false);
    await expect(page.getByRole("button", { name: en.retrySave, exact: true })).toHaveCount(0);
    const retryIds: string[] = [];
    page.on("request", (request) => {
      if (request.method() !== "POST" || new URL(request.url()).pathname !== "/api/batches") return;
      try {
        const body = request.postDataJSON() as { action?: string; operationId?: string };
        if (body.action === "markReady" && body.operationId) retryIds.push(body.operationId);
      } catch { /* Ignore unreadable posts. */ }
    });
    await markReady(page, tickets[2]);
    await expect(page.locator(`[data-order="${tickets[2]}"]`)).toHaveAttribute("data-phase", "ready_for_return");
    expect(retryIds.length).toBeGreaterThanOrEqual(1);
  } finally {
    await page.unroute("**/api/batches");
    await cleanTransfers(pool, ids, tickets);
  }
});

test("handoff and order history stay open through a save", async ({ page, context }) => {
  const pool = createSafeTestPool();
  const ids: string[] = [];
  const tickets = ["HS-" + randomUUID(), "HS-" + randomUUID(), "HS-" + randomUUID()];
  try {
    await signIn(context, pool, ids, "+12125550207");
    const batchId = await seedReceivedBatch(context, pool, tickets);
    await openBatch(page, batchId);
    await page.locator("details.acc:not(.acc-order) > summary").click();
    await expect(page.locator("details.acc:not(.acc-order)")).toHaveJSProperty("open", true);
    await page.locator("button.order-row").filter({ hasText: tickets[0] }).click();
    await page.locator("details.acc-order > summary").click();
    await expect(page.locator("details.acc-order")).toHaveJSProperty("open", true);
    await page.getByRole("button", { name: en.boardStartProcessing, exact: true }).click();
    await page.getByRole("dialog", { name: en.boardStartProcessing, exact: true }).getByRole("button", { name: en.boardStartProcessing, exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator("details.acc:not(.acc-order)")).toHaveJSProperty("open", true);
    await page.locator("button.order-row").filter({ hasText: tickets[0] }).click();
    await expect(page.locator("details.acc-order")).toHaveJSProperty("open", true);
  } finally {
    await cleanTransfers(pool, ids, tickets);
  }
});

test("saving and confirmed row screenshots at 390px", async ({ page, context }) => {
  const pool = createSafeTestPool();
  const ids: string[] = [];
  const tickets = ["SH-" + randomUUID(), "SH-" + randomUUID(), "SH-" + randomUUID()];
  try {
    await signIn(context, pool, ids, "+12125550208");
    const batchId = await seedReceivedBatch(context, pool, tickets);
    await openBatch(page, batchId);
    await startProcessing(page, tickets[0]);
    await mkdir(artifacts, { recursive: true });
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/batches", async (route) => {
      const response = await route.fetch();
      await held;
      await route.fulfill({ response });
    });
    await page.locator("button.order-row").filter({ hasText: tickets[0] }).click();
    await page.getByRole("button", { name: en.boardMarkReady, exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: en.boardMarkReady, exact: true }).click();
    await expect(page.getByText(en.savingChanges)).toBeVisible();
    await page.screenshot({ path: artifacts + "/row-saving-390.png" });
    release?.();
    await expect(page.locator(`[data-order="${tickets[0]}"]`)).toHaveClass(/is-tinted/);
    await page.screenshot({ path: artifacts + "/row-confirmed-fade-390.png" });
  } finally {
    await page.unroute("**/api/batches");
    await cleanTransfers(pool, ids, tickets);
  }
});

test("queued rows stay on Saving until the earlier save finishes", async ({ page, context }) => {
  const pool = createSafeTestPool();
  const ids: string[] = [];
  const tickets = ["TSOH501", "TSOH502", "TSOH503"];
  try {
    await signIn(context, pool, ids, "+12125550216");
    const batchId = await seedReceivedBatch(context, pool, tickets);
    await openBatch(page, batchId);
    await startProcessing(page, tickets[0]);
    await startProcessing(page, tickets[1]);
    await mkdir(artifacts, { recursive: true });
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/batches", async (route) => {
      const response = await route.fetch();
      await held;
      await route.fulfill({ response });
    });
    await markReady(page, tickets[0], false);
    await markReady(page, tickets[1], false);
    await expect(page.locator(`[data-order="${tickets[0]}"]`)).toHaveAttribute("data-save", "saving");
    await expect(page.locator(`[data-order="${tickets[1]}"]`)).toHaveAttribute("data-save", "saving");
    await expect(page.getByText(en.savingChanges)).toHaveCount(2);
    await page.screenshot({ path: artifacts + "/queued-saving-390.png" });
    release?.();
    await expect(page.locator(`[data-order="${tickets[0]}"]`)).toHaveAttribute("data-save", "idle");
    await expect(page.locator(`[data-order="${tickets[1]}"]`)).toHaveAttribute("data-save", "idle");
  } finally {
    await page.unroute("**/api/batches");
    await cleanTransfers(pool, ids, tickets);
  }
});

test("a signed-out row offers Sign in again and no Retry", async ({ page, context }) => {
  const pool = createSafeTestPool();
  const ids: string[] = [];
  const tickets = ["TSOH401", "TSOH402", "TSOH403"];
  try {
    await signIn(context, pool, ids, "+12125550217");
    const batchId = await seedReceivedBatch(context, pool, tickets);
    await openBatch(page, batchId);
    await startProcessing(page, tickets[0]);
    await mkdir(artifacts, { recursive: true });
    await page.route("**/api/batches", (route) => route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({ error: "BATCH_SIGN_IN_REQUIRED" }),
    }), { times: 1 });
    await markReady(page, tickets[0], false);
    await expect(page.getByText(en.boardSignedOut)).toBeVisible();
    await expect(page.getByRole("button", { name: en.boardSignInAgain, exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: en.retrySave, exact: true })).toHaveCount(0);
    await expect(page.locator(".dock-pin .btn")).toBeEnabled();
    await page.screenshot({ path: artifacts + "/signed-out-390.png" });
    const posts: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && new URL(request.url()).pathname === "/api/batches") posts.push(request.url());
    });
    await page.locator(".dock-pin .btn").click();
    await expect(page).toHaveURL(/\/\?next=/);
    expect(new URL(page.url()).searchParams.get("next")).toBe("/board?store=east_village&batch=" + batchId);
    expect(posts).toEqual([]);
  } finally {
    await page.unroute("**/api/batches");
    await cleanTransfers(pool, ids, tickets);
  }
});

test("a cancelled batch shows the banner and hides every order action", async ({ page, context }) => {
  const pool = createSafeTestPool();
  const ids: string[] = [];
  const tickets = ["TSOH601", "TSOH602", "TSOH603"];
  try {
    await signIn(context, pool, ids, "+12125550218");
    const batchId = await seedReceivedBatch(context, pool, tickets);
    await openBatch(page, batchId);
    await startProcessing(page, tickets[0]);
    await mkdir(artifacts, { recursive: true });
    await page.route("**/api/batches", (route) => route.fulfill({
      status: 409,
      contentType: "application/json",
      body: JSON.stringify({ error: "BATCH_CANCELLED" }),
    }), { times: 1 });
    await markReady(page, tickets[0], false);
    await expect(page.getByText(en.boardBatchCancelled)).toBeVisible();
    await expect(page.locator(".bd-head .badge")).toHaveText(en.boardCancelled);
    await expect(page.locator(".batch-journey")).toHaveCount(0);
    await expect(page.locator(".lock-line")).toHaveCount(0);
    await expect(page.getByRole("link", { name: en.boardBackToBoard, exact: true })).toBeVisible();
    await expect(page.locator(".dock-pin")).toHaveCount(0);
    await expect(page.getByRole("button", { name: t("en", "boardStartProcessingMany", { count: 2 }), exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: t("en", "boardMarkRemainingReady", { count: 1 }), exact: true })).toHaveCount(0);
    await expect(page.locator(".order-row")).toHaveCount(3);
    await page.locator("button.order-row").filter({ hasText: tickets[1] }).click();
    await expect(page.getByRole("button", { name: en.boardStartProcessing, exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: en.boardMarkReady, exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: en.close, exact: true }).click();
    await page.screenshot({ path: artifacts + "/batch-cancelled-390.png" });
  } finally {
    await page.unroute("**/api/batches");
    await cleanTransfers(pool, ids, tickets);
  }
});

test("a browser refresh checks an outstanding command and waits for Retry", async ({ page, context }) => {
  const pool = createSafeTestPool();
  const ids: string[] = [];
  const tickets = ["RF-" + randomUUID(), "RF-" + randomUUID(), "RF-" + randomUUID()];
  try {
    await signIn(context, pool, ids, "+12125550229");
    const batchId = await seedReceivedBatch(context, pool, tickets);
    await openBatch(page, batchId);
    await startProcessing(page, tickets[0]);
    const operationIds: string[] = [];
    page.on("request", (request) => {
      if (request.method() !== "POST" || new URL(request.url()).pathname !== "/api/batches") return;
      try {
        const body = request.postDataJSON() as { action?: string; operationId?: string };
        if (body.action === "markReady" && body.operationId) operationIds.push(body.operationId);
      } catch { /* Ignore unreadable posts. */ }
    });
    await page.route("**/api/batches**", (route) => route.abort());
    await markReady(page, tickets[0], false);
    await expect(page.getByText(en.notSaved)).toBeVisible();
    await page.unroute("**/api/batches**");
    await expectRecoveryNeverPostsCommand(page, async () => {
      await page.reload();
      await expect(page.locator("h1.flow-title")).toHaveText(batchId);
    });
    await expect(page.getByText(en.notSaved)).toBeVisible();
    await expect(page.getByRole("button", { name: en.retrySave, exact: true })).toBeVisible();
    const row = await pool.query(
      "select phase from batch_orders where batch_id=$1 and order_number=$2",
      [batchId, tickets[0]],
    );
    expect(row.rows[0]?.phase).toBe("processing");
    expect(operationIds[0]).toBeTruthy();
    await page.getByRole("button", { name: en.retrySave, exact: true }).click();
    await expect(page.locator(`[data-order="${tickets[0]}"]`)).toHaveAttribute("data-phase", "ready_for_return");
    expect(operationIds.every((id) => id === operationIds[0])).toBe(true);
  } finally {
    await page.unroute("**/api/batches**");
    await cleanTransfers(pool, ids, tickets);
  }
});

test("a browser refresh reconciles a committed command without resending it", async ({ page, context }) => {
  const pool = createSafeTestPool();
  const ids: string[] = [];
  const tickets = ["RC-" + randomUUID(), "RC-" + randomUUID(), "RC-" + randomUUID()];
  try {
    await signIn(context, pool, ids, "+12125550238");
    const batchId = await seedReceivedBatch(context, pool, tickets);
    await openBatch(page, batchId);
    await startProcessing(page, tickets[0]);
    await page.route("**/api/batches**", async (route) => {
      const url = new URL(route.request().url());
      if (url.searchParams.get("check") === "1") {
        await route.abort();
        return;
      }
      const result = await route.fetch();
      expect(result.ok()).toBeTruthy();
      await route.abort();
    });
    await markReady(page, tickets[0], false);
    await expect(page.getByText(en.notSaved)).toBeVisible();
    await expect.poll(async () => {
      const row = await pool.query(
        "select phase from batch_orders where batch_id=$1 and order_number=$2",
        [batchId, tickets[0]],
      );
      return row.rows[0]?.phase;
    }).toBe("ready_for_return");
    expect(await pendingBatchKeys(page)).toHaveLength(1);
    await page.unroute("**/api/batches**");
    await expectRecoveryNeverPostsCommand(page, async () => {
      await page.reload();
      await expect(page.locator("h1.flow-title")).toHaveText(batchId);
    });
    await expect(page.locator(`[data-order="${tickets[0]}"]`)).toHaveAttribute("data-phase", "ready_for_return");
    expect(await pendingBatchKeys(page)).toEqual([]);
  } finally {
    await page.unroute("**/api/batches**");
    await cleanTransfers(pool, ids, tickets);
  }
});

test("a row queued during Retry is sent after the retry finishes", async ({ page, context }) => {
  const pool = createSafeTestPool();
  const ids: string[] = [];
  const tickets = ["TSOH701", "TSOH702", "TSOH703"];
  try {
    await signIn(context, pool, ids, "+12125550230");
    const batchId = await seedReceivedBatch(context, pool, tickets);
    await openBatch(page, batchId);
    await startProcessing(page, tickets[0]);
    await startProcessing(page, tickets[1]);
    await page.route("**/api/batches**", (route) => route.abort());
    await markReady(page, tickets[0], false);
    await expect(page.getByText(en.notSaved)).toBeVisible();
    await page.unroute("**/api/batches**");

    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/batches", async (route) => {
      await held;
      await route.continue();
    });
    await page.getByRole("button", { name: en.retrySave, exact: true }).click();
    await expect(page.locator(`[data-order="${tickets[0]}"]`)).toHaveAttribute("data-save", "saving");
    await markReady(page, tickets[1], false);
    await expect(page.locator(`[data-order="${tickets[1]}"]`)).toHaveAttribute("data-save", "saving");
    release?.();
    await expect(page.locator(`[data-order="${tickets[0]}"]`)).toHaveAttribute("data-phase", "ready_for_return");
    await expect(page.locator(`[data-order="${tickets[1]}"]`)).toHaveAttribute("data-phase", "ready_for_return");
    await expect(page.locator(`[data-order="${tickets[1]}"]`)).toHaveAttribute("data-save", "idle");
  } finally {
    await page.unroute("**/api/batches");
    await cleanTransfers(pool, ids, tickets);
  }
});

test("returning after a signed-out save does not send the old command", async ({ page, context }) => {
  const pool = createSafeTestPool();
  const ids: string[] = [];
  const tickets = ["TSOH711", "TSOH712", "TSOH713"];
  try {
    await signIn(context, pool, ids, "+12125550231");
    const batchId = await seedReceivedBatch(context, pool, tickets);
    await openBatch(page, batchId);
    await startProcessing(page, tickets[0]);
    await page.route("**/api/batches", (route) => route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({ error: "BATCH_SIGN_IN_REQUIRED" }),
    }), { times: 1 });
    await markReady(page, tickets[0], false);
    await expect(page.getByText(en.boardSignedOut)).toBeVisible();
    const posts: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && new URL(request.url()).pathname === "/api/batches") {
        posts.push(request.url());
      }
    });
    await page.goto("/board?store=east_village&batch=" + batchId);
    await expect(page.locator("h1.flow-title")).toHaveText(batchId);
    await page.waitForTimeout(800);
    expect(posts).toEqual([]);
    const row = await pool.query(
      "select phase from batch_orders where batch_id=$1 and order_number=$2",
      [batchId, tickets[0]],
    );
    expect(row.rows[0]?.phase).toBe("processing");
  } finally {
    await page.unroute("**/api/batches");
    await cleanTransfers(pool, ids, tickets);
  }
});

test("a dock action after Not saved sends a request", async ({ page, context }) => {
  const pool = createSafeTestPool();
  const ids: string[] = [];
  const tickets = ["TSOH721", "TSOH722", "TSOH723"];
  try {
    await signIn(context, pool, ids, "+12125550232");
    const batchId = await seedReceivedBatch(context, pool, tickets);
    await openBatch(page, batchId);
    await startProcessing(page, tickets[0]);
    await page.route("**/api/batches**", (route) => route.abort());
    await markReady(page, tickets[0], false);
    await expect(page.getByText(en.notSaved)).toBeVisible();
    await expect(page.locator(".dock-pin .btn")).toBeEnabled();
    await page.unroute("**/api/batches**");
    const posts: string[] = [];
    page.on("request", (request) => {
      if (request.method() !== "POST" || new URL(request.url()).pathname !== "/api/batches") return;
      posts.push(request.url());
    });
    const dockLabel = t("en", "boardMarkRemainingReady", { count: 1 });
    await page.locator(".dock-pin").getByRole("button", { name: dockLabel, exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: dockLabel, exact: true }).click();
    await expect.poll(() => posts.length).toBeGreaterThan(0);
    await expect(page.locator(`[data-order="${tickets[0]}"]`)).toHaveAttribute("data-phase", "ready_for_return");
  } finally {
    await page.unroute("**/api/batches**");
    await cleanTransfers(pool, ids, tickets);
  }
});

test("a signed-out Retry keeps the pending command until staff tap Retry again", async ({ page, context }) => {
  const pool = createSafeTestPool();
  const ids: string[] = [];
  const tickets = ["TSOH741", "TSOH742", "TSOH743"];
  try {
    await signIn(context, pool, ids, "+12125550234");
    const batchId = await seedReceivedBatch(context, pool, tickets);
    await openBatch(page, batchId);
    await startProcessing(page, tickets[0]);
    await page.route("**/api/batches**", (route) => route.abort());
    await markReady(page, tickets[0], false);
    await expect(page.getByText(en.notSaved)).toBeVisible();
    await page.unroute("**/api/batches**");
    await page.route("**/api/batches**", (route) => route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({ error: "BATCH_SIGN_IN_REQUIRED" }),
    }));
    await page.getByRole("button", { name: en.retrySave, exact: true }).click();
    await expect(page.getByText(en.boardSignedOut)).toBeVisible();
    expect(await pendingBatchKeys(page)).toHaveLength(1);
    await page.unroute("**/api/batches**");

    await expectRecoveryNeverPostsCommand(page, async () => {
      await page.goto("/board?store=east_village&batch=" + batchId);
      await expect(page.locator("h1.flow-title")).toHaveText(batchId);
    });
    await expect(page.getByText(en.notSaved)).toBeVisible();
    await expect(page.getByRole("button", { name: en.retrySave, exact: true })).toBeVisible();
    const afterBatch = await pool.query(
      "select phase from batch_orders where batch_id=$1 and order_number=$2",
      [batchId, tickets[0]],
    );
    expect(afterBatch.rows[0]?.phase).toBe("processing");

    await expectRecoveryNeverPostsCommand(page, async () => {
      await page.goto("/orders?store=east_village");
      await expect(page.locator("h1.flow-title")).toBeVisible();
    });
    await expectRecoveryNeverPostsCommand(page, async () => {
      await page.goto("/board?store=east_village");
    });
    const stillProcessing = await pool.query(
      "select phase from batch_orders where batch_id=$1 and order_number=$2",
      [batchId, tickets[0]],
    );
    expect(stillProcessing.rows[0]?.phase).toBe("processing");
  } finally {
    await page.unroute("**/api/batches**");
    await cleanTransfers(pool, ids, tickets);
  }
});

test("a signed-out status check after a lost save does not resend on remount", async ({ page, context }) => {
  const pool = createSafeTestPool();
  const ids: string[] = [];
  const tickets = ["TSOH751", "TSOH752", "TSOH753"];
  try {
    await signIn(context, pool, ids, "+12125550235");
    const batchId = await seedReceivedBatch(context, pool, tickets);
    await openBatch(page, batchId);
    await startProcessing(page, tickets[0]);
    await page.route("**/api/batches**", (route) => {
      const url = new URL(route.request().url());
      if (url.searchParams.get("check") === "1") {
        return route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ error: "BATCH_SIGN_IN_REQUIRED" }),
        });
      }
      return route.abort();
    });
    await markReady(page, tickets[0], false);
    await expect(page.getByText(en.boardSignedOut)).toBeVisible();
    expect(await pendingBatchKeys(page)).toHaveLength(1);
    await page.unroute("**/api/batches**");

    await expectRecoveryNeverPostsCommand(page, async () => {
      await page.reload();
      await expect(page.locator("h1.flow-title")).toHaveText(batchId);
    });
    await expect(page.getByText(en.notSaved)).toBeVisible();
    const row = await pool.query(
      "select phase from batch_orders where batch_id=$1 and order_number=$2",
      [batchId, tickets[0]],
    );
    expect(row.rows[0]?.phase).toBe("processing");
  } finally {
    await page.unroute("**/api/batches**");
    await cleanTransfers(pool, ids, tickets);
  }
});

test("a dock save after Not saved does not leave a command for remount to send", async ({ page, context }) => {
  const pool = createSafeTestPool();
  const ids: string[] = [];
  const tickets = ["TSOH761", "TSOH762", "TSOH763"];
  try {
    await signIn(context, pool, ids, "+12125550236");
    const batchId = await seedReceivedBatch(context, pool, tickets);
    await openBatch(page, batchId);
    await startProcessing(page, tickets[0]);
    await startProcessing(page, tickets[1]);
    await page.route("**/api/batches**", (route) => route.abort());
    await markReady(page, tickets[0], false);
    await expect(page.getByText(en.notSaved)).toBeVisible();
    await page.unroute("**/api/batches**");
    const dockLabel = t("en", "boardMarkRemainingReady", { count: 2 });
    await page.locator(".dock-pin").getByRole("button", { name: dockLabel, exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: dockLabel, exact: true }).click();
    await expect(page.locator(`[data-order="${tickets[0]}"]`)).toHaveAttribute("data-phase", "ready_for_return");
    await expect(page.locator(`[data-order="${tickets[1]}"]`)).toHaveAttribute("data-phase", "ready_for_return");

    await expectRecoveryNeverPostsCommand(page, async () => {
      await page.goto("/board?store=east_village&batch=" + batchId);
      await expect(page.locator("h1.flow-title")).toHaveText(batchId);
    });
    const rows = await pool.query(
      "select order_number, phase from batch_orders where batch_id=$1 and order_number = any($2::text[]) order by order_number",
      [batchId, tickets.slice(0, 2)],
    );
    expect(rows.rows.map((row) => row.phase)).toEqual(["ready_for_return", "ready_for_return"]);
  } finally {
    await page.unroute("**/api/batches**");
    await cleanTransfers(pool, ids, tickets);
  }
});

test("Retry after the batch version moved asks for Review and does not resend the stale body", async ({ page, context }) => {
  const pool = createSafeTestPool();
  const ids: string[] = [];
  const tickets = ["TSOH771", "TSOH772", "TSOH773"];
  try {
    await signIn(context, pool, ids, "+12125550237");
    const batchId = await seedReceivedBatch(context, pool, tickets);
    await openBatch(page, batchId);
    await startProcessing(page, tickets[0]);
    await page.route("**/api/batches**", (route) => route.abort());
    await markReady(page, tickets[0], false);
    await expect(page.getByText(en.notSaved)).toBeVisible();
    const stored = await page.evaluate(() => {
      const key = Object.keys(localStorage).find((item) => item.startsWith("planned-batch:"));
      if (!key) return null;
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) as { operationId?: string; expectedVersion?: number; body?: string } : null;
    });
    const storedBody = stored?.body ? JSON.parse(stored.body) as { operationId?: string; expectedVersion?: number } : stored;
    expect(storedBody?.operationId).toBeTruthy();
    await page.unroute("**/api/batches**");
    await startProcessing(page, tickets[1]);

    const watch = watchBatchPosts(page);
    await page.getByRole("button", { name: en.retrySave, exact: true }).click();
    await expect(page.getByText(en.boardSomeoneElseChanged)).toBeVisible();
    await expect(page.getByRole("button", { name: en.boardReviewConflict, exact: true })).toBeVisible();
    expect(watch.commandPosts().filter((post) => post.operationId === storedBody?.operationId)).toEqual([]);
    watch.stop();
    const row = await pool.query(
      "select phase from batch_orders where batch_id=$1 and order_number=$2",
      [batchId, tickets[0]],
    );
    expect(row.rows[0]?.phase).toBe("processing");
    await page.getByRole("button", { name: en.boardReviewConflict, exact: true }).click();
    await expect(page.getByText(en.boardSomeoneElseChanged)).toHaveCount(0);
    expect(await pendingBatchKeys(page)).toEqual([]);
  } finally {
    await page.unroute("**/api/batches**");
    await cleanTransfers(pool, ids, tickets);
  }
});

test("a later save on another order keeps the unresolved command for reload", async ({ page, context }) => {
  const pool = createSafeTestPool();
  const ids: string[] = [];
  const tickets = ["TSOH781", "TSOH782", "TSOH783"];
  try {
    await signIn(context, pool, ids, "+12125550239");
    const batchId = await seedReceivedBatch(context, pool, tickets);
    await openBatch(page, batchId);
    await startProcessing(page, tickets[0]);
    await page.route("**/api/batches**", (route) => route.abort());
    await markReady(page, tickets[0], false);
    await expect(page.getByText(en.notSaved)).toBeVisible();
    await page.unroute("**/api/batches**");
    await startProcessing(page, tickets[1]);
    await expect(page.locator(`[data-order="${tickets[0]}"]`)).toHaveAttribute("data-save", "failed");
    expect(await pendingBatchKeys(page)).toHaveLength(1);

    await page.reload();
    await expect(page.locator("h1.flow-title")).toHaveText(batchId);
    await expect(page.getByText(en.notSaved)).toBeVisible();
    await expect(page.getByRole("button", { name: en.retrySave, exact: true })).toBeVisible();
    await expect(page.locator(".dock-pin .btn")).toBeEnabled();
    const row = await pool.query(
      "select phase from batch_orders where batch_id=$1 and order_number=$2",
      [batchId, tickets[0]],
    );
    expect(row.rows[0]?.phase).toBe("processing");
    expect(await pendingBatchKeys(page)).toHaveLength(1);
  } finally {
    await page.unroute("**/api/batches**");
    await cleanTransfers(pool, ids, tickets);
  }
});

test("Check pending change on the board list only runs the read-only check", async ({ page, context }) => {
  const pool = createSafeTestPool();
  const ids: string[] = [];
  const tickets = ["TSOH791", "TSOH792", "TSOH793"];
  try {
    await signIn(context, pool, ids, "+12125550240");
    const batchId = await seedReceivedBatch(context, pool, tickets);
    await openBatch(page, batchId);
    await startProcessing(page, tickets[0]);
    await page.route("**/api/batches**", (route) => route.abort());
    await markReady(page, tickets[0], false);
    await expect(page.getByText(en.notSaved)).toBeVisible();
    await page.unroute("**/api/batches**");

    await page.goto("/board?store=east_village");
    await expect(page.getByRole("button", { name: en.checkPending, exact: true })).toBeVisible();
    const watch = watchBatchPosts(page);
    await page.getByRole("button", { name: en.checkPending, exact: true }).click();
    await expect.poll(() => watch.checks().length).toBeGreaterThan(0);
    expect(watch.commandPosts()).toEqual([]);
    watch.stop();
    const row = await pool.query(
      "select phase from batch_orders where batch_id=$1 and order_number=$2",
      [batchId, tickets[0]],
    );
    expect(row.rows[0]?.phase).toBe("processing");

    await openBatch(page, batchId);
    await expect(page.getByText(en.notSaved)).toBeVisible();
    await expect(page.getByRole("button", { name: en.retrySave, exact: true })).toBeVisible();
  } finally {
    await page.unroute("**/api/batches**");
    await cleanTransfers(pool, ids, tickets);
  }
});

test("a multi-order dock failure stays unresolved after a later single-order save", async ({ page, context }) => {
  const pool = createSafeTestPool();
  const ids: string[] = [];
  const tickets = ["TSOH811", "TSOH812", "TSOH813"];
  try {
    await signIn(context, pool, ids, "+12125550242");
    const batchId = await seedReceivedBatch(context, pool, tickets);
    await openBatch(page, batchId);
    await startProcessing(page, tickets[0]);
    await startProcessing(page, tickets[1]);
    await startProcessing(page, tickets[2]);
    await page.route("**/api/batches**", (route) => route.abort());
    const dockLabel = t("en", "boardMarkRemainingReady", { count: 3 });
    await page.locator(".dock-pin").getByRole("button", { name: dockLabel, exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: dockLabel, exact: true }).click();
    await expect(page.getByText(en.notSaved)).toHaveCount(3);
    await page.unroute("**/api/batches**");
    await markReady(page, tickets[2]);
    expect((await pendingBatchKeys(page)).length).toBeGreaterThan(0);

    await page.reload();
    await expect(page.locator("h1.flow-title")).toHaveText(batchId);
    await expect(page.locator(`[data-order="${tickets[0]}"]`)).toHaveAttribute("data-save", "failed");
    await expect(page.locator(`[data-order="${tickets[1]}"]`)).toHaveAttribute("data-save", "failed");
    await expect(page.locator(`[data-order="${tickets[2]}"]`)).toHaveAttribute("data-save", "failed");
    await expect(page.getByRole("button", { name: en.retrySave, exact: true })).toHaveCount(3);
    const rows = await pool.query(
      "select order_number, phase from batch_orders where batch_id=$1 and order_number = any($2::text[]) order by order_number",
      [batchId, tickets],
    );
    expect(rows.rows.find((row) => row.order_number === tickets[0])?.phase).toBe("processing");
    expect(rows.rows.find((row) => row.order_number === tickets[1])?.phase).toBe("processing");
    expect(rows.rows.find((row) => row.order_number === tickets[2])?.phase).toBe("ready_for_return");
  } finally {
    await page.unroute("**/api/batches**");
    await cleanTransfers(pool, ids, tickets);
  }
});

test("a lost step-back stays stored after a conflict snapshot and reload", async ({ browser, page, context }) => {
  const pool = createSafeTestPool();
  const other = await browser.newContext({ baseURL: "http://127.0.0.1:3000" });
  const ids: string[] = [];
  const tickets = ["TSOH821", "TSOH822", "TSOH823"];
  try {
    await signIn(context, pool, ids, "+12125550243");
    await signIn(other, pool, ids, "+12125550244");
    const batchId = await seedReceivedBatch(context, pool, tickets);
    await openBatch(page, batchId);
    await startProcessing(page, tickets[0]);
    await startProcessing(page, tickets[1]);
    await page.route("**/api/batches**", (route) => route.abort());
    await page.locator("button.order-row").filter({ hasText: tickets[0] }).click();
    await page.getByRole("button", { name: en.moreOrderActions }).click();
    await page.getByRole("menuitem", { name: en.boardBackToReceived }).click();
    await page.getByRole("button", { name: en.reasonMislabeled }).click();
    await page.getByRole("button", { name: en.moveBack }).click();
    await expect(page.getByText(en.notSaved)).toBeVisible();
    await page.unroute("**/api/batches**");
    expect(await pendingBatchKeys(page)).toHaveLength(1);

    const version = await pool.query("select version from batches where id=$1", [batchId]);
    expect((await other.request.post("/api/batches", {
      data: {
        kind: "runAction",
        action: "markReady",
        origin: "soho",
        store: "east_village",
        batchId,
        expectedVersion: version.rows[0].version,
        orderKeys: [{ storeId: "soho", orderNumber: tickets[0] }],
        operationId: randomUUID(),
      },
    })).ok()).toBeTruthy();

    await page.locator("button.order-row").filter({ hasText: tickets[1] }).click();
    await page.getByRole("button", { name: en.boardMarkReady, exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: en.boardMarkReady, exact: true }).click();
    await expect(page.getByText(en.boardSomeoneElseChanged)).toBeVisible();
    expect(await pendingBatchKeys(page)).toHaveLength(1);

    await page.reload();
    await expect(page.locator("h1.flow-title")).toHaveText(batchId);
    await expect(page.getByText(en.notSaved)).toBeVisible();
    await expect(page.getByRole("button", { name: en.retrySave, exact: true })).toBeVisible();
    expect(await pendingBatchKeys(page)).toHaveLength(1);
    const row = await pool.query(
      "select phase from batch_orders where batch_id=$1 and order_number=$2",
      [batchId, tickets[0]],
    );
    expect(row.rows[0]?.phase).toBe("ready_for_return");
  } finally {
    await other.close();
    await page.unroute("**/api/batches**");
    await cleanTransfers(pool, ids, tickets);
  }
});

test("a committed lost save is cleared from Not saved after a later snapshot", async ({ page, context }) => {
  const pool = createSafeTestPool();
  const ids: string[] = [];
  const tickets = ["TSOH801", "TSOH802", "TSOH803"];
  try {
    await signIn(context, pool, ids, "+12125550241");
    const batchId = await seedReceivedBatch(context, pool, tickets);
    await openBatch(page, batchId);
    await startProcessing(page, tickets[0]);
    await page.route("**/api/batches**", async (route) => {
      const url = new URL(route.request().url());
      if (url.searchParams.get("check") === "1") {
        await route.abort();
        return;
      }
      const result = await route.fetch();
      expect(result.ok()).toBeTruthy();
      await route.abort();
    });
    await markReady(page, tickets[0], false);
    await expect(page.getByText(en.notSaved)).toBeVisible();
    await expect.poll(async () => {
      const row = await pool.query(
        "select phase from batch_orders where batch_id=$1 and order_number=$2",
        [batchId, tickets[0]],
      );
      return row.rows[0]?.phase;
    }).toBe("ready_for_return");
    await page.unroute("**/api/batches**");
    await page.locator("button.order-row").filter({ hasText: tickets[1] }).click();
    await page.getByRole("button", { name: en.boardStartProcessing, exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: en.boardStartProcessing, exact: true }).click();
    await expect(page.getByText(en.boardSomeoneElseChanged)).toBeVisible();
    await expect(page.locator(`[data-order="${tickets[0]}"]`)).toHaveAttribute("data-phase", "ready_for_return");
    await expect(page.locator(`[data-order="${tickets[0]}"]`)).toHaveAttribute("data-save", "idle");
    await expect(page.getByText(en.notSaved)).toHaveCount(0);
  } finally {
    await page.unroute("**/api/batches**");
    await cleanTransfers(pool, ids, tickets);
  }
});

test("leaving batch detail does not send queued saves", async ({ page, context }) => {
  const pool = createSafeTestPool();
  const ids: string[] = [];
  const tickets = ["TSOH731", "TSOH732", "TSOH733"];
  try {
    await signIn(context, pool, ids, "+12125550233");
    const batchId = await seedReceivedBatch(context, pool, tickets);
    await openBatch(page, batchId);
    await startProcessing(page, tickets[0]);
    await startProcessing(page, tickets[1]);
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/batches", async (route) => {
      await held;
      await route.continue();
    });
    await markReady(page, tickets[0], false);
    await markReady(page, tickets[1], false);
    await expect(page.locator(`[data-order="${tickets[1]}"]`)).toHaveAttribute("data-save", "saving");
    await page.getByRole("link", { name: t("en", "boardBackToStore", { store: "East Village" }) }).click();
    await expect(page.locator("h1.flow-title")).toHaveCount(0);
    release?.();
    await page.waitForTimeout(800);
    const rows = await pool.query(
      "select order_number, phase from batch_orders where batch_id=$1 and order_number = any($2::text[]) order by order_number",
      [batchId, tickets.slice(0, 2)],
    );
    expect(rows.rows.find((row) => row.order_number === tickets[1])?.phase).toBe("processing");
  } finally {
    await page.unroute("**/api/batches");
    await cleanTransfers(pool, ids, tickets);
  }
});
