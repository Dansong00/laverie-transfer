import { expect, test } from "vitest";
import { plannedRemovalNote, removalReasonText } from "../transfer/removal-note";

test("a planned removal note renders in the staff member's language", () => {
  expect(plannedRemovalNote).toBe("planned-removal");
  expect(removalReasonText("en", plannedRemovalNote)).toBe("Removed");
  expect(removalReasonText("es", plannedRemovalNote)).toBe("Retirado");
  expect(removalReasonText("en", "Removed")).toBe("Removed");
  expect(removalReasonText("es", "Removed")).toBe("Retirado");
  expect(removalReasonText("en", "Customer collecting here")).toBe("Customer collecting here");
  expect(removalReasonText("es", null)).toBe("");
});
