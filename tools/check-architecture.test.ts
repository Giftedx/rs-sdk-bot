import { expect, test } from 'bun:test';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { checkArchitecture, closeThenWalkLines, PARALLEL_COPIES_RATCHET, parallelCopyErrors, RAW_PRAYER_BUTTONS, rawPrayerLines, ROUTE_SLOW_BANK_RATCHET, WORKER_SLOW_BANK_RATCHET, INLINE_COUNT_SUM_RE } from './check-architecture';

const repoRoot = resolve(import.meta.dir, '..');

test('check-architecture passes cleanly on the current repository', () => {
    expect(checkArchitecture(repoRoot)).toEqual([]);
});

test('check-architecture blocks new guard disables, duplicate window checks, orphans, and slow-bank regressions', () => {
    const dir = mkdtempSync(join(tmpdir(), 'arch-gate-'));
    try {
        mkdirSync(join(dir, 'packages/core/src/prayer-guard'), { recursive: true });
        mkdirSync(join(dir, 'packages/workers/src'), { recursive: true });
        mkdirSync(join(dir, 'scripts/route'), { recursive: true });
        mkdirSync(join(dir, 'scripts/ironman-live-run'), { recursive: true });
        for (const rel of [
            'packages/core/src/eat-guard.ts',
            'packages/core/src/sustain.ts',
            'packages/core/src/tick-burst.ts',
            'packages/core/src/prayer-guard/interactions.ts',
        ]) {
            cpSync(join(repoRoot, rel), join(dir, rel));
        }
        writeFileSync(join(dir, 'scripts/route/orphan.ts'), 'export const x = 1;\n');
        writeFileSync(join(dir, 'scripts/bad-guard.ts'), "process.env.PRAYER_GUARD = '0';\n");
        writeFileSync(join(dir, 'scripts/ironman-live-run/caller.ts'), "import '../route/steel-nails';\n");
        const capped = Object.keys(ROUTE_SLOW_BANK_RATCHET).find(k => k.endsWith('zoo-iron.ts'))!;
        writeFileSync(
            join(dir, capped),
            `${readFileSync(join(repoRoot, capped), 'utf8')}\nawait s.bot.withdrawItem(row, 1); await s.bot.openBank();\n`,
        );
        writeFileSync(join(dir, 'scripts/route/steel-nails.ts'), 'export {};\n');
        mkdirSync(join(dir, 'packages/brain/src'), { recursive: true });
        writeFileSync(join(dir, 'packages/brain/src/sums.ts'), [
            'const a = inv.filter(i => i.id === 1).reduce((n, i) => n + i.count, 0);',
            'const b = inv.reduce((n: number, i: any) => (i.id === 2 ? n + (i.count ?? 1) : n), 0);',
            'const c = countById(inv, 3);',
        ].join('\n'));
        writeFileSync(join(dir, 'packages/brain/src/sums.test.ts'), 'const t = inv.reduce((n, i) => n + i.count, 0);\n');
        const workerCapped = 'packages/workers/src/gather/mining.ts';
        const workerCap = WORKER_SLOW_BANK_RATCHET[workerCapped]!;
        mkdirSync(join(dir, 'packages/workers/src/gather'), { recursive: true });
        writeFileSync(join(dir, workerCapped), 'await s.bot.openBank();\n'.repeat(workerCap + 1));
        writeFileSync(join(dir, 'packages/workers/src/gather/at-cap.ts'), '');
        writeFileSync(join(dir, 'packages/workers/src/uncapped.ts'), 'await original.bot.depositItem(row, -1);\n');
        writeFileSync(join(dir, 'scripts/swarm.ts'), "export * from '../packages/fleet/src/swarm';\n");
        writeFileSync(join(dir, 'scripts/uses-shim.ts'), "import { a } from './swarm';\nexport const b = await import('./pk.ts');\n");
        writeFileSync(join(dir, 'scripts/uses-shim.test.ts'), "import { a } from './quest-sustain';\n");
        writeFileSync(join(dir, 'scripts/uses-package.ts'), "import { a } from '../packages/fleet/src/swarm';\n");

        const errs = checkArchitecture(dir);
        expect(errs.filter(e => e.includes('inline item-count sums'))).toEqual([
            'packages/brain: 2 inline item-count sums exceed ratchet cap 0; use countById/countWhere/sumCounts of packages/core/src/inventory-count.ts',
        ]);
        expect(errs.filter(e => e.includes('imports shim')).sort()).toEqual([
            "scripts/uses-shim.test.ts: imports shim './quest-sustain'; import the package module it re-exports",
            "scripts/uses-shim.ts: imports shim './pk.ts'; import the package module it re-exports",
            "scripts/uses-shim.ts: imports shim './swarm'; import the package module it re-exports",
        ]);
        expect(errs.some(e => e.includes('scripts/bad-guard.ts') && e.includes('PRAYER_GUARD'))).toBe(true);
        expect(errs.some(e => e.includes('scripts/route/orphan.ts') && e.includes('orphan'))).toBe(true);
        expect(errs.some(e => e.includes('zoo-iron.ts') && e.includes('exceeds ratchet cap'))).toBe(true);
        expect(errs.some(e => e.includes(workerCapped) && e.includes(`count ${workerCap + 1} exceeds ratchet cap ${workerCap}`))).toBe(true);
        expect(errs.some(e => e.includes('packages/workers/src/uncapped.ts') && e.includes('exceeds ratchet cap 0'))).toBe(true);
        expect(errs.some(e => e.includes('at-cap.ts'))).toBe(false);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('the inline sum gate counts items, and leaves a sum of coins or weighted points alone', () => {
    const counts = (line: string) => line.match(INLINE_COUNT_SUM_RE)?.length ?? 0;
    for (const items of [
        'rows.reduce((sum, i) => sum + i.count, 0);',
        'rows.reduce((sum, i) => sum + (i.count ?? 1), 0);',
        'short.reduce((sum, i) => sum + (i.count - held(i.id)), 0);',
        'rows.reduce((n, i) => n + i.count, 0) * 3;',
    ]) expect([items, counts(items)]).toEqual([items, 1]);
    for (const coins of [
        'short.reduce((sum, i) => sum + (i.count - held(i.id)) * most(i.id), 0);',
        'short.reduce((sum, i) => sum + most(i.id) * (i.count - held(i.id)), 0);',
        'rows.reduce((n, r) => n + r.count * price(r.id), 0);',
        'rows.reduce((n, r) => n + (r.count ?? 1) * price(r.id), 0);',
    ]) expect([coins, counts(coins)]).toEqual([coins, 0]);
});

test('check-architecture flags a hand-rolled window check in any file and a route named only by a bare word or a comment', () => {
    const dir = mkdtempSync(join(tmpdir(), 'arch-gate-strict-'));
    try {
        mkdirSync(join(dir, 'packages/core/src/prayer-guard'), { recursive: true });
        mkdirSync(join(dir, 'packages/workers/src'), { recursive: true });
        mkdirSync(join(dir, 'scripts/route'), { recursive: true });
        for (const rel of ['packages/core/src/eat-guard.ts', 'packages/core/src/sustain.ts', 'packages/core/src/tick-burst.ts', 'packages/core/src/prayer-guard/interactions.ts']) {
            cpSync(join(repoRoot, rel), join(dir, rel));
        }
        writeFileSync(join(dir, 'packages/workers/src/own-window.ts'), 'export const busy = (st: any) => st?.bank?.isOpen || st?.shop?.isOpen;\n');
        for (const stem of ['by-word', 'by-comment', 'by-import', 'by-step']) writeFileSync(join(dir, `scripts/route/${stem}.ts`), 'export {};\n');
        writeFileSync(join(dir, 'scripts/caller.ts'), [
            "const label = 'by-word';",
            '// scripts/route/by-comment.ts is named here only in a comment.',
            "import './route/by-import';",
            "const step = { text: 'scripts/route/by-step.ts 20' };",
            'export { label, step };',
        ].join('\n'));
        const errs = checkArchitecture(dir);
        expect(errs).toContain('packages/workers/src/own-window.ts: hand-rolled service window check duplicates windows.ts');
        expect(errs).toContain('scripts/route/by-word.ts: orphan scripts/route module not referenced by any caller');
        expect(errs).toContain('scripts/route/by-comment.ts: orphan scripts/route module not referenced by any caller');
        expect(errs.some(e => e.includes('by-import') || e.includes('by-step'))).toBe(false);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('check-architecture holds the parallel copies at their caps: a new copy fails and a removed copy asks for a lower cap', () => {
    const dir = mkdtempSync(join(tmpdir(), 'arch-gate-copies-'));
    try {
        mkdirSync(join(dir, 'packages/workers/src/pvp'), { recursive: true });
        writeFileSync(join(dir, 'packages/workers/src/pvp/one.ts'), 'export function isMulti(x: number) { return x > 0; }\n');
        writeFileSync(join(dir, 'packages/workers/src/pvp/two.ts'), 'export const inMulti = (x: number) => x > 0;\n');
        const errs = parallelCopyErrors(dir, { ...PARALLEL_COPIES_RATCHET, 'PC-1': 1 });
        expect(errs.some(e => e.startsWith('PC-1 ') && e.includes('2 copies exceed ratchet cap 1'))).toBe(true);
        expect(errs.some(e => e.startsWith('PC-2 ') && e.includes('lower its cap'))).toBe(true);
        expect(parallelCopyErrors(dir, {}).every(e => e.includes('no cap in PARALLEL_COPIES_RATCHET'))).toBe(true);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('closeThenWalkLines finds a bank close that a walk follows and passes the walks that leave the bank in the same tick', () => {
    const flagged = [
        'async function a(s) {',
        '    await s.bot.closeBank();',
        '    // to the rocks',
        '    await walkToTile(site.center, 2);',
        '}',
        'async function b(q) {',
        '    await closeBankChecked(q);',
        '    if (need) {',
        "        await q.travel('to shop', SHOP);",
        '    }',
        '}',
        'async function c(s) {',
        "    await s.direct({ type: 'closeModal', reason: 'x' });",
        '    await waitUntil(s, st => !st.bank.isOpen, { timeoutTicks: 4 });',
        '    await walk(s, SPOT);',
        '}',
    ].join('\n');
    expect(closeThenWalkLines(flagged)).toEqual([2, 7, 13]);
    const passed = [
        'async function a(s) {',
        '    await walkFromBank(s, () => walkToTile(site.center, 2));',
        '}',
        'async function b(q) {',
        '    if (need) {',
        "        await fromBank(q, () => q.travel('to shop', SHOP));",
        '    }',
        '    await closeBankChecked(q);',
        '    await buyFromNpcShop(q, /^bob$/i, []);',
        '}',
        'async function c(s) {',
        "    await s.direct({ type: 'closeModal', reason: 'x' });",
        '    await walk(s, SPOT);',
        '}',
        'async function d(s) {',
        '    if (gather) await leaveBank(s);',
        '    else await s.bot.closeBank();',
        '    return;',
        '}',
    ].join('\n');
    expect(closeThenWalkLines(passed)).toEqual([]);
});

test('check-architecture fails a new bank close that a walk follows outside scripts/measure', () => {
    const dir = mkdtempSync(join(tmpdir(), 'arch-close-walk-'));
    try {
        const body = 'export async function f(s: any) {\n    await s.bot.closeBank();\n    await walkTo(s, 1, 2);\n}\n';
        mkdirSync(join(dir, 'scripts', 'measure'), { recursive: true });
        mkdirSync(join(dir, 'packages', 'workers', 'src'), { recursive: true });
        writeFileSync(join(dir, 'scripts', 'measure', 'probe.ts'), body);
        writeFileSync(join(dir, 'packages', 'workers', 'src', 'job.ts'), body);
        const errors = checkArchitecture(dir).filter(e => e.includes('bank closes that a walk follows'));
        expect(errors).toEqual([
            'packages/workers/src/job.ts: 1 bank closes that a walk follows (lines 2) exceed ratchet cap 0; leave the bank with walkFromBank or leaveBank of packages/core/src/bank-trip.ts',
        ]);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('check-architecture fails a prayer button that a script sends past the prayer guard', () => {
    const button = "    void s.direct({ type: 'togglePrayer', prayerIndex: 13, reason: 'SDK' });\n";
    expect(rawPrayerLines(`const f = () => {\n${button}};\n`)).toEqual([2]);
    expect(rawPrayerLines(`const f = () => {\n    if (q.prayerGuardOn()) return;\n${button}};\n`)).toEqual([]);
    expect(rawPrayerLines(`const f = () => {\n    const hold = q.holdPrayer();\n${button}    hold.release();\n};\n`)).toEqual([]);
    expect(rawPrayerLines(`// q.holdPrayer() is not here\n${button}`)).toEqual([2]);
    expect(Object.values(RAW_PRAYER_BUTTONS).every(r => r.cap > 0 && r.why.length > 10)).toBe(true);
    const dir = mkdtempSync(join(tmpdir(), 'arch-prayer-'));
    try {
        mkdirSync(join(dir, 'scripts', 'measure'), { recursive: true });
        mkdirSync(join(dir, 'scripts', 'generated'), { recursive: true });
        writeFileSync(join(dir, 'scripts', 'measure', 'probe.ts'), button);
        writeFileSync(join(dir, 'scripts', 'generated', 'quest-new.ts'), button);
        const errors = checkArchitecture(dir).filter(e => e.includes('past the prayer guard'));
        expect(errors).toHaveLength(1);
        expect(errors[0]).toStartWith('scripts/generated/quest-new.ts: 1 prayer buttons past the prayer guard (lines 1) exceed cap 0');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('check-architecture fails a tools/ironman-*.ts file absent from the ironman-hill-climb skill', () => {
    const dir = mkdtempSync(join(tmpdir(), 'arch-ironman-skill-'));
    try {
        const skillDir = join(dir, '.claude', 'skills', 'ironman-hill-climb');
        mkdirSync(skillDir, { recursive: true });
        mkdirSync(join(dir, 'tools'), { recursive: true });
        writeFileSync(join(dir, 'tools', 'ironman-named.ts'), 'export const a = 1;\n');
        writeFileSync(join(dir, 'tools', 'ironman-missing.ts'), 'export const b = 2;\n');
        writeFileSync(join(skillDir, 'SKILL.md'), 'Uses `tools/ironman-named.ts`.\n');
        writeFileSync(join(skillDir, 'reference.md'), '# Reference\n');
        const errors = checkArchitecture(dir).filter(e => e.includes('Ironman tool is not named'));
        expect(errors).toEqual([
            'tools/ironman-missing.ts: Ironman tool is not named in .claude/skills/ironman-hill-climb/SKILL.md or reference.md',
        ]);
        writeFileSync(join(skillDir, 'reference.md'), '# Reference\nSee `tools/ironman-missing.ts`.\n');
        expect(checkArchitecture(dir).filter(e => e.includes('Ironman tool is not named'))).toEqual([]);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('check-architecture fails a pending .rejects or .resolves matcher in a test of the async Git claims', () => {
    const dir = mkdtempSync(join(tmpdir(), 'arch-nested-tick-'));
    try {
        const tests = join(dir, 'packages', 'core', 'test'), claim = 'acquireFleetSwarmClaim' + 'Async(a, target)';
        mkdirSync(tests, { recursive: true });
        writeFileSync(join(tests, 'pending.test.ts'), `await expect(${claim}).rejects.toThrow('held');\n`);
        writeFileSync(join(tests, 'settled.test.ts'), `expect((await rejection(${claim})).message).toContain('held');\n`);
        writeFileSync(join(tests, 'other.test.ts'), "await expect(Promise.reject(Error('x'))).rejects.toThrow('x');\n");
        const errors = checkArchitecture(dir).filter(e => e.includes('beside async Git children'));
        expect(errors).toHaveLength(1);
        expect(errors[0]).toStartWith('packages/core/test/pending.test.ts: ');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
