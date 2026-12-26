import { t } from "./index";
import type { Locale } from "./locales";

function dateFormats(language: string) {
  const options = { timeZone: "America/New_York", dateStyle: "medium" } as const;
  return {
    short: new Intl.DateTimeFormat(language, { ...options, timeStyle: "short" }),
    medium: new Intl.DateTimeFormat(language, { ...options, timeStyle: "medium" }),
  };
}

const formats = { en: dateFormats("en-US"), es: dateFormats("es-US") };

const clocks = {
  en: new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", timeStyle: "short" }),
  es: new Intl.DateTimeFormat("es-US", { timeZone: "America/New_York", timeStyle: "short" }),
};

export function formatLocalDate(locale: Locale, date: Date, timeStyle: "short" | "medium" = "short") {
  return formats[locale][timeStyle].format(date);
}

export function formatEasternTime(locale: Locale, date: Date) {
  return `${clocks[locale].format(date)}\u00a0${t(locale, "easternTime")}`;
}

const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
const weekdays = {
  en: new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short" }),
  es: new Intl.DateTimeFormat("es-US", { timeZone: "America/New_York", weekday: "short" }),
};

const months = {
  en: new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short" }),
  es: new Intl.DateTimeFormat("es-US", { timeZone: "America/New_York", month: "short" }),
};
const monthDay = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", day: "numeric" });

function nyDayNumber(date: Date) {
  if (!Number.isFinite(date.getTime())) return null;
  const [year, month, day] = dayKey.format(date).split("-").map(Number);
  if (!year || !month || !day) return null;
  return Math.round(Date.UTC(year, month - 1, day) / 86_400_000);
}

function weekdayName(locale: Locale, date: Date) {
  const day = weekdays[locale].format(date).replace(/\.$/, "");
  return locale === "es" ? day.toLocaleLowerCase("es") : day;
}

function monthAndDay(locale: Locale, date: Date) {
  const month = months[locale].format(date).replace(/\.$/, "");
  const day = monthDay.format(date);
  return locale === "es" ? `${day} ${month.toLocaleLowerCase("es")}` : `${month} ${day}`;
}

// Calendar days in America/New_York. Today is 0, tomorrow is 1, yesterday is -1.
function dueDayOffset(dueAt: Date, now = new Date()) {
  const due = nyDayNumber(dueAt);
  const today = nyDayNumber(now);
  if (due === null || today === null) return null;
  return due - today;
}

const dueInstantPattern =
  /^\d{4}-\d\d-\d\dT\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/i;

// Stored due dates are instants. A date-only string is a calendar day, and
// Date parses that as UTC midnight, which is the previous evening in New York.
export function parseDueInstant(value: string | Date | null | undefined) {
  if (value == null || value === "") return null;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value : null;
  if (!dueInstantPattern.test(value)) return null;
  const instant = new Date(value);
  return Number.isFinite(instant.getTime()) ? instant : null;
}

export function dueLabel(locale: Locale, dueAt: Date | null, now = new Date()) {
  if (!dueAt) return t(locale, "ordersNoDueDate");
  const offset = dueDayOffset(dueAt, now);
  if (offset === null) return t(locale, "ordersNoDueDate");
  if (offset === 0) return t(locale, "dueToday");
  const weekday = weekdayName(locale, dueAt);
  if (offset < 0) return t(locale, "overdueSince", { weekday, date: monthAndDay(locale, dueAt) });
  if (offset < 7) return t(locale, "dueOn", { day: weekday });
  return t(locale, "dueOnDate", { weekday, date: monthAndDay(locale, dueAt) });
}

export function isOverdue(dueAt: string | Date | null, now = new Date()) {
  const instant = parseDueInstant(dueAt);
  if (!instant) return false;
  const offset = dueDayOffset(instant, now);
  return offset !== null && offset < 0;
}

type Dated = { orderNumber: string; dueAt: string | Date | null };

function dueRank(dueAt: string | Date | null, today: number) {
  const instant = parseDueInstant(dueAt);
  if (!instant) return { group: 2, day: 0 };
  const day = nyDayNumber(instant);
  if (day === null) return { group: 2, day: 0 };
  if (day < today) return { group: 0, day };
  return { group: 1, day };
}

// Overdue first (oldest first), then by due date, then by order id. Undated orders last.
function compareDue(a: Dated, b: Dated, now = new Date()) {
  const today = nyDayNumber(now) ?? 0;
  const left = dueRank(a.dueAt, today);
  const right = dueRank(b.dueAt, today);
  if (left.group !== right.group) return left.group - right.group;
  if (left.day !== right.day) return left.day - right.day;
  return a.orderNumber < b.orderNumber ? -1 : a.orderNumber > b.orderNumber ? 1 : 0;
}

export function sortEligible<T extends Dated>(orders: T[], recentId: string | null, now = new Date()) {
  const sorted = [...orders].sort((a, b) => compareDue(a, b, now));
  if (!recentId) return sorted;
  const index = sorted.findIndex(order => order.orderNumber === recentId);
  if (index <= 0) return sorted;
  const [pinned] = sorted.splice(index, 1);
  return [pinned, ...sorted];
}
