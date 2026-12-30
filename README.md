# rs-sdk-bot

A team of bots built to win records, finish every quest, earn the best gear and hold the Wilderness in a 2004 RuneScape world.

**One clock, 22 boards.** An Iron Man earns everything alone. One run races Overall, 20 skills and Quest Points at the same time. Each board stops on its own finish tick.

Every logged-in tick (0.4 seconds) costs one tick on each open board. Each relog adds six more to each open board. The score is the sum of all 22 finish times. A minute at the start costs 3,300 board ticks. With four boards left it costs 600.

The hard part is knowing what a tick buys. The miner who stops to bank iron can save a Smithing trip. The smith who makes a better axe can save hundreds of ticks at the willows. Follow the supplies through to the last account or quest that needs them.

![The race track of a live run: 22 lanes, one for each board, and one white clock line. An open board burns like a fuse up to the clock. Green is ahead of our best run, red is behind it, and the flag is rank 1](docs/images/race-track.webp)

## What the team plays for

There are two attempts at Overall. The [Iron Man runner](scripts/ironman-live-run/) must keep its solo status from the first login. **Haggis** races the all-player record with supplies staged by helpers. Its [launch plan](docs/plans/joined-plan.md#scoreboards) needs a fresh record, a priced margin of at least 2%, supplies and a rehearsal. Only a hiscore proves the win.

| Goal | What counts |
|---|---|
| Win skill boards | Give a [specialist](packages/core/src/specialist-boards.ts) a fresh clock when its route can beat the record. Check the rank after the run. |
| Complete every quest | Read the journals across owned accounts. The [public boards](packages/planner/src/public-hiscores.json) hold the points of a single runner: our 69 routed quests give 147, and the game has 161 from 77 quests. |
| Collect useful items and best-in-slot gear | Trace each item to a route, unlock or combat kit. The [supply bill](packages/planner/src/supply-bill.ts) covers named needs. The full collection is wider. |
| Hold the Wilderness | Max the army's seven combat skills and fight with melee, Ranged and Magic. At the Lava Maze, protect access to the two runite rocks and get the ore home. Count kills and control separately. |

The [Fleet Brain](packages/brain/src/) chooses work for these goals. Gold pays for that work. The [controllers](packages/fleet/src/) assign accounts, enforce holds and keep a running stage on its release. The [workers](packages/workers/src/) play the same actions on practice and live. Check the [scoreboard](packages/brain/src/scoreboard.ts) for what the team can prove and the [owner decisions](docs/plans/joined-plan.md#owner-decisions) for why.

## See the race

**[Open the live page](https://giftedx.github.io/rs-fleet-command/)** in a browser. It shows the bots in the 3D game world, their levels, the hiscores and the race. The numbers are renewed about every 10 minutes.

On the PC that runs the bots, these commands show more:

```
bun tools/race.ts                 # every live run: Overall forecast against rank 1, clock, stage, next boards
bun tools/race.ts HaggisNew       # all 22 splits of one run, live or finished
bun tools/race.ts --lost          # the plan rows that cost each live run the most board ticks
bun packages/dashboard/server.ts  # the dashboard, at http://127.0.0.1:3100
```

The first line of a run says how many ticks its Overall finish is ahead of rank 1, or behind it. That is the [time to beat](GLOSSARY.md#language).

Open **Race** to see which boards still cost ticks. Once the first board finishes, **Open only** hides completed boards. The score still counts all 22.

Use `--lost` to find work worth reviewing. It groups rows that share work and compares similar receipts. For example, the mining comparison checks iron and axe stock. Legends’ Quest checks the Prayer shortfall after three rewards and owned bones. The gap still includes differences in luck, competition and travel. Test a change on the same seeds before counting a saving.

When a rival is available, open **Race track** to compare runs. You can also compare a run with our best time on each board.

- Drag the clock to inspect a tick, or press **Replay**. **Pause** holds the clock while you read the gaps.
- Use **Previous** and **Next** to step between confirmed finishes. Boards that finish together share one stop.
- Press **Back to now** to follow the run again.

![The dashboard on a live run: the game world on the left, the Race panel on the right, with the board clock, the lead over rank 1, the stage and the 22 splits](docs/images/race-panel.webp)

In **Gap**, a green minus shows ticks saved against the other run. A red plus shows ticks lost. A `~` marks an estimated finish. Each open board still costs one tick per tick of the [board clock](GLOSSARY.md#language), even after its estimate passes. See [split](GLOSSARY.md#language) for the score rules.

## Find your way

| You want to | Read |
|---|---|
| Work on the project | [The working guide](AGENTS.md), then the [current plan](docs/plans/joined-plan.md) |
| Write or reuse a script | [The script contract](docs/script-contract.md), for scripts, account admission, progress and recovery |
| Run or repair the fleet | [The operations runbook](docs/fleet-operations.md) |
| See how the parts connect | [The fleet system map](docs/fleet-system-map.html): control paths, job choices, recovery and shared data. GitHub shows its source, so open the file of your clone in a browser |
| Look up a finding | [The research map](research/INDEX.md) |
| Look up a word | [The glossary](GLOSSARY.md) |

The project uses the MIT-licensed rs-sdk for [Max Bittker’s live server](GLOSSARY.md) and a local practice server.

## Setup

Prerequisites: Bun 1.4.5 (`.bun-version`), Git for Windows (or any Git); Node is not required.

```
git -c core.autocrlf=false -c core.eol=lf clone --recurse-submodules https://github.com/Giftedx/rs-sdk-bot.git
cd rs-sdk-bot
git -C vendor/rs-sdk config core.autocrlf false
git -C vendor/rs-sdk config core.eol lf
bun tools/worktree-setup.ts --bench
bun run check-pin
```

Setup installs the dependencies and prepares the practice server. Without it, each command stops with `Cannot find module '../../../vendor/rs-sdk/...'`. The SDK needs LF line endings for the content pack and local accounts.

In an existing clone or worktree, run `bun tools/worktree-setup.ts` after each update that moves the SDK. It moves `vendor/rs-sdk` to the pinned commit and installs its packages again. If a file of the SDK has a local edit, setup names the file and stops. See the [SDK notes](patches/rs-sdk.md) for the upgrade steps.

## Play your first bot

```
bun run bench skiller:woodcutting:fresh45
```

This starts a practice server on your PC and plays a new account from level 1 to 45 Woodcutting. It needs no login and touches no live account. The last table shows the logged-in ticks, the number that every change here tries to lower. The first run also builds the server, which takes about 2 minutes. It needs 5 GB of free memory.

To choose another case, run `bun run bench --list <word>`, for example `bun run bench --list fishing`. Then pass the key of the case to `bun run bench`.

## Commands

| Command | What it does |
|---|---|
| `bun tools/now.ts` | Says what needs you now, then shows the live run, the controllers, the PC and the checkout (`--all` prints every detail) |
| `bun tools/race.ts` | Prints the live Iron Man runs, or one named run, as splits: one clock, 22 boards, each against our best finished run. `--lost` prints the plan rows that cost the most board ticks |
| `bun tools/ready-proof.ts` | Names, for the next 3 rows of each run in play, a practice proof that is older than the SDK pin, and the commits since the proof that touch the row |
| `bun tools/fail-loops.ts --close <run id or account>` | Lists the finished rows of a hosted run or a live account that came close to a failure, the closest first |
| `bun tools/fail-loops.ts --fixes` | Says which merged fixes a live run confirmed, and which faults have no check |
| `bun tools/typecheck-narrow.ts` | Checks the types of the changed files, their importers and all that these import, in about 8 s with 1.4 GB of memory (CI checks all files) |
| `bun tools/test-shards.ts --changed origin/master --list` | Names the test files nearest to your change, for a first local check (CI runs all tests) |
| `bun test ./<test file>` | Runs one test file. The `./` makes it a path: without it, `bun` searches all folders (CI runs all tests on each pull request) |
| `bun tools/check-no-diary.ts --list` | Enforces present-state prose in docs, research, and configs |
| `bun tools/check-doc-links.ts` | Checks broken repo links, anchors, and `.practice/` link hygiene |
| `bun run check-pin` | Checks that `vendor/rs-sdk` has the commit of `rs-sdk.pin` and of the gitlink, with no local edit |
| `bun packages/brain/src/shadow-cli.ts` | Full-fleet offline Fleet Brain shadow verification (zero live logins) |
| `schtasks /Run /TN rs-sdk-coordinator-watchdog` | Runs one watchdog pass (status pruning, controller health, standalone session recovery). Started by hand, `bun packages/fleet/src/watchdog.ts` makes each controller that it starts a child of your shell, and the controller ends with it |
| `bun packages/fleet/src/hygiene.ts` | Scans stale auto-stops, expired holds, and dead locks (`--apply` cleans safe findings) |

The Fleet Brain (`packages/brain/`) plans each account, the supplies and the live slots of all fleet sides. The controllers in [Fleet operations](#fleet-operations) run the plan with the nine worker engines in `packages/workers/`. See [fleet-brain-architecture.md](docs/plans/fleet-brain-architecture.md) and [script-contract.md](docs/script-contract.md).

## Safety

- The default server is the local practice server (`localhost:8888`). Connecting anywhere else needs `DEMO_OK=1` set on purpose (`packages/core/src/bot.ts`).
- The dashboard listens on `127.0.0.1` by default. A browser on this PC gets the full owner state. `DASH_HOST=0.0.0.0` opens it to the network. Then every other client gets only `publicView` (`packages/dashboard/publish-relay.ts`): levels, quests, worn items, ranks, the kind of each job and the race. Banks, packs, positions, owner requests, pull requests and the process list stay on this PC. Account names are public ([OD-23](docs/plans/joined-plan.md#owner-decisions)).
- `bot.env` holds bot credentials. It is gitignored. Never commit it or print its `PASSWORD=` line.
- The core attempts logout before exit. Check `LOGOUT logged-out`: failed logout can leave scored playtime running until the server timeout. Stop-file handling is in `packages/core/src/bot.ts`. Preserve bots owned by another task.

## Layout

- `packages/knowledge` - builds `knowledge/*.json` from rs-sdk content (`bun packages/knowledge/src/build.ts`)
- `packages/core` - bot session, walking, safety guards, session proofs, leases, encrypted vault
- `packages/workers` - nine parameterized worker engines (`gather`, `bank-artisan`, `combat`, `agility`, `runecraft`, `quest`, `market`, `logistics`, `pvp`)
- `packages/planner` - route, gear, and board models (`haggis-cli.ts`, `cairn-cli.ts`, `scout-cli.ts`)
- `packages/brain` - deterministic Fleet Brain (`WorldSnapshot`, `ActivityCatalog`, `DemandEngine`, `AccountPlanner`, `FleetScheduler`)
- `packages/fleet` - live controllers and daemons (entry points in [Fleet operations](#fleet-operations))
- `packages/practice` - local practice presets, lockstep bench, supervisors, rehearsals
- `packages/dashboard` - local web dashboard (`bun packages/dashboard/server.ts`) and hosted relay (`packages/dashboard/publish.ts`)
- `scripts/` - AIO dispatchers (`aio*.ts`), fleet and cloud commands, generated quest scripts (`scripts/generated/`), the live Iron Man runner (`scripts/ironman-live-run/`) and bench runners (`scripts/measure/`)
- `tools/` - repository, CI and diagnostic commands (the table under [Commands](#commands) has the first ones to know)
- `vendor/` - third-party reference clones (`vendor/rs-sdk` is the tracked submodule; others are created by `scripts/clone-vendor.sh`)
- `docs/` and `research/` - design architecture, contract, operations runbook, plans, and measured results (`research/INDEX.md`)
- `patches/rs-sdk.md` - how we work around rs-sdk behaviour

## Game revision and SDK updates

Revision 289 is the compatibility target for the server, client and game content. Max operates the live server.
Our local server changes affect practice only.

The [public hiscore schema](packages/planner/src/public-hiscores.json) tracks Max's deployed content. Revision 289 alone does not identify the cache format or the enabled skills.
Slayer occupies skill slot 18 and hiscore category 19. Runecraft remains category 21. The SDK defaults to 10× XP for Slayer and 25× for other skills.
Creature of Fenkenstrain adds two quest points. A complete run needs 20 skill finishes, Overall level 1,980 and 147 points from the 69 quests that have a route. The game has 161 points from 77 quests.

A run with `--ready-only` plays a row only after its practice proof is in `scripts/ironman-live-run/ready-rows.json`. It waits logged out at the first row that is not ready.
An account whose order has `cuts` in `packages/planner/src/ironman-seeds.json` also needs its own whole practice route in `orders` of that file.
Use `bun tools/ironman-receipts.ts <artifact-parent> <commit> 7,8,9 --qualify` to check the source, saves and clocks.
Check the action and packet traces separately. Qualification never starts a live run.

[MaxBittker/rs-sdk](https://github.com/MaxBittker/rs-sdk) is upstream.
[Giftedx/rs-sdk](https://github.com/Giftedx/rs-sdk) is our fork.
Merge upstream changes into the fork. Keep our optimizations and customizations on top.
If a change conflicts with revision 289, resolve the conflict before release.

For each bot build, the Git submodule entry and `rs-sdk.pin` identify the exact SDK commit.
CI, practice and live play use that commit without a local change. Each change to the SDK goes into the fork.
Advance both references together when the next SDK build passes its checks.
Then run `bun tools/map-diff.ts <old commit> <new commit>` to list the tiles and map objects in our code that the new build moved or blocked.

The [submodule configuration](.gitmodules) identifies the repository that supplies the commit.
The [SDK notes](patches/rs-sdk.md) describe our changes and the upgrade steps.
Check both before an upgrade.
Run `bun run check-pin` to check the selected commit.
Compare the fork with upstream separately to find missing changes.

## Fleet operations

Canonical controller entrypoints live in `packages/fleet/src/` (`swarm.ts`, `fleet-agent.ts`, `fleet-sync.ts`, `cloud-side.ts`, `watchdog.ts`, `session-recovery.ts`, `hygiene.ts`, `live-update.ts`), with thin compatibility shims in `scripts/{swarm,fleet-agent,fleet-sync,cloud-side}.ts`. Full cloud setup, trade reconciliation, leases, shared vault/adoption, and recovery procedures live in [docs/fleet-operations.md](docs/fleet-operations.md):

- **Codex & Claude cloud sides:** [Codex cloud fleet side](docs/fleet-operations.md#codex-cloud-fleet-side) and [Claude Code cloud fleet side](docs/fleet-operations.md#claude-code-cloud-fleet-side) cover `FLEET_SIDE`, `FLEET_SEED`, proxy setup, and container watchdogs.
- **Trade claims & leases:** [Trade claims, leases, and Brain spot scheduling](docs/fleet-operations.md#trade-claims-leases-and-brain-spot-scheduling) covers `refs/heads/fleet-trade-claim/*`, `fleet-sync.ts` reconciliation, `refs/heads/fleet-lease/*`, and `fleet/claims/<side>.json`.
- **Shared account pool:** [One account pool across sides](docs/fleet-operations.md#one-account-pool-across-sides) covers `fleet-vault.ts` (`FLEET_VAULT_KEY`), lease-based account adoption, `fleet-data` snapshots, and `cloud-launch.ts`.
- **Recovery & watchdog:** [Standalone recovery & watchdog](docs/fleet-operations.md#standalone-recovery--watchdog) covers `packages/fleet/src/session-recovery.ts`, `packages/fleet/src/watchdog.ts`, and stop files.
