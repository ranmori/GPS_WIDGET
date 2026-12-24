/**
 * The phone's outbox.
 *
 * Phone access only reaches the PC over your own Wi-Fi, and the whole point of
 * talking to the widget is that you do it while you are out. So a note is kept
 * on the phone first and sent afterwards — on the next load, when the network
 * comes back, or when the event stream reconnects. Nothing is lost because you
 * were on the bus.
 *
 * A dictation is a few hundred characters, so localStorage is the right size
 * of tool: synchronous, survives the tab being closed, and needs no upgrade
 * dance.
 */

const KEY = 'gpsw-notes';

export interface QueuedNote {
  /** When it was dictated, which is also the order it is sent in. */
  at: number;
  text: string;
}

/** Everything waiting, oldest first. A broken value is thrown away, not thrown. */
export function list(): QueuedNote[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const all = JSON.parse(raw) as unknown;
    if (!Array.isArray(all)) return [];
    return all
      .filter(
        (n): n is QueuedNote =>
          Boolean(n) && typeof (n as QueuedNote).text === 'string' && typeof (n as QueuedNote).at === 'number'
      )
      .sort((a, b) => a.at - b.at);
  } catch {
    // A phone with storage blocked should still be able to tick things off.
    return [];
  }
}

function save(notes: QueuedNote[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(notes));
  } catch {
    // Out of room, or storage refused: the caller is told by count() not moving.
  }
}

/** Keep a note until it has been sent. */
export function put(text: string): void {
  const notes = list();
  // Two notes inside the same millisecond would share a key.
  let at = Date.now();
  while (notes.some((n) => n.at === at)) at += 1;
  notes.push({ at, text });
  save(notes);
}

export function remove(at: number): void {
  save(list().filter((n) => n.at !== at));
}

export const count = (): number => list().length;
