import fs from 'fs';
import path from 'path';
import type { GpsTask, InterviewRotation, Weekday } from '../shared/types';
import { gpsPath } from './paths';
import { markSelfWrite } from './store';

/** `- [ ] T-001 | task | due: 2026-11-17 | P2 | ai | link: https://...` */
const TASK_LINE =
  /^(\s*)-\s*\[( |x|X)\]\s*([A-Za-z][\w-]*)\s*\|\s*(.+?)\s*\|\s*due:\s*(\d{4}-\d{2}-\d{2})\s*(?:\|\s*(P[1-5])\s*)?(?:\|(?!\s*link:)\s*([^|]+?)\s*)?(?:\|\s*link:\s*(\S+)\s*)?$/;

/** `- 2026-11-17 | SYSTEM DESIGN | Design a rate limiter` */
const ROTATION_LINE = /^\s*-\s*(\d{4}-\d{2}-\d{2})\s*\|\s*([^|]+?)\s*\|\s*(.+?)\s*$/;

const WEEKDAY_WORDS: Record<string, Weekday> = {
  mon: 'mon',
  tue: 'tue',
  wed: 'wed',
  thu: 'thu',
  fri: 'fri',
  sat: 'sat',
  sun: 'sun'
};

/**
 * Only https links are ever handed on. Anything else — http, file, a
 * javascript: URL, a bare word — is dropped.
 */
export function safeLink(value: string | undefined | null): string | undefined {
  if (!value) return undefined;
  const text = value.trim();
  if (!text) return undefined;
  try {
    return new URL(text).protocol === 'https:' ? text : undefined;
  } catch {
    return undefined;
  }
}

export interface ParsedGps {
  month: string;
  file: string;
  tasks: GpsTask[];
  /** The INTERVIEW PREP ROTATION section, if the file has one. */
  rotation: InterviewRotation;
  /** Lines that look like tasks but could not be parsed — surfaced, never dropped. */
  unparsed: { line: number; text: string }[];
}

/**
 * Parse the INTERVIEW PREP ROTATION section: a "Weekday types:" line and one
 * dated question per line. Everything outside that section is ignored.
 */
export function parseRotation(text: string): InterviewRotation {
  const byDate: Record<string, { type: string; question: string }> = {};
  const weekdayTypes: Partial<Record<Weekday, string>> = {};
  let inSection = false;

  for (const raw of text.split(/\r?\n/)) {
    if (/^#{1,6}\s/.test(raw)) {
      inSection = /interview prep rotation/i.test(raw);
      continue;
    }
    if (!inSection) continue;

    const types = /^\s*weekday types:\s*(.+?)\.?\s*$/i.exec(raw);
    if (types) {
      for (const part of types[1].split(',')) {
        const entry = /^\s*([A-Za-z]{3})[a-z]*\s+(.+?)\s*$/.exec(part);
        const day = entry && WEEKDAY_WORDS[entry[1].toLowerCase()];
        if (day) weekdayTypes[day] = entry[2];
      }
      continue;
    }

    const line = ROTATION_LINE.exec(raw);
    if (line) byDate[line[1]] = { type: line[2], question: line[3] };
  }

  return { byDate, weekdayTypes };
}

export function parseGpsText(text: string, month: string, file: string): ParsedGps {
  const tasks: GpsTask[] = [];
  const unparsed: { line: number; text: string }[] = [];
  const seen = new Set<string>();

  text.split(/\r?\n/).forEach((raw, index) => {
    const match = TASK_LINE.exec(raw);
    if (!match) {
      // A checklist line that does not fit the format is worth seeing.
      if (/^\s*-\s*\[( |x|X)\]/.test(raw)) unparsed.push({ line: index + 1, text: raw.trim() });
      return;
    }
    const [, , box, id, taskText, due, priority, track, link] = match;
    if (seen.has(id)) {
      unparsed.push({ line: index + 1, text: `duplicate id ${id}: ${raw.trim()}` });
      return;
    }
    seen.add(id);
    tasks.push({
      id,
      text: taskText,
      due,
      priority: priority || undefined,
      track: track?.trim() || undefined,
      link: safeLink(link),
      done: box.toLowerCase() === 'x',
      month,
      line: index + 1
    });
  });

  return { month, file, tasks, rotation: parseRotation(text), unparsed };
}

export function readGpsMonth(month: string): ParsedGps | null {
  const file = gpsPath(month);
  if (!fs.existsSync(file)) return null;
  try {
    return parseGpsText(fs.readFileSync(file, 'utf8'), month, file);
  } catch (err) {
    console.error(`[gps] could not read ${file}:`, err);
    return null;
  }
}

/**
 * Every GPS task from the months given, later months overriding earlier ones
 * if an id somehow appears twice.
 */
export function readGpsTasks(months: string[]): GpsTask[] {
  const byId = new Map<string, GpsTask>();
  for (const month of months) {
    for (const task of readGpsMonth(month)?.tasks ?? []) byId.set(task.id, task);
  }
  return [...byId.values()];
}

/**
 * Tick or untick a task's checkbox in its monthly file, leaving every other
 * character of the file alone. The GPS file is the source of truth, so a task
 * finished today is still finished tomorrow.
 */
export function setGpsTaskDone(task: GpsTask, done: boolean): boolean {
  const file = gpsPath(task.month);
  if (!fs.existsSync(file)) return false;
  const text = fs.readFileSync(file, 'utf8');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const index = lines.findIndex((line) => {
    const match = TASK_LINE.exec(line);
    return match?.[3] === task.id;
  });
  if (index === -1) return false;
  const updated = lines[index].replace(/\[( |x|X)\]/, done ? '[x]' : '[ ]');
  if (updated === lines[index]) return false;
  lines[index] = updated;
  const tmp = `${file}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(tmp, lines.join(eol), 'utf8');
  fs.renameSync(tmp, file);
  markSelfWrite(file);
  return true;
}
