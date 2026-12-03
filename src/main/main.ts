import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  powerMonitor,
  Tray,
  shell,
  nativeImage
} from 'electron';
import path from 'path';
import type { FSWatcher } from 'chokidar';
import type { SettingsPayload, TodayFile, TodayItem, WindowState } from '../shared/types';
import { dataDir, ensureDirs, petDir, seedFrom, seedMonthFile, settingsPath } from './paths';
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
  readGpsTasks,
  removeGpsTask,
  safeLink,
  setGpsTaskDone,
  updateGpsTask
} from './gps';
import { generateToday, loadToday } from './today';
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

function push(file: TodayFile): TodayFile {
  win?.webContents.send('today:changed', file);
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
  tray.setToolTip(`${title} (${toggleShortcut})`);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: `Show ${title} (${toggleShortcut})`, click: () => showWindow() },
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
      { type: 'separator' },
      { label: 'Quit', click: () => app.exit(0) }
    ])
  );
}

/** Remembered across restarts, so the choice sticks. */
function setAlwaysOnTop(on: boolean): void {
  state = { ...state, alwaysOnTop: on };
  saveState(state);
  win?.setAlwaysOnTop(on, on ? 'floating' : 'normal');
}

function mutate(fn: (items: TodayItem[]) => TodayItem[]): TodayFile {
  const file = loadToday(currentDate);
  const next: TodayFile = { ...file, items: fn([...file.items]) };
  writeToday(next);
  return next;
}

/** The three months a day's view can reach into. */
function monthsAround(date: string): string[] {
  const [y, m] = date.split('-').map(Number);
  return [
    toMonthKey(new Date(y, m - 2, 1)),
    toMonthKey(new Date(y, m - 1, 1)),
    toMonthKey(new Date(y, m, 1))
  ];
}

/**
 * A GPS task is ticked in the GPS file itself, so it is still done tomorrow;
 * the day file keeps the same state so a restart shows the list unchanged.
 */
/** The plan-file task behind a row, if the row came from the plan at all. */
function gpsTaskFor(item: TodayItem | undefined) {
  if (!item || item.source !== 'gps' || !item.sourceId) return undefined;
  return readGpsTasks(monthsAround(currentDate)).find((t) => t.id === item.sourceId);
}

function syncGpsTask(item: TodayItem | undefined, done: boolean): void {
  const task = gpsTaskFor(item);
  if (task) setGpsTaskDone(task, done);
}

function registerIpc(): void {
  ipcMain.handle('today:get', () => loadToday(currentDate));
  ipcMain.handle('today:regenerate', () => generateToday(currentDate));
  ipcMain.handle('app:dataDir', () => dataDir());
  ipcMain.handle('settings:get', () => config);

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

  ipcMain.handle('today:toggle', (_e, id: string, done: boolean) => {
    syncGpsTask(
      loadToday(currentDate).items.find((i) => i.id === id),
      done
    );
    return mutate((items) =>
      items.map((i) => (i.id === id ? { ...i, done, overdue: done ? false : i.overdue } : i))
    );
  });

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
    return { file: mutate((items) => [...items, item]), id: item.id };
  });

  /**
   * A plan task's text lives in the plan file — `generateToday` re-reads it
   * every time — so a rename has to go there, or it comes back on the next
   * rebuild.
   */
  ipcMain.handle('today:edit', (_e, id: string, text: string, due?: string, priority?: string) => {
    const clean = String(text ?? '').trim();
    if (!clean) return loadToday(currentDate);
    const task = gpsTaskFor(loadToday(currentDate).items.find((i) => i.id === id));
    if (task) {
      updateGpsTask(task, {
        text: clean,
        due: due && /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : undefined,
        priority: priority === undefined ? undefined : priority || null
      });
      return generateToday(currentDate);
    }
    return mutate((items) => items.map((i) => (i.id === id ? { ...i, text: clean } : i)));
  });

  /** Likewise a delete: take the line out of the plan, not just out of today. */
  ipcMain.handle('today:delete', (_e, id: string) => {
    const task = gpsTaskFor(loadToday(currentDate).items.find((i) => i.id === id));
    if (task) {
      removeGpsTask(task);
      return generateToday(currentDate);
    }
    return mutate((items) => items.filter((i) => i.id !== id));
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
  try {
    if (!globalShortcut.register(wanted, toggleWindow)) {
      console.error(`[shortcut] ${wanted} is taken by another app; use the tray icon`);
    }
  } catch (err) {
    // Electron throws on an accelerator it cannot parse at all.
    console.error(`[shortcut] ${wanted} is not a valid hotkey; use the tray icon`, err);
  }
}

/** Opt-in, and honoured both ways: turning it off removes the entry. */
function setLoginItem(): void {
  if (process.platform !== 'win32') return;
  const openAtLogin = config.settings.launchAtLogin;
  app.setLoginItemSettings(
    app.isPackaged
      ? { openAtLogin, args: ['--hidden'] }
      : { openAtLogin, path: process.execPath, args: [app.getAppPath(), '--hidden'] }
  );
}

if (!app.requestSingleInstanceLock()) {
  app.exit(0);
} else {
  app.on('second-instance', () => showWindow());

  void app.whenReady().then(() => {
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
    setLoginItem();
    scheduleMidnight();
    watcher = watchData(() => currentDate, push, applySettings);
    registerShortcut();
    powerMonitor.on('resume', registerShortcut);
    powerMonitor.on('unlock-screen', registerShortcut);
  });

  // The widget lives in the tray; closing the window must not quit it.
  app.on('window-all-closed', () => {});
  app.on('before-quit', () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveState(state);
    globalShortcut.unregisterAll();
    void watcher?.close();
  });
}
