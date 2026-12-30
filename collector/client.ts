import { existsSync } from "node:fs";

export type Fetch = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<Response>;
export type Clock = { now(): number; sleep(ms: number): Promise<void> };
type Limit = { max: number; windowMs: number };

export const systemClock: Clock = {
  now: Date.now, sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
};

/** Riot refused the key. Retrying cannot help, so the run stops with its data saved. */
export class KeyRejected extends Error {
  constructor() {
    super("Riot rejected the API key. Development keys expire after 24 hours. Put a new one in .env.local and run again.");
  }
}

// Documented development and personal key limits, until response headers say otherwise.
const DEFAULT_LIMITS: Limit[] = [{ max: 20, windowMs: 1_000 }, { max: 100, windowMs: 120_000 }];
const SAFETY_MS = 250; // Riot's window starts when a request arrives, not when it is sent.

function parseLimits(header: string | null): Limit[] {
  return (header ?? "").split(",").map(part => part.split(":").map(Number))
    .filter(([max, seconds]) => max > 0 && seconds > 0)
    .map(([max, seconds]) => ({ max, windowMs: seconds * 1000 }));
}

/** Sequential GET client. Application limits apply separately to each routing host. */
export class PacedClient {
  requests = 0;
  private readonly sent = new Map<string, number[]>();
  private limits = DEFAULT_LIMITS;

  constructor(
    private readonly apiKey: string,
    private readonly fetcher: Fetch = fetch,
    private readonly clock: Clock = systemClock,
  ) {}

  private async pace(host: string) {
    const history = this.sent.get(host) ?? [];
    this.sent.set(host, history);
    for (;;) {
      const now = this.clock.now();
      const wait = Math.max(0, ...this.limits.map(({ max, windowMs }) => {
        const oldest = history[history.length - max];
        return oldest === undefined ? 0 : oldest + windowMs + SAFETY_MS - now;
      }));
      if (!wait) break;
      await this.clock.sleep(wait);
    }
    history.push(this.clock.now());
    const keep = Math.max(...this.limits.map(limit => limit.max));
    if (history.length > keep) history.splice(0, history.length - keep);
  }

  /** Null means Riot has no usable resource there (400 or 404). */
  async get(host: string, path: string): Promise<unknown> {
    for (let failures = 0; ;) {
      await this.pace(host);
      this.requests++;
      let response: Response | null = null;
      let body: unknown;
      try {
        response = await this.fetcher(`https://${host}.api.riotgames.com${path}`, {
          headers: { Accept: "application/json", "X-Riot-Token": this.apiKey },
          signal: AbortSignal.timeout(15_000),
        });
        if (response.ok) body = await response.json();
      } catch { response = null; }
      const limits = parseLimits(response?.headers.get("x-app-rate-limit") ?? null);
      if (limits.length) this.limits = limits;
      if (response?.ok) return body;
      if (response?.status === 401 || response?.status === 403) throw new KeyRejected();
      if (response?.status === 400 || response?.status === 404) return null;
      if (response?.status === 429) {
        const seconds = Number(response.headers.get("retry-after"));
        await this.clock.sleep((seconds > 0 ? seconds : 10) * 1000 + SAFETY_MS);
        continue;
      }
      if (++failures === 5) throw new Error(`Riot API kept failing (${response?.status ?? "no response"}).`);
      await this.clock.sleep(1000 * 2 ** failures);
    }
  }
}

/** A client using RIOT_API_KEY from the environment or the given file. */
export function clientFrom(envFile: string): PacedClient {
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  const key = process.env.RIOT_API_KEY?.trim();
  if (!key || key.includes("your-key")) throw new Error(`Add RIOT_API_KEY to ${envFile} first.`);
  return new PacedClient(key);
}
