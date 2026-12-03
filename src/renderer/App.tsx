import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Settings, SettingsPayload, TodayFile, TodayItem } from '../shared/types';
import Pet, { petMood } from './Pet';

const DAY_FMT: Intl.DateTimeFormatOptions = {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric'
};
const DUE_FMT: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' };

function dateFromKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function dueLabel(due: string | undefined, today: string): string | null {
  if (!due) return null;
  if (due === today) return 'today';
  const days = Math.round((dateFromKey(due).getTime() - dateFromKey(today).getTime()) / 86_400_000);
  if (days === 1) return 'tomorrow';
  if (days === -1) return 'yesterday';
  if (days < 0) return `${Math.abs(days)}d late`;
  return dateFromKey(due).toLocaleDateString(undefined, DUE_FMT);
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
    pet: { enabled: true, name: 'Pip', size: 26, shape: 'natural' }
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
  /** A picture is being dragged over the card. */
  const [dropping, setDropping] = useState(false);
  /** The task being edited in the panel, if any. */
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const addRef = useRef<HTMLInputElement>(null);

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
        pet: { ...current.settings.pet, ...((patch.pet as object) ?? {}) }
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

            <label className="check">
              <input
                type="checkbox"
                checked={settings.launchAtLogin}
                onChange={(e) => saveSetting({ launchAtLogin: e.target.checked })}
              />
              <span>Start with Windows</span>
            </label>

            <label className="check">
              <input
                type="checkbox"
                checked={settings.alwaysOnTop}
                onChange={(e) => saveSetting({ alwaysOnTop: e.target.checked })}
              />
              <span>Keep on top of other windows</span>
            </label>

            <div className="panel-hint">
              All of this is kept in settings.json — tray icon → Open settings file.
            </div>
          </div>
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
