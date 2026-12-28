import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer, type Socket } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RIOT_NOTICE } from '../../lib/notice';
import { picture } from './data';
import type { Items } from './items';
import type { Scene } from './scene';

const root = fileURLToPath(new URL('../../', import.meta.url));

const NOTICE_MS = 60_000;

export type OverlayWindow = { draw(scene: Scene): Promise<void>; close(): void; closed: Promise<number> };

/** Opens the click-through window. Item pictures are saved once per patch. */
export async function openOverlay(version: string, items: Items): Promise<OverlayWindow> {
  const folder = join(root, 'outputs', 'overlay-icons', version);
  await mkdir(folder, { recursive: true });
  const icon = async (id: number) => {
    const file = join(folder, id + '.png');
    if (!existsSync(file)) await writeFile(file, await picture(items[id].icon));
    return file;
  };
  const withIcons = <T extends { id: number }>(entries: T[]) =>
    Promise.all(entries.map(async entry => ({ ...entry, icon: await icon(entry.id) })));

  const pipe = 'climbloop-overlay-' + randomBytes(12).toString('hex');
  const server = createServer();
  const connected = new Promise<Socket>(resolve => server.once('connection', resolve));
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen('\\\\.\\pipe\\' + pipe, resolve); });
  const child = spawn(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Sta', '-ExecutionPolicy', 'Bypass', '-File', join(root, 'desktop', 'overlay', 'window.ps1'), '-Pipe', pipe],
    { stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true });
  const closed = new Promise<number>(resolve => {
    child.on('error', () => resolve(1));
    child.on('exit', code => resolve(code ?? 1));
  });
  const socket = await Promise.race([connected, closed.then(() => null)]);
  server.close();
  if (!socket) throw new Error('The overlay window did not open');
  const opened = performance.now();
  socket.on('error', () => {}); // The window closed. `closed` reports it.
  return {
    draw: async scene => {
      // Shown for the first minute only. The draft window keeps it in view.
      const notice = performance.now() - opened < NOTICE_MS ? RIOT_NOTICE : '';
      const line = { ...scene, notice, path: await withIcons(scene.path), parts: await withIcons(scene.parts) };
      if (socket.writable) socket.write(JSON.stringify(line) + '\n');
    },
    close: () => { socket.end(); },
    closed,
  };
}
