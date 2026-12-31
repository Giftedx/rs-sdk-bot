import { describe, expect, test } from 'bun:test';
import { levelForXp } from '../packages/planner/src/curve';
import { SPECIALIST_SPECS_BY_ACCOUNT } from '../packages/planner/src/specialists';
import { JOGRE_XP, OBJ_JOGRE_BONES } from './firemaking-cadence';
import { buildJogreHelperSaves, buildJogreRoute, JOGRE_FM_HELPERS, JOGRE_FM_PATH, JOGRE_PLAN, jogreLoads, missingItems } from './firemaking-jogre';
import { FIREMAKING_TIERS } from './firemaking-specialist';

const route = buildJogreRoute();
const total = (counts: Record<number, number>) => Object.values(counts).reduce((a, b) => a + b, 0);

describe('Jogre bone route of Firemaking', () => {
    test('each fire has its own tile and the plan ends at level 99', () => {
        expect(new Set(JOGRE_FM_PATH.map(t => `${t.x},${t.z}`)).size).toBe(JOGRE_FM_PATH.length);
        const fires = route.ops.filter(o => o.op === 'ground-log' || o.op === 'pack-log' || o.op === 'jogre');
        expect(new Set(fires.map(t => `${t.x},${t.z}`)).size).toBe(fires.length);
        const planned = fires.slice(0, route.logs + route.jogres);
        const xp = planned.reduce((n, o) => n + (o.op === 'jogre' ? JOGRE_XP : FIREMAKING_TIERS.find(t => 'id' in o && t.itemId === o.id)!.xp25x), 0);
        expect(xp).toBe(route.xp);
        expect(levelForXp(xp)).toBe(99);
    });

    test('a pack log follows each start of the timer, then its Jogre fire', () => {
        // A walk clears the timer, so the log after it can not come from the ground.
        expect(JOGRE_PLAN.replaceAll('aPJ', '')).not.toMatch(/[aJ]/);
        expect(route.counts[OBJ_JOGRE_BONES]).toBe(2 * route.jogres);
    });

    test('refuses a plan that starts the timer without a bone, and one that stops before level 99', () => {
        expect(() => buildJogreRoute(JOGRE_PLAN.replaceAll('b', ''))).toThrow('no bone');
        expect(() => buildJogreRoute(JOGRE_PLAN.slice(0, 200))).toThrow('ends at');
    });

    test('the helpers hold all items, and each item shows 100 ticks after its drop and before 300', () => {
        const loads = jogreLoads(route), saves = buildJogreHelperSaves();
        expect(saves).toHaveLength(JOGRE_FM_HELPERS);
        expect(saves.every(s => s.inventory.length <= 28)).toBe(true);
        const held: Record<number, number> = {};
        for (const s of saves) for (const i of [...s.inventory, ...s.bank]) held[i.id] = (held[i.id] ?? 0) + i.count;
        expect(held).toEqual(route.counts);
        expect(loads.reduce((n, l) => n + l.ids.length, 0)).toBe(total(route.counts));
        const tick = new Map(route.tiles.map(t => [`${t.x},${t.z}`, t.tick]));
        for (const l of loads) for (const t of l.tiles) {
            const use = tick.get(`${t.x},${t.z}`)!;
            expect(use - l.dropTick).toBeGreaterThanOrEqual(120);
            expect(use + 60 - l.dropTick).toBeLessThan(300);
        }
    });

    test('a helper names the items that its pack lacks', () => {
        const ids = [1513, 1513, OBJ_JOGRE_BONES];
        expect(missingItems(ids, [{ id: 1513, count: 1 }, { id: 1513, count: 1 }, { id: OBJ_JOGRE_BONES, count: 1 }])).toEqual([]);
        expect(missingItems(ids, [{ id: 1513, count: 1 }])).toEqual(['1x1513', '1x3125']);
    });

    test('the planner bill is the bill of the route', () => {
        const bill = Object.fromEntries(SPECIALIST_SPECS_BY_ACCOUNT.get('haggisflame')!.requiredSupplies.map(r => [r.itemId, r.count]));
        expect(bill).toEqual(route.counts);
    });
});
