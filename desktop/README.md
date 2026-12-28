# ClimbLoop draft replay

The pilot models Jinx bottom in a synthetic Ranked Solo/Duo draft. The portable HTML contains the fixture catalog and simulation code. It operates offline, does not connect to League and cannot change an account. All item paths are examples for the fictional fixture-1 patch. Keep the preview out of the hosted production dashboard.

## Run from the repository root

Install the locked root dependencies once with `npm ci`. Desktop development uses that toolchain with a separate TypeScript configuration and build target.

| Command | Result |
| --- | --- |
| `npm run draft:preview` | Build and then open `desktop/dist/ClimbLoop-Draft.html` locally in a modern browser. |
| `npm run draft:replay` | Check the twelve expected session states. The reported p95 measures the whole in-memory sequence, excluding painting and imports. |
| `npm run draft:check` | Run desktop tests, typecheck, lint and build. |
| `npm test` and `npm run lint` | Check the web app, shared contracts, evidence and scoring. |
| `python -B -m unittest discover -s analysis -p "test_*.py"` | Run offline analytics, fixture parity and leakage checks. |
| `python -B -m analysis.draft.aggregate --example` | Recompute example page evidence, first-item counts and uncertainty. |
| `python -B -m analysis.draft.evaluate --example` | Walk forward over a synthetic holdout, reporting coverage and calibration. |
| `npm run draft:next` | List review gates and remaining eligible work from the checked-in progress log. |

## Try the pilot

1. At **Final lock**, compare sustained damage and survival. Switch to **Ezreal replaces Lulu** to see which choice changes when an ally provides less protection.
2. Return to **Final lock** and enable **Test with synthetic win rates**. The fixture deliberately favors survival in dive drafts. The example statistics refer only to rune pages. The associated item blocks are authored alternatives. They do not imply that buying those items caused the results.
3. Select either page. Pick **No free page** and simulate both parts. You should see a rune failure alongside a verified simulated item set. Try a trade or expired timer to see both operations stopped.
4. Select **Dodge** or **Unknown patch**. There should be no actionable selection. The renderer lets you inspect paused frames. The CLI exercises the actual chronological transitions.

## Watch a live draft (read only)

`npm --prefix desktop run watch` waits for the League client, follows champion select and prints lock counts, role, revision and readiness. It issues GET requests and event subscriptions only. Pass `-- --league "<folder>"` for another install. Projected drafts are recorded under the ignored `outputs/draft-sessions/` folder without player identities.

- Before sending the lockfile password, `desktop/client/owner.ts` confirms that the port belongs to the lockfile process and that the process is `LeagueClient.exe` in the League folder with a valid Riot Games signature. Anything else is refused.
- Certificate checking is off for these 127.0.0.1 requests only, because antivirus HTTPS scanning can replace the certificate. No antivirus change is needed.
- One live Ranked Solo/Duo draft was followed on patch 16.24 (22 December 2026): ten locks gave ten revisions, the 30 second finalization timer agreed with the local clock within 5 ms, and the draft became ready on the last lock. No trade, role swap or real dodge occurred, so those remain unverified live. V01 also needs the endpoints noted on the Riot Developer Portal.

## Live draft window (read only)

Double-click `desktop/companion/ClimbLoop-Draft.cmd`, or run `npm run draft:companion`. Add `-- --demo` to play an invented draft without League. It opens an Edge app window with both teams, your team's roles, bans, whose turn it is, the timer, trades and your own role changes. Closing the window stops the program.

- `companion/follow.ts` wraps the same `DraftClient` that `watch` uses and adds no League requests. It records to `outputs/draft-sessions/` as `watch` does, so only one of them needs to run.
- `companion/view.ts` chooses what the window may show. Player names, hovers and enemy roles are left out.
- `companion/server.ts` serves the window on 127.0.0.1 behind a random key. It has no route that changes anything. Edge keeps a separate profile in `outputs/companion-window/`.
- When a Ranked Solo/Duo game ends while this window is open, `companion/review.ts` starts the post-game review from the `ClimbLoop-review` folder beside this one, once per game. Its output goes to `outputs/post-game-review.log`. The demo never starts it.
- Champion, rune and item names and pictures come from Riot's public Data Dragon site.
- The runes and items panel reads the `options.json` that `npm run stats:options` writes, by default from the `ClimbLoop-stats` folder beside this one (`--options <file>` for another). It lists what players used most, with game counts and no win rates, for your locked champion and role.
- `companion/options.ts` keeps the panel off in real drafts unless the file's status is `reviewed` and its patch matches. The builder always writes `unreviewed`. After the owner reviews a file, `npm --prefix desktop run approve-options` saves an approved copy to `outputs/approved-options.json`, which the window then prefers. Pass `--options <file>` with `--demo` to preview a newer file first. Starting items, boots and later items show only when the file has them. Riot's match data does not list World Atlas as a purchase, so the panel adds it to support starts and says it was not counted. Rebuilt data needs a new review. The owner approved the patch 16.24 options on 24 December 2026, and the larger rebuilt set on 25 December. Nothing is imported into League.
- The counterpicks panel shows only before you lock in. `npm --prefix desktop run build-counters` reads the collected matches from `ClimbLoop-stats` and writes `outputs/counters.json` and `outputs/counters-review.html`. The panel guesses your lane opponent from how often each shown champion is played in each role, then shows the estimated gold lead at 15 minutes for champions from your reviewed games in `ClimbLoop-review` and for others usually ahead. A matchup under 10 games says so. Preview mid with `--demo --mid`.
- Only top and mid have counterpicks. `node analysis/draft/lane-signal.mjs <matches.jsonl> [runs] [patch]` tests whether lane leads depend on the matchup beyond champion strength. On 9,842 matches of patch 16.24 they did in top and mid, by a small amount, and not measurably in jungle, bottom or support. Win counts showed no matchup effect in any role. Rerun it before changing `HALF_TRUST` in `companion/counters.ts`.
- `companion/counters.ts` keeps counterpicks out of real drafts until the owner reviews them and `npm --prefix desktop run approve-counters` saves an approved copy, and hides them on any other patch. The owner approved the first lists on 25 December 2026.
- One live draft was followed on patch 16.24 (24 December 2026). Picks, bans, pick turns, ally role swaps and the move to loading were right. Champion trades, a change to your own role, pick order swaps, dodges and reconnecting mid-draft remain unverified live.

## In-game overlay (read only)

`npm --prefix desktop run overlay-preview` downloads the current item prices and pictures from Data Dragon and builds `desktop/dist/ClimbLoop-Overlay.html`, which then works offline. It draws the overlay over a sketched game screen and plays an invented game. The preview never connects to League, and its example build is not from the collected statistics.

- `overlay/view.ts` takes the format of the game's own Live Client Data, so real and invented games use the same code. It passes on only the player's own CS, gold and items.
- League rounds the live CS down to tens on purpose ([Riot's explanation](https://github.com/RiotGames/developer-relations/issues/416)). The overlay shows it as a minimum, such as 80+, and does not work the exact number out from gold.
- `overlay/items.ts` prices the item being built after the parts already owned. It follows the build order unless more gold has gone into a later item.
- The panel changes numbers only. It has no alerts, enemy cooldowns or instructions. Check [Riot's policy](https://support-developer.riotgames.com/hc/en-us/articles/22698698001939-League-of-Legends) again before adding to it.
- `desktop/overlay/ClimbLoop-Overlay.cmd` (or `npm --prefix desktop run overlay`) shows the same invented game on the real screen, top right under the place League shows the time. Add `--compact` for the small size, or `--at 700` to hold one moment. Close its console window to stop.
- `overlay/window.ps1` is that window. It uses only what ships with Windows. It stays on top, takes no focus and lets clicks through, and it draws the lines `overlay/main.ts` sends over a named pipe. It does not touch or read the game itself. Checked on Windows at 3840x2160 and 200% scaling (27 December 2026), but not yet over a running League game, which probably has to be in borderless mode.

- In real games it starts with the draft window (`--no-overlay` turns that off), waits, opens in Practice Tool, draft, blind and quick play games on Summoner's Rift, and closes when the game does. It stays closed in ranked, and in any queue it cannot read, until Riot says whether the overlay is allowed (owner's decision, 28 December 2026). The queue comes from the League client, because the live data does not tell ranked from normal games. `overlay/live.ts` makes one GET request a second to the game's own Live Client Data on this PC. `verifyGame` in `client/owner.ts` first checks, once per game, that the port belongs to the signed `League of Legends.exe`.
- `overlay/plan.ts` takes the path from the approved options only, on their own patch, for the champion and role being played. Among several it picks the one closest to the runes brought. Without an approved build it shows CS alone.
- Riot requires the notice in `lib/notice.ts` where players can readily see it. The draft window and game review always show it. The overlay shows it for its first minute.
- `outputs/overlay.log` keeps the chosen path and one line of numbers a minute, without names, so a finished game can be compared with Riot's record. Following a real game is not verified yet.

## Implementation boundaries

- `lib/draft/session.ts` tracks revisions, session boundaries, confirmed choices and monotonic expiry. `desktop/client/index.ts` projects client-shaped events and reconciles a subscription with a fresh snapshot. It requires an injected verified reader. Only fake transports have been exercised.
- `desktop/import/guard.ts` is a synchronous in-memory simulator. It models per-operation readback, one-use confirmations, user edits, partial failure and time checks. Never attach a live transport to it. The two-second reserve is a test parameter.
- `lib/riot-dashboard.ts` retains optional loadout evidence for newly synced matches in the existing private JSON column. Legacy games remain unknown. Browser projections and the seven-field analysis export stay unchanged.
- `desktop/review/index.ts` compares a deliberate local match selection to the proposed and observed setup. This is a tested library function awaiting a desktop history screen.
- `analysis/draft/` accepts only normalized rows. An authorized source adapter must map exact pages to candidate IDs and resolve first completed items. Run `python -B -m analysis.draft.example` for the input shape. Never treat fixtures as real games. The CLI withholds a distributable pack for unreviewed populations.
- The companion has no installed Electron runtime, trusted live client transport, approved patch catalog or real population dataset. Before enabling those capabilities, record the relevant Riot review, verify timing and confirm readback and shop behavior in a controlled lobby. Keep live reranking and client writes disabled until the corresponding gates pass.

## Coordinating the next batch

`workflow/draft.json` describes the tasks and `workflow/progress.jsonl` records implementation evidence. The scheduler only proposes work. It never launches agents, accesses external systems or grants its own approvals. Pass the number of attempts already consumed in a batch as `npm run draft:next -- 2`. A coordinator assigns at most three non-overlapping tasks, reviews results, checks the combined tree and appends one JSON record per outcome. Use the same failure signature for a repeated failure. Stop a batch at eight attempts.

A record contains `id`, `result` and non-empty `evidence`. Use `partial` while an acceptance condition is missing, `failed` for a failed attempt, `blocked` for an explicit stop and `accepted` for an independently checked story. A `reviewed` record is reserved for an externally documented manual decision. Any blocked story needs coordinator intervention. Never infer approval from passing tests or from the presence of a League installation.
