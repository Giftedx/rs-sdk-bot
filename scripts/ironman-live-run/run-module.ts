// Runs one strict Ironman stage module against a live or bench session, honors graceful-abort.flag, enforces
// OwnKillLootGuard, and prints STAGE_STATE and STAGE_RECEIPT right before logout.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { loginAfterDrop as LoginAfterDrop, OpenBotOptions } from '../../packages/core/src/bot';
import type { Session } from '../../packages/core/src/inprocess';
import { ironmanGroundRules } from '../../packages/core/src/ironman-ground';
import { hasIronmanGroundGate, isProtectedIronmanName, onGroundOp } from '../../packages/core/src/ironman-ground-gate';
import { hasIronmanLossGate } from '../../packages/core/src/ironman-loss-gate';
import { startIronmanSentinel, type IronmanSentinel } from '../../packages/core/src/ironman-sentinel';
import { accountServer, fetchIronmanStatus, ironmanStatusUrl, markLegacyIronman, type IronmanStatus } from '../../packages/core/src/ironman-status';
import { attachIronmanRetaliateGuard } from '../../packages/core/src/ironman-pvp';
import { attachIronmanShopGuard } from '../../packages/workers/src/market/ironman-shop-guard';
import { attachOwnKillLootGuard } from '../../packages/core/src/loot';
import { advancePracticeShops, practiceShopSnapshot, restorePracticeShops, writePracticeShops } from '../../packages/core/src/shop-memory';
import { stopWaits } from '../../packages/core/src/stop-hold';
import { isLocalServer } from '../../packages/core/src/localserver';
import { droppedSessionAt } from '../../packages/core/src/session-lifecycle';
import { LIVE_TICK_MS } from '../../packages/core/src/websocket-proxy';
import { readStatusFile } from '../../packages/core/src/practice-paths';
import { questFlags, questJournalNames } from '../../packages/core/src/quest-status';
import { statusFileFor, type PlanRowRunResult } from './plan-row-live';
import { allStageTables, PLAN_ROW_SCRIPT, STAGE_GUARDS, STAGED_HELPER, stagedHelperEnv, stageGameplay, stageProfile, planStages, assertStageGuards } from './plan-stages';
import type { OpenQuestOpts, QuestCtx, RunnerContext } from './session-safety';
import { STAGE_OUTPUTS_ENV, withEnvOutputs } from './contested-defer';
import { buildReceipt, lastReceiptState, sourceRevisionAsync, stageDrift, stageForScript, type SourceRevision, type StageDef, type StageReceipt, type StageState } from './stage-receipt';
import { abortFlagPath, plannedLowHpPath } from './live-flags';
import { liveHold } from './owner-hold';
import { ROW_DEATH_ENV } from './repeat-failure';

export type { OpenQuestFn, OpenQuestOpts, QuestCtx, RunnerContext } from './session-safety';

import { SKILL_NAMES as SDK_SKILLS } from '../../vendor/rs-sdk/server/webclient/src/bot/types';

const SKILL_NAMES = SDK_SKILLS.filter(name => !/^Stat\d+$/.test(name));

const ROOT = resolve(import.meta.dir, '..', '..');
// live-runner.ts writeReceipt appends each stage receipt here; the first login of a stage compares against the last.
const RECEIPTS_FILE = resolve(ROOT, '.practice', 'ironman-live-run', 'receipts', 'receipts.jsonl');

function flagValue(args: readonly string[], flag: string): string | undefined {
    const idx = args.indexOf(flag);
    if (idx < 0) return undefined;
    const val = args[idx + 1];
    if (!val || val.startsWith('--')) throw new Error(`Missing value for ${flag}`);
    return val;
}

function sumQp(q: Pick<QuestCtx, 's'>): { qp: number; completed: string[]; started: string[] } {
    const flags = questFlags(q.s.client) ?? [];
    const completed = flags.filter(f => f.state === 'complete').map(f => f.name);
    const started = flags.filter(f => f.state === 'started').map(f => f.name);
    return { qp: questPointsOf(completed), completed, started };
}

/** Quest points of complete quests by journal name (knowledge/quests.json). */
function questPointsOf(completed: readonly string[]): number {
    const questsJson = JSON.parse(readFileSync(join(ROOT, 'knowledge', 'quests.json'), 'utf8')) as Array<{ folder: string; questPoints: number }>;
    const folderToQp = new Map(questsJson.map(e => [e.folder, e.questPoints]));
    const journalMap = questJournalNames(ROOT);
    const nameToQp = new Map<string, number>();
    for (const [folder, jName] of journalMap.entries()) {
        const val = folderToQp.get(folder);
        if (typeof val === 'number') nameToQp.set(jName.toLowerCase(), val);
    }
    let qp = 0;
    for (const name of completed) qp += nameToQp.get(name.toLowerCase()) ?? 0;
    return qp;
}

/**
 * The STAGE_STATE of a row that logged in nothing (plan-row-live.ts PlanRowRunResult.offline), from the account's
 * status file (packages/core/src/status.ts): skill XP, the complete quests, and the items in the pack, worn and in the
 * bank. Undefined when the file is of another account or has no skills.
 */
export function stageStateFromStatus(raw: unknown, account: string, qpOf: (completed: readonly string[]) => number = questPointsOf): StageState | undefined {
    const row = raw as { name?: unknown; skills?: unknown; quests?: unknown; inventory?: unknown; equipment?: unknown; bank?: unknown } | null;
    if (typeof row?.name !== 'string' || row.name.toLowerCase() !== account.toLowerCase() || !Array.isArray(row.skills)) return undefined;
    const xpOf = new Map((row.skills as { name?: unknown; xp?: unknown }[]).map(k => [k.name, k.xp]));
    const skills: Record<string, number> = {};
    for (const name of SKILL_NAMES) {
        const xp = xpOf.get(name);
        if (typeof xp !== 'number') return undefined;
        skills[name] = xp;
    }
    const quests = (Array.isArray(row.quests) ? row.quests as { name?: unknown; state?: unknown }[] : [])
        .filter(q => q.state === 'complete' && typeof q.name === 'string').map(q => q.name as string);
    const items: Record<string, number> = {};
    for (const list of [row.inventory, row.equipment, row.bank]) {
        for (const i of Array.isArray(list) ? list as { name?: unknown; count?: unknown }[] : []) {
            if (typeof i?.name === 'string' && typeof i.count === 'number' && i.count > 0) items[i.name] = (items[i.name] ?? 0) + i.count;
        }
    }
    return { qp: qpOf(quests), completedQuests: quests.length, skills, source: 'STAGE_STATE', quests, items };
}

/**
 * Item name to count over the pack, the worn items and the bank. The bank is this session's own observation, or else
 * the last one the account's status file keeps across logins (packages/core/src/status.ts).
 */
export function heldItems(session: Session, statusRoot?: string): Record<string, number> {
    const items: Record<string, number> = {};
    const add = (rows: unknown) => {
        for (const i of Array.isArray(rows) ? rows : []) {
            const r = i as { name?: unknown; count?: unknown } | null;
            if (r && typeof r.name === 'string' && typeof r.count === 'number' && r.count > 0) items[r.name] = (items[r.name] ?? 0) + r.count;
        }
    };
    const st = session.sdk.getState() as { inventory?: unknown; equipment?: unknown } | null;
    add(st?.inventory);
    add(st?.equipment);
    const own = (session as { bankObservation?: () => { items: unknown } | null }).bankObservation?.();
    const named = own ? own.items : (session as { bankNamedView?: () => unknown }).bankNamedView?.();
    if (named) add(named);
    else {
        try {
            const row = readStatusFile(statusFileFor(session.name, statusRoot)) as { name?: string; bank?: unknown };
            if (row.name?.toLowerCase() === session.name.toLowerCase()) add(row.bank);
        } catch { /* no bank observation: the bank adds nothing */ }
    }
    return items;
}

export interface RunStageModuleOptions {
    args: readonly string[];
    profile?: ReturnType<typeof stageProfile>;
    session?: Session | null;
    keepSessionOpen?: boolean;
    beforeSettle?: (session: Session) => Promise<void>;
    onLine?: (line: string) => void;
    skipProcessHooks?: boolean;
    /** Each session the stage uses, as soon as it opens: a caller that owns the process hooks settles it on shutdown. */
    onSession?: (s: Session) => void;
    /** The graceful abort flag (default `.practice/ironman-live-run/graceful-abort.flag`). */
    abortFlagPath?: string;
    /** The root of the status file a row reads (plan-row-live.ts statusFileFor). Default: this checkout. */
    statusRoot?: string;
    /** Wall-clock poll of the abort flag, so the flag also works while the session sends no ticks (default 5 s). */
    abortPollMs?: number;
    /** Time the stage script gets to return after an abort settled its sessions before the stage ends without it (default 15 s). */
    abortGraceMs?: number;
    /** Logs sessions out (default session-safety.ts safeSettleSessions). */
    settleSessions?: (sessions: Session[], ok: boolean, detail: string) => Promise<boolean>;
    /**
     * The source revision of the stage receipt. Default: read at the stage start without blocking the event loop
     * (sourceRevisionAsync); the stage loads its modules then. A practice chain of one release reads it once.
     */
    source?: SourceRevision | Promise<SourceRevision>;
    /** The lost connection of an account (default: its session receipts and its live server). */
    drop?: (name: string) => DropLogin | null;
}

/** What a login needs to know of a lost connection (core bot/relog.ts loginAfterDrop). */
export type DropLogin = Pick<Parameters<typeof LoginAfterDrop>[0], 'droppedAt' | 'answers' | 'stopped' | 'now' | 'sleep'>;

export interface RunStageModuleResult {
    ok: boolean;
    session: Session | null;
    usedQuest: boolean;
    receipt?: StageReceipt;
    /** The row skipped every step without a login (PLAN_ROW_OFFLINE): no session settled, so none printed a RESULT line. */
    offline?: boolean;
}

/**
 * The RESULT line of a run that no session ended. chain.ts (a bench case or a swarm job) counts a step with no RESULT
 * line as failed: extra:curse-kit-row passed its receipt offline and the chain still failed with "no result".
 */
export function offlineResultLine(res: Pick<RunStageModuleResult, 'ok' | 'offline'>, script: string | undefined): string | undefined {
    return res.ok && res.offline ? `RESULT ok live ${script ?? 'stage'} complete offline` : undefined;
}

export async function runStageModule(opts: RunStageModuleOptions): Promise<RunStageModuleResult> {
    const args = [...opts.args];
    const scriptArg = flagValue(args, '--script');
    // The practice bench runs `bun <script> <bot> ...args`, so a first argument that is not a flag names the account.
    const positionalAccount = args[0] && !args[0].startsWith('--') ? args[0] : undefined;
    const account = flagValue(args, '--account') ?? positionalAccount ?? 'IrnBru';
    const alt = flagValue(args, '--alt');
    const isLoop = args.includes('--is-loop');
    const rowArg = flagValue(args, '--row');
    const emit = opts.onLine ?? ((line: string) => console.log(line));
    const abortFlag = opts.abortFlagPath ?? abortFlagPath(account);
    const abortGraceMs = opts.abortGraceMs ?? 15_000;

    if (!scriptArg) throw new Error('Missing --script <path>');
    const scriptPath = resolve(ROOT, scriptArg);
    if (!existsSync(scriptPath)) throw new Error(`Script not found: ${scriptPath}`);
    const stageAtStart = stageForScript(ROOT, scriptArg, process.env, args, allStageTables());
    const sourceAtStart: Promise<SourceRevision> | null = opts.source !== undefined
        ? Promise.resolve(opts.source)
        : stageAtStart
            ? sourceRevisionAsync(ROOT)
            : null;

    // Ensure stage modules never touch local practice .sav files.
    if (!process.argv.includes('--resume-save')) process.argv.push('--resume-save');
    // A live run never steps in lockstep. The practice bench (positional account) does, so it keeps both variables.
    if (!positionalAccount) {
        delete process.env.SIM_LOCKSTEP;
        delete process.env.SIM_DET;
    }
    // A legacy account has no Iron Man status to keep: its stage runs without the Iron Man guards. Read before the login.
    let ironStart: IronmanStatus | null = null;
    if (!positionalAccount && ironmanGroundRules()) {
        ironStart = await markLegacyIronman(account);
        emit(`IRONMAN_STAGE_STATUS ${JSON.stringify({ account, ironman: ironStart?.ironman ?? null, reason: ironStart?.reason ?? null, guards: ironmanGroundRules() })}`);
    }
    const ironServer = !positionalAccount && ironmanGroundRules() ? accountServer(account) : null;
    let sentinel: IronmanSentinel | null = null;

    const [
        { openBot: rawOpenBot, loggedOutBySettle, DROP_WINDOW_MS, gameHostAnswers, loginAfterDrop },
        { openQuest: rawOpenQuest },
        { safeSettleSessions: defaultSettleSessions, installSafeProcessHooks, toggleSessionHpFloor },
        scriptMod,
    ] = await Promise.all([
        import('../../packages/core/src/bot'),
        import('../../scripts/generated/quest-lib'),
        import('./session-safety'),
        import(pathToFileURL(scriptPath).href),
    ]);

    const runFn: ((ctx: RunnerContext, modOpts?: Record<string, unknown>) => Promise<unknown> | unknown) | null =
        typeof scriptMod.run === 'function'
            ? scriptMod.run
            : typeof scriptMod.default === 'function'
                ? scriptMod.default
                : null;
    if (!runFn) throw new Error(`Script ${scriptPath} must export run(ctx) or default(ctx)`);
    const safeSettleSessions = opts.settleSessions ?? defaultSettleSessions;

    const trackedSessions: Session[] = [];
    const trackedDisposers: Array<() => Promise<void>> = [];
    const abortTickUnsubs: Array<() => void> = [];
    if (!opts.skipProcessHooks) installSafeProcessHooks(() => trackedSessions);

    const setPlannedLowHp = (on: boolean): void => {
        try {
            if (on) writeFileSync(plannedLowHpPath(account), `${account}\n`);
            else rmSync(plannedLowHpPath(account), { force: true });
        } catch { /* the watcher then treats low HP as an emergency, which is the safe side */ }
    };
    const onExit = () => setPlannedLowHp(false);
    process.on('exit', onExit);

    let anomalyAbortPromise: Promise<void> | null = null;
    let settlePromise: Promise<boolean> | null = null;
    let mainHandlingExit = false;
    const activeAbort = (): Promise<void> | null => anomalyAbortPromise;

    const readAbortReason = (): string | null => {
        if (!existsSync(abortFlag)) return null;
        try {
            return readFileSync(abortFlag, 'utf8').trim() || 'graceful abort flag present';
        } catch {
            return 'graceful abort flag present';
        }
    };

    const settleAll = (okFlag: boolean, detail: string): Promise<boolean> => {
        if (settlePromise) {
            // The first stop can wait for a fight. A later one with another reason ends that wait (stop-hold.ts).
            for (const s of trackedSessions) stopWaits(s, detail);
            return settlePromise;
        }
        // The row passed, so a login that an earlier try of a step closed as failed does not fail it.
        const open = okFlag ? trackedSessions.filter(s => !loggedOutBySettle(s)) : trackedSessions;
        settlePromise = open.length > 0
            ? safeSettleSessions(open, okFlag, detail)
            : Promise.resolve(true);
        return settlePromise;
    };

    // An abort logs the sessions out, so a stage script that waits for a tick never returns. In-process (no process.exit)
    // the stage ends without it abortGraceMs after the abort settled.
    let abandonRun!: (err: Error) => void;
    const runAbandoned = new Promise<never>((_, reject) => { abandonRun = reject; });
    runAbandoned.catch(() => {});
    let abandonTimer: ReturnType<typeof setTimeout> | null = null;

    const startAnomalyAbort = (reason: string, exitIfUnattended: boolean): Promise<void> => {
        const msg = `LIVE_ANOMALY_ABORT: ${reason}`;
        if (anomalyAbortPromise) void settleAll(false, msg);
        else {
            anomalyAbortPromise = (async () => {
                try {
                    await settleAll(false, msg);
                } finally {
                    for (const origDispose of trackedDisposers) {
                        await origDispose().catch(() => {});
                    }
                }
            })();
            void anomalyAbortPromise.catch(() => {}).finally(() => {
                abandonTimer = setTimeout(() => {
                    abandonRun(new Error(`${msg} (stage script did not return within ${Math.round(abortGraceMs / 1000)}s after the abort settled its sessions)`));
                }, abortGraceMs);
                abandonTimer.unref?.();
            });
        }
        if (exitIfUnattended) {
            void anomalyAbortPromise
                .catch(() => {})
                .finally(() => {
                    if (!mainHandlingExit && !opts.skipProcessHooks) process.exit(1);
                });
        }
        return anomalyAbortPromise;
    };

    // It also reads the flag of an abort that waits for a fight: a danger there ends the wait.
    const readFlag = () => {
        const reason = readAbortReason();
        if (reason) void startAnomalyAbort(reason, !activeAbort());
    };

    const triggerAnomalyAbort = async (reason: string): Promise<never> => {
        await startAnomalyAbort(reason, false);
        throw new Error(`LIVE_ANOMALY_ABORT: ${reason}`);
    };
    const tradePartners = [account, ...(alt ? [alt] : [])];

    const attachSessionGuards = (s: Session) => {
        if (!trackedSessions.includes(s)) trackedSessions.push(s);
        opts.onSession?.(s);
        // An Iron Man stage keeps the guard on: a pickup of another player's drop ends Iron Man status for good.
        const protectedName = isProtectedIronmanName(account) && s.name.toLowerCase() === account.toLowerCase();
        if (process.env.OWN_KILL_LOOT_GUARD !== '0' || ironmanGroundRules() || protectedName) {
            attachOwnKillLootGuard(s, { log: emit });
        }
        if (protectedName || (ironmanGroundRules() && s.name.toLowerCase() === account.toLowerCase())) {
            attachIronmanShopGuard(s, { account, log: emit });
            const offRetaliate = attachIronmanRetaliateGuard(s, emit);
            void s.ended?.then(offRetaliate, offRetaliate);
            // Check the login's packet gates again on every carried main session. Practice never queries live status.
            const eligible = process.env.IRONMAN_ELIGIBLE === '1' || protectedName;
            if ((!positionalAccount || eligible) && !hasIronmanGroundGate(s.client)) {
                void startAnomalyAbort(`IRONMAN_NO_GROUND_GATE: Iron Man session ${account} has no ground gate`, true);
            }
            if (eligible && !hasIronmanLossGate(s.client)) {
                void startAnomalyAbort(`IRONMAN_NO_LOSS_GATE: Iron Man session ${account} has no loss gate`, true);
            }
            if (!positionalAccount) {
                if (ironServer && !sentinel) {
                    const url = ironmanStatusUrl(ironServer, account);
                    sentinel = startIronmanSentinel({
                        account,
                        atStart: ironStart,
                        read: () => fetchIronmanStatus(url),
                        log: emit,
                        onLost: (status, ops) => {
                            const reason = `IRONMAN_LOST_LIVE ${account} reason=${status.reason} lastGroundOps=${JSON.stringify(ops.slice(-5))}`;
                            try { writeFileSync(abortFlag, `${reason}\n`); } catch { /* the abort below still runs */ }
                            void startAnomalyAbort(reason, true);
                        },
                    });
                }
                const offOps = onGroundOp(s.client, e => sentinel?.noteGroundOp(e));
                void s.ended?.then(offOps, offOps);
            }
        }
        const ageShops = replayShops && s.name === account;
        // On lockstep practice runs, 2 game ticks pass in ~4 ms; bound the synchronous existsSync(abortFlag)
        // syscall to at most once per 250 ms wall time (live sessions still check every 2 ticks = 1.2 s).
        const abortTickMinMs = process.env.SIM_LOCKSTEP === '1' ? Math.min(opts.abortPollMs ?? 5_000, 250) : 0;
        let ticksSinceFlagCheck = 0;
        let lastFlagCheckAt = -Infinity;
        const off = s.onTick(() => {
            if (ageShops) advancePracticeShops(LIVE_TICK_MS);
            ticksSinceFlagCheck++;
            if (ticksSinceFlagCheck < 2) return;
            ticksSinceFlagCheck = 0;
            if (abortTickMinMs > 0) {
                const nowMs = Date.now();
                if (nowMs - lastFlagCheckAt < abortTickMinMs) return;
                lastFlagCheckAt = nowMs;
            }
            readFlag();
        });
        abortTickUnsubs.push(off);
    };

    if (opts.session) attachSessionGuards(opts.session);

    // The tick guard above reads the flag only while ticks arrive; this poll also reads it while none do.
    const abortPoll = setInterval(readFlag, opts.abortPollMs ?? 5_000);

    // The first login of a stage compares the account with the last stage receipt that holds a state. A gain there came
    // from a failed attempt of a stage (its LEDGER lines are in that stage's log) or from play outside this run, which
    // is in no stage log at all, though its logged-in ticks count on the boards. A carried session has no gap.
    let driftChecked = Boolean(opts.session);
    const reportDrift = (s: Session) => {
        try {
            const skills: Record<string, number> = {};
            for (const name of SKILL_NAMES) skills[name] = s.sdk.getSkillXp(name) ?? 0;
            const prev = lastReceiptState(RECEIPTS_FILE, account);
            const drift = stageDrift(prev, skills);
            if (drift) emit(`WARN STAGE_DRIFT ${JSON.stringify({ account, ...drift, sinceAt: prev?.finishedAt })}`);
        } catch (error) {
            emit(`WARN STAGE_DRIFT check failed: ${String(error).slice(0, 160)}`);
        }
    };

    const dropOf = (name: string): DropLogin | null => {
        const server = accountServer(name);
        if (!server) return null;
        return {
            droppedAt: () => droppedSessionAt(name, server),
            answers: () => gameHostAnswers(server),
            // The live holds do not apply to a practice account. Its own stop file ends the session after the login.
            stopped: () => isLocalServer(server) ? null : liveHold(account, alt),
        };
    };
    const trackedOpenBot = async (name: string = account, openOpts?: OpenBotOptions): Promise<Session> => {
        let s!: Session;
        const mergedOpts: OpenBotOptions = {
            ...openOpts,
            allowTradePartners: openOpts?.allowTradePartners ?? tradePartners,
            // The partner is the second bot of this process, which else gets one short claim window. The claim runs Git
            // off the event loop (fleetGitWindowAsync), so the main bot plays on while it waits.
            patientClaim: openOpts?.patientClaim ?? true,
        };
        // After a death the next login is the runner's decision (repeat-failure.ts ROW_DEATH_ENV), so it gets no window.
        const drop = process.env[ROW_DEATH_ENV] ? null : opts.drop?.(name) ?? dropOf(name);
        const droppedAt = drop?.droppedAt() ?? null;
        const inWindow = droppedAt !== null && (drop!.now ?? Date.now)() - droppedAt < DROP_WINDOW_MS;
        if (inWindow) {
            s = await loginAfterDrop({
                ...drop!,
                open: () => rawOpenBot(name, mergedOpts),
                stopped: () => readAbortReason() ?? drop!.stopped(),
                // Not in the stage log: its text would class a later failure of the row as a launch failure (isTransientStageFailure).
                log: line => console.warn(`[run-module] ${line} bot=${name}`),
            });
        } else for (let attempt = 1; ; attempt++) {
            try {
                s = await rawOpenBot(name, mergedOpts);
                break;
            } catch (err) {
                const msg = String(err instanceof Error ? err.message : err);
                if (
                    attempt >= 5
                    || readAbortReason()
                    || !/fleet swarm claim authority unavailable|ETIMEDOUT|GitCredentialManager/i.test(msg)
                ) {
                    throw err;
                }
                console.warn(`[run-module] transient claim error on ${name} (attempt ${attempt}/5), retrying in ${attempt * 4}s: ${msg.slice(0, 140)}`);
                await Bun.sleep(attempt * 4000);
            }
        }
        attachSessionGuards(s);
        // An abort that started while this login was pending settled the sessions it knew, not this one.
        const abortDuringOpen = activeAbort();
        if (abortDuringOpen) {
            await abortDuringOpen.catch(() => {});
            const reason = readAbortReason() ?? 'aborted during login';
            await safeSettleSessions([s], false, `LIVE_ANOMALY_ABORT: ${reason}`).catch(() => false);
            throw new Error(`LIVE_ANOMALY_ABORT: ${reason} (session ${name} opened after the abort and was logged out)`);
        }
        if (!driftChecked && name.toLowerCase() === account.toLowerCase()) {
            driftChecked = true;
            reportDrift(s);
        }
        return s;
    };

    let mainQuest: QuestCtx | undefined;
    const trackedOpenQuest = async (opts: OpenQuestOpts = {}): Promise<QuestCtx> => {
        const session = opts.session ?? await trackedOpenBot(opts.name ?? account);
        const baseCap = opts.cap ?? 10_000;
        const liveCap = isLoop ? Math.max(baseCap, 300_000) : Math.max(baseCap, baseCap * 2);
        const q = await rawOpenQuest({
            ...opts,
            session,
            keepAlive: opts.keepAlive ?? true,
            lumbridgeOk: opts.lumbridgeOk ?? true,
            cap: liveCap,
        });
        const origDispose = q.dispose.bind(q);
        trackedDisposers.push(origDispose);
        const origPlanLowHp = q.planLowHp.bind(q);
        q.planLowHp = (on: boolean) => {
            origPlanLowHp(on);
            setPlannedLowHp(on);
        };
        q.dispose = async () => {
            setPlannedLowHp(false);
            const pending = activeAbort();
            if (pending) await pending.catch(() => {});
            return await origDispose();
        };
        const origGuard = q.guard.bind(q);
        q.guard = async (label: string) => {
            const reason = readAbortReason();
            if (reason) await triggerAnomalyAbort(reason);
            await origGuard(label);
            const afterReason = readAbortReason();
            if (afterReason) await triggerAnomalyAbort(afterReason);
        };
        if ((opts.name ?? account) === account) mainQuest = q;
        return q;
    };

    const emitStageReceipt = async (preferredSession?: Session | null, offline = false): Promise<StageReceipt | undefined> => {
        const planned = stageForScript(ROOT, scriptArg, process.env, args, allStageTables());
        if (!planned) {
            emit(`STAGE_RECEIPT_SKIPPED ${JSON.stringify({ script: scriptArg, reason: 'not a stage in plan-stages.ts' })}`);
            return undefined;
        }
        const stage = withEnvOutputs(planned, process.env[STAGE_OUTPUTS_ENV]);
        const source = await (sourceAtStart ?? sourceRevisionAsync(ROOT));
        const q = mainQuest;
        const session = preferredSession ?? q?.s ?? trackedSessions.find(t => t.name === account) ?? trackedSessions[0];
        let state: StageState | undefined;
        if (session) {
            const skills: Record<string, number> = {};
            for (const name of SKILL_NAMES) skills[name] = session.sdk.getSkillXp(name) ?? 0;
            // sumQp reads only the session's quest journal, so a stage that opened no quest (all its quests done) still
            // reports its quest points.
            const quests = sumQp(q ?? { s: session });
            const items = heldItems(session, opts.statusRoot);
            state = { qp: quests.qp, completedQuests: quests.completed.length, skills, source: 'STAGE_STATE', quests: quests.completed, items };
            emit(`STAGE_STATE ${JSON.stringify({ stage: stage.id, account, qp: state.qp, completedQuests: state.completedQuests, skills, quests: quests.completed, items })}`);
        } else if (offline) {
            let raw: unknown = null;
            try { raw = readStatusFile(statusFileFor(account, opts.statusRoot)); } catch { /* no status: the receipt fails */ }
            state = stageStateFromStatus(raw, account);
            if (state) emit(`STAGE_STATE ${JSON.stringify({ stage: stage.id, account, from: 'status', qp: state.qp, completedQuests: state.completedQuests, skills: state.skills, quests: state.quests, items: state.items })}`);
        }
        const receipt = buildReceipt({
            stage, account, alt: alt ?? null, source, release: process.env.WORKER_RELEASE, exitCode: 0, state,
        });
        emit(`STAGE_RECEIPT ${JSON.stringify(receipt)}`);
        if (receipt.evaluation.short) emit(`WARN STAGE_SIDE_99_SHORT ${JSON.stringify({ stage: stage.id, account, short: receipt.evaluation.short })}`);
        if (!receipt.evaluation.pass) throw new Error(`stage ${stage.id} outputs not met: ${receipt.evaluation.missing.join('; ')}`);
        return receipt;
    };

    const forbiddenPresetUtil = new Proxy({}, {
        get(_, prop) {
            throw new Error(`presetUtil.${String(prop)} is disabled in live run-module`);
        },
    });

    const ctx: RunnerContext = {
        account,
        alt,
        portBase: 0,
        enginePort: 0,
        gatewayPort: 0,
        instance: 'live',
        discrepanciesFile: process.env.DISCREPANCIES_FILE || resolve(ROOT, '.practice', 'ironman-live-run', 'discrepancies-live.jsonl'),
        root: ROOT,
        stack: undefined,
        startStack: async () => { throw new Error('startStack is disabled on live'); },
        stopStack: async () => {},
        openBot: trackedOpenBot,
        openQuest: trackedOpenQuest,
        settle: async (sessions = trackedSessions, ok = true, detail = 'live runner settle') => {
            const settled = await safeSettleSessions(sessions, ok, detail);
            for (const s of sessions) {
                const i = trackedSessions.indexOf(s);
                if (i >= 0) trackedSessions.splice(i, 1);
            }
            return settled;
        },
        setHpFloor: (enabled: boolean, session?: Session) => {
            const targets = session ? [session] : trackedSessions;
            toggleSessionHpFloor(enabled, targets, s => ({
                log: line => emit(line),
                stop: reason => {
                    mainHandlingExit = true;
                    void settleAll(false, reason).finally(() => {
                        if (!opts.skipProcessHooks) process.exit(1);
                    });
                    return true;
                },
                reserved: () => (s as { questReserved?: Record<number, number> }).questReserved ?? {},
            }));
        },
        helpers: { sumQp },
        presetUtil: forbiddenPresetUtil,
    };

    try {
        if (activeAbort()) throw Error('LIVE_ANOMALY_ABORT: carried session failed its guards');
        const runPromise = Promise.resolve().then(() => runFn(ctx, { row: rowArg, profile: opts.profile, session: opts.session, onLine: emit, needSession: !!opts.beforeSettle, statusRoot: opts.statusRoot }));
        // A run that loses to runAbandoned can still reject later; that rejection has no reader.
        runPromise.catch(() => {});
        const rawOut = await Promise.race([runPromise, runAbandoned]);
        const rowOut = (rawOut && typeof rawOut === 'object' ? rawOut : undefined) as Partial<PlanRowRunResult> | undefined;
        const abortAfterRun = activeAbort();
        if (abortAfterRun) {
            mainHandlingExit = true;
            await abortAfterRun;
            throw new Error(`LIVE_ANOMALY_ABORT: ${readAbortReason() ?? 'aborted during run'}`);
        }
        const preferredSession = rowOut?.session ?? opts.session ?? mainQuest?.s ?? trackedSessions.find(t => t.name === account) ?? trackedSessions[0] ?? null;
        const receipt = await emitStageReceipt(preferredSession, rowOut?.offline === true);
        if (opts.beforeSettle) {
            if (!preferredSession) throw Error('Missing session at stage receipt');
            await opts.beforeSettle(preferredSession);
        }

        if (!opts.keepSessionOpen && trackedSessions.length > 0) {
            const settledOk = await settleAll(true, `live ${scriptArg} complete`);
            if (!settledOk) throw new Error(`Session settlement failed for ${scriptArg}`);
            return { ok: true, session: null, usedQuest: !!rowOut?.usedQuest, receipt };
        }
        return {
            ok: true,
            session: opts.keepSessionOpen ? preferredSession : null,
            usedQuest: !!rowOut?.usedQuest,
            receipt,
            ...(rowOut?.offline === true ? { offline: true } : {}),
        };
    } catch (err) {
        mainHandlingExit = true;
        const pendingAbort = activeAbort();
        if (pendingAbort) {
            await pendingAbort.catch((e: unknown) => {
                console.error('[run-module] Error during anomaly abort settle:', e);
            });
        } else if (trackedSessions.length > 0) {
            await settleAll(false, String(err)).catch((e: unknown) => {
                console.error('[run-module] Error during failure settle:', e);
            });
        }
        throw err;
    } finally {
        clearInterval(abortPoll);
        (sentinel as IronmanSentinel | null)?.stop();
        if (abandonTimer) clearTimeout(abandonTimer);
        for (const off of abortTickUnsubs) {
            try { off(); } catch { /* ignore */ }
        }
        setPlannedLowHp(false);
        process.off('exit', onExit);
    }
}

/**
 * Plays the plan rows `start` to `end` of the practice route chain (scripts/measure/ironman-plan-route.ts) as one
 * live-runner invocation over those rows plays them: the same stage edges (session-plan.ts carriesSessionInto and
 * keepsSessionAfter) keep one login across rows, and the last row logs out.
 */
async function practiceSession(account: string, start: string, end: string, partners: ReadonlyMap<string, string>, base: Readonly<Record<string, string | undefined>>, onSession?: (s: Session) => void): Promise<void> {
    const { simStatusDir } = await import('../../packages/core/src/practice-paths');
    const port = Number(process.env.BENCH_SNAPSHOT_PORT);
    if (process.env.SIM_LOCKSTEP !== '1' ||
        !/^aiob[a-z0-9_]+$/.test(account) || statusFileFor(account) !== resolve(simStatusDir(), account + '.json') ||
        !Number.isInteger(port) || port < 1 || port > 65535) throw Error('Session rehearsal requires a local lockstep bench account');
    const { carriesSessionInto, inProcessStartLine, keepsSessionAfter, runsInProcess, sessionQuestAfter, installLiveStepArgvGetter } = await import('./session-plan');
    const { canRestoreSessionEater } = await import('../../packages/core/src/sustain');
    const { practiceGrid } = await import('../../packages/workers/src/quest/upass-grid');
    const bindGrid = practiceGrid(account);
    const { planRowInfo } = await import('./plan-stages');
    const { parsePracticeSave, saveClock } = await import('../../packages/core/src/player-save');
    const { installSafeProcessHooks, safeSettleSessions } = await import('./session-safety');
    const group = sessionSpan(planStages(), start, end);
    // Each partner row names its partner (ironman-plan-route.ts PARTNER_SUFFIXES), as the live runner passes --alt.
    if (!sessionBoundariesValid(group, partners)) throw Error('Invalid session boundaries');
    // The live runner sets each stage's gameplay env (live-runner.ts liveStageEnv): a partner stage has its own stall limit.
    const active = new Set<Session>();
    installLiveStepArgvGetter();
    installSafeProcessHooks(() => [...active]);
    // The start save: a bench child gets it in BENCH_START_SAVE, and the warm segment pool of route-chain.ts writes it
    // to the account's engine save before the login (bench-exec.ts prepare). No file is a new account.
    const { playerSavePath } = await import('../../packages/practice/src/save-library');
    const startFile = process.env.BENCH_START_SAVE || playerSavePath(account);
    const initial = existsSync(startFile) ? readFileSync(startFile) : new Uint8Array();
    let before = initial.length ? parsePracticeSave(initial) : null;
    let session: Session | null = null;
    let prev: StageDef | null = null, sessionUsedQuest = false, logins = 0;
    // One release for the whole chain: read its revision once, before the first login.
    const source = await sourceRevisionAsync(ROOT);
    for (const [i, stage] of group.entries()) {
        const info = planRowInfo(stage.id)!;
        // A practice chain runs one release: the live runner's release checks always match here.
        const inProcess = runsInProcess(stage, 'release', 'release');
        if (session && !carriesSessionInto(prev, stage, {
            carried: true, inProcess, releaseMatches: true, sessionUsedQuest, eatGuardRestorable: canRestoreSessionEater(session.sdk),
        })) {
            const settled = await safeSettleSessions([session], true, `session boundary before ${stage.id}`);
            if (!settled) throw Error(`Unconfirmed session settlement before ${stage.id}`);
            session = null;
            sessionUsedQuest = false;
            active.clear();
        }
        const keepOpen = keepsSessionAfter(stage, group[i + 1], { inProcess, releaseMatches: true, sessionUsedQuest });
        const carried = !!session;
        if (!carried) logins++;
        console.log(`[run-module] ${inProcessStartLine(stage.id, carried, keepOpen)}`);
        const profile = stageProfile(stage, base);
        for (const [k, v] of Object.entries(profile)) {
            if (v === undefined) delete process.env[k];
            else process.env[k] = v;
        }
        const partner = partners.get(stage.args![1]!);
        const result: RunStageModuleResult = await runStageModule({
            args: [account, '--script', PLAN_ROW_SCRIPT, ...stage.args!, ...(partner ? ['--alt', account + partner] : [])],
            session, keepSessionOpen: keepOpen, profile, source,
            skipProcessHooks: true, onSession: s => { active.add(s); bindGrid(s); onSession?.(s); },
            beforeSettle: async s => {
                const response = await fetch(`http://127.0.0.1:${port}/save/${account}`, { signal: AbortSignal.timeout(5000) });
                if (!response.ok) throw Error(`Missing engine snapshot at ${stage.id} (${response.status})`);
                const bytes = new Uint8Array(await response.arrayBuffer());
                const after = parsePracticeSave(bytes);
                if ('steps' in info.spec && info.spec.checkSaves) {
                    if (!before) throw Error('Missing previous stage snapshot');
                    info.spec.checkSaves(before, after, '');
                }
                before = after;
                // Preserve the existing snapshot for isolated diagnostics without a second engine request.
                const trace = process.env.BENCH_TRACE;
                let sha256: string | undefined;
                if (trace && stage !== group.at(-1)) {
                    mkdirSync(trace, { recursive: true });
                    writeFileSync(join(trace, stage.id + '.sav'), bytes);
                    if (replayShops) writePracticeShops(join(trace, stage.id + '.sav'), practiceShopSnapshot());
                    sha256 = createHash('sha256').update(bytes).digest('hex');
                }
                const questClock = JSON.parse(response.headers.get('x-quest-clock') ?? 'null');
                console.log('SESSION_CHECKPOINT ' + JSON.stringify({ stage: stage.id, tick: s.tick(), playtime: saveClock(bytes).playtime, sha256, questClock, carried, logins }));
            },
        });
        if (!result.ok || !result.receipt?.pass) throw Error('Session receipt failed at ' + stage.id);
        session = result.session;
        sessionUsedQuest = sessionQuestAfter(sessionUsedQuest, keepOpen, result.usedQuest);
        prev = stage;
        active.clear();
        if (session) active.add(session);
    }
}

/** The plan stages from row `start` to row `end` (or `start` alone), or none when the rows are out of order. */
export function sessionSpan(stages: readonly StageDef[], start: string, end?: string): StageDef[] {
    const first = stages.findIndex(s => s.args?.[1] === start), last = stages.findIndex(s => s.args?.[1] === (end ?? start));
    return first >= 0 && last >= first ? stages.slice(first, last + 1) : [];
}

/** A practice session plays at least one stage, and names a partner for each partner stage and for no other. */
export function sessionBoundariesValid(group: readonly StageDef[], partners: ReadonlyMap<string, string>): boolean {
    return group.length > 0 && group.every(s => !!s.needsAlt === partners.has(s.args![1]!))
        && [...partners.keys()].every(row => group.some(s => s.args![1] === row));
}

/** Each staged partner preset belongs to a partner row of the span, once. */
export function stagedHelpersValid(span: readonly StageDef[], helpers: readonly string[]): boolean {
    const allowed = span.filter(s => s.needsAlt).map(s => STAGED_HELPER[s.args![1]!]);
    return new Set(helpers).size === helpers.length && helpers.every(h => allowed.includes(h));
}

/** `qp-free-early=p,heroes-quest=q` (ironman-plan-route.ts --partners) as row -> partner name suffix. */
export function partnerSuffixes(text: string | undefined): Map<string, string> {
    return new Map((text ? text.split(',') : []).map(pair => {
        const [row, suffix] = pair.split('=');
        if (!row || !suffix || !/^[a-z]$/.test(suffix)) throw Error('Invalid --partners ' + text);
        return [row, suffix] as [string, string];
    }));
}

let replayShops = false;
function finishPracticeShops() {
    if (replayShops) console.log('IRONMAN_SHOPS ' + JSON.stringify(practiceShopSnapshot()));
}

/**
 * The command line of this script: one stage, or with --session-end the practice session of its rows. It returns the exit
 * code. `onSession` gets each session (scripts/measure/cut-row.ts ends a practice session at a tick with it).
 */
export async function playEntry(args: string[], onSession?: (s: Session) => void): Promise<number> {
    try {
        let base: Record<string, string | undefined> | undefined;
        let profile: ReturnType<typeof stageProfile> | undefined;
        if (flagValue(args, '--script') === PLAN_ROW_SCRIPT) {
            if (args[0] && !args[0].startsWith('--')) {
                const stage = planStages().find(s => s.args?.[1] === flagValue(args, '--row'));
                if (!stage) throw new Error('Unknown practice plan row');
                const helpers = flagValue(args, '--staged-helper')?.split(',') ?? [];
                const span = sessionSpan(planStages(), stage.args![1]!, flagValue(args, '--session-end'));
                if (helpers.length && (!stagedHelpersValid(span, helpers) || process.env.SIM_LOCKSTEP !== '1' || !process.env.BENCH_START_SAVE)) {
                    throw Error('Invalid staged practice partner');
                }
                const gameplay = {
                    ...stageGameplay(!!stage.needsAlt, process.env, stage.args?.[1]),
                    ...(helpers.length ? stagedHelperEnv(helpers) : {}),
                };
                base = { ...process.env, ARRAV_HELPER_READY: gameplay.ARRAV_HELPER_READY, HERO_HELPER_ASSIST: gameplay.HERO_HELPER_ASSIST };
                profile = stageProfile(stage, base);
                for (const [k, v] of Object.entries(profile)) {
                    if (v === undefined) delete process.env[k];
                    else process.env[k] = v;
                }
                if (process.env.SIM_LOCKSTEP === '1' && process.env.BENCH_START_SAVE) {
                    process.env.SHOP_MEMORY_FILE = join(ROOT, '.practice', 'sim', 'shops', `bench-${process.pid}-${Date.now()}.json`);
                    const chain = process.env.IRONMAN_SESSION_CHAIN === '1';
                    if (chain || process.env.IRONMAN_AUDIT_SAVES === '1') {
                        restorePracticeShops(process.env.BENCH_START_SAVE, !chain);
                        replayShops = true;
                    }
                } else process.env.SHOP_MEMORY_FILE ??= join(ROOT, '.practice', 'sim', 'shop-drained.json');
                console.log('IRONMAN_GAMEPLAY ' + JSON.stringify(gameplay));
                if (process.env.IRONMAN_SESSION_CHAIN === '1' && process.env.SIM_LOCKSTEP === '1') {
                    const { BENCH_TICK_MS, SIM_TICK_MS, SIM_WAIT_TICK_MS } = process.env;
                    const clocks = { BENCH_TICK_MS, SIM_TICK_MS, SIM_WAIT_TICK_MS };
                    console.log('IRONMAN_CLOCK ' + JSON.stringify(clocks));
                    if (Object.values(clocks).some(v => v !== String(LIVE_TICK_MS))) throw Error('Practice clock differs from live');
                }
            }
            Object.assign(process.env, STAGE_GUARDS);
            assertStageGuards(process.env);
            console.log('IRONMAN_STAGE_GUARDS ' + JSON.stringify(STAGE_GUARDS));
        }
        const end = flagValue(args, '--session-end');
        if (end) {
            if (!base) throw Error('Session rehearsal requires practice gameplay settings');
            await practiceSession(args[0]!, flagValue(args, '--row')!, end, partnerSuffixes(flagValue(args, '--partners')), base, onSession);
            finishPracticeShops();
            return 0;
        }
        const res = await runStageModule({ args, profile, ...(onSession ? { onSession } : {}) });
        const offlineResult = offlineResultLine(res, flagValue(args, '--script'));
        if (offlineResult) console.log(offlineResult);
        if (res.ok) finishPracticeShops();
        return res.ok ? 0 : 1;
    } catch (err) {
        console.error('[run-module] Stage failed:', err);
        // A successful offline settlement can be the last RESULT even when the trip failed.
        if (process.env.SIM_LOCKSTEP === '1' && process.env.BENCH_START_SAVE) {
            console.error('RESULT fail ' + String(err).split(/\r?\n/, 1)[0]);
        }
        return 1;
    }
}

if (import.meta.main) process.exit(await playEntry(process.argv.slice(2)));
