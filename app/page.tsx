import { AppHeader } from "./ui/app-header";
import { BackButton } from "./ui/back-button";
import Image from "next/image";
import { cookies } from "next/headers";
import { stores } from "../db/stores";
import { t } from "../i18n";
import { Suspense } from "react";
import { boardCookie, boardStore } from "../staff/board-home";
import { staffLabel } from "../staff/label";
import { requestLocale, requestProfile } from "../staff/request-profile";
import { saveLanguage } from "./sign-in-actions";
import { SignOutButton } from "./ui/sign-out-button";
import { SignIn } from "./sign-in";

export default function Home() {
  return <Suspense fallback={null}><StaffAccess /></Suspense>;
}

async function StaffAccess() {
  const actor = await requestProfile();
  const locale = await requestLocale();
  if (!actor) return <>
    <div className="brand-bar" />
    <main className="e2e auth">
      <Image className="wordmark" src="/brand/laverie.webp" alt="Laverie" width={1500} height={428} priority />
      <SignIn locale={locale} />
    </main>
  </>;
  const home = boardStore((await cookies()).get(boardCookie)?.value);
  return <>
    <AppHeader actor={actor} locale={locale} store={home} />
    <main className="e2e-body profile-page">
      <div className="back-row"><BackButton href={`/board?store=${home}`} label={t(locale, "batchStoreBoard", { store: stores[home] })} /></div>
      <h1 className="flow-title">{t(locale, "profile")}</h1>
      <p className="flow-sub">{t(locale, "profileNote")}</p>
      <div className="card profile-card">
        <dl>
          <dt>{t(locale, "name")}</dt><dd>{staffLabel(actor.name)}</dd>
          <dt>{t(locale, "role")}</dt><dd>{t(locale, actor.role === "admin" ? "admin" : "staff")}</dd>
          {actor.phone && <><dt>{t(locale, "phone")}</dt><dd>{actor.phone}</dd></>}
          <dt>{t(locale, "profileStore")}</dt><dd>{t(locale, "profileStoreValue")}</dd>
        </dl>
      </div>
      <form className="card profile-card" action={saveLanguage}>
        <label className="field-label" htmlFor="locale">{t(locale, "language")}</label>
        <select className="input" id="locale" name="locale" defaultValue={locale} key={locale}>
          <option value="en" lang="en">{t(locale, "languageNameEn")}</option>
          <option value="es" lang="es">{t(locale, "languageNameEs")}</option>
        </select>
        <button className="btn btn-outline">{t(locale, "saveLanguage")}</button>
      </form>
      <SignOutButton label={t(locale, "signOut")} className="profile-signout" buttonClassName="btn btn-outline btn-danger" />
    </main>
  </>;
}
