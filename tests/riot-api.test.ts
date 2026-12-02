import assert from "node:assert/strict";
import test from "node:test";
import { RiotApiError, syncRankedSoloMatches } from "../lib/riot-api";

const input = { gameName: "Example", tagLine: "NA1", platform: "na1", region: "americas", count: 1 } as const;

test("Riot deadline remains active while the response body is stalled", async (t) => {
  const originalKey = process.env.RIOT_API_KEY;
  process.env.RIOT_API_KEY = "test-only-placeholder";
  t.after(() => { if (originalKey === undefined) delete process.env.RIOT_API_KEY; else process.env.RIOT_API_KEY = originalKey; });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let signal: AbortSignal;
  let markBodyStarted!: () => void;
  const started = new Promise<void>((resolve) => { markBodyStarted = resolve; });
  t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    signal = init!.signal!;
    return { ok: true, status: 200, headers: new Headers(), text: () => {
      markBodyStarted();
      return new Promise<string>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
      });
    } } as Response;
  });
  const pending = syncRankedSoloMatches(input);
  await started;
  t.mock.timers.tick(9_999);
  assert.equal(signal!.aborted, false);
  t.mock.timers.tick(1);
  await assert.rejects(pending, (error: unknown) => error instanceof RiotApiError && error.code === "RIOT_API_TIMEOUT");
  assert.equal(signal!.aborted, true);
});

test("body-read failures use the established Riot network error contract", async (t) => {
  const originalKey = process.env.RIOT_API_KEY;
  process.env.RIOT_API_KEY = "test-only-placeholder";
  t.after(() => { if (originalKey === undefined) delete process.env.RIOT_API_KEY; else process.env.RIOT_API_KEY = originalKey; });
  t.mock.method(globalThis, "fetch", async () => ({
    ok: true, status: 200, headers: new Headers(), text: async (): Promise<string> => { throw new TypeError("Connection interrupted"); },
  }) as Response);
  await assert.rejects(syncRankedSoloMatches(input), (error: unknown) => error instanceof RiotApiError && error.code === "RIOT_API_NETWORK_ERROR");
});

test("successful complete responses clear their deadlines", async (t) => {
  const originalKey = process.env.RIOT_API_KEY;
  process.env.RIOT_API_KEY = "test-only-placeholder";
  t.after(() => { if (originalKey === undefined) delete process.env.RIOT_API_KEY; else process.env.RIOT_API_KEY = originalKey; });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const signals: AbortSignal[] = [];
  t.mock.method(globalThis, "fetch", async (url: unknown, init?: RequestInit) => {
    signals.push(init!.signal!);
    return Response.json(String(url).includes("/accounts/") ? { puuid: "test-player", gameName: "Example", tagLine: "NA1" } : []);
  });
  const result = await syncRankedSoloMatches(input);
  assert.equal(result.matches.length, 0);
  t.mock.timers.tick(10_000);
  assert.equal(signals.length, 3);
  assert.ok(signals.every((signal) => !signal.aborted));
});
