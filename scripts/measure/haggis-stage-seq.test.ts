import { describe, expect, test } from 'bun:test';
import { RESERVED_ACCOUNTS } from '../../packages/core/src/specialist-boards';
import {
    SUPER_ENERGY_IDS,
    assertSafeStageSeqAccounts,
    buildStageSeqPlan,
    buildStagingPlan,
    questContinuation,
    journalFinish,
    firemakingPack,
    checkWesternSave,
    checkArdougneSave,
    wildPack,
    checkOverall,
    needsRidgeExit,
    toRidge,
    checkMageSave,
    magePack,
    mageBankFirst,
    slayerReceipt,
    gemJobs,
    kitchenPack,
    druidPack,
    woodcutReceipt,
    checkDesertReward,
    checkArenaReward,
    mergeBankStacks,
} from './haggis-stage-seq';
import { smithJobs } from './haggis-stage6';
import { windTarget } from './haggis-tt-prep';
import { stagedCrafterPack } from '../../packages/workers/src/runecraft/carriers';
import { carrierAltar } from '../../packages/workers/src/runecraft/altars';
import { OBJ_GLORY_4 } from '../gathering-specialist-lib';
import { meter, openBank } from '../../packages/practice/src/floor-lib';

describe('haggis-stage-seq', () => {
    test('the Quest Points clock charges only relogs through the final reward on this save', () => {
        const finish = { before: 146, qp: 147, playtime: 125000, playtimeMs: 3125000, relogs: 201 };
        const end = { playtime: 125005, relogs: 202 };
        const line = (stamp = finish) => 'qp runner ' + JSON.stringify(stamp);
        const read = (log: string) => journalFinish(log, 'runner', 146, { playtime: 124000, relogs: 200 }, end);
        expect(read('qp partner {}\n' + line())).toBe(126206);
        for (const invalid of [{ before: 145 }, { qp: 146 }, { playtime: 124000 }, { playtime: 125006 }, { relogs: 199 }, { relogs: 203 }]) {
            expect(() => read(line({ ...finish, ...invalid }))).toThrow();
        }
        expect(() => read('qp partner ' + JSON.stringify(finish))).toThrow();
        expect(() => read(line() + '\n' + line())).toThrow();
    });
    test('the journal continues the same twelve quests with a second tradeable bill', () => {
        const { keys, stock, batches } = questContinuation();
        expect(new Set(keys).size).toBe(57);
        expect(keys).toHaveLength(57);
        expect(keys).not.toContain('desertrescue');
        expect(keys).not.toContain('zanaris');
        expect(keys.indexOf('priest')).toBeLessThan(keys.indexOf('priestperil'));
        expect(keys.indexOf('arrav')).toBeLessThan(keys.indexOf('hero'));
        expect(keys.indexOf('hero')).toBeLessThan(keys.indexOf('legends'));
        expect(keys[keys.indexOf('junglepotion') + 1]).toBe('zombiequeen');
        expect(stock.find(i => i.id === 1436)?.count).toBeGreaterThanOrEqual(50);
        expect(stock.find(i => i.id === 995)?.count).toBeGreaterThan(0);
        expect(stock.some(i => i.id === 35)).toBe(false); // Excalibur must be earned.
        expect(batches.length).toBeGreaterThan(1);
        expect(batches.every(b => b.length <= 28)).toBe(true);
    });
    test('a full knight pack needs a deposit before armour can come off', () => {
        expect(mageBankFirst(28, 1)).toBe(true);
        expect(mageBankFirst(27, 2)).toBe(true);
        expect(mageBankFirst(26, 2)).toBe(false);
        expect(mageBankFirst(28, 0)).toBe(false);
    });
    test('the alternate bill pays for every dropped-herb recipe and cuts diamonds to 99', async () => {
        const { HERB_DROPS, objId } = await import('../../packages/practice/src/floor-bands');
        const { stock } = buildStagingPlan(true, true, true, true);
        const have = new Map(stock.map(i => [i.id, i.count]));
        for (const { band, count } of HERB_DROPS) {
            for (const item of Object.keys(band.inputs)) {
                const id = objId(item);
                const left = (have.get(id) ?? 0) - count;
                expect(left).toBeGreaterThanOrEqual(0);
                have.set(id, left);
            }
        }
        expect(gemJobs(stock).at(-1)?.band).toBe('diamond');
        for (const id of [1631, 111, 3002, 3004]) expect(have.has(id)).toBe(false);
    });
    test('each leg from the cannon to the ridge lands on walkable ground', async () => {
        const { findLongPath, isTileWalkable } = await import('../../vendor/rs-sdk/sdk/pathfinding');
        for (const start of [[3287, 3810], [3288, 3808], [3286, 3808]] as const) {
            let x: number = start[0], z: number = start[1];
            for (const [toX, toZ] of toRidge) {
                const last = findLongPath(0, x, z, toX, toZ).at(-1);
                expect(isTileWalkable(0, toX, toZ)).toBe(true);
                expect([last?.x, last?.z]).toEqual([toX, toZ]);
                x = toX;
                z = toZ;
            }
            expect([x, z]).toEqual([2998, 3916]);
        }
    });
    test('the logout walk may already have crossed the Wilderness ridge', () => {
        expect(needsRidgeExit({ worldX: 2998, worldZ: 3916, level: 0 })).toBe(false);
        expect(needsRidgeExit({ worldX: 3004, worldZ: 3937, level: 0 })).toBe(true);
        expect(() => needsRidgeExit(undefined)).toThrow();
    });
    test('one pack takes the cannon to the spiders with prayer and poison cover', () => {
        const { stock } = buildStagingPlan(true, true, true);
        // Reserve three sharks for Agility after a five-shark spider trip.
        expect((wildPack.find(i => i.id === 385)?.amount ?? 0) - 5).toBeGreaterThanOrEqual(3);
        expect(wildPack.reduce((n, i) => n + ([2, 892].includes(i.id) ? 1 : i.amount), 0)).toBeLessThanOrEqual(28);
        for (const { id, amount } of wildPack) expect(stock.find(i => i.id === id)?.count ?? 0).toBeGreaterThanOrEqual(amount);
    });
    test('Overall requires each of the 20 saved finishes, ignoring unused slot 19', () => {
        const skills = Array.from({ length: 21 }, (_, i) => ({ xp: i === 19 ? 0 : 1_000_000 }));
        expect(() => checkOverall(skills)).not.toThrow();
        for (let i = 0; i <= 20; i++) if (i !== 19) {
            expect(() => checkOverall(skills.map((s, j) => i === j ? { xp: 0 } : s))).toThrow();
        }
        expect(() => checkOverall(skills.slice(0, 20))).toThrow();
    });
    test('the Charge trip is paid from opening stock and saves both the unlock and 99', () => {
        const { stock } = buildStagingPlan(true, true, true);
        for (const { id, amount } of magePack) {
            expect(stock.find(i => i.id === id)?.count ?? 0).toBeGreaterThanOrEqual(amount);
        }
        expect(() => checkMageSave(8, 1_000_000)).not.toThrow();
        expect(() => checkMageSave(7, 1_000_000)).toThrow();
        expect(() => checkMageSave(8, 975_000)).toThrow();
    });
    test('the Ardougne trips require Sea Slug and both finishes on the same save', () => {
        const { stock } = buildStagingPlan(true, true, true);
        for (const [id, count] of [[1941, 1], [1710, 1], [1275, 1], [309, 1], [314, 800]] as const) {
            expect(stock.find(i => i.id === id)?.count ?? 0).toBeGreaterThanOrEqual(count);
        }
        expect(() => checkArdougneSave(12, 1_000_000, 1_000_000)).not.toThrow();
        expect(() => checkArdougneSave(11, 1_000_000, 1_000_000)).toThrow();
        expect(() => checkArdougneSave(12, 1, 1_000_000)).toThrow();
        expect(() => checkArdougneSave(12, 1_000_000, 1)).toThrow();
    });
    test('the Slayer finish requires all five saved skills and counts the key trip and every relog', () => {
        const start = { playtime: 15400, relogs: 90 };
        const end = { playtime: 66750, relogs: 97 };
        const skills = Array.from({ length: 21 }, () => ({ xp: 1_000_000 }));
        expect(slayerReceipt(start, end, skills)).toEqual({ ticks: 51350, relogs: 7, charged: 51392 });
        for (const index of [0, 1, 2, 3, 18]) expect(() => slayerReceipt(start, end,
            skills.map((s, i) => i === index ? { xp: 0 } : s))).toThrow();
        expect(() => slayerReceipt(start, start, skills)).toThrow();
    });
    test('the log line comes from the bill once, even though helpers start away from the bank', () => {
        const { stock, fires, batches } = buildStagingPlan(true, true, true);
        expect(fires.map(c => c.length)).toEqual([28, 28, 28, 28, 19]);
        expect(firemakingPack().reduce((n, i) => n + i.amount, 0)).toBe(27);
        for (const [id, note] of [[1515, 1516], [1513, 1514]] as const) {
            const held = batches.flat().filter(i => i.id === id || i.id === note).reduce((n, i) => n + i.count, 0);
            expect(stock.find(i => i.id === id)?.count).toBe(held + fires.flat().filter(p => p.id === id).length);
        }
        expect(stock.find(i => i.id === 954)?.count).toBeGreaterThanOrEqual(2);
    });
    test('the western quests must finish on the burning save before Slayer', () => {
        const quest = { 0: 11, 65: 10, 147: 6 };
        expect(() => checkWesternSave(quest, 1_000_000)).not.toThrow();
        for (const key of [0, 65, 147]) expect(() => checkWesternSave({ ...quest, [key]: 0 }, 1_000_000)).toThrow();
        expect(() => checkWesternSave(quest, 1)).toThrow();
    });
    test('a player entering the altar can exchange one entry talisman for the first load', () => {
        const altar = carrierAltar('air');
        const talisman = { id: altar.talisman, count: 1 };
        expect(stagedCrafterPack(altar, [talisman])).toBe(true);
        expect(stagedCrafterPack(altar, [talisman, talisman])).toBe(false);
        expect(stagedCrafterPack(altar, [talisman, { id: 995, count: 1 }])).toBe(false);
        expect(stagedCrafterPack(altar, [{ id: altar.rune, count: 30 }])).toBe(true);
        expect(stagedCrafterPack(altar, [])).toBe(true);
    });
    test('the carrier banks, first loads and player talismans use a single bill', () => {
        const { stock, carriers, batches } = buildStagingPlan(true, true);
        expect(carriers.filter(c => c.altar === 'air')).toHaveLength(7);
        expect(carriers.filter(c => c.altar === 'body')).toHaveLength(16);
        expect(stock.find(s => s.id === 1436)?.count).toBe(carriers.reduce((n, c) => n + c.loads * 27, 0));
        const player = batches.flat();
        expect(player.some(i => i.id === 1437 || i.id === 1436)).toBe(false);
        for (const id of [1438, 1446]) {
            expect(player.filter(i => i.id === id)).toEqual([{ id, count: 1 }]);
            expect(stock.find(i => i.id === id)?.count).toBe(carriers.filter(c => carrierAltar(c.altar).talisman === id).length + 1);
        }
    });
    test('Wind Strike keeps the current duel and rotates away from blocked targets', () => {
        const chicken = { kind: 'npc' as const, id: 41, name: 'Chicken', combatLevel: 1, x: 3229, z: 3300,
            optionsWithIndex: [{ text: 'Attack', opIndex: 2 }], options: ['Attack'], hp: 3, maxHp: 3, healthPercent: 100,
            distance: 2, inCombat: false, targetIndex: -1, lastCombatTick: null, animId: -1, spotanimId: -1 };
        const flock = [
            { ...chicken, index: 1, hp: 0 }, { ...chicken, index: 2, reachable: false },
            { ...chicken, index: 3, inCombat: true, targetIndex: 32769 },
            { ...chicken, index: 4 }, { ...chicken, index: 5, distance: 4, inCombat: true, targetIndex: 32770 },
        ];
        expect(windTarget(flock, 2, new Set())?.index).toBe(5);
        expect(windTarget(flock, 2, new Set([5]))?.index).toBe(4);
        expect(windTarget(flock, 2, new Set([4, 5]))).toBeUndefined();
    });
    test('the knights need the Fight Arena reward from this save', () => {
        expect(checkArenaReward(0, 54375, 14)).toBe(54375);
        expect(() => checkArenaReward(54375, 54375, 14)).toThrow();
        expect(() => checkArenaReward(0, 54375, 12)).toThrow();
    });
    test('the desert sweep needs two fresh Agility picks and the finished quest in the save', () => {
        expect(checkDesertReward(500, 233000, 30)).toBe(232500);
        expect(() => checkDesertReward(116250, 232500, 30)).toThrow();
        expect(() => checkDesertReward(0, 232500, 29)).toThrow();
    });
    test('the delivered bill covers desert access and the captain kit', () => {
        const { stock } = buildStagingPlan(true);
        for (const id of [1833, 1835, 1837, 1854, 1333]) expect(stock.find(s => s.id === id)?.count).toBeGreaterThanOrEqual(1);
        expect(stock.find(s => s.id === 1823)?.count).toBeGreaterThanOrEqual(2);
    });
    test('the woodcut handoff charges the relog and requires both saved 99s', () => {
        const bank = { playtime: 4400, relogs: 1 };
        const end = { playtime: 8190, relogs: 2, woodcutting: 1_000_000, prayer: 1_000_000 };
        expect(woodcutReceipt(bank, end)).toEqual({ ticks: 3790, relogs: 1, charged: 3796 });
        for (const field of ['woodcutting', 'prayer', 'relogs', 'playtime']) {
            expect(() => woodcutReceipt(bank, { ...end, [field]: 0 })).toThrow();
        }
    });
    test('Druidic Ritual fits all four meats and uses the last charge of the original glory', () => {
        const { stock, falador, druid: meats } = buildStagingPlan(true);
        const druid = druidPack(meats, [{ id: 1706, count: 1 }]);
        expect(druid.map(i => i.id).sort((a, b) => a - b)).toEqual([1706, 2132, 2134, 2136, 2138]);
        expect(druidPack(meats, [{ id: 1708, count: 1 }])).toContainEqual({ id: 1708, amount: 1 });
        expect(() => druidPack(meats, [{ id: 1704, count: 1 }])).toThrow('glory');
        for (const i of druid) {
            expect(i.amount).toBe(1);
            expect(stock.find(s => s.id === (i.id === 1706 ? 1712 : i.id))?.count).toBeGreaterThanOrEqual(1);
        }
        const runes = new Set([556, 555, 563, 565]);
        expect([...falador, ...druid].reduce((n, i) => n + (runes.has(i.id) ? 1 : i.amount), 0)).toBe(28);
    });
    test('the same bank supplies Doric and Witch’s House with room for the quest items', () => {
        const { stock, falador: pack } = buildStagingPlan(true);
        expect(stock.find(i => i.id === 1387)?.count).toBe(1);
        expect(pack.some(i => i.id === 1387)).toBe(false);
        const stackable = new Set([556, 555, 563, 565]);
        expect(pack.reduce((n, i) => n + (stackable.has(i.id) ? 1 : i.amount), 0)).toBeLessThanOrEqual(25);
        expect(new Set(pack.map(i => i.id)).size).toBe(pack.length);
        for (const i of pack) expect(stock.find(s => s.id === i.id)?.count ?? 0).toBeGreaterThanOrEqual(i.amount);
        expect(pack).toEqual(expect.arrayContaining([
            { id: 434, amount: 6 }, { id: 436, amount: 4 }, { id: 440, amount: 2 },
            { id: 1059, amount: 1 }, { id: 1985, amount: 1 },
        ]));
    });
    test('the anvil trip takes both teleports and the hammer, then skips the bronze beginner jobs', () => {
        expect(kitchenPack(false).map(i => i.id)).toEqual([1944, 1927, 1933, 563, 557, 556]);
        const pack = kitchenPack(true);
        expect(new Set(pack.map(i => i.id)).size).toBe(pack.length);
        expect(pack).toEqual(expect.arrayContaining([
            { id: 563, amount: 2 }, { id: 556, amount: 6 }, { id: 554, amount: 1 },
            { id: 557, amount: 1 }, { id: 2347, amount: 1 },
        ]));
        expect(smithJobs(1)[0]?.band).toBe('bronze dagger');
        expect(smithJobs(20)[0]?.band).toBe('bronze platebody');
        expect(smithJobs(20).at(-1)?.band).toBe('adamant platebody');
        expect(smithJobs(99)).toEqual([]);
    });
    test('the gem ladder uses the actual courier stocks and stops at the first possible 99', () => {
        const { stock } = buildStagingPlan(true);
        const jobs = gemJobs(stock);
        expect(jobs[0]).toMatchObject({ use: 1625, on: 1755 });
        expect(jobs.filter(j => j.use === 1625)).toHaveLength(18);
        expect(jobs.at(-1)?.use).toBe(1631);
        expect(jobs.filter(j => j.use === 1631).length).toBeLessThan(305);
        expect(() => gemJobs(stock.filter(i => i.id !== 1631))).toThrow('Crafting');
    });
    test('a handoff at an open bank does not send another booth interaction', async () => {
        const main = { tick: () => 30, sdk: { getState: () => ({ bank: { isOpen: true } }), getSkillXp: () => 0 } } as unknown as Parameters<typeof openBank>[0];
        expect(await openBank(main, meter(main, 'Bank'))).toBe(0);
    });
    test('the Vampire Slayer pack comes from the bill and reuses the glory after one charge', () => {
        const { stock, vampire } = buildStagingPlan(true);
        expect(vampire).toContainEqual({ id: 1710, amount: 1 });
        expect(vampire).toContainEqual({ id: 1917, amount: 1 });
        expect(vampire).toContainEqual({ id: 562, amount: 50 });
        for (const entry of vampire) {
            expect(stock.find(i => i.id === (entry.id === 1710 ? OBJ_GLORY_4 : entry.id))?.count ?? 0).toBeGreaterThanOrEqual(entry.amount);
        }
    });
    test('the opening trade and bank couriers divide one bill with no duplicate starter kit', () => {
        const { stock, batches } = buildStagingPlan(true);
        const first = batches[0]!;
        expect(first.map(i => i.id).sort((a,b) => a - b)).toEqual([39,40,41,42,43,44,53,558,1381,1712]);
        expect(first.every(i => stock.some(s => s.id === i.id && s.count === i.count))).toBe(true);
        expect(batches.slice(1).flat().some(i => first.some(f => f.id === i.id))).toBe(false);
        expect(batches.every(b => b.length <= 28)).toBe(true);
        expect(stock).toEqual(buildStagingPlan().stock);
    });
    test('packs the public Overall bill for trade, including all carrier supplies', () => {
        const { stock, batches } = buildStagingPlan();
        expect(stock.length).toBeGreaterThan(100);
        expect(stock.some(i => i.id === 1458)).toBe(false);
        expect(stock.find(i => i.id === 1436)?.count).toBe(5427);
        expect(batches.every(b => b.length <= 28)).toBe(true);
        expect(batches.flat().find(i => i.id === 1437)?.count).toBe(5427);
    });

    test('mergeBankStacks sums duplicate item stacks across stages cleanly', () => {
        const merged = mergeBankStacks(
            [{ id: OBJ_GLORY_4, count: 1 }, { id: 536, count: 28 }],
            [{ id: OBJ_GLORY_4, count: 2 }, { id: 385, count: 5 }],
        );
        const byId = new Map(merged.map(m => [m.id, m.count]));
        expect(byId.get(OBJ_GLORY_4)).toBe(3);
        expect(byId.get(536)).toBe(28);
        expect(byId.get(385)).toBe(5);
    });

    test('buildStageSeqPlan covers Stage 1..7 supplies, <=3 banker note batches, and zero Super energy potions', () => {
        const plan = buildStageSeqPlan();
        const bankIds = new Set(plan.stage2to7Bank.map(b => b.id));
        const s1Ids = new Set(Object.keys(plan.stage1Supplies).map(Number));
        for (const id of SUPER_ENERGY_IDS) {
            expect(bankIds.has(id)).toBe(false);
            expect(s1Ids.has(id)).toBe(false);
        }
        // Merged Stage 2 transition (1) + Stage 4 (1) + Stage 6 (1) + Stage 7 (2) = 5 Glory(4) in bank.
        const glory = plan.stage2to7Bank.find(b => b.id === OBJ_GLORY_4);
        expect(glory?.count).toBe(5);
        expect(plan.bankerBatches.length).toBeGreaterThan(0);
        expect(plan.bankerBatches.length).toBeLessThanOrEqual(3);
        for (const batch of plan.bankerBatches) {
            expect(batch.length).toBeLessThanOrEqual(28);
        }
        expect(plan.fmHelperChunks.length).toBe(5);
        expect(plan.packLogsCounts.reduce((n, x) => n + x.count, 0)).toBe(26);
    });

    test('assertSafeStageSeqAccounts rejects long/reserved names and returns Stage 1, banker, and FM helpers', () => {
        expect(() => assertSafeStageSeqAccounts('')).toThrow(/required/);
        expect(() => assertSafeStageSeqAccounts('toolongname12')).toThrow(/11 chars/);
        for (const reserved of RESERVED_ACCOUNTS) {
            expect(() => assertSafeStageSeqAccounts(reserved)).toThrow(/reserved/);
        }
        const accounts = assertSafeStageSeqAccounts('hseq01');
        expect(accounts.stage1HelperName).toBe('hseq01h');
        expect(accounts.bankerNames).toEqual(['hseq01k', 'hseq01l', 'hseq01m']);
        expect(accounts.fmHelperNames).toEqual(['hseq01b', 'hseq01c', 'hseq01d', 'hseq01e', 'hseq01f']);
    });
});
