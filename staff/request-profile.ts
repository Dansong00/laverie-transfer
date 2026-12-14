import { cookies } from "next/headers";
import { cache } from "react";
import { localeCookie, type Locale } from "../i18n";
import { preferredLocale } from "./locale";
import { readStaffLocale } from "./preferences";
import { getProfile, sessionCookie } from "./session";

export const requestProfile = cache(async () =>
  getProfile((await cookies()).get(sessionCookie)?.value),
);

export const requestLocale = cache(async (): Promise<Locale> => {
  const actor = await requestProfile();
  if (!actor) return "en";
  const [saved, jar] = await Promise.all([readStaffLocale(actor.staffId), cookies()]);
  return preferredLocale(saved, jar.get(localeCookie)?.value);
});
