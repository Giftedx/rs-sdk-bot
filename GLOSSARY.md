# rs-sdk-bot Glossary

Canonical domain language for the OSRS bot fleet, route planner, practice bench, and cross-side operations. Each entry names its authoritative source on a `_Source_:` line. `bun tools/check-doc-links.ts` checks that every entry has a source and that each source path exists. Keep commit history out of definitions.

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
The five-part ledger measuring owner goals: Main Overall, Specialist wins, Every quest, Useful items and best gear, and PK army.
_Avoid_: status board, KPI
_Source_: [Scoreboards](docs/plans/joined-plan.md#scoreboards)

**Hiscore board**:
A board is one hiscore table (a skill, Overall or Quest Points). The IronKilt speedrun races the 21 boards of the strict Ironman model (Overall, 19 skills, Quest Points; see Multi-hiscore speedrun). The code uses two counts: the main account gate states one playtime clock for all 24 boards (the Haggis planner and the dashboard count 24 too), and the strict Ironman model counts 21 boards. The goal text `24 boards` in `swarm.json` is also a reservation match (see Reservation). Name the model when you give a count.
_Avoid_: board (without a count context)
_Source_: `packages/core/src/haggisgate.ts`, `packages/planner/src/haggis-boards.json`, `packages/planner/src/ironman-model.ts`

**Multi-hiscore speedrun**:
The Ironman goal (owner decision OD-1): one strict solo Ironman account (IronKilt) races all 21 boards at once. A board's time is the logged-in ticks from the first login to the tick that board completes (99 in a skill, every quest for Quest Points), so each logged-in tick counts on every open board and logged-out time counts on none. The board times of the finished runs IronHaggis and IrnBru are the times to beat.
Prefer fewer unfinished boards, then a lower sum of the 21 board times. For ties, compare the rank sum, then the combined Overall and Quest Points times, then the last tick. Lower wins at each step.
_Avoid_: speedrun (for one stage or one skill), finishing time (without naming the board)
_Source_: [AGENTS.md](AGENTS.md#project-working-guide), `packages/planner/src/ironman-model.ts`, `vendor/rs-sdk/server/engine/src/engine/World.ts` (`advancePlaytime`)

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
The output folder that a practice proof harness gives the script it starts. The proof and check scripts refuse to run without it. The harnesses that set it include `scripts/measure/session-recovery-qualify.ts` and `packages/practice/src/quest-items-order-proof.ts`.
_Avoid_: output dir
_Source_: `scripts/measure/session-recovery-qualify.ts`, `packages/practice/src/quest-items-order-proof.ts`, `scripts/session-check.ts`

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
A `swarm.json` job that is not an autopilot job of this side and is enabled or has no script. Its accounts are held from Brain planning.
_Avoid_: manual job
_Source_: `packages/core/src/army-roster.ts` (`handNamed`)

**Autopilot job**:
A `swarm.json` job that the Brain runtime writes, with `autopilot` set to the side name.
_Avoid_: Brain job
_Source_: `packages/fleet/src/swarm.ts` (`Job.autopilot`)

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

## Unresolved terms

These names appear in code or notes, but no source defines them. Do not rely on a meaning until a source does.

**jobs.json**:
UNRESOLVED. Notes call it an override file for `swarm.json`; only two tools name it.
_Source_: `scripts/cloud-recover.ts`, `tools/practice-hygiene.ts`
