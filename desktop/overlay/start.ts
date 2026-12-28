import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { dirname } from 'node:path';

/** Starts the overlay beside the draft window. The channel closes it when this program ends. */
export function startOverlay(root: string, log: string, league: string) {
  mkdirSync(dirname(log), { recursive: true });
  const output = openSync(log, 'a');
  try {
    const child = spawn(process.execPath, ['--import', 'tsx', 'desktop/overlay/main.ts', '--live', '--league', league],
      { cwd: root, windowsHide: true, stdio: ['ignore', output, output, 'ipc'] });
    child.on('error', () => console.log('Could not start the in-game overlay.'));
    child.on('exit', () => console.log('The in-game overlay stopped. Its log is ' + log));
  } finally { closeSync(output); }
}
