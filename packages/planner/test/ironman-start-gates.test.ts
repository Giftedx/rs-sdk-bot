import { expect, test } from 'bun:test';
import { join } from 'node:path';
import {
    START_COINS, canExecuteStep, combatLevel, createStartingXp, fastSimulateForTest, loadFullHiscoreBoards, loadIronmanActivities,
    loadIronmanSeeds, optimizeIronmanSchedule, simulateIronmanSchedule, trySimulate, XP_LEVELS, type IronmanActivity,
} from '../src/ironman-model';
import type { Skill } from '../src/haggis/model';

const FROZEN_HISCORES = join(import.meta.dir, 'fixtures', 'hiscores-frozen.json');

test('combatLevel follows Player.ts getCombatLevel: a new account is combat 3', () => {
    const xp = createStartingXp();
    expect(combatLevel(sk => xp[sk])).toBe(3);
    // Attack and Strength 83 after Waterfall, Prayer 43, Hitpoints 10: floor(0.25 x (1 + 10 + 21) + 0.325 x 166) = 61.
    const lv: Partial<Record<Skill, number>> = { attack: 83, strength: 83, prayer: 43, hitpoints: 10 };
    expect(combatLevel(sk => XP_LEVELS[lv[sk] ?? 1]!)).toBe(61);
});

test('qp-free-early needs combat 13 (the Varrock muggers), and a new account starts with 25 coins', () => {
    const acts = loadIronmanActivities();
    const byId = new Map(acts.map(a => [a.id, a]));
    const qp = byId.get('qp-free-early')!;
    expect(qp.minCombat).toBe(13);
    expect(canExecuteStep(qp, new Set(), createStartingXp(), 0, START_COINS)).toEqual({ ok: false, reason: 'qp-free-early requires combat 13 (have 3)' });
    // Waterfall's 75 coins of boats and rope: a new account holds 25, so it waits for a quest reward.
    expect(canExecuteStep(byId.get('waterfall')!, new Set(), { ...createStartingXp(), prayer: XP_LEVELS[43]! }, 0, START_COINS))
        .toEqual({ ok: false, reason: 'waterfall requires 75 coins (have 25)' });
});

test('the coins of a new account at its first rows match HaggisIron: 205 after Doric, 130 after Waterfall, 1,125 after Fight Arena', () => {
    const acts = loadIronmanActivities();
    const order = ['cooks-assistant', 'restless-ghost', 'dorics-quest', 'waterfall', 'fight-arena'];
    const rest = loadIronmanSeeds('realistic')[0]!.filter(id => !order.includes(id));
    const r = simulateIronmanSchedule([...order, ...rest], acts, loadFullHiscoreBoards(FROZEN_HISCORES), 'realistic');
    expect(r.order.slice(2, 5).map(s => s.coinsAfter)).toEqual([205, 130, 1125]);
});

test('no optimized order reaches a row below its combat level or its coins, and the gated orders are refused by both simulators', () => {
    const acts = loadIronmanActivities();
    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    const byId = new Map(acts.map(a => [a.id, a]));
    const best = optimizeIronmanSchedule(acts, snapshot, 'realistic', loadIronmanSeeds('realistic'));
    const xp = createStartingXp();
    let coins = START_COINS;
    for (const s of best.order) {
        const a = byId.get(s.id)!;
        if (a.minCombat !== undefined) expect(combatLevel(sk => xp[sk])).toBeGreaterThanOrEqual(a.minCombat);
        // A step with a coin farm before it pays the rest from the farm; a train step with no XP left spends nothing.
        const spends = !(a.train && s.workTicks === 0);
        if (s.coinFarmTicks === 0 && spends) expect(coins).toBeGreaterThanOrEqual(a.coins?.cost ?? 0);
        for (const [sk, v] of Object.entries(s.xpGained) as [Skill, number][]) xp[sk] += v;
        coins = s.coinsAfter;
    }
    const ids = best.order.map(s => s.id);
    for (const first of ['qp-free-early', 'waterfall']) {
        const order = [first, ...ids.filter(id => id !== first)];
        const ref = trySimulate(order, byId as ReadonlyMap<string, IronmanActivity>, snapshot, 'realistic');
        expect(ref.ok).toBe(false);
        expect(fastSimulateForTest(order, acts, snapshot, 'realistic').ok).toBe(false);
    }
});
