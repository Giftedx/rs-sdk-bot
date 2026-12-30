import { describe, expect, test } from 'bun:test';
import { loadIronmanAccountCuts, loadIronmanAccountOrder, loadIronmanActivities } from '../../packages/planner/src/ironman-schedule';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import hiscores from '../../packages/planner/src/public-hiscores.json';
import { boardGapStep, GAP_CASTS, magicCloser, type GapPlan, type GapView } from './board-gap';
import { planRowTicks } from './plan-stages';

const XP99 = xpForLevel(99);
const DONE = Object.fromEntries(hiscores.categoriesAfterOverall.flatMap(k => (k ? [[k, XP99]] : [])));
const order = loadIronmanAccountOrder('NextSafe')!;
const plan = (more: Partial<GapPlan> = {}): GapPlan => ({ order, rowTicks: row => planRowTicks(row, 'NextSafe'), activities: loadIronmanActivities(), heldLaws: 0, delay: 0, ...more });
// Six boards are open after Legends Quest: four skills, Overall and Quest Points.
const view = (short: number, owned: [number, number][], pos: { x: number; z: number }, more: Partial<GapView> = {}): GapView => ({
    skills: { ...DONE, Magic: XP99 - short, Runecraft: 0, Slayer: 0, Herblore: 0 }, completeQuests: new Set(['plague city']),
    bankObserved: true, ownedCounts: new Map(owned), pos: { ...pos, level: 0 }, ...more,
});
// Hosted run 52685315548, seed 14: the owned runes and the tile at two row edges.
const LEGENDS: [number, number][] = [[563, 25], [556, 27], [554, 80], [555, 11], [557, 3], [564, 11], [560, 12], [1387, 1]];
const TALISMAN: [number, number][] = [[563, 21], [556, 11], [554, 78], [555, 11], [557, 3], [564, 11], [560, 12], [1387, 1]];
const legends = (more?: Partial<GapView>) => view(5_003, LEGENDS, { x: 2724, z: 3377 }, more);
const talisman = (more?: Partial<GapView>) => view(478, TALISMAN, { x: 2655, z: 3283 }, more);

describe('a small Magic gap at the edge of a row', () => {
    test('closes after Legends Quest with four Camelot Teleports, far before the Runecraft loop casts', () => {
        const step = boardGapStep('pray-finish', legends(), plan())!;
        expect(step).toMatchObject({ spell: 'camelot', casts: 4, short: 5_003, closer: 'rc-fire-yanille' });
        expect(step.text).toBe('scripts/aio-skiller.ts magic teleport camelot 4 200 MEMBERS=1 TELEPORT_TO_LEVEL=99');
        expect(step.away).toBeGreaterThanOrEqual(2 * step.cost);
    });

    test('after body-talisman pays only when the coin farm keeps the Runecraft loop waiting', () => {
        expect(boardGapStep('rc-fire-yanille', talisman(), plan())).toBeNull();
        // The row was 10,362 coins short, and the bank of East Ardougne is beside the account.
        const step = boardGapStep('rc-fire-yanille', talisman(), plan({ delay: 10_362 / 11.95 }))!;
        expect(step).toMatchObject({ spell: 'ardougne', casts: 1 });
        expect(boardGapStep('rc-fire-yanille', talisman({ completeQuests: new Set() }), plan({ delay: 10_362 / 11.95 }))?.spell).not.toBe('ardougne');
    });

    test('leaves the laws of the rows and quests before the closing row', () => {
        // Legends Quest itself spends up to 18 laws, so the same bank before it casts nothing.
        expect(boardGapStep('legends-quest', legends(), plan())).toBeNull();
        expect(boardGapStep('legends-quest', legends({ ownedCounts: new Map([...LEGENDS, [563, 60]]) }), plan())).not.toBeNull();
        expect(boardGapStep('pray-finish', legends(), plan({ heldLaws: 20 }))).toBeNull();
    });

    test('does nothing at 99, with a large gap, without a bank read or without runes', () => {
        expect(boardGapStep('pray-finish', view(0, LEGENDS, { x: 2724, z: 3377 }), plan())).toBeNull();
        expect(boardGapStep('pray-finish', view(1_525 * GAP_CASTS + 1, [[563, 500], [556, 500], [555, 500], [557, 500], [554, 500]], { x: 2724, z: 3377 }), plan())).toBeNull();
        expect(boardGapStep('pray-finish', legends({ bankObserved: false }), plan())).toBeNull();
        expect(boardGapStep('pray-finish', legends({ ownedCounts: new Map([[563, 25]]) }), plan())).toBeNull();
    });

    test('waits for a quest or a training row that closes the gap by itself', () => {
        expect(magicCloser('plague-city', 300_000, plan())?.row).toBe('watchtower');
        expect(magicCloser('watchtower', 300_000, plan())).toMatchObject({ row: 'watchtower', away: 0, laws: 0 });
        expect(magicCloser('biohazard', 5_003, plan())?.row).toBe('rc-fire-yanille');
    });

    test('is a cut of the next account only', () => {
        expect(loadIronmanAccountCuts('NextSafe')).toContain('edge-gap');
        for (const live of ['Haggisnt', 'HardRockCafe']) expect(loadIronmanAccountCuts(live)).not.toContain('edge-gap');
    });
});
