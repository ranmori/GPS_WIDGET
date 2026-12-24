import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  DraftTask,
  MobileStatus,
  ModelStatus,
  Settings,
  SettingsPayload,
  TodayFile,
  SystemStatus,
  TodayItem,
  UpdateStatus,
  VoiceNote
} from '../shared/types';
import Pet, { petMood } from './Pet';
import { VoiceButton, VoicePanel } from './Voice';
import { DAY_FMT, dateFromKey, dueLabel } from '../shared/format';

/** Bytes as a size somebody can read, for a download measured in hundreds of MB. */
function gib(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  return `${Math.round(bytes / 1024 ** 2)} MB`;
}

/** How far the model download has got, 0–100, with no divide by zero at the start. */
function percentOf(model: ModelStatus): number {
  if (!model.total) return 0;
  return Math.min(100, Math.round((model.received / model.total) * 100));
}

/**
 * The widget's only timer: the clock, aligned to the next minute and running
 * only while the window is on screen. Hidden window, no timer.
 */
function useClock(): Date {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    let timer: number | undefined;

    const stop = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      timer = undefined;
    };

    const tick = () => {
      const current = new Date();
      setNow(current);
      const msToNextMinute = 60_000 - (current.getSeconds() * 1000 + current.getMilliseconds());
      timer = window.setTimeout(tick, msToNextMinute);
    };

    const sync = () => {
      stop();
      if (document.visibilityState === 'visible') tick();
    };

    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', sync);
    };
  }, []);

  return now;
}

/**
 * Keep the window exactly as tall as the card. The card caps itself at a
 * share of the screen in CSS (maxHeightPercent in settings.json), so this
 * reports the capped height and the list scrolls inside. A ResizeObserver,
 * not a poll.
 */
function useFitWindow<T extends HTMLElement>(maxHeightPercent: number) {
  const ref = useRef<T>(null);
  const last = useRef(0);

  // Re-asked whenever the cap changes in settings.json.
  useEffect(() => {
    void window.todayApi.maxHeight().then((max) => {
      document.documentElement.style.setProperty('--max-card-height', `${max}px`);
    });
  }, [maxHeightPercent]);

  // Re-measured after every render, and again whenever the card itself
  // changes size (a font loading, a line wrapping). Event-driven, no polling.
  useLayoutEffect(() => {
    const card = ref.current;
    if (!card) return;
    const report = () => {
      const height = card.offsetHeight;
      if (height > 0 && height !== last.current) {
        last.current = height;
        window.todayApi.setContentHeight(height);
      }
    };
    const observer = new ResizeObserver(report);
    observer.observe(card);
    report();
    return () => observer.disconnect();
  });

  return ref;
}

function Row({
  item,
  today,
  editable,
  checkable,
  selected,
  onToggle,
  onEdit,
  onDelete,
  onSelect
}: {
  item: TodayItem;
  today: string;
  editable: boolean;
  checkable: boolean;
  selected: boolean;
  onToggle: (done: boolean) => void;
  onEdit: (text: string) => void;
  onDelete: () => void;
  onSelect: () => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (draft !== null) inputRef.current?.focus();
  }, [draft]);

  const commit = () => {
    const text = (draft ?? '').trim();
    if (text && text !== item.text) onEdit(text);
    setDraft(null);
  };

  const due = item.source === 'recurring' ? null : dueLabel(item.due, today);
  const timing = item.time ?? (item.minutes ? `${item.minutes} min` : null);
  // e.g. "BEHAVIORAL · 30 min" under the interview prep block.
  const meta = [item.label, timing].filter(Boolean).join(' · ');

  return (
    <li className={`row${item.done ? ' done' : ''}${selected ? ' selected' : ''}`}>
      <label className="check">
        <input
          type="checkbox"
          checked={item.done}
          disabled={!checkable}
          onChange={(e) => onToggle(e.target.checked)}
          aria-label={item.text}
        />
        <span className="box" aria-hidden="true" />
      </label>

      <div className="body">
        {draft === null ? (
          <div
            className="text"
            onDoubleClick={() => editable && setDraft(item.text)}
            title={item.sourceId ?? undefined}
          >
            {item.text}
          </div>
        ) : (
          <input
            ref={inputRef}
            className="text-input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit();
              if (e.key === 'Escape') setDraft(null);
            }}
          />
        )}
        {meta && <div className="timing">{meta}</div>}
      </div>

      {item.link && (
        <button
          type="button"
          className="link-btn"
          title={item.link}
          aria-label={`Open link for ${item.text}`}
          onClick={() => void window.todayApi.openLink(item.link as string)}
        >
          ↗
        </button>
      )}

      {editable && draft === null ? (
        <span className="row-actions">
          <button type="button" title="Edit text and link" onClick={onSelect}>
            ✎
          </button>
          <button type="button" title="Delete" onClick={onDelete}>
            ✕
          </button>
        </span>
      ) : (
        due && <span className={`due${item.overdue ? ' overdue' : ''}`}>{due}</span>
      )}
    </li>
  );
}

/** Ready-made colour pairs, so nobody has to know what a hex code is. */
const THEMES: { name: string; theme: Partial<Settings['theme']> }[] = [
  {
    name: 'Ember',
    theme: {
      stripFrom: '#5a1408',
      accentFrom: '#c2410c',
      accentTo: '#f0883a',
      stripTo: '#3a1208'
    }
  },
  {
    name: 'Ocean',
    theme: {
      stripFrom: '#082f49',
      accentFrom: '#0369a1',
      accentTo: '#38bdf8',
      stripTo: '#0c1b2a'
    }
  },
  {
    name: 'Moss',
    theme: {
      stripFrom: '#14321c',
      accentFrom: '#15803d',
      accentTo: '#86efac',
      stripTo: '#0d2113'
    }
  },
  {
    name: 'Plum',
    theme: {
      stripFrom: '#2e1065',
      accentFrom: '#7c3aed',
      accentTo: '#d8b4fe',
      stripTo: '#1b0a3d'
    }
  },
  {
    name: 'Slate',
    theme: {
      stripFrom: '#111827',
      accentFrom: '#334155',
      accentTo: '#94a3b8',
      stripTo: '#0b1220'
    }
  }
];

/** The accelerator form Electron wants, built from a real key press. */
function acceleratorFrom(e: React.KeyboardEvent): string | null {
  const key = e.key;
  if (['Control', 'Alt', 'Shift', 'Meta', 'Dead'].includes(key)) return null;
  const parts: string[] = [];
  if (e.ctrlKey) parts.push('Control');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  if (e.metaKey) parts.push('Super');
  // A hotkey with no modifier would swallow that key everywhere in Windows.
  if (!parts.length) return null;
  const named: Record<string, string> = {
    ' ': 'Space',
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
    Escape: 'Esc'
  };
  parts.push(named[key] ?? (key.length === 1 ? key.toUpperCase() : key));
  return parts.join('+');
}

/** Defaults for the first render, before the main process answers. */
const FALLBACK: SettingsPayload = {
  settings: {
    version: 1,
    title: 'Things to do Today',
    toggleShortcut: 'Control+Alt+T',
    cardWidth: 360,
    maxHeightPercent: 60,
    launchAtLogin: false,
    alwaysOnTop: false,
    theme: {
      stripFrom: '#5a1408',
      accentFrom: '#c2410c',
      accentTo: '#f0883a',
      stripTo: '#3a1208',
      cardBg: '#1c1c1e',
      text: '#ffffff',
      border: '#000000'
    },
    pet: { enabled: true, name: 'Pip', size: 26, shape: 'natural' },
    mobile: { enabled: false, port: 7373 },
    voice: { enabled: false, maxCharacters: 4000 },
    reminders: { enabled: true, leadMinutes: 5, blocks: true, digest: true, digestAt: '08:00' }
  },
  petImages: {},
  warnings: []
};

export default function App() {
  const now = useClock();
  const [config, setConfig] = useState<SettingsPayload>(FALLBACK);
  const { settings, petImages } = config;
  const cardRef = useFitWindow<HTMLDivElement>(settings.maxHeightPercent);
  const [file, setFile] = useState<TodayFile | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [newText, setNewText] = useState('');
  const [newLink, setNewLink] = useState('');
  const [newDue, setNewDue] = useState('');
  const [newPriority, setNewPriority] = useState('');
  const [linkError, setLinkError] = useState(false);
  /** Said back to you after a task is saved, e.g. where it went. */
  const [saidSo, setSaidSo] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** Why a picture was refused, e.g. too big or not an image. */
  const [petError, setPetError] = useState<string | null>(null);
  /** Phone access, as the main process reports it. */
  const [mobile, setMobile] = useState<MobileStatus>({
    running: false,
    port: null,
    url: null,
    error: null
  });
  const [copied, setCopied] = useState(false);
  /** The hotkey and launch-at-login, which fail outside the window. */
  const [system, setSystem] = useState<SystemStatus | null>(null);
  /** The speech model: absent until someone asks for it, then ~640 MB. */
  const [model, setModel] = useState<ModelStatus>({
    state: 'missing',
    received: 0,
    total: 0,
    file: null,
    error: null
  });
  /** Whether a newer version has been published. */
  const [update, setUpdate] = useState<UpdateStatus | null>(null);
  /** Voice notes waiting to be reviewed. */
  const [notes, setNotes] = useState<VoiceNote[]>([]);
  const [voiceOpen, setVoiceOpen] = useState(false);
  /** A picture is being dragged over the card. */
  const [dropping, setDropping] = useState(false);
  /** The task being edited in the panel, if any. */
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const addRef = useRef<HTMLInputElement>(null);

  /**
   * A task kept in the review goes in through the very same call the Add Task
   * panel uses, so a dated one becomes a real line in the plan file and an
   * undated one is for today only. Voice adds no second way to write a task.
   */
  const addFromVoice = useCallback(async (task: DraftTask) => {
    const added = await window.todayApi.addTask(task.text, task.due, task.priority);
    setFile(added.file);
  }, []);

  useEffect(() => {
    void window.todayApi.getToday().then(setFile);
    return window.todayApi.onToday(setFile);
  }, []);

  // settings.json and the pet folder, live: the main process re-reads them on
  // a file change and pushes the result here.
  useEffect(() => {
    void window.todayApi.getSettings().then(setConfig);
    return window.todayApi.onSettings(setConfig);
  }, []);

  useEffect(() => {
    void window.todayApi.mobileStatus().then(setMobile);
    return window.todayApi.onMobile(setMobile);
  }, []);

  useEffect(() => {
    void window.todayApi.systemStatus().then(setSystem);
    return window.todayApi.onSystem(setSystem);
  }, []);

  // The speech model and the update check both report progress from the main
  // process, where the work actually happens — a download survives the panel
  // being closed, and reopening it picks the progress back up.
  useEffect(() => {
    void window.todayApi.modelStatus().then(setModel);
    return window.todayApi.onModel(setModel);
  }, []);

  useEffect(() => {
    void window.todayApi.updateStatus().then(setUpdate);
    return window.todayApi.onUpdate(setUpdate);
  }, []);

  // Voice notes: what is waiting now, and anything that arrives from a phone
  // while the card is open.
  useEffect(() => {
    void window.todayApi.listNotes().then(setNotes);
    return window.todayApi.onVoice(setNotes);
  }, []);

  /**
   * A note waiting opens its review on its own. The point of the feature is
   * that you talk while you are out and the tasks are there when you sit down;
   * having to remember to go and look for them would undo that.
   */
  useEffect(() => {
    if (notes.length) setVoiceOpen(true);
  }, [notes]);

  /** The theme, straight onto the document as the CSS variables styles.css reads. */
  useEffect(() => {
    const { theme } = settings;
    const vars: Record<string, string> = {
      '--body': theme.cardBg,
      '--text': theme.text,
      '--border': theme.border,
      '--strip-from': theme.stripFrom,
      '--accent-from': theme.accentFrom,
      '--accent-to': theme.accentTo,
      '--strip-to': theme.stripTo
    };
    for (const [name, value] of Object.entries(vars)) {
      document.documentElement.style.setProperty(name, value);
    }
  }, [settings]);

  useEffect(() => {
    document.title = settings.title;
  }, [settings.title]);

  // The tray's Settings… item.
  useEffect(
    () =>
      window.todayApi.onOpenSettings(() => {
        setPanelOpen(false);
        setSettingsOpen(true);
      }),
    []
  );

  /**
   * Drop a picture anywhere on the card to set the pet. The window-level
   * handlers matter: without them Electron would navigate away to the file
   * that was dropped.
   */
  useEffect(() => {
    const over = (e: DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer?.types.includes('Files')) setDropping(true);
    };
    const leave = (e: DragEvent) => {
      if (e.relatedTarget === null) setDropping(false);
    };
    const drop = (e: DragEvent) => {
      e.preventDefault();
      setDropping(false);
      const dropped = e.dataTransfer?.files?.[0];
      if (!dropped) return;
      const path = window.todayApi.pathForFile(dropped);
      if (!path) return;
      void window.todayApi.setPet(path).then(({ config: next, error }) => {
        setConfig(next);
        setPetError(error);
      });
    };
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, []);

  /**
   * Save one change to settings.json. Debounced, so dragging a slider writes
   * once rather than forty times; the main process answers with the file as
   * it then stands, which is what the panel shows.
   */
  const saveTimer = useRef<number | undefined>(undefined);
  /** Changes made while the timer runs, merged so none is lost. */
  const pending = useRef<Record<string, unknown>>({});
  const saveSetting = useCallback((patch: Record<string, unknown>) => {
    // Shown straight away; the answer from disk replaces it a moment later.
    setConfig((current) => ({
      ...current,
      settings: {
        ...current.settings,
        ...patch,
        theme: { ...current.settings.theme, ...((patch.theme as object) ?? {}) },
        pet: { ...current.settings.pet, ...((patch.pet as object) ?? {}) },
        mobile: { ...current.settings.mobile, ...((patch.mobile as object) ?? {}) },
        voice: { ...current.settings.voice, ...((patch.voice as object) ?? {}) },
        reminders: { ...current.settings.reminders, ...((patch.reminders as object) ?? {}) }
      }
    }));
    for (const [key, value] of Object.entries(patch)) {
      const prior = pending.current[key];
      pending.current[key] =
        value && typeof value === 'object' && !Array.isArray(value)
          ? { ...((prior as object) ?? {}), ...(value as object) }
          : value;
    }
    if (saveTimer.current !== undefined) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = undefined;
      const batch = pending.current;
      pending.current = {};
      void window.todayApi.setSettings(batch).then(setConfig);
    }, 250);
  }, []);

  useEffect(() => {
    if (panelOpen) addRef.current?.focus();
  }, [panelOpen]);

  const items = file?.items ?? [];
  const upNext = file?.upNext ?? [];
  const today = file?.date ?? '';
  const remaining = useMemo(() => items.filter((i) => !i.done).length, [items]);
  const doneCount = items.length - remaining;
  const mood = useMemo(() => petMood(items), [items]);
  const selected = useMemo(
    () => [...items, ...upNext].find((i) => i.id === selectedId) ?? null,
    [items, upNext, selectedId]
  );

  /**
   * Bumped whenever the done count goes up, which replays the pet's hop. A
   * day rollover or the first load is not a win, so neither one cheers.
   */
  const [cheer, setCheer] = useState(0);
  const lastTally = useRef<{ date: string; done: number } | null>(null);

  useEffect(() => {
    const last = lastTally.current;
    lastTally.current = { date: today, done: doneCount };
    if (!last || last.date !== today) return;
    if (doneCount > last.done) setCheer((n) => n + 1);
  }, [doneCount, today]);

  /** https only, matching what the main process will accept. */
  const checkLink = (value: string): string | null | false => {
    const text = value.trim();
    if (!text) return null;
    try {
      return new URL(text).protocol === 'https:' ? text : false;
    } catch {
      return false;
    }
  };

  const openPanelFor = (item: TodayItem) => {
    setSelectedId(item.id);
    setNewText(item.text);
    setNewLink(item.link ?? '');
    setNewDue(item.source === 'gps' ? (item.due ?? '') : '');
    setNewPriority(item.priority ?? '');
    setLinkError(false);
    setSaidSo('');
    setSettingsOpen(false);
    setPanelOpen(true);
  };

  const resetPanel = () => {
    setSelectedId(null);
    setNewText('');
    setNewLink('');
    setNewDue('');
    setNewPriority('');
    setLinkError(false);
    setSaidSo('');
  };

  /** Save the panel: edit the selected task, or add a new one. */
  const submitPanel = useCallback(async () => {
    const text = newText.trim();
    const link = checkLink(newLink);
    if (link === false) {
      setLinkError(true);
      return;
    }
    setLinkError(false);

    if (selectedId) {
      const changed =
        (text && text !== selected?.text) ||
        (selected?.source === 'gps' &&
          (newDue !== (selected.due ?? '') || newPriority !== (selected.priority ?? '')));
      if (changed) {
        await window.todayApi.editTask(
          selectedId,
          text || (selected?.text ?? ''),
          newDue || undefined,
          selected?.source === 'gps' ? newPriority : undefined
        );
      }
      setFile(await window.todayApi.setLink(selectedId, link));
      setSaidSo('Saved');
      return;
    }

    if (!text) return;
    const added = await window.todayApi.addTask(text, newDue || undefined, newPriority || undefined);
    setFile(added.id && link ? await window.todayApi.setLink(added.id, link) : added.file);
    // A task dated for a later day will not show up in today's list, and
    // silence there reads as failure. Say where it went.
    setSaidSo(
      newDue && newDue !== today
        ? `Saved to your plan for ${dateFromKey(newDue).toLocaleDateString(undefined, DAY_FMT)}`
        : 'Added to today'
    );
    setNewText('');
    setNewLink('');
    setNewPriority('');
    addRef.current?.focus();
  }, [newDue, newLink, newPriority, newText, selected, selectedId, today]);

  const rowProps = (item: TodayItem, checkable: boolean) => ({
    item,
    today,
    checkable,
    selected: item.id === selectedId,
    // Up next rows are not in today's file yet, so there is nothing to rename
    // or delete there.
    editable: panelOpen && checkable,
    onToggle: async (done: boolean) => setFile(await window.todayApi.toggle(item.id, done)),
    onEdit: async (text: string) => setFile(await window.todayApi.editTask(item.id, text)),
    onDelete: async () => setFile(await window.todayApi.deleteTask(item.id)),
    onSelect: () => openPanelFor(item)
  });

  return (
    <div className={`card${dropping ? ' dropping' : ''}`} ref={cardRef}>
      <header className="strip">
        <span className="strip-date">{now.toLocaleDateString(undefined, DAY_FMT)}</span>
        <span className="strip-time">
          {now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
        </span>
        {settings.voice.enabled && (
          <VoiceButton
            waiting={notes.length}
            open={voiceOpen}
            onToggle={() => {
              setVoiceOpen((open) => !open);
              setSettingsOpen(false);
              setPanelOpen(false);
            }}
          />
        )}
        <button
          type="button"
          className="strip-gear"
          title="Settings"
          aria-label="Settings"
          aria-pressed={settingsOpen}
          onClick={() => {
            setSettingsOpen((open) => !open);
            setPanelOpen(false);
            setPetError(null);
          }}
        >
          ⚙
        </button>
        <button type="button" className="strip-done" onClick={() => window.todayApi.hideWindow()}>
          Done
        </button>
      </header>

      <div className="content">
        <div className="title-row">
          <h1>{settings.title}</h1>
          <Pet mood={mood} cheer={cheer} config={settings.pet} images={petImages} />
          <span className="count">
            {remaining ? `${remaining} left` : items.length ? 'all clear' : ''}
          </span>
        </div>

        <ul className="list">
          {items.map((item) => (
            <Row key={item.id} {...rowProps(item, true)} />
          ))}
          {!items.length && <li className="empty">Nothing scheduled today.</li>}
        </ul>

        {upNext.length > 0 && (
          <>
            <div className="section">Up next</div>
            <ul className="list dim">
              {upNext.map((item) => (
                <Row key={item.id} {...rowProps(item, false)} />
              ))}
            </ul>
          </>
        )}

        {file?.warnings?.length ? (
          <div className="warning" title={file.warnings.join('\n')}>
            {file.warnings.length} line{file.warnings.length > 1 ? 's' : ''} in the GPS file did not
            parse
          </div>
        ) : null}

        {/* Anything settings.json got wrong, said out loud rather than
            swallowed: the default is in use until the file is fixed. */}
        {config.warnings.length ? (
          <div className="warning" title={config.warnings.join('\n')}>
            {config.warnings.length} setting{config.warnings.length > 1 ? 's' : ''} ignored — hover
            to see why
          </div>
        ) : null}

        {/* The hotkey is the usual way in, so when Windows has refused it the
            card has to say so — pressing it and getting nothing looks like the
            widget is broken, not like another app took the keys. */}
        {system && !system.shortcut.ok ? (
          <div className="warning" title={system.shortcut.error ?? ''}>
            {system.shortcut.error} — use the tray icon, or pick another hotkey in ⚙
          </div>
        ) : null}

        {/* Launch-at-login pointing at something that is no longer there is
            invisible until the morning it does not start. */}
        {system && system.startup.enabled && !system.startup.ok ? (
          <div className="warning" title={system.startup.path}>
            Start with Windows points at a program that is gone — hover to see where
          </div>
        ) : null}

        {/* Startup launches the built copy, which is only as new as the last
            `npm run dist`. Starting an old widget after a reboot, and not being
            told, is the same silent failure in a different coat. */}
        {system && system.startup.enabled && system.startup.ok && system.startup.stale ? (
          <div className="warning" title={system.startup.path}>
            Start with Windows would launch an older build — run npm run dist
          </div>
        ) : null}

      </div>

      <div className="bottom">
        {settingsOpen && (
          <div className="panel settings">
            <div className="panel-title">Settings</div>

            <label className="field">
              <span>Title</span>
              <input
                className="panel-input"
                value={settings.title}
                onChange={(e) => saveSetting({ title: e.target.value })}
              />
            </label>

            <div className="field">
              <span>Pet</span>
              <div className="pet-setting">
                <span className="pet-preview">
                  {petImages.idle ? (
                    <img src={petImages.idle} alt="" width={34} height={34} />
                  ) : (
                    <Pet mood="idle" cheer={0} config={{ ...settings.pet, size: 34 }} images={{}} />
                  )}
                </span>
                <button
                  type="button"
                  className="panel-ghost"
                  onClick={() =>
                    void window.todayApi.choosePet().then(({ config: next, error }) => {
                      setConfig(next);
                      setPetError(error);
                    })
                  }
                >
                  Choose picture…
                </button>
                {Object.keys(petImages).length > 0 && (
                  <button
                    type="button"
                    className="panel-ghost"
                    onClick={() =>
                      void window.todayApi.clearPet().then(({ config: next }) => {
                        setConfig(next);
                        setPetError(null);
                      })
                    }
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>
            <div className="panel-hint">Or drag a picture anywhere onto this card.</div>
            {petError && <div className="panel-error">{petError}</div>}

            <label className="field">
              <span>Pet size</span>
              <input
                type="range"
                min={16}
                max={64}
                value={settings.pet.size}
                onChange={(e) => saveSetting({ pet: { size: Number(e.target.value) } })}
              />
            </label>

            <div className="field">
              <span>Picture shape</span>
              <div className="choices">
                {(['natural', 'circle'] as const).map((shape) => (
                  <button
                    key={shape}
                    type="button"
                    className={`chip${settings.pet.shape === shape ? ' on' : ''}`}
                    onClick={() => saveSetting({ pet: { shape } })}
                  >
                    {shape === 'natural' ? 'As it is' : 'Circle'}
                  </button>
                ))}
              </div>
            </div>

            <div className="field">
              <span>Colours</span>
              <div className="choices">
                {THEMES.map(({ name, theme }) => (
                  <button
                    key={name}
                    type="button"
                    className={`swatch${settings.theme.accentFrom === theme.accentFrom ? ' on' : ''}`}
                    title={name}
                    aria-label={name}
                    style={{
                      background: `linear-gradient(110deg, ${theme.accentFrom} 0%, ${theme.accentTo} 100%)`
                    }}
                    onClick={() => saveSetting({ theme })}
                  />
                ))}
              </div>
            </div>

            <div className="field">
              <span>Or pick your own</span>
              <div className="choices">
                <input
                  type="color"
                  aria-label="Main colour"
                  value={settings.theme.accentFrom}
                  onChange={(e) => saveSetting({ theme: { accentFrom: e.target.value } })}
                />
                <input
                  type="color"
                  aria-label="Highlight colour"
                  value={settings.theme.accentTo}
                  onChange={(e) => saveSetting({ theme: { accentTo: e.target.value } })}
                />
              </div>
            </div>

            <label className="field">
              <span>Width</span>
              <input
                type="range"
                min={280}
                max={560}
                step={10}
                value={settings.cardWidth}
                onChange={(e) => saveSetting({ cardWidth: Number(e.target.value) })}
              />
            </label>

            <label className="field">
              <span>Hotkey</span>
              <input
                className="panel-input hotkey"
                readOnly
                value={settings.toggleShortcut}
                title="Click, then press the keys you want"
                onKeyDown={(e) => {
                  e.preventDefault();
                  const accelerator = acceleratorFrom(e);
                  if (accelerator) saveSetting({ toggleShortcut: accelerator });
                }}
              />
            </label>
            <div className="panel-hint">
              Click the box, then hold the keys you want — at least one of Ctrl, Alt or Shift.
            </div>
            {system && !system.shortcut.ok && (
              <>
                <div className="panel-error">{system.shortcut.error}</div>
                <div className="panel-actions">
                  <button
                    type="button"
                    className="panel-ghost"
                    title="Ask Windows for it again — useful once the app holding it is closed"
                    onClick={() => void window.todayApi.retryShortcut().then(setSystem)}
                  >
                    Try again
                  </button>
                </div>
              </>
            )}

            <label className="toggle">
              <input
                type="checkbox"
                checked={settings.launchAtLogin}
                onChange={(e) => saveSetting({ launchAtLogin: e.target.checked })}
              />
              <span>Start with Windows</span>
            </label>
            {settings.launchAtLogin && system && (
              <div className={system.startup.ok && !system.startup.stale ? 'panel-hint' : 'panel-error'} title={system.startup.path}>
                {!system.startup.ok
                  ? 'That program is gone — it is repointed next time the widget starts'
                  : system.startup.stale
                    ? `Launches ${system.startup.path.split(/[\\/]/).pop()}, which is older than your code — run npm run dist to refresh it`
                    : `Launches ${system.startup.path.split(/[\\/]/).pop()}`}
              </div>
            )}

            <label className="toggle">
              <input
                type="checkbox"
                checked={settings.alwaysOnTop}
                onChange={(e) => saveSetting({ alwaysOnTop: e.target.checked })}
              />
              <span>Keep on top of other windows</span>
            </label>

            <label className="toggle">
              <input
                type="checkbox"
                checked={settings.mobile.enabled}
                onChange={(e) => {
                  setCopied(false);
                  saveSetting({ mobile: { enabled: e.target.checked } });
                }}
              />
              <span>Phone access</span>
            </label>

            {settings.mobile.enabled && (
              <>
                <label className="field">
                  <span>Port</span>
                  <input
                    className="panel-input port"
                    type="number"
                    min={1024}
                    max={65535}
                    value={settings.mobile.port}
                    onChange={(e) => {
                      const port = Number(e.target.value);
                      if (port >= 1024 && port <= 65535) saveSetting({ mobile: { port } });
                    }}
                  />
                </label>

                {mobile.url ? (
                  <>
                    <div className="phone-link" title={mobile.url}>
                      {mobile.url.replace(/\?k=.*$/, '')}
                    </div>
                    <div className="choices">
                      <button
                        type="button"
                        className="panel-ghost"
                        onClick={() =>
                          void window.todayApi.copyMobileLink().then((ok) => setCopied(ok))
                        }
                      >
                        {copied ? 'Copied' : 'Copy link'}
                      </button>
                      <button
                        type="button"
                        className="panel-ghost"
                        title="Every phone has to open the new link before it works again"
                        onClick={() =>
                          void window.todayApi.resetMobileToken().then((next) => {
                            setMobile(next);
                            setCopied(false);
                          })
                        }
                      >
                        New key
                      </button>
                    </div>
                    <div className="panel-hint">
                      Paste that link into your phone's browser, on the same Wi-Fi, and add it to
                      the home screen. The copied link holds the key — treat it like a password.
                    </div>
                  </>
                ) : (
                  <div className="panel-error">
                    {mobile.error ?? 'Starting…'}
                  </div>
                )}
                <div className="panel-hint">
                  Your plan stays on this PC. The phone can see today's list and tick it off, and
                  only while this PC is awake.
                </div>
              </>
            )}

            <label className="toggle">
              <input
                type="checkbox"
                checked={settings.voice.enabled}
                onChange={(e) => saveSetting({ voice: { enabled: e.target.checked } })}
              />
              <span>Voice notes</span>
            </label>

            {settings.voice.enabled && (
              <>
                <div className="panel-hint">
                  🎤 in the strip opens a box. <strong>Record</strong> listens and transcribes
                  it here on this PC; <strong>Win+H</strong> is Windows' own voice typing, if you
                  prefer it. Either way the words land in the box, and the widget splits them into
                  tasks and asks you about each one. Your phone can send one too, using its
                  keyboard's dictation. Nothing is transcribed anywhere but on your own devices.
                </div>

                {/*
                  The speech model is not part of the download: it is ~640 MB,
                  and only Record needs it. Win+H and the phone's own keyboard
                  work without it, so this is an offer rather than a demand.
                */}
                {model.state === 'ready' ? (
                  <div className="choices">
                    <span className="panel-hint model-state">
                      Speech model ready · {gib(model.total)}
                    </span>
                    <button
                      type="button"
                      className="panel-ghost"
                      title="Record stops working; Win+H and the phone keep working"
                      onClick={() => void window.todayApi.removeModel().then(setModel)}
                    >
                      Remove
                    </button>
                  </div>
                ) : model.state === 'downloading' ? (
                  <>
                    <div
                      className="model-bar"
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={percentOf(model)}
                    >
                      <div className="model-bar-fill" style={{ width: `${percentOf(model)}%` }} />
                    </div>
                    <div className="choices">
                      <span className="panel-hint model-state">
                        {model.total
                          ? `${gib(model.received)} of ${gib(model.total)}`
                          : 'Starting…'}
                      </span>
                      <button
                        type="button"
                        className="panel-ghost"
                        onClick={() => void window.todayApi.cancelModel().then(setModel)}
                      >
                        Cancel
                      </button>
                    </div>
                    <div className="panel-hint">
                      You can close this panel — it keeps going. A file that finishes is kept,
                      but the one in flight starts again, and the first one is most of the
                      download.
                    </div>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="panel-ghost"
                      onClick={() => void window.todayApi.downloadModel().then(setModel)}
                    >
                      Download the speech model (640 MB)
                    </button>
                    <div className="panel-hint">
                      Needed only for <strong>Record</strong>. One download, kept in your data
                      folder, and transcription then happens entirely on this PC.
                    </div>
                  </>
                )}
                {model.error && <div className="panel-error">{model.error}</div>}
              </>
            )}

            <label className="toggle">
              <input
                type="checkbox"
                checked={settings.reminders.enabled}
                onChange={(e) => saveSetting({ reminders: { enabled: e.target.checked } })}
              />
              <span>Reminders</span>
            </label>

            {settings.reminders.enabled && (
              <>
                <label className="toggle">
                  <input
                    type="checkbox"
                    checked={settings.reminders.blocks}
                    onChange={(e) => saveSetting({ reminders: { blocks: e.target.checked } })}
                  />
                  <span>Before each timed block</span>
                </label>

                {settings.reminders.blocks && (
                  <label className="field">
                    <span>Minutes before</span>
                    <input
                      className="panel-input port"
                      type="number"
                      min={0}
                      max={60}
                      value={settings.reminders.leadMinutes}
                      onChange={(e) => {
                        const leadMinutes = Number(e.target.value);
                        if (leadMinutes >= 0 && leadMinutes <= 60) {
                          saveSetting({ reminders: { leadMinutes } });
                        }
                      }}
                    />
                  </label>
                )}

                <label className="toggle">
                  <input
                    type="checkbox"
                    checked={settings.reminders.digest}
                    onChange={(e) => saveSetting({ reminders: { digest: e.target.checked } })}
                  />
                  <span>One summary each morning</span>
                </label>

                {settings.reminders.digest && (
                  <label className="field">
                    <span>Summary at</span>
                    <input
                      className="panel-input port"
                      type="time"
                      value={settings.reminders.digestAt}
                      onChange={(e) => {
                        const digestAt = e.target.value;
                        if (/^([01]\d|2[0-3]):([0-5]\d)$/.test(digestAt)) {
                          saveSetting({ reminders: { digestAt } });
                        }
                      }}
                    />
                  </label>
                )}

                <div className="panel-hint">
                  Reminders use the clock times already in your plan — the 09:00 outreach, the
                  13:00 learning slot. A block you have already ticked off stays quiet, and one
                  missed while the PC was asleep is not announced hours late. The interview
                  question of the day has no time of its own, so it only appears in the morning
                  summary.
                </div>
              </>
            )}

            {/*
              Updates. Last in the panel on purpose: it is the row you want
              once, not the one you want in the way every time. An unpacked or
              development build reports 'unsupported' and shows only its
              version, because there is no channel to ask.
            */}
            {update && (
              <div className="panel-section">
                {update.state === 'ready' ? (
                  <>
                    <div className="choices">
                      <span className="panel-hint model-state">
                        Version {update.version} is ready
                      </span>
                      <button
                        type="button"
                        className="panel-ghost"
                        onClick={() => void window.todayApi.installUpdate()}
                      >
                        Restart and install
                      </button>
                    </div>
                    <div className="panel-hint">
                      Your plan and settings are untouched by an update — they live in the data
                      folder, not in the app.
                    </div>
                  </>
                ) : update.state === 'downloading' ? (
                  <>
                    <div
                      className="model-bar"
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={update.percent}
                    >
                      <div className="model-bar-fill" style={{ width: `${update.percent}%` }} />
                    </div>
                    <span className="panel-hint model-state">
                      Downloading version {update.version} · {update.percent}%
                    </span>
                  </>
                ) : update.state === 'available' ? (
                  <div className="choices">
                    <span className="panel-hint model-state">
                      Version {update.version} is available
                    </span>
                    <button
                      type="button"
                      className="panel-ghost"
                      onClick={() => void window.todayApi.downloadUpdate().then(setUpdate)}
                    >
                      Download
                    </button>
                  </div>
                ) : (
                  <div className="choices">
                    <span className="panel-hint model-state">
                      Version {update.current}
                      {update.state === 'unsupported'
                        ? ' · not an installed build'
                        : update.state === 'checking'
                          ? ' · checking…'
                          : update.checkedAt && update.state === 'idle'
                            ? ' · up to date'
                            : ''}
                    </span>
                    {update.state !== 'unsupported' && (
                      <button
                        type="button"
                        className="panel-ghost"
                        disabled={update.state === 'checking'}
                        onClick={() => void window.todayApi.checkForUpdate().then(setUpdate)}
                      >
                        Check now
                      </button>
                    )}
                  </div>
                )}
                {update.error && update.state === 'error' && (
                  <div className="panel-hint">
                    Could not check for updates — {update.error}
                  </div>
                )}
              </div>
            )}

            <div className="panel-hint">
              All of this is kept in settings.json — tray icon → Open settings file.
            </div>
          </div>
        )}

        {settings.voice.enabled && voiceOpen && (
          <VoicePanel
            today={file?.date ?? ''}
            notes={notes}
            maxCharacters={settings.voice.maxCharacters}
            onNotes={setNotes}
            onAdd={addFromVoice}
            onOpen={setVoiceOpen}
          />
        )}

        {panelOpen && (
          <div className="panel">
            <div className="panel-title">
              {selected ? `Editing ${selected.sourceId ?? 'task'}` : 'New task'}
            </div>
            <input
              ref={addRef}
              className="panel-input"
              placeholder="Task"
              value={newText}
              onChange={(e) => setNewText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void submitPanel();
                if (e.key === 'Escape') resetPanel();
              }}
            />
            <input
              className="panel-input"
              placeholder="Link (https://...)"
              value={newLink}
              spellCheck={false}
              onChange={(e) => {
                setNewLink(e.target.value);
                setLinkError(false);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void submitPanel();
                if (e.key === 'Escape') resetPanel();
              }}
            />
            <div className="field">
              <span>Due</span>
              <div className="choices">
                <input
                  type="date"
                  className="panel-input date"
                  value={newDue}
                  onChange={(e) => {
                    setNewDue(e.target.value);
                    setSaidSo('');
                  }}
                />
                <select
                  className="panel-input priority"
                  aria-label="Priority"
                  value={newPriority}
                  onChange={(e) => setNewPriority(e.target.value)}
                >
                  <option value="">No priority</option>
                  {['P1', 'P2', 'P3', 'P4', 'P5'].map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="panel-hint">
              {selectedId
                ? 'A task from your plan is edited in the plan file itself, so the change sticks.'
                : newDue
                  ? 'With a date, this goes into your plan file and is still there tomorrow.'
                  : 'With no date it is just for today, and it is gone at midnight.'}
            </div>

            {linkError && <div className="panel-error">https:// links only</div>}
            {saidSo && <div className="panel-said">{saidSo}</div>}
            <div className="panel-actions">
              {selected && (
                <button type="button" className="panel-ghost" onClick={resetPanel}>
                  New task
                </button>
              )}
              <button type="button" className="panel-save" onClick={() => void submitPanel()}>
                {selected ? 'Save' : 'Add'}
              </button>
            </div>
            <div className="panel-hint">
              ✎ on a task opens it here; its link saves separately, so rewriting the GPS file
              cannot lose it.
            </div>
          </div>
        )}

        <div className="footer">
          <button
            type="button"
            className="pill"
            onClick={() => {
              setPanelOpen((open) => !open);
              setSettingsOpen(false);
              resetPanel();
            }}
          >
            {panelOpen ? 'Close' : 'Add/Edit Task'}
          </button>
        </div>
      </div>
    </div>
  );
}
