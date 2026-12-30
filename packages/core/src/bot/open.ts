// Bot session login, world/account binding, monitor attachment, tick loop, and death recovery.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { executionContext } from '../../../../vendor/rs-sdk/sdk/execution-context';
import type { DeathSnapshot } from '../death-recovery';
import { accountForSdk, registerRouteActor } from '../door-policy';
import type { Session } from '../inprocess';
import { isLocalServer } from '../localserver';
import { appendLog } from '../log-rotate';
import { hasSimStopFile, hasStopFile, simBotsDir } from '../practice-paths';
import type { Account, World } from '../world';
import {
    attachKittenBox,
    attachQuestPoints,
    attachLedger,
    attachStandWatch,
    attachTickStallWatch,
    awaitBotReady,
    closeWithin,
    deathRecords,
    deathRecoveries,
    eatGuards,
    logoutSession,
    openHooks,
    prayerGuards,
    randomEvents,
    records,
    sessionLogs,
    settling,
    statuses,
    stopSessionMonitors,
} from './monitors';
import {
    stallTicksNow,
    assertServerAllowed,
    deathNeedsAlert,
    deathStep,
    releaseLine,
    repoRoot,
    serverFromEnv,
    sessionDied,
    unseenDeath,
    stopStep,
    watchUnexpectedEnd,
    type LifeFields,
    type OpenBotOptions,
} from './rules';
import { finish, isForcedOut, stopGuard } from './settle';
import { outsideWorker } from '../worker-execution';
import { accountOnline, currentHostedScope } from './host-scope';
import { endLoginHold, holdForLogin } from '../login-hold';
import { RELOG_GATE, RELOG_REOPEN, setRelogHook } from './relog';
import { appendShopSeen, noteShelf, shopSeenWatcher } from '../shop-seen';
import { trackLoginTriggers } from '../login-triggers';
import { stopWaits } from '../stop-hold';

const NO_GUARD_SCRIPT_RE = /^quest|microbot/i;
export const isNoGuardOpenScript = (scriptFile: string): boolean => NO_GUARD_SCRIPT_RE.test(basename(scriptFile));
const LIVE_GC_INTERVAL_MS = 10 * 60 * 1000;
let liveGcTimer: ReturnType<typeof setInterval> | null = null;
let cachedProtectByStyle: ReturnType<typeof import('../prayer-guard').protectByStyle> | null = null;
let cachedNpcHunters: ReturnType<typeof import('../../../knowledge/src/npc-hunters').npcHunters> | null = null;
let cachedNpcThreats: ReturnType<typeof import('../../../knowledge/src/npc-threat').npcThreats> | null = null;
let cachedSharedLootTables: ReturnType<typeof import('../loot').sharedLootTables> | null = null;
let cachedDanger: ReturnType<typeof import('../randomevents').loadDanger> | null = null;

/** Preloads static JSON/content tables once per supervisor/pool process so individual bot logins do not stall. */
export async function warmStaticBotTables(): Promise<void> {
    const [prayerMod, attackStylesMod, huntersMod, threatsMod, { sharedLootTables }, randomEventsMod] = await Promise.all([
        import('../prayer-guard'),
        import('../../../knowledge/src/npc-attack-styles'),
        import('../../../knowledge/src/npc-hunters'),
        import('../../../knowledge/src/npc-threat'),
        import('../loot'),
        import('../randomevents'),
    ]);
    cachedProtectByStyle ??= prayerMod.protectByStyle(attackStylesMod.npcAttackStyles());
    cachedNpcHunters ??= huntersMod.npcHunters();
    cachedNpcThreats ??= threatsMod.npcThreats();
    cachedSharedLootTables ??= sharedLootTables();
    cachedDanger ??= randomEventsMod.loadDanger();
}

function ensureLiveGcTimer(): void {
    if (liveGcTimer || process.env.SIM_LOCKSTEP === '1') return;
    const timer = setInterval(() => { Bun.gc(false); }, LIVE_GC_INTERVAL_MS);
    (timer as { unref?: () => void }).unref?.();
    liveGcTimer = timer;
}

function samePackSnapshot(prev: readonly { id: number; count: number }[], raw: readonly any[] | undefined): boolean {
    if (!raw?.length) return prev.length === 0;
    let count = 0;
    for (let i = 0; i < raw.length; i++) {
        const cur = raw[i];
        if (!cur) continue;
        if (count >= prev.length || prev[count]!.id !== cur.id || prev[count]!.count !== (cur.count ?? 1)) return false;
        count++;
    }
    return count === prev.length;
}

function sameWornSnapshot(prev: readonly number[], raw: readonly any[] | undefined): boolean {
    if (!raw?.length) return prev.length === 0;
    let count = 0;
    for (let i = 0; i < raw.length; i++) {
        const item = raw[i];
        if (!item) continue;
        if (count >= prev.length || prev[count] !== item.id) return false;
        count++;
    }
    return count === prev.length;
}

// The promise is the cache: bots of one process that ask at the same time share one build of the area labels.
let world: Promise<World> | null = null;
export function getWorld(): Promise<World> {
    world ??= (async (): Promise<World> => {
        const { createWorld, rsPathLength } = await import('../world');
        // getWorld sets offThread: true, so route planning always runs off the main thread; keep lazyLabels true
        // so neither hosted pools nor standalone bots block the event loop constructing WASM/mapAreas eagerly.
        return { ...createWorld({ pathLength: await rsPathLength({ lazyLabels: true }) }), offThread: true };
    })().catch((e) => {
        world = null;
        throw e;
    });
    return world;
}

export function accountOf(s: Session): Account {
    registerRouteActor(s.sdk, s.client);
    return accountForSdk(s.sdk);
}

// `opts.log` receives the START and LOGOUT lines; the bot host (host.ts) passes a per-bot log. Default console.log.
// `opts.record` names the worker script and its arguments for the run record (tick-record.ts); the bot host passes
// the hosted script, a standalone worker uses its own process arguments.
export async function openBot(name: string, opts: OpenBotOptions = {}): Promise<Session> {
    if (executionContext.getStore()?.signal.aborted) return new Promise(() => {});
    // Before the first await: in an await, another account of this process can play one more tick.
    holdForLogin(name, () => accountOnline(name));
    // An in-process runner in a bot host routes this account's logins through the host's own openBot, so the host
    // tracks the session and logs it out when the runner ends. The hook is lifted for the call it makes back here.
    const hook = openHooks.get(name.toLowerCase());
    if (hook) { openHooks.delete(name.toLowerCase()); try { return await hook(name, opts); } finally { openHooks.set(name.toLowerCase(), hook); endLoginHold(name); } }
    // A helper module's openBot() inside a bot host goes through its hosted bot (host-scope.ts), which tracks and
    // logs out the session. The host's own call passes a log, so it reaches the login below.
    if (opts.log === undefined) { const hosted = currentHostedScope(); if (hosted) return hosted.openBot(name, opts); }
    // A replay (replay.ts) serves its recorded accounts through hooks and never logs in for real.
    if (process.env.REPLAY_ONLY === '1') throw new Error(`replay has no record for ${name}; it never logs in`);
    const { assertSideOwns, loadOwners } = await import('../fleet');
    // Never log in an account the other fleet side owns (fleet/owners.json): two machines would fight over it.
    assertSideOwns(name);
    const log = opts.log ?? ((l: string) => console.log(l));
    // Practice/test credentials live under .practice/sim/bots/<name>/bot.env and only connect locally;
    // live fleet accounts read vendor/rs-sdk/bots/<name>/bot.env (populated from fleet-vault.ts when missing).
    const simEnvPath = join(simBotsDir(repoRoot), name, 'bot.env');
    const vendorEnvPath = join(repoRoot, 'vendor', 'rs-sdk', 'bots', name, 'bot.env');
    let envPath = vendorEnvPath;
    if (existsSync(simEnvPath)) {
        envPath = simEnvPath;
    } else {
        const { ensureCredential } = await import('../fleet-vault');
        ensureCredential(name);
    }
    const env = readFileSync(envPath, 'utf8');
    const password = env.match(/^PASSWORD=(.*)$/m)?.[1]?.trim();
    if (!password) throw new Error(`no PASSWORD in bots/${name}/bot.env`);
    const server = serverFromEnv(env);
    const localServer = isLocalServer(server);
    if (envPath === simEnvPath && !localServer) {
        throw new Error(`refusing to connect sim bot ${name} to non-local server ${server}`);
    }
    assertServerAllowed(server);
    if (!localServer) {
        const { assertLiveWorkerReleaseAsync } = await import('../worker-release');
        await assertLiveWorkerReleaseAsync(server);
    }
    const trade = opts.trade;
    const scriptFile = opts.record?.script ?? process.argv[1] ?? '';
    const prayerGuardOn = process.env.PRAYER_GUARD !== '0';
    const eatGuardOn = process.env.EAT_GUARD !== '0' && !isNoGuardOpenScript(scriptFile);
    const [
        { connectInProcess },
        { ledgerKeep, ledgerScriptId, startLedger, stalled },
        { GUARD_VALUE, recordRun, sellsItems, sharedLootTables },
        { createTickRecorder },
        { startStatus, activeStatusPhase, declaredWait },
        { FLEE_HP, appendDeathAlert, damageLog, deathAlert, deathLine, deathRecord, recoverDeath },
        fleetLeaseMod,
        prayerMod,
        attackStylesMod,
        huntersMod,
        threatsMod,
        opponentMod,
        eatGuardMod,
        { hpFloorOf, isPvpWorkerScript },
    ] = await Promise.all([
        import('../inprocess'),
        import('../ledger'),
        import('../loot'),
        import('../tick-record'),
        import('../status'),
        import('../death-recovery'),
        !localServer ? import('../fleet-lease') : Promise.resolve(null),
        prayerGuardOn ? import('../prayer-guard') : Promise.resolve(null),
        prayerGuardOn ? import('../../../knowledge/src/npc-attack-styles') : Promise.resolve(null),
        prayerGuardOn ? import('../../../knowledge/src/npc-hunters') : Promise.resolve(null),
        prayerGuardOn ? import('../../../knowledge/src/npc-threat') : Promise.resolve(null),
        prayerGuardOn ? import('../opponent') : Promise.resolve(null),
        eatGuardOn ? import('../eat-guard') : Promise.resolve(null),
        import('../hp-floor'),
    ]);
    // The prayer guard reads its NPC tables before the connection because the first read can be slow. A
    // connected client that does not answer holds the tick of a lockstep world for every other client.
    const guardTables = prayerGuardOn
        ? {
            protect: (cachedProtectByStyle ??= prayerMod!.protectByStyle(attackStylesMod!.npcAttackStyles())),
            hunters: (cachedNpcHunters ??= huntersMod!.npcHunters()),
            npcThreats: (cachedNpcThreats ??= threatsMod!.npcThreats()),
        }
        : null;
    // The loot job reads the item tables and the hunting NPCs: read them here too, for the same reason.
    const events = process.env.RANDOM_EVENTS !== '0', lootOn = process.env.LOOT_WATCH !== '0' && !recordRun(name);
    // On a death the bot first runs back for its items (packages/core/src/death-recovery.ts) while the watcher holds
    // the script; the session then ends as a death, as before. DEATH_RECOVERY=0 turns it off; a record run never runs it.
    const deathOn = process.env.DEATH_RECOVERY !== '0' && !recordRun(name);
    // The value guard keeps a held stack worth GUARD_VALUE coins from a drop, a sale or an alch (randomevents.ts
    // `guard`). VALUE_GUARD=0 turns it off; a record run and a script that sells, alchs or trades on purpose get none.
    const guardOn = process.env.VALUE_GUARD !== '0' && !recordRun(name) && !sellsItems(scriptFile);
    // The flee guard (randomevents.ts `flee`): at its flee line (the larger of FLEE_HP of the maximum Hitpoints and
    // two estimated hits of the attacker) or less, with no PLAIN_FOOD in the pack, the bot runs
    // out of the attacker's reach and the session ends there instead of in a death. FLEE_GUARD=0 turns it off; a record
    // run and a PvP script (it fights on purpose at low Hitpoints) get none.
    const fleeOn = process.env.FLEE_GUARD !== '0' && !recordRun(name) && !isPvpWorkerScript(scriptFile);
    const needRandomEvents = events || lootOn || deathOn || guardOn || fleeOn;
    const randomEventsMod = needRandomEvents ? await import('../randomevents') : null;
    const lootTables = lootOn ? (cachedSharedLootTables ??= sharedLootTables()) : null;
    const dangerTable = (lootOn || deathOn) ? (cachedDanger ??= randomEventsMod!.loadDanger()) : undefined;
    const fleetLeaseAllowsWorker = fleetLeaseMod?.fleetLeaseAllowsWorker;
    const s = await connectInProcess({
        name, password, server, ...(trade ? {
            trade: { ...trade, check: srv => { assertSideOwns(name); trade.check(srv); } },
        } : {}),
        ...(opts.allowTradePartners?.length ? { allowTradePartners: opts.allowTradePartners } : {}),
        ...(opts.patientClaim ? { patientClaim: true } : {}),
    });
    try {
        await awaitBotReady(s, log);
    const p = s.sdk.getState()!.player!;
    // Life fields copied while connected: after a disconnect the state's player is no evidence of a death (a run
    // whose logout timed out ended the next login, and the stale player read as a new life).
    const life = (q: any) => q ? { isDead: q.isDead, respawnCount: q.respawnCount, lifeId: q.lifeId } : undefined;
    let born: LifeFields = life(p);
    let lastLife: LifeFields = born, deathSeen = false;
    s.lifecycle?.record('ready', `${p.worldX} ${p.worldZ} ${p.level}`);
    sessionLogs.set(s, log);
    log(`START ${p.worldX} ${p.worldZ} ${p.level}`);
    // The worker release and script identity of this run: tools/tick-waste.ts counts each run under the script and code it ran.
    const scriptId = ledgerScriptId(scriptFile, opts.record?.argv ?? process.argv.slice(2), name);
    log(releaseLine(process.env.WORKER_RELEASE, scriptId));
    // On the lockstep practice engine: the time from the start of the worker process to its login, for the bench.
    if (process.env.SIM_LOCKSTEP === '1') log(`BOOT ${Math.round(performance.now())} ms from process start to login`);
    const record = createTickRecorder({
        account: name, server, script: opts.record?.script ?? process.argv[1] ?? 'unknown',
        argv: opts.record?.argv ?? process.argv.slice(2), startedAt: Date.now(),
    });
    if (record && s.record) { s.record(record); records.set(s, record); }
    // Every session keeps a tick ledger (packages/core/src/ledger.ts); finish() prints it.
    // The ledger tracks dispatched SDK actions directly and also consults the random-event gate when active.
    const stallLimit = stallTicksNow();
    const trace = localServer && process.env.BENCH_TRACE && process.env.IRONMAN_LIVE_STAGE === '1'
        ? join(process.env.BENCH_TRACE, `${basename(name)}-${Date.now()}-${process.pid}.ticks`) : null;
    // A route-chain --set BENCH_TRACE names a folder that no step makes.
    if (trace) mkdirSync(process.env.BENCH_TRACE!, { recursive: true });
    const led = startLedger(
        s as any,
        () => randomEvents.get(s)?.lastAction() ?? null,
        ledgerKeep(stallLimit),
        { script: scriptId, phase: () => activeStatusPhase(name), fromLogin: true,
            trace: trace ? block => { appendLog(trace, block); } : undefined },
    );
    attachLedger(s, led);
    // Random events (dryad, genie, lost axe...) and valuable ground items share one watcher (packages/core/src/randomevents.ts,
    // packages/core/src/loot.ts). RANDOM_EVENTS=0 turns the events off and LOOT_WATCH=0 the pickup; a record run never loots.
    // Death recovery needs the watcher's gate too: it starts the watcher with events and loot off.
    const ownerFriends = (lootTables || guardTables) ? new Set(loadOwners().keys()) : null;
    if (events || lootTables || deathOn || guardOn || fleeOn) {
        randomEvents.set(s, randomEventsMod!.watchRandomEvents(s, {
            events,
            flee: fleeOn ? {
                hp: FLEE_HP,
                plannedLowHp: () => hpFloorOf(s)?.isPlannedLowHp() ?? false,
                holdsFood: () => hpFloorOf(s)?.holdsQuestFood() ?? false,
                onSafe: detail => {
                    // A timeout or the loss of every flee tile also ends the session: it is a failed flee, not a safe one.
                    log(`FLEE_GUARD ${/^\S+ (timeout|no-tile) /.test(detail) ? 'fail' : 'safe'} ${detail} bot=${name}`);
                    if (!stopping && !settling.has(s)) { stopping = true; stop(`fled at low hitpoints: ${detail}`); }
                },
            } : null,
            guard: guardOn ? { tables: (cachedSharedLootTables ??= sharedLootTables()), minValue: GUARD_VALUE } : null,
            loot: lootTables ? {
                tables: lootTables, name,
                friends: ownerFriends!,
                reserved: () => (s as { questReserved?: Record<number, number> }).questReserved ?? {},
            } : null,
        }));
    }
    // Prayers and protection from NPCs and Wilderness players (packages/core/src/prayer-guard.ts); PRAYER_GUARD=0
    // turns the guard off, PRAYER_OFFENCE=0 turns its Strength and Attack prayers off.
    if (guardTables) {
        const rivalStyles = new prayerMod!.RivalStyles();
        prayerGuards.set(s, prayerMod!.startPrayerGuard(s, {
            log: line => log(`${line} bot=${name}`),
            ...(process.env.PRAYER_GUARD_TRACE === '1' ? { trace: log } : {}),
            ...guardTables,
            offence: process.env.PRAYER_OFFENCE !== '0',
            atLogin: true,
            melee: st => opponentMod!.wornWeaponStyle((st?.equipment ?? []).find((i: any) => i.slot === 3)?.id) === 'melee',
            players: {
                ignore: ownerFriends!,
                style: q => { const seen = opponentMod!.readOpponents(s.client).find(v => v.index === q.index); return rivalStyles.of(q, seen ? opponentMod!.wornWeaponStyle(seen.worn.rhand) : null, s.tick()); },
            },
        }));
    }
    // Eats plain food in a fight when Hitpoints are low and damage arrives (packages/core/src/eat-guard.ts);
    // EAT_GUARD=0 turns the guard off. A script whose basename starts with `quest` or contains `microbot` gets no
    // guard at login: a fish can be a quest item there, or the script counts each piece of its food.
    // `aio-quester.ts` keeps the guard active during quest-sweep travel/gathering (it respects `questReserved`) and
    // hands off cleanly when `sweepPreset` / `openQuest` calls `holdSessionEater(s.sdk)`.
    // It starts after the prayer guard: its tick callback then counts the prayer inputs of the tick before it sends.
    // quest-sweep marks the edible quest items on the session (questReserved); the guard never eats those.
    if (eatGuardMod) {
        eatGuards.set(s, eatGuardMod.startEatGuard(s, {
            log: line => log(`${line} bot=${name}`),
            reserved: () => (s as { questReserved?: Record<number, number> }).questReserved ?? {},
        }));
    }
    // Any bot stops cleanly when .practice/stop-<name> appears (checked every 25 ticks): a script that never checks
    // it (seen: fishing30 under the supervisor) still logs out in game.
    let stopTicks = 0;
    let stopping = false;
    let lastAlive: DeathSnapshot | null = null;
    let lastAliveInvVer = -1;
    let lastHpVal: number | undefined, lastMaxHpVal: number | undefined;
    const lastHpText = () => (lastHpVal !== undefined ? `${lastHpVal}/${lastMaxHpVal}` : '?');
    // The damage of the last ticks, by source, for the DEATH line (death-recovery.ts damageLog).
    const damage = damageLog();
    const stop = (reason: string) => void (opts.onStop ? opts.onStop(s, reason) : finish([s], false, reason));
    // The session's HP floor (packages/core/src/hp-floor.ts) was installed when the session opened; here it gets this
    // run's log, stop and quest reserve. Its stop prints `RESULT fail stop=hp-floor ...`. While the flee guard's job
    // moves the player the floor lets it walk; to walk itself it stops the watcher and that job.
    const floor = hpFloorOf(s);
    if (floor) {
        floor.configure({
            log,
            stop: reason => { if (stopping || settling.has(s)) return false; stopping = true; stop(reason); return true; },
            reserved: () => (s as { questReserved?: Record<number, number> }).questReserved ?? {},
            fleeActive: () => randomEvents.get(s)?.busy() ?? false,
            takeOver: () => randomEvents.get(s)?.stop(),
        });
        floor.reattach();
    }
    // A live death also goes to .practice/alerts.jsonl (death-recovery.ts deathAlert), so it alerts with no monitor running.
    const logDeath = () => {
        const cause = damage.cause();
        if (lastAlive) deathRecords.set(s, deathRecord(lastAlive, cause, s.sdk.getState()?.player?.combatLevel ?? 0));
        const line = `${deathLine(lastAlive, lastHpText(), cause, scriptFile)} bot=${name}`;
        log(line);
        if (deathNeedsAlert(localServer, lastAlive?.at ?? null, opts.plannedDeath)) appendDeathAlert(repoRoot, deathAlert(name, line, Date.now()));
    };
    // Read at each check: a session that the live runner carries into the next stage takes that stage's limit
    // (plan-stages.ts stageGameplay; a partner stage waits on its partner longer than a solo stage may stand).
    let stallFrom = -Infinity;
    const stopCheckOpts = {
        died: false,
        stopTicks: 0,
        stallTicks: stallLimit,
        stopFile: () => localServer ? hasSimStopFile(name, repoRoot) : hasStopFile(name, repoRoot),
        leaseLost: () => !localServer && !fleetLeaseAllowsWorker!(repoRoot),
        stalled: () => {
            // A declared wait (planned-wait.ts) is no stall, and the window starts again after it.
            if (declaredWait(name, s.tick())) stallFrom = s.tick();
            return s.tick() - stallFrom >= stallTicksNow() && stalled(led.rows, stallTicksNow());
        },
        held: (reason: string) => stopWaits(s, reason),
    };
    const continueAfterDeath = opts.continueAfterDeath === true;
    // Every shop open prints its whole shelf and joins the shop's open record (shop-seen.ts), stocked or not.
    const shopSeen = shopSeenWatcher(name);
    let stopWhy = '';
    const overdue = (opts.stopLimit ?? !opts.onStop) ? stopGuard(s, { stopping: () => stopping || settling.has(s), why: () => stopWhy || 'settle', ended: stop, log }) : () => {};
    s.onTick(() => {
        overdue();
        const st = s.sdk.getState();
        const seen = shopSeen(st?.shop, st?.tick ?? 0);
        noteShelf(name, st?.shop);
        if (seen) {
            log(`SHOP_SEEN ${JSON.stringify(seen)}`);
            try { appendShopSeen(server, seen, repoRoot); } catch { /* the record is advice; a full disk must not stop the bot */ }
        }
        const pNow = st?.player;
        if (pNow) {
            if (!lastLife || lastLife.isDead !== pNow.isDead || lastLife.respawnCount !== pNow.respawnCount || lastLife.lifeId !== pNow.lifeId) {
                lastLife = { isDead: pNow.isDead, respawnCount: pNow.respawnCount, lifeId: pNow.lifeId };
            }
        }
        let died = false;
        let announce = false;
        const unseen = !sessionDied(born, lastLife) && unseenDeath(lastAlive?.at, pNow, st?.tick ?? 0, () => st?.gameMessages);
        // The recovery waits for a new life of the state, and none comes.
        if (unseen && lastAlive) lastAlive.lifeId = undefined;
        if (unseen || sessionDied(born, lastLife)) {
            const step = deathStep(born, lastLife, continueAfterDeath, deathSeen, unseen);
            died = step.died;
            born = step.born;
            deathSeen = step.seen;
            announce = step.announce;
        } else {
            deathSeen = false;
        }
        damage.read(st, s.client);
        if (announce) logDeath();
        if (!died && pNow && !pNow.isDead) {
            lastHpVal = pNow.hp;
            lastMaxHpVal = pNow.maxHp;
            const invVer = typeof (s.client as { invVersion?: unknown } | undefined)?.invVersion === 'number'
                ? (s.client as { invVersion: number }).invVersion
                : -1;
            if (lastAlive) {
                lastAlive.tick = st.tick ?? 0;
                lastAlive.at.x = pNow.worldX;
                lastAlive.at.z = pNow.worldZ;
                lastAlive.at.level = pNow.level ?? 0;
                lastAlive.lifeId = pNow.lifeId;
                if (deathOn && (invVer < 0 || invVer !== lastAliveInvVer)) {
                    if (!samePackSnapshot(lastAlive.pack, st.inventory)) {
                        lastAlive.pack = (st.inventory ?? []).filter(Boolean).map((i: any) => ({ id: i.id, count: i.count ?? 1 }));
                    }
                    if (!sameWornSnapshot(lastAlive.worn, st.equipment)) {
                        lastAlive.worn = (st.equipment ?? []).filter(Boolean).map((i: any) => i.id);
                    }
                    lastAliveInvVer = invVer;
                }
            } else {
                lastAlive = {
                    tick: st.tick ?? 0,
                    at: { x: pNow.worldX, z: pNow.worldZ, level: pNow.level ?? 0 },
                    lifeId: pNow.lifeId,
                    pack: deathOn ? (st.inventory ?? []).filter(Boolean).map((i: any) => ({ id: i.id, count: i.count ?? 1 })) : [],
                    worn: deathOn ? (st.equipment ?? []).filter(Boolean).map((i: any) => i.id) : [],
                };
                if (deathOn) lastAliveInvVer = invVer;
            }
        }
        stopTicks += died ? 0 : 1;
        let reason: string | null = null;
        if (died || stopTicks % 25 === 0) {
            stopCheckOpts.died = died;
            stopCheckOpts.stopTicks = stopTicks;
            ({ reason, stopTicks } = stopStep(stopCheckOpts));
        }
        if (!stopping && !settling.has(s) && reason) {
            stopping = true;
            stopWhy = reason;
            if (reason === 'died') logDeath();
            const watch = randomEvents.get(s), at = lastAlive ? { ...lastAlive, at: { ...lastAlive.at } } : null;
            if (reason !== 'died' || !deathOn || !watch || !at) { stop(reason); return; }
            // The walker's world loads during the respawn wait, not after it.
            const worldReady = getWorld();
            // Outside the worker's scope: a wait in a stopped scope never ends, and the settle waits for this recovery.
            const run = outsideWorker(() => watch.exclusive(() => recoverDeath(s, at, {
                walk: async (to, signal, ticks) => (await import('../walk')).goTo(s, await worldReady, to, accountOf(s), { legTimeoutTicks: ticks, signal }),
                tables: (cachedSharedLootTables ??= sharedLootTables()), danger: (dangerTable ?? (cachedDanger ??= randomEventsMod!.loadDanger())), friends: new Set(loadOwners().keys()), log: line => log(`${line} bot=${name}`),
            }))).catch(e => { log(`DEATH_RECOVERY error ${String(e)} bot=${name}`); return 'error'; });
            deathRecoveries.set(s, run);
            void run.then(() => {
                const record = deathRecords.get(s), now = s.sdk.getState()?.player;
                if (record && now && !now.isDead && now.maxHp > 0) {
                    record.respawnHp = now.hp;
                    log(`DEATH_RESPAWN hp=${now.hp}/${now.maxHp} bot=${name}`);
                }
                if (!isForcedOut(s)) stop(reason);
            });
        }
    });
    // A tick stream that stops arriving without a disconnect (tick-stall.ts) ends the session on the clock.
    attachTickStallWatch(s, reason => {
        if (stopping || settling.has(s)) return;
        stopping = true;
        void (opts.onStop ? opts.onStop(s, reason) : finish([s], false, reason));
    });
    attachKittenBox(s);
    attachQuestPoints(s, log);
    // A stand (session-stand.ts): the ticks go on, the bot's accepted commands get no answer. Live stands ended in a
    // disconnect after 28-48 ticks; the watch ends the session the same way after STAND_TICKS.
    attachStandWatch(s, reason => {
        if (stopping || settling.has(s)) return;
        stopping = true;
        log(`STAND ${reason} bot=${name}`);
        void (opts.onStop ? opts.onStop(s, reason) : finish([s], false, reason));
    });
    // Live status for the dashboard (packages/dashboard).
    const status = startStatus(
        s as any,
        server,
        led.counts,
        () => led.rows.slice(-300).map(r => r.kind === 'inventory' ? 'v' : r.kind[0]).join(''),
        { tickStats: () => led.snapshot(), env: currentHostedScope()?.env },
    );
    statuses.set(s, status);
    s.bankView = status.bankView;
    s.bankNamedView = status.bankNamedView;
    // Which login-only timers this login started (login-triggers.ts): a script relogs for a trigger the login missed.
    trackLoginTriggers(s);
    // No more game ticks arrive after disconnect. End a script waiting on them
    // through its own session owner, while planned logout/stop keeps its result.
    watchUnexpectedEnd(s, () => settling.has(s), () => stopping, lost => {
        const died = sessionDied(born, lastLife), detail = died ? 'died' : lost;
        if (died) s.lifecycle?.record('died'); // session-lifecycle.ts droppedSessionAt: no login window after a death.
        return opts.onSessionEnd ? opts.onSessionEnd(s, detail) : finish([s], false, detail);
    });
    if (process.env.SIM_LOCKSTEP !== '1') {
        ensureLiveGcTimer();
    }
    // A relog (relog.ts) logs in again with the same options, so the script's stop callbacks follow the new session.
    setRelogHook(s, RELOG_REOPEN, () => openBot(name, opts));
    if (!localServer) setRelogHook(s, RELOG_GATE, async () => (await import('../worker-release')).assertLiveWorkerReleaseAsync(server));
    return s;
    } catch (err) {
        stopSessionMonitors(s);
        await logoutSession(s).catch(() => undefined);
        await closeWithin([s], 3000).catch(() => undefined);
        throw err;
    }
}
