# Ironman hill climb: reference

## Tiered iteration ladder

Escalate from the cheapest tier that reaches the changed behavior so edits get feedback in seconds-to-minutes:

1. **Tier 0 — Offline tick-record replay (0 engines).** For refactors that keep worker decisions unchanged:
   ```
   bun packages/core/src/replay.ts <record.ticks.ndjson.gz> [--entry <script>] [--allow walkTo,interactNpc] [--json]
   ```
2. **Tier 1 — Single-seed local lockstep (1 engine).** Start only when `bun tools/now.ts` shows >= 6 GiB free RAM and `scripts/measure/bench-start-check.ts` passes. Replay one stage from a downloaded seed directory or checkpoint save:
   ```
   bun scripts/measure/route-chain.ts ironman-plan-stages --probe <stage> --hydrate-from <seed-dir> --seed 9
   bun run bench '^extra:route:ironman-plan-stages:<NN>-<row>$' --all --seed 9 --parallel 1 --profile --set BENCH_START_SAVE=<in.sav> --set BENCH_END_SAVE=<out.sav>
   ```
   `extra:route:ironman-plan-stages:*` cases are marked `known` in `scripts/measure/route-cases.ts`, so `--all` is mandatory. Pass `--set BENCH_START_SAVE=...` and `--set BENCH_END_SAVE=...` rather than POSIX shell env prefixes. Pass `--profile` directly (`aio-practice-bench.ts` rejects `--args`). Add `--set BENCH_PACKET_COUNTS=1 --set BENCH_CACHE=0 --set BENCH_PROFILE_DIR=<outDir>` to capture opcode streams. Check both a tick drop and `PRAYER_GUARD` `protectableTaken=0` (`spent=0` where flicking applies). Never run multi-case or multi-seed benches locally.
3. **Tier 2 — Hosted single-stage or consecutive-range probe.** Replays one stage (`<stage>`) or consecutive rows within one login (`<first>..<last>`) on a throwaway probe branch (`<agent>/<topic>-probe`), without rebuilding prefixes:
   ```
   bun tools/hosted-route.ts ironman-plan-stages --seeds 9 --ref <probe-branch> --no-wait --args "--probe <stage> --hydrate-run <traced-run-id> --set IRONMAN_ELIGIBLE=1"
   bun tools/hosted-route.ts ironman-plan-stages --seeds 9 --ref <probe-branch> --no-wait --args "--probe <first>..<last> --hydrate-run <traced-run-id>"
   ```
   `.github/workflows/ci.yml` downloads the compact `probe-inputs-ironman-plan-stages-s<seed>-<sha>` artifact when available instead of the full audit artifact. `route-chain.ts` allows only `--set IRONMAN_ELIGIBLE=1` and `--set ROUTE_PLAN_DELAY_MS=<n>` on `--probe` (`PROBE_SETS`). It sets `IRONMAN_AUDIT_SAVES=1` for single stages, or `IRONMAN_SESSION_CHAIN=1`, `IRONMAN_ELIGIBLE=1`, `BENCH_PACKET_COUNTS=1`, and `RANDOM_EVENTS=0` for `<first>..<last>`. Do **not** combine `--probe` with `--fast-sim` or `--parallel-checkpoints` (both `tools/hosted-route.ts` and `scripts/measure/route-chain.ts` reject them).
4. **Tier 3 — Hosted parallel checkpoint run (non-probe dev check).** Pass `--parallel-checkpoints` to fan out missed segments from master checkpoints across up to 20 runners via `tools/route-chain-plan.ts`. Add `--fast-sim` (`SIM_NPC_NEAR=96`) for exploratory non-probe runs only, never final proofs.
5. **Tier 4 — Hosted 3-seed proof with trace.** Run once per ready PR and `ready-rows.json` admission:
   ```
   bun tools/hosted-route.ts ironman-plan-stages --seeds 7,8,9 --ref <branch> --args "--trace" --no-wait
   ```

### Account-order and 22-board rehearsals

`.github/workflows/ci.yml` exposes two Ironman rehearsal inputs for `workflow_dispatch`:

- `plan_account=<name>` runs `ironman-plan-stages` on that account's order in `packages/planner/src/ironman-seeds.json` (`IRONMAN_PLAN_ACCOUNT`).
- `public_plan=trial` (or a planner `publicPlan` JSON string) adds rev-289 Slayer and Creature of Fenkenstrain practice rows (`IRONMAN_PUBLIC_PLAN`).

Custom-order and public-plan rehearsal runs are labelled `Rehearsal ...` and do not serve as default-order hydration baselines or automatic base runs for `tools/route-impact.ts`. Pass their explicit run IDs when comparing or hydrating.

## Fast audits, packet checks, sessions, and 3-account rules

- **Streaming route audits and compressed history.** `tools/ironman-stage-review.ts` (`recordSpansByRow`, `forEachRecordLine`) streams each gzipped record once and keeps only the target row ticks. `packages/core/src/tick-record.ts` counts compressed output (`retainedBytes`) when `BENCH_TRACE` and `TICK_RECORD_DIR` are active on local runs, retaining chained practice history past the raw replay limit; cut recordings fail only affected row queries and full audits. `--measure` and `--shared` enforce `MEASURE_FREE_GB = 8`.
- **Unchanged tick-index delta reuse.** `tools/ironman-row-measure.ts` (`stateFolder`, `snapOf`) shares derived `xp`, `inv`, `locs`, `npcs`, `items`, `messages`, and `near` indexes across consecutive ticks whenever a delta line leaves those collections unchanged.
- **One-pass packet-stream frame audit.** `tools/ironman-frames.ts` (`compareFrames`) scans engine `.actions` frames once and keeps only the first unmatched frame per session without resynchronizing the tail. Pair it with `BENCH_PACKET_COUNTS=1` captures summed via `tools/ironman-stage-review.ts <row> --packets <dir>`.
- **Relog cost and carried sessions.** `RELOG_PENALTY_TICKS = 6` (`vendor/rs-sdk/server/engine/src/util/Playtime.ts`) adds 6 ticks per relog to every open board; takeovers and reconnects are not relogs. `scripts/ironman-live-run/session-plan.ts` (`sessionGroups`, `liveSessionGroups`, `canShareLiveSession`, `carriesSessionInto`, `keepsSessionAfter`, `partnerWaitLogsOut`) and `scripts/measure/ironman-plan-route.ts` share the exact session-edge rules between live runs and `IRONMAN_SESSION_CHAIN=1` practice chains.
- **`RANDOM_EVENTS` parity.** Live server random events are off, so practice chains and `aio-practice-bench.ts` run with `RANDOM_EVENTS=0`. `STAGE_GUARDS` (`scripts/ironman-live-run/plan-stages.ts`) keeps `RANDOM_EVENTS=1` in live-runner profiles so worker random-event handlers remain exercised and verified.
- **Review, then play.** The finished runs feed the stage reviews, the fixes and the `READY_ROW` proofs. A run with `live-runner.ts --ready-only` (`scripts/ironman-live-run/ready-gate.ts`, `packages/core/src/ironman-ready-rows.ts`) plays only the rows with a proof and stops logged out at the first stage whose row is absent from `scripts/ironman-live-run/ready-rows.json`. Every entry carries `reviews` (`#<PR>`), `practice` (`READY_ROW` proof), `method` (why the method beats rivals for uncuttable ticks), and optional `note`.

## Cache, hydration, parallel batch hygiene, and CI rules

- **Fresh branch.** Dispatched runs use the branch's own `.github/workflows/ci.yml`, cache rules, and tools. Merge `origin/master` before each batch. `tools/route-impact.ts --run` refuses branches behind their base or with uncommitted tracked edits. If `git fetch` hits a lock on `fleet-trade-claim/*`, fetch master alone (`git fetch origin master`).
- **Segment cache and global cache-busters.** `scripts/measure/dep-cache.ts` keys each segment on its loaded files (sha256) and `saveFingerprint` of its start save. Keep leaf worker edits separate from global cache-busters (`packages/core/src/prayer-guard/guard.ts`, `packages/workers/src/quest/sweep.ts`, `scripts/ironman-live-run/plan-stages.ts`, `packages/core/src/route-service.ts`). `ironman-plan-stages` loads `packages/planner/src/ironman-schedule.ts`, so edits limited to optimizer logic in `packages/planner/src/ironman-model.ts` keep segment hits intact.
- **Parallel worktree and shared-JSON hygiene.** Run leaf worker optimizations in separate worktrees touching only the worker and its unit tests. Do not edit `packages/planner/src/ironman-boards.json`, `packages/planner/src/ironman-seeds.json`, or `scripts/ironman-live-run/ready-rows.json` inside leaf worker PRs; batch those updates in the coordinating session after leaf PRs merge.
- **Harness key limits.** `scripts/measure/bench-exec.ts` (`benchHarnessFiles`, `sdkDigest`) hashes bench harness files, `rs-sdk.pin` and the SDK into every key; an SDK change or an edit to `packages/practice/src/stack.ts` misses every segment. Files matching `isHarnessExcluded` (`scripts/measure/route-chain.ts`, `dep-cache.ts`, `route-manifest.ts`, `*-cases.ts`, presets) do not bust segment keys.
- **No `--no-cache` on hosted `ironman-plan-stages`.** Empty branch caches hydrate from the newest passing master run (`downloadMasterHydrationArtifact` in `tools/route-chain-plan.ts`).
- **PR CI auto-trigger.** An open PR triggers CI automatically on push. Never run `gh workflow run CI` manually on an open PR branch; run exploratory probes on a separate `<agent>/<topic>-probe` branch.
- **Warm engine and speculation.** `scripts/measure/route-chain.ts` resets one engine process between segments (`POST /reset`). Pass `--set ROUTE_CHAIN_WARM_REUSE=0` or `--trace` to isolate segments in child processes. `ROUTE_CHAIN_SPECULATE=n` runs parallel engines locally and can shift wall-clock-budgeted plans; pass `--args "--no-speculate"` for matched single-segment comparisons.
- **Exact segment IDs.** The single canonical route in `scripts/measure/route-cases.ts` is `ironman-plan-stages` (derived from `scripts/ironman-live-run/plan-stages.ts`). `--from` and `--to` accept bare row/segment IDs without `NN-` prefixes; `tools/hosted-route.ts` validates them against the route table at `--ref` before dispatch.
- **API budget and local logs.** Agents sharing a GitHub token share 5,000 REST calls/hour. `tools/hosted-route.ts` polls with `--no-wait` and `--run <id>` (one list call per round). Check quota with `gh api rate_limit` (free). `tools/route-ledger.ts --run` and `tools/route-impact.ts --compare` cache artifacts via `tools/route-runs.ts` under `.practice/route-runs/<run id>/`.
- **Fast local tools and route warming.** `tools/typecheck-narrow.ts` runs native TypeScript 7 on the changed files and their importers, and keeps each pass. Warm route searches via `bun tools/route-prewarm.ts --ironman` and monitor restarts and plan-cache hit share via `bun tools/route-service-report.ts`.
- **`route-impact.ts` `--full-chain` guard.** `tools/route-impact.ts --run` reuses matching runs via `route-manifest.json` (`pickContentAddressedRun`). `staticFullChainRefusal` blocks accidental full-route static replays unless `--full-chain` is explicit. Reserve `--full-chain` for route-table or optimizer PRs; use `--hydrate-run` probes and `--compare` for leaf worker edits.

## Stage-review checklist (OI-4 / OI-20 / OI-21)

| # | Check | Tool / Command | Pass condition |
|---|---|---|---|
| 1 | Ticks & board-ticks | `bun scripts/ironman-live-run/stage-table.ts --account <name>` | Logged-in ticks and relog penalties (`6` per open board) match or beat plan. |
| 2 | Actions / tick | `bun tools/ironman-stage-review.ts <row> --measure` | Commands, repeats, and refusals show no progress-less retry loop. |
| 3 | Packet counts & framing | `bun tools/ironman-stage-review.ts <row> --packets <dir>` / `bun tools/ironman-frames.ts <seed-dir>` | Observed frames match encoded opcodes with zero gaps or socket errors. |
| 4 | Strict item sources | `bun tools/ironman-stage-audit.ts --account <name>` / `bun tools/item-sources.ts` | Every item comes from shops, spawns, kills, or own skills (no market or owned helper). |
| 5 | Own kills & pickups | `tools/ironman-stage-audit.ts` (`pickup`) / `packages/core/src/ironman-ground-gate.ts` | Drops belong to the account; 0 refused ground pickups on the run in play. |
| 6 | Worn vs owned kit | `tools/ironman-stage-audit.ts` (`kit`) / `bun tools/gear.ts best <slot>` | Best owned tool/gear is worn; no better no-detour upgrade skipped. |
| 7 | Bench parity | `tools/ironman-stage-review.ts <row> --measure` / `tools/ironman-stage-audit.ts` (`bench`) | Live state, guards, and ticks match practice with no missing preset gap. |
| 8 | `<5%` luck check | `tools/ironman-stage-review.ts <row> --measure` (`READY_ROW` spread) | Outliers past 5% tail RNG odds are separated from code waste. |
| 9 | Idle & online waits | `bun tools/route-ledger.ts --run <id> --trace` / `packages/core/src/wait-offline.ts` | Code-cuttable waits (`botWait`, `rest`) pass `codeCheck`; waits > 6 ticks + login log out. |
| 10 | Contested resources | `packages/core/src/shop-seen.ts` / `tools/ironman-stage-review.ts --shared` | Stock-0 shops and depleted spawns match empty-shop plans and offline wait policy. |
| 11 | Rival methods | `packages/planner/src/ironman-candidates.json` / `research/tick-tricks-web.md` | Best measured option recorded in `ready-rows.json` `method`. |

## Tools by step

| Step | Tool / Command | Purpose |
|---|---|---|
| 1 | `bun packages/planner/src/scout-cli.ts --out=<all> --ironman-out=<im> [--max-age-ms=N] [--fresh-account=<name>] [--dry-run]` | Refresh all-players and official Iron Man hiscore snapshots. |
| 1 | `bun packages/planner/src/ironman-cli.ts [snapshot] --mode=realistic\|floor --order --levers [--json] [--candidates] [--no-seed] [--write-seed] [--account <name> --keep <n> [--status <file> \| --from-new] \| --next] [--write-account] [--public-measurements=<file>] [--all-players]` | Score guide against optimized order: board-tick sum, Overall, QP, rank sum, evidence, and levers. |
| 1, 7 | `tools/ironman-boards.ts` | Builds `ironman-boards` lines for `bun tools/now.ts --all` (ranks and projected rival finishes of each run in play, from the forecast of `tools/race.ts`). |
| 1, 7 | `tools/ironman-now.ts` | Builds the `ironman` lines for `bun tools/now.ts --all`: stage, ticks vs plan, idle share, owner hold and race splits of each run in play, and one line for a finished run. |
| 2 | `bun tools/ironman-stage-audit.ts [--account <name>] [--root <checkout>] [--from <n>] [--no-write]` | Offline audit of unpassed plan stages (`source`, `pickup`, `kit`, `ticks`, `bench`, `deadxp`). |
| 2 | `bun scripts/ironman-live-run/plan-stages.ts` | Prints every stage with workers, `GAP` lines, and `first_gap` (0 gaps). |
| 2 | `bun scripts/ironman-live-run/stage-table.ts [--account <name>] [--logs <dir>]` | Per-stage logged-in ticks, relogs, XP and board-ticks from the stage logs. The first line gives the board clock. |
| 2, 6 | `bun tools/ironman-calibrate.ts --run <log> [--run-id <id>] [--write]` | Computes and writes per-row `calibration` factors in `packages/planner/src/ironman-boards.json`. |
| 2, 6 | `bun tools/ironman-calibrate.ts --run <log> --practice <account> --stages <folder>` | Stores the row prices of the order search (`packages/planner/src/ironman-prices.json`), and the row ticks and the closing row of each board from a practice run of the account's own order, for the forecast of `tools/race.ts`. |
| 2 | `bun tools/item-sources.ts [--market <file>] [--owned] [--practice <dir>] [--out <file>]` | Strict item source lookup (`knowledge/item-sources.json`) with content `file:line`. |
| 2, 4 | `bun tools/gear.ts best <slot> [--weights b:w,...] [--levels k=v,...] [--quests "Q"] [--top N] [--all]` | Ranked wearables for given stats and quest unlocks. The first line gives the weights. |
| 2 | `bun tools/route-audit.ts [--list] [--limit=N] [--offset=N] [--output=<dir>]` | Offline navigation audit across weak and strong profiles. |
| 3, 6 | `bun tools/ironman-stage-review.ts <row> [--accounts A,B] [--root <checkout>] [--packets <dir>] [--measure] [--trace <dir>]...` | Compares live receipts/logs, planner, practice, packets, and tick records; prints `READY_CHECK` and `READY_ROW`. |
| 3 | `bun tools/ironman-stage-review.ts --shared [--accounts A,B] [--root <checkout>] [--trace <dir>]...` | One-pass streaming waste sum across all rows by shared subsystem plus log causes. |
| 3 | `tools/ironman-row-measure.ts` | Tick-by-tick phase classifier, idle split (`timer`, `botWait`, `rest`, `respawn`, `script`, `rule`), floors, and `codeCheck`. |
| 3 | `packages/core/src/tick-record.ts` | Gzipped per-tick state, command, result, packet opcode, and row-marker recording (`retainedBytes` for long local traces). |
| 3, 6 | `bun tools/route-ledger.ts --run <id> [--route <name>] [--seed <n>] [--segment <id>] [--trace] [--gap 8] [--prayer-audit]` | Per-seed/segment ticks, LEDGER kinds, `idleBy`, milestones, `PRAYER_GUARD` audit, and refused inputs. |
| 3 | `bun tools/tick-waste.ts [--latest] [--since-hours <n>] [--by-account]` | Live tick waste per script family (stand, idle, move, anim, idle reasons). |
| 4 | `bun tools/game-data.ts script <pattern>` | Server script triggers with `p_delay`, queues, modals, and state mutations. |
| 4 | `bun tools/plan-cost.ts --orders <start> <end> <stops...> [--hp <n>] [--combat <n>] [--coins <n>] [--avoid-harm]` | Walk cost across every permutation of up to 7 stops. |
| 4 | `bun tools/ironman-travel.ts --write` | Regenerates `packages/planner/src/ironman-travel.json` after hub or shortcut edits. |
| 4 | `bun tools/brief.ts "<words>"` / `bun tools/script-index.ts <words>` | Finds matching capability registry entries, owner ideas, task-map rows, and existing scripts. |
| 4 | `bun tools/experiment-ledger.ts --summary\|--validate-inventory\|--validate-attempt\|--append [--ledger <path>] [--inventory <path>]` | Structured experiment tracking for candidate inventories and measured attempts. |
| 5 | `bun packages/core/src/replay.ts <record.ticks.ndjson.gz> [--entry <script>] [--allow walkTo,interactNpc] [--json]` | Zero-engine deterministic replay of worker edits against a recorded session. |
| 5 | `bun scripts/measure/route-chain.ts ironman-plan-stages --probe <stage> --hydrate-from <seed-dir> --seed 9 [--set IRONMAN_ELIGIBLE=1]` | Local single-stage or span replay from a verified checkpoint save. |
| 5 | `bun run bench '^extra:route:ironman-plan-stages:<NN>-<row>$' --all --seed 9 --parallel 1 --profile --set BENCH_START_SAVE=<in.sav> --set BENCH_END_SAVE=<out.sav>` | Single-case local lockstep replay from a checkpoint save (add `--set BENCH_PACKET_COUNTS=1` for packets). |
| 5 | `bun tools/hosted-bench.ts '<pattern>' [--seeds 7,8,9] [--args '--profile'] [--seed-jobs <n>] [--batch <n>] [--no-batch] [--ref <branch>] [--no-wait] [--run <id>]` | Hosted standalone bench cases (exit 1 = case fail, exit 2 = no result). |
| 5, 6 | `bun tools/hosted-route.ts ironman-plan-stages [--seeds 7,8,9] [--ref <branch>] [--args "..."] [--parallel-checkpoints] [--fast-sim] [--run <id>] [--no-wait]` | Hosted route chain, stage probe (`--probe`), or parallel checkpoint dev run. |
| 5 | `tools/route-chain-plan.ts` | Plans dynamic guess slices, `parallel-checkpoints` fan-out (up to 20 runners), and master hydration. |
| 5, 6 | `bun tools/run-files.ts <run id> [words ...] [--artifact <word>] [--get]` | Lists the files of a hosted run, or takes single ones (worker log, tick record) without the whole artifact. |
| 5, 6 | `tools/route-runs.ts` | Downloads and caches hosted route-chain artifacts under `.practice/route-runs/` and diffs saves. |
| 6, 8 | `bun tools/route-impact.ts [--base <ref>] [--head <ref>] [--modules-run <ids>] [--no-runtime] [--json] [--compare <base> <head> --route ironman-plan-stages] [--allow-outcome] [--run [--full-chain] [--seeds 7,8,9]]` | Segment closure inspection, run pairing/outcome diff, and guarded hosted route replay. |
| 6 | `bun tools/ironman-receipts.ts <dir> <commit> 7,8,9 [--qualify] [--account <name>]` | Offline audit of downloaded uncached `ironman-plan-stages` runs against the clean checkout. |
| 6 | `bun tools/ironman-frames.ts <seed-dir>` | One-pass client/server packet-stream frame audit of a traced chain seed directory. |
| 6, 7 | `scripts/ironman-live-run/ready-gate.ts` / `scripts/ironman-live-run/ready-rows.json` | Gates `live-runner.ts --ready-only` on reviewed, practice-passed rows with `method` evidence. |
| 6, 7 | `scripts/ironman-live-run/session-plan.ts` / `scripts/measure/ironman-plan-route.ts` | Shared carried-session edges and login grouping for live runs and `IRONMAN_SESSION_CHAIN=1` chains. |
| 7 | `scripts/ironman-live-run/live-runner.ts [--account <name>] [--alt <name>] [--from <id>] [--to <id>] [--resume] [--ready-only]` | Live stage runner (borrowed sessions, receipt writing, offline waits, release pinning). |
| 7 | `scripts/ironman-live-run/plan-row-live.ts` / `scripts/ironman-live-run/owner-hold.ts` | Live plan-row host, stop files, account reservation, and owner hold checks. |
| 7 | `packages/core/src/ironman-ground.ts` / `packages/core/src/ironman-ground-gate.ts` | Official Iron Man ground-loot rules and packet gate. |
| 7 | `packages/core/src/shop-seen.ts` / `packages/workers/src/market/ironman-shop-guard.ts` | `SHOP_SEEN` recording, `shouldLookInShop` EV test, and Iron Man shop protections. |
| 7 | `packages/core/src/wait-offline.ts` | Offline wait protocol (`shouldWaitOffline`, `waitOfflineText`, `offlineRespawnAsk`, `isContestedWait`). |
| 7 | `tools/fail-loops.ts [hours]` | Live fast-fail loops and shared faults across accounts. |
| 7 | `tools/route-prewarm.ts [--ironman] [--logs <dir>] [--hours <n>] [--bot <account>] [--rows <r,...>] [--dry] [--force]` | Prewarms `route-service` path searches for upcoming Ironman stages. |
| 7 | `tools/route-service-report.ts [--log <file>] [--since <ISO>]` | Summarizes `route-service` restarts, idle holds, and plan-cache hit share. |

Non-strict tools targeting Haggis (do not use for strict Ironman runs): `packages/planner/src/rank-cli.ts`, `packages/planner/src/supply-bill.ts`, `packages/planner/src/unlock-bill.ts`, `packages/planner/src/travel-gen.ts`, `tools/measure/floor-drift-check.ts`.

## Triage order for a failed or slow seed

Stop at the first item that explains the failure or regression:

1. Read the `RESULT` line and first failed segment via `bun tools/route-ledger.ts --run <id> --seed <n>`.
2. Check whether the diff or an earlier segment changed state: compare `git diff --stat origin/master...HEAD` against `<segment>.modules.json`, and run `bun tools/route-impact.ts --compare <base> <head> --route ironman-plan-stages` for upstream outcome diffs. If neither applies, rerun the seed once to separate flake from regression.
3. For `RESULT fail stalled: event loop blocked` or `tick stream stalled`, shrink or move the synchronous search off the loop. Larger budgets worsen stalls.
4. Inspect refused inputs (`ok=false`) and long gaps with `--trace`, plus framing anomalies with `bun tools/ironman-frames.ts <seed-dir>`.
5. Run `bun tools/ironman-stage-review.ts <row> --measure --trace <dir>` to split cuttable code waste (`botWait`, `rest`, refused commands) from uncuttable waits (`timer`, `respawn`, `script`, `rule`).
6. Check `PRAYER_GUARD` (`--prayer-audit`): confirm `protectableTaken=0` (`spent=0` where flicking applies).
7. Read worker `NOTE` lines for progress-less retry loops (every loop needs a position, item count, or varp progress check and an exit).
8. Check walker "no route" (ladder, quest door, or weak-account danger rule), missing gates (level, QP, item), empty shops against `SHOP_SEEN`, and strict combat survivability (food, prayer, aggressive NPCs closing dialogs).
9. Compare traces across seeds 7, 8, and 9 for seed variance. Reproduce suspicious single-seed regressions via `--probe <stage> --hydrate-run <id>` with the change enabled and disabled before classifying them as noise.

## Invariants, measured rejects, and open gap

- **Zero reinvention.** Check `.practice/ironman-archaeology/local-harvest.md`, `.practice/ironman-archaeology/github-harvest.md`, `.practice/ironman-hill-climb/roi-targets.md`, and `research/tick-tricks-web.md` (`### 19.3 Reject`) before designing or benching a candidate.
- **Optimizer local optima.** Compare stored seeds against `--no-seed` before treating an order as optimal.
- **Formula-based tests.** When a row rate changes, assert the planner formula (`setupTicks`, XP rate, `keepTicks` bank trips) rather than pinning an obsolete constant.
- **Seed coverage of new branches.** Log a `NOTE` line on every new conditional worker branch and count how many of seeds 7, 8, and 9 hit it.
- **Unreadable closures.** If `tools/route-impact.ts` fails on an unreadable closure, fix `packages/core/src/worker-release/closure.ts` in its own PR (edits there move worker release digests and stale fleet qualifications), and pair base/head runs with `--compare` meanwhile.
- **Keep bench cases bounded.** Cap single bench cases under 10 minutes, pass `--profile` past 1 minute, and run one heavy local job at a time.
- **Coordinate shared files.** Check `gh pr list` and `git log origin/master` for batch files before starting final proof runs.
- **Key measured rejects (full list in `research/tick-tricks-web.md`):** splashed Curse with superheat, Watchtower teleport loop for laws, tele-alching (both spells use `p_delay`), doubled-budget walk-plan retry on timeout, Body altar vs Fire altar for Runecraft 99, delayed-click cage/harpoon vs fly fishing, flinch 2-tick woodcutting vs knife reset, oak vs willow, and adamant axe detour for `wc-3t-draynor` in realistic mode.
- **Open gap:** `packages/planner/src/ironman-cli.ts` prints `#1`, `#10`, and `#21` ticks rather than per-board tick margins (`gapTo1`, `gapTo10`, `gapTo21`), even though `packages/planner/src/ironman-schedule.ts` (re-exported by `packages/planner/src/ironman-model.ts`) computes them.
