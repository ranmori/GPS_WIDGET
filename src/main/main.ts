import { app, BrowserWindow, ipcMain, Menu, Tray, shell, nativeImage } from 'electron';
import path from 'path';
import type { TodayFile, TodayItem } from '../shared/types';
import { dataDir, ensureDirs, seedFrom } from './paths';
import { readToday, readWeek, writeToday, writeWeek } from './store';
import { generateToday, loadToday } from './today';
import { toDateKey, toWeekKey } from './dates';
import { watchData } from './watcher';
import type { FSWatcher } from 'chokidar';

const isDev = process.env.GPS_WIDGET_DEV === '1';

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let currentDate = toDateKey();
let watcher: FSWatcher | null = null;

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 380,
    height: 560,
    show: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: true,
    minWidth: 300,
    minHeight: 240,
    alwaysOnTop: true,
    skipTaskbar: true,
    backgroundColor: '#00000000',
    roundedCorners: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  window.setAlwaysOnTop(true, 'floating');
  window.once('ready-to-show', () => window.show());
  window.on('closed', () => {
    win = null;
  });
  // Open any stray link in the real browser rather than inside the widget.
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

function showWindow(): void {
  if (!win) win = createWindow();
  win.show();
  win.focus();
}

function createTray(): void {
  const icon = nativeImage.createFromPath(path.join(__dirname, '..', '..', 'assets', 'tray.png'));
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
  tray.setToolTip('Things to do Today');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Show Today', click: () => showWindow() },
      { label: 'Hide', click: () => win?.hide() },
      { type: 'separator' },
      { label: 'Rebuild today from files', click: () => push(generateToday(toDateKey())) },
      { label: 'Open data folder', click: () => void shell.openPath(dataDir()) },
      { type: 'separator' },
      { label: 'Quit', click: () => app.exit(0) }
    ])
  );
  tray.on('click', () => (win && win.isVisible() ? win.hide() : showWindow()));
}

function push(file: TodayFile): TodayFile {
  win?.webContents.send('today:changed', file);
  return file;
}

/** Apply a change to today's items and save. */
function mutate(fn: (items: TodayItem[]) => TodayItem[]): TodayFile {
  const file = loadToday(currentDate);
  const next: TodayFile = { ...file, items: fn([...file.items]) };
  writeToday(next);
  return next;
}

/** Keep the weekly file honest: a week task checked here is done there too. */
function syncWeekTask(item: TodayItem | undefined, done: boolean): void {
  if (!item || item.source !== 'week' || !item.sourceId) return;
  const weekKey = toWeekKey();
  const week = readWeek(weekKey);
  if (!week) return;
  const task = week.tasks.find((t) => t.id === item.sourceId);
  if (!task || task.done === done) return;
  task.done = done;
  writeWeek(week);
}

function registerIpc(): void {
  ipcMain.handle('today:get', () => loadToday(currentDate));
  ipcMain.handle('today:regenerate', () => generateToday(currentDate));
  ipcMain.handle('app:dataDir', () => dataDir());

  ipcMain.handle('today:toggle', (_e, id: string, done: boolean) => {
    const file = mutate((items) => items.map((i) => (i.id === id ? { ...i, done } : i)));
    syncWeekTask(file.items.find((i) => i.id === id), done);
    return file;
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

  ipcMain.on('window:hide', () => win?.hide());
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
      ? { openAtLogin: true }
      : { openAtLogin: true, path: process.execPath, args: [app.getAppPath()] }
  );
}

if (!app.requestSingleInstanceLock()) {
  app.exit(0);
} else {
  app.on('second-instance', () => showWindow());

  void app.whenReady().then(() => {
    ensureDirs();
    seedFrom(path.join(app.getAppPath(), 'data'));
    if (!readToday(currentDate)) generateToday(currentDate);
    registerIpc();
    win = createWindow();
    createTray();
    setLoginItem();
    scheduleMidnight();
    watcher = watchData(() => currentDate, push);
  });

  // The widget lives in the tray; closing the window must not quit it.
  app.on('window-all-closed', () => {});
  app.on('before-quit', () => void watcher?.close());
}
