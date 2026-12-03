import fs from 'fs';
import path from 'path';
import { app, screen } from 'electron';
import type { WindowState } from '../shared/types';

const MARGIN = 16;
const DEFAULT_WIDTH = 380;
const DEFAULT_HEIGHT = 420;

const stateFile = () => path.join(app.getPath('userData'), 'window-state.json');

export function loadState(): WindowState {
  try {
    const raw = fs.readFileSync(stateFile(), 'utf8');
    const parsed = JSON.parse(raw) as Partial<WindowState>;
    return {
      x: typeof parsed.x === 'number' ? parsed.x : undefined,
      y: typeof parsed.y === 'number' ? parsed.y : undefined,
      width: typeof parsed.width === 'number' ? parsed.width : DEFAULT_WIDTH,
      height: typeof parsed.height === 'number' ? parsed.height : DEFAULT_HEIGHT,
      moved: Boolean(parsed.moved),
      alwaysOnTop: Boolean(parsed.alwaysOnTop)
    };
  } catch {
    return { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, moved: false };
  }
}

export function saveState(state: WindowState): void {
  try {
    fs.mkdirSync(path.dirname(stateFile()), { recursive: true });
    fs.writeFileSync(stateFile(), `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  } catch (err) {
    console.error('[window] could not save position:', err);
  }
}

/** Top right of the primary display's work area, inside a 16px margin. */
export function defaultBounds(width: number, height: number) {
  const { workArea } = screen.getPrimaryDisplay();
  return {
    x: workArea.x + workArea.width - width - MARGIN,
    y: workArea.y + MARGIN,
    width,
    height
  };
}

/** A remembered position is only usable if it still lands on a display. */
export function isOnScreen(x: number, y: number, width: number): boolean {
  return screen.getAllDisplays().some(({ workArea }) => {
    const visibleX = x + width - 40 > workArea.x && x + 40 < workArea.x + workArea.width;
    const visibleY = y >= workArea.y - 8 && y < workArea.y + workArea.height - 40;
    return visibleX && visibleY;
  });
}

/**
 * A share of the work area of the display the window sits on — 60% unless
 * settings.json says otherwise.
 */
export function maxHeightFor(bounds: Electron.Rectangle, percent = 60): number {
  return Math.round((screen.getDisplayMatching(bounds).workArea.height * percent) / 100);
}

/** Content height, clamped to that maximum. */
export function clampHeight(
  requested: number,
  bounds: Electron.Rectangle,
  percent = 60
): number {
  return Math.max(120, Math.min(Math.ceil(requested), maxHeightFor(bounds, percent)));
}
