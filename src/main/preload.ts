import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  ModelStatus,
  SettingsPayload,
  SystemStatus,
  TodayFile,
  UpdateStatus,
  VoiceNote
} from '../shared/types';
import type { ServerStatus } from './server';

/** What `today:add` answers: the new day file, and the id it gave the task. */
export interface AddResult {
  file: TodayFile;
  id: string | null;
}

/** What a dictated note answers: the note it became, or why it was refused. */
export interface NoteResult {
  note: VoiceNote | null;
  error: string | null;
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
  /**
   * The hotkey and launch-at-login: the two things that work outside the
   * window, and so fail where nobody would otherwise see it.
   */
  systemStatus: (): Promise<SystemStatus> => ipcRenderer.invoke('system:status'),
  retryShortcut: (): Promise<SystemStatus> => ipcRenderer.invoke('system:retryShortcut'),
  onSystem: (handler: (status: SystemStatus) => void): (() => void) => {
    const listener = (_e: unknown, status: SystemStatus) => handler(status);
    ipcRenderer.on('system:changed', listener);
    return () => ipcRenderer.removeListener('system:changed', listener);
  },
  /** Phone access: whether the server is up, and the link to open on the phone. */
  mobileStatus: (): Promise<ServerStatus> => ipcRenderer.invoke('mobile:status'),
  copyMobileLink: (): Promise<boolean> => ipcRenderer.invoke('mobile:copyLink'),
  resetMobileToken: (): Promise<ServerStatus> => ipcRenderer.invoke('mobile:resetToken'),
  openTokenFile: (): Promise<void> => ipcRenderer.invoke('mobile:openTokenFile'),
  /** Fired when the server starts, stops or fails. */
  onMobile: (handler: (status: ServerStatus) => void): (() => void) => {
    const listener = (_e: unknown, status: ServerStatus) => handler(status);
    ipcRenderer.on('mobile:changed', listener);
    return () => ipcRenderer.removeListener('mobile:changed', listener);
  },
  /**
   * Voice notes. Dictated by Windows into an ordinary text box, split into
   * candidate tasks here, and then added — whatever you keep — through
   * `addTask`, the same path the Add Task panel uses.
   */
  /** Whether a record button can be offered, and if not, why not. */
  voiceEngine: (): Promise<{ problem: string | null }> => ipcRenderer.invoke('voice:engine'),
  /** Recorded mono 16 kHz samples in; the words heard out. */
  transcribe: (samples: Float32Array): Promise<{ text: string; error: string | null }> =>
    ipcRenderer.invoke('voice:transcribe', samples),
  /**
   * The speech model, fetched on demand rather than bundled: it is ~640 MB and
   * only the people who turn voice notes on need it at all.
   */
  modelStatus: (): Promise<ModelStatus> => ipcRenderer.invoke('model:status'),
  /** Resolves when the whole model is down — follow `onModel` for progress. */
  downloadModel: (): Promise<ModelStatus> => ipcRenderer.invoke('model:download'),
  cancelModel: (): Promise<ModelStatus> => ipcRenderer.invoke('model:cancel'),
  removeModel: (): Promise<ModelStatus> => ipcRenderer.invoke('model:remove'),
  onModel: (handler: (status: ModelStatus) => void): (() => void) => {
    const listener = (_e: unknown, status: ModelStatus) => handler(status);
    ipcRenderer.on('model:changed', listener);
    return () => ipcRenderer.removeListener('model:changed', listener);
  },
  /**
   * Updates. Checked on a timer, but never downloaded or installed without
   * being asked: this is a widget that launches with Windows, and it should
   * not decide on its own to spend bandwidth or close itself.
   */
  updateStatus: (): Promise<UpdateStatus> => ipcRenderer.invoke('update:status'),
  checkForUpdate: (): Promise<UpdateStatus> => ipcRenderer.invoke('update:check'),
  downloadUpdate: (): Promise<UpdateStatus> => ipcRenderer.invoke('update:download'),
  installUpdate: (): Promise<UpdateStatus> => ipcRenderer.invoke('update:install'),
  onUpdate: (handler: (status: UpdateStatus) => void): (() => void) => {
    const listener = (_e: unknown, status: UpdateStatus) => handler(status);
    ipcRenderer.on('update:changed', listener);
    return () => ipcRenderer.removeListener('update:changed', listener);
  },
  addNote: (text: string): Promise<NoteResult> => ipcRenderer.invoke('voice:add', text),
  listNotes: (): Promise<VoiceNote[]> => ipcRenderer.invoke('voice:list'),
  discardNote: (id: string): Promise<VoiceNote[]> => ipcRenderer.invoke('voice:discard', id),
  /** Fired when a note arrives from a phone, or one is added here. */
  onVoice: (handler: (notes: VoiceNote[]) => void): (() => void) => {
    const listener = (_e: unknown, notes: VoiceNote[]) => handler(notes);
    ipcRenderer.on('voice:changed', listener);
    return () => ipcRenderer.removeListener('voice:changed', listener);
  },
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
