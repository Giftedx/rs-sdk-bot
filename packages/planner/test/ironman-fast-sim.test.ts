import { expect, test } from 'bun:test';
import { join } from 'node:path';
import {
    coinShelves, fastSimulateForTest, guideStaticOrder, loadFullHiscoreBoards, loadIronmanActivities,
    loadIronmanActivitiesWithCandidates, loadIronmanSeeds, optimizeIronmanSchedule, shelfCostSpan, shelfUnitPrice,
    simulateIronmanSchedule, simulateResumed, slideToFeasible, stepCoins, newCoinState, createStartingXp, XP_LEVELS,
    STARTING_XP, farmRelogs, supplyMissChance, supplyTries, validateIronmanActivities, type FullHiscoreSnapshot, type IronmanActivity,
} from '../src/ironman-model';
import { MAX_QP, RELOG_PENALTY_TICKS } from '../src/haggis/model';

const FROZEN_HISCORES = join(import.meta.dir, 'fixtures', 'hiscores-frozen.json');

test('shelfCostSpan matches iterative shelfUnitPrice across pre-cap, boundary, and saturated tail ranges', () => {
    for (const unitCost of [1, 4, 15, 250]) {
        for (const k0 of [0, 1, 250, 498, 499, 500, 501, 1200]) {
            for (const units of [0, 1, 2, 5, 200, 500, 750, 1500]) {
                let expected = 0;
                for (let k = k0; k < k0 + units; k++) expected += shelfUnitPrice(unitCost, k);
                expect(shelfCostSpan(unitCost, k0, units)).toBe(expected);
            }
        }
    }
});

test('fastSimulateForTest matches simulateResumed and simulateIronmanSchedule bit-for-bit across 600 random perturbations', () => {
    const activities = loadIronmanActivities();
    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    const byId = new Map(activities.map(a => [a.id, a]));
    const guide = guideStaticOrder(activities);

    for (const mode of ['floor', 'realistic'] as const) {
        let base = [...guide];
        let rng = mode === 'floor' ? 12345 : 67890;
        const rand = (k: number) => {
            rng = (Math.imul(rng, 1103515245) + 12345) >>> 0;
            return (rng >>> 8) % k;
        };
        let feasibleCount = 0;
        let infeasibleCount = 0;
        for (let iter = 0; iter < 300; iter++) {
            const cand = [...base];
            for (let m = 0, moves = 1 + rand(2); m < moves; m++) {
                const len = 1 + rand(3);
                const i = rand(cand.length - len + 1);
                const block = cand.splice(i, len);
                cand.splice(rand(cand.length + 1), 0, ...block);
            }
            const ref = simulateResumed(cand, base, activities, snapshot, mode);
            const fastFresh = fastSimulateForTest(cand, activities, snapshot, mode);
            const fastCheckpointed = fastSimulateForTest(cand, activities, snapshot, mode, base);

            expect(fastFresh.ok).toBe(ref.ok);
            expect(fastCheckpointed.ok).toBe(ref.ok);
            if (ref.ok && fastFresh.ok && fastCheckpointed.ok) {
                feasibleCount++;
                expect(fastFresh.unfinishedBoards).toBe(ref.result.unfinishedBoards);
                expect(fastFresh.rankSum).toBe(ref.result.rankSum);
                expect(fastFresh.boardTickSum).toBe(ref.result.boardTickSum);
                expect(fastFresh.overallFinish).toBe(ref.result.overallFinish);
                expect(fastFresh.qpFinish).toBe(ref.result.qpFinish);
                expect(fastFresh.endTick).toBe(ref.result.endTick);

                expect(fastCheckpointed.unfinishedBoards).toBe(ref.result.unfinishedBoards);
                expect(fastCheckpointed.rankSum).toBe(ref.result.rankSum);
                expect(fastCheckpointed.boardTickSum).toBe(ref.result.boardTickSum);
                expect(fastCheckpointed.overallFinish).toBe(ref.result.overallFinish);
                expect(fastCheckpointed.qpFinish).toBe(ref.result.qpFinish);
                expect(fastCheckpointed.endTick).toBe(ref.result.endTick);

                if (iter < 10) {
                    const full = simulateIronmanSchedule(cand, activities, snapshot, mode);
                    expect(fastFresh.rankSum).toBe(full.rankSum);
                    expect(fastFresh.boardTickSum).toBe(full.boardTickSum);
                    expect(fastFresh.endTick).toBe(full.endTick);
                }
                if (rand(4) === 0) base = cand;
            } else {
                infeasibleCount++;
            }
        }
        expect(feasibleCount).toBeGreaterThan(20);
        expect(infeasibleCount).toBeGreaterThan(20);
    }
    // Check base guide full evaluation preserves byId integrity
    const baseFull = simulateIronmanSchedule(guide, activities, snapshot, 'realistic');
    const baseFast = fastSimulateForTest(guide, activities, snapshot, 'realistic');
    expect(baseFast.ok).toBe(true);
    if (baseFast.ok) {
        expect(baseFast.rankSum).toBe(baseFull.rankSum);
        expect(baseFast.boardTickSum).toBe(baseFull.boardTickSum);
        expect(baseFast.endTick).toBe(baseFull.endTick);
    }
    void byId;
});

test('fastSimulateForTest matches realistic search with and without a stored seed', () => {
    const activities = loadIronmanActivities();
    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    const seed = loadIronmanSeeds('realistic')[0]!;

    for (const seeds of [[], [seed]]) {
        const res = optimizeIronmanSchedule(activities, snapshot, 'realistic', seeds);
        const check = fastSimulateForTest(res.order.map(s => s.id), activities, snapshot, 'realistic');
        expect(check.ok).toBe(true);
        if (check.ok) {
            expect(check.unfinishedBoards).toBe(res.unfinishedBoards);
            expect(check.rankSum).toBe(res.rankSum);
            expect(check.boardTickSum).toBe(res.boardTickSum);
            expect(check.overallFinish).toBe(res.overallFinish);
            expect(check.qpFinish).toBe(res.qpFinish);
            expect(check.endTick).toBe(res.endTick);
        }
    }
}, 30_000);

test('candidate rows: shop-rune Magic buys from Magic Guild shelves, the Lundail rune trip is a prep row, priced the same by both simulators', () => {
    const main = loadIronmanActivities();
    const all = loadIronmanActivitiesWithCandidates();
    const candidates = all.filter(a => !main.some(m => m.id === a.id));
    expect(candidates.map(a => a.id)).toEqual(['magic-curse-shop-99', 'magic-firebolt-shop-99']);
    // No candidate has a stage or a strict proof, so none may enter the live seed.
    for (const a of candidates) expect(a.strict).toBeUndefined();
    // The Lundail rune trip is a board row with a stage (HaggisIron row 31, after cook-catherby), priced from its strict
    // segment (run 50009473118: 412/412/472 ticks) less the planner's walk in.
    const lundail = main.find(a => a.id === 'lundail-runes')!;
    expect(lundail.strict?.ticks).toEqual([412, 412, 472]);
    expect(lundail.ticks!.realistic + (lundail.strict!.travel ?? 0)).toBe(472);
    const curse = all.find(a => a.id === 'magic-curse-shop-99')!;
    expect(coinShelves(curse).map(sh => [sh.id, sh.cost, sh.unitXp])).toEqual([['magic-guild-body', 3, 725], ['magic-guild-water', 4, 362.5]]);
    // Every shelf is paid for the XP still to gain: 1 body and 2 water runes a 725-XP Curse.
    const xp = createStartingXp();
    xp.magic = 500_000;
    const gain = XP_LEVELS[99]! - xp.magic;
    const sold = newCoinState();
    expect(stepCoins(curse, xp, sold).cost).toBe(20 + shelfCostSpan(3, 0, Math.ceil(gain / 725)) + shelfCostSpan(4, 0, Math.ceil(gain / 362.5)));
    // The Fire Bolt row pays for its staff of fire once, and nothing when Magic is already 99.
    const bolt = all.find(a => a.id === 'magic-firebolt-shop-99')!;
    expect(stepCoins(bolt, xp, sold).cost).toBe(1500 + shelfCostSpan(15, 0, Math.ceil(gain / 767.8)) + shelfCostSpan(4, 0, Math.ceil(gain / 255.93)));
    // High Alchemy (a main row with a stage) buys Lundail's whole nature shelf (250 at shop_delta 30) and the staff of
    // fire: 406,250 XP at most. The fixed coins.cost is the stage's 45 laws and held runes (plan-row-needs.test.ts).
    const alch = main.find(a => a.id === 'magic-alch-lundail')!;
    expect(stepCoins(alch, xp, sold)).toMatchObject({ cost: alch.coins!.cost! + shelfCostSpan(20, 0, 250, 30) + 1500, need: 250 * 1625 });
    xp.magic = XP_LEVELS[99]!;
    expect(stepCoins(bolt, xp, sold)).toEqual({ cost: 0, gain: 0, units: 0, need: 0, gives: {} });

    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    const seed = loadIronmanSeeds('realistic')[0]!;
    const byId = new Map(all.map(a => [a.id, a]));
    // Each candidate before magic-curse-99 (it trains and buys) and last (Magic is 99, it buys nothing): the fast
    // simulator matches the reference one.
    for (const id of candidates.map(a => a.id)) {
        const rest = seed.filter(x => x !== id);
        const late = [...rest, id];
        // Each candidate early: the Magic rows before the own-rune Curse.
        const at = rest.indexOf('magic-curse-99');
        const early = [...rest.slice(0, at), id, ...rest.slice(at)];
        for (const order of [late, early]) {
            // Each row at the first point its gates hold, in this order.
            const full = slideToFeasible([...order, ...candidates.map(a => a.id).filter(x => !order.includes(x))], byId, 'realistic')!;
            const ref = simulateIronmanSchedule(full, all, snapshot, 'realistic');
            const step = ref.order.find(s => s.id === id)!;
            // A prep trip (lundail-runes) costs its own ticks at any place; a Magic shop row costs nothing at Magic 99.
            const prep = byId.get(id)!.kind === 'prep' ? byId.get(id)!.ticks?.realistic : undefined;
            if (prep !== undefined) expect(step.workTicks).toBe(prep);
            else if (order === early) expect(step.workTicks).toBeGreaterThan(0);
            else expect(step.workTicks).toBe(0);
            const fast = fastSimulateForTest(full, all, snapshot, 'realistic');
            expect(fast.ok).toBe(true);
            if (fast.ok) {
                expect(fast.boardTickSum).toBe(ref.boardTickSum);
                expect(fast.endTick).toBe(ref.endTick);
            }
        }
    }
});

test('a shelf with a delta and a stock: prices follow shop_delta, and the stock caps the XP a row trains', () => {
    // Lundail (mage_arena.npc shop_delta 30): the price cap starts at the 167th sale, not the 500th.
    for (const k0 of [0, 100, 166, 167, 300]) {
        for (const units of [0, 1, 50, 250]) {
            let expected = 0;
            for (let k = k0; k < k0 + units; k++) expected += shelfUnitPrice(20, k, 30);
            expect(shelfCostSpan(20, k0, units, 30)).toBe(expected);
        }
    }
    expect(shelfUnitPrice(20, 0, 30)).toBe(20);
    expect(shelfUnitPrice(20, 100, 30)).toBe(80);
    expect(shelfUnitPrice(20, 167, 30)).toBe(120);

    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    const base = { guideOrder: 1, evidence: 'ESTIMATE' as const, source: 'test' };
    const rate = { floor: 100, realistic: 100 };
    const bank = { ...base, id: 'bank', label: 'Bank', kind: 'quest' as const, qp: MAX_QP, ticks: { floor: 1, realistic: 1 }, coins: { gain: 1_000_000, source: 's' } };
    const alch = { ...base, id: 'alch', label: 'Alch', kind: 'skill' as const, requires: ['bank'],
        train: { skill: 'magic' as const, toLevel: 99, xpPerTick: rate },
        coins: { shelf: { id: 'nature', cost: 20, unitXp: 1625, delta: 30, stock: 250 }, source: 's' } };
    const curse = { ...base, id: 'curse', label: 'Curse', kind: 'skill' as const, requires: ['bank'],
        train: { skill: 'magic' as const, toLevel: 99, xpPerTick: { floor: 10, realistic: 10 } } };
    const acts = [bank, alch, curse];
    const r = simulateIronmanSchedule(['bank', 'alch', 'curse'], acts, snapshot, 'realistic');
    const at = (id: string) => r.order.find(s => s.id === id)!;
    // 250 runes give 406,250 XP; the other row trains the rest to 99.
    expect(at('alch').xpGained.magic).toBe(250 * 1625);
    expect(at('alch').workTicks).toBe(Math.ceil((250 * 1625) / 100));
    expect(at('alch').coinsAfter).toBe(at('bank').coinsAfter - shelfCostSpan(20, 0, 250, 30));
    expect(at('curse').xpGained.magic).toBe(XP_LEVELS[99]! - STARTING_XP.magic - 250 * 1625);
    // The empty shelf: a second stocked row on the same shelf trains nothing and buys nothing.
    const alch2 = { ...alch, id: 'alch2', label: 'Alch 2' };
    const r2 = simulateIronmanSchedule(['bank', 'alch', 'alch2', 'curse'], [...acts, alch2], snapshot, 'realistic');
    expect(r2.order.find(s => s.id === 'alch2')!.workTicks).toBe(0);
    expect(r2.boardTickSum).toBe(r.boardTickSum);
    for (const [order, list] of [[['bank', 'alch', 'curse'], acts], [['bank', 'curse', 'alch'], acts], [['bank', 'alch', 'alch2', 'curse'], [...acts, alch2]]] as const) {
        const ref = simulateIronmanSchedule([...order], [...list], snapshot, 'realistic');
        const fast = fastSimulateForTest([...order], [...list], snapshot, 'realistic');
        expect(fast.ok).toBe(true);
        if (fast.ok) {
            expect(fast.boardTickSum).toBe(ref.boardTickSum);
            expect(fast.endTick).toBe(ref.endTick);
        }
    }
});

test('a fixed-unit shelf: Superheat buys its natures from the alch shelf, which restocks, and each gives Magic XP', () => {
    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    const base = { guideOrder: 1, evidence: 'ESTIMATE' as const, source: 'test' };
    const bank = { ...base, id: 'bank', label: 'Bank', kind: 'quest' as const, qp: MAX_QP, ticks: { floor: 1, realistic: 1 }, coins: { gain: 1_000_000, source: 's' } };
    const nature = { id: 'nature', cost: 20, delta: 30, stock: 250, restockTicks: 300 };
    // A smith row with a speed-up shelf: 120 natures whatever its Smithing XP, 1,325 Magic XP each; the staff once.
    const heat: IronmanActivity = { ...base, id: 'heat', label: 'Heat', kind: 'skill', requires: ['bank'],
        train: { skill: 'smithing', toLevel: 99, xpPerTick: { floor: 50, realistic: 50 } },
        coins: { shelf: [{ ...nature, units: 120, gives: { magic: 1325 } }, { id: 'staff', cost: 1500, units: 1, delta: 20, stock: 2 }], source: 's' } };
    // A row of its own that waits `gap` ticks: the shelf restocks one nature each 300.
    const gapRow = (gap: number): IronmanActivity => ({ ...base, id: 'gap', label: 'Gap', kind: 'skill', requires: ['bank'],
        train: { skill: 'cooking', toLevel: 99, xpPerTick: { floor: XP_LEVELS[99]! / gap, realistic: XP_LEVELS[99]! / gap } } });
    const alch: IronmanActivity = { ...base, id: 'alch', label: 'Alch', kind: 'skill', requires: ['bank'],
        train: { skill: 'magic', toLevel: 99, xpPerTick: { floor: 100, realistic: 100 } },
        coins: { shelf: { ...nature, unitXp: 1625 }, source: 's' } };
    const xp = createStartingXp();
    xp.smithing = XP_LEVELS[87]!;
    const st = newCoinState();
    const c = stepCoins(heat, xp, st);
    expect(c).toMatchObject({ cost: shelfCostSpan(20, 0, 120, 30) + 1500, units: 121, need: XP_LEVELS[99]! - XP_LEVELS[87]!, gives: { magic: 120 * 1325 } });
    // The natures do not cap the Smithing XP (the rest is smelted at a furnace), and at Smithing 99 the row buys nothing.
    xp.smithing = XP_LEVELS[99]!;
    expect(stepCoins(heat, xp, st)).toEqual({ cost: 0, gain: 0, units: 0, need: 0, gives: {} });

    for (const gap of [300 * 40, 300 * 200]) {
        const acts = [bank, heat, gapRow(gap), alch];
        const r = simulateIronmanSchedule(['bank', 'heat', 'gap', 'alch'], acts, snapshot, 'realistic');
        const at = (id: string) => r.order.find(s => s.id === id)!;
        expect(at('heat').xpGained.magic).toBe(120 * 1325);
        // 120 of the 250 sold; the shelf restocks one each 300 logged-in ticks after the sale, at most to its stock:
        // some back after the short gap (heat's own ticks and the gap; the alch row runs out), all 120 after the long one.
        const left = 250 - 120 + Math.min(120, Math.floor((at('gap').end - at('heat').start) / 300));
        if (gap === 300 * 40) expect(left).toBeLessThan(250);
        else expect(left).toBe(250);
        const casts = Math.min(left, Math.ceil((XP_LEVELS[99]! - STARTING_XP.magic - 120 * 1325) / 1625));
        expect(at('alch').xpGained.magic).toBe(Math.min(XP_LEVELS[99]! - STARTING_XP.magic - 120 * 1325, casts * 1625));
        for (const order of [['bank', 'heat', 'gap', 'alch'], ['bank', 'alch', 'gap', 'heat'], ['bank', 'gap', 'heat', 'alch']]) {
            const ref = simulateIronmanSchedule(order, acts, snapshot, 'realistic');
            const fast = fastSimulateForTest(order, acts, snapshot, 'realistic');
            expect(fast.ok).toBe(true);
            if (fast.ok) {
                expect(fast.boardTickSum).toBe(ref.boardTickSum);
                expect(fast.endTick).toBe(ref.endTick);
            }
        }
    }
    // Rows that name one shelf must agree on its shop; units take no unitXp; gives and restock need units and a stock.
    expect(() => validateIronmanActivities([bank, heat, { ...alch, coins: { shelf: { ...nature, unitXp: 1625, delta: 10 }, source: 's' } }])).toThrow(/prices shelf nature/);
    expect(() => validateIronmanActivities([bank, { ...heat, coins: { shelf: { id: 'n', cost: 20, units: 2, unitXp: 9 }, source: 's' } }])).toThrow(/invalid coins.shelf/);
    expect(() => validateIronmanActivities([bank, { ...alch, coins: { shelf: { id: 'n', cost: 20, unitXp: 9, gives: { magic: 1 } }, source: 's' } }])).toThrow(/invalid coins.shelf/);
    expect(() => validateIronmanActivities([bank, { ...alch, coins: { shelf: { id: 'n', cost: 20, unitXp: 9, restockTicks: 300 }, source: 's' } }])).toThrow(/invalid coins.shelf/);
});

test('back coins count the units of each row that made them, and a train row with no XP left pays no fixed cost', () => {
    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    const base = { guideOrder: 1, evidence: 'ESTIMATE' as const, source: 'test' };
    const bank = { ...base, id: 'bank', label: 'Bank', kind: 'quest' as const, qp: MAX_QP, ticks: { floor: 1, realistic: 1 }, coins: { gain: 1_000_000, source: 's' } };
    const smith = (id: string): IronmanActivity => ({ ...base, id, label: id, kind: 'skill', requires: ['bank'],
        train: { skill: 'smithing', toLevel: 99, xpPerTick: { floor: 50, realistic: 50 } }, coins: { cost: 10, source: 's' } });
    const alch: IronmanActivity = { ...base, id: 'alch', label: 'Alch', kind: 'skill', requires: ['bank', 'furnace'],
        train: { skill: 'magic', toLevel: 99, xpPerTick: { floor: 100, realistic: 100 } },
        coins: { back: { unitXp: 1625, each: 336, from: 'furnace', fromUnitXp: 5075, alsoFrom: [{ from: 'heat', fromUnitXp: 6172 }] }, source: 's' } };
    const acts = [bank, smith('heat'), smith('furnace'), alch];
    const r = simulateIronmanSchedule(['bank', 'heat', 'furnace', 'alch'], acts, snapshot, 'realistic');
    const at = (id: string) => r.order.find(s => s.id === id)!;
    // heat trains Smithing to 99, so furnace has no XP left: it pays no toll, and the platebodies are heat's.
    expect(at('furnace').workTicks).toBe(0);
    expect(at('furnace').coinsAfter).toBe(at('heat').coinsAfter);
    const plates = Math.floor((XP_LEVELS[99]! - STARTING_XP.smithing) / 6172);
    expect(at('alch').coinsAfter - at('furnace').coinsAfter).toBe(Math.min(Math.ceil((XP_LEVELS[99]! - STARTING_XP.magic) / 1625), plates) * 336);
    for (const order of [['bank', 'heat', 'furnace', 'alch'], ['bank', 'furnace', 'heat', 'alch']]) {
        const ref = simulateIronmanSchedule(order, acts, snapshot, 'realistic');
        const fast = fastSimulateForTest(order, acts, snapshot, 'realistic');
        expect(fast.ok).toBe(true);
        if (fast.ok) {
            expect(fast.boardTickSum).toBe(ref.boardTickSum);
            expect(fast.endTick).toBe(ref.endTick);
        }
    }
});

test('each relog delays the step and every later board by RELOG_PENALTY_TICKS in both simulators', () => {
    const withRelogs = loadIronmanActivities();
    const without = withRelogs.map(({ relogs: _, ...a }) => a);
    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    const order = guideStaticOrder(withRelogs);
    const a = simulateIronmanSchedule(order, without, snapshot, 'realistic');
    const b = simulateIronmanSchedule(order, withRelogs, snapshot, 'realistic');
    const step = (r: typeof a, id: string) => r.order.find(s => s.id === id)!;
    // thieve-knights: one relog for each 14,209 Thieving XP it trains.
    expect(step(b, 'thieve-knights').relogs).toBe(Math.ceil(step(b, 'thieve-knights').xpGained.thieving! / 14_209));
    const before = b.order.slice(0, b.order.findIndex(s => s.id === 'thieve-knights') + 1).reduce((n, s) => n + s.relogs, 0);
    expect(before).toBeGreaterThan(0);
    expect(step(b, 'thieve-knights').end - step(a, 'thieve-knights').end).toBe(before * RELOG_PENALTY_TICKS);
    expect(b.skillsXp).toEqual(a.skillsXp);
    const fast = fastSimulateForTest(order, withRelogs, snapshot, 'realistic');
    expect(fast.ok && fast.boardTickSum).toBe(b.boardTickSum);
    expect(b.boardTickSum).toBeGreaterThan(a.boardTickSum);
});

test('a coin farm relogs at its step rate: 1,000 farm ticks at 0.25 charged ticks a tick are 42 relogs', () => {
    expect(farmRelogs(1000, 0.25)).toEqual({ relogs: 42, ticks: 252 });
    expect(farmRelogs(1000, 0)).toEqual({ relogs: 0, ticks: 0 });
});

test('suppliedBy: a supplier that ran earlier cuts the supply row to ticks x (1 - chance)^tries in both simulators', () => {
    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    const base = { guideOrder: 1, evidence: 'ESTIMATE' as const, source: 'test' };
    const quests = { ...base, id: 'quests', label: 'Quests', kind: 'quest' as const, qp: MAX_QP, ticks: { floor: 10, realistic: 10 } };
    // 1,000 XP a kill after the first 5,000 XP, at most 40 kills; a 1 in 10 drop.
    const supplier = { id: 'kill', chance: 0.1, unitXp: 1000, ownedXp: 5000, maxTries: 40, source: 'test' };
    const kill = { ...base, id: 'kill', label: 'Kill', kind: 'skill' as const, requires: ['quests'],
        train: { skill: 'prayer' as const, toLevel: 99, xpPerTick: { floor: 100, realistic: 100 } } };
    const farm = { ...base, id: 'farm', label: 'Farm', kind: 'prep' as const, requires: ['quests'], ticks: { floor: 1000, realistic: 1000 }, suppliedBy: [supplier] };
    const use = { ...base, id: 'use', label: 'Use', kind: 'skill' as const, requires: ['farm'],
        train: { skill: 'magic' as const, toLevel: 99, xpPerTick: { floor: 100, realistic: 100 } } };
    const acts: IronmanActivity[] = [quests, kill, farm, use];
    const work = (order: string[], list = acts) => simulateIronmanSchedule(order, list, snapshot, 'realistic').order.find(s => s.id === 'farm')!.workTicks;
    const prayerXp = XP_LEVELS[99]! - STARTING_XP.prayer;
    const tries = Math.min(40, Math.floor((prayerXp - 5000) / 1000));
    expect(supplyTries(supplier, prayerXp)).toBe(tries);
    expect(work(['quests', 'kill', 'farm', 'use'])).toBe(Math.round(1000 * 0.9 ** tries));
    // A supplier that runs later does not help.
    expect(work(['quests', 'farm', 'kill', 'use'])).toBe(1000);
    // A supplier that ends early (a row before it trained most of the XP) makes fewer tries.
    const bones = { ...base, id: 'bones', label: 'Bones', kind: 'prep' as const, requires: ['quests'], ticks: { floor: 5, realistic: 5 },
        xp: { prayer: prayerXp - 12_500 } };
    expect(work(['quests', 'bones', 'kill', 'farm', 'use'], [...acts, bones])).toBe(Math.round(1000 * 0.9 ** 7));
    // At or under ownedXp: no try, so the row pays its whole ticks.
    const bones2 = { ...bones, xp: { prayer: prayerXp - 5000 } };
    expect(work(['quests', 'bones', 'kill', 'farm', 'use'], [...acts, bones2])).toBe(1000);
    expect(supplyMissChance(farm, () => undefined)).toBe(1);
    // requires stays hard: the user still waits for the supply row.
    expect(() => simulateIronmanSchedule(['quests', 'kill', 'use', 'farm'], acts, snapshot, 'realistic')).toThrow('use requires farm first');
    for (const order of [['quests', 'kill', 'farm', 'use'], ['quests', 'farm', 'kill', 'use']]) {
        const ref = simulateIronmanSchedule(order, acts, snapshot, 'realistic');
        const fast = fastSimulateForTest(order, acts, snapshot, 'realistic');
        expect(fast.ok && fast.boardTickSum).toBe(ref.boardTickSum);
        expect(fast.ok && fast.endTick).toBe(ref.endTick);
    }
    for (const order of [['quests', 'bones', 'kill', 'farm', 'use'], ['quests', 'kill', 'bones', 'farm', 'use']]) {
        const ref = simulateIronmanSchedule(order, [...acts, bones], snapshot, 'realistic');
        const fast = fastSimulateForTest(order, [...acts, bones], snapshot, 'realistic');
        expect(fast.ok && fast.boardTickSum).toBe(ref.boardTickSum);
    }
    // Only a fixed-ticks row with nothing else to gain can name suppliers, and only train rows supply.
    expect(() => validateIronmanActivities([quests, kill, { ...farm, xp: { magic: 1 } }, use])).toThrow('suppliedBy');
    expect(() => validateIronmanActivities([quests, kill, { ...farm, suppliedBy: [{ ...supplier, id: 'quests' }] }, use])).toThrow('not another train step');
    expect(() => validateIronmanActivities([quests, kill, { ...farm, suppliedBy: [{ ...supplier, chance: 1 }] }, use])).toThrow('invalid suppliedBy');
});

test('body-talisman: pray-finish giant kills supply it at 2 of 128 a kill, one kill a 375 XP big bone', () => {
    const acts = loadIronmanActivities();
    const row = acts.find(a => a.id === 'body-talisman')!;
    expect(row.suppliedBy).toEqual([expect.objectContaining({ id: 'pray-finish', chance: 2 / 128, unitXp: 375, ownedXp: 42_675, maxTries: 2700 })]);
    // The IronHaggis live stage: 83,446 Prayer XP to 99, 42,675 of it from owned bones, so 108 giant kills.
    const tries = supplyTries(row.suppliedBy![0]!, 83_446);
    expect(tries).toBe(108);
    expect(supplyMissChance(row, id => (id === 'pray-finish' ? 83_446 : undefined))).toBeCloseTo((126 / 128) ** 108, 12);
    // pray-finish still needs its own rows first: ranged-dragons (the dragon bones) and the Prayer quests.
    expect(acts.find(a => a.id === 'pray-finish')!.requires).toEqual(expect.arrayContaining(['ranged-dragons', 'legends-quest', 'holy-grail', 'qp-morytania-chain']));
});

test('fast simulator breaks exact boardTickSum ties by rankSum and matches minCombat boundary', () => {
    const base = { guideOrder: 1, evidence: 'ESTIMATE' as const, source: 'test' };
    const quests: IronmanActivity = { ...base, id: 'quests', label: 'Quests', kind: 'quest', guideOrder: 1, qp: MAX_QP, ticks: { floor: 1, realistic: 1 } };
    // Two equal-length 99s: order [quests, cook, fm] and [quests, fm, cook] tie on unfinishedBoards and boardTickSum,
    // while tighter Cooking thresholds make finishing Cooking first strictly better on rankSum.
    const cook: IronmanActivity = { ...base, id: 'cook', label: 'Cook', kind: 'skill', guideOrder: 2, requires: ['quests'],
        train: { skill: 'cooking', toLevel: 99, xpPerTick: { floor: XP_LEVELS[99]! / 1000, realistic: XP_LEVELS[99]! / 1000 } } };
    const fm: IronmanActivity = { ...base, id: 'fm', label: 'FM', kind: 'skill', guideOrder: 3, requires: ['quests'],
        train: { skill: 'firemaking', toLevel: 99, xpPerTick: { floor: XP_LEVELS[99]! / 1000, realistic: XP_LEVELS[99]! / 1000 } } };
    const tightRow = (ticks: number) => ({ rank: 1, name: 'p', level: 99, xp: XP_LEVELS[99]!, ticks });
    const snapshot: FullHiscoreSnapshot = {
        takenAt: 'test',
        boards: new Map([
            ['cooking', [tightRow(1500), tightRow(1600), tightRow(1700)]],
            ['firemaking', [tightRow(500), tightRow(600), tightRow(700)]],
        ]),
    };
    const acts = [quests, cook, fm];
    // Seed starts in the worse tie-break order [quests, fm, cook]; optimizer must resolve lazy rankSum and flip to [quests, cook, fm].
    const opt = optimizeIronmanSchedule(acts, snapshot, 'realistic', [['quests', 'fm', 'cook']]);
    expect(opt.order.map(s => s.id)).toEqual(['quests', 'cook', 'fm']);
    const refBest = simulateIronmanSchedule(['quests', 'cook', 'fm'], acts, snapshot, 'realistic');
    const refWorse = simulateIronmanSchedule(['quests', 'fm', 'cook'], acts, snapshot, 'realistic');
    expect(refBest.boardTickSum).toBe(refWorse.boardTickSum);
    expect(refBest.rankSum).toBeLessThan(refWorse.rankSum);
    expect(opt.rankSum).toBe(refBest.rankSum);

    // minCombat boundary: Defence 8 + HP 10 + Attack 10 + Strength 10 + Prayer 1 => 0.25*18 + 0.325*20 = 11.00 (Defence 7 => 10.75 => 10).
    const prepOk: IronmanActivity = { ...base, id: 'prep', label: 'Prep', kind: 'prep', ticks: { floor: 10, realistic: 10 },
        xp: { defence: XP_LEVELS[8]!, attack: XP_LEVELS[10]!, strength: XP_LEVELS[10]! } };
    const prepShort: IronmanActivity = { ...prepOk, xp: { defence: XP_LEVELS[8]! - 1, attack: XP_LEVELS[10]!, strength: XP_LEVELS[10]! } };
    const gate: IronmanActivity = { ...base, id: 'gate', label: 'Gate', kind: 'quest', guideOrder: 2, qp: MAX_QP, minCombat: 11, ticks: { floor: 5, realistic: 5 } };
    expect(fastSimulateForTest(['prep', 'gate'], [prepOk, gate], snapshot, 'realistic').ok).toBe(true);
    expect(() => simulateIronmanSchedule(['prep', 'gate'], [prepOk, gate], snapshot, 'realistic')).not.toThrow();
    expect(fastSimulateForTest(['prep', 'gate'], [prepShort, gate], snapshot, 'realistic').ok).toBe(false);
    expect(() => simulateIronmanSchedule(['prep', 'gate'], [prepShort, gate], snapshot, 'realistic')).toThrow(/combat/);

    // Invalidating cached testCk on a partially failing baseIds prevents stale prefix corruption on reuse.
    const a1: IronmanActivity = { ...base, id: 'a1', label: 'A1', kind: 'prep', guideOrder: 1, ticks: { floor: 100, realistic: 100 }, coins: { gain: 500, source: 's' } };
    const a2: IronmanActivity = { ...base, id: 'a2', label: 'A2', kind: 'prep', guideOrder: 2, ticks: { floor: 20, realistic: 20 } };
    const a3: IronmanActivity = { ...base, id: 'a3', label: 'A3', kind: 'quest', guideOrder: 3, requires: ['a2'], qp: MAX_QP, ticks: { floor: 10, realistic: 10 } };
    const a4: IronmanActivity = { ...base, id: 'a4', label: 'A4', kind: 'prep', guideOrder: 4, ticks: { floor: 5, realistic: 5 } };
    const ckActs = [a1, a2, a3, a4];
    const baseA = ['a1', 'a2', 'a3', 'a4'];
    const badBaseB = ['a4', 'a3', 'a1', 'a2']; // succeeds at k=0 (a4, 5t != a1's 100t), fails at k=1 (a3 requires a2), overwriting testCk[0..1]
    const candA = ['a1', 'a4', 'a2', 'a3'];
    const refCand = simulateIronmanSchedule(candA, ckActs, snapshot, 'realistic');
    const r1 = fastSimulateForTest(candA, ckActs, snapshot, 'realistic', baseA);
    const r2 = fastSimulateForTest(candA, ckActs, snapshot, 'realistic', badBaseB);
    const r3 = fastSimulateForTest(candA, ckActs, snapshot, 'realistic', baseA);
    expect(r1.ok && r1.endTick).toBe(refCand.endTick);
    expect(r2.ok && r2.endTick).toBe(refCand.endTick);
    expect(r3.ok && r3.endTick).toBe(refCand.endTick);
    expect(r3.ok && r3.boardTickSum).toBe(refCand.boardTickSum);
});
