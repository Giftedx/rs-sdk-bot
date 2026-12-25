import { expect, test } from 'bun:test';
import { SKILLS, XP99 } from '../src/haggis/model';
import {
    fastSimulateForTest, guideStaticOrder, ironmanTarget, liveStartFromStatus,
    loadIronmanActivities, optimizeIronmanSchedule, simulateIronmanSchedule, simulateResumed,
    withPublicIronmanActivities, type FullHiscoreSnapshot, type PublicIronmanMeasurements,
} from '../src/ironman-model';

// Synthetic timings exercise the scoring contract. No practice record uses this fixture.
const row = { source: 'fixture', coins: 50, relogs: { floor: 0, realistic: 1 } };
const fixture: PublicIronmanMeasurements = {
    slayer: { ...row, endPlace: 'falador', xpPerTick: { floor: 25, realistic: 20 }, side: { hitpoints: 1 } },
    fenkenstrain: { ...row, ticks: { floor: 76, realistic: 101 } },
};
const snapshot: FullHiscoreSnapshot = {
    takenAt: 'fixture', boards: new Map([
        ['overall', [{ name: 'old', rank: 1, ticks: 1, level: 1881 }]],
        ['questpoints', [{ name: 'old', rank: 1, ticks: 1, level: 145 }]],
        ['slayer', [{ name: 'new', rank: 1, ticks: 1, level: 99 }]],
    ]),
};
const production = loadIronmanActivities();
const legacy = production
    .filter(a => a.id !== 'slayer-99' && a.id !== 'qp-fenkenstrain')
    .map(a => (a.id === 'magic-alch-lundail' ? { ...a, requires: ['smith-iron-furnace'] } : a));
const rows = withPublicIronmanActivities(legacy, fixture);

test('public arrow purchases cannot unlock willow longbows with unearned Fletching XP', () => {
    const arrows = (list: typeof rows) => list.find(a => a.id === 'arrows-own')!;
    expect(arrows(legacy).xp?.fletching).toBe(157_800);
    expect(arrows(rows).xp?.fletching ?? 0).toBe(0);
    expect(arrows(rows).minLevel).toEqual(arrows(legacy).minLevel);
    expect(arrows(rows).requires).toEqual(arrows(legacy).requires);
    expect(rows.find(a => a.id === 'fletch-banked-willows')!.minLevel?.fletching).toBe(40);
});

test('public High Alchemy requires strung willow longbows after the iron platebodies run out', () => {
    const alch = (list: typeof rows) => list.find(a => a.id === 'magic-alch-lundail')!;
    expect(alch(legacy).requires).toEqual(['smith-iron-furnace']);
    expect(alch(production).requires).toEqual(['smith-iron-furnace', 'fletch-willow']);
    expect(alch(rows).requires).toEqual(['smith-iron-furnace', 'fletch-willow']);
    expect(withPublicIronmanActivities(production, fixture).length).toBe(production.length);
    const ids = guideStaticOrder(rows);
    expect(ids.indexOf('fletch-willow')).toBeLessThan(ids.indexOf('magic-alch-lundail'));
});

test('public scoring changes the two finish gates without changing the historical schedule', () => {
    const old = simulateIronmanSchedule(guideStaticOrder(legacy), legacy, snapshot, 'realistic');
    expect(old.boards).toHaveLength(21);
    expect(old.qp).toBe(145);
    const ids = guideStaticOrder(rows);
    const result = simulateIronmanSchedule(ids, rows, snapshot, 'realistic');
    expect(result.boards).toHaveLength(22);
    expect(result.unfinishedBoards).toBe(0);
    expect(result.qp).toBe(147);
    const [fenk, slayer] = result.order.slice(-2);
    expect(fenk!.xpGained.thieving).toBe(25_000);
    expect(result.qpFinish).toBe(fenk!.end);
    expect(result.overallFinish).toBe(slayer!.end);
    expect(result.skillsXp.slayer).toBe(XP99);
    expect(slayer!.xpGained.hitpoints).toBe(XP99);
    expect(slayer!.relogs).toBe(1);
    expect(result.boards.find(b => b.id === 'slayer')!.projection.rank).toBe(2);
    expect(result.boards.find(b => b.id === 'overall')!.projection.leaderTicks).toBeNull();
    expect(result.boards.find(b => b.id === 'questpoints')!.projection.leaderTicks).toBeNull();
    // The old rows keep their place and their work. A walk can differ: the plan casts its last teleports only once every
    // quest is done, and the public plan still owes Fenkenstrain at the purse wall.
    const oldRows = new Set(old.order.map(s => s.id));
    expect(result.order.filter(s => oldRows.has(s.id)).map(s => [s.id, s.workTicks])).toEqual(old.order.map(s => [s.id, s.workTicks]));
    const oldSkills = new Set<string>(old.boards.map(b => b.id).filter(id => id !== 'overall' && id !== 'questpoints'));
    const finishes = result.boards.filter(b => oldSkills.has(b.id)).reduce((sum, b) => sum + b.finish!, 0);
    expect(result.boardTickSum).toBe(finishes + fenk!.end + 2 * slayer!.end);
    const swapped = [...ids.slice(0, -2), ...ids.slice(-2).reverse()];
    const { boardTickSum, rankSum, overallFinish, qpFinish, endTick } = result;
    expect(fastSimulateForTest(ids, rows, snapshot, 'realistic', swapped)).toMatchObject({
        ok: true, boardTickSum, rankSum, overallFinish, qpFinish, endTick,
    });
    expect(simulateResumed(ids, swapped, rows, snapshot, 'realistic')).toMatchObject({ ok: true, result: { boardTickSum, rankSum } });
});

test('public optimization preserves prerequisites and charges the Slayer clock', () => {
    const base = legacy.slice(0, 1).map(a => ({ ...a, id: 'qp-morytania-chain', qp: 145,
        xp: Object.fromEntries(SKILLS.map(k => [k, XP99])), coins: { gain: 300, source: 'fixture' } }));
    const small = withPublicIronmanActivities([...base, ...['monkey-madness', 'cook-catherby'].map(id => ({ ...base[0]!, id, qp: 0 }))], fixture);
    const optimized = optimizeIronmanSchedule(small, snapshot, 'realistic');
    const ids = optimized.order.map(s => s.id);
    expect(ids.indexOf('qp-fenkenstrain')).toBeGreaterThan(ids.indexOf('qp-morytania-chain'));
    expect(ids.indexOf('slayer-99')).toBeGreaterThan(ids.indexOf('monkey-madness'));
    expect(ids.indexOf('slayer-99')).toBeGreaterThan(ids.indexOf('cook-catherby'));
    expect(optimized.unfinishedBoards).toBe(0);
    expect(optimized.qpFinish!).toBeLessThan(optimized.overallFinish!);
});

test('public plan refuses incomplete evidence, missing Slayer XP and partial rows', () => {
    expect(() => withPublicIronmanActivities(legacy, { ...fixture, slayer: { ...fixture.slayer, source: '' } })).toThrow(/source/);
    expect(() => withPublicIronmanActivities(legacy, { ...fixture, fenkenstrain: { ...fixture.fenkenstrain, coins: 0 } })).toThrow(/50 coins/);
    expect(() => simulateIronmanSchedule([], rows.slice(0, -1), snapshot, 'floor')).toThrow(/both/);
    const { skills } = ironmanTarget(new Map(rows.map(a => [a.id, a])));
    const status = { bank: [], skills: SKILLS.map(name => ({ name, xp: 0 })) };
    expect(() => liveStartFromStatus(status, 0, skills)).toThrow(/slayer/);
});
