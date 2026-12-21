import Image from "next/image";
import Link from "next/link";
import type { StoreId } from "../../db/stores";
import { t, type Locale } from "../../i18n";
import { staffLabel } from "../../staff/label";
import { AccountMenu } from "./account-menu";

type Props = {
  locale: Locale;
  actor: { name: string; role: string };
  store?: StoreId;
};

export function AppHeader({ locale, actor, store }: Props) {
  const admin = actor.role === "admin";
  return (
    <div className={`chrome-sticky ${store === "east_village" ? "store-ev" : "store-soho"}`}>
      <div className="brand-bar" />
      <header className="e2e-header">
        <Link href={store ? `/board?store=${store}` : "/board"} aria-label={t(locale, "board")}>
          <Image className="wordmark" src="/brand/laverie.webp" alt="Laverie" width={1500} height={428} />
        </Link>
        <div className="who-menu">
          <div className="who who-stack">
            <strong>{staffLabel(actor.name)}</strong>
            <span className="who-role">{t(locale, admin ? "admin" : "staff")}</span>
          </div>
          <AccountMenu locale={locale} admin={admin} />
        </div>
      </header>
    </div>
  );
}
