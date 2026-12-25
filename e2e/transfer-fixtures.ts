import { createHmac, randomUUID } from "node:crypto";
import { expect, type BrowserContext, type Locator, type Page, type Request, type Response } from "@playwright/test";
import type pg from "pg";
import { requireSafeTestDatabaseUrl } from "../tests/helpers/safe-test-database";

export async function signIn(client: BrowserContext, pool: pg.Pool, ids: string[], phone: string) {
  requireSafeTestDatabaseUrl();
  const staff = randomUUID(),
    session = randomUUID();
  await pool.query("insert into staff(id,name,phone,role,created_at) values ($1,'Sam',$2,'staff',now())", [
    staff,
    phone,
  ]);
  ids.push(staff);
  await pool.query(
    "insert into sessions(id,staff_id,created_at,last_used_at,expires_at) values ($1,$2,now(),now(),now()+interval '1 day')",
    [session, staff],
  );
  const signature = createHmac("sha256", "playwright-only-session-key-for-local-tests")
    .update("session:" + session)
    .digest("hex");
  await client.addCookies([
    {
      name: "laverie_session",
      value: session + "." + signature,
      url: "http://127.0.0.1:3000",
      httpOnly: true,
      secure: true,
    },
  ]);
}

export async function cleanTransfers(pool: pg.Pool, ids: string[], tickets: string[]) {
  requireSafeTestDatabaseUrl();
  const client = await pool.connect();
  try {
    await client.query("begin");
    // Wait out a save that is still committing, then remove its operation before the staff row.
    await client.query("select id from staff where id = any($1::uuid[]) for update", [ids]);
    await client.query("delete from handoffs where staff_id=any($1::uuid[])", [ids]);
    await client.query(
      "delete from batch_orders where batch_id in (select id from batches where created_by=any($1::uuid[]))",
      [ids],
    );
    await client.query("delete from batches where created_by=any($1::uuid[])", [ids]);
    await client.query("delete from operations where staff_id=any($1::uuid[])", [ids]);
    await client.query("delete from staff_preferences where staff_id=any($1::uuid[])", [ids]);
    await client.query("delete from sessions where staff_id=any($1::uuid[])", [ids]);
    await client.query("delete from staff where id=any($1::uuid[])", [ids]);
    await client.query("delete from cents_orders where order_number=any($1)", [tickets]);
    await client.query("delete from cents_raw_events where body->'order'->>'orderCode'=any($1::text[])", [tickets]);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
  await pool.end();
}

function isMutationPost(url: string, method: string) {
  if (method !== "POST") return false;
  const path = new URL(url).pathname;
  return path === "/api/batches" || path === "/api/staff";
}

function requestAction(request: Request) {
  try {
    const body = request.postDataJSON() as { action?: unknown; kind?: unknown };
    return typeof body.action === "string" ? body.action : typeof body.kind === "string" ? body.kind : "";
  } catch {
    return "";
  }
}

function watchMutation(page: Page) {
  let settled = false;
  let finish: (result: { aborted: true } | { status: number; action: string }) => void = () => undefined;
  let fail: (error: Error) => void = () => undefined;
  const done = new Promise<{ aborted: true } | { status: number; action: string }>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  const timer = setTimeout(() => {
    cleanup();
    fail(new Error("Timed out waiting for the confirm request"));
  }, 15_000);
  const onResponse = (result: Response) => {
    if (settled || !isMutationPost(result.url(), result.request().method())) return;
    cleanup();
    finish({ status: result.status(), action: requestAction(result.request()) });
  };
  const onFailed = (request: Request) => {
    if (settled || !isMutationPost(request.url(), request.method())) return;
    cleanup();
    finish({ aborted: true });
  };
  const cleanup = () => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    page.off("response", onResponse);
    page.off("requestfailed", onFailed);
  };
  page.on("response", onResponse);
  page.on("requestfailed", onFailed);
  return { done, cancel: cleanup };
}

export async function sendPlannedBatch(page: Page, label: string) {
  await page.locator(".dock-pin").getByRole("button", { name: label, exact: true }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  const button = sheet.getByRole("button", { name: label, exact: true });
  const mutation = watchMutation(page);
  await button.click();
  const result = await mutation.done;
  if ("aborted" in result) throw new Error("send batch request was aborted");
  if ("status" in result && result.status >= 400 && (result.status !== 409 || !result.action)) {
    throw new Error(`send batch failed: ${result.status}${result.action ? ` (${result.action})` : ""}`);
  }
  // The client navigates after the response. Wait so the next goto is not interrupted.
  if ("status" in result && result.status < 400) await page.waitForURL(/[?&]sent=/);
}

export async function confirmAction(page: Page, label: string, prompt?: string, scope: Page | Locator = page) {
  await scope.getByRole("button", { name: label, exact: true }).click();
  const sheet = page.getByRole("dialog", { name: label, exact: true });
  await expect(sheet).toBeVisible();
  if (prompt) await expect(sheet.locator("p")).toHaveText(prompt);
  const confirm = sheet.getByRole("button", { name: label, exact: true });
  await page.evaluate(() => {
    delete (window as unknown as { __confirmDelivered?: boolean }).__confirmDelivered;
  });
  await confirm.evaluate((element) => {
    element.addEventListener("click", () => {
      (window as unknown as { __confirmDelivered?: boolean }).__confirmDelivered = true;
    }, { once: true });
  });
  const mutation = watchMutation(page);
  let delivered = false;
  let clickError: unknown;
  try {
    await confirm.click({ timeout: 10_000 });
    delivered = true;
  } catch (error) {
    delivered = await page.evaluate(() => Boolean((window as unknown as { __confirmDelivered?: boolean }).__confirmDelivered)).catch(() => false);
    clickError = error;
  }
  if (!delivered) {
    mutation.cancel();
    throw clickError;
  }
  const result = await mutation.done;
  if ("status" in result && result.status >= 400) {
    if (result.status !== 409 || !result.action) {
      throw new Error(`confirm "${label}" failed: ${result.status}${result.action ? ` (${result.action})` : ""}`);
    }
  }
  await expect(sheet).toBeHidden({ timeout: 10_000 });
}
