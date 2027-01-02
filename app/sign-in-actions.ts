"use server";

import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect, RedirectType, unstable_rethrow } from "next/navigation";
import { after } from "next/server";
import { t, localeCookie } from "../i18n";
import { boardCookie, boardHome, safeBoardReturn } from "../staff/board-home";
import { signInClientIp } from "../staff/client-ip";
import { updateStaffLocale } from "../staff/preferences";
import { BatchError } from "../transfer/commands";
import { requestSignInCode, verifySignInCode } from "../staff/codes";
import { revokeSession, sessionCookie } from "../staff/session";
import { setting } from "../staff/settings";

export async function requestCode(phone: string) {
  try {
    const result = await requestSignInCode(phone, signInClientIp(await headers()));
    if (result.kind === "accepted" && result.deliver) after(result.deliver);
    if (result.kind === "invalid") return { error: t("en", "signInInvalidPhone") } as const;
    const retrySeconds = result.kind === "limited" ? result.retrySeconds : Math.max(30, setting("OTP_RESEND_SECONDS", 30));
    return { retrySeconds, limited: result.kind === "limited" } as const;
  } catch {
    return { error: t("en", "signInUnavailable") } as const;
  }
}

export async function verifyCode(phone: string, code: string, next?: string) {
  try {
    const result = await verifySignInCode(phone, code, signInClientIp(await headers()));
    if (!result) return t("en", "signInInvalidCode");
    const jar = await cookies();
    const options = { httpOnly: true, secure: true, sameSite: "lax", path: "/", expires: result.expiresAt } as const;
    jar.set(sessionCookie, result.token, options);
    jar.set(localeCookie, result.locale, options);
    redirect(safeBoardReturn(next) ?? boardHome(jar.get(boardCookie)?.value), RedirectType.replace);
  } catch (error) {
    unstable_rethrow(error);
    return t("en", "signInUnavailable");
  }
}

export async function signOut() {
  const jar = await cookies();
  await revokeSession(jar.get(sessionCookie)?.value);
  jar.delete(sessionCookie);
  jar.delete(localeCookie);
}

export async function saveLanguage(form: FormData) {
  const jar = await cookies();
  try {
    const locale = await updateStaffLocale(jar.get(sessionCookie)?.value, form.get("locale"));
    jar.set(localeCookie, locale, { httpOnly: true, secure: true, sameSite: "lax", path: "/" });
    // Drop prefetched English pages so the next screen renders the saved language.
    revalidatePath("/", "layout");
  } catch (error) {
    if (error instanceof BatchError && error.status === 401) redirect("/");
    throw error;
  }
}
