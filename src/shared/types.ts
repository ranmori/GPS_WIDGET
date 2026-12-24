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
  /** An https link to open from the row, if the task has one. */
  link?: string;
  /** A small grey label beside the task, e.g. the interview prep type. */
  label?: string;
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
  /** https only; anything else is dropped at parse time. */
  link?: string;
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
  /** https link for every day this block appears. */
  link?: string;
  /** Fills {topic} in `text` for the given weekday. */
  topicByWeekday?: Partial<Record<Weekday, string>>;
}

/** The INTERVIEW PREP ROTATION section of a GPS file. */
export interface InterviewRotation {
  /** YYYY-MM-DD -> the question set for that day. */
  byDate: Record<string, { type: string; question: string }>;
  /** The fallback type for a day with no question of its own. */
  weekdayTypes: Partial<Record<Weekday, string>>;
}

/** Hand-pasted links, kept out of the GPS file so a rewrite cannot lose them. */
export interface OverridesFile {
  version: number;
  /** Today-item id ("gps:T-002", "recurring:leetcode") -> https link. */
  links: Record<string, string>;
}

export interface RecurringFile {
  version: number;
  blocks: RecurringBlock[];
}

/** Colours the card paints with. Every field is optional in the file. */
export interface ThemeSettings {
  /** The gradient strip, left to right: dark edge, accent, highlight, dark edge. */
  stripFrom: string;
  accentFrom: string;
  accentTo: string;
  stripTo: string;
  /** The card's body background. */
  cardBg: string;
  text: string;
  /** The 6px border around the card. */
  border: string;
}

export interface PetSettings {
  enabled: boolean;
  /** Used in the pet's tooltip and aria-label. */
  name: string;
  /** Rendered size in px. */
  size: number;
  /**
   * How your own picture is fitted: 'natural' shows all of it, whatever its
   * shape; 'circle' crops it to a round badge, which suits a square photo.
   */
  shape: 'natural' | 'circle';
}

/**
 * Phone access: a small HTTP server inside the app that serves a read-and-tick
 * page to a phone on the same network. Off by default — with it off the widget
 * opens no socket at all.
 */
export interface MobileSettings {
  enabled: boolean;
  port: number;
}

/** What the phone-access server is doing right now, as the card is told it. */
export interface MobileStatus {
  running: boolean;
  port: number | null;
  /** The address to open on the phone, token and all. */
  url: string | null;
  /** Why it is not running, if it tried and failed. */
  error: string | null;
}

/**
 * Voice notes: talk instead of typing, and have what you said turned into
 * tasks you confirm one at a time.
 *
 * The speech itself is done by the device you are already holding — the
 * keyboard's dictation on a phone, Win+H on Windows — so the widget never
 * handles audio, downloads an engine or makes a network call. What arrives
 * here is already text; the work is tidying it, splitting it and asking about
 * each piece.
 */
export interface VoiceSettings {
  enabled: boolean;
  /** A single dictation longer than this is refused rather than stored. */
  maxCharacters: number;
}

/** One thing you said, and the tasks it was split into. */
export interface VoiceNote {
  /** The timestamp it arrived under, e.g. "2026-12-20T143005". */
  id: string;
  /** An ISO timestamp, for ordering and for the review screen's heading. */
  at: string;
  /** Where it came from, so the card can say "from your phone". */
  from: 'card' | 'phone';
  /** Exactly what was dictated, kept so a bad split can be looked at. */
  text: string;
  /** The same thing with the filler words taken out. */
  cleaned: string;
  /** What the review screen opens on. */
  drafts: DraftTask[];
}

/** A task the splitter suggests, before the user has confirmed anything. */
export interface DraftTask {
  text: string;
  /** YYYY-MM-DD, if a date was heard. */
  due?: string;
  /** P1..P5, if urgency was heard. */
  priority?: string;
  /** The words the date or priority was read from, so the card can show them. */
  heard?: string;
}

/**
 * Whether Windows actually gave us the hotkey. A shortcut is handed to one
 * process at a time, so asking for one is a request, not a guarantee — and a
 * refusal is invisible unless it is said out loud.
 */
export interface ShortcutStatus {
  accelerator: string;
  ok: boolean;
  /** Why not, in words the card can show as-is. */
  error: string | null;
}

/** What Windows will actually launch at login, and whether it is still there. */
export interface StartupStatus {
  enabled: boolean;
  /** The program the login entry points at. */
  path: string;
  /** False when that program has been deleted or moved since. */
  ok: boolean;
  /** True when it is a development build rather than an installed app. */
  fromCheckout: boolean;
  /**
   * True when the built copy Windows will launch is older than the code in the
   * checkout — so a reboot would quietly start an out-of-date widget.
   */
  stale: boolean;
}

/** The two things that work outside the window, and so fail invisibly. */
export interface SystemStatus {
  shortcut: ShortcutStatus;
  startup: StartupStatus;
}

/** data/settings.json: everything a user can change without a rebuild. */
/**
 * Desktop reminders. The clock times already sit in recurring.json and reach
 * every generated day file; until now nothing ever acted on them.
 */
export interface ReminderSettings {
  enabled: boolean;
  /** Remind this many minutes before a block's start time. 0 means on the dot. */
  leadMinutes: number;
  /** Remind before each timed block in today's list. */
  blocks: boolean;
  /** One notification in the morning listing what is due today. */
  digest: boolean;
  /** When to send it, as HH:MM on a 24-hour clock. */
  digestAt: string;
}

export interface Settings {
  version: number;
  title: string;
  /** An Electron accelerator, e.g. "Control+Alt+T". */
  toggleShortcut: string;
  cardWidth: number;
  /** Cap on the card's height, as a percentage of the display's work area. */
  maxHeightPercent: number;
  launchAtLogin: boolean;
  alwaysOnTop: boolean;
  theme: ThemeSettings;
  pet: PetSettings;
  mobile: MobileSettings;
  voice: VoiceSettings;
  reminders: ReminderSettings;
}

/** A pet image per mood, as data URLs. Absent moods fall back to the SVG. */
export type PetImages = Partial<Record<'idle' | 'pleased' | 'delighted', string>>;

/** What the renderer gets: the settings, the pet images, and any file problems. */
export interface SettingsPayload {
  settings: Settings;
  petImages: PetImages;
  /** Fields that did not parse, shown in the card's warnings strip. */
  warnings: string[];
}

/**
 * The speech model's state, for the Settings panel.
 *
 * `received` and `total` are bytes. While downloading they are the progress so
 * far and the size of the whole model; when ready they are both its size on
 * disk, so one row can show either without a second shape.
 */
export interface ModelStatus {
  state: 'missing' | 'downloading' | 'ready';
  received: number;
  total: number;
  /** The file being fetched right now, so a long download says what it is doing. */
  file: string | null;
  error: string | null;
}

/**
 * Whether a newer version has been published, and how far its download got.
 *
 * `idle` covers both "not looked yet" and "nothing new", told apart by
 * `checkedAt`. A development run never leaves `unsupported`.
 */
export interface UpdateStatus {
  state: 'unsupported' | 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'error';
  /** The version on offer, when there is one. */
  version: string | null;
  /** The version running now. */
  current: string;
  /** Download progress, 0–100. */
  percent: number;
  /** When the last check finished, as an ISO string. */
  checkedAt: string | null;
  error: string | null;
}
