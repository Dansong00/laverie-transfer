import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { createPool } from "../db/client";
import { t } from "../i18n";
import { cleanTransfers, confirmAction, signIn } from "./transfer-fixtures";

async function contrast(page: Page) {
  const results = await new AxeBuilder({ page }).withRules(["color-contrast"]).analyze();
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
}

async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

test("sign-in uses the darker ink orange, 56px buttons and passing contrast", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
  const button = page.getByRole("button", { name: "Send code" });
  const styles = await button.evaluate(node => {
    const body = getComputedStyle(document.body);
    const buttonStyle = getComputedStyle(node);
    return {
      weight: body.fontWeight,
      height: buttonStyle.minHeight,
      fill: buttonStyle.backgroundColor,
      ink: body.color,
    };
  });
  expect(styles.weight).toBe("500");
  expect(styles.height).toBe("56px");
  // hsl(17 88% 40.4%) rounds to this sRGB value in Chromium. It is #C2410C.
  expect(styles.fill).toBe("rgb(194, 64, 12)");
  expect(styles.ink).toBe("rgb(23, 23, 23)");
  await contrast(page);
  await noHorizontalScroll(page);
});

for (const width of [320, 390, 1024]) {
  test(`redesigned board, batch and orders pass contrast at ${width}px`, async ({ page, context }) => {
    const pool = createPool(process.env.DATABASE_URL);
    const staff: string[] = [];
    const ticket = "AXE-" + width;
    await page.setViewportSize({ width, height: 900 });
    try {
      await signIn(context, pool, staff, "+12125550186");
      await pool.query(
        `insert into cents_orders
          (store_id, order_number, status, source, customer_first_name, customer_last_name, customer_last_initial, created_at, updated_at)
          values ('soho',$1,'SUBMITTED','webhook','Ife','Okonkwo-Hargreaves','O',now(),now())`,
        [ticket],
      );
      await page.goto("/board?store=soho");
      await expect(page.getByRole("heading", { name: "SoHo", exact: true })).toBeVisible();
      await contrast(page);
      await noHorizontalScroll(page);

      await page.goto("/orders?store=soho");
      await page.getByRole("checkbox", { name: "#" + ticket }).check();
      await contrast(page);
      await noHorizontalScroll(page);
      await page.getByRole("button", { name: t("en", "ordersCreatePlan") }).click();
      const batch = (await page.getByRole("heading", { name: /^SOHO-B/ }).innerText()).trim();
      await confirmAction(page, t("en", "ordersMarkSent"), t("en", "ordersConfirmSendOne", { batch }));
      await expect(page.getByText(t("en", "ordersSentStatus", { batch }))).toBeVisible();
      await page.goto("/board?store=east_village&batch=" + encodeURIComponent(batch));
      await expect(page.getByRole("heading", { name: batch, exact: true })).toBeVisible();
      await contrast(page);
      await noHorizontalScroll(page);
      const targets = await page.locator("a, button, input, summary").evaluateAll(nodes =>
        nodes.filter(node => {
          const style = getComputedStyle(node);
          if (style.display === "none" || style.visibility === "hidden") return false;
          const box = node.getBoundingClientRect();
          return box.width > 0 && box.height > 0 && (box.width < 44 || box.height < 44);
        }).map(node => `${node.tagName}.${node.className} ${Math.round(node.getBoundingClientRect().width)}x${Math.round(node.getBoundingClientRect().height)}`),
      );
      expect(targets).toEqual([]);
    } finally {
      await cleanTransfers(pool, staff, [ticket]);
    }
  });
}
