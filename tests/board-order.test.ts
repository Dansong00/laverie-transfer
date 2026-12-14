import { expect, test } from "vitest";
import { boardSections } from "../db/schema";

test("the board stays in lifecycle order", () => {
  expect([...boardSections]).toEqual([
    "planned",
    "arriving",
    "received",
    "processing",
    "ready_for_return",
    "returning",
    "recently_returned",
  ]);
});
