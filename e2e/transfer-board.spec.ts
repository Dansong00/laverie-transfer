import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { createSafeTestPool } from "../tests/helpers/safe-test-database";
import { t } from "../i18n";
import { en } from "../i18n/en";
import { cleanTransfers, confirmAction, signIn } from "./transfer-fixtures";

test("two staff see departures across phones, with independent section preferences", async ({
  browser,
  page,
  context,
}) => {
  const pool = createSafeTestPool();
  const second = await browser.newContext({ baseURL: "http://127.0.0.1:3000" });
  const ids: string[] = [];
  const tickets = Array.from({ length: 5 }, () => "BOARD-" + randomUUID());
  async function send(...selected: string[]) {
    const make = await second.request.post("/api/batches", {
      data: { kind: "createBatch", operationId: randomUUID(), origin: "soho", add: selected },
    });
    expect(make.ok()).toBeTruthy();
    const id = (await make.json()).result.batchId;
    const operationId = randomUUID();
    const sent = await second.request.post("/api/batches", {
      data: {
        kind: "runAction",
        action: "send",
        origin: "soho",
        batchId: id,
        expectedVersion: 1,
        operationId,
      },
    });
    expect(sent.ok()).toBeTruthy();
    return { batchId: id as string, operationId };
  }
  try {
    await signIn(context, pool, ids, "+12125550191");
    await signIn(second, pool, ids, "+12125550192");
    await pool.query(
      "insert into cents_orders(store_id,order_number,status,source,created_at,updated_at) select 'soho',n,'SUBMITTED','webhook',now(),now() from unnest($1::text[]) n",
      [tickets],
    );
    await page.clock.install();
    await page.goto("/board?store=east_village");
    await expect(page.getByRole("region", { name: en.boardArriving })).toBeVisible();
    const stageOrder = () => page.locator(".board-group").evaluateAll(nodes => nodes.map(node => node.getAttribute("aria-label")));
    const before = await stageOrder();
    expect(before[0]).toBe(en.boardArriving);
    const arrivalToggle = page.getByRole("region", { name: en.boardArriving }).locator("summary");
    await arrivalToggle.focus();
    const { batchId: first, operationId } = await send(tickets[0]);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(
      page.getByRole("region", { name: en.boardArriving }).getByRole("link", { name: first }),
    ).toBeVisible();
    await expect(arrivalToggle).toBeFocused();
    expect(await stageOrder()).toEqual(before);
    await expect(page.locator(".board-list .store-bar")).toHaveCSS("position", "relative");
    await expect(page.locator(".chrome-sticky")).toHaveCSS("position", "relative");
    const { batchId: next } = await send(...tickets.slice(1));
    await page.clock.fastForward(45_000);
    await expect(page.getByRole("link", { name: next, exact: true })).toBeVisible();
    await page.getByRole("link", { name: first, exact: true }).click();
    await expect(page.getByText("#" + tickets[0], { exact: true }).first()).toBeVisible();
    await page.locator("details.acc > summary").click();
    await page.locator(".handoff-step").filter({ hasText: operationId }).locator("summary").click();
    await expect(page.getByText(t("en", "operationIdLabel", { id: operationId }))).toBeVisible();
    await expect(page.getByText(en.boardBackToPlanned)).toHaveCount(0);
    await page.getByRole("link", { name: t("en", "boardBackToStore", { store: "East Village" }) }).click();
    await page.locator("summary").filter({ hasText: en.boardSections }).click();
    await page.getByRole("checkbox", { name: en.boardArriving, exact: true }).uncheck();
    await expect(page.getByRole("region", { name: en.boardArriving })).toHaveCount(0);
    await page.getByRole("button", { name: en.boardSaveSections }).click();
    await expect(page.getByText(en.boardSectionsSaved, { exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: en.boardArriving })).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("region", { name: en.phaseProcessing })).toBeVisible();
    await expect(page.getByRole("region", { name: en.boardArriving })).toHaveCount(0);
    const other = await second.newPage();
    await other.goto("/board?store=east_village");
    await expect(
      other.getByRole("region", { name: en.boardArriving }).getByRole("link", { name: first }),
    ).toBeVisible();
    await expect(other.getByRole("region")).toHaveCount(8);
    const card = other
      .getByRole("region", { name: en.boardArriving })
      .getByRole("listitem")
      .filter({ has: other.getByRole("link", { name: next, exact: true }) });
    await card.getByRole("button", { name: en.boardReceive }).click();
    const sheet = other.getByRole("dialog", { name: en.boardReceive });
    await expect(sheet.locator("p")).toHaveText(t("en", "boardConfirmAction", { action: en.boardReceive, id: next }));
    await sheet.getByRole("button", { name: en.boardReceive }).click();
    await other.locator("button.order-row").filter({ hasText: tickets[1] }).click();
    await confirmAction(other, en.boardStartProcessing);
    await other.locator("button.order-row").filter({ hasText: tickets[1] }).click();
    await confirmAction(other, en.boardMarkReady);
    await expect(other.locator(".bd-head .badge")).toHaveText(en.phaseReceived);
    await expect(other.getByText(t("en", "boardReadyCount", { count: 1, total: 4 }))).toBeVisible();
    await other.getByRole("link", { name: t("en", "boardBackToStore", { store: "East Village" }) }).click();
    const received = other.getByRole("region", { name: en.phaseReceived, exact: true });
    await expect(
      received.getByText(t("en", "boardReadyCount", { count: 1, total: 4 }), { exact: true }),
    ).toBeVisible();
    await received.getByRole("link", { name: next, exact: true }).click();
    await confirmAction(other, t("en", "boardStartProcessingMany", { count: 3 }));
    await expect(other.locator(".bd-head .badge")).toHaveText(en.phaseProcessing);
    await expect(other.getByText(t("en", "boardReadyCount", { count: 1, total: 4 }))).toBeVisible();
    await other.route(
      "**/api/batches",
      async (route) => {
        expect((await route.fetch()).status()).toBe(200);
        await route.abort();
      },
      { times: 1 },
    );
    await confirmAction(other, t("en", "boardMarkRemainingReady", { count: 3 }));
    await expect(other.getByText(en.alreadySaved, { exact: true })).toHaveCount(0);
    await expect(other.locator(".bd-head .badge")).toHaveText(en.phaseReady);
    await expect(other.getByText(t("en", "boardReadyCount", { count: 4, total: 4 }))).toBeVisible();
    const ticket = tickets[1];
    await other.locator("button.order-row").filter({ hasText: ticket }).click();
    await other.getByRole("button", { name: en.moreOrderActions }).click();
    await other.getByRole("menuitem", { name: en.boardBackToProcessing }).click();
    await expect(other.getByRole("button", { name: en.moveBack })).toBeDisabled();
    await other.getByRole("button", { name: en.reasonOther }).click();
    await other.getByLabel(en.moveBackNoteRequired).fill("Ticket still needs drying");
    await other.getByRole("button", { name: en.moveBack }).click();
    await expect(other.locator(".bd-head .badge")).toHaveText(en.phaseProcessing);
    await expect(other.getByText(t("en", "boardReadyCount", { count: 3, total: 4 }))).toBeVisible();
    await other.locator("details.acc > summary").click();
    await expect(
      other.getByText(t("en", "boardReason", { reason: "Ticket still needs drying" })),
    ).toBeVisible();

    await pool.query("update staff set role='admin' where id=$1", [ids[0]]);
    await page.goto("/board?store=east_village&batch=" + first);
    await page.getByText(en.boardBackToPlanned).click();
    await page.getByLabel(en.boardCorrectionReason).fill("Driver has not left yet");
    await page.getByRole("button", { name: en.boardSaveCorrection }).click();
    await expect(page).toHaveURL(/\/board\?store=east_village$/);
    await page.goto("/board?store=soho");
    await expect(page.getByRole("region", { name: en.phasePlanned }).getByRole("link", { name: first, exact: true })).toBeVisible();
  } finally {
    await second.close();
    await cleanTransfers(pool, ids, tickets);
  }
});

for (const [origin, destination] of [
  ["soho", "east_village"],
  ["east_village", "soho"],
] as const) {
  test(`${destination} sends the return and ${origin} acknowledges it after a Cents completion`, async ({
    page,
    context,
  }) => {
    const pool = createSafeTestPool();
    const ids: string[] = [];
    const tickets = ["RETURN-" + randomUUID(), "RETURN-" + randomUUID()];
    try {
      await signIn(context, pool, ids, "+12125550193");
      await pool.query(
        "insert into cents_orders(store_id,order_number,status,source,created_at,updated_at) select $2,n,'IN_PROGRESS','webhook',now(),now() from unnest($1::text[]) n",
        [tickets, origin],
      );
      async function save(data: Record<string, unknown>) {
        const response = await context.request.post("/api/batches", {
          data: { operationId: randomUUID(), origin, ...data },
        });
        expect(response.ok()).toBeTruthy();
        return (await response.json()).result;
      }
      let batch = await save({ kind: "createBatch", add: tickets });
      const orderKeys = tickets.map((orderNumber) => ({ storeId: origin, orderNumber }));
      for (const action of ["send", "receive", "startProcessing", "markReady"]) {
        batch = await save({
          kind: "runAction",
          action,
          batchId: batch.batchId,
          expectedVersion: batch.version,
          store: action === "send" ? origin : destination,
          ...(["startProcessing", "markReady"].includes(action) && { orderKeys }),
        });
      }
      const detail = "/board?batch=" + batch.batchId + "&store=";
      await page.goto(detail + destination);
      await confirmAction(page, en.boardSendReturn);
      await expect(page.locator(".bd-head .badge")).toHaveText(en.phaseReturnSent);
      await expect(page.getByText(t("en", "boardReturningCount", { total: 2 }))).toBeVisible();
      await expect(page.getByRole("button", { name: en.boardAcknowledgeReturn })).toHaveCount(0);
      await pool.query("update cents_orders set status='COMPLETED' where order_number=$1", [tickets[0]]);
      await page.goto(detail + origin);
      await confirmAction(page, en.boardAcknowledgeReturn);
      await expect(page.locator(".bd-head .badge")).toHaveText(en.phaseReturned);
      await expect(page.getByText(t("en", "boardReturnedCount", { count: 2, total: 2 }))).toBeVisible();
      for (const store of ["soho", "east_village"]) {
        await page.goto("/board?store=" + store);
        const returned = page
          .getByRole("region", { name: en.boardRecentlyReturned })
          .getByRole("listitem")
          .filter({ has: page.getByRole("link", { name: batch.batchId, exact: true }) });
        await expect(returned.getByText(t("en", "boardReturnedCount", { count: 2, total: 2 }))).toBeVisible();
      }
    } finally {
      await cleanTransfers(pool, ids, tickets);
    }
  });
}
