import type { SettingsPayload, TodayFile } from '../shared/types';

/** What `addTask` answers: the new day file, and the id it gave the task. */
interface AddResult {
  file: TodayFile;
  id: string | null;
}

/** What a pet-picture call answers: the new settings, or why it was refused. */
interface PetResult {
  config: SettingsPayload;
  error: string | null;
}

declare global {
  interface Window {
    todayApi: {
      getToday(): Promise<TodayFile>;
      regenerate(): Promise<TodayFile>;
      toggle(id: string, done: boolean): Promise<TodayFile>;
      addTask(text: string, due?: string, priority?: string): Promise<AddResult>;
      editTask(id: string, text: string, due?: string, priority?: string): Promise<TodayFile>;
      deleteTask(id: string): Promise<TodayFile>;
      hideWindow(): void;
      openLink(url: string): Promise<boolean>;
      setLink(id: string, url: string | null): Promise<TodayFile>;
      setContentHeight(height: number): void;
      maxHeight(): Promise<number>;
      dataDir(): Promise<string>;
      getSettings(): Promise<SettingsPayload>;
      setSettings(patch: Record<string, unknown>): Promise<SettingsPayload>;
      choosePet(): Promise<PetResult>;
      setPet(file: string): Promise<PetResult>;
      clearPet(): Promise<PetResult>;
      pathForFile(file: File): string;
      onToday(handler: (file: TodayFile) => void): () => void;
      onSettings(handler: (payload: SettingsPayload) => void): () => void;
      onOpenSettings(handler: () => void): () => void;
    };
  }
}

export {};
