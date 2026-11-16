import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TodayFile, TodayItem } from '../shared/types';

const DAY_FMT: Intl.DateTimeFormatOptions = {
  weekday: 'long',
  day: 'numeric',
  month: 'long'
};

function useClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

function Meta({ item }: { item: TodayItem }) {
  const bits: string[] = [];
  if (item.time) bits.push(item.time);
  else if (item.minutes) bits.push(`${item.minutes} min`);
  if (item.priority) bits.push(item.priority);
  if (item.track) bits.push(item.track);
  if (!bits.length && !item.overdue) return null;
  return (
    <div className="meta">
      {item.overdue && <span className="badge overdue">overdue · due {item.due}</span>}
      {bits.map((bit) => (
        <span key={bit} className="badge">
          {bit}
        </span>
      ))}
    </div>
  );
}

function Row({
  item,
  editing,
  onToggle,
  onEdit,
  onDelete
}: {
  item: TodayItem;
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
    <li className={`row${item.done ? ' done' : ''}`}>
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
          title="Double-click to edit"
        >
          <span className="label">{item.text}</span>
          <Meta item={item} />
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
  const remaining = useMemo(() => items.filter((i) => !i.done).length, [items]);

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

      <ul className="list">
        {items.map((item) => (
          <Row
            key={item.id}
            item={item}
            editing={editing}
            onToggle={async (done) => setFile(await window.todayApi.toggle(item.id, done))}
            onEdit={async (text) => setFile(await window.todayApi.editTask(item.id, text))}
            onDelete={async () => setFile(await window.todayApi.deleteTask(item.id))}
          />
        ))}
        {!items.length && <li className="empty">No tasks for today yet.</li>}
      </ul>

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
