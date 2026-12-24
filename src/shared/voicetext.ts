import type { DraftTask } from './types';
import { addDays, dateFromKey, toDateKey } from './format';

/**
 * Turning what you said into a list of candidate tasks.
 *
 * Everything here is pure: text in, text out, with today's date passed in
 * rather than read from the clock. That is deliberate — it is the part most
 * likely to get something wrong, so it has to be readable and checkable on its
 * own, and nothing it returns is written anywhere until the review screen says
 * so.
 */

/**
 * Words people say while thinking. Removed only as whole words, so "like" goes
 * but "likely" stays, and "right" goes only as "right?" — never in "the right
 * file".
 */
const FILLERS = [
  'um',
  'uh',
  'uhm',
  'erm',
  'er',
  'ah',
  'hmm',
  'mm',
  'mhm',
  'like',
  'basically',
  'actually',
  'literally',
  'honestly',
  'obviously',
  'essentially'
];

/** Fillers that are several words long. */
const FILLER_PHRASES = [
  'you know',
  'i mean',
  'sort of',
  'kind of',
  'i guess',
  'or something',
  'or whatever',
  'if that makes sense',
  'let me think',
  'let me see',
  'what else'
];

/**
 * Some dictation writes non-speech as a bracketed note: (laughs), *coughs*.
 * None of it is anything you meant to say.
 */
const NON_SPEECH = /[[(*][^\])*]{0,40}[\])*]/g;

/** The run-up people put in front of a task. */
const LEAD_INS = [
  'i need to',
  'i have to',
  'i should',
  'i must',
  'i want to',
  'i ought to',
  'i gotta',
  'i have got to',
  "i've got to",
  'i need',
  'remind me to',
  'remind me',
  'don\u2019t forget to',
  "don't forget to",
  'do not forget to',
  'make sure to',
  'make sure i',
  'note to self',
  'todo',
  'to do',
  'i also need to',
  'also i need to',
  'then i need to',
  'and i need to'
];

/** Where one task tends to end and the next begin. */
const CONNECTIVES = [
  'and then',
  'and also',
  'after that',
  'and after that',
  'next up',
  'and next',
  'also',
  'plus',
  'oh and',
  'and oh',
  'another thing',
  'one more thing',
  'as well as that',
  // "and" followed by a run-up is a new task, where a bare "and" is usually
  // still the same one ("bread and milk").
  ...LEAD_INS.filter((lead) => lead.startsWith('i ') || lead.startsWith('remind')).map(
    (lead) => `and ${lead}`
  ),
  'and make sure to',
  "and don't forget to"
];

/**
 * The noises a sentence starts with before it gets to the point. Taken off
 * before the run-up, so "so I need to…" loses both.
 */
const DISCOURSE_RE =
  /^\s*(?:so|and|but|then|ok|okay|alright|right|well|yeah|yep|anyway|now)\b[\s,]*/i;

/**
 * What is left pointing at nothing once urgency words have been removed from
 * the end: "book the dentist, that one's" → "book the dentist".
 *
 * The comma is required. Without it this would eat the object of a perfectly
 * good task — "ship it", "fix it" — and leave a one-word fragment.
 */
const DANGLING_RE = /\s*,\s*(?:that(?: one)?|this(?: one)?|it|they)(?:'s| is| are)?\s*[.,;:]*$/i;

const WEEKDAY_NAMES = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday'
];

const NUMBER_WORDS: Record<string, number> = {
  a: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  fourteen: 14
};

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A whole-word, case-insensitive pattern for any of the phrases given. */
function anyOf(phrases: string[], flags = 'gi'): RegExp {
  const body = phrases
    .slice()
    .sort((a, b) => b.length - a.length)
    .map(escape)
    .join('|');
  return new RegExp(`\\b(?:${body})\\b`, flags);
}

const FILLER_RE = anyOf([...FILLER_PHRASES, ...FILLERS]);
const LEAD_IN_RE = new RegExp(`^\\s*(?:${LEAD_INS.map(escape).join('|')})\\b[\\s,]*`, 'i');
const CONNECTIVE_RE = anyOf(CONNECTIVES);

/**
 * Tidy up what the spacing and punctuation look like after words have been cut
 * out of the middle of a sentence.
 */
function tidy(text: string): string {
  return text
    .replace(/[ \t]+/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/([,;:])(?=\S)/g, '$1 ')
    .replace(/(?:^|(?<=[.!?]\s))\s*[,;:]+\s*/g, '')
    .replace(/\s*,\s*(?=,)/g, '')
    .replace(/,\s*([.!?])/g, '$1')
    .replace(/^[\s,;:.]+/, '')
    .replace(/\s+$/, '')
    .trim();
}

const sentenceCase = (text: string): string =>
  text ? text[0].toUpperCase() + text.slice(1) : text;

/**
 * Take the filler words out, drop any bracketed aside a dictation engine adds,
 * and collapse the stutters ("the the", "I I") that come of thinking aloud.
 */
export function cleanTranscript(raw: string): string {
  if (!raw) return '';
  let text = raw.replace(/\r\n/g, '\n').replace(NON_SPEECH, ' ');
  // Whisper writes one line per segment; they are one piece of speech.
  text = text.replace(/\s*\n+\s*/g, ' ');
  text = text.replace(/\bright\?/gi, ' ');
  text = text.replace(FILLER_RE, ' ');
  // A doubled word, however it is capitalised: "the the", "I I", "book book".
  text = text.replace(/\b(\w+)(\s+\1\b)+/gi, '$1');
  return tidy(text);
}

/** Monday-first index of a weekday name, or -1. */
const weekdayIndex = (name: string): number => WEEKDAY_NAMES.indexOf(name.toLowerCase());

/** The next date on or after `today` that falls on `weekday` (0 = Sunday). */
function nextWeekday(today: string, weekday: number, allowToday: boolean): string {
  const from = dateFromKey(today).getDay();
  let ahead = (weekday - from + 7) % 7;
  if (ahead === 0 && !allowToday) ahead = 7;
  return addDays(today, ahead);
}

/** The last day of the month `today` is in. */
function endOfMonth(today: string): string {
  const d = dateFromKey(today);
  return toDateKey(new Date(d.getFullYear(), d.getMonth() + 1, 0));
}

/** Friday of the week `today` is in — or next Friday if it has gone by. */
function endOfWeek(today: string): string {
  return nextWeekday(today, 5, true);
}

interface Found {
  /** What the words meant. */
  value: string;
  /** The exact words, so the review screen can show what it heard. */
  heard: string;
  /** The text with those words removed. */
  rest: string;
}

/**
 * Pull a spoken date out of a task line. Only the phrases people actually say
 * out loud are understood; anything else is left alone and the task simply
 * arrives without a date, which the review screen then asks about.
 */
export function findDue(text: string, today: string): Found | null {
  const patterns: { re: RegExp; due: (m: RegExpMatchArray) => string | null }[] = [
    { re: /\b(?:by |on |for )?the day after tomorrow\b/i, due: () => addDays(today, 2) },
    { re: /\b(?:by |on |for )?tomorrow(?: morning| afternoon| evening| night)?\b/i, due: () => addDays(today, 1) },
    { re: /\b(?:by |on |for )?(?:today|tonight|this morning|this afternoon|this evening)\b/i, due: () => today },
    {
      re: /\bin (a|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fourteen|\d{1,2}) (day|days|week|weeks)\b/i,
      due: (m) => {
        const n = NUMBER_WORDS[m[1].toLowerCase()] ?? Number(m[1]);
        if (!Number.isFinite(n) || n <= 0) return null;
        return addDays(today, m[2].toLowerCase().startsWith('week') ? n * 7 : n);
      }
    },
    {
      re: /\b(?:by |at |before )?the end of (?:the |this )?month\b/i,
      due: () => endOfMonth(today)
    },
    {
      re: /\b(?:by |at |before )?the end of (?:the |this )?week\b/i,
      due: () => endOfWeek(today)
    },
    { re: /\b(?:by |on |for |in )?next week\b/i, due: () => nextWeekday(today, 1, false) },
    { re: /\b(?:by |on |for )?this week\b/i, due: () => endOfWeek(today) },
    {
      re: new RegExp(
        `\\b(?:by |on |for )?(next |this )?(${WEEKDAY_NAMES.join('|')})\\b`,
        'i'
      ),
      due: (m) => {
        const day = weekdayIndex(m[2]);
        if (day === -1) return null;
        // "this Friday" can mean today; "next Friday" never does.
        const next = /next/i.test(m[1] ?? '');
        const date = nextWeekday(today, day, !next);
        return next && date === nextWeekday(today, day, true) && /next/i.test(m[1] ?? '')
          ? addDays(date, date === today ? 7 : 0)
          : date;
      }
    },
    {
      // "on the 24th", "by the 3rd"
      re: /\b(?:by |on |before )(?:the )?(\d{1,2})(?:st|nd|rd|th)\b/i,
      due: (m) => {
        const day = Number(m[1]);
        if (day < 1 || day > 31) return null;
        const d = dateFromKey(today);
        const thisMonth = new Date(d.getFullYear(), d.getMonth(), day);
        // A day that has already gone by means the next month's one.
        const target =
          thisMonth.getMonth() !== d.getMonth() || toDateKey(thisMonth) < today
            ? new Date(d.getFullYear(), d.getMonth() + 1, day)
            : thisMonth;
        return target.getDate() === day ? toDateKey(target) : null;
      }
    },
    { re: /\b(\d{4}-\d{2}-\d{2})\b/, due: (m) => m[1] }
  ];

  for (const { re, due } of patterns) {
    const match = re.exec(text);
    if (!match) continue;
    const value = due(match);
    if (!value) continue;
    return {
      value,
      heard: match[0].trim(),
      rest: tidy(text.slice(0, match.index) + ' ' + text.slice(match.index + match[0].length))
    };
  }
  return null;
}

/** Pull spoken urgency out of a task line, the same way. */
export function findPriority(text: string): Found | null {
  const patterns: [RegExp, string][] = [
    [/\b(?:this is |that's |that is |it's |it is )?(?:really |very |super )?urgent\b/i, 'P1'],
    [/\basap\b/i, 'P1'],
    [/\btop priority\b/i, 'P1'],
    [/\bfirst thing\b/i, 'P1'],
    [/\bcritical\b/i, 'P1'],
    [/\bhigh priority\b/i, 'P2'],
    [/\b(?:really |very )?important\b/i, 'P2'],
    [/\blow priority\b/i, 'P4'],
    [/\bwhen (?:i|I) (?:get|have) (?:a|the) chance\b/i, 'P4'],
    [/\bno rush\b/i, 'P4'],
    [/\bsome ?time\b/i, 'P4'],
    [/\bwhenever\b/i, 'P4'],
    [/\bP([1-5])\b/, '']
  ];

  for (const [re, level] of patterns) {
    const match = re.exec(text);
    if (!match) continue;
    const value = level || `P${match[1]}`;
    return {
      value,
      heard: match[0].trim(),
      rest: tidy(text.slice(0, match.index) + ' ' + text.slice(match.index + match[0].length))
    };
  }
  return null;
}

/**
 * A bare "and" is usually one task ("bread and milk"), but two tasks when each
 * half carries a time of its own: "email Dana tomorrow and call Sam on Friday".
 * Splitting only when *both* halves have one keeps the shopping list together.
 */
function splitOnBareAnd(piece: string, today: string): string[] {
  const at = piece.search(/\s+and\s+/i);
  if (at === -1) return [piece];
  const match = /\s+and\s+/i.exec(piece.slice(at));
  if (!match) return [piece];
  const left = piece.slice(0, at).trim();
  const right = piece.slice(at + match[0].length).trim();
  if (left.split(/\s+/).length < 3 || right.split(/\s+/).length < 3) return [piece];
  if (!findDue(left, today) || !findDue(right, today)) return [piece];
  // The right-hand side may hold a third task, so keep going.
  return [left, ...splitOnBareAnd(right, today)];
}

/** Split on sentence ends first, then on the words that join two tasks. */
function pieces(text: string, today: string): string[] {
  const out: string[] = [];
  for (const sentence of text.split(/(?<=[.!?])\s+/)) {
    const trimmed = sentence.trim();
    if (!trimmed) continue;
    // A connective only splits when there is something on both sides of it, so
    // "Also, email Dana" loses its "Also" rather than becoming two tasks.
    let last = 0;
    const parts: string[] = [];
    CONNECTIVE_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = CONNECTIVE_RE.exec(trimmed))) {
      const before = trimmed.slice(last, match.index).trim();
      if (before) parts.push(before);
      // A connective that carries a run-up with it ("and I should") keeps the
      // run-up, so the next task is recognised and stripped rather than
      // starting mid-sentence. "and also" carries nothing and goes whole.
      const lead = /^and\s+(.*)$/i.exec(match[0]);
      const keep = lead && LEAD_IN_RE.test(lead[1]) ? lead[1].length : 0;
      last = match.index + match[0].length - keep;
    }
    const tail = trimmed.slice(last).trim();
    if (tail) parts.push(tail);
    for (const part of parts) out.push(...splitOnBareAnd(part, today));
  }
  return out;
}

/** Words that do not make a task on their own. */
const isFragment = (text: string): boolean => {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length >= 3) return false;
  // Two words are enough when they read as an instruction: "Call Dana".
  return !(words.length === 2 && /^[a-z]+$/i.test(words[0]));
};

/**
 * Turn cleaned speech into the list the review screen opens on: one candidate
 * task per thing said, with any date or urgency heard lifted out of the words
 * and offered as a suggestion.
 */
export function splitTasks(cleaned: string, today: string): DraftTask[] {
  const drafts: DraftTask[] = [];
  const seen = new Set<string>();

  for (const piece of pieces(cleaned, today)) {
    // Tidy first: a piece cut after a connective can start on a comma, and the
    // run-up is only recognised at the very start of the text.
    let text = tidy(piece);
    // Both can be stacked: "so I need to, and remind me to…".
    for (let i = 0; i < 4; i++) {
      const stripped = tidy(text.replace(DISCOURSE_RE, '').replace(LEAD_IN_RE, ''));
      if (stripped === text) break;
      text = stripped;
    }
    text = text.replace(/[.;,]+$/, '');

    const heard: string[] = [];
    const due = findDue(text, today);
    if (due) {
      text = due.rest;
      heard.push(due.heard);
    }
    const priority = findPriority(text);
    if (priority) {
      text = priority.rest;
      heard.push(priority.heard);
    }

    text = tidy(text).replace(/[.;,]+$/, '');
    // "that one's", "it's" and friends are left pointing at nothing once the
    // urgency words they referred to have been taken out.
    text = tidy(text.replace(DANGLING_RE, '')).replace(/[.;,]+$/, '');
    text = tidy(text.replace(DISCOURSE_RE, '').replace(LEAD_IN_RE, ''));
    if (!text || isFragment(text)) continue;

    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    drafts.push({
      text: sentenceCase(text),
      due: due?.value,
      priority: priority?.value,
      heard: heard.length ? heard.join(', ') : undefined
    });
  }

  return drafts;
}

/** The whole text side of a note, in one call: clean it, then split it. */
export function draftsFrom(transcript: string, today: string): {
  cleaned: string;
  drafts: DraftTask[];
} {
  const cleaned = cleanTranscript(transcript);
  return { cleaned, drafts: splitTasks(cleaned, today) };
}
