# ClimbLoop

An [offline draft replay](desktop/README.md) demonstrates champion-select analysis and simulated imports. Run `npm run draft:preview` after installing dependencies. This pilot uses synthetic data and is isolated from the hosted coach.

ClimbLoop is a personal League of Legends ranked coach. It turns a player's recent Ranked Solo/Duo matches into a focused champion pool, role recommendation, personal matchup watchlist, and timeline-derived death review.

The current private deployment is available at [climbloop-ranked-coach.tsquared014.chatgpt.site](https://climbloop-ranked-coach.tsquared014.chatgpt.site/). The live Riot analytics baseline was introduced in `faeb9ad`.

## What the live sync does

A sync uses Riot's server APIs to:

1. Resolve a Riot ID through Account-V1.
2. Read the optional Ranked Solo entry through League-V4.
3. Inspect the latest 100 Match-V5 IDs for queue `420` (`RANKED_SOLO_5x5`).
4. Fetch details and timelines for at most 20 IDs that are not already retained.
5. Normalize and persist compact match evidence in D1, pruning beyond the newest 100.
6. Rebuild a compact `DashboardViewModel` from the retained rolling window.

Raw details and timelines are used only during the server request and are never stored. D1 retains normalized match records and derived death evidence for the newest 100 games per player. The sync response is sent with `Cache-Control: no-store` and omits the Riot API key, PUUID, raw match DTOs, and raw timelines.

## Data science portfolio

The **Performance explorer** adds champion, role, patch and inclusive UTC date filters to the retained match evidence. It shows observed win rates with 95% Wilson intervals, mean lane gold at 10, games with an early death, and chronological blocks of up to 10 games. Each metric reports its own evidence denominator. Missing lane checkpoints and timelines stay missing rather than becoming zeros.

Champion comparisons show observed and adjusted rates side by side. Adjusted rates use a 10-game prior at the same-role baseline, calculated across all champions under the selected role, date and patch filters. These are descriptive estimates, not predictions or validated coaching outcomes. When scoring evidence is unavailable, the coach excludes that component and renormalizes the remaining weights; missing lane or timeline metrics are displayed as Unavailable.

The explorer's 12-match demo comes from the existing illustrative match fixture, with identifiers removed. It is separate from the dashboard's larger illustrative aggregate cards. Start with [the case study](analysis/CASE_STUDY.md) for the data audit, results and limitations.

### Reproduce the Python analysis

Python 3.10+ is required; there are no third-party Python dependencies, API calls or credentials. The cross-language regression tests additionally use the project's existing Node/tsx installation (`npm ci`); they skip that bridge when it is unavailable.

```powershell
python analysis/analyze.py
python -m unittest discover -s analysis -p "test_*.py"
```

This reads the immutable [demo dataset](analysis/demo-matches.json) and writes `outputs/analysis/summary.json` and `report.md`, including the input SHA-256, Python version, schema, row count, missingness, subgroup estimates and chronological summaries. Outputs are ignored by Git. The demo intentionally has a small sample and cannot establish coaching effectiveness.

Use **Export filtered JSON** to analyze the current selection locally. Version 2 exports include filter metadata and per-role game/win counts from the reference cohort, so champion-filtered adjusted rates reproduce the browser. The Python tool also accepts the original version 1 demo fixture:

```powershell
python analysis/analyze.py "C:/path/to/climbloop-riot-analysis.json"
```

Exports omit account and match identifiers, but timestamps, selected filters, reference-cohort counts and performance evidence can still be personal. Review before sharing. Older device caches lack explorer rows; sync again to populate them. The current scope is exploratory analysis; a recommendation backtest with strictly chronological evaluation remains future work.

## Game review

`npm run review` downloads your last 30 Ranked Solo/Duo games and writes one local page that reviews each of them. On Windows, `postgame\ClimbLoop-Review.cmd` does the same and opens the page. It also reads the key from a `ClimbLoop` folder next to this one, for a separate checkout. Add your Riot ID to `.env.local` next to `RIOT_API_KEY`:

```dotenv
CLIMBLOOP_RIOT_ID="Name#TAG"
```

Each game shows up to three things to look at first, what went well, the team and lane gold leads, your kills and what followed them, your deaths with the objectives around them, your build, and how the game compares with your usual. `--games 50` reads more games, `--platform euw1` changes the server, and `--demo` shows invented games without a key. `--after-game` waits up to 12 minutes for the game that just ended, then opens the page.

The Trends view covers up to 100 saved games, by role and champion. It shows problems that repeat, each measure over time with the last 10 games against the earlier ones, the difference between wins and losses, and where and when you die. Win and loss averages need five games each. A change is marked only when it is at least two standard errors wide. `--offline` rebuilds the page from saved games without contacting Riot for them.

- Usual is the middle half of your other games on that champion and role when there are eight, otherwise in that role when there are five. Below that the page says there are too few.
- Findings are fixed rules over recorded events. They show what happened around a loss, not what caused it. The thresholds in `postgame/assess.ts` are hand-picked. Vision is not judged in games under 20 minutes.
- Only your own games are used. The collected population statistics are not.
- Output stays in the ignored `outputs/postgame/` folder. It holds your Riot ID and match IDs, but no PUUID, no key and no other player's name. Games are downloaded once.

## Real champion statistics

`npm run stats:collect` samples ranked players and saves every slot of their recent Ranked Solo/Duo games. It defaults to 5,000 new matches from NA, Emerald and Diamond, over the last 14 days, on the newest patch Riot has published item data for (`--patch 17.1` picks another). It stops if that data is not out yet, because the builds would be saved blank. It reads `RIOT_API_KEY` from `.env.local` and stays inside Riot's rate limit, so with timelines a run collects at most about 50 matches every two minutes. Stop it with Ctrl+C at any time and run it again to add more.

```powershell
npm run stats:collect -- --platform na1 --tiers EMERALD,DIAMOND --matches 5000
python -m analysis.draft.population outputs/population/na1-diamond-emerald
```

New rows also keep each player's gold, CS and XP lead over the same-role opponent at 10 and 15 minutes (`lead10`, `lead15`). They are null when the game ended first, and absent in rows collected before they were added.

Riot's files number patches by an older count: the patch announced as 27.1 is `17.1` here, as 26.24 was `16.24`.

A new season can reset every visible rank, which leaves few players in Emerald and Diamond for a while. Before the reset, `npm run stats:players` saves who is listed there now, in about seven minutes. Afterwards, `npm run stats:collect -- --saved-players` samples those players instead of the current ladder. The list holds Riot's encrypted player IDs without names, stays in the ignored `outputs/` folder, is never overwritten, and is deleted when it is used after 45 days. Delete `players.json` once the collection is done.

The second command writes `report.json` with champion, keystone, full rune page and first-item results by role and patch, plus `cohort.json` for `analysis.draft.aggregate` and `analysis.draft.evaluate`. Output stays in the ignored `outputs/` folder. Apart from that optional list, player identities and match IDs are never saved; match keys are salted hashes.

`npm run stats:options` turns the newest patch in the same folder into `options.json` and `options-review.html`. Each champion and role with at least 50 games gets up to three keystones, ordered by popularity, each with the most-played exact rune page. Games under five minutes are left out. Item steps appear only where collected games support them. Games collected before starting items, boots and later items were recorded contribute only their first item. The file is marked `unreviewed`, and the draft engine refuses unreviewed catalogs.

- Tiers describe the sampled player. Other players in the same game can have a different rank.
- Results are observational. First items count only players who finished one, which favours players who were already doing well.
- Nothing here reaches the draft companion yet. Real evidence still needs the catalog and population reviews in `workflow/draft.json` (K04 and V02).

## Local setup

Prerequisite: Node.js `>=22.13.0`.

```powershell
npm ci
Copy-Item .env.example .env.local
npm run dev
```

Set the local secret in `.env.local`:

```dotenv
RIOT_API_KEY=RGAPI-your-current-key
```

`.env.local` and all other `.env*` files except `.env.example` are ignored by Git. `RIOT_API_KEY` is read only in `lib/riot-api.ts`; never put it in a `NEXT_PUBLIC_*` variable, browser code, documentation, logs, fixtures, or screenshots.

## Sync contract

`POST /api/riot/sync` accepts JSON:

```json
{
  "gameName": "ExamplePlayer",
  "tagLine": "NA1",
  "platform": "na1",
  "count": 20
}
```

- `gameName` and `tagLine` are required without `#`.
- `platform` is optional and defaults to `na1`.
- `region` is optional. When omitted, it is derived from `platform`; when both are supplied, they must match.
- `count` is optional, defaults to 10, and must be an integer from 1 through 20. It controls the maximum number of missing matches fetched in one request; the current UI requests 20 while the retained analysis window is 100.

A successful response contains provider and routing metadata, requested/returned counts, the public Riot ID, partial-data warnings, and `dashboard`. It deliberately does not return the internal `RiotSyncResult`.

Relevant errors are:

| HTTP | Code | Meaning |
| --- | --- | --- |
| 400 | `INVALID_REQUEST` | Invalid Riot ID, routing, or count |
| 404 | `RIOT_ACCOUNT_NOT_FOUND` | Account-V1 did not find the Riot ID |
| 429 | `RIOT_RATE_LIMITED` | Riot rate limit reached; `Retry-After` is forwarded when available |
| 503 | `RIOT_API_NOT_CONFIGURED` / `RIOT_API_AUTH_ERROR` | Missing, expired, or rejected server key |
| 504 | `RIOT_API_TIMEOUT` | An upstream request exceeded 10 seconds |
| 502 | Riot upstream/network code | Riot could not complete the request |

Rank lookup failure and per-match 404s can become warnings so usable match evidence still reaches the dashboard. A missing timeline is never interpreted as a clean early game.

## Analytics methods

All recommendations describe the synced player's own history. They are not global champion tier lists or universal counter-pick claims.

### How to interpret a recommendation

ClimbLoop uses deterministic scoring rules with hand-selected weights and statistical shrinkage. It does not train a predictive model. Recommendations summarize patterns in the retained match history and suggest a focus for the next five-game block.

For example, a champion with 3 wins in 4 games has a raw win rate of 75%. If the player's role baseline is 50%, the 10-game prior produces an adjusted rate of `(3 + 10 * 0.5) / (4 + 10)`, about 57%. That adjusted rate is one input to the recommendation score; the score also considers recent form, lane gold, stability, and an uncertainty penalty.

- **Recommendation scores** rank options within this player's observed history. A score of 80 is not an 80% chance of winning.
- **Confidence labels** are sample-size indicators. Learning, Medium, and High do not represent calibrated probabilities that the advice is correct, and do not account for every source of uncertainty.
- **Win-rate displays** depend on context: champion and role tables show observed win rates; the primary-role summary shows a shrunk estimate. Neither predicts the next game's outcome.
- **Matchup and death labels** identify recurring evidence worth reviewing. They cannot establish that an opponent caused a loss or that a death was avoidable.

The weights, confidence thresholds, and coaching effectiveness have not been validated on held-out player histories or in a controlled study. Historical patterns may reflect patch changes, opponent strength, role selection, and other confounders. The fixture tests verify selected calculations, filtered-export parity, timeout handling, account identity resets, progress restoration and missing-evidence behavior; they do not demonstrate improved rank or future predictive accuracy. Treat the next block as an opportunity to review the advice against new games.

### Champions

Matches are grouped by normalized role and champion. Champion win rate is shrunk toward that player's role baseline with a 10-game prior to reduce overreaction to small samples. The recommendation score combines posterior win rate (50%), recent form (20%), lane gold at 10 (18%), and lane stability (12%), then applies an uncertainty penalty. Unavailable components are excluded and the observed weights are renormalized. Confidence rises with sample size and is shown as Learning, Medium, or High.

### Roles

Role scoring uses a 12-game prior around the player's overall result. The recommendation combines posterior win rate (55%), recent form (20%), and a process score (25%). Process blends gold difference at 10 with survival before 10; if lane checkpoint evidence is unavailable, it uses only the available survival evidence. If process evidence is entirely unavailable, that component is excluded and the result-based weights are renormalized. Roles are ordered as Primary, Secondary, then Off-role.

### Personal matchups

A matchup is the combination of player role, player champion, and same-role opponent champion. Threat starts from confidence-adjusted loss risk, lane gold pressure, and first-death pressure, then is discounted when the sample is thin. The output therefore means “this opponent has been difficult for this player on this champion,” not “this champion counters yours.” Unknown opponents are excluded.

### Timing evidence

The 10-minute lane checkpoint uses the nearest timeline frame within 90 seconds of `10:00`. Gold, XP, first-death, and early-death rates include only matches with the required evidence. Matches without timelines can still contribute final result and champion/role game counts.

## Death-location and gank inference

Player deaths come from timeline `CHAMPION_KILL` events where the player is the victim. Red-side coordinates are transformed into a common player-side orientation, then assigned to broad zones: top river, bot river, mid lane, top lane, bot lane, own jungle, or enemy jungle.

ClimbLoop derives the following labels:

- **Likely gank:** the player is in a lane role before 15:00 and the enemy jungler participated, or at least two enemies participated with an unexpected role joining the lane. Jungle-player deaths and deaths after 15:00 are not labeled as ganks.
- **Caught:** the death is neither a likely gank nor a teamfight, at most one ally was nearby, and no enemy was traded within 10 seconds. Ally proximity requires a position frame no more than 45 seconds old.
- **Teamfight:** at least three enemies were involved, or at least two nearby allies and two enemies were involved.
- **Rotation:** a non-teamfight death after 15:00 in river or jungle.
- **Objective setup:** the enemy secured a recorded major neutral objective within 75 seconds after the death.
- **Isolated:** after 15:00, no nearby ally was found from fresh position evidence and the event was not a teamfight.

A trade must occur within 10 seconds and within 2,500 map units when both event positions exist. Gank timing is summarized in `0–3`, `3–6`, `6–9`, `9–12`, `12–15`, and `15+` minute buckets. Zone confidence depends on both event count and the number of games affected.

These are event-based heuristics, not replay understanding. Timelines do not reveal intent, comms, camera state, every vision decision, or the complete path that led to a death. Missing or stale positions suppress proximity-based labels, small samples remain provisional, and “likely gank” should not be read as a verified jungle path.

## Browser caching and privacy

Normalized evidence for the newest 100 matches is the durable source of truth in D1. A first-time backfill normally fills that window over as many as five 20-match syncs so the personal Riot key stays within its request budget. Later syncs fetch only missing games.

After a successful sync, the compact dashboard is also stored on that device in `localStorage` under `climbloop-live-dashboard-v1` with schema version 1 and a save timestamp. It has no automatic expiry; a later sync replaces it, and clearing site data removes only that device cache. Invalid cached JSON is discarded. The UI marks restored evidence as cached.

The cache contains derived personal match evidence, so clear site data on a shared computer. It does not contain the Riot API key, PUUID, raw match payloads, or timelines. Five-game plan progress and reflections are also device-local; there is currently no cross-device account storage.

## Tests and verification

```powershell
npm run test:unit
npm run lint
npm run typecheck
npm run build
npm test
```

- `tests/riot-dashboard.test.ts` uses deterministic fixtures for role normalization, map orientation/zones, missing-timeline handling, aggregates, death evidence, and compact-output privacy.
- `tests/rendered-html.test.mjs` builds and renders the app, verifies the ClimbLoop surface, and checks that server secrets are absent from rendered/browser source.
- Tests do not call Riot and do not require a real API key.
- `npm test` runs unit tests, a production build, rendered HTML checks, generated Cloudflare runtime declarations and TypeScript checking. `npm run typecheck` builds the Worker, generates declarations from its actual configuration and checks types. Generated declarations stay in ignored `.wrangler/`, rather than adding a large generated file to source control.

## Deployment

The project is a vinext app hosted privately with OpenAI Sites. `.openai/hosting.json` binds the repository to the existing Sites project and declares the `DB` D1 binding. R2 is not used.

Before deploying:

1. Run unit tests, lint, and a production build.
2. Configure `RIOT_API_KEY` as a server-side Sites environment secret. Local `.env.local` is not uploaded automatically.
3. Save a new source/version package and deploy it with the updated environment revision.
4. Verify the deployment reaches a succeeded state and perform one private live sync.

Never place a development key or a hosting bypass token in Git, deployment archives, issue text, or documentation.

## Riot key and rate-limit operations

Riot development keys deactivate every 24 hours and must be regenerated in the [Riot Developer Portal](https://developer.riotgames.com/docs/portal). An expired key normally surfaces as `RIOT_API_AUTH_ERROR`. Update both `.env.local` and the hosted Sites secret when rotating it; a hosted secret revision must be redeployed before the app uses it.

A sync always makes the Account-V1, League-V4, and match-list calls, then at most one detail and one timeline request for each missing match. A full 20-match backfill therefore makes up to 43 upstream calls; an already-current history normally makes only three. Detail/timeline calls are intentionally sequential to reduce bursts. Riot enforces application, method, and service limits per region. On `429`, stop retrying until the forwarded `Retry-After` interval has elapsed.

Development keys are for prototypes, not public production traffic. Register the product for the appropriate personal or production key before broadening access, and re-check Riot's current policies and limits in the developer portal.

## Project map

- `app/page.tsx` — dashboard UI, live sync handoff, and device cache
- `app/api/riot/sync/route.ts` — request validation and compact HTTP contract
- `lib/riot-api.ts` — server-only Riot client and incremental raw sync
- `db/match-history.ts` — prepared D1 queries, deduplication, and 100-match retention
- `lib/riot-dashboard.ts` — Match-V5/timeline normalization and view-model construction
- `lib/climb-analytics.ts` — confidence, threat, and death-pattern scoring
- `lib/dashboard-view.ts` — browser-safe response types
- `postgame/` — local review page for single games
- `tests/` — deterministic analytics and rendered-output checks

## Useful commands

- `npm run dev` — start local development
- `npm run build` — build the vinext worker and assets
- `npm run start` — run the built app
- `npm run test:unit` — run analytics unit tests
- `npm test` — run the full verification suite
- `npm run db:generate` — generate Drizzle migrations for schema changes
