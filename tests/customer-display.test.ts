import { expect, test } from "vitest";
import { latestEvent, type HistoryEntry } from "../app/ui/history-timeline";
import { customerName } from "../cents/order-fields";
import { customerAccessibleLabel, displayCustomerName } from "../cents/customer-display";

function handoff(action: string, fromPhase: string, toPhase: string, reason: string | null = null): HistoryEntry {
  return {
    staffName: "Nia Mensah",
    reason,
    handoff: {
      id: "h1",
      operationId: "op1",
      batchId: "SOHO-B001",
      storeId: "soho",
      orderNumber: "1",
      staffId: "s1",
      action, fromPhase, toPhase, at: "2026-12-01T16:00:00.000Z",
      corrects: null,
    },
  };
}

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

test("did not travel is not described as a move-back", () => {
  const missed = latestEvent("en", handoff("correctSentMembership", "sent", "did_not_travel"), "soho", "east_village");
  expect(missed.line).toBe("Nia M Did not travel at SoHo");
  expect(missed.verb).not.toContain("moved");
  const plain = latestEvent("en", handoff("stepBackOrder", "processing", "received"), "soho", "east_village");
  expect(plain.line).toBe("Nia M moved it back to Received at East Village");
  expect(plain.line.endsWith(" ·")).toBe(false);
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

test("legacy rows keep First L as the large label", () => {
  const name = displayCustomerName({ firstName: "June", lastName: null, lastInitial: "S" });
  expect(name).toEqual({ primary: "June\u00A0S", secondary: "" });
  expect(customerAccessibleLabel("2445", name)).toBe("#2445 June S");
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
