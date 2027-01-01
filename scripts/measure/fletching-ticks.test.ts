import { expect, test } from 'bun:test';
import { xpForLevel } from '../../packages/planner/src/curve';
import { OBJ_HEADLESS_ARROW } from '../fletching-specialist';
import { arrowOrder, tickTable, tightSupplies, TIGHT_KINDS } from './fletching-ticks';

test('each Fletching case supplies the first action through the action that reaches 99', () => {
    for (const kind of TIGHT_KINDS) {
        const order = arrowOrder(kind), stock = tightSupplies(kind);
        let xp = 0;
        for (const tier of order) {
            if (xp < xpForLevel(tier.reqLevel) || xp >= xpForLevel(99)) throw Error(kind);
            xp += tier.xpPerAction;
            stock[tier.tipId]! -= 15;
            stock[OBJ_HEADLESS_ARROW]! -= 15;
        }
        expect(xp).toBeGreaterThanOrEqual(xpForLevel(99));
        expect(Object.values(stock).filter(Boolean)).toEqual(kind === 'late' ? [1] : []);
    }
});

test('count only accepted actions from the specialist, even when the helper logs in first', () => {
    const table = tickTable([
        't=5 kit in OpHeldU ok=true',
        't=12 bow in IdkSaveDesign ok=true',
        't=13 kit in OpHeldU ok=true',
        't=13 bow in OpHeldU ok=false',
        't=14 bow in OpHeldU ok=true',
        't=14 bow in OpHeldU ok=true',
    ].join('\n'));
    expect(table).toMatchObject({ account: 'bow', first: 3, last: 3, accepted: 2 });
    expect(table.rows.at(-1)).toBe('T3 2xOpHeldU');
});

test('a missing specialist login cannot produce an apparent zero-action measurement', () => {
    expect(() => tickTable('t=5 kit in OpHeldU ok=true')).toThrow('IdkSaveDesign');
});
