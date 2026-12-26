import { cookies } from "next/headers";
import { cache } from "react";
import { localeCookie, type Locale } from "../i18n";
import { preferredLocale } from "./locale";
import { readStaffPreferenceRecord, visibleBoardSections } from "./preferences";
import { getProfile, sessionCookie } from "./session";

export const requestProfile = cache(async () =>
  getProfile((await cookies()).get(sessionCookie)?.value),
);

const requestPreferenceRecord = cache(async () => {
  const actor = await requestProfile();
  if (!actor) return null;
  return readStaffPreferenceRecord(actor.staffId);
});

export const requestLocale = cache(async (): Promise<Locale> => {
  const actor = await requestProfile();
  if (!actor) return "en";
  const [saved, jar] = await Promise.all([requestPreferenceRecord(), cookies()]);
  return preferredLocale(saved?.locale ?? null, jar.get(localeCookie)?.value);
});

export const requestBoardSections = cache(async () => {
  const saved = await requestPreferenceRecord();
  return visibleBoardSections(saved ? saved.sections : null);
});
