import { expect, test } from 'bun:test';
import { masterTable, odds, PLURAL } from '../src/combat/slayer-task-odds';
import { CHAELDAR_MIN_COINS, CHAELDAR_MOST_CRAWLERS, SLAYER_ROW_PACE, SLAYER_SKIP_MARGIN, TASK_PACE, TURAEL_SKIP, chaeldarCoins, chooseSlayerMaster, crawlerBottles, houndDosesPaid, shouldSkipSlayerTask, slayerSkipGain } from '../src/combat/slayer-training';

/** Slayer XP a tick of a row that keeps a task when `keep` says so and else takes Turael's replacement. */
function pace(master: string, level: number, keep: (name: string, kills: number) => boolean): number {
    let xp = 0, ticks = 0;
    for (const r of odds(masterTable(master), level, new Set(['dagannoth']))) {
        const name = PLURAL[r.task] ?? r.task, known = TASK_PACE[name];
        for (let kills = r.min; kills <= r.max; kills++) {
            const p = r.p / (r.max - r.min + 1), kept = known && keep(name, kills);
            xp += p * (kept ? kills * known.xp : TURAEL_SKIP.xp);
            ticks += p * (kept ? kills * known.kill + known.way : TURAEL_SKIP.ticks);
        }
    }
    return xp / ticks;
}
const byValue = (name: string, kills: number) => (slayerSkipGain(name, kills) ?? 0) <= SLAYER_SKIP_MARGIN;

test('after 25 missed passes the last eligible Slayer task takes the remaining probability', () => {
    const rows = ['a', 'b', 'c'].map(task => ({ task, weight: 100, min: 1, max: 1 }));
    const draws = odds(rows, 99, new Set(['c']));
    expect(draws).toHaveLength(2);
    const first = 0.01 * (1 - 0.99 ** 50) / (1 - 0.99 ** 2);
    expect(draws[0]!.p).toBeCloseTo(first, 10);
    expect(draws[1]!.p).toBeCloseTo(1 - first, 10);
    expect(odds(rows, 99, new Set(['a', 'b', 'c']))).toEqual([]);
});

test('the pace of the row is the one that the draw odds of Chaeldar and the measured paces give', () => {
    expect(odds(masterTable('chaeldar'), 75, new Set()).reduce((n, r) => n + r.p, 0)).toBeCloseTo(1, 6);
    for (const level of [75, 85, 99]) {
        expect(Math.abs(pace('chaeldar', level, byValue) - SLAYER_ROW_PACE)).toBeLessThan(0.15);
        // The rule beats a row that keeps every task, and Chaeldar beats the other masters.
        expect(pace('chaeldar', level, byValue)).toBeGreaterThan(pace('chaeldar', level, () => true) + 0.1);
        for (const other of ['vannaka', 'duradel', 'mazchna', 'turael']) expect(pace(other, level, byValue)).toBeLessThan(pace('chaeldar', level, byValue));
    }
});

test('a task goes to Turael when the skip saves more ticks than the measurement can miss', () => {
    const gear = { hasWaterfallAccess: true, hasMirrorShield: false, coins: 4_000, slayerLevel: 80, hasDustyKey: true, hasAntiDragonShield: true, hasTrollAccess: true, hasLegendsAccess: true, remainingXp: 500_000 };
    const skip = (name: string, left: number, more = {}) => shouldSkipSlayerTask(name, { ...gear, left, ...more });
    expect([skip('black demons', 77), skip('infernal mages', 60)]).toEqual([true, true]);
    for (const name of ['fire giants', 'trolls', 'bloodveld', 'lesser demons', 'hellhounds', 'blue dragons', 'jellies', 'shadow warriors', 'pyrefiends']) expect(skip(name, 60)).toBe(false);
    // At the camp the way is paid. A caller without the kills keeps the old answer.
    expect([skip('black demons', 77, { atCamp: true }), shouldSkipSlayerTask('black demons', gear)]).toEqual([false, false]);
    // The last kills of a slow task cost less than the way to Turael and his whole task.
    expect(skip('black demons', 5)).toBe(false);
    expect(skip('black demons', 77, { remainingXp: 4_000 })).toBe(false);
    expect(slayerSkipGain('elves', 70)).toBeNull();
});

test('owned antipoison keeps the tasks of Chaeldar', () => {
    const crawlers = masterTable('chaeldar').find(r => r.task === 'cavecrawler')!;
    expect(CHAELDAR_MOST_CRAWLERS).toBe(crawlers.max);
    // Hosted run 52618517761, seed 8: the first crawler task left 2,694 coins and five bottles of two doses.
    const left = [{ id: 177, count: 5 }];
    expect(2_694).toBeLessThan(CHAELDAR_MIN_COINS);
    expect(chooseSlayerMaster(700_000, true, 2_694, left)).toBe('chaeldar');
    // Without a dose the purse must pay two bottles, and the fares in each case.
    expect(chaeldarCoins([])).toBe(1_740);
    expect([chooseSlayerMaster(700_000, true, 1_739), chooseSlayerMaster(700_000, true, 1_740)]).toEqual(['vannaka', 'chaeldar']);
    expect([chooseSlayerMaster(700_000, true, 699, left), chooseSlayerMaster(700_000, false, 9_000, left)]).toEqual(['vannaka', 'vannaka']);
});

test('the antipoison purchases never spend the last coins of the row', () => {
    // The live start of the row buys four bottles. With 2,448 coins (seed 8 of run 52621299191) two leave the next task payable.
    expect([crawlerBottles(1, 4_005), crawlerBottles(1, 2_448), crawlerBottles(2, 1_740), crawlerBottles(1, 700)]).toEqual([4, 2, 2, 1]);
    // Seed 8 of that run stood at the hellhounds with 175 coins and no dose. Such a task goes to Turael.
    expect([houndDosesPaid(57, 175, []), houndDosesPaid(57, 1_740, []), houndDosesPaid(57, 175, [{ id: 175, count: 2 }])]).toEqual([false, true, true]);
    const gear = { hasWaterfallAccess: true, hasMirrorShield: false, coins: 175, hasDustyKey: true, hasAntiDragonShield: true, left: 57, remainingXp: 300_000 };
    expect([shouldSkipSlayerTask('hellhounds', { ...gear, antipoisonPaid: false }), shouldSkipSlayerTask('hellhounds', { ...gear, antipoisonPaid: true })]).toEqual([true, false]);
    expect(shouldSkipSlayerTask('hellhounds', { ...gear, antipoisonPaid: false, atCamp: true })).toBe(false);
});
