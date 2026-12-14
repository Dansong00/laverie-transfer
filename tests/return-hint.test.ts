import { expect, test } from "vitest";
import { returnPanelCopy } from "../app/ui/return-hint";

test("the return panel says the batch is ready only when every order is", () => {
  expect(returnPanelCopy("en", 3, 3)).toBe("All 3 ready. Send return from the batch.");
  expect(returnPanelCopy("en", 2, 3)).toBe("Send return unlocks once all 3 are ready (2 of 3 now)");
  expect(returnPanelCopy("en", 0, 3)).toContain("0 of 3 now");
  expect(returnPanelCopy("es", 3, 3)).toBe("Los 3 están listos. Envía la devolución desde el lote.");
});
