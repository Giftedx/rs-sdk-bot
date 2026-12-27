import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { USE_SOURCES } from '../../packages/core/src/gather';

describe('quest-squire pie', () => {
    test('the pie is cooked at Port Sarim on the walk to Thurgo, before the pie talk', () => {
        // Route chain 50267156882 seeds 8 and 9: a burn at the Varrock range had no spare redberry, the sweep replanned
        // back to Wydin for 495 ticks, and a second burn failed the row.
        const source = readFileSync('scripts/generated/quest-squire.ts', 'utf8');
        const step = source.slice(source.indexOf('if (FROM < 4) {'), source.indexOf("q.milestone(4);"));
        expect(step.indexOf("await q.walk('to port sarim', southward(TO_THURGO.slice(0, 2)));")).toBeGreaterThan(0);
        expect(step.indexOf('await bakePie();')).toBeGreaterThan(step.indexOf("'to port sarim'"));
        expect(step.indexOf("'thurgo pie'")).toBeGreaterThan(step.indexOf('await bakePie();'));
        // The cook is the shared gather step (range, burn, remake), and a burn buys the redberries from Wydin first.
        const bake = source.slice(source.indexOf('const bakePie = async'), source.indexOf('// 1. The squire'));
        expect(bake).toContain("gatherItems(q.s, await getWorld(), [{ id: ITEM.pie, count: 1, how: 'use' }])");
        expect(bake.indexOf('await buyAtWydin(buys);')).toBeLessThan(bake.indexOf('how: \'use\' }])'));
        expect(source).toMatch(/WYDIN_RESTOCK_TICKS = 1[01]\d;/);
    });

    test('the Port Sarim range is a pie range and the uncooked pie is its use', () => {
        const pie = USE_SOURCES[2325]!;
        expect(pie.uses).toEqual([2321]);
        expect(pie.tiles).toContainEqual({ x: 3019, z: 3237, level: 0 });
        expect(pie.refill?.remake).toEqual([2315, 2321]);
    });
    test('after a burn the pie is made again from the dish, and the range door is opened before the cook', () => {
        // Chain 50273785982: "Cannot reach Range" at Port Sarim on all six seeds; seed 12 burnt the pie, the gather
        // emptied it, stopped on "remaking 2315 needs 1953 and 2313 in the pack", and five more cooks had no uncooked pie.
        const source = readFileSync('scripts/generated/quest-squire.ts', 'utf8');
        const bake = source.slice(source.indexOf('const bakePie = async'), source.indexOf("await q.fail('no redberry pie after 6 cooks')"));
        const cook = bake.lastIndexOf("{ id: ITEM.pie, count: 1, how: 'use' }");
        expect(bake.indexOf('ITEM.burnt')).toBeGreaterThan(0);
        expect(bake.indexOf("{ id: ITEM.shell, count: 1, how: 'combine' as const }")).toBeGreaterThan(bake.indexOf('ITEM.burnt'));
        expect(bake.indexOf("{ id: ITEM.rawPie, count: 1, how: 'combine' }")).toBeLessThan(cook);
        expect(bake.indexOf('RANGE_DOOR')).toBeGreaterThan(bake.indexOf("{ id: ITEM.rawPie, count: 1, how: 'combine' }"));
        expect(bake.lastIndexOf('/^open$/i')).toBeLessThan(cook);
        expect(source).toContain('const RANGE_DOOR = { x: 3014, z: 3237 };');
    });
});
