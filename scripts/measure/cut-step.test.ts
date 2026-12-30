import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { firstEntryLine } from './cut-row';
import { parseStepCut, stepCutResult } from './cut-step';

const bench = { SIM_LOCKSTEP: '1' }, step = 'scripts/route/steel-nails.ts 12 -- GUILD_COAL=1';

test('a step cut takes a tick and a step text, and runs a bench account in lockstep only', () => {
    expect(parseStepCut(['aiob_7', '250', step], bench)).toMatchObject({ account: 'aiob_7', tick: 250, first: false,
        step: { script: 'scripts/route/steel-nails.ts', args: ['12', 'GUILD_COAL=1'], env: {} } });
    expect(parseStepCut(['aiob_7', '250', step, '--first-entry'], bench).first).toBe(true);
    expect(parseStepCut(['aiob_7', 'ground:1591', step], bench)).toMatchObject({ tick: 0, drop: 1591 });
    expect(parseStepCut(['aiob_7', 'waits', step], bench)).not.toHaveProperty('drop');
    expect(() => parseStepCut(['aiob_7', 'ground:', step], bench)).toThrow('tick');
    expect(() => parseStepCut(['HaggisNew', '250', step], bench)).toThrow('lockstep bench account');
    expect(() => parseStepCut(['aiob_7', '250', step], {})).toThrow('lockstep bench account');
    expect(() => parseStepCut(['aiob_7', '0', step], bench)).toThrow('tick');
    expect(() => parseStepCut(['aiob_7', '250', 'rm -rf'], bench)).toThrow('scripts/');
});

test('the result adds the ticks of both entries and one relog, and needs the logout and the second pass', () => {
    const first = { code: 0, out: 'RESULT fail practice cut at tick 250\nLEDGER ticks=253 xp=1\nLOGOUT logged-out\n' };
    const second = { code: 0, out: 'RESULT ok steel-nails {}\nLEDGER ticks=700 xp=1\nLOGOUT logged-out\n' };
    expect(stepCutResult(250, first, second)).toBe('RESULT ok cut-step {"cut":250,"stopped":true,"entries":[253,700],"ticks":959}');
    expect(stepCutResult(250, first, { code: 1, out: 'RESULT fail x\nLEDGER ticks=9 xp=1\n' })).toStartWith('RESULT fail cut-step ');
    expect(stepCutResult(250, { ...first, out: 'LEDGER ticks=253 xp=1\nLOGOUT refused\n' }, second)).toStartWith('RESULT fail cut-step ');
    expect(stepCutResult(250, { ...first, code: 1 }, null)).toBe('RESULT fail cut-step {"cut":250,"stopped":false,"entries":[253],"ticks":253}');
    // The first entry ended by itself for a logged-out wait.
    expect(stepCutResult(9000, { code: 1, out: 'RESULT fail dragons contested wait_offline=75 site=blue-dragons\nLOGOUT logged-out\nLEDGER ticks=300 xp=1\n' }, second)).toStartWith('RESULT ok cut-step ');
    // The first entry completed the quest, and a live row then skips the step.
    expect(stepCutResult(250, first, { code: 1, out: 'LEDGER ticks=1 xp=0\nRESULT fail quest-sweep arena refused: Fight Arena is complete\n' })).toStartWith('RESULT ok cut-step ');
});

test('a quest module that the step imports while it plays reads the settings of the step in the first entry', async () => {
    const root = resolve(import.meta.dir, '..', '..'), practice = join(root, '.practice');
    mkdirSync(practice, { recursive: true });
    const dir = mkdtempSync(join(practice, 'cut-step-'));
    try {
        writeFileSync(join(dir, 'quest.ts'), `console.log('QUEST_SETTING ' + process.env.QUEST_PASSING_STOPS);\n`);
        writeFileSync(join(dir, 'sweep.ts'), `await import('./quest');\n`);
        const proc = Bun.spawn(['bun', join(import.meta.dir, 'cut-step.ts'), 'aiob_7', '250', `scripts/../.practice/${basename(dir)}/sweep.ts QUEST_PASSING_STOPS=1`],
            { cwd: root, stdout: 'pipe', stderr: 'pipe', windowsHide: true, env: { ...process.env, ...bench } });
        const out = await new Response(proc.stdout).text();
        expect(out.split(/\r?\n/)).toContain(firstEntryLine('QUEST_SETTING 1'));
    } finally { rmSync(dir, { recursive: true, force: true }); }
});
