# Runtime performance: where a practice case spends CPU, memory and wall time

Measured on a Linux cloud container (4 vCPU Xeon 2.3 GHz, 15.7 GiB, Bun 1.4.5) at source 4055d18, lockstep bench (seed 7, one engine, `--parallel 1`, warm `.practice/cache` unless stated). Three runs per condition; raw values are listed. Practice evidence only: none of this is a live measurement, and the Windows fleet host is not measured.

## Measurement method

- **Process tree.** A 200 ms `/proc` sampler gives wall, tree CPU and per-process peak RSS; the kernel high-water mark (`process.resourceUsage().maxRSS`) checks the sampler on short peaks.
- **CPU profiles.** `BUN_OPTIONS="--cpu-prof --cpu-prof-dir=<dir>"` profiles every bun process of a bench run (bench parent, engine, worker). A Worker thread (the route worker) is not profiled.
- **Idle in profiles.** A Bun `.cpuprofile` has no idle node: each sample gap, idle included, is charged to the next sampled frame, so raw self time includes waits. Cap each sample at twice the median interval and count the rest as idle before reading self time. Uncapped, `pendingRemoteRouteWork` showed 196 ms of self time that is all waiting.
- **Route phases.** `--set ROUTE_TRACE=1` prints the route worker's phases (`pathfinding-ready`, `path-length-ready`, `world-ready`, `search-ready`) in the case log.
- **Bench side.** A session with `FLEET_SIDE` set to a cloud side refuses the practice accounts (unlisted accounts are `local`); run the bench with `env -u FLEET_SIDE`, as CI does.

## Findings

1. **A bench case is mostly fixed cost.** `quester:quest:cook` (5 ticks): total wall 3.03 / 3.09 / 3.26 s, engine start 1,506 / 1,547 / 1,634 ms, case 714 / 721 / 748 ms, worker boot 447 / 478 / 482 ms. Gap: a warm-engine reuse path exists in the bench (`enginePreload`) and is not measured here.
2. **Peak RSS per process.** Engine 551-605 MiB; bench parent 164-171 MiB; worker 388-403 MiB with its own route worker thread (bench and standalone scripts), 153-175 MiB with the shared route service (`ROUTE_SERVICE=1`, the live swarm path), which itself holds about 206 MB. These agree with `BENCH_ENGINE_GB` and `BENCH_CASE_GB` in `packages/core/src/memory.ts`.
3. **Cold boot is the `.practice/cache` build, not transpiling.** With an empty `.practice/cache` the worker boot is 5,449-5,598 ms and the tree peak 1,564 MiB. With one entry removed each: `locindex-*.bin` +2.9 s, `rsmod-pathfinding.snap` +1.0 s, `bunzip/` +0.9 s, `knowledge/` +0.2 s; jag files and `travel-v8.json` add nothing. Removing Bun's transpiler cache (`~/.bun/install/cache/@t@`) or dropping the OS page cache leaves boot at 476-572 ms. CI restores only the route caches, so a fresh runner builds `locindex`, `bunzip` and `knowledge` once (about 4 s).
4. **Held ticks are the first route search of each process.** `logistics:walk-to` (87 ticks): pathfinding restore 148-186 ms, path-length table 59-71 ms, trip search 552-569 ms. The same trip planned again in one process takes 56-65 ms, and the warm shared service answers in about 300 ms of held time.
5. **NPC reach floods: memoized rock test.** `npcReachMask` (`packages/core/src/danger/exposure.ts`) memoizes the solid-rock test over each threat's square for one flood and runs it before `hasLineOfSight`. Over all 6,541 reach masks and the whole-map `dangerSet` on four levels (`.practice/perf/flood-bench.ts`), the output digest stays `789a309b`; flood 2,267 / 2,310 / 2,399 ms without the memo, 1,169 / 1,240 / 1,431 ms with it; process CPU 3,035-3,166 ms against 1,821-2,096 ms. First trip plan of a fresh process 454 / 554 / 586 ms against 353 / 357 / 362 ms. walk-to: 87 ticks either way, route search 711 / 797 / 819 ms against 552 / 554 / 569 ms, worker peak 397-403 MiB against 358-368 MiB. All 69 segments of the six ironman routes (seeds 7, 8, 9) end with the same ticks and end-save fingerprint with and without it.
6. **Lockstep engine start: no heap-statistics probe.** prom-client `collectDefaultMetrics` calls `v8.getHeapSpaceStatistics()` at setup, which on Bun walks the loaded world heap: 178 ms of engine CPU per start. A `SIM_LOCKSTEP=1` engine skips it ([patches/rs-sdk.md](../patches/rs-sdk.md) item 14). Engine start of the cook case, interleaved: 1,294 / 1,364 / 1,732 ms with the probe, 1,159 / 1,183 / 1,520 ms without; 5 ticks in each run.
7. **Snapshot restore is 145-158 ms per process,** of which the payload read is about 20 ms and SHA-256 about 62 ms. A standalone or bench worker restores it twice: `installDoorPolicy` (`packages/core/src/world/pathfinding.ts`) loads a main-thread pathfinder for the synchronous `sdk.findPath` wrapper, and the route worker loads its own. Swarm workers (route service) load neither.
8. **Per-tick state on the worker main thread.** `collectState` costs about 3.9 ms of CPU a tick in walk-to (reach flood `reach.ts fill`, loc-index page lookups, nearby locs). Engine game work is 3.2-4.8 ms a tick in the measured cases.

## Open leads

| Lead | Evidence | Gap |
|---|---|---|
| Per-tick `collectState` reach fill and loc-index lookups | Finding 8 profile | Vendor code; needs a patch and a matched bench |
| Fresh engine per case (1.2-1.6 s) | Finding 1 | Warm reuse not measured |
| CI cache for `locindex`, `bunzip`, `knowledge` | Finding 3 | About 4 s per runner; not measured on a runner |
| Reach floods under an active danger scope are not kept (`exposure.ts` `npcReachMask`) | Code path | Repeat count on the live route service unknown |
| Double snapshot restore in standalone mode | Finding 7 | Needs the off-thread `sdk.findPath` path outside the route service |

Rejected: dropping the snapshot SHA-256 (about 62 ms per process against a corruption check); a fully pre-filled rock window (1,318-1,573 ms, no better than the lazy memo); sending bench route searches to the shared service (on the fleet host that service belongs to the live swarm, and a worktree's revision differs).

## Reproduce

```bash
bun --preload ./packages/core/src/collision-lazy.ts .practice/perf/flood-bench.ts
env -u FLEET_SIDE bun run bench '^logistics:walk-to$' --parallel 1 --profile --no-keep --set ROUTE_TRACE=1
BUN_OPTIONS="--cpu-prof --cpu-prof-dir=$PWD/.practice/perf/prof" env -u FLEET_SIDE bun run bench '^quester:quest:cook$' --parallel 1 --no-keep
```

The helper scripts (`flood-bench.ts`, `plan-bench.ts`, `restore-bench.ts`, `measure.sh`, `prof.ts`, `subtree.ts`, `mem-preload.ts`) and the raw logs are kept under `.practice/perf/` on the measuring machine; the change and its test are `packages/core/src/danger/exposure.ts` and `packages/core/test/danger-rock-memo.test.ts`.
