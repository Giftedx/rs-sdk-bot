import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

test('each report of a run refuses a name that nobody knows: exit code 2, the known names, and no numbers', () => {
    const root = mkdtempSync(join(tmpdir(), 'unknown-names-')), logs = join(root, '.practice', 'ironman-live-run', 'logs');
    try {
        mkdirSync(join(logs, 'HaggisNew'), { recursive: true });
        writeFileSync(join(logs, 'HaggisNew', 'plan-02-waterfall.log'), '=== [2026-01-01T00:00:00.000Z] START plan-02-waterfall account=HaggisNew release=x ===\nSTART 1 1 0\nLEDGER ticks=60 idle=1 move=1 bot=HaggisNew\n');
        const run = (...args: string[]) => {
            const r = Bun.spawnSync([process.execPath, ...args], { cwd: resolve(import.meta.dir, '..'), stdout: 'pipe', stderr: 'pipe', windowsHide: true });
            return [r.exitCode, r.stdout.toString().trim(), r.stderr.toString().trim()];
        };
        const refusal = 'No account has the name HagisNew. Known: HaggisNew';
        expect(run('scripts/ironman-live-run/stage-table.ts', 'HagisNew', '--logs', logs)).toEqual([2, '', refusal]);
        expect(run('tools/ironman-stage-audit.ts', 'HagisNew', '--no-write', '--root', root)).toEqual([2, '', refusal]);
        expect(run('tools/ironman-stage-review.ts', 'waterfall', '--account', 'HagisNew', '--root', root)).toEqual([2, '', refusal]);
        expect(run('tools/race.ts', 'HagisNew', '--lost', '--root', root)).toEqual([2, '', 'No run has the name HagisNew. Live: none. Finished: none.']);
        // The state files of the checkout tell the known names here: a worktree and CI have none.
        expect(run('scripts/ironman-live-run/live-watch.ts', 'HagisNew')).toEqual([2, '', expect.stringMatching(/^No account has the name HagisNew\. |has the state of no account/)]);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}, 20_000);
