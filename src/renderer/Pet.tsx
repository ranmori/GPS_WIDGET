import type { PetImages, PetSettings, TodayItem } from '../shared/types';

export type PetMood = 'idle' | 'pleased' | 'delighted';

/** Mood is derived from the list, never stored and never on a timer. */
export function petMood(items: TodayItem[]): PetMood {
  if (!items.length) return 'idle';
  const done = items.filter((i) => i.done).length;
  if (done === items.length) return 'delighted';
  return done > 0 ? 'pleased' : 'idle';
}

const STATE: Record<PetMood, string> = {
  idle: 'is waiting for you',
  pleased: 'is happy with you',
  delighted: 'is delighted — everything is done'
};

const label = (name: string, mood: PetMood) => `${name} ${STATE[mood]}`;

/**
 * The pet in the title row. Either your own picture from
 * %USERPROFILE%\gps-widget\data\pet\ or, with no picture there, Pip: pure
 * SVG, no sprite sheet, no network request.
 *
 * It holds a single static pose at rest — the only motion is one 620ms hop
 * played when `cheer` changes, which the browser composites once and then
 * drops. Nothing here animates, ticks or repaints while you are not checking
 * something off, whichever of the two is on screen.
 */
export default function Pet({
  mood,
  cheer,
  config,
  images
}: {
  mood: PetMood;
  cheer: number;
  config: PetSettings;
  images: PetImages;
}) {
  if (!config.enabled) return null;

  const size = config.size;
  const text = label(config.name, mood);
  const image = images[mood];

  return (
    // The key remounts the pet on every tick, so the one-shot hop replays
    // from the start without a timer or an animationend listener.
    <span
      key={cheer}
      className={`pet pet-${mood}${cheer ? ' cheer' : ''}`}
      role="img"
      aria-label={text}
      title={text}
      style={{ width: size, height: size }}
    >
      {image ? (
        // Your own picture. A still image, so there is nothing to animate
        // between hops; the hop below moves the whole image. 'natural' shows
        // all of it whatever its shape, 'circle' crops it to a round badge.
        <img
          className={`pet-body pet-${config.shape}`}
          src={image}
          width={size}
          height={size}
          alt=""
          draggable={false}
        />
      ) : (
        <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true">
          {/* sparkles: invisible at rest, shown only during the hop */}
          <g className="pet-sparks" fill="#f0883a">
            <path className="spark" d="M4 8 l1 2.6 2.6 1 -2.6 1 -1 2.6 -1 -2.6 -2.6 -1 2.6 -1z" />
            <path className="spark" d="M27 6 l.8 2 2 .8 -2 .8 -.8 2 -.8 -2 -2 -.8 2 -.8z" />
          </g>

          <g className="pet-body">
            {/* ears */}
            <path d="M8.8 12.8 L9.8 4.9 L15.2 9.8 Z" fill="#c2410c" />
            <path d="M23.2 12.8 L22.2 4.9 L16.8 9.8 Z" fill="#c2410c" />
            {/* body */}
            <ellipse cx="16" cy="19" rx="10" ry="9.5" fill="#f0883a" />
            {/* cheeks */}
            <ellipse className="pet-cheek" cx="9.5" cy="21.5" rx="2" ry="1.4" fill="#e2572a" />
            <ellipse className="pet-cheek" cx="22.5" cy="21.5" rx="2" ry="1.4" fill="#e2572a" />

            {/* eyes: open when working, happily shut when the list is clear */}
            {mood === 'delighted' ? (
              <g stroke="#3a1208" strokeWidth="1.6" strokeLinecap="round" fill="none">
                <path d="M10.6 18.4 q1.9 -2.4 3.8 0" />
                <path d="M17.6 18.4 q1.9 -2.4 3.8 0" />
              </g>
            ) : (
              <g fill="#3a1208">
                <circle cx="12.5" cy="18" r="1.7" />
                <circle cx="19.5" cy="18" r="1.7" />
              </g>
            )}

            {/* mouth: flat while waiting, a smile once something is ticked */}
            <path
              d={mood === 'idle' ? 'M14.4 22.4 h3.2' : 'M13.4 21.7 q2.6 2.7 5.2 0'}
              stroke="#3a1208"
              strokeWidth="1.5"
              strokeLinecap="round"
              fill="none"
            />
          </g>
        </svg>
      )}
    </span>
  );
}
