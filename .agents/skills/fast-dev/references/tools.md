# Fast dev tool reference

Verified tools, flags, test primitives, and cache rules for `rs-sdk-bot`. Run `bun tools/fast-dev-skill.test.ts` or check `--help` when editing commands.

## Discovery and coordination

| Tool | Command / Flags | Purpose |
|---|---|---|
| `tools/now.ts` | `bun tools/now.ts [--all]` | Compact live state, free RAM, active heavy jobs, open PRs, and main checkout status. |
| `tools/brief.ts` | `bun tools/brief.ts "<owner words>"` | Matching capability registry entries, modules, unserved places, and cheapest check. |
| `tools/script-index.ts` | `bun tools/script-index.ts [word ...] [--json]` | Index of scripts under `scripts/`, `tools/`, and `packages/`. |
| `scripts/aio.ts` | `bun scripts/aio.ts --list [word ...]` | Instant AIO route and quest catalog search (0 engines). |
| `scripts/measure/aio-practice-bench.ts` | `bun run bench --list [word ...]` / `--coverage` | List bench cases or coverage gaps with zero engines. |
| `tools/branch-overlap.ts` | `bun tools/branch-overlap.ts [--row <plan-row>] [--ref <branch>]` | Open PRs that conflict with or touch the same files/row. |
| `tools/worktree-setup.ts` | `bun tools/worktree-setup.ts [--bench] [--reset-vendor] [--check]` | Idempotent worktree SDK pin and dependency setup. |

## Offline game-truth and audit tools (0 engines)

| Tool | Command / Flags | Purpose |
|---|---|---|
| `tools/game-data.ts` | `bun tools/game-data.ts npc\|obj\|loc\|varp\|script <query>` | Authoritative Rev 289 configs and `.rs2` trigger lines (`p_delay`, queues, modals, `inv_*`). |
| `tools/gear.ts` | `bun tools/gear.ts find\|show\|best\|compare\|kit ...` | Exact wearable stats, requirements, and sources from `knowledge/gear.json`. |
| `tools/item-sources.ts` | `bun tools/item-sources.ts [--market <file>] [--owned] [--practice <dir>] [--out <file>]` | Item sources enriched with owned stock and market quotes. |
| `tools/plan-cost.ts` | `bun tools/plan-cost.ts [--orders <start> <end> <stops...>] [--hp <n>] [--combat <n>] [--coins <n>] [--avoid-harm]` | World planner walk cost and optimal stop ordering. |
| `tools/pk-sim.ts` | `bun tools/pk-sim.ts` | Offline PvP fight simulator (thousands of fights/sec). |
| `tools/restart-check.ts` | `bun tools/restart-check.ts [--base <checkout>]` | Offline quest restart gap and refused-entry check. |
| `tools/map-diff.ts` | `bun tools/map-diff.ts <old> <new> [--json]` | Git-only map object diffs affecting repo code. |
| `tools/route-audit.ts` | `bun tools/route-audit.ts [--list] [--limit=N] [--offset=N] [--output=<dir>]` | Offline navigation reachability audit. |
| `tools/route-impact.ts` | `bun tools/route-impact.ts [--base <ref>] [--head <ref>] [--modules-run <ids> \| --no-runtime] [--json] [--compare <base> <head> --route <name> [--allow-outcome]]` | Exact route segments and bench cases affected by a diff; run comparison. |
| `tools/ironman-stage-audit.ts` | `bun tools/ironman-stage-audit.ts [<account>] [--root <checkout>] [--from <n>] [--no-write]` | Offline `source`, `pickup`, `kit`, `ticks`, `bench`, and `deadxp` audit. |
| `tools/ironman-stage-review.ts` | `bun tools/ironman-stage-review.ts --shared` or `<row> [--packets <dir>] [--measure] [--trace <dir>]` | Streaming tick-by-tick waste breakdown and `READY_CHECK` output. |
| `tools/fail-loops.ts` | `bun tools/fail-loops.ts [hours] [--fixes \| --close <run-id\|account>]` | Live fast-fail loops, unguarded faults, and near-failure rows. |
| `tools/tick-waste.ts` | `bun tools/tick-waste.ts [min-ticks] [--latest] [--since-hours <n>] [--by-account]` | Live tick waste ranked by script family. |
| `tools/route-service-report.ts` | `bun tools/route-service-report.ts [--log <file>] [--since <ISO>]` | Route-service restarts and plan-cache hit share. |
| `tools/route-prewarm.ts` | `bun tools/route-prewarm.ts [--ironman] [--logs <dir>] [--hours <n>] [--min-ms <n>] [--budget-ms <n>] [--dry] [--force]` | Prewarm slow walks into the shared leg store. |
| `tools/race.ts` | `bun tools/race.ts [<account>] [--lost] [--json]` | Live Ironman runs as speedrun splits. |
| `packages/planner/src/ironman-cli.ts` | `bun packages/planner/src/ironman-cli.ts --mode=realistic\|floor --order --levers` | Ironman board-tick score and top levers. |
| `packages/planner/src/haggis-cli.ts` | `bun packages/planner/src/haggis-cli.ts --order --supplies --evidence --levers` | Haggis planner route and lever breakdown. |
| `packages/planner/src/cairn-cli.ts` | `bun packages/planner/src/cairn-cli.ts` | Rival route comparison. |

## Sub-second local test, typecheck, and gate tools

| Tool | Command / Flags | Purpose |
|---|---|---|
| `tools/test-shards.ts` | `bun tools/test-shards.ts [--shards <n>] [--changed <git-ref> [--list]] [--part i/n] <folder>...` | Affected-test discovery (`--list`) and sharded test runner. |
| `tools/typecheck-narrow.ts` | `bun tools/typecheck-narrow.ts [--no-cache] [file ...]` | Cached native TS 7 check on changed files and transitive reverse importers (exit `3` = `< 6 GiB` free RAM). |
| `tools/fast-tsc.mjs` | `node tools/fast-tsc.mjs [-p <tsconfig>] [--pretty true\|false] [--buildinfo <file>]` | Native TypeScript 7 runner with collision-data declaration stub (used by `typecheck-narrow.ts` and CI). |
| `tools/check-pin.ts` | `bun run check-pin` | Verify `vendor/rs-sdk` matches `rs-sdk.pin` with zero edits. |
| `tools/check-no-diary.ts` | `bun tools/check-no-diary.ts [--list]` | Enforce timeless present-tense prose and date-free TS comments. |
| `tools/check-doc-links.ts` | `bun tools/check-doc-links.ts [--list]` | Verify Markdown links, heading anchors, backticked repo paths, and glossary sources. |
| `tools/check-architecture.ts` | `bun tools/check-architecture.ts` | Enforce guard, window, banking, orphan, parallel-copy, and duplicate-body invariants. |
| `tools/check-reuse.ts` | `bun tools/check-reuse.ts [--base <ref>] [--body-file <path>]` | Verify new modules join `tools/capability-registry.ts` or carry PR `reuse:`/`new:` lines. |
| `tools/check-rev289-parity.ts` | `bun tools/check-rev289-parity.ts [--strict]` | Strict RS2 Rev 289 parity audit. |
| `tools/check-rev289-names.ts` | `bun tools/check-rev289-names.ts [--all]` | Check item, NPC, object, and quest name literals against Rev 289 content. |
| `tools/capabilities.ts` | `bun tools/capabilities.ts [--write \| --check]` | Verify or regenerate capability registry Markdown tables. |
| `tools/feedback-budget.ts` | `bun tools/feedback-budget.ts --declare-check [--base <ref>]` / `--audit-run <id>` / `--ratchet <files...> --write` | Enforce ratchet-only CI check and loop latency caps. |
| `tools/test-budget.ts` | `bun tools/test-budget.ts <junit-dir> [--os linux\|windows]` / `--write <dirs...>` | Enforce and ratchet per-file test caps (`tools/test-budget.json`). |
| `tools/test-times.ts` | `bun tools/test-times.ts [--run <id>] [--write]` | Refresh shard balancing weights (`tools/test-shards.times.json`). |
| `tools/ci-changes.ts` | `bun tools/ci-changes.ts [--files f1,f2,...] [--stdin]` | Doc-only PR classification used by `.github/workflows/ci.yml`. |
| `tools/ci-gate.ts` | `bun tools/ci-gate.ts [--post] [--force] [--full] [--part i/n] [--checks \| --no-checks] [--skip <text>]` | Local mirror of CI workflow checks (leave `--full` to CI). |

## Millisecond test primitives and preloads

| File | Role |
|---|---|
| `packages/core/test/fake.ts` | Scripted tick-by-tick `fakeSession` and `at` state helpers (zero engine, zero disk). |
| `packages/core/test/fakegame.ts` | In-memory 1 ms tick `fakeGame` with walk, door, climb, eat, and dialog hooks. |
| `packages/core/src/replay.ts` | Zero-engine tick-record replay: `bun packages/core/src/replay.ts <record.ticks.ndjson.gz> [--entry <script>] [--allow <types>] [--json]`. |
| `bunfig.toml` | Preloads `packages/core/src/collision-lazy.ts` and `packages/core/src/bunzip-cache.ts` for every Bun run and test. |
| `packages/core/src/collision-lazy.ts` | Defers the 27 MB `collision-data.json` parse and `rsmod_bg.wasm` compile until first access. |
| `packages/core/src/bunzip-cache.ts` | Caches unpacked webclient bzip2 archives under `.practice/cache/bunzip`. |
| `packages/core/src/pathcache.ts` | `loadPathfinding()` restores the prebuilt wasm snapshot instead of ~14 s cold `initPathfinding()`. |

## Practice, hosted, and trace inspection tools

| Tool | Command / Flags | Purpose |
|---|---|---|
| `scripts/measure/aio-practice-bench.ts` | `bun run bench '<pattern>' [--parallel <n>] [--seed <n>] [--seeds 7,8,9 --seed-jobs <n>] [--set KEY=val] [--profile] [--no-keep] [--watch] [--smoke] [--all] [--budget <min>]` | Local lockstep bench with kept content-hashed results. |
| `scripts/measure/route-chain.ts` | `bun scripts/measure/route-chain.ts [route] [--seed <n>] [--from <id>] [--to <id>] [--probe <stage>] [--hydrate-from <dir>] [--trace] [--verify] [--no-speculate]` | Lockstep route-chain and single-stage probe runner. |
| `scripts/measure/trace-waste.ts` | `bun scripts/measure/trace-waste.ts [dir] [min-ticks]` | Rank bench cases by ticks lost to refused actions. |
| `scripts/measure/trace-diff.ts` | `bun scripts/measure/trace-diff.ts <A> <B> [--context <n>]` | Pinpoint the first tick where two lockstep traces diverge. |
| `tools/hosted-bench.ts` | `bun tools/hosted-bench.ts '<pattern>' [--seeds 7,8,9] [--args '<flags>'] [--seed-jobs <n>] [--batch <n>] [--no-batch] [--ref <branch>] [--no-wait] [--run <id>]` | Auto-packed hosted bench runners (up to 40 runners, 0 local RAM). |
| `tools/hosted-route.ts` | `bun tools/hosted-route.ts [route] [--seeds 7,8,9] [--ref <branch>] [--args '<flags>'] [--account <name> [--live-goods]] [--parallel-checkpoints] [--fast-sim] [--no-wait] [--run <id>]` | Hosted route chain, single-stage/range probe (`--probe`), or parallel checkpoint run. |
| `tools/cut-sweep.ts` | `bun tools/cut-sweep.ts [rows...] --hydrate-run <id> [--at 25,50,75] [--crash] [--die] [--alone <ticks>] [--next <n>] [--live <account>] [--random 100-109] [--seeds <n>] [--shards 1\|2\|4\|8\|16] [--ref <branch>] [--no-wait] [--list] [--run <id>]` | Hosted stop/restart/crash/death/live-parity sweeps fanned across up to 16 runners. |
| `tools/route-chain-plan.ts` | `bun tools/route-chain-plan.ts --plan <route> --seeds <7,8,9> [--args '<flags>'] [--hydrate-dir <dir>]` | Dynamic guess-slice fan-out and hydration planner for `route-chain`. |
| `tools/route-ledger.ts` | `bun tools/route-ledger.ts --run <id> [--route <name>] [--seed <n>] [--segment <id>] [--trace] [--gap <n>] [--prayer-audit]` | Per-seed/segment ticks, `LEDGER`, `idleBy`, refused inputs, and prayer audit. |
| `tools/run-files.ts` | `bun tools/run-files.ts <run-id> [words ...] [--artifact <word>] [--receipts] [--get]` | HTTP Range fetch of single files from 200+ MB artifacts without downloading the zip. |
| `tools/ironman-frames.ts` | `bun tools/ironman-frames.ts <seed-dir>` | One-pass client/server packet-stream frame audit. |
| `packages/dashboard/server.ts` | `DASH_ROOT=<main> DASH_PORT=3190 DASH_READ_ONLY=1 bun packages/dashboard/server.ts` | Read-only local dashboard preview against main checkout state. |
| `tools/shot.ts` | `bun tools/shot.ts <url> <out.png> [width] [height] [waitMs]` | Edge CDP screenshot helper (zero extra packages). |
| `packages/fleet/src/live-update.ts` | `bun packages/fleet/src/live-update.ts` | Fast-forward main checkout to `origin/master` and trigger clean daemon reload. |

## Cache-busters, shared JSONs, and CI budgets

- **Global route-segment cache-busters** (keep separate from leaf worker PRs):
  - `packages/core/src/prayer-guard/guard.ts`
  - `packages/workers/src/quest/sweep.ts`
  - `scripts/ironman-live-run/plan-stages.ts`
  - `packages/core/src/route-service.ts`
  - `packages/practice/src/stack.ts`
- **Shared JSON files** (batch in coordinating PRs, not leaf worker PRs):
  - `packages/planner/src/ironman-boards.json`
  - `packages/planner/src/ironman-seeds.json`
  - `scripts/ironman-live-run/ready-rows.json`
- **Budget caps (ratchet down only, never raise):**
  - Per-file test caps: `tools/test-budget.json` (12 s default cap; author new tests under 0.3 s).
  - CI job and check caps: `tools/feedback-budget.json` (enforced by `tools/feedback-budget.ts`).
- **CI fast paths in `.github/workflows/ci.yml`:**
  - Pure doc PRs (`tools/ci-changes.ts`: root `*.md`, `docs/**/*.md`, `research/**/*.md` excluding test-read docs) run only `doc-checks`.
  - Squash-merged commits whose tree passed a PR run skip duplicate push gates through the `reuse` job.
