// Practice runner for the strict Ironman stage modules: starts a practice stack, opens bots and quests, and gives each
// module its runner context.

import {
    closeSync,
    existsSync,
    mkdirSync,
    openSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs';
import { freemem } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { OpenBotOptions } from '../../packages/core/src/bot';
import { hpFloorOf } from '../../packages/core/src/hp-floor';
import type { Session } from '../../packages/core/src/inprocess';
import { createBot } from '../../packages/practice/src/bots';
import { pointBotAt } from '../../packages/practice/src/rehearse';
import { startStack, stopStack, type Stack, type StackOptions } from '../../packages/practice/src/stack';
import * as presetUtil from './preset-util';

const ROOT = resolve(import.meta.dir, '..', '..');
const TEST_DIR = join(ROOT, '.practice', 'ironman-live-test');
const LOCKS_DIR = join(TEST_DIR, 'locks');
const MAX_SLOTS = 3;
const MIN_FREE_BYTES = 4.5 * 1024 ** 3;
const POLL_INTERVAL_MS = 1500;
const STALE_CORRUPT_MS = 5000;

export type AuditHelpers = typeof import('./audit-helpers');
export type OpenQuestFn = typeof import('../../scripts/generated/quest-lib')['openQuest'];
export type OpenQuestOpts = Parameters<OpenQuestFn>[0];
export type QuestCtx = Awaited<ReturnType<OpenQuestFn>>;

export interface RunnerContext {
    account: string;
    alt?: string;
    portBase: number;
    enginePort: number;
    gatewayPort: number;
    instance: string;
    discrepanciesFile: string;
    root: string;
    stack: Stack;
    startStack: typeof startStack;
    stopStack: typeof stopStack;
    openBot: (name?: string, opts?: OpenBotOptions) => Promise<Session>;
    openQuest: (opts?: OpenQuestOpts) => Promise<QuestCtx>;
    settle: (sessions?: Session[], ok?: boolean, detail?: string) => Promise<boolean>;
    setHpFloor: (enabled: boolean, session?: Session) => void;
    helpers: AuditHelpers;
    presetUtil: typeof presetUtil;
}

interface LockPayload {
    pid: number;
    instance: string;
    ts: number;
}

function flagValue(args: readonly string[], flag: string): string | undefined {
    const idx = args.indexOf(flag);
    if (idx < 0) return undefined;
    const val = args[idx + 1];
    if (!val || val.startsWith('--')) {
        throw new Error(`Missing value for ${flag}`);
    }
    return val;
}

function intFlag(args: readonly string[], flag: string, fallback?: number): number {
    const raw = flagValue(args, flag);
    if (raw === undefined) {
        if (fallback !== undefined) return fallback;
        throw new Error(`Missing required flag ${flag}`);
    }
    const n = Number(raw);
    if (!Number.isInteger(n)) {
        throw new Error(`Invalid integer for ${flag}: ${raw}`);
    }
    return n;
}

function isPidAlive(pid: number): boolean {
    if (!Number.isSafeInteger(pid) || pid <= 0) return false;
    try {
        process.kill(pid, 0);
        return true;
    } catch (err) {
        return (err as NodeJS.ErrnoException).code !== 'ESRCH';
    }
}

function tryCleanStaleLock(lockPath: string): boolean {
    let raw: string;
    try {
        raw = readFileSync(lockPath, 'utf8').trim();
    } catch (err) {
        return (err as NodeJS.ErrnoException).code === 'ENOENT';
    }
    if (!raw) {
        try {
            const st = statSync(lockPath);
            if (Date.now() - st.mtimeMs > STALE_CORRUPT_MS) {
                rmSync(lockPath, { force: true });
                return true;
            }
        } catch {
            return true;
        }
        return false;
    }
    try {
        const parsed = JSON.parse(raw) as Partial<LockPayload>;
        if (typeof parsed.pid === 'number' && !isPidAlive(parsed.pid)) {
            rmSync(lockPath, { force: true });
            return true;
        }
        if (typeof parsed.pid !== 'number') {
            rmSync(lockPath, { force: true });
            return true;
        }
    } catch {
        try {
            const st = statSync(lockPath);
            if (Date.now() - st.mtimeMs > STALE_CORRUPT_MS) {
                rmSync(lockPath, { force: true });
                return true;
            }
        } catch {
            return true;
        }
    }
    return false;
}

async function acquireEngineSlot(instance: string): Promise<string> {
    mkdirSync(LOCKS_DIR, { recursive: true });
    let lastLogAt = 0;
    for (;;) {
        const freeBytes = freemem();
        if (freeBytes < MIN_FREE_BYTES) {
            if (Date.now() - lastLogAt >= 15_000) {
                const freeGiB = (freeBytes / 1024 ** 3).toFixed(2);
                console.log(`[runner:${instance}] Waiting for RAM >= 4.50 GiB (free=${freeGiB} GiB)...`);
                lastLogAt = Date.now();
            }
            await Bun.sleep(POLL_INTERVAL_MS);
            continue;
        }

        for (let slot = 0; slot < MAX_SLOTS; slot++) {
            const lockPath = join(LOCKS_DIR, `slot-${slot}.lock`);
            for (let attempt = 0; attempt < 2; attempt++) {
                try {
                    const fd = openSync(lockPath, 'wx');
                    try {
                        const payload: LockPayload = { pid: process.pid, instance, ts: Date.now() };
                        writeFileSync(fd, JSON.stringify(payload) + '\n');
                    } finally {
                        closeSync(fd);
                    }
                    return lockPath;
                } catch (err) {
                    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
                    if (tryCleanStaleLock(lockPath)) continue;
                    break;
                }
            }
        }

        if (Date.now() - lastLogAt >= 15_000) {
            console.log(`[runner:${instance}] All ${MAX_SLOTS} engine slots busy; waiting...`);
            lastLogAt = Date.now();
        }
        await Bun.sleep(POLL_INTERVAL_MS);
    }
}

function releaseEngineSlot(lockPath: string | undefined): void {
    if (!lockPath) return;
    try {
        if (existsSync(lockPath)) {
            const raw = readFileSync(lockPath, 'utf8').trim();
            if (!raw) {
                rmSync(lockPath, { force: true });
                return;
            }
            const parsed = JSON.parse(raw) as Partial<LockPayload>;
            if (parsed.pid === process.pid) {
                rmSync(lockPath, { force: true });
            }
        }
    } catch {
        rmSync(lockPath, { force: true });
    }
}

function printUsage(): void {
    console.log(`Usage: bun scripts/ironman-live-test/runner.ts \\
  --script <path> --account <name> --port-base <N> --instance <id> \\
  [--alt <name>] [--resume-save <path> | --preset-json <path>] \\
  [--alt-preset-json <path>] [--save-out <path>] [--discrepancies <path>] \\
  [--no-hp-floor | --hp-floor <0|1>] \\
  [--tick-ms <N>] [--xp-rate <N>] [--seed <N>] [--ack-ms <N>] [--ready-timeout-ms <N>]`);
}

async function main(): Promise<void> {
    const args = process.argv.slice(2);
    if (args.includes('--help') || args.includes('-h')) {
        printUsage();
        return;
    }

    const scriptArg = flagValue(args, '--script');
    const account = flagValue(args, '--account');
    const alt = flagValue(args, '--alt');
    const portBase = intFlag(args, '--port-base');
    const instance = flagValue(args, '--instance');
    const resumeSaveArg = flagValue(args, '--resume-save');
    const presetJsonArg = flagValue(args, '--preset-json');
    const altPresetJsonArg = flagValue(args, '--alt-preset-json');
    const saveOutArg = flagValue(args, '--save-out');
    const discrepanciesArg = flagValue(args, '--discrepancies');
    const noHpFloor = args.includes('--no-hp-floor');
    const hpFloorArg = flagValue(args, '--hp-floor');
    if (noHpFloor && hpFloorArg !== undefined) {
        throw new Error('Pass only one of --no-hp-floor or --hp-floor <0|1>');
    }
    if (hpFloorArg !== undefined && hpFloorArg !== '0' && hpFloorArg !== '1') {
        throw new Error(`Invalid --hp-floor "${hpFloorArg}" (expected 0 or 1)`);
    }
    const tickMs = intFlag(args, '--tick-ms', 150);
    const xpRate = intFlag(args, '--xp-rate', 25);
    const seed = intFlag(args, '--seed', 1);
    const ackMs = intFlag(args, '--ack-ms', 5000);
    const readyTimeoutMs = intFlag(args, '--ready-timeout-ms', 120_000);

    if (!scriptArg) throw new Error('Missing required flag --script <path>');
    if (!account) throw new Error('Missing required flag --account <name>');
    if (!instance) throw new Error('Missing required flag --instance <id>');
    if (!/^[a-z0-9-]{1,32}$/.test(instance)) {
        throw new Error(`Invalid --instance "${instance}" (expected ^[a-z0-9-]{1,32}$)`);
    }
    if (portBase < 1024 || portBase + 6 > 65535) {
        throw new Error(`Invalid --port-base ${portBase}: must allow 7 ports in 1024..65535`);
    }
    if (resumeSaveArg && presetJsonArg) {
        throw new Error('Pass only one of --resume-save or --preset-json');
    }
    if (altPresetJsonArg && !alt) {
        throw new Error('--alt-preset-json requires --alt <name>');
    }

    const scriptPath = resolve(ROOT, scriptArg);
    if (!existsSync(scriptPath)) {
        throw new Error(`Script not found: ${scriptPath}`);
    }

    const discrepanciesFile = discrepanciesArg
        ? resolve(ROOT, discrepanciesArg)
        : (process.env.DISCREPANCIES_FILE || join(TEST_DIR, 'discrepancies.jsonl'));

    // Must be set BEFORE dynamically importing audit-helpers or --script.
    process.env.DISCREPANCIES_FILE = discrepanciesFile;
    process.env.SIM_LOCKSTEP = '1';
    process.env.SIM_DET = '1';
    process.env.Q_BURST = '1';
    process.env.RANDOM_EVENTS = '0';
    process.env.LOOT_WATCH = '0';
    process.env.PRAYER_GUARD = '0';
    process.env.EAT_GUARD = '0';
    process.env.DEATH_RECOVERY = '0';
    process.env.FLEE_GUARD = '0';
    if (noHpFloor || hpFloorArg === '0') {
        process.env.SESSION_HP_FLOOR = '0';
    } else if (hpFloorArg === '1') {
        process.env.SESSION_HP_FLOOR = '1';
    }
    process.env.VALUE_GUARD = '0';
    process.env.TICK_RECORD = '0';
    process.env.DEMO_OK = '';

    const enginePort = portBase;
    const gatewayPort = portBase + 1;

    if (resumeSaveArg) {
        const dest = presetUtil.copySaveToAccount(resolve(ROOT, resumeSaveArg), account);
        console.log(`[runner:${instance}] Loaded resume save -> ${dest}`);
    } else if (presetJsonArg) {
        const dest = await presetUtil.applyPresetFromFile(account, resolve(ROOT, presetJsonArg));
        console.log(`[runner:${instance}] Applied preset -> ${dest}`);
    }

    if (alt && altPresetJsonArg) {
        const dest = await presetUtil.applyPresetFromFile(alt, resolve(ROOT, altPresetJsonArg));
        console.log(`[runner:${instance}] Applied alt preset -> ${dest}`);
    }

    const { envPath: mainEnv } = await createBot(account);
    pointBotAt(mainEnv, enginePort, gatewayPort, '127.0.0.1');
    if (alt) {
        const { envPath: altEnv } = await createBot(alt);
        pointBotAt(altEnv, enginePort, gatewayPort, '127.0.0.1');
    }

    const [
        { finishHooks, openBot: rawOpenBot, settle },
        { openQuest: rawOpenQuest },
        helpers,
        scriptMod,
    ] = await Promise.all([
        import('../../packages/core/src/bot'),
        import('../../scripts/generated/quest-lib'),
        import('./audit-helpers'),
        import(pathToFileURL(scriptPath).href),
    ]);

    const runFn: ((ctx: RunnerContext) => Promise<unknown> | unknown) | null =
        typeof scriptMod.run === 'function'
            ? scriptMod.run
            : typeof scriptMod.default === 'function'
                ? scriptMod.default
                : null;
    if (!runFn) {
        throw new Error(`Script ${scriptPath} must export run(ctx) or default(ctx)`);
    }

    let lockPath: string | undefined;
    let stackStarted = false;
    let runOk = false;
    const trackedSessions: Session[] = [];

    const onSignal = (sig: string) => {
        console.error(`[runner:${instance}] Received ${sig}, stopping stack and releasing lock...`);
        void stopStack(instance).catch(() => {}).finally(() => {
            releaseEngineSlot(lockPath);
            process.exit(130);
        });
    };
    process.once('SIGINT', () => onSignal('SIGINT'));
    process.once('SIGTERM', () => onSignal('SIGTERM'));

    try {
        lockPath = await acquireEngineSlot(instance);
        console.log(`[runner:${instance}] Acquired ${lockPath} (freeRAM=${(freemem() / 1024 ** 3).toFixed(2)} GiB)`);

        // startStack's `lockstep` option already injects SIM_LOCKSTEP='1' & SIM_DET='1' into engineEnv
        // (stack.ts forbids repeating them inside engineEnv), while process.env holds them for the bot.
        const stackOpts: StackOptions = {
            tickMs,
            xpRate,
            gateway: false,
            ports: { engine: enginePort, gateway: gatewayPort },
            instance,
            readyTimeoutMs,
            lockstep: { seed, ackMs },
            engineEnv: {
                Q_BURST: '1',
                BUILD_LIVE_RELOAD: 'false',
                BUILD_STARTUP: 'false',
                GE_ENABLED: 'false',
                GE_DATABASE: ':memory:',
                WEB_MANAGEMENT_PORT: String(portBase + 2),
                NODE_PORT: String(portBase + 3),
                LOGIN_PORT: String(portBase + 4),
                FRIEND_PORT: String(portBase + 5),
                LOGGER_PORT: String(portBase + 6),
            },
        };
        const stack = await startStack(stackOpts);
        stackStarted = true;
        console.log(`[runner:${instance}] Engine ready on ${enginePort} (log=${stack.logs.engine})`);

        const trackedOpenBot = async (name: string = account, opts?: OpenBotOptions): Promise<Session> => {
            const s = await rawOpenBot(name, opts);
            if (!trackedSessions.includes(s)) trackedSessions.push(s);
            return s;
        };

        const trackedOpenQuest = async (opts: OpenQuestOpts = {}): Promise<QuestCtx> => {
            const session = opts.session ?? await trackedOpenBot(opts.name ?? account);
            return rawOpenQuest({
                ...opts,
                session,
                keepAlive: opts.keepAlive ?? true,
            });
        };

        const hookKeys = [account.toLowerCase(), ...(alt ? [alt.toLowerCase()] : [])];
        let resolveHook!: () => void;
        let rejectHook!: (err: Error) => void;
        const hookPromise = new Promise<void>((res, rej) => {
            resolveHook = res;
            rejectHook = rej;
        });
        for (const k of hookKeys) {
            finishHooks.set(k, (ok, detail) => {
                const msg = typeof detail === 'function' ? detail(ok) : detail;
                if (ok) resolveHook();
                else rejectHook(new Error(msg));
            });
        }

        const ctx: RunnerContext = {
            account,
            alt,
            portBase,
            enginePort,
            gatewayPort,
            instance,
            discrepanciesFile,
            root: ROOT,
            stack,
            startStack,
            stopStack,
            openBot: trackedOpenBot,
            openQuest: trackedOpenQuest,
            settle: (sessions = trackedSessions, ok = true, detail = 'runner settle') => settle(sessions, ok, detail),
            setHpFloor: (enabled: boolean, session?: Session) => {
                process.env.SESSION_HP_FLOOR = enabled ? '1' : '0';
                if (!enabled) {
                    const targets = session ? [session] : trackedSessions;
                    for (const s of targets) hpFloorOf(s)?.stop();
                }
            },
            helpers,
            presetUtil,
        };

        try {
            await Promise.race([Promise.resolve(runFn(ctx)), hookPromise]);
            if (trackedSessions.length > 0) {
                const settledOk = await settle(trackedSessions, true, `${instance} complete`);
                if (!settledOk) {
                    throw new Error(`Session settlement failed for ${instance}`);
                }
            }
            runOk = true;
        } catch (err) {
            runOk = false;
            if (trackedSessions.length > 0) {
                await settle(trackedSessions, false, String(err)).catch(e => {
                    console.error(`[runner:${instance}] Error during failure settle:`, e);
                });
            }
            throw err;
        } finally {
            for (const k of hookKeys) finishHooks.delete(k);
        }
    } finally {
        if (stackStarted) {
            try {
                await stopStack(instance);
            } catch (err) {
                console.error(`[runner:${instance}] stopStack(${instance}) error:`, err);
            }
        }
        if (runOk && saveOutArg) {
            const outPath = presetUtil.copySaveFromAccount(account, resolve(ROOT, saveOutArg));
            console.log(`[runner:${instance}] Saved ${account}.sav -> ${outPath}`);
        }
        releaseEngineSlot(lockPath);
        console.log(`[runner:${instance}] Released lock and finished.`);
    }
}

await main();
