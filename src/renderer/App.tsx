import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { TodayFile, TodayItem } from '../shared/types';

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
 * Keep the window exactly as tall as the card. The card caps itself at 60% of
 * the screen in CSS, so this reports the capped height and the list scrolls
 * inside. A ResizeObserver, not a poll.
 */
function useFitWindow<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const last = useRef(0);

  useEffect(() => {
    void window.todayApi.maxHeight().then((max) => {
      document.documentElement.style.setProperty('--max-card-height', `${max}px`);
    });
  }, []);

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
  onToggle,
  onEdit,
  onDelete
}: {
  item: TodayItem;
  today: string;
  editable: boolean;
  checkable: boolean;
  onToggle: (done: boolean) => void;
  onEdit: (text: string) => void;
  onDelete: () => void;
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

  return (
    <li className={`row${item.done ? ' done' : ''}`}>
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
        {timing && <div className="timing">{timing}</div>}
      </div>

      {editable && draft === null ? (
        <span className="row-actions">
          <button type="button" title="Rename" onClick={() => setDraft(item.text)}>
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

export default function App() {
  const now = useClock();
  const cardRef = useFitWindow<HTMLDivElement>();
  const [file, setFile] = useState<TodayFile | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [newText, setNewText] = useState('');
  const addRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void window.todayApi.getToday().then(setFile);
    return window.todayApi.onToday(setFile);
  }, []);

  useEffect(() => {
    if (panelOpen) addRef.current?.focus();
  }, [panelOpen]);

  const submitNew = useCallback(async () => {
    const text = newText.trim();
    if (!text) return;
    setFile(await window.todayApi.addTask(text));
    setNewText('');
    addRef.current?.focus();
  }, [newText]);

  const items = file?.items ?? [];
  const upNext = file?.upNext ?? [];
  const today = file?.date ?? '';
  const remaining = useMemo(() => items.filter((i) => !i.done).length, [items]);

  const rowProps = (item: TodayItem, checkable: boolean) => ({
    item,
    today,
    checkable,
    // Up next rows are not in today's file yet, so there is nothing to rename
    // or delete there.
    editable: panelOpen && checkable,
    onToggle: async (done: boolean) => setFile(await window.todayApi.toggle(item.id, done)),
    onEdit: async (text: string) => setFile(await window.todayApi.editTask(item.id, text)),
    onDelete: async () => setFile(await window.todayApi.deleteTask(item.id))
  });

  return (
    <div className="card" ref={cardRef}>
      <header className="strip">
        <span className="strip-date">{now.toLocaleDateString(undefined, DAY_FMT)}</span>
        <span className="strip-time">
          {now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
        </span>
        <button type="button" className="strip-done" onClick={() => window.todayApi.hideWindow()}>
          Done
        </button>
      </header>

      <div className="content">
        <div className="title-row">
          <h1>Things to do Today</h1>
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

      </div>

      <div className="bottom">
        {panelOpen && (
          <div className="panel">
            <input
              ref={addRef}
              className="panel-input"
              placeholder="New task, Enter to add"
              value={newText}
              onChange={(e) => setNewText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void submitNew();
                if (e.key === 'Escape') {
                  setNewText('');
                  setPanelOpen(false);
                }
              }}
            />
            <div className="panel-hint">Double-click a task to rename it, ✕ deletes it.</div>
          </div>
        )}

        <div className="footer">
          <button
            type="button"
            className="pill"
            onClick={() => {
              setPanelOpen((open) => !open);
              setNewText('');
            }}
          >
            {panelOpen ? 'Close' : 'Add/Edit Task'}
          </button>
        </div>
      </div>
    </div>
  );
}
