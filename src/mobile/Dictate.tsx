import { useCallback, useEffect, useRef, useState } from 'react';
import { count, list, put, remove } from './queue';

/**
 * Talking your tasks into the phone.
 *
 * Your phone's keyboard already turns speech into text, on the phone itself,
 * and better than anything this widget could ship — so this is just a text box
 * you fill with the keyboard's mic button. No microphone permission is asked
 * for, no audio is uploaded, and nothing has to be installed.
 *
 * The PC is only reachable on your own Wi-Fi, and the point is to talk while
 * you are out, so a note goes into the outbox first and is sent when the PC can
 * be reached. The card does the splitting and asks the follow-up questions:
 * that is where your plan files are, and where there is room for them.
 */
export default function Dictate({
  maxCharacters,
  reachable
}: {
  maxCharacters: number;
  /** Whether the PC answered recently; the outbox is only flushed when it did. */
  reachable: boolean;
}) {
  const [text, setText] = useState('');
  const [waiting, setWaiting] = useState(count());
  const [said, setSaid] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const sending = useRef(false);
  const box = useRef<HTMLTextAreaElement>(null);

  const refresh = useCallback(() => setWaiting(count()), []);

  /**
   * Send whatever is in the outbox, oldest first. A note is only dropped once
   * the PC has answered, so a drop-out means it is offered again rather than
   * lost; a refusal — a note the PC will never accept — drops it, or it would
   * be retried for ever.
   */
  const flush = useCallback(async () => {
    if (sending.current) return;
    sending.current = true;
    try {
      for (const note of list()) {
        try {
          const res = await fetch('/api/note', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: note.text })
          });
          if (res.ok) {
            remove(note.at);
            setSaid('Sent — the tasks are waiting on your PC');
            setError(null);
          } else if (res.status === 400) {
            remove(note.at);
            const body = (await res.json().catch(() => ({}))) as { error?: string };
            setError(body.error ?? 'That note was refused');
          } else {
            // Off, asleep, or not signed in: keep it and try later.
            break;
          }
        } catch {
          break;
        }
      }
    } finally {
      sending.current = false;
      refresh();
    }
  }, [refresh]);

  // Send on load, when the PC becomes reachable, and when the phone comes back
  // onto a network.
  useEffect(() => {
    if (reachable) void flush();
  }, [reachable, flush]);

  useEffect(() => {
    const online = () => void flush();
    window.addEventListener('online', online);
    return () => window.removeEventListener('online', online);
  }, [flush]);

  // The keyboard types into whatever has the caret, so the box takes focus as
  // it opens: otherwise you would tap the mic and dictate into nothing.
  useEffect(() => {
    if (open) box.current?.focus();
  }, [open]);

  const keep = useCallback(() => {
    const said = text.trim();
    if (!said) return;
    if (said.length > maxCharacters) {
      setError(`That is longer than ${maxCharacters} characters`);
      return;
    }
    put(said);
    setText('');
    setError(null);
    setSaid('Saved on this phone');
    setOpen(false);
    refresh();
    void flush();
  }, [text, maxCharacters, refresh, flush]);

  if (!open) {
    return (
      <section className="recorder">
        <button type="button" className="record" onClick={() => setOpen(true)}>
          🎤 Talk out your tasks
        </button>
        {waiting > 0 && (
          <div className="rec-line">
            {waiting} note{waiting > 1 ? 's' : ''} waiting to send
            {reachable ? '…' : ' — they go when you are back on your Wi-Fi'}
          </div>
        )}
        {said && !error && !waiting && <div className="rec-line">{said}</div>}
        {error && <div className="rec-line warn">{error}</div>}
      </section>
    );
  }

  return (
    <section className="recorder">
      <textarea
        ref={box}
        className="dictate-box"
        rows={4}
        maxLength={maxCharacters}
        placeholder="Tap the mic on your keyboard and talk…"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="dictate-row">
        <button
          type="button"
          className="dictate-cancel"
          onClick={() => {
            setOpen(false);
            setText('');
          }}
        >
          Cancel
        </button>
        <button type="button" className="record send" disabled={!text.trim()} onClick={keep}>
          Send
        </button>
      </div>
      {error && <div className="rec-line warn">{error}</div>}
      <div className="rec-line quiet">
        Say it however it comes out. The PC takes the filler words out, splits it into separate
        tasks and asks you about each one.
      </div>
    </section>
  );
}
