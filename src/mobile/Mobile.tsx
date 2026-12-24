import { useCallback, useEffect, useRef, useState } from 'react';
import type { ThemeSettings, TodayFile, TodayItem } from '../shared/types';
import { DAY_FMT, dateFromKey, dueLabel } from '../shared/format';
import Dictate from './Dictate';

/**
 * The phone view: today's list, and ticking it off. Nothing else — adding,
 * editing and the settings live on the desktop card, where there is room for
 * them and where the files actually are.
 */

interface Config {
  title: string;
  theme: ThemeSettings;
  date: string;
  /** Whether the PC is taking voice notes at all. */
  voice?: boolean;
  maxCharacters?: number;
}

type Link = 'loading' | 'live' | 'polling' | 'denied' | 'offline';

const ask = async (path: string, init?: RequestInit): Promise<Response> =>
  fetch(path, { credentials: 'same-origin', cache: 'no-store', ...init });

/** Re-poll this often while the event stream is down. */
const POLL_MS = 30_000;

function Pill({ kind, children }: { kind: string; children: React.ReactNode }) {
  return <span className={`pill ${kind}`}>{children}</span>;
}

function Row({
  item,
  today,
  busy,
  onToggle
}: {
  item: TodayItem;
  today: string;
  busy: boolean;
  onToggle?: (done: boolean) => void;
}) {
  const due = item.source === 'recurring' ? null : dueLabel(item.due, today);
  return (
    <li className={`row${item.done ? ' done' : ''}${item.overdue ? ' late' : ''}`}>
      {/* The whole row is the tap target, not just the box. */}
      <label className="tap">
        <input
          type="checkbox"
          checked={item.done}
          disabled={!onToggle || busy}
          onChange={(e) => onToggle?.(e.target.checked)}
        />
        <span className="box" aria-hidden="true" />
        <span className="body">
          <span className="text">{item.text}</span>
          <span className="meta">
            {item.time && <Pill kind="time">{item.time}</Pill>}
            {item.priority && <Pill kind="prio">{item.priority}</Pill>}
            {due && <Pill kind={item.overdue ? 'late' : 'due'}>{due}</Pill>}
            {item.label && <Pill kind="tag">{item.label}</Pill>}
          </span>
        </span>
      </label>
      {/* Already filtered to https in the main process, so it is safe to link. */}
      {item.link && (
        <a className="link" href={item.link} target="_blank" rel="noreferrer noopener">
          Open
        </a>
      )}
    </li>
  );
}

export default function Mobile() {
  const [file, setFile] = useState<TodayFile | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const [link, setLink] = useState<Link>('loading');
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [showNext, setShowNext] = useState(false);

  const load = useCallback(async () => {
    try {
      const [today, conf] = await Promise.all([ask('/api/today'), ask('/api/config')]);
      if (today.status === 401 || conf.status === 401) {
        setLink('denied');
        return;
      }
      if (!today.ok || !conf.ok) throw new Error(String(today.status));
      setFile((await today.json()) as TodayFile);
      setConfig((await conf.json()) as Config);
      setLink((current) => (current === 'live' ? current : 'polling'));
    } catch {
      setLink('offline');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /** The widget pushes every change; polling is only the fallback. */
  useEffect(() => {
    let stream: EventSource | null = null;
    let retry: number | undefined;

    const open = () => {
      stream = new EventSource('/api/events', { withCredentials: true });
      stream.addEventListener('open', () => setLink('live'));
      stream.addEventListener('today', (event) => {
        setFile(JSON.parse((event as MessageEvent<string>).data) as TodayFile);
        setLink('live');
      });
      stream.addEventListener('error', () => {
        stream?.close();
        stream = null;
        setLink((current) => (current === 'denied' ? current : 'polling'));
        // Ask once, straight away: if the PC has gone to sleep the page says so
        // within a second rather than showing yesterday's list for half a minute.
        void load();
        // And keep trying, so it comes back on its own when the PC wakes.
        retry = window.setTimeout(open, 5_000);
      });
    };

    open();
    return () => {
      if (retry !== undefined) window.clearTimeout(retry);
      stream?.close();
    };
  }, [load]);

  /** A phone sleeps mid-stream, so take a fresh look whenever it comes back. */
  useEffect(() => {
    const wake = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    return () => {
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
    };
  }, [load]);

  const polling = link === 'polling' || link === 'offline';
  useEffect(() => {
    if (!polling) return;
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [polling, load]);

  /** The theme the card is using, so the two read as one thing. */
  const theme = config?.theme;
  useEffect(() => {
    if (!theme) return;
    const root = document.documentElement.style;
    root.setProperty('--body', theme.cardBg);
    root.setProperty('--text', theme.text);
    root.setProperty('--accent-from', theme.accentFrom);
    root.setProperty('--accent-to', theme.accentTo);
    root.setProperty('--strip-from', theme.stripFrom);
    root.setProperty('--strip-to', theme.stripTo);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.stripFrom);
  }, [theme]);

  /** Flip it now, tell the PC, and put it back if the PC disagreed. */
  const toggle = useCallback(async (item: TodayItem, done: boolean) => {
    setBusy(item.id);
    setFailed(false);
    setFile((current) =>
      current
        ? {
            ...current,
            items: current.items.map((i) =>
              i.id === item.id ? { ...i, done, overdue: done ? false : i.overdue } : i
            )
          }
        : current
    );
    try {
      const res = await ask('/api/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: item.id, done })
      });
      if (!res.ok) throw new Error(String(res.status));
      setFile((await res.json()) as TodayFile);
    } catch {
      setFailed(true);
      // Take the truth from the PC rather than leaving a tick that did not save.
      await load();
    } finally {
      setBusy(null);
    }
  }, [load]);

  const retryRef = useRef(load);
  retryRef.current = load;

  if (link === 'denied') {
    return (
      <main className="shell">
        <div className="notice">
          <h1>Not signed in</h1>
          <p>
            Open the link from the widget on your PC: Settings → Phone access → Copy link. The
            link holds the key, so it has to be opened once on this phone.
          </p>
        </div>
      </main>
    );
  }

  if (!file || !config) {
    return (
      <main className="shell">
        <div className="notice">
          {link === 'offline' ? (
            <>
              <h1>Can't reach the widget</h1>
              <p>
                The PC has to be awake and on the same Wi-Fi. Nothing shown here would be current,
                so nothing is shown.
              </p>
              <button type="button" onClick={() => void retryRef.current()}>
                Try again
              </button>
            </>
          ) : (
            <p className="quiet">Loading…</p>
          )}
        </div>
      </main>
    );
  }

  const items = file.items;
  const remaining = items.filter((i) => !i.done).length;

  return (
    <main className="shell">
      <header className="strip">
        <div className="day">{dateFromKey(file.date).toLocaleDateString(undefined, DAY_FMT)}</div>
        <h1>{config.title}</h1>
        <div className="count">
          {remaining ? `${remaining} to go` : items.length ? 'All done' : 'Nothing scheduled'}
        </div>
      </header>

      {link === 'offline' && (
        <div className="banner">Not connected — this list may be out of date.</div>
      )}
      {failed && <div className="banner warn">That did not save. The list below is the PC's.</div>}

      {config.voice && (
        <Dictate
          maxCharacters={config.maxCharacters ?? 4000}
          reachable={link === 'live' || link === 'polling'}
        />
      )}

      <ul className="list">
        {items.map((item) => (
          <Row
            key={item.id}
            item={item}
            today={file.date}
            busy={busy === item.id}
            onToggle={(done) => void toggle(item, done)}
          />
        ))}
        {!items.length && <li className="empty">Nothing scheduled today.</li>}
      </ul>

      {file.upNext.length > 0 && (
        <section className="next">
          <button type="button" className="section" onClick={() => setShowNext((on) => !on)}>
            Up next ({file.upNext.length}) {showNext ? '▾' : '▸'}
          </button>
          {showNext && (
            <ul className="list dim">
              {file.upNext.map((item) => (
                <Row key={item.id} item={item} today={file.date} busy={false} />
              ))}
            </ul>
          )}
        </section>
      )}

      {file.warnings?.length ? (
        <div className="banner warn">
          {file.warnings.length} line{file.warnings.length > 1 ? 's' : ''} in the GPS file did not
          parse — fix it on the PC.
        </div>
      ) : null}

      <footer className="foot">
        Ticks are saved straight into your plan on the PC.
        {link === 'live' ? ' Live.' : ' Checking every 30s.'}
      </footer>
    </main>
  );
}
