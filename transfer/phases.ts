export const travelPhases = [
  "planned",
  "sent",
  "received",
  "processing",
  "ready_for_return",
  "return_sent",
  "returned",
] as const;

export type TravelPhase = (typeof travelPhases)[number];

export function travelPhaseIndex(phase: string) {
  return travelPhases.findIndex((item) => item === phase);
}
