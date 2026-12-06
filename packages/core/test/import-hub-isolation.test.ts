import { describe, expect, test } from 'bun:test';
import { relative, resolve } from 'node:path';

const ROOT = resolve(import.meta.dir, '..', '..', '..');

function loadedModulesFor(entry: string): string[] {
    const script = [
        `await import(${JSON.stringify(resolve(ROOT, entry))});`,
        `console.log(JSON.stringify(Object.keys(require.cache)));`,
    ].join('\n');
    const p = Bun.spawnSync(['bun', '-e', script], {
        cwd: ROOT,
        windowsHide: true,
        env: { ...process.env },
    });
    if (p.exitCode !== 0) {
        throw new Error(`probe ${entry} failed: ${p.stderr.toString()}`);
    }
    const line = p.stdout.toString().trim().split('\n').at(-1) ?? '[]';
    const raw = JSON.parse(line) as string[];
    return raw
        .map(f => relative(ROOT, f).replace(/\\/g, '/'))
        .filter(f => !f.startsWith('..') && !f.includes('node_modules/'))
        .sort();
}

describe('eager-import hub isolation for loaded-dep route caching', () => {
    test('plan-stages loads ironman-schedule without pulling in the ironman-model optimizer', () => {
        const mods = loadedModulesFor('scripts/ironman-live-run/plan-stages.ts');
        expect(mods).toContain('packages/planner/src/ironman-schedule.ts');
        expect(mods).not.toContain('packages/planner/src/ironman-model.ts');
    });

    test('quest-lib and quest-priest do not eagerly load gather execution, sweep travel, presets, or combat workers', () => {
        const mods = loadedModulesFor('scripts/generated/quest-priest.ts');
        expect(mods).toContain('packages/core/src/magic-kit.ts');
        expect(mods).toContain('packages/workers/src/quest/sweep-needs.ts');
        for (const forbidden of [
            'packages/core/src/gather/execute.ts',
            'packages/core/src/gather.ts',
            'packages/workers/src/quest/sweep.ts',
            'packages/workers/src/quest/sweep-travel.ts',
            'packages/practice/src/presets.ts',
            'packages/workers/src/combat.ts',
            'packages/core/src/haggisgate.ts',
            'packages/core/src/specialist-launch.ts',
            'packages/core/src/worker-release.ts',
        ]) {
            expect(mods).not.toContain(forbidden);
        }
    });

    test('inprocess/connect and bot/open defer live-fleet modules while still enforcing reserved-account gates', async () => {
        const mods = loadedModulesFor('packages/core/src/inprocess/connect.ts');
        for (const forbidden of [
            'packages/core/src/fleet-vault.ts',
            'packages/core/src/fleet-lease.ts',
            'packages/core/src/fleet-trade-claim.ts',
            'packages/core/src/haggisgate.ts',
            'packages/core/src/specialist-launch.ts',
            'packages/core/src/launch-evidence.ts',
            'packages/core/src/plan-lock.ts',
            'packages/core/src/session-recovery-permit.ts',
            'packages/core/src/worker-release.ts',
        ]) {
            expect(mods).not.toContain(forbidden);
        }

        // Adversarial: Haggis login on localhost must still load haggisgate and refuse without HAGGIS_RUN=1.
        const { connectInProcess } = await import('../src/inprocess');
        const prev = process.env.HAGGIS_RUN;
        delete process.env.HAGGIS_RUN;
        try {
            await expect(connectInProcess({ name: 'haggis', password: 'x', server: 'localhost:8888' })).rejects.toThrow(/Haggis login refused/i);
        } finally {
            if (prev !== undefined) process.env.HAGGIS_RUN = prev;
        }
    });
});
