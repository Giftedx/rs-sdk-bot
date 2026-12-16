import { describe, expect, test } from 'bun:test';
import { RETALIATE_OFF, RETALIATE_ON } from '../src/combat-leave';
import { retaliateClick } from '../src/ironman-pvp';

const WILD = { x: 3090, z: 3530 };
const EDGE = { x: 3094, z: 3491 };

describe('auto-retaliate on an Iron Man stage', () => {
    test('in the Wilderness it turns auto-retaliate off', () => {
        expect(retaliateClick(WILD, true, false)).toEqual({ componentId: RETALIATE_OFF, turnedOff: true });
        expect(retaliateClick(WILD, false, true)).toBeNull();
    });

    test('out of the Wilderness it turns it on again only when the guard turned it off', () => {
        expect(retaliateClick(EDGE, false, true)).toEqual({ componentId: RETALIATE_ON, turnedOff: false });
        expect(retaliateClick(EDGE, false, false)).toBeNull();
        expect(retaliateClick(EDGE, true, false)).toBeNull();
    });

    test('an unknown state sends nothing', () => {
        expect(retaliateClick(undefined, true, false)).toBeNull();
        expect(retaliateClick(WILD, undefined, false)).toBeNull();
    });
});
