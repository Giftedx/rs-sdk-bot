import { expect, test } from 'bun:test';
import { MAXED_BANK_KIT, MAXED_START_KIT } from '../packages/workers/src/logistics/maxed-kit';
import { MAXED_SPECIALIST_SUPPLIES } from '../packages/planner/src/specialists';
import { maxedBars, maxedGems, maxedHerbs } from './maxed-stock';

/** Superheat makes about 96 iron bars on the way from Magic 53 to 75. */
const IRON_BAR = 2351, HEATED = 90;
const kit = new Map<number, number>([[IRON_BAR, HEATED]]);
for (const { id, count } of [...MAXED_START_KIT, ...MAXED_BANK_KIT]) kit.set(id, (kit.get(id) ?? 0) + count);

test('the kit covers the gems, the herbs and the bars of the job lists', () => {
    const need = new Map<number, number>();
    const add = (id: number, count: number) => need.set(id, (need.get(id) ?? 0) + count);
    for (const job of maxedGems()) add(job.use, 1);
    for (const job of maxedHerbs()) { add(job.use, 1); add(job.on, 1); }
    for (const job of maxedBars()) add(job.bar, job.bars);
    const short = [...need].filter(([id, count]) => (kit.get(id) ?? 0) < count).map(([id, count]) => ({ id, count, kit: kit.get(id) ?? 0 }));
    expect(short).toEqual([]);
});

test('the supply list of the board has each item of the kit', () => {
    const listed = new Set(MAXED_SPECIALIST_SUPPLIES.map(s => s.itemId));
    expect([...kit.keys()].filter(id => !listed.has(id))).toEqual([]);
});
