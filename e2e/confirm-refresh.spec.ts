import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { createSafeTestPool } from "../tests/helpers/safe-test-database";
import { t } from "../i18n";
import { cleanTransfers, signIn } from "./transfer-fixtures";

test("an open confirmation dialog cannot execute a swapped command after a board refresh", async ({
  browser,
  page,
  context,
}) => {
  const pool = createSafeTestPool();
  const other = await browser.newContext({ baseURL: "http://127.0.0.1:3000" });
  const ids: string[] = [];
  const tickets = ["CF-" + randomUUID(), "CF-" + randomUUID()];
  try {
    await signIn(context, pool, ids, "+12125550181");
    await signIn(other, pool, ids, "+12125550182");
    await pool.query(
      "insert into cents_orders(store_id,order_number,status,source,created_at,updated_at) select 'soho',n,'SUBMITTED','webhook',now(),now() from unnest($1::text[]) n",
      [tickets],
    );
    const created = await context.request.post("/api/batches", {
      data: { kind: "createBatch", operationId: randomUUID(), origin: "soho", add: tickets },
    });
    expect(created.ok()).toBeTruthy();
    const batchId = (await created.json()).result.batchId as string;
    const sent = await context.request.post("/api/batches", {
      data: {
        kind: "runAction",
        action: "send",
        origin: "soho",
        batchId,
        expectedVersion: 1,
        operationId: randomUUID(),
      },
    });
    expect(sent.ok()).toBeTruthy();
    const received = await context.request.post("/api/batches", {
      data: {
        kind: "runAction",
        action: "receive",
        origin: "soho",
        store: "east_village",
        batchId,
        expectedVersion: 2,
        operationId: randomUUID(),
      },
    });
    expect(received.ok()).toBeTruthy();

    await page.goto("/board?store=east_village&batch=" + batchId);
    const startLabel = t("en", "boardStartProcessingMany", { count: 2 });
    await page.getByRole("button", { name: startLabel, exact: true }).click();
    const sheet = page.getByRole("dialog", { name: startLabel, exact: true });
    await expect(sheet).toBeVisible();
    await expect(sheet.locator("p")).toHaveText(t("en", "boardConfirmAction", { action: startLabel, id: batchId }));

    const started = await other.request.post("/api/batches", {
      data: {
        kind: "runAction",
        action: "startProcessing",
        origin: "soho",
        store: "east_village",
        batchId,
        expectedVersion: 3,
        operationId: randomUUID(),
        orderKeys: tickets.map((orderNumber) => ({ storeId: "soho", orderNumber })),
      },
    });
    expect(started.ok()).toBeTruthy();

    const posts: { action?: string; expectedVersion?: number; batchId?: string }[] = [];
    page.on("request", (request) => {
      if (request.method() !== "POST" || new URL(request.url()).pathname !== "/api/batches") return;
      try {
        posts.push(request.postDataJSON() as { action?: string; expectedVersion?: number; batchId?: string });
      } catch {
        posts.push({});
      }
    });

    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(page.getByRole("button", { name: t("en", "boardMarkRemainingReady", { count: 2 }), exact: true })).toBeVisible();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toHaveCount(0);

    await expect.poll(() => posts.filter((post) => post.action === "markReady")).toEqual([]);
    expect(posts).toEqual([]);
  } finally {
    await other.close();
    await cleanTransfers(pool, ids, tickets);
  }
});

test("an open order confirmation cannot execute a swapped action after a board refresh", async ({
  browser,
  page,
  context,
}) => {
  const pool = createSafeTestPool();
  const other = await browser.newContext({ baseURL: "http://127.0.0.1:3000" });
  const ids: string[] = [];
  const tickets = ["CF-ORD-" + randomUUID()];
  try {
    await signIn(context, pool, ids, "+12125550183");
    await signIn(other, pool, ids, "+12125550184");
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
      data: {
        kind: "runAction",
        action: "send",
        origin: "soho",
        batchId,
        expectedVersion: 1,
        operationId: randomUUID(),
      },
    })).ok()).toBeTruthy();
    expect((await context.request.post("/api/batches", {
      data: {
        kind: "runAction",
        action: "receive",
        origin: "soho",
        store: "east_village",
        batchId,
        expectedVersion: 2,
        operationId: randomUUID(),
      },
    })).ok()).toBeTruthy();

    await page.goto("/board?store=east_village&batch=" + batchId);
    await page.locator("button.order-row").filter({ hasText: tickets[0] }).click();
    const startLabel = t("en", "boardStartProcessing");
    await page.getByRole("button", { name: startLabel, exact: true }).click();
    const sheet = page.getByRole("dialog", { name: startLabel, exact: true });
    await expect(sheet).toBeVisible();
    await expect(sheet.locator("p")).toHaveText(t("en", "boardConfirmAction", { action: startLabel, id: batchId }));

    expect((await other.request.post("/api/batches", {
      data: {
        kind: "runAction",
        action: "startProcessing",
        origin: "soho",
        store: "east_village",
        batchId,
        expectedVersion: 3,
        operationId: randomUUID(),
        orderKeys: tickets.map((orderNumber) => ({ storeId: "soho", orderNumber })),
      },
    })).ok()).toBeTruthy();

    const posts: { action?: string }[] = [];
    page.on("request", (request) => {
      if (request.method() !== "POST" || new URL(request.url()).pathname !== "/api/batches") return;
      try {
        posts.push(request.postDataJSON() as { action?: string });
      } catch {
        posts.push({});
      }
    });

    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(page.locator("button.order-row").filter({ hasText: tickets[0] })).toContainText(t("en", "phaseProcessing"));
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect.poll(() => posts.filter((post) => post.action === "markReady")).toEqual([]);
    expect(posts).toEqual([]);
  } finally {
    await other.close();
    await cleanTransfers(pool, ids, tickets);
  }
});
