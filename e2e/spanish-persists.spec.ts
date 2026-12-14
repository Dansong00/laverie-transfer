import { randomUUID } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { createPool } from "../db/client";
import { t } from "../i18n";
import { cleanTransfers, signIn } from "./transfer-fixtures";

test("Spanish stays on the board, batch detail, and profile after reload and a new sign-in", async ({
  page, context, browser, baseURL,
}) => {
  test.setTimeout(60_000);
  const pool = createPool(process.env.DATABASE_URL);
  const staff: string[] = [];
  const ticket = "ES-" + randomUUID();
  const phone = "+12125550178";
  const inbox = process.env.LAVERIE_TEST_INBOX!;
  const fresh = await browser.newContext({ baseURL });
  try {
    await signIn(context, pool, staff, phone);
    await pool.query(
      `insert into cents_orders
        (store_id, order_number, status, source, customer_first_name, customer_last_initial, created_at, updated_at)
       values ('soho',$1,'SUBMITTED','webhook','June','S',now(),now())`,
      [ticket],
    );
    const made = await page.request.post("/api/batches", {
      data: { kind: "createBatch", operationId: randomUUID(), origin: "soho", add: [ticket] },
    });
    expect(made.ok(), await made.text()).toBeTruthy();
    const batch = (await made.json()).result.batchId as string;

    await page.goto("/");
    await page.getByLabel(t("en", "language")).selectOption("es");
    await page.getByRole("button", { name: t("en", "saveLanguage") }).click();
    await expect(page.getByRole("heading", { name: t("es", "profile"), exact: true })).toBeVisible();
    await expect(page.getByText(t("es", "profileStoreValue"))).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "es");
    await expect(page.locator("html")).toHaveAttribute("translate", "no");

    const reload = await page.reload();
    expect(await reload?.text()).toContain('<html lang="es"');
    await expect(page.getByRole("heading", { name: t("es", "profile"), exact: true })).toBeVisible();
    await expect(page.getByLabel(t("es", "language"))).toHaveValue("es");

    await page.goto("/board?store=soho");
    await expect(page.getByRole("heading", { name: t("es", "board"), exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: t("es", "boardCreateTransfer") })).toBeVisible();
    await expect(page.getByRole("link", { name: t("en", "boardCreateTransfer") })).toHaveCount(0);
    await expect(page.getByRole("region", { name: t("es", "phasePlanned") })).toBeVisible();
    await expect(page.locator(".updated")).toHaveText(/^Actualizado/);
    const card = page.getByRole("listitem").filter({ has: page.getByRole("link", { name: batch, exact: true }) });
    await expect(card).toContainText("por Sam");
    await expect(card).toContainText(t("es", "easternTime"));
    await card.getByRole("link", { name: batch, exact: true }).click();

    await expect(page.getByRole("heading", { name: batch, exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: t("es", "boardOrders"), exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: t("es", "handoffHistory"), exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: t("es", "boardEditPlan") })).toBeVisible();
    const padding = await page.locator(".e2e-body.has-dock").evaluate(node =>
      Number.parseFloat(getComputedStyle(node).paddingBottom));
    expect(padding).toBeGreaterThanOrEqual(140);

    await page.goto("/");
    await page.getByRole("button", { name: t("es", "signOut") }).click();
    await expect(page.getByRole("heading", { name: t("en", "signInTitle"), exact: true })).toBeVisible();

    const signedOut = await fresh.newPage();
    await signedOut.goto("/");
    await signedOut.getByLabel(t("en", "mobileNumber")).fill(phone);
    await signedOut.getByRole("button", { name: t("en", "signInSendCode") }).click();
    await expect.poll(() => readFile(inbox, "utf8").catch(() => "")).toMatch(/^\d{6}$/);
    await signedOut.getByLabel(t("en", "signInOneTimeCode")).fill(await readFile(inbox, "utf8"));
    await signedOut.getByRole("button", { name: t("en", "signInContinue") }).click();
    await expect(signedOut.getByRole("heading", { name: t("es", "profile"), exact: true })).toBeVisible();
    await expect(signedOut.locator("html")).toHaveAttribute("lang", "es");
    await signedOut.goto("/board?store=soho");
    await expect(signedOut.getByRole("heading", { name: t("es", "board"), exact: true })).toBeVisible();
    await expect(signedOut.locator(".updated")).toHaveText(/^Actualizado/);
    await signedOut.getByRole("link", { name: batch, exact: true }).click();
    await expect(signedOut.getByRole("heading", { name: t("es", "handoffHistory"), exact: true })).toBeVisible();
  } finally {
    await fresh.close();
    await pool.query("delete from otp_codes where phone=$1", [phone]);
    await pool.query("delete from otp_requests where phone=$1", [phone]);
    await cleanTransfers(pool, staff, [ticket]);
    await rm(inbox, { force: true });
  }
});
