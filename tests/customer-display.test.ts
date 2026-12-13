import { expect, test } from "vitest";
import { customerName } from "../cents/order-fields";
import { customerAccessibleLabel, displayCustomerName } from "../cents/customer-display";

test("customerName keeps the full last name and a derived initial", () => {
  expect(customerName(" Maya ", " Whitfield ")).toEqual({
    firstName: "Maya",
    lastName: "Whitfield",
    lastInitial: "W",
  });
  expect(customerName("  ", "  ")).toEqual({ firstName: undefined, lastName: undefined, lastInitial: undefined });
  expect(customerName("June", "  ")).toEqual({ firstName: "June", lastName: undefined, lastInitial: undefined });
  expect(customerName(null, null)).toEqual({ firstName: undefined, lastName: undefined, lastInitial: undefined });
});

test("display uses the full last name large and the first name below", () => {
  const name = displayCustomerName({ firstName: "Dana", lastName: "Whitfield", lastInitial: "W" });
  expect(name).toEqual({ primary: "Whitfield", secondary: "Dana" });
  expect(name.primary.endsWith(".")).toBe(false);
  expect(customerAccessibleLabel("2417", name)).toBe("#2417 Whitfield, Dana");
});

test("a hyphenated last name does not break inside the word", () => {
  const name = displayCustomerName({ firstName: "Ife", lastName: "Okonkwo-Hargreaves", lastInitial: "O" });
  expect(name.primary).toBe("Okonkwo\u2011Hargreaves");
  expect(name.primary).not.toContain("-");
  expect(customerAccessibleLabel("2431", name)).toBe("#2431 Okonkwo-Hargreaves, Ife");
});

test("legacy rows keep First L. as the large label", () => {
  const name = displayCustomerName({ firstName: "June", lastName: null, lastInitial: "S" });
  expect(name).toEqual({ primary: "June\u00A0S.", secondary: "" });
  expect(customerAccessibleLabel("2445", name)).toBe("#2445 June S.");
});

test("first name only, last name only, and neither stay free of stray punctuation", () => {
  expect(displayCustomerName({ firstName: "June", lastName: " ", lastInitial: "" })).toEqual({
    primary: "June",
    secondary: "",
  });
  expect(displayCustomerName({ firstName: "", lastName: "Whitfield", lastInitial: "W" })).toEqual({
    primary: "Whitfield",
    secondary: "",
  });
  const empty = displayCustomerName({ firstName: null, lastName: null, lastInitial: null });
  expect(empty).toEqual({ primary: "", secondary: "" });
  expect(customerAccessibleLabel("2417", empty)).toBe("#2417");
  expect(JSON.stringify(empty)).not.toMatch(/\.\s|\s\.|  /);
});
