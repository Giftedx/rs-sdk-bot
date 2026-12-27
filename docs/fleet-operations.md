# Fleet Operations Runbook

Operational procedures for multi-side execution (`local`, `cloud`, `claude-cloud`, `claude-cloud-2`), trade claim reconciliation, side leases, the shared `fleet-data` account pool, and standalone session recovery.

Canonical controller and daemon entrypoints live in `packages/fleet/src/` (`swarm.ts`, `fleet-agent.ts`, `fleet-sync.ts`, `cloud-side.ts`, `watchdog.ts`, `session-recovery.ts`, `hygiene.ts`, `live-update.ts`). The matching files in `scripts/` (`scripts/swarm.ts`, `scripts/fleet-agent.ts`, `scripts/fleet-sync.ts`, `scripts/cloud-side.ts`) are thin CLI shims, while `scripts/fleet.ts`, `scripts/fleet-order.ts`, `scripts/fleet-vault.ts`, `scripts/cloud-launch.ts`, and `scripts/cloud-recover.ts` are standalone `scripts/` CLIs.

## Codex cloud fleet side

Set `FLEET_SIDE=cloud` in every shell and supply `FLEET_SEED` securely through environment settings. Keep a separate backup of the same seed. The seed derives cloud account passwords; never print it or commit or copy a `bot.env`. Register names on the `fleet-data` branch through `bun packages/fleet/src/fleet-sync.ts` before login. Local-side accounts and `Haggis` remain outside the cloud controller's ownership.

A fresh checkout takes the SDK from the submodule at its pinned commit and changes nothing in it. Code tasks leave vendor source alone.

The cloud runtime uses Bun's explicit WebSocket proxy option for the game host when `HTTPS_PROXY` is present. Fetch and sockets retain normal TLS verification. GitHub PR creation also needs access to `api.github.com`.

Use a cloud-only swarm plan and point the cloud swarm and sync agent at it:

```bash
export FLEET_SIDE=cloud
export SWARM_PLAN=/workspace/rs-sdk-bot/.practice/cloud-handoff/swarm.json
bun packages/fleet/src/fleet-sync.ts
git -C .practice/fleet-data config rebase.autoStash true
DEMO_OK=1 bun packages/fleet/src/fleet-agent.ts --daemon
```

Create that plan before starting the agent; an unreadable or malformed plan stops trading. Preserve the repository's admission limits and include only cloud-owned jobs. The agent excludes enabled jobs in `SWARM_PLAN` and pins each trade child to the current source. Before a trade, it removes a stop file that `packages/fleet/src/swarm.ts` (`SWARM_STOP`) wrote for the account once the account is offline; an owner's stop file holds the trade. Inspect `.practice/fleet-agent.lock` for an existing owner before starting another daemon. Completed finite jobs stay disabled until a new useful assignment is authorized.

Rebuild each cloud account with `bun scripts/fleet.ts create <name>` at session startup, preserving the spelling in `fleet/owners.json`; Linux credential directory names are case sensitive. A tutorial account needs mainland entry before its first production job. Confirm a useful result and `LOGOUT logged-out` separately; a gathered item with a logout timeout is a failed run.

## Claude Code cloud fleet side

The Claude Code cloud environment is the `claude-cloud` side. Its container is fresh at each startup, so every startup runs the setup below:

```bash
git submodule update --init
git -C vendor/rs-sdk config core.autocrlf false
bun install
(cd vendor/rs-sdk && bun install --frozen-lockfile --production)
(cd vendor/rs-sdk/server/webclient && bun install --frozen-lockfile)
(cd vendor/rs-sdk/server/engine && bun install --frozen-lockfile && bun run build)   # the native practice gates (session recovery) boot this engine
export FLEET_SIDE=claude-cloud
bun packages/fleet/src/fleet-sync.ts
git -C .practice/fleet-data config rebase.autoStash true
```

`FLEET_SEED` is a secret in the environment's settings (the cloud environment menu in the title bar, then Edit, under environment variables), following the same rule as the Codex side. A container reads it only at startup after the secret is saved; a running container does not pick up later changes. Without `FLEET_SEED`, `bun scripts/fleet.ts create <name>` writes a random password that other containers cannot rebuild, so create no account until `[ -n "$FLEET_SEED" ]` is true.

Automated fleet provisioning needs a synced `.practice/fleet-data` worktree and, on cloud sides, `FLEET_SEED`. It checks the prepared job and publishes an exclusive name reservation in `fleet/owners.json` before creating credentials. A name outside the fleet registry can already exist on the server. If the reservation or login result is uncertain, inspect the retained run identity before any retry.

The environment sets `HTTPS_PROXY`. Fetch inherits it; `packages/core/src/websocket-proxy.ts` gives the game WebSocket the same proxy for every non-local side. The relayed gateway `wss://rs-sdk-demo.fly.dev/gateway` opens through the proxy; the direct gateway port `7443` does not, and the SDK's own 3 s check falls back to the relay (`GATEWAY_DIRECT=false` skips the check).

Run only `claude-cloud` jobs from a plan outside the code checkout with the repository's admission limits (`maxBots` 4, `minFreeGB` 4). `packages/fleet/src/swarm.ts` runs Fleet Brain (`packages/brain/`) automatically for all accounts owned by `claude-cloud` in `fleet/owners.json`:

```bash
mkdir -p .practice/cloud-handoff .practice/status .practice/swarm-logs .practice/live   # the release check reads .practice/status
export SWARM_PLAN=$PWD/.practice/cloud-handoff/swarm.json
bun scripts/fleet.ts create <name>      # a name from packages/core/src/names.ts; writes vendor/rs-sdk/bots/<name>/bot.env
# add {"side": "claude-cloud", "server": "rs-sdk-demo.fly.dev"} under that name in .practice/fleet-data/fleet/owners.json, then:
bun packages/fleet/src/fleet-sync.ts
# register the name and skip Tutorial Island (about 10 ticks, lands at Lumbridge 3222,3222, logs out)
DEMO_OK=1 WORKER_RELEASE=$(bun packages/core/src/worker-release.ts) bun scripts/measure/tutorial.ts <name>
printf '{\n  "maxBots": 4,\n  "minFreeGB": 4,\n  "jobs": []\n}\n' > .practice/cloud-handoff/swarm.json
DEMO_OK=1 bun packages/fleet/src/swarm.ts .practice/cloud-handoff/swarm.json
DEMO_OK=1 bun packages/fleet/src/fleet-agent.ts --daemon
```

A second container that runs its own accounts beside the `claude-cloud` controller is the `claude-cloud-2` side: use the same commands with `FLEET_SIDE=claude-cloud-2` in every shell and `"side": "claude-cloud-2"` in `owners.json`, so its lease, claim, plan, and snapshot stay separate from the `claude-cloud` files. A new name must be absent from every version of `fleet/owners.json` (`git -C .practice/fleet-data log -S'"<Name>"' -- fleet/owners.json` prints nothing) and from the hiscores (`https://rs-sdk-demo.fly.dev/hiscores/player/<name in lower case>?profile=main` returns 404 for a free name and 200 for a registered one; only the lowercase form matches). A name registered by another side answers its initial login with code 3 (invalid username or password) because the local seed cannot rebuild that side's password.

The cloud container can restart and kill its daemons and workers. Keep the checkout's `.practice` files so the next process can read its session evidence. On an authorized resume, start the daemons from the same checkout on `master`. A farm with an uncertain logout needs authenticated recovery before the worker can log in again.

The agent proxy drains its relay tunnels intermittently and closes the game WebSocket with code 1012 (`server_draining`); `curl -sS "$HTTPS_PROXY/__agentproxy/status"` lists each close under `recentRelayFailures`. The worker then ends `LOGOUT disconnected`, the account's fleet claim stays held, and every later login fails `fleet account claim held by swarm` until an authenticated recovery confirms the logout. A Claude Code cloud container is also reclaimed about five minutes after going idle, whatever daemons run, so the container keeps a `run_in_background` watchdog running at all times.

## Trade claims, leases, and Brain spot scheduling

Live in-process logins claim the remote Git ref `refs/heads/fleet-trade-claim/<lowercase-account>` before login. This includes direct scripts and registration. Only one process can hold the claim. Drain older workers before rolling out claim changes across the fleet. The receiver proves the exact transfer, bank credit, and logout. The sender proves the exact debit and logout. `packages/fleet/src/fleet-sync.ts` releases a terminal trade claim after it publishes the matching receipt. Other workers release their claim after they record the matching server logout and close the session.

If a trade needs reconciliation, keep the claim and the order reservation:

- `packages/fleet/src/fleet-sync.ts` (`keepClaimedOrders`) restores a missing order file from `HEAD` before committing whenever a held trade claim names that order, and its release rules inspect the deleted order from the parent commit (`fleetDataReader`).
- A trade claim does not expire automatically. Read the current holder with `readFleetAccountClaim` or `readFleetTradeClaim` in `packages/core/src/fleet-trade-claim.ts`, confirm whether the attempt connected or reconcile both accounts with confirmed logouts, and release only the matching nonce with `releaseFleetTradeClaim`.
- `packages/fleet/src/fleet-sync.ts` (`droppedTradeClaims`) auto-releases held claims in four cases when the account's own receipt names the claim, counts 0, and shows no stack change:
  1. The partner's receipt is terminal and `failed` (confirmed logout, nothing moved) and the account's own worker process is gone with a `reconcile` receipt (or `prepared` at least one hour after the order window ended).
  2. The window ended, the account's own worker is gone, the partner has no receipt, and the partner's side published fleet data at least two minutes after the window ended.
  3. The window ended and the account's own receipt reads `reconcile` with `screen: false` (no trade screen opened).
  4. Both claims of one order together (`strandedTradePairs`, one push): each receipt remains `prepared` for its claim, both local worker processes are gone, and both the claim and order window ended at least one hour ago.
- Once claims release, session recovery can run on either account and the planner refreshes their items on their next sessions. Use a new order ID for any retry. Fleet Brain avoids scheduling conflicting non-order jobs for parties to an open order (`packages/brain/src/scheduler.ts`).
- After an order window closes without a matched receipt pair (`windowClosures` in `packages/core/src/fleet-trade-settlement.ts`), the order closes when one party failed with nothing moved and the other has no receipt, or when a retry for the same parties, item, and count holds the matching transfer half. Non-terminal receipts (`prepared` or `reconcile`) count as no receipt once their trade claim is released. Any other mismatch holds both accounts until reconciled.

An uncertain logout keeps the account claimed:

- The same checkout can replace a worker claim through session recovery only when the recovery permit matches the prior attempt and its worker process is dead.
- Trade and worker admission both accept an exact confirmed worker logout from the owning checkout.
- The owning checkout can replace a dead pre-login trade or worker claim if the exact pending marker survives and there is no matching session receipt. A pending recovery preserves its prior uncertain hold.
- A swarm claim left by a dead container can be replaced by another side that owns the account in `fleet/owners.json`, once the claim and the claiming side's controller lease have both stood unrenewed for an hour (`ORPHAN_CLAIM_MS` in `packages/core/src/fleet-trade-claim.ts`). A fresh container of the same side replaces it on the same terms, judged by the claiming checkout's own renewals on the side's lease ref (latest record is an hour old, or none while another checkout holds the lease). The claiming checkout itself recovers only through session recovery, a side with no lease ref gives no takeover, and a trade claim never qualifies. Read the current holder with `readFleetAccountClaim`.

One container runs each side. Before `swarm.ts` starts work, it acquires `refs/heads/fleet-lease/<side>` on `origin` with a normal fast-forward push. The controller renews every three minutes. A failed renewal retries every 20 seconds while the remote ref ends in the controller's last record or cannot be read; if another record appears or eight minutes pass, the lease is lost, new work stops, and owned workers log out. If the controller dies, the local lease expires eight minutes after the last confirmed renewal (after which workers refuse logins and request logout), and another checkout can take over after ten minutes. Keep host clocks synchronized and ensure each swarm has push access to its lease ref.

The swarm plan starts with an empty `jobs` list; a hand-written placeholder job with `"enabled": false` makes Fleet Brain treat the account as held out of automated scheduling. A fresh account on the mainland trains Thieving (`thieving55` via `scripts/generated/thieving60.ts`, Lumbridge men then Ardougne) because its knight farm yield outweighs feather pens once spots are available. `packages/brain/src/scheduler.ts` allocates shared spots up to `maxConcurrentAccounts` (`packages/brain/src/preflight.ts`). `fleet/claims/<side>.json` on `fleet-data`, written by `packages/fleet/src/fleet-sync.ts` from `SWARM_PLAN` and Brain assignments, lists each held resource across sides so sides stay within each spot's capacity (claims older than two hours expire). An account pending `session_recovery` (`packages/fleet/src/session-recovery.ts`) preserves its claim until recovery completes. A side opts accounts into combat training toward the PK army via `army` in its plan (`packages/core/src/army-roster.ts`; never the main account, a specialist, or an owner-paused account). `FleetScheduler` fills up to `maxBots` slots (highest-priority bands and demand-driven work first), and admits practice-only AIO routes listed in the plan's `aio` array (`aio: ["aio-flax"]`). A useful live result is a bank or inventory gain in `.practice/status/<name>.json` after a bounded run with `LOGOUT logged-out`; sync after each so the snapshot carries the fresh observation.

## One account pool across sides

Every side plans only the accounts `fleet/owners.json` gives it, with the same planner, so moving an owner row hands an account over completely. Three parts make any account usable from any side:

- **Credentials.** `packages/core/src/fleet-vault.ts` seals each `bot.env` with AES-256-GCM into `fleet/vault/<name>.json` on the `fleet-data` branch; the key is `FLEET_VAULT_KEY` (32 random bytes, base64), never in git. `openBot` restores a missing `bot.env` from it, and `bun scripts/fleet.ts create` restores before it would write a password and seals each new account. The main account is never sealed. Set it up once: `bun scripts/fleet-vault.ts keygen` on the PC writes `.practice/fleet-vault-key.txt`; put that value in `FLEET_VAULT_KEY` on the PC and in every cloud environment's settings, then run `bun scripts/fleet-vault.ts put --all-here` on each machine that holds `bot.env` files (the PC holds the local accounts' random passwords). `bun scripts/fleet-vault.ts status` lists, for each account, whether this machine has its `bot.env` and whether the vault holds it. An Iron Man account comes from `bots/create-bot.ts`, which seals nothing, and it is not in `fleet/owners.json`. So the last lines of `status` name each account that plays live from this PC and has no entry in the vault, and `bun tools/now.ts` counts them. A lost `bot.env` with no entry and no other copy is a lost account. A sealed entry goes to a public branch and stays in its history, so the owner decides.
- **Adoption.** A side that runs its controller publishes a card, `fleet/sides/<side>.json`: its capacity (the plan's `fleetCapacity`, else `maxBots`), the accounts its owner paused with a stop file, and whether its owner stopped the swarm. In each sync after its push it adopts, up to that capacity, the accounts of a side whose lease has been silent for an hour, when their claim is free and it can log them in, and marks them with their `home` side. It hands an adopted account back once its home side renews its lease again, has room on its card, and the account is idle. The main and specialist accounts, paused accounts, a stopped side's accounts, and accounts in a held trade claim never move. `bun packages/fleet/src/fleet-sync.ts --adopt-dry [--capacity <n>]` prints what the next pass would move; `FLEET_ADOPT=0` turns adoption off for a side.
- **Shared data.** Everything a side's planner, swarm, and fleet agent decide from is on the `fleet-data` branch: owners, the vault, snapshots (each account's bank, pack, worn items, skill levels, and quests), resource claims, plans, orders and receipts, leases, and side cards. A side's card also lists its accounts whose last swarm end was a death, so no side adopts and restarts one. An account that changed side can stand in two snapshot files; `packages/core/src/fleet-snapshots.ts` gives every reader (the planner, fleet sync, the supply bill, the scoreboard, and the dashboard) one row for it: the owner side's row, else the freshest. Fleet sync carries an adopted account's last row into its new side's snapshot, so the new side plans it from its real levels and bank. Machine-local files stay local: status files, logs, Brain state (`.practice/live/fleet-state.json`), session lifecycle proofs, and per-machine assignment records.
- **Cloud sessions from the PC.** `bun packages/fleet/src/cloud-side.ts --side <side>` is the whole job of a cloud session: the setup, the side's credentials, its plan (`.practice/cloud-handoff/swarm.json`), the swarm, fleet agent, and planner as detached daemons, then a quiet watch that restarts a dead daemon (at most six starts an hour) and prints one `RESULT` line after `--watch-minutes` (110). The daemons outlive the command. With `--stop-at-end` it stops the swarm with its own stop text at the end, so each worker logs out (a Codex task, whose container ends with it). An owner's `stop-swarm` makes it start nothing and print `RESULT stop`. The PC's watchdog runs `bun scripts/cloud-launch.ts --once` on each pass when `.practice/cloud-launch/config.json` exists (`.practice/stop-cloud-launch` keeps it off; `--dry` shows what it would start). It starts a configured side whose lease is silent while it owns accounts or some side's accounts are stranded: at most `maxClaude` (1) Claude Code and `maxCodex` (1) Codex sessions live or starting, one launch per side per 40 minutes, twelve a day. A failed bootstrap permits diagnosing its saved log, applying an existing proved repair, and running a focused check before one changed retry while preserving source/vendor edits and credentials. An SDK reset requires fresh classification and a verified recovery copy (retain diagnostics if unresolved).

Launcher config: a Claude Code side is best started through a scheduled task's API trigger (`"via": "routine"`). On `claude.ai/code` create a scheduled task on this repository with no schedule, the side's environment (with `FLEET_SIDE`, `FLEET_SEED`, and `FLEET_VAULT_KEY`) and the smallest model that follows the prompt, and paste the prompt `bun scripts/cloud-launch.ts --prompt claude <side>` prints; add an API trigger and save its token, shown once, in the file the config's `tokenFile` names. `"via": "cli"` runs `claude --cloud` instead, which uses the default environment chosen with `/remote-env`. A Codex side needs `codex login` on the PC and its environment id from `codex cloud`; its task runs `--watch-minutes 50 --stop-at-end` (a side's `watchMinutes` changes it). On Windows npm installs the CLIs as `.cmd` shims, which the launcher cannot start without a shell that would split the prompt: set the side's `bin` to the native executable.

```json
{ "enabled": true, "maxClaude": 1, "maxCodex": 1, "sides": [
  { "side": "claude-cloud", "kind": "claude", "via": "routine", "routine": "trig_...", "tokenFile": ".practice/cloud-launch/claude-cloud.token" },
  { "side": "cloud", "kind": "codex", "env": "<codex environment id>" } ] }
```

A launched session spends few tokens: its prompt has it start the one command in the background and start it again when it ends, about thirteen short turns a day, and read nothing. The checkout has no uncommitted work after the setup, so a stop hook does not wake the session after each turn.

## Standalone recovery & watchdog

`packages/fleet/src/swarm.ts` runs Fleet Brain planning cycles on both local and cloud sides (unless in bounded recovery/inspection mode), publishes `.practice/live/fleet-state.json`, and tracks held sessions in `.practice/swarm-deaths.json`.

- `bun packages/fleet/src/session-recovery.ts` (and `bun scripts/cloud-recover.ts`) recovers held live sessions through controlled recovery permits (`packages/core/src/session-recovery-permit/`) without burning the 2-attempt budget on infrastructure outages or missing native qualifications, and clears stale recovery leases and swarm-authored stop files under active `swarm` ownership. One pass runs at a time: passes take bakery tickets in `.practice/live/session-recovery/passes/`, and a pass defers to a live pass with a lower ticket or one still taking its ticket. A refusal for the controller's state (its capacity, release pin, swarm heartbeat, or busy repair lease) waits and spends no attempt. For an attempt that the budget counted for such a fault, the owner runs `bun packages/fleet/src/session-recovery.ts --refund=<account> --reason=<why>`: it appends one refund record to `.practice/live/session-recovery/history.jsonl` for the account's current end and recovers nothing.
- `bun packages/fleet/src/watchdog.ts` prunes aged practice status rows, keeps `dashboard-publish` and down controllers running when no `.practice/stop-swarm` or compatibility `.practice/stop-coordinator` pause exists, and invokes `runStandaloneRecoveryPass` on the local side. `.practice/stop-session-recovery` pauses recovery calls while keeping controllers running.
- Once a day the watchdog starts `bun tools/practice-hygiene.ts --generated --apply --archive-dir <folder>` below the priority of the bots. It moves the old output of the tools from `.practice` to an archive: recovery proofs after 14 days, downloads of hosted runs after 30 (the list is `GENERATED` in that tool). `.practice/fleet/housekeeping.json` names the folder (`{"archiveDir": "<folder on another drive>"}`), and a side without the file moves nothing. Without `--apply` the command prints what would move. `.practice/stop-housekeeping` turns it off. To get an entry back, unpack it in `.practice`: the `.list` file beside each archive names its entries.
