import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { TodayFile, TodayItem } from '../shared/types';

const DAY_FMT: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long' };
const CHIP_FMT: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' };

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
  return dateFromKey(due).toLocaleDateString(undefined, CHIP_FMT);
}

/**
 * One timer for the whole widget, aligned to the next minute boundary and only
 * while the window is on screen. Hidden window, no timer.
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

/** Tell the main process how tall the content is, so the window fits it. */
function useFitWindow(deps: unknown): void {
  const frame = useRef<number | undefined>(undefined);

  useLayoutEffect(() => {
    const report = () => {
      frame.current = undefined;
      const height = document.documentElement.scrollHeight;
      if (height > 0) window.todayApi.setContentHeight(height);
    };
    // One measurement per render, on the next frame; no polling.
    if (frame.current === undefined) frame.current = window.requestAnimationFrame(report);
    return () => {
      if (frame.current !== undefined) window.cancelAnimationFrame(frame.current);
      frame.current = undefined;
    };
  }, [deps]);
}

function Chips({ item, today }: { item: TodayItem; today: string }) {
  const due = item.source === 'recurring' ? null : dueLabel(item.due, today);
  const bits: string[] = [];
  if (item.time) bits.push(item.time);
  else if (item.minutes) bits.push(`${item.minutes} min`);
  if (item.track) bits.push(item.track);
  if (!due && !item.priority && !bits.length) return null;

  return (
    <div className="meta">
      {due && <span className={`chip due${item.overdue ? ' overdue' : ''}`}>{due}</span>}
      {item.priority && <span className={`chip prio ${item.priority.toLowerCase()}`}>{item.priority}</span>}
      {bits.map((bit) => (
        <span key={bit} className="chip">
          {bit}
        </span>
      ))}
    </div>
  );
}

function Row({
  item,
  today,
  editing,
  onToggle,
  onEdit,
  onDelete
}: {
  item: TodayItem;
  today: string;
  editing: boolean;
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

  return (
    <li className={`row${item.done ? ' done' : ''}${item.overdue ? ' late' : ''}`}>
      <label className="check">
        <input
          type="checkbox"
          checked={item.done}
          onChange={(e) => onToggle(e.target.checked)}
          aria-label={item.text}
        />
        <span className="box" aria-hidden="true" />
      </label>

      {draft === null ? (
        <button
          type="button"
          className="text"
          onDoubleClick={() => setDraft(item.text)}
          title={item.sourceId ? `${item.sourceId} — double-click to edit` : 'Double-click to edit'}
        >
          <span className="label">{item.text}</span>
          <Chips item={item} today={today} />
        </button>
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

      {editing && draft === null && (
        <span className="row-actions">
          <button type="button" title="Edit" onClick={() => setDraft(item.text)}>
            ✎
          </button>
          <button type="button" title="Delete" className="danger" onClick={onDelete}>
            ✕
          </button>
        </span>
      )}
    </li>
  );
}

export default function App() {
  const now = useClock();
  const [file, setFile] = useState<TodayFile | null>(null);
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [newText, setNewText] = useState('');
  const addRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void window.todayApi.getToday().then(setFile);
    return window.todayApi.onToday(setFile);
  }, []);

  useEffect(() => {
    if (adding) addRef.current?.focus();
  }, [adding]);

  const submitNew = useCallback(async () => {
    const text = newText.trim();
    if (!text) {
      setAdding(false);
      return;
    }
    setFile(await window.todayApi.addTask(text));
    setNewText('');
  }, [newText]);

  const items = file?.items ?? [];
  const upNext = file?.upNext ?? [];
  const today = file?.date ?? '';
  const remaining = useMemo(() => items.filter((i) => !i.done).length, [items]);

  useFitWindow(`${items.length}:${upNext.length}:${adding}:${editing}:${remaining}`);

  const rowProps = (item: TodayItem) => ({
    item,
    today,
    editing,
    onToggle: async (done: boolean) => setFile(await window.todayApi.toggle(item.id, done)),
    onEdit: async (text: string) => setFile(await window.todayApi.editTask(item.id, text)),
    onDelete: async () => setFile(await window.todayApi.deleteTask(item.id))
  });

  return (
    <div className="shell">
      <header className="header">
        <div className="when">
          <div className="date">{now.toLocaleDateString(undefined, DAY_FMT)}</div>
          <div className="time">
            {now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
          </div>
        </div>
        <button type="button" className="done-btn" onClick={() => window.todayApi.hideWindow()}>
          Done
        </button>
      </header>

      <div className="title-row">
        <h1>Things to do Today</h1>
        <span className="count">
          {remaining ? `${remaining} left` : items.length ? 'all clear' : 'nothing yet'}
        </span>
      </div>

      <div className="scroll">
        <ul className="list">
          {items.map((item) => (
            <Row key={item.id} {...rowProps(item)} />
          ))}
          {!items.length && <li className="empty">No tasks for today yet.</li>}
        </ul>

        {upNext.length > 0 && (
          <>
            <h2 className="section">Up next</h2>
            <ul className="list up-next">
              {upNext.map((item) => (
                <Row key={item.id} {...rowProps(item)} />
              ))}
            </ul>
          </>
        )}

        {file?.warnings?.length ? (
          <p className="warning" title={file.warnings.join('\n')}>
            {file.warnings.length} line{file.warnings.length > 1 ? 's' : ''} in the GPS file did not
            parse
          </p>
        ) : null}
      </div>

      <footer className="footer">
        {adding ? (
          <input
            ref={addRef}
            className="add-input"
            placeholder="New task, Enter to save"
            value={newText}
            onChange={(e) => setNewText(e.target.value)}
            onBlur={() => void submitNew().then(() => setAdding(false))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void submitNew();
              if (e.key === 'Escape') {
                setNewText('');
                setAdding(false);
              }
            }}
          />
        ) : (
          <>
            <button
              type="button"
              className={`ghost${editing ? ' active' : ''}`}
              onClick={() => setEditing((v) => !v)}
            >
              {editing ? 'Done editing' : 'Edit'}
            </button>
            <button type="button" className="add-btn" onClick={() => setAdding(true)}>
              + Add Task
            </button>
          </>
        )}
      </footer>
    </div>
  );
}
