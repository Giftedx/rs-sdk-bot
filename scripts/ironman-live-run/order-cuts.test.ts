import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import seeds from '../../packages/planner/src/ironman-seeds.json';
import { ALL_BOW_STRINGS, LATE_QUESTS, ORDER_CUTS, SCIMITAR_EXTRA_COINS, lateQuestRow, loadIronmanAccountCuts, loadIronmanAccountOrder, loadIronmanActivities, loadIronmanNextCuts, loadIronmanNextOrder, questMoves, questsLate, simulateIronmanSchedule, withQuestMoves } from '../../packages/planner/src/ironman-schedule';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { lawBatchEssence } from '../../packages/workers/src/runecraft/teleport-loop';
import { RESTOCK_WAIT_MAX_TICKS } from '../../packages/core/src/wait-offline';
import { LUNDAIL_SHELF, lundailShelfCost } from '../../packages/workers/src/market/lundail-shelf';
import { SPARE_ALCH_ITEMS, guildRunesOrder, spareGear } from '../../packages/workers/src/market/spare-alch';
import { WILLOW_LONGBOW_CUT_XP, shouldBankFletchedLongbows, willowLogsForBankStrings } from '../../packages/workers/src/bank-artisan/fletching';
import { deathLawFarm, SLAYER_DAGGER_COINS, type AccountView, afterFailure, alchLundailStep, coinFarmStep, coinRepairStep, countOwned, eblisGood, eblisGoodsStep, eblisWants, kitRunesStep, repeatedText, legendsFourthPick, openStepCoins, parseStatusView, purchaseCost, resumeBeforeFarm, runecraftGuildStep, stepDecision, stepOwnCoins, stepResultOk, deathSupplySteps, stepsToFund, superheatNatures, superheatReserve, stepShort } from './plan-row-live';
import {
    ARROWS_OWN_GOAL, HUNT_PICKUP_ARROWS, IRON_ARROW_NEED, FIRE_MELEE_WEAPON_STEP, SECOND_MELEE_WEAPON_STEP,
    AGILITY_25_STEP, AGILITY_99_STEP, ALMERA_WALK_STEP, BONE_YARD_STEP, CAMP_99_STEP, ECTO_STEP, LATE_NAIL_RUNES, LATE_QUEST_LAWS, MAGIC_99_STEP, QUESTS_FIRST_LAWS, QUESTS_FIRST_RUNES, TUTAB_CUT_LAWS_MIN, TUTAB_CUT_LAW_FLOOR, TUTAB_CUT_LUNDAIL_LAWS, TUTAB_QUEST_LAWS, PLAN_ACCOUNT_ENV, PLAN_ROWS, PRAYER_DRAGON_STEP, RIVER_KIT_STEP, RUNECRAFT_LAWS, RUNE_HOLDS, WITCH_GLOVES_CARRY, lateQuests,
    LATE_OWNED_LAWS, LATE_QUEST_STEPS, laterIronBars, laterQuestHerbs, legendsPrayerPickMinShortXp, lundailRowBuy, orderRefusal, planCuts, planHolds, planOrder, planOrderFor, planRowInfo, planRowSpec, planSchedule, planStageForRow, planStages, runeHolds, shortBankHolds, resumableQuestOf, usePlanAccount, type RowStep, TELEGRAB_GLASS, LAW_TOPUP_STEP,
} from './plan-stages';
import { DRAGON_SCIMITAR_COINS, MM_GLIDER_TOLL, MM_MEAL_COINS, tutabLawPlan } from '../../packages/workers/src/quest/mm-helpers';
import { mostShopPrice } from '../../packages/workers/src/market/shop-price';
import { fireMeleeWeapon } from '../../packages/workers/src/quest/sweep-plan';
import { parseStep } from '../../packages/core/src/chain-step';
import { loweArrowCost } from '../../packages/workers/src/market/iron-arrow-supply';
import { feudNeeds } from '../../packages/workers/src/quest/feud';
import { XP_99 } from './stage-receipt';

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

/** `cuts` without the late quests and their stock. */
const noLate = (cuts: readonly string[]) => cuts.filter(cut => cut !== 'late-stock' && cut !== 'lundail-stock' && cut !== 'law-batch' && !Object.hasOwn(LATE_QUESTS, cut));

/** What a run reads of one row: its stage, steps, needs, prices, holds and place in the schedule. A step's functions do not count. */
function rowDigest(row: string, qpAtLeast?: number): string {
    const own = planStageForRow(row)!, stage = qpAtLeast === undefined ? own : { ...own, outputs: { ...own.outputs, qpAtLeast } }, info = planRowInfo(stage.id)!, order = planOrder();
    const at = planSchedule().order.find(s => s.id === row)!;
    return createHash('sha256').update(JSON.stringify({
        stage, info, holds: runeHolds(row, order, planHolds()), price: purchaseCost(row, info.coinCost, null),
        planned: { qp: at.qpGained, work: at.workTicks, skills: at.skillsCompletedHere },
    })).digest('hex').slice(0, 12);
}

describe('the cuts of an account order', () => {
    // HaggisNew plays these rows on the live server: a changed step, need, price or hold reaches the run at its next row.
    const HAGGIS_NEW_ROWS: Record<string, string> = {
        'rc-fire-yanille': 'e92006451ecd',
        'slayer-99': '4c6b3340c814',
        'curse-kit': '293f7f184243',
        'water-talisman': '3c2162e0db5e',
        'magic-66-curse': 'f2b6bbc39fe9',
        'magic-curse-99': 'c93bcbbedd92',
        'qp-free-late': '679d6588fbda',
        'dwarf-cannon': 'cc334770f155',
        'qp-mid-late': 'fe16a11f171e',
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

    // Haggisnt plays these rows on the live server. The cut karamja-visit changes qp-mid-late alone. The late quests
    // change qp-fenkenstrain, and in the rows after it only the quest points: their digests are those at 150 points.
    const HAGGISNT_ROWS: Record<string, string> = {
        'curse-kit': '8712394ef72b',
        'dwarf-cannon': 'a10e1366d367',
        'fishing-contest': 'c575b53ce24e',
        'magic-66-curse': 'a68e1c3f0328',
        'magic-curse-99': '08c6c801628e',
        'qp-early-late': 'fc7381d5300a',
        'qp-fenkenstrain': '0d2346b21960',
        'qp-free-late': 'decccc8ccc32',
        'qp-mid-late': '3eaa459d9d66',
        'ranged-30-unlock': 'a7fefa8c62a0',
        'sheep-shearer': '63bef9c34794',
        'slayer-99': '1b2ae9623866',
        'vampire-slayer': '88c390aed93a',
        'water-talisman': 'eb296e93de5c',
        'witchs-potion': '738d456c2aed',
    };
    test('the rows of Haggisnt from Slayer on stay as the live run reads them', () => {
        asAccount('Haggisnt', () => {
            const order = planOrder(), rows = order.slice(order.indexOf('slayer-99')), late = order.indexOf(lateQuestRow(order, loadIronmanActivities())!);
            const after = rows.filter(row => order.indexOf(row) > late), points = 147 + planCuts().reduce((n, cut) => n + (LATE_QUESTS[cut]?.qp ?? 0), 0);
            expect(after.map(row => planStageForRow(row)!.outputs!.qpAtLeast)).toEqual(after.map(() => points));
            expect(Object.fromEntries(rows.map(row => [row, rowDigest(row, after.includes(row) ? 150 : undefined)]))).toEqual(HAGGISNT_ROWS);
        });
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
                // Slayer leaves few laws for the late quests, so the dwarf cannon row then opens at the Magic Guild.
                const moved = questMoves(order).some(m => m.from === row || m.to === row) || (row === 'dwarf-cannon' && questsLate(order));
                if (!moved) expect(planRowSpec(row, order)).toBe(PLAN_ROWS[row]!);
            }
        }
        for (const cut of loadIronmanAccountCuts('HardRockCafe')) expect(Object.keys(ORDER_CUTS)).toContain(cut);
    });

    test('an unknown cut stops the plan instead of playing without it', () => {
        const order = loadIronmanAccountOrder('HardRockCafe')!;
        expect(() => questMoves(order, ['no-such-cut'])).toThrow('unknown order cut no-such-cut');
    });

    const texts = (row: string, cuts: string[]) => {
        const spec = planRowSpec(row, loadIronmanAccountOrder('HardRockCafe')!, cuts)!;
        return 'steps' in spec ? spec.steps.map(s => s.text) : [];
    };
    const view = (skills: Record<string, number>, owned: [number, number][] = [], coins = 0) => ({
        skills, completeQuests: new Set<string>(), startedQuests: new Set<string>(), coins, bankObserved: true, ownedCounts: new Map(owned), ownedIds: new Set(owned.map(o => o[0])),
    }) as unknown as AccountView;

    test('camp-99 ends the dragon camp at Ranged 99 and buys the arrows of those kills', () => {
        expect(texts('ranged-dragons', [])).toContain(PRAYER_DRAGON_STEP);
        const camp = texts('ranged-dragons', ['camp-99']);
        expect(camp).toContain(CAMP_99_STEP);
        expect(camp).not.toContain(PRAYER_DRAGON_STEP);
        expect(CAMP_99_STEP).not.toContain('PRAYER_99_BONES');
        // The fallback of pray-finish still camps for bones.
        expect(texts('pray-finish', ['camp-99'])).toContain(PRAYER_DRAGON_STEP);
        const step = (cuts: string[]) => {
            const spec = planRowSpec('ranged-dragons', loadIronmanAccountOrder('HardRockCafe')!, cuts)!;
            return ('steps' in spec ? spec.steps : []).find(s => s.campArrows)!;
        };
        // Ranged 814,000 after a shot hunt: 18 kills. Prayer 336,000 wants the bones of about 40 more.
        const late = view({ Ranged: 814_000, Prayer: 336_000 }, [[884, 60]], 4_000);
        expect(stepDecision(step(['camp-99']), late)).toEqual({ run: true, why: 'outputs not met' });
        const enough = view({ Ranged: 814_000, Prayer: 336_000 }, [[884, 400]], 4_000);
        expect(stepDecision(step(['camp-99']), enough)).toEqual({ run: false, why: '400 camp arrows of 532, 4000 coins with the longbows' });
        expect(stepDecision(step([]), enough).run).toBe(true);
        // The armour visit at Dargaud buys the arrows of the whole camp: no walk to a bank for Lowe's (seed 7 of NextSafe).
        const rich = (laws: number) => view({ Ranged: 548_975, Prayer: 336_000, Magic: 610_512, Defence: 1_473_627 }, [[847, 255], [563, laws], [556, 500], [555, 500]], 7_520);
        expect(stepDecision(step(['camp-99']), rich(134)).why).toMatch(/^the armour visit of the camp buys \d+ arrows$/);
        expect(stepDecision(step(['camp-99']), rich(2)).run).toBe(true);
        expect(stepDecision(step([]), rich(134)).run).toBe(true);
        // From Seers the camp buys the studded body and chaps of Hickton first. Then there is no armour visit, and no arrows from it.
        const seers = (owned: [number, number][] = []) => ({ ...rich(134), ownedCounts: new Map([...rich(134).ownedCounts!, ...owned]), pos: { x: 2725, z: 3493, level: 0 } }) as AccountView;
        expect(stepDecision(step(['camp-99']), seers()).run).toBe(true);
        expect(stepDecision(step(['camp-99']), { ...seers(), pos: { x: 3179, z: 3479, level: 0 } } as AccountView).run).toBe(false);
        // A dropped session on the safespot goes on there with 100 arrows or more (live WeeHaggis walked out for more).
        const at = (n: number, x = 2904, z = 9808) => ({ ...view({ Ranged: 788_475, Prayer: 330_125 }, [[884, n]], 11_619), pos: { x, z, level: 0 } }) as AccountView;
        expect(stepDecision(step(['camp-99']), at(260))).toEqual({ run: false, why: 'at the camp with 260 arrows' });
        expect(stepDecision(step(['camp-99']), at(60)).run).toBe(true);
        expect(stepDecision(step(['camp-99']), at(260, 3212, 3428)).run).toBe(true);
    });

    test('bone-yard prices the Prayer XP that Legends leaves at the yard, so the fourth pick stays Herblore', () => {
        // Three picks and 17 buried dragons leave about 60,000 Prayer XP.
        const after = view({ Prayer: 365_000, Herblore: 400_000 });
        expect(asAccount('HaggisNew', () => legendsFourthPick(after)).pick).toBe('Prayer');
        const next = asAccount('HardRockCafe', () => ({ pick: legendsFourthPick(after), limit: legendsPrayerPickMinShortXp(), cuts: loadIronmanAccountCuts('HardRockCafe') }));
        if (next.cuts.includes('bone-yard')) {
            expect(next.pick).toEqual({ pick: 'Herblore', shortXp: 59_708 });
            expect(next.limit).toBeGreaterThan(70_000);
        }
    });

    test('ecto-bones keeps dragon bones of the camp and worships them between Priest in Peril and Shades of Mort\'ton', () => {
        for (const cuts of [['ecto-bones'], ['camp-99', 'bone-yard', 'ecto-bones']]) {
            expect(texts('ranged-dragons', cuts).filter(t => t.includes('ranged-dragons.ts'))).toEqual([`${CAMP_99_STEP} KEEP_BONES=11`]);
            expect(texts('ranged-dragons', cuts).filter(t => t.includes('arrows-own.ts camp')).every(t => t.match(/CAMP_BONES=0/g)?.length === 1)).toBe(true);
            // The messenger wait of Regicide buries spare bones. Toban of Watch Tower took one of the eleven before.
            expect(parseStep(texts('regicide', cuts).find(t => t.includes('regicide-prep.ts'))!).env.KEEP_BONES).toBe('10');
            const chain = texts('qp-morytania-chain', cuts), ecto = chain.indexOf(ECTO_STEP.text);
            expect([chain[ecto - 1], chain[ecto + 1]].map(t => /sweep (\w+)/.exec(t!)?.[1])).toEqual(['priestperil', 'mortton']);
            expect(chain.at(-1)).toBe('scripts/route/morytania-prep.ts exit');
        }
        expect(texts('qp-morytania-chain', [])).not.toContain(ECTO_STEP.text);
        // Without a dragon bone the trip has nothing to worship, and pray-finish stays the way to Prayer 99.
        expect(stepDecision(ECTO_STEP, view({ Prayer: 387_000 })).run).toBe(false);
        expect(stepDecision(ECTO_STEP, view({ Prayer: 387_000 }, [[536, 9]])).run).toBe(true);
        // A stopped trip can hold its bones as bonemeal.
        expect(stepDecision(ECTO_STEP, view({ Prayer: 387_000 }, [[4261, 2]])).run).toBe(true);
        expect(texts('pray-finish', ['ecto-bones'])).toEqual(texts('pray-finish', []));
    });

    test('quest-herbs gives each hunt the herbs that its row and the later rows take', () => {
        const order = loadIronmanAccountOrder('NextSafe')!, on = loadIronmanAccountCuts('NextSafe'), own = on.filter(cut => cut !== 'quest-herbs');
        const reserves = (row: string, cuts: string[]) => (planRowSpec(row, order, cuts) as { steps: RowStep[] }).steps.map(s => parseStep(s.text).env.HERB_RESERVE);
        const all = '249:3,251:1,255:1,257:2';
        expect(reserves('heroes-quest', on).filter(Boolean)).toEqual([]);
        expect(reserves('qp-frem-ikov-misc', on).filter(Boolean)).toEqual([all]);
        expect(reserves('ranged-dragons', on).filter(Boolean)).toEqual([all]);
        expect(reserves('pray-finish', on).filter(Boolean)).toEqual(['249:2,251:1,255:1']);
        for (const row of ['heroes-quest', 'qp-frem-ikov-misc', 'ranged-dragons']) expect(reserves(row, own).filter(Boolean)).toEqual([]);
        // An order whose last hunt stands after the quests asks for nothing.
        expect(laterQuestHerbs('ranged-30-unlock', order, own)).toBe('');
    });
    test('camp-babies ends the camp at its bones and goes on at the baby dragons', () => {
        const camp = (cuts: string[]) => texts('ranged-dragons', cuts).filter(t => t.includes('ranged-dragons.ts'));
        expect(camp(['camp-99', 'ecto-bones', 'camp-babies'])).toEqual([`${CAMP_99_STEP} KEEP_BONES=11 AFTER_BONES=babies`]);
        expect(camp(['camp-99', 'camp-babies'])).toEqual([`${CAMP_99_STEP} KEEP_BONES=1 AFTER_BONES=babies`]);
        expect(() => camp(['camp-babies'])).toThrow('camp-99');
        // A trip that stops hurt on its way home stands in a town: the step plays once more, and its first act is the bank.
        const spec = planRowSpec('ranged-dragons', loadIronmanAccountOrder('HardRockCafe')!, ['camp-99', 'ecto-bones', 'camp-babies']) as { steps: RowStep[] };
        const step = spec.steps.find(s => s.text.includes('ranged-dragons.ts'))!;
        expect([afterFailure(step, 1), afterFailure(step, 2)]).toEqual(['again', 'stop']);
        expect(loadIronmanAccountCuts('NextSafe')).toContain('camp-babies');
        for (const name of ['$next', 'NextQuests', 'Haggisnt', 'HardRockCafe']) expect(loadIronmanAccountCuts(name)).not.toContain('camp-babies');
    });

    const NEXT = loadIronmanAccountOrder('HardRockCafe')!, BASE = loadIronmanAccountOrder('HaggisNew')!;
    /** The quest points at the end of `row` when `plan`, an order without cuts of its own, plays these cuts. */
    const qpAfter = (cuts: string[], row: string, plan = BASE) => {
        const { order } = simulateIronmanSchedule(plan, loadIronmanActivities(), { takenAt: 'none', boards: new Map() }, 'realistic', undefined, cuts);
        return order.slice(0, order.findIndex(s => s.id === row) + 1).reduce((sum, s) => sum + s.qpGained, 0);
    };

    test('trials-late plays the Fremennik Trials before Throne of Miscellania and runs their Agility XP on the Wilderness course', () => {
        const cuts = ['trials-late', 'pirate-early'];
        expect(texts('qp-frem-ikov-misc', cuts).filter(t => t.includes('viking'))).toEqual([]);
        const mid = texts('qp-mid-late', cuts), at = (word: string) => mid.findIndex(t => t.includes(word));
        // Tai Bwo Wannai Trio can end with a staff in the hand, so the Trials open the row. The flowers of the Throne take the
        // coins that the other quests leave.
        expect(['prep.ts sharks', 'sweep viking', 'sweep tbwt', 'prep.ts misc', 'sweep misc', 'prep.ts warhammer'].map(at)).toEqual([0, 1, ...[4, 3, 2, 1].map(n => mid.length - n)]);
        expect(lateQuests(NEXT, cuts)).toEqual(['The Fremennik Trials']);
        expect(lateQuests(NEXT, [])).toEqual([]);
        const trip = parseStep(texts('magic-alch-lundail', cuts).find(t => t.includes('lundail-laws.ts'))!);
        expect(trip.env).toMatchObject({ LAPS_TO_AGILITY: '99', LATE_QUESTS: 'The Fremennik Trials' });
        expect(parseStep(texts('magic-alch-lundail', []).find(t => t.includes('lundail-laws.ts'))!).env).not.toHaveProperty('LAPS_TO_AGILITY');
        // The gnome course trains what laps that failed left open, and costs nothing at Agility 99.
        expect(texts('qp-troll-chain', cuts).at(-1)).toBe(AGILITY_99_STEP.text);
        // Its limit holds all laps of a run with no Wilderness lap: live HaggisLuck started here with 832,385 XP.
        expect(Number(parseStep(AGILITY_99_STEP.text).env.AGI_MAX_TICKS)).toBeGreaterThan((998_458 - 832_385) / (2_162 / 59) + 300);
        expect(stepDecision(AGILITY_99_STEP, view({ Agility: xpForLevel(99) })).run).toBe(false);
        expect(stepDecision(AGILITY_99_STEP, view({ Agility: xpForLevel(99) - 1 })).run).toBe(true);
        // Troll Romance gives the last XP. The status file can be older than that, and the worker then refuses.
        expect(stepResultOk(AGILITY_99_STEP, 'RESULT fail Error: already at target')).toBe(true);
        expect(stepResultOk(null, 'RESULT fail Error: already at target')).toBe(false);
        // Legends' Quest opens at 107 points: Pirate's Treasure gives two of the three that wait.
        expect(() => qpAfter(['trials-late'], 'qp-morytania-chain')).toThrow('legends-quest requires 107 QP (have 105)');
        expect(qpAfter(cuts, 'qp-morytania-chain')).toBe(107);
        expect(qpAfter(cuts, 'qp-fenkenstrain')).toBe(147);
    });

    test('horror-scorpion-late plays the Barcrawl and Horror from the Deep together, and the alch row casts for its Magic XP', () => {
        const cuts = ['horror-scorpion-late', 'pirate-early'];
        expect(texts('qp-mid-skilling', cuts).some(t => t.includes('scorpion'))).toBe(false);
        expect(texts('qp-frem-ikov-misc', cuts).some(t => /horror/.test(t))).toBe(false);
        const mid = texts('qp-mid-late', cuts), at = (word: string) => mid.findIndex(t => t.includes(word));
        // Gunnjorn's key lies behind the gate that the Barcrawl opens, and the ring comes before the walk north. The nail trip
        // has no food for the poison that Scorpion Catcher can leave.
        expect(['steel-nails.ts', 'sweep scorpion', 'frem-ikov-misc-prep.ts misc', 'sweep horror', 'sweep misc'].map(at)).toEqual([0, 1, 2, 3, mid.length - 2]);
        const trip = parseStep(texts('magic-alch-lundail', cuts).find(t => t.includes('lundail-laws.ts'))!).env;
        expect(trip.LATE_QUESTS).toContain('Horror from the Deep');
        // The waters and airs of the teleports, without the chaos and earth runes of Horror's casts.
        expect(trip.RUNES_IF_FUNDED).toBe('555:100,556:200');
        expect(parseStep(texts('magic-alch-lundail', []).find(t => t.includes('lundail-laws.ts'))!).env.RUNES_IF_FUNDED).toContain('562:50');
        expect(texts('magic-alch-lundail', cuts).find(t => t.includes('guild-runes.ts'))).toContain('556:200');
        // Horror ends below the lighthouse, and the next step of this order walks to Brimhaven.
        expect(mid[at('sweep horror') + 1]).toBe('scripts/route/frem-ikov-misc-prep.ts exit');
        const both = texts('qp-mid-late', [...cuts, 'trials-late']);
        expect(both[both.findIndex(t => t.includes('sweep horror')) + 1]).toBe('scripts/route/frem-ikov-misc-prep.ts sharks');
        expect(both.join()).not.toContain('prep.ts exit');
        expect(qpAfter(cuts, 'qp-mid-skilling')).toBeGreaterThanOrEqual(55);
        expect(qpAfter(cuts, 'qp-fenkenstrain')).toBe(147);
    });

    test('the row that pays for a late quest reads the bank first and farms the coins of the potion trip', () => {
        const read = (cuts: string[]) => planRowSpec('qp-mid-late', NEXT, cuts) as { fundingBank?: unknown; steps: RowStep[] };
        const none = view({ Thieving: xpForLevel(99) });
        for (const cuts of [['trials-late'], ['horror-scorpion-late'], ['horror-scorpion-late', 'trials-late']]) {
            const spec = read(cuts);
            expect(spec.fundingBank).toBe('nearest');
            expect(openStepCoins(spec.steps, none)).toBe(400);
            // The trip of a complete quest costs nothing.
            expect(openStepCoins(spec.steps, { ...none, completeQuests: new Set(['tai bwo wannai trio']) } as AccountView)).toBe(0);
        }
        expect(read([]).fundingBank).toBeUndefined();
        expect(openStepCoins(read([]).steps, none)).toBe(0);
    });

    test('a started Scorpion Catcher comes before the coin farm, which would bank the filled cage', () => {
        const { steps } = planRowSpec('qp-mid-late', NEXT, ['horror-scorpion-late', 'trials-late']) as { steps: RowStep[] };
        const at = (nails: number, started: string) => resumeBeforeFarm(steps, { ...view({}, [[1539, nails]], 8_713), startedQuests: new Set([started]) } as AccountView, () => 8_700);
        const after = steps.findIndex(s => s.text.includes('frem-ikov-misc-prep.ts misc'));
        expect(at(8, 'scorpion catcher')).toBe(after);
        expect(steps[after - 1]!.text).toContain('sweep scorpion');
        // Without the nails the farm comes first, as at the start of the row.
        expect(at(7, 'scorpion catcher')).toBe(0);
        expect(at(8, 'nothing')).toBe(0);
        expect(steps[0]!.text).toBe(`scripts/route/steel-nails.ts 38 -- QUEST=horror LEAST=${steps[0]!.skipIfOwnedMin} GUILD_COAL=1 STEEL_SUPERHEAT=1`);
    });

    test('an early Horror from the Deep leaves the lighthouse before the magic log when the Trials wait', () => {
        const row = texts('qp-frem-ikov-misc', ['trials-late', 'pirate-early']);
        expect(row[row.findIndex(t => t.includes('sweep horror')) + 1]).toBe('scripts/route/frem-ikov-misc-prep.ts exit');
        expect(texts('qp-frem-ikov-misc', ['trials-late', 'horror-scorpion-late', 'pirate-early', 'sheep-herder-early']).join()).not.toContain('prep.ts exit');
    });

    test('the Guild visit of the Slayer row buys the earth runes of the row, and the airs of the Trials when they come after it', () => {
        const spare = (order: string[], cuts: string[]) => (planRowSpec('slayer-99', order, cuts) as { spareAlch?: string }).spareAlch;
        expect(spare(BASE, ['trials-late'])).toBe('LAWS=56 RUNES_HELD=556:340');
        expect(spare(BASE, ['horror-scorpion-late'])).toBe('LAWS=56 RUNES_HELD=556:300,557:60');
        expect(spare(BASE, ['horror-scorpion-late', 'trials-late'])).toBe('LAWS=56 RUNES_HELD=556:340,557:60');
        expect(spare(BASE, [])).toBe('LAWS=56 RUNES_HELD=556:300');
        expect(spare(NEXT, ['horror-scorpion-late', 'trials-late'])).toBe('LAWS=56 RUNES_HELD=556:300,557:60');
        const price = (account: string, earths: number) => asAccount(account, () => purchaseCost('slayer-99', 99_999, view({ Slayer: 0 }, [[1215, 1], [563, 90], [557, earths]])));
        // The row farms the coins of the runes that it buys.
        expect(price('HardRockCafe', 60)).toBe(price('HaggisNew', 60));
        expect(price('HardRockCafe', 15)).toBeGreaterThan(price('HardRockCafe', 60));
        expect(price('HaggisNew', 15)).toBe(price('HaggisNew', 60));
    });

    test('slayer-scimitar buys the scimitar before the grind and prices it instead of the dagger', () => {
        const steps = (cuts: string[]) => (planRowSpec('slayer-99', NEXT, cuts) as { steps: RowStep[] }).steps;
        const trip = 'scripts/route/tutab-runes.ts LAWS=200 SCIMITAR=1';
        expect(steps([]).map(s => s.text)).not.toContain(trip);
        expect(steps(['slayer-scimitar'])[0]!.text).toBe(trip);
        const rich = (slayer: number, items: [number, number][]): AccountView => ({ ...view({ Slayer: slayer, Attack: xpForLevel(99) }, items), coins: 120_000, completeQuests: new Set(['monkey madness']) });
        // The row before the grind makes no poison for a dagger that this account never buys.
        const pickaxe = (cuts: string[]) => (planRowSpec('rune-pickaxe', NEXT, cuts) as { steps: RowStep[] }).steps.some(s => s.text === 'scripts/route/weapon-poison.ts');
        expect([pickaxe([]), pickaxe(['slayer-scimitar'])]).toEqual([true, false]);
        const [buy, poison] = steps(['slayer-scimitar']);
        const runs = (step: RowStep, at: AccountView) => stepDecision(step, at).run;
        expect([runs(buy!, rich(0, [])), runs(buy!, { ...rich(0, []), coins: DRAGON_SCIMITAR_COINS - 1 }), runs(buy!, { ...rich(0, []), completeQuests: new Set() })]).toEqual([true, false, false]);
        const weak = { ...rich(0, []), skills: { Slayer: 0, Attack: xpForLevel(59) } };
        expect(runs(buy!, weak)).toBe(false);
        expect([runs(buy!, rich(0, [[4587, 1]])), runs(buy!, rich(0, [[1215, 1]])), runs(buy!, rich(xpForLevel(85), []))]).toEqual([false, false, false]);
        expect([runs(poison!, { ...rich(0, [[4587, 1]]), skills: { Slayer: 0, Herblore: xpForLevel(99) } }), runs(poison!, { ...rich(0, []), skills: { Slayer: 0, Herblore: xpForLevel(99) } })]).toEqual([false, true]);
        const price = (at: AccountView, scimitar: boolean) => purchaseCost('slayer-99', 999_999, at, scimitar);
        const extra = (laws: number) => price(rich(0, [[563, laws]]), true) - price(rich(0, [[563, laws]]), false);
        expect(extra(201)).toBe(SCIMITAR_EXTRA_COINS);
        // The laws that Tutab sells on that trip are in the farm: 36 for a bank of 165, one of them for the way home.
        expect(extra(165)).toBe(SCIMITAR_EXTRA_COINS + 1_706);
        // The scimitar leaves the coins of 250 air runes, as the dagger does.
        expect(SCIMITAR_EXTRA_COINS).toBe(DRAGON_SCIMITAR_COINS - SLAYER_DAGGER_COINS + 2_250);
        expect(price(rich(0, [[4587, 1]]), true)).toBe(price(rich(0, [[1215, 1]]), false));
        // A grind that is nearly done, or an account without the quest, still prices the dagger.
        expect(price(rich(xpForLevel(85), []), true)).toBe(price(rich(xpForLevel(85), []), false));
        expect(price({ ...rich(0, []), completeQuests: new Set() }, true)).toBe(price(rich(0, []), false));
        expect(price(weak, true)).toBe(price(rich(0, []), false));
    });

    test('the last quests of the order buy the laws of their teleports at the Magic Guild', () => {
        const visit = (row: string, cuts: string[]) => (planRowSpec(row, NEXT, cuts) as { steps: RowStep[] }).steps.find(s => s.text.includes('guild-runes.ts'))!;
        const laws = (row: string, cuts: string[]) => [Number(parseStep(visit(row, cuts).text).env.LAWS), visit(row, cuts).skipIfOwnedMin!];
        const cannon = laws('dwarf-cannon', []);
        expect(cannon[0]).toBe(LATE_QUEST_LAWS);
        // No cut without a quest of its own that casts there changes the visit.
        expect(laws('dwarf-cannon', ['trials-late', 'camp-99', 'bone-yard'])).toEqual(cannon);
        const cuts = loadIronmanAccountCuts('HardRockCafe');
        // 40 or 41 laws in the runs that had enough. Two missing ones pay for a visit, and a full stock starts none.
        expect(laws('dwarf-cannon', [...cuts])).toEqual([LATE_QUEST_LAWS + 22, 40]);
        const at = (owned: number) => stepDecision(visit('dwarf-cannon', [...cuts]), view({ Magic: xpForLevel(99) }, [[563, owned]], 5_000)).run;
        expect([at(39), at(40)]).toEqual([true, false]);
        // The visit before the free quests buys for all nine rows and for Runecraft, with the cuts and without them.
        expect(laws('qp-free-late', [...cuts])).toEqual([QUESTS_FIRST_LAWS, 44]);
        expect(laws('qp-free-late', [])).toEqual([QUESTS_FIRST_LAWS, 44]);
        expect(QUESTS_FIRST_LAWS - RUNECRAFT_LAWS).toBeGreaterThanOrEqual(41);
        expect(asAccount('HaggisNew', () => laws('dwarf-cannon', []))).toEqual(cannon);
    });

    test('knight-food gives both knight rows of the next account the wait for the bakery, and the second no bank trip', () => {
        const step = (row: string, own: string[]) => (planRowSpec(row, NEXT, own) as { steps: RowStep[] }).steps.map(s => s.text).find(t => t.includes('thieving knights'))!;
        expect(step('knight-coins', ['knight-food'])).toBe(step('knight-coins', []).replace(/"$/, ' KNIGHT_SHOP_WAITS=3"'));
        expect(step('thieve-knights', ['knight-food'])).toBe(step('thieve-knights', []).replace(/"$/, ' KNIGHT_SHOP_WAITS=3 KNIGHT_BANK_FIRST=0"'));
        expect(step('knight-coins', ['first-quests-carry', 'knight-food'])).toContain('KNIGHT_SHOP_WAITS=3');
        expect(loadIronmanNextCuts()).toContain('knight-food');
        expect(loadIronmanAccountCuts('Haggisnt')).not.toContain('knight-food');
    });

    test('nature-wait lets the alch row of the next account wait for natures on each look that the runner allows, and the row before the Smithing rows for its 21', () => {
        const cuts = loadIronmanAccountCuts('NextSafe').filter(cut => cut !== 'nature-wait');
        const env = (own: string[]) => (planRowSpec('magic-alch-lundail', NEXT, own) as { steps: RowStep[] }).steps.map(s => parseStep(s.text)).find(s => s.script.endsWith('/lundail-laws.ts'))!.env;
        const { NATURE_WAIT, LAWS_MIN, ...rest } = env([...cuts, 'nature-wait']);
        expect(NATURE_WAIT).toBe('108000');
        // With these laws the row leaves out Tutab.
        const tutab = (planRowSpec('magic-alch-lundail', NEXT, cuts) as { steps: RowStep[] }).steps.find(s => s.text.includes('tutab-runes.ts'))!;
        expect(LAWS_MIN).toBe(String(tutab.skipIfOwnedMin));
        expect(rest).toEqual(env(cuts));
        const runes = (own: string[]) => (planRowSpec('lundail-runes', NEXT, own) as { steps: RowStep[] }).steps.map(s => parseStep(s.text));
        const { HELD_WAIT, THIN_WAIT, ...held } = runes(loadIronmanAccountCuts('NextSafe'))[0]!.env;
        expect(runes(cuts)[0]!.env).toEqual(held);
        expect(Number(THIN_WAIT)).toBe(RESTOCK_WAIT_MAX_TICKS);
        // An empty shelf gives the natures of the row in half of the limit.
        expect(Number(HELD_WAIT)).toBe(2 * 300 * Number(/561:(\d+)/.exec(held.RUNES_HELD!)![1]));
        expect(loadIronmanNextCuts()).toContain('nature-wait');
        expect(loadIronmanAccountCuts('Haggisnt')).not.toContain('nature-wait');
    });

    test('late-casts keeps the Magic Guild visit when the teleports lack another rune than laws', () => {
        const visit = (row: string, cuts: string[]) => (planRowSpec(row, NEXT, cuts) as { steps: RowStep[] }).steps.find(s => s.text.includes('guild-runes.ts'))!;
        const run = (row: string, cuts: string[], own: [number, number][]) => stepDecision(visit(row, cuts), view({ Magic: xpForLevel(99) }, own, 5_000)).run;
        const slayerCuts = [...loadIronmanAccountCuts('HardRockCafe')];
        const laws = 54, full: [number, number][] = [[563, laws], [556, 160], [555, 30], [557, 30], [554, 30]];
        const two = full.map(([id, n]): [number, number] => [id, id === 556 ? 2 : n]);
        for (const row of ['qp-free-late', 'dwarf-cannon']) {
            expect(run(row, [...slayerCuts], two)).toBe(false);
            expect(run(row, [...slayerCuts, 'late-casts'], two)).toBe(true);
            expect(run(row, [...slayerCuts, 'late-casts'], full)).toBe(false);
        }
        // Each of the four element runes counts, and one lost teleport is cheaper than the visit.
        const without = (row: string, id: number) => run(row, [...slayerCuts, 'late-casts'], full.filter(([i]) => i !== id));
        expect([556, 557, 554, 555].map(id => without('qp-free-late', id))).toEqual([true, true, true, false]);
        expect(without('dwarf-cannon', 555)).toBe(true);
        expect(loadIronmanNextCuts()).toContain('late-casts');
    });

    test('late-supplies buys the runes of the late nail trip before Slayer when the late quests come after it', () => {
        const cuts = loadIronmanAccountCuts('HardRockCafe');
        const sale = (order: string[], ...more: string[]) => (planRowSpec('slayer-99', order, [...cuts, ...more]) as { spareAlch?: string }).spareAlch!;
        const runes = (text: string) => Object.fromEntries([...text.matchAll(/\b(\d+):(\d+)/g)].map(([, id, n]) => [Number(id), Number(n)]));
        const before = runes(sale(BASE)), after = runes(sale(BASE, 'late-supplies'));
        expect(before[561]).toBeUndefined();
        expect(after).toEqual({ ...before, 554: 130, 561: 24 });
        expect(after[561]).toBeGreaterThanOrEqual(LATE_NAIL_RUNES[561]);
        // With the quests before Slayer their own visit buys them.
        expect(sale(NEXT, 'late-supplies')).toBe(sale(NEXT));
        expect(loadIronmanNextCuts()).toContain('late-supplies');
        // NextSafe plays the late quests after Slayer, so the cut changes exactly these two rows of it.
        const safe = loadIronmanAccountOrder('NextSafe')!, safeCuts = loadIronmanAccountCuts('NextSafe');
        expect(safeCuts).toContain('late-supplies');
        expect(safe.filter(row => JSON.stringify(planRowSpec(row, safe, safeCuts.filter(cut => cut !== 'late-supplies'))) !== JSON.stringify(planRowSpec(row, safe, safeCuts)))).toEqual(['qp-free-early', 'slayer-99']);
        // One thread goes into the bellows of Elemental Workshop, two wait for the curse kit and five for Fenkenstrain.
        const shop = (row: string, more: string[]) => (planRowSpec(row, BASE, [...cuts, ...more]) as { steps: RowStep[] }).steps.find(s => s.text.includes('Thread'))!;
        expect(parseStep(shop('qp-free-early', []).text).env).toMatchObject({ STOCK_TARGET: '3', MAX_ITEMS: '9' });
        expect(parseStep(shop('qp-free-early', ['late-supplies']).text).env).toMatchObject({ STOCK_TARGET: '8', MAX_ITEMS: '24', MAX_SPEND: '100' });
        expect(stepDecision(shop('qp-fenkenstrain', ['late-supplies']), view({}, [[1734, 7]], 0)).run).toBe(false);
        // The visit is skipped only with the whole target in stock: with less, the later visit would still come.
        const visits = (more: string[]) => [2, 3, 7, 8].filter(n => stepDecision(shop('qp-free-early', more), view({}, [[1734, n]], 0)).run);
        expect(visits([])).toEqual([2]);
        expect(visits(['late-supplies'])).toEqual([2, 3, 7]);
    });

    test('chompy-late needs no Ranged 30 before the dragon camp', () => {
        const cuts = ['chompy-late', 'monks-friend-early'];
        expect(NEXT.indexOf('ranged-30-unlock')).toBeGreaterThan(NEXT.indexOf('ranged-dragons'));
        expect(texts('qp-mid-skilling', cuts).some(t => t.includes('chompybird'))).toBe(false);
        expect(texts('qp-mid-late', cuts).filter(t => t.includes('chompybird')).length).toBe(1);
        expect(texts('qp-free-early', []).some(t => t.includes('Bronze.arrow'))).toBe(true);
        expect(texts('qp-free-early', cuts).some(t => t.includes('Bronze.arrow'))).toBe(false);
        // NEXT plays the fish row before Shilo Village, the Lundail trip at Magic 1, Cook's Assistant after Family Crest, and The
        // Grand Tree before The Tourist Trap.
        const late = ['river-fish', 'early-lundail', 'cook-late', 'two-smithing-picks'];
        expect(qpAfter([...cuts, ...late], 'qp-morytania-chain', NEXT)).toBe(107);
        expect(() => qpAfter(['monks-friend-early', ...late], 'qp-fenkenstrain', NEXT)).toThrow('ranged-30-unlock');
        // The trainer skips itself at Ranged 99.
        const spec = planRowSpec('ranged-30-unlock', NEXT, cuts)!;
        expect('steps' in spec && stepDecision(spec.steps[0]!, view({ Ranged: xpForLevel(99) })).run).toBe(false);
    });

    test('the default plan gets the three escapes before Monkey Madness when the main rune trip comes later', () => {
        const order = planOrder();
        expect(order.indexOf('lundail-runes')).toBeGreaterThan(order.indexOf('monkey-madness'));
        const spec = planRowInfo(planStageForRow('monkey-madness')!.id)!.spec;
        const steps = 'steps' in spec ? spec.steps : [];
        const trips = steps.filter(step => step.text.includes('lundail-laws.ts'));
        expect(trips).toHaveLength(1);
        expect(trips[0]).toMatchObject({ skipIfOwnedIds: [563], skipIfOwnedMin: 3, skipIfStarted: 'Monkey Madness' });
        expect(trips[0]!.text).toContain('LAWS_MIN=3 RUNES_HELD=554:3,556:9');
        expect(steps[0]!.text).toContain('strict-wool.ts');
        expect(steps.indexOf(trips[0]!)).toBeLessThan(steps.findIndex(step => step.text.includes('aio-quester.ts mm ')));
    });

    test('tutab-laws buys few laws at Lundail and the rest inside Monkey Madness, with those of the Runecraft row', () => {
        const cuts = ['early-lundail', 'tutab-laws'], law = (row: string, script: string, own: string[]) => texts(row, own).find(t => t.includes(script))!;
        expect(lundailRowBuy(cuts).law).toBe(TUTAB_CUT_LUNDAIL_LAWS);
        expect(lundailRowBuy(cuts).held).toEqual(lundailRowBuy(['early-lundail']).held);
        expect(law('lundail-runes', 'lundail-laws.ts', cuts)).toContain(`lundail-laws.ts ${TUTAB_CUT_LUNDAIL_LAWS} `);
        // The rows up to Monkey Madness cast 12 to 14 laws: a poor shelf gets one logged-out wait for them.
        expect(parseStep(law('lundail-runes', 'lundail-laws.ts', cuts)).env.LAWS_MIN).toBe(String(TUTAB_CUT_LAWS_MIN));
        expect(parseStep(law('lundail-runes', 'lundail-laws.ts', ['early-lundail'])).env).not.toHaveProperty('LAWS_MIN');
        expect(parseStep(law('monkey-madness', ' mm ', cuts)).env.MM_LAWS).toBe(String(TUTAB_QUEST_LAWS + RUNECRAFT_LAWS));
        expect(parseStep(law('monkey-madness', ' mm ', ['early-lundail'])).env).not.toHaveProperty('MM_LAWS');
        // The alch row and its fallbacks keep the laws of the Runecraft row on top of their own.
        const total = (own: string[], script: string) => Number(/(?:laws\.ts |LAWS=)(\d+)/.exec(law('magic-alch-lundail', script, own))![1]);
        for (const script of ['lundail-laws.ts', 'tutab-runes.ts', 'guild-runes.ts']) expect(total(cuts, script) - total(['early-lundail'], script)).toBe(RUNECRAFT_LAWS);
        const held = (own: string[]) => runeHolds('biohazard', NEXT, planHolds(own)).lawrune!;
        expect(held(cuts) - held(['early-lundail'])).toBe(RUNECRAFT_LAWS);
        // The coins that Lundail does not get pay for the laws of Tutab.
        const saved = lundailShelfCost(563, lundailRowBuy(['early-lundail']).law) - lundailShelfCost(563, TUTAB_CUT_LUNDAIL_LAWS);
        expect(tutabLawPlan({ want: TUTAB_QUEST_LAWS + RUNECRAFT_LAWS, owned: 14, casts: 3, coins: 2_700 + saved, meals: 2_800 }).laws).toBe(95);
    });

    test('tutab-laws charges the purchase to Monkey Madness, in the schedule and in the funding of the live row', () => {
        const coins = (row: string, own: string[]) => withQuestMoves(NEXT, loadIronmanActivities(), own).find(a => a.id === row)!.coins!.cost!;
        const plain = ['early-lundail'], cuts = [...plain, 'tutab-laws'], want = TUTAB_QUEST_LAWS + RUNECRAFT_LAWS;
        const laws = (owned: number) => tutabLawPlan({ want, owned, casts: 3, coins: Infinity, meals: 0 }).coins;
        expect(coins('monkey-madness', cuts) - coins('monkey-madness', plain)).toBe(laws(14));
        expect(coins('lundail-runes', plain) - coins('lundail-runes', cuts))
            .toBe(lundailShelfCost(563, lundailRowBuy(plain).law) - lundailShelfCost(563, TUTAB_CUT_LUNDAIL_LAWS));
        const plan = process.env.IRONMAN_PUBLIC_PLAN;
        const cost = { source: 'fixture', coins: 50, relogs: { floor: 0, realistic: 0 } };
        const measurements = {
            slayer: { ...cost, endPlace: 'falador', xpPerTick: { floor: 25, realistic: 20 }, side: { hitpoints: 1 } },
            fenkenstrain: { ...cost, ticks: { floor: 76, realistic: 101 } },
        };
        const price = (own: string[], owned: number, started = false) => {
            process.env.IRONMAN_PUBLIC_PLAN = JSON.stringify({ order: NEXT, measurements, cuts: own });
            const at = { ...view({ Hitpoints: xpForLevel(76), Magic: xpForLevel(58) }), bankObserved: true, startedQuests: new Set(started ? ['monkey madness'] : []),
                ownedCounts: new Map([[2357, 1], [1759, 1], [563, owned], [554, 3], [556, 9], [1891, 6], [329, 9]]) };
            return purchaseCost('monkey-madness', coins('monkey-madness', own), at);
        };
        try {
            // The kit is owned: the meals alone without the cut, and the quest's own reserve for them with the laws.
            expect(price(plain, 14)).toBe(7 * 212);
            for (const owned of [14, 50]) expect(price(cuts, owned)).toBe(MM_MEAL_COINS + 3 * MM_GLIDER_TOLL + laws(owned));
            expect(price(cuts, want + 3)).toBe(7 * 212);
            // A started quest can be past the shop: no farm for the laws.
            expect(price(cuts, 14, true)).toBe(coins('monkey-madness', plain));

            // A death takes the coins for Tutab's laws (run 52775059040). The next try farms them once, while his shop is ahead.
            const farm = (own: string[], laws: number, purse: number, milestones: string, row = 'monkey-madness') => {
                process.env.IRONMAN_PUBLIC_PLAN = JSON.stringify({ order: NEXT, measurements, cuts: own });
                const at = { ...view({ Thieving: xpForLevel(99) }), coins: purse, bankObserved: true, startedQuests: new Set(['monkey madness']), ownedCounts: new Map([[563, laws]]) };
                return deathLawFarm(row, `RESULT fail died during x xp= ticks=336 died=true milestones=${milestones} jumps=109:2764,2703->2764,9103,0 msgs=`, at);
            };
            const due = MM_MEAL_COINS + 3 * MM_GLIDER_TOLL + laws(3);
            expect(farm(cuts, 3, 35, 'talisman')).toContain(`thieving knights TARGET_COINS=${due - 35} `);
            // A full pack of food leaves no slot for the wool, the bananas and the laws of the quest (run 52779484030).
            expect(farm(cuts, 3, 35, 'talisman')).toEndWith(' MAX_FOOD=4');
            for (const none of [farm(cuts, 3, due, 'talisman'), farm(cuts, want + 3, 35, 'talisman'), farm(plain, 3, 35, 'talisman'),
                farm(cuts, 3, 35, 'zoo,awowogei done,120'), farm(cuts, 3, 35, 'battle'),
                // A try that starts with the sigil passes no 120. It names that itself.
                farm(cuts, 3, 35, 'past tutab'), farm(cuts, 3, 35, 'past tutab,sigil again'), farm(cuts, 3, 35, 'talisman', 'grand-tree')]) expect(none).toBeNull();
        } finally {
            if (plan === undefined) delete process.env.IRONMAN_PUBLIC_PLAN; else process.env.IRONMAN_PUBLIC_PLAN = plan;
        }
    });

    test('a row keeps the iron bars of the quests after it, wherever the order plays them', () => {
        const order = loadIronmanAccountOrder('NextSafe')!, cuts = loadIronmanAccountCuts('NextSafe');
        const kept = (row: string, done: string[] = [], of = order) => laterIronBars(row, of, cuts, new Set(done));
        // Death Plateau, Troll Romance, One Small Favour and Throne of Miscellania.
        expect(kept('arrows-own')).toBe(4);
        expect(kept('arrows-own', ['death plateau'])).toBe(3);
        expect(kept('rc-fire-yanille')).toBe(2);
        expect(kept('qp-mid-late')).toBe(1);
        expect(kept('qp-fenkenstrain')).toBe(0);
        // The Troll quests before the arrows take no bar after them.
        const moved = order.filter(id => id !== 'qp-troll-chain');
        moved.splice(moved.indexOf('arrows-own'), 0, 'qp-troll-chain');
        expect(kept('arrows-own', [], moved)).toBe(2);
    });

    test('Runecraft stands before Slayer in both next orders, because its row is the shorter one', () => {
        for (const name of ['NextSafe', 'NextQuests']) {
            const order = loadIronmanAccountOrder(name)!, at = ['rc-fire-yanille', 'slayer-99'].map(row => order.indexOf(row));
            expect([name, at[0]! >= 0 && at[0]! < at[1]!]).toEqual([name, true]);
        }
    });

    test('troll-meals makes the river step of the troll row look at the meals too', () => {
        const river = (own: string[]) => (planRowSpec('qp-troll-chain', NEXT, own) as { steps: RowStep[] }).steps.find(s => s.text.includes('river-trout.ts'))!;
        const trout = view({}, [[333, 288]]);
        expect(stepDecision(river([]), trout).run).toBe(false);
        expect(river(['troll-meals']).text).toBe('scripts/route/river-trout.ts 10 10');
        expect(stepDecision(river(['troll-meals']), trout).run).toBe(true);
        expect(loadIronmanNextCuts()).toContain('troll-meals');
    });

    test('horror-meals looks at the Hitpoints between Scorpion Catcher and Horror from the Deep', () => {
        const steps = (own: string[]) => (planRowSpec('qp-mid-late', NEXT, own) as { steps: RowStep[] }).steps.map(s => s.text);
        const late = ['horror-scorpion-late'], fed = steps([...late, 'horror-meals']), at = fed.indexOf('scripts/route/stall-cakes.ts 6 hurt');
        expect(fed.filter((_, i) => i !== at)).toEqual(steps(late));
        expect(fed[at + 1]).toContain(' sweep horror');
        // An order with Horror from the Deep in an earlier row keeps the row.
        expect(steps(['horror-meals'])).toEqual(steps([]));
        expect(loadIronmanNextCuts()).toContain('horror-meals');
    });

    test('quest-again gives a quest that can go on from its journal a second try, and then the row stops', () => {
        const sweep = (own: string[]) => (planRowSpec('waterfall', NEXT, own) as { steps: RowStep[] }).steps.find(s => s.text.includes(' sweep waterfall '))!;
        const again = sweep(['first-quests-carry', 'quest-again']);
        expect([afterFailure(again, 1), afterFailure(again, 2)]).toEqual(['again', 'stop']);
        expect(afterFailure(sweep(['first-quests-carry']), 1)).toBe('stop');
        // A walk, a purchase and a row with a partner keep one try.
        for (const row of NEXT) {
            const spec = planRowSpec(row, NEXT, ['quest-again']);
            if (!spec || !('steps' in spec)) continue;
            for (const s of spec.steps.filter(s => s.mustPass)) {
                expect(spec.needsAlt).toBeFalsy();
                // The druids of the Mort'ton supply can drop no tarromin in one try.
                expect([s.text, resumableQuestOf(s.text) !== undefined || s.text === 'scripts/route/morytania-prep.ts mortton']).toEqual([s.text, true]);
                expect([1, 2].map(n => afterFailure(s, n))).toEqual(['again', 'stop']);
            }
        }
        expect(loadIronmanNextCuts()).toContain('quest-again');
    });
    test('a death in Watch Tower plays its kit step again before the next try', () => {
        const spec = planRowSpec('watchtower', ['watchtower']), steps = spec && 'steps' in spec ? spec.steps : [];
        const quest = steps.find(s => s.text === 'scripts/aio-quester.ts itwatchtower')!;
        expect(deathSupplySteps(quest, 'RESULT fail died during east gate  xp= died=true', steps).map(s => s.text)).toContain('scripts/aio-quester.ts watchtower-prep CAP=4000');
    });
    test('quest-again also covers a quest that runs without the sweep, and changes no step text', () => {
        const order = loadIronmanNextOrder()!, cuts = loadIronmanNextCuts(), without = cuts.filter(cut => cut !== 'quest-again');
        const steps = (own: string[]) => order.flatMap(row => { const spec = planRowSpec(row, order, own); return spec && 'steps' in spec ? spec.steps : []; });
        const played = steps(cuts), step = (quest: string) => played.find(s => `${s.text} `.startsWith(`scripts/aio-quester.ts ${quest} `))!;
        for (const quest of ['mm', 'itwatchtower', 'runemysteries', 'feud', 'golem', 'roving', 'legends', 'dwarfcannon', 'sweep doric', 'sweep imp', 'cook-job hetty']) {
            expect([quest, afterFailure(step(quest), 1), afterFailure(step(quest), 2)]).toEqual([quest, 'again', 'stop']);
        }
        // The Restless Ghost runs its own script, which reads the journal and the worn amulet.
        const ghost = played.find(s => s.text.startsWith('scripts/generated/quest-priest.ts '))!;
        expect([afterFailure(ghost, 1), afterFailure(ghost, 2)]).toEqual(['again', 'stop']);
        // A quest with no resume stage and the supply steps of a quest keep one try.
        for (const quest of ['arrav', 'hero', 'watchtower-prep']) expect(afterFailure(step(quest), 1)).toBe('stop');
        expect(played.map(s => s.text)).toEqual(steps(without).map(s => s.text));
    });
    test('quest-again gives each Lundail trip three tries, and then the row goes on without it', () => {
        const rows = NEXT.filter(row => { const spec = planRowSpec(row, NEXT, ['quest-again']); return spec && 'steps' in spec && spec.steps.some(s => s.text.startsWith('scripts/route/lundail-laws.ts ')); });
        expect(rows).toContain('lundail-runes');
        expect(rows).toContain('magic-alch-lundail');
        for (const row of rows) {
            const trip = (own: string[]) => (planRowSpec(row, NEXT, own) as { steps: RowStep[] }).steps.find(s => s.text.startsWith('scripts/route/lundail-laws.ts '))!;
            expect([1, 2, 3].map(n => afterFailure(trip(['quest-again']), n))).toEqual(['again', 'again', 'on']);
            expect(afterFailure(trip([]), 1)).toBe('stop');
        }
    });
    test('favour-runecraft ends the Runecraft loop where the two lamps of One Small Favour give the rest', () => {
        const cuts = ['favour-runecraft'], spec = (row: string, own: string[]) => planRowSpec(row, NEXT, own) as { steps: RowStep[] };
        const [guild, loop, quest, rest] = spec('rc-fire-yanille', cuts).steps;
        expect(parseStep(loop!.text).args).toEqual(['99', 'CAP=80000', 'KEEP_LAWS=192', 'LAMP_XP=500000']);
        expect(quest).toMatchObject({ text: 'scripts/generated/quest-favour.ts LAMP_SKILL=runecraft', needsQuests: ['Rune Mysteries Quest', 'Druidic Ritual', 'Shilo Village'] });
        expect(rest).toEqual(spec('rc-fire-yanille', []).steps[1]!);
        // The Guild visit left 7 coins (hosted run 52670623080, seed 14), and the smithy takes 20. The farm of the row pays them.
        const ready = { ...view({ Runecraft: 0 }), completeQuests: new Set(quest!.needsQuests!.map(q => q.toLowerCase())) } as AccountView;
        expect(openStepCoins(spec('rc-fire-yanille', cuts).steps, ready)).toBe(300);
        expect(openStepCoins(spec('rc-fire-yanille', []).steps, ready)).toBe(0);
        expect(parseStep(spec('herb-34-unlock', cuts).steps[0]!.text).env).toMatchObject({ HERB_RESERVE: '249:2,251:1,255:1' });
        expect(NEXT.indexOf('herb-34-unlock')).toBeLessThan(NEXT.indexOf('rc-fire-yanille'));
        // Its quests are done before the row, so the last step runs only after a quest that gave no lamp.
        for (const r of ['rune-mysteries', 'druidic-ritual', 'shilo-village']) expect(NEXT.indexOf(r)).toBeLessThan(NEXT.indexOf('rc-fire-yanille'));
        expect(stepDecision(rest!, view({ Runecraft: XP_99 })).run).toBe(false);
        // A quest that fails twice stops the row: its points are an output of the row, so the last loop could not end it.
        expect([afterFailure(quest!, 1), afterFailure(quest!, 2), afterFailure(loop!, 1), afterFailure(null, 1)]).toEqual(['again', 'stop', 'stop', 'stop']);
        const late = spec('slayer-99', cuts).steps.find(s => s.text.includes('quest-favour.ts'))!, favourQuests = quest!.needsQuests!;
        const done = (quests: readonly string[]) => ({ ...view({ Slayer: 0 }), completeQuests: new Set(quests.map(q => q.toLowerCase())) });
        expect(stepDecision(late, done(favourQuests)).run).toBe(true);
        // With the quest done it still runs, for a lamp that the Runecraft row left.
        expect(stepDecision(late, done([...favourQuests, 'One Small Favour'])).run).toBe(true);
        // The guild visit: a stopped row with its runes makes no second one, and one past the loop buys nothing.
        const before = process.env.IRONMAN_PUBLIC_PLAN;
        try {
            process.env.IRONMAN_PUBLIC_PLAN = 'trial';
            expect(planCuts()).toContain('favour-runecraft');
            const at = (xp: number, owned: [number, number][]) => ({ ...view({ Runecraft: xp }), bankObserved: true, ownedCounts: new Map(owned) });
            const run = (v: ReturnType<typeof at>) => stepDecision(runecraftGuildStep(guild!, v), v).run;
            expect(run(at(0, []))).toBe(true);
            expect(run(at(5_750, [[1383, 1], [556, 200]]))).toBe(false);
            expect(run(at(XP_99 - 500_000, [[1383, 1]]))).toBe(false);
            expect(purchaseCost('rc-fire-yanille', 21_000, at(0, [[1383, 1], [555, 40], [556, 380], [557, 12], [561, 1], [563, 36]]))).toBe(300);
        } finally {
            if (before === undefined) delete process.env.IRONMAN_PUBLIC_PLAN; else process.env.IRONMAN_PUBLIC_PLAN = before;
        }
        const row = (own: string[]) => withQuestMoves(NEXT, loadIronmanActivities(), own).find(a => a.id === 'rc-fire-yanille')!;
        // The lamps give the last 500,000 XP, so the planner row is shorter with the quest inside, not longer.
        const ticks = (own: string[]) => XP_99 / row(own).train!.xpPerTick.realistic + (row(own).setupTicks?.realistic ?? 0);
        expect(ticks([]) - ticks(cuts)).toBeGreaterThan(16_000);
    });

    test('karamja-visit sets the bank stop of Tribal Totem, and an order without it keeps the row', () => {
        const totem = (cuts: string[]) => texts('qp-mid-late', cuts).find(t => t.includes(' sweep totem'))!;
        expect(parseStep(totem(['karamja-visit'])).env).toMatchObject({ QUEST_KARAMJA_VISIT: '1' });
        expect(totem([])).not.toContain('QUEST_KARAMJA_VISIT');
    });

    test('toad-legs-pass sets the bar tour of Scorpion Catcher in the row that plays it', () => {
        const scorpion = (row: string, cuts: string[]) => texts(row, cuts).find(t => t.includes(' sweep scorpion'));
        expect(parseStep(scorpion('qp-mid-skilling', ['toad-legs-pass'])!).env).toMatchObject({ QUEST_PASSING_STOPS: '1', QUEST_TOAD_LEGS: '1' });
        expect(parseStep(scorpion('qp-mid-late', ['horror-scorpion-late', 'toad-legs-pass'])!).env).toMatchObject({ QUEST_TOAD_LEGS: '1' });
        expect(texts('qp-mid-late', ['toad-legs-pass'])).toEqual(texts('qp-mid-late', []));
        expect(scorpion('qp-mid-skilling', [])).not.toContain('QUEST_TOAD_LEGS');
        expect(loadIronmanNextCuts()).toContain('toad-legs-pass');
    });

    test('monk-robes sets Scorpion Catcher in the row that plays it, beside the other settings of the step', () => {
        const scorpion = (row: string, cuts: string[]) => parseStep(texts(row, cuts).find(t => t.includes(' sweep scorpion'))!).env;
        expect(scorpion('qp-mid-skilling', ['toad-legs-pass', 'monk-robes'])).toMatchObject({ QUEST_PASSING_STOPS: '1', QUEST_TOAD_LEGS: '1', QUEST_MONK_ROBES: '1' });
        expect(scorpion('qp-mid-late', ['horror-scorpion-late', 'monk-robes'])).toMatchObject({ QUEST_MONK_ROBES: '1' });
        expect(scorpion('qp-mid-skilling', [])).not.toHaveProperty('QUEST_MONK_ROBES');
        expect(loadIronmanNextCuts()).toContain('monk-robes');
    });

    test('small-reserve makes the bars and tips that later rows take, and the furnace row after it stays idle', () => {
        const cuts = ['small-reserve'];
        const smith = texts('smith-superheat-shop-99', cuts).find(t => t.includes('smith-iron-furnace.ts'))!;
        expect(parseStep(smith).args.slice(0, 3)).toEqual(['99', '4', 'iron']);
        expect(parseStep(smith).env).toMatchObject({ IRON_ARROW_TARGET: '100', SUPERHEAT: '1' });
        const owned = new Map([[2351, 4], [40, 100]]);
        const furnace = (own: string[]) => (planRowSpec('smith-iron-furnace', NEXT, own) as { steps: RowStep[] }).steps[0]!;
        const at99 = { ...view({ Smithing: xpForLevel(99) }), bankObserved: true, ownedCounts: owned };
        expect(stepDecision(furnace(cuts), at99).run).toBe(false);
        expect(stepDecision(furnace([]), at99).run).toBe(true);
        // The natures of the row pay for the bars of its own smith step.
        const start = { ...view({ Smithing: 573_122 }), bankObserved: true, ownedCounts: new Map<number, number>() };
        const bars = (account: string) => asAccount(account, () => superheatNatures(start));
        expect(asAccount('HaggisNew', superheatReserve)).toEqual({ bars: 119, tips: 750 });
        expect(asAccount('HardRockCafe', superheatReserve)).toEqual({ bars: 4, tips: 100 });
        expect(bars('HaggisNew') - bars('HardRockCafe')).toBe(73);
    });

    test('sarim-shops buys the goods of the later quests on the bar tour of the same row', () => {
        const scorpion = (cuts: string[]) => texts('qp-mid-late', cuts).find(t => t.includes(' sweep scorpion'));
        expect(parseStep(scorpion(['horror-scorpion-late', 'sarim-shops'])!).env).toMatchObject({ QUEST_PASSING_STOPS: '1', QUEST_SARIM_SHOPS: '1' });
        expect(scorpion(['horror-scorpion-late'])).not.toContain('QUEST_SARIM_SHOPS');
        expect(texts('qp-mid-late', ['sarim-shops'])).toEqual(texts('qp-mid-late', []));
    });

    test('the gnome course can open The Grand Tree before the desert, carrying the scimitar to the demon', () => {
        const order = ['fletch-10-unlock', 'grand-tree', 'dig-site', 'mine-zoo-iron', 'monkey-madness', 'tourist-trap'];
        const cuts = ['two-smithing-picks'];
        const tree = (own: string[]) => withQuestMoves(order, loadIronmanActivities(), own).find(a => a.id === 'grand-tree')!;
        expect(tree([]).requires).toContain('tourist-trap');
        expect(tree(cuts).requires).toContain('tree-gnome-village');
        expect(tree(cuts).requires).not.toContain('tourist-trap');
        const steps = (row: string) => (planRowSpec(row, order, cuts) as { steps: RowStep[] }).steps.map(s => s.text);
        const trip = steps('grand-tree');
        expect(trip.findIndex(t => t.includes('shop-buy zeke'))).toBeGreaterThanOrEqual(0);
        expect(trip.at(-1)).toContain('GT_COURSE=1');
        expect(trip.at(-1)).not.toContain('QUEST_CHAIN_NEXT=mm');
        expect(steps('tourist-trap').some(t => t.includes('shop-buy zeke'))).toBe(false);
    });

    test('steel-scimitar gives the visit at Zeke a second choice, in the row that makes it', () => {
        const zeke = (row: string, own: string[]) => (planRowSpec(row, NEXT, own) as { steps: RowStep[] }).steps.filter(s => s.text.includes('shop-buy zeke'));
        expect(zeke('tourist-trap', ['steel-scimitar'])).toEqual([SECOND_MELEE_WEAPON_STEP]);
        expect(zeke('grand-tree', ['two-smithing-picks', 'steel-scimitar'])).toEqual([SECOND_MELEE_WEAPON_STEP]);
        expect(zeke('grand-tree', ['two-smithing-picks'])).toEqual([FIRE_MELEE_WEAPON_STEP]);
        expect(parseStep(SECOND_MELEE_WEAPON_STEP.text).env).toEqual({ ...parseStep(FIRE_MELEE_WEAPON_STEP.text).env, SECOND: '^Steel.scimitar$' });
        // An account that has the steel one goes on to the fights with it, before the axe and the sword of the start.
        expect(stepDecision(SECOND_MELEE_WEAPON_STEP, view({}, [[1325, 1]])).run).toBe(false);
        expect(fireMeleeWeapon([1277, 1357, 1325].map(id => ({ id, count: 1 })), () => 99)).toBe(1325);
        expect(loadIronmanNextCuts()).toContain('steel-scimitar');
    });

    test('hunt-arrows buys the arrows of a hunt that picks them up, and the row farms for no more', () => {
        const goal = (cuts: string[]) => parseStep((planRowSpec('arrows-own', NEXT, cuts) as { steps: RowStep[] }).steps[0]!.text);
        expect(goal([]).args).toEqual([String(ARROWS_OWN_GOAL)]);
        expect(goal(['hunt-arrows'])).toEqual({ ...goal([]), args: [String(HUNT_PICKUP_ARROWS)] });
        expect(HUNT_PICKUP_ARROWS).toBeGreaterThanOrEqual(IRON_ARROW_NEED);
        // Nine of ten hosted hunts end by 148 kills. Beside other players a kill took up to 4.7 arrows, and below 50 the bow rests.
        expect(HUNT_PICKUP_ARROWS - 148 * 4.7).toBeGreaterThanOrEqual(50);
        const poor = parseStatusView({ name: 'Solo', inventory: [], skills: [], bank: [{ id: 995, name: 'Coins', count: 100 }] }, 'Solo')!;
        for (const [account, arrows] of [['$next', HUNT_PICKUP_ARROWS], ['Haggisnt', ARROWS_OWN_GOAL]] as const)
            asAccount(account, () => expect([account, purchaseCost('arrows-own', 15555, poor)]).toEqual([account, loweArrowCost(arrows)]));
        expect(loadIronmanNextCuts()).toContain('hunt-arrows');
        expect(loadIronmanAccountCuts('Haggisnt')).not.toContain('hunt-arrows');
    });

    test('two-smithing-picks trains the Agility that The Grand Tree needs and runs the rest of the pick on the Wilderness course', () => {
        const cuts = ['two-smithing-picks'];
        // The Grand Tree comes first, so it buys the scimitar for its demon in place of The Tourist Trap.
        expect(NEXT.indexOf('grand-tree')).toBeLessThan(NEXT.indexOf('tourist-trap'));
        expect(texts('tourist-trap', cuts)).toEqual(texts('tourist-trap', []).filter(t => t !== FIRE_MELEE_WEAPON_STEP.text).map(t => t.replace('PICKS=agility,smithing', 'PICKS=smithing,smithing')));
        expect(parseStep(texts('tourist-trap', cuts)[0]!).env.TOURIST_TRAP_PICKS).toBe('smithing,smithing');
        expect(texts('grand-tree', cuts)).toEqual([AGILITY_25_STEP.text, FIRE_MELEE_WEAPON_STEP.text, `${texts('grand-tree', [])[0]} GT_COURSE=1`]);
        // The quest plays the laps. The step before it runs only after a stop on the course: below the level, or on a platform.
        const resumes = (xp: number, pos?: { x: number; z: number; level: number }) => stepDecision(AGILITY_25_STEP, { ...view({ Agility: xp }), pos }).run;
        const below = xpForLevel(25) - 1, platform = { x: 2484, z: 3420, level: 2 }, ground = { x: 2487, z: 3420, level: 0 };
        expect([resumes(below), resumes(below, { x: 2616, z: 3332, level: 0 }), resumes(below, platform), resumes(below, ground)]).toEqual([false, false, true, true]);
        expect([resumes(xpForLevel(25), platform), resumes(xpForLevel(25), ground)]).toEqual([true, false]);
        expect(stepDecision(AGILITY_25_STEP, null).run).toBe(false);
        // The laps count from the Agility XP of the account, and the setting and the last step stand once beside trials-late.
        for (const own of [cuts, ['trials-late', ...cuts]]) {
            const trip = texts('magic-alch-lundail', own).find(t => t.includes('lundail-laws.ts'))!;
            expect(trip.split('LAPS_TO_AGILITY=99').length).toBe(2);
            expect(texts('qp-troll-chain', own).filter(t => t === AGILITY_99_STEP.text).length).toBe(1);
        }
        const xp = (row: string, own: string[]) => withQuestMoves(BASE, loadIronmanActivities(), own).find(a => a.id === row)!.xp!;
        expect(xp('tourist-trap', cuts)).toEqual({ smithing: 232_500 });
        const agility = (own: string[]) => ['tourist-trap', 'grand-tree', 'magic-alch-lundail'].reduce((n, row) => n + (xp(row, own)?.agility ?? 0), 0);
        expect(agility(cuts)).toBe(agility([]));
        expect(qpAfter(cuts, 'qp-fenkenstrain')).toBe(147);
    });

    test('the next account comes to Hero\'s Quest with 55 quest points and to Legends\' Quest with 107', () => {
        const planned = asAccount('HardRockCafe', () => planSchedule().order);
        const before = (row: string) => planned.slice(0, planned.findIndex(s => s.id === row)).reduce((n, s) => n + s.qpGained, 0);
        expect(before('heroes-quest')).toBeGreaterThanOrEqual(55);
        expect(before('legends-quest')).toBeGreaterThanOrEqual(107);
    });

    test('all-strings spins a string for each willow longbow, so that the willow row drops none', () => {
        const flax = (cuts: string[]) => texts('flax-bowstrings', cuts)[0]!;
        expect(parseStep(flax([])).env.PRODUCT_TARGET).toBe('348');
        expect(parseStep(flax(['all-strings'])).env).toMatchObject({ PRODUCT_TARGET: String(ALL_BOW_STRINGS), SPIN_SITE: 'gnome' });
        expect(parseStep(flax([])).env).not.toHaveProperty('SPIN_SITE');
        // 28 free slots a load at the wheel.
        expect(ALL_BOW_STRINGS % 28).toBe(0);
        // The row starts at about 15,800 XP with 121 banked bows, and two strings stay in the bank.
        const logs = (strings: number) => willowLogsForBankStrings(15_800 + 121 * WILLOW_LONGBOW_CUT_XP, xpForLevel(99), strings - 2, 121);
        expect([logs(348), logs(ALL_BOW_STRINGS)]).toEqual([481, 353]);
        expect(shouldBankFletchedLongbows({ fletchBank: true, useBankStrings: true, bankRead: true, bankStrings: ALL_BOW_STRINGS - 2, bankUnstrung: 121 + 352 })).toBe(true);
    });

    test('bone-yard keeps the root hunt off the giants, also after a stop that has raised Ranged', () => {
        const prep = (cuts: string[]) => texts('qp-frem-ikov-misc', cuts).find(t => t.includes('frem-ikov-misc-prep.ts ikov'))!;
        expect(parseStep(prep([])).env).not.toHaveProperty('IKOV_BIG_BONES');
        expect(parseStep(prep(['bone-yard'])).env.IKOV_BIG_BONES).toBe('0');
        expect(readFileSync('scripts/route/frem-ikov-misc-prep.ts', 'utf8')).toContain("process.env.IKOV_BIG_BONES === '0' ? 0 :");
    });

    test('glass-relog waits logged out for the seaweed, visits no rune shop and holds no law for the Grab', () => {
        const cuts = ['glass-relog'];
        const [glass, ...more] = texts('craft-flax', cuts).map(parseStep);
        expect(more).toEqual([]);
        expect(glass!.env).toMatchObject({ ENTRANA: '1', TARGET_LEVEL: '99', SEAWEED_RELOG: '1', SEAWEED_BATCH: '18', BUCKETS: '9' });
        expect(glass!.env.TELEGRAB).toBeUndefined();
        const held = (own: string[]) => runeHolds('monkey-madness', NEXT, planHolds(own)).lawrune ?? 0;
        expect(held([]) - held(cuts)).toBe(TELEGRAB_GLASS.law);
        const bank = { ...view({ Crafting: xpForLevel(66), Magic: xpForLevel(60) }), bankObserved: true, ownedCounts: new Map<number, number>() };
        expect(asAccount('HardRockCafe', () => purchaseCost('craft-flax', 400, bank))).toBe(0);
        const row = (own: string[]) => withQuestMoves(NEXT, loadIronmanActivities(), own).find(a => a.id === 'craft-flax')!;
        expect(row(cuts)).toMatchObject({ relogs: { xpPerRelog: 18_393 }, train: { toLevel: 99, xpPerTick: { realistic: 104.91 } } });
        expect([row(cuts).coins, row(cuts).minLevel, row(cuts).tools]).toEqual([undefined, undefined, undefined]);
        expect(row([]).train!.xpPerTick.realistic).toBeLessThan(60);
    });

    test('glass-relog closes the Magic gap of the missing Grab casts after Watch Tower, from laws that no later quest needs', () => {
        const steps = (cuts: string[]) => (planRowSpec('watchtower', NEXT, cuts) as { steps: RowStep[] }).steps;
        const top = steps(['glass-relog']).at(-1)!;
        expect(top).toBe(MAGIC_99_STEP);
        expect(steps(['glass-relog']).slice(0, -1)).toEqual(steps([]));
        expect(parseStep(top.text)).toMatchObject({ args: ['magic', 'teleport', 'ardougne', '14', '200'], env: { MEMBERS: '1', TELEPORT_TO_LEVEL: '99' } });
        // 14 casts take 28 laws. The holds and the 4 laws of Biohazard stay.
        const held = runeHolds('biohazard', NEXT, planHolds(['glass-relog'])).lawrune!;
        expect(top.needsOwnedMin! - 2 * 14).toBeGreaterThanOrEqual(held);
    });

    test('the knights beside the Lundail lever pay for the rows up to Monkey Madness, so a thin law shelf costs no way back', () => {
        const kit = (order: readonly string[] = NEXT) => (planRowSpec('imp-catcher', order, loadIronmanAccountCuts('NextSafe')) as { steps: RowStep[] }).steps[0]!;
        const farm = (coins: number, laws: number) => asAccount('NextSafe', () => {
            const purse = { ...view({ Thieving: XP_99 }), coins, bankObserved: true, ownedCounts: new Map([[563, laws]]) };
            return coinFarmStep(stepOwnCoins(kit(), purse), purse);
        });
        expect(kit().text).toContain(' FISH_KIT_ONLY=');
        // The river kit takes 4,763 coins, and Monkey Madness then makes no farm from 8,778. A shelf of 85 laws left 5,878.
        expect(farm(4_763 + 8_778, 38)).toBeNull();
        expect(farm(4_763 + 8_778 - 40, 38)).not.toBeNull();
        expect(farm(5_878, 38)).toMatchObject({ text: expect.stringContaining('thieving knights TARGET_COINS=') });
        const short = (laws: number) => (farm(5_878, laws) as { short: number }).short;
        expect(short(38)).toBeGreaterThanOrEqual(4_763 + 8_778 - 5_878);
        // The laws that the trip left out cost coins at Tutab.
        expect(short(22) - short(38)).toBe(tutabLawPlan({ want: 106, owned: 6, casts: 3, coins: Infinity, meals: 0 }).coins - tutabLawPlan({ want: 106, owned: 22, casts: 3, coins: Infinity, meals: 0 }).coins);
        // A restart after the kit was bought stands at Port Sarim, far from the knights: the later row farms what it lacks.
        const bought = { ...view({ Thieving: XP_99 }), coins: 5_878, bankObserved: true, ownedCounts: new Map([[563, 38], [314, 596]]) };
        expect(asAccount('NextSafe', () => stepOwnCoins(kit(), bought))).toBe(0);
        // Knights want Thieving 99, and the way to them is short only from the lever.
        const without = (row: string) => NEXT.filter(r => r !== row);
        expect(kit(without('thieve-knights')).coinsAhead).toBeUndefined();
        expect(kit(without('lundail-runes')).coinsAhead).toBeUndefined();
    });
    test('with tutab-laws the laws of the rows after Monkey Madness are held from Tutab on, and a small Lundail trip leaves its teleports to the rows before', () => {
        const cuts = loadIronmanAccountCuts('NextSafe'), held = (row: string, own = cuts) => runeHolds(row, NEXT, planHolds(own)).lawrune ?? 0;
        expect(cuts).toContain('tutab-laws');
        for (const row of ['imp-catcher', 'fish-3t-shilo', 'grand-tree']) expect({ row, laws: held(row) }).toEqual({ row, laws: 3 });
        // Heroes' Quest casts 6, and the Superheat rows 2.
        for (const row of ['wc-3t-draynor', 'dig-site', 'fletch-40-unlock']) expect({ row, laws: held(row) }).toEqual({ row, laws: 8 });
        // Without Tutab the Lundail trip pays for them, as before.
        expect(held('grand-tree', cuts.filter(c => c !== 'tutab-laws'))).toBe(8);
        // Each moved hold still ends after Monkey Madness, so no order drops it.
        for (const h of planHolds(cuts).filter(h => h.from.includes('monkey-madness'))) expect(NEXT.indexOf(h.until)).toBeGreaterThan(NEXT.indexOf('monkey-madness'));
        // 16 casts before Monkey Madness, 3 in its pack, and 2 for each of two entries after a death.
        expect(TUTAB_CUT_LAW_FLOOR).toBe(16 + 3 + 2 + 2);
    });
    test('gnome-mine moves the nails and the axe to the mine under the Grand Tree, for NextSafe and its copies HaggisLuck, SmithOnly, PrayOnly, CookOnly, FishOnly and MagicOnly', () => {
        const cuts = ['early-lundail', 'gnome-mine'], sweep = texts('grand-tree', cuts).find(t => t.includes(' sweep grandtree '))!;
        expect(texts('knights-sword', cuts).some(t => t.includes('steel-nails.ts'))).toBe(false);
        // The bank stop keeps the kit of Druidic Ritual and Witch's House.
        expect(texts('knights-sword', cuts).at(-1)).toBe(`scripts/route/gnome-mine.ts kit -- NAILS=12 BRONZE_WIRE=4 ${/PACK_KEEP=\S+/.exec(texts('knights-sword', ['early-lundail']).at(-1)!)![0]}`);
        expect(parseStep(sweep).env.QUEST_SWEEP_NEXT_KIT).toContain('561:7,554:28');
        expect(texts('grand-tree', cuts).at(-1)).toContain('gnome-mine.ts mine');
        // The mine leaves bars and no axe: a count of axes here would play the step, and its tick limit, a second time.
        expect((planRowSpec('grand-tree', NEXT, cuts) as { steps: RowStep[] }).steps.at(-1)!.skipIfOwnedMin).toBeUndefined();
        expect(texts('wc-3t-draynor', cuts)[0]).toContain('gnome-mine.ts smith');
        expect(texts('wc-3t-draynor', cuts).slice(1)).toEqual(texts('wc-3t-draynor', ['early-lundail']));
        expect(() => texts('knights-sword', ['gnome-mine'])).toThrow('needs the kit of early-lundail');
        expect(Object.entries(seeds.cuts).filter(([, own]) => (own as string[]).includes('gnome-mine')).map(([name]) => name)).toEqual(['NextSafe', 'HaggisLuck', 'SmithOnly', 'SmithLamps', 'SlayOnly', 'RuneOnly', 'PrayOnly', 'CookOnly', 'MagicOnly', 'FishOnly', 'MineOnly', 'AttackOnly', 'SneakOnly', 'DefenceOnly', 'StrengthOnly', 'WoodOnly', 'RangeOnly', 'HerbOnly', 'FletchOnly', 'CraftOnly', 'FireOnly', 'AgilityOnly']);
    });
    test('wood-board plays the first row from level 1 with no kit, coins or quest', () => {
        const cuts = loadIronmanAccountCuts('HaggisFeWood');
        expect(loadIronmanAccountOrder('HaggisFeWood')![0]).toBe('wc-3t-draynor');
        expect(texts('wc-3t-draynor', cuts)).toEqual(['scripts/iron-woodcutting-solo.ts -- CAP=5600']);
        // The live runner plans the whole order before the first row, so the rows after it must hold too.
        const plan = simulateIronmanSchedule(loadIronmanAccountOrder('HaggisFeWood')!, loadIronmanActivities(), { takenAt: 'none', boards: new Map() }, 'realistic', undefined, cuts);
        expect(plan.unfinishedBoards).toBe(0);
        expect(Object.entries(seeds.cuts).filter(([, own]) => (own as string[]).includes('wood-board')).map(([name]) => name)).toEqual(['WoodOnly']);
    });
    test('fletch-board plays one script to Fletching 99 in the start stage and in its row, for FletchOnly alone', () => {
        const row = loadIronmanAccountOrder('HaggisIronFl')![0]!, cuts = loadIronmanAccountCuts('HaggisIronFl');
        expect(row).toBe('fletch-10-unlock');
        for (const id of ['start', row]) expect(texts(id, cuts)).toEqual(['scripts/iron-woodcutting-solo.ts -- BOARD=fletching CAP=12000']);
        expect(Object.entries(seeds.cuts).filter(([, own]) => (own as string[]).includes('fletch-board')).map(([name]) => name)).toEqual(['FletchOnly']);
        expect(loadIronmanAccountOrder('HaggisFletch')).toEqual(loadIronmanAccountOrder('HaggisIronFl'));
        expect(simulateIronmanSchedule(loadIronmanAccountOrder('HaggisIronFl')!, loadIronmanActivities(), { takenAt: 'none', boards: new Map() }, 'realistic', undefined, cuts).unfinishedBoards).toBe(0);
    });
    test('craft-board plays one script to Crafting 99 in the start stage and in its row, and no other order buys gems of a helper', () => {
        const row = loadIronmanAccountOrder('HaggisIronCr')![0]!, cuts = loadIronmanAccountCuts('HaggisIronCr');
        expect(row).toBe('craft-flax');
        for (const id of ['start', row]) expect(texts(id, cuts)).toEqual(['scripts/iron-crafting-gems.ts -- CAP=1600 TRACE=1600']);
        expect(Object.entries(seeds.cuts).filter(([, own]) => (own as string[]).includes('craft-board')).map(([name]) => name)).toEqual(['CraftOnly']);
        // The cut itself is the only way to the script: the plain rows and the cuts of each other order never name it.
        for (const [name, own] of Object.entries(seeds.cuts)) if (name !== 'CraftOnly') for (const id of ['start', row]) expect(texts(id, own as string[]).join()).not.toContain('iron-crafting-gems');
        expect(simulateIronmanSchedule(loadIronmanAccountOrder('HaggisIronCr')!, loadIronmanActivities(), { takenAt: 'none', boards: new Map() }, 'realistic', undefined, cuts).unfinishedBoards).toBe(0);
    });
    test('fire-board plays one script to Firemaking 99 in the start stage and in its row, for FireOnly alone', () => {
        const row = loadIronmanAccountOrder('HaggisIronFm')![0]!, cuts = loadIronmanAccountCuts('HaggisIronFm');
        expect(row).toBe('fm-30-unlock');
        for (const id of ['start', row]) expect(texts(id, cuts)).toEqual(['scripts/iron-firemaking-solo.ts -- CAP=6200']);
        expect(Object.entries(seeds.cuts).filter(([, own]) => (own as string[]).includes('fire-board')).map(([name]) => name)).toEqual(['FireOnly']);
        // The live runner plans the whole order before the first row, so the rows after it must hold too.
        expect(simulateIronmanSchedule(loadIronmanAccountOrder('HaggisIronFm')!, loadIronmanActivities(), { takenAt: 'none', boards: new Map() }, 'realistic', undefined, cuts).unfinishedBoards).toBe(0);
    });
    test('agility-board plays one script to Agility 99 in the start stage, for AgilityOnly alone', () => {
        const order = loadIronmanAccountOrder('HaggisIronAg')!, cuts = loadIronmanAccountCuts('HaggisIronAg');
        expect(texts('start', cuts)).toEqual(['scripts/agility-specialist.ts -- AGI_ROUTE=solo AGI_PIPE_ALIGN=1 CAP=7400']);
        expect(Object.entries(seeds.cuts).filter(([, own]) => (own as string[]).includes('agility-board')).map(([name]) => name)).toEqual(['AgilityOnly']);
        // The live runner plans the whole order before the start stage, so the rows after it must hold too.
        expect(simulateIronmanSchedule(order, loadIronmanActivities(), { takenAt: 'none', boards: new Map() }, 'realistic', undefined, cuts).unfinishedBoards).toBe(0);
    });
    test('slay-board steals the food of Lost City, and leaves out the river trip and the nail kit', () => {
        const cuts = loadIronmanAccountCuts('SlayOnly'), steps = texts('slayer-99', cuts), at = (part: string) => steps.findIndex(t => t.includes(part));
        expect(texts('slayer-99', cuts.filter(cut => cut !== 'slay-board')).some(t => t.includes('morytania-prep.ts meals'))).toBe(true);
        expect(at('morytania-prep.ts meals')).toBe(-1);
        expect([at('stall-cakes.ts 20'), at('sweep zanaris')]).toEqual([0, 1]);
        // The lamps come at Slayer 30 and in front of the long training.
        expect(at('slayer-training.ts 30')).toBeLessThan(at('LAMP_SKILL=slayer'));
        expect(at('LAMP_SKILL=slayer')).toBeLessThan(at('slayer-training.ts 99'));
        expect(['knights-sword', 'grand-tree'].flatMap(row => texts(row, cuts)).filter(t => t.includes('gnome-mine.ts'))).toEqual([]);
        expect(Object.entries(seeds.cuts).filter(([, own]) => (own as string[]).includes('slay-board')).map(([name]) => name)).toEqual(['SlayOnly']);
    });
    test('herb-board plays two quests, then the wall to 99, and ends there', () => {
        const rows = loadIronmanAccountOrder('HerbOnly')!.slice(0, 2), cuts = loadIronmanAccountCuts('HerbOnly');
        expect(rows).toEqual(['druidic-ritual', 'herb-druids']);
        const steps = rows.flatMap(row => texts(row, cuts));
        expect(['herb-board.ts meats', 'quest-druid.ts', 'herb-board.ts coast', 'quest-junglepotion.ts', 'herb-purse.ts 99'].map(part => steps.findIndex(t => t.includes(part)))).toEqual([0, 1, 2, 3, 4]);
        // The quest stops where the wall opens: one way past the jogres, not three.
        expect(steps[3]).toContain('JP_STOP=purse');
        expect(parseStep(steps.at(-1)!).env.EXIT ?? steps.at(-1)).toContain('stay');
        expect(Object.entries(seeds.cuts).filter(([, own]) => (own as string[]).includes('herb-board')).map(([name]) => name)).toEqual(['HerbOnly']);
    });
    test('rune-board fishes for its fights, and repeats the guard fight with fish until it owns the talisman', () => {
        const cuts = loadIronmanAccountCuts('RuneOnly'), steps = (planRowSpec('body-talisman', loadIronmanAccountOrder('RuneOnly')!, cuts) as { steps: RowStep[] }).steps;
        const fights = steps.filter(s => s.text.includes('ardougne_guard'));
        const talisman = fights.filter(s => s.text.includes('UNTIL_ITEM=body talisman'));
        expect(talisman.every(s => s.skipIfOwnedIds?.includes(1446))).toBe(true);
        expect(talisman.map(s => s.tries)).toEqual([...Array(9).fill(1), undefined]);
        // The entry check counts fish alone as cover, so the river comes first and each fight takes 12.
        expect(steps.findIndex(s => s.text.includes('river-trout.ts'))).toBeLessThan(steps.indexOf(fights[0]!));
        expect(fights.every(s => s.text.includes('COMBAT_FOOD=12 COMBAT_STYLE=defence'))).toBe(true);
        // Then short fights to Hitpoints 60, before Shilo Village.
        const train = fights.filter(s => !talisman.includes(s));
        expect(train.length).toBeGreaterThan(0);
        expect(train.every(s => s.skipAtLevel?.skill === 'Hitpoints' && s.tries === 1)).toBe(true);
        // The row plays a text once after it passed: equal texts gave one fight of five on seed 9 of hosted run 52929663863.
        expect(new Set(train.map(s => s.text)).size).toBe(train.length);
        const between = steps.filter(s => /eat-to-full|morytania-prep/.test(s.text)).map(s => s.text);
        expect(new Set(between).size).toBe(between.length);
        const order = loadIronmanAccountOrder('RuneOnly')!;
        expect(order.indexOf('rune-pickaxe')).toBeLessThan(order.indexOf('body-talisman'));
        expect(order.indexOf('body-talisman')).toBeLessThan(order.indexOf('shilo-village'));
        // Player killers stand on the way to Lundail, so the account ends before that row.
        expect(order.indexOf('lundail-runes')).toBeGreaterThan(order.indexOf('rc-fire-yanille'));
        expect(texts('rc-fire-yanille', cuts).some(t => t.includes('magic teleport'))).toBe(false);
        expect(texts('shilo-village', cuts).some(t => t.includes('agility order gnome 60'))).toBe(true);
        const shilo = texts('shilo-village', cuts);
        // It eats from the bank before the course. The baker's stall belongs to other accounts at that time.
        const first = (part: string) => shilo.findIndex(t => t.includes(part));
        expect(first('eat-to-full.ts AT=58 BANK=1')).toBeLessThan(first('agility order gnome 60'));
        expect(first('morytania-prep.ts meals')).toBeLessThan(first('sweep zombiequeen'));
        expect(['body-talisman', 'shilo-village', 'rc-fire-yanille'].flatMap(row => texts(row, cuts)).some(t => t.includes('stall-cakes.ts'))).toBe(false);
        const loop = texts('rc-fire-yanille', cuts);
        expect(loop.filter(t => t.includes('rc-body-loop.ts')).every(t => t.includes('BODY_BATCH=1'))).toBe(true);
        expect(loop.some(t => /sweep (death|troll)/.test(t))).toBe(false);
        expect(loop.some(t => t.includes('LAMP_SKILL=runecraft'))).toBe(true);
        expect(Object.entries(seeds.cuts).filter(([, own]) => (own as string[]).includes('rune-board')).map(([name]) => name)).toEqual(['RuneOnly']);
    });
    test('smith-lamps puts both lamps in front of the furnace, and the order of the live account keeps the furnace alone', () => {
        const lamps = texts('smith-iron-furnace', loadIronmanAccountCuts('SmithLamps'));
        expect(lamps.findIndex(t => t.includes('LAMP_SKILL=smithing'))).toBeGreaterThan(0);
        expect(texts('smith-iron-furnace', loadIronmanAccountCuts('SmithOnly')).some(t => t.includes('LAMP_SKILL'))).toBe(false);
        expect(loadIronmanAccountOrder('SmithLamps')).toEqual(loadIronmanAccountOrder('SmithOnly')!);
        expect(Object.entries(seeds.cuts).filter(([, own]) => (own as string[]).includes('smith-lamps')).map(([name]) => name)).toEqual(['SmithLamps']);
    });
    test('ranged-board plays Hazeel Cult for the coins of its arrows and goes to the rock crabs with them, for RangeOnly', () => {
        const cuts = loadIronmanAccountCuts('RangeOnly'), row = loadIronmanAccountOrder('RangeOnly')![0]!, steps = texts(row, cuts);
        expect(row).toBe('ranged-dragons');
        expect(orderRefusal('RangeOnly', false)).toBeNull();
        expect(steps.map(step => step.match(/hazeelcult|sell-goods|stall-cakes|walk-to|SHELF_ITEM=\d+|iron-ranged-crabs/)?.[0])).toEqual(['sell-goods', 'hazeelcult', 'stall-cakes', 'walk-to', 'SHELF_ITEM=882', 'iron-ranged-crabs', 'walk-to', 'SHELF_ITEM=884', 'SHELF_ITEM=882', 'iron-ranged-crabs']);
        expect(Object.entries(seeds.cuts).filter(([, own]) => (own as string[]).includes('ranged-board')).map(([name]) => name)).toEqual(['RangeOnly']);
    });

    test('attack-board plays four quests, and Fight Arena fights until its reward makes level 99', () => {
        const rows = loadIronmanAccountOrder('AttackOnly')!.slice(0, 4), cuts = loadIronmanAccountCuts('AttackOnly'), steps = rows.flatMap(row => texts(row, cuts));
        expect(rows).toEqual(['restless-ghost', 'waterfall', 'tree-gnome-village', 'fight-arena']);
        expect(planOrderFor('AttackOnly').slice(0, 4)).toEqual(rows);
        expect(orderRefusal('AttackOnly', false)).toBeNull();
        // The imps of the next row give the XP that a short arena fight leaves open.
        expect(texts(planOrderFor('AttackOnly')[4]!, cuts)[0]).toContain('STRICT_IMP_ATTACK=99');
        expect(steps.filter(t => !t.includes('aio-quester.ts')).map(t => t.split(' ').slice(0, 2).join(' ').split('/').at(-1))).toEqual(['quest-priest.ts GHOST_ROUTE_LOGS=1', 'fm-unlock.ts 1', 'aio-logistics.ts walk-to']);
        // Six logs for Tree Gnome Village and no fire.
        expect(parseStep(steps[1]!).env.FM_UNLOCK_SPARE_LOGS).toBe('6');
        // The walk to Almera pays no boat, so no step before the quest asks for coins.
        expect((planRowSpec('waterfall', rows, cuts) as { steps: RowStep[] }).steps.map(s => s.fundsRest)).toEqual([true, true, undefined]);
        expect(parseStep(steps.at(-1)!).env.ARENA_ATTACK_XP).toBe('694083');
        expect(texts('fight-arena', loadIronmanAccountCuts('PrayOnly')).some(t => t.includes('ARENA_ATTACK_XP'))).toBe(false);
        expect(Object.entries(seeds.cuts).filter(([, own]) => (own as string[]).includes('attack-board')).map(([name]) => name)).toEqual(['AttackOnly']);
    });
    test('prayer-board plays four quests that pay for their own kit, then the bone yard to 99, for PrayOnly alone', () => {
        const rows = loadIronmanAccountOrder('PrayOnly')!.slice(0, 5), cuts = loadIronmanAccountCuts('PrayOnly'), steps = rows.flatMap(row => texts(row, cuts));
        expect(rows).toEqual(['restless-ghost', 'waterfall', 'merlins-crystal', 'holy-grail', 'pray-finish']);
        expect(steps.map(t => t.split(' ')[0]!.split('/').at(-1))).toEqual(['aio-skiller.ts', 'quest-priest.ts', 'sell-goods.ts', 'aio-quester.ts', 'sell-goods.ts', 'stall-cakes.ts', 'aio-quester.ts', 'aio-quester.ts', 'stall-cakes.ts', 'bone-yard.ts']);
        // The first theft leaves a spare in the bank for a death, and the later one runs only without it.
        const cakes = [5, 8].map(i => Number(/stall-cakes\.ts (\d+)/.exec(steps[i]!)![1])), pack = Number(parseStep(steps.at(-1)!).env.FOOD_PACK);
        const again = (planRowSpec('pray-finish', rows, cuts) as { steps: RowStep[] }).steps[0]!;
        expect([cakes[1], cakes[0]! - pack >= again.skipIfOwnedMin!, parseStep(steps.at(-1)!).env.YARD_ONLY]).toEqual([pack, true, '1']);
        expect(Object.entries(seeds.cuts).filter(([, own]) => (own as string[]).includes('prayer-board')).map(([name]) => name)).toEqual(['PrayOnly']);
    });
    test('cooking-board plays one script to Cooking 99, for CookOnly alone', () => {
        const row = loadIronmanAccountOrder('CookOnly')![0]!, steps = texts(row, loadIronmanAccountCuts('CookOnly'));
        expect(row).toBe('cook-catherby');
        expect(steps.map(t => t.split(' ')[0])).toEqual(['scripts/ironman-cooking-specialist.ts']);
        expect(Object.entries(seeds.cuts).filter(([, own]) => (own as string[]).includes('cooking-board')).map(([name]) => name)).toEqual(['CookOnly']);
    });
    test('magic-board earns the coins of the runes and casts to Magic 99, for MagicOnly alone', () => {
        const row = loadIronmanAccountOrder('MagicOnly')![0]!, steps = texts(row, loadIronmanAccountCuts('MagicOnly'));
        expect(row).toBe('magic-curse-99');
        expect(steps.map(t => t.split(' ').slice(0, 3).join(' '))).toEqual(['scripts/aio-skiller.ts thieving bootstrap55', 'scripts/aio-skiller.ts thieving knights', 'scripts/iron-magic-specialist.ts CAP=14795 DONE_TICKS=4700']);
        expect(Object.entries(seeds.cuts).filter(([, own]) => (own as string[]).includes('magic-board')).map(([name]) => name)).toEqual(['MagicOnly']);
    });
    test('fishing-board plays one script to Fishing 99, for FishOnly alone', () => {
        const row = loadIronmanAccountOrder('FishOnly')![0]!, steps = texts(row, loadIronmanAccountCuts('FishOnly'));
        expect(row).toBe('fish-3t-shilo');
        expect(steps).toEqual(['scripts/iron-fishing-specialist.ts CAP=4067']);
        expect(Object.entries(seeds.cuts).filter(([, own]) => (own as string[]).includes('fishing-board')).map(([name]) => name)).toEqual(['FishOnly']);
    });
    test('thieving-board plays one script to Thieving 99, for SneakOnly alone', () => {
        const row = loadIronmanAccountOrder('SneakOnly')![0]!, steps = texts(row, loadIronmanAccountCuts('SneakOnly'));
        expect(row).toBe('thieve-knights');
        expect(steps.map(t => t.split(' ')[0])).toEqual(['scripts/iron-thief.ts']);
        expect(Object.entries(seeds.cuts).filter(([, own]) => (own as string[]).includes('thieving-board')).map(([name]) => name)).toEqual(['SneakOnly']);
    });
    test.each([
        ['defence-board', 'DefenceOnly', ['SKILL=defence', 'CAP=10000'], []],
        ['strength-board', 'StrengthOnly', ['SKILL=strength', 'DEFENCE=25', 'CAP=7000'], ['MEALS=21']],
    ] as const)('%s buys the scimitar, plays two quests that pay for their own kit, then the rock crabs to 99, for %s alone', (cut, order, crabs, food) => {
        const rows = loadIronmanAccountOrder(order)!.slice(0, 2), cuts = loadIronmanAccountCuts(order), steps = rows.flatMap(row => texts(row, cuts));
        expect(rows).toEqual(['restless-ghost', 'waterfall']);
        expect(steps.map(t => t.split(' ')[0]!.split('/').at(-1))).toEqual(['quest-priest.ts', 'iron-thief.ts', 'sell-goods.ts', 'aio-quester.ts', 'iron-crabs.ts']);
        // The scripts read their words, not the environment: without the -- the step loses its options (hosted run 52925523528).
        expect([steps[1]!, steps.at(-1)!].map(t => parseStep(t).args)).toEqual([['BUY=scimitar', 'CAP=2500', ...food], [...crabs]]);
        expect([parseStep(steps[2]!).args.at(-1), parseStep(steps[3]!).env.WALK_TALK_PLANS]).toEqual(food.length ? ['quick', '1'] : ['rope', undefined]);
        expect(Object.entries(seeds.cuts).filter(([, own]) => (own as string[]).includes(cut)).map(([name]) => name)).toEqual([order]);
    });
    test('of all orders only StrengthOnly asks for the quiet way through the Waterfall hall, in the step that the live row plays', async () => {
        const asking = new Map<string, string[]>();
        for (const [name, cuts] of Object.entries(seeds.cuts) as [string, string[]][])
            for (const row of loadIronmanAccountOrder(name) ?? []) for (const text of texts(row, cuts)) if (/WATERFALL_QUIET/.test(text)) asking.set(name, [...asking.get(name) ?? [], text]);
        expect([...asking.keys()]).toEqual(['StrengthOnly']);
        expect(Object.values(PLAN_ROWS).some(spec => JSON.stringify(spec).includes('WATERFALL_QUIET'))).toBe(false);
        const { resolveInProcessStep } = await import('./plan-row-live');
        expect((await resolveInProcessStep(asking.get('StrengthOnly')![0]!)).env.WATERFALL_QUIET).toBe('1');
    });
    test('mining-board plays one script to Mining 99 in the start stage and in its row, for MineOnly alone', () => {
        const row = loadIronmanAccountOrder('HaggisFeMine')![0]!, cuts = loadIronmanAccountCuts('HaggisFeMine');
        expect(row).toBe('mine-zoo-iron');
        for (const id of ['start', row]) expect(texts(id, cuts)).toEqual(['scripts/iron-mining-solo.ts -- CAP=4095']);
        expect(Object.entries(seeds.cuts).filter(([, own]) => (own as string[]).includes('mining-board')).map(([name]) => name)).toEqual(['MineOnly']);
        // The live runner plans the whole order before the first row, so the rows after it must hold too.
        expect(simulateIronmanSchedule(loadIronmanAccountOrder('HaggisFeMine')!, loadIronmanActivities(), { takenAt: 'none', boards: new Map() }, 'realistic', undefined, cuts).unfinishedBoards).toBe(0);
    });
    test('early-lundail buys the runes of the Smithing rows at Magic 1, and each setting reaches its script', () => {
        const cuts = ['early-lundail'], step = (row: string, script: string, own: string[] = cuts) => parseStep(texts(row, own).find(t => t.includes(script))!);
        expect(texts('lundail-runes', cuts)).toEqual(['scripts/route/lundail-laws.ts 94 RUNES_HELD=554:129,555:30,556:219,557:13,561:21,564:4']);
        const trip = (planRowSpec('lundail-runes', NEXT, cuts) as { steps: RowStep[] }).steps[0]!;
        expect([trip.needsLevel, trip.skipIfOwnedMin]).toEqual([undefined, 94]);
        // Lundail stocks 200 of each rune, and the tutorial leaves 19 airs.
        for (const [id, n] of Object.entries(lundailRowBuy(cuts).held)) expect(n).toBeLessThanOrEqual(LUNDAIL_SHELF[Number(id)]!.base + (id === '556' ? 19 : 0));
        // smith-unlock.ts reads its environment, and steel-nails.ts reads the words behind the --.
        expect(step('smith-15-unlock', 'smith-unlock.ts').env).toMatchObject({ UNLOCK_TELEPORT: '1', UNLOCK_SUPERHEAT: '1', UNLOCK_BUCKET: '1', PACK_KEEP: '563:6,556:18,554:2,555:5' });
        expect(step('sea-slug', 'sweep seaslug').env.QUEST_PASSING_STOPS).toBe('1');
        expect(step('fight-arena', 'sweep arena').env.QUEST_PASSING_STOPS).toBeUndefined();
        expect(step('knights-sword', 'sweep squire').env.QUEST_PASSING_STOPS).toBe('1');
        for (const row of ['knights-sword', 'dragon-slayer']) {
            const nails = step(row, 'steel-nails.ts');
            expect(nails.args).toEqual(expect.arrayContaining(['QUEST=dragon', 'GUILD_COAL=1', 'STEEL_SUPERHEAT=1']));
            expect(nails.args.some(a => a.startsWith('PACK_KEEP='))).toBe(row === 'knights-sword');
            if (row === 'knights-sword') expect(nails.args.find(a => a.startsWith('PACK_KEEP='))).toContain('329|333|1891|1893:4');
            expect(nails.args.includes('BRONZE_WIRE=4')).toBe(row === 'knights-sword');
        }
        // The order: the trip before the Magic of Imp Catcher, and the ritual behind the meats.
        const at = (row: string) => NEXT.indexOf(row);
        expect(NEXT.slice(at('sea-slug'), at('sea-slug') + 7)).toEqual(['sea-slug', 'lundail-runes', 'imp-catcher', 'fish-3t-shilo', 'smith-15-unlock', 'knights-sword', 'druidic-ritual']);
        const row = (own: string[]) => withQuestMoves(NEXT, loadIronmanActivities(), own).find(a => a.id === 'lundail-runes')!;
        expect([row([]).minLevel?.magic, row(cuts).minLevel?.magic]).toEqual([25, undefined]);
        // The price of the row is that of its own buy.
        const price = asAccount('HardRockCafe', () => purchaseCost('lundail-runes', 0, view({ Magic: 0 })));
        const shelf = Object.entries(lundailRowBuy(cuts).held).reduce((n, [id, want]) => n + lundailShelfCost(Number(id), want), lundailShelfCost(563, 94));
        expect(price).toBe(shelf);
        expect(asAccount('HaggisNew', () => purchaseCost('lundail-runes', 0, view({ Magic: 0 })))).toBeLessThan(price);
    });

    test('first-quests-carry takes the kit of the later rows on the way, and walks to Almera only with the earth runes', () => {
        const cuts = ['first-quests-carry'], env = (row: string, script: string) => parseStep(texts(row, cuts).find(t => t.includes(script))!).env;
        expect(env('restless-ghost', 'quest-priest.ts')).toMatchObject({ GHOST_ROUTE_KNIFE: '1', GHOST_ROUTE_GLOVES: '1', GHOST_ROUTE_LOGS: '1' });
        expect(env('fm-30-unlock', 'fm-unlock.ts')).toMatchObject({ FM_UNLOCK_SPARE_LOGS: '6', FM_UNLOCK_WATERFALL: '1' });
        expect(env('knight-coins', 'strict-imp-beads.ts').STRICT_IMP_AEMAD).toBe('1');
        expect(texts('wc-3t-draynor', cuts).at(-1)).toBe('scripts/route/fletch-unlock.ts 10');
        const steps = (planRowSpec('waterfall', NEXT, cuts) as { steps: RowStep[] }).steps;
        expect(steps.map(s => s.text)).toEqual([ALMERA_WALK_STEP.text, texts('waterfall', []).at(-1)!.replace(` ${WITCH_GLOVES_CARRY}`, '')]);
        const holding = (runes: number, prayer = 47, more: [number, number][] = []) => view({ Prayer: xpForLevel(prayer) }, [[557, runes], ...more]);
        expect(stepDecision(ALMERA_WALK_STEP, holding(6)).run).toBe(true);
        expect(stepDecision(ALMERA_WALK_STEP, holding(4)).run).toBe(false);
        expect(stepDecision(ALMERA_WALK_STEP, holding(6, 42)).run).toBe(false);
        expect(stepDecision(ALMERA_WALK_STEP, holding(6, 47, [[292, 1]])).run).toBe(false);
    });

    test('forging-laws keeps two laws from the Lundail row to the Superheat row', () => {
        const more = (row: string) => (runeHolds(row, NEXT, planHolds(['forging-laws'])).lawrune ?? 0) - (runeHolds(row, NEXT).lawrune ?? 0);
        const from = NEXT.indexOf('lundail-runes'), until = NEXT.indexOf('smith-superheat-shop-99');
        for (const [at, row] of NEXT.entries()) expect([row, more(row)]).toEqual([row, at > from && at < until ? 2 : 0]);
        // A short bank keeps them: the Grabs of the glass row give way.
        expect(shortBankHolds(runeHolds('qp-mid-skilling', NEXT, planHolds(['forging-laws'])), 'qp-mid-skilling', NEXT, 20).lawrune)
            .toBe(shortBankHolds(runeHolds('qp-mid-skilling', NEXT), 'qp-mid-skilling', NEXT, 20).lawrune! + 2);
        expect(asAccount('HaggisNew', () => planHolds())).toEqual([...RUNE_HOLDS]);
        // `forging-laws` and `cook-late` add two holds, and `glass-relog` takes the hold of the Telekinetic Grab away.
        expect(asAccount('HardRockCafe', () => planHolds()).length).toBe(RUNE_HOLDS.length + 1);
    });

    test('no-steel-kit leaves the steel of two quests to the steps before them, after Herblore 99', () => {
        const smith = (cuts: string[]) => parseStep(texts('smith-superheat-shop-99', cuts).find(t => t.includes('smith-iron-furnace.ts'))!);
        expect(smith(['small-reserve']).env.STEEL_KIT).toBe('38,1');
        expect(smith(['small-reserve', 'no-steel-kit']).env).not.toHaveProperty('STEEL_KIT');
        expect(smith(['no-steel-kit']).args).toEqual(smith([]).args);
        const cuts = loadIronmanAccountCuts('HardRockCafe');
        // With an early Horror from the Deep the nails would be made with nine boards open.
        expect(cuts).toEqual(expect.arrayContaining(['no-steel-kit', 'horror-scorpion-late']));
        for (const [row, step] of [['qp-mid-late', 'steel-nails.ts 38 '], ['qp-fenkenstrain', 'morytania-prep.ts fenk']] as const) {
            expect(NEXT.indexOf(row)).toBeGreaterThan(NEXT.indexOf('herb-druids'));
            expect(texts(row, cuts).some(t => t.includes(step))).toBe(true);
        }
    });

    test('river-fish plays the fish row at the Lumbridge river, and the way to Imp Catcher buys its rod and feathers', () => {
        const cuts = ['river-fish'], env = (own: string[]) => parseStep(texts('fish-3t-shilo', own)[0]!).env;
        expect(env(cuts)).toMatchObject({ FISH_BANK: 'lumbridge', FISH_COOK_99: '1', FISH_UNTIL_LEVEL: '99' });
        expect(env(cuts).FISH_FOOD_LOADS).toBe('1');
        expect(env([...cuts, 'river-reserve']).FISH_FOOD_LOADS).toBe('3');
        expect(env([]).FISH_BANK).not.toBe('lumbridge');
        expect(texts('imp-catcher', cuts)).toEqual([RIVER_KIT_STEP.text, ...texts('imp-catcher', [])]);
        const row = (own: string[]) => withQuestMoves(BASE, loadIronmanActivities(), own).find(a => a.id === 'fish-3t-shilo')!;
        expect(row(cuts)).toMatchObject({ requires: ['sea-slug'], place: 'lumbridge', coins: { cost: 4_612 }, train: { skill: 'fishing', toLevel: 99, side: { cooking: 1.2101 } } });
        // The strict proof and the calibration of Shilo Village say nothing about the river.
        expect([row([]).strict, row([]).calibration].filter(Boolean).length).toBeGreaterThan(0);
        expect([row(cuts).strict, row(cuts).calibration]).toEqual([undefined, undefined]);
        expect(row([...cuts, 'river-reserve']).setupTicks!.realistic).toBe(row(cuts).setupTicks!.realistic + 197);
        const dragon = (own: string[]) => withQuestMoves(BASE, loadIronmanActivities(), own).find(a => a.id === 'dragon-slayer')!.ticks!.realistic;
        expect(dragon([...cuts, 'river-reserve'])).toBe(dragon(cuts) - 420);
        const buys = (xp: number, coins: number) => stepDecision(RIVER_KIT_STEP, view({ Fishing: xp }, [], coins)).run, at74 = xpForLevel(74);
        expect([buys(at74, 4_500), buys(at74 - 1, 4_500), buys(at74, 4_499), buys(xpForLevel(99), 4_500)]).toEqual([true, false, false, false]);
        // With the rod and the feathers owned the fish row costs nothing, so the runner farms no coins for it.
        const price = (owned: [number, number][]) => purchaseCost('fish-3t-shilo', 4_412, view({ Fishing: at74 }, owned));
        expect([price([]), price([[309, 1]]), price([[309, 1], [314, 500]]), price([[309, 1], [314, 600]])]).toEqual([4_412, 4_412, 4_412, 0]);
        // Sea Slug gives Fishing 74, so it stands before the kit.
        const at = (id: string) => NEXT.indexOf(id);
        expect(at('sea-slug')).toBeLessThan(at('imp-catcher'));
        expect(at('imp-catcher')).toBeLessThan(at('fish-3t-shilo'));
        expect(at('fish-3t-shilo')).toBeLessThan(at('cook-catherby'));
    });

    test('the price of the alch row leaves out the Magic XP of the quests that come later', () => {
        const late = asAccount('HardRockCafe', () => alchLundailStep().late);
        expect([...late]).toEqual(lateQuests(NEXT, loadIronmanAccountCuts('HardRockCafe')));
        expect([...asAccount('HaggisNew', () => alchLundailStep().late)]).toEqual([]);
    });

    describe('the quests of no open skill', () => {
        const LATE_ROWS = ['qp-free-late', 'dwarf-cannon', 'qp-mid-late', 'qp-early-late', 'witchs-potion', 'fishing-contest', 'sheep-shearer', 'vampire-slayer', 'qp-fenkenstrain'];

        test('questsLate gives each stored order the quest moves and the holds of an order that plays them behind Slayer 99', () => {
            const { orders, accounts, next } = seeds as unknown as { orders: Record<string, string[]>; accounts: Record<string, string[]>; next: string[] };
            const stored = { ...orders, ...accounts, next };
            // They play the late quests before Runecraft.
            const questsFirst = ['HardRockCafe', 'NextQuests'];
            expect(Object.keys(stored).length).toBeGreaterThanOrEqual(12);
            for (const [name, order] of Object.entries(stored)) {
                const slayer = order.indexOf('slayer-99');
                const behind = slayer >= 0 && ['herb-druids', 'rc-fire-yanille', 'slayer-99'].every(row => order.includes(row) && order.indexOf(row) < order.indexOf('qp-free-late'));
                expect({ name, late: questsLate(order) }).toEqual({ name, late: behind || questsFirst.includes(name) });
                if (questsFirst.includes(name)) continue;
                for (const hold of RUNE_HOLDS.filter(h => h.optional)) expect({ name, until: hold.until, late: slayer >= 0 && slayer < order.indexOf(hold.until) }).toEqual({ name, until: hold.until, late: behind });
            }
        });

        test('the two played orders of the next account differ from their run in the lamps of One Small Favour, the laws of Tutab, a second try and the late rune visits', () => {
            const { accounts, cuts } = seeds as unknown as Record<'accounts' | 'cuts', Record<string, string[]>>;
            for (const [name, run] of [['NextSafe', 'Haggisnt'], ['NextQuests', 'HardRockCafe']] as const) {
                expect(accounts[name]).toEqual(accounts[run]!);
                // No whole route of the next order has the late quests after The Golem and their stock of coins.
                // sarim-shops was measured with full shelves only (hosted run 52666839645: Betty was too dear on each live shelf).
                // NextSafe makes a batch at the Law altar in front of the last quests when the laws of Lundail and Tutab do not reach them.
                expect(cuts[name]).toEqual([...cuts[run]!.filter(cut => !['sarim-shops', 'late-stock', 'between-a-rock', 'ghosts-ahoy', 'mountain-daughter', 'law-batch', 'desert-treasure'].includes(cut)), 'favour-runecraft', 'tutab-laws', ...(name === 'NextSafe' ? ['river-reserve'] : []), 'feud-coins', 'quest-again', 'late-casts', 'nature-wait', 'troll-meals', 'horror-meals', 'slayer-scimitar', 'edge-gap', 'toad-legs-pass', 'monk-robes', 'knight-food', 'steel-scimitar', ...(name === 'NextSafe' ? ['late-supplies'] : []), 'hunt-arrows', ...(name === 'NextSafe' ? ['ecto-bones', 'law-batch', 'camp-babies', 'gnome-mine', 'quest-herbs'] : [])]);
            }
        });

        test('38 laws from Lundail carry both orders to Monkey Madness, whose coins buy the rest at Tutab', () => {
            // Hosted run 52378149396 of this order, seeds 7, 8 and 9: 94 laws after Lundail and 82 before Monkey Madness, with
            // 2,746, 2,331 and 2,559 coins there. The rows from there to magic-alch-lundail cast 53 on seed 7.
            const cast = 94 - 82, coins = 2_331, later = 79 - 26;
            for (const name of ['NextSafe', 'NextQuests']) {
                const order = loadIronmanAccountOrder(name)!, cuts = loadIronmanAccountCuts(name), at = (row: string) => order.indexOf(row);
                expect(at('monkey-madness')).toBeGreaterThan(at('lundail-runes'));
                for (const row of ['dig-site', 'dragon-slayer', 'merlins-crystal', 'holy-grail', 'heroes-quest']) expect(at(row)).toBeGreaterThan(at('monkey-madness'));
                expect(lundailRowBuy(cuts).law).toBe(TUTAB_CUT_LUNDAIL_LAWS);
                const plain = cuts.filter(cut => cut !== 'tutab-laws'), owned = TUTAB_CUT_LUNDAIL_LAWS - cast, want = TUTAB_QUEST_LAWS + RUNECRAFT_LAWS;
                const saved = lundailShelfCost(563, lundailRowBuy(plain).law) - lundailShelfCost(563, lundailRowBuy(cuts).law);
                expect(tutabLawPlan({ want, owned, casts: 3, coins: coins + saved - MM_GLIDER_TOLL, meals: MM_MEAL_COINS }).laws).toBe(want - owned + 3);
                expect(TUTAB_QUEST_LAWS).toBeGreaterThanOrEqual(later);
            }
        });

        test('the next account plays them between Herblore and Runecraft, with the moves and holds of late quests', () => {
            const first = NEXT.indexOf('qp-free-late');
            expect(NEXT.slice(first - 2, first + 13)).toEqual(['pray-finish', 'herb-druids', ...LATE_ROWS, 'rune-pickaxe', 'body-talisman', 'rc-fire-yanille', 'slayer-99']);
            expect(questMoves(NEXT)).toEqual(questMoves(BASE));
            // No row before Runecraft walks for a law of a later quest. The one law is the way out of the Haunted Mine.
            expect(LATE_ROWS.map(row => runeHolds(row, NEXT).lawrune ?? 0)).toEqual([0, 1, 1, 1, 1, 1, 1, 1, 0]);
            expect(LATE_ROWS.map(row => runeHolds(row, BASE).lawrune ?? 0)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 0]);
            for (const row of ['magic-alch-lundail', 'regicide', 'qp-morytania-chain', 'legends-quest', 'herb-druids']) expect(runeHolds(row, NEXT)).toEqual(runeHolds(row, BASE));
        });

        test('one Guild visit buys their runes with spare gear, and a second start repeats it only without the laws', () => {
            const steps = (order: string[]) => (planRowSpec('qp-free-late', order, []) as { steps: RowStep[] }).steps;
            const guildVisit = (s: RowStep) => s.text.includes('guild-runes.ts');
            const [sale, ...rest] = steps(NEXT);
            expect(rest).toEqual(steps(BASE).filter(s => !guildVisit(s)));
            const { script, args, env } = parseStep(sale!.text);
            expect({ script, args }).toEqual({ script: 'scripts/route/guild-runes.ts', args: [] });
            expect(guildRunesOrder(env)).toMatchObject({ alch: true, laws: QUESTS_FIRST_LAWS, held: QUESTS_FIRST_RUNES });
            // Runecraft and Slayer are open, so their pickaxe and dagger stay. The rest of the spare gear pays.
            const at99 = Object.fromEntries(SPARE_ALCH_ITEMS.flatMap(i => i.skills).map(skill => [skill, xpForLevel(['Runecraft', 'Slayer'].includes(skill) ? 60 : 99)]));
            const spare = spareGear({ skills: { ...at99, Magic: xpForLevel(99) }, coins: 0, completeQuests: new Set(['underground pass', 'regicide', 'legends quest']), ownedCounts: new Map(SPARE_ALCH_ITEMS.map(i => [i.id, 1])) });
            expect(spare.map(i => i.id)).toEqual([1409, 1359, 2568, 861, 413]);
            // The runes of Horror from the Deep (sweep.ts resolveHorrorCastRunes) stay after the teleports before it.
            for (const [id, n] of [[554, 140 + 76], [555, 100], [556, 200], [557, 100], [561, 19], [562, 50]] as const) expect(QUESTS_FIRST_RUNES[id]).toBeGreaterThanOrEqual(n);
            const runs = (owned: [number, number][]) => stepDecision(sale!, { ...view({ Magic: xpForLevel(99) }), bankObserved: true, ownedCounts: new Map(owned) }).run;
            expect(runs([[1409, 1], [563, 25]])).toBe(true);
            // A visit to an empty shelf sold the gear and brought no laws.
            expect(runs([[563, 25]])).toBe(true);
            expect(runs([[563, QUESTS_FIRST_LAWS]])).toBe(false);
            // The later visit makes up for it, and a full first one leaves it nothing to buy.
            const cannon = (planRowSpec('dwarf-cannon', NEXT, loadIronmanAccountCuts('HardRockCafe')) as { steps: RowStep[] }).steps.filter(guildVisit);
            const later = (laws: number) => stepDecision(cannon[0]!, { ...view({ Magic: xpForLevel(99) }), bankObserved: true, ownedCounts: new Map([[563, laws]]) }).run;
            expect([cannon.length, later(20), later(QUESTS_FIRST_LAWS - 13)]).toEqual([1, true, false]);
        });

        // The 40 rows of this order fought the guards with the staff of fire: 28 ticks a kill. The 37 rows of the other order had the scimitar: 20.
        test('the guards of the body talisman meet the best weapon of the bank, not the staff of the last quest', () => {
            const fight = (order: string[]) => parseStep((planRowSpec('body-talisman', order, []) as { steps: RowStep[] }).steps[0]!.text);
            expect(fight(NEXT)).toEqual({ ...fight(BASE), env: { ...fight(BASE).env, RECONCILE_LOADOUT: '1' } });
            expect(fight(BASE).env.RECONCILE_LOADOUT).toBeUndefined();
        });

        test('the bone yard keeps the 25 bones of Demon Slayer when the quests come next', () => {
            const yard = (order: string[], cuts: string[] = []) => (planRowSpec('pray-finish', order, cuts) as { steps: RowStep[] }).steps.map(s => s.text).filter(t => t.includes('bone-yard.ts'));
            expect(yard(NEXT, loadIronmanAccountCuts('HardRockCafe'))).toEqual([`${BONE_YARD_STEP} KEEP_BONES=25`]);
            expect(yard(BASE)).toEqual([BONE_YARD_STEP]);
        });
    });

    test('goblin-late gives the points of Goblin Diplomacy with Romeo & Juliet before Hero\'s Quest', () => {
        const base = loadIronmanAccountCuts('HardRockCafe').filter(c => c !== 'goblin-late'), cuts = [...base, 'goblin-late'];
        const sweeps = (row: string, of: string[]) => texts(row, of).map(t => /sweep (\w+)/.exec(t)?.[1]).filter(Boolean);
        expect(sweeps('qp-early-xp', cuts)).toEqual(['murder', 'itgronigen', 'rj']);
        expect(sweeps('rune-mysteries', cuts)).toContain('gobdip');
        for (const row of ['qp-early-xp', 'legends-quest', 'qp-fenkenstrain']) expect(qpAfter(cuts, row, NEXT)).toBe(qpAfter(base, row, NEXT));
        expect(sweeps('family-crest', cuts)).not.toContain('rj');
    });
    // Live Haggisnt, Imp Catcher: the Lundail shelf had 19 laws, the hold came to -5 and the walk refused the row.
    test('a short bank of laws never gives a hold below zero, at any row of the order', () => {
        asAccount('HardRockCafe', () => {
            const order = planOrder(), holds = planHolds();
            for (const row of order) {
                const held = runeHolds(row, order, holds);
                for (const laws of [0, 5, 13, 19, 24, 30, 47, 94, 140]) {
                    const hold = shortBankHolds(held, row, order, laws, holds).lawrune;
                    if (hold !== undefined && (hold < 0 || hold > held.lawrune!)) throw Error(`${row} with ${laws} laws holds ${hold} of ${held.lawrune}`);
                }
            }
            // The hold is the 8 teleports of Heroes' Quest, and 11 laws stay free for the walks.
            expect(shortBankHolds(runeHolds('imp-catcher', order, holds), 'imp-catcher', order, 19, holds).lawrune).toBe(8);
        });
    });
    // Route chain 52354566621 seed 9: the quests ate each of the 44 river meals, and Slayer refused its start.
    test('river-fish cooks a few sharks before Slayer when fewer than 2 meals are left', () => {
        const step = (planRowSpec('slayer-99', NEXT, ['river-fish']) as { steps: RowStep[] }).steps[0]!;
        expect(step.text).toBe('scripts/route/morytania-prep.ts meals');
        const run = (meals: [number, number][]) => stepDecision(step, view({ Slayer: 0 }, meals)).run;
        expect([run([]), run([[329, 1]]), run([[329, 1], [385, 1]]), run([[379, 6]])]).toEqual([true, true, false, false]);
        expect(texts('slayer-99', [])).not.toContain(step.text);
    });
    // Seeds 25 and 14 left Lundail with 70 and 115 airs, seed 17 with 83 fires, and seeds 21, 24 and 11 with enough (52701789325,
    // 52701808460, 52699423396, 52699455071).
    test('the kit step buys the runes at Betty that the casts up to craft-flax lack', () => {
        const kit = (cuts: string[]) => (planRowSpec('imp-catcher', NEXT, cuts) as { steps: RowStep[] }).steps.find(s => s.text.includes('FISH_KIT_ONLY='))!;
        const step = kit(loadIronmanNextCuts());
        expect(step.runesNeeded).toEqual({ 554: 99, 555: 16, 556: 207, 557: 13 });
        const runes = (air: number, fire = 129) => /FISH_KIT_RUNES=(\S+)/.exec(kitRunesStep(step, view({}, [[556, air], [554, fire], [555, 30], [557, 13]])).text)?.[1];
        expect([runes(70), runes(115), runes(208, 83), runes(208), runes(219)]).toEqual(['556:137', '556:92', '554:16', undefined, undefined]);
        expect(kitRunesStep(step, null)).toBe(step);
        // Without the early trip Lundail comes after this row.
        expect(kit(['river-fish']).runesNeeded).toBeUndefined();
    });
    test('cook-late runs Cook\'s Assistant after Family Crest and lifts Cooking in river-fish', () => {
        expect(texts('cooks-assistant', ['river-fish', 'cook-late'])).toEqual(['scripts/aio-quester.ts sweep cook']);
        expect(texts('cooks-assistant', [])[0]).toContain('cook-job');
        const baseKit = (planRowSpec('imp-catcher', NEXT, ['river-fish']) as { steps: RowStep[] }).steps.find(s => s.text.includes('FISH_KIT_ONLY='))!;
        const lateKit = (planRowSpec('imp-catcher', NEXT, ['river-fish', 'cook-late']) as { steps: RowStep[] }).steps.find(s => s.text.includes('FISH_KIT_ONLY='))!;
        expect(lateKit.needsCoins).toBe((baseKit.needsCoins ?? 0) + 250);
        const cuts = loadIronmanAccountCuts('HardRockCafe');
        expect(cuts).toContain('cook-late');
        expect(NEXT.indexOf('cooks-assistant')).toBe(NEXT.indexOf('family-crest') + 1);
        const acts = loadIronmanActivities();
        const earlyOrder = [NEXT[0]!, 'cooks-assistant', ...NEXT.slice(1).filter(id => id !== 'cooks-assistant')];
        const withoutLate = cuts.filter(c => c !== 'cook-late');
        const baseSim = simulateIronmanSchedule(earlyOrder, acts, { takenAt: 'none', boards: new Map() }, 'realistic', undefined, withoutLate);
        const lateFish = withQuestMoves(NEXT, acts, cuts).find(a => a.id === 'fish-3t-shilo')!;
        expect(lateFish.minLevel?.cooking).toBeUndefined();
        expect(lateFish.train?.side?.cooking).toBe(1.22);
        const lateSim = simulateIronmanSchedule(NEXT, acts, { takenAt: 'none', boards: new Map() }, 'realistic', undefined, cuts);
        const qpAfterIn = (sim: typeof lateSim, row: string) => sim.order.slice(0, sim.order.findIndex(s => s.id === row) + 1).reduce((sum, s) => sum + s.qpGained, 0);
        expect(qpAfterIn(lateSim, 'qp-morytania-chain')).toBe(107);
        expect(qpAfterIn(lateSim, 'qp-fenkenstrain')).toBe(147);
        expect(lateSim.boardTickSum).toBeLessThan(baseSim.boardTickSum);
    });

    test('each late quest gives its points at the end of the last open row, and only where an order names it', () => {
        const order = planOrder(), row = lateQuestRow(order, loadIronmanActivities())!, plain = planRowSpec(row, order)!;
        expect(Object.keys(LATE_QUEST_STEPS).sort()).toEqual(Object.keys(LATE_QUESTS).sort());
        if (!('steps' in plain)) throw Error(`${row} plays steps`);
        for (const [cut, quest] of Object.entries(LATE_QUESTS)) {
            expect(loadIronmanNextCuts()).toContain(cut);
            const spec = planRowSpec(row, order, [cut])!;
            if (!('steps' in spec)) throw Error(`${row} plays steps`);
            expect(spec.steps).toEqual([...plain.steps, ...LATE_QUEST_STEPS[cut]!.steps]);
            expect(spec.steps.at(-1)!.text).toMatch(new RegExp(`^scripts/aio-quester\\.ts (?:sweep )?${quest.quest}(?: |$)`));
            const read = (cuts: string[]) => withQuestMoves(order, loadIronmanActivities(), cuts).find(a => a.id === row)!;
            expect(read([cut]).qp! - (read([]).qp ?? 0)).toBe(quest.qp);
            expect(read([cut]).xp).toMatchObject(quest.xp);
        }
        // The first talks draw the colours of the flag before the sweep buys the dyes.
        expect(LATE_QUEST_STEPS['ghosts-ahoy']!.steps[0]).toMatchObject({ text: 'scripts/generated/quest-ahoy.ts AHOY_PART=talks', skipIfStarted: 'Ghosts Ahoy' });
        const runes = LATE_QUEST_STEPS['roving-elves']!.steps[0];
        expect(runes).toMatchObject({ quest: 'Roving Elves', extra: true, skipIfOwnedIds: [563], skipIfOwnedMin: 4 });
        // The one stock visit carries the laws and the coins of all of them, and no quest then visits the shop for itself.
        asAccount('Haggisnt', () => {
            const order = planOrder(), row = lateQuestRow(order, loadIronmanActivities())!, own = noLate(planCuts());
            const visits = (...cuts: string[]) => (planRowSpec(row, order, [...own, ...cuts]) as { steps: RowStep[] }).steps.filter(step => step.text.startsWith('scripts/route/guild-runes.ts ')).map(step => /LAWS=\d+/.exec(step.text)![0]);
            expect(visits('late-stock', 'roving-elves')).toEqual(['LAWS=10']);
            expect(visits('late-stock', 'roving-elves', 'ghosts-ahoy', 'mountain-daughter')).toEqual(['LAWS=15']);
        });
    });

    test('one stock serves all late quests, and a start inside a quest makes no trip for it', () => {
        const names = ['the-feud', 'the-golem', 'between-a-rock', 'roving-elves'], magic = { Magic: xpForLevel(99) };
        asAccount('Haggisnt', () => {
            const order = planOrder(), row = lateQuestRow(order, loadIronmanActivities())!, own = noLate(planCuts());
            const steps = (...cuts: string[]) => (planRowSpec(row, order, [...own, ...cuts]) as { steps: RowStep[] }).steps;
            const late = steps('late-stock', 'lundail-stock', ...names).slice(steps().length);
            expect(late.map(step => step.text.split(' ').slice(0, 2).join(' '))).toEqual(['scripts/aio-skiller.ts thieving', 'scripts/route/stall-cakes.ts 19', 'scripts/route/lundail-laws.ts 23', 'scripts/route/guild-runes.ts ALCH=1',
                ...['feud', 'golem', 'dwarfrock', 'roving'].map(quest => `scripts/aio-quester.ts ${quest}`)]);
            // Without the second cut no step crosses the Wilderness.
            expect(steps('late-stock', ...names).slice(steps().length)).toEqual(late.toSpliced(2, 1));
            // With the law batch the Law altar gives the laws, so the knights pay for the quests alone. The Guild step stays for an account without the level.
            const batch = steps('late-stock', 'law-batch', ...names).slice(steps().length);
            expect(batch.toSpliced(2, 1).slice(1)).toEqual(late.toSpliced(2, 1).slice(1));
            expect(batch[0]).toEqual({ ...late[0]!, text: 'scripts/aio-skiller.ts thieving knights TARGET_COINS=4850 TICKS=2000', skipIfCoins: 4_850 });
            expect(batch[2]).toMatchObject({ text: 'scripts/route/rc-body-loop.ts -- LAW_STOCK=15 CAP=6000', skipIfStarted: 'The Feud', skipIfOwnedIds: [563], skipIfOwnedMin: 15, extra: true });
            for (const held of [2, 7, 14]) expect(lawBatchEssence(xpForLevel(99), held, xpForLevel(99), 15)).toBe(25);
            const lundail = parseStep(late[2]!.text), { env } = parseStep(late[3]!.text), stocks = names.map(name => LATE_QUEST_STEPS[name]!.stock);
            expect(env).toMatchObject({ NEED_ALL: '1', LAW_SPARE: '4', KEEP_COINS: '4850', LAWS: '23', RUNES_HELD: '554:1,555:9,556:62,557:5' });
            expect(lundail.env).toMatchObject({ RUNES_HELD: env.RUNES_HELD, PACK_KEEP: env.CARRY });
            expect(Number(env.LAWS)).toBeGreaterThan(stocks.reduce((sum, stock) => sum + stock.laws, 0));
            const run = (over: Partial<AccountView>) => late.filter(step => stepDecision(step, { ...view(magic), ...over } as AccountView).run).length;
            expect(run({ coins: 1_598 })).toBe(8);
            expect(run({ coins: 8_000 })).toBe(7);
            // The Guild visit is for the laws that Lundail did not have. The four spare laws are worth none.
            expect(run({ coins: 8_000, ownedCounts: new Map([[563, 18]]) })).toBe(7);
            expect(run({ coins: 8_000, ownedCounts: new Map([[563, 19]]) })).toBe(6);
            expect(run({ coins: 1_598, startedQuests: new Set(['the feud']) })).toBe(4);
            expect(run({ coins: 1_598, completeQuests: new Set(['the feud']) })).toBe(3);
        });
    });

    test('the law batch opens the last quests, and makes no trip with the laws in stock or inside the row', () => {
        asAccount('Haggisnt', () => {
            const order = planOrder(), cuts = planCuts(), steps = (names: readonly string[]) => (planRowSpec('qp-early-late', order, [...names]) as { steps: RowStep[] }).steps;
            const [batch, ...rest] = steps(cuts);
            expect(rest).toEqual(steps(cuts.filter(cut => cut !== 'law-batch')));
            expect(parseStep(batch!.text).args).toEqual([`LAW_STOCK=${LATE_OWNED_LAWS}`, 'CAP=6000']);
            const rc = { Runecraft: xpForLevel(99) };
            const runs = (over: Partial<AccountView>, skills = rc) => stepDecision(batch!, { ...view(skills), ...over } as AccountView).run;
            expect(runs({ ownedCounts: new Map([[563, LATE_OWNED_LAWS - 1]]) })).toBe(true);
            expect(runs({ ownedCounts: new Map([[563, LATE_OWNED_LAWS]]) })).toBe(false);
            expect(runs({ startedQuests: new Set(['hazeel cult']) })).toBe(false);
            expect(runs({ completeQuests: new Set(['hazeel cult']) })).toBe(false);
            expect(runs({}, { Runecraft: xpForLevel(53) })).toBe(false);
        });
    });

    test('the farm at the start of the row leaves the quests behind its own farm out', () => {
        asAccount('Haggisnt', () => {
            const order = planOrder(), row = lateQuestRow(order, loadIronmanActivities())!, { steps } = planRowSpec(row, order, planCuts()) as { steps: RowStep[] };
            const farm = steps.findIndex(step => step.fundsRest), poor = { ...view({ Magic: xpForLevel(99) }), coins: 1_378 } as AccountView;
            expect(farm).toBeGreaterThan(0);
            expect(stepsToFund(steps, poor)).toEqual(steps.slice(0, farm));
            // With the farm done the coins of the quests behind it count again.
            expect(stepsToFund(steps, { ...poor, coins: 9_500 })).toEqual(steps);
        });
    });

    test('a visit that lacks the coins of the stock sends the row to the knights for exactly those', () => {
        const poor = { ...view({ Thieving: xpForLevel(99) }), coins: 1_598 } as AccountView;
        const text = 'scripts/route/guild-runes.ts ALCH=1 NEED_ALL=1 KEEP_COINS=4850 LAWS=23 RUNES_HELD=556:62';
        expect(coinRepairStep(text, 'RESULT fail guild-runes {"ok":true,"missing":9370} missing 995:9370', poor)).toContain('thieving knights TARGET_COINS=7772 ');
        // The repeated visit takes what its coins pay, so a dearer shelf does not stop the row.
        expect(repeatedText(text)).toBe('scripts/route/guild-runes.ts ALCH=1 KEEP_COINS=4850 LAWS=23 RUNES_HELD=556:62');
        expect(repeatedText('scripts/route/guild-runes.ts ALCH=1 NEED_ALL=1 KEEP_COINS=1500 LAWS=0 RUNES_HELD=562:280')).toBe('scripts/route/guild-runes.ts ALCH=1 NEED_ALL=paid KEEP_COINS=1500 LAWS=0 RUNES_HELD=562:280');
        expect(repeatedText('scripts/aio-quester.ts sweep viking')).toBe('scripts/aio-quester.ts sweep viking');
    });

    test('a second entry into the last row goes on in the late quest and starts no step of the quests with points', () => {
        const late = LATE_QUEST_STEPS, texts = (...cuts: string[]) => cuts.flatMap(cut => late[cut]!.steps.map(step => step.text));
        for (const account of ['Haggisnt', 'HaggisNew', 'HardRockCafe']) {
            asAccount(account, () => {
                const order = planOrder(), row = lateQuestRow(order, loadIronmanActivities())!, own = noLate(planCuts());
                const plain = planRowSpec(row, order, own)!, spec = planRowSpec(row, order, [...own, 'the-feud', 'the-golem', 'roving-elves'])!;
                if (!('steps' in plain) || !('steps' in spec)) throw Error(`${row} plays steps`);
                expect(spec.steps.slice(0, plain.steps.length).map(step => step.text)).toEqual(plain.steps.map(step => step.text));
                const quests = plain.steps.flatMap(step => step.quest?.toLowerCase() ?? []);
                // The goods of the quests with points are spent, so only the journal and the levels end their steps.
                const played = (done: string[], started: string) => {
                    const now = { ...view({ Magic: xpForLevel(99), Slayer: xpForLevel(99), Herblore: xpForLevel(99) }), completeQuests: new Set([...quests, ...done]), startedQuests: new Set([started]) } as AccountView;
                    return spec.steps.filter(step => stepDecision(step, now).run).map(step => step.text);
                };
                expect(played([], 'the feud')).toEqual(texts('the-feud', 'the-golem', 'roving-elves'));
                expect(played(['the feud'], 'the golem')).toEqual(texts('the-golem', 'roving-elves'));
                expect(played(['the feud', 'the golem'], 'roving elves')).toEqual(texts('roving-elves'));
            });
        }
    });

    test('the late quests delay no board of the schedule, and their row still holds their ticks', () => {
        for (const account of ['Haggisnt', 'HardRockCafe']) {
            asAccount(account, () => {
                const order = planOrder(), late = Object.keys(LATE_QUESTS), row = lateQuestRow(order, loadIronmanActivities())!;
                const read = (cuts: string[]) => simulateIronmanSchedule(order, loadIronmanActivities(), { takenAt: 'none', boards: new Map() }, 'realistic', undefined, cuts);
                const own = noLate(planCuts()), plain = read(own), full = read([...own, ...late]);
                expect(full.boards.map(board => [board.id, board.finish])).toEqual(plain.boards.map(board => [board.id, board.finish]));
                const ticks = (r: typeof plain) => r.order.find(step => step.id === row)!.workTicks;
                expect(ticks(full) - ticks(plain)).toBe(Object.values(LATE_QUESTS).reduce((sum, quest) => sum + quest.ticks, 0));
            });
        }
    });

    test('the late quests stand after the 147 quest points and the last open skill of each order', () => {
        const last = { HaggisNew: 'qp-fenkenstrain', Haggisnt: 'qp-fenkenstrain', HardRockCafe: 'slayer-99', IronKilt: 'slayer-99', MoreHaggis: 'slayer-99' };
        for (const [account, row] of Object.entries(last)) {
            asAccount(account, () => {
                const order = planOrder(), cuts = [...noLate(planCuts()), 'the-feud', 'the-golem', 'roving-elves'];
                const done = planSchedule().order.filter(step => step.qpGained > 0 || step.skillsCompletedHere.length).at(-1)!.id;
                expect([account, done]).toEqual([account, row]);
                const playing = order.filter(id => {
                    const spec = planRowSpec(id, order, cuts);
                    return !!spec && 'steps' in spec && spec.steps.some(step => step.quest === 'The Feud');
                });
                expect([account, playing]).toEqual([account, [row]]);
                const spec = planRowSpec(row, order, cuts)!;
                if (!('steps' in spec)) throw Error(`${row} plays steps`);
                // Roving Elves leaves few hitpoints, so it comes last.
                expect([...new Set(spec.steps.map(step => step.quest))].slice(-3)).toEqual(['The Feud', 'The Golem', 'Roving Elves']);
            });
        }
    });

    test('desert-treasure makes its goods once, farms for its runes right before it buys them, and stands last in the orders of the next account and of Haggisnt', () => {
        expect(loadIronmanNextCuts().at(-1)).toBe('desert-treasure');
        expect(loadIronmanAccountCuts('Haggisnt').at(-1)).toBe('desert-treasure');
        expect(loadIronmanAccountCuts('HardRockCafe')).not.toContain('desert-treasure');
        // Eblis keeps what he was given, so no step makes his goods again once the quest runs.
        const goods = LATE_QUEST_STEPS['desert-treasure']!.steps.slice(0, -1);
        expect(goods.map(step => [step.quest, step.skipIfStarted, !!step.skipIfOwnedIds?.length])).toEqual(goods.map(() => ['Desert Treasure', 'Desert Treasure', true]));
        // The row itself asks for no coin of the runes: its knights come before the last quests with points.
        asAccount('$next', () => {
            const order = planOrder(), row = lateQuestRow(order, loadIronmanActivities())!;
            const coins = (cuts: string[]) => withQuestMoves(order, loadIronmanActivities(), cuts).find(a => a.id === row)!.coins?.cost;
            expect(coins(['desert-treasure'])).toBe(coins([]));
        });
        const own = (owned: [number, number][]) => stepOwnCoins(goods[0]!, view({}, owned));
        expect(goods.map(step => stepOwnCoins(step, view({})) > 0)).toEqual(goods.map((_, i) => i < 2));
        expect(own([])).toBe(18_700);
        expect(own([[560, 100], [556, 900]])).toBeLessThan(12_000);
        expect(own([[554, 60], [555, 100], [556, 900], [557, 20], [560, 185], [562, 30], [563, 32], [565, 1]])).toBe(1_500);
    });

    test('feud-coins farms the coins of The Feud right before it, and only while the quest has not started', () => {
        const feudOf = (cuts: string[]) => {
            const order = loadIronmanNextOrder()!, row = lateQuestRow(order, loadIronmanActivities())!, spec = planRowSpec(row, order, cuts)!;
            if (!('steps' in spec)) throw Error(`${row} plays steps`);
            return spec.steps.find(step => step.quest === 'The Feud');
        };
        const cuts = loadIronmanNextCuts(), feud = feudOf(cuts)!, without = feudOf(cuts.filter(cut => cut !== 'feud-coins'))!;
        // What the quest asks for at its start, before it leaves for the desert.
        expect(feud.ownCoins).toBeGreaterThanOrEqual(feudNeeds({ stage: 0 } as Parameters<typeof feudNeeds>[0], () => 0, false, false).coins);
        expect(feud).toEqual({ ...without, ownCoins: 600 });
        expect(without.ownCoins).toBeUndefined();
        expect(feudOf(cuts.filter(cut => cut !== 'the-feud'))).toBeUndefined();
        const poor = view({}, [[995, 58]]);
        expect(stepOwnCoins(feud, poor)).toBe(600);
        expect(stepOwnCoins(feud, { ...poor, startedQuests: new Set(['the feud']) } as AccountView)).toBe(0);
        // Desert Treasure keeps its farm in a quest that runs.
        const runes = LATE_QUEST_STEPS['desert-treasure']!.steps[0]!;
        expect(stepOwnCoins(runes, { ...view({}), startedQuests: new Set(['desert treasure']) } as AccountView)).toBe(stepOwnCoins(runes, view({})));
        for (const name of ['NextSafe', 'NextQuests']) expect(loadIronmanAccountCuts(name)).toContain('feud-coins');
        for (const name of ['Haggisnt', 'HardRockCafe']) expect(loadIronmanAccountCuts(name)).not.toContain('feud-coins');
    });

    test('a resumed Desert Treasure makes only the goods that Eblis still wants', () => {
        const goods = LATE_QUEST_STEPS['desert-treasure']!.steps.filter(step => eblisGood(step) !== undefined);
        expect(goods.map(step => [eblisGood(step), step.skipIfOwnedMin])).toEqual([[1513, 12], [2353, 6], [1775, 6]]);
        const logs = goods[0]!, started = { startedQuests: new Set(['desert treasure']) };
        const at = (owned: [number, number][], banked: [number, number][], wants?: [number, number][]) => ({
            ...view({ Woodcutting: 14_000_000 }, owned), ...started, bank: { coins: 0, items: new Set(), ids: new Set(), counts: new Map(banked) }, ...(wants ? { eblisWants: new Map(wants) } : {}),
        }) as unknown as AccountView;
        const run = (step: typeof logs, v: AccountView) => stepDecision(eblisGoodsStep(step, v), v).run;
        // The live account: 1 log banked, 6 bars and 6 glass owned, nothing given.
        const live = at([[1513, 1], [2353, 6], [1775, 6]], [[1513, 1]], [[1513, 12], [2353, 6], [1775, 6]]);
        expect(goods.map(step => run(step, live))).toEqual([true, false, false]);
        expect(eblisGoodsStep(logs, live).text).toContain(' woodcutting yews 3000 11 ');
        // A log in the pack counts in the worker, so the wanted number stays.
        expect(eblisGoodsStep(logs, at([[1513, 1]], [], [[1513, 12]])).text).toBe(logs.text);
        // He has 5 bars and 4 glass: the trips make 1 bar and 2 glass.
        const some = at([], [], [[1513, 3], [2353, 1], [1775, 2]]);
        expect(goods.map(step => run(step, some))).toEqual([true, true, true]);
        expect(goods.map(step => eblisGoodsStep(step, some).text)).toEqual([
            expect.stringContaining(' woodcutting yews 3000 3 '), expect.stringContaining('steel-nails.ts 2 -- BARS_ONLY=1'), expect.stringContaining('KEEP_MOLTEN_GLASS=2'),
        ]);
        // He has them, or no login has shown his list yet: the started quest skips the step.
        expect(run(logs, at([], [], [[2353, 6]]))).toBe(false);
        expect(run(logs, at([], []))).toBe(false);
        expect(countOwned(logs, live)).toBe(1);
    });

    test('the varps of a login give the list of Eblis', () => {
        // 5 of 12 logs (bits 6-17) and all 6 bars (bits 18-23) given.
        const words: Record<number, number> = { 440: 4, 441: (5 << 6) | (6 << 18), 442: 0 };
        const left = eblisWants(varp => words[varp])!;
        expect([left.get(1513), left.get(2353), left.get(1775)]).toEqual([7, undefined, 6]);
        expect(eblisWants(() => undefined)).toBeUndefined();
    });

    test('no step that a low shelf can end short must reach its whole count', () => {
        const all = Object.values(LATE_QUEST_STEPS).flatMap(row => row.steps).filter(step => step.needsAll);
        expect(all.map(step => step.skipIfOwnedIds)).toEqual([[1513], [2353], [1775]]);
    });

    test('no order plays Desert Treasure before its last step to Slayer 99', () => {
        const holders = Object.entries(seeds.cuts).filter(([, cuts]) => cuts.includes('desert-treasure')).map(([name]) => name);
        expect(holders).toContain('$next');
        for (const name of holders) asAccount(name, () => {
            const order = planOrder(), row = lateQuestRow(order, loadIronmanActivities())!, spec = planRowSpec(row, order, planCuts())!;
            expect(order.indexOf(row)).toBeGreaterThanOrEqual(order.indexOf('slayer-99'));
            const steps = 'steps' in spec ? spec.steps : [], first = steps.findIndex(step => step.quest === 'Desert Treasure');
            expect(first).toBeGreaterThan(steps.findLastIndex(step => step.trains || step.skipAtLevel));
            expect(steps.slice(first).every(step => step.quest === 'Desert Treasure')).toBe(true);
        });
    });

    test('the live-runner can build the whole plan of each one-board account', () => {
        for (const name of ['HaggisIronCr', 'HaggisFeGem', 'HaggisFletch']) asAccount(name, () => {
            const stages = planStages();
            expect(stages.length).toBe(planOrder().length + 1);
            expect(stages[0]!.id).toBe('plan-00-start');
        });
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

describe('the coins and goods of a step', () => {
    const view = (counts: [number, number][]) => ({ bankObserved: true, ownedCounts: new Map(counts) }) as unknown as AccountView;

    test('the law visit before Lost City leaves the coins of a rune at the highest price', () => {
        const keep = Number(/ KEEP_COINS=(\d+) /.exec(LAW_TOPUP_STEP.text)?.[1]);
        // Seed 48 of run 52720899607 left the Guild with 12 coins, and Betty asked 24 for the earth rune of the teleport.
        expect(keep).toBeGreaterThanOrEqual(4 * mostShopPrice(4));
        expect(keep).toBeLessThan(240);
    });

    test('each step that ends below its count is reported', () => {
        const laws = { text: 'scripts/route/guild-runes.ts LAWS=22', skipIfOwnedIds: [563], skipIfOwnedMin: 12 };
        expect(stepShort(laws, view([[563, 5]]))).toEqual({ have: 5, of: 12 });
        expect(stepShort(laws, view([[563, 12]]))).toBeNull();
        expect(stepShort({ text: laws.text, skipIfOwnedIds: [563] }, view([]))).toBeNull();
        // No bank read is no count. Airs that cover the laws are enough.
        expect(stepShort(laws, { ...view([[563, 5]]), bankObserved: false } as AccountView)).toBeNull();
        const airs = { text: 'x', skipIfOwnedIds: [556], skipIfOwnedMin: 50, skipIfOwnedCovers: { id: 563, spare: 2 } };
        expect(stepShort(airs, view([[556, 9], [563, 10]]))).toBeNull();
        expect(stepShort(airs, view([[556, 9], [563, 30]]))).toEqual({ have: 9, of: 50 });
    });
});
