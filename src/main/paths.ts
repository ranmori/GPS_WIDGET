import path from 'path';
import os from 'os';
import fs from 'fs';

/**
 * All data lives under %USERPROFILE%\gps-widget\data so that launch-at-login
 * finds it no matter which working directory the app starts in.
 * Override with GPS_WIDGET_DATA_DIR (used by tests).
 */
export function dataDir(): string {
  const override = process.env.GPS_WIDGET_DATA_DIR;
  if (override && override.trim()) return path.resolve(override);
  return path.join(os.homedir(), 'gps-widget', 'data');
}

export const gpsDir = () => path.join(dataDir(), 'gps');
export const weeksDir = () => path.join(dataDir(), 'weeks');
export const todayDir = () => path.join(dataDir(), 'today');
export const recurringPath = () => path.join(dataDir(), 'recurring.json');
export const overridesPath = () => path.join(dataDir(), 'overrides.json');

export const gpsPath = (month: string) => path.join(gpsDir(), `${month}.md`);
export const weekPath = (week: string) => path.join(weeksDir(), `${week}.json`);
export const todayPath = (date: string) => path.join(todayDir(), `${date}.json`);

export function ensureDirs(): void {
  for (const dir of [dataDir(), gpsDir(), weeksDir(), todayDir()]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

/**
 * First run: copy the repo's seed data into the user data dir for any file
 * that is not there yet. Never overwrites existing files.
 */
export function seedFrom(seedRoot: string): void {
  if (!fs.existsSync(seedRoot)) return;
  const copyTree = (from: string, to: string) => {
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
      const src = path.join(from, entry.name);
      const dst = path.join(to, entry.name);
      if (entry.isDirectory()) {
        fs.mkdirSync(dst, { recursive: true });
        copyTree(src, dst);
      } else if (!fs.existsSync(dst)) {
        fs.copyFileSync(src, dst);
      }
    }
  };
  ensureDirs();
  copyTree(seedRoot, dataDir());
}
