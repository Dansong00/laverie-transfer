import { expect, test } from "vitest";
import { boardHome, boardStore, safeBoardReturn } from "../staff/board-home";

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

test("sign-in returns to the same batch and ignores any other next path", () => {
  expect(safeBoardReturn("/board?store=east_village&batch=SOHO-B001")).toBe(
    "/board?store=east_village&batch=SOHO-B001",
  );
  expect(safeBoardReturn("https://example.com")).toBeNull();
  expect(safeBoardReturn("/orders?store=soho")).toBeNull();
});
