import { t, type Locale } from "../../i18n";

export function OrdersLoading({ locale }: { locale: Locale }) {
  return (
    <div className="orders-loading" role="status" aria-atomic="true">
      <svg viewBox="0 0 180 154" width="180" height="154" aria-hidden="true" focusable="false"
        fill="none" stroke="#24221f" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <ellipse cx="90" cy="142" rx="58" ry="5" fill="#e7e4df" stroke="none" />
        <path d="M57 134v6h10v-6m46 0v6h10v-6" fill="#24221f" />
        <rect x="46" y="36" width="88" height="100" rx="11" fill="#ff7434" />
        <path d="M47 60h86" />
        <rect x="55" y="45" width="25" height="7" rx="3" fill="#fff9ef" />
        <circle cx="101" cy="48" r="2.5" fill="#24221f" stroke="none" />
        <circle cx="117" cy="48" r="6" fill="#fff9ef" />
        <path d="M117 43v3" />
        <rect x="59" y="25" width="61" height="11" rx="5.5" fill="#ffdf9d" />
        <rect x="65" y="14" width="50" height="11" rx="5.5" fill="#fff9ef" />
        <path d="M65 30h6m37-10h-6" strokeWidth="2" />
        <circle cx="90" cy="97" r="31" fill="#fff9ef" />
        <g className="wash-drum">
          <circle cx="90" cy="97" r="24" fill="#cdeae9" />
          <path d="M67 99q8-6 19 0t27 0a23.2 23.2 0 0 1-46 0Z" fill="#7bc6ca" stroke="none" />
          <path d="M73 89q2-5 7-7" stroke="#fff" strokeWidth="4" />
          <circle cx="104" cy="108" r="3" fill="white" stroke="none" />
        </g>
        <path d="M81 94v3m18-3v3m-14 6q5 6 10 0" />
        <g className="wash-bubbles" strokeWidth="2.5">
          <circle cx="30" cy="84" r="7" fill="#cdeae9" />
          <circle cx="36" cy="66" r="3" fill="#fff" />
          <circle cx="151" cy="55" r="5" fill="#cdeae9" />
        </g>
        <path d="M27 31q0 10 9 10-9 0-9 10 0-10-9-10 9 0 9-10Zm126 57q0 13 11 13-11 0-11 13 0-13-11-13 11 0 11-13Z"
          fill="#ffcf60" strokeWidth="2.5" />
      </svg>
      <span>{t(locale, "ordersLoading")}</span>
    </div>
  );
}
