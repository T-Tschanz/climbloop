import { request } from 'node:https';

export const PORT = 2999;
const MAX_BYTES = 4_000_000;

/** One read of the running game's Live Client Data, or null while there is no game to read.
 * Certificate checking is off for this address only. verifyGame() checks the program instead. */
export function readGame(port = PORT): Promise<unknown> {
  return new Promise(resolve => {
    const call = request({ host: '127.0.0.1', port, path: '/liveclientdata/allgamedata', method: 'GET',
      rejectUnauthorized: false, timeout: 2000 }, response => {
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_BYTES) call.destroy();
        else chunks.push(chunk);
      });
      response.on('error', () => resolve(null));
      response.on('close', () => resolve(null));
      response.on('end', () => {
        if (response.statusCode !== 200) return resolve(null);
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { resolve(null); }
      });
    });
    call.on('timeout', () => call.destroy());
    call.on('error', () => resolve(null));
    call.end();
  });
}
