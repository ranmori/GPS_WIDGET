import { Notification, app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { ReminderSettings, TodayFile, TodayItem } from '../shared/types';
import { toDateKey } from './dates';

/**
 * Desktop reminders, driven by the clock times already in the plan.
 *
 * Every timed block in recurring.json carries a `time` such as "09:00-09:15",
 * and generate() copies it into each day file. Until now that was decoration:
 * the card displayed it and nothing ever acted on it, so a 09:00 block only
 * happened if you happened to look. This turns those times into notifications,
 * plus one morning digest of what the day holds.
 *
 * Nothing here invents a schedule. A block with no `time` — the interview
 * question of the day, which is deliberately "inside the learning slot" — gets
 * no reminder, because the plan does not say when it is.
 */

/**
 * Checked on a timer rather than scheduled with one setTimeout per reminder.
 *
 * A timer armed at 23:00 for 09:00 the next morning does not survive the
 * machine sleeping: Windows suspends the process, and the timer fires late by
 * however long the machine was out, or not at all. Comparing the wall clock
 * every half minute costs nothing and cannot drift, because it never trusts
 * its own arithmetic about how much time has passed.
 */
const TICK_MS = 30_000;

/**
 * How late a reminder may be and still be worth sending.
 *
 * If the machine was asleep at 09:00 and wakes at 14:00, the 09:00 block is
 * long gone and a notification for it is noise, so it is marked sent without
 * being shown. Ten minutes is slightly under the shortest block in the plan
 * (15 minutes), so a reminder is only ever shown while its block could still
 * be started.
 */
const GRACE_MS = 10 * 60_000;

export interface ReminderDeps {
  /** Read live, so turning reminders off in Settings takes effect at once. */
  settings: () => ReminderSettings;
  /** Today's generated list — the same one the card shows. */
  today: () => TodayFile | null;
  /** Bring the card up when a notification is clicked. */
  onClick: () => void;
  /**
   * How a reminder is delivered. Left out in production, where it is a desktop
   * notification; supplied by the tests, because Electron's Notification is a
   * non-configurable export that cannot be stubbed from outside, and a
   * schedule that cannot be observed is a schedule that cannot be trusted.
   */
  notify?: (item: { title: string; body: string }) => void;
}

interface Due {
  /** Unique per day, so each reminder is sent at most once. */
  key: string;
  at: number;
  title: string;
  body: string;
  /**
   * Still worth sending long after its moment.
   *
   * False for a block: a nudge for 09:00 is noise at 14:00. True for the
   * morning summary, which describes the whole day — switching the PC on at
   * ten should still tell you what the day holds, not swallow it because
   * eight o'clock went by while the machine was off.
   */
  lateOk?: boolean;
}

let deps: ReminderDeps | null = null;
let timer: NodeJS.Timeout | null = null;
let sent = new Set<string>();
let day = '';

/**
 * What has already been announced today, kept across restarts.
 *
 * Needed because the morning summary is allowed to arrive late: without this,
 * every restart of the widget would find the summary unsent and send it again,
 * so four restarts in a day meant four summaries.
 *
 * It lives in userData, beside window-state.json, not in the data folder. It
 * is runtime bookkeeping rather than part of the plan, and the data folder is
 * watched — a write there would set off a full regenerate of the day on every
 * notification.
 */
const stateFile = () => path.join(app.getPath('userData'), 'reminders-sent.json');

function loadSent(): void {
  try {
    const raw = JSON.parse(fs.readFileSync(stateFile(), 'utf8')) as {
      date?: string;
      sent?: string[];
    };
    // Yesterday's record says nothing about today.
    if (raw.date === day && Array.isArray(raw.sent)) sent = new Set(raw.sent);
  } catch {
    // No file, or an unreadable one: start the day with a clean record. A
    // reminder sent twice is a far smaller problem than a crash on startup.
  }
}

function saveSent(): void {
  try {
    const file = stateFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ date: day, sent: [...sent] }), 'utf8');
  } catch (err) {
    console.error('[reminders] could not record what was sent:', err);
  }
}

/** Local wall-clock ms for "HH:MM" on the given day. */
function atTime(date: Date, hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), h, m, 0, 0).getTime();
}

/** The start side of a block's "09:00-09:15", or null if it has no time. */
function startOf(item: TodayItem): string | null {
  const time = item.time?.trim();
  if (!time) return null;
  const start = time.split('-')[0]?.trim();
  return start && /^([01]\d|2[0-3]):([0-5]\d)$/.test(start) ? start : null;
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Everything that should be announced today, with the moment to announce it. */
function planFor(now: Date): Due[] {
  const s = deps?.settings();
  const file = deps?.today();
  if (!s?.enabled || !file) return [];

  const due: Due[] = [];
  const lead = s.leadMinutes * 60_000;

  if (s.blocks) {
    for (const item of file.items) {
      // An item already ticked off needs no reminder: the point of it has
      // passed, and nagging about finished work is how people turn these off.
      if (item.done) continue;
      const start = startOf(item);
      if (!start) continue;
      const when = atTime(now, start) - lead;
      const label = s.leadMinutes > 0 ? `starts in ${plural(s.leadMinutes, 'minute')}` : 'starts now';
      due.push({
        key: `block:${item.id}`,
        at: when,
        title: item.text,
        body: item.time ? `${item.time} — ${label}` : label
      });
    }
  }

  if (s.digest) {
    const open = file.items.filter((i) => !i.done);
    const tasks = open.filter((i) => i.source !== 'recurring');
    const overdue = tasks.filter((i) => i.overdue);
    const blocks = open.filter((i) => i.source === 'recurring');

    const parts: string[] = [];
    if (tasks.length) parts.push(plural(tasks.length, 'task'));
    if (blocks.length) parts.push(plural(blocks.length, 'block'));
    const head = parts.length ? parts.join(' and ') : 'Nothing open';
    const tail = overdue.length ? `, ${overdue.length} overdue` : '';

    due.push({
      key: 'digest',
      at: atTime(now, s.digestAt),
      lateOk: true,
      title: `Today: ${head}${tail}`,
      // The first few by name is more use than a count alone, and the body of
      // a Windows notification has room for about this much.
      // Tasks first: a block is at a fixed time and will announce itself, so
      // the part you might otherwise miss goes where it will be read.
      body: [...tasks, ...blocks]
        .slice(0, 4)
        .map((i) => i.text)
        .join(' · ')
    });
  }

  return due;
}

function show(item: Due): void {
  if (deps?.notify) {
    deps.notify({ title: item.title, body: item.body });
    return;
  }
  if (!Notification.isSupported()) return;
  const note = new Notification({ title: item.title, body: item.body, silent: false });
  note.on('click', () => deps?.onClick());
  note.show();
}

function tick(): void {
  if (!deps) return;
  const now = new Date();
  // The widget's own local date key, the one every other file is named with.
  // Not toISOString(), whose day is UTC: the block times below are read as
  // local, so a UTC day key would put late evenings and early mornings on the
  // wrong day and let yesterday's record suppress today's reminders.
  const today = toDateKey(now);

  // A new day: nothing sent yesterday should block anything today.
  if (today !== day) {
    day = today;
    sent = new Set();
    loadSent();
  }

  const stamp = now.getTime();
  let changed = false;
  for (const item of planFor(now)) {
    const key = `${day}|${item.key}`;
    if (sent.has(key) || stamp < item.at) continue;
    sent.add(key);
    changed = true;
    // Too late to be useful: record it as handled, say nothing. This is the
    // case that fires after the machine has been asleep.
    if (!item.lateOk && stamp - item.at > GRACE_MS) continue;
    show(item);
  }
  if (changed) saveSent();
}

/**
 * Begin watching the clock.
 *
 * The first tick runs immediately, which also seeds the sent set: everything
 * already past by more than the grace window is quietly marked handled, so
 * starting the widget at two in the afternoon does not fire the whole morning
 * at once.
 */
export function startReminders(next: ReminderDeps): void {
  deps = next;
  stopReminders();
  tick();
  timer = setInterval(tick, TICK_MS);
  // Reminders must never be the reason the app stays awake.
  timer.unref?.();
}

export function stopReminders(): void {
  if (timer) clearInterval(timer);
  timer = null;
}

/**
 * Re-check now rather than at the next tick.
 *
 * Called when the plan or the settings change, so ticking a block off stops
 * its reminder, and turning reminders on starts them, without a wait.
 */
export function refreshReminders(): void {
  if (deps) tick();
}
