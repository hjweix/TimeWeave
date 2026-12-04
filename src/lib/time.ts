export function todayStr(): string {
  return toDateStr(new Date());
}

export function toDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function fromDateStr(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(dateStr: string, days: number): string {
  const d = fromDateStr(dateStr);
  d.setDate(d.getDate() + days);
  return toDateStr(d);
}

export function mondayOf(dateStr: string): string {
  const d = fromDateStr(dateStr);
  const weekday = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - weekday);
  return toDateStr(d);
}

export function addMonths(dateStr: string, months: number): string {
  const d = fromDateStr(dateStr);
  d.setMonth(d.getMonth() + months);
  return toDateStr(d);
}

/** The span the timeline shows: one day, three days, a week or a month. */
export type CalendarMode = "day" | "3day" | "week" | "month";

/**
 * Moves one period forward or backward.
 *
 * The top bar arrows and the `⌘←` / `⌘→` shortcuts share this rule so the
 * mouse and the keyboard always move by the same amount.
 */
export function shiftPeriod(
  dateStr: string,
  mode: CalendarMode,
  direction: -1 | 1,
): string {
  if (mode === "month") return addMonths(dateStr, direction);
  if (mode === "week") return addDays(dateStr, 7 * direction);
  if (mode === "3day") return addDays(dateStr, 3 * direction);
  return addDays(dateStr, direction);
}

export function daysInMonth(dateStr: string): number {
  const d = fromDateStr(dateStr);
  return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
}

export function monthRange(dateStr: string): [string, string] {
  const d = fromDateStr(dateStr);
  const first = new Date(d.getFullYear(), d.getMonth(), 1);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0);
  return [toDateStr(first), toDateStr(last)];
}

export function timeOfMinutes(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function normalizeClockInput(value: string): string | null {
  const trimmed = value.trim();
  if (/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(trimmed)) return trimmed;
  const short = /^(\d{1,2}):([0-5]\d)$/.exec(trimmed);
  if (!short) return null;
  const hours = Number(short[1]);
  return hours <= 23 ? `${String(hours).padStart(2, "0")}:${short[2]}` : null;
}

export function normalizeDateInput(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(year, month - 1, day);
  return parsed.getFullYear() === year && parsed.getMonth() === month - 1 && parsed.getDate() === day
    ? `${match[1]}-${match[2]}-${match[3]}`
    : null;
}

export function normalizeDateTimeInput(value: string): string | null {
  const [date, clock, extra] = value.trim().replace("T", " ").split(/\s+/);
  if (extra || !normalizeDateInput(date) || !normalizeClockInput(clock)) return null;
  return `${date}T${clock}`;
}

export function minutesOfDateTime(s: string): number {
  const [, time] = s.split("T");
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

export function dateOfDateTime(s: string): string {
  return s.split("T")[0];
}

export function durationMinutes(start: string, end: string): number {
  return minutesOfDateTime(end) - minutesOfDateTime(start);
}

export function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export function formatClock(s: string): string {
  return s.split("T")[1].slice(0, 5);
}

export function formatDateHeading(dateStr: string): string {
  const d = fromDateStr(dateStr);
  const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  return `${d.getMonth() + 1}月${d.getDate()}日${weekdays[d.getDay()]}`;
}

export function dateTimeFromMinutes(dateStr: string, totalMinutes: number): string {
  return `${dateStr}T${timeOfMinutes(totalMinutes)}:00`;
}
