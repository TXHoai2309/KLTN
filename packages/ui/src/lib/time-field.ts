/** Pure helpers for the 24-hour TimeField. Values are "HH:MM" strings, "" when empty. */

export type ClockParts = { hour: number; minute: number };

export function parseClock(value: string | null | undefined): ClockParts | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec((value ?? "").trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return { hour, minute };
}

const pad = (n: number) => String(n).padStart(2, "0");

export function formatClock(hour: number, minute: number): string {
  return `${pad(hour)}:${pad(minute)}`;
}

export const HOUR_OPTIONS: readonly number[] = Array.from({ length: 24 }, (_, i) => i);

/** Minutes on the step, plus the current minute when it is off the step so an existing value is never rounded silently. */
export function minuteOptions(step: number, current: number | null): number[] {
  const safeStep = Number.isInteger(step) && step > 0 && step <= 60 ? step : 5;
  const options: number[] = [];
  for (let m = 0; m < 60; m += safeStep) options.push(m);
  if (current != null && !options.includes(current)) options.push(current);
  return options.sort((a, b) => a - b);
}

/** Choosing an hour keeps the current minute, or starts at :00. An empty hour clears the value. */
export function withHour(value: string, hour: string): string {
  if (hour === "") return "";
  const current = parseClock(value);
  return formatClock(Number(hour), current?.minute ?? 0);
}

/** A minute only applies once an hour is chosen. */
export function withMinute(value: string, minute: string): string {
  const current = parseClock(value);
  if (!current || minute === "") return value;
  return formatClock(current.hour, Number(minute));
}
