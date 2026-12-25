---
name: ironman-hill-climb
description: "Run a structured hill-climb pass on the strict Ironman end-to-end plan across all 22 public boards (MoreHaggis, HaggisIron, IronKilt): score, audit, measure tick/action/packet waste, iterate on fast local/hosted probes, prove on ironman-plan-stages, update ready-rows, and ship. Do NOT use for PvP hill-climb (pk-spar-climb.ts) or non-Ironman Haggis/specialist planning."
disable-model-invocation: true
---

# Ironman hill climb

<context>
Race all 22 public boards on one strict solo clock (Rev 289: Overall, 20 skills including Slayer, and 147 Quest Points across 69 quests including Creature of Fenkenstrain; `packages/planner/src/public-hiscores.json`). Each logged-in tick costs 1 board-tick per open board. Each relog costs 6 ticks (`RELOG_PENALTY_TICKS` in `vendor/rs-sdk/server/engine/src/util/Playtime.ts`) per open board. Takeovers and reconnects are not relogs, and logged-out time is free.

Carried multi-stage sessions (`IRONMAN_SESSION_CHAIN=1`, `scripts/ironman-live-run/session-plan.ts`, `scripts/ironman-live-run/live-runner.ts`) remove relogs between safe consecutive rows. Practice runs execute with `RANDOM_EVENTS=0` (matching live where random events are off), while `STAGE_GUARDS` (`scripts/ironman-live-run/plan-stages.ts`) keeps worker random-event handling (`RANDOM_EVENTS=1`) intact.

Use the [multi-hiscore speedrun score](../../../GLOSSARY.md#accounts-and-goals) from `packages/planner/src/ironman-cli.ts`. Compare plans on the same hiscore snapshot; the primary objective is the **board-tick sum** (ranks are the tie-break).

Three runs share the same codebase, with per-account orders in `packages/planner/src/ironman-seeds.json` (`orders`, `accounts`, `next`):

- **MoreHaggis** (official Iron Man, Iron Man hiscores): obeys `packages/core/src/ironman-ground.ts` and `packages/core/src/ironman-ground-gate.ts` (`IRONMAN_ELIGIBLE=1`), gated by `scripts/ironman-live-run/live-runner.ts --ready-only` (`scripts/ironman-live-run/ready-gate.ts`, `scripts/ironman-live-run/ready-rows.json`). It plays only reviewed, `READY_ROW`-proved stages.
- **HaggisIron** and **IronKilt** (unofficial strict runs, all-players boards): run ahead and feed stage reviews, shared fixes, and `READY_ROW` proof before MoreHaggis reaches each row.

**Strict** means items come only from shops, spawns, kills, and the account's own skills. The co-op partner of Shield of Arrav and Heroes' Quest is the only second account.

`packages/planner/src/ironman-cli.ts` models the 21-board baseline by default (77 activity rows in `packages/planner/src/ironman-boards.json`; `scripts/ironman-live-run/plan-stages.ts` outputs 78 stages including `start`, 0 gaps). Pass `--public-measurements=<file>` (and CI `public_plan=trial` or `publicPlan` JSON) to include Slayer and Creature of Fenkenstrain.

Read [reference.md](reference.md) before step 3 for the full CLI flag table, probe and cache rules, 11-point stage-review checklist, and seed triage order.
</context>

<instructions>
Run one **pass** (steps 1 through 8) on one bounded **batch**. Start every pass with `bun tools/now.ts`. Its first lines say what needs a hand, and the `ironman` line gives the stage, its ticks against the usual, the idle share and a hold. `bun tools/now.ts --all` adds the `ironman-boards` lines and the stage audit alerts. Pick the highest board-tick ROI target:

1. A failing `READY_CHECK` or live `ironman-stage-audit.ts` `waste` row that blocks MoreHaggis.
2. The top `--shared` waste subsystem across all rows.
3. The top `--levers` row by board-ticks saved.
4. An unmeasured candidate row in `packages/planner/src/ironman-candidates.json`.

1. **Score.** Refresh all-players (`hiscores.json`) and official Iron Man (`ironman-hiscores.json`) snapshots, copy them into `.practice/ironman-hill-climb/pass-<tag>/`, and score that fixed copy in both modes:
   ```
   bun packages/planner/src/scout-cli.ts --out=.practice/live/specialist-launch/hiscores.json --ironman-out=.practice/live/specialist-launch/ironman-hiscores.json --max-age-ms=3000000
   bun packages/planner/src/ironman-cli.ts <pass-ironman-copy> --mode=realistic --order --levers
   bun packages/planner/src/ironman-cli.ts <pass-ironman-copy> --mode=floor --order --levers
   ```
   Use `--candidates`, `--account <name> --keep <n> [--status <file> | --from-new]`, `--next`, `--all-players`, `--no-seed`, `--write-seed`, `--write-account`, and `--public-measurements=<file>` as needed. Save `--json` output beside the copy. Done when board-tick sum, Overall, QP, rank sum, and per-board ranks are recorded.

2. **Audit.** Run offline stage and route audits before hunting new tricks:
   - `bun tools/ironman-stage-audit.ts --account <HaggisIron|IronKilt|MoreHaggis>` for `source`, `pickup`, `kit`, `ticks`, `bench`, and `deadxp` findings.
   - `bun scripts/ironman-live-run/plan-stages.ts` (confirm `stages=78 gaps=0 first_gap=none`) and `packages/planner/test/ironman-quest-gates.test.ts`.
   - `bun scripts/ironman-live-run/stage-table.ts --account <name>` (reads `scripts/ironman-live-run/stage-logs.ts`) for live logged-in ticks and board-ticks.
   - Check strict supplies (`bun tools/item-sources.ts`), live shop stock (`SHOP_SEEN`), and planner calibration (`bun tools/ironman-calibrate.ts --run <log> --write`).
   Done when every batch row has strict item sources, matching gates, and calibrated timing.

3. **Measure & Waste.** Rank shared waste across all rows in one streaming pass, then decompose target rows tick by tick into phases, game-rule floors, `idleBy`, and packet counts (`tools/ironman-row-measure.ts`, `packages/core/src/tick-record.ts`):
   ```
   bun tools/ironman-stage-review.ts --shared
   bun tools/ironman-stage-review.ts <row> --measure
   bun tools/ironman-stage-review.ts <row> --packets <profile-dir>
   ```
   Inspect hosted runs with `bun tools/route-ledger.ts --run <id> --route ironman-plan-stages [--trace] [--prayer-audit]` and live waste with `bun tools/tick-waste.ts --latest`. Done when the top 3 waste counters (phase waste above floor, `idleBy`, refused commands/packets, or `READY_CHECK` failures) are named with tick counts.

4. **Stage-Review Checklist & Code Check.** Audit every finished or target row against all 11 OI-4/OI-20/OI-21 items (details in [reference.md](reference.md)): ticks and board-ticks, actions/tick, packet counts and framing (`BENCH_PACKET_COUNTS=1`, `tools/ironman-frames.ts`), strict item sources, own kills and pickups, worn vs owned kit (`tools/gear.ts best ...`), bench parity, `<5%` luck check, idle and online waits (`wait-offline.ts` when wait > 6 ticks + login), contested resources (`SHOP_SEEN`), and rival methods. Check `.practice/ironman-archaeology/local-harvest.md`, `.practice/ironman-archaeology/github-harvest.md`, `.practice/ironman-hill-climb/roi-targets.md`, and `research/tick-tricks-web.md` (`### 19.3 Reject`), then verify candidates against server scripts (`bun tools/game-data.ts script <pattern>`) and stop order (`bun tools/plan-cost.ts --orders <start> <end> <stops...>`). Done when every candidate has a `file:line` verdict recorded in `research/tick-tricks-web.md`.

5. **Iterate Fast (Tiered Ladder).** Reuse existing workers and cases (`bun tools/brief.ts "<words>"`, `bun tools/script-index.ts <words>`). Climb from cheapest tier up:
   1. **Zero-engine replay:** `bun packages/core/src/replay.ts <record.ticks.ndjson.gz> [--allow ...]`
   2. **Single-seed local lockstep** (only when `bun tools/now.ts` shows >= 6 GiB free RAM and `scripts/measure/bench-start-check.ts` passes):
      ```
      bun scripts/measure/route-chain.ts ironman-plan-stages --probe <stage> --hydrate-from <seed-dir> --seed 9
      bun run bench '^extra:route:ironman-plan-stages:<NN>-<row>$' --all --seed 9 --parallel 1 --profile --set BENCH_START_SAVE=<in.sav> --set BENCH_END_SAVE=<out.sav>
      ```
      Add `--set BENCH_PACKET_COUNTS=1 --set BENCH_CACHE=0 --set BENCH_PROFILE_DIR=<outDir>` to capture packets. Check both a tick drop and `PRAYER_GUARD` `protectableTaken=0` (`spent=0` when flicking).
   3. **Hosted single-stage or consecutive-range probe** (downloads compact verified checkpoint inputs; runs `<first>..<last>` in one carried login):
      ```
      bun tools/hosted-route.ts ironman-plan-stages --seeds 9 --ref <probe-branch> --no-wait --args "--probe <stage> --hydrate-run <traced-run-id> --set IRONMAN_ELIGIBLE=1"
      ```
      Do not combine `--probe` with `--fast-sim` or `--parallel-checkpoints`. On non-probe dev runs, use `--parallel-checkpoints` (up to 20 runners) and `--fast-sim` for exploratory checks only.

   Keep leaf worker edits separate from global cache-busters (`packages/core/src/prayer-guard/guard.ts`, `packages/workers/src/quest/sweep.ts`, `scripts/ironman-live-run/plan-stages.ts`, `packages/core/src/route-service.ts`) and out of shared JSON files (`ironman-boards.json`, `ironman-seeds.json`, `ready-rows.json`); the coordinating session batches shared JSON updates. Warm route plans with `bun tools/route-prewarm.ts --ironman` and inspect hit rates with `bun tools/route-service-report.ts`. Re-score with and without `--no-seed`; write seeds only when a new order beats the stored one.

6. **Prove & Mark Ready.** Merge `origin/master` before proof runs. Never pass `--no-cache` on hosted `ironman-plan-stages`, and never trigger `gh workflow run CI` manually on an open PR branch. Run the 3-seed proof once per ready PR:
   ```
   bun tools/hosted-route.ts ironman-plan-stages --seeds 7,8,9 --ref <branch> --args "--trace" --no-wait
   ```
   Use CI inputs `plan_account=<name>` or `public_plan=trial` for account-order or 22-board rehearsals. Audit downloaded runs:
   - `bun tools/route-impact.ts --compare <base-run> <head-run> --route ironman-plan-stages`
   - `bun tools/ironman-stage-review.ts <row> --measure` (confirm `READY_ROW` code pass on 3/3 seeds and record `reviews`, `practice`, `method` in `scripts/ironman-live-run/ready-rows.json`).
   - `bun tools/ironman-frames.ts <seed-dir>` (one-pass packet-stream frame audit) and `bun tools/ironman-receipts.ts <dir> <commit> 7,8,9 --qualify [--account <name>]`.
   - Update `packages/planner/src/ironman-boards.json` `strict` (`StrictProof` in `packages/planner/src/ironman-schedule.ts`) and `calibration` (`bun tools/ironman-calibrate.ts --run <log> --write`), and count seeds hitting each new worker branch `NOTE` line.

7. **Live Guards & Readiness.** Confirm active guards and monitoring: `packages/core/src/ironman-ground.ts` / `packages/core/src/ironman-ground-gate.ts`, `scripts/ironman-live-run/ready-gate.ts` (`live-runner.ts --ready-only`), `scripts/ironman-live-run/session-plan.ts`, `scripts/ironman-live-run/owner-hold.ts`, `packages/core/src/shop-seen.ts` / `packages/workers/src/market/ironman-shop-guard.ts`, `packages/core/src/wait-offline.ts` via `scripts/ironman-live-run/plan-row-live.ts`, plus `tools/ironman-now.ts`, `tools/ironman-boards.ts`, `tools/fail-loops.ts`, and `tools/route-service-report.ts`.

8. **Ship.** Use one isolated worktree (`bun tools/worktree-setup.ts`), one branch `<agent>/<topic>`, and one ready PR. Run fast local checks: `bun test <changed>`, `bun tools/typecheck-narrow.ts`, `bun tools/check-architecture.ts`, `bun tools/check-doc-links.ts`, and `bun tools/check-no-diary.ts --list`. Run `bun tools/route-impact.ts` to inspect closure; reserve `bun tools/route-impact.ts --run --full-chain` for route-table or optimizer PRs (never leaf worker fixes or live hotfixes). Wait for PR CI (`linux`, `windows`, `route-key-parity`), merge on green, run `bun packages/fleet/src/live-update.ts` in the main checkout while preserving local edits and holds, and confirm main holds the merged commit.

Start hosted runs as soon as code is pushed, and run steps 2–4 for the next batch while they execute.
</instructions>

<constraints>
- Compare plans with the same number of completed boards. Count a speed-up only when the board-tick sum falls, and count every board it delays.
- Keep re-pricing and calibration changes separate from speed-ups.
- Plan every shop item as if the shop is empty; treat live stock as a bonus.
- Stop each skill at 99 unless extra XP buys a required item such as coins.
- Report 3-seed results as a range across seeds 7, 8, and 9, never a single seed.
- Treat agent and web findings as leads; verify `file:line` before acting.
- Keep free RAM >= 6 GiB for a local bench and >= 8 GiB for `--measure` or `--shared`; run at most one lightweight local check at a time.
</constraints>

<output>
Report:
- Before and after score on the pass copy, split into re-pricing/calibration and speed-ups.
- Each change with its proof level (code, unit, practice, live), `READY_ROW` status, and seed hit count for new worker branches.
- Each measured reject with its reason.
- Pass cost: wall time, hosted runs started, and any failed run's cause (game, code, or wrong command).
- The next pass's top target.
</output>
