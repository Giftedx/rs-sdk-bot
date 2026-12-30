# Bot host: many bots in one process

Evidence: MEASURED practice (local server, 150 ms tick) + CODE-READ. Boards: infra (all).

Source -> local consumer -> reuse -> check: the rollout's heartbeat, lease and launch fingerprint -> side progress export -> compare the fresh heartbeat with its saved lease and the cached disk fingerprint -> fixtures cover matching, drift, stale data and mismatched lease fields. The read-only export in `.practice/live-release-audit/export-check.json` shows the reported and disk releases without publishing the lease nonce or changing the controller.

Source -> local consumer -> reuse -> check: the scheduler's terminal-root and account-provision checks -> side progress export -> report implicit provision edges and the oldest terminal blocker alongside each pending task's status -> fixtures distinguish a failed root from a replaceable refresh and reject malformed account references. The scratch export in `.practice/progress-terminal-blockers/replay.json` identifies 66 terminal-blocked tasks across 28 roots in the captured queue and preserves the live state bytes.

## Demo network address

Source -> local consumer -> adapt -> check: the [upstream demo address](https://github.com/MaxBittker/rs-sdk/blob/3aa493c3d26680df5bae2b475cc1805e3db05ae3/README.md), plus the HTTP 301 from `https://rs-sdk-demo.fly.dev/crc` to `https://rs-sdk.maxbittker.com/crc` -> in-process HTTP/game sockets, world-feed readers, the hosted dashboard's viewer-health route, public markets and hiscore readers -> use the shared `gameDialAddress` policy at network calls to dial `rs-sdk.maxbittker.com` for the exact configured host `rs-sdk-demo.fly.dev` or its HTTPS/WSS URL with an implicit port; retain the configured host and base for admission, ownership, claims, recovery, trades, snapshots and session receipts -> unit checks cover SDK market requests, the bootstrap host, retained receipt identity, admission refusal, practice and custom hosts, public market and hiscore requests, URL paths, queries, fragments and explicit ports, the hosted viewer's build query and unchanged logical server/Hiscores link, and the approved cloud proxy. Explicit feed overrides retain their supplied address.

Same-world evidence: the canonical endpoint reports revision 289; its config, interface, word-filter and loc-index checksum names match the held cache; 20 Overall records match the stored demo snapshot by name, level and exact ticks. An account-free WebSocket opens in 313 ms and receives the public seed reply as 8, 1 and 8 bytes at 557 ms after a two-byte public request. The old host rejects a public upgrade with HTTP 502. Raw public identity evidence is `.practice/agent-autonomy/canonical-public-identity.json`. This proves bootstrap transport and public world identity. Authenticated useful work requires a qualified finite live job.

Fleet authority retries classify the full Git error after URL credentials are removed. The displayed message keeps the first cause and a bounded tail. A long push summary can otherwise hide a transport error from the existing retry path. Ref conflicts still refuse retry; the deadline, retry count and fast-forward claim publication stay enforced. Source -> local consumer -> adapt -> check: `fleetGitWindow`'s existing bounded network retry -> controller leases and account claim admission -> classify before display truncation and retain useful error context -> `fleet-lease.test.ts` covers long HTTP/RPC failures, ref rejection and credential redaction. Raw checks are in `.practice/system-bottlenecks/claim-repair/`. A failed push with only truncated output does not establish its original cause or a competing writer; remote ref ancestry and account lifecycle evidence remain separate checks.

Source -> local consumer -> reuse -> check: `inOpenOrder`, `windowClosures` and `readHeldFleetTradeClaims` -> coordinator account admission -> supply current claim authority when classifying expired nonterminal receipts. A successful account-scoped read can cache absence of an exact published trade nonce under the same checkout and Git authority; trade acquisition uses fresh nonces and only swarm claims support inherited restoration. New nonces, changed authority, failed reads, future windows and unmatched completed movement retain their holds. `coordinator-session.test.ts` checks release, cache scope, bounded rechecks and those retained holds. `.practice/system-bottlenecks/fleet-order-authority-evidence.json` binds five historical false holds to their order and receipt hashes; `.practice/coordinator-order-claims/current-data-replay-current.json` compares deployed and repaired admission on the pending consumers. These read-only results prove admission decisions, not later live output.

## Isolated build workspaces

Claim: a global build fence starves live work, and isolated build workspaces remove the fence. Evidence (`.practice/coordinator/state.json`, about 35 h of fenced operation): builds ran 21.7 h (117 builds: 17 succeeded, 71 failed), live runs 3.2 h (13 succeeded); `coordinator.ts` blocked every run while a build ran and every build while a run ran, and the worker held the build lock through authoring, native proof and review. A capability focus held all development for 11.2 h (shark), 6.6 h (rune) and 5.4 h (agility) through repeated failed builds; 1,491 of 1,603 planner cycles proposed no work.

Design: builds author and prove in `../rs-sdk-bot-build/<capability>` (copied source, junctions for `node_modules`, `vendor`, `.practice`, `.claude`). Only `publishWorkspace` writes the main checkout, under the build lock and a drained fleet. `chooseTask(isolatedBuilds)` lets builds and runs overlap and holds new live starts while `publish-request.json` exists. Three failed builds in a row release a focus.

Source -> local consumer -> reuse -> check: the queue retirement check for terminal prerequisites -> dispatch ranking and practice preference -> count only pending consumers without a terminal prerequisite -> regressions cover a transitive failure and a live consumer's practice slot. The read-only replay in `.practice/dispatch-viable-consumers/replay.json` finds 36 pending-to-pending edges from terminal-blocked tasks. Neither scheduler has a ready task in the captured queue. A counterfactual on that snapshot adds two competing tasks and checks that independent work passes work boosted only by a blocked consumer.

Source -> local consumer -> reuse -> check: atomic queue saves and capability transition history -> manual and model proposal intake -> save the queue and pending acknowledgement in one write, then finish capability publication before dispatch -> scratch filesystem tests inject queue-save, acknowledgement, and partial publication failures. They check restart, exact definition bytes, one application, and an unchanged queue on validation refusal. Model recovery keeps the round's receipt cursor so later receipts can still trigger planning.

Planner cost: the prompt was 449,960 characters (278,000 of full task specs and receipts, 107,000 of the active queue). `briefSpec` clips work orders to 200 and receipts to 240 characters and points to `state.json`, giving 117,590. Idle plans wait 30 min instead of 30 s; a new receipt, failure or request still plans at once.

Checks: router tests (build-workspace 3/3, coordinator 13/13); a real workspace prepares in 661 ms and runs `goldfarm-stable.test.ts` 29/29.

Gaps:
- No coordinator build has run end to end in a workspace. Legacy swarm jobs block a publish until they end.
- Build/live overlap on the main checkout is unproved. `worker-release.ts:63-74` checks a release before login and leaves connected sessions running, but `host.ts:175-179,307-310` reads each entry after its stagger and `guild-observation.ts:174` can import walking later. A host process or elapsed startup reserve does not prove every participant has loaded its remaining code. No immutable source-release helper exists; the pathcache snapshot holds pathfinding data only.
- The shark writer's declared scope overlaps active farming helpers, so the scope check stays.
- Acceptance for overlap: a bounded build whose edits cannot affect any remaining source/data read, or an immutable qualified runtime. It must show useful output under the original release, refusal of new/reconnect starts, working disabled-job stops, and refusal of old-source starts after publication. The build-lock check in `swarm.ts` must move below active-run control first; it skips the disabled-job branch. Global stop is handled earlier.

**Pack verification:** this fork appends booth5116, teller1596 and varp1000. Removing only those extensions reproduces all three canonical CRCs; six other config CRCs already match (`.practice/mm-exit/cache/audit.json`). `PackShared.ts` now checks the exact fork CRCs; verification stays enabled. Strict `tools/pack/Build.ts` advances to a separate interface checksum failure, changing no cached bytes (`cache/build-proof.json`, verified backup `cache/before-pack/`). Full rebuild remains unproved; retain frozen practice startup until the interface difference is explained and the complete build passes. Never replace an unexplained checksum with the observed value.

Source -> local consumer -> reuse -> check: the cached launch fingerprint, worker release guard and controller acknowledgement -> coordinator rollout -> recheck disk source at stop, spawn and admission while the build fence holds, and verify the controller's pin before its first tick -> fixture source changes during stop and acknowledgement, plus a real CLI refusal with a wrong pin and an empty plan. The startup evidence is in `.practice/live-release-audit/startup-refusal.json`.

## Summary

- One bot process costs about 520-650 MB RSS. About 470 MB of that is static data that every bot process loads
  again: the collision JSON, the rsmod pathfinder wasm memory, and the JS that `initPathfinding()` builds. One
  logged-in session adds only about 30-50 MB.
- `packages/core/src/host.ts` runs N bot scripts in one process. The bots share the pathfinder, the collision
  data, the world graph, the webclient config cache and (new) one loc index. Scripts run unchanged.
- 4-bot proof, 3 rounds on practice: 4 bots in one host use 546 MB mean (137 MB per bot) against 2,188 MB (547 MB
  per bot) for 4 separate processes, 4.0x less. Coins/tick 15.07 vs 14.40 and idle 5.5% vs 5.4%; all 24 bot runs
  `RESULT ok`.

## 1. Where the memory goes (one bot, one process)

Measured with `process.memoryUsage()` and `bun:jsc heapStats()` after `Bun.gc(true)` at each stage, one fresh
`goldfarm_knights` account, `RANDOM_EVENTS=0`, practice server. Script: session scratchpad `mem.ts` (not
committed). Output lines (MB):

```
MEM bun start                    rss=79.5  heapSize=0.2   extra=0.0   arrayBuffers=0.0  objects=3040
MEM webclient modules            rss=107.1 dRss=27.6  heapSize=7.0   objects=26958
MEM sdk modules (+collision json) rss=303.3 dRss=196.2 heapSize=107.6 objects=2849037
MEM rsmod wasm module            rss=305.6 dRss=2.3   wasmMem=1.1
MEM pathfinding init             rss=552.6 dRss=247.1 heapSize=311.1 extra=201.2 arrayBuffers=99.6 wasmMem=99.6 restored=true ms=582
MEM core modules                 rss=553.2 dRss=0.6
MEM world graph                  rss=554.7 dRss=1.5
MEM session 1 in game            rss=649.6 dRss=94.9  heapSize=341.8 extra=218.3
MEM session 1 +60 ticks          rss=516.4 dRss=-133.1 heapSize=341.6
MEM after close                  rss=521.0
```

| Part | RSS | What it is | Shared in the host |
|---|---|---|---|
| Bun runtime | 80 MB | empty process | yes (one process) |
| Webclient modules | 28 MB | lite client code, dom shim | yes |
| SDK modules | 196 MB | `sdk/index.ts` imports `sdk/pathfinding.ts` (index.ts:37), which imports the 27.5 MB `collision-data.json` as a module (pathfinding.ts:4): 2.8 M JS objects, about 100 MB of heap, kept for the life of the process | yes |
| Pathfinding init | 247 MB | rsmod wasm memory 99.6 MB (snapshot restore, `pathcache.ts`) plus about 100 MB of JS heap from `initPathfinding()` (`populatedZones` set, door index) | yes |
| World graph | 1.5 MB | `getWorld()` | yes (bot.ts module memo) |
| One session | about 30 MB heap, 17 MB extra | LiteClient state, SDK state, ledger, status, random events, plus a 14 MB loc index read per session (`session.ts:119`) | per bot; the loc index is shared by the host |

The status file writer, ledger and random event watcher are inside the "one session" row; they do not show as a
separate step. RSS peaks near 650 MB at login and settles near 520 MB.

So about 470 MB of each bot process is the same static data. The marginal cost of one more bot in a process that
already has it is the session row only.

## 2. Design

Order of effort:

(a) **Bot host (built).** One bun process, N sessions. The static data is module state, so it is loaded once per
process already: `loadPathfinding()` memoizes (`pathcache.ts`), `connectInProcess` initializes it once
(`inprocess.ts`, `pathfindingReady`), `getWorld()` memoizes (`bot.ts`), `loadCache()` memoizes (`cache.ts:64`).
The upstream lite client is built for this: `swarm.ts` runs N lite clients in one process. The one gap was the loc
index, which `session.ts` loads per session; `LocIndex.ts:9-10` says it is meant to be shared and its data is read
only (overlays live in each client's `SceneLite`). The host memoizes `LocIndex.load` per cache file.

The hard part is that the scripts are top-level programs: they read `process.argv[2]`, print with `console.log`,
and end with `finish()`, which calls `process.exit`. The host keeps them unchanged:

- It imports each script once per bot as `<script>?hostscript=<id>`. Bun evaluates each query as a new module, so
  each bot has its own script state. Every other module (bot.ts, pathfinding, ticks, world) is shared.
- A runtime `Bun.plugin` rewrites that one script file at load: `process.argv`, `process.env`, `process.exit` and
  `console.log/error/warn/info` go to per-bot values, and the import of `packages/core/src/bot` goes to a per-bot
  wrapper that re-exports bot.ts and overrides only `openBot` (per-bot log) and `finish`.
- The hosted `finish` runs `settle()` (RESULT, ledger, events, logout, close) and then returns a promise that never
  resolves, so nothing after `finish()` runs, the same as after a process exit.
- `AsyncLocalStorage` was the first plan. It does not reach module top-level code in Bun 1.3.14, and
  `enterWith()` crashed Bun (segfault). Source rewrite was the working method.

Additive changes outside host.ts (single-bot runs keep the same output and exit codes):

- `bot.ts`: `openBot(name, opts?)` takes an optional `log` for START/LOGOUT. `finish()` is split into `settle()`
  (no exit, returns the final ok) plus the same exit and 30 s backstop as before.
- `status.ts`: `noteStatusLine(name, line)` keeps MILESTONE and RESULT per bot. Without it every hosted bot's
  dashboard phase would show the last line of any bot. Bots with no entry use the old process-wide lines.

Limits:

- Only the script file is rewritten. A helper module's `finish()`, `openBot()` (without a `log`), `console.*` and
  `process.exit()` still reach the hosted bot that runs it: each bot runs in its own execution context, and
  `packages/core/src/bot/host-scope.ts` maps that context to the bot (section 3e). A helper that reads
  `process.argv[2]` or `process.env` sees the host values.
- `process.env` per bot is a copy taken at start: the host's env plus that bot's `--env <bot> KEY=value` values
  (swarm.json `envByAccount`).
- One bot's uncaught error is logged as `[host] ...` and does not stop the others. If a script throws at top level,
  the host logs out that bot's sessions (a crashed single process drops them without logout).
- Vendor log lines (`Pathfinding initialized`, `[lite] ... session ended`) are not prefixed with the bot name.
- `WordFilter.enabled` is process-wide (`session.ts` comment); we do not set it.

Usage:

```
bun packages/core/src/host.ts packages/workers/src/gather/thieving.ts botA botB botC botD [--stagger-ms N] [--mem-every-s N]
    [--arg value]... [--env botA KNIGHT_SPOT=2670,3306]...
bun packages/core/src/host.ts scripts/chain.ts botA botB --arg "scripts/generated/thieving60.ts TARGET=55 CAP=3000" --arg packages/workers/src/gather/thieving.ts
```

With `scripts/chain.ts` as the script, each `--arg` is a chain step and every bot runs the steps in order inside the
host (one instance per step, each logs in and out; `ROUNDS` in the bot's env repeats the list; a stop file ends the
chain between steps). The bot's last line is the chain's `RESULT ok|fail chain rounds=N ok=K failed=F`, as
`scripts/chain.ts` prints it, so `supervise-host.ts` reads the same end. A died step does not stop the chain, the
same as under chain.ts (gap: the death is not propagated to the supervisor's `died` end in either form).

Output: `[bot] line` on stdout, and the bare lines in `.practice/logs/host-<bot>.log`. `HOST done ok=k/N ...
peakRssMB=...` at the end; exit 0 when every script finished ok.

## 3. 4-bot proof

Setup: `packages/workers/src/gather/thieving.ts`, preset `goldfarm_knights`, `TICKS=600`, `RANDOM_EVENTS=0`, 4 fresh accounts per run,
local practice server. Each round ran a host run (one `bun packages/core/src/host.ts` process, 4 bots) and then a
separate run (4 `bun packages/workers/src/gather/thieving.ts <bot>` processes). 3 rounds. Memory is the Windows working set of every
child process, summed, sampled every 5 s (`Get-Process`); "mean" and "peak" use only samples with every process
alive. Runner: scratchpad `cmp.ts` / `series.sh` (not committed). Launches waited for `.practice/monitor.json`
practiceBots + 4 <= 6 and freeGB >= 5.

Memory (MB, 4 bots):

| Run | Host mean | Host peak | Separate mean | Separate peak (per process) |
|---|---|---|---|---|
| 1 | 560 | 676 | 2,263 | 2,347 (575, 595, 576, 600) |
| 2 | 582 | 826 | 2,136 | 2,241 (578, 595, 527, 559) |
| 3 | 497 | 723 | 2,165 | 2,266 (546, 544, 596, 596) |
| Mean | **546 (137 per bot)** | 742 | **2,188 (547 per bot)** | 2,285 |

The host uses 4.0x less memory for 4 bots. The host's own `HOST done` lines report peak RSS 879, 758, 762 MB
(Bun's RSS, sampled every 1 s, so it sees the login spike the 5 s working-set sample misses).

Behaviour (each bot's `RESULT` and `LEDGER` line; coins/tick and ledger idle %):

| Run | Host bots: coins/tick | Host idle % | Separate: coins/tick | Separate idle % |
|---|---|---|---|---|
| 1 | 14.67, 14.25, 14.31, 15.14 | 8.4, 5.6, 8.9, 4.1 | 15.17, 14.39, 13.56, 16.00 | 3.5, 8.9, 6.6, 3.6 |
| 2 | 10.42, 14.31, 12.73, 12.91 | 10.1, 5.3, 4.3, 7.1 | 14.75, 12.92, 13.56, 13.73 | 6.3, 7.4, 3.3, 5.1 |
| 3 | 17.17, 17.67, 17.67, 19.55 | 3.3, 3.3, 3.0, 2.5 | 15.06, 13.37, 15.22, 15.06 | 5.6, 5.8, 5.6, 3.5 |
| Mean | 15.07 | 5.5 | 14.40 | 5.4 |

All 24 bot runs printed `RESULT ok`, ran 600-612 ticks, and logged out (`LOGOUT logged-out`); every host run
printed `HOST done ok=4/4`; every process exited 0. No `WARN`, no `[host] unhandled` line. Example host line
(run 1): `[h1x6n223] RESULT ok ticks=600 picks=180 ... coinsPerTick=14.67 ...` and
`[h1x6n223] LEDGER ticks=605 xp=177 move=159 anim=142 dialog=0 stun=76 idle=51 idlePct=8.4 ...`.

Reading: per-tick behaviour is the same within run-to-run spread (4 bots share the same knights, so the spread is
large: host run 2 had one bot at 10.42). The host does not slow ticks: every bot saw 600 ticks in 96-102 s in both
modes. 4 bots at 600 ticks is a short proof; longer runs, banking trips and more bots per host are not measured.

## 3b. Long proof: 4 bots, 9,000 ticks, food and bank trips

Setup: `packages/workers/src/gather/thieving.ts` at ab072c3 (no-food HP-7 guard), preset `goldfarm_nofood` (300 coins, no food:
forces stall, shop and bank trips), `TICKS=9000`, random event watcher on, 4 fresh accounts, one host,
`--stagger-ms 2000`. The host's working set, private bytes and CPU seconds were sampled every 30 s
(`Get-Process`; scratchpad `long.ts`). Launched at practiceBots=0, freeGB=11.6.

Memory over 1,358 s (45 samples):

| Window | Working set mean | Private bytes mean |
|---|---|---|
| t <= 400 s | 574 MB | 883 MB |
| t >= 1,000 s | 594 MB | 894 MB |
| t >= 120 s, all | 584 MB (min 561, max 641) | |

Growth: about 20 MB working set and 11 MB private in about 15 minutes, inside the sample-to-sample spread
(561-641 MB). No leak trend seen at this length. `HOST done ... peakRssMB=866`.

CPU: 192.6 CPU-seconds in 1,338 s = 14.4% of one core for 4 bots (about 3.6% per bot).

Per bot (`RESULT` and `LEDGER` lines):

| Bot | Ticks | Coins/tick | Idle % | Bank trips | Shop trips | Stall trips | Died | Logout |
|---|---|---|---|---|---|---|---|---|
| lgxx2y01 | 9,000 | 13.28 | 8.9 | 5 | 5 | 2 | false | logged-out |
| lgxx6o12 | 9,001 | 12.46 | 12.1 | 5 | 4 | 3 | false | logged-out |
| lgxxaa23 | 9,009 | 12.47 | 12.3 | 5 | 3 | 5 | false | logged-out |
| lgxxdy34 | 9,006 | 13.41 | 11.2 | 5 | 7 | 3 | false | logged-out |

`HOST done ok=4/4 seconds=1358`, exit 0. `EVENTS {}` for every bot (the practice server sends no events).
The host printed no `[host] unhandled` or `uncaught` line. The SDK printed 45 unprefixed
`[walkTo] PATHFINDING FAILED: destination tile is blocked` lines near the stall (2669,3311); these are not
host errors, and the longest idle streaks (53-90 ticks) are at the same tiles (2669,3310). Food took 8.6-17.3% of
ticks (`foodTicksPct`). These are no-food numbers; the knights preset gave 14-15 coins/tick over 600 ticks.

## 3c. Swarm host jobs

`scripts/swarm.ts` accepts `{"accounts": [...], "script": ..., "host": true, ...}`. It runs
`packages/practice/src/supervise-host.ts <script> 20 <accounts...>`, which runs the host and applies the
supervise.ts rules per account: RESULT ok is done; a stop file or `no food` is stopped; `died` is final; any other
end restarts the host with only the failed accounts (10 s pause, at most 20 failed runs). Each account's end is
printed as `SUPERVISE-HOST account <name> <reason> after <n> runs` as it happens, and the swarm records it per
account. Before a start the swarm leaves out each account whose status file is fresh and not its own
("external"), and each account that died (also with `repeat`). A host counts as its N bots for `maxBots`.
`swarm-state.json` keeps one row per account (with `host: "host:a+b+..."`), so the dashboard,
which keys rows by account, still works. Single-account jobs keep the old path.

Proof on practice (MEASURED practice, 1 run): 2 accounts under `supervise-host.ts`, `goldfarm_knights`,
`TICKS=600`; a stop file for the second account at about 45 s:

```
[svxn2012] RESULT fail stop file ticks=179 ...
[svxmy201] RESULT ok ticks=600 ...
SUPERVISE-HOST account svxmy201 done after 1 runs
SUPERVISE-HOST account svxn2012 stopped after 1 runs
SUPERVISE-HOST end after 1 runs {"svxmy201":"done","svxn2012":"stopped"}
```

Both logged out (`LOGOUT logged-out`). The other bot kept running to 600 ticks. The restart and death paths are
covered by unit tests only (`packages/practice/test/supervise-host.test.ts`, `scripts/swarm.test.ts`).
`scripts/swarm.ts` itself needs `DEMO_OK=1`, so its loop was not run here.

## 3d. Per-bot env: 4 goldfarm bots with distinct KNIGHT_SPOT values in one host

Claim: `--env <bot> KEY=value` reaches each hosted bot and only that bot, at the same memory and output as the
shared-env host. Conditions: `packages/workers/src/gather/thieving.ts`, preset `goldfarm_knights`, `TICKS=600`, `RANDOM_EVENTS=0`, 4
fresh accounts per run, one host with `--stagger-ms 2000` and `--env` spots 2670,3306 / 2653,3302 / 2582,3297 /
2652,3318 (the live farmers' spots), local practice stack (150 ms tick), 17 live bots running on the same PC. 3
runs. Memory is the host process's Windows working set sampled every 5 s with `tasklist`; "steady mean" uses the
samples between the fourth `START` and the first `RESULT` (17 samples per run); "host peak RSS" is Bun's own
1 s sample in `HOST done`. Evidence path: `.practice/host-proof/run{1,2,3}.{log,json}`, runner
`.practice/host-proof/run.ts` (not committed).

| Run | Working set steady mean | Working set peak | Host peak RSS | Coins/tick per bot | Idle % per bot |
|---|---|---|---|---|---|
| 1 | 349 MB | 386 MB | 441 MB | 15.56, 18.00, 18.50, 15.06 | 3.6, 3.3, 2.6, 4.3 |
| 2 | 388 MB | 418 MB | 700 MB | 18.14, 18.89, 15.39, 13.25 | 3.0, 3.1, 4.0, 10.4 |
| 3 | 381 MB | 405 MB | 704 MB | 15.83, 16.17, 13.23, 14.83 | 4.1, 4.0, 8.3, 3.8 |
| Mean | **373 MB (93 per bot)** | 403 MB | 615 MB | 16.07 | 4.5 |

Every bot printed its own `KNIGHT_SPOT x,z` line (the value given to its name, 12 of 12). All 12 bot runs printed
`RESULT ok` (600-601 ticks) and `LOGOUT logged-out`; every host printed `HOST done ok=4/4` in 97-98 s and exited 0;
no `[host]`, `WARN` or `ERROR` line. Coins/tick (16.07) and idle (4.5 %) sit inside the section 3 spread (15.07 and
5.5 %). The working set is lower than section 3's 546 MB mean; the two measures differ (`tasklist` here,
`Get-Process` there) and the fleet load differs, so this is not a speed comparison.

Gaps: the chain mode (section 2 usage) has unit proof only (`packages/core/test/host.test.ts`: steps in order, 2
rounds, stop file); no practice chain run. 600 ticks is a short proof; section 3b has the long run.

## 3e. aio-skiller in a swarm host job

Claim: a `supervise-host.ts` job of 2 `scripts/aio-skiller.ts woodcutting yews` bots ends each account and holds
about 300 MB private per bot, against about 550 MB per bot for 2 `supervise.ts` jobs. Conditions: preset
`gather_yews` (Seers' yews, Woodcutting 99), `CAP=900`, `RANDOM_EVENTS=0`, lean bun env (section 5), fresh bots per
round, local practice stack (about 155 ms tick), 4 live bots on the same PC. Rounds 3-5; round 4 ran host first,
round 5 separate first. Memory is the private bytes of every bun process in the job's tree (supervisors included),
sampled every 30 s; "steady" drops the first sample. Evidence path: `.practice/host-live-pilot/r{3,4,5}-{host,sep}/`
(logs, `mem.csv`), runner `run.ps1`, `sample-tree.ps1`, `series.sh` (not committed).

Before the host-scope fix, `aio-skiller.ts` was not host-safe. Its workers call `finish()` from helper modules. A
2-bot host printed `RESULT fail ...` without a `[bot]` prefix, then `WARN finish inside a bot host without a runner
hook; this bot stops, the host keeps running` for both bots, and the host never printed `HOST done`
(`.practice/host-live-pilot/r1b-host/host.log`). Most live jobs run `aio-skiller.ts` steps, so a host job of them
would hold its slots with no bot. The section 3-3d proofs used `goldfarm.ts`, which calls `finish()` in the script
file.

| Round | Host tree steady mean (peak) | Separate tree steady mean (peak) |
|---|---|---|
| 3 | 576 MB (593) | one tree sampled (sampler fault), 76 + 572-598 MB for one bot |
| 4 | 632 MB (759) | 1,149 MB (1,381) |
| 5 | 588 MB (601) | 1,058 MB (1,357) |
| Mean | **599 MB (300 per bot)** | **1,104 MB (552 per bot)** |

A host tree is one supervisor (74-76 MB) and one host (500-685 MB). A separate tree is a supervisor (76 MB) and a
worker (366-628 MB) per bot. All 12 bot runs printed `RESULT ok` (901-939 ticks); every host printed
`HOST done ok=2/2` and `SUPERVISE-HOST end after 1 runs` with both accounts `done`.

| Mode | Logs per 1k ticks (6 bot runs) | Idle % (6 bot runs) |
|---|---|---|
| Host | 25.25, 31.95, 33.15, 33.51, 29.97, 31.83 (mean 30.94) | 56.6, 53.2, 56.7, 55.2, 47.5, 46.7 (mean 52.6) |
| Separate | 32.12, 54.47, 40.22, 35.32, 34.33, 35.44 (mean 38.65) | 42.3, 37.6, 48.0, 46.4, 49.4, 48.6 (mean 45.4) |

The idle difference is not a host stall: the longest idle streaks are `after:interactLoc` waits at the same yew in
both modes (host 88-153 ticks, separate 11-155 ticks), and both bots of one tree wait together in both modes
(round 5 separate: `60@t727` for each bot). Gap: two bots share one yew, so which run's tree falls first decides most
of the spread; 3 rounds do not separate a host cost from that luck. The worker waits up to 155 ticks for one yew
instead of moving to the next.

## 4. What (b), a slimmer client, would take

The lite client is already browserless. Upstream measured 13.8 MB marginal per bot with 8 bots in one process
(`vendor/rs-sdk/server/webclient/src/lite/README.md`, CODE-READ of their note, not our measurement). Our per-bot
cost is the SDK's pathfinding data, not the client. rs-sdk-fleet's 0.73 MB per bot (WEB, rev 274, no license, so
ideas only) is the same idea taken further: no SDK state per bot.

Steps, cheapest first, for a single-bot process (the host already pays these once):

1. Drop the collision JSON after a snapshot restore (about 100-200 MB per process). The snapshot holds every tile
   flag; save the door list and the zone list in it too, and import the JSON only on a cold build. Needs a change
   in `vendor/rs-sdk/sdk/pathfinding.ts` (static import at line 4), so it is an upstream patch or a fork.
2. Bots that do not walk (banker, trader) skip pathfinding: needs `sdk/index.ts:37` to import pathfinding lazily.
   Same vendor change.
3. Pathfinding as one shared service (one process answers path queries for all bots over a local socket). Only
   worth it if bots must stay in separate processes; the host makes this unnecessary.

Recommendation: use the host. 4 bots in one host cost about one bot process plus the sessions.

## 5. Process count and engine threads (one bot per process)

A live swarm bot is `supervise.ts`, then (for a chain job) `chain.ts`, then the worker. Live private bytes on one
pass: supervisors 77-105 MB, `chain.ts` 95 MB, workers 313-515 MB.

**Engine threads.** On Windows each JSC helper thread commits its stack. A 16-core PC gets 8 parallel GC markers
and, at the first wasm module (the rsmod route finder), 15 wasm compiler threads. `packages/core/src/lean-bun-env.ts`
sets one of each for every process that the swarm and the watchdog start; their children inherit it. Measured with
`scripts/measure/solo-route-memory.ts`, 3 runs each, same plan times:

| Process | Default | Lean env |
|---|---|---|
| idle bun (threads) | 87 MB (11) | 68 MB (3) |
| worker after `getWorld` | 192-199 MB | 109 MB |
| worker after route plans | 327-331 MB | 256-257 MB |

**Chain in the supervisor.** `supervise.ts` runs the steps of a `scripts/chain.ts` job itself (`runChainHere`): the
same steps, ROUNDS, stop file, drain check and output lines, one child process per step. A chain job tree with one
idle step, 3 runs: 3 processes and 284-285 MB (supervise 97, chain 99, step 88-89) against 2 processes and 154 MB
(supervise 82, step 72), with the same `RESULT ok chain rounds=1 ok=1 failed=0`.

Gap: the supervisor stays its own process, because the swarm starts it detached and adopts it again after a swarm
restart. No live run has the lean env yet; GC pause times under a full session heap are not measured.

## 6. Eight bots in one host

`scripts/measure/host-size.ts` ran one host of 4 bots and one of 8 bots, three rounds in turn, on a clean hosted Linux
runner beside a practice server with the live tick of 400 ms. Each bot picked the pockets of the Ardougne knights
(`aio-skiller gather thieving knights`, preset `goldfarm_knights`, 220 ticks). The lag is how late a 10 ms timer of the
host fires after the first 20 s: that is how late the host can read a game tick.

| Round | Bots | Private MB mean (peak) | CPU % of one core | Lag ms p95, p99, max | Coins per tick for each bot |
|---|---|---|---|---|---|
| 1 | 4 | 117 (131) | 3.2 | 0.2, 1.0, 8.5 | 21.1 |
| 2 | 4 | 122 (137) | 3.1 | 0.2, 0.9, 8.5 | 20.5 |
| 3 | 4 | 121 (145) | 3.3 | 0.2, 1.0, 8.7 | 20.1 |
| 1 | 8 | 139 (167) | 4.6 | 0.2, 1.1, 8.5 | 20.9 |
| 2 | 8 | 145 (166) | 4.7 | 0.2, 1.3, 9.8 | 19.6 |
| 3 | 8 | 143 (167) | 4.8 | 0.2, 1.2, 9.9 | 21.7 |

Four more bots cost 22 MB and 1.5% of one core, and the lag stays under 10 ms of a 400 ms tick. All 36 bots ended with
`RESULT ok`. Gap: Linux and not the Windows PC (its numbers are higher, section 3), one light worker, 88 s of play, no
long walks. A route search blocks every bot of its host, and one blocked loop then costs 8 bots their ticks and not 4.
`POOL_MAX_BOTS` (`packages/fleet/src/swarm.ts`) stays 4. The owner decides.

## 7. A supervisor that dies in play

The same script kills the supervisor (`supervise.ts`) of a run in play and then the worker.

| Case | Result | Evidence |
|---|---|---|
| Windows, supervisor killed | the worker stops at once, with no exit handler and no logout | local probe of `runWorker` with a small child: no line in 9 s, also with no pipe; a child with `detached: true` goes on |
| Linux, supervisor killed | the worker plays on with no supervisor: tick 38 at the kill, tick 66 after 12 s | hosted practice run, one sample |
| Worker killed in play, then the next run of the account | logged in and done with 21 ticks of play 10 s after the kill | hosted practice run, one sample |

So on the PC a dead supervisor ends its live run without a logout. `packages/fleet/src/worker-stop.ts` states this rule,
and the swarm finds the dead run by its process ID (`adoptedRunAlive`). The release gate then holds new live starts for
`LOST_SESSION_DROP_MS` (200 s). It is rare: the newest 242 stored live login attempts hold no session that ended without
a logout record. A detached worker would play on unseen while the swarm starts a second run, so the spawn stays as it is.

Gap: no live supervisor was killed. The practice login does not prove that the live server takes a new login at once.

## Open

- More than 8 bots per host not measured, and 8 bots not measured on the Windows PC or with long walks.
- Swarm host jobs exist (section 3c) with per-account env and chain steps (section 3d); the live farmers are not
  moved yet (owner switch: the proposed `swarm.json` host jobs are in the PR that added section 3d).
- Live runs not done (practice only).
- The brain cannot use a host. It makes one job per account (`packages/fleet/src/swarm.ts`, `brainJobFor`), each
  with its own chain, and `host.ts` takes one script and one argument list for every bot (`parseHostArgs`). A hand
  host job in `swarm.json` takes its accounts out of brain dispatch (`handAccountSet`). Every standing live job is
  a brain job, so a live host needs either a hand job (the owner moves the accounts) or per-bot steps in `host.ts`
  plus brain grouping of same-step accounts.


## Tick waste attribution

A tick ledger can use a nearby result only within its supervisor job. A ledger with no result before the next job marker stays unknown and does not affect another family's Autopilot waste rate.

Source -> local consumer -> reuse -> check: swarm job markers and worker ledger lines -> the existing tick-waste report and Autopilot scoring -> stop attribution at a marker and normalize only ledger or result candidates -> a boundary regression and three matched scans of the same local log set. The scans compare 54 files totaling 103,319,274 bytes on Bun 1.3.14 with identical legacy results. Raw elapsed times are in `.practice/tick-waste-job-boundary/timing.json`. This measures report time. It does not measure game ticks saved.

## Repeated route search

`world.ts` and `leg-cache.ts` -> bot and route-worker planning -> numeric lower-bound storage, per-query tile keys, explicit generator cleanup and complete opened-danger cache scopes -> 20 exact golden route regressions and three matched warm-cache measurements. Walk-cache loading retains a null-prototype object without an entries array and duplicate Map.

On Linux/Bun 1.3.14 with four CPU cores, RSS after the two long benchmark routes is 1,301/1,297/1,301 MiB for master and 662/664/671 MiB for the optimized source (48.8% lower on average). Combined route times are 8,010/7,331/7,417 ms and 1,970/2,158/2,157 ms (72.4% lower). Both versions receive a warm-up and alternate on the same machine/cache. The worker-inclusive stage is 1,233/1,233/1,242 MiB and 889/884/898 MiB, about 28% lower; it is distinct from the after-two-routes acceptance point. `route-memory.json` retains raw output and source hashes.

A first route still needs native path searches. A fresh-cache golden run passes all 20 exact routes (22 tests including cache contracts, 138.63 s). The danger cache key includes every opened tile, including a final destination that may lie inside another cached leg. Different masks use distinct keys; cached endpoint walks can be reused when the complete policy matches. The fixture preserves exact costs and leg sequences, including equal-cost choices.

## Repeated controller work

Source -> consumer -> decision -> check: `delivery-cli.ts` import discovery and SHA-256 hashing -> delivery qualification and `coordinator-live.ts` controller identity -> reuse each source buffer within one call; reject a cache across calls -> exact digest, single-read, same-size edit and missing-import regressions. Each call reads current source and resolves imports again. The hash order and byte format stay the same.

On Windows with Bun 1.3.14, three matched warm-cache batches of ten controller hashes take 1,046.6922 / 851.7524 / 813.7771 ms with separate reads and 739.5350 / 731.8383 / 598.1209 ms with shared reads. The closure has 90 files totaling 28,778,617 bytes. The owned-bank-observation delivery closure has 269 files totaling 33,451,145 bytes; its ten-hash batches take 2,035.7578 / 2,024.8443 / 1,933.2808 ms and 1,689.7260 / 1,691.0489 / 1,659.2583 ms. Both conditions use identical source bytes in one process and alternate order. `.practice/shared-work-cost/source-timing.json` retains the raw times and source hashes. These measure hashing work, not game progress or a complete coordinator pass.

Source -> consumer -> decision -> check: dashboard `OBJS` and its examine/icon builders -> state collection -> reuse tables for the immutable catalogue's process lifetime, with a fresh visible-item projection per state -> exact sibling-item identity and account-order regressions. Three matched batches of 300 table operations take 605.4404 / 628.0035 / 712.8223 ms with repeated construction and 8.3302 / 8.1925 / 8.0524 ms with prebuilt tables. The pinned catalogue has 2,659 named items and the projection has 131 visible identities. `.practice/shared-work-cost/dashboard-timing.json` retains the conditions and exact-output check. These measure table work, not a complete dashboard refresh.

## Silences of the live game line

**Claim:** a live line that is silent for more than 5.2 s does not come back. A script can stop its wait at 12 s with no false alarm in our records.

**Conditions:** 811,990 ticks in 625 live sessions, nearly all of Iron Man accounts. The server clock is exact: 400.0 ms a tick, with at most 0.7 s of error in a whole session.

| Silence of at least | Events | Came back | False alarms for each million ticks at this limit |
|---|---:|---:|---:|
| 2 s | 13 | 10 | 12.3 |
| 4 s | 5 | 2 | 2.5 |
| 6 s | 3 | 0 | 0 (at most 3.7 at 95%) |
| 10 s | 3 | 0 | 0 |
| 15 s | 3 | 0 | 0 |
| 45 s | 0 | 0 | 0 |

- The late ticks come at once after the silence. The events at 5.2 s, at 3.6 s and one at 3.2 s match a block of our own event loop (`.practice/live/loop-lag.jsonl`), so they are no fault of the line.
- Two of the three lost lines are a restart of the server: 26.4 and 27.3 s of silence, then a logout of every player. An earlier login does not help there. The third (19.8 s, `disconnected`) is a silent line.
- The public server had one tick of 8.2 s in a wave of takeovers (`vendor/rs-sdk/docs/server-performance-2026-10-11.json`). One longer pause would end the step of every bot at once, so the limit is 12 s and not 6 or 9 s.
- A limit of 12 s in place of 15 s saves about 7 ticks for each silent line, and one occurred in 811,990 ticks.
- A blocked event loop reads no tick. Live workers had blocks of up to 16.3 s, so the limit counts only the time in which the loop ran (`quietClock` in `packages/core/src/tick-stream.ts`).

**Evidence:** `bun tools/measure/tick-gaps.ts`.

**Gap:** a wait of the script ended each session after 15 s, so a line that comes back later than that is seldom seen. A silence that ends with state changes in each late tick is not counted. No record exists for the days when the VPN changed.
