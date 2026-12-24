import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  powerMonitor,
  Tray,
  shell,
  nativeImage
} from 'electron';
import fs from 'fs';
import path from 'path';
import type { FSWatcher } from 'chokidar';
import type {
  ModelStatus,
  SettingsPayload,
  ShortcutStatus,
  StartupStatus,
  SystemStatus,
  TodayFile,
  TodayItem,
  UpdateStatus,
  WindowState
} from '../shared/types';
import {
  dataDir,
  ensureDirs,
  mobilePath,
  petDir,
  seedFrom,
  seedMonthFile,
  settingsPath
} from './paths';
import {
  DEFAULT_SETTINGS,
  PET_EXTENSIONS,
  clearPetImage,
  loadSettings,
  saveSettings,
  setPetImage
} from './settings';
import { setOverrideLink, writeToday } from './store';
import {
  appendGpsTask,
  removeGpsTask,
  safeLink,
  updateGpsTask
} from './gps';
import { generateToday, loadToday } from './today';
import { gpsTaskFor, monthsAround, mutate, toggleItem } from './actions';
import {
  broadcastToday,
  resetMobileToken,
  serverStatus,
  startServer,
  stopServer,
  type ServerStatus
} from './server';
import { engineProblem, transcribe, unload as unloadEngine } from './engine';
import { cancelDownload, downloadModel, modelStatus, removeModel } from './model';
import {
  checkForUpdate,
  downloadUpdate,
  installUpdate,
  startUpdates,
  stopUpdates,
  updateStatus
} from './updater';

import { addNote, discardNote, listNotes, resplit } from './voice';
import { refreshReminders, startReminders, stopReminders } from './reminders';
import { toDateKey, toMonthKey } from './dates';
import { watchData } from './watcher';
import { clampHeight, defaultBounds, isOnScreen, loadState, maxHeightFor, saveState } from './windowState';

const isDev = process.env.GPS_WIDGET_DEV === '1';
/** Login launches pass --hidden: start in the tray, show nothing. */
const startHidden = process.argv.includes('--hidden');

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let watcher: FSWatcher | null = null;
let currentDate = toDateKey();
/** Everything the user can change in data/settings.json, live-reloaded. */
let config: SettingsPayload = { settings: DEFAULT_SETTINGS, petImages: {}, warnings: [] };
/** The hotkey actually registered with Windows, so we can release the old one. */
let shortcut = DEFAULT_SETTINGS.toggleShortcut;
let state: WindowState = { width: DEFAULT_SETTINGS.cardWidth, height: 420, moved: false };
let saveTimer: NodeJS.Timeout | null = null;
/** The last thing phone access did, shown in the Settings panel. */
let mobile: ServerStatus = { running: false, port: null, url: null, error: null };
/** What the server was started with, so applySettings only restarts on a change. */
let mobileStarted: { enabled: boolean; port: number } | null = null;
/** Whether Windows actually gave us the hotkey, and what launches at login. */
let shortcutStatus: ShortcutStatus = {
  accelerator: DEFAULT_SETTINGS.toggleShortcut,
  ok: true,
  error: null
};
let startupStatus: StartupStatus = {
  enabled: false,
  path: process.execPath,
  ok: true,
  fromCheckout: true,
  stale: false
};

/** The card is a fixed-width design; only its height follows the content. */
const cardWidth = () => config.settings.cardWidth;

function createWindow(): BrowserWindow {
  const canRestore =
    state.moved &&
    state.x !== undefined &&
    state.y !== undefined &&
    isOnScreen(state.x, state.y, state.width);
  const bounds = canRestore
    ? { x: state.x, y: state.y, width: cardWidth(), height: state.height }
    : defaultBounds(cardWidth(), state.height);

  const window = new BrowserWindow({
    ...bounds,
    width: cardWidth(),
    show: false,
    frame: false,
    // The card draws its own rounded black border, so the window itself is
    // transparent and casts no native shadow.
    transparent: true,
    backgroundColor: '#00000000',
    roundedCorners: false,
    hasShadow: false,
    resizable: false,
    minHeight: 120,
    maximizable: false,
    fullscreenable: false,
    // Not on top by default: it waits behind whatever you are working in and
    // comes forward when you ask for it.
    alwaysOnTop: Boolean(state.alwaysOnTop),
    // Shows in the taskbar and Alt+Tab like an ordinary app.
    skipTaskbar: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      devTools: !app.isPackaged
      // backgroundThrottling stays at its default (on): a hidden widget should
      // cost nothing.
    }
  });

  /**
   * The card needs no camera, location or notifications — only the microphone,
   * and only to record a voice note, which is transcribed on this machine and
   * never uploaded. Electron would otherwise grant whatever a page asked for,
   * so the answer is spelled out here: the mic for our own window, no to
   * everything else.
   *
   * Both handlers are set. A request handler alone is not enough, because
   * getUserMedia also consults the check handler, and its default would
   * answer for us.
   */
  const allowed = (contents: Electron.WebContents, permission: string): boolean =>
    permission === 'media' && contents === window.webContents;

  window.webContents.session.setPermissionRequestHandler((contents, permission, callback) => {
    callback(allowed(contents, permission));
  });
  window.webContents.session.setPermissionCheckHandler((contents, permission) =>
    contents ? allowed(contents, permission) : false
  );

  window.on('closed', () => {
    win = null;
  });
  window.on('moved', () => rememberBounds(true));
  window.on('resize', () => rememberBounds(false));
  window.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  if (isDev) {
    void window.loadURL('http://localhost:5173');
  } else {
    void window.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  }
  return window;
}

/** Remember where the user put the window, debounced to avoid disk churn. */
function rememberBounds(moved: boolean): void {
  if (!win || win.isMinimized()) return;
  const bounds = win.getBounds();
  state = {
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    moved: state.moved || moved,
    alwaysOnTop: state.alwaysOnTop
  };
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveState(state);
  }, 400);
}

function showWindow(): void {
  if (!win || win.isDestroyed()) win = createWindow();
  // Waking on a different monitor layout (docked, undocked, projector) can
  // leave the remembered position on a display that is no longer there, so the
  // card would "show" somewhere you cannot see it.
  const bounds = win.getBounds();
  if (!isOnScreen(bounds.x, bounds.y, bounds.width)) {
    win.setBounds(defaultBounds(cardWidth(), bounds.height));
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function hideWindow(): void {
  win?.hide();
}

function toggleWindow(): void {
  // Only hide when the card is the window you are actually looking at. If it is
  // open but buried behind something else, the shortcut brings it forward
  // instead, so a press never leaves you with nothing visible.
  if (win && !win.isDestroyed() && win.isVisible() && win.isFocused()) hideWindow();
  else showWindow();
}

/**
 * One place every change to the day goes out from: the card over IPC, and any
 * phone with the page open over its event stream.
 */
function push(file: TodayFile): TodayFile {
  win?.webContents.send('today:changed', file);
  broadcastToday(file);
  // Ticking a block off should stop its reminder, and a task added by voice
  // should be in tomorrow morning's digest, without waiting for a tick.
  refreshReminders();
  return file;
}

/**
 * Re-read data/settings.json and the pet folder and apply the result live:
 * the hotkey, the card width, always-on-top, launch-at-login and the height
 * cap all take effect without a restart, and the renderer gets the title,
 * colours and pet image.
 */
function applySettings(): void {
  config = loadSettings();

  registerShortcut();
  setLoginItem();

  applyMobile();
  refreshReminders();

  const onTop = config.settings.alwaysOnTop;
  if (onTop !== Boolean(state.alwaysOnTop)) setAlwaysOnTop(onTop);
  rebuildTrayMenu();

  if (win && !win.isDestroyed()) {
    const bounds = win.getBounds();
    const width = cardWidth();
    if (bounds.width !== width) {
      win.setBounds({ ...bounds, width }, false);
      rememberBounds(false);
    }
    win.webContents.send('settings:changed', config);
  }
}

function createTray(): void {
  const icon = nativeImage.createFromPath(path.join(__dirname, '..', '..', 'assets', 'tray.png'));
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
  rebuildTrayMenu();
  tray.on('click', () => toggleWindow());
}

/** Rebuilt whenever the title or the hotkey changes, so the menu never lies. */
function rebuildTrayMenu(): void {
  if (!tray) return;
  const { title, toggleShortcut } = config.settings;
  // Only name the hotkey where it actually answers: a menu that promises
  // Ctrl+Alt+T while another app holds it sends you looking for a fault in the
  // wrong place.
  const key = shortcutStatus.ok ? ` (${toggleShortcut})` : '';
  tray.setToolTip(`${title}${key}`);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: `Show ${title}${key}`, click: () => showWindow() },
      ...(shortcutStatus.ok
        ? []
        : [{ label: `${shortcutStatus.error} — click the icon instead`, enabled: false }]),
      { label: 'Hide', click: () => hideWindow() },
      {
        label: 'Settings…',
        click: () => {
          showWindow();
          win?.webContents.send('settings:open');
        }
      },
      {
        label: 'Keep on top of other windows',
        type: 'checkbox',
        checked: Boolean(state.alwaysOnTop),
        click: (item) => setAlwaysOnTop(item.checked)
      },
      { type: 'separator' },
      { label: 'Rebuild from GPS file', click: () => push(generateToday(toDateKey())) },
      { label: 'Open data folder', click: () => void shell.openPath(dataDir()) },
      { label: 'Open settings file', click: () => void shell.openPath(settingsPath()) },
      { label: 'Open pet folder', click: () => void shell.openPath(petDir()) },
      {
        label: mobile.running ? 'Copy phone link' : 'Phone access is off',
        enabled: mobile.running && Boolean(mobile.url),
        click: () => {
          if (mobile.url) clipboard.writeText(mobile.url);
        }
      },
      { type: 'separator' },
      { label: 'Quit', click: () => app.exit(0) }
    ])
  );
}

/**
 * Start, stop or move phone access to match settings.json. Nothing listens
 * until mobile.enabled is on, and turning it off closes the socket at once.
 */
function applyMobile(): void {
  const { enabled, port } = config.settings.mobile;
  if (mobileStarted && mobileStarted.enabled === enabled && mobileStarted.port === port) return;
  mobileStarted = { enabled, port };

  if (!enabled) {
    stopServer();
    mobile = { running: false, port: null, url: null, error: null };
    sendMobile();
    return;
  }

  mobile = startServer({
    port,
    staticDir: path.join(__dirname, '..', 'mobile'),
    getDate: () => currentDate,
    getConfig: () => config,
    // A tick from a phone goes back out to the card and to every other phone.
    onChanged: (file) => push(file),
    // Something dictated on a phone is split here, so the review happens on
    // the card where the plan files are.
    onVoice: (text) => {
      const note = addNote(text, 'phone', config.settings, currentDate);
      sendVoice();
      return note;
    },
    onStatus: (status) => {
      mobile = status;
      sendMobile();
      rebuildTrayMenu();
    }
  });
  sendMobile();
}

/**
 * Tell the card about the two things that work outside the window — the hotkey
 * and launch-at-login — and so fail where nobody can see it.
 */
const systemStatus = (): SystemStatus => ({ shortcut: shortcutStatus, startup: startupStatus });

function sendSystem(): void {
  if (win && !win.isDestroyed()) win.webContents.send('system:changed', systemStatus());
}

/** Keep the Settings panel's Phone access row in step with the real server. */
function sendMobile(): void {
  if (win && !win.isDestroyed()) win.webContents.send('mobile:changed', mobile);
}

/**
 * Tell the card that the voice notes have changed: one arrived from the phone,
 * or one finished transcribing. The card shows a badge and, when you open it,
 * the review screen.
 */
function sendVoice(): void {
  if (win && !win.isDestroyed()) win.webContents.send('voice:changed', listNotes());
}

/** Progress while the speech model is being fetched, for the Settings panel. */
function sendModel(status: ModelStatus): void {
  if (win && !win.isDestroyed()) win.webContents.send('model:changed', status);
}

/** Whether there is a newer version, and how its download is going. */
function sendUpdate(status: UpdateStatus): void {
  if (win && !win.isDestroyed()) win.webContents.send('update:changed', status);
}

/** Remembered across restarts, so the choice sticks. */
function setAlwaysOnTop(on: boolean): void {
  state = { ...state, alwaysOnTop: on };
  saveState(state);
  win?.setAlwaysOnTop(on, on ? 'floating' : 'normal');
}

function registerIpc(): void {
  ipcMain.handle('today:get', () => loadToday(currentDate));
  ipcMain.handle('today:regenerate', () => generateToday(currentDate));
  ipcMain.handle('app:dataDir', () => dataDir());
  ipcMain.handle('settings:get', () => config);
  ipcMain.handle('mobile:status', () => mobile);
  ipcMain.handle('system:status', () => systemStatus());
  /** Ask Windows for the hotkey again, e.g. once the app holding it is closed. */
  ipcMain.handle('system:retryShortcut', () => {
    registerShortcut();
    return systemStatus();
  });
  ipcMain.handle('mobile:copyLink', () => {
    if (!mobile.url) return false;
    clipboard.writeText(mobile.url);
    return true;
  });
  /** Hand out a new token, which locks out every phone until the link is reopened. */
  ipcMain.handle('mobile:resetToken', () => {
    resetMobileToken();
    mobile = serverStatus();
    return mobile;
  });
  ipcMain.handle('mobile:openTokenFile', () => void shell.openPath(mobilePath()));

  /**
   * Voice notes. Windows' own voice typing puts the words in the box, so what
   * arrives here is text; it is split into candidate tasks and kept until it
   * has been reviewed. Nothing reaches the plan until the review screen calls
   * today:add, the same way the Add Task panel does.
   */
  ipcMain.handle('voice:list', () => listNotes());

  /** Whether the card can offer a record button, and if not, why not. */
  ipcMain.handle('voice:engine', () => ({ problem: engineProblem() }));

  /**
   * The speech model, which is fetched on demand rather than bundled.
   *
   * `model:download` answers only when the whole thing is finished, which is
   * several minutes; the panel follows it through 'model:changed' instead of
   * waiting on this, and the final status is returned for the caller that does.
   */
  ipcMain.handle('model:status', () => modelStatus());
  ipcMain.handle('model:download', async () => {
    const status = await downloadModel(sendModel);
    // The record button is gated on engineProblem(), which has just changed.
    sendVoice();
    return status;
  });
  ipcMain.handle('model:cancel', () => {
    cancelDownload();
    return modelStatus();
  });
  ipcMain.handle('model:remove', () => {
    // Windows will not delete a file that is mapped into a live process, and
    // the engine keeps the model loaded for a few minutes after the last note.
    unloadEngine();
    const status = removeModel();
    sendVoice();
    return status;
  });

  /** Updates: checked automatically, downloaded and installed only on request. */
  ipcMain.handle('update:status', () => updateStatus());
  ipcMain.handle('update:check', () => checkForUpdate());
  ipcMain.handle('update:download', () => downloadUpdate());
  ipcMain.handle('update:install', () => {
    installUpdate();
    return updateStatus();
  });

  /**
   * Recorded audio in, words out.
   *
   * The samples arrive as mono 16 kHz floats, already resampled in the page.
   * This only transcribes: the words go back into the same box Win+H types
   * into, so a mishearing can be corrected before anything is split. There is
   * then one route into the plan file whatever the words came from, and the
   * review screen stays the only thing that writes.
   */
  ipcMain.handle('voice:transcribe', async (_e, samples: Float32Array) => {
    try {
      const text = await transcribe(samples);
      return text
        ? { text, error: null }
        : { text: '', error: 'Nothing was said in that recording' };
    } catch (err) {
      const error = err instanceof Error ? err.message : 'That recording could not be transcribed';
      return { text: '', error };
    }
  });

  ipcMain.handle('voice:add', (_e, text: string) => {
    try {
      const note = addNote(String(text ?? ''), 'card', config.settings, currentDate);
      sendVoice();
      return { note, error: null };
    } catch (err) {
      const error = err instanceof Error ? err.message : 'That note could not be saved';
      return { note: null, error };
    }
  });

  ipcMain.handle('voice:discard', (_e, id: string) => {
    discardNote(String(id));
    const notes = listNotes();
    sendVoice();
    return notes;
  });

  /**
   * The Settings panel writes the same data/settings.json you would edit by
   * hand, then everything is re-applied from the file, so the panel and the
   * file can never drift apart.
   */
  ipcMain.handle('settings:set', (_e, patch: Record<string, unknown>) => {
    saveSettings(patch && typeof patch === 'object' ? patch : {});
    applySettings();
    return config;
  });

  ipcMain.handle('pet:choose', async () => {
    const owner = win && !win.isDestroyed() ? win : undefined;
    const result = owner
      ? await dialog.showOpenDialog(owner, {
          title: 'Choose a picture for the pet',
          properties: ['openFile'],
          filters: [{ name: 'Pictures', extensions: PET_EXTENSIONS }]
        })
      : await dialog.showOpenDialog({ properties: ['openFile'] });
    const file = result.filePaths[0];
    if (result.canceled || !file) return { config, error: null };
    const error = setPetImage(file);
    applySettings();
    return { config, error };
  });

  /** The same copy, for a picture dragged onto the card. */
  ipcMain.handle('pet:set', (_e, file: string) => {
    const error = typeof file === 'string' && file ? setPetImage(file) : 'No file there';
    applySettings();
    return { config, error };
  });

  ipcMain.handle('pet:clear', () => {
    clearPetImage();
    applySettings();
    return { config, error: null };
  });

  // The card caps itself at this height and scrolls inside past it.
  ipcMain.handle('window:maxHeight', () => {
    const bounds = win?.getBounds() ?? defaultBounds(cardWidth(), 400);
    return maxHeightFor(bounds, config.settings.maxHeightPercent);
  });

  ipcMain.handle('today:toggle', (_e, id: string, done: boolean) => toggleItem(currentDate, id, done));

  /**
   * No date: a task for today only, kept in the day file. A date: a real line
   * in the plan file, so it is still there tomorrow and on the day it is due.
   */
  ipcMain.handle('today:add', (_e, text: string, due?: string, priority?: string) => {
    const clean = String(text ?? '').trim();
    if (!clean) return { file: loadToday(currentDate), id: null };

    if (due && /^\d{4}-\d{2}-\d{2}$/.test(due)) {
      const id = appendGpsTask(
        { text: clean, due, priority: priority || undefined, track: 'added' },
        monthsAround(currentDate)
      );
      // Regenerate rather than patch: the new task may belong to today, to
      // Up next, or to a day that has not arrived yet.
      return { file: generateToday(currentDate), id: id ? `gps:${id}` : null };
    }

    const item: TodayItem = {
      id: `manual:${Date.now().toString(36)}`,
      text: clean,
      done: false,
      source: 'manual',
      due: currentDate
    };
    return { file: mutate(currentDate, (items) => [...items, item]), id: item.id };
  });

  /**
   * A plan task's text lives in the plan file — `generateToday` re-reads it
   * every time — so a rename has to go there, or it comes back on the next
   * rebuild.
   */
  ipcMain.handle('today:edit', (_e, id: string, text: string, due?: string, priority?: string) => {
    const clean = String(text ?? '').trim();
    if (!clean) return loadToday(currentDate);
    const task = gpsTaskFor(currentDate, loadToday(currentDate).items.find((i) => i.id === id));
    if (task) {
      updateGpsTask(task, {
        text: clean,
        due: due && /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : undefined,
        priority: priority === undefined ? undefined : priority || null
      });
      return generateToday(currentDate);
    }
    return mutate(currentDate, (items) => items.map((i) => (i.id === id ? { ...i, text: clean } : i)));
  });

  /** Likewise a delete: take the line out of the plan, not just out of today. */
  ipcMain.handle('today:delete', (_e, id: string) => {
    const task = gpsTaskFor(currentDate, loadToday(currentDate).items.find((i) => i.id === id));
    if (task) {
      removeGpsTask(task);
      return generateToday(currentDate);
    }
    return mutate(currentDate, (items) => items.filter((i) => i.id !== id));
  });

  // Only https ever reaches the browser, whatever the file or the panel said.
  ipcMain.handle('link:open', (_e, url: string) => {
    const safe = safeLink(url);
    if (safe) void shell.openExternal(safe);
    return Boolean(safe);
  });

  /**
   * Links pasted in the widget are kept in overrides.json, keyed by item id,
   * so regenerating or rewriting the GPS file never erases them.
   */
  ipcMain.handle('today:setLink', (_e, id: string, url: string | null) => {
    const safe = url ? safeLink(url) : null;
    if (url && !safe) return loadToday(currentDate);
    setOverrideLink(id, safe ?? null);
    const file = loadToday(currentDate);
    const apply = (items: TodayItem[]) =>
      items.map((item) => (item.id === id ? { ...item, link: safe ?? undefined } : item));
    const next: TodayFile = { ...file, items: apply(file.items), upNext: apply(file.upNext) };
    writeToday(next);
    return next;
  });

  ipcMain.on('window:hide', () => hideWindow());

  // The renderer measures its content when the list changes; nothing polls.
  ipcMain.on('window:contentHeight', (_e, height: number) => {
    if (!win || !Number.isFinite(height)) return;
    const bounds = win.getBounds();
    const next = clampHeight(height, bounds, config.settings.maxHeightPercent);
    if (Math.abs(bounds.height - next) < 2) return;
    win.setBounds({ ...bounds, height: next }, false);
  });
}

/** Roll over to the new day's file shortly after local midnight. */
function scheduleMidnight(): void {
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 20);
  setTimeout(() => {
    currentDate = toDateKey();
    push(generateToday(currentDate));
    // A note dictated last night still says "tomorrow", and tomorrow has just
    // become today. Its tasks are worked out again against the new date, so
    // the review does not offer yesterday's answer.
    for (const note of listNotes()) resplit(note.id, currentDate);
    sendVoice();
    scheduleMidnight();
  }, Math.max(1000, next.getTime() - now.getTime()));
}

/**
 * Windows hands a hotkey registration to one process, and it does not always
 * survive sleep, hibernation, the lock screen or fast user switching: the
 * window manager comes back without it and Ctrl+Alt+T silently does nothing
 * until the widget is restarted. Registering again is cheap, so the widget
 * re-claims the shortcut every time the machine wakes or unlocks.
 */
function registerShortcut(): void {
  const wanted = config.settings.toggleShortcut;
  // Release the previous accelerator first: settings.json may have changed it
  // while the widget was running, and the old one must stop answering.
  if (shortcut !== wanted && globalShortcut.isRegistered(shortcut)) {
    globalShortcut.unregister(shortcut);
  }
  if (globalShortcut.isRegistered(wanted)) globalShortcut.unregister(wanted);
  shortcut = wanted;

  let error: string | null = null;
  try {
    if (!globalShortcut.register(wanted, toggleWindow)) {
      error = `Another app is already using ${wanted}`;
    }
  } catch {
    // Electron throws on an accelerator it cannot parse at all.
    error = `${wanted} is not a hotkey Windows understands`;
  }

  // Said out loud rather than logged to a console nobody sees: a hotkey that
  // quietly stopped working is the whole reason this exists.
  if (error) console.error(`[shortcut] ${error}; use the tray icon`);
  shortcutStatus = { accelerator: wanted, ok: !error, error };
  sendSystem();
}

/**
 * Where launch-at-login should point.
 *
 * Run from the checkout, Electron's default target is the dev binary at
 * node_modules\electron\dist\electron.exe — which `npm install` replaces and
 * deleting node_modules removes, silently breaking startup, and the hotkey
 * with it, until the widget is next launched by hand. A built copy under
 * release\ is a far steadier target, so it is preferred when there is one.
 *
 * Installing the app properly is steadier still; then it is packaged and this
 * does not come up.
 */
function loginTarget(): { path?: string; args: string[] } {
  if (app.isPackaged) return { args: ['--hidden'] };

  const unpacked = path.join(app.getAppPath(), 'release', 'win-unpacked');
  try {
    const exe = fs
      .readdirSync(unpacked)
      .find((name) => name.toLowerCase().endsWith('.exe') && name.toLowerCase() !== 'elevate.exe');
    if (exe) return { path: path.join(unpacked, exe), args: ['--hidden'] };
  } catch {
    // No build yet: fall through to the dev binary.
  }
  return { path: process.execPath, args: [app.getAppPath(), '--hidden'] };
}

/**
 * Whether the built copy at `file` was made before the code now in the
 * checkout.
 *
 * Pointing launch-at-login at release\ buys a path that survives npm install,
 * but it costs freshness: the build is only as new as the last `npm run dist`.
 * A reboot would then start an older widget, and silently — exactly the kind of
 * failure this whole change exists to stop. So it is measured and said.
 */
function isStaleBuild(file: string): boolean {
  if (app.isPackaged) return false;
  const asar = path.join(path.dirname(file), 'resources', 'app.asar');
  try {
    const built = fs.statSync(fs.existsSync(asar) ? asar : file).mtimeMs;
    return fs.statSync(path.join(app.getAppPath(), 'dist', 'main', 'main.js')).mtimeMs > built;
  } catch {
    // No build or no dist to compare against: nothing to warn about.
    return false;
  }
}

/**
 * Opt-in, and honoured both ways: turning it off removes the entry.
 *
 * This runs on every start and on every settings change, so a login entry left
 * pointing at something that no longer exists is rewritten the next time the
 * widget runs at all — it repairs itself rather than staying broken.
 */
function setLoginItem(): void {
  if (process.platform !== 'win32') return;
  const openAtLogin = config.settings.launchAtLogin;
  const target = loginTarget();
  app.setLoginItemSettings({ openAtLogin, ...target });

  const file = target.path ?? process.execPath;
  startupStatus = {
    enabled: openAtLogin,
    path: file,
    ok: fs.existsSync(file),
    fromCheckout: !app.isPackaged,
    stale: isStaleBuild(file)
  };
  sendSystem();
}

if (!app.requestSingleInstanceLock()) {
  app.exit(0);
} else {
  app.on('second-instance', () => showWindow());

  void app.whenReady().then(() => {
    // Windows reads the toast's sender from this. Without it a reminder is
    // attributed to "electron.app.Electron", and on some machines is not
    // shown at all. It must match the appId electron-builder packages with.
    if (process.platform === 'win32') app.setAppUserModelId('com.gpswidget.app');
    ensureDirs();
    const seedRoot = path.join(app.getAppPath(), 'seed');
    seedFrom(seedRoot);
    // A first run with no plan for this month starts from the template.
    seedMonthFile(seedRoot, toMonthKey(), currentDate);
    config = loadSettings();
    state = loadState();
    if (config.settings.alwaysOnTop) state = { ...state, alwaysOnTop: true };
    // Always rebuild at startup: the GPS file may have changed while the
    // widget was not running, and generation keeps checkbox state and
    // hand-added tasks.
    generateToday(currentDate);
    registerIpc();
    win = createWindow();
    if (!startHidden) win.once('ready-to-show', () => win?.show());
    createTray();
    // Only opens a socket if settings.json asked for phone access.
    applyMobile();

    setLoginItem();
    startReminders({
      settings: () => config.settings.reminders,
      today: () => loadToday(currentDate),
      onClick: () => showWindow()
    });
    scheduleMidnight();
    startUpdates(sendUpdate);
    watcher = watchData(() => currentDate, push, applySettings);
    registerShortcut();
    powerMonitor.on('resume', registerShortcut);
    powerMonitor.on('unlock-screen', registerShortcut);
  });

  // The widget lives in the tray; closing the window must not quit it.
  app.on('window-all-closed', () => {});
  app.on('before-quit', () => {
    stopReminders();
    stopUpdates();
    // A half-finished model would otherwise leave a .part file behind.
    cancelDownload();
    if (saveTimer) clearTimeout(saveTimer);
    saveState(state);
    globalShortcut.unregisterAll();
    stopServer();
    void watcher?.close();
  });
}
