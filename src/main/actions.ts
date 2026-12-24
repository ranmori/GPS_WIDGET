import type { TodayFile, TodayItem } from '../shared/types';
import { writeToday } from './store';
import { readGpsTasks, setGpsTaskDone } from './gps';
import { loadToday } from './today';
import { toMonthKey } from './dates';

/**
 * Everything that reads or changes the day, in one place.
 *
 * The desktop card reaches these through IPC and the phone page through HTTP
 * (src/main/server.ts). Both go through the same functions on purpose: ticking
 * a plan task has to write back into the GPS file, and a second copy of that
 * rule would be a second chance to get it wrong.
 */

/** The three months a day's view can reach into: last, this, next. */
export function monthsAround(date: string): string[] {
  const [y, m] = date.split('-').map(Number);
  return [
    toMonthKey(new Date(y, m - 2, 1)),
    toMonthKey(new Date(y, m - 1, 1)),
    toMonthKey(new Date(y, m, 1))
  ];
}

/** Change today's items and save the result. */
export function mutate(date: string, fn: (items: TodayItem[]) => TodayItem[]): TodayFile {
  const file = loadToday(date);
  const next: TodayFile = { ...file, items: fn([...file.items]) };
  writeToday(next);
  return next;
}

/** The plan-file task behind a row, if the row came from the plan at all. */
export function gpsTaskFor(date: string, item: TodayItem | undefined) {
  if (!item || item.source !== 'gps' || !item.sourceId) return undefined;
  return readGpsTasks(monthsAround(date)).find((t) => t.id === item.sourceId);
}

/**
 * A GPS task is ticked in the GPS file itself, so it is still done tomorrow;
 * the day file keeps the same state so a restart shows the list unchanged.
 */
function syncGpsTask(date: string, item: TodayItem | undefined, done: boolean): void {
  const task = gpsTaskFor(date, item);
  if (task) setGpsTaskDone(task, done);
}

export const getToday = (date: string): TodayFile => loadToday(date);

/** Tick a row off, or back on. Returns the day as it then stands. */
export function toggleItem(date: string, id: string, done: boolean): TodayFile {
  syncGpsTask(
    date,
    loadToday(date).items.find((i) => i.id === id),
    done
  );
  return mutate(date, (items) =>
    items.map((i) => (i.id === id ? { ...i, done, overdue: done ? false : i.overdue } : i))
  );
}

/** Whether a row exists in today's file at all — the server checks before writing. */
export function hasItem(date: string, id: string): boolean {
  return loadToday(date).items.some((i) => i.id === id);
}
