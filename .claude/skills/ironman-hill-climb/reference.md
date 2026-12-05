# Ironman hill climb: reference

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
| 6 | `bun tools/hosted-route.ts [route] [--seeds 7,8,9] [--ref] [--args "..."] [--run <id>] [--no-wait]` | A route chain on GitHub runners, one runner per seed. `--args` passes `--from`, `--to`, `--trace`, `--no-cache` and `--set` to `scripts/measure/route-chain.ts`. `--run` collects the results of a finished run. |
| 7 | `bun tools/fail-loops.ts [hours]` | Live fast-fail loops and faults shared by accounts. |
| 8 | `bun tools/route-impact.ts`, then `--run` | The route segments that a change reaches, run on base and head with paired seeds. |

These tools serve Haggis and do not apply to a strict account: `rank-cli.ts`, `supply-bill.ts`, `unlock-bill.ts` (uses the GE and other accounts), `travel-gen.ts`, `tools/measure/floor-drift-check.ts`.

## Triage order for a failed seed

Check in this order, and stop at the first one that explains the failure:

1. The RESULT line and the first failed segment (`route-ledger.ts --run <id> --seed <n>`).
2. Refused inputs (`ok=false`) and long input gaps in that segment (`--trace`).
3. A "no route" from the walker: a ladder, a quest door, or the danger rule for a weak account.
4. A gate: a level, quest point or item that the worker needs and that no earlier row supplies.
5. An empty shop: compare with the `SHOP_SEEN` records of that shop.
6. Combat at strict levels: food, prayer, or an aggressive NPC that closes a dialog.
7. Seed variance: if the other 2 seeds pass, compare their traces before you change the worker.

## Lessons

- The optimizer can stop in a local best. Compare the stored seed with `--no-seed` before you call an order the best.
- A test can pin an old rate. When a rate changes, change the test to assert the formula, not only the number.
- A hard-coded `GAP` reason in `plan-stages.ts` can go stale when the order moves. Check it against `--order`.
- Hosted runs of one branch can queue behind each other. Read the run id that your command prints, not the newest run.
- Keep each bench case under 10 minutes. Use `--profile` on runs over 1 minute. Run one heavy local job at a time.
- Record each measured reject in the row's `source` and in `research/tick-tricks-web.md`, so that the next pass does not bench it again. Measured rejects: a splashed Curse with superheat (nature runes cost more ticks than it saves), the Watchtower teleport loop for law runes, and tele-alching (both spells use `p_delay`).

## Open gaps

- No tool prints each board's tick margin to the next rank. The model computes `gapTo1`, `gapTo10` and `gapTo21` but the CLI prints only the #1, #10 and #21 ticks.
- `wait-offline.ts` serves only the shop-buy stock wait. No caller waits logged out for a respawn.
