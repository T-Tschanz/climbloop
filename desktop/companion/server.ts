import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { build } from 'esbuild';
import { RIOT_NOTICE } from '../../lib/notice';
import { IMAGES } from './names';

const HOST = '127.0.0.1';
const file = (name: string) => new URL('./window/' + name, import.meta.url);

async function page(): Promise<string> {
  const [html, css, script] = await Promise.all([
    readFile(file('index.html'), 'utf8'), readFile(file('style.css'), 'utf8'),
    build({ stdin: { contents: await readFile(file('index.ts'), 'utf8'), loader: 'ts' },
      write: false, minify: true, platform: 'browser', target: 'es2022' }),
  ]);
  return html.replace('/*NOTICE*/', () => RIOT_NOTICE).replace('/*STYLES*/', () => css).replace('/*SCRIPT*/', () => script.outputFiles[0].text);
}

/** Serves one window on this PC only. The random key in the address and the Host check
 * keep other web pages out. There is no route that changes anything. */
export async function serve(state: () => Record<string, unknown>, abandoned: () => void, grace = 8000) {
  const key = randomBytes(24).toString('base64url');
  const html = await page();
  const windows = new Set<ServerResponse>();
  let timer: NodeJS.Timeout | undefined;
  let host = '';

  const allowed = (given: string | null) => {
    const a = Buffer.from(given ?? ''), b = Buffer.from(key);
    return a.length === b.length && timingSafeEqual(a, b);
  };
  const send = (response: ServerResponse, event: string, value: unknown) =>
    response.write(`event: ${event}\ndata: ${JSON.stringify(value)}\n\n`);

  const server = createServer((request, response) => {
    // An address like "//" has no valid form and would otherwise stop the program.
    const url = URL.parse(request.url ?? '/', 'http://' + HOST);
    if (!url || request.method !== 'GET' || request.headers.host !== host || !allowed(url.searchParams.get('key'))) {
      return void response.writeHead(403).end();
    }
    if (url.pathname === '/') {
      const nonce = randomBytes(16).toString('base64');
      response.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; ` +
          `connect-src 'self'; img-src ${IMAGES} data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      });
      return void response.end(html.replaceAll('NONCE', nonce));
    }
    if (url.pathname !== '/events') return void response.writeHead(404).end();
    response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
    response.write('retry: 1000\n\n');
    for (const [event, value] of Object.entries(state())) send(response, event, value);
    windows.add(response);
    clearTimeout(timer);
    response.on('close', () => {
      windows.delete(response);
      if (!windows.size) timer = setTimeout(abandoned, grace);
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, HOST, resolve);
  });
  host = `${HOST}:${(server.address() as AddressInfo).port}`;
  return {
    address: `http://${host}/?key=${key}`,
    push: (event: string, value: unknown) => { for (const w of windows) send(w, event, value); },
    close: () => { clearTimeout(timer); server.closeAllConnections(); server.close(); clearTimeout(timer); },
  };
}
