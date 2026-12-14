import { t, type Locale } from "../../i18n";

export function elapsedUpdatedSeconds(updatedAt: number, now: number) {
  if (!Number.isFinite(updatedAt) || !Number.isFinite(now)) return 0;
  return Math.max(0, Math.floor((now - updatedAt) / 1000));
}

export function updatedAgoDelay(elapsedSeconds: number) {
  const seconds = Math.max(0, Math.floor(elapsedSeconds));
  if (seconds < 60) return 1000;
  if (seconds < 3600) return 60_000;
  return 3_600_000;
}

export function updatedAgoLabel(locale: Locale, elapsedSeconds: number) {
  const seconds = Math.max(0, Math.floor(elapsedSeconds));
  if (seconds < 1) return t(locale, "boardUpdatedNow");
  if (seconds < 60) {
    return seconds === 1
      ? t(locale, "boardUpdatedOneSecond")
      : t(locale, "boardUpdatedSeconds", { seconds });
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return minutes === 1
      ? t(locale, "boardUpdatedOneMinute")
      : t(locale, "boardUpdatedMinutes", { minutes });
  }
  const hours = Math.floor(minutes / 60);
  return hours === 1
    ? t(locale, "boardUpdatedOneHour")
    : t(locale, "boardUpdatedHours", { hours });
}
