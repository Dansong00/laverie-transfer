import { expect, test } from "vitest";
import { cancelBody, dockHint, knownBags, sendConfirm } from "../i18n/batch-copy";

test("batch lines count orders and bags, while list labels and the send title count orders only", () => {
  expect(knownBags([2, 1, 3])).toBe(6);
  expect(knownBags([2, null])).toBeNull();
  expect(knownBags([])).toBeNull();

  const withBags = sendConfirm("en", "SOHO-B004", 3, 6, "East Village");
  expect(withBags.title).toBe("Send 3 orders to East Village?");
  expect(withBags.body).toBe("Batch SOHO-B004 has 3 orders and 6 bags.");
  expect(dockHint("en", 3, 6, "East Village")).toBe("3 orders · 6 bags to East Village");
  expect(cancelBody("en", 3, 6, "SoHo")).toBe(
    "This removes the batch and returns 3 orders and 6 bags to Eligible at SoHo. You can't undo this.",
  );

  const ordersOnly = sendConfirm("en", "SOHO-B004", 3, null, "East Village");
  expect(ordersOnly.title).toBe("Send 3 orders to East Village?");
  expect(ordersOnly.body).toBe("Batch SOHO-B004 has 3 orders.");
  expect(dockHint("en", 3, null, "East Village")).toBe("3 orders to East Village");
  expect(dockHint("es", 3, 6, "East Village")).toBe("3 pedidos · 6 bolsas a East Village");
  expect(sendConfirm("es", "SOHO-B004", 3, 6, "East Village").body).toBe("Lote SOHO-B004: 3 pedidos y 6 bolsas.");
});
