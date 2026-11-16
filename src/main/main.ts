import { app, BrowserWindow, globalShortcut, ipcMain, Menu, Tray, shell, nativeImage } from 'electron';
import path from 'path';
import type { FSWatcher } from 'chokidar';
import type { TodayFile, TodayItem, WindowState } from '../shared/types';
import { dataDir, ensureDirs, seedFrom } from './paths';
import { setOverrideLink, writeToday } from './store';
import { readGpsTasks, safeLink, setGpsTaskDone } from './gps';
import { generateToday, loadToday } from './today';
import { toDateKey, toMonthKey } from './dates';
import { watchData } from './watcher';
import { clampHeight, defaultBounds, isOnScreen, loadState, maxHeightFor, saveState } from './windowState';

const isDev = process.env.GPS_WIDGET_DEV === '1';
/** Login launches pass --hidden: start in the tray, show nothing. */
const startHidden = process.argv.includes('--hidden');
const TOGGLE_SHORTCUT = 'Control+Alt+T';
/** The card is a fixed-width design; only its height follows the content. */
const CARD_WIDTH = 360;

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let watcher: FSWatcher | null = null;
let currentDate = toDateKey();
let state: WindowState = { width: CARD_WIDTH, height: 420, moved: false };
let saveTimer: NodeJS.Timeout | null = null;

function createWindow(): BrowserWindow {
  const canRestore =
    state.moved &&
    state.x !== undefined &&
    state.y !== undefined &&
    isOnScreen(state.x, state.y, state.width);
  const bounds = canRestore
    ? { x: state.x, y: state.y, width: CARD_WIDTH, height: state.height }
    : defaultBounds(CARD_WIDTH, state.height);

  const window = new BrowserWindow({
    ...bounds,
    width: CARD_WIDTH,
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
  if (!win) win = createWindow();
  win.show();
  win.focus();
}

function hideWindow(): void {
  win?.hide();
}

function toggleWindow(): void {
  if (win && win.isVisible()) hideWindow();
  else showWindow();
}

function push(file: TodayFile): TodayFile {
  win?.webContents.send('today:changed', file);
  return file;
}

function createTray(): void {
  const icon = nativeImage.createFromPath(path.join(__dirname, '..', '..', 'assets', 'tray.png'));
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
  tray.setToolTip('Things to do Today (Ctrl+Alt+T)');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Show Today (Ctrl+Alt+T)', click: () => showWindow() },
      { label: 'Hide', click: () => hideWindow() },
      {
        label: 'Keep on top of other windows',
        type: 'checkbox',
        checked: Boolean(state.alwaysOnTop),
        click: (item) => setAlwaysOnTop(item.checked)
      },
      { type: 'separator' },
      { label: 'Rebuild from GPS file', click: () => push(generateToday(toDateKey())) },
      { label: 'Open data folder', click: () => void shell.openPath(dataDir()) },
      { type: 'separator' },
      { label: 'Quit', click: () => app.exit(0) }
    ])
  );
  tray.on('click', () => toggleWindow());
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
function syncGpsTask(item: TodayItem | undefined, done: boolean): void {
  if (!item || item.source !== 'gps' || !item.sourceId) return;
  const task = readGpsTasks(monthsAround(currentDate)).find((t) => t.id === item.sourceId);
  if (task) setGpsTaskDone(task, done);
}

function registerIpc(): void {
  ipcMain.handle('today:get', () => loadToday(currentDate));
  ipcMain.handle('today:regenerate', () => generateToday(currentDate));
  ipcMain.handle('app:dataDir', () => dataDir());

  // The card caps itself at this height and scrolls inside past it.
  ipcMain.handle('window:maxHeight', () => {
    const bounds = win?.getBounds() ?? defaultBounds(CARD_WIDTH, 400);
    return maxHeightFor(bounds);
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

  ipcMain.handle('today:add', (_e, text: string) => {
    const clean = String(text ?? '').trim();
    if (!clean) return loadToday(currentDate);
    const item: TodayItem = {
      id: `manual:${Date.now().toString(36)}`,
      text: clean,
      done: false,
      source: 'manual',
      due: currentDate
    };
    return mutate((items) => [...items, item]);
  });

  ipcMain.handle('today:edit', (_e, id: string, text: string) => {
    const clean = String(text ?? '').trim();
    if (!clean) return loadToday(currentDate);
    return mutate((items) => items.map((i) => (i.id === id ? { ...i, text: clean } : i)));
  });

  ipcMain.handle('today:delete', (_e, id: string) =>
    mutate((items) => items.filter((i) => i.id !== id))
  );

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
    const next = clampHeight(height, bounds);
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

function setLoginItem(): void {
  if (process.platform !== 'win32') return;
  app.setLoginItemSettings(
    app.isPackaged
      ? { openAtLogin: true, args: ['--hidden'] }
      : { openAtLogin: true, path: process.execPath, args: [app.getAppPath(), '--hidden'] }
  );
}

if (!app.requestSingleInstanceLock()) {
  app.exit(0);
} else {
  app.on('second-instance', () => showWindow());

  void app.whenReady().then(() => {
    ensureDirs();
    seedFrom(path.join(app.getAppPath(), 'data'));
    state = loadState();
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
    watcher = watchData(() => currentDate, push);
    if (!globalShortcut.register(TOGGLE_SHORTCUT, toggleWindow)) {
      console.error(`[shortcut] ${TOGGLE_SHORTCUT} is taken by another app; use the tray icon`);
    }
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
