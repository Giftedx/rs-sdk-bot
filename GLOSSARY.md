# rs-sdk-bot Glossary

Canonical domain language for the OSRS bot fleet, route planner, practice bench, and cross-side operations. Each entry names its authoritative source on a `_Source_:` line. `bun tools/check-doc-links.ts` checks that every entry has a source and that each source path exists. Keep commit history out of definitions.

## Owner words

The owner asks in plain words. Each row maps those words to the glossary term and to the command or file to start from. Read the row, then the entry, then extend the code it names. Do not build a second copy. `bun tools/script-index.ts --capability <word ...>` prints the rows of this table and of the [task map](docs/script-contract.md#choose-and-reuse) that hold every word. `tools/task-map.test.ts` checks that each term has an entry and that each start exists.

| Owner says | Glossary term | Start here |
|---|---|---|
| "the end to end run", "the ironman run", "the runner", "launch IronKilt" | Live runner, Ironman Route | `bun scripts/ironman-live-run/live-runner.ts --account <name> --resume` |
| "plan-32", "stage", "row", "every line of the run" | Plan stage, Plan row | `scripts/ironman-live-run/plan-stages.ts` |
| "segment", "leg", "block" (of the route) | Route segment, Walk leg | `scripts/measure/ironman-plan-route.ts` |
| "wasted ticks", "idle ticks", "no tick should be wasted" | Board-ticks, Tick waste | `bun scripts/ironman-live-run/stage-table.ts --account <name>` |
| "keep watching both", "is it moving", "how's it going", "how far did it get" | Status check, Stage overrun | `bun tools/now.ts`, `bun scripts/ironman-live-run/live-watch.ts --account <name>` |
| "review the stage", "what did the row cost", "ticks, actions and packets" | Stage review | `bun tools/ironman-stage-review.ts <row>` |
| "only the ready stages", "play what is ready" | Ready gate | `bun scripts/ironman-live-run/live-runner.ts --account <name> --resume --ready-only` |
| "plan walks before login", "prewarm", "route timeouts" | Route prewarm | `bun tools/route-prewarm.ts --ironman` |
| "relog", "the log out thing", "6 extra ticks per log out" | Relog | `packages/workers/src/gather/thieving.ts` (`STUN_RELOG`) |
| "snipe the ore", "watch the respawn", "gem rock timing", "NPC respawns" | Respawn spotter | `packages/workers/src/gather/runite-spot.ts`, `packages/workers/src/combat/npc-spot.ts` |
| "co-op quest accounts", "the other account in the right spot" | Alt | `scripts/ironman-live-run/owner-hold.ts` (`stageAlt`) |
| "prayer flicking", "tick manipulation", "tick tricks" | Prayer flick, Tick trick | `research/tick-tricks-web.md` |
| "the planner", "the 21-board planner", "the order" | Ironman planner | `bun packages/planner/src/ironman-cli.ts --mode=realistic --order` |
| "master guide", "times to beat" | Master Guide, Multi-hiscore speedrun | [Ironman Master Guide](docs/plans/rs-sdk%28LostCityRev289_25xXP%29Autonomous-Ironman-Master-Guide.md) |
| "lessons list", "lost IrnBru wins", "learn from the runs" | Run lessons | `research/ironman-run-lessons.md` |
| "hiscores", "boards", "rank" | Hiscore board | `bun packages/planner/src/scout-cli.ts` |
| "practice", "run the practice", "practice run" | Practice, Rehearsal | `bun packages/practice/src/rehearse.ts` |
| "bench", "smoke bench", "re-bench" | Bench | `bun run bench <case> --parallel 1` |
| "hosted run", "hosted bench", "CI runners" | Bench, Ironman Route | `bun tools/hosted-route.ts ironman-plan-stages --seeds 7,8,9`, `bun tools/hosted-bench.ts <pattern> --seeds 7,8,9 --ref <branch>` |
| "hill climb" | Hill climb | `bun scripts/measure/pk-spar-climb.ts` |
| "gate", "run gate", "force gate", "gate and merge" | Local gate | `bun tools/ci-gate.ts --post` |
| "is Haggis ready to launch" | Launch gate | `bun scripts/haggis-gate.ts --check` |
| "hold", "held", "hold test" | Hold | `packages/core/src/session-admission.ts` |
| "recover the accounts", "recovery" | Session recovery | `bun packages/fleet/src/session-recovery.ts --dry` |
| "slot", "max_bots limit" | Bot slot | `packages/fleet/src/swarm.ts` (`admissionDecision`) |
| "merge when green", "release both", "make it live" | Live update, Worker release | `bun packages/fleet/src/live-update.ts --dry` |
| "standing rules", "you know what I will approve" | Standing rule | `AGENTS.md` |
| "stop it", "pause it", "turn it off" | Owner stop file | `packages/fleet/src/swarm-stop.ts` |
| "chat vapor", "open requests", "is everything done" | Owner request | `bun tools/brief.ts "<owner words>"`, `research/owner-requests.md` |
| "kit", "cheapest kit", "army kits" | PK kit | `bun tools/gear.ts kit <kit>` |
| "gear it", "loadout", "smartest weapon", "attack styles" | Loadout | `scripts/gear-reconcile.ts` |
| "BiS", "best in slot", "best gear" | Best-in-slot | `bun tools/gear.ts best <slot>` |
| "supply", "make the items ourselves", "helpers stage supplies" | Supply bill, Helper | `bun packages/planner/src/supply-bill.ts` |
| "shop stock", "check the shop" | Shop stock | `packages/core/src/shop-shelf.ts` |
| "bank management", "invent management", "bank trip" | Bank trip | `packages/core/src/bank-trip.ts` |
| "transport", "teleports", "travel", "minimise walking" | Trip plan | `packages/core/src/trip.ts` |
| "pk army", "pking", "spar", "champion" | PK army, Champion | `bun scripts/aio-pvp.ts <account> <mode>` |
| "the gang", "Goondelf, Ligma, Sugma" | Gang | `research/gang-clones.md` |
| "the pker", "multizone", "get past the wilderness" | Wilderness escape | `packages/workers/src/combat/survivability.ts` (`planWildernessEscape`) |
| "every quest", "Quest Points", "quest sweep" | Quest sweep | `bun scripts/aio-quester.ts <account> sweep` |
| "baker stall", "steal food", "the best tile" | Baker tuck | `packages/workers/src/gather/baker-tuck.ts` |
| "goldfarm", "knight thieving" | Goldfarm | `packages/workers/src/gather/thieving.ts` (`runGoldfarmKnights`) |
| "dashboard", "plugins", "minimap", "3d world viewer" | Dashboard | `bun packages/dashboard/server.ts` |
| "specialist", "board account" | Specialist | `packages/core/src/specialist-boards.ts` |
| "mock run", "block" (of the WeeQuickie run) | Mock run | `scripts/route-stage.ts` |

## Language

### Accounts and goals

**Main account**:
`Haggis`, the primary account competing for Overall rank 1. Keep offline for staging and rehearsal until launch gates pass.
_Avoid_: primary bot, test account
_Source_: `packages/brain/src/contracts.ts` (`ACCOUNT_ROLES`)

**Specialist**:
An account dedicated to reaching rank 1 on a single skill hiscore board within a priced margin over the current record.
_Avoid_: skiller, alt
_Source_: `packages/core/src/specialist-boards.ts`, [Specialist launch](docs/script-contract.md#specialist-launch)

**Helper**:
An ordinary account whose training or production supplies a route bill item, quest unlock, or specialist clock.
_Avoid_: mule, worker account
_Source_: `packages/planner/src/supply-bill.ts`

**PK army**:
The roster of combat accounts trained toward maxed tribrid stats (99 Attack, Strength, Defence, Ranged, Magic, Prayer, and Hitpoints) to defeat players and control the Wilderness.
_Avoid_: clan, combat bots
_Source_: `packages/core/src/army-roster.ts`

**Scoreboard**:
The ledger that measures the owner goals: Ironman speedrun, Iron Man boards, Main Overall, Specialist wins, Every quest, Useful items and best gear, and PK army.
_Avoid_: status board, KPI
_Source_: [Scoreboards](docs/plans/joined-plan.md#scoreboards)

**Hiscore board**:
A board is one hiscore table. The public Ironman competition has 22 boards: Overall, 20 skills and Quest Points. The main account gate uses the separate reservation text `24 boards` in `swarm.json` (see Reservation). Name the model when you give a count.
_Avoid_: board (without a count context)
_Source_: `packages/core/src/haggisgate.ts`, `packages/planner/src/haggis-boards.json`, `packages/planner/src/ironman-model.ts`

**Multi-hiscore speedrun**:
The Ironman goal (owner decision OD-1): each strict solo Ironman run races all 22 boards at once by the official Iron Man rules. A run with Iron Man status appears on the Iron Man hiscores. HaggisIron (lost its status, `ground_pickup`) and IronKilt (legacy, `markLegacyIronman` in `packages/core/src/ironman-status.ts`) appear on the all-players boards only. A run with `--ready-only` plays a row only when the row is ready: reviewed and proved on practice. A failure, stall or waste is fixed in shared code before the next run gets there. A board's time is the logged-in ticks from the first login to the tick that board completes (99 in a skill, every quest for Quest Points), plus six ticks for each relog before that finish. Each logged-in tick counts on every open board. Logged-out time counts on none. See [Time to beat](#language) and [Split](#language).
Prefer fewer unfinished boards, then a lower sum of the 22 board times. For ties, compare the rank sum, then the combined Overall and Quest Points times, then the last tick. Lower wins at each step.
_Avoid_: speedrun (for one stage or one skill), finishing time (without naming the board)
_Source_: [AGENTS.md](AGENTS.md#the-board-clock), `packages/planner/src/ironman-model.ts`, `vendor/rs-sdk/server/engine/src/engine/World.ts` (`advancePlaytime`)

**Consumer**:
The finite route, quest, kit, or live task that uses an upstream build, supply batch, or qualification.
_Avoid_: caller, recipient
_Source_: [Choose and reuse](docs/script-contract.md#choose-and-reuse)

**Launch gate**:
A condition that must pass before a protected clock goes live. For the Main account the gates are `fresh targets`, `machine clear`, `plan wins` (the 2% margin), `rehearsed` and `supplies staged`.
_Avoid_: go flag
_Source_: `scripts/haggis-gate.ts`

**Live server**:
The public game server that live accounts play on. Records and account identities name it `rs-sdk-demo.fly.dev`; connections to that name dial `rs-sdk.maxbittker.com`.
_Avoid_: demo server, prod
_Source_: `packages/core/src/websocket-proxy.ts`

### Routes and measurement

**Route**:
A word with four senses; always qualify it. (1) A plan route: a timed sequence of game steps, training bands and supplies that produces a scoreboard effect or a quest completion. (2) An AIO route: a dispatcher entry of the AIO catalog (`bun scripts/aio.ts --list`). (3) A route chain: a named chain of bench segments in `scripts/measure/route-cases.ts`. (4) A walk route: a path that the walker finds through the route tables.
_Avoid_: script, strategy, route (without a qualifier)
_Source_: `scripts/aio.ts`, `scripts/measure/route-cases.ts`, `packages/core/src/walk/path.ts`

**Ironman Route**:
The single canonical strict solo Ironman route (`ironman-plan-stages` in `scripts/measure/route-cases.ts`), derived from `PLAN_ROWS` and `planStages()` in `scripts/ironman-live-run/plan-stages.ts` via `scripts/measure/ironman-plan-route.ts`.
_Avoid_: board-order, guide sweeps, strict chain, ironman-live-test
_Source_: `scripts/measure/route-cases.ts`

**Cairn**:
The reference external Overall speedrun route (`rune.fast`) used as an independent tick comparison against our Main Overall model.
_Avoid_: baseline, competitor
_Source_: `packages/planner/src/cairn-cli.ts`

**Floor**:
A measured lower-bound tick or resource estimate for a planner row from `tools/measure/floor-*.ts`.
_Avoid_: target, best run
_Source_: `tools/measure/`

**Bench**:
The practice measurement runner (`bun run bench`) that evaluates route cases against stored tick baselines and rival times.
_Avoid_: benchmark suite, unit test
_Source_: `scripts/measure/aio-bench-cases.ts`, [The AIO bench](docs/script-contract.md#the-aio-bench)

**Preset**:
A reproducible starting save state for the practice server holding specific levels, quests, items, and position. An inventory entry `{id, count: N}` is one slot.
_Avoid_: fixture, snapshot
_Source_: `vendor/rs-sdk/sdk/test/utils/save-generator.ts`

**Rehearsal**:
A full or staged clock run of a Main account or Specialist route on the isolated practice engine before live admission.
_Avoid_: dry run, smoke test
_Source_: `packages/practice/src/rehearse.ts`

**Lockstep**:
The practice engine mode (`SIM_LOCKSTEP=1`) in which the engine runs its next tick only after every client has sent bytes. The client holds its flush, so the actions of one tick leave in one write. A script that works off the tick clock holds the tick, up to `SIM_BUSY_MS`. A case gives the same tick count on each run.
_Avoid_: fast mode, speedhack
_Source_: `packages/core/src/inprocess/lockstep.ts`

**Capped tick**:
A lockstep tick that the `SIM_BUSY_MS` bound releases (default 2,000 ms) instead of a client acknowledgement. It costs wall time and no game ticks; `--profile` counts it.
_Avoid_: slow tick, lag spike
_Source_: `packages/core/src/inprocess/lockstep.ts`

**Proof level**:
The evidence tier of a claim: unit test, practice, hosted practice, live. A lower level never uses the wording of a higher one.
_Avoid_: verified (without a level)
_Source_: [Work loop](AGENTS.md#work-loop)

**Heavy job**:
A tool job that takes memory above the free floor: a test shard, a type check or a bench. Run one at a time; the bench start check refuses a bench beside another heavy job.
_Avoid_: big test
_Source_: `tools/heavy-admission.ts`, `scripts/measure/bench-start-check.ts`

**ROUTE_FLOOD**:
A walker setting. By default a breadth-first flood from a walk's start (a box that reaches 420 tiles from the start, 841 × 841 tiles) gives the lengths of later walks from that start; `ROUTE_FLOOD=0` skips this cached per-start flood and measures each walk with `findLongPath` only. The related settings: `ROUTE_SERVICE=0` keeps swarm workers off the shared route service, and `ROUTE_LEG_CACHE=0` makes a process read and write no saved leg lengths.
_Avoid_: flood fill (without the setting name)
_Source_: `packages/core/src/world/pathfinding.ts` (`floodLength`), `packages/core/test/route-flood.test.ts`, `packages/core/src/leg-cache.ts`

**DELIVERY_DIR**:
The output folder that a practice proof harness gives the script it starts. The proof and check scripts refuse to run without it. `scripts/measure/session-recovery-qualify.ts` sets it, and so do the practice proof steps of `.github/workflows/ci.yml`.
_Avoid_: output dir
_Source_: `scripts/measure/session-recovery-qualify.ts`, `packages/practice/src/quest-sweep-proof.ts`, `scripts/session-check.ts`

**Local gate**:
The optional `local-gate` commit status that `tools/ci-gate.ts --post` writes. No merge rule reads it; the merge gate is hosted CI.
_Avoid_: local CI, pre-commit
_Source_: `tools/ci-gate.ts`

### Workers and release

**WorkerModule**:
The unified activity contract (`preflight`, `estimate`, `run`) implemented by the nine worker families in `packages/workers/`.
_Avoid_: standalone script, microbot
_Source_: `packages/workers/src/contracts.ts`

**Trust tier**:
The qualification level of a `WorkerModule` activity (`experimental`, `practice_passed`, or `live_proven`) governing which account classes may run it.
_Avoid_: stability flag, maturity tag
_Source_: `packages/workers/src/contracts/schema.ts`

**Qualification**:
The acceptance of one worker capability on practice: unit tests, a bench or practice pass with the useful effect, reconciled assets, and a clean `RESULT` and logout.
_Avoid_: smoke pass
_Source_: [Qualify a worker capability](docs/script-contract.md#qualify-a-worker-capability)

**Live pilot**:
The first bounded live run of a qualified capability, with a finite target, a budget and a named consumer.
_Avoid_: live test
_Source_: [Game and host limits](AGENTS.md#game-and-host-limits)

**Worker release**:
The hash pin of an entry script's runtime closure plus `knowledge/`, the SDK trees and the lockfiles. A live start needs a `WORKER_RELEASE` value that matches the checkout.
_Avoid_: build number
_Source_: `packages/core/src/worker-release.ts`, [Qualify a worker capability](docs/script-contract.md#qualify-a-worker-capability)

**Release build lock**:
The file `.practice/live/build-lock.json`. While it exists, only standing jobs start.
_Avoid_: deploy lock
_Source_: `packages/fleet/src/swarm.ts`

**Logout proof**:
The record that the newest producer attempt of an account ended logged out. Its state is `confirmed`, `held` or `invalid`; a live start needs a confirmed proof.
_Avoid_: logout flag
_Source_: `packages/core/src/session-admission.ts` (`liveLogoutRef`), `packages/core/src/session-lifecycle.ts`

**Passing altar**:
A prayer altar in `PASSING_ALTAR_LOC_IDS` near a walk path, where `walkPathFrom` recharges Prayer outside combat when points fall below the threshold. Altars in the Wilderness are skipped. The set holds three altars that the catalog marks `safe: false` (Entrana, Ape Atoll, West Yanille chaos altar), so a passing altar is not always safe.
_Avoid_: detour altar, manual pray stop
_Source_: `packages/core/src/altar-catalog.ts`, `packages/core/src/walk/path.ts`

### Fleet operation

**Fleet Brain**:
The deterministic planning engine (`packages/brain/`) that builds `WorldSnapshot`, scores `DemandEngine` goals, plans 1-to-3-step account chains, and allocates slots and transfers across fleet sides.
_Avoid_: LLM coordinator, router
_Source_: `packages/brain/src/planner.ts`, `packages/fleet/src/brain-runtime.ts`

**Coordinator**:
An avoided alias of the Fleet Brain and the swarm controller. It stays in fixed identifiers: the scheduled task `rs-sdk-coordinator-watchdog`, the compatibility stop file `.practice/stop-coordinator`, `COORDINATOR_RUN_ID` and `coordinatorRunId`. Do not use it in new text or new names.
_Avoid_: coordinator (in new text)
_Source_: `packages/fleet/src/watchdog-install.ts`

**Controller**:
A long-lived process that holds a controller lease: the swarm (`packages/fleet/src/swarm.ts`) or the fleet agent (`packages/fleet/src/fleet-agent.ts`). The watchdog starts a controller whose lease no live process holds. Two controllers of one kind must never run.
_Avoid_: daemon, coordinator
_Source_: `packages/core/src/controllers.ts`

**Controller lease**:
A file that holds the process id of a controller. Its holder sets the file time on each pass as a heartbeat; the lease is stale after `LEASE_STALE_MS`. It differs from the side lease ref (Lease).
_Avoid_: lease (without a qualifier), lockfile
_Source_: `packages/core/src/controllers.ts`

**Standing job**:
A `swarm.json` job with `standing: true`. The swarm retries it after a retryable end, does not drain it for a live update, starts it while the release build lock is held, never puts it in a shared host pool, and gives it `STANDING=1`.
_Avoid_: daemon, background task
_Source_: `packages/fleet/src/swarm.ts` (`Job.standing`, `standingEndRetryable`)

**Hand job**:
A `swarm.json` job that is enabled or has no script. Its accounts are held from Brain planning.
_Avoid_: manual job
_Source_: `packages/core/src/army-roster.ts` (`handNamed`)

**Reservation**:
An account hold that keeps recovery, trades and provisioning away from an account. Three predicates make it: a job with no script (`!job.script`), a job goal that matches `fresh.clock`, `24 boards` or `main simultaneous`, and a name list (`haggis` and the specialist boards, in provisioning only). The `Haggis` and `Shaftshooter` jobs have an empty script, so a goal text edit removes no hold from them; a goal text edit can remove the hold of a job that has a script.
_Avoid_: protected flag
_Source_: `packages/core/src/session-recovery-permit/authority.ts`, `packages/workers/src/logistics/trade-helpers.ts`, `scripts/provision-readiness.ts`

**Account lifecycle**:
The one state of an account in the Brain's `WorldSnapshot`: `paused_owner`, `dead`, `reserved`, `in_trade`, `running`, `needs_logout_recovery`, `needs_location_recovery` or `idle`. `classifyAccountLifecycle` takes the first that applies, in that order. A `dead` or `paused_owner` lifecycle override ignores `lifecycleExpiresAt`; other overrides end at `lifecycleExpiresAt` when one is set.
_Avoid_: disabled flag, account status
_Source_: `packages/brain/src/contracts.ts` (`ACCOUNT_LIFECYCLES`), `packages/brain/src/snapshot.ts` (`classifyAccountLifecycle`)

**paused_owner**:
The lifecycle of an account that the Brain must not plan. It is set by an owner stop file (a stop file whose text is not an auto-stop), by a hand job in `swarm.json` for an account without a protected clock, by a remote side card with `owner pause`, or by a lifecycle override.
_Avoid_: owner pause (as a state name), disabled
_Source_: `packages/brain/src/snapshot.ts`

**Owner stop file**:
A `.practice/stop-*` pause file carrying explicit user instructions; blocks automation for its named scope unlike controller-written stops.
_Avoid_: fault, error hold
_Source_: `packages/fleet/src/swarm-stop.ts`

**Auto-stop**:
A stop file that a controller writes: a `SWARM_STOP` text or a text that starts with `fleet-health auto-paused:`. A fresh Brain assignment that replaces the blocked job clears it.
_Avoid_: owner stop, controller pause
_Source_: `packages/fleet/src/swarm-stop.ts` (`SWARM_STOP`, `isAutoStopText`)

**Free floor**:
The free physical memory that the fleet keeps for live bots: 4 GiB (`FREE_FLOOR_GB`). A practice startup needs 2.5 GiB more.
_Avoid_: memory limit
_Source_: `packages/core/src/memory.ts`

**Fleet side**:
A distinct host identity (`FLEET_SIDE`, such as `local`, `cloud`, `claude-cloud`, or `claude-cloud-2`) owning a subset of fleet accounts.
_Avoid_: host, cluster
_Source_: `packages/core/src/fleet-assign.ts`

**Fleet data**:
The shared `fleet-data` git branch holding owners, vault secrets, bank snapshots, resource claims, orders, receipts, leases, and side cards.
_Avoid_: state repo, sync cache
_Source_: `packages/fleet/src/fleet-sync.ts`

**Lease**:
The remote branch ref (`refs/heads/fleet-lease/<side>`) renewed by a side's active controller to claim exclusive execution for that side.
_Avoid_: lockfile, heartbeat
_Source_: `packages/core/src/fleet-lease.ts`

**Account claim**:
The remote ref (`refs/heads/fleet-trade-claim/<account>`) held around a live login so at most one worker or trade session connects as that account.
_Avoid_: login lock, session token
_Source_: `packages/core/src/fleet-trade-claim.ts`

**Adopted account**:
An account temporarily planned and run by another active fleet side after its home side's lease stays silent past the adoption threshold.
_Avoid_: borrowed account, reassigned account
_Source_: `packages/fleet/src/fleet-sync.ts`

**Fleet order**:
A finite cross-side item or coin transfer record settled through matched trade receipts on `fleet-data`.
_Avoid_: trade request, transfer job
_Source_: `scripts/fleet-order.ts`

**Vault**:
The AES-256-GCM encrypted `bot.env` store on the `fleet-data` branch (`fleet/vault/`) keyed by `FLEET_VAULT_KEY`.
_Avoid_: secret store, env backup
_Source_: `packages/core/src/fleet-vault.ts`

**Campaign**:
A declarative manifest for the Main account or a reserved Specialist defining its target hiscore board, required staged supplies, staging holder, rehearsal proof, hiscore margin, and lifecycle state (`staging`, `ready`, `running`, `paused`, `completed`).
_Avoid_: launch script, token file
_Source_: `packages/brain/src/campaigns.ts`

**Mission**:
A declarative multi-account operation manifest (such as a PK army squad) specifying participant accounts, kit and consumable targets, priority weight, and state (`staging`, `ready`, `running`, `paused`).
_Avoid_: squad config, ad-hoc group
_Source_: `packages/brain/src/missions.ts`

**Standing rule**:
An owner rule that holds for every task, so the owner does not repeat it. The work rules are in `AGENTS.md`. The goals are in the plan. A standing rule is not a standing job.
_Avoid_: standing order, standing job (for a rule)
_Source_: [AGENTS.md](AGENTS.md#project-working-guide), [Scoreboards](docs/plans/joined-plan.md#scoreboards)

**Owner request**:
One owner ask. It is an entry of the capability registry (`tools/capability-registry.ts`, OI-<n>) with the owner's words, the whole scope as places and the places that the code does not serve yet. The hosted dashboard appends a new ask as a numbered inbox row of `research/owner-requests.md`, and an agent loads it into the registry. An ask that the chat named and no work closed (chat vapor) gets an entry.
_Avoid_: todo, chat vapor (as a file name)
_Source_: `tools/capability-registry.ts`, `tools/capability-owner-ideas.ts`, `research/owner-requests.md`

**Need**:
One thing that needs a person or an agent now: what is wrong, then what to do. `needs()` builds the list, the costliest first. The first lines of `bun tools/now.ts` and the dashboard's Command centre show the same list.
_Avoid_: alert (the `alerts` line of `bun tools/now.ts --all` is another list)
_Source_: `packages/core/src/needs.ts`, `packages/core/src/need-facts.ts`

**Status check**:
`bun tools/now.ts`: the needs, then one line for each subject: the live Iron Man run, the controllers, free memory, heavy jobs, stop files, the swarm and its jobs, Fleet Brain, open pull requests and the main checkout. `--all` prints every detail. For one live Ironman account, read the status file with `scripts/ironman-live-run/live-watch.ts` and the stage table with `scripts/ironman-live-run/stage-table.ts`. The dashboard shows the same status files.
_Avoid_: monitor (for this tool: `scripts/monitor.ts` is the swarm watchdog)
_Source_: `tools/now.ts`, `scripts/ironman-live-run/live-watch.ts`

**Session recovery**:
The pass that brings a live account with no confirmed logout, or in a bad place, back to a logged-out and known state. It proves account access and logout. It does not qualify the gameplay path that failed.
_Avoid_: recovery (without a qualifier: `packages/workers/src/logistics/recover.ts` and `packages/core/src/death-recovery.ts` are other things)
_Source_: `packages/fleet/src/session-recovery.ts`, `packages/core/src/session-recovery.ts`, `scripts/cloud-recover.ts`

**Bot slot**:
One live session that the swarm admits. `maxBots` in `swarm.json` sets the count. `admissionDecision` refuses a start for `maxBots` or for memory under the free floor. The Brain scheduler gives out the slots that trades do not hold.
_Avoid_: seat, worker slot
_Source_: `packages/fleet/src/swarm.ts` (`admissionDecision`), `packages/brain/src/scheduler.ts`

**Live update**:
The step that brings a merged change to the live fleet. The main checkout pulls `master`, and the controllers reload the changed workers. A merged PR is live only when the main checkout holds it.
_Avoid_: deploy (without the tool name), release (for this step)
_Source_: `packages/fleet/src/live-update.ts`, [Work loop](AGENTS.md#work-loop)

**Hold**:
A word with five senses. Always qualify it.
(1) A held live start: no confirmed logout proof (`held`), or a peer that runs a stale worker release.
(2) An account hold: a reservation or a hand job keeps the account from recovery, trades and Brain planning. `scripts/ironman-live-run/owner-hold.ts` checks it before an Ironman stage.
(3) A delivery hold: a live update waits for the release build lock, a publish request, a running campaign or a trade.
(4) A held account claim.
(5) A PvP hold: a squad keeps a post (`ESCORT_HOLD`, `SQUAD_DAGGER_HOLD`). The bench cases `extra:clone-run1-dagger-hold*` are the hold test.
_Avoid_: hold (without a qualifier)
_Source_: `packages/core/src/session-admission.ts`, `packages/core/src/worker-release/peers.ts`, `packages/fleet/src/live-update/plan.ts`, `packages/core/src/fleet-trade-claim.ts`, `packages/workers/src/pvp/squad-dagger.ts`

**Practice**:
The isolated game engine on this PC that runs a bot with no effect on the live server. The bench, rehearsals, proof harnesses and route chains all run on it. `bun packages/practice/src/cli.ts up|down|status|bot|prove` drives it.
_Avoid_: test server, sim (without the engine mode)
_Source_: `packages/practice/src/cli.ts`, `packages/practice/src/stack.ts`

**Hill climb**:
A loop that changes one option, measures it against the best result so far, and keeps the better one. Each subject has its own climber: PvP fight options (`scripts/measure/pk-spar-climb.ts`, which writes `scripts/pk-champion.json`), the gang squad (`scripts/measure/pk-gang-climb.ts`) and the Ironman Route (the `ironman-hill-climb` skill, scored by the Ironman planner and the hosted route run). No shared climber code exists.
_Avoid_: tuning, optimise (without the measured loop)
_Source_: `scripts/measure/pk-spar-climb.ts`, `scripts/measure/pk-gang-climb.ts`, `.claude/skills/ironman-hill-climb/SKILL.md`

### Ironman live run

**Live runner**:
The command that plays the Ironman Route on the live server for one strict Ironman account, one plan stage at a time. `--resume` continues from the last stage that passed. `scripts/ironman-live-run/chain.ts` runs it to the end and retries a stage only after a claim or network fault. The route chain `ironman-plan-stages` is its practice twin.
_Avoid_: the end to end run (for the code), ironman-live-test
_Source_: `scripts/ironman-live-run/live-runner.ts`, `scripts/ironman-live-run/chain.ts`, `scripts/ironman-live-run/run-module.ts`

**Plan row**:
One activity of the Ironman planner, such as `heroes-quest`, keyed in `PLAN_ROWS`. The planner order of the rows is in `packages/planner/src/ironman-seeds.json`.
_Avoid_: step, line
_Source_: `scripts/ironman-live-run/plan-stages.ts` (`PLAN_ROWS`), `packages/planner/src/ironman-seeds.json`

**Plan stage**:
The live runner unit for one plan row (`StageDef`). Its id is `plan-NN-<row>` (`stageIdFor`), where NN is the row's place in the current order. After a reorder, `plan-32` names another row, so name the row too.
_Avoid_: stage (without the row), block, leg
_Source_: `scripts/ironman-live-run/plan-stages.ts` (`planStages`, `stageIdFor`), `scripts/ironman-live-run/stage-receipt.ts`

**Route segment**:
One bench segment of a route chain. The Ironman Route has one segment for each login of the live runner: the plan rows that the live runner plays with one login, played in one session (`sessionGroups` in `scripts/ironman-live-run/session-plan.ts`). The segment id is its first row, such as `03-thieve-knights` (no `plan-` prefix). A later segment starts from the end save of the segment before it.
_Avoid_: stage (for a practice segment)
_Source_: `scripts/measure/ironman-plan-route.ts`, `scripts/measure/route-cases.ts`

**Walk leg**:
One walk from a start tile to an end tile. The shared leg store keeps the measured length of each leg. Route prewarm fills it.
_Avoid_: leg (for a plan stage)
_Source_: `packages/core/src/leg-cache.ts`, `packages/core/src/walk-leg.ts`

**Board clock**:
The time of a run on every open board: its logged-in ticks plus 6 for each relog. All 22 boards share this one clock, and a board keeps the clock value at which it completes.
_Avoid_: playtime (it has no relog cost), wall time
_Source_: `tools/race-read.ts`, `RELOG_PENALTY_TICKS` in `vendor/rs-sdk/server/engine/src/util/Playtime.ts`

**Split**:
One board of a run on the board clock: the hiscore time when it is done, else the forecast: the clock plus the expected ticks of each row still to play. A run with its own order expects the ticks of the practice run of that order, at the pace of our finished runs against their practice and then more and more at its own. Another run expects the usual ticks of a row: the middle one of its last three passes by our runs. The difference is against the best finished run, the one with the lowest sum of 22 boards. A negative difference is faster.
_Avoid_: lap, milestone
_Source_: `packages/planner/src/race-splits.ts`

**Race track**:
The wide view of the Race panel: one lane for each of the 22 boards on one board clock. A lane shows where the run finished or will finish that board, where the run beside it did, and where rank 1 did. The clock moves to any tick of the run.
_Avoid_: board (a hiscore board), timeline
_Source_: `openTrack` in `packages/dashboard/race.js`

**Time to beat**:
The board time of rank 1 on the Iron Man Overall board, once that account has completed all skills. A run is ahead when its own Overall forecast is lower. The run that holds rank 1 itself is set against rank 2.
_Avoid_: target, record (the rank 1 time of a specialist board)
_Source_: `overallTarget` and `overallRival` in `packages/planner/src/race-splits.ts`

**Usual miss**:
The mean difference between the Overall forecast and the later finish, over our finished runs at the same part of the run. The forecast shows it as "give or take". A run is level with rank 1 while the difference is smaller than the usual miss.
_Avoid_: error bar, confidence
_Source_: `usualMiss` in `packages/planner/src/race-splits.ts`

**Best clean pass**:
The fewest ticks, plus 6 for each relog, in which one of our runs passed a plan row, among the passes whose log misses no tick. The log of a clean pass starts with the row, each of its sessions has its end, and the hiscore times agree with its clock. A run that skipped the row gives no pass. Rows that share work, such as Holy Grail and Dragon Slayer, count as one block. The model calls it `gold`, and `bun tools/race.ts --lost` shows where a run took more.
_Avoid_: gold split, sum of best segments
_Source_: `goldPasses` and `lostRows` in `packages/planner/src/race-splits.ts`

**Board-ticks**:
The cost of a logged-in tick on the multi-hiscore clock: one tick for each open board, plus 6 for each open board at each relog. The sum over a run is the score of the plan. A wasted tick early in the run costs up to 22 board-ticks.
_Avoid_: ticks (when the board count matters)
_Source_: [AGENTS.md](AGENTS.md#the-board-clock), `scripts/ironman-live-run/stage-table.ts`

**Iron Man boards**:
The server's hiscore boards with the Iron Man filter: Overall, the 20 skills and Quest Points, each listing only the accounts that the server holds as Iron Man. A row's time is the account's board time when it reached its level. `bun tools/now.ts --all` prints the ranks in its `ironman-boards` lines.
_Avoid_: hiscores (when the all-players boards are meant)
_Source_: `packages/planner/src/ironman-hiscores.ts`, `tools/ironman-boards.ts`

**Lost board**:
An Iron Man board where a rival reached the board's highest level at a board time that our account already passed. Our account cannot be rank 1 there. Its board time still counts in the score.
_Avoid_: lost (for an account that lost its Iron Man status)
_Source_: `packages/planner/src/ironman-hiscores.ts`

**Legacy account**:
An account whose save is older than Iron Man tracking. The server loads it as not Iron Man with the reason `legacy`, so the Iron Man boards do not list it. `markLegacyIronman` turns the Iron Man guards off for it.
_Avoid_: lost Iron Man
_Source_: `packages/core/src/ironman-status.ts`

**Tick waste**:
The logged-in ticks with no useful action: the `idle`, move and standing-still counts of the `LEDGER` line. The design is one count, `summarize` in `packages/core/src/ledger.ts`, that every report calls. The three reports sum the line with their own code, and that is debt: `scripts/ironman-live-run/stage-table.ts` (live logs of finished runs), `tools/route-ledger.ts` (hosted practice route runs) and `tools/tick-waste.ts` (swarm logs). The PC-12 ratchet of `tools/check-architecture.ts` counts the copies, and the count can only go down. The logs in an account's own folder have one reader, `scripts/ironman-live-run/stage-clock.ts`, for the stage table, the stage review, the stage audit and `tools/race.ts`.
_Avoid_: lag, downtime
_Source_: `packages/core/src/ledger.ts`, `tools/tick-waste.ts`, `tools/route-ledger.ts`

**Stage overrun**:
A plan stage that runs past twice its planner ticks (`STAGE_OVERRUN_FACTOR`). The live runner prints `STAGE_OVERRUN` once for it.
_Avoid_: slow stage
_Source_: `scripts/ironman-live-run/live-runner.ts` (`stageOverrunLine`)

**Stage review**:
The review of one plan row for each account that played it: the logged-in ticks, logins and relogs of each attempt from its receipts and stage logs, the planner's ticks, the hosted practice ticks, the idle share and longest idles of the `LEDGER` lines, and the commands, refusals and waits of the tick records. It prints the practice bench command that records the row's packet counts.
_Avoid_: audit (`tools/ironman-stage-audit.ts` checks the open stages of one account)
_Source_: `tools/ironman-stage-review.ts`

**Ready gate**:
The stop of an Iron Man run with `--ready-only` before the first stage of its order whose plan row is not in `scripts/ironman-live-run/ready-rows.json`. Each row there names its review PRs and its practice proof. An account whose order has cuts also needs an entry in `orders`, with its whole practice route and the cuts of that route. Without it the run stops before the first row that the order plays in another way. The run stops logged out and ends with `RESULT ok`. The swarm keeps the stop row in the end record and does not log the account in while the row is not ready. When a later `ready-rows.json` holds the row, the swarm starts the job again with the same args (`packages/core/src/ironman-ready-rows.ts`, the reader that the runner also uses).
_Avoid_: whitelist
_Source_: `scripts/ironman-live-run/ready-gate.ts`

**Route prewarm**:
The pass that plans slow walks before a bot walks them and saves the legs in the shared leg store. The live runner calls it before the first login. A live update calls it after a change to route code. `--ironman` plans the walks of the Ironman plan.
_Avoid_: pre-plan, warm cache
_Source_: `tools/route-prewarm.ts`, `packages/fleet/src/live-update/prewarm.ts`, `packages/core/src/route-plan.ts`

**Relog**:
A login after the first login of an account. Each relog adds `RELOG_PENALTY_TICKS` (6) to every open board. A takeover and a reconnect are not relogs. A stun relog logs out during a pickpocket stun. `STUN_RELOG` in the thieving worker sets when it does that. The planner counts the charge, and a worker that can wait logged out compares the wait with it (`packages/core/src/relog-cost.ts`).
_Avoid_: log out thing, reconnect (for a relog)
_Source_: `vendor/rs-sdk/server/engine/src/util/Playtime.ts`, `packages/planner/src/haggis/model.ts`, `packages/workers/src/gather/thieving.ts`, `packages/core/src/bot/relog.ts`

**Respawn spotter**:
An account that stands near a contested spawn and records when each rock or NPC goes and comes back. A runner reads the record and waits logged out until just before the respawn. One primitive is the spotter: `respawnSpotter` in `packages/core/src/gather/respawn-race.ts`. The rock spotter (`rockSpotter`, `packages/workers/src/gather/runite-spot.ts`) and the NPC spotter (`npcSpotter`, `packages/workers/src/combat/npc-spot.ts`) that keep their own loop are debt that the PC-8 ratchet of `tools/check-architecture.ts` counts. `respawnTicks` in the mining rotation holds the rock rates. The whole scope is the OI-1 entry of the capability registry (`bun tools/brief.ts OI-1`).
_Avoid_: watcher, sniper
_Source_: `packages/core/src/gather/respawn-race.ts`, `packages/workers/src/gather/runite-spot.ts`, `packages/workers/src/combat/npc-spot.ts`, `packages/core/src/wait-offline.ts`

**Alt**:
The partner account that a plan row with `needsAlt` uses for a quest that needs two players, such as Shield of Arrav (`altRole: 'arrav'`). `stageAlt` picks it from the `--alt` and `--arrav-alt` flags of the live runner. No code moves the alt into place before its stage.
_Avoid_: co-op account, helper (a Helper supplies items)
_Source_: `scripts/ironman-live-run/owner-hold.ts` (`stageAlt`), `scripts/ironman-live-run/plan-stages.ts` (`needsAlt`)

**Prayer flick**:
Prayer that is on only on the ticks it helps. Each tick with the prayer on drains points, so only ticks with the prayer off save them. Two homes exist. The prayer guard turns protection and attack prayers on in a fight. The `prayer-flick` worker trains with flicks.
_Avoid_: flicking (without the home)
_Source_: `packages/core/src/prayer-guard.ts`, `packages/workers/src/combat/prayer-flick.ts`

**Tick trick**:
A game mechanic that gives more actions or XP per tick. The planner prices `loginWine`, `stunRelog` and `sacredOil` (`TRICKS`) and the gap-closer levers (`LEVERS`). Workers that use tick tricks include the 3-tick knife reset and the baker tuck.
_Avoid_: tick manipulation (without the trick name)
_Source_: `packages/planner/src/haggis/model.ts` (`TRICKS`, `LEVERS`), `packages/workers/src/gather/knife-reset.ts`, `research/tick-tricks-web.md`

**Ironman planner**:
The planner that orders the plan rows to minimize the sum of the 22 board times (`ironman-cli.ts --mode=realistic --order`). Other planners plan other things: `haggis-cli.ts` the 24-board Haggis schedule, `cairn-cli.ts` the Cairn comparison, `rank-cli.ts` the specialist ranks, `scout-cli.ts` the hiscore snapshot, and the Fleet Brain the fleet jobs. Name the planner.
_Avoid_: the planner (without a name)
_Source_: `packages/planner/src/ironman-cli.ts`, `packages/planner/src/ironman-model.ts`, `packages/planner/src/ironman-schedule.ts`

**Master Guide**:
The document of the strict Ironman route: the board times to beat and where the IrnBru live run lost ticks.
_Avoid_: guide (without the name)
_Source_: [Ironman Master Guide](docs/plans/rs-sdk%28LostCityRev289_25xXP%29Autonomous-Ironman-Master-Guide.md)

**Run lessons**:
The document of where the ticks of the Ironman live runs go, the open cuts for the next account in order of board-ticks, and the ideas that gave no gain. The Master Guide also lists the IrnBru losses. Put a new loss or a new cut in the run lessons.
_Avoid_: lessons list, lost wins
_Source_: `research/ironman-run-lessons.md`

### Gear, combat and supply

**PK kit**:
A named set of worn items and inventory for a PvP build, with its cost. `bun tools/gear.ts kit <kit>` prints one. The Brain mission default (`DEFAULT_PK_KIT_TARGETS`) and the hunt kits (`PK_KIT`, `PK_TRIP`) are separate item lists.
_Avoid_: kit (without PK), gear set
_Source_: `packages/core/src/pk-kits/kits.ts`, `packages/planner/src/pk-kits.ts`, `tools/gear.ts`

**Loadout**:
The worn items that an account should have for a skill or fight, chosen from what it owns and its levels. `scripts/gear-reconcile.ts` wears it. The open-board style picks the attack style that trains a board that is still open.
_Avoid_: kit (for a training loadout)
_Source_: `scripts/gear-reconcile.ts`, `packages/planner/src/gear-progression.ts`, `packages/core/src/open-board-style.ts`

**Best-in-slot**:
The best item for one equipment slot under given levels and stat weights. `bun tools/gear.ts best <slot>` ranks `knowledge/gear.json`: a weapon by strength and its highest attack bonus, an arrow by ranged strength, another item by its five defence bonuses. Its first line gives the weights, and `--weights` sets others. The attack rate does not count. No full best-in-slot target table exists.
_Avoid_: BiS (in new text)
_Source_: `packages/knowledge/src/gear-query.ts`, `tools/gear.ts`

**Supply bill**:
The list of items that a route needs, what the accounts hold, and the shortfall to make or buy.
_Avoid_: shopping list, requirements (for the bill)
_Source_: `packages/planner/src/supply-bill.ts`, `packages/planner/src/supply-route.ts`

**Shop stock**:
The live count of an item on a shop shelf. One store owns it: `packages/core/src/shop-shelf.ts`, the last count per item and shop. The two other stores are debt that the PC-13 ratchet of `tools/check-architecture.ts` counts: `shop-seen.ts` holds each shop open and the chance that a shop has an item, and `shop-memory.ts` holds the cooldown of a drained shop. CA-5 of the capability registry names the one buyer that reads the store.
_Avoid_: shop cache
_Source_: `packages/core/src/shop-shelf.ts`, `packages/core/src/shop-seen.ts`, `packages/core/src/shop-memory.ts`

**Bank trip**:
A walk to a bank, the deposit and withdraw, and the walk back. `planBankTripSchedule` plans the trips before a run, and `fittingBankBatch` finds the batch size that fits the pack.
_Avoid_: banking run
_Source_: `packages/core/src/bank-trip.ts`, `packages/core/src/bank-fast.ts`

**Trip plan**:
The live plan of a journey: walks, teleports, transports and quest-gated passages, from the route tables. The planner has a second travel model, priced from precomputed travel tables.
_Avoid_: path (for a multi-modal trip)
_Source_: `packages/core/src/trip.ts`, `packages/core/src/travel.ts`, `packages/planner/src/travel.ts`

**Champion**:
The best PvP fight profile that the spar hill climb has found. The spar worker reads it.
_Avoid_: best build
_Source_: `scripts/pk-champion.json`, `packages/workers/src/pvp/pk-spar.ts`

**Gang**:
The rival dagger gang: Goondelf, Ligma and Sugma. Our own party that hunts it is the gang squad.
_Avoid_: gang (for our squad)
_Source_: `research/gang-clones.md`, `packages/workers/src/pvp/pk-gang.ts`

**Wilderness escape**:
The plan that takes an account out of the Wilderness away from a player killer: a glory, a teleport, a lever, a ladder, or a run through the gates and webs on the way out. `planWildernessEscape` is the main home. The PvP fight and squad workers have their own escape checks.
_Avoid_: danger (that word is for NPC danger)
_Source_: `packages/workers/src/combat/survivability.ts`, `packages/core/src/danger/exposure.ts`

**Quest sweep**:
A run of every quest that an account can do in order, with its items. `bun scripts/aio-quester.ts <account> sweep` starts it.
_Avoid_: quest order (a quest order is one finite quest run)
_Source_: `scripts/aio-quester.ts`, `packages/workers/src/quest/sweep.ts`

**Baker tuck**:
The baker stall steal from the tile east of the east stall that the crates hide. Every bakery steal calls `stealAtBakerTuck`.
_Avoid_: cake stall (for the method)
_Source_: `packages/workers/src/gather/baker-tuck.ts`

**Goldfarm**:
Coins from knight pickpockets. The aio-skiller names `goldfarm` and `goldfarm-stable` are aliases of `thieving:knights` and `thieving:knights-stable`. Both loops are in the thieving worker.
_Avoid_: goldfarm script (no goldfarm script file exists)
_Source_: `packages/workers/src/gather/thieving.ts`, `scripts/aio-skiller.ts`, `research/goldfarm.md`

**Dashboard**:
The local fleet web page (port 3100): live accounts, maps, the 3D world viewer and RuneLite-style plugins. A plugin is a panel in `client-shell.js`, not a separate folder. `packages/dashboard/publish.ts` publishes the hosted copy.
_Avoid_: UI, client
_Source_: `packages/dashboard/server.ts`, `packages/dashboard/publish.ts`

### rs-sdk and sessions

**Gateway**:
The rs-sdk service that passes messages between a script and the game client of its bot. It finds the client by the account name. A script never talks to the game server directly.
_Source_: `docs/fleet-operations.md`, `vendor/rs-sdk/server/gateway/gateway.ts`

**Lite client**:
The rs-sdk game client that runs with no browser. One process plays one bot.
_Also called_: headless client
_Source_: `packages/core/src/bridgefix.ts`, `vendor/rs-sdk/server/webclient/src/lite/runner.ts`

**BotSDK**:
The low-level rs-sdk class. It reads the world state and sends single actions. A successful send proves only that the client sent the action, not that the game did it.
_Also called_: `sdk`
_Source_: `packages/core/src/inprocess/connect.ts`, `vendor/rs-sdk/sdk/index.ts`

**BotActions**:
The high-level rs-sdk class, with actions such as chop a tree or open a shop. Each action waits for its effect in the game.
_Also called_: `bot`
_Source_: `packages/core/src/inprocess/connect.ts`, `vendor/rs-sdk/sdk/actions.ts`

**World state**:
The snapshot of the game that the client gives to a script: the player, skills, items, and nearby things. It holds only what the client can see.
_Also called_: bot state, `BotWorldState`
_Source_: `packages/core/src/session-stand.ts`, `vendor/rs-sdk/server/webclient/src/bot/StateCollector.ts`

**bot.env**:
The file with the login, the server and the options of one bot. It holds a password, so it never goes into git.
_Source_: [Safety](README.md#safety), `vendor/rs-sdk/bots/_template/bot.env`

**Collision data**:
The rs-sdk table of map tiles that block a step. The path finder reads it. After a map change, an old copy gives wrong paths.
_Also called_: collision map
_Source_: `packages/core/src/collision-lazy.ts`, `vendor/rs-sdk/sdk/collision-data.json`

**Content scripts**:
The game rules of the server, in `.rs2` files. They decide what each click, item, spell and quest step does. Read them before you trust a fact from another version of the game.
_Source_: `packages/core/src/pvp-threat.ts`, `vendor/rs-sdk/server/content/scripts/`

**Script delay**:
A wait that a content script puts on the player (`p_delay`). The server refuses most actions of the player until it ends. An action with `p_delay(n)` accepts the next input n + 2 ticks later.
_Also called_: `p_delay`
_Source_: `research/tick-tricks-web.md`, `vendor/rs-sdk/server/engine/src/engine/script/handlers/PlayerOps.ts`

**Action delay**:
The one timer that attacks and many skills share (`%action_delay`). It holds the tick of the next attack or skill roll. Unlike a script delay, it does not block other actions.
_Also called_: skill clock, `%action_delay`
_Source_: `research/tick-tricks-web.md`, `vendor/rs-sdk/server/content/scripts/skill_mining/scripts/mining.rs2`

**Input limit**:
The server reads at most five player actions from one client in one tick. Later actions wait for the next tick.
_Also called_: inputs per tick
_Source_: `packages/core/src/prayer-guard.ts`, `vendor/rs-sdk/server/engine/src/network/game/client/ClientGameProtCategory.ts`

**Player order**:
The order in which the server handles players in a tick. The first player wins a race for the same thing. The order is random, and the server draws it again every 100 to 150 ticks.
_Also called_: PID
_Source_: `packages/core/src/gather/respawn-race.ts`, `vendor/rs-sdk/server/engine/src/engine/PlayerLoop.ts`

**Takeover**:
A login to an account whose player is still in the world. The new client gets that player as it is, and the server loads no save.
_Source_: `patches/rs-sdk.md`, `vendor/rs-sdk/server/engine/src/engine/World.ts`

**XP rate**:
The number by which the server multiplies the XP of an action. The rs-sdk default is 25. Slayer has its own rate.
_Source_: `packages/core/src/content-facts.ts`, `vendor/rs-sdk/server/engine/src/util/WorldConfig.ts`

**Iron Man status**:
The mark that the server keeps on an account that plays alone. Every new account starts with it. A trade, a Grand Exchange offer or another forbidden act removes it for good, with no message in the game.
_Source_: `packages/core/src/ironman-status.ts`, `vendor/rs-sdk/server/engine/src/engine/entity/Ironman.ts`

**Grand Exchange**:
The player market that rs-sdk adds to the game. A bot trades at a table or a teller beside the Varrock west bank. A server can turn it off.
_Also called_: GE
_Source_: `research/supply-logistics.md`, `vendor/rs-sdk/sdk/MARKET.md`

**Delayed flag**:
A value that our rs-sdk fork adds to the world state (`player.delayed`). It is true while a script delay holds the player. The live server does not send it, so there the value is absent.
_Also called_: `bot_delayed`
_Source_: `patches/rs-sdk.md` (item 15), `packages/core/src/eat-guard.ts`

**In-process session**:
A bot whose script and lite client run in one process, with no gateway between them.
_Source_: `packages/core/src/inprocess/connect.ts`

**Run record**:
A file with each state change, command and result of one session, tick by tick. A replay runs changed code against it and shows the first different command.
_Also called_: tick record
_Source_: `packages/core/src/tick-record.ts`, `packages/core/src/replay.ts`

**Prayer guard**:
The shared code that turns protection and attack prayers on when they help and off when they do not.
_Source_: `packages/core/src/prayer-guard.ts`

**Spar**:
A practice fight between two of our own accounts. It measures a change to the fight options.
_Source_: `packages/workers/src/pvp/pk-spar.ts`

**Wait filler**:
Useful bank work that an account does while it must stay online and wait for a known event.
_Source_: `packages/workers/src/wait-filler.ts`

## Words players say

Player slang that this project uses. The last line of each entry compares the word with the server code of MaxBittker/rs-sdk. A `_Source_:` path under `vendor/rs-sdk` names a file that upstream also has.

**1t**:
One game tick, the smallest step of game time. A number before the `t` counts ticks.
_Also called_: tick, 1-tick
_Source_: `packages/workers/src/combat/tick-combat.ts`, `vendor/rs-sdk/server/engine/src/util/Environment.ts`
_In rs-sdk_: Changed. A tick is 400 ms by default, and each server can set its own length.

**3-tick**:
To gather with one roll every three ticks. A knife used on a log resets the skill timer between rolls.
_Also called_: 3t
_Source_: `packages/workers/src/gather/knife-reset.ts`, `vendor/rs-sdk/server/content/scripts/skill_fletching/scripts/cut_logs.rs2`
_In rs-sdk_: Yes. The knife sets the shared action delay two ticks ahead, and woodcutting and fly fishing roll on that tick.

**Flick**:
To turn a prayer on only for the ticks that need it.
_Also called_: prayer flicking, pray flicking
_Source_: `packages/core/src/prayer-guard.ts`, `vendor/rs-sdk/server/content/scripts/skill_prayer/scripts/prayer.rs2`
_In rs-sdk_: Changed. A prayer drains on the tick that turns it on and on each later tick. Off and on again in one tick saves nothing. Only ticks with the prayer off save points.

**Overhead**:
A protection prayer, which shows an icon above the head of the player.
_Also called_: overhead prayer, protection prayer
_Source_: `packages/workers/src/pvp/fight.ts`, `vendor/rs-sdk/server/content/scripts/skill_combat/scripts/pvp/pvp_combat_damage.rs2`
_In rs-sdk_: Yes. It stops normal melee and ranged hits of monsters, and it cuts the maximum hit of another player by 40%.

**Smite**:
The prayer that drains the prayer points of an opponent. This project also uses the word in the name of a fight option, `smiteBurst`.
_Source_: `research/pvp-fight-loop.md`, `vendor/rs-sdk/server/content/scripts/skill_prayer/configs/prayers.constant`
_In rs-sdk_: No. The prayer list ends at Protect from Melee and has no Smite.

**Spec**:
The special attack of a weapon. It spends special energy.
_Also called_: special attack
_Source_: `packages/workers/src/pvp/fight.ts`, `vendor/rs-sdk/server/content/scripts/skill_combat/scripts/player/specwep.rs2`
_In rs-sdk_: Yes. Energy comes back at 10% every 50 ticks.

**DDS**:
The dragon dagger and its special attack of two hits.
_Also called_: dragon dagger
_Source_: `packages/core/src/pk-kits/kits-builds.ts`, `vendor/rs-sdk/server/content/scripts/skill_combat/scripts/pvp/specs/scripts/pvp_dragon_dagger.rs2`
_In rs-sdk_: Changed. The second hit comes one tick after the first.

**MSB**:
The magic shortbow. Its special attack shoots two arrows.
_Also called_: magic shortbow
_Source_: `packages/workers/src/pvp/fight.ts`, `vendor/rs-sdk/server/content/scripts/skill_combat/scripts/pvp/specs/scripts/pvp_magic_shortbow.rs2`
_In rs-sdk_: Yes. Each arrow has its own hit roll, and the special needs two arrows.

**Whip**:
The abyssal whip, a one-handed melee weapon.
_Also called_: abyssal whip
_Source_: `packages/workers/src/pvp/zero-risk.ts`, `vendor/rs-sdk/server/content/scripts/skill_combat/scripts/pvp/specs/scripts/pvp_abyssal_whip.rs2`
_In rs-sdk_: Changed. Its special attack on a player hits the maximum or nothing.

**Gear switch**:
To change worn items in a fight, often to another combat style.
_Also called_: gear switching
_Source_: `packages/workers/src/pvp/fight.ts`, `vendor/rs-sdk/server/content/scripts/player/scripts/equip.rs2`
_In rs-sdk_: Changed. An equip has no delay, but the server reads at most five player actions in one tick.

**Fakie**:
A weapon shown for a moment so that the opponent picks the wrong protection prayer.
_Also called_: decoy weapon
_Source_: `packages/core/src/pk-types.ts`
_In rs-sdk_: Not checked. We did not read when other players see a weapon change.

**Combo eat**:
To eat a normal food and a cooked karambwan in the same tick.
_Also called_: combo-eating
_Source_: `packages/core/src/sustain.ts`, `vendor/rs-sdk/server/content/scripts/player/scripts/consumption/consume.rs2`
_In rs-sdk_: Changed. The karambwan ignores the food delay, but it then holds the player with a script delay, so eat it last.

**Freeze**:
A spell that stops an opponent from walking, such as Entangle or Ice Barrage.
_Also called_: hold
_Source_: `packages/workers/src/pvp/fight.ts`, `vendor/rs-sdk/server/content/scripts/skill_combat/scripts/pvp/pvp_magic.rs2`
_In rs-sdk_: Yes. After it ends, the target is immune for five ticks. Protect from Magic halves the time of the Bind spells but not of the ice spells.

**Teleblock**:
A spell that stops another player from using teleports in the Wilderness.
_Also called_: Tele Block
_Source_: `packages/workers/src/pvp/fight.ts`, `vendor/rs-sdk/server/content/scripts/skill_combat/scripts/pvp/spells/scripts/tele_block.rs2`
_In rs-sdk_: Changed. Protect from Magic does not shorten it. It ends when the target leaves the Wilderness.

**Skull**:
The mark on a player who attacked another player first. A skulled player keeps no items at death, except one with Protect Item.
_Also called_: skulled, PK skull
_Source_: `packages/workers/src/pvp/never-skull.ts`, `vendor/rs-sdk/server/content/scripts/skill_combat/scripts/pvp/pk_skull.rs2`
_In rs-sdk_: Yes. It lasts 2,000 ticks, and a logout stops its clock.

**PK**:
To kill other players in the Wilderness. A PKer is a player who does this.
_Also called_: pking, pker
_Source_: `research/owner-requests.md`, `vendor/rs-sdk/server/content/scripts/skill_combat/scripts/pvp/pvp_combat.rs2`
_In rs-sdk_: Yes. The level difference must not be above the Wilderness level of either player.

**Multi**:
An area where more than one attacker can fight the same target. In a single-way area only one can.
_Also called_: multizone, multiway
_Source_: `packages/workers/src/pvp/fight.ts`, `vendor/rs-sdk/server/content/scripts/skill_combat/scripts/pvp/pvp_combat.rs2`
_In rs-sdk_: Yes. In a single-way area, a fight blocks other attackers for eight ticks after the last hit.

**Tribrid**:
An account or kit that fights with melee, Ranged and Magic in one fight.
_Source_: `research/owner-requests.md`, `vendor/rs-sdk/server/content/scripts/skill_combat/scripts/pvp/pvp_combat.rs2`
_In rs-sdk_: Yes. The server picks the style from the worn weapon or the spell at each attack, and an equip has no delay.

**Pure**:
An account that keeps Defence low so that its combat level stays low for its damage.
_Source_: `research/owner-requests.md`, `vendor/rs-sdk/server/content/scripts/skill_combat/scripts/pvp/pvp_combat.rs2`
_In rs-sdk_: Yes. The aggressive melee style trains Strength and Hitpoints, not Defence.

**Kiting**:
To step away between attacks so that a melee opponent must walk for each hit.
_Also called_: kite
_Source_: `research/pvp-fight-loop.md`
_In rs-sdk_: Not checked. We did not follow the movement and attack order of the engine.

**Safespot**:
A tile from which you can hit a monster that cannot reach you.
_Also called_: safe spot
_Source_: `packages/workers/src/combat/ranged-dragons.ts`, `vendor/rs-sdk/server/engine/src/engine/entity/PathingEntity.ts`
_In rs-sdk_: Yes. A monster that chases a player uses a simple path finder and not the full one that finds a way around walls.

**Splash**:
A combat spell that misses.
_Source_: `packages/workers/src/combat/magic.ts`, `vendor/rs-sdk/server/content/scripts/skill_combat/scripts/player/player_magic.rs2`
_In rs-sdk_: Yes. The runes are spent, and the caster still gets the base XP of the spell.

**Alch**:
To turn an item into coins with a spell. High alch pays more than low alch.
_Also called_: high alch, high alchemy
_Source_: `packages/workers/src/combat/magic.ts`, `vendor/rs-sdk/server/content/scripts/skill_magic/scripts/spells/alchemy.rs2`
_In rs-sdk_: Changed. The spell holds the player with a script delay, so no other action works until it ends.

**Telegrab**:
To take an item from a distance with the Telekinetic Grab spell.
_Also called_: Telekinetic Grab
_Source_: `packages/workers/src/combat/survivability.ts`, `vendor/rs-sdk/server/content/scripts/skill_magic/scripts/spells/telegrab.rs2`
_In rs-sdk_: Yes. If the item goes before the spell lands, the runes are still spent.

**Glory**:
The amulet of glory, which holds four teleports.
_Also called_: amulet of glory
_Source_: `packages/workers/src/pvp/fight.ts`, `vendor/rs-sdk/server/content/scripts/general/scripts/enchanted_jewellry/amulet_of_glory.rs2`
_In rs-sdk_: Yes. It works up to level 30 Wilderness.

## Unresolved terms

These names appear in code or notes, but no source defines them. Do not rely on a meaning until a source does.

**jobs.json**:
UNRESOLVED. Notes call it an override file for `swarm.json`; only two tools name it.
_Source_: `scripts/cloud-recover.ts`, `tools/practice-hygiene.ts`

**Mock run**:
UNRESOLVED. A live practice of the Haggis route on another account (the WeeQuickie run), one block at a time. Its runner and block list are in the main checkout's `.practice/mock-run/`, outside git. Tracked code names it only in comments. It is not a Rehearsal: a rehearsal runs on the practice engine.
_Source_: `scripts/route-stage.ts`, `scripts/eat-to-full.ts`

<!-- glossary-project: 8b06f17a-df88-4b57-a33b-deeb2b2f5d03 -->
