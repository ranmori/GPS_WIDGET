export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

export type ItemSource = 'recurring' | 'gps' | 'manual';

/** One line in the Today checklist. */
export interface TodayItem {
  id: string;
  text: string;
  done: boolean;
  source: ItemSource;
  /** Task id in the GPS file (T-001) or block id in recurring.json. */
  sourceId?: string;
  /** YYYY-MM-DD */
  due?: string;
  /** P1..P5 */
  priority?: string;
  track?: string;
  /** e.g. "13:00-14:30" */
  time?: string;
  minutes?: number;
  /** Due date is before today and still open. */
  overdue?: boolean;
}

export interface TodayFile {
  /** YYYY-MM-DD */
  date: string;
  generatedAt: string;
  /** Recurring blocks, GPS tasks due today, and overdue GPS tasks. */
  items: TodayItem[];
  /** GPS tasks due in the next two days. */
  upNext: TodayItem[];
  /** Checklist lines in the GPS file that did not parse. */
  warnings?: string[];
}

/** A task line parsed out of data/gps/YYYY-MM.md. */
export interface GpsTask {
  id: string;
  text: string;
  /** YYYY-MM-DD */
  due: string;
  /** P1..P5 */
  priority?: string;
  track?: string;
  done: boolean;
  /** YYYY-MM of the file it came from. */
  month: string;
  /** 1-based line number in that file. */
  line: number;
}

export interface WindowState {
  x?: number;
  y?: number;
  width: number;
  height: number;
  /** True once the user has dragged the window themselves. */
  moved: boolean;
  /** Off by default: the widget should not sit over whatever you are using. */
  alwaysOnTop?: boolean;
}

export interface WeekTask {
  id: string;
  text: string;
  /** YYYY-MM-DD */
  due: string;
  priority?: string;
  track?: string;
  done?: boolean;
  /** Free-form note, e.g. "carried over from W46". */
  note?: string;
}

export interface WeekFile {
  /** e.g. "2026-W47" */
  week: string;
  /** YYYY-MM-DD (Monday) */
  start: string;
  /** YYYY-MM-DD (Sunday) */
  end: string;
  source?: string;
  tasks: WeekTask[];
  /** Items the planner wants seen rather than silently dropped. */
  flagged?: { id: string; text: string; reason: string }[];
  notes?: string[];
}

export interface RecurringBlock {
  id: string;
  text: string;
  days: Weekday[];
  time?: string;
  minutes?: number;
  /** Fills {topic} in `text` for the given weekday. */
  topicByWeekday?: Partial<Record<Weekday, string>>;
}

export interface RecurringFile {
  version: number;
  blocks: RecurringBlock[];
}
