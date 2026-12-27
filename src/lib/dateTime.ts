import { normalizeClockInput, normalizeDateInput, timeOfMinutes } from "./time";

export const MINUTES_5 = 5;
export const HOUR_MINUTES = 60;

export function minutesFromClock(value: string): number {
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
}

export function dateFromInput(value: string): Date {
  const [y, m, d] = value.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function inputFromDate(value: Date): string {
  const y = value.getFullYear();
  const m = String(value.getMonth() + 1).padStart(2, "0");
  const d = String(value.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function hourOptions(minTime?: string, maxTime?: string): string[] {
  const minHour = minTime ? minutesFromClock(minTime) / 60 : 0;
  const maxHour = maxTime ? minutesFromClock(maxTime) / 60 : 23;
  return Array.from({ length: 24 }, (_, index) => index)
    .filter((hour) => hour >= Math.floor(minHour) && hour <= Math.floor(maxHour))
    .map((hour) => String(hour).padStart(2, "0"));
}

export function allowedMinutesForHour(
  hour: number,
  minTime?: string,
  maxTime?: string,
): number[] {
  const result: number[] = [];
  for (let minute = 0; minute < 60; minute += MINUTES_5) {
    const candidate = hour * 60 + minute;
    if (minTime && candidate < minutesFromClock(minTime)) continue;
    if (maxTime && candidate > minutesFromClock(maxTime)) continue;
    result.push(minute);
  }
  return result;
}

export function clampTimeToBounds(value: string, minTime?: string, maxTime?: string): string {
  const minutes = minutesFromClock(value);
  const min = minTime ? minutesFromClock(minTime) : 0;
  const max = maxTime ? minutesFromClock(maxTime) : 23 * 60 + 55;
  return timeOfMinutes(Math.max(min, Math.min(max, minutes)));
}

export function durationPresets(): number[] {
  return [15, 30, 45, 60, 90, 120];
}

export function isPresetDuration(value: number): boolean {
  return durationPresets().includes(value);
}

export function parseDuration(value: string): number | null {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return null;
  return parsed;
}

export function normalizeDuration(value: number): number | null {
  if (!Number.isFinite(value) || value < MINUTES_5 || value % MINUTES_5 !== 0) return null;
  return value;
}

export function isValidClock(value: string): boolean {
  return normalizeClockInput(value) !== null;
}

export function isValidDate(value: string): boolean {
  return normalizeDateInput(value) !== null;
}

export function overdueMinutes(endAt: string, now: Date): number {
  const end = new Date(endAt.replace(" ", "T"));
  const diffMs = now.getTime() - end.getTime();
  if (diffMs <= 0) return 0;
  return Math.max(1, Math.ceil(diffMs / 60_000));
}

export function formatOverdueDuration(minutes: number): string {
  const safe = Math.max(1, Math.floor(minutes));
  const hours = Math.floor(safe / 60);
  const remaining = safe % 60;
  if (hours === 0) return `${safe} 分钟`;
  if (remaining === 0) return `${hours} 小时`;
  return `${hours} 小时 ${remaining} 分`;
}
