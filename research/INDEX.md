# Research: start here

Use the [current plan](../docs/plans/joined-plan.md) for priorities and the [look-before-you-build gate](../AGENTS.md#look-before-you-build) for source selection and reuse. This index routes readers to relevant sections. `knowledge/*.json` is generated game data, not a notes folder.

## Task lookup

| Question | Existing source | Entry point | Cheapest check |
|---|---|---|---|
| How must new scripts and accounts work? | [Swarm script contract](../docs/script-contract.md): reuse, observations, recovery, progress and proof | `bun tools/script-index.ts <word>` | `bun test ./scripts/aio-reach.test.ts` |
| Find and deliver a reusable script | [Capability checks](../docs/script-contract.md#qualify-a-worker-capability): `bun scripts/aio.ts --list` and `bun tools/script-index.ts`; installed workers, native outcomes and their consumers | `bun scripts/aio.ts --list <word ...>` | `bun test ./scripts/aio-reach.test.ts` |
| Food, funding, transfers and refill | [food-chain](food-chain.md), [supply-logistics](supply-logistics.md), [supply-costs](supply-costs.md) | `bun packages/planner/src/supply-bill.ts` | `bun test ./packages/planner/test/supply-bill.test.ts` |
| Strict solo Ironman Smithing and Magic: methods, rune shops and prices; quest fights in melee with no shop runes | [smith-magic-strict](smith-magic-strict.md) | — | — |
| Strict solo Ironman quest rows: route chains from a new account, what each quest's items cost | [quest-strict](quest-strict.md) | `bun tools/hosted-route.ts ironman-plan-stages --seeds 7,8,9` | `bun tools/route-impact.ts` |
| In which rooms, caves and islands can a quest row not log in again? | [quest-closed-places](quest-closed-places.md): tiles, row ticks and replay results of 21 quests | `bun tools/cut-sweep.ts` | — |
| Strict Ironman live runs: where the ticks go, and the open cuts for the next account by board-ticks | [ironman-run-lessons](ironman-run-lessons.md) | — | — |
| What does each account of the dagger gang (Goondelf, Ligma, Sugma) do, and how sure is each value? | [gang-clones](gang-clones.md): the behaviour record `scripts/pk-gang-record/*.json`, its sources, its builder and the world feed collector | — | — |
| Where do the ticks of a knight thief go, and which knight spot pays? | [goldfarm](goldfarm.md): live coins a tick by spot, the players that kill the market knights, the refuge rule of the worker | — | `bun test ./packages/workers/test/gather-thieving.test.ts` |
| Run the gang squad for hours: which account is ready, what to stage, the job, the watcher, the supplies | [gang-hunt-ops](gang-hunt-ops.md): `scripts/squad-ready.ts`, `scripts/squad-watch.ts` and the runbook; the fight and the gang are in [pvp-fight-loop](pvp-fight-loop.md) | `bun scripts/squad-ready.ts` | — |
| Main route and board rules | [haggis-run](haggis-run.md), [boards-special](boards-special.md), [overall-board](overall-board.md), [overall-lockstep-route](overall-lockstep-route.md), [gap-closers](gap-closers.md) | `bun packages/planner/src/haggis-cli.ts --order` | `bun test ./packages/planner/test/haggis.test.ts` |
| Tick methods, movement and hazards | [pro-playbook](pro-playbook.md), [walking](walking.md), [gathering-tricks](gathering-tricks.md), [levelup-cost](levelup-cost.md) | — | — |
| Skill rates and combat | [skill-rows-measured](skill-rows-measured.md), [combat-measure](combat-measure.md), [agility](agility.md), [supply-floors](supply-floors.md) | `bun run bench <case> --parallel 1` | — |
| Quest prerequisites and routes | [quest-plan](quest-plan.md), [quest-route](quest-route.md), [quest-xp](quest-xp.md), [heroes-partner](heroes-partner.md) | `bun scripts/aio.ts --list <word ...>` | `bun test ./packages/workers/test/quest.test.ts` |
| Runtime and host capacity | [bot-host](bot-host.md), [random-events](random-events.md), [rs-sdk-deep-dive](rs-sdk-deep-dive.md) | `bun tools/now.ts` | — |
| Where does a practice case spend CPU, memory and wall time? | [runtime-performance](runtime-performance.md): per-process RSS, cold-boot causes, route-search holds, the reach-flood memo and how to profile Bun processes | `bun run bench <case> --parallel 1 --profile` | — |
| Where items can duplicate or be lost in the engine | [rs-sdk-item-dup](rs-sdk-item-dup.md) | — | — |
| Which merged fixes have a check, and which did a live run confirm? | [catch-ledger](catch-ledger.md): the fault, who found it, its live failure and its check, for each fix PR | — | `bun tools/fail-loops.ts --fixes` |
| How does each dashboard part compare with RuneLite? | [runelite-parity](runelite-parity.md): RuneLite source, copy/adapt/reject and open gap per part; `packages/dashboard/parity.test.ts` keeps it complete | — | `bun test ./packages/dashboard/parity.test.ts` |
| Which external work should we use? | [Project use map](project-use-map.md#find-and-port-a-solution) — exact source entry points, local consumers, saved commits and porting recipe; grouped inventory below; [ecosystem evidence](botting-ecosystem-2026-10-23.md), [local upstream review](community-and-upstream.md) | `bun tools/script-index.ts <word>` | `bun tools/check-doc-links.ts` |
| How does the user catalogue map to our workers? | [55-row catalogue coverage](project-use-map.md#user-catalogue-coverage): existing consumers, registered checks, integration gaps and proof limits | — | `bun tools/check-doc-links.ts` |
| How fast is an AIO route, and does a change make it faster? | [AIO bench findings](aio-bench.md) — the lockstep engine, the tick counts that repeat, the routes that pass, the quests that fail on a random roll, and the rival comparison; command in the [script contract](../docs/script-contract.md#the-aio-bench) | `bun run bench --list <word ...>`, `bun run bench <case> --parallel 1` | `bun run bench --coverage` |
| Which methods did the owner give, and which places still lack them? | [Capability tables](capability-tables.md) (generated from the capability registry) | `bun tools/brief.ts "<owner words>"` | `bun tools/capabilities.ts --check` |
| Open owner requests | [owner-requests](owner-requests.md) (generated from the capability registry) | `bun tools/brief.ts "<owner words>"` | `bun tools/capabilities.ts --check` |

Find narrower topics with `rg --files research`. Preserve paths cited by code and dashboards.

## Source and status

| Decision | Read first | Limit |
|---|---|---|
| What may run? | User instructions → AGENTS → current plan | Research cannot authorize execution. |
| What exists here? | Pinned content + engine + patches + configuration | Local source does not prove live deployment. |
| What can this account do? | Dated account/server observations → requirements | Unknown is not false. Ready is not reserved. |
| What worked? | Source-bound raw receipts | Practice does not prove live contention. |
| What should we try? | Existing consumer → topic evidence → external use map | A lead is not verified code or a measured gain. |

Use `true / false / null` for requirement facts: met / unmet / unknown. Keep unsupported separate from unobserved.
Name the server, source revision, observation time, units and validity conditions beside a claim. Cash is not item value or full net profit.
Task context: acceptance check, consumer path, relevant evidence, unresolved dependency. Expand only when needed.

## Lessons that change decisions

| Lesson | Use it this way | Evidence |
|---|---|---|
| XP caps hide productive work | Four thieves have 200m XP: use carried stock for live visibility and matched bank receipts for output; zero XP/t alone is not a stall | Dashboard work metric; `.practice/combat-expansion/live-proof.json` keeps level gains separate |
| Short proofs overstated readiness | Require the claimed path: loot, bank, refill, return, recovery and logout | Antigravity `aa053d24`: ore proof banked 0; combat proof looted 0; [food-chain](food-chain.md) |
| Empty practice worlds hide shared-resource failures | Add depletion and competing actors; measure a bounded live segment | [live-thieving](live-thieving-2026-10-23.md), [grape-gold](grape-gold.md), paused mining evidence |
| Only the main account’s logged-in ticks consume its clock | Helper preparation while the main is offline is separate; count the main’s login, handoffs and travel. Quest Points also has a clock | [boards-special](boards-special.md), [haggis-run](haggis-run.md) |
| Holding stock is not staging it | Track item, quantity, holder, observation time, reservation and destination | [preparation-report](../tools/preparation-report.ts) |
| Starting items can resemble quest rewards | Require the observed completion flag. Resume from the current item/stage evidence | [Rune Mysteries](../scripts/generated/quest-runemysteries.ts), [quest plan](quest-plan.md) |
| Logout can erase useful telemetry | Retain account/server journal observations with their own date; fresh status cannot refresh old unlock evidence | Native and live retention (`.practice/quest-expansion/journal-live-proof.json`); `status.ts`, `goal-readiness.ts` |
| A route proved once can fail now | Bind account, direction, server, age, combat and remaining costs | Courier receipt replay (`.practice/shared-supply/courier-replay.json`) |

## Freshness and writing

Topic files are research evidence, not fleet instructions. Counts, targets, role assignments and model totals expire. Read current source and raw state before acting. A code read, model, practice run and live run prove different things.

Update the existing topic with **claim; conditions; evidence; remaining gap**. Replace a stale conclusion in place; git keeps the old one (AGENTS.md, No diary). Keep failed results that still apply. A new file needs a distinct reusable purpose. Do not hand-edit `learning-report.md` or generated data.

## Open conflicts that affect use

- `haggis-run` and `gap-closers` contain different dated model totals. Neither proves feasibility or impossibility; recompute against one pinned input set. Equipment tie/order acceptance is unresolved, not a proved outright win.
- Run energy depends on `NODE_INFINITE_RUN`. The playbook now states this condition. Live configuration remains unverified.
- `owner-requests` holds the dashboard's request inbox and the generated view of every owner idea of the capability registry (`bun tools/capabilities.ts --write`).

Unsettled entries remain leads.
