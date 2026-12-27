import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer, type Socket } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { loadItems, picture } from './data';
import { demoGame, LENGTH, PATH, SPEED, VISITS } from './demo';
import { sceneOf } from './scene';
import { overlayView } from './view';

// Shows the overlay on this screen with the invented game. It never contacts League.
const { values } = parseArgs({ options: {
  compact: { type: 'boolean', default: false },
  /** Hold one moment of the invented game, in seconds, instead of playing it. */
  at: { type: 'string' },
} });
const held = values.at === undefined ? null : Number(values.at);
if (held !== null && !(held >= 0 && held <= LENGTH)) throw new Error(`--at takes seconds from 0 to ${LENGTH}`);
if (process.platform !== 'win32') throw new Error('The overlay window needs Windows');

const { version, items } = await loadItems([...PATH, ...VISITS.flatMap(visit => visit.buy)]);
const folder = fileURLToPath(new URL('../../outputs/overlay-icons/' + version + '/', import.meta.url));
await mkdir(folder, { recursive: true });
const icon = (id: number) => join(folder, id + '.png');
await Promise.all(Object.entries(items).map(async ([id, item]) => {
  if (!existsSync(icon(Number(id)))) await writeFile(icon(Number(id)), await picture(item.icon));
}));

const pipe = 'climbloop-overlay-' + randomBytes(12).toString('hex');
const connected = new Promise<Socket>(resolve => {
  const server = createServer(socket => { server.close(); resolve(socket); });
  server.listen('\\\\.\\pipe\\' + pipe);
});
const child = spawn(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
  ['-NoProfile', '-NonInteractive', '-Sta', '-ExecutionPolicy', 'Bypass', '-File', fileURLToPath(new URL('./window.ps1', import.meta.url)), '-Pipe', pipe],
  { stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true });
child.on('error', error => { console.error('Could not open the overlay: ' + error.message); process.exit(1); });
child.on('exit', code => process.exit(code ?? 1));

const socket = await connected;
socket.on('error', () => {}); // The window closed. Its exit ends the program.
console.log('Overlay open with an invented game. It does not contact League. Close this window to stop.');
const began = performance.now();
const tick = () => {
  const at = held ?? Math.min(LENGTH, Math.floor((performance.now() - began) / 1000 * SPEED));
  const view = overlayView(demoGame(at, items), PATH, items);
  if (view) {
    const scene = sceneOf(view, items, values.compact);
    const withIcon = <T extends { id: number }>(entry: T) => ({ ...entry, icon: icon(entry.id) });
    socket.write(JSON.stringify({ ...scene, path: scene.path.map(withIcon), parts: scene.parts.map(withIcon) }) + '\n');
  }
  if (held === null && at >= LENGTH) { clearInterval(timer); setTimeout(() => socket.end(), 8000); }
};
const timer = setInterval(tick, 250);
tick();
