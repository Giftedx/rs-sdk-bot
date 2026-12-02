# rs-sdk-bot

Bot scripts and tooling for the rs-sdk (MaxBittker/rs-sdk, MIT) demo and local practice server. Built on the pinned rs-sdk submodule.

Start with [the working guide](AGENTS.md), [current plan](docs/plans/joined-plan.md), [fleet operations runbook](docs/fleet-operations.md), and [research map](research/INDEX.md).
Use the [swarm script contract](docs/script-contract.md) for reusable scripts, account admission, progress and recovery.
Open the [Fleet System Map](docs/fleet-system-map.html) in a browser for the control paths, job choices, recovery and shared fleet data.

## Setup

Prerequisites: Bun 1.4.5 (`.bun-version`), Git for Windows (or any Git); Node is not required.

```
git clone --recurse-submodules <this repo>
cd rs-sdk-bot
git -C vendor/rs-sdk config core.autocrlf false
bun install
```

The `core.autocrlf false` line matters: rs-sdk's `bots/create-bot.ts --local` only matches LF text. See `patches/rs-sdk.md` item 1.

Already cloned without `--recurse-submodules`? Run `git submodule update --init` and then the `core.autocrlf` line.

## Commands

| Command | What it does |
|---|---|
| `bun tools/now.ts` | Prints host headroom, heavy jobs, controllers, fleet state, and checkout status |
| `bun tools/typecheck-narrow.ts` | Narrow `< 3 min` TypeScript check on changed files and 1-hop reverse importers (full `bun run typecheck` runs on CI) |
| `bun test <changed-files>` | Focused `< 3 min` unit tests (full `bun test ./scripts ./packages ./tools` runs via `gh workflow run CI --ref <branch>`) |
| `bun tools/check-no-diary.ts --list` | Enforces present-state prose in docs, research, and configs |
| `bun tools/check-doc-links.ts` | Checks broken repo links, anchors, and `.practice/` link hygiene |
| `bun run check-pin` | Checks `vendor/rs-sdk` commit, gitlink, and observer patch parity against `rs-sdk.pin` |
| `bun packages/brain/src/shadow-cli.ts` | Full-fleet offline Fleet Brain shadow verification (zero live logins) |
| `bun packages/fleet/src/watchdog.ts` | Runs one watchdog pass (status pruning, controller health, standalone session recovery) |
| `bun packages/fleet/src/hygiene.ts` | Scans stale auto-stops, expired holds, and dead locks (`--apply` cleans safe findings) |

The Fleet Brain (`packages/brain/`) owns deterministic account planning, supply prioritization, and slot scheduling across all fleet sides. Runtime execution lives in `packages/fleet/` (`swarm.ts`, `fleet-agent.ts`, `fleet-sync.ts`, `cloud-side.ts`, `session-recovery.ts`) and the nine unified worker engines in `packages/workers/`. See [fleet-brain-architecture.md](docs/plans/fleet-brain-architecture.md) and [script-contract.md](docs/script-contract.md).

## Safety

- The default server is the local practice server (`localhost:8888`). Connecting anywhere else needs `DEMO_OK=1` set on purpose (`packages/core/src/bot.ts`).
- The dashboard listens on `127.0.0.1` by default and serves full owner state (including `Haggis`, `bots[].bank`, `requests`, `prs`, and `sys.procs`) to loopback clients. `DASH_HOST=0.0.0.0` binds all interfaces; non-loopback clients receive only `publicView` (hiding `Haggis`, `bots[].bank`, `requests`, `prs`, and `sys.procs`) and are blocked from loopback-only reveal routes, while loopback retains full state.
- `bot.env` holds bot credentials. It is gitignored. Never commit it or print its `PASSWORD=` line.
- The core attempts logout before exit. Check `LOGOUT logged-out`: failed logout can leave scored playtime running until the server timeout. Stop-file handling is in `packages/core/src/bot.ts`. Preserve bots owned by another task.

## Layout

- `packages/knowledge` - builds `knowledge/*.json` from rs-sdk content (`bun packages/knowledge/src/build.ts`)
- `packages/core` - in-process bot session, walking, guards, session proofs, leases, encrypted vault
- `packages/workers` - nine parameterized worker engines (`gather`, `bank-artisan`, `combat`, `agility`, `runecraft`, `quest`, `market`, `logistics`, `pvp`)
- `packages/planner` - route, gear, and board models (`haggis-cli.ts`, `cairn-cli.ts`, `scout-cli.ts`)
- `packages/brain` - deterministic Fleet Brain (`WorldSnapshot`, `ActivityCatalog`, `DemandEngine`, `AccountPlanner`, `FleetScheduler`)
- `packages/fleet` - live controllers and daemons (`swarm.ts`, `fleet-agent.ts`, `fleet-sync.ts`, `cloud-side.ts`, `watchdog.ts`, `session-recovery.ts`, `live-update.ts`)
- `packages/practice` - local practice presets, lockstep bench, supervisors, rehearsals
- `packages/dashboard` - local web dashboard (`bun packages/dashboard/server.ts`) and hosted relay (`packages/dashboard/publish.ts`)
- `scripts/` - AIO dispatchers (`aio*.ts`), fleet/cloud utilities (`fleet.ts`, `fleet-order.ts`, `fleet-vault.ts`, `cloud-launch.ts`, `cloud-recover.ts`, plus thin shims `swarm.ts`, `fleet-agent.ts`, `fleet-sync.ts`, `cloud-side.ts` forwarding to `packages/fleet/src/`), generated quest scripts (`scripts/generated/`), and bench runners (`scripts/measure/`)
- `tools/` - repo, CI, and diagnostic CLIs (`now.ts`, `progress.ts`, `fail-loops.ts`, `typecheck-narrow.ts`, `check-pin.ts`, `check-no-diary.ts`, `check-doc-links.ts`, `check-rev289-names.ts`, `check-rev289-parity.ts`, `ci-gate.ts`, `hosted-bench.ts`, `gear.ts`, `script-index.ts`, `heavy-admission.ts`, `route-audit.ts`, `worktree-setup.ts`)
- `vendor/` - third-party reference clones (`vendor/rs-sdk` is the tracked submodule; others are created by `scripts/clone-vendor.sh`)
- `docs/` and `research/` - design architecture, contract, operations runbook, plans, and measured results (`research/INDEX.md`)
- `patches/rs-sdk.md` - how we work around rs-sdk behaviour

## Fleet operations

Canonical controller entrypoints live in `packages/fleet/src/` (`swarm.ts`, `fleet-agent.ts`, `fleet-sync.ts`, `cloud-side.ts`, `watchdog.ts`, `session-recovery.ts`, `hygiene.ts`, `live-update.ts`), with thin compatibility shims in `scripts/{swarm,fleet-agent,fleet-sync,cloud-side}.ts`. Full cloud setup, trade reconciliation, leases, shared vault/adoption, and recovery procedures live in [docs/fleet-operations.md](docs/fleet-operations.md):

- **Codex & Claude cloud sides:** [Codex cloud fleet side](docs/fleet-operations.md#codex-cloud-fleet-side) and [Claude Code cloud fleet side](docs/fleet-operations.md#claude-code-cloud-fleet-side) cover `FLEET_SIDE`, `FLEET_SEED`, proxy setup, and container watchdogs.
- **Trade claims & leases:** [Trade claims, leases, and Brain spot scheduling](docs/fleet-operations.md#trade-claims-leases-and-brain-spot-scheduling) covers `refs/heads/fleet-trade-claim/*`, `fleet-sync.ts` reconciliation, `refs/heads/fleet-lease/*`, and `fleet/claims/<side>.json`.
- **Shared account pool:** [One account pool across sides](docs/fleet-operations.md#one-account-pool-across-sides) covers `fleet-vault.ts` (`FLEET_VAULT_KEY`), lease-based account adoption, `fleet-data` snapshots, and `cloud-launch.ts`.
- **Recovery & watchdog:** [Standalone recovery & watchdog](docs/fleet-operations.md#standalone-recovery--watchdog) covers `packages/fleet/src/session-recovery.ts`, `packages/fleet/src/watchdog.ts`, and stop files.
