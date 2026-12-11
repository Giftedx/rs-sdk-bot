---
name: ironman-hill-climb
description: One hill-climb pass on the strict Ironman end-to-end plan, to beat the last finished Ironman run on all 21 boards.
disable-model-invocation: true
---

# Ironman hill climb

<context>
The goal is the best rank on all 21 hiscore boards (19 skills, Overall, Quest Points) for a strict solo Ironman, and a finish ahead of the last finished Ironman run on every board. A board ranks by level, then by the logged-in playtime of the last level-up, so only logged-in ticks count.

The **score** of a plan is its rank sum first and its board-tick sum second, from `packages/planner/src/ironman-cli.ts` on one hiscore **snapshot**. Compare a before and an after score only on the same snapshot file: rivals move, so two snapshots give two different scores for one plan.

**Strict** means items come only from shops, spawns, kills and the account's own skills. The co-op partner of Shield of Arrav and Heroes' Quest is the only second account.

A hosted route run is the slow part of a pass: a run of one long route on 3 seeds takes about 4 to 5 minutes when the cache holds most segments, and about 10 to 12 minutes when every segment runs (estimates, one run each). Keep the loop **warm**: a branch that holds the newest master, small pushes, reruns of one seed cut with `--to`, and other pass work while the runs go. [reference.md](reference.md) holds the run loop, the tool table, the failure triage order and the lessons. Read it before step 3.
</context>

<instructions>
A **pass** is the 8 steps below, in order, on one **batch**: the rows that the pass changes and proves together (the top `--levers` rows, the first `GAP`, or the rows behind one waste counter). Run passes until a full pass finds no gain in the score. Run `bun tools/now.ts` at the start of the pass and before each hosted or live run.

1. **Score.** Take the snapshot, copy it to `.practice/ironman-hill-climb/pass-<date>/hiscores.json`, then score that copy in both modes. Every later score in the pass uses the same copy.
   ```
   bun packages/planner/src/scout-cli.ts --out=.practice/live/specialist-launch/hiscores.json --max-age-ms=3000000
   bun packages/planner/src/ironman-cli.ts <pass copy> --mode=realistic --order --levers
   bun packages/planner/src/ironman-cli.ts <pass copy> --mode=floor --order --levers
   ```
   Save each `--json` output beside the copy. Done when you have recorded the rank sum, the board-tick sum, Overall, and each board's rank and finish against the #1, #10 and #21 ticks.
2. **Audit the rows** in `packages/planner/src/ironman-boards.json`. Start from the `--order` Evidence column and its unmeasured list, and from `bun scripts/ironman-live-run/plan-stages.ts` (its `GAP` lines and `first_gap`). Done when every row has a verdict on each of these:
   - Evidence: STRICT (a strict proof), MEASURED (a kit bench, which is a lower bound), CODE-READ or ESTIMATE.
   - Items: no item is counted by two rows. Each row that drops or banks an item names the row that uses it, and the rate fits that use. For example, `cook-catherby` cooks the catch of `fish-3t-shilo`, so the fishing rate is the banked rate.
   - Gates: the row's `minLevel`, `minQp` and `requires` cover the worker's gates (`packages/planner/test/ironman-quest-gates.test.ts`). Each `GAP` line still matches the current order.
   - Supplies: each rune, teleport and shop item has a strict source (`bun tools/item-sources.ts`, without its market and owned sources). Shop stock comes from the live `SHOP_SEEN` records in `.practice/live/shop-seen/<shop>.jsonl`.
3. **Waste.** Read the latest route run with `bun tools/route-ledger.ts --run <id> --route ironman-plan-stages`, and live runs with `bun tools/tick-waste.ts --latest`. Done when the 3 largest waste counters (LEDGER kinds and `idleBy` reasons) are named with their tick counts.
4. **Methods.** Take the top `--levers` rows, the rows behind the 3 waste counters, and the quest rows. Check `.practice/ironman-archaeology/local-harvest.md`, `.practice/ironman-archaeology/github-harvest.md`, `.practice/ironman-hill-climb/roi-targets.md`, and `research/tick-tricks-web.md` (`### 19.3 Reject`) first so already-harvested branches and measured rejects are never reinvented. Search the web for tick tricks and faster methods in every skill, combat, movement, banking and quest step that they touch. Check each in the server code with `bun tools/game-data.ts script <pattern>`, which prints the tick and state lines of each trigger. Price moves and bank orders with `bun tools/plan-cost.ts --orders <start> <end> <stops...>`. Done when every candidate has a code verdict with file:line, recorded in `research/tick-tricks-web.md`.
5. **Measure.** Bench each candidate that passed the code check. Look for an existing worker and bench case first (`bun tools/script-index.ts <words>`, `tools/measure/ironman-own-*.ts`, `tools/measure/floor-*.ts`). For route segments, iterate locally against the pre-downloaded checkpoints in `.practice/ironman-hill-climb/checkpoints/s{7,8,9}/00..70.sav` via `BENCH_START_SAVE` (chaining `BENCH_END_SAVE` across consecutive segments when needed):
   ```
   BENCH_START_SAVE=.practice/ironman-hill-climb/checkpoints/s9/<prev>.sav bun run bench extra:route:ironman-plan-stages:<NN>-<row> --seed 9 --args '--profile'
   ```
   Before pushing any optimization, check one seed locally (one single-case bench from an `s9` checkpoint, only when free RAM >= 6 GiB and `scripts/measure/bench-start-check.ts` passes) for **both** a tick drop (or unchanged outcome within budget) **and** `PRAYER_GUARD` `protectableTaken=0` (with `spent=0` where flicking applies). Prove `s7`, `s8`, and `s9` on hosted runners (step 6), never with a local multi-seed bench. Keep leaf worker optimizations separate from global cache-busting files (`packages/core/src/prayer-guard/guard.ts`, `packages/workers/src/quest/sweep.ts`, `scripts/ironman-live-run/plan-stages.ts`, `packages/core/src/route-service.ts`) so unchanged earlier segments stay cached. Price the candidate's supplies from strict sources, and count every board that it delays. Done when each candidate has raw ticks for 3 seeds and either a changed row or a measured reject in the row's `source` and in the research topic. Then score again on the pass copy, with and without `--no-seed`. Use `--write-seed` only when the new best order beats the stored one.
6. **Prove.** Extend or verify the canonical Ironman Route (`ironman-plan-stages`, derived from `scripts/ironman-live-run/plan-stages.ts` into `scripts/measure/route-cases.ts`). Merge `origin/master` into the branch first: a dispatched run uses the branch's own `ci.yml`, cache rules and tools. Use `--seeds 9` for intermediate early-stage hosted checks (fanning out up to 16 parallel guess runners via `chooseGuessSlices`), and run the full `--seeds 7,8,9` once per ready PR. **NEVER pass `--no-cache`** on hosted `ironman-plan-stages` runs, and **NEVER manually run `gh workflow run CI`** on an open PR branch (PR CI runs on push).
   ```
   bun tools/hosted-route.ts ironman-plan-stages --seeds 9 --ref <branch> --no-wait
   bun tools/hosted-route.ts ironman-plan-stages --seeds 7,8,9 --ref <branch> --no-wait
   bun tools/hosted-route.ts ironman-plan-stages --seeds <failed seed> --ref <branch> --no-wait --args "--from <segment id> --trace"
   bun tools/route-ledger.ts --run <id> --seed <n> --segment <segment> --trace
   ```
   A segment id is the bare row id in `plan-stages.ts` (`monkey-madness`, not `27-monkey-madness`). On a failed seed, find the first failed step with the triage order in reference.md, fix its cause, and rerun that seed from that segment. Done when all of these hold:
   - The batch passes on seeds 7, 8 and 9 of `ironman-plan-stages`.
   - Each row has a `strict` proof `{segment: 'ironman-plan-stages <nn>-<id>', run, ticks: [s7, s8, s9], travel?}` (`StrictProof`, `packages/planner/src/ironman-model.ts`).
   - Each new branch of a worker logs a `NOTE` line, and you have counted the seeds where it ran. A branch that ran on no seed has code proof only.
   - Each segment that is in both the base and the head run is within its base range, or the PR says why it is not.
7. **Live.** Check the 3 live behaviours. Done when each has a code path or a named owner:
   - The runner logs every shop open (`SHOP_SEEN`, `packages/core/src/shop-seen.ts`).
   - It looks in a shop only when (chance of stock × ticks saved) > (detour + open ticks) (`shouldLookInShop`).
   - It waits logged out for restocks and respawns (`packages/core/src/wait-offline.ts`, `scripts/ironman-live-run/plan-row-live.ts`).
8. **Ship** each change by AGENTS.md: one worktree, one PR, `bun tools/route-impact.ts` and then `--run` on the pushed branch, let PR CI finish on push (never manually run `gh workflow run CI` on an open PR branch; document checks only for a document-only change), merge, `bun packages/fleet/src/live-update.ts`. Done when the main checkout holds the change.

Steps 5 and 6 take most of the hours. Start each hosted run as soon as its code is pushed, and do the other steps while it runs (reference.md, run loop). Give each independent candidate or batch its own session.
</instructions>

<constraints>
- A speed-up pays when it lowers the rank sum, or the tick sum at the same rank sum. Count every board that it delays.
- A strict price that replaces an estimate can raise the tick sum. Keep the true price, and report that change apart from the speed-ups.
- Plan every shop item as if the shop is empty. Treat live stock as a bonus.
- Stop each skill at 99, unless the extra XP buys an item the plan needs, such as coins.
- Give a 3-seed result as its range, not as one seed.
- Treat agent and web findings as leads: check the file:line before you act on one.
</constraints>

<output>
Report:
- The score before and after the pass on the pass copy, split into re-pricing (estimates replaced by strict prices) and speed-ups.
- Each change with its proof level (code, unit, practice, live), and for each new worker branch the number of seeds where it ran.
- Each measured reject with its reason.
- The pass cost: wall hours, hosted runs started, and each failed run with its cause (game, code, or a wrong command).
- The next pass's first target.
</output>
