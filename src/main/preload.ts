import { contextBridge, ipcRenderer } from 'electron';
import type { TodayFile } from '../shared/types';

const api = {
  getToday: (): Promise<TodayFile> => ipcRenderer.invoke('today:get'),
  regenerate: (): Promise<TodayFile> => ipcRenderer.invoke('today:regenerate'),
  toggle: (id: string, done: boolean): Promise<TodayFile> =>
    ipcRenderer.invoke('today:toggle', id, done),
  addTask: (text: string): Promise<TodayFile> => ipcRenderer.invoke('today:add', text),
  editTask: (id: string, text: string): Promise<TodayFile> =>
    ipcRenderer.invoke('today:edit', id, text),
  deleteTask: (id: string): Promise<TodayFile> => ipcRenderer.invoke('today:delete', id),
  hideWindow: (): void => ipcRenderer.send('window:hide'),
  openLink: (url: string): Promise<boolean> => ipcRenderer.invoke('link:open', url),
  setLink: (id: string, url: string | null): Promise<TodayFile> =>
    ipcRenderer.invoke('today:setLink', id, url),
  setContentHeight: (height: number): void => ipcRenderer.send('window:contentHeight', height),
  maxHeight: (): Promise<number> => ipcRenderer.invoke('window:maxHeight'),
  dataDir: (): Promise<string> => ipcRenderer.invoke('app:dataDir'),
  /** Fired when the files on disk change, or at midnight rollover. */
  onToday: (handler: (file: TodayFile) => void): (() => void) => {
    const listener = (_e: unknown, file: TodayFile) => handler(file);
    ipcRenderer.on('today:changed', listener);
    return () => ipcRenderer.removeListener('today:changed', listener);
  }
};

contextBridge.exposeInMainWorld('todayApi', api);

export type TodayApi = typeof api;
