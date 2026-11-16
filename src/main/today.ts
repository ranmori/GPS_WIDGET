import type { RecurringFile, TodayFile, TodayItem, WeekFile, Weekday } from '../shared/types';
import { readRecurring, readToday, readWeek, writeToday } from './store';
import { toDateKey, toWeekKey, weekdayOf } from './dates';

function recurringItems(recurring: RecurringFile | null, day: Weekday, date: string): TodayItem[] {
  if (!recurring) return [];
  return recurring.blocks
    .filter((block) => block.days.includes(day))
    .map((block) => {
      const topic = block.topicByWeekday?.[day];
      const text = topic ? block.text.replace('{topic}', topic) : block.text.replace(' {topic}', '');
      return {
        id: `recurring:${block.id}`,
        text,
        done: false,
        source: 'recurring' as const,
        sourceId: block.id,
        due: date,
        overdue: false,
        time: block.time,
        minutes: block.minutes
      };
    });
}

/** Week tasks due today or already overdue, excluding ones marked done. */
function weekItems(week: WeekFile | null, date: string): TodayItem[] {
  if (!week) return [];
  return week.tasks
    .filter((task) => !task.done && task.due <= date)
    .map((task) => ({
      id: `week:${task.id}`,
      text: task.text,
      done: false,
      source: 'week' as const,
      sourceId: task.id,
      due: task.due,
      priority: task.priority,
      track: task.track,
      overdue: task.due < date
    }));
}

const PRIORITY_RANK = (p?: string) => (p && /^P[1-5]$/.test(p) ? Number(p[1]) : 9);

function sortItems(items: TodayItem[]): TodayItem[] {
  return [...items].sort((a, b) => {
    const aLate = Boolean(a.overdue), bLate = Boolean(b.overdue);
    if (aLate !== bLate) return aLate ? -1 : 1;
    const rank = PRIORITY_RANK(a.priority) - PRIORITY_RANK(b.priority);
    if (rank !== 0) return rank;
    if (a.time && b.time) return a.time.localeCompare(b.time);
    if (a.time !== b.time) return a.time ? -1 : 1;
    return 0;
  });
}

/**
 * Build today's list from recurring.json plus this week's tasks due today or
 * overdue. Existing checkbox state, edited text and manual items are kept.
 */
export function generateToday(date = toDateKey(), now = new Date()): TodayFile {
  const existing = readToday(date);
  const previous = new Map((existing?.items ?? []).map((item) => [item.id, item]));

  const generated = [
    ...recurringItems(readRecurring(), weekdayOf(now), date),
    ...weekItems(readWeek(toWeekKey(now)), date)
  ].map((item) => {
    const prior = previous.get(item.id);
    return prior ? { ...item, done: prior.done, text: prior.text } : item;
  });

  const generatedIds = new Set(generated.map((item) => item.id));
  const manual = (existing?.items ?? []).filter(
    (item) => item.source === 'manual' || !generatedIds.has(item.id)
  );
  // Items whose source line disappeared are kept only if hand-made.
  const kept = manual.filter((item) => item.source === 'manual');

  const file: TodayFile = {
    date,
    generatedAt: now.toISOString(),
    items: [...sortItems(generated), ...kept]
  };
  writeToday(file);
  return file;
}

/** Today's file as it stands, generating it if this is the first look of the day. */
export function loadToday(date = toDateKey(), now = new Date()): TodayFile {
  return readToday(date) ?? generateToday(date, now);
}
