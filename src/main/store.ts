import fs from 'fs';
import path from 'path';
import type { RecurringFile, TodayFile, WeekFile } from '../shared/types';
import { recurringPath, todayPath, weekPath, ensureDirs } from './paths';

function readJson<T>(file: string): T | null {
  try {
    if (!fs.existsSync(file)) return null;
    const raw = fs.readFileSync(file, 'utf8').trim();
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch (err) {
    console.error(`[store] could not read ${file}:`, err);
    return null;
  }
}

/** Write via a temp file in the same directory so a crash cannot truncate data. */
function writeJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
}

export const readRecurring = () => readJson<RecurringFile>(recurringPath());
export const readWeek = (week: string) => readJson<WeekFile>(weekPath(week));
export const readToday = (date: string) => readJson<TodayFile>(todayPath(date));

export function writeToday(file: TodayFile): void {
  ensureDirs();
  writeJson(todayPath(file.date), file);
}

export function writeWeek(file: WeekFile): void {
  ensureDirs();
  writeJson(weekPath(file.week), file);
}
