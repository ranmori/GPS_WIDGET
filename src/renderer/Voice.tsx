import { useCallback, useEffect, useRef, useState } from 'react';

import { startCapture, type Capture } from '../shared/audio';
import type { DraftTask, VoiceNote } from '../shared/types';
import { addDays, dueLabel } from '../shared/format';

/**
 * Voice notes on the card: the box you talk into, and the review that turns
 * what you said into tasks.
 *
 * Windows does the listening — Win+H is its own voice typing, and it types
 * into any focused field — so this is an ordinary textarea. No microphone is
 * asked for and no audio is handled.
 *
 * The review is the point of the feature. The splitter guesses at the words,
 * at the date and at how urgent it sounded, and every guess is shown as a
 * filled-in suggestion you confirm, change or skip. Nothing reaches the plan
 * file until you say so, so a misheard "Friday" costs a tap rather than a
 * wrong task.
 */

/** The date chips, as the questions the review actually asks. */
function dueChoices(today: string): { label: string; value: string | undefined }[] {
  return [
    { label: 'No date', value: undefined },
    { label: 'Today', value: today },
    { label: 'Tomorrow', value: addDays(today, 1) },
    { label: 'This week', value: addDays(today, 7) }
  ];
}

const PRIORITIES = ['P1', 'P2', 'P3', 'P4', 'P5'];

/**
 * One candidate task, with the follow-up questions beside it. A draft arrives
 * with whatever was heard already selected.
 */
function DraftCard({
  draft,
  today,
  index,
  total,
  busy,
  onKeep,
  onSkip
}: {
  draft: DraftTask;
  today: string;
  index: number;
  total: number;
  busy: boolean;
  onKeep: (task: DraftTask) => void;
  onSkip: () => void;
}) {
  const [text, setText] = useState(draft.text);
  const [due, setDue] = useState<string | undefined>(draft.due);
  const [priority, setPriority] = useState<string | undefined>(draft.priority);
  const [picking, setPicking] = useState(false);

  // A new draft reuses this component, so its own suggestions have to load.
  useEffect(() => {
    setText(draft.text);
    setDue(draft.due);
    setPriority(draft.priority);
    setPicking(false);
  }, [draft]);

  const chips = dueChoices(today);
  const known = chips.some((c) => c.value === due);

  return (
    <div className="voice-draft">
      <div className="voice-draft-head">
        <span className="voice-step">
          Task {index + 1} of {total}
        </span>
        {draft.heard && <span className="voice-heard">heard “{draft.heard}”</span>}
      </div>

      <input
        className="panel-input"
        value={text}
        placeholder="Task"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && text.trim()) onKeep({ text: text.trim(), due, priority });
        }}
      />

      <div className="voice-question">When is it due?</div>
      <div className="voice-chips">
        {chips.map((chip) => (
          <button
            key={chip.label}
            type="button"
            className={`voice-chip${due === chip.value && !picking ? ' on' : ''}`}
            onClick={() => {
              setDue(chip.value);
              setPicking(false);
            }}
          >
            {chip.label}
          </button>
        ))}
        <button
          type="button"
          className={`voice-chip${picking || (due && !known) ? ' on' : ''}`}
          onClick={() => setPicking(true)}
        >
          Pick…
        </button>
        {(picking || (due && !known)) && (
          <input
            className="voice-date"
            type="date"
            value={due ?? ''}
            onChange={(e) => setDue(e.target.value || undefined)}
          />
        )}
      </div>
      <div className="voice-note-line">
        {due
          ? `Goes into your plan file, due ${dueLabel(due, today) ?? due}.`
          : 'Kept for today only — it goes at midnight.'}
      </div>

      <div className="voice-question">How urgent?</div>
      <div className="voice-chips">
        <button
          type="button"
          className={`voice-chip${!priority ? ' on' : ''}`}
          onClick={() => setPriority(undefined)}
        >
          Not set
        </button>
        {PRIORITIES.map((level) => (
          <button
            key={level}
            type="button"
            className={`voice-chip${priority === level ? ' on' : ''}`}
            onClick={() => setPriority(level)}
          >
            {level}
          </button>
        ))}
      </div>

      <div className="panel-actions">
        <button type="button" className="panel-ghost" disabled={busy} onClick={onSkip}>
          Skip
        </button>
        <button
          type="button"
          className="panel-save"
          disabled={busy || !text.trim()}
          onClick={() => onKeep({ text: text.trim(), due, priority })}
        >
          {busy ? 'Adding…' : 'Add task'}
        </button>
      </div>
    </div>
  );
}

/** The whole review of one recording, draft by draft. */
function Review({
  note,
  today,
  onAdd,
  onDone
}: {
  note: VoiceNote;
  today: string;
  onAdd: (task: DraftTask) => Promise<void>;
  onDone: (id: string) => void;
}) {
  const [at, setAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState(0);
  const [showText, setShowText] = useState(false);
  const drafts = note.drafts ?? [];

  // A different note means starting its review from the top.
  useEffect(() => {
    setAt(0);
    setAdded(0);
    setShowText(false);
  }, [note.id]);

  const step = () => setAt((n) => n + 1);

  if (at >= drafts.length) {
    return (
      <div className="voice-draft">
        <div className="voice-done">
          {added
            ? `${added} task${added > 1 ? 's' : ''} added.`
            : drafts.length
              ? 'Nothing added from that note.'
              : 'Nothing in that note looked like a task.'}
        </div>
        {note.cleaned && (
          <div className="voice-transcript">{note.cleaned}</div>
        )}
        <div className="panel-actions">
          <button type="button" className="panel-save" onClick={() => onDone(note.id)}>
            Done
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      <DraftCard
        draft={drafts[at]}
        today={today}
        index={at}
        total={drafts.length}
        busy={busy}
        onKeep={async (task) => {
          setBusy(true);
          try {
            await onAdd(task);
            setAdded((n) => n + 1);
            step();
          } finally {
            setBusy(false);
          }
        }}
        onSkip={step}
      />
      <button type="button" className="voice-link" onClick={() => setShowText((s) => !s)}>
        {showText ? 'Hide what you said' : 'Show what you said'}
      </button>
      {showText && <div className="voice-transcript">{note.text}</div>}
    </>
  );
}

/** The 🎤 in the header strip, with a badge for anything waiting. */
export function VoiceButton({
  waiting,
  open,
  onToggle
}: {
  waiting: number;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className="strip-mic"
      title="Talk out your tasks"
      aria-label="Talk out your tasks"
      aria-pressed={open}
      onClick={onToggle}
    >
      🎤
      {waiting > 0 && <span className="strip-badge">{waiting}</span>}
    </button>
  );
}

export interface VoicePanelProps {
  /** Today's date key, so a chip means the same day the card does. */
  today: string;
  notes: VoiceNote[];
  maxCharacters: number;
  onNotes: (notes: VoiceNote[]) => void;
  onAdd: (task: DraftTask) => Promise<void>;
  onOpen: (open: boolean) => void;
}

/**
 * The box you dictate into, and the review of whatever is waiting.
 *
 * A note from the phone is already split by the time it gets here, so the
 * review opens straight onto its first task.
 */
export function VoicePanel({
  today,
  notes,
  maxCharacters,
  onNotes,
  onAdd,
  onOpen
}: VoicePanelProps) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  /**
   * Why recording cannot be offered — with three states, not two:
   * `''` not asked yet, `null` the engine is ready, anything else the reason
   * it is not. Starting at `''` rather than `null` keeps the Record button
   * from appearing for an instant on open and then vanishing on machines
   * where the model is not installed.
   */
  const [engineProblem, setEngineProblem] = useState<string | null>('');
  const [recording, setRecording] = useState(false);
  const [working, setWorking] = useState(false);
  const capture = useRef<Capture | null>(null);
  const mic = useRef<MediaStream | null>(null);
  /** The live input level, 0..1, and the timer that samples it. */
  const [level, setLevel] = useState(0);
  const meter = useRef<number | null>(null);

  const stopMeter = useCallback(() => {
    if (meter.current !== null) window.clearInterval(meter.current);
    meter.current = null;
    setLevel(0);
  }, []);

  useEffect(() => {
    void window.todayApi.voiceEngine().then((r) => setEngineProblem(r.problem));
  }, []);

  /** Let go of the microphone, so Windows stops showing it as in use. */
  const releaseMic = useCallback(() => {
    mic.current?.getTracks().forEach((track) => track.stop());
    mic.current = null;
  }, []);

  // A card closed mid-recording must not leave the mic open, nor leave an
  // audio graph running behind it.
  useEffect(
    () => () => {
      capture.current?.cancel();
      capture.current = null;
      stopMeter();
      releaseMic();
    },
    [releaseMic, stopMeter]
  );

  const startRecording = useCallback(async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          // Let Windows ride the gain. A quiet speaker, or one sitting back
          // from a laptop microphone, is the usual reason a recording comes
          // back half-heard.
          autoGainControl: true
        }
      });
      mic.current = stream;
      const session = await startCapture(stream);
      capture.current = session;
      setRecording(true);

      // Drive the level meter while recording, so you can see it hearing you.
      const tick = window.setInterval(() => setLevel(session.level()), 100);
      meter.current = tick;
    } catch {
      stopMeter();
      releaseMic();
      setError('The microphone could not be opened — check Windows microphone permissions.');
    }
  }, [releaseMic, stopMeter]);

  const stopRecording = useCallback(async () => {
    const session = capture.current;
    capture.current = null;
    stopMeter();
    setRecording(false);
    if (!session) return;

    setWorking(true);
    try {
      const samples = await session.stop();
      releaseMic();
      const heard = await window.todayApi.transcribe(samples);
      if (heard.error) setError(heard.error);
      // Appended, not replaced: a second go adds to what is already there.
      else setText((had) => (had.trim() ? `${had.trim()} ${heard.text}` : heard.text));
    } catch (err) {
      releaseMic();
      setError(err instanceof Error ? err.message : 'That recording could not be read.');
    } finally {
      setWorking(false);
      box.current?.focus();
    }
  }, [releaseMic, stopMeter]);

  /** The note being reviewed: the oldest one waiting. */
  const note = notes[0];

  // Focused on open, because Win+H types into whatever has the caret: without
  // this you would press the hotkey and dictate into nothing.
  useEffect(() => {
    if (!note) box.current?.focus();
  }, [note]);

  const send = useCallback(async () => {
    const said = text.trim();
    if (!said) return;
    setBusy(true);
    setError(null);
    try {
      const result = await window.todayApi.addNote(said);
      if (result.error) setError(result.error);
      else {
        setText('');
        onNotes(await window.todayApi.listNotes());
      }
    } finally {
      setBusy(false);
    }
  }, [text, onNotes]);

  return (
    <div className="panel voice">
      <div className="panel-title">
        Voice note
        <button
          type="button"
          className="voice-close"
          title="Close — anything waiting stays until you review it"
          onClick={() => onOpen(false)}
        >
          ✕
        </button>
      </div>

      {note ? (
        <>
          {notes.length > 1 && (
            <div className="voice-live">
              {notes.length} notes waiting — this one first
              {note.from === 'phone' ? ', from your phone' : ''}
            </div>
          )}
          {notes.length === 1 && note.from === 'phone' && (
            <div className="voice-live">From your phone</div>
          )}
          <Review
            note={note}
            today={today}
            onAdd={onAdd}
            onDone={async (id) => {
              const left = await window.todayApi.discardNote(id);
              onNotes(left);
              if (!left.length) onOpen(false);
            }}
          />
        </>
      ) : (
        <>
          <textarea
            ref={box}
            className="panel-input voice-box"
            rows={3}
            maxLength={maxCharacters}
            placeholder={
              engineProblem === null ? 'Hit Record and talk, or press Win+H…' : 'Press Win+H and talk…'
            }
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              // Enter is a newline here: dictation puts whole sentences in, and
              // losing a paragraph to a stray Enter would be maddening.
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void send();
              if (e.key === 'Escape') onOpen(false);
            }}
          />
          {error && <div className="panel-error">{error}</div>}
          <div className="panel-actions">
            {engineProblem === null && (
              <button
                type="button"
                className={recording ? 'panel-ghost recording' : 'panel-ghost'}
                disabled={working || busy}
                title={
                  recording
                    ? 'Stop and write down what you said'
                    : 'Record here and transcribe it on this PC'
                }
                onClick={() => void (recording ? stopRecording() : startRecording())}
              >
                {working ? 'Listening…' : recording ? '◼ Stop' : '⏺ Record'}
              </button>
            )}
            {recording && (
              // A plain bar, because the useful question while talking is only
              // 'is it hearing me at all' — not what the waveform looks like.
              <span className="meter" title="How loudly it is hearing you">
                <span className="meter-fill" style={{ width: `${Math.min(100, level * 140)}%` }} />
              </span>
            )}
            <button
              type="button"
              className="panel-save"
              disabled={busy || recording || working || !text.trim()}
              onClick={() => void send()}
            >
              {busy ? 'Reading…' : 'Turn into tasks'}
            </button>
          </div>
          <div className="panel-hint">
            {engineProblem === null ? (
              <>
                <strong>Record</strong> captures here and transcribes on this PC — nothing is
                uploaded. <strong>Win+H</strong> is Windows' own voice typing, if you prefer it.
                Either way the words land in the box, so you can fix a mishearing first.
              </>
            ) : (
              <>
                <strong>Win+H</strong> is Windows' own voice typing — press it, talk, and the words
                land in the box above.
              </>
            )}{' '}
            Say it however it comes out: the filler words come out, it is split into separate
            tasks, and each one asks about its date and priority before it goes anywhere.
            Ctrl+Enter sends.
          </div>
          {engineProblem ? <div className="panel-hint">{engineProblem}</div> : null}
        </>
      )}
    </div>
  );
}
