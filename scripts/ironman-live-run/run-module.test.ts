import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openHooks } from '../../packages/core/src/bot';
import type { Session } from '../../packages/core/src/inprocess';
import { markRelogEnded } from '../../packages/core/src/relog-chain';
import { runStageModule } from './run-module';

describe('runStageModule', () => {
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
        expect(stagedHelpersValid(span, ['quest_arrav_staged', 'quest_hero_assist'])).toBe(true);
        expect(stagedHelpersValid(span, ['quest_hero_assist'])).toBe(true);
        expect(stagedHelpersValid(sessionSpan(stages, 'heroes-quest'), ['quest_arrav_staged'])).toBe(false);
        expect(stagedHelpersValid(span, ['quest_hero_assist', 'quest_hero_assist'])).toBe(false);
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
        expect(body).toContain('for (const [k, v] of Object.entries(stageGameplay(!!stage.needsAlt, base)))');
        expect(body).toContain("...(partner ? ['--alt', account + partner] : [])");
    });
});
