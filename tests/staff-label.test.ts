import { expect, test } from "vitest";
import { staffLabel } from "../staff/label";

test("staff names show the first name and last initial", () => {
  expect(staffLabel("Chris Mensah")).toBe("Chris M.");
  expect(staffLabel("  Nia   Mensah  ")).toBe("Nia M.");
  expect(staffLabel("Mary Ann Smith")).toBe("Mary S.");
  expect(staffLabel("José García")).toBe("José G.");
});

test("a staff name with no last name stays the first name", () => {
  expect(staffLabel("Sam")).toBe("Sam");
  expect(staffLabel("  Taylor  ")).toBe("Taylor");
  expect(staffLabel("   ")).toBe("");
});
