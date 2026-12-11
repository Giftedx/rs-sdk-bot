import { describe, expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lastReceiptState, stageDrift } from './stage-receipt';

// IronHaggis between plan-40-heroes-quest (receipt 20:14) and the passing plan-41-rune-axe attempt (21:48): a rune
// pickaxe and 1,475,250 Thieving XP (700 knight picks at 2,107.5 XP) appeared, and no plan-41 session picked a pocket.
const PLAN_40 = { Mining: 1_709_312, Smithing: 1_231_932, Agility: 454_787, Thieving: 1_509_777 };
const PLAN_41_LOGIN = { Mining: 1_709_312, Smithing: 1_231_932, Agility: 454_787, Thieving: 2_985_027 };

const receiptsFile = (rows: unknown[]) => {
    const file = join(mkdtempSync(join(tmpdir(), 'stage-drift-')), 'receipts.jsonl');
    writeFileSync(file, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
    return file;
};

describe('stage drift', () => {
    test('the XP gained since the last receipt with a state, per skill', () => {
        const drift = stageDrift({ stage: 'plan-40-heroes-quest', state: { skills: PLAN_40 } }, PLAN_41_LOGIN);
        expect(drift).toEqual({ since: 'plan-40-heroes-quest', skills: { Thieving: 1_475_250 } });
    });

    test('no gain, no receipt, or a skill the receipt does not hold: no drift', () => {
        expect(stageDrift({ stage: 'plan-40-heroes-quest', state: { skills: PLAN_40 } }, PLAN_40)).toBeUndefined();
        expect(stageDrift(undefined, PLAN_41_LOGIN)).toBeUndefined();
        expect(stageDrift({ stage: 'x', state: { skills: {} } }, PLAN_41_LOGIN)).toBeUndefined();
    });

    test('the newest receipt of the account that holds a state: a failed attempt without one is passed over', () => {
        const file = receiptsFile([
            { stage: 'plan-40-heroes-quest', account: 'IronHaggis', finishedAt: '2026-12-10T20:14:22.315Z', state: { qp: 103, skills: PLAN_40 } },
            { stage: 'plan-41-rune-axe', account: 'IronHaggis', finishedAt: '2026-12-10T20:25:14.604Z', state: null, exitCode: 1 },
            { stage: 'plan-05-other', account: 'IrnBru', finishedAt: '2026-12-10T20:30:00.000Z', state: { qp: 1, skills: { Thieving: 0 } } },
        ]);
        const last = lastReceiptState(file, 'ironhaggis');
        expect(last?.stage).toBe('plan-40-heroes-quest');
        expect(last?.state.skills.Thieving).toBe(1_509_777);
        expect(lastReceiptState(file, 'Nobody')).toBeUndefined();
        expect(lastReceiptState(join(tmpdir(), 'no-such-receipts.jsonl'), 'IronHaggis')).toBeUndefined();
    });
});
