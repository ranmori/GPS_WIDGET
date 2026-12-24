import type {
  MobileStatus,
  ModelStatus,
  SettingsPayload,
  SystemStatus,
  TodayFile,
  UpdateStatus,
  VoiceNote
} from '../shared/types';

/** What `addTask` answers: the new day file, and the id it gave the task. */
interface AddResult {
  file: TodayFile;
  id: string | null;
}

/** What a dictated note answers: the note it became, or why it was refused. */
interface NoteResult {
  note: VoiceNote | null;
  error: string | null;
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
      mobileStatus(): Promise<MobileStatus>;
      copyMobileLink(): Promise<boolean>;
      resetMobileToken(): Promise<MobileStatus>;
      openTokenFile(): Promise<void>;
      onMobile(handler: (status: MobileStatus) => void): () => void;
      systemStatus(): Promise<SystemStatus>;
      retryShortcut(): Promise<SystemStatus>;
      onSystem(handler: (status: SystemStatus) => void): () => void;
      voiceEngine(): Promise<{ problem: string | null }>;
      transcribe(samples: Float32Array): Promise<{ text: string; error: string | null }>;
      modelStatus(): Promise<ModelStatus>;
      downloadModel(): Promise<ModelStatus>;
      cancelModel(): Promise<ModelStatus>;
      removeModel(): Promise<ModelStatus>;
      onModel(handler: (status: ModelStatus) => void): () => void;
      updateStatus(): Promise<UpdateStatus>;
      checkForUpdate(): Promise<UpdateStatus>;
      downloadUpdate(): Promise<UpdateStatus>;
      installUpdate(): Promise<UpdateStatus>;
      onUpdate(handler: (status: UpdateStatus) => void): () => void;
      addNote(text: string): Promise<NoteResult>;
      listNotes(): Promise<VoiceNote[]>;
      discardNote(id: string): Promise<VoiceNote[]>;
      onVoice(handler: (notes: VoiceNote[]) => void): () => void;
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
