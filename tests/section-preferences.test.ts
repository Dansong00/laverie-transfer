import { expect, test } from "vitest";
import { boardSectionChoices, boardSections } from "../db/schema";
import { sentHiddenMarker, visibleBoardSections } from "../staff/preferences";

const choices = [...boardSectionChoices];

test("section choices keep Sent between Planned and Arriving", () => {
  expect(choices).toEqual(["planned", "sent", ...boardSections.slice(1)]);
  expect(sentHiddenMarker).toBe("sent:hidden");
});

test("a missing preference and older saved lists show Sent", () => {
  expect(visibleBoardSections(null)).toEqual(choices);
  expect(visibleBoardSections([...boardSections])).toEqual(choices);
  expect(visibleBoardSections(["processing", "planned"])).toEqual(["planned", "sent", "processing"]);
  expect(visibleBoardSections([])).toEqual(["sent"]);
});

test("a save that unchecks Sent stays off, and checking it stays on", () => {
  expect(visibleBoardSections(["planned", sentHiddenMarker])).toEqual(["planned"]);
  expect(visibleBoardSections([sentHiddenMarker])).toEqual([]);
  expect(visibleBoardSections(["received", "sent"])).toEqual(["sent", "received"]);
  expect(visibleBoardSections(["recently_returned", "sent", "planned"])).toEqual([
    "planned",
    "sent",
    "recently_returned",
  ]);
  expect(visibleBoardSections(["planned", "sent", sentHiddenMarker])).toEqual(["planned", "sent"]);
});
