/**
 * Updates.
 *
 * A widget that launches with Windows and then sits in the tray is exactly the
 * kind of program nobody thinks to go and re-download. Without this, whoever
 * installs a version runs that version forever — which matters more here than
 * in most small apps, because phone access puts an HTTP server on the user's
 * network, and a fix to src/main/server.ts has to be able to reach people.
 *
 * Deliberately quiet about it:
 *
 *   - Nothing downloads on its own. 70 MB arriving unannounced on a metered
 *     connection is rude, so the check is automatic and the download is not.
 *   - Nothing restarts on its own. The card is somewhere the user has put a
 *     plan; it closes when they say so.
 *   - A failed check is not an error anyone needs to see. Offline is the
 *     normal state of a laptop, so it is logged and shown in the panel, and
 *     never put in front of anyone as a dialog.
 */
import { app } from 'electron';
import type { UpdateStatus } from '../shared/types';

/** Re-check this often while the app stays running — it often runs for weeks. */
const EVERY_MS = 6 * 60 * 60 * 1000;
/**
 * Wait before the first check, so a login launch gets out of the way first.
 * Startup is already competing with everything else Windows is doing.
 */
const FIRST_MS = 30_000;

let status: UpdateStatus = {
  state: 'unsupported',
  version: null,
  current: app.getVersion(),
  percent: 0,
  checkedAt: null,
  error: null
};

let notify: (status: UpdateStatus) => void = () => {};
let timer: NodeJS.Timeout | null = null;

export const updateStatus = (): UpdateStatus => status;

function set(patch: Partial<UpdateStatus>): void {
  status = { ...status, ...patch };
  notify(status);
}

/**
 * electron-updater, loaded only where it can work.
 *
 * In development there is no app-update.yml beside the binary and the module
 * throws on first use, so the whole feature reports 'unsupported' and the
 * Settings panel says so rather than showing a button that cannot work.
 */
function autoUpdater() {
  // Required lazily so a dev run never loads it at all.
  const { autoUpdater: updater } = require('electron-updater') as typeof import('electron-updater');
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = true;
  // Its own logging is noisy; failures are reported through `status`.
  updater.logger = null;
  return updater;
}

/** Ask whether there is anything newer. Safe to call at any time. */
export async function checkForUpdate(): Promise<UpdateStatus> {
  if (status.state === 'unsupported') return status;
  if (status.state === 'checking' || status.state === 'downloading') return status;
  set({ state: 'checking', error: null });
  try {
    const result = await autoUpdater().checkForUpdates();
    const version = result?.updateInfo?.version ?? null;
    const newer = Boolean(version && version !== app.getVersion());
    set({
      state: newer ? 'available' : 'idle',
      version: newer ? version : null,
      checkedAt: new Date().toISOString(),
      error: null
    });
  } catch (err) {
    // Offline, GitHub down, no release published yet: all ordinary.
    const message = err instanceof Error ? err.message : 'The check could not be made';
    console.error('[updater] check failed:', message);
    set({ state: 'error', checkedAt: new Date().toISOString(), error: message });
  }
  return status;
}

/** Fetch the update the user has just agreed to. */
export async function downloadUpdate(): Promise<UpdateStatus> {
  if (status.state !== 'available' && status.state !== 'error') return status;
  set({ state: 'downloading', percent: 0, error: null });
  try {
    await autoUpdater().downloadUpdate();
    // 'update-downloaded' moves it to 'ready'.
  } catch (err) {
    const message = err instanceof Error ? err.message : 'The update could not be downloaded';
    console.error('[updater] download failed:', message);
    set({ state: 'error', error: message });
  }
  return status;
}

/**
 * Close the widget and run the installer.
 *
 * `isSilent` false on purpose: the installer is not code-signed, so Windows
 * may put SmartScreen in front of it, and a silent install would look to the
 * user like nothing happened at all.
 */
export function installUpdate(): void {
  if (status.state !== 'ready') return;
  setImmediate(() => autoUpdater().quitAndInstall(false, true));
}

/**
 * Start checking, and report every change.
 *
 * Does nothing at all in a development run or an unpacked build: there is no
 * update channel to ask, and pretending otherwise only produces a button that
 * fails when pressed.
 */
export function startUpdates(onChange: (status: UpdateStatus) => void): UpdateStatus {
  notify = onChange;
  if (!app.isPackaged) {
    set({ state: 'unsupported', error: null });
    return status;
  }

  let updater: ReturnType<typeof autoUpdater>;
  try {
    updater = autoUpdater();
  } catch (err) {
    console.error('[updater] unavailable:', err);
    set({ state: 'unsupported' });
    return status;
  }

  updater.on('download-progress', (p: { percent?: number }) => {
    set({ state: 'downloading', percent: Math.round(p.percent ?? 0) });
  });
  updater.on('update-downloaded', (info: { version?: string }) => {
    set({ state: 'ready', version: info.version ?? status.version, percent: 100 });
  });
  updater.on('error', (err: Error) => {
    console.error('[updater]', err);
    set({ state: 'error', error: err.message });
  });

  set({ state: 'idle' });

  const tick = () => void checkForUpdate();
  const first = setTimeout(tick, FIRST_MS);
  first.unref?.();
  timer = setInterval(tick, EVERY_MS);
  // Never hold the app open just to check for updates.
  timer.unref?.();
  return status;
}

export function stopUpdates(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
