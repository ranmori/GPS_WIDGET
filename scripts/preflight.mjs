/**
 * Refuse to build while the widget is running out of the folder being rebuilt.
 *
 * Launch-at-login points at `release\win-unpacked\GPS Widget.exe`, so after a
 * reboot the widget is usually running from exactly the directory
 * electron-builder is about to empty. Windows will not let it delete a file
 * that is mapped into a live process, and what the build prints when that
 * happens is this:
 *
 *   ⨯ remove ...\d3dcompiler_47.dll: Access is denied.
 *   github.com/develar/go-fs-util.EnsureEmptyDir ...
 *
 * — a Go stack trace about a Direct3D DLL, which says nothing about the actual
 * problem or the one-line fix. Better to notice first and say so plainly.
 */
import { execFileSync } from 'node:child_process';

/**
 * Running image names that would hold the build's files open.
 *
 * `GPS Widget.exe` is the packaged app, which launch-at-login starts out of
 * release\win-unpacked. `electron.exe` is a development run — `npm run dev`,
 * or a stray one left behind by a script — which holds node_modules and dist
 * open. Both have caused a build to fail here with a Go stack trace about an
 * unrelated DLL, so both are worth catching before that happens.
 */
const NAMES = ['GPS Widget.exe', 'electron.exe'];

function running(name) {
  try {
    // tasklist is on every Windows and needs no elevation.
    const out = execFileSync('tasklist', ['/fi', `imagename eq ${name}`, '/nh'], {
      encoding: 'utf8'
    });
    return out.toLowerCase().includes(name.toLowerCase());
  } catch {
    // If we cannot tell, do not stand in the way of the build.
    return false;
  }
}

if (process.platform === 'win32') {
  const live = NAMES.filter(running);
  if (live.length) {
    console.error(
      [
        '',
        `Cannot build: ${live.join(', ')} ${live.length > 1 ? 'are' : 'is'} running and holding files this build replaces.`,
        '',
        'Quit the widget first — right-click its tray icon and choose Quit — and',
        'stop any `npm run dev` session. The widget starts with Windows, so it is',
        'probably running even if you never opened it today.',
        '',
        'To stop this coming up, install the app properly from',
        'release\\GPS Widget Setup <version>.exe. Launch-at-login then points at the',
        'installed copy instead of at the build output, and the two stop colliding.',
        ''
      ].join('\n')
    );
    process.exit(1);
  }
}
