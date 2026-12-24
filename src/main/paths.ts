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
export const settingsPath = () => path.join(dataDir(), 'settings.json');
/** The phone access token, kept out of settings.json so it is never pasted about. */
export const mobilePath = () => path.join(dataDir(), 'mobile.json');
/** Your own pet pictures: pet.png, plus optional idle/pleased/delighted. */
export const petDir = () => path.join(dataDir(), 'pet');
/** Voice notes: one small .json per dictation, until it has been reviewed. */
export const voiceDir = () => path.join(dataDir(), 'voice');

export const gpsPath = (month: string) => path.join(gpsDir(), `${month}.md`);
export const weekPath = (week: string) => path.join(weeksDir(), `${week}.json`);
export const todayPath = (date: string) => path.join(todayDir(), `${date}.json`);

export function ensureDirs(): void {
  for (const dir of [dataDir(), gpsDir(), weeksDir(), todayDir(), petDir(), voiceDir()]) {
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

/**
 * First run with no plan for this month: start the user from the template so
 * the widget opens on a working list instead of an empty card. Never touches
 * a month file that already exists.
 */
export function seedMonthFile(seedRoot: string, month: string, today: string): void {
  const target = gpsPath(month);
  if (fs.existsSync(target)) return;
  const template = path.join(seedRoot, 'gps', 'TEMPLATE.md');
  if (!fs.existsSync(template)) return;
  ensureDirs();
  // The placeholder tasks are dated today, so a first run opens on a list
  // rather than on two items that are already years overdue.
  const text = fs
    .readFileSync(template, 'utf8')
    .replace(/\{\{MONTH\}\}/g, month)
    .replace(/\{\{TODAY\}\}/g, today);
  fs.writeFileSync(target, text, 'utf8');
}
