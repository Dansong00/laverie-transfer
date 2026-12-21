import { expect, test } from "vitest";
import { boardSectionChoices, boardSections } from "../db/schema";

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

test("column sections are the choosable list without Sent", () => {
  expect([...boardSections]).toEqual(boardSectionChoices.filter((section) => section !== "sent"));
});
