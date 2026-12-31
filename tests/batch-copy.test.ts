import { expect, test } from "vitest";
import { cancelBody, dockHint, sendConfirm } from "../i18n/batch-copy";

test("batch lines count orders, while list labels and the send title count orders only", () => {
  const copy = sendConfirm("en", "SOHO-B004", 3, "East Village");
  expect(copy.title).toBe("Send 3 orders to East Village?");
  expect(copy.body).toBe("Batch SOHO-B004 has 3 orders.");
  expect(dockHint("en", 3, "East Village")).toBe("3 orders to East Village");
  expect(cancelBody("en", 3, "SoHo")).toBe(
    "This removes the batch and returns 3 orders to Eligible at SoHo. You can't undo this.",
  );
  expect(dockHint("es", 3, "East Village")).toBe("3 pedidos a East Village");
  expect(sendConfirm("es", "SOHO-B004", 3, "East Village").body).toBe("Lote SOHO-B004: 3 pedidos.");
});
