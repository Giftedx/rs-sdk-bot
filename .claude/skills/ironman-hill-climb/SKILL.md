---
name: ironman-hill-climb
description: "Run a structured hill-climb pass on the strict Ironman end-to-end plan across all 22 public boards (MoreHaggis, HaggisIron, IronKilt): score, audit, measure tick/packet waste, bench optimizations, prove on ironman-plan-stages, update ready-rows, and ship. Do NOT use for PvP hill-climb (pk-spar-climb.ts) or non-Ironman Haggis/specialist planning."
disable-model-invocation: true
---

# Ironman hill climb

<context>
Race all 22 public boards on one strict solo clock (Rev 289: Overall, 20 skills including Slayer, and 147 Quest Points across 69 quests including Creature of Fenkenstrain; `packages/planner/src/public-hiscores.json`). Each logged-in tick costs 1 board-tick per open board. Each relog costs `6` ticks (`RELOG_PENALTY_TICKS`) per open board. Takeovers and reconnects are not relogs; logged-out time is free.

Use the [multi-hiscore speedrun score](../../../GLOSSARY.md#accounts-and-goals) from `packages/planner/src/ironman-cli.ts`. Compare plans on the same hiscore snapshot; the primary objective is the **board-tick sum** (ranks are the tie-break).

Three runs share the same codebase, with per-account orders in `packages/planner/src/ironman-seeds.json` (`orders`, `accounts`, `next`):

- **MoreHaggis** (official Iron Man, Iron Man hiscores): obeys `packages/core/src/ironman-ground.ts` and `packages/core/src/ironman-ground-gate.ts` (`IRONMAN_ELIGIBLE=1`), gated by `live-runner.ts --ready-only` (`scripts/ironman-live-run/ready-gate.ts`, `scripts/ironman-live-run/ready-rows.json`).
- **HaggisIron** and **IronKilt** (unofficial strict runs, all-players boards): finished stages feed stage reviews and fixes before MoreHaggis reaches each row.

**Strict** means items come only from shops, spawns, kills, and the account's own skills. The co-op partner of Shield of Arrav and Heroes' Quest is the only second account.

`packages/planner/src/ironman-cli.ts` models the 21-board baseline (77 strict rows, 0 gaps) by default; pass `--public-measurements=<file>` (and CI `public_plan=trial` or JSON) to include Slayer and Creature of Fenkenstrain.

Read [reference.md](reference.md) before step 3 for the complete tool table, fast hosted/local probe recipes, cache-hit rules, and failure triage order.
</context>

<instructions>
One **pass** executes steps 1 through 8 on one bounded **batch**: the rows a pass changes and proves together (top `--levers` rows, a `--shared` waste owner, a failing `READY_CHECK`, or a candidate row). Start the pass and every hosted or live run with `bun tools/now.ts` to check RAM headroom, stop files and owner holds, live `ironman` and `ironman-boards` lines, stage audit alerts, open PRs, and checkout drift.

1. **Score.** Refresh both all-players and official Iron Man snapshots (or copy fresh swarm snapshots) into `.practice/ironman-hill-climb/pass-<date>/`, then score that fixed copy in both modes:
   ```
   bun packages/planner/src/scout-cli.ts --out=.practice/live/specialist-launch/hiscores.json --ironman-out=.practice/live/specialist-launch/ironman-hiscores.json --max-age-ms=3000000
   bun packages/planner/src/ironman-cli.ts <pass-ironman-copy> --mode=realistic --order --levers
   bun packages/planner/src/ironman-cli.ts <pass-ironman-copy> --mode=floor --order --levers
   ```
   Add `--candidates` to inspect `packages/planner/src/ironman-candidates.json`, `--account <name> --keep <n>` or `--next` for account tails, and `--public-measurements=<file>` for 22-board scoring. Save each `--json` output beside the copy. Done when board-tick sum, Overall, rank sum, and per-board rank/finish (Iron Man and all-players) are recorded.

2. **Audit.** Run offline stage and route audits before hunting new tricks:
   - `bun tools/ironman-stage-audit.ts --account <HaggisIron|IronKilt|MoreHaggis>` for `source`, `pickup`, `kit`, `ticks`, `bench`, and `deadxp` findings.
   - `bun scripts/ironman-live-run/plan-stages.ts` to confirm `gaps=0 first_gap=none` and check gate parity (`packages/planner/test/ironman-quest-gates.test.ts`).
   - `bun scripts/ironman-live-run/stage-table.ts --account <name>` for live per-stage logged-in ticks and board-ticks across receipts and stage logs (`scripts/ironman-live-run/stage-logs.ts`).
   - Check strict supplies (`bun tools/item-sources.ts`, excluding market and owned sources), live shop stock (`SHOP_SEEN` in `.practice/live/shop-seen/`), and planner calibration in `packages/planner/src/ironman-boards.json` (`bun tools/ironman-calibrate.ts --run <log> --write`).
   Done when every batch row has verified evidence, strict item/supply sources, matching gates, and no double-counted item.

3. **Measure & Waste.** Find the highest-ROI shared waste across all rows, then decompose target rows tick by tick into phases, game-rule floors, idle splits (`timer`, `botWait`, `rest`, `respawn`, `script`, `rule`), and packet counts (`tools/ironman-row-measure.ts`, `packages/core/src/tick-record.ts`):
   ```
   bun tools/ironman-stage-review.ts --shared
   bun tools/ironman-stage-review.ts <row> --measure
   bun tools/ironman-stage-review.ts <row> --packets <profile-dir>
   ```
   Inspect hosted route runs with `bun tools/route-ledger.ts --run <id> --route ironman-plan-stages [--trace] [--prayer-audit]` and live waste with `bun tools/tick-waste.ts --latest`. Done when the top 3 waste counters (phase waste above floor, `idleBy`, refused inputs/packets, or `READY_CHECK` failures) are named with tick counts.

4. **Methods & Code Check.** Target the top `--levers` rows, `--shared` waste owners, `READY_CHECK` failures, and `packages/planner/src/ironman-candidates.json` entries. Check `.practice/ironman-archaeology/local-harvest.md`, `.practice/ironman-archaeology/github-harvest.md`, `.practice/ironman-hill-climb/roi-targets.md`, and `research/tick-tricks-web.md` (`### 19.3 Reject`) to avoid re-benching measured rejects. Verify every candidate against server scripts (`bun tools/game-data.ts script <pattern>`), gear (`bun tools/gear.ts best ...`), and stop order (`bun tools/plan-cost.ts --orders <start> <end> <stops...>`). Done when every candidate has a `file:line` code verdict recorded in `research/tick-tricks-web.md`.

5. **Measure & Iterate Fast.** Reuse existing workers and bench cases (`bun tools/brief.ts "<words>"`, `bun tools/script-index.ts <words>`). Walk from cheapest tier up:
   1. Zero-engine offline replay for refactors: `bun packages/core/src/replay.ts <record.ticks.ndjson.gz> [--allow ...]`
   2. Single-stage local probe (only when free RAM >= 6 GiB and `scripts/measure/bench-start-check.ts` passes):
      ```
      bun scripts/measure/route-chain.ts ironman-plan-stages --probe <stage> --hydrate-from <seed-dir> --seed 9
      ```
      Or use `BENCH_START_SAVE=<save> bun run bench extra:route:ironman-plan-stages:<NN>-<row> --seed 9 --args '--profile'`. Check **both** a tick drop and `PRAYER_GUARD` `protectableTaken=0` (with `spent=0` where flicking applies).
   3. Hosted single-stage or consecutive-stage probe (fetches only verified checkpoint inputs; supports `<first>..<last>` in one carried login):
      ```
      bun tools/hosted-route.ts ironman-plan-stages --seeds 9 --ref <branch> --args "--probe <stage> --hydrate-run <traced-run-id> --set IRONMAN_ELIGIBLE=1" --no-wait
      ```
      Add `--parallel-checkpoints` on full-route dev runs to fan out missed segments across up to 20 runners; add `--fast-sim` for exploratory probes.

   Keep leaf worker edits separate from global cache-busters (`packages/core/src/prayer-guard/guard.ts`, `packages/workers/src/quest/sweep.ts`, `scripts/ironman-live-run/plan-stages.ts`, `packages/core/src/route-service.ts`). Re-score on the pass copy with and without `--no-seed`; use `--write-seed` (or `--account <name> --keep <n> --write-account` / `--next --write-account`) only when the new order beats the stored one. Record each reject in the row's `source` and in `research/tick-tricks-web.md`.

6. **Prove & Mark Ready.** Merge `origin/master` into the branch before hosted proof runs. Never pass `--no-cache` on hosted `ironman-plan-stages` runs, and never run `gh workflow run CI` manually on an open PR branch (PR CI runs on push). Prove 3 seeds with `--trace` for row-measure and ready-gate checks:
   ```
   bun tools/hosted-route.ts ironman-plan-stages --seeds 7,8,9 --ref <branch> --args "--trace" --no-wait
   ```
   For account-order or 22-board public-plan rehearsals, dispatch `ci.yml` with `plan_account=<name>` or `public_plan=trial` (see [reference.md](reference.md)). Audit downloaded runs:
   - `bun tools/route-impact.ts --compare <base-run> <head-run> --route ironman-plan-stages`
   - `bun tools/ironman-stage-review.ts <row> --measure` -> confirm `READY_ROW` code pass on 3/3 seeds and record `method` evidence in `scripts/ironman-live-run/ready-rows.json` (coordinating session).
   - For full qualification rehearsals: `bun tools/ironman-receipts.ts <dir> <commit> 7,8,9 --qualify [--account <name>]` and `bun tools/ironman-frames.ts <seed-dir>` on traced runs.
   - Update `packages/planner/src/ironman-boards.json` `strict` proofs (`StrictProof`, `packages/planner/src/ironman-model.ts`) and `calibration` (`bun tools/ironman-calibrate.ts --run <log> --write`) when row timing changes.
   - Confirm every new worker branch logs a `NOTE` line and count the seeds where it ran.

7. **Live Guards & Readiness.** Confirm every live guard and owner hold (`scripts/ironman-live-run/owner-hold.ts`) has a working path:
   - Official Iron Man loot gate: `packages/core/src/ironman-ground.ts` and `packages/core/src/ironman-ground-gate.ts` (0 refused ground pickups).
   - Ready gate for MoreHaggis: `scripts/ironman-live-run/ready-gate.ts` (`live-runner.ts --ready-only`, `scripts/ironman-live-run/ready-rows.json`).
   - Shop logging and visit guard: `packages/core/src/shop-seen.ts` (`SHOP_SEEN`, `shouldLookInShop`) and `packages/workers/src/market/ironman-shop-guard.ts`.
   - Offline waits for restocks, respawns, and contested sites: `packages/core/src/wait-offline.ts` (`shouldWaitOffline`, `waitOfflineText`, `offlineRespawnAsk`, `isContestedWait`) via `scripts/ironman-live-run/plan-row-live.ts`.
   - Live status and fault monitoring: `tools/ironman-now.ts`, `tools/ironman-boards.ts`, `tools/fail-loops.ts`.

8. **Ship.** One isolated worktree, one branch `<agent>/<topic>`, one ready PR. Run fast local checks (`bun test <changed>`, `bun tools/typecheck-narrow.ts`, `bun tools/check-architecture.ts`, `bun tools/check-doc-links.ts`, `bun tools/check-no-diary.ts --list`). Run `bun tools/route-impact.ts` to inspect closure; reserve `bun tools/route-impact.ts --run --full-chain` for route-table or optimizer PRs (never live hotfixes). Wait for PR CI (`linux`, `windows`, `route-key-parity`), merge on green, run `bun packages/fleet/src/live-update.ts` in the main checkout while preserving local edits and holds, and confirm main holds the merged commit.

Start hosted runs as soon as code is pushed, and run steps 2–4 for the next batch while they execute.
</instructions>

<constraints>
- Compare plans with the same number of completed boards. Count a speed-up only when the board-tick sum falls, and count every board it delays.
- Keep re-pricing and calibration changes (estimates replaced by strict measurements or `calibration` updates) separate from speed-ups.
- Plan every shop item as if the shop is empty; treat live stock as a bonus.
- Stop each skill at 99 unless extra XP buys a required item such as coins.
- Report 3-seed results as a range across seeds 7, 8, and 9, never a single seed.
- Treat agent and web findings as leads; verify `file:line` before acting.
- Obey the host memory floor (free RAM >= 6 GiB for a local bench) and run at most one lightweight local check at a time.
</constraints>

<output>
Report:
- Before and after score on the pass copy, split into re-pricing/calibration and speed-ups.
- Each change with its proof level (code, unit, practice, live), `READY_ROW` status, and seed hit count for new worker branches.
- Each measured reject with its reason.
- Pass cost: wall time, hosted runs started, and any failed run's cause (game, code, or wrong command).
- The next pass's top target.
</output>
