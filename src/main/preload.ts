import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { SettingsPayload, TodayFile } from '../shared/types';

/** What `today:add` answers: the new day file, and the id it gave the task. */
export interface AddResult {
  file: TodayFile;
  id: string | null;
}

/** What a pet-picture call answers: the new settings, or why it was refused. */
export interface PetResult {
  config: SettingsPayload;
  error: string | null;
}

const api = {
  getToday: (): Promise<TodayFile> => ipcRenderer.invoke('today:get'),
  regenerate: (): Promise<TodayFile> => ipcRenderer.invoke('today:regenerate'),
  toggle: (id: string, done: boolean): Promise<TodayFile> =>
    ipcRenderer.invoke('today:toggle', id, done),
  /** A due date writes the task into the plan file; without one it is for today only. */
  addTask: (text: string, due?: string, priority?: string): Promise<AddResult> =>
    ipcRenderer.invoke('today:add', text, due, priority),
  /** For a task from the plan, the date and priority are saved there too. */
  editTask: (id: string, text: string, due?: string, priority?: string): Promise<TodayFile> =>
    ipcRenderer.invoke('today:edit', id, text, due, priority),
  deleteTask: (id: string): Promise<TodayFile> => ipcRenderer.invoke('today:delete', id),
  hideWindow: (): void => ipcRenderer.send('window:hide'),
  openLink: (url: string): Promise<boolean> => ipcRenderer.invoke('link:open', url),
  setLink: (id: string, url: string | null): Promise<TodayFile> =>
    ipcRenderer.invoke('today:setLink', id, url),
  setContentHeight: (height: number): void => ipcRenderer.send('window:contentHeight', height),
  maxHeight: (): Promise<number> => ipcRenderer.invoke('window:maxHeight'),
  dataDir: (): Promise<string> => ipcRenderer.invoke('app:dataDir'),
  /** settings.json, the pet images, and anything in the file that did not parse. */
  getSettings: (): Promise<SettingsPayload> => ipcRenderer.invoke('settings:get'),
  /** Save a change from the Settings panel into data/settings.json. */
  setSettings: (patch: Record<string, unknown>): Promise<SettingsPayload> =>
    ipcRenderer.invoke('settings:set', patch),
  choosePet: (): Promise<PetResult> => ipcRenderer.invoke('pet:choose'),
  setPet: (file: string): Promise<PetResult> => ipcRenderer.invoke('pet:set', file),
  clearPet: (): Promise<PetResult> => ipcRenderer.invoke('pet:clear'),
  /**
   * Electron 33 removed File.path, so the real path of a dropped file can
   * only be had here, in the preload, and handed over as a string.
   */
  pathForFile: (file: File): string => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
  /** The tray's Settings… item, asking the card to open the panel. */
  onOpenSettings: (handler: () => void): (() => void) => {
    const listener = () => handler();
    ipcRenderer.on('settings:open', listener);
    return () => ipcRenderer.removeListener('settings:open', listener);
  },
  /** Fired when settings.json or the pet folder changes on disk. */
  onSettings: (handler: (payload: SettingsPayload) => void): (() => void) => {
    const listener = (_e: unknown, payload: SettingsPayload) => handler(payload);
    ipcRenderer.on('settings:changed', listener);
    return () => ipcRenderer.removeListener('settings:changed', listener);
  },
  /** Fired when the files on disk change, or at midnight rollover. */
  onToday: (handler: (file: TodayFile) => void): (() => void) => {
    const listener = (_e: unknown, file: TodayFile) => handler(file);
    ipcRenderer.on('today:changed', listener);
    return () => ipcRenderer.removeListener('today:changed', listener);
  }
};

contextBridge.exposeInMainWorld('todayApi', api);

export type TodayApi = typeof api;
