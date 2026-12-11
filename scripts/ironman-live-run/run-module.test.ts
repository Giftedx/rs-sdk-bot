import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
});
