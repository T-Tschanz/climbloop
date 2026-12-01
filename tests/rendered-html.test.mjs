import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request("http://localhost/", {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

test("server-renders the ClimbLoop ranked coaching dashboard", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<title>ClimbLoop — Your personal ranked coach<\/title>/i);
  assert.match(html, /ClimbLoop/);
  assert.match(html, /Good afternoon/);
  assert.match(html, /Vael014/);
  assert.match(html, /Death patterns/);
  assert.match(html, /Performance explorer/);
  assert.match(html, /95% Wilson interval/);
  // A single SVG title text node avoids browser hydration mismatches.
  assert.match(html, /<title>Win rate by chronological block<\/title>/);
  assert.match(html, /Illustrative demo/);
  assert.match(html, /Export filtered JSON/);
  assert.match(html, /Connect Riot ID/);
  assert.doesNotMatch(html, /RGAPI-|RIOT_API_KEY/);
  assert.match(html, /rel="manifest"[^>]+href="[^"]*\/manifest\.webmanifest"/);
  assert.match(html, /rel="icon"[^>]+href="[^"]*\/favicon\.ico/);
  assert.match(html, /rel="apple-touch-icon"[^>]+href="[^"]*\/apple-icon\.png/);
  assert.match(html, /name="theme-color" content="#080c0e"/);
});

test("keeps the Riot key server-only and returns a compact analytics contract", async () => {
  const [page, route, dashboard] = await Promise.all([
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/api/riot/sync/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../lib/riot-dashboard.ts", import.meta.url), "utf8"),
  ]);

  assert.match(page, /fetch\("\/api\/riot\/sync"/);
  assert.match(page, /climbloop-live-dashboard-v1/);
  assert.doesNotMatch(page, /process\.env\.RIOT_API_KEY/);
  assert.match(route, /warnings:\s*result\.warnings,[\s\S]*\bdashboard,/);
  assert.doesNotMatch(route, /data:\s*result/);
  assert.match(dashboard, /inferLikelyGank/);
  assert.match(dashboard, /shutdownBounty/);
});
