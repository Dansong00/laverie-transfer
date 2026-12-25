import type { BoardSectionChoice } from "../db/schema";
import type { TravelPhase } from "./phases";

type PhaseCounts = Record<string, number>;

export type BatchStateInput = {
  cancelledAt: Date | string | null;
  contentsChanged: boolean;
  contentsConfirmedAt: Date | string | null;
  origin: string;
  destination: string;
  phaseCounts: PhaseCounts;
  received: boolean;
  store?: string;
};

export type CardAction = "edit" | "receive" | "sendReturn" | "acknowledgeReturn";

const displayBySection = {
  planned: "planned",
  sent: "sent",
  arriving: "sent",
  received: "received",
  processing: "processing",
  ready_for_return: "ready_for_return",
  returning: "return_sent",
  recently_returned: "returned",
} as const satisfies Record<BoardSectionChoice, TravelPhase>;

export function displayPhaseForSection(section: BoardSectionChoice | null): TravelPhase | null {
  return section ? displayBySection[section] : null;
}

function lifecycleSection(input: BatchStateInput): BoardSectionChoice | null {
  const total = Object.values(input.phaseCounts).reduce((sum, count) => sum + count, 0);
  const ready = input.phaseCounts.ready_for_return ?? 0;
  if (input.cancelledAt) return null;
  if (!total) {
    if (input.contentsChanged) return input.received ? "received" : "arriving";
    return input.contentsConfirmedAt ? null : "planned";
  }
  if (input.phaseCounts.planned) return "planned";
  if (input.phaseCounts.sent) return "arriving";
  if (ready === total) return "ready_for_return";
  if (input.phaseCounts.processing) return "processing";
  if (input.phaseCounts.received) return "received";
  if (input.phaseCounts.return_sent) return "returning";
  if (input.phaseCounts.returned) return "recently_returned";
  return null;
}

export function cardActionFor(
  section: BoardSectionChoice | null,
  input: Pick<BatchStateInput, "origin" | "destination" | "contentsChanged" | "store">,
): CardAction | null {
  if (!section || !input.store) return null;
  if (section === "planned" && input.origin === input.store) return "edit";
  if (section === "arriving" && input.destination === input.store) return "receive";
  if (section === "ready_for_return" && input.destination === input.store && !input.contentsChanged)
    return "sendReturn";
  if (section === "returning" && input.origin === input.store) return "acknowledgeReturn";
  return null;
}

export function deriveBatchState(input: BatchStateInput) {
  const total = Object.values(input.phaseCounts).reduce((sum, count) => sum + count, 0);
  const ready = input.phaseCounts.ready_for_return ?? 0;
  const section = lifecycleSection(input);
  const displayPhase = displayPhaseForSection(section);
  return {
    section,
    displayPhase,
    derivedPhase: displayPhase,
    total,
    ready,
    cardAction: cardActionFor(section, input),
  };
}
