import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rehearsedPart } from '../scripts/specialist-holders';
import { parseStageHolderArgs, partKit } from './stage-holder';

test('the part of a holder is the pack and the bank of its rehearsed supplier', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stage-holder-'));
    try {
        const path = join(dir, 'segment.json');
        writeFileSync(path, JSON.stringify({ suppliers: [
            { save: { inventory: [{ id: 2347, count: 1 }, { id: 2351, count: 1 }, { id: 2351, count: 1 }], bank: [{ id: 2351, count: 4 }] } },
            { save: { inventory: [{ id: 566, count: 4 }], bank: [] } },
        ] }));
        expect(partKit(rehearsedPart(path, 0, 2))).toEqual([
            { id: 2347, name: 'Hammer', count: 1, stackable: false },
            { id: 2351, name: 'Iron bar', count: 6, stackable: false },
        ]);
        expect(partKit(rehearsedPart(path, 1, 2))).toEqual([{ id: 566, name: 'Soul rune', count: 4, stackable: true }]);
        expect(() => rehearsedPart(path, 0, 8)).toThrow(/has 2 suppliers, not 8/);
        expect(() => rehearsedPart(join(dir, 'none.json'), 0, 2)).toThrow(/has 0 suppliers, not 2/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('the receipts go to the folder that the launch reads, and a wrong flag is an error', () => {
    expect(parseStageHolderArgs(['Dipstick', 'YewFirst', '--for=HaggisSmith', '--runner=1/2', '--bank-x=3092'])).toMatchObject({
        donor: 'Dipstick', holder: 'YewFirst', specialist: 'haggissmith', index: 1, count: 2, dryRun: false,
        out: '.practice/specialist-launch/haggissmith/yewfirst', bank: ['--bank-x=3092'],
    });
    expect(() => parseStageHolderArgs(['Dipstick', 'YewFirst', '--for=HaggisSmith', '--runner=2/2'])).toThrow(/usage/);
    expect(() => parseStageHolderArgs(['Dipstick', 'YewFirst', '--for=HaggisSmith', '--runner=0/2', '--kit=prayer'])).toThrow(/unknown flag/);
});
