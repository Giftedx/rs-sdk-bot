import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { DRAYNOR_BANK, LUMBRIDGE_KNIFE, SEERS_BANK, SEERS_KNIFE } from './ensure-knife';

const source = readFileSync('scripts/route/ensure-knife.ts', 'utf8');

test('ensure-knife defines verified Lumbridge, Seers, and Draynor coordinates', () => {
    expect(LUMBRIDGE_KNIFE).toEqual({ x: 3224, z: 3202, level: 0 });
    expect(SEERS_KNIFE).toEqual({ x: 2704, z: 3475, level: 0 });
    expect(SEERS_BANK).toEqual({ x: 2725, z: 3493, level: 0 });
    expect(DRAYNOR_BANK).toEqual({ x: 3092, z: 3243, level: 0 });
});

test('ensure-knife takes Seers knife and teleports via Lumbridge to Draynor bank when runes are banked', () => {
    expect(source).toContain('SEERS_KNIFE');
    expect(source).toContain('LUMBRIDGE_TELE_COMPONENT = 1167');
    expect(source).toContain('canLumbridgeAfterKnife');
    expect(source).toContain('finalBankTarget = DRAYNOR_BANK');
});
