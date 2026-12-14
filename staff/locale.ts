import { isLocale, type Locale } from "../i18n";

// The signed-in preference is the source of truth. A cookie is only a fallback
// for a request that has no saved preference yet.
export function preferredLocale(saved: string | null | undefined, cookie: string | undefined): Locale {
  if (isLocale(saved)) return saved;
  if (isLocale(cookie)) return cookie;
  return "en";
}
