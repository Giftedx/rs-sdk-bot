import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// .claude/settings.json is shared by every Claude Code session in this repository, the coordinator builds included.
const settings = JSON.parse(readFileSync(join(import.meta.dir, '..', '.claude', 'settings.json'), 'utf8'));

test('Glob skips gitignored files, so a root Glob does not walk .practice and time out', () => {
    expect(settings.env?.CLAUDE_CODE_GLOB_NO_IGNORE).toBe('false');
});

test('tool reads and edits of bot.env are denied', () => {
    expect(settings.permissions?.deny).toEqual(expect.arrayContaining(['Read(**/bot.env)', 'Edit(**/bot.env)']));
});

test('fast read-only dev tools are pre-approved', () => {
    expect(settings.permissions?.allow).toEqual(expect.arrayContaining([
        'Bash(bun tools/test-shards.ts --changed * --list*)',
        'Bash(bun tools/check-architecture.ts*)',
        'Bash(bun tools/brief.ts *)',
        'Bash(bun tools/game-data.ts *)',
        'Bash(bun tools/branch-overlap.ts*)',
        'Bash(bun packages/core/src/replay.ts *)',
        'Bash(bun tools/run-files.ts *)',
    ]));
});

test('heavy full-repo checks stay out of permissions.allow', () => {
    const allow: string[] = settings.permissions?.allow ?? [];
    for (const bad of ['bun run test', 'bun run typecheck', 'tools/ci-gate.ts', 'tools/route-impact.ts --run']) {
        expect(allow.some(entry => entry.includes(bad)), `unexpected allow entry for ${bad}`).toBe(false);
    }
});
