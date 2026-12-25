import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { ORDER_CUTS, loadIronmanAccountCuts, loadIronmanAccountOrder, loadIronmanActivities, questMoves, withQuestMoves } from '../../packages/planner/src/ironman-schedule';
import { purchaseCost } from './plan-row-live';
import { PLAN_ACCOUNT_ENV, PLAN_ROWS, planOrder, planRowInfo, planRowSpec, planSchedule, planStageForRow, planStages, runeHolds, usePlanAccount } from './plan-stages';

/** `read` with the plan of `account`, as a live run of it reads its rows. */
function asAccount<T>(account: string, read: () => T): T {
    const before = process.env[PLAN_ACCOUNT_ENV];
    try {
        usePlanAccount(account);
        return read();
    } finally {
        if (before === undefined) delete process.env[PLAN_ACCOUNT_ENV];
        else process.env[PLAN_ACCOUNT_ENV] = before;
    }
}

/** What a run reads of one row: its stage, steps, needs, prices, holds and place in the schedule. A step's functions do not count. */
function rowDigest(row: string): string {
    const stage = planStageForRow(row)!, info = planRowInfo(stage.id)!, order = planOrder();
    const at = planSchedule().order.find(s => s.id === row)!;
    return createHash('sha256').update(JSON.stringify({
        stage, info, holds: runeHolds(row, order), price: purchaseCost(row, info.coinCost, null),
        planned: { qp: at.qpGained, work: at.workTicks, skills: at.skillsCompletedHere },
    })).digest('hex').slice(0, 12);
}

describe('the cuts of an account order', () => {
    // HaggisNew plays these rows on the live server: a changed step, need, price or hold reaches the run at its next row.
    const HAGGIS_NEW_ROWS: Record<string, string> = {
        'rc-fire-yanille': '25385a0b8aec',
        'slayer-99': '34a2b5873e65',
        'curse-kit': '293f7f184243',
        'water-talisman': '3c2162e0db5e',
        'magic-66-curse': 'f2b6bbc39fe9',
        'magic-curse-99': 'c93bcbbedd92',
        'qp-free-late': '18f266830be7',
        'dwarf-cannon': '3f53d69f68c4',
        'qp-mid-late': 'fb3a805cd66f',
        'qp-early-late': '8abe202fe6a0',
        'witchs-potion': '34817c11394a',
        'fishing-contest': 'aa803a02759a',
        'sheep-shearer': '3a5e1239abac',
        'vampire-slayer': 'ea16b3197b30',
        'qp-fenkenstrain': 'ea21d9823942',
    };
    test('rows 64 to 78 of HaggisNew stay as the live run reads them', () => {
        const order = loadIronmanAccountOrder('HaggisNew')!;
        expect(asAccount('HaggisNew', () => Object.fromEntries(order.slice(63).map(row => [row, rowDigest(row)])))).toEqual(HAGGIS_NEW_ROWS);
    });

    test('an account that names no cut plays the rows of the tables; the next account alone names cuts', () => {
        expect(loadIronmanAccountCuts(undefined)).toEqual([]);
        expect(loadIronmanAccountCuts('NoSuchAcct')).toEqual([]);
        const activities = loadIronmanActivities();
        for (const account of ['HaggisIron', 'IronKilt', 'MoreHaggis', 'DeadHaggis', 'NotHaggis', 'FastHaggis', 'HaggisAgain', 'HaggisBTW', 'HaggisNew']) {
            expect(loadIronmanAccountCuts(account)).toEqual([]);
            const order = loadIronmanAccountOrder(account)!;
            expect(withQuestMoves(order, activities, [])).toEqual(withQuestMoves(order, activities));
            for (const row of order) {
                const moved = questMoves(order).some(m => m.from === row || m.to === row);
                if (!moved) expect(planRowSpec(row, order)).toBe(PLAN_ROWS[row]!);
            }
        }
        for (const cut of loadIronmanAccountCuts('HardRockCafe')) expect(Object.keys(ORDER_CUTS)).toContain(cut);
    });

    test('an unknown cut stops the plan instead of playing without it', () => {
        const order = loadIronmanAccountOrder('HardRockCafe')!;
        expect(() => questMoves(order, ['no-such-cut'])).toThrow('unknown order cut no-such-cut');
    });

    test('the next account plays every planner row once', () => {
        const order = loadIronmanAccountOrder('HardRockCafe')!;
        expect([...order].sort()).toEqual([...loadIronmanAccountOrder('HaggisNew')!].sort());
        asAccount('HardRockCafe', () => {
            expect(planStages().length).toBe(79);
            expect(planStages().at(-1)!.outputs.qpAtLeast).toBe(147);
        });
    });
});
