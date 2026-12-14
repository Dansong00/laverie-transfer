import { expect, test } from "vitest";
import { boardHome, boardStore } from "../staff/board-home";

test("a first sign-in opens the SoHo board", () => {
  expect(boardStore(undefined)).toBe("soho");
  expect(boardStore("anywhere")).toBe("soho");
  expect(boardHome(undefined)).toBe("/board?store=soho");
});

test("a remembered East Village board stays the home board", () => {
  expect(boardStore("east_village")).toBe("east_village");
  expect(boardHome("east_village")).toBe("/board?store=east_village");
  expect(boardHome("soho")).toBe("/board?store=soho");
});
