---
name: fast-dev
description: "Enforce the fastest sub-second dev, search, test, typecheck, offline lookup, replay, hosted probe, and pipelined PR workflow in rs-sdk-bot. Use on every coding, debugging, testing, benchmarking, or PR task. Do NOT use for Ironman route scoring/hill-climb strategy (use ironman-hill-climb)."
metadata:
  keywords: "fast dev, test speed, narrow typecheck, test-shards, hosted probe, replay, fakegame, benchmark, feedback loop, ci speed"
---

# Fast dev workflow

`<skill-dir>` is the folder that holds this file.
Read [references/tools.md](references/tools.md) for the full verified command, flag, and cache-buster reference.

Every edit uses the tightest local check that can fail on the bug, offloads multi-case/multi-seed work to hosted runners, and pipelines reviews while runners execute.

## 1. Hard prohibitions

- **Never run full test suites or full typecheck locally:** avoid unscoped `bun test`, `bun run test`, `bun tools/ci-gate.ts --full`, and `bun run typecheck`. The repo holds over 1,000 test files; PR CI runs them in parallel across Linux and Windows shards with incremental TypeScript 7.
- **Never run unscoped root searches:** never run `Glob`, `Grep`, or `rg` from repo root without narrow target folders, and never search `.practice` from its root or `.claude/worktrees/*`. Scope every search to `packages/<pkg>/src`, `packages/<pkg>/test`, `scripts/`, `tools/`, `docs/`, or `research/`.
- **Never run multi-case or multi-seed benches locally**, and start no local bench when `bun tools/now.ts` reports under 6 GiB free RAM beside the live fleet.
- **Never poll with `gh run watch` or wait idle on hosted runs.** `gh run watch` burns ~190 calls/min of the shared 5,000/hr GitHub API quota. Dispatch with `--no-wait`, move to the next task immediately, and collect later with `--run <id>`.
- **Never run `gh run download` on traced route runs** (over 200 MB per seed). Fetch single files with `bun tools/run-files.ts <run-id> <words> --get`.
- **Never run `gh workflow run CI` manually on an open PR branch** (pushing triggers CI), and never pass `--no-cache` on hosted `ironman-plan-stages`.
- **Never mix leaf worker edits with global cache-busters** (`packages/core/src/prayer-guard/guard.ts`, `packages/workers/src/quest/sweep.ts`, `scripts/ironman-live-run/plan-stages.ts`, `packages/core/src/route-service.ts`, `packages/practice/src/stack.ts`) or shared JSON files (`packages/planner/src/ironman-boards.json`, `packages/planner/src/ironman-seeds.json`, `scripts/ironman-live-run/ready-rows.json`).

## 2. Start smart (1–3 s)

Run only what applies before editing:

- `bun tools/now.ts` — compact live state, free RAM, active heavy jobs, open PRs, and main checkout status.
- `bun tools/brief.ts "<task words>"` — matching capability registry entries, modules, unserved places, and cheapest check.
- `bun tools/script-index.ts <words>`, `bun scripts/aio.ts --list <words>`, `bun run bench --list <words>` — instant catalog and bench-case lookup with zero engines.
- `bun tools/branch-overlap.ts [--row <row>]` — check open PRs touching the same files or row before editing.

## 3. Millisecond test loop

Target `< 300 ms` per new unit test file (hard CI cap is 12 s in `tools/test-budget.json`).

1. **List exact nearest tests (runs nothing):**
   ```sh
   bun tools/test-shards.ts --changed origin/master --list
   ```
2. **Run only those files or a single test case with fail-fast:**
   ```sh
   bun test ./path/to/file.test.ts --bail=1 --only-failures
   bun test ./path/to/file.test.ts -t "regex" --bail=1
   ```
3. **For shared-module edits, run only the transitive affected closure:**
   ```sh
   bun tools/test-shards.ts --changed origin/master ./packages ./scripts ./tools
   ```
4. **Keep new unit tests pure in-memory:** use `packages/core/test/fake.ts` and `packages/core/test/fakegame.ts` instead of spawning engines, nested `git init` pools, or cold `initPathfinding()`. Rely on `bunfig.toml` preloads (`packages/core/src/collision-lazy.ts`, `packages/core/src/bunzip-cache.ts`) and `packages/core/src/pathcache.ts` (`loadPathfinding()`) when pathfinding is required.

## 4. Sub-second pre-push gate (1–5 s)

- **Narrow typecheck** (cached native TypeScript 7 via `tools/fast-tsc.mjs` + collision-data stub, changed files and transitive reverse importers):
  ```sh
  bun tools/typecheck-narrow.ts
  ```
  Exit code `3` means under 6 GiB free RAM beside the live fleet; leave typechecking to CI.
- **Always-fast invariant gates:**
  ```sh
  bun run check-pin && bun tools/check-no-diary.ts --list && bun tools/check-doc-links.ts && bun tools/check-architecture.ts
  ```
- **Conditional fast gates (run only when relevant):**
  - New module under `packages/*/src`, `scripts/route`, `scripts/ironman-live-run`, or `tools/`: `bun tools/check-reuse.ts`
  - Game data, scripts, or item/NPC/loc/quest literals: `bun tools/check-rev289-parity.ts --strict` and `bun tools/check-rev289-names.ts`
  - `GLOSSARY.md`, `research/*.md`, or registry files: `bun tools/capabilities.ts --check`
  - `.github/workflows/ci.yml` or budget JSON: `bun tools/feedback-budget.ts --declare-check`
  - Dashboard edits: `bun test ./packages/dashboard`

## 5. Tiered gameplay verification ladder

Stop at the cheapest tier that proves the change:

- **Tier 0 (ms–s, 0 engines):** in-memory fakes (`packages/core/test/fake.ts`, `packages/core/test/fakegame.ts`), zero-engine replay, and offline truth/audit tools:
  ```sh
  bun packages/core/src/replay.ts <record.ticks.ndjson.gz> [--entry <script>] [--allow walkTo,interactNpc] [--json]
  ```
  Offline lookups: `tools/game-data.ts`, `tools/gear.ts`, `tools/item-sources.ts`, `tools/plan-cost.ts`, `tools/pk-sim.ts`, `tools/restart-check.ts`, `tools/map-diff.ts`, `tools/route-impact.ts`.
- **Tier 1 (s–1 min, 1 local engine only when `bun tools/now.ts` shows `>= 6 GiB` free RAM):**
  ```sh
  bun run bench '<pattern>' --parallel 1
  bun scripts/measure/route-chain.ts ironman-plan-stages --probe <stage> --hydrate-from <seed-dir> --seed 9
  ```
  Add `--profile` past 1 min, `--no-keep` after data-file edits, `--watch` for rapid edit loops, or `BENCH_TRACE=<dir>` paired with `scripts/measure/trace-waste.ts` and `scripts/measure/trace-diff.ts`.
- **Tier 2 (hosted, 0 local RAM, always `--no-wait`):**
  - Single-stage or login-span probe:
    ```sh
    bun tools/hosted-route.ts ironman-plan-stages --seeds 9 --ref <branch> --no-wait --args "--probe <stage> --hydrate-run <id> --set IRONMAN_ELIGIBLE=1"
    ```
    Use `<first>..<last>` for consecutive rows in one login, or add `--account <name> --live-goods` to replay from live stock and XP.
  - Hosted bench cases (auto-packed on 4-vCPU runners):
    ```sh
    bun tools/hosted-bench.ts '<pattern>' --seeds 7,8,9 --ref <branch> --no-wait
    ```
  - Hosted stop/restart/crash/death/live sweeps (up to 16 runners):
    ```sh
    bun tools/cut-sweep.ts <row> --hydrate-run <id> --seeds 7 --shards 8 --no-wait
    ```
- **Tier 3 (exploratory multi-segment, up to 20 runners; never combine with `--probe`):**
  ```sh
  bun tools/hosted-route.ts ironman-plan-stages --seeds 7 --ref <branch> --parallel-checkpoints --fast-sim --no-wait
  ```
- **Tier 4 (final proof only):**
  - `bun tools/hosted-route.ts ironman-plan-stages --seeds 7,8,9 --ref <branch> --args "--trace" --no-wait`
  - `bun tools/route-impact.ts --compare <base> <head> --route ironman-plan-stages`
  - Reserve `bun tools/route-impact.ts --run --full-chain` for route-table or optimizer PRs only.

## 6. Pipeline shipping and zero-wait inspection

- **Worktree setup (idempotent):** `git worktree add ../rs-sdk-bot-<topic> -b <agent>/<topic>` then `bun tools/worktree-setup.ts` (`--bench` only for local benches).
- **Stage named paths only** (`git add <paths...>`) and open a ready PR once targeted tests and fast checks pass.
- **Background merge while starting the next task:**
  ```sh
  sleep 15 && gh pr checks <n> --watch --fail-fast && gh pr merge <n> --squash
  ```
- **Deploy after merge** in the main checkout: `bun packages/fleet/src/live-update.ts`
- **Inspect hosted runs without large downloads:**
  - `bun tools/hosted-bench.ts --run <id>` / `bun tools/hosted-route.ts --run <id>` / `bun tools/cut-sweep.ts --run <id>`
  - `bun tools/route-ledger.ts --run <id> [--route <name>] [--seed <n>] [--segment <id>] [--trace] [--prayer-audit]`
  - `bun tools/run-files.ts <run-id> [words ...] [--artifact <word>] [--receipts] [--get]`
