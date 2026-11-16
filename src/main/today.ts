import type {
  GpsTask,
  InterviewRotation,
  RecurringFile,
  TodayFile,
  TodayItem,
  Weekday
} from '../shared/types';
import { readOverrides, readRecurring, readToday, writeToday } from './store';
import { readGpsMonth, readGpsTasks, safeLink } from './gps';
import { addDays, toDateKey, toMonthKey, weekdayOf } from './dates';

/** The months a day's view can reach into: last month, this month, next month. */
function relevantMonths(date: string): string[] {
  const [y, m] = date.split('-').map(Number);
  return [
    toMonthKey(new Date(y, m - 2, 1)),
    toMonthKey(new Date(y, m - 1, 1)),
    toMonthKey(new Date(y, m, 1))
  ];
}

const INTERVIEW_BLOCK = 'interview-prep';

/**
 * The interview prep block carries the day's question from the rotation, with
 * its type as the label. A day with no entry falls back to the weekday type.
 */
function interviewText(
  rotation: InterviewRotation,
  day: Weekday,
  date: string
): { text: string; label?: string } {
  const entry = rotation.byDate[date];
  if (entry) return { text: `Interview prep: ${entry.question}`, label: entry.type };
  const type = rotation.weekdayTypes[day];
  return type ? { text: `Interview prep: ${type}`, label: type } : { text: 'Interview prep' };
}

function recurringItems(
  recurring: RecurringFile | null,
  rotation: InterviewRotation,
  day: Weekday,
  date: string
): TodayItem[] {
  if (!recurring) return [];
  return recurring.blocks
    .filter((block) => block.days.includes(day))
    .map((block) => {
      const topic = block.topicByWeekday?.[day];
      const base = topic
        ? block.text.replace('{topic}', topic)
        : block.text.replace(' {topic}', '');
      const interview = block.id === INTERVIEW_BLOCK ? interviewText(rotation, day, date) : null;
      return {
        id: `recurring:${block.id}`,
        text: interview?.text ?? base,
        label: interview?.label,
        done: false,
        source: 'recurring' as const,
        sourceId: block.id,
        due: date,
        overdue: false,
        time: block.time,
        minutes: block.minutes,
        link: safeLink(block.link)
      };
    });
}

function gpsItem(task: GpsTask, date: string): TodayItem {
  return {
    id: `gps:${task.id}`,
    text: task.text,
    done: task.done,
    source: 'gps',
    sourceId: task.id,
    due: task.due,
    priority: task.priority,
    track: task.track,
    overdue: task.due < date && !task.done,
    link: task.link
  };
}

const PRIORITY_RANK = (p?: string) => (p && /^P[1-5]$/.test(p) ? Number(p[1]) : 9);

/** Due date first, then priority: the order the plan itself implies. */
function byDueThenPriority(a: TodayItem, b: TodayItem): number {
  const due = (a.due ?? '').localeCompare(b.due ?? '');
  if (due !== 0) return due;
  const rank = PRIORITY_RANK(a.priority) - PRIORITY_RANK(b.priority);
  if (rank !== 0) return rank;
  if (a.time && b.time) return a.time.localeCompare(b.time);
  if (a.time !== b.time) return a.time ? -1 : 1;
  return (a.sourceId ?? '').localeCompare(b.sourceId ?? '');
}

/** Overdue work sits above the rest of the day. */
function sortItems(items: TodayItem[]): TodayItem[] {
  return [...items].sort((a, b) => {
    const aLate = Boolean(a.overdue);
    const bLate = Boolean(b.overdue);
    if (aLate !== bLate) return aLate ? -1 : 1;
    if (a.source !== b.source) {
      // GPS tasks are the plan; recurring blocks are the backdrop.
      if (a.source === 'manual' || b.source === 'manual') return a.source === 'manual' ? 1 : -1;
      if (a.source !== b.source) return a.source === 'gps' ? -1 : 1;
    }
    return byDueThenPriority(a, b);
  });
}

const UP_NEXT_DAYS = 2;

/**
 * Build today's view from data/gps/YYYY-MM.md plus recurring.json:
 *
 *   items   recurring blocks for this weekday, every GPS task due today, and
 *           any earlier GPS task still open (overdue)
 *   upNext  GPS tasks due within the next two days
 *
 * Checkbox state and hand-added tasks from the existing day file are kept.
 */
export function generateToday(date = toDateKey(), now = new Date()): TodayFile {
  const existing = readToday(date);
  const previous = new Map((existing?.items ?? []).map((item) => [item.id, item]));
  const months = relevantMonths(date);
  const parsed = months.map((month) => readGpsMonth(month));
  const tasks = readGpsTasks(months);
  const horizon = addDays(date, UP_NEXT_DAYS);
  const overrides = readOverrides().links;
  const rotation = {
    byDate: Object.assign({}, ...parsed.map((file) => file?.rotation.byDate ?? {})),
    weekdayTypes: Object.assign({}, ...parsed.map((file) => file?.rotation.weekdayTypes ?? {}))
  };

  const dueToday = tasks.filter((task) => task.due === date);
  const overdue = tasks.filter((task) => task.due < date && !task.done);
  // An overdue task ticked off earlier today stays visible until tomorrow.
  const finishedToday = tasks.filter(
    (task) => task.due < date && task.done && previous.has(`gps:${task.id}`)
  );

  const gps = [...overdue, ...finishedToday, ...dueToday].map((task) => gpsItem(task, date));

  const generated = [...recurringItems(readRecurring(), rotation, weekdayOf(now), date), ...gps].map(
    (item) => {
      const prior = previous.get(item.id);
      if (!prior) return item;
      // Text always comes from the source files, so an edited GPS line or a
      // new interview question replaces yesterday's wording. The GPS file owns
      // done-ness for its own tasks; the day file owns it for recurring ones.
      return item.source === 'gps' ? item : { ...item, done: prior.done };
    }
  );

  const manual = (existing?.items ?? []).filter((item) => item.source === 'manual');

  const upNext = tasks
    .filter((task) => !task.done && task.due > date && task.due <= horizon)
    .map((task) => ({ ...gpsItem(task, date), overdue: false }))
    .sort(byDueThenPriority);

  const warnings = parsed.flatMap(
    (file) => file?.unparsed.map((u) => `${file.month}.md:${u.line} ${u.text}`) ?? []
  );

  const withLinks = (list: TodayItem[]) =>
    list.map((item) => {
      const pasted = safeLink(overrides[item.id]);
      return pasted ? { ...item, link: pasted } : item;
    });

  const file: TodayFile = {
    date,
    generatedAt: now.toISOString(),
    items: withLinks([...sortItems(generated), ...manual]),
    upNext: withLinks(upNext),
    ...(warnings.length ? { warnings } : {})
  };
  writeToday(file);
  return file;
}

/** Today's file as it stands, generating it if this is the first look of the day. */
export function loadToday(date = toDateKey(), now = new Date()): TodayFile {
  const existing = readToday(date);
  // Older files predate upNext; rebuild rather than render a half-empty view.
  return existing && Array.isArray(existing.upNext) ? existing : generateToday(date, now);
}
