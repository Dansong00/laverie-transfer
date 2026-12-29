import { t, type Locale } from "../../i18n";

function Towels() {
  return <>
    <rect x="30" y="78" width="120" height="27" rx="13.5" fill="#ff8547" />
    <path d="M43 92h89m-84-13v25m6-25v25" strokeWidth="2" />
    <rect x="37" y="53" width="106" height="25" rx="12.5" fill="#b8e3df" />
    <path d="M50 66h79m-10-12v23m6-23v23" strokeWidth="2" />
    <rect x="44" y="29" width="92" height="25" rx="12.5" fill="#fff7e6" />
    <path d="M57 41h10m46 0h10" strokeWidth="2" />
    <path d="M77 39v3m26-3v3m-18 1q5 6 10 0" />
    <circle cx="137" cy="82" r="16" fill="#226247" stroke="#fff" />
    <path d="m130 82 5 5 9-10" stroke="white" strokeWidth="3.5" />
  </>;
}

function Basket() {
  return <>
    <path d="M35 46h110l-11 50q-2 9-12 9H58q-10 0-12-9Z" fill="#ff8547" />
    <path d="M55 62l5 30m65-30-5 30M67 62l3 30m43-30-3 30" stroke="#9e3e14" strokeWidth="5" />
    <rect x="29" y="38" width="122" height="14" rx="7" fill="#ffda91" />
    <path d="M51 45Q57 10 90 10t39 35" strokeWidth="4" />
    <circle cx="51" cy="45" r="4" fill="#fff7e6" />
    <circle cx="129" cy="45" r="4" fill="#fff7e6" />
    <path d="M80 71v4m20-4v4m-15 6q5 6 10 0" />
  </>;
}

export function LaundryEmpty({ kind, locale, store }: {
  kind: "board" | "orders"; locale: Locale; store: string;
}) {
  const clear = kind === "board";
  return <div className="laundry-empty">
    <svg viewBox="0 0 180 120" width="156" height="104" aria-hidden="true" focusable="false"
      fill="none" stroke="#24221f" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <ellipse cx="90" cy="107" rx="65" ry="5" fill="#e7e4df" stroke="none" />
      {clear ? <Towels /> : <Basket />}
      <path d="M21 23q0 11 9 11-9 0-9 11 0-11-9-11 9 0 9-11Zm135-9q0 9 7 9-7 0-7 9 0-9-7-9 7 0 7-9Z"
        fill="#ffcf60" strokeWidth="2" />
    </svg>
    <h2>{t(locale, clear ? "boardCaughtUp" : "ordersEmptyTitle")}</h2>
    <p>{t(locale, clear ? "boardNoActive" : "ordersNoneEligible", { store })}</p>
  </div>;
}
