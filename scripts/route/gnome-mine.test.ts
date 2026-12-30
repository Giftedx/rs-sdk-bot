import { expect, test } from 'bun:test';
import { travelAllowed, loadTravel } from '../../packages/core/src/travel';
import {
    IRON_FIELD, NARNODE_SIDE, ORE_FIELD, ROOT_DOOR_SIDE, TREE_ADAMANTITE, TREE_COAL, axeMade, barsReady, castsPaid, inTunnels, kitRows, steelCasts, treeGoals, tunnelSignal,
} from './gnome-mine';
import { ADAMANTITE_ORE, ADAMANT_BAR, COAL, STEEL_BAR, STEEL_NAILS } from './steel-nails';
import { IRON_ORE } from './smith-unlock';

const count = (rows: Record<number, number>) => (id: number) => rows[id] ?? 0;

test('the trip asks for the ores of six steel bars and an adamant bar, less what the pack holds', () => {
    expect(treeGoals(6, count({}))).toEqual({ steel: 6, axe: 1, iron: 6, coal: 18, ore: 1 });
    // A restart goes on with its bars and ores.
    expect(treeGoals(6, count({ [STEEL_BAR]: 4, [IRON_ORE]: 2, [COAL]: 5 }))).toEqual({ steel: 2, axe: 1, iron: 0, coal: 5, ore: 1 });
    expect(treeGoals(6, count({ [STEEL_BAR]: 6, [ADAMANTITE_ORE]: 1, [COAL]: 6 }))).toEqual({ steel: 0, axe: 1, iron: 0, coal: 0, ore: 0 });
    expect(treeGoals(6, count({ [STEEL_BAR]: 6, [ADAMANT_BAR]: 1 }))).toEqual({ steel: 0, axe: 0, iron: 0, coal: 0, ore: 0 });
});

test('the bank stop brings the best melee weapon for the Witch\'s House', () => {
    const level = () => 60, keep = [{ id: 2132, amount: 1 }], owned = [{ id: 1351, count: 1 }, { id: 1353, count: 1 }, { id: 2132, count: 1 }];
    expect(kitRows(keep, owned, [], level)).toEqual([...keep, { id: 1353, amount: 1 }]);
    expect(kitRows(keep, owned, [{ id: 1357, count: 1 }], level)).toEqual(keep);
    expect(kitRows(keep, [], [], level)).toEqual(keep);
});

test('the mine is for an account without the axe: the guild trip of the bank stop made it', () => {
    expect(axeMade([1265, 1357])).toBe(true);
    expect(axeMade([1359])).toBe(true);
    expect(axeMade([1265, 1351, 1353])).toBe(false);
});

test('the bank stop asks for the runes of all seven casts', () => {
    const runes = (nature: number, fire: number, nails = 0) => count({ 561: nature, 554: fire, [STEEL_NAILS]: nails });
    expect(castsPaid(12, 49, runes(7, 28))).toBe(true);
    expect(castsPaid(12, 49, runes(2, 128))).toBe(false);
    expect(castsPaid(12, 42, runes(7, 28))).toBe(false);
    expect(castsPaid(12, 49, runes(1, 4, 12))).toBe(true);
});

test('the walk to the root door is for an account in the tunnels, not for one that died there', () => {
    for (const t of [ROOT_DOOR_SIDE, IRON_FIELD, ORE_FIELD]) expect(inTunnels({ worldX: t.x, worldZ: t.z })).toBe(true);
    expect(inTunnels({ worldX: 3222, worldZ: 3218 })).toBe(false);
    expect(inTunnels(null)).toBe(false);
});

test('a walk in the tunnels stops when a death takes the account to Lumbridge', () => {
    const player = { worldX: 2486, worldZ: 9914 }, ticks: (() => void)[] = [];
    const s: any = { sdk: { getState: () => ({ player }) }, onTick: (run: () => void) => { ticks.push(run); return () => ticks.splice(ticks.indexOf(run), 1); } };
    const { signal, off } = tunnelSignal(s);
    ticks[0]!();
    expect(signal.aborted).toBe(false);
    Object.assign(player, { worldX: 3221, worldZ: 3219 });
    ticks[0]!();
    expect(signal.aborted).toBe(true);
    off();
    expect(ticks).toHaveLength(0);
    // A walk that starts elsewhere goes on until it is in the tunnels.
    const far = tunnelSignal(s);
    ticks[0]!();
    expect(far.signal.aborted).toBe(false);
});

test('a full pack casts only the steel bars that its ores give', () => {
    expect(steelCasts(6, 6, 3)).toBe(1);
    expect(steelCasts(6, 1, 8)).toBe(1);
    expect(steelCasts(0, 6, 6)).toBe(0);
});

test('the coal and the adamantite of the trip stand in the east tunnel behind the root door', () => {
    expect(TREE_COAL).toHaveLength(10);
    expect(TREE_ADAMANTITE).toHaveLength(3);
    for (const t of [...TREE_COAL, ...TREE_ADAMANTITE]) expect(t.x > ROOT_DOOR_SIDE.x && t.z > 9900).toBe(true);
});

test('the trip ends on the side of the root door where the next quest starts', () => {
    const out = loadTravel().filter(t => t.id.startsWith('loc:grandtree_rootdoor@') && t.from?.z === ROOT_DOOR_SIDE.z);
    expect(out.length).toBeGreaterThan(0);
    for (const t of out) expect(t.to.z >= NARNODE_SIDE.z && t.to.z < ROOT_DOOR_SIDE.z).toBe(true);
    const account: any = { skills: {}, varps: {}, items: [], counts: {}, coins: 0, unlocks: ['grandtree-glider'] };
    expect(out.every(t => travelAllowed(t, account))).toBe(true);
});

test('Varrock smiths only with every bar; a short bank goes to the guild', () => {
    expect(barsReady(12, count({ [STEEL_BAR]: 6, [ADAMANT_BAR]: 1 }))).toBe(true);
    expect(barsReady(12, count({ [STEEL_BAR]: 6 }))).toBe(false);
    expect(barsReady(12, count({ [STEEL_BAR]: 5, [ADAMANT_BAR]: 1 }))).toBe(false);
    expect(barsReady(12, count({ [STEEL_NAILS]: 10, [STEEL_BAR]: 1, [ADAMANT_BAR]: 1 }))).toBe(true);
});
