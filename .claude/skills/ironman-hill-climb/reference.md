# Ironman hill climb: reference

## Run loop and fast iteration

Walk from the cheapest verification tier up so every edit gets fast feedback before spending a full 3-seed chained run:

1. **Offline tick-record replay (0 engines).** For refactors that keep worker decisions unchanged, replay a gzipped record with `bun packages/core/src/replay.ts <record.ticks.ndjson.gz> [--allow walkTo,interactNpc]`.
2. **Local single-stage probe (1 engine).** When free RAM >= 6 GiB and `scripts/measure/bench-start-check.ts` passes, replay one stage from a downloaded seed directory or checkpoint save:
   ```
   bun scripts/measure/route-chain.ts ironman-plan-stages --probe <stage> --hydrate-from <seed-dir> --seed 9
   BENCH_START_SAVE=.practice/ironman-hill-climb/checkpoints/s9/<prev>.sav bun run bench extra:route:ironman-plan-stages:<NN>-<row> --seed 9 --args '--profile'
   ```
   Verify both a tick drop and `PRAYER_GUARD` `protectableTaken=0` (with `spent=0` where flicking applies). Never run multi-case or multi-seed benches locally.
3. **Hosted stage probe.** Replay one stage or a consecutive span (`<first>..<last>`) in one carried login on a throwaway probe branch (`<agent>/<topic>-probe`). The workflow fetches only the verified checkpoint inputs:
   ```
   bun tools/hosted-route.ts ironman-plan-stages --seeds 9 --ref <probe-branch> --args "--probe <stage> --hydrate-run <traced-run-id> --set IRONMAN_ELIGIBLE=1" --no-wait
   ```
   Add `--set ROUTE_PLAN_DELAY_MS=<n>` when testing route-service latency.
4. **Hosted parallel checkpoint run.** For full-route development checks across many missed segments, pass `--parallel-checkpoints` (fans out missed segments across up to 20 runners via `tools/route-chain-plan.ts`). Add `--fast-sim` (`SIM_NPC_NEAR=96`) only for exploratory probes, never final proofs.
5. **Hosted 3-seed proof with trace.** For ready PRs and `ready-rows.json` admissions:
   ```
   bun tools/hosted-route.ts ironman-plan-stages --seeds 7,8,9 --ref <branch> --args "--trace" --no-wait
   ```

### Account-order and 22-board rehearsals

`.github/workflows/ci.yml` exposes two Ironman rehearsal inputs for `workflow_dispatch`:

- `plan_account=<MoreHaggis|HaggisIron|IronKilt>` runs `ironman-plan-stages` on that account's order in `packages/planner/src/ironman-seeds.json` (`IRONMAN_PLAN_ACCOUNT`).
- `public_plan=trial` (or a planner `publicPlan` JSON string) adds rev-289 Slayer and Creature of Fenkenstrain practice rows (`IRONMAN_PUBLIC_PLAN`).

Custom-order and public-plan rehearsal runs are labelled `Rehearsal ...` and do not serve as default-order hydration baselines or automatic base runs for `tools/route-impact.ts`. Pass their explicit run IDs when comparing or hydrating.

### Cache, hydration, and CI rules

- **Fresh branch.** Dispatched runs use the branch's own `.github/workflows/ci.yml`, cache rules, and tools. Merge `origin/master` before each batch. `tools/route-impact.ts --run` refuses branches behind their base or with uncommitted tracked edits. If `git fetch` hits a lock on `fleet-trade-claim/*`, fetch master alone (`git fetch origin master`).
- **Segment cache.** `scripts/measure/dep-cache.ts` keys each segment on its loaded files (sha256) and `saveFingerprint` of its start save. Keep leaf worker edits separate from global cache-busters (`packages/core/src/prayer-guard/guard.ts`, `packages/workers/src/quest/sweep.ts`, `scripts/ironman-live-run/plan-stages.ts`, `packages/core/src/route-service.ts`). `ironman-plan-stages` loads `packages/planner/src/ironman-schedule.ts`, so edits limited to optimizer logic in `packages/planner/src/ironman-model.ts` keep segment hits intact.
- **Harness key limits.** `scripts/measure/bench-exec.ts` (`benchHarnessFiles`, `sdkAndPatchesDigest`) hashes bench harness files and engine patches into every key; changes to `patches/` or `packages/practice/src/stack.ts` miss every segment. Files matching `isHarnessExcluded` (`scripts/measure/route-chain.ts`, `dep-cache.ts`, `route-manifest.ts`, `*-cases.ts`, presets) do not bust segment keys.
- **No `--no-cache` on hosted `ironman-plan-stages`.** Empty branch caches automatically hydrate from the newest passing master run (`downloadMasterHydrationArtifact` in `tools/route-chain-plan.ts`).
- **PR CI auto-trigger.** An open PR triggers CI automatically on push. Never run `gh workflow run CI` manually on an open PR branch; run exploratory probes on a separate `<agent>/<topic>-probe` branch.
- **Warm engine and speculation.** `scripts/measure/route-chain.ts` resets one engine process between segments (`POST /reset`). Pass `--set ROUTE_CHAIN_WARM_REUSE=0` or `--trace` to isolate segments in child processes. `ROUTE_CHAIN_SPECULATE=n` runs parallel engines locally and can shift wall-clock-budgeted plans; pass `--args "--no-speculate"` for matched single-segment comparisons.
- **Exact segment IDs.** The single canonical route in `scripts/measure/route-cases.ts` is `ironman-plan-stages` (derived from `scripts/ironman-live-run/plan-stages.ts`). `--from` and `--to` accept bare row/segment IDs without `NN-` prefixes; `tools/hosted-route.ts` validates them against the route table at `--ref` before dispatch.
- **API budget and local logs.** All agents sharing a GitHub token share 5,000 REST calls/hour. `tools/hosted-route.ts` polls with `--no-wait` + `--run <id>` using one list call per round. Check quota with `gh api rate_limit` (free). `tools/route-ledger.ts --run` and `tools/route-impact.ts --compare` cache downloaded logs under `.practice/route-runs/<run id>/`; search worker `NOTE` and `WARN` lines there with `rg --no-ignore`.
- **Fast local tools.** `tools/typecheck-narrow.ts` keeps a warm TypeScript daemon. Multi-case local benches reuse a warm engine (`BENCH_WARM_REUSE=0` disables it). Always pass `--profile` on runs longer than 1 minute. Warm the route service locally with `tools/route-prewarm.ts` when needed.
- **Base run reuse.** `tools/route-impact.ts --run` reuses a matching base or head run via `route-manifest.json` (`pickContentAddressedRun`). Do not pass `--full-chain` unless the PR changes route tables or optimizer order; broad static closures refuse full-chain replays by default.

## Tools by step

| Step | Tool / Command | Purpose |
|---|---|---|
| 1 | `bun packages/planner/src/scout-cli.ts --out=<all> --ironman-out=<im> [--max-age-ms=N]` | Refresh all-players and official Iron Man hiscore snapshots (swarm refreshes automatically past 50 minutes). |
| 1 | `bun packages/planner/src/ironman-cli.ts [snapshot] --mode=realistic\|floor --order --levers [--json] [--candidates] [--no-seed] [--write-seed] [--account <name> --keep <n> [--status <file> \| --from-new] \| --next] [--write-account] [--public-measurements=<file>] [--all-players]` | Score guide against optimized order: board-tick sum, Overall, Quest Points, rank sum, evidence, and top optimization levers. |
| 1, 7 | `tools/ironman-boards.ts` | Generates `ironman-boards` status lines for `tools/now.ts` comparing live ranks and projected rival finishes. |
| 1, 7 | `tools/ironman-now.ts` | Generates live `ironman` account summary lines (stage, ticks vs plan, idle share, owner hold) for `tools/now.ts`. |
| 2 | `bun tools/ironman-stage-audit.ts [--account <name>] [--from <n>] [--no-write]` | Offline audit of unpassed plan stages (`source`, `pickup`, `kit`, `ticks`, `bench`, `deadxp`). Writes `.practice/live/ironman-stage-audit/<account>.json`. |
| 2 | `bun scripts/ironman-live-run/plan-stages.ts` | Prints every stage with workers, `GAP` lines, and `first_gap`. |
| 2 | `bun scripts/ironman-live-run/stage-table.ts [--account <name>] [--logs <dir>]` | Per-stage logged-in ticks, XP, and board-ticks across receipts and stage logs (`scripts/ironman-live-run/stage-logs.ts`). |
| 2, 6 | `bun tools/ironman-calibrate.ts --run <log> [--run-id <id>] [--write]` | Computes and writes per-row `calibration` factors in `packages/planner/src/ironman-boards.json` from `ROUTE_CHAIN_ROW` lines. |
| 2 | `bun tools/item-sources.ts` | Strict item source lookup (`knowledge/item-sources.json`) with content `file:line`. |
| 2, 4 | `bun tools/gear.ts best <slot> --levels ... --quests ...` | Ranked wearables for given stats and quest unlocks. |
| 2 | `bun tools/route-audit.ts [--list] [--limit=N] [--offset=N]` | Offline navigation audit across weak and strong profiles. |
| 3, 6 | `bun tools/ironman-stage-review.ts <row> [--accounts A,B] [--packets <dir>] [--measure] [--trace <dir>]...` | Compares live receipts/logs, planner, hosted practice, packets, and tick records. `--measure` prints `READY_CHECK` and `READY_ROW`. |
| 3 | `bun tools/ironman-stage-review.ts --shared [--accounts A,B] [--trace <dir>]...` | Sums waste across all plan rows by shared code subsystem (walker, bank, shop, dialogue, combat, action, wait). |
| 3 | `tools/ironman-row-measure.ts` | Tick-by-tick phase classifier (`travel`, `bank`, `shop`, `dialogue`, `combat`, `action`, `wait`), idle split (`timer`, `botWait`, `rest`, `respawn`, `script`, `rule`), and game-rule floors. |
| 3 | `packages/core/src/tick-record.ts` | Gzipped per-tick state, command, result, packet opcode, and row-marker recording (`.practice/ticks/<script>/`). |
| 3, 6 | `bun tools/route-ledger.ts --run <id> [--route <name>] [--seed <n>] [--segment <id>] [--trace] [--gap 8] [--prayer-audit]` | Per-seed/segment ticks, LEDGER kinds, `idleBy`, longest idle stretches, milestones, `PRAYER_GUARD` audit, and refused inputs (`--trace`). |
| 3 | `bun tools/tick-waste.ts [--latest] [--since-hours n] [--by-account]` | Live tick waste per script family (stand, idle, move, anim, and idle reasons). |
| 4 | `bun tools/game-data.ts script <pattern>` | Server script triggers with `p_delay`, queues, modals, and state mutations (also `npc`, `obj`, `loc`, `varp`). |
| 4 | `bun tools/plan-cost.ts --orders <start> <end> <stops...>` | Walk cost across every permutation of up to 7 stops. |
| 4 | `bun tools/ironman-travel.ts --write` | Regenerates `packages/planner/src/ironman-travel.json` after hub or shortcut edits. |
| 4 | `bun tools/brief.ts "<words>"` / `bun tools/script-index.ts <words>` | Finds matching capability registry entries, owner ideas, task-map rows, and existing scripts. |
| 4 | `bun tools/experiment-ledger.ts --summary\|--validate-inventory\|--validate-attempt\|--append` | Structured experiment tracking for candidate inventories and measured attempts. |
| 5 | `bun packages/core/src/replay.ts <record.ticks.ndjson.gz> [--entry <script>] [--allow ...]` | Zero-engine deterministic replay of worker edits against a recorded session. |
| 5 | `bun scripts/measure/route-chain.ts ironman-plan-stages --probe <stage> --hydrate-from <seed-dir> --seed 9` | Local single-stage replay from a hydrated seed directory. |
| 5 | `bun tools/hosted-bench.ts '<pattern>' --seeds 7,8,9 --args '--profile'` | Hosted standalone bench cases (exit 1 = case fail, exit 2 = no result). |
| 5, 6 | `bun tools/hosted-route.ts ironman-plan-stages [--seeds 7,8,9] [--ref <branch>] [--args "..."] [--parallel-checkpoints] [--fast-sim] [--run <id>] [--no-wait]` | Hosted route chain, stage probe (`--probe`), or parallel checkpoint dev run. |
| 6, 8 | `bun tools/route-impact.ts [--compare <base> <head> --route ironman-plan-stages] [--run --full-chain]` | Pairs base and head runs by seed and bare segment ID (tracks moved segments and end-save outcome diffs). |
| 6 | `bun tools/ironman-receipts.ts <dir> <commit> [7,8,9] [--qualify] [--account <name>]` | Offline audit of downloaded uncached `ironman-plan-stages` runs against the clean patched checkout. |
| 6 | `bun tools/ironman-frames.ts <seed-dir>` | Checks observed client/server frame streams of a traced chain seed directory. |
| 6, 7 | `scripts/ironman-live-run/ready-gate.ts` / `scripts/ironman-live-run/ready-rows.json` | Gates `live-runner.ts --ready-only` on reviewed, practice-passed rows with recorded `method` evidence. |
| 7 | `scripts/ironman-live-run/live-runner.ts` / `scripts/ironman-live-run/plan-row-live.ts` | Live stage runner (borrowed continuous sessions, receipt writing, offline waits, release pinning). |
| 7 | `scripts/ironman-live-run/owner-hold.ts` | Account reservation, stop files, and owner hold checks (`stop-<name>.held`). |
| 7 | `packages/core/src/ironman-ground.ts` / `packages/core/src/ironman-ground-gate.ts` | Official Iron Man ground-loot rules and packet gate. |
| 7 | `packages/core/src/shop-seen.ts` / `packages/workers/src/market/ironman-shop-guard.ts` | `SHOP_SEEN` recording, `shouldLookInShop` EV test, and Iron Man shop protections. |
| 7 | `packages/core/src/wait-offline.ts` | Offline wait protocol (`shouldWaitOffline`, `waitOfflineText`, `offlineRespawnAsk`, `isContestedWait`). |
| 7 | `tools/fail-loops.ts [hours]` | Live fast-fail loops and shared faults across accounts. |
| 7 | `tools/route-prewarm.ts` | Prewarms `route-service` path searches for upcoming stages. |

Non-strict tools that target Haggis (do not use for strict Ironman runs): `packages/planner/src/rank-cli.ts`, `packages/planner/src/supply-bill.ts`, `packages/planner/src/unlock-bill.ts`, `packages/planner/src/travel-gen.ts`, `tools/measure/floor-drift-check.ts`.

## Triage order for a failed or slow seed

Stop at the first item that explains the failure or regression:

1. Read the `RESULT` line and first failed segment via `bun tools/route-ledger.ts --run <id> --seed <n>`.
2. Check whether the diff or an earlier segment changed state: inspect `git diff --stat origin/master...HEAD` against `<segment>.modules.json`, and run `bun tools/route-impact.ts --compare <base> <head> --route ironman-plan-stages` for upstream outcome diffs. If neither applies, rerun the seed once to separate flake from regression.
3. For `RESULT fail stalled: event loop blocked` or `tick stream stalled`, shrink or move the synchronous search off the loop. Larger budgets worsen stalls.
4. Inspect refused inputs (`ok=false`) and long gaps with `--trace`, plus framing anomalies with `bun tools/ironman-frames.ts <seed-dir>`.
5. Run `bun tools/ironman-stage-review.ts <row> --measure --trace <dir>` to split cuttable code waste (`botWait`, `rest`, refused commands) from uncuttable waits (`timer`, `respawn`, `script`, `rule`).
6. Check `PRAYER_GUARD` (`--prayer-audit`): confirm `protectableTaken=0` (and `spent=0` where flicking applies).
7. Read worker `NOTE` lines for progress-less retry loops (every loop needs a position, item count, or varp progress check and an exit).
8. Check walker "no route" (ladder, quest door, or weak-account danger rule), missing gates (level, QP, item), empty shops against `SHOP_SEEN`, and strict combat survivability (food, prayer, aggressive NPCs closing dialogs).
9. Compare traces across seeds 7, 8, and 9 for seed variance. Reproduce suspicious single-seed regressions via `--probe <stage> --hydrate-run <id>` with the change enabled and disabled before classifying them as noise.

## Invariants and durable lessons

- **Zero reinvention.** Check `.practice/ironman-archaeology/local-harvest.md`, `.practice/ironman-archaeology/github-harvest.md`, `.practice/ironman-hill-climb/roi-targets.md`, and `research/tick-tricks-web.md` (`### 19.3 Reject`) before designing or benching a candidate.
- **Optimizer local optima.** Compare stored seeds against `--no-seed` before treating an order as optimal.
- **Formula-based tests.** When a row rate changes, assert the planner formula (`setupTicks`, XP rate, `keepTicks` bank trips) rather than pinning an obsolete constant.
- **Seed coverage of new branches.** A 3-seed pass can leave a conditional worker branch unexecuted. Log a `NOTE` line on every new branch and count how many seeds hit it.
- **Unreadable closures.** If `tools/route-impact.ts` fails on an unreadable closure, fix `packages/core/src/worker-release/closure.ts` in its own PR (edits there move worker release digests and stale fleet qualifications), and pair base/head runs with `--compare` meanwhile.
- **Keep bench cases bounded.** Cap single bench cases under 10 minutes, pass `--profile` past 1 minute, and run one heavy local job at a time.
- **Coordinate shared files.** Check `gh pr list` and `git log origin/master` for batch files before starting final proof runs.
- **Key measured rejects (full list in `research/tick-tricks-web.md`):** splashed Curse with superheat, Watchtower teleport loop for laws, tele-alching (both spells use `p_delay`), doubled-budget walk-plan retry on timeout, Body altar vs Fire altar for Runecraft 99, delayed-click cage/harpoon vs fly fishing, flinch 2-tick woodcutting vs knife reset, oak vs willow, and adamant axe detour for `wc-3t-draynor` in realistic mode.

## Open gap

- `packages/planner/src/ironman-cli.ts` prints `#1`, `#10`, and `#21` ticks rather than per-board tick margins (`gapTo1`, `gapTo10`, `gapTo21`), even though `packages/planner/src/ironman-model.ts` computes them.
