import { createHash, randomBytes } from 'node:crypto';
import { request, type RequestOptions } from 'node:https';
import type { Duplex } from 'node:stream';
import type { LocalReader } from './index';

export const PHASE = '/lol-gameflow/v1/gameflow-phase';
export const SESSION = '/lol-champ-select/v1/session';
const GAMEFLOW = '/lol-gameflow/v1/session';
const VERSION = '/lol-patch/v1/game-version';
const HOST = '127.0.0.1';
const TIMEOUT = 5000;
const MAX_BYTES = 4_000_000;

// The complete read scope. There is no method argument, so nothing here can write.
type ReadPath = typeof PHASE | typeof SESSION | typeof GAMEFLOW | typeof VERSION;
type EventPath = typeof PHASE | typeof SESSION;
export type Lock = { pid: number; port: number; password: string };

/** Lockfile format is name:pid:port:password:protocol. Errors never quote its contents. */
export function parseLock(text: string): Lock {
  const [, pid, port, password, protocol, ...rest] = text.trim().split(':');
  if (!/^[1-9]\d{0,9}$/.test(pid ?? '') || !/^\d{1,5}$/.test(port ?? '') || Number(port) < 1 || Number(port) > 65535 ||
      !password || protocol !== 'https' || rest.length) throw new Error('Unrecognized League lockfile');
  return { pid: Number(pid), port: Number(port), password };
}

/** The first two segments of the client build. This is not a reviewed catalog mapping. */
export function patchOf(version: unknown): string {
  return typeof version === 'string' ? /^(\d+\.\d+)\./.exec(version)?.[1] ?? '' : '';
}

function field(value: unknown, key: string): unknown {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined;
}

export class LocalClient implements LocalReader {
  readonly host = HOST;
  // The constructor is private. connect() checks the program that owns the port first.
  readonly verified = true;
  private readonly listeners = new Map<string, Set<(message: unknown) => void>>();
  private readonly closers = new Set<() => void>();
  private open = true;

  private constructor(private readonly lock: Lock, private readonly socket: Duplex, head: Buffer) {
    const parse = frames(text => this.receive(text), data => socket.write(frame(10, data)), () => this.close());
    socket.on('data', parse);
    socket.on('close', () => this.ended());
    socket.on('error', () => this.close());
    if (head.length) parse(head);
  }

  /** Verify must reject unless the lockfile port belongs to League. It runs before the
   * password is sent. Resolves after the event topics are requested, so reads follow them. */
  static async connect(lock: Lock, verify: (lock: Lock) => Promise<void>): Promise<LocalClient> {
    await verify(lock);
    const { socket, head } = await upgrade(lock);
    const client = new LocalClient(lock, socket, head);
    for (const path of [PHASE, SESSION]) {
      socket.write(frame(1, Buffer.from(JSON.stringify([5, 'OnJsonApiEvent' + path.replaceAll('/', '_')]))));
    }
    return client;
  }

  get(path: ReadPath): Promise<unknown> {
    // Once League closes, another program could reuse the port.
    if (!this.open) return Promise.reject(new Error('League client closed'));
    return read(this.lock, path);
  }

  async context(): Promise<{ queue: number; map: number; patch: string }> {
    const [flow, version] = await Promise.all([this.get(GAMEFLOW), this.get(VERSION).catch(() => null)]);
    const queue = field(field(flow, 'gameData'), 'queue');
    return { queue: Number(field(queue, 'id') ?? 0), map: Number(field(queue, 'mapId') ?? 0), patch: patchOf(version) };
  }

  subscribe(path: EventPath, receive: (message: unknown) => void, closed: () => void): () => void {
    const group = this.listeners.get(path) ?? new Set();
    this.listeners.set(path, group.add(receive));
    this.closers.add(closed);
    if (!this.open) queueMicrotask(closed);
    return () => { group.delete(receive); this.closers.delete(closed); };
  }

  close() {
    this.socket.destroy();
    this.ended();
  }

  private ended() {
    if (!this.open) return;
    this.open = false;
    for (const closed of [...this.closers]) closed();
  }

  private receive(data: string) {
    let message: unknown;
    // The client sends empty keepalive frames. Anything unreadable is not an event.
    try { message = JSON.parse(data); } catch { return; }
    if (!Array.isArray(message) || message[0] !== 8) return;
    const uri = field(message[2], 'uri');
    if (typeof uri !== 'string') return;
    for (const receive of [...this.listeners.get(uri) ?? []]) receive(message[2]);
  }
}

/** Certificate checks are off for these loopback requests only. LocalClient.connect
 * identifies the program behind the port instead, since antivirus scanning can replace
 * the certificate. The host is fixed and redirects are never followed. */
function options({ port, password }: Lock, path: string, headers: Record<string, string>): RequestOptions {
  return { host: HOST, port, path, method: 'GET', agent: false, rejectUnauthorized: false,
    headers: { Authorization: 'Basic ' + Buffer.from('riot:' + password).toString('base64'), ...headers } };
}

function upgrade(lock: Lock): Promise<{ socket: Duplex; head: Buffer }> {
  const nonce = randomBytes(16).toString('base64');
  const accept = createHash('sha1').update(nonce + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  return new Promise((resolve, reject) => {
    const req = request(options(lock, '/', { Connection: 'Upgrade', Upgrade: 'websocket',
      'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': nonce, 'Sec-WebSocket-Protocol': 'wamp' }));
    const timer = setTimeout(() => req.destroy(), TIMEOUT);
    const fail = (detail: string | number) => {
      clearTimeout(timer);
      reject(new Error(`League event stream unavailable (${detail})`));
    };
    req.on('upgrade', (res, socket, head) => {
      if (res.headers['sec-websocket-accept'] !== accept) { socket.destroy(); return fail('handshake'); }
      clearTimeout(timer);
      resolve({ socket, head });
    });
    req.on('response', res => { res.resume(); fail(res.statusCode ?? 'unknown'); });
    req.on('error', error => fail((error as NodeJS.ErrnoException).code ?? 'unknown'));
    req.end();
  });
}

/** Client frames must be masked. Only subscriptions and pongs are ever sent. */
function frame(opcode: 1 | 10, data: Buffer): Buffer {
  if (data.length > 125) throw new Error('Frame too long');
  const mask = randomBytes(4);
  return Buffer.concat([Buffer.from([0x80 | opcode, 0x80 | data.length]), mask, data.map((byte, i) => byte ^ mask[i % 4])]);
}

/** Incremental reader for server WebSocket frames, including fragments and pings. */
export function frames(text: (value: string) => void, ping: (data: Buffer) => void, stop: () => void) {
  let pending = Buffer.alloc(0);
  let parts: Buffer[] = [];
  let size = 0;
  let stopped = false;
  const end = () => { stopped = true; stop(); };
  return (chunk: Buffer) => {
    pending = Buffer.concat([pending, chunk]);
    while (!stopped && pending.length >= 2) {
      const opcode = pending[0] & 15;
      const short = pending[1] & 127;
      const start = short === 126 ? 4 : short === 127 ? 10 : 2;
      if (pending[1] & 128) return end();
      if (pending.length < start) return;
      const length = short === 126 ? pending.readUInt16BE(2) : short === 127 ? Number(pending.readBigUInt64BE(2)) : short;
      if (length > MAX_BYTES) return end();
      if (pending.length < start + length) return;
      const final = (pending[0] & 128) !== 0;
      const data = pending.subarray(start, start + length);
      pending = pending.subarray(start + length);
      if (opcode === 8) return end();
      if (opcode === 9 && length <= 125) ping(data);
      if (opcode > 1) continue;
      parts.push(data);
      size += length;
      if (size > MAX_BYTES) return end();
      if (!final) continue;
      const whole = Buffer.concat(parts).toString('utf8');
      parts = [];
      size = 0;
      text(whole);
    }
  };
}

function read(lock: Lock, path: ReadPath): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = request({ ...options(lock, path, { Accept: 'application/json' }), signal: AbortSignal.timeout(TIMEOUT) }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; if (body.length > MAX_BYTES) req.destroy(new Error('too large')); });
      res.on('error', () => reject(new Error('League read failed')));
      res.on('end', () => {
        if (res.statusCode === 404) return resolve(null);
        if (res.statusCode !== 200) return reject(new Error(`League read returned ${res.statusCode}`));
        try { resolve(JSON.parse(body)); } catch { reject(new Error('League read was not JSON')); }
      });
    });
    // Only the error code is kept. Messages can carry connection details.
    req.on('error', error => reject(new Error(`League read failed (${(error as NodeJS.ErrnoException).code ?? 'unknown'})`)));
    req.end();
  });
}

/** Counts and phase names only, for checking lock and timer behavior. No identities. */
export function sessionShape(raw: unknown) {
  const phase = field(field(raw, 'timer'), 'phase');
  const actions = field(raw, 'actions');
  const flat = Array.isArray(actions) ? actions.flat() : [];
  const size = (key: string) => { const team = field(raw, key); return Array.isArray(team) ? team.length : null; };
  const count = (type: string) => flat.filter(a => field(a, 'type') === type && field(a, 'completed') === true).length;
  return { timerPhase: typeof phase === 'string' && /^[A-Z_]{1,40}$/.test(phase) ? phase : null,
    allies: size('myTeam'), enemies: size('theirTeam'), picksLocked: count('pick'), bansLocked: count('ban') };
}
