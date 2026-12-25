import { expect, test } from 'bun:test';
import { parseStepCut, stepCutResult } from './cut-step';

const bench = { SIM_LOCKSTEP: '1' }, step = 'scripts/route/steel-nails.ts 12 -- GUILD_COAL=1';

test('a step cut takes a tick and a step text, and runs a bench account in lockstep only', () => {
    expect(parseStepCut(['aiob_7', '250', step], bench)).toMatchObject({ account: 'aiob_7', tick: 250, first: false,
        step: { script: 'scripts/route/steel-nails.ts', args: ['12', 'GUILD_COAL=1'], env: {} } });
    expect(parseStepCut(['aiob_7', '250', step, '--first-entry'], bench).first).toBe(true);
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
});
