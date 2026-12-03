import chokidar, { type FSWatcher } from 'chokidar';
import path from 'path';
import type { TodayFile } from '../shared/types';
import { dataDir, settingsPath, todayPath } from './paths';
import { readToday, wasSelfWrite } from './store';
import { generateToday } from './today';

/**
 * Watch the data folder and keep the widget in step with the files.
 *
 * An edit to today's own file is read back as-is (that file holds checkbox
 * state); an edit to a GPS file, recurring.json or a weekly file rebuilds
 * today's list; settings.json and the pet folder only reload settings, which
 * is far cheaper than rebuilding the day. Writes this process made itself are
 * ignored.
 */
export function watchData(
  getDate: () => string,
  onChange: (file: TodayFile) => void,
  onSettings: () => void = () => {}
): FSWatcher {
  const root = dataDir();
  let timer: NodeJS.Timeout | null = null;
  let pendingRebuild = false;
  let settingsTimer: NodeJS.Timeout | null = null;

  const flush = () => {
    timer = null;
    const date = getDate();
    const file = pendingRebuild ? generateToday(date) : readToday(date);
    pendingRebuild = false;
    if (file) onChange(file);
  };

  const schedule = (rebuild: boolean) => {
    pendingRebuild = pendingRebuild || rebuild;
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, 180);
  };

  const scheduleSettings = () => {
    if (settingsTimer) clearTimeout(settingsTimer);
    settingsTimer = setTimeout(() => {
      settingsTimer = null;
      onSettings();
    }, 180);
  };

  const handle = (file: string) => {
    const full = path.resolve(file);
    if (wasSelfWrite(full)) return;
    if (full.endsWith('.tmp')) return;
    const rel0 = path.relative(root, full);
    if (full === path.resolve(settingsPath()) || rel0.startsWith('pet' + path.sep)) {
      scheduleSettings();
      return;
    }
    if (full === path.resolve(todayPath(getDate()))) {
      schedule(false);
      return;
    }
    const rel = path.relative(root, full);
    if (rel.startsWith('today' + path.sep)) return; // another day's file
    schedule(true);
  };

  const watcher = chokidar.watch(root, {
    ignoreInitial: true,
    // Native filesystem events only: polling would wake the CPU constantly.
    usePolling: false,
    awaitWriteFinish: { stabilityThreshold: 250, pollInterval: 50 },
    ignored: /(^|[\/\\])\../
  });

  watcher.on('add', handle).on('change', handle).on('unlink', handle);
  watcher.on('error', (err) => console.error('[watcher]', err));
  return watcher;
}
