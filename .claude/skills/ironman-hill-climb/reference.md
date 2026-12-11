# Ironman hill climb: reference

## Run loop

A pass spends most of its wall time on hosted route runs. Estimated wall time from the start to the end of the run, on seeds 7, 8 and 9, from one run per cell (queue time adds to it; use the numbers to plan, not as a speed proof):

| Route | Cache holds most segments | Every segment runs (`--no-cache`, an engine change) |
|---|---|---|
| `ironman-plan-stages` | 4 min (run 47648849699) | 10 min (run 47649489328) |

Keep the loop warm:

- **Local checkpoint benching.** Pre-downloaded route checkpoints live in `.practice/ironman-hill-climb/checkpoints/s{7,8,9}/00..70.sav`. Before pushing a segment optimization, replay the segment locally on one seed via `BENCH_START_SAVE` (and chain `BENCH_END_SAVE` -> `BENCH_START_SAVE` across consecutive segments), one single-case bench at a time, and verify **both** a tick drop and `PRAYER_GUARD` `protectableTaken=0`. The `s7`, `s8`, and `s9` proof runs on hosted runners through `tools/hosted-route.ts`:
  ```
  BENCH_START_SAVE=.practice/ironman-hill-climb/checkpoints/s9/<prev>.sav bun run bench extra:route:ironman-plan-stages:<NN>-<row> --seed 9 --args '--profile'
  ```
- **Zero reinvention.** Check `.practice/ironman-archaeology/local-harvest.md`, `.practice/ironman-archaeology/github-harvest.md`, `.practice/ironman-hill-climb/roi-targets.md`, and `research/tick-tricks-web.md` (`### 19.3 Reject`) before designing or benching a candidate.
- **Fresh branch.** A dispatched run uses the branch's own `.github/workflows/ci.yml`, cache rules and tools, and master changes them several times a day. Merge `origin/master` into the branch before each batch of runs. `route-impact.ts --run` refuses a branch that lacks commits of its base, and a tracked file with uncommitted changes (`dirtyTreeRefusal`), so commit first. If `git fetch` stops on `.lock` files of `fleet-trade-claim/*` refs, the fleet agent holds them: fetch `master` alone (`git fetch origin master`).
- **Segment cache & global cache-busters.** A segment is cached on the files that its run loaded, each with a sha256, and on the fingerprint of its start save (`scripts/measure/dep-cache.ts`, `saveFingerprint`). Keep leaf worker optimizations separate from global cache-busting files (`packages/core/src/prayer-guard/guard.ts`, `packages/workers/src/quest/sweep.ts`, `scripts/ironman-live-run/plan-stages.ts`, `packages/core/src/route-service.ts`) so unchanged prefix segments remain `1 ms` cache hits. With one comment changed in one quest worker, 23 of 24 board-order segments came from the cache and the chain took 15 s (PR #1901). `ironman-plan-stages` loads `packages/planner/src/ironman-schedule.ts`, so a change to the optimizer in `ironman-model.ts` does not rerun it (PR #1941). A change to `ironman-boards.json` or `ironman-seeds.json` is a route-table change for `route-impact.ts`: put a row's new price in the PR whose route runs measured it. When a branch's runner has an empty cache, it loads the cache of the newest passing master run of that route and seed (`downloadMasterHydrationArtifact`, `tools/route-chain-plan.ts`, PR #1951). **NEVER pass `--no-cache`** on hosted `ironman-plan-stages` runs.
- **Cache key limits.** Each key also holds the bench harness files and the engine patches (`benchHarnessFiles` and `sdkAndPatchesDigest`, `scripts/measure/bench-exec.ts`). A change to `patches/` or to `packages/practice/src/stack.ts` misses every segment. The key leaves out `scripts/measure/route-chain.ts`, `dep-cache.ts`, `route-manifest.ts`, the `*-cases.ts` files and the presets (`isHarnessExcluded`).
- **Hosted runner sizing & guess runners.** Before the chain walk, `route-chain-guess` runners run the segments that the cache misses, each from the start state the cache guesses for it (`--guess-slice i/n`). `tools/route-chain-plan.ts` starts one runner per missed segment, up to 6 per seed on 3 seeds and up to 16 on one seed, and none when 0 or 1 segment misses (`chooseGuessSlices`, PR #1951). Use `--seeds 9` for intermediate early-stage hosted checks (getting 16 parallel guess runners), and run `--seeds 7,8,9` once per ready PR. When every segment hits, the chain job does not start an engine. The walk takes each result whose start state it reaches. So a change in the middle of the route does not run every later segment one after another, and a one-seed probe fans out wider than a 3-seed run. CI runs one engine a runner. Several engines in one process (`ROUTE_CHAIN_SPECULATE=n`, for local runs) can change a result: 4 engines on one 4-CPU runner gave `20-holy-grail` 3,428 and 3,822 ticks from one start state, because route plans have wall-clock budgets. For a matched comparison of one segment's ticks, pass `--args "--no-speculate"`.
- **Warm engine.** The chain runs its segments in one process and resets one engine between them (POST /reset, PR #1952). `--trace` and `--set ROUTE_CHAIN_WARM_REUSE=0` run each segment in its own child process. Both modes gave the same ticks: `ironman-plan-stages` seed 7 to `thieve-knights` with `--no-cache` ended at 20,769 ticks in each (runs 47650914902 and 47650933768). The child process run took 7 min and the warm run 5 min. That is one run each, so the speed difference is an estimate. A local chain reads free memory each 5 s and exits with `FLEET_STOP_EXIT` below the fleet floor.
- **Cut the run.** `--to <segment id>` stops a run after that segment. Combine it with local `BENCH_START_SAVE` checkpoint testing rather than `--no-cache` on hosted runners.
- **Rerun one seed from the failed segment.** A failed chain keeps the segments before the failure (PR #1905). Then `--args "--from <segment id>"` reruns that seed from that segment. `--from` fails with `segment <name> is not cached for this start state` when an earlier segment has no entry for this code and start save, for example on a commit where the route never ran. Then run the seed without `--from`: the cache and the guess runners still skip most of it.
- **Exact names.** The single canonical route in `scripts/measure/route-cases.ts` is `ironman-plan-stages`, derived from `scripts/ironman-live-run/plan-stages.ts`. A segment id has no `NN-` prefix. Before a dispatch, `hosted-route.ts` reads the route table at the `--ref` commit (`origin/<ref>` first) with `git show`. It refuses an unknown route name and a `--from`/`--to` value in `--args` that is not a bare segment id of the route (`routeArgsError`), exits 2 and lists the valid names. If the ref is not known locally, it skips the check and says so.
- **Base runs.** `route-impact.ts --run` reuses a base or head run with the same commit, a run of a commit with no code difference, or a run whose `route-manifest.json` matches every dependency, from any branch (`pickContentAddressedRun`, PR #1944). It dispatches the longest routes first and downloads artifacts in parallel (PR #1949). Start it early: it may need no new base run.
- **PR CI.** An open PR triggers CI automatically on push. **NEVER manually run `gh workflow run CI` on an open PR branch.** A failed probe on a PR branch turns the PR red and starts Auto-fix; run exploratory probes on a throwaway branch (`<agent>/<topic>-probe`) or locally from `.practice/ironman-hill-climb/checkpoints/`.
- **Wait in the background.** Start runs with `--no-wait`, and keep the run ids that the command prints. Wait with one background command for the batch: `bun tools/hosted-route.ts <route> --run <id>` for each run in turn, which waits and then prints each seed's segments. Give the owner the run ids and the expected end time. Do the other steps while the runs go: the next candidate's code check, the research rows, the PR body.
- **API budget.** All agents of one GitHub user share 5,000 REST calls an hour. `hosted-route.ts` waits with one list call a round for all its runs (PR #1914), on a 10 to 20 s schedule (PR #1942). When the limit is out, `gh api rate_limit` gives the reset time and costs nothing.
- **Local logs.** A worker's `NOTE` and `WARN` lines are in the run's artifacts, not in the job log. `route-ledger.ts --run` and `route-impact.ts --compare` download them to `.practice/route-runs/<run id>/<artifact>/seed-<n>/<NN>-<segment>.log`, and a second read of the same run makes no API call (PR #1949). Search there with `rg --no-ignore`.
- **Local checks.** `bun tools/typecheck-narrow.ts` keeps a warm TypeScript daemon, so a check after an edit takes well under a second (PR #1938). A local bench of more than one case reuses one warm engine (`BENCH_WARM_REUSE=0` turns it off, PR #1946).

## Tools by step

| Step | Command | What it gives |
|---|---|---|
| 1 | `bun packages/planner/src/scout-cli.ts --out=<file> [--max-age-ms=N]` | A snapshot of every time-ranked board. The swarm refreshes `.practice/live/specialist-launch/hiscores.json` when it is older than 50 minutes. |
| 1, 2 | `bun packages/planner/src/ironman-cli.ts [snapshot] --mode=realistic\|floor --order --levers [--json]` | Guide against optimized order: rank sum, board-tick sum, Overall, dead walks, steps that feed no board. `--order` gives each step's place, ticks, travel and evidence. `--levers` ranks the steps to research first. |
| 1, 5 | `... --no-seed`, `... --write-seed` | `--no-seed` leaves out the stored best order (`packages/planner/src/ironman-seeds.json`). `--write-seed` stores this run's best order for the mode. |
| 2 | `bun scripts/ironman-live-run/plan-stages.ts` | One stage per planner row with its workers. A row with no strict worker prints `GAP` and its reason. The last line gives `first_gap`. |
| 2 | `bun tools/item-sources.ts` | `knowledge/item-sources.json`: each item's sources with a content file:line. |
| 2, 4 | `bun tools/gear.ts best <slot> --levels ... --quests ...` | Ranked wearables for given levels and quests. |
| 3, 6 | `bun tools/route-ledger.ts --run <id> [--route] [--seed] [--segment] [--trace] [--gap 8]` | Per seed and segment: ticks, LEDGER kinds, `idleBy` causes, longest idle stretches, milestones, the RESULT line. `--trace` adds the input timeline and refused inputs (`ok=false`). |
| 3 | `bun tools/tick-waste.ts [--latest] [--since-hours n] [--by-account]` | Live waste per script family: stand, idle, move and anim shares, and idle reasons. |
| 4 | `bun tools/game-data.ts script <pattern>` | Each matching trigger with the lines that cost ticks (`p_delay`, queues, modals) and the lines that change state. Also `npc`, `obj`, `loc`, `varp`. |
| 4 | `bun tools/plan-cost.ts --orders <start> <end> <stops...>` | Walk cost of every order of up to 7 stops. |
| 4 | `bun tools/ironman-travel.ts --write` | Regenerates the hub travel matrix after a place or shortcut change. |
| 5 | `bun tools/script-index.ts <words>` | Existing scripts, tools and commands for a game word. |
| 5 | `bun tools/hosted-bench.ts '<pattern>' --seeds 7,8,9 --args '--profile'` | A bench on GitHub runners. Exit 1 means a case failed. Exit 2 means no result. |
| 6 | `bun tools/hosted-route.ts [route] [--seeds 7,8,9] [--ref] [--args "..."] [--run <id>] [--no-wait]` | A route chain on GitHub runners, one runner per seed. `--args` passes `--from`, `--to`, `--verify`, `--trace`, `--no-cache`, `--no-speculate` and `--set` to `scripts/measure/route-chain.ts`. `--run <id>` waits for a run and prints each seed's segments. |
| 6, 8 | `bun tools/route-impact.ts --compare <base run> <head run> --route <name>` | Pairs two runs by seed and segment: ticks, failures and end-save outcome. When a segment is put into or taken out of the route, it pairs the later segments by bare id and lists them under `moved (base -> head)`. Rows keep the head order. |
| 7 | `bun tools/fail-loops.ts [hours]` | Live fast-fail loops and faults shared by accounts. |
| 8 | `bun tools/route-impact.ts`, then `--run` | The route segments that a change reaches, run on base and head with paired seeds. `--run` reuses a matching run from any branch (run loop, base runs). |

These tools serve Haggis and do not apply to a strict account: `rank-cli.ts`, `supply-bill.ts`, `unlock-bill.ts` (uses the GE and other accounts), `travel-gen.ts`, `tools/measure/floor-drift-check.ts`.

## Triage order for a failed or slow seed

Check in this order, and stop at the first one that explains the failure:

1. The RESULT line and the first failed segment (`route-ledger.ts --run <id> --seed <n>`).
2. The failed worker against the branch. A segment starts from the end save of the segment before it, so a change upstream can break a worker that loads no changed file. Check both:
   - Does `git diff --stat origin/master...HEAD` hold a file that the worker loads (its `<segment>.modules.json`)?
   - Does `route-impact.ts --compare` list an outcome change in an earlier segment, so that the failed segment starts in another state than on the base?

   If neither holds, rerun that seed. If it passes, name the defect on master as a flake of that worker. If it fails again, or the start state differs, reproduce it on the base, and fix a regression in this change.
3. `RESULT fail stalled: event loop blocked for <n> s` or `tick stream stalled`: a synchronous search blocks the loop (a walk plan search can take 15 s and then 30 s). Make the search smaller or move it off the loop. A retry with a larger budget makes the stall longer.
4. Refused inputs (`ok=false`) and long input gaps in that segment (`--trace`).
5. A segment that passes but is hundreds of ticks over its base range on one or two seeds: a loop that sends one action again and the player does not move. Read the worker's `NOTE` lines around it. Each loop needs a progress check (position, item count or varp) and an exit.
6. A "no route" from the walker: a ladder, a quest door, or the danger rule for a weak account.
7. A gate: a level, quest point or item that the worker needs and that no earlier row supplies.
8. An empty shop: compare with the `SHOP_SEEN` records of that shop.
9. Combat at strict levels: food, prayer, or an aggressive NPC that closes a dialog.
10. Seed variance: if the other 2 seeds pass, compare their traces before you change the worker.
11. Noise: `route-impact.ts --compare` lists an outcome change on one seed in a segment that the change cannot reach. Reproduce locally on the head commit from `.practice/ironman-hill-climb/checkpoints/` via `BENCH_START_SAVE`: once as the head runs it, and once with the changed part off (`--set`). If both give the base ticks, the change is noise. A skill with random success moves most: `13-thieve-knights` on `ironman-plan-stages` seed 7 gave about 200 ticks more on one head run, and 3,076 ticks, the base value, on both reruns.

## Lessons

- The optimizer can stop in a local best. Compare the stored seed with `--no-seed` before you call an order the best.
- A test can pin an old rate. When a rate changes, change the test to assert the formula, not only the number. The strict-proof test prices a row as the planner does: `setupTicks`, plus the XP rate, plus the `keepTicks` bank trips of each unit made for a spare row.
- A hard-coded `GAP` reason in `plan-stages.ts` can go stale when the order moves. Check it against `--order`.
- Hosted runs of one branch can queue behind each other. Read the run id that your command prints, not the newest run.
- Keep each bench case under 10 minutes. Use `--profile` on runs over 1 minute. Run one heavy local job at a time.
- Other sessions change the same workers. Before the final runs, read `gh pr list`, peer messages and `git log origin/master` for the files of the batch.
- If `route-impact.ts` refuses with an unreadable closure, the change has no impact list yet. Fix the closure reader (`packages/core/src/worker-release/closure.ts`) in its own PR, because an edit there moves worker release digests and stales fleet qualifications (PR #1955). Meanwhile pair base and head runs with `--compare` for each route.
- A route pass on 3 seeds can leave a new branch unrun. The Monkey Madness temple guard kill ran on one seed run of its pass (`ironman-plan-stages` run 47612542997 seed 7).
- Record each measured reject in the row's `source` and in `research/tick-tricks-web.md`, so that the next pass does not bench it again. Measured rejects:
  - A splashed Curse with superheat: nature runes cost more ticks than it saves.
  - The Watchtower teleport loop for law runes.
  - Tele-alching: both spells use `p_delay`.
  - A second walk plan search at twice the budget after a timeout: it blocked the tick stream for 45 s on `druidic-ritual` seed 8.

## Open gaps

- No tool prints each board's tick margin to the next rank. The model computes `gapTo1`, `gapTo10` and `gapTo21` but the CLI prints only the #1, #10 and #21 ticks.
- `plan-row-live.ts` waits logged out when a worker asks for it (`shouldWaitOffline`), and only `packages/workers/src/market/shop-buy.ts` asks (`waitOfflineText`). No worker asks for a respawn wait.
- The knight thieving loop can block the event loop for 61 s after a bakery stall trip (`packages/workers/src/gather/thieving.ts:3247`, `ironman-plan-stages` run 47626697640 seed 9). The rerun of that seed passed.
