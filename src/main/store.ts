import fs from 'fs';
import path from 'path';
import type { OverridesFile, RecurringFile, TodayFile, WeekFile } from '../shared/types';
import { recurringPath, todayPath, weekPath, overridesPath, ensureDirs } from './paths';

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
  markSelfWrite(file);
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

/** Paths this process wrote recently, so the watcher can ignore its own echo. */
const selfWrites = new Map<string, number>();

export function markSelfWrite(file: string): void {
  selfWrites.set(path.resolve(file), Date.now());
}

export function wasSelfWrite(file: string, withinMs = 1500): boolean {
  const at = selfWrites.get(path.resolve(file));
  return at !== undefined && Date.now() - at < withinMs;
}

/**
 * Links pasted into the widget. They live in their own file, keyed by item id,
 * so rewriting or regenerating the GPS file can never erase them.
 */
export function readOverrides(): OverridesFile {
  const file = readJson<Partial<OverridesFile>>(overridesPath());
  return { version: 1, links: file?.links ?? {} };
}

export function setOverrideLink(id: string, link: string | null): OverridesFile {
  const overrides = readOverrides();
  if (link) overrides.links[id] = link;
  else delete overrides.links[id];
  ensureDirs();
  writeJson(overridesPath(), overrides);
  return overrides;
}
