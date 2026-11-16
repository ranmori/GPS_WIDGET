import type { Weekday } from '../shared/types';

const WEEKDAYS: Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** Local-time YYYY-MM-DD (never UTC: the widget is about the user's day). */
export function toDateKey(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function toMonthKey(d: Date = new Date()): string {
  return toDateKey(d).slice(0, 7);
}

export function weekdayOf(d: Date = new Date()): Weekday {
  return WEEKDAYS[d.getDay()];
}

/** ISO-8601 week key, e.g. 2026-W47. Weeks start Monday. */
export function toWeekKey(d: Date = new Date()): string {
  const t = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  // Thursday of the current ISO week decides the year and week number.
  const dayIdx = (t.getDay() + 6) % 7; // Mon = 0
  t.setDate(t.getDate() - dayIdx + 3);
  const isoYear = t.getFullYear();
  const firstThursday = new Date(isoYear, 0, 4);
  const firstIdx = (firstThursday.getDay() + 6) % 7;
  firstThursday.setDate(firstThursday.getDate() - firstIdx + 3);
  const week = 1 + Math.round((t.getTime() - firstThursday.getTime()) / (7 * 24 * 3600 * 1000));
  return `${isoYear}-W${String(week).padStart(2, '0')}`;
}

/** Monday and Sunday of the ISO week containing `d`, as date keys. */
export function weekBounds(d: Date = new Date()): { start: string; end: string } {
  const t = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const dayIdx = (t.getDay() + 6) % 7;
  const monday = new Date(t);
  monday.setDate(t.getDate() - dayIdx);
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  return { start: toDateKey(monday), end: toDateKey(sunday) };
}

/** `date` (YYYY-MM-DD) shifted by n days, as a date key. */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return toDateKey(new Date(y, m - 1, d + n));
}
