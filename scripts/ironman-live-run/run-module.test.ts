import { describe, expect, test } from 'bun:test';
import { SKILL_NAMES as SDK_SKILLS } from '../../vendor/rs-sdk/server/webclient/src/bot/types';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openHooks } from '../../packages/core/src/bot';
import { installIronmanGroundGate } from '../../packages/core/src/ironman-ground-gate';
import type { Session } from '../../packages/core/src/inprocess';
import { markRelogEnded } from '../../packages/core/src/relog-chain';
import { awaitStopHold, holdSessionStop } from '../../packages/core/src/stop-hold';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { questJournalNames } from '../../packages/core/src/quest-status';
import { parseStatusView, rowSkipsOffline, statusFileFor, stepShort } from './plan-row-live';
import { STAGE_OUTPUTS_ENV, stageOutputsEnv, withoutWaiting } from './contested-defer';
import { IRON_ARROW_GOAL, PLAN_ACCOUNT_ENV, planStageForRow, planStages, TREASURE_GOODS } from './plan-stages';
import { heldItems, offlineResultLine, runStageModule, stageStateFromStatus } from './run-module';
import { readStatusFile } from '../../packages/core/src/practice-paths';
import { startStatus } from '../../packages/core/src/status';
import { XP_99, evaluateStage } from './stage-receipt';

const SKILLS = SDK_SKILLS.filter(name => !/^Stat\d+$/.test(name));

describe('runStageModule', () => {
    test.each(['aioBGuard', 'MoreHaggis'])('a carried %s worker stops when either packet gate is missing', async account => {
        const before = process.env.IRONMAN_ELIGIBLE;
        try {
            if (account === 'aioBGuard') process.env.IRONMAN_ELIGIBLE = '1';
            else delete process.env.IRONMAN_ELIGIBLE;
            for (const ground of [false, true]) {
                const client = {};
                if (ground) installIronmanGroundGate(client, { account });
                const session = { name: account.toLowerCase(), client, onTick: () => () => {}, direct: async () => {}, sdk: { getState: () => null } } as unknown as Session;
                const reasons: string[] = [];
                await expect(runStageModule({
                    args: [account, '--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'missing-row'],
                    session, skipProcessHooks: true, onLine: () => {},
                    settleSessions: async (_, _ok, reason) => { reasons.push(reason); return true; },
                })).rejects.toThrow('carried session failed');
                expect(reasons).toHaveLength(1);
                expect(reasons[0]).toContain(ground ? 'IRONMAN_NO_LOSS_GATE' : 'IRONMAN_NO_GROUND_GATE');
            }
        } finally {
            if (before === undefined) delete process.env.IRONMAN_ELIGIBLE;
            else process.env.IRONMAN_ELIGIBLE = before;
        }
    });
    test('each login of a stage asks for the patient claim, the partner included', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'run-module-patient-'));
        const account = `RunModPat${Date.now().toString(36)}`, partner = `RunModPar${Date.now().toString(36)}`;
        const asked: (boolean | undefined)[] = [];
        writeFileSync(join(dir, 'stage.ts'), [
            'export async function run(ctx: { openBot: (name: string) => Promise<unknown> }) {',
            `    await ctx.openBot(${JSON.stringify(account)});`,
            `    await ctx.openBot(${JSON.stringify(partner)});`,
            '}',
        ].join('\n'));
        for (const name of [account, partner]) openHooks.set(name.toLowerCase(), async (_name, opts) => {
            asked.push((opts as { patientClaim?: boolean } | undefined)?.patientClaim);
            return { name, onTick: () => () => {} } as unknown as Session;
        });
        const guard = process.env.OWN_KILL_LOOT_GUARD;
        process.env.OWN_KILL_LOOT_GUARD = '0';
        try {
            const res = await runStageModule({
                args: ['--script', join(dir, 'stage.ts'), '--account', account],
                keepSessionOpen: true, skipProcessHooks: true, abortFlagPath: join(dir, 'graceful-abort.flag'), onLine: () => {},
            });
            expect(res.ok).toBe(true);
            expect(asked).toEqual([true, true]);
        } finally {
            for (const name of [account, partner]) openHooks.delete(name.toLowerCase());
            if (guard === undefined) delete process.env.OWN_KILL_LOOT_GUARD;
            else process.env.OWN_KILL_LOOT_GUARD = guard;
        }
    });
    test('after a lost connection a login waits for the release gate and the claim, but not after a death or without a loss', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'run-module-drop-'));
        const account = `RunModDrop${Date.now().toString(36)}`;
        writeFileSync(join(dir, 'stage.ts'), [
            'export async function run(ctx: { openBot: (name: string) => Promise<unknown> }) {',
            `    await ctx.openBot(${JSON.stringify(account)});`,
            '}',
        ].join('\n'));
        const texts = ['no worker progress: release peer state unknown; verify offline before rollout', 'fleet swarm claim authority unavailable or changed: Could not resolve host: github.com'];
        let tries = 0, seconds = 0, asked = 0, lost: number | null = 0;
        openHooks.set(account.toLowerCase(), async () => {
            if (lost === 0 && seconds < 120) throw new Error(texts[tries++ % 2]);
            return { name: account, onTick: () => () => {} } as unknown as Session;
        });
        const run = () => runStageModule({
            args: ['--script', join(dir, 'stage.ts'), '--account', account],
            keepSessionOpen: true, skipProcessHooks: true, abortFlagPath: join(dir, 'graceful-abort.flag'), onLine: () => {},
            drop: () => ({ droppedAt: () => lost, answers: async () => { asked++; return true; }, stopped: () => null, now: () => seconds * 1000, sleep: async ms => { seconds += ms / 1000; } }),
        });
        const env = { OWN_KILL_LOOT_GUARD: process.env.OWN_KILL_LOOT_GUARD, IRONMAN_ROW_DEATH: process.env.IRONMAN_ROW_DEATH };
        process.env.OWN_KILL_LOOT_GUARD = '0';
        try {
            process.env.IRONMAN_ROW_DEATH = 'the step that died';
            await expect(run()).rejects.toThrow('release peer state unknown');
            expect([tries, seconds]).toEqual([1, 0]);
            delete process.env.IRONMAN_ROW_DEATH;
            expect((await run()).ok).toBe(true);
            expect(seconds).toBe(120);
            // A first login, a login after a logout and a login long after a loss: no question to the server and no pause.
            asked = 0;
            for (const at of [null, -1_000_000]) { lost = at; expect((await run()).ok).toBe(true); }
            expect([asked, seconds]).toEqual([0, 120]);
        } finally {
            openHooks.delete(account.toLowerCase());
            for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
        }
    });
    test('reports a session it opens to onSession before the stage returns', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'run-module-'));
        const account = `RunModTest${Date.now().toString(36)}`;
        const fake = { name: account, onTick: () => () => {} } as unknown as Session;
        const seen: Session[] = [];
        let seenDuringRun = -1;
        const g = globalThis as { __runModuleDuringRun?: () => void };
        g.__runModuleDuringRun = () => { seenDuringRun = seen.length; };
        writeFileSync(join(dir, 'stage.ts'), [
            'export async function run(ctx: { openBot: (name: string) => Promise<unknown> }) {',
            `    await ctx.openBot(${JSON.stringify(account)});`,
            '    (globalThis as { __runModuleDuringRun?: () => void }).__runModuleDuringRun?.();',
            '}',
        ].join('\n'));
        openHooks.set(account.toLowerCase(), async () => fake);
        const guard = process.env.OWN_KILL_LOOT_GUARD;
        process.env.OWN_KILL_LOOT_GUARD = '0';
        try {
            const res = await runStageModule({
                args: ['--script', join(dir, 'stage.ts'), '--account', account],
                keepSessionOpen: true,
                skipProcessHooks: true,
                abortFlagPath: join(dir, 'graceful-abort.flag'),
                onLine: () => {},
                onSession: s => seen.push(s),
            });
            expect(res.ok).toBe(true);
            expect(seenDuringRun).toBe(1);
            expect(seen).toEqual([fake]);
        } finally {
            openHooks.delete(account.toLowerCase());
            delete g.__runModuleDuringRun;
            if (guard === undefined) delete process.env.OWN_KILL_LOOT_GUARD;
            else process.env.OWN_KILL_LOOT_GUARD = guard;
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('skips git sourceRevisionAsync when the script is not a stage in plan-stages.ts', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'run-module-nogit-'));
        const account = `RunModNoGit${Date.now().toString(36)}`;
        writeFileSync(join(dir, 'stage.ts'), 'export async function run() { return { session: null, usedQuest: false }; }\n');
        const origSpawn = Bun.spawn;
        const gitCalls: string[][] = [];
        const lines: string[] = [];
        const guard = process.env.OWN_KILL_LOOT_GUARD;
        process.env.OWN_KILL_LOOT_GUARD = '0';
        (Bun as { spawn: typeof Bun.spawn }).spawn = ((cmd: unknown, ...rest: unknown[]) => {
            if (Array.isArray(cmd) && cmd[0] === 'git') gitCalls.push(cmd.map(String));
            return (origSpawn as (...a: unknown[]) => ReturnType<typeof Bun.spawn>)(cmd, ...rest);
        }) as typeof Bun.spawn;
        try {
            const res = await runStageModule({
                args: ['--script', join(dir, 'stage.ts'), '--account', account],
                keepSessionOpen: true,
                skipProcessHooks: true,
                abortFlagPath: join(dir, 'graceful-abort.flag'),
                onLine: line => lines.push(line),
            });
            expect(res.ok).toBe(true);
            expect(lines.some(l => l.startsWith('STAGE_RECEIPT_SKIPPED '))).toBe(true);
            expect(gitCalls).toEqual([]);
        } finally {
            (Bun as { spawn: typeof Bun.spawn }).spawn = origSpawn;
            if (guard === undefined) delete process.env.OWN_KILL_LOOT_GUARD;
            else process.env.OWN_KILL_LOOT_GUARD = guard;
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('an abort flag ends an in-process stage whose script waits for a tick that never comes', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'run-module-'));
        const account = `RunModHang${Date.now().toString(36)}`;
        const fake = { name: account, onTick: () => () => {} } as unknown as Session;
        // The abort logged the session out already, as in a LIVE_ANOMALY_ABORT: settling it has nothing left to do.
        markRelogEnded(fake);
        const flag = join(dir, 'graceful-abort.flag');
        writeFileSync(join(dir, 'stage.ts'), [
            'export async function run(ctx: { openBot: (name: string) => Promise<unknown> }) {',
            `    await ctx.openBot(${JSON.stringify(account)});`,
            `    await Bun.write(${JSON.stringify(flag)}, 'test anomaly\\n');`,
            '    await new Promise(() => {});',
            '}',
        ].join('\n'));
        openHooks.set(account.toLowerCase(), async () => fake);
        const guard = process.env.OWN_KILL_LOOT_GUARD;
        process.env.OWN_KILL_LOOT_GUARD = '0';
        try {
            const started = Date.now();
            const run = runStageModule({
                args: ['--script', join(dir, 'stage.ts'), '--account', account],
                keepSessionOpen: true,
                skipProcessHooks: true,
                abortFlagPath: flag,
                abortPollMs: 20,
                abortGraceMs: 50,
                onLine: () => {},
            });
            await expect(run).rejects.toThrow(/LIVE_ANOMALY_ABORT: test anomaly .*did not return/);
            expect(Date.now() - started).toBeLessThan(5_000);
        } finally {
            openHooks.delete(account.toLowerCase());
            if (guard === undefined) delete process.env.OWN_KILL_LOOT_GUARD;
            else process.env.OWN_KILL_LOOT_GUARD = guard;
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('a danger in the abort flag ends the wait of a planned stop for a fight', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'run-module-'));
        const account = `RunModHold${Date.now().toString(36)}`;
        const fake = {
            name: account, tick: () => 0, onTick: () => () => {}, sdk: { getState: () => ({ tick: 0 }) }, ended: new Promise(() => {}),
            [Symbol.for('rs-sdk.hpFloor')]: { safe: () => true },
        } as unknown as Session;
        const flag = join(dir, 'graceful-abort.flag'), settled: string[] = [];
        writeFileSync(join(dir, 'stage.ts'), [
            'export async function run(ctx: { openBot: (name: string) => Promise<unknown> }) {',
            `    await ctx.openBot(${JSON.stringify(account)});`,
            `    await Bun.write(${JSON.stringify(flag)}, 'planned stop: the owner restarts the PC');`,
            '    await new Promise(() => {});',
            '}',
        ].join('\n'));
        openHooks.set(account.toLowerCase(), async () => fake);
        holdSessionStop(fake.sdk);
        const guard = process.env.OWN_KILL_LOOT_GUARD;
        process.env.OWN_KILL_LOOT_GUARD = '0';
        try {
            const run = runStageModule({
                args: ['--script', join(dir, 'stage.ts'), '--account', account],
                keepSessionOpen: true,
                skipProcessHooks: true,
                abortFlagPath: flag,
                abortPollMs: 10,
                abortGraceMs: 10,
                onLine: () => {},
                settleSessions: async ([s], _, detail) => { settled.push('asked'); await awaitStopHold(s!, detail); settled.push('goes on'); return true; },
            });
            const ended = run.catch((e: Error) => e.message);
            while (!settled.length) await Bun.sleep(5);
            await Bun.sleep(100);
            expect(settled).toEqual(['asked']);
            writeFileSync(flag, '[LIVE_ANOMALY] HP_EMERGENCY(hp=9/50)\n');
            expect(await ended).toMatch(/LIVE_ANOMALY_ABORT: planned stop/);
            expect(settled).toEqual(['asked', 'goes on']);
        } finally {
            openHooks.delete(account.toLowerCase());
            if (guard === undefined) delete process.env.OWN_KILL_LOOT_GUARD;
            else process.env.OWN_KILL_LOOT_GUARD = guard;
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('a session that opens after an abort started is logged out before the stage sees it', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'run-module-'));
        const account = `RunModLate${Date.now().toString(36)}`;
        const fake = { name: account, onTick: () => () => {} } as unknown as Session;
        const flag = join(dir, 'graceful-abort.flag');
        let finishOpen!: () => void;
        const openGate = new Promise<void>(r => { finishOpen = r; });
        const g = globalThis as { __runModuleLateOpened?: boolean };
        g.__runModuleLateOpened = false;
        writeFileSync(join(dir, 'stage.ts'), [
            'export async function run(ctx: { openBot: (name: string) => Promise<unknown> }) {',
            `    await ctx.openBot(${JSON.stringify(account)});`,
            '    (globalThis as { __runModuleLateOpened?: boolean }).__runModuleLateOpened = true;',
            '}',
        ].join('\n'));
        openHooks.set(account.toLowerCase(), async () => {
            writeFileSync(flag, 'late anomaly\n');
            await openGate;
            return fake;
        });
        const settled: Session[][] = [];
        const guard = process.env.OWN_KILL_LOOT_GUARD;
        process.env.OWN_KILL_LOOT_GUARD = '0';
        try {
            const run = runStageModule({
                args: ['--script', join(dir, 'stage.ts'), '--account', account],
                keepSessionOpen: true,
                skipProcessHooks: true,
                abortFlagPath: flag,
                abortPollMs: 10,
                abortGraceMs: 5_000,
                onLine: () => {},
                settleSessions: async sessions => { settled.push([...sessions]); return true; },
            });
            // The poll starts the abort while the login is pending; it has no session to settle yet.
            await Bun.sleep(100);
            expect(settled).toEqual([]);
            finishOpen();
            await expect(run).rejects.toThrow(/LIVE_ANOMALY_ABORT: late anomaly .*opened after the abort/);
            expect(settled).toEqual([[fake]]);
            expect(g.__runModuleLateOpened).toBe(false);
        } finally {
            openHooks.delete(account.toLowerCase());
            delete g.__runModuleLateOpened;
            if (guard === undefined) delete process.env.OWN_KILL_LOOT_GUARD;
            else process.env.OWN_KILL_LOOT_GUARD = guard;
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('a row that skips every step logs in nothing, unless the caller needs a session after it', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'run-module-'));
        const account = `RunModSkip${Date.now().toString(36)}`;
        let logins = 0;
        const g = globalThis as { __runModuleNeedSession?: unknown[] };
        g.__runModuleNeedSession = [];
        // plan-row-live.ts run: a row that ran no step and holds no session ends with rowSkipsOffline.
        writeFileSync(join(dir, 'stage.ts'), [
            `import { rowSkipsOffline } from ${JSON.stringify(join(import.meta.dir, 'plan-row-live.ts'))};`,
            'export async function run(ctx: { openBot: (name: string) => Promise<unknown> }, opts: { needSession?: boolean }) {',
            '    (globalThis as { __runModuleNeedSession?: unknown[] }).__runModuleNeedSession!.push(opts.needSession);',
            '    if (rowSkipsOffline(0, opts.needSession)) return { session: null, usedQuest: false, offline: true };',
            `    return { session: await ctx.openBot(${JSON.stringify(account)}), usedQuest: false };`,
            '}',
        ].join('\n'));
        openHooks.set(account.toLowerCase(), async () => { logins++; return { name: account, onTick: () => () => {}, sdk: { getState: () => null, getSkillXp: () => 0 } } as unknown as Session; });
        const guard = process.env.OWN_KILL_LOOT_GUARD;
        process.env.OWN_KILL_LOOT_GUARD = '0';
        const opts = { args: ['--script', join(dir, 'stage.ts'), '--account', account], keepSessionOpen: true, skipProcessHooks: true, abortFlagPath: join(dir, 'graceful-abort.flag'), onLine: () => {} };
        try {
            const res = await runStageModule(opts);
            expect(res).toMatchObject({ ok: true, session: null });
            expect(logins).toBe(0);
            let settled = 0;
            const withSave = await runStageModule({ ...opts, beforeSettle: async () => { settled++; } });
            expect(withSave.ok).toBe(true);
            expect([logins, settled]).toEqual([1, 1]);
            expect(g.__runModuleNeedSession).toEqual([false, true]);
        } finally {
            openHooks.delete(account.toLowerCase());
            delete g.__runModuleNeedSession;
            if (guard === undefined) delete process.env.OWN_KILL_LOOT_GUARD;
            else process.env.OWN_KILL_LOOT_GUARD = guard;
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('a plan row whose every step is skipped (plan-row-live.ts run)', () => {
    test('logs in nothing and passes its receipt from the status file under a temporary root', async () => {
        const root = mkdtempSync(join(tmpdir(), 'run-module-offline-'));
        const account = `RunModOff${Date.now().toString(36)}`;
        const statusPath = statusFileFor(account, root);
        expect(statusPath.startsWith(root)).toBe(true);
        mkdirSync(dirname(statusPath), { recursive: true });
        // magic-66-curse trains Magic to 66: at Magic 99 its one step skips (stepDecision), and the row ends offline.
        // The receipt needs the row's 99s, Magic 66 and 74 QP: every skill at 99 and every quest complete.
        const quests = [...questJournalNames(join(import.meta.dir, '..', '..')).values()].map(name => ({ name, state: 'complete' }));
        writeFileSync(statusPath, JSON.stringify({ name: account, skills: SKILLS.map(name => ({ name, xp: XP_99 })), quests, inventory: [], equipment: [], bank: [] }));
        let logins = 0;
        // A login (a mutant) gets a session whose journal is ready, so the row and the receipt end without a wait.
        openHooks.set(account.toLowerCase(), async () => {
            logins++;
            return { name: account, onTick: () => () => {}, client: { ingame: true, ifType: () => ({ colour: 0x00f800 }) }, sdk: { getState: () => null, getSkillXp: () => XP_99, getInventory: () => [], getEquipment: () => [] } } as unknown as Session;
        });
        const lines: string[] = [];
        const guard = process.env.OWN_KILL_LOOT_GUARD;
        process.env.OWN_KILL_LOOT_GUARD = '0';
        try {
            const res = await runStageModule({
                args: [account, '--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'magic-66-curse'],
                keepSessionOpen: true, skipProcessHooks: true, statusRoot: root,
                source: { sha: 'test', dirty: [] },
                abortFlagPath: join(root, 'graceful-abort.flag'), onLine: line => lines.push(line),
            });
            expect(logins).toBe(0);
            expect(res).toMatchObject({ ok: true, session: null });
            expect(res.receipt?.pass).toBe(true);
            expect(lines.some(l => l.startsWith('PLAN_ROW_OFFLINE '))).toBe(true);
            const state = lines.find(l => l.startsWith('STAGE_STATE '));
            expect(state && JSON.parse(state.slice('STAGE_STATE '.length))).toMatchObject({ from: 'status', account });
        } finally {
            openHooks.delete(account.toLowerCase());
            if (guard === undefined) delete process.env.OWN_KILL_LOOT_GUARD;
            else process.env.OWN_KILL_LOOT_GUARD = guard;
            rmSync(root, { recursive: true, force: true });
        }
    }, 30_000);

    // HaggisIron's plan-45-smith-iron-furnace: Smithing 99, 119 iron bars and 1,590 tips banked, 43 coins. The row farmed
    // 34,790 coins for arrows-own's feathers and the qp-frem-ikov-misc kit before its step skipped. With tips short, the
    // step has work and the farm still pays its shortfall (the farm step then fails at login: the test account has no
    // bot.env).
    for (const [tips, idle] of [[IRON_ARROW_GOAL, true], [IRON_ARROW_GOAL - 100, false]] as const) {
        test(`smith-iron-furnace at Smithing 99 with ${tips} tips ${idle ? 'farms nothing and logs in nothing' : 'farms its shortfall'}`, async () => {
            const root = mkdtempSync(join(tmpdir(), 'run-module-idle-'));
            const account = `RunModIdle${Date.now().toString(36)}`;
            const statusPath = statusFileFor(account, root);
            mkdirSync(dirname(statusPath), { recursive: true });
            const quests = [...questJournalNames(join(import.meta.dir, '..', '..')).values()].map(name => ({ name, state: 'complete' }));
            writeFileSync(statusPath, JSON.stringify({
                name: account, skills: SKILLS.map(name => ({ name, xp: XP_99 })), quests,
                inventory: [{ id: 995, name: 'Coins', count: 43 }], equipment: [],
                bank: [{ id: 2351, name: 'Iron bar', count: 119 }, { id: 40, name: 'Iron arrowtips', count: tips }, { id: 314, name: 'Feather', count: 90 }],
            }));
            let logins = 0;
            openHooks.set(account.toLowerCase(), async () => {
                logins++;
                throw new Error('test: no login');
            });
            const lines: string[] = [];
            const guard = process.env.OWN_KILL_LOOT_GUARD;
            process.env.OWN_KILL_LOOT_GUARD = '0';
            try {
                let failed = '';
                const res = await runStageModule({
                    args: [account, '--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'smith-iron-furnace'],
                    keepSessionOpen: true, skipProcessHooks: true, statusRoot: root,
                    source: { sha: 'test', dirty: [] },
                    abortFlagPath: join(root, 'graceful-abort.flag'), onLine: line => lines.push(line),
                }).catch((e: Error) => { failed = e.message; return null; });
                expect(lines.some(l => l.startsWith('PLAN_ROW_FARM '))).toBe(!idle);
                expect(lines.some(l => l.startsWith('PLAN_ROW_IDLE '))).toBe(idle);
                if (idle) {
                    expect(failed).toBe('');
                    expect(logins).toBe(0);
                    expect(res).toMatchObject({ ok: true, session: null });
                    expect(lines.some(l => l.startsWith('PLAN_ROW_OFFLINE '))).toBe(true);
                    expect(lines.find(l => l.startsWith('PLAN_ROW_SKIP '))).toContain('outputs owned');
                } else {
                    expect(failed).toMatch(/^PLAN_ROW_STEP_FAILED .*thieving knights TARGET_COINS=/);
                }
            } finally {
                openHooks.delete(account.toLowerCase());
                if (guard === undefined) delete process.env.OWN_KILL_LOOT_GUARD;
                else process.env.OWN_KILL_LOOT_GUARD = guard;
                rmSync(root, { recursive: true, force: true });
            }
        }, 30_000);
    }
});

describe('a row that goes before a waiting row', () => {
    // Live NotHaggis: craft-flax ended at Crafting 99 before fletch-willow and failed on Fletching 169890 < 998458.
    test.each([false, true])('passes its receipt without the 99 of the waiting row only with the outputs of the runner (%p)', async set => {
        const root = mkdtempSync(join(tmpdir(), 'run-module-first-'));
        const account = `RunModFirst${Date.now().toString(36)}`;
        const statusPath = statusFileFor(account, root);
        mkdirSync(dirname(statusPath), { recursive: true });
        const quests = [...questJournalNames(join(import.meta.dir, '..', '..')).values()].map(name => ({ name, state: 'complete' }));
        writeFileSync(statusPath, JSON.stringify({ name: account, skills: SKILLS.map(name => ({ name, xp: name === 'Fletching' ? 169_890 : XP_99 })), quests, inventory: [], equipment: [], bank: [] }));
        openHooks.set(account.toLowerCase(), async () => { throw new Error('test: no login'); });
        const before = ['OWN_KILL_LOOT_GUARD', PLAN_ACCOUNT_ENV, STAGE_OUTPUTS_ENV].map(k => [k, process.env[k]] as const);
        const put = (k: string, v: string | undefined) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; };
        try {
            put('OWN_KILL_LOOT_GUARD', '0');
            put(PLAN_ACCOUNT_ENV, 'NotHaggis');
            const stages = planStages(), row = (id: string) => stages.find(s => s.id.replace(/^plan-\d+-/, '') === id)!;
            const planned = row('craft-flax');
            put(STAGE_OUTPUTS_ENV, set ? stageOutputsEnv(withoutWaiting(planned, stages, [row('fletch-willow')]), planned) : undefined);
            const run = runStageModule({
                args: [account, '--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'craft-flax'],
                keepSessionOpen: true, skipProcessHooks: true, statusRoot: root, source: { sha: 'test', dirty: [] },
                abortFlagPath: join(root, 'graceful-abort.flag'), onLine: () => {},
            });
            if (set) expect((await run).receipt?.pass).toBe(true);
            else await expect(run).rejects.toThrow('Fletching 169890 < 998458');
        } finally {
            openHooks.delete(account.toLowerCase());
            for (const [k, v] of before) put(k, v);
            rmSync(root, { recursive: true, force: true });
        }
    }, 30_000);
});

describe('the state of a row that logged in nothing', () => {
    const status = (o: Record<string, unknown> = {}) => ({
        name: 'IronKilt',
        skills: [...SKILLS.map(name => ({ name, xp: name === 'Crafting' ? XP_99 : 1000 })), { name: 'Stat18', xp: 0 }],
        quests: [{ name: "Cook's Assistant", state: 'complete' }, { name: 'Demon Slayer', state: 'complete' }, { name: 'Dragon Slayer', state: 'started' }],
        inventory: [{ name: 'Coins', count: 10 }], equipment: [{ name: 'Rune axe', count: 1 }], bank: [{ name: 'Coins', count: 90 }, { name: 'Diamond', count: 0 }],
        ...o,
    });
    const qp = (done: readonly string[]) => done.length * 2;

    test('reads skill XP, the complete quests and the held items from the status file', () => {
        expect(rowSkipsOffline(0)).toBe(true);
        expect(rowSkipsOffline(1)).toBe(false);
        const state = stageStateFromStatus(status(), 'ironkilt', qp)!;
        expect(state.skills.Crafting).toBe(XP_99);
        expect(Object.keys(state.skills)).toEqual(SKILLS);
        expect(Object.keys(state.skills)).not.toContain('Stat18');
        expect(state).toMatchObject({ qp: 4, completedQuests: 2, quests: ["Cook's Assistant", 'Demon Slayer'], items: { Coins: 100, 'Rune axe': 1 }, source: 'STAGE_STATE' });
        // The craft-flax receipt (its 99s and QP) passes on the status of an account that has them, and fails one short.
        const stage = planStageForRow('craft-flax')!;
        const at99 = new Set(stage.outputs.skillsAt99);
        const done = status({ skills: SKILLS.map(name => ({ name, xp: at99.has(name) ? XP_99 : 1000 })) });
        expect(evaluateStage(stage, stageStateFromStatus(done, 'IronKilt', () => stage.outputs.qpAtLeast!)).pass).toBe(true);
        expect(evaluateStage(stage, stageStateFromStatus(done, 'IronKilt', () => stage.outputs.qpAtLeast! - 1)).pass).toBe(false);
        expect(evaluateStage(stage, stageStateFromStatus(status(), 'IronKilt', () => stage.outputs.qpAtLeast!)).pass).toBe(false);
    });

    test('refuses a status of another account or with a skill missing', () => {
        expect(stageStateFromStatus(status(), 'HaggisIron', qp)).toBeUndefined();
        for (const missing of SKILLS) {
            const skills = SKILLS.filter(name => name !== missing).map(name => ({ name, xp: 1 }));
            expect(stageStateFromStatus(status({ skills }), 'IronKilt', qp)).toBeUndefined();
        }
        expect(stageStateFromStatus(null, 'IronKilt', qp)).toBeUndefined();
    });
});

describe('a practice session that carries the main through partner rows', () => {
    test('names each partner row and checks each staged partner against the span', async () => {
        const { partnerSuffixes, sessionBoundariesValid, sessionSpan, stagedHelpersValid } = await import('./run-module');
        const { planStages } = await import('./plan-stages');
        const stages = planStages();
        const ids = stages.map(s => s.args![1]!);
        const arrav = ids.indexOf('qp-free-early'), hero = ids.indexOf('heroes-quest');
        const span = sessionSpan(stages, ids[arrav - 1]!, ids[hero + 1]!);
        expect(span.map(s => s.args![1])).toEqual(ids.slice(arrav - 1, hero + 2));
        expect(sessionSpan(stages, ids[hero]!, ids[arrav]!)).toEqual([]);
        expect(sessionSpan(stages, 'heroes-quest').map(s => s.args![1])).toEqual(['heroes-quest']);
        expect(stagedHelpersValid(span, ['quest_arrav_staged', 'quest_hero_assist_staged'])).toBe(true);
        expect(stagedHelpersValid(span, ['quest_hero_assist_staged'])).toBe(true);
        expect(stagedHelpersValid(span, ['quest_hero_assist'])).toBe(false);
        expect(stagedHelpersValid(sessionSpan(stages, 'heroes-quest'), ['quest_arrav_staged'])).toBe(false);
        expect(stagedHelpersValid(span, ['quest_hero_assist_staged', 'quest_hero_assist_staged'])).toBe(false);
        expect(stagedHelpersValid(span, ['quest_arrav_helper'])).toBe(false);
        expect([...partnerSuffixes('qp-free-early=p,heroes-quest=q')]).toEqual([['qp-free-early', 'p'], ['heroes-quest', 'q']]);
        expect(partnerSuffixes(undefined).size).toBe(0);
        expect(() => partnerSuffixes('qp-free-early=pp')).toThrow('Invalid --partners');
        // The first chain segment (plan-00-start .. plan-01-cooks-assistant) has no partner row.
        const opening = sessionSpan(stages, ids[0]!, ids[1]!);
        expect(opening.length).toBe(2);
        expect(sessionBoundariesValid(opening, new Map())).toBe(true);
        expect(sessionBoundariesValid(opening, new Map([[ids[0]!, 'p']]))).toBe(false);
        expect(sessionBoundariesValid([], new Map())).toBe(false);
        const both = partnerSuffixes('qp-free-early=p,heroes-quest=q');
        expect(sessionBoundariesValid(span, both)).toBe(true);
        expect(sessionBoundariesValid(span, partnerSuffixes('qp-free-early=p'))).toBe(false);
        expect(sessionBoundariesValid(sessionSpan(stages, 'heroes-quest'), both)).toBe(false);
    });

    test('sets each stage its own gameplay env and partner, as the live runner does', () => {
        const src = readFileSync(join(import.meta.dir, 'run-module.ts'), 'utf8');
        const body = src.slice(src.indexOf('async function practiceSession('), src.indexOf('export function sessionSpan('));
        expect(body).toContain("if (!sessionBoundariesValid(group, partners)) throw Error('Invalid session boundaries');");
        expect(body).toContain('const profile = stageProfile(stage, base);');
        expect(body).toContain('for (const [k, v] of Object.entries(profile))');
        expect(body).toContain('session, keepSessionOpen: keepOpen, profile,');
        expect(body).toContain("...(partner ? ['--alt', account + partner] : [])");
    });
});

test('an offline row run ends with a RESULT line for chain.ts', () => {
    // extra:curse-kit-row: PLAN_ROW_OFFLINE, a passing receipt, then chain.ts "fail RESULT fail no result".
    const script = 'scripts/ironman-live-run/plan-row-live.ts';
    expect(offlineResultLine({ ok: true, offline: true }, script)).toBe(`RESULT ok live ${script} complete offline`);
    expect(offlineResultLine({ ok: true }, script)).toBeUndefined();
    expect(offlineResultLine({ ok: false, offline: true }, script)).toBeUndefined();
});

test('lockstep onTick abort guard still catches an abort flag after the throttle window', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'run-module-lockstep-abort-'));
    const account = `RunModLock${Date.now().toString(36)}`;
    const cbs: (() => void)[] = [];
    const fake = {
        name: account,
        onTick: (cb: () => void) => { cbs.push(cb); return () => { const i = cbs.indexOf(cb); if (i >= 0) cbs.splice(i, 1); }; },
        sdk: { getState: () => null },
    } as unknown as Session;
    markRelogEnded(fake);
    const flag = join(dir, 'graceful-abort.flag');
    const prevLockstep = process.env.SIM_LOCKSTEP;
    const prevGuard = process.env.OWN_KILL_LOOT_GUARD;
    process.env.SIM_LOCKSTEP = '1';
    process.env.OWN_KILL_LOOT_GUARD = '0';
    writeFileSync(join(dir, 'stage.ts'), [
        'export async function run(ctx: { openBot: (name: string) => Promise<unknown> }) {',
        `    await ctx.openBot(${JSON.stringify(account)});`,
        '    await new Promise(() => {});',
        '}',
    ].join('\n'));
    openHooks.set(account.toLowerCase(), async () => fake);
    try {
        // Keep abortPollMs >> abortTickMinMs (250 ms cap under SIM_LOCKSTEP=1) so only onTick triggers the abort,
        // and attach the rejection reader immediately so the promise can never reject unhandled before assertions.
        const run = runStageModule({
            args: [account, '--script', join(dir, 'stage.ts')],
            keepSessionOpen: true,
            skipProcessHooks: true,
            abortFlagPath: flag,
            abortPollMs: 60_000,
            abortGraceMs: 40,
            source: { sha: 'test', dirty: [] },
            onLine: () => {},
        });
        let settledErr: unknown;
        let isSettled = false;
        const settled = run.then(
            () => { isSettled = true; return null; },
            (err: unknown) => { isSettled = true; settledErr = err; return err; },
        );
        for (let i = 0; i < 500 && cbs.length === 0 && !isSettled; i++) await Bun.sleep(10);
        expect(cbs.length).toBeGreaterThan(0);
        const tFirstCheck = Date.now();
        for (let i = 0; i < 10; i++) for (const cb of [...cbs]) cb();
        writeFileSync(flag, 'lockstep test abort\n');
        // Immediately after the previous check, onTick is throttled (no abort yet).
        for (let i = 0; i < 2; i++) for (const cb of [...cbs]) cb();
        const afterThrottledTick = Date.now();
        await Bun.sleep(80);
        if (afterThrottledTick - tFirstCheck < 240) expect(isSettled).toBe(false);
        // Past the 250 ms lockstep throttle window (still far below abortPollMs = 60 s), onTick catches the flag.
        const remaining = 270 - (Date.now() - tFirstCheck);
        if (remaining > 0) await Bun.sleep(remaining);
        for (let i = 0; i < 2; i++) for (const cb of [...cbs]) cb();
        const err = await settled;
        expect(err).toBe(settledErr);
        expect(err).toBeInstanceOf(Error);
        expect((err as Error).message).toMatch(/LIVE_ANOMALY_ABORT: lockstep test abort/);
    } finally {
        openHooks.delete(account.toLowerCase());
        if (prevLockstep === undefined) delete process.env.SIM_LOCKSTEP;
        else process.env.SIM_LOCKSTEP = prevLockstep;
        if (prevGuard === undefined) delete process.env.OWN_KILL_LOOT_GUARD;
        else process.env.OWN_KILL_LOOT_GUARD = prevGuard;
        rmSync(dir, { recursive: true, force: true });
    }
}, 15_000);

test('heldItems sees a same-ms lockstep bank deposit flushed before closeBank under a custom statusRoot', () => {
    const root = mkdtempSync(join(tmpdir(), 'run-module-bank-flush-'));
    const prevLockstep = process.env.SIM_LOCKSTEP;
    process.env.SIM_LOCKSTEP = '1';
    const account = `RunModBank${Date.now().toString(36)}`;
    const statusDir = dirname(statusFileFor(account, root));
    const sameMs = 1_797_800_000_000;
    const callbacks = new Set<() => void>();
    const fireTick = () => { for (const cb of [...callbacks]) cb(); };
    let inventory: Array<{ id: number; name: string; count: number }> = [{ id: 1275, name: 'Rune pickaxe', count: 1 }];
    let obs: { generation: number; at: number; items: Array<{ id: number; name: string; count: number }> } | null = null;
    const session: any = {
        name: account,
        sdk: { getState: () => ({ inventory, equipment: [], skills: [] }) },
        tick: () => 251,
        onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
        bankObservation: () => obs,
        bot: { closeBank: () => { obs = null; return { success: true }; } },
    };
    const handle = startStatus(session, 'localhost:8888', undefined, undefined, { dir: statusDir });
    try {
        // Pre-deposit openBank at `sameMs`.
        obs = { generation: 1, at: sameMs, items: [{ id: 995, name: 'Coins', count: 101 }] };
        fireTick();
        // Same-ms depositItem moves Rune pickaxe from pack to bank, then closeBank clears bankObservation().
        inventory = [];
        obs = { generation: 2, at: sameMs, items: [{ id: 995, name: 'Coins', count: 101 }, { id: 1275, name: 'Rune pickaxe', count: 1 }] };
        session.bot.closeBank();
        expect(session.bankObservation()).toBeNull();
        // Disk fallback path (no bankNamedView attached): reads flushed status file under custom statusRoot.
        expect(heldItems(session as Session, root)).toEqual({ Coins: 101, 'Rune pickaxe': 1 });

        // Hosted-pool asyncWriter path: bankNamedView avoids racing an in-flight async status write after closeBank.
        session.bankNamedView = handle.bankNamedView;
        obs = { generation: 3, at: sameMs, items: [{ id: 995, name: 'Coins', count: 101 }, { id: 1275, name: 'Rune pickaxe', count: 1 }, { id: 385, name: 'Shark', count: 2 }] };
        session.bot.closeBank();
        expect(heldItems(session as Session, root)).toEqual({ Coins: 101, 'Rune pickaxe': 1, Shark: 2 });
    } finally {
        handle.stop();
        if (prevLockstep === undefined) delete process.env.SIM_LOCKSTEP;
        else process.env.SIM_LOCKSTEP = prevLockstep;
        rmSync(root, { recursive: true, force: true });
    }
});

test('a row decides on the bank that the step before it left, before the status file has it', () => {
    const root = mkdtempSync(join(tmpdir(), 'run-module-row-now-')), account = `RunModNow${Date.now().toString(36)}`, file = statusFileFor(account, root);
    const name = 'x', inventory: { id: number; name: string; count: number }[] = [];
    let obs = { generation: 1, at: 1, items: [{ id: 560, name, count: 18 }] };
    const session: any = { name: account, sdk: { getState: () => ({ inventory, equipment: [], skills: [] }) }, tick: () => 1, onTick: () => () => {}, bankObservation: () => obs, bot: {} };
    const handle = startStatus(session, 'w1.example', undefined, undefined, { dir: dirname(file) });
    const view = (row: unknown) => parseStatusView(row, account), now = () => view(readStatusFile(file)), disk = () => view(JSON.parse(readFileSync(file, 'utf8')));
    const chaos = TREASURE_GOODS.find(s => s.text.includes('RUNES_HELD=562:'))!, logs = TREASURE_GOODS.find(s => s.text.includes('TREE=magic'))!;
    try {
        // The bank holds the death runes before the file does: the order for bolts is met, and the row farms no coins for it.
        obs = { generation: 2, at: 2, items: [{ id: 560, name, count: 185 }] };
        expect(stepShort(chaos, disk())).toEqual({ have: 18, of: 170 });
        expect(stepShort(chaos, now())).toBeNull();
        // Logs that a step banked count at once, also while the file still shows none.
        obs = { generation: 3, at: 3, items: [{ id: 1513, name, count: 12 }] };
        expect(stepShort(logs, disk())).toEqual({ have: 0, of: 12 });
        expect(stepShort(logs, now())).toBeNull();
    } finally { handle.stop(); rmSync(root, { recursive: true, force: true }); }
});
