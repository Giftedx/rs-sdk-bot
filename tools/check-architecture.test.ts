import { expect, test } from 'bun:test';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { checkArchitecture, ROUTE_SLOW_BANK_RATCHET } from './check-architecture';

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

        const errs = checkArchitecture(dir);
        expect(errs.some(e => e.includes('scripts/bad-guard.ts') && e.includes('PRAYER_GUARD'))).toBe(true);
        expect(errs.some(e => e.includes('scripts/route/orphan.ts') && e.includes('orphan'))).toBe(true);
        expect(errs.some(e => e.includes('zoo-iron.ts') && e.includes('exceeds ratchet cap'))).toBe(true);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
