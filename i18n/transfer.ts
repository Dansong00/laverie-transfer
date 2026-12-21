import type { TravelPhase } from "../transfer/phases";
import { t, type Locale, type MessageKey } from "./index";

const phases = {
  planned: "phasePlanned",
  sent: "phaseSent",
  received: "phaseReceived",
  processing: "phaseProcessing",
  ready_for_return: "phaseReady",
  return_sent: "phaseReturnSent",
  returned: "phaseReturned",
  did_not_travel: "didNotTravel",
} as const satisfies Record<TravelPhase | "did_not_travel", MessageKey>;

export const phaseIds = Object.keys(phases) as (keyof typeof phases)[];

export function phaseLabel(locale: Locale, phase: string) {
  const key = Object.hasOwn(phases, phase) ? phases[phase as keyof typeof phases] : undefined;
  return key ? t(locale, key) : phase;
}
