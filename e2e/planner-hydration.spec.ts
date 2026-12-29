import { expect, test } from "@playwright/test";
import { en } from "../i18n/en";
import { createSafeTestPool } from "../tests/helpers/safe-test-database";
import { cleanTransfers, signIn } from "./transfer-fixtures";

test("orders checked before hydration count toward the plan", async ({ page, context }) => {
  const pool = createSafeTestPool();
  const staff: string[] = [];
  const ticket = "PRE-HYDRATION-01";
  let release!: () => void;
  const scripts = new Promise<void>(resolve => { release = resolve; });
  try {
    await signIn(context, pool, staff, "+12125550193");
    await pool.query(
      "insert into cents_orders(store_id,order_number,status,source,created_at,updated_at) values ('soho',$1,'SUBMITTED','webhook',now(),now())",
      [ticket],
    );
    await page.route("**/_next/static/**", async route => {
      if (route.request().resourceType() === "script") await scripts;
      await route.continue();
    });
    await page.goto("/orders?store=soho", { waitUntil: "commit" });
    const checkbox = page.getByRole("checkbox", { name: "#" + ticket, exact: true });
    await checkbox.check();
    await expect(page.getByRole("button", { name: en.ordersEmptyAction })).toBeVisible();
    release();
    await expect(page.getByRole("button", { name: en.ordersCreatePlan + " (1)" })).toBeVisible();
    await expect(checkbox).toBeChecked();
    await expect(page.getByRole("button", { name: en.ordersEmptyAction })).toHaveCount(0);
    await checkbox.uncheck();
    await expect(page.getByRole("button", { name: en.ordersEmptyAction })).toBeVisible();
  } finally {
    release();
    await cleanTransfers(pool, staff, [ticket]);
  }
});
