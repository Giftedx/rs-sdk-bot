import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { USE_SOURCES } from '../../packages/core/src/gather/sources';

describe('quest-squire pie', () => {
    test('the pie is cooked at Port Sarim on the walk to Thurgo, before the pie talk', () => {
        // Route chain 50267156882 seeds 8 and 9: a burn at the Varrock range had no spare redberry, the sweep replanned
        // back to Wydin for 495 ticks, and a second burn failed the row.
        const source = readFileSync('scripts/generated/quest-squire.ts', 'utf8');
        const step = source.slice(source.indexOf('if (FROM < 4) {'), source.indexOf("q.milestone(4);"));
        expect(step.indexOf("await q.walk('to port sarim', TO_THURGO.slice(0, 2));")).toBeGreaterThan(0);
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
});
