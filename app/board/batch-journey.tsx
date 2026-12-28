import type { getBatch } from "../../transfer/board";
import { stores, type StoreId } from "../../db/stores";
import { t, type Locale } from "../../i18n";

type Trip = Pick<NonNullable<Awaited<ReturnType<typeof getBatch>>>,
  "section" | "origin" | "destination" | "phaseCounts" | "ready" | "total" | "contentsChanged">;

const stops = ["journeyOut", "journeyCare", "journeyBack", "journeyHome"] as const;

function Marker({ step }: { step: number }) {
  return <svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true"
    stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round">
    {step === 1 ? <>
      <rect x="4" y="2" width="16" height="20" rx="3" />
      <path d="M4 7h16M7 4.5h3" />
      <circle cx="12" cy="14" r="4.5" />
      <path d="M8 14q2-2 4 0t4 0" />
    </> : step === 3 ? <>
      <path d="M4 11v10h16V11M2 8l2-5h16l2 5a3.33 3.33 0 0 1-6.67 0 3.33 3.33 0 0 1-6.66 0A3.34 3.34 0 0 1 2 8Z" />
      <path d="m9 16 2 2 4-5" />
    </> : <g transform={step === 2 ? "translate(24 0) scale(-1 1)" : undefined}>
      <path d="M4 17H2V5h12v12H8m6-10h4l4 6v4h-2m-4 0h-2m1-5h6" />
      <circle cx="6" cy="17" r="2" /><circle cx="18" cy="17" r="2" />
    </g>}
  </svg>;
}

export function BatchJourney({ trip, locale }: { trip: Trip; locale: Locale }) {
  const { section, total, ready, phaseCounts, contentsChanged } = trip;
  if (!section || section === "planned") return null;
  const origin = stores[trip.origin as StoreId];
  const destination = stores[trip.destination as StoreId];
  const outbound = section === "arriving";
  const current = outbound ? 0 : section === "returning" ? 2 : section === "recently_returned" ? 3 : 1;
  const returned = phaseCounts.returned ?? 0;
  const progress = current === 3 ? t(locale, "boardReturnedCount", { count: returned, total })
    : current === 2 ? t(locale, "boardReturningCount", { total })
    : current === 1 ? t(locale, "boardReadyCount", { count: ready, total }) : null;
  const message = outbound ? t(locale, "journeyReceive", { store: destination })
    : current === 3 ? t(locale, "journeyComplete", { store: origin })
    : current === 2 ? t(locale, "journeyAcknowledge", { store: origin })
    : contentsChanged ? t(locale, "journeyVerify", { store: destination })
    : section === "ready_for_return" ? t(locale, "journeySend", { store: origin })
    : t(locale, "journeyWork", { waiting: phaseCounts.received ?? 0, active: phaseCounts.processing ?? 0 });

  return <section className="batch-journey" aria-label={t(locale, "journeyTitle")}>
    <ol>
      {stops.map((label, index) => (
        <li key={label} aria-current={index === current ? "step" : undefined}
          data-reached={index <= current}>
          <span><Marker step={index} /></span>
          {t(locale, label)}
        </li>
      ))}
    </ol>
    <div className="journey-note">
      {progress && <strong>{progress}</strong>}
      <span>{message}</span>
    </div>
  </section>;
}
