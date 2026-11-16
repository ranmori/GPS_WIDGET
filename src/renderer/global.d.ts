import type { TodayFile } from '../shared/types';

declare global {
  interface Window {
    todayApi: {
      getToday(): Promise<TodayFile>;
      regenerate(): Promise<TodayFile>;
      toggle(id: string, done: boolean): Promise<TodayFile>;
      addTask(text: string): Promise<TodayFile>;
      editTask(id: string, text: string): Promise<TodayFile>;
      deleteTask(id: string): Promise<TodayFile>;
      hideWindow(): void;
      setContentHeight(height: number): void;
      maxHeight(): Promise<number>;
      dataDir(): Promise<string>;
      onToday(handler: (file: TodayFile) => void): () => void;
    };
  }
}

export {};
