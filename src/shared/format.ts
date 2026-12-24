/**
 * Date wording shared by the desktop card and the phone page, so a row reads
 * the same in both: "today", "tomorrow", "3d late", "14 Dec".
 */

export const DAY_FMT: Intl.DateTimeFormatOptions = {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric'
};

export const DUE_FMT: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' };

/** A YYYY-MM-DD key as a local Date, with no timezone shift. */
export function dateFromKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function dueLabel(due: string | undefined, today: string): string | null {
  if (!due) return null;
  if (due === today) return 'today';
  const days = Math.round((dateFromKey(due).getTime() - dateFromKey(today).getTime()) / 86_400_000);
  if (days === 1) return 'tomorrow';
  if (days === -1) return 'yesterday';
  if (days < 0) return `${Math.abs(days)}d late`;
  return dateFromKey(due).toLocaleDateString(undefined, DUE_FMT);
}

/** Local-time YYYY-MM-DD (never UTC: the widget is about the user's day). */
export function toDateKey(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** `date` (YYYY-MM-DD) shifted by n days, as a date key. */
export function addDays(date: string, n: number): string {
  const d = dateFromKey(date);
  return toDateKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
}
