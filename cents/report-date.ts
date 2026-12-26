import { sql } from "drizzle-orm";

declare const calendarDateBrand: unique symbol;
export type CalendarDate = string & { readonly [calendarDateBrand]: true };

export function isCalendarDate(value: string): value is CalendarDate {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!parts) return false;
  const year = Number(parts[1]);
  const month = Number(parts[2]);
  const date = Number(parts[3]);
  if (year < 1 || month < 1 || month > 12 || date < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const lengths = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return date <= (lengths[month - 1] ?? 0);
}

export function parseCalendarDate(value: string): CalendarDate | null {
  return isCalendarDate(value) ? value : null;
}

// Date-only values are America/New_York calendar days, stored at local midnight.
// Unzoned wall times stay distinct from instants until Postgres applies store time.
export function parseOrderDueDate(value: string) {
  const iso = value.replace(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?=\s|$)/,
    (_, m: string, d: string, y: string) => `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`);
  const match = /^(\d{4}-\d\d-\d\d)(?:[ T](\d{1,2}):(\d\d)(?::(\d\d)(\.\d+)?)?(?:\s?([AP]M)|(Z|[+-]\d\d:\d\d))?)?$/i.exec(iso);
  if (!match) return null;
  const [, day, hours, minutes = "00", seconds = "00", fraction = "", meridiem, offset] = match;
  const calendarDay = day ? parseCalendarDate(day) : null;
  if (!calendarDay) return null;
  if (!hours) return sql`${`${calendarDay}T00:00:00`}::timestamp at time zone 'America/New_York'`;
  let hour = Number(hours);
  if (Number(minutes) > 59 || Number(seconds) > 59 || hour > 23) return null;
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    hour = hour % 12 + (meridiem.toUpperCase() === "PM" ? 12 : 0);
  }
  const stamp = `${calendarDay}T${String(hour).padStart(2, "0")}:${minutes}:${seconds}${fraction}`;
  if (!offset) return sql`${stamp}::timestamp at time zone 'America/New_York'`;
  const instant = new Date(stamp + offset.toUpperCase());
  return Number.isFinite(+instant) ? instant : null;
}
