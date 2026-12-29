import { expect, test } from "vitest";
import { eligibleSelection } from "../app/orders/selection";

test("a same-size eligibility refresh drops only the replaced order", () => {
  const selected = eligibleSelection(["002", "003"], ["001", "002"]);
  expect(selected).toEqual(["002"]);
  expect(eligibleSelection(["001", "002"], selected)).toEqual(["002"]);
});

test("refresh preserves exact identifiers in display order without selecting new orders", () => {
  expect(eligibleSelection(["02", "2", "3", "1"], ["1", "02"])).toEqual(["02", "1"]);
  expect(eligibleSelection([], ["1"])).toEqual([]);
  expect(eligibleSelection(["1"], [])).toEqual([]);
});
