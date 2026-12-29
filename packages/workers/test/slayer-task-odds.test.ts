import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CHAELDAR_MIN_COINS, CHAELDAR_MOST_CRAWLERS, SLAYER_ROW_PACE, SLAYER_SKIP_MARGIN, TASK_PACE, TURAEL_SKIP, chaeldarCoins, chooseSlayerMaster, crawlerBottles, houndDosesPaid, shouldSkipSlayerTask, slayerSkipGain } from '../src/combat/slayer-training';

const configs = resolve(import.meta.dir, '../../../vendor/rs-sdk/server/content/scripts/skill_slayer/configs');
const lines = (file: string) => readFileSync(resolve(configs, file), 'utf8').split(/\r?\n/);
type Row = { task: string; weight: number; min: number; max: number };

/** The tasks of a master in the order in which slayer_task.rs2 rolls them. */
function masterTable(master: string): Row[] {
    const rows: Record<string, Record<string, string>> = {}, order: string[] = [];
    let at = '';
    for (const line of lines('slayer_tasks.dbrow')) {
        const head = line.match(/^\[(\w+)\]/), data = line.match(/^data=(\w+),(.*)/);
        if (head) rows[at = head[1]!] = {};
        else if (data) rows[at]![data[1]!] = data[2]!;
    }
    for (const line of lines('slayer_master_tasks.dbrow')) {
        const head = line.match(/^\[(\w+)_task_table/), task = line.match(/^data=task,(\w+)/);
        if (head) at = head[1]!;
        else if (task && at === master) order.push(task[1]!);
    }
    return order.map(k => ({ task: rows[k]!.task!.replace('^slayer_', ''), weight: Number(rows[k]!.weight), min: Number(rows[k]!.min_amount), max: Number(rows[k]!.max_amount) }));
}
const LEVELS = new Map(lines('slayer_req.enum').flatMap(l => { const m = l.match(/val=\^slayer_(\w+),(\d+)/); return m ? [[m[1]!, Number(m[2])] as const] : []; }));
const PLURAL: Record<string, string> = { firegiant: 'fire giants', troll: 'trolls', hellhound: 'hellhounds', lesserdemon: 'lesser demons', bluedragon: 'blue dragons', pyrefiend: 'pyrefiends',
    cavecrawler: 'cave crawlers', crawlinghand: 'crawling hands', blackdemon: 'black demons', jelly: 'jellies', shadowwarrior: 'shadow warriors', infernalmage: 'infernal mages', banshee: 'banshees',
    mossgiant: 'moss giant', icegiant: 'ice giants', werewolf: 'werewolves' };

/** The odds of each draw at a Slayer level: a pass takes each row with 1 in `weight`, and passes repeat until one hits. */
function odds(table: Row[], level: number, closed: ReadonlySet<string>): (Row & { p: number })[] {
    const open = table.filter(r => (LEVELS.get(r.task) ?? 0) <= level && !closed.has(r.task));
    let left = 1;
    const pass = open.map(r => { const p = left / r.weight; left -= p; return { ...r, p }; });
    return pass.map(r => ({ ...r, p: r.p / (1 - left) }));
}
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
