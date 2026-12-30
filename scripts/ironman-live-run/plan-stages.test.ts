import { GRAND_TREE_CASTS } from '../../packages/workers/src/quest/sweep-plan';
import { MM_VARROCK_CASTS } from '../../packages/workers/src/quest/mm-helpers';
import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseStep } from '../../packages/core/src/chain-step';
import { questDefinitions } from '../../packages/core/src/quest-status';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { BODY, EARTH, WATER, castsToLevel, splashPlan } from '../../packages/workers/src/combat/magic';
import { IRONMAN_SEEDS_FILE, loadIronmanAccountOrder, loadIronmanActivities, loadIronmanNextOrder, loadIronmanSeeds, writeIronmanSeed } from '../../packages/planner/src/ironman-model';
import { planReceiptPassed, planRouteSegments } from '../measure/ironman-plan-route';
import { RANGED_30_ARROWS, RANGED_30_ARROW_STEP, assertStageGuards, stageProfile, STAGE_GUARDS, SLAYER_LAW_STEP } from './plan-stages';
import { planErrandRows } from './errand-stack';
import { IRONMAN_PLAN_STAGES } from '../measure/route-cases';
import { buildSkillerAndWorkerCases } from '../measure/skiller-bench-cases';
import { CHAELDAR_MIN_COINS, DRAGON_DAGGER_COINS, SLAYER_XP_PER_LAW, chooseSlayerWeaponUpgrade } from '../../packages/workers/src/combat/slayer-training';
import { COIN_FARMS, resumeBeforeFarm, coinFarmAgain, SLAYER_LAW_XP, SLAYER_RESUME_COINS, SLAYER_RESUME_LAWS, SLAYER_DAGGER_COINS, SLAYER_DAGGER_XP, FIRE_STAFF_PRICE, ZAFF_FIRE_STAFF_PRICE, KNIGHT_COINS_PER_TICK, abortWatch, alchToLevel, coinRepairStep, coinFarmStep, spareAlchFirstFarm, forgingSupplyForRow, legendsFourthPick, parseStatusView, purchaseCost, rowFundingBank, rowIdle, stepDecision, stepResultOk, superheatLundailLeave, superheatLundailLeaveNow, superheatNatureStep, superheatNatures, sweepQuestName, upcomingChainSweeps, type AccountView } from './plan-row-live';
import { lateQuestPoints, loadIronmanNextCuts, shelfCostSpan, simulateIronmanSchedule } from '../../packages/planner/src/ironman-schedule';
import { planSmithFurnaceLoop } from '../../packages/workers/src/bank-artisan/smithing';
import { shopFinishOk } from '../../packages/workers/src/market/shop-buy';
import { shopBuyAmount } from '../../packages/workers/src/quest/prep-utils';
import { shopFailure } from '../route/errand-kit';
import { lundailTopUpRoom } from '../route/lundail-laws';
import { LUNDAIL_SHELF, LUNDAIL_TOPUP_MIN, lundailAlchCasts, lundailShelfCost } from '../../packages/workers/src/market/lundail-shelf';
import { loweArrowCost } from '../../packages/workers/src/market/iron-arrow-supply';
import { CAMP_BOWS_KEPT } from '../../packages/workers/src/market/stock-staff';
import { diamondSaleCoins } from '../../packages/workers/src/gather/thieving';
import {
    BALL_OF_WOOL, BONE_YARD_STEP, planRowSpec, CHEESE, CURSE_SHOP_BODY, GARLIC, GARLIC_STEP, itemConsumerQuests, SHEEP_WOOL_SLOTS, FIREBOLT_CAST_STEP, FIREBOLT_COW_XP, FIREBOLT_SHOP_CASTS, GIANT_PRAYER_XP_PER_TICK, HERB_PURSE_XP_PER_TICK, PRAYER_DRAGON_STEP, magicGuildSpend, LEATHER_GLOVES, LEGENDS_PICK_XP, MM_WOOL_STEP, PLAN_CANDIDATE_ROWS, PLAN_ROWS, PLAN_ROW_SCRIPT, START_ROW, SUPERHEAT_SHOP_FROM_XP, SUPERHEAT_SHOP_NATURES, STRICT_SWEEP_EMPTY_IDS, STRICT_SWEEP_ENV, WITCH_CHEESE_STEP, allStageTables, legendsPrayerPickMinShortXp,
    PLAN_ACCOUNT_ENV, accountPlanSchedule, parseStagePlan, planGaps, planOrder, planRowInfo, planRowTicks, planSchedule, planStageForRow, planStages, stageTable, usePlanAccount,
    type RowStep, FAVOUR_STEP_TEXT, SLAYER_ROW_LAWS, MORYTANIA_LAW_STEP, KNIFE, KNIFE_STEP, HERO_TELEPORT_LAWS, GLASS_RUNES_STEP, HERO_LAW_STEP, ALCH_GUILD_STEP, TUTAB_LAW_STEP, LATE_QUEST_LAWS, CURSE_KIT_THREAD, FIRE_STAVES, ARROWS_OWN_GOAL, IRON_ARROW_GOAL, IRON_ARROW_NEED, LUNDAIL_FLOAT, shortBankHolds, planHolds, LUNDAIL_FLOAT_STEP, LUNDAIL_ROW_BUY, FORGING_TELEPORT_AIRS, TELEGRAB_AIR_MIN, TELEGRAB_GLASS, runeHolds, ALCH_TRIP_LAWS, BIOHAZARD_TELEPORT_LAWS, CREST_BIOHAZARD_LAWS, DWARF_CANNON_LAWS, LATE_QP_FREE_LAWS, LATE_QP_TAIL_LAWS, LEGENDS_BANK_LAWS, MORYTANIA_TELEPORT_LAWS, REGICIDE_BANK_LAWS, REGICIDE_FLOAT_COSMICS, RUNE_MYSTERIES_LAWS, TROLL_CHAIN_LAWS } from './plan-stages';
import { heroTeleportBill } from '../../packages/workers/src/quest/hero-resume';
import { nativeTeleport } from '../../packages/core/src/magic-data';
import { PROFILES, shopRules, unitBound } from '../../packages/workers/src/market';
import { fireKitSlots } from '../../packages/workers/src/gather/foraging';
import { entranaTelegrabRunes } from '../../packages/workers/src/bank-artisan/crafting';
import { LEGENDS_LAWS, LEGENDS_YANILLE_EXIT_LAWS, guildLawTarget } from '../../packages/workers/src/quest/legends-helpers';
import { XP_99, evaluateStage, resumeStages, stageForScript, type KeyedState, type StageState } from './stage-receipt';
import { stageUsesQuest } from './session-plan';

const ROOT = resolve(import.meta.dir, '..', '..');
const rows = () => planStages().map(s => s.args![1]!);
const splashPlanFor66 = () => {
    const p = splashPlan(xpForLevel(66), 99, new Set([EARTH]));
    return { body: p.runes[BODY]!, water: p.runes[WATER]! };
};
const view = (o: Partial<AccountView> = {}): AccountView => ({ skills: {}, completeQuests: new Set(), coins: 0, ...o });


test('the Waterfall step runs again after the quest while the account stands inside the falls', () => {
    const step = { text: 'scripts/aio-quester.ts sweep waterfall', quest: 'Waterfall Quest' };
    const at = (x: number, z: number) => view({ completeQuests: new Set(['waterfall quest']), pos: { x, z, level: 0 } });
    expect(stepDecision(step, at(2566, 9901)).run).toBe(true);
    expect(stepDecision(step, at(2527, 3413)).run).toBe(false);
    expect(stepDecision({ ...step, text: 'scripts/aio-logistics.ts walk-to 2523 3495 0' }, at(2566, 9901)).run).toBe(false);
});

test('the Slayer row makes the laws that its tasks and the last quests lack in one batch', async () => {
    const { slayerLawStep } = await import('./plan-row-live');
    const spec = planRowInfo(planStageForRow('slayer-99')!.id)!.spec as { steps: RowStep[] };
    const step = spec.steps.find(s => s.text === SLAYER_LAW_STEP)!;
    expect(spec.steps.indexOf(step)).toBe(spec.steps.length - 2);
    const at = (owned: [number, number][], o: Partial<AccountView> = {}) => {
        const v = view({ skills: { Slayer: 434_374, Runecraft: 1_000_250 }, bankObserved: true, ownedCounts: new Map(owned), ...o });
        const s = slayerLawStep(step, v), d = stepDecision(s, v);
        return d.run ? s.text : d.why;
    };
    expect(at([[1458, 1], [563, 40]])).toBe('scripts/route/rc-body-loop.ts -- LAW_STOCK=104 CAP=6000');
    // The runner makes environment values of the settings before `--`, which the script does not read.
    expect(parseStep(at([[1458, 1], [563, 40]])).args).toEqual(['LAW_STOCK=104', 'CAP=6000']);
    // One batch only: a short of less than a trip waits, but the essence of a stopped batch is crafted.
    expect(at([[1458, 1], [563, 90]])).toBe('90 laws owned of 104');
    expect(at([[1458, 1], [563, 90], [1436, 25]])).toContain('LAW_STOCK=104');
    expect(at([[1458, 1], [563, 104], [1436, 10]])).toBe('104 laws owned of 104');
    expect(at([[563, 40]])).toBe('no law talisman');
    expect(at([[1458, 1]], { bankObserved: false })).toContain('no bank read');
    expect(at([[1458, 1]], { skills: { Slayer: 434_374, Runecraft: 40_000 } })).toContain('Runecraft 54');
    expect(at([[1458, 1]], { skills: { Slayer: 998_458, Runecraft: 1_000_250 } })).toContain('level 99');
});

describe('the optimized-order stage plan', () => {
    test('Jungle Potion opens Shilo before the long quest sweeps and supplies both early 99s', () => {
        const order = rows();
        const index = order.indexOf('shilo-village');
        expect(order.slice(index, index + 4)).toEqual(['shilo-village', 'fish-3t-shilo', 'cook-catherby', 'flax-bowstrings']);
        expect(order[order.indexOf('qp-mid-skilling') + 1]).toBe('craft-flax');
        expect(index).toBeGreaterThan(order.indexOf('sea-slug'));
        expect(index + 2).toBeLessThan(order.indexOf('qp-free-early'));
        const spec = PLAN_ROWS['fish-3t-shilo'] as { steps: RowStep[] };
        expect(parseStep(spec.steps[0]!.text).env).toMatchObject({ FISH_COOK_99: '1', FISH_COOK_FIRE: '1' });
        expect(stepDecision(spec.steps[0]!, view({ skills: { Fishing: XP_99 } })).run).toBe(true);
    });
    test('qp-free-early buys the dig kit at the thread shop before dig-site, unless the account owns it', () => {
        const steps = (PLAN_ROWS['qp-free-early'] as { steps: RowStep[] }).steps;
        // The thread visit buys the kit too; the kit step alone runs only when the thread step was skipped.
        const thread = steps.findIndex(s => s.text.includes('ITEMS=^(Thread|Leather.(gloves|boots))$'));
        expect(thread).toBeGreaterThanOrEqual(0);
        expect(steps[thread]!.text).toContain('STOCK_TARGET=3 ');
        expect(steps[thread]!.text).toContain('MAX_ITEMS=9 ');
        const kit = steps.find(s => /ITEMS=\^Leather\.\(gloves\|boots\)\$/.test(s.text))!;
        expect(steps.indexOf(kit)).toBe(thread + 1);
        const p = parseStep(kit.text);
        expect(p.script).toBe('scripts/aio-market.ts');
        expect(p.args).toEqual(expect.arrayContaining(['shop-buy', 'varrock_fancy_dress']));
        const bank = (items: { id: number; count: number }[]) => parseStatusView({ name: 'Solo', bank: items.map(i => ({ ...i, name: String(i.id) })) }, 'Solo');
        expect(stepDecision(kit, bank([{ id: 1059, count: 1 }, { id: 1061, count: 1 }])).run).toBe(false);
        expect(stepDecision(kit, bank([{ id: 1059, count: 1 }])).run).toBe(true);
        expect(stepDecision(kit, view()).run).toBe(true);
    });
    // The rows each live account has played: its own order must keep them at their shared-order index, or the stage ids
    // of its passed receipts (plan-NN-row) stop matching. Raise a count when the account passes more rows.
    const PLAYED: Record<string, number> = { IronKilt: 55, HaggisIron: 30 };

    test('the fresh order closes melee and Mining before the willows and finishes Crafting before Heroes', () => {
        const order = loadIronmanNextOrder()!;
        const at = (row: string) => order.indexOf(row);
        // Holy Grail brings the vial of the Digsite Quest from Entrana. Its Mining XP opens the zoo iron, and that row the
        // Mining Guild for the coal of the Dragon Slayer nails.
        expect(at('holy-grail')).toBeLessThan(at('dig-site'));
        expect(at('dig-site')).toBeLessThan(at('mine-zoo-iron'));
        expect(at('mine-zoo-iron')).toBeLessThan(at('dragon-slayer'));
        expect(at('monkey-madness')).toBeLessThan(at('dragon-slayer'));
        expect(at('holy-grail')).toBeLessThan(at('dragon-slayer'));
        expect(at('dragon-slayer')).toBeLessThan(at('wc-3t-draynor'));
        expect(at('cook-catherby')).toBeLessThan(at('dragon-slayer'));
        expect(at('dragon-slayer')).toBeLessThan(at('shilo-village'));
        expect(at('craft-flax')).toBeLessThan(at('heroes-quest'));
        const prev = process.env.IRONMAN_PUBLIC_PLAN;
        try {
            process.env.IRONMAN_PUBLIC_PLAN = 'trial';
            const commands = (row: string) => {
                const spec = planRowInfo(planStageForRow(row)!.id)!.spec;
                if (!('steps' in spec)) throw Error(row);
                return spec.steps.map(s => s.text).join(' ');
            };
            expect(commands('restless-ghost')).toContain('GHOST_ROUTE_LOGS=1');
            expect(commands('fish-3t-shilo')).toContain('FISH_FOOD_LOADS=3');
            expect(commands('craft-flax')).toContain('SEAWEED_RELOG=1');
        } finally {
            if (prev === undefined) delete process.env.IRONMAN_PUBLIC_PLAN;
            else process.env.IRONMAN_PUBLIC_PLAN = prev;
        }
    });

    test('the fresh order earns the quest XP before alchemy and holds its bows at both arrow shops', () => {
        const order = loadIronmanNextOrder()!;
        expect(order.indexOf('witchs-potion')).toBe(order.indexOf('ranged-dragons') + 1);
        expect(order.indexOf('watchtower')).toBeLessThan(order.indexOf('magic-alch-lundail'));
        for (const row of ['arrows-own', 'ranged-dragons']) {
            const spec = planRowSpec(row, order);
            if (!spec || !('steps' in spec)) throw Error(row);
            expect(spec.steps.find(s => s.text.includes('arrows-own.ts'))?.text).toContain('KEEP_ALCH_BOWS=1');
            if (row === 'ranged-dragons') expect(spec.steps.find(s => s.text.includes('ranged-dragons.ts'))?.text).toContain('KEEP_ALCH_BOWS=1');
        }
    });

    test('each live account order and the next order hold every planner row once; played rows keep their index', () => {
        const shared = loadIronmanSeeds('realistic')[0]!;
        const rows = [...shared].sort();
        for (const [account, played] of Object.entries(PLAYED)) {
            const own = loadIronmanAccountOrder(account)!;
            expect([...own].sort()).toEqual(rows);
            expect(own.slice(0, played)).toEqual(shared.slice(0, played));
        }
        for (const account of ['FastHaggis', 'HaggisAgain', 'HaggisNew', 'HardRockCafe']) expect([...loadIronmanAccountOrder(account)!].sort()).toEqual(rows);
        expect([...loadIronmanNextOrder()!].sort()).toEqual(rows);
        expect(loadIronmanAccountOrder('NoSuchAcct')).toBeUndefined();
        expect(loadIronmanAccountOrder('HaggisBTW')).toEqual(loadIronmanAccountOrder('HaggisAgain')!);
        expect(loadIronmanAccountOrder('WeeHaggis')).toEqual(loadIronmanAccountOrder('HardRockCafe')!);
        expect(loadIronmanAccountOrder('HaggisUnluck')).toEqual(loadIronmanAccountOrder('NextSafe')!);
        expect(loadIronmanAccountOrder('HaggisLuck')).toEqual(loadIronmanAccountOrder('NextSafe')!);
        // Haggisnt plays the quests of no open skill after Slayer. Its rows up to Herblore keep their stage ids.
        const base = loadIronmanAccountOrder('HardRockCafe')!, own = loadIronmanAccountOrder('Haggisnt')!, late = base.indexOf('qp-free-late');
        expect([...own].sort()).toEqual(rows);
        expect(own.slice(0, late)).toEqual(base.slice(0, late));
        expect(own.slice(late, late + 13)).toEqual(['rune-pickaxe', 'body-talisman', 'rc-fire-yanille', 'slayer-99',
            'qp-free-late', 'dwarf-cannon', 'qp-mid-late', 'qp-early-late', 'witchs-potion', 'fishing-contest', 'sheep-shearer', 'vampire-slayer', 'qp-fenkenstrain']);
        // HaggisNew starts on the first 12 rows of HaggisAgain, so their stage ids stay.
        expect(loadIronmanAccountOrder('HaggisNew')!.slice(0, 12)).toEqual(loadIronmanAccountOrder('HaggisAgain')!.slice(0, 12));
        // Witch's House gives about 160,000 Hitpoints XP. Without it Monkey Madness starts at Hitpoints 53, and the monkeys of
        // Ape Atoll ate through the food (route chain 51578887401, seed 8). The planner prices no such risk.
        for (const account of ['FastHaggis', 'HaggisAgain', 'HaggisNew']) {
            const order = loadIronmanAccountOrder(account)!;
            expect(order.indexOf('witchs-house')).toBeLessThan(order.indexOf('monkey-madness'));
        }
    });

    test('an order that trains every skill first plays the quests with no open skill XP last', () => {
        const order = loadIronmanAccountOrder('HaggisNew')!;
        const at = (row: string) => order.indexOf(row);
        for (const row of ['qp-free-late', 'dwarf-cannon', 'qp-mid-late', 'qp-early-late', 'witchs-potion', 'fishing-contest', 'sheep-shearer', 'vampire-slayer', 'qp-fenkenstrain']) {
            expect(at(row)).toBeGreaterThan(at('magic-curse-99'));
        }
        const quests = (row: string, of: readonly string[]) => (planRowSpec(row, of) as { steps: RowStep[] }).steps.map(s => s.quest);
        expect(quests('family-crest', order).at(-1)).toBe('Romeo & Juliet');
        expect(quests('qp-free-late', order)).not.toContain('Romeo & Juliet');
        expect(quests('rune-mysteries', order).slice(-2)).toEqual(['Ernest the Chicken', "Black Knight's Fortress"]);
        // Nature Spirit, the Myreque and the Haunted Mine open the last row, after a prep that makes their kit; the Mort'ton prep leaves it out.
        const texts = (row: string) => (planRowSpec(row, order) as { steps: RowStep[] }).steps.map(s => s.text);
        expect(quests('qp-morytania-chain', order).filter(Boolean)).toEqual(['Priest in Peril', 'Priest in Peril', 'Shades of Mortton']);
        expect(texts('qp-morytania-chain')).toContain('scripts/route/morytania-prep.ts mortton');
        expect(texts('qp-fenkenstrain')[0]).toBe('scripts/route/morytania-prep.ts fenk');
        expect(quests('qp-fenkenstrain', order).slice(1, 4)).toEqual(['Nature Spirit', 'In Search of the Myreque', 'Haunted Mine']);
        // The mine has no way on foot to the thread shop of the next step.
        expect(texts('qp-fenkenstrain')[4]).toBe('scripts/route/morytania-prep.ts exit');
        // Both ways out of Morytania are a Varrock Teleport: Mort'ton takes its runes along, and one law stays for the mine.
        expect(texts('qp-morytania-chain')).toContain('scripts/aio-quester.ts sweep mortton MORYTANIA_EXIT=1');
        expect(runeHolds('fishing-contest', order).lawrune).toBeGreaterThanOrEqual(1);
        expect(runeHolds('qp-fenkenstrain', order)).toEqual({});
        expect(quests('qp-frem-ikov-misc', order)).not.toContain('Throne of Miscellania');
        // The gold ring step comes with the quest.
        expect(quests('qp-mid-late', order).slice(-3)).toEqual(['Throne of Miscellania', 'Throne of Miscellania', undefined]);
        // The dwarf cannon row starts beside Yanille: the store there sells the laws of the last quests for the spare dagger.
        expect(texts('dwarf-cannon')[0]).toStartWith('scripts/route/guild-runes.ts ALCH=1 KEEP_COINS=900 LAWS=26 ');
        // Dwarf Cannon casts 2 laws, a teleport before and after it 4, and the walker holds one back.
        expect(texts('dwarf-cannon')[0]).toEndWith(' CARRY=563:7,555:5,556:13');
        expect(texts('dwarf-cannon')[1]).toBe('scripts/aio-quester.ts dwarfcannon LEGS_CAST=1');
        // A run short of coins robs the knights on the way to Tribal Totem, so the warhammer can be bought.
        const mid = (planRowSpec('qp-mid-late', order) as { steps: RowStep[] }).steps, rob = mid.findIndex(s => s.text.includes('thieving knights'));
        expect(mid[rob + 1]!.text).toBe('scripts/aio-quester.ts sweep totem');
        expect(stepDecision(mid[rob]!, view({ coins: 929 })).run).toBe(true);
        expect(stepDecision(mid[rob]!, view({ coins: 1_559 })).run).toBe(false);
        // Two shops beside the end of a quest sell what the Morytania prep else makes or fetches.
        expect(texts('qp-mid-late').at(-1)).toBe('scripts/route/morytania-prep.ts warhammer');
        expect(texts('qp-mid-late').at(-2)).toBe('scripts/aio-quester.ts sweep misc MISC_EXIT=boat');
        // One wool visit serves Sheep Shearer and Prince Ali Rescue, who ends beside Dommik.
        const free = texts('qp-free-late'), wool = free.indexOf('scripts/route/strict-wool.ts 23 ASHES=1');
        expect(free.slice(wool + 1, wool + 8)).toEqual(['scripts/aio-quester.ts sweep sheep', 'scripts/route/strict-wool.ts 3', 'scripts/aio-skiller.ts foraging spawn 1957 2 TICKS=100 HOLD=1',
            free[0]!, 'scripts/aio-quester.ts sweep prince', 'scripts/route/morytania-prep.ts mould', 'scripts/aio-skiller.ts foraging spawn 1937 1 TICKS=400 NEAR=3302,3170,0']);
        expect(free.at(-1)).toBe('scripts/aio-quester.ts sweep cog');
        // 23 balls, the shears, a tinderbox and two logs: with fewer free slots the pack goes to the bank first.
        expect((planRowSpec('qp-free-late', order) as { steps: RowStep[] }).steps[wool - 1]!.needsFreeSlots).toBe(23 + 1 + fireKitSlots([]));
        // The bones of Demon Slayer come out of a Varrock bank, after the teleport.
        // A short stock of laws is filled before the first quest, for the laws of the later visit too.
        expect(free[0]).toStartWith('scripts/route/guild-runes.ts ALCH=1 KEEP_COINS=900 LAWS=40 ');
        expect((planRowSpec('qp-free-late', order) as { steps: RowStep[] }).steps[0]).toMatchObject({ skipIfOwnedMin: 13, skipIfPackHas: [1737, 1759], extra: true });
        // A run that starts again with the wool of 23 sheep keeps it: no visit and no bank before the wheel, and the visit after Fred.
        const late = (planRowSpec('qp-free-late', order) as { steps: RowStep[] }).steps;
        const runs = (pack: number[]) => late.flatMap((s, i) => stepDecision(s, { ...view({ skills: { Magic: xpForLevel(99) } })!, packIds: new Set(pack), packUsed: 27, ownedCounts: new Map([[563, 4]]) }).run && (i === 0 || i === wool - 1 || i === wool || i === free.lastIndexOf(free[0]!)) ? [i] : []);
        expect(runs([1737, 590])).toEqual([wool, free.lastIndexOf(free[0]!)]);
        expect(runs([590])).toEqual([0, wool - 1, wool, free.lastIndexOf(free[0]!)]);
        expect(free.slice(1, 4)).toEqual(['scripts/aio-logistics.ts walk-to 3185 3436 0', 'scripts/aio-quester.ts sweep demon', 'scripts/aio-skiller.ts foraging spawn 1951 1 TICKS=100 HOLD=1']);
        // Legends' Quest opens at 107 Quest Points, with every skill board closed before the last quests.
        const plan = simulateIronmanSchedule(order, loadIronmanActivities(), { takenAt: 'none', boards: new Map() }, 'realistic');
        const before = plan.order.slice(0, plan.order.findIndex(s => s.id === 'legends-quest'));
        expect(before.reduce((n, s) => n + s.qpGained, 0)).toBeGreaterThanOrEqual(107);
        const finish = (id: string) => plan.boards.find(b => b.id === id)!.finish!;
        expect(finish('questpoints') - finish('overall')).toBeGreaterThan(9_000);
        // Three Prayer picks close Prayer inside Legends' Quest, and the wall row closes Herblore right after it, before the long grinds.
        const legends = (planRowSpec('legends-quest', order) as { steps: RowStep[] }).steps;
        const picked = (skills: Record<string, number>) => legends.filter(s => stepDecision(s, { ...view({ skills })!, ownedCounts: new Map() }).run).map(s => s.text.split('LEG_TRAIN=')[1]);
        expect(picked({ Prayer: 426_475, Herblore: 436_970 })).toEqual(['Prayer,Prayer,Prayer,Herblore']);
        expect(picked({ Prayer: 391_325, Herblore: 436_970 })).toEqual(['Prayer,Prayer,Prayer,Prayer']);
        expect(order.slice(order.indexOf('legends-quest'), order.indexOf('legends-quest') + 7)).toEqual(
            ['legends-quest', 'herb-druids', 'pray-finish', 'rune-pickaxe', 'body-talisman', 'rc-fire-yanille', 'slayer-99']);
        // The other accounts keep every quest in its own row, and no hold of the late quests binds the Slayer grind.
        const again = loadIronmanAccountOrder('HaggisAgain')!;
        for (const row of ['family-crest', 'qp-free-late', 'qp-frem-ikov-misc', 'qp-mid-late', 'qp-morytania-chain', 'qp-fenkenstrain', 'rune-mysteries']) expect(planRowSpec(row, again)).toBe(PLAN_ROWS[row]!);
        expect(planRowSpec('legends-quest', again)).toBe(PLAN_ROWS['legends-quest']!);
        expect(runeHolds('slayer-99', order)).toEqual({});
    });

    test('public practice connects both rows, prices only measured schedules and isolates the live seed', () => {
        const before = process.env.IRONMAN_PUBLIC_PLAN;
        const account = process.env[PLAN_ACCOUNT_ENV];
        try {
            delete process.env[PLAN_ACCOUNT_ENV];
            delete process.env.IRONMAN_PUBLIC_PLAN;
            const base = planOrder();
            expect(base.length).toBe(78);
            expect(base).toContain('slayer-99');
            expect(base).toContain('qp-fenkenstrain');
            process.env.IRONMAN_PUBLIC_PLAN = 'trial';
            const order = planOrder();
            expect(order.length).toBe(base.length);
            expect(order.filter(row => row !== 'slayer-99' && row !== 'qp-fenkenstrain'))
                .toEqual(loadIronmanNextOrder()!.filter(row => row !== 'slayer-99' && row !== 'qp-fenkenstrain'));
            expect(order.indexOf('cook-catherby')).toBeLessThan(order.indexOf('dragon-slayer'));
            expect(order.indexOf('fletch-40-unlock')).toBeLessThan(order.indexOf('fletch-banked-willows'));
            expect(order[order.indexOf('cook-catherby') + 1]).toBe('slayer-99');
            expect(order.indexOf('slayer-99')).toBeGreaterThan(order.indexOf('monkey-madness'));
            expect(order[order.indexOf('qp-morytania-chain') + 1]).toBe('qp-fenkenstrain');
            expect(planRowTicks('slayer-99')).toBeUndefined();
            expect(planStages().at(-1)?.outputs.qpAtLeast).toBe(147 + lateQuestPoints(loadIronmanNextCuts()));
            expect(planStages().at(-1)?.outputs.skillsAt99).toContain('Slayer');
            expect(planRowInfo(planStageForRow('slayer-99')!.id)?.train).toEqual({ skill: 'Slayer', level: 99 });
            const spec = planRowInfo(planStageForRow('qp-morytania-chain')!.id)!.spec;
            expect('steps' in spec && spec.steps[1]!.text).toBe('scripts/route/morytania-prep.ts fenk');
            const cost = { source: 'fixture', coins: 50, relogs: { floor: 0, realistic: 0 } };
            const measurements = {
                slayer: { ...cost, endPlace: 'falador', xpPerTick: { floor: 25, realistic: 20 }, side: { hitpoints: 1 } },
                fenkenstrain: { ...cost, ticks: { floor: 76, realistic: 101 } },
            };
            process.env.IRONMAN_PUBLIC_PLAN = JSON.stringify({ order, measurements });
            expect(planSchedule().boards.length).toBe(22);
            expect(planSchedule().unfinishedBoards).toBe(0);
            expect(planRowTicks('qp-fenkenstrain')).toBeGreaterThanOrEqual(101);
            expect(planStages().slice(1).map(s => s.args?.[1])).toEqual(order);
            const candidate = loadIronmanNextOrder()!;
            const move = (row: string, before?: string) => {
                candidate.splice(candidate.indexOf(row), 1);
                candidate.splice(before ? candidate.indexOf(before) : candidate.length, 0, row);
            };
            move('tourist-trap', 'shilo-village');
            move('grand-tree', 'monkey-madness');
            move('ranged-30-unlock');
            move('herb-druids', 'qp-free-late');
            move('qp-early-late', 'fishing-contest');
            const cuts = ['first-quests-carry', 'early-lundail', 'river-fish', 'river-reserve', 'glass-relog', 'small-reserve',
                'camp-99', 'bone-yard', 'horror-scorpion-late', 'trials-late', 'chompy-late', 'no-steel-kit', 'forging-laws',
                'all-strings', 'pirate-early', 'sheep-herder-early', 'monks-friend-early', 'two-smithing-picks'];
            process.env.IRONMAN_PUBLIC_PLAN = JSON.stringify({ order: candidate, measurements, cuts });
            expect(planSchedule().unfinishedBoards).toBe(0);
            expect(planStages().at(-1)?.outputs.qpAtLeast).toBe(147);
            for (const row of ['arrows-own', 'ranged-dragons', 'magic-alch-lundail']) {
                const steps = planRowInfo(planStageForRow(row)!.id)!.spec;
                if (!('steps' in steps)) throw Error(row);
                for (const s of steps.steps.filter(s => /arrows-own|ranged-dragons|lundail-laws/.test(s.text))) {
                    expect(s.text).toContain('Horror from the Deep');
                    if (row === 'arrows-own') expect(parseStep(s.text).env.ARROWS_NEED).toBe('1000');
                }
            }
            const rich: AccountView = { skills: { Magic: 256562 }, coins: 9500, bankObserved: true, ownedCounts: new Map(), completeQuests: new Set() };
            expect(purchaseCost('arrows-own', 0, rich)).toBe(loweArrowCost(1000) + 400);
            expect(purchaseCost('arrows-own', 0, { ...rich, ownedCounts: new Map([[884, 1000]]) })).toBe(0);
            process.env.IRONMAN_PUBLIC_PLAN = JSON.stringify({ order, measurements, cuts: ['river-fish', 'river-fish'] });
            expect(() => planStages()).toThrow('distinct order cuts');
            process.env.IRONMAN_PUBLIC_PLAN = JSON.stringify({ order, measurements, cuts: ['no-such-cut'] });
            expect(() => planStages()).toThrow('unknown order cut');
            const shilo = loadIronmanNextOrder()!.filter(row => row !== 'shilo-village' && row !== 'lundail-runes');
            shilo.splice(shilo.indexOf('fish-3t-shilo'), 0, 'shilo-village');
            shilo.splice(shilo.indexOf('qp-early-late'), 0, 'lundail-runes');
            process.env.IRONMAN_PUBLIC_PLAN = JSON.stringify({ order: shilo, measurements });
            expect(planRowInfo(planStageForRow('fish-3t-shilo')!.id)!.spec).toBe(PLAN_ROWS['fish-3t-shilo']!);
            process.env.IRONMAN_PUBLIC_PLAN = JSON.stringify({ order: [...order, 'slayer-99'], measurements });
            expect(() => planStages()).toThrow('every activity exactly once');
            delete process.env.IRONMAN_PUBLIC_PLAN;
            expect(planStages().slice(1).map(s => s.args?.[1])).toEqual(base);
        } finally {
            if (before === undefined) delete process.env.IRONMAN_PUBLIC_PLAN;
            else process.env.IRONMAN_PUBLIC_PLAN = before;
            if (account !== undefined) process.env[PLAN_ACCOUNT_ENV] = account;
        }
    });

    test('IRONMAN_PLAN_ACCOUNT picks the account order; unset, the plan uses the shared order', () => {
        const before = process.env[PLAN_ACCOUNT_ENV];
        try {
            delete process.env[PLAN_ACCOUNT_ENV];
            const shared = loadIronmanSeeds('realistic')[0]!;
            expect(planOrder()).toEqual(shared);
            usePlanAccount('HaggisIron');
            const own = loadIronmanAccountOrder('HaggisIron')!;
            expect(planOrder()).toEqual(own);
            const first = own.findIndex((id, i) => id !== shared[i]);
            expect(first).toBeGreaterThanOrEqual(PLAYED.HaggisIron!);
            expect(planStages()[first + 1]!.id).toBe(`plan-${String(first + 1).padStart(2, '0')}-${own[first]}`);
            expect(planStageForRow(own[first]!)!.id).toBe(`plan-${String(first + 1).padStart(2, '0')}-${own[first]}`);
            usePlanAccount('NoSuchAcct');
            expect(planOrder()).toEqual(shared);
        } finally {
            if (before === undefined) delete process.env[PLAN_ACCOUNT_ENV];
            else process.env[PLAN_ACCOUNT_ENV] = before;
        }
    });

    test('writeIronmanSeed keeps the account orders and the next order', () => {
        const dir = mkdtempSync(join(tmpdir(), 'seeds-'));
        try {
            const path = join(dir, 'seeds.json');
            writeFileSync(path, readFileSync(IRONMAN_SEEDS_FILE, 'utf8'));
            writeIronmanSeed('floor', ['x'], path);
            const out = JSON.parse(readFileSync(path, 'utf8'));
            expect(out.orders.floor).toEqual(['x']);
            expect(out.orders.realistic).toEqual(loadIronmanSeeds('realistic')[0]);
            expect(loadIronmanAccountOrder('HaggisIron', path)).toEqual(loadIronmanAccountOrder('HaggisIron'));
            expect(loadIronmanNextOrder(path)).toEqual(loadIronmanNextOrder());
        } finally { rmSync(dir, { recursive: true, force: true }); }
    });

    test('one stage for each planner row, in the planner order, after the start stage', () => {
        const order = loadIronmanSeeds('realistic')[0]!;
        expect(order.length).toBe(78);
        expect(rows()).toEqual([START_ROW, ...order]);
        expect(planStages()[0]!.id).toBe('plan-00-start');
        expect(planStages()[1]!.id).toBe(`plan-01-${order[0]}`);
        expect(planStages()[2]!.id).toBe(`plan-02-${order[1]}`);
        expect(new Set(planStages().map(s => s.id)).size).toBe(planStages().length);
        // Every planner activity has a row entry, and no entry names a row the planner does not have.
        const ids = new Set(loadIronmanActivities().map(a => a.id));
        expect(Object.keys(PLAN_ROWS).filter(k => k !== START_ROW && !ids.has(k) && !PLAN_CANDIDATE_ROWS.has(k))).toEqual([]);
        for (const id of PLAN_CANDIDATE_ROWS) expect(ids.has(id)).toBe(false);
        for (const id of ids) expect(PLAN_ROWS[id]).toBeDefined();
    });

    test('dragon-slayer steals no cakes when the fish rows banked 22 fish that heal 9 or more', () => {
        const spec = PLAN_ROWS['dragon-slayer'] as { steps: RowStep[] };
        const cakes = spec.steps.find(s => parseStep(s.text).script === 'scripts/route/stall-cakes.ts')!;
        const bank = (items: { id: number; count: number }[]) => parseStatusView({ name: 'Solo', bank: items.map(i => ({ ...i, name: String(i.id) })) }, 'Solo');
        // Live HaggisIron after cook-catherby: 193 salmon (329) and 318 trout (333).
        expect(stepDecision(cakes, bank([{ id: 329, count: 193 }, { id: 333, count: 318 }])).run).toBe(false);
        expect(stepDecision(cakes, bank([{ id: 329, count: 21 }])).run).toBe(true);
        expect(stepDecision(cakes, bank([{ id: 329, count: 12 }, { id: 379, count: 10 }])).run).toBe(false);
        // Trout heals 7: a full repack of trout is below the sailing floor, so the cakes still come.
        expect(stepDecision(cakes, bank([{ id: 333, count: 318 }])).run).toBe(true);
        expect(stepDecision(cakes, view()).run).toBe(true);
    });

    test('smith-superheat-shop-99 buys Zaff\'s staff of fire and Lundail natures, and its bench case plays its steps', () => {
        const plan = planSmithFurnaceLoop({ xpNow: SUPERHEAT_SHOP_FROM_XP, barsHave: 0, oresHave: 0, reserveIronBars: 119, superheat: true, ironArrowTarget: IRON_ARROW_GOAL });
        expect(SUPERHEAT_SHOP_NATURES).toBe(plan.ironBarsToSmelt);
        expect(plan.ironOresNeeded).toBe(plan.ironBarsToSmelt);
        const spec = PLAN_ROWS['smith-superheat-shop-99'] as { fundingBank?: unknown; steps: RowStep[] };
        expect(spec.fundingBank).toBe('nearest');
        const [lundail, staff, smith] = spec.steps;
        expect(spec.steps).toHaveLength(3);
        // No Magic Guild step: the row needs no Magic 66.
        expect(spec.steps.some(s => /magic_guild|magic splash/.test(s.text))).toBe(false);
        const parsed = parseStep(staff!.text);
        expect([parsed.env.ITEMS, parsed.env.STOCK_TARGET, parsed.args.slice(0, 2)]).toEqual(['^Staff.of.fire$', '1', ['shop-buy', 'zaff']]);
        expect(Number(parsed.env.OFFLINE_WAIT_TICKS)).toBeGreaterThan(0);
        expect(staff!.skipIfOwnedIds).toEqual(FIRE_STAVES);
        // The staff trip runs only when the Lundail step left natures enough to pay for it.
        const bank = (natures: number) => parseStatusView({ name: 'Solo', bank: [{ id: 995, name: 'Coins', count: 9000 }, { id: 561, name: 'Nature rune', count: natures }] }, 'Solo');
        expect(stepDecision(staff!, bank(0)).run).toBe(false);
        expect(stepDecision(staff!, bank(LUNDAIL_TOPUP_MIN - 1)).run).toBe(false);
        expect(stepDecision(staff!, bank(LUNDAIL_TOPUP_MIN)).run).toBe(true);
        // Without a bank read the Lundail step leaves the whole shelf and buys none.
        expect(parseStep(lundail!.text).script).toBe('scripts/route/lundail-laws.ts');
        expect(parseStep(lundail!.text).env).toMatchObject({ NATURES_TOTAL: String(SUPERHEAT_SHOP_NATURES), NATURES_LEAVE: '250' });
        expect(parseStep(smith!.text).env).toMatchObject({ SUPERHEAT: '1', IRON_ARROW_TARGET: String(IRON_ARROW_GOAL) });
        expect(smith!.trains).toEqual({ skill: 'Smithing', level: 99 });
        // The bench plays the steps with the count HaggisIron's order leaves, from Smithing 87, whose XP needs the plan's bars.
        const bench = buildSkillerAndWorkerCases().find(c => c.key === 'extra:smith-superheat-shop-99')!;
        expect(bench.scriptArgs).toEqual(spec.steps.map(s => s.text.replace(/\bNATURES_LEAVE=250\b/, 'NATURES_LEAVE=130')));
        expect(planSmithFurnaceLoop({ xpNow: xpForLevel(bench.presetConfig!.skills!.Smithing!), barsHave: 0, oresHave: 0, superheat: true, ironArrowTarget: IRON_ARROW_GOAL }).ironBarsToSmelt).toBe(SUPERHEAT_SHOP_NATURES);
    });

    test('at Smithing 99 the Superheat row skips every step with no bank pass: IronKilt runs it after its smith rows', () => {
        const spec = PLAN_ROWS['smith-superheat-shop-99'] as { steps: RowStep[] };
        // IronKilt's status at row 62: Smithing and Magic 99, 11 iron bars and 50 ore banked, a staff of fire, no natures.
        // Each step would run on these holdings alone: the bar reserve of 119 needs about 108 more bars.
        const at = (smithing: number) => parseStatusView({
            name: 'Solo', skills: [{ name: 'Smithing', xp: smithing }, { name: 'Magic', xp: XP_99 }],
            bank: [{ id: 995, name: 'Coins', count: 50_000 }, { id: 2351, name: 'Iron bar', count: 11 }, { id: 440, name: 'Iron ore', count: 50 },
                { id: 1387, name: 'Staff of fire', count: 1 }, { id: 561, name: 'Nature rune', count: 40 }],
        }, 'Solo')!;
        expect(spec.steps.map(st => stepDecision(st, at(XP_99)).run)).toEqual([false, false, false]);
        expect(rowIdle(spec.steps, at(XP_99))).toBe(true);
        // Below 99 the Lundail step and the smith step run (the staff step skips: a staff of fire is owned).
        expect(spec.steps.map(st => stepDecision(st, at(xpForLevel(87))).run)).toEqual([true, false, true]);
        expect(rowIdle(spec.steps, at(xpForLevel(87)))).toBe(false);
        // Each order holds the row once: before smith-iron-furnace for HaggisIron, after IronKilt's played rows.
        const haggis = loadIronmanAccountOrder('HaggisIron')!;
        expect(haggis.indexOf('smith-superheat-shop-99')).toBe(haggis.indexOf('smith-iron-furnace') - 1);
        const ironKilt = loadIronmanAccountOrder('IronKilt')!;
        expect(ironKilt.indexOf('smith-superheat-shop-99')).toBeGreaterThan(ironKilt.indexOf('smith-iron-furnace'));
    });

    test('Monkey Madness counts the banked crossing kit only with food, three casts and a known bank', () => {
        const kit = [[2357, 1], [1759, 1], [563, 3], [554, 3], [556, 9], [1891, 6], [329, 9]] as const;
        const view = parseStatusView({
            name: 'Solo', skills: [{ name: 'Hitpoints', xp: xpForLevel(76) }, { name: 'Magic', xp: xpForLevel(58) }],
            bank: kit.map(([id, count]) => ({ id, count })),
        }, 'Solo')!;
        const price = (v: typeof view) => purchaseCost('monkey-madness', 3885, v);
        expect(price(view)).toBe(7 * 212);
        expect(price({ ...view, bankObserved: false })).toBe(3885);
        expect(price({ ...view, startedQuests: new Set(['monkey madness']) })).toBe(3885);
        expect(price({ ...view, skills: { ...view.skills, Hitpoints: xpForLevel(37) } })).toBe(3885);
        for (const [id, count] of kit) {
            const meal = id === 1891 || id === 329;
            expect(price({ ...view, ownedCounts: new Map(view.ownedCounts).set(id, count - 1) })).toBe(meal ? 10 * 212 : 3885);
        }
        const fish = (count: number) => price({ ...view, ownedCounts: new Map(view.ownedCounts).set(1891, 0).set(329, count) });
        expect(fish(30)).toBe(10 * 212);
        expect(fish(12)).toBe(10 * 212);
        expect(fish(11)).toBe(3885);
        const route = { ...view, ownedCounts: new Map(view.ownedCounts).set(1891, 1).set(329, 32) };
        expect(price({ ...route, skills: { ...route.skills, Hitpoints: 195095 } })).toBe(2120);
        expect(price({ ...route, skills: { ...route.skills, Hitpoints: xpForLevel(74) } })).toBe(3885);
        expect(price({ ...view, ownedCounts: new Map(view.ownedCounts).set(1891, 0).set(333, 30) })).toBe(3885);
    });

    test('smith-iron-furnace at Smithing 99 with its bars and tips owned is idle: no step and no farm for a later row', () => {
        const spec = PLAN_ROWS['smith-iron-furnace'] as { steps: RowStep[] };
        // HaggisIron's status after plan-44-smith-superheat-shop-99: Smithing 999,372, 119 iron bars, 1,590 iron arrowtips,
        // 90 feathers, 43 coins, Thieving 99. purchaseCost prices arrows-own's arrows (Lowe's 1,500 and 90 Gerrant feathers)
        // and the 2,000 furnace reserve, which the knight farm pays with the qp-frem-ikov-misc floor.
        const at = (smithing: number, tips: number, bank = true) => parseStatusView({
            name: 'Solo', skills: [{ name: 'Smithing', xp: smithing }, { name: 'Thieving', xp: XP_99 }],
            inventory: [{ id: 995, name: 'Coins', count: 43 }],
            ...(bank ? { bank: [{ id: 2351, name: 'Iron bar', count: 119 }, { id: 40, name: 'Iron arrowtips', count: tips }, { id: 314, name: 'Feather', count: 90 }] } : {}),
        }, 'Solo')!;
        const haggis = at(999_372, IRON_ARROW_GOAL);
        expect(stepDecision(spec.steps[0]!, haggis)).toMatchObject({ run: false });
        expect(stepDecision(spec.steps[0]!, haggis).why).toContain('outputs owned');
        expect(rowIdle(spec.steps, haggis)).toBe(true);
        // The same view without the idle gate would farm: Lowe's arrows to IRON_ARROW_GOAL and the row's coins.
        expect(purchaseCost('smith-iron-furnace', 10, haggis)).toBe(loweArrowCost(IRON_ARROW_GOAL) + 2000);
        // Work left: tips short at 99, or Smithing below 99, or no bank read. Each still runs and still farms its shortfall.
        for (const v of [at(999_372, IRON_ARROW_GOAL - 100), at(xpForLevel(90), IRON_ARROW_GOAL), at(999_372, IRON_ARROW_GOAL, false)]) {
            expect(stepDecision(spec.steps[0]!, v).run).toBe(true);
            expect(rowIdle(spec.steps, v)).toBe(false);
        }
        const short = at(999_372, IRON_ARROW_GOAL - 100);
        expect(coinFarmStep(purchaseCost('smith-iron-furnace', 10, short), short)).toMatchObject({ short: purchaseCost('smith-iron-furnace', 10, short) - 43 });
        // Arrows count with the tips: IRON_ARROW_GOAL arrows and no tips are the same output.
        const arrows = (count: number) => parseStatusView({ name: 'Solo', skills: [{ name: 'Smithing', xp: XP_99 }],
            bank: [{ id: 2351, name: 'Iron bar', count }, { id: 884, name: 'Iron arrow', count: IRON_ARROW_GOAL }] }, 'Solo')!;
        expect(rowIdle(spec.steps, arrows(14))).toBe(false);
        expect(rowIdle(spec.steps, arrows(17))).toBe(true);
    });

    test('late Superheat verifies the spent kit only after all consumers and an earlier Smithing finish', () => {
        const row = 'smith-superheat-shop-99';
        const history = ['smith-iron-furnace', 'arrows-own', 'qp-frem-ikov-misc', 'magic-curse-99', 'qp-troll-chain'];
        const verify = (order: string[]) => {
            const spec = planRowSpec(row, order);
            if (!spec || !('steps' in spec) || !spec.checkSaves) throw Error('missing Superheat save check');
            return spec.checkSaves;
        };
        const save = (bars = 1, arrows = 1136, level = 99) => ({
            version: 1, position: { x: 3185, z: 3436, level: 0 }, vars: {},
            skills: Array.from({ length: 20 }, (_, index) => ({ index, rawExperience: 0, xp: 0, level })),
            inventories: { 95: [{ slot: 0, id: 2351, count: bars }, { slot: 1, id: 884, count: arrows }] },
        });
        const late = verify([...history, row, 'rc-fire-yanille', 'slayer-99']);
        expect(() => late(save(), save(), '')).not.toThrow();
        expect(() => late(save(), save(0), '')).toThrow();
        expect(() => late(save(), save(1, 1135), '')).toThrow();
        expect(() => late(save(), save(1, 1136, 98), '')).toThrow();
        expect(() => late(save(1, 1136, 98), save(), '')).toThrow();
        for (const order of [[row, ...history], [...history.slice(0, -1), row, 'qp-troll-chain'], [row]]) {
            expect(() => verify(order)(save(), save(), '')).toThrow();
        }
    });

    test('the Superheat row buys one nature a bar it still makes, and the farm pays the staff and the capped natures', () => {
        // HaggisIron at row 40 in practice (route chain 50023135676 seed 7 at row 37): Smithing 573,122, 19 iron ore.
        const v = parseStatusView({
            name: 'Solo', skills: [{ name: 'Smithing', xp: 573_122 }, { name: 'Magic', xp: 100_525 }, { name: 'Thieving', xp: XP_99 }],
            bank: [{ id: 995, name: 'Coins', count: 7668 }, { id: 440, name: 'Iron ore', count: 19 }],
        }, 'Solo')!;
        const n = superheatNatures(v);
        expect(n).toBe(planSmithFurnaceLoop({ xpNow: 573_122, barsHave: 0, oresHave: 19, reserveIronBars: 119, superheat: true, ironArrowTarget: IRON_ARROW_GOAL }).ironBarsToSmelt);
        expect(n).toBeLessThan(SUPERHEAT_SHOP_NATURES);
        const spec = PLAN_ROWS['smith-superheat-shop-99'] as { steps: RowStep[] };
        // Other rows, other steps and a status with no bank read keep the plan's text.
        expect(superheatNatureStep('magic-alch-lundail', spec.steps[0]!, v)).toBe(spec.steps[0]!);
        expect(superheatNatureStep('smith-superheat-shop-99', spec.steps[1]!, v)).toBe(spec.steps[1]!);
        expect(superheatNatureStep('smith-superheat-shop-99', spec.steps[0]!, parseStatusView({ name: 'Solo', inventory: [] }, 'Solo'))).toBe(spec.steps[0]!);
        const price = (short: number) => lundailShelfCost(561, Math.min(short, 250 - superheatLundailLeaveNow(v)));
        expect(purchaseCost('smith-superheat-shop-99', 0, v)).toBe(ZAFF_FIRE_STAFF_PRICE + price(n));
        v.ownedCounts!.set(1387, 1);
        v.ownedCounts!.set(561, 100);
        expect(purchaseCost('smith-superheat-shop-99', 0, v)).toBe(price(n - 100));
        const zaff = PROFILES.zaff!;
        expect(ZAFF_FIRE_STAFF_PRICE).toBe(unitBound({ name: 'Staff of fire', baseCost: 1500 }, undefined, undefined, shopRules(zaff.npc, zaff.npcSpot)));
    });

    test('the Superheat row leaves on the Lundail shelf what the alch row needs beyond its restock', () => {
        // HaggisIron's order: the smith row 39, the alch row 48, about 49,000 planned ticks between them.
        const order = ['smith-superheat-shop-99', 'rune-axe', 'plague-city', 'magic-alch-lundail'];
        const ticks = (id: string) => ({ 'rune-axe': 30_000, 'plague-city': 12_000 } as Record<string, number>)[id];
        expect(lundailAlchCasts(100_950, 99)).toBe(250);
        // 42,000 ticks restock 140 natures, and the alch row needs a full shelf: leave 110.
        expect(superheatLundailLeave(100_950, order, 'smith-superheat-shop-99', ticks)).toBe(110);
        // No alch row after this one (or none at all): leave none.
        expect(superheatLundailLeave(100_950, ['magic-alch-lundail', ...order.slice(0, 3)], 'smith-superheat-shop-99', ticks)).toBe(0);
        // smith-iron-furnace after the Superheat row ends at Smithing 99, so its planned ticks restock nothing.
        expect(superheatLundailLeave(100_950, ['smith-superheat-shop-99', 'smith-iron-furnace', ...order.slice(1)], 'smith-superheat-shop-99', id => id === 'smith-iron-furnace' ? 12_655 : ticks(id))).toBe(110);
        // Adjacent rows: no restock, leave the whole need.
        expect(superheatLundailLeave(100_950, ['smith-superheat-shop-99', 'magic-alch-lundail'], 'smith-superheat-shop-99', ticks)).toBe(250);
        // Magic near 99: the alch row needs few natures.
        expect(superheatLundailLeave(990_000, ['smith-superheat-shop-99', 'magic-alch-lundail'], 'smith-superheat-shop-99', ticks)).toBe(lundailAlchCasts(990_000, 99));

        // The buy leaves the count on the shelf it finds: IronKilt left 78 (shop-seen 12-17 09:41), so leaving 130 buys none.
        expect(shopBuyAmount(685, 250, 130)).toBe(120);
        expect(shopBuyAmount(685, 78, 130)).toBe(0);
        expect(shopBuyAmount(40, 250, 130)).toBe(40);
        expect(lundailTopUpRoom(250 - LUNDAIL_TOPUP_MIN)).toBe(true);
        expect(lundailTopUpRoom(250 - LUNDAIL_TOPUP_MIN + 1)).toBe(false);

        const v = parseStatusView({
            name: 'Solo', skills: [{ name: 'Smithing', xp: 447_422 }, { name: 'Magic', xp: 100_950 }],
            bank: [{ id: 995, name: 'Coins', count: 9038 }, { id: 946, name: 'Knife', count: 1 }],
        }, 'Solo')!;
        const n = superheatNatures(v);
        const spec = PLAN_ROWS['smith-superheat-shop-99'] as { steps: RowStep[] };
        const top = superheatNatureStep('smith-superheat-shop-99', spec.steps[0]!, v, () => 87);
        expect(parseStep(top.text).env).toMatchObject({ NATURES_TOTAL: String(n), NATURES_LEAVE: '87' });
        // The step skips once the bank holds all but fewer than LUNDAIL_TOPUP_MIN of the natures.
        expect(top.skipIfOwnedIds).toEqual([561]);
        expect(top.skipIfOwnedMin).toBe(n - LUNDAIL_TOPUP_MIN + 1);
    });

    test('smith-superheat-shop-99 budgets Irksol rings and Lundail enchant runes when Ring of Forging applies', () => {
        const v = parseStatusView({
            name: 'Solo',
            skills: [{ name: 'Smithing', xp: 629_997 }, { name: 'Magic', xp: 192_062 }, { name: 'Thieving', xp: XP_99 }],
            quests: [{ name: 'Lost City', state: 'complete' }],
            bank: [
                { id: 995, name: 'Coins', count: 124 },
                { id: 772, name: 'Dramen staff', count: 1 },
                { id: 1601, name: 'Diamond', count: 5 },
                { id: 554, name: 'Fire rune', count: 3 },
                { id: 946, name: 'Knife', count: 1 },
            ],
        }, 'Solo')!;
        const spec = PLAN_ROWS['smith-superheat-shop-99'] as { steps: RowStep[] };
        const sup = forgingSupplyForRow(v, () => 250);
        expect(sup).toMatchObject({ use: true, ringsNeeded: 4, shortRings: 4, buyRubyRings: 4, needCosmics: 4, needFire: 21, needEarth: 1, needLaws: 2, needAirs: 6, irksolSpendCap: 4 * 1093 + 200 });
        expect(sup.runeCoins).toBe(lundailShelfCost(564, 4) + lundailShelfCost(554, 18) + lundailShelfCost(557, 1) + lundailShelfCost(563, 2) + lundailShelfCost(556, 6));
        const step = superheatNatureStep('smith-superheat-shop-99', spec.steps[0]!, v, () => 250);
        expect(parseStep(step.text).env).toMatchObject({ NATURES_LEAVE: '250', RUNES_HELD: '564:4,554:21,557:1,556:6' });
        // The 2 laws of the Lumbridge and Varrock Teleports: live NotHaggis came with no runes for them and walked.
        expect(parseStep(step.text).args[0]).toBe('2');
        expect(step.skipIfOwnedIds).toBeUndefined();
        expect(stepDecision(step, v).run).toBe(true);
        // Once cosmics + enchant fire runes are owned and the Lundail shelf is reserved (leave=250), skip the 326t empty Wilderness trip
        // even if 1 optional Lumbridge/Varrock teleport Earth or Fire rune is missing (smithing.ts falls back to Varrock Tele).
        v.ownedCounts!.set(564, 4);
        v.ownedCounts!.set(554, 20);
        v.ownedCounts!.set(557, 0);
        const stepNoEarth = superheatNatureStep('smith-superheat-shop-99', spec.steps[0]!, v, () => 250);
        expect(stepNoEarth.skipIfOwnedIds).toEqual([561]);
        expect(stepNoEarth.skipReason).toContain('leave=250');
        expect(stepDecision(stepNoEarth, v).run).toBe(false);
        expect(forgingSupplyForRow(v, () => 250).runeCoins).toBe(0);

        v.ownedCounts!.set(554, 21);
        v.ownedCounts!.set(557, 1);
        const stepOwned = superheatNatureStep('smith-superheat-shop-99', spec.steps[0]!, v, () => 250);
        expect(stepOwned.skipIfOwnedIds).toEqual([561]);
        expect(stepOwned.skipReason).toContain('leave=250');
        expect(stepDecision(stepOwned, v).run).toBe(false);
        expect(forgingSupplyForRow(v, () => 250).runeCoins).toBe(0);
    });

    test('every stage runs the row module and declares an output; quest points rise to 147 across 20 skills', () => {
        let qp = -1;
        for (const s of planStages()) {
            expect(s.kind).toBe('module');
            expect(s.script).toBe(PLAN_ROW_SCRIPT);
            expect(s.outputs.qpAtLeast).toBeGreaterThanOrEqual(qp);
            qp = s.outputs.qpAtLeast!;
        }
        expect(qp).toBe(147);
        // A skill the plan has taken to 99 stays in every later stage's outputs.
        let at99: string[] = [];
        for (const s of planStages()) {
            const now = [...(s.outputs.skillsAt99 ?? [])];
            for (const skill of at99) expect(now).toContain(skill);
            at99 = now;
        }
        expect(at99).toHaveLength(20);
        expect(at99).toContain('Slayer');
    });

    test('the Runecraft loop follows its talisman, closes the last trained skill but Slayer, and keeps laws for later rows', () => {
        const stages = planStages();
        const finish = stages.filter(s => {
            const spec = planRowInfo(s.id)!.spec;
            return !('gap' in spec) && spec.steps.some(step => step.text.includes('rc-body-loop.ts 99'));
        });
        expect(finish).toHaveLength(1);
        expect(finish[0]!.id).toMatch(/-rc-fire-yanille$/);
        expect(finish[0]!.outputs.skillsAt99).toHaveLength(19);
        expect(finish[0]!.outputs.qpAtLeast).toBe(147);
    });

    test('all three live Ironman accounts resolve 79 production stages with qp-fenkenstrain + slayer-99, 0 guard errors, and preserved resume prefixes', () => {
        const prevAcc = process.env[PLAN_ACCOUNT_ENV];
        const prevPub = process.env.IRONMAN_PUBLIC_PLAN;
        const mkPassed = (passed: ReturnType<typeof planStages>, account: string): KeyedState => ({
            account,
            alt: 'Mightyrod',
            stages: Object.fromEntries(passed.map(st => [st.id, {
                status: 'passed' as const,
                attempts: 1,
                receipt: { stage: st.id, account, alt: st.needsAlt ? 'Mightyrod' : null, source: { sha: 'a'.repeat(40), dirty: [] }, exitCode: 0, finishedAt: '2026-12-21T00:00:00.000Z', state: null, outputs: {}, evaluation: { pass: true, missing: [] }, pass: true },
            }])),
        });
        try {
            delete process.env.IRONMAN_PUBLIC_PLAN;
            for (const [account, passedRows, expectedFirstRemaining, expectedRemaining] of [
                ['MoreHaggis', 22, 'monkey-madness', 56],
                ['HaggisIron', 68, 'qp-fenkenstrain', 10],
                ['IronKilt', 76, 'qp-fenkenstrain', 2],
            ] as const) {
                usePlanAccount(account);
                const ord = planOrder();
                const stages = planStages();
                const sched = accountPlanSchedule(account);
                expect(ord).toHaveLength(78);
                expect(stages).toHaveLength(79);
                expect(ord).toContain('qp-fenkenstrain');
                expect(ord).toContain('slayer-99');
                expect(sched.boards).toHaveLength(22);
                expect(sched.unfinishedBoards).toBe(0);
                expect(sched.qp).toBe(147);
                expect(stages.at(-1)!.outputs.qpAtLeast).toBe(147);
                expect(stages.at(-1)!.outputs.skillsAt99).toHaveLength(20);
                expect(stages.at(-1)!.outputs.skillsAt99).toContain('Slayer');
                expect(planGaps()).toEqual([]);
                for (const st of stages) assertStageGuards(stageProfile(st, {}));
                // Played prefix preserved; remaining stages include both qp-fenkenstrain and slayer-99.
                const remaining = resumeStages(stages, mkPassed(stages.slice(0, passedRows + 1), account), account, 'Mightyrod');
                expect(remaining).toHaveLength(expectedRemaining);
                expect(remaining[0]!.args?.[1]).toBe(expectedFirstRemaining);
                const remRows = remaining.map(s => s.args?.[1]);
                expect(remRows).toContain('qp-fenkenstrain');
                expect(remRows).toContain('slayer-99');
            }
            // MoreHaggis runs shilo-village and qp-morytania-chain before qp-fenkenstrain, so Fenkenstrain wire/bar batching applies without IRONMAN_PUBLIC_PLAN.
            usePlanAccount('MoreHaggis');
            const morySpec = planRowInfo(planStageForRow('qp-morytania-chain')!.id)!.spec;
            expect('steps' in morySpec && morySpec.steps[1]!.text).toBe('scripts/route/morytania-prep.ts fenk');
            const shiloSpec = planRowInfo(planStageForRow('shilo-village')!.id)!.spec;
            expect('steps' in shiloSpec && shiloSpec.steps.some(s => s.text === 'scripts/route/bronze-wire.ts 4' && s.skipIfOwnedMin === 4)).toBe(true);
            // Practice-only live-runner guard stays intact.
            expect(readFileSync(resolve(ROOT, 'scripts/ironman-live-run/live-runner.ts'), 'utf8'))
                .toContain("if (process.env.IRONMAN_PUBLIC_PLAN) throw Error('Public route rehearsals are practice only')");
        } finally {
            if (prevAcc === undefined) delete process.env[PLAN_ACCOUNT_ENV];
            else process.env[PLAN_ACCOUNT_ENV] = prevAcc;
            if (prevPub === undefined) delete process.env.IRONMAN_PUBLIC_PLAN;
            else process.env.IRONMAN_PUBLIC_PLAN = prevPub;
        }
    });

    test('the Slayer row plays One Small Favour from level 30 before the tasks, and only with its three quests', () => {
        const row = planRowInfo(planStageForRow('slayer-99')!.id)!.spec;
        const steps = 'steps' in row ? row.steps : [];
        expect(steps.map(s => s.text).slice(-4)).toEqual(['scripts/route/slayer-training.ts 30', FAVOUR_STEP_TEXT, SLAYER_LAW_STEP, 'scripts/route/slayer-training.ts 99']);
        const favour = steps.find(s => s.text === FAVOUR_STEP_TEXT)!, quests = favour.needsQuests!;
        const view = (done: readonly string[], xp: number) => ({ skills: { Slayer: xp }, completeQuests: new Set(done.map(q => q.toLowerCase())), startedQuests: new Set<string>(), coins: 0 }) as never;
        expect(stepDecision(favour, view(quests, 195_120)).run).toBe(true);
        expect(stepDecision(favour, view(quests.slice(1), 195_120))).toEqual({ run: false, why: `needs ${quests[0]}` });
        // A finished quest alone does not skip the step: a lamp can be left.
        expect(stepDecision(favour, view([...quests, 'One Small Favour'], 195_120)).run).toBe(true);
        expect(stepDecision(favour, view(quests, XP_99)).run).toBe(false);
        // The row stays a skill row, so the runner gives the Slayer training its eat guard back after the quest worker.
        expect(stageUsesQuest(planStageForRow('slayer-99')!)).toBe(false);
        const names = new Set(questDefinitions().map(q => q.name));
        expect(quests.filter(q => !names.has(q))).toEqual([]);
        const order = planStages().map(s => s.id.replace(/^plan-\d+-/, ''));
        for (const r of ['rune-mysteries', 'druidic-ritual', 'shilo-village']) expect(order.indexOf(r)).toBeLessThan(order.indexOf('slayer-99'));
    });

    test('every step names a script on disk, a real quest, and never trains past the row target or 99', () => {
        const questNames = new Set(questDefinitions().map(q => q.name));
        for (const s of planStages()) {
            const info = planRowInfo(s.id)!;
            if ('gap' in info.spec) { expect(info.spec.gap.length).toBeGreaterThan(20); continue; }
            for (const step of info.spec.steps) {
                const st = parseStep(step.text);
                expect(existsSync(resolve(ROOT, st.script))).toBe(true);
                if (step.quest) expect(questNames.has(step.quest)).toBe(true);
                if (step.trains) {
                    expect(step.trains.level).toBeLessThanOrEqual(99);
                    if (info.train) expect(step.trains.level).toBeLessThanOrEqual(info.train.level);
                }
            }
        }
        // Thieving runs only in the knight-coins stint and thieve-knights (99); other rows farm coins through coinFarmStep.
        const thieving = planStages().filter(s => {
            const spec = planRowInfo(s.id)!.spec;
            return 'steps' in spec && spec.steps.some(st => /thieving/.test(st.text));
        }).map(s => s.args![1]);
        expect(thieving.sort()).toEqual(['knight-coins', 'thieve-knights']);
        expect((PLAN_ROWS['knight-coins'] as { steps: { text: string }[] }).steps[1]!.text).toContain('TARGET_COINS=');
        expect((PLAN_ROWS['thieve-knights'] as { steps: { text: string }[] }).steps[0]!.text).toContain('TARGET_LEVEL=99');
    });

    test("strict sweeps leave the stocked elemental and body rune shelves to the shop record; mind, chaos and death stay empty", () => {
        for (const id of [554, 555, 556, 557, 559]) expect(STRICT_SWEEP_EMPTY_IDS).not.toContain(id);
        for (const id of [558, 560, 561, 562, 563, 564, 565, 566, 313, 314, 229, 227, 221, 882]) expect(STRICT_SWEEP_EMPTY_IDS).toContain(id);
        const waterfall = (PLAN_ROWS.waterfall as { steps: { text: string }[] }).steps.find(s => /aio-quester\.ts sweep waterfall\b/.test(s.text))!;
        expect(parseStep(waterfall.text).env.QUEST_SWEEP_EMPTY_SHOPS!.split(',').map(Number)).not.toContain(557);
    });

    test("strict sweep rows use STRICT_SWEEP_ENV and knight rows wrap retry-safe-stop with save checks", () => {
        const strictRows = ['dragon-slayer', 'fight-arena', 'grand-tree', 'holy-grail', 'knights-sword', 'merlins-crystal', 'monkey-madness', 'tourist-trap', 'tree-gnome-village',
            'vampire-slayer', 'waterfall', 'witchs-house'];
        for (const row of strictRows) {
            const spec = PLAN_ROWS[row]!;
            expect('steps' in spec).toBe(true);
            const steps = (spec as { steps: { text: string }[] }).steps;
            const sweepStep = steps.find(s => /aio-quester\.ts (?:sweep|mm)\b/.test(s.text))!;
            const parsed = parseStep(sweepStep.text);
            for (const kv of STRICT_SWEEP_ENV) {
                const eq = kv.indexOf('=');
                expect(parsed.env[kv.slice(0, eq)]).toBe(kv.slice(eq + 1));
            }
        }
        for (const row of ['knight-coins', 'thieve-knights']) {
            const spec = PLAN_ROWS[row] as { steps: { text: string }[]; checkSaves?: unknown };
            expect(parseStep(spec.steps[row === 'knight-coins' ? 1 : 0]!.text).script).toBe('scripts/route/retry-safe-stop.ts');
            expect(typeof spec.checkSaves).toBe('function');
        }
        for (const row of ['smith-15-unlock', 'fm-30-unlock', 'wc-3t-draynor', 'fm-willows', 'dragon-slayer']) {
            const spec = PLAN_ROWS[row] as { checkSaves?: unknown };
            expect(typeof spec.checkSaves).toBe('function');
        }
    });

    test('every planner row is wired into the practice route with zero gaps', () => {
        const gaps = planGaps();
        expect(gaps).toEqual([]);
        expect(IRONMAN_PLAN_STAGES.segments.flatMap(s => s.rows ?? [s.id])).toEqual(rows());
        expect(planRouteSegments({ perRow: true })[1]!.args).toEqual([
            '--script',
            PLAN_ROW_SCRIPT,
            '--row',
            loadIronmanSeeds('realistic')[0]![0]!,
        ]);
    });

    test('magic-curse-shop-99 buys the 66-99 Curse runes, waits logged out on an empty shelf, and its bench case plays its steps', () => {
        const curse = splashPlanFor66();
        expect(CURSE_SHOP_BODY).toBe(curse.body);
        const spec = PLAN_ROWS['magic-curse-shop-99'] as { steps: { text: string; trains?: { skill: string; level: number } }[] };
        const [body, water, splash] = spec.steps;
        for (const [step, item, n] of [[body!, 'Body', curse.body], [water!, 'Water', curse.water]] as const) {
            const parsed = parseStep(step.text);
            expect(parsed.env.ITEMS).toBe(`^${item}.rune$`);
            expect(parsed.env.STOCK_TARGET).toBe(String(n));
            expect(Number(parsed.env.OFFLINE_WAIT_TICKS)).toBeGreaterThan(0);
            expect(parsed.args.slice(0, 2)).toEqual(['shop-buy', 'magic_guild_elemental']);
        }
        expect(splash!.trains).toEqual({ skill: 'Magic', level: 99 });
        const bench = buildSkillerAndWorkerCases().find(c => c.key === 'extra:magic-curse-shop-99')!;
        expect(bench.scriptArgs).toEqual(spec.steps.map(s => s.text));
    });

    test('magic-firebolt-shop-99 buys the staff and the 66-99 Fire Bolt runes, casts them banked into the cow field, and own-curse trains the rest', () => {
        expect(FIREBOLT_SHOP_CASTS).toBe(castsToLevel(xpForLevel(66), 99, FIREBOLT_COW_XP));
        expect(FIREBOLT_SHOP_CASTS).toBe(1170);
        // The superheat row's 794 nature runes cost 70,030 coins in a live run: the same span formula.
        expect(magicGuildSpend(20, 794)).toBe(71_000);
        const spec = PLAN_ROWS['magic-firebolt-shop-99'] as { steps: RowStep[] };
        const [staff, chaos, air, cast, rest] = spec.steps;
        expect(staff!.skipIfOwnedIds).toEqual([1387, 1393, 1401]);
        for (const [step, item, n, shop] of [[staff!, 'Staff.of.fire', 1, 'magic_guild'], [chaos!, 'Chaos.rune', 1170, 'magic_guild_elemental'], [air!, 'Air.rune', 3510, 'magic_guild']] as const) {
            const parsed = parseStep(step.text);
            expect(parsed.env.ITEMS).toBe(`^${item}$`);
            expect(parsed.env.STOCK_TARGET).toBe(String(n));
            expect(Number(parsed.env.OFFLINE_WAIT_TICKS)).toBeGreaterThan(0);
            expect(parsed.args.slice(0, 2)).toEqual(['shop-buy', shop]);
        }
        expect(parseStep(chaos!.text).env.MAX_SPEND).toBe('87000');
        expect(parseStep(air!.text).env.MAX_SPEND).toBe('79000');
        const castStep = parseStep(cast!.text);
        expect(castStep.env.NPC_SITE).toBe('ardougne-cows');
        expect(castStep.env.UNTIL_LEVEL).toBe('99');
        // The staff buy skips on an owned fire battlestaff or mystic fire staff; the cast step needs MEMBERS=1 to wield them.
        expect(castStep.env.MEMBERS).toBe('1');
        expect(cast!.trains).toEqual({ skill: 'Magic', level: 99 });
        expect(rest!.text).toBe('scripts/aio-skiller.ts magic own-curse 99 60000');
        expect(rest!.trains).toEqual({ skill: 'Magic', level: 99 });
        const bench = buildSkillerAndWorkerCases().find(c => c.key === 'extra:magic-firebolt-shop-99-cast')!;
        expect(bench.scriptArgs).toEqual([FIREBOLT_CAST_STEP]);
    });

    test('--plan picks the optimized stage table; run-module finds a plan stage by its --row arguments', () => {
        expect(parseStagePlan([])).toBe('optimized');
        expect(parseStagePlan(['--plan', 'optimized'])).toBe('optimized');
        expect(() => parseStagePlan(['--plan', 'guide'])).toThrow(/optimized/);
        expect(() => parseStagePlan(['--plan', 'other'])).toThrow(/optimized/);
        expect(stageTable('optimized')).toBe(planStages());
        const tables = allStageTables();
        const argv = ['--script', PLAN_ROW_SCRIPT, '--account', 'A', '--row', 'restless-ghost'];
        expect(stageForScript(ROOT, PLAN_ROW_SCRIPT, {}, argv, tables)?.id).toMatch(/^plan-\d{2}-restless-ghost$/);
        expect(stageForScript(ROOT, PLAN_ROW_SCRIPT, {}, ['--row', 'nope'], tables)).toBeUndefined();
    });
});

describe('planner row receipts', () => {
    const state = (o: Partial<StageState>): StageState => ({ qp: 0, completedQuests: 0, skills: {}, source: 'STAGE_STATE', ...o });

    test('a quest row passes only with its quests complete in the state', () => {
        // The quest points and the skills at 99 of the rows before it in the plan, and its own quest point.
        const ghost = planStages().find(s => s.id.endsWith('-restless-ghost'))!;
        const qp = ghost.outputs.qpAtLeast!;
        expect(qp).toBeGreaterThanOrEqual(1);
        const skills = Object.fromEntries((ghost.outputs.skillsAt99 ?? []).map(k => [k, XP_99]));
        expect(evaluateStage(ghost, state({ qp, skills })).missing).toEqual(['quest The Restless Ghost not complete']);
        expect(evaluateStage(ghost, state({ qp, skills, quests: ['The Restless Ghost'] })).pass).toBe(true);
        expect(evaluateStage(ghost, state({ qp: qp - 1, skills, quests: ['The Restless Ghost'] })).missing).toEqual([`qp ${qp - 1} < ${qp}`]);
    });

    // NotHaggis: the Lundail shelf held 138 natures of the 244 for Magic 99, so Watchtower's Magic XP ended 57,208 short.
    // The quest was done, so each retry of the stage failed the same way.
    test('a 99 that only side XP reaches warns until a row trains it or the plan ends', () => {
        const stages = planStages();
        const trains = (s: { id: string }) => planRowInfo(s.id)!.train;
        for (const [i, s] of stages.entries()) for (const skill of s.outputs.side99 ?? []) {
            expect(s.outputs.skillsAt99).toContain(skill);
            const doneAt = stages.findIndex(x => x.outputs.skillsAt99?.includes(skill));
            expect(stages.slice(doneAt, i + 1).some(x => trains(x)?.skill === skill && trains(x)?.level === 99)).toBe(false);
        }
        expect(stages.at(-1)!.outputs.side99).toBeUndefined();
        const troll = stages.find(s => s.outputs.side99?.includes('Agility'))!;
        const skills = Object.fromEntries((troll.outputs.skillsAt99 ?? []).map(k => [k, XP_99]));
        const base = { qp: troll.outputs.qpAtLeast!, quests: [...troll.outputs.questsComplete ?? []] };
        expect(evaluateStage(troll, state({ ...base, skills: { ...skills, Agility: 941_250 } })))
            .toEqual({ pass: true, missing: [], short: [`Agility 941250 < ${XP_99}`] });
        // A skill that a row trained to 99 fails the stage as before, and the last stage needs all 20.
        expect(evaluateStage(troll, state({ ...base, skills: { ...skills, Mining: 941_250 } })).pass).toBe(false);
        const last = stages.at(-1)!;
        const all = Object.fromEntries(last.outputs.skillsAt99!.map(k => [k, XP_99]));
        expect(evaluateStage(last, state({ qp: 147, quests: [...last.outputs.questsComplete ?? []], skills: { ...all, Agility: 941_250 } })).missing).toEqual([`Agility 941250 < ${XP_99}`]);
    });

    test('a level row checks this server\'s XP curve; an item row checks the items held', () => {
        const fletch = planStages().find(s => s.id.endsWith('fletch-10-unlock'))!;
        // The rows before it in the plan: their quest points and their skills at 99.
        const base = { qp: fletch.outputs.qpAtLeast ?? 0, skills: Object.fromEntries((fletch.outputs.skillsAt99 ?? []).map(k => [k, XP_99])) };
        expect(evaluateStage(fletch, state({ ...base, skills: { ...base.skills, Fletching: xpForLevel(10) } })).pass).toBe(true);
        expect(evaluateStage(fletch, state({ ...base, skills: { ...base.skills, Fletching: xpForLevel(10) - 1 } })).pass).toBe(false);
        const water = planStages().find(s => s.id.endsWith('water-talisman'))!;
        expect(water.outputs.itemsHeld).toEqual(['Water talisman']);
        const skills = Object.fromEntries((water.outputs.skillsAt99 ?? []).map(k => [k, XP_99]));
        expect(evaluateStage(water, state({ qp: 145, skills, items: { 'water talisman': 1 } })).pass).toBe(true);
        expect(evaluateStage(water, state({ qp: 145, skills, items: {} })).missing).toEqual(['item Water talisman not held']);
    });

    test('practice requires a passing receipt, matching guards and real logout without emergency stops', () => {
        const stage = planStages()[1]!;
        const ok = 'STAGE_RECEIPT ' + JSON.stringify({ stage: stage.id, pass: true, evaluation: { pass: true, missing: [] } });
        const done = 'PLAN_ROW_DONE ' + JSON.stringify({ stage: stage.id, ran: 0, workers: 0, profile: stageProfile(stage, {}) });
        const log = `IRONMAN_STAGE_GUARDS ${JSON.stringify(STAGE_GUARDS)}\n  | LOGOUT logged-out\n${done}\n${ok}\nLOGOUT logged-out\n`;
        expect(planReceiptPassed(log, stage.id)).toBe(true);
        expect(planReceiptPassed(log, 'plan-02-restless-ghost')).toBe(false);
        expect(planReceiptPassed(log.replace('"pass":true,"evaluation"', '"pass":false,"evaluation"'), stage.id)).toBe(false);
        for (const bad of ['SESSION_HANDOFF deferred=1', 'LOGOUT timeout logged-out', 'HP_FLOOR escape hp=8/10\nLOGOUT logged-out']) {
            expect(planReceiptPassed(log.replace(/^LOGOUT logged-out/m, bad), stage.id)).toBe(false);
        }
        expect(planReceiptPassed(log.replace('"FLEE_GUARD":"1"', '"FLEE_GUARD":"0"'), stage.id)).toBe(false);
        expect(planReceiptPassed('RESULT ok', stage.id)).toBe(false);
    });
});

describe('the row runner rules', () => {
    test('a pack shortfall does not trigger a knight trip with sufficient observed bank coins', () => {
        const v = parseStatusView({name:'Iron', inventory:[{id:995,count:38}], bank:[{id:995,count:22000}]}, 'Iron');
        expect(v?.coins).toBe(22038);
        expect(coinFarmStep(595, v)).toBeNull();
    });
    test('the status row gives skills, complete quests and coins for its own account only', () => {
        const raw = {
            name: 'Abc', skills: [{ name: 'Thieving', xp: 5 }], quests: [{ name: 'Sheep Shearer', state: 'complete' }, { name: 'Imp Catcher', state: 'started' }],
            inventory: [{ name: 'Coins', count: 40 }], bank: [{ name: 'Coins', count: 2 }, { name: 'Shears', count: 1 }],
        };
        const v = parseStatusView(raw, 'abc')!;
        expect(v.skills).toEqual({ Thieving: 5 });
        expect([...v.completeQuests]).toEqual(['sheep shearer']);
        expect(v.coins).toBe(42);
        expect(parseStatusView(raw, 'Other')).toBeNull();
    });

    test('at Magic 99 the Curse rows and the rows that supply them skip with no bank pass and no coin farm', () => {
        const steps = (row: string) => (PLAN_ROWS[row] as { steps: RowStep[] }).steps;
        const feeders = ['curse-kit', 'water-talisman'];
        const at = (magic: number) => view({ skills: { Magic: magic }, coins: 0, bankObserved: true });
        for (const row of [...feeders, 'magic-66-curse', 'magic-curse-99']) expect([row, rowIdle(steps(row), at(XP_99))]).toEqual([row, true]);
        // Below 99 the feeders still run: magic-curse-99 casts the runes their talismans and staff make.
        for (const row of feeders) expect([row, rowIdle(steps(row), at(xpForLevel(70)))]).toEqual([row, false]);
        expect(rowIdle(steps('magic-66-curse'), at(xpForLevel(70)))).toBe(true);
        expect(rowIdle(steps('magic-curse-99'), at(xpForLevel(70)))).toBe(false);
        // A new account (no status) and a row with a step that trains nothing run as before.
        expect(rowIdle(steps('curse-kit'), null)).toBe(false);
        expect(rowIdle(steps('magic-alch-lundail'), at(XP_99))).toBe(false);
        expect(stepDecision(steps('water-talisman')[0]!, at(XP_99)).why).toContain('nothing left to supply');
        // The body talisman follows Runecraft: Magic 99 leaves its row, and Runecraft 99 ends it.
        expect(rowIdle(steps('body-talisman'), at(XP_99))).toBe(false);
        expect(rowIdle(steps('body-talisman'), view({ skills: { Runecraft: XP_99 }, coins: 0, bankObserved: true }))).toBe(true);
    });

    test('a saved order with 15,565 Fletching XP uses banked willow before the level 40 longbow', () => {
        const row = 'fletch-banked-willows';
        const order = ['arrows-own', row, 'fletch-willow', 'fletch-40-unlock'];
        const spec = planRowSpec(row, order) as { steps: RowStep[] };
        const short = spec.steps.find(s => s.text.includes('cut-bow:unstrung_willow_shortbow'))!;
        expect(short).toBeDefined();
        const wants = (xp: number) => stepDecision(short, view({ skills: { Fletching: xp } })).run;
        expect(wants(15565)).toBe(true);
        expect(wants(xpForLevel(40))).toBe(false);
        expect(wants(xpForLevel(35) - 1)).toBe(false);
        expect(spec.steps.at(-1)?.text).toContain('cut-bow:unstrung_willow_longbow');
        expect(planRowSpec(row, ['fletch-40-unlock', row])).toEqual(PLAN_ROWS[row]);
    });

    test('quest XP unlocks law crafting without supplying the Runecraft loop kit', async () => {
        const { runecraftGuildStep } = await import('./plan-row-live');
        const step = (PLAN_ROWS['rc-fire-yanille'] as { steps: RowStep[] }).steps[0]!;
        const saved = (xp: number, owned: [number, number][]) => ({
            ...view({ skills: { Runecraft: xp }, coins: 0, bankObserved: true })!, ownedCounts: new Map(owned),
        });
        const bare = saved(68175, [[563, 5]]);
        const shop = runecraftGuildStep(step, bare);
        expect(stepDecision(shop, bare).run).toBe(true);
        expect(shop.text).toContain('LAWS=0 WATER_STAFF=1 RUNES_HELD=555:40,556:620,561:1');
        expect(purchaseCost('rc-fire-yanille', 21_000, bare)).toBe(1_500 + 40 * 24 + 9_630 + 20);
        const restart = saved(68175, [[1383, 1], [556, 300]]);
        expect(stepDecision(runecraftGuildStep(step, restart), restart).run).toBe(false);
        const done = saved(XP_99, []);
        expect(stepDecision(runecraftGuildStep(step, done), done).run).toBe(false);
        expect(runecraftGuildStep(step, saved(xpForLevel(54) - 1, []))).toBe(step);
        // The shelf sold two laws, and the loop stopped after its first trip: no second visit, and no coins to farm for one.
        const lawless = saved(2_875, [[1383, 1], [555, 32], [556, 640], [561, 1]]);
        expect(stepDecision(runecraftGuildStep(step, lawless), lawless).run).toBe(false);
        expect(purchaseCost('rc-fire-yanille', 21_000, lawless)).toBe(0);
        const unstarted = saved(0, [[1383, 1], [556, 640]]);
        expect(stepDecision(runecraftGuildStep(step, unstarted), unstarted).run).toBe(true);
    });

    test('the Runecraft row prices the runes that the bank lacks, and its laws only below level 54', () => {
        const cost = (runecraft: number, owned: [number, number][]) =>
            purchaseCost('rc-fire-yanille', 21_000, { ...view({ skills: { Runecraft: xpForLevel(runecraft) }, coins: 0, bankObserved: true })!, ownedCounts: new Map(owned) });
        // The nature rune sells the rune pickaxe before the Slayer row.
        expect(cost(1, [])).toBe(1_500 + 40 * 24 + 9_630 + 36 * 240 + 20);
        expect(cost(1, [[1383, 1], [555, 40], [556, 620], [561, 1], [563, 20]])).toBe(16 * 240);
        const thin = { ...view({ skills: {}, coins: 0, bankObserved: true })!, ownedCounts: new Map([[1383, 1], [555, 40], [556, 150], [561, 1], [563, 36]]), guildShelf: { 556: 2838 } };
        expect(purchaseCost('rc-fire-yanille', 21_000, thin)).toBe(8_823);
        expect(cost(54, [[1383, 1], [555, 17], [556, 300]])).toBe(0);
        // rc-body-loop.ts reads its settings from the arguments: a bare NAME=value goes to the environment.
        expect(parseStep((PLAN_ROWS['rc-fire-yanille'] as { steps: RowStep[] }).steps[1]!.text).args).toEqual(['99', 'CAP=80000', 'KEEP_LAWS=100']);
    });

    test('a step is skipped when its quest is complete or its skill is at its level', () => {
        const knights = { text: 'scripts/aio-skiller.ts thieving knights TARGET_LEVEL=99', trains: { skill: 'Thieving', level: 99 } };
        expect(stepDecision(knights, null).run).toBe(true);
        expect(stepDecision(knights, view({ skills: { Thieving: XP_99 - 1 } })).run).toBe(true);
        expect(stepDecision(knights, view({ skills: { Thieving: XP_99 } })).run).toBe(false);
        expect(stepDecision(knights, view({ skills: { Thieving: 14_760_000 } })).run).toBe(false);
        const ghost = { text: 'scripts/generated/quest-priest.ts', quest: 'The Restless Ghost' };
        expect(stepDecision(ghost, view({ completeQuests: new Set(['the restless ghost']) })).run).toBe(false);
        expect(stepDecision(ghost, view()).run).toBe(true);
    });

    test('the lundail-runes row buys the teleport runes at Lundail, for an account that can cast the teleports', () => {
        const [trip] = (PLAN_ROWS['lundail-runes'] as { steps: RowStep[] }).steps;
        expect(trip).toEqual({ ...LUNDAIL_FLOAT_STEP, skipIfQuest: 'Regicide' });
        // After Regicide (its prep bought the float on the regicide Lundail visit) the row makes no trip, whatever laws
        // are left: IronKilt completed Regicide live before its plan put this row ahead of the qp-*-late rows.
        expect(stepDecision(trip!, view({ skills: { Magic: XP_99 }, completeQuests: new Set(['regicide']) }))).toEqual({ run: false, why: 'Regicide complete' });
        // The skip quest is no output of the row: HaggisIron's row 31 comes before Regicide (route chain run
        // 50028066411 s7: "outputs not met: quest Regicide not complete" when the step named it as its quest).
        expect(planStageForRow('lundail-runes')!.outputs.questsComplete).toBeUndefined();
        // The qp-*-late sweeps cast teleports on these runes (route chain run 50074382764), so every account order runs
        // the row before them.
        const ironKilt = loadIronmanAccountOrder('IronKilt')!;
        for (const late of ['qp-free-late', 'qp-early-late', 'qp-mid-late']) expect(ironKilt.indexOf('lundail-runes')).toBeLessThan(ironKilt.indexOf(late));
        // HaggisIron runs it at row 31, before Regicide.
        const haggis = loadIronmanAccountOrder('HaggisIron')!;
        expect(haggis.indexOf('lundail-runes')).toBe(30);
        expect(haggis.indexOf('lundail-runes')).toBeLessThan(haggis.indexOf('regicide'));
        expect((PLAN_ROWS['shilo-village'] as { steps: RowStep[] }).steps[0]!.text).toContain('bronze-wire.ts');
        // The teleport float (24 laws, 107 airs), craft-flax's 62 Telekinetic Grab casts, and smith-superheat-shop-99's forging/teleport runes.
        expect(LUNDAIL_FLOAT_STEP.text).toBe('scripts/route/lundail-laws.ts 86 RUNES_HELD=554:43,555:20,556:200,557:13,564:4');
        // Lundail stocks 200 of each. The waters cover the Falador Teleports up to Heroes' Quest: 7 before Holy Grail, 3 in it.
        for (const id of [554, 555, 556, 557] as const) expect(LUNDAIL_ROW_BUY.held[id]).toBeLessThanOrEqual(LUNDAIL_SHELF[id]!.base);
        expect(LUNDAIL_ROW_BUY.held[555]).toBeGreaterThanOrEqual(7 + 3 + heroTeleportBill()[555]!);
        // Live runs cast 18 fires between this row and the forging row, which needs 20.
        expect(LUNDAIL_ROW_BUY.held[554] - 18).toBeGreaterThanOrEqual(20);
        expect(LUNDAIL_FLOAT).toEqual({ law: 24, held: { 556: 107, 554: 9, 555: 7, 557: 3 } });
        const at = (xp: number, laws = 0) => view({ skills: { Magic: xp }, ownedCounts: new Map([[563, laws]]), ownedIds: new Set(laws ? [563] : []) });
        // HaggisIron: Magic 65, no laws.
        expect(stepDecision(LUNDAIL_FLOAT_STEP, at(99_500)).run).toBe(true);
        // Below Varrock Teleport's Magic 25 the runes are no use.
        expect(stepDecision(LUNDAIL_FLOAT_STEP, at(xpForLevel(25) - 1))).toEqual({ run: false, why: `Magic ${xpForLevel(25) - 1} XP < level 25 (${xpForLevel(25)})` });
        expect(stepDecision(LUNDAIL_FLOAT_STEP, at(xpForLevel(25))).run).toBe(true);
        // Magic 25 to 44 has a consumer: The Grand Tree is open, for its 53,750 Magic XP alone gives level 45. FastHaggis
        // (Magic 44) makes the trip between sea-slug and grand-tree, both ends at Ardougne.
        expect(53_750).toBeGreaterThan(xpForLevel(45));
        const fast = loadIronmanAccountOrder('FastHaggis')!;
        for (const o of [fast, loadIronmanAccountOrder('HaggisAgain')!]) {
            expect(o.slice(o.indexOf('sea-slug'), o.indexOf('sea-slug') + 4)).toEqual(['sea-slug', 'lundail-runes', 'grand-tree', 'monkey-madness']);
        }
        // The held Grab laws leave the 5 casts of the two quests.
        expect(LUNDAIL_ROW_BUY.law - runeHolds('grand-tree', fast).lawrune!).toBeGreaterThanOrEqual(GRAND_TREE_CASTS + MM_VARROCK_CASTS);
        // A rerun after the trip holds the laws.
        expect(stepDecision(LUNDAIL_FLOAT_STEP, at(99_500, LUNDAIL_ROW_BUY.law - 1)).run).toBe(true);
        expect(stepDecision(LUNDAIL_FLOAT_STEP, at(99_500, LUNDAIL_ROW_BUY.law)).run).toBe(false);
    });

    test('a run with few laws buys them at the Guild before the quests at the middle of the route', () => {
        const [laws] = (PLAN_ROWS['qp-mid-skilling'] as { steps: RowStep[] }).steps;
        const at = (n: number, magic = 66) => view({ skills: { Magic: xpForLevel(magic) }, ownedCounts: new Map([[563, n]]), ownedIds: new Set(n ? [563] : []) });
        const visits = (v: ReturnType<typeof at>) => laws!.text.startsWith('scripts/route/guild-runes.ts ') && stepDecision(laws!, v).run;
        // An empty shelf at Lundail leaves the account under 12 laws. A normal purchase leaves 43.
        expect([visits(at(0)), visits(at(11)), visits(at(12)), visits(at(43))]).toEqual([true, true, false, false]);
        // The door of the Guild needs Magic 66.
        expect(visits(at(0, 65))).toBe(false);
        // The row has the coins of the visit before it starts.
        const cost = (n: number) => purchaseCost('qp-mid-skilling', 1_000, { ...at(n), bankObserved: true, guildLaws: 22 });
        expect(cost(43)).toBe(1_000);
        expect(cost(0)).toBeGreaterThan(1_000 + 22 * 200);
    });

    test('the kills of a fighter step for one drop miss it in fewer than 1 of 100,000 runs', () => {
        const drops = JSON.parse(readFileSync(new URL('../../knowledge/drops.json', import.meta.url), 'utf8')) as { trigger: string; rolls: { item: string; chance: number }[] }[];
        const chance = drops.find(d => d.trigger === '_guard')!.rolls.find(r => r.item === 'body_talisman')!.chance;
        const [guards] = (PLAN_ROWS['body-talisman'] as { steps: RowStep[] }).steps, kills = Number(/ardougne_guard .*MAX_KILLS=(\d+) "UNTIL_ITEM=body talisman"/.exec(guards!.text)?.[1]);
        expect((1 - chance) ** kills).toBeLessThan(1 / 100_000);
    });

    test('Heroes\' Quest starts with a second Guild visit when the laws ran out, and never inside the quest', () => {
        const [laws] = (PLAN_ROWS['heroes-quest'] as { steps: RowStep[] }).steps;
        expect(laws).toBe(HERO_LAW_STEP);
        const at = (n: number, started: string[] = []) => view({ skills: { Magic: xpForLevel(68) }, ownedCounts: new Map([[563, n]]), ownedIds: new Set([563]), startedQuests: new Set(started) });
        expect(stepDecision(laws!, at(0)).run).toBe(true);
        expect(stepDecision(laws!, at(HERO_TELEPORT_LAWS)).run).toBe(false);
        expect(stepDecision(laws!, at(0, ["hero's quest"])).run).toBe(false);
        expect(stepDecision(laws!, { ...at(0), completeQuests: new Set(["hero's quest"]) }).run).toBe(false);
        // The knight farm of the row pays the laws at the price of the shelf.
        const cost = (n: number) => purchaseCost('heroes-quest', 99_999, { ...at(n), bankObserved: true, guildLaws: 20 });
        expect(cost(0) - cost(12)).toBeGreaterThan(12 * 200);
    });
    test('the glass row casts Telekinetic Grab with the laws the Lundail trip holds for it', () => {
        const spec = PLAN_ROWS['craft-flax'] as { steps: RowStep[] };
        expect(TELEGRAB_GLASS.law).toBeGreaterThan(0);
        const [runes, airs, glass] = spec.steps;
        // The Guild visit pays from 25 laws short and needs the door's Magic 66.
        const lawsAt = (n: number, magic: number) => view({ skills: { Magic: xpForLevel(magic), Crafting: 228_000 }, ownedCounts: new Map([[563, n]]), ownedIds: new Set([563]) });
        expect(runes).toBe(GLASS_RUNES_STEP);
        expect(stepDecision(runes!, lawsAt(37, 66)).run).toBe(true);
        expect(stepDecision(runes!, lawsAt(38, 66)).run).toBe(false);
        expect(stepDecision(runes!, lawsAt(0, 65)).run).toBe(false);
        // 134 laws on the live shelf cost 240 coins each: 29 of them save 240 ticks, less than the visit, and 62 still pay.
        // 803 laws cost 119 and up.
        const shelf = (laws: number, guildLaws: number) => ({ ...lawsAt(laws, 66), guildLaws });
        expect(stepDecision(runes!, shelf(33, 134)).run).toBe(false);
        expect(stepDecision(runes!, shelf(0, 134)).run).toBe(true);
        expect(stepDecision(runes!, shelf(4, 803)).run).toBe(true);
        expect(stepDecision(runes!, shelf(33, 1000)).run).toBe(true);
        expect(stepDecision(runes!, shelf(0, 0)).run).toBe(false);
        // The farm pays the shelf's price, and only the stop at Betty when the visit does not pay.
        const farm = (v: ReturnType<typeof lawsAt>) => purchaseCost('craft-flax', 99_999, { ...v, bankObserved: true });
        expect(farm(shelf(4, 803))).toBeGreaterThan(2 * farm(shelf(4, 1000)));
        expect(farm(shelf(33, 134))).toBeLessThan(400);
        expect(parseStep(glass!.text).env.TELEGRAB).toBe('1');
        // The buy leaves the 6 airs of the forging ring trip's two teleports.
        expect(FORGING_TELEPORT_AIRS).toBe(2 * nativeTeleport('varrock').runes[556]!);
        // Live DeadHaggis cast 60 for its 299 glass. Betty tops up the airs of an account that comes with fewer.
        expect(entranaTelegrabRunes(299, 10, 66, 500)).toBe(TELEGRAB_GLASS.law);
        expect(parseStep(airs!.text)).toMatchObject({ args: ['shop-buy', 'betty', '600'], env: { ITEMS: '^Air.rune$', STOCK_TARGET: '68', MAX_ITEMS: '68' } });
        const holds = (n: number, crafting = 228_000) => view({ skills: { Magic: 99_500, Crafting: crafting }, ownedCounts: new Map([[556, n]]), ownedIds: new Set(n ? [556] : []) });
        expect(stepDecision(airs!, holds(36)).run).toBe(true);
        // The 169-tick round trip pays only from 13 airs short, at about 14 ticks a Grab. Live FastHaggis came with 54.
        expect(TELEGRAB_AIR_MIN).toBe(50);
        expect(stepDecision(airs!, holds(TELEGRAB_AIR_MIN - 1)).run).toBe(true);
        expect(stepDecision(airs!, holds(TELEGRAB_AIR_MIN)).run).toBe(false);
        expect(stepDecision(airs!, holds(54)).run).toBe(false);
        // The coins pay the airs short, so the knight farm does not run for a full buy.
        const withLaws = (n: number, laws: number) => ({ ...holds(n), bankObserved: true, ownedCounts: new Map([[556, n], [563, laws]]) });
        const coins = (n: number) => purchaseCost('craft-flax', 400, withLaws(n, TELEGRAB_GLASS.law));
        expect([coins(54), coins(TELEGRAB_AIR_MIN), coins(TELEGRAB_AIR_MIN - 1), coins(1), coins(0)]).toEqual([0, 0, 95, 335, 340]);
        expect(purchaseCost('craft-flax', 400, { ...holds(54), bankObserved: false })).toBe(400);
        // A Grab takes a law too: with no law (live FastHaggis) or enough airs for the laws held, the stop and its coins go.
        for (const [n, laws, run] of [[0, 0, false], [32, 44, false], [31, 44, true], [0, 12, false], [0, 13, true], [49, 62, true], [50, 200, false]] as const) {
            expect([n, laws, stepDecision(airs!, withLaws(n, laws)).run]).toEqual([n, laws, run]);
            expect([n, laws, purchaseCost('craft-flax', 400, withLaws(n, laws)) > 0]).toEqual([n, laws, run]);
        }
        expect(stepDecision(airs!, holds(0, xpForLevel(99))).run).toBe(false);
        // The bench plays the row's step with the laws and airs the Lundail trip banks for it.
        const bench = buildSkillerAndWorkerCases().find(c => c.key === 'extra:craft-flax-row')!;
        expect([bench.script, ...bench.scriptArgs].join(' ')).toBe(glass!.text);
        const banked = (id: number) => bench.presetConfig!.bank!.find(b => b.id === id)?.count;
        expect(banked(563)).toBe(LUNDAIL_FLOAT.law + TELEGRAB_GLASS.law);
        expect(banked(556)).toBe(LUNDAIL_ROW_BUY.held[556]);
    });

    test('the laws of the way out of Ape Atoll are held from Lundail and fetched before Monkey Madness', () => {
        const order = ['lundail-runes', 'smith-15-unlock', 'grand-tree', 'monkey-madness', 'cook-catherby'], holds = planHolds(['tutab-laws']);
        for (const row of ['smith-15-unlock', 'grand-tree']) expect(runeHolds(row, order, holds)).toEqual({ lawrune: 3 });
        for (const row of ['lundail-runes', 'monkey-madness', 'cook-catherby']) expect(runeHolds(row, order, holds)).toEqual({});
        // A shelf that sold five laws leaves two for the rows between.
        expect(shortBankHolds(runeHolds('grand-tree', order, holds), 'grand-tree', order, 5, holds)).toEqual({ lawrune: 3 });
        const steps = (cuts: readonly string[]) => (planRowSpec('monkey-madness', order, cuts) as { steps: RowStep[] }).steps;
        const fetch = steps(['tutab-laws']).find(s => s.text.includes('lundail-laws.ts'))!;
        const owns = (laws: number, started: string[] = []) => ({ bankObserved: true, completeQuests: new Set<string>(), startedQuests: new Set(started), ownedCounts: new Map([[563, laws]]) }) as unknown as Parameters<typeof stepDecision>[1];
        expect(fetch.text).toContain('LAWS_MIN=3');
        expect(stepDecision(fetch, owns(2)).run).toBe(true);
        expect(stepDecision(fetch, owns(3)).run).toBe(false);
        // From inside the quest the trip has no way to Lundail.
        expect(stepDecision(fetch, owns(0, ['monkey madness'])).run).toBe(false);
        expect(steps(['tutab-laws']).findIndex(s => s === fetch)).toBeLessThan(steps(['tutab-laws']).findIndex(s => s.text.includes('aio-quester.ts mm ')));
        expect(steps([]).some(s => s.text.includes('lundail-laws.ts'))).toBe(false);
    });

    test('rune holds keep the runes of later rows out of the walks and sweeps between the buy and the use', () => {
        const order = ['cook-catherby', 'lundail-runes', 'herb-34-unlock', 'qp-free-early', 'craft-flax', 'smith-iron-furnace'];
        // No air hold: live NotHaggis owned 36 airs, and a hold would keep every teleport of the quests between from them.
        const grab = { lawrune: TELEGRAB_GLASS.law };
        expect(runeHolds('herb-34-unlock', order)).toEqual(grab);
        expect(runeHolds('qp-free-early', order)).toEqual(grab);
        // The trip itself, the glass row that casts them, and the rows outside the span keep nothing back.
        for (const row of ['cook-catherby', 'lundail-runes', 'craft-flax', 'smith-iron-furnace', 'not-in-order']) expect(runeHolds(row, order)).toEqual({});
        // The Heroes' Quest teleports stay banked through the glass row, on a full bank and on a short one.
        const hero = ['lundail-runes', 'qp-free-early', 'craft-flax', 'fletch-40-unlock', 'heroes-quest', 'rune-axe'];
        expect(HERO_TELEPORT_LAWS).toBe(6);
        expect(runeHolds('qp-free-early', hero)).toEqual({ lawrune: TELEGRAB_GLASS.law + HERO_TELEPORT_LAWS });
        for (const row of ['craft-flax', 'fletch-40-unlock']) expect(runeHolds(row, hero)).toEqual({ lawrune: HERO_TELEPORT_LAWS });
        for (const row of ['heroes-quest', 'rune-axe']) expect(runeHolds(row, hero)).toEqual({});
        expect(shortBankHolds(runeHolds('qp-free-early', hero), 'qp-free-early', hero, 47)).toEqual({ lawrune: 23 });
        expect(shortBankHolds(runeHolds('craft-flax', hero), 'craft-flax', hero, 30)).toEqual({ lawrune: HERO_TELEPORT_LAWS });
        expect(entranaTelegrabRunes(299, 10, 66, 30, HERO_TELEPORT_LAWS)).toBe(24);
        // An order with craft-flax before the trip keeps nothing back.
        expect(runeHolds('herb-34-unlock', ['craft-flax', 'lundail-runes', 'herb-34-unlock'])).toEqual({});
        // HaggisIron's later Lundail laws: bought on the alch row, each held until its quest row.
        const late = ['magic-alch-lundail', 'biohazard', 'underground-pass', 'regicide', 'qp-troll-chain', 'family-crest', 'sheep-shearer', 'legends-quest'];
        expect(runeHolds('biohazard', late)).toEqual({ lawrune: REGICIDE_BANK_LAWS + TROLL_CHAIN_LAWS + CREST_BIOHAZARD_LAWS + LEGENDS_BANK_LAWS });
        expect(runeHolds('underground-pass', late)).toEqual({ lawrune: REGICIDE_BANK_LAWS + TROLL_CHAIN_LAWS + CREST_BIOHAZARD_LAWS + LEGENDS_BANK_LAWS });
        expect(runeHolds('qp-troll-chain', late)).toEqual({ lawrune: CREST_BIOHAZARD_LAWS + LEGENDS_BANK_LAWS });
        expect(runeHolds('sheep-shearer', late)).toEqual({ lawrune: LEGENDS_BANK_LAWS });
        expect(runeHolds('legends-quest', late)).toEqual({});
        // Full Rev 289 public-plan late order: every late quest hold releases at its stage and preserves the 24-law float before biohazard.
        const pubLate = ['magic-alch-lundail', 'ranged-dragons', 'biohazard', 'regicide', 'qp-troll-chain', 'family-crest', 'rune-mysteries', 'qp-morytania-chain', 'qp-free-late', 'legends-quest', 'dwarf-cannon', 'qp-mid-late', 'dig-site'];
        expect(runeHolds('ranged-dragons', pubLate)).toEqual({
            lawrune: BIOHAZARD_TELEPORT_LAWS + REGICIDE_BANK_LAWS + TROLL_CHAIN_LAWS + CREST_BIOHAZARD_LAWS + RUNE_MYSTERIES_LAWS + MORYTANIA_TELEPORT_LAWS + LATE_QP_FREE_LAWS + LEGENDS_BANK_LAWS + DWARF_CANNON_LAWS + LATE_QP_TAIL_LAWS,
        });
        expect(ALCH_TRIP_LAWS - runeHolds('ranged-dragons', pubLate).lawrune!).toBe(LUNDAIL_FLOAT.law);
        expect(runeHolds('rune-mysteries', pubLate)).toEqual({ lawrune: MORYTANIA_TELEPORT_LAWS + LATE_QP_FREE_LAWS + LEGENDS_BANK_LAWS + DWARF_CANNON_LAWS + LATE_QP_TAIL_LAWS });
        expect(runeHolds('qp-morytania-chain', pubLate)).toEqual({ lawrune: LATE_QP_FREE_LAWS + LEGENDS_BANK_LAWS + DWARF_CANNON_LAWS + LATE_QP_TAIL_LAWS });
        expect(runeHolds('qp-free-late', pubLate)).toEqual({ lawrune: LEGENDS_BANK_LAWS + DWARF_CANNON_LAWS + LATE_QP_TAIL_LAWS });
        expect(runeHolds('legends-quest', pubLate)).toEqual({ lawrune: DWARF_CANNON_LAWS + LATE_QP_TAIL_LAWS });
        expect(runeHolds('dwarf-cannon', pubLate)).toEqual({ lawrune: LATE_QP_TAIL_LAWS });
        expect(runeHolds('qp-mid-late', pubLate)).toEqual({});
        expect(runeHolds('dig-site', pubLate)).toEqual({});
        // IronKilt: the Legends laws come on Regicide's visit (#2524), with no alch-row trip before it.
        expect(runeHolds('sheep-shearer', ['regicide', 'sheep-shearer', 'legends-quest'])).toEqual({ lawrune: LEGENDS_BANK_LAWS });
        // The alch row buys the float and every hold that starts there.
        expect(ALCH_TRIP_LAWS).toBe(
            LUNDAIL_FLOAT.law + BIOHAZARD_TELEPORT_LAWS + REGICIDE_BANK_LAWS + TROLL_CHAIN_LAWS + CREST_BIOHAZARD_LAWS
            + RUNE_MYSTERIES_LAWS + MORYTANIA_TELEPORT_LAWS + LATE_QP_FREE_LAWS + LEGENDS_BANK_LAWS + DWARF_CANNON_LAWS + LATE_QP_TAIL_LAWS,
        );
        expect(ALCH_TRIP_LAWS).toBe(107);
        expect(((PLAN_ROWS['magic-alch-lundail'] as { steps: RowStep[] }).steps.find(st => st.text.includes('lundail-laws.ts')))!.text)
            .toBe(`scripts/route/lundail-laws.ts ${ALCH_TRIP_LAWS} NATURES_TO_LEVEL=99 MAGIC_PENDING_XP=quests RUNES_HELD=554:70,555:16,556:100,557:15,560:24,564:${REGICIDE_FLOAT_COSMICS} RUNES_IF_FUNDED=555:118,556:200,557:126,562:50`);
        // The Guild visit before it buys every one of those runes but the cosmics, at the larger of the two counts.
        expect(ALCH_GUILD_STEP.text).toBe(`scripts/route/guild-runes.ts ALCH=1 LAWS=${ALCH_TRIP_LAWS} RUNES_HELD=554:70,555:118,556:200,557:126,560:24,562:50`);
        // The Legends laws cover the prep with an empty Magic Guild law shelf (live HaggisIron plan-61): the Yanille
        // trip carries up to 4 (legends-prep.ts takeLaw), the guild target is met by those, the dungeon exit teleport
        // spends LEGENDS_YANILLE_EXIT_LAWS, and the bank keeps the quest budget, so no Lundail trip (300 ticks live).
        const carried = Math.min(4, LEGENDS_BANK_LAWS);
        expect(guildLawTarget(LEGENDS_BANK_LAWS - carried, true)).toBeLessThanOrEqual(carried);
        expect(LEGENDS_BANK_LAWS - LEGENDS_YANILLE_EXIT_LAWS).toBeGreaterThanOrEqual(LEGENDS_LAWS);
        // A short bank (52 of the 86 laws, 5 of them cast in the two quests) keeps 24 laws for the walks and gives the
        // Grabs the rest. A full bank, a bank not read and the quest holds of the late rows do not change.
        const short = (laws: number | undefined) => shortBankHolds(grab, 'herb-34-unlock', order, laws);
        for (const laws of [LUNDAIL_ROW_BUY.law, LUNDAIL_ROW_BUY.law + 1, 250]) expect(short(laws)).toEqual(grab);
        expect(short(undefined)).toEqual(grab);
        expect(short(47)).toEqual({ lawrune: 23 });
        expect(short(25)).toEqual({ lawrune: 1 });
        for (const laws of [24, 5, 0]) expect(short(laws)).toEqual({});
        const crest = { lawrune: CREST_BIOHAZARD_LAWS + LEGENDS_BANK_LAWS };
        expect(shortBankHolds(crest, 'qp-troll-chain', late, 3)).toEqual(crest);
        // The optional holds of the late rows (32 laws beside the 8 of Legends) leave 6 laws to the Morytania chain.
        const tail = ['magic-alch-lundail', 'qp-morytania-chain', 'legends-quest', 'qp-free-late', 'dwarf-cannon', 'qp-mid-late'];
        const held = runeHolds('qp-morytania-chain', tail);
        expect(held).toEqual({ lawrune: 40 });
        const row = (laws: number | undefined) => shortBankHolds(held, 'qp-morytania-chain', tail, laws);
        expect(row(28)).toEqual({ lawrune: 22 });
        for (const laws of [46, 200, undefined]) expect(row(laws)).toEqual(held);
        for (const laws of [14, 3]) expect(row(laws)).toEqual({ lawrune: 8 });
        // HaggisIron's order puts craft-flax after the trip.
        const plan = rows();
        if (plan.includes('lundail-runes') && plan.includes('craft-flax') && plan.indexOf('lundail-runes') + 1 < plan.indexOf('craft-flax')) {
            expect(runeHolds(plan[plan.indexOf('lundail-runes') + 1]!, plan)).toMatchObject(grab);
        }
    });

    test('a resumed Slayer row prices only what the worker can still use, not the dagger that it wears', () => {
        const at = (slayerXp: number, dagger: boolean, coins: number, shield = false) => parseStatusView({ name: 'Solo', skills: [{ name: 'Slayer', xp: slayerXp }, { name: 'Thieving', xp: XP_99 }],
            inventory: [{ id: 995, name: 'Coins', count: coins }], equipment: dagger ? [{ id: 1231, name: 'Dragon dagger(p)', count: 1 }] : [],
            bank: shield ? [{ id: 4156, name: 'Mirror shield', count: 1 }] : [] }, 'Solo')!;
        expect([SLAYER_RESUME_COINS, SLAYER_LAW_XP, SLAYER_DAGGER_COINS]).toEqual([CHAELDAR_MIN_COINS + 500, SLAYER_XP_PER_LAW, DRAGON_DAGGER_COINS]);
        const price = (view: ReturnType<typeof at>) => purchaseCost('slayer-99', 55_000, view), farm = (view: ReturnType<typeof at>) => coinFarmStep(price(view), view);
        // The live stop of DeadHaggis: 20,420 coins, the dagger worn, no laws. The planner's 55,000 farmed 34,580 coins.
        const live = at(28_300, true, 20_420);
        expect(price(live)).toBe(3_300 + (75 - SLAYER_RESUME_LAWS) * 240);
        expect(farm(live)).toBeNull();
        // Live NotHaggis at Slayer 94: 21 laws short and 11,121 coins. A row with too few coins for its laws still farms.
        expect(farm(at(XP_99 - 269_018, true, 11_121))).toBeNull();
        expect(farm(at(XP_99 - 500_000, true, 3_500))).toMatchObject({ short: 3_300 + 29 * 240 - 3_500 });
        // The shield never adds a farm. A row with no dagger prices it, until the XP left no longer pays for it.
        expect(price(at(28_300, true, 0, true))).toBe(price(at(28_300, true, 0)));
        expect(price(at(28_300, false, 20_420))).toBe(price(live) + DRAGON_DAGGER_COINS);
        const buys = (remainingXp: number) => chooseSlayerWeaponUpgrade({ weaponId: 1287, remainingXp, totalCoins: 40_000, ownedIds: new Set([772, 1601]), attackLevel: 99, craftingLevel: 1, questPoints: 200, hasLostCity: true });
        expect([buys(SLAYER_DAGGER_XP), buys(SLAYER_DAGGER_XP - 1)]).toEqual(['dragon_dagger', null]);
        expect(price(at(XP_99 - SLAYER_DAGGER_XP + 1, false, 0))).toBe(3_300 + 2 * 240);
        expect(price(at(XP_99, true, 0))).toBe(SLAYER_RESUME_COINS);
        // HaggisNew before the row, with no dagger: the sale of the spare gear buys its laws up to 56, and the rest still needs 21.
        const owns = (laws: number, airs: number, coins: number) => parseStatusView({ name: 'Solo', skills: [{ name: 'Thieving', xp: XP_99 }],
            inventory: [{ id: 563, name: 'Law rune', count: laws }, { id: 556, name: 'Air rune', count: airs }], bank: [{ id: 995, name: 'Coins', count: coins }] }, 'Solo')!;
        expect(price(owns(28, 43, 17_643))).toBe(30_500 + 6_800 + 49 * 240 + 2_223);
        expect(price(owns(SLAYER_ROW_LAWS, 300, 37_773))).toBe(30_500 + 6_800 + 21 * 240);
        expect(farm(owns(SLAYER_ROW_LAWS, 300, 37_773))).toMatchObject({ short: 4_567 });
        expect(farm(owns(SLAYER_ROW_LAWS, 300, 42_340))).toBeNull();
        // A sale that lacks only the first nature rune gets a short knight visit, not the farm of the whole bill.
        const sale = (coins: number, pick: number) => parseStatusView({ name: 'Solo', skills: ['Thieving', 'Magic', 'Mining', 'Runecraft', 'Smithing'].map(name => ({ name, xp: XP_99 })),
            inventory: [], bank: [{ id: 995, name: 'Coins', count: coins }, { id: 1275, name: 'Rune pickaxe', count: pick }, { id: 554, name: 'Fire rune', count: 75 }] }, 'Solo')!;
        expect(spareAlchFirstFarm(sale(40, 1), { text: '', short: 39_000 })).toMatchObject({ short: 180, text: expect.stringContaining('TARGET_COINS=500') });
        expect(spareAlchFirstFarm(sale(40, 0), { text: '', short: 39_000 })).toBeNull();
        expect(spareAlchFirstFarm(sale(220, 1), { text: '', short: 39_000 })).toBeNull();
        expect(planRowInfo(planStageForRow('slayer-99')!.id)!.spec).toMatchObject({ spareAlch: `LAWS=${SLAYER_ROW_LAWS} RUNES_HELD=556:300` });
    });

    test('lundail-runes farms for the float and the Telekinetic Grab runes before the trip', async () => {
        const { lundailShelfCost } = await import('../../packages/workers/src/market/lundail-shelf');
        // HaggisIron before row 31: no laws, no airs.
        const v = parseStatusView({ name: 'Solo', skills: [{ name: 'Magic', xp: 99_500 }, { name: 'Thieving', xp: XP_99 }], bank: [{ id: 995, name: 'Coins', count: 9038 }] }, 'Solo')!;
        const runes = lundailShelfCost(556, 200) + lundailShelfCost(554, 43) + lundailShelfCost(555, 20) + lundailShelfCost(557, 13) + lundailShelfCost(564, 4);
        const price = lundailShelfCost(563, 86) + runes;
        expect(purchaseCost('lundail-runes', 0, v)).toBe(price);
        expect(price).toBeGreaterThan(10_000);
        expect(coinFarmStep(price, v)).toMatchObject({ short: price - 9038 });
        // Held laws and waters: the trip's Ardougne Teleport spends 2 laws, and the buy replaces them.
        v.ownedCounts!.set(563, 24);
        v.ownedCounts!.set(555, 7);
        expect(purchaseCost('lundail-runes', 0, v)).toBe(lundailShelfCost(563, 62 + 2) + runes - lundailShelfCost(555, 20) + lundailShelfCost(555, 13));
        // The planner's cost stays the floor, and no bank read keeps it.
        expect(purchaseCost('lundail-runes', 99_999, v)).toBe(99_999);
        expect(purchaseCost('lundail-runes', 500, parseStatusView({ name: 'Solo', inventory: [] }, 'Solo'))).toBe(500);
    });

    test('a step that makes an owned item is skipped: ranged-dragons reuses a banked magic shortbow', () => {
        expect(PLAN_ROWS['ranged-dragons']).toMatchObject({ stockBank: [3185, 3436] });
        const [chop, cut, arrows, camp] = (planRowInfo(planStageForRow('ranged-dragons')!.id)!.spec as { steps: { text: string; skipIfOwnedIds?: number[] }[] }).steps as any[];
        const bow = parseStatusView({ name: 'Iron', bank: [{ id: 861, name: 'Magic shortbow', count: 1 }] }, 'Iron');
        expect(stepDecision(chop, bow)).toEqual({ run: false, why: 'item 861 already owned' });
        expect(stepDecision(cut, bow).run).toBe(false);
        expect(stepDecision(camp, bow).run).toBe(true);
        const logs = parseStatusView({ name: 'Iron', inventory: [{ id: 1513, name: 'Magic logs', count: 1 }] }, 'Iron');
        expect(stepDecision(chop, logs).run).toBe(false);
        expect(stepDecision(cut, logs).run).toBe(true);
        expect(stepDecision(chop, view()).run).toBe(true);
        expect(camp.text).toContain('RETURN_BY=teleport');
        // Live HaggisBTW after the hobgoblin hunt: 15 iron arrows and 3,351 coins, beside Lowe.
        const quiver = (count: number, coins: number) => ({ ...parseStatusView({ name: 'Iron', bank: [{ id: 884, name: 'Iron arrow', count }, { id: 995, name: 'Coins', count: coins }] }, 'Iron')!, skills: { Ranged: 814_000, Prayer: XP_99 } });
        expect(stepDecision(arrows, quiver(15, 3_351)).run).toBe(true);
        expect(stepDecision(arrows, quiver(700, 3_351)).run).toBe(false);
        expect(stepDecision(arrows, quiver(15, 300)).run).toBe(false);
    });

    test('magic-alch-lundail: staff, Lundail natures to 99, platebody then willow longbow alchs, and magic-curse-99 trains the rest; rows 1-54 keep their ids', () => {
        const order = loadIronmanSeeds('realistic')[0]!;
        // Live IronKilt passed plan-53 and runs plan-54-watchtower; the alch row comes right after it.
        expect(order.indexOf('watchtower')).toBe(53);
        expect(order.indexOf('magic-alch-lundail')).toBe(54);
        expect(order.indexOf('magic-curse-99')).toBe(55);
        const all = (planRowInfo(planStageForRow('magic-alch-lundail')!.id)!.spec as { steps: RowStep[] }).steps;
        // The Guild visit follows Lundail and runs only when Lundail sold too few laws.
        expect(all.slice(2, 4)).toEqual([TUTAB_LAW_STEP, ALCH_GUILD_STEP]);
        const lawsAt = (n: number) => view({ skills: { Magic: xpForLevel(80) }, ownedCounts: new Map([[563, n]]), ownedIds: new Set([563]) });
        expect(stepDecision(ALCH_GUILD_STEP, lawsAt(82)).run).toBe(true);
        expect(stepDecision(ALCH_GUILD_STEP, lawsAt(83)).run).toBe(false);
        // Six of eight hosted visits had 1 to 66 coins and nothing to cast: 204 to 289 ticks for no law.
        const guildAt = (coins: number, own: [number, number][] = [], text = ALCH_GUILD_STEP.text) => stepDecision({ ...ALCH_GUILD_STEP, text },
            { ...lawsAt(80), coins, bankObserved: true, ownedCounts: new Map([[563, 80], [995, coins], ...own]) });
        expect(guildAt(66)).toEqual({ run: false, why: '66 coins buy 1 of 27 laws at the Magic Guild, and there is nothing to cast' });
        expect(guildAt(1_000).run).toBe(true);
        // Willow longbows with a staff of fire and one nature rune pay by themselves, and an order that must be whole asks for its coins.
        expect(guildAt(66, [[847, 30], [1387, 1], [561, 1]]).run).toBe(true);
        expect(guildAt(66, [], `${ALCH_GUILD_STEP.text} NEED_ALL=1`).run).toBe(true);
        expect(TUTAB_LAW_STEP.text).toBe(`scripts/route/tutab-runes.ts LAWS=${ALCH_TRIP_LAWS + SLAYER_ROW_LAWS + LATE_QUEST_LAWS} RUNES_HELD=554:70,555:100,556:200,557:15`);
        expect(stepDecision(TUTAB_LAW_STEP, lawsAt(20)).run).toBe(true);
        expect(stepDecision(TUTAB_LAW_STEP, lawsAt(83)).run).toBe(false);
        const steps = all.filter(st => st !== ALCH_GUILD_STEP && st !== TUTAB_LAW_STEP);
        expect(steps.map(st => parseStep(st.text).script)).toEqual([
            'scripts/aio-market.ts', 'scripts/route/lundail-laws.ts', 'scripts/aio-skiller.ts', 'scripts/aio-skiller.ts',
        ]);
        expect(steps[0]!.skipIfOwnedIds).toEqual([1387, 1393, 1401]);
        expect(parseStep(steps[1]!.text).env.NATURES_TO_LEVEL).toBe('99');
        expect(parseStep(steps[2]!.text).env.ALCH_ITEM).toBe('iron_platebody');
        expect(parseStep(steps[3]!.text).env.ALCH_ITEM).toBe('willow_longbow');
        expect(steps[2]!.needsOwnedId).toBe(1115);
        expect(steps[3]!.needsOwnedId).toBe(847);
        for (const st of steps.slice(2, 4)) expect(parseStep(st.text).env.ALCH_ALLOW_EMPTY).toBe('1');
        for (const st of steps.slice(2)) expect(st.trains).toEqual({ skill: 'Magic', level: 99 });
        const at = (xp: number, owned: [number, number][]) => parseStatusView({ name: 'Iron', skills: [{ name: 'Magic', xp }], bank: owned.map(([id, count]) => ({ id, name: String(id), count })) }, 'Iron');
        expect(stepDecision(steps[2]!, at(700_000, [[561, 100]])).run).toBe(false);
        expect(stepDecision(steps[2]!, at(700_000, [[561, 100], [1115, 57]])).run).toBe(true);
        // The status view may miss the natures the trip bought: the longbow step runs on the longbows alone.
        expect(stepDecision(steps[3]!, at(700_000, [[561, 152]])).run).toBe(false);
        expect(stepDecision(steps[3]!, at(700_000, [[847, 455]])).run).toBe(true);
        expect(stepDecision(steps[3]!, at(XP_99, [[847, 455]])).run).toBe(false);
    });

    test('the body-talisman supplier in the planner matches the pray-finish giant steps, and an owned talisman skips the row', () => {
        const giants = (planRowInfo(planStageForRow('pray-finish')!.id)!.spec as { steps: RowStep[] }).steps
            .filter(st => st.text.startsWith('scripts/aio-fighter.ts giant '));
        const kills = giants.reduce((n, st) => n + Number(/MAX_KILLS=(\d+)/.exec(st.text)![1]), 0);
        const supplier = loadIronmanActivities().find(a => a.id === 'body-talisman')!.suppliedBy!.find(s => s.id === 'pray-finish')!;
        expect(supplier.maxTries).toBe(kills);
        // plan-row-live.ts itemOnlySatisfied: a row of items only, with no quest or train step, skips when they are owned.
        const body = planRowInfo(planStageForRow('body-talisman')!.id)!.spec as { steps: RowStep[]; items: string[] };
        expect(body.items).toEqual(['Body talisman']);
        expect(body.steps.every(st => !st.quest && !st.trains)).toBe(true);
    });

    test('pray-finish buries the owned bones, then giant big bones to Prayer 99, and skips each step at 99', () => {
        const steps = (planRowInfo(planStageForRow('pray-finish')!.id)!.spec as { steps: any[] }).steps;
        expect(steps[0].text).toContain('prayer bury BONE_ID=536 BURY_HELD=1');
        expect(steps[1].text).toContain('prayer bury BONE_ID=532 BURY_HELD=1');
        const giants = steps.filter(st => st.text.startsWith('scripts/aio-fighter.ts giant '));
        expect(giants.length).toBe(3);
        for (const g of giants) {
            expect(g.text).toContain('BURY_BONES=1');
            expect(g.text).toContain('PRAYER_TARGET=99');
            expect(g.trains).toEqual({ skill: 'Prayer', level: 99 });
        }
        const at = (prayerXp: number) => parseStatusView({ name: 'Iron', skills: [{ name: 'Prayer', xp: prayerXp }], bank: [] }, 'Iron');
        expect(stepDecision(giants[0], at(341_262)).run).toBe(true);
        expect(stepDecision(giants[0], at(XP_99)).run).toBe(false);
        // A rerun after the owned dragon bones were buried skips that step and reaches the giants.
        const bones = (dragon: number) => parseStatusView({ name: 'Iron', skills: [{ name: 'Prayer', xp: 400_000 }], bank: [{ id: 536, name: 'Dragon bones', count: dragon }, { id: 532, name: 'Big bones', count: 3 }] }, 'Iron');
        expect(stepDecision(steps[0], bones(0))).toEqual({ run: false, why: 'item 536 not owned' });
        expect(stepDecision(steps[0], bones(16)).run).toBe(true);
        expect(stepDecision(steps[1], bones(0)).run).toBe(true);
        // The bone yard goes first: it ends ok when it is slow, and the dragon camp goes on when 5 or more dragon bones are
        // short and the bow is owned.
        expect(steps[2].text).toBe(BONE_YARD_STEP);
        expect(stepDecision(steps[2], at(XP_99)).run).toBe(false);
        const camp = steps[3];
        expect(camp.text).toBe(PRAYER_DRAGON_STEP);
        const owns = (prayerXp: number, ids: number[]) => parseStatusView({ name: 'Iron', skills: [{ name: 'Prayer', xp: prayerXp }], bank: ids.map(id => ({ id, count: 1 })) }, 'Iron');
        expect(stepDecision(camp, owns(XP_99 - 46_000, [861]))).toEqual({ run: true, why: 'Prayer 99 needs 26 more dragon bones' });
        expect(stepDecision(camp, owns(XP_99 - 7_200, [861]))).toEqual({ run: false, why: 'Prayer 99 needs 4 more dragon bones, fewer than 5' });
        expect(stepDecision(camp, owns(XP_99 - 46_000, [884]))).toEqual({ run: false, why: 'item 861 not owned' });
        expect(stepDecision(camp, owns(XP_99, [861])).run).toBe(false);
        expect((PLAN_ROWS['ranged-dragons'] as { steps: RowStep[] }).steps.map(st => st.text)).toContain(PRAYER_DRAGON_STEP);
    });

    test('Legends takes a fourth Prayer pick when the Prayer the owned bones leave short costs more board-ticks than the Herblore pick', () => {
        const [herb, pray] = (PLAN_ROWS['legends-quest'] as { steps: RowStep[] }).steps;
        expect(herb!.text).toContain('LEG_TRAIN=Prayer,Prayer,Prayer,Herblore');
        expect(pray!.text).toContain('LEG_TRAIN=Prayer,Prayer,Prayer,Prayer');
        expect([herb!.legendsPick, pray!.legendsPick]).toEqual(['Herblore', 'Prayer']);
        // Count unfinished boards independently of the optimizer's downstreamBoards field.
        const schedule = planSchedule();
        const open = (id: string) => {
            const start = schedule.order.find(s => s.id === id)!.start;
            return schedule.boards.filter(b => b.finish === null || b.finish > start).length;
        };
        const min = legendsPrayerPickMinShortXp();
        const budget = LEGENDS_PICK_XP * open('herb-druids') / open('pray-finish') / HERB_PURSE_XP_PER_TICK;
        expect(min).toBeCloseTo(budget * GIANT_PRAYER_XP_PER_TICK, 6);
        expect(legendsPrayerPickMinShortXp(LEGENDS_PICK_XP, 53)).toBeCloseTo((budget - 116) * GIANT_PRAYER_XP_PER_TICK, 6);
        const at = (prayer: number, dragon: number, big: number) => parseStatusView({
            name: 'Iron', skills: [{ name: 'Prayer', xp: prayer }],
            bank: [{ id: 536, name: 'Dragon bones', count: dragon }, { id: 532, name: 'Big bones', count: big }],
        }, 'Iron');
        // The live IronHaggis entry: Prayer 341,262 XP with 16 dragon and 37 big bones; Watch Tower keeps one dragon bone,
        // so 42,571 XP is left for the giants. With Watch Tower complete all 16 are buried.
        expect(legendsFourthPick(at(341_262, 16, 37))).toEqual({ pick: 'Prayer', shortXp: 42_571 });
        expect(legendsFourthPick({ ...at(341_262, 16, 37)!, completeQuests: new Set(['watch tower']) }).shortXp).toBe(40_771);
        expect(stepDecision(herb!, at(341_262, 16, 37)).run).toBe(false);
        expect(stepDecision(pray!, at(341_262, 16, 37)).run).toBe(true);
        expect(stepDecision(herb!, at(341_262, 40, 37)).run).toBe(true);
        expect(stepDecision(pray!, at(341_262, 40, 37)).run).toBe(false);
        const closeHerb = { ...at(341_262, 16, 37)!, skills: { Prayer: 341_262, Herblore: XP_99 - 5_000 } };
        expect(legendsFourthPick(closeHerb).pick).toBe('Prayer');
        expect(legendsFourthPick({ ...closeHerb, skills: { Prayer: XP_99, Herblore: XP_99 - 1 } }).pick).toBe('Herblore');
        // The strict route chain banks the ranged-dragons bones: 47 dragon bones cover the rest.
        expect(legendsFourthPick(at(341_262, 47, 0)).pick).toBe('Herblore');
        expect(stepDecision(herb!, at(341_262, 47, 0)).run).toBe(true);
        expect(stepDecision(pray!, at(341_262, 47, 0)).run).toBe(false);
        // No status row or no bank observed: the planner's pick, Herblore.
        expect(stepDecision(herb!, null).run).toBe(true);
        expect(stepDecision(pray!, null).run).toBe(false);
        expect(legendsFourthPick(view({ skills: { Prayer: 0 } })).pick).toBe('Herblore');
        // A complete quest skips both.
        const done = { ...at(341_262, 0, 0)!, completeQuests: new Set(['legends quest']) };
        expect(stepDecision(herb!, done).run).toBe(false);
        expect(stepDecision(pray!, done).run).toBe(false);
    });

    test('the Monkey Madness ball of wool is spun in fletch-10-unlock at Lumbridge, and the MM step runs only without one', () => {
        const order = loadIronmanSeeds('realistic')[0]!;
        expect(order.indexOf('fletch-10-unlock')).toBeGreaterThanOrEqual(0);
        expect(order.indexOf('fletch-10-unlock')).toBeLessThan(order.indexOf('monkey-madness'));
        const fletch = (PLAN_ROWS['fletch-10-unlock'] as { steps: RowStep[] }).steps;
        const mm = (PLAN_ROWS['monkey-madness'] as { steps: RowStep[] }).steps;
        expect(MM_WOOL_STEP.skipIfQuest).toBe('Monkey Madness');
        expect(MM_WOOL_STEP.skipIfOwnedIds).toEqual([BALL_OF_WOOL, 4021]);
        expect(fletch[0]).toEqual(MM_WOOL_STEP);
        expect(fletch[0]!.quest).toBeUndefined();
        // 4021: the amulet of monkey speak, which has used the wool.
        expect(mm[0]).toEqual({ ...MM_WOOL_STEP, skipIfOwnedIds: [BALL_OF_WOOL, 4021], quest: 'Monkey Madness' });
        const tree = (PLAN_ROWS['grand-tree'] as { steps: RowStep[] }).steps[0]!;
        expect(parseStep(tree.text).env.QUEST_CHAIN_NEXT).toBe('mm');
        const carried = parseStatusView({ name: 'Iron', inventory: [{ id: BALL_OF_WOOL, name: 'Ball of wool', count: 1 }] }, 'Iron');
        expect(stepDecision(mm[0]!, carried).run).toBe(false);
        const wool = parseStatusView({ name: 'Iron', bank: [{ id: BALL_OF_WOOL, name: 'Ball of wool', count: 1 }] }, 'Iron');
        expect(stepDecision(mm[0]!, wool)).toEqual({ run: false, why: `item ${BALL_OF_WOOL} already owned` });
        expect(stepDecision(mm[0]!, view()).run).toBe(true);
        expect(stepDecision(fletch[0]!, wool).run).toBe(false);
        const amulet = parseStatusView({ name: 'Iron', bank: [{ id: 4021, name: "M'speak amulet", count: 1 }] }, 'Iron');
        expect(stepDecision(fletch[0]!, amulet)).toEqual({ run: false, why: 'item 4021 already owned' });
        const mmDone = parseStatusView({ name: 'Iron', quests: [{ name: 'Monkey Madness', state: 'complete' }] }, 'Iron');
        expect(stepDecision(fletch[0]!, mmDone)).toEqual({ run: false, why: 'Monkey Madness complete' });
        const fletchDone = parseStatusView({
            name: 'Iron',
            quests: [{ name: 'Monkey Madness', state: 'complete' }],
            skills: [{ name: 'Fletching', xp: xpForLevel(10) }],
        }, 'Iron');
        expect(rowIdle(fletch, fletchDone)).toBe(true);
    });

    test('the Doric and Imp Catcher sweeps bank this side of the Al Kharid toll', () => {
        for (const row of ['dorics-quest', 'imp-catcher']) {
            const s = (PLAN_ROWS[row] as { steps: RowStep[] }).steps.find(st => /aio-quester\.ts sweep /.test(st.text))!;
            expect(parseStep(s.text).env.QUEST_SWEEP_NO_TOLL_BANK).toBe('1');
        }
    });

    test('a training step passes when its worker refuses with the skill already at the target', () => {
        const willows = { text: 'scripts/aio-skiller.ts artisan firemaking order LOG=willow TARGET_LEVEL=99', trains: { skill: 'Firemaking', level: 99 } };
        const refused = 'RESULT fail firemaking-order stop=refused level=99 target=99 logs=0 xp=0 refused: already at target';
        expect(stepResultOk(willows, refused)).toBe(true);
        expect(stepResultOk(willows, 'RESULT ok level=99')).toBe(true);
        expect(stepResultOk(willows, 'RESULT fail firemaking-order stop=no_logs level=80 target=99')).toBe(false);
        expect(stepResultOk({ text: 'scripts/aio-quester.ts sweep druid' } as any, refused)).toBe(false);
        expect(stepResultOk(null, refused)).toBe(false);
    });

    test('a quest step passes when its worker refuses at entry because the quest is complete', () => {
        const rj = { text: 'scripts/aio-quester.ts sweep rj', quest: 'Romeo & Juliet' };
        expect(stepResultOk(rj, 'RESULT fail refused: Romeo & Juliet is complete')).toBe(true);
        expect(stepResultOk(rj, 'RESULT fail refused: Romeo & Juliet journal is started and quest-rj.ts has no resume stage')).toBe(false);
        expect(stepResultOk(null, 'RESULT fail refused: Romeo & Juliet is complete')).toBe(false);
    });

    test('the abort flag writes the stop files a running step reads, and removes only those it wrote', () => {
        const dir = mkdtempSync(join(tmpdir(), 'plan-abort-'));
        try {
            const flagFile = join(dir, 'graceful-abort.flag'), mine = join(dir, 'sim', 'stop-a'), owner = join(dir, 'stop-a');
            const quiet = abortWatch(flagFile, [mine], 'r', 0);
            quiet.poll();
            expect(existsSync(mine)).toBe(false);
            expect(quiet.end()).toBe(false);
            writeFileSync(owner, 'owner pause\n');
            writeFileSync(flagFile, 'anomaly\n');
            const w = abortWatch(flagFile, [mine, owner], 'plan-row-live: graceful abort', 0);
            w.poll();
            expect(readFileSync(mine, 'utf8')).toBe('plan-row-live: graceful abort\n');
            expect(w.end()).toBe(true);
            expect(existsSync(mine)).toBe(false);
            expect(readFileSync(owner, 'utf8')).toBe('owner pause\n');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('the furnace visit funds just the arrows the owned parts do not make and makes arrowtips before 99', () => {
        const spec = PLAN_ROWS['smith-iron-furnace'] as { steps: RowStep[] };
        expect(spec).toMatchObject({ stockBank: [2655, 3283] });
        expect(parseStep(spec.steps[0]!.text).env.IRON_ARROW_TARGET).toBe(String(IRON_ARROW_GOAL));
        expect(stepDecision(spec.steps[0]!, view({ skills: { Smithing: XP_99 } })).run).toBe(true);
        const cost = (v: AccountView | null) => purchaseCost('smith-iron-furnace', 0, v);
        expect(cost(null)).toBe(0);
        const v = parseStatusView({ name: 'Solo', bank: [{ id: 314, name: 'Feather', count: 72 }] }, 'Solo')!;
        // Feathers without shafts or tips make no arrow: Lowe sells all IRON_ARROW_GOAL (750) arrows from one shelf.
        expect(cost(v)).toBe(loweArrowCost(IRON_ARROW_GOAL) + 2000);
        v.ownedCounts!.set(884, 150);
        v.ownedCounts!.set(53, 30);
        v.ownedCounts!.set(40, IRON_ARROW_GOAL);
        // 150 arrows and 30 headless arrows with tips: Lowe sells the other 570.
        expect(cost(v)).toBe(loweArrowCost(IRON_ARROW_GOAL - 180) + 2000);
        v.ownedCounts!.set(314, IRON_ARROW_GOAL);
        v.ownedCounts!.set(52, IRON_ARROW_GOAL);
        expect(cost(v)).toBe(0);
    });

    test('a coin cost farms only the shortfall, and only with Thieving at 99', () => {
        expect(coinFarmStep(0, view())).toBeNull();
        // No status file yet: the balance is unknown, so the row's steps check their own coins.
        expect(coinFarmStep(5, null)).toBeNull();
        expect(coinFarmStep(500, view({ coins: 600 }))).toBeNull();
        expect(coinFarmStep(500, view({ coins: 100 }))).toEqual({ error: 'row needs 400 more coins and Thieving is below 99' });
        expect(coinFarmStep(5, view({ coins: 2 }))).toEqual({
            short: 3,
            text: 'scripts/aio-skiller.ts thieving pickpocket-at-site man 1 20 400 MEMBERS=1 WALK=1 HP_FLOOR=3 EAT_AT=3 REST=1',
        });
        expect(coinFarmStep(92, view({ coins: 2 }))).toEqual({
            short: 90,
            text: 'scripts/aio-skiller.ts thieving pickpocket-at-site man 30 150 2500 MEMBERS=1 WALK=1 HP_FLOOR=3 EAT_AT=3 REST=1',
        });
        expect(coinFarmStep(93, view({ coins: 2 }))).toEqual({ error: 'row needs 91 more coins and Thieving is below 99' });
        const farm = coinFarmStep(6850, view({ coins: 850, skills: { Thieving: XP_99 } }));
        expect(farm).toEqual({ short: 6000, text: `scripts/aio-skiller.ts thieving knights TARGET_COINS=6000 TICKS=${1000 + Math.ceil(12000 / KNIGHT_COINS_PER_TICK)}` });
        // Before Heroes' Quest five diamonds are owned and three have a use: the gem stall buys two.
        const gems = (count: number, skills = {}, quests: string[] = [], coins = 0) => coinFarmStep(8_000, view({ coins, skills: { Thieving: XP_99, ...skills }, completeQuests: new Set(quests), ownedCounts: new Map([[1601, count]]) }));
        expect(diamondSaleCoins(2)).toBe(3_140);
        expect(gems(5)).toMatchObject({ text: expect.stringContaining(' SELL_DIAMONDS=2') });
        expect(gems(3)).toMatchObject({ text: expect.not.stringContaining('SELL_DIAMONDS') });
        // After Temple of Ikov one stays for the amulet of power until Slayer is 99.
        expect(gems(4, { Smithing: XP_99 }, ['temple of ikov'])).toMatchObject({ text: expect.stringContaining(' SELL_DIAMONDS=2') });
        expect(gems(4, { Smithing: XP_99, Slayer: XP_99 }, ['temple of ikov'])).toMatchObject({ text: expect.stringContaining(' SELL_DIAMONDS=3') });
        expect(gems(5, {}, [], 6_500)).toMatchObject({ short: 1_500, text: expect.stringContaining(' SELL_DIAMONDS=1') });
        // A knight trip for a few coins also pays the next small shortfall.
        expect(coinFarmStep(104, view({ coins: 80, skills: { Thieving: XP_99 } }))).toEqual({ short: 24, text: `scripts/aio-skiller.ts thieving knights TARGET_COINS=500 TICKS=${1000 + Math.ceil(1000 / KNIGHT_COINS_PER_TICK)}` });
    });

    test('arrows-own prices the Lowe arrows for those its owned parts do not make, so owned arrows or parts farm nothing', () => {
        const raw = { name: 'Solo', inventory: [], skills: [{ name: 'Thieving', xp: XP_99 }] };
        const bank = (extra: { id: number; name: string; count: number }[]) => parseStatusView({ ...raw, bank: [{ id: 995, name: 'Coins', count: 100 }, ...extra] }, 'Solo')!;
        // ARROWS_OWN_GOAL arrows (the limpwurt hunt and the dragons): bought in one pass from Lowe's shelf of 1,500.
        expect(purchaseCost('arrows-own', 15555, bank([]))).toBe(loweArrowCost(ARROWS_OWN_GOAL));
        // Feathers without shafts or tips make no arrow.
        expect(purchaseCost('arrows-own', 15555, bank([{ id: 314, name: 'Feather', count: 105 }]))).toBe(loweArrowCost(ARROWS_OWN_GOAL));
        expect(purchaseCost('arrows-own', 15555, bank([{ id: 884, name: 'Iron arrow', count: ARROWS_OWN_GOAL }]))).toBe(0);
        const parts = [{ id: 314, name: 'Feather', count: ARROWS_OWN_GOAL }, { id: 52, name: 'Arrow shaft', count: ARROWS_OWN_GOAL }, { id: 40, name: 'Iron arrowtips', count: ARROWS_OWN_GOAL }];
        expect(coinFarmStep(purchaseCost('arrows-own', 15555, bank(parts)), bank([]))).toBeNull();
        // Coins covering IRON_ARROW_NEED (695) but shy of ARROWS_OWN_GOAL (1,000) spend available coins without
        // walking to Ardougne to farm the small margin.
        const live = parseStatusView({ ...raw, inventory: [
            { id: 40, name: 'Iron arrowtips', count: 750 }, { id: 884, name: 'Iron arrow', count: 90 }, { id: 52, name: 'Arrow shaft', count: 495 },
            { id: 995, name: 'Coins', count: 2_000 }, { id: 314, name: 'Feather', count: 270 },
        ], bank: [{ id: 995, name: 'Coins', count: 1000 }] }, 'Solo')!;
        expect(IRON_ARROW_NEED).toBe(695);
        expect(ARROWS_OWN_GOAL).toBe(1_000);
        expect(loweArrowCost(750 - 360)).toBe(3_256);
        expect(loweArrowCost(IRON_ARROW_NEED - 360)).toBeLessThanOrEqual(3_000);
        expect(purchaseCost('arrows-own', 15555, live)).toBe(3_000);
        expect(coinFarmStep(purchaseCost('arrows-own', 15555, live), live)).toBeNull();
        // The spare longbows pay at the store beside Lowe before any knight does.
        const bows = bank([{ id: 847, name: 'Willow longbow', count: 420 }]);
        expect(coinFarmStep(purchaseCost('arrows-own', 15555, bows), bows)).toBeNull();
        const few = bank([{ id: 847, name: 'Willow longbow', count: 120 }]);
        expect(coinFarmStep(purchaseCost('arrows-own', 15555, few), few)).toMatchObject({ short: loweArrowCost(ARROWS_OWN_GOAL) - 100 - (120 - CAMP_BOWS_KEPT) * 32 });
        // Before the bank is seen, the row's fixed cost stands, and the runner checks the bank first.
        expect(purchaseCost('arrows-own', 15555, parseStatusView(raw, 'Solo'))).toBe(15555);
    });

    test('magic-alch-lundail farms for its staff of fire and every rune its Lundail step buys before the row', async () => {
        const { lundailShelfCost } = await import('../../packages/workers/src/market/lundail-shelf');
        const p = PROFILES.magic_guild!;
        expect(FIRE_STAFF_PRICE).toBe(unitBound({ name: 'Staff of fire', baseCost: 1500 }, undefined, undefined, shopRules(p.npc, p.npcSpot)));
        expect(alchToLevel()).toBe(99);
        // Open quests still pay 507,175 Magic XP.
        const magic = xpForLevel(65);
        const casts = Math.min(250, Math.ceil((xpForLevel(99) - magic - 507_175) / 1625));
        const v = parseStatusView({
            name: 'Solo', skills: [{ name: 'Magic', xp: magic }, { name: 'Thieving', xp: XP_99 }],
            bank: [{ id: 995, name: 'Coins', count: 300 }],
        }, 'Solo')!;
        // The step also buys the Family Crest and Biohazard preset runes (quest_crest 100 air, 16 water with Biohazard's
        // 4, 15 earth, 70 fire, 24 death), the Legends cosmics and the 45 laws of the float and the later rows' holds:
        // hosted run 50020056635 priced only the natures and bought 228 of 250.
        const presets = lundailShelfCost(556, 100) + lundailShelfCost(555, 16) + lundailShelfCost(557, 15) + lundailShelfCost(554, 70) + lundailShelfCost(560, 24);
        expect(presets).toBe(2577);
        const runes = presets + lundailShelfCost(564, REGICIDE_FLOAT_COSMICS);
        const laws = lundailShelfCost(563, ALCH_TRIP_LAWS);
        // The planner's fixed cost is the laws and held runes less the tutorial's (plan-row-needs.test.ts): a floor
        // under the live price of a bank with none of them.
        const fixed = planRowInfo(planStageForRow('magic-alch-lundail')!.id)!.coinCost;
        expect(fixed).toBeGreaterThan(0);
        expect(fixed).toBeLessThanOrEqual(runes + laws);
        const cost = purchaseCost('magic-alch-lundail', fixed, v);
        expect(cost).toBe(FIRE_STAFF_PRICE + lundailShelfCost(561, casts) + runes + laws);
        expect(coinFarmStep(cost, v)).toMatchObject({ short: cost - 300 });
        v.ownedCounts!.set(1387, 1);
        v.ownedCounts!.set(561, 40);
        expect(purchaseCost('magic-alch-lundail', 0, v)).toBe(lundailShelfCost(561, casts - 40) + runes + laws);
        // Held laws and water: the trip's Ardougne Teleport spends 2 laws, and the step buys them back.
        v.ownedCounts!.set(555, 20);
        expect(purchaseCost('magic-alch-lundail', 0, v)).toBe(lundailShelfCost(561, casts - 40) + runes - lundailShelfCost(555, 16) + laws);
        v.ownedCounts!.set(563, 10);
        expect(purchaseCost('magic-alch-lundail', 0, v)).toBe(lundailShelfCost(561, casts - 40) + runes - lundailShelfCost(555, 16) + lundailShelfCost(563, ALCH_TRIP_LAWS - 10 + 2));
        for (const [id, n] of [[561, 250], [556, 100], [557, 15], [554, 70], [560, 24], [564, REGICIDE_FLOAT_COSMICS], [563, ALCH_TRIP_LAWS]]) v.ownedCounts!.set(id!, n!);
        expect(purchaseCost('magic-alch-lundail', 0, v)).toBe(0);
        // A status with no bank read keeps the planner's cost: the bank check before the row reads it.
        expect(purchaseCost('magic-alch-lundail', 0, parseStatusView({ name: 'Solo', inventory: [] }, 'Solo'))).toBe(0);
        // With banked iron platebodies & willow longbows at Magic >= 55, the row self-funds Lundail at Gundai/Lundail
        // and only farms Staff of fire + seed coins (~2,127 gp) instead of ~25,400 gp.
        const { lundailSelfFundPlan } = await import('../../packages/workers/src/market/lundail-shelf');
        const selfView = parseStatusView({
            name: 'Solo',
            skills: [{ name: 'Magic', xp: xpForLevel(56) }, { name: 'Thieving', xp: XP_99 }],
            bank: [
                { id: 995, name: 'Coins', count: 520 },
                { id: 1115, name: 'Iron platebody', count: 49 },
                { id: 847, name: 'Willow longbow', count: 401 },
            ],
        }, 'Solo')!;
        const sf = lundailSelfFundPlan({
            magicXp: xpForLevel(56),
            toLevel: 99,
            bank: { 1115: 49, 847: 401 },
            otherRunesCost: runes + laws,
            fireStaffOwned: true,
        });
        expect(sf.eligible).toBe(true);
        expect(purchaseCost('magic-alch-lundail', fixed, selfView)).toBe(FIRE_STAFF_PRICE + sf.seedCoins);
        selfView.ownedCounts!.set(1387, 1);
        expect(purchaseCost('magic-alch-lundail', fixed, selfView)).toBe(sf.seedCoins);
        // A death in the cellar takes the purse. The next try farms the seed, or it buys no nature rune for the bows of the bank (run 52784710388).
        const { deathLawFarm } = await import('./plan-row-live');
        const again = (coins: number, bows: number) => deathLawFarm('magic-alch-lundail', 'RESULT fail died=true milestones=', { ...selfView, coins, ownedCounts: new Map(selfView.ownedCounts!).set(995, coins).set(847, bows) });
        expect(again(35, 401)).toStartWith(`scripts/aio-skiller.ts thieving knights TARGET_COINS=${sf.seedCoins - 35} `);
        expect(again(sf.seedCoins, 401)).toBeNull();
        // Too few bows for the casts: no farm for the whole shelf.
        expect(again(35, 20)).toBeNull();
        // After cellar self-fund spends all 250 natures, ALCH_ALLOW_EMPTY=1 willow_longbow step skips cleanly once
        // the bank observation confirms 0 natures remain (avoids 74t empty-supply bank trip), while running with natures or no self-fund.
        const { shouldSkipPostSelfFundAlch } = await import('./plan-row-live');
        const alchSteps = (PLAN_ROWS['magic-alch-lundail'] as { steps: RowStep[] }).steps.slice(-2);
        expect(shouldSkipPostSelfFundAlch(alchSteps[1]!, true, selfView)).toBe(true);
        expect(shouldSkipPostSelfFundAlch(alchSteps[1]!, false, selfView)).toBe(false);
        const withNatures = parseStatusView({
            name: 'Solo',
            skills: [{ name: 'Magic', xp: xpForLevel(56) }],
            bank: [{ id: 847, name: 'Willow longbow', count: 145 }, { id: 561, name: 'Nature rune', count: 50 }],
        }, 'Solo')!;
        expect(shouldSkipPostSelfFundAlch(alchSteps[1]!, true, withNatures)).toBe(false);
        const noBankRead = parseStatusView({
            name: 'Solo',
            skills: [{ name: 'Magic', xp: xpForLevel(56) }],
            inventory: [{ id: 847, name: 'Willow longbow', count: 145 }],
        }, 'Solo')!;
        expect(shouldSkipPostSelfFundAlch(alchSteps[1]!, true, noBankRead)).toBe(false);
    });

    // plan-39-heroes-quest stopped in Scarface Pete's mansion (status: Hero's Quest started, 161 coins, Grip's keys, the
    // lava eel kit, black armour and ice gloves worn). Its rerun prices only the ship fares, so no knight farm walks it out.
    test('a started Heroes row with the resume kit held prices only the ship fares', () => {
        const cost = planRowInfo(planStageForRow('heroes-quest')!.id)!.coinCost;
        const kit = [995, 97, 307, 313, 1586, 1511, 590, 1588, 1590, 563, 556, 554].map(id => ({ id, name: `i${id}`, count: id === 995 ? 161 : 1 }));
        const worn = [1165, 1125, 1077, 1580].map(id => ({ id, name: `i${id}`, count: 1 }));
        const status = (state: string, inventory = kit) => parseStatusView({
            name: 'HaggisIron', inventory, equipment: worn, bank: [], quests: [{ id: 7363, name: "Hero's Quest", state }],
        }, 'HaggisIron');
        expect(status('started')!.startedQuests!.has("hero's quest")).toBe(true);
        expect(purchaseCost('heroes-quest', cost, status('started'))).toBe(60);
        // The armour is worn and one law, air and fire rune are held: the row prices the 23 runes short of its teleports.
        const runesOnly = 23 * 24 + 135 + 60;
        expect(purchaseCost('heroes-quest', cost, status('not started'))).toBe(runesOnly);
        // Without the tinderbox the eel is not cooked: the prep runs and the row keeps its price.
        expect(purchaseCost('heroes-quest', cost, status('started', kit.filter(i => i.id !== 590)))).toBe(runesOnly);
        // No bank read: the planner's price.
        expect(purchaseCost('heroes-quest', cost, null)).toBe(cost);
        expect(purchaseCost('rune-axe', 500, status('started'))).toBe(500);
    });

    // A fresh session has seen only the pack: a row with a coin cost reads the nearest bank unless it names one (route
    // chain 50040810155 seed 9: heroes-quest bought no armour with 1,795 of 6,850 coins and no farm).
    test('a row with a coin cost and no funding bank reads the nearest bank', () => {
        const info = (row: string) => planRowInfo(planStageForRow(row)!.id)!;
        const bank = (row: string) => { const i = info(row); return 'steps' in i.spec ? rowFundingBank(i.spec, i.coinCost) : 'no steps'; };
        expect(info('heroes-quest').coinCost).toBeGreaterThan(0);
        expect('fundingBank' in info('heroes-quest').spec).toBe(false);
        expect(bank('heroes-quest')).toBe('nearest');
        expect(bank('curse-kit')).toEqual([3185, 3436]);
        expect(rowFundingBank({}, 0)).toBeUndefined();
        for (const id of Object.keys(PLAN_ROWS)) {
            const stage = planStageForRow(id);
            const i = stage && planRowInfo(stage.id);
            if (i && 'steps' in i.spec && i.coinCost > 0) expect(rowFundingBank(i.spec, i.coinCost)).toBeDefined();
        }
    });

    test('a fresh curse-kit session prices the missing staff and thread after checking its bank', async () => {
        const price = (shop: string, name: string, baseCost: number) => {
            const p = PROFILES[shop]!;
            return unitBound({ name, baseCost }, undefined, undefined, shopRules(p.npc, p.npcSpot));
        };
        expect(PLAN_ROWS['curse-kit']).toMatchObject({ fundingBank: [3185, 3436] });
        expect(PLAN_ROWS['qp-frem-ikov-misc']).toMatchObject({ fundingBank: [3092, 3243] });
        expect(PLAN_ROWS['rune-pickaxe']).toMatchObject({ fundingBank: 'nearest' });
        expect(PLAN_ROWS['lundail-runes']).toMatchObject({ fundingBank: 'nearest' });
        const raw = { name: 'Solo', inventory: [], skills: [{ name: 'Thieving', xp: XP_99 }] };
        expect(parseStatusView(raw, 'Solo')!.bankObserved).toBe(false);
        const v = parseStatusView({ ...raw, bank: [{ id: 995, name: 'Coins', count: 16 }] }, 'Solo')!;
        expect(v.bankObserved).toBe(true);
        // The planner's cost: the staff and the 2 thread at 1 coin each.
        const kit = planRowInfo(planStageForRow('curse-kit')!.id)!.coinCost;
        expect(kit).toBe(1502);
        expect(purchaseCost('curse-kit', kit, v)).toBe(price('zaff', 'Staff of earth', 1500) + 2 * price('varrock_fancy_dress', 'Thread', 1));
        expect(coinFarmStep(purchaseCost('curse-kit', kit, v), v)).toMatchObject({ short: 1520 });
        v.ownedItems!.add('staff of earth');
        v.ownedCounts!.set(1734, 1);
        expect(purchaseCost('curse-kit', kit, v)).toBe(3);
        expect(purchaseCost('rune-pickaxe', 32000, v)).toBe(32000);
        // Watch Tower skips Catherby iron arrows + blue dragons once Dragon bones (536) are owned.
        expect(purchaseCost('watchtower', 1168, v)).toBe(1168);
        v.ownedCounts!.set(536, 1);
        v.ownedCounts!.set(1265, 1);
        v.ownedCounts!.set(233, 1);
        v.ownedCounts!.set(329, 20);
        expect(purchaseCost('watchtower', 1168, v)).toBe(150);
    });

    test('rune-pickaxe farms no knight coins when the account holds the pickaxe price', () => {
        const info = planRowInfo(planStageForRow('rune-pickaxe')!.id)!;
        if (!('steps' in info.spec)) throw Error('expected steps');
        expect(info.coinCost).toBe(32000);
        expect(info.spec.steps.some(s => /thieving|TARGET_COINS/.test(s.text))).toBe(false);
        expect(coinFarmStep(info.coinCost, view({ coins: 61339, skills: { Thieving: XP_99 } }))).toBeNull();
        expect(coinFarmStep(info.coinCost, view({ coins: 20000, skills: { Thieving: XP_99 } }))).toMatchObject({ short: 12000 });
    });

    test('Zaff retains both knight trip fares only when the balance is short', async () => {
        const { rowCoinFarm } = await import('./plan-row-live');
        const quote = (coins: number) => rowCoinFarm(1530, 0, view({ coins, skills: { Thieving: XP_99 } }), 'curse-kit');
        expect(quote(400)).toMatchObject({ short: 1190 });
        expect(quote(1530)).toBeNull();
    });

    test('the Nurmof order covers knight travel only on a shortfall and cannot buy a lower tier', async () => {
        const { rowCoinFarm } = await import('./plan-row-live');
        const quote = (coins: number) => rowCoinFarm(32000, 0, view({ coins, skills: { Thieving: XP_99 } }), 'rune-pickaxe');
        expect(quote(10107)).toMatchObject({ short: 21953 });
        expect(quote(32000)).toBeNull();
        const spec = PLAN_ROWS['rune-pickaxe']!;
        if (!('steps' in spec)) throw Error('expected purchase');
        expect(spec.steps[0]!.text).toContain('ITEMS=^Rune.pickaxe$');
        expect(spec.steps[0]!.text).toContain('shop-buy nurmof');
    });

    test('sweepQuestName and upcomingChainSweeps forward trailing sweep quests within a multi-quest row', () => {
        expect(sweepQuestName('scripts/aio-quester.ts sweep death')).toBe('death');
        expect(sweepQuestName('scripts/route/morytania-prep.ts')).toBeUndefined();
        const spec = planRowInfo(planStageForRow('qp-troll-chain')!.id)!.spec;
        expect('steps' in spec).toBe(true);
        if (!('steps' in spec)) return;
        const death = spec.steps.findIndex((s) => sweepQuestName(s.text) === 'death');
        expect(upcomingChainSweeps(spec.steps, death)).toEqual(['troll', 'eadgar', 'trolllove']);
        expect(upcomingChainSweeps(spec.steps, death + 2)).toEqual(['trolllove']);
        expect(upcomingChainSweeps(spec.steps, death + 3)).toEqual([]);
        // An account with 10 trout skips the river, and one without them fishes before the prep trip that packs them.
        expect(spec.steps.slice(0, death)).toMatchObject([
            { text: 'scripts/route/river-trout.ts 10', skipIfOwnedIds: [333], skipIfOwnedMin: 10 }, { text: 'scripts/route/eadgar-prep.ts' }]);
    });
});

test('Priest in Peril essence stops on the 50-essence bank count, not on a trip count', async () => {
    const { PLAN_ROWS, PRIEST_ESSENCE_STEP } = await import('./plan-stages');
    type Steps = { steps: { text: string; quest?: string }[] };
    const essence = (PLAN_ROWS['qp-morytania-chain'] as Steps).steps.filter(s => / mining essence /.test(s.text));
    expect(essence).toEqual([{ text: PRIEST_ESSENCE_STEP, quest: 'Priest in Peril' }]);
    expect(PRIEST_ESSENCE_STEP).toContain(' ESSENCE_BANK_TARGET=50 ');
    expect(PRIEST_ESSENCE_STEP).not.toContain('MAX_TRIPS');
    // The quest gives Drezel one essence per varp step from 10 to 60.
    expect(readFileSync(join(ROOT, 'scripts/generated/quest-priestperil.ts'), 'utf8')).toContain('10-60 one per rune essence');
});

test('a closed bank retains the observed stock and live Prayer XP for Legends and the burial steps', async () => {
    const { observedAccountView, prayerBuryStep } = await import('./plan-row-live');
    expect(PLAN_ROWS['legends-quest']).toMatchObject({ prayerBank: [3092, 3243] });
    expect(PLAN_ROWS['pray-finish']).toMatchObject({ prayerBank: [2615, 3332] });
    const stock = parseStatusView({ name: 'Iron', bank: [{ id: 536, count: 1 }, { id: 532, count: 35 }] }, 'Iron');
    const closed = (xp: number) => parseStatusView({
        name: 'Iron', skills: [{ name: 'Prayer', xp }], quests: [{ name: 'Watch Tower', state: 'complete' }],
    }, 'Iron');
    const before = observedAccountView(closed(341_262), stock);
    expect(legendsFourthPick(before).pick).toBe('Prayer');
    const bury = (PLAN_ROWS['pray-finish'] as { steps: RowStep[] }).steps[0]!;
    expect(stepDecision(prayerBuryStep(bury, before), before).run).toBe(true);
    expect(stepDecision(bury, observedAccountView(closed(1_106_262), stock)).run).toBe(false);
    expect(observedAccountView(stock, closed(0))).toBe(stock);
    expect(observedAccountView(null, stock)).toBe(stock);
});

test("a session with no bank read keeps the status row's bank and its own newer pack", async () => {
    const { observedAccountView } = await import('./plan-row-live');
    // Practice chain 50228336110: the status row held the 25 tutorial coins in the bank and an empty pack; Doric then
    // paid 180 coins into the pack, and the waterfall row saw 25 and asked for a coin farm.
    const status = parseStatusView({ name: 'Iron', inventory: [], bank: [{ id: 995, count: 25 }, { id: 536, count: 2 }] }, 'Iron');
    const session = parseStatusView({ name: 'Iron', inventory: [{ id: 995, count: 180 }, { id: 954, count: 1 }], equipment: [{ id: 1351, count: 1 }] }, 'Iron');
    const v = observedAccountView(session, status)!;
    expect(v.coins).toBe(205);
    expect([...v.ownedCounts!].sort((a, b) => a[0] - b[0])).toEqual([[536, 2], [954, 1], [995, 205], [1351, 1]]);
    expect(v.packUsed).toBe(2);
    // A session view with no pack list keeps the status row's pack.
    const noPack = parseStatusView({ name: 'Iron', skills: [{ name: 'Prayer', xp: 5 }] }, 'Iron');
    expect(observedAccountView(noPack, status)!.coins).toBe(25);
});

test('pray-finish keeps a dragon bone only until Watch Tower is complete', async () => {
    const { prayerBuryStep } = await import('./plan-row-live');
    const { PLAN_ROWS, WATCHTOWER_ARROW_STEP, WATCHTOWER_DRAGON_BONE_STEP } = await import('./plan-stages');
    type Steps = { steps: { text: string; skipIfOwnedIds?: number[] }[] };
    const wt = PLAN_ROWS.watchtower as Steps;
    expect(wt.steps[0]!.text).toBe(WATCHTOWER_ARROW_STEP);
    expect(wt.steps[3]!.text).toBe(WATCHTOWER_DRAGON_BONE_STEP);
    // Toban takes the bone and gives relic part 2375 for it (toban.rs2:39-41): with the part held he needs no bone.
    expect(wt.steps[0]!.skipIfOwnedIds).toEqual([536, 2375]);
    expect(wt.steps[3]!.skipIfOwnedIds).toEqual([536, 2375]);
    const rangeDone = (id: number) => parseStatusView({ name: 'Iron', skills: [{ name: 'Ranged', xp: 1047400 }], bank: [{ id, count: 1 }] }, 'Iron');
    const prep = (id: number) => wt.steps.slice(0, 4).filter(s => stepDecision(s, rangeDone(id)).run).map(s => s.text);
    const ranged = (PLAN_ROWS['ranged-dragons'] as Steps).steps;
    expect(prep(536)).toEqual([]);
    expect(prep(2375)).toEqual([]);
    expect(prep(861)).toEqual([WATCHTOWER_ARROW_STEP, WATCHTOWER_DRAGON_BONE_STEP]);
    expect(prep(72)).toEqual(prep(861));
    expect(prep(1513)).toEqual([WATCHTOWER_ARROW_STEP, ranged[1]!.text, WATCHTOWER_DRAGON_BONE_STEP]);
    expect(prep(995)).toEqual([WATCHTOWER_ARROW_STEP, ranged[0]!.text, ranged[1]!.text, WATCHTOWER_DRAGON_BONE_STEP]);
    const bury = (PLAN_ROWS['pray-finish'] as Steps).steps.find((s) => s.text.includes('BONE_ID=536'))!;
    expect(bury.text).toContain('BONE_RESERVE=1');
    // A restart that owns only the reserved bone skips the bury step: BURY_HELD fails with nothing above the reserve.
    const owning = (n: number) => view({ skills: { Prayer: 0 }, ownedCounts: new Map([[536, n]]) });
    expect(stepDecision(bury, owning(1))).toEqual({ run: false, why: 'item 536 owned 1 < 2' });
    expect(stepDecision(bury, owning(0))).toEqual({ run: false, why: 'item 536 not owned' });
    expect(stepDecision(bury, owning(16)).run).toBe(true);
    const complete = { ...owning(1), completeQuests: new Set(['watch tower']) };
    const released = prayerBuryStep(bury, complete);
    expect(released.text).toContain('BONE_RESERVE=0');
    expect(stepDecision(released, complete).run).toBe(true);
    expect(stepDecision(released, owning(0)).run).toBe(false);
    expect(prayerBuryStep(bury, owning(1)).text).toContain('BONE_RESERVE=1');
    expect(prayerBuryStep(bury, null)).toBe(bury);
    const { buildSkillerAndWorkerCases } = await import('../measure/skiller-bench-cases');
    const c = buildSkillerAndWorkerCases().find((x) => x.key === 'extra:watchtower-dragon-bone')!;
    expect([c.script, ...c.scriptArgs!].join(' ')).toBe(WATCHTOWER_DRAGON_BONE_STEP);
    const a = buildSkillerAndWorkerCases().find((x) => x.key === 'extra:watchtower-iron-arrows')!;
    expect([a.script, ...a.scriptArgs!].join(' ')).toBe(WATCHTOWER_ARROW_STEP);
});

test("the Waterfall row picks the Witch's House cheese and carries its gloves; Cook's Assistant ends at the kitchen", () => {
    const order = loadIronmanSeeds('realistic')[0]!;
    expect(order.indexOf('waterfall')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('waterfall')).toBeLessThan(order.indexOf('witchs-house'));
    const [cheese, sweep] = (PLAN_ROWS.waterfall as { steps: RowStep[] }).steps;
    expect(cheese).toEqual(WITCH_CHEESE_STEP);
    // No quest key: the step's output is the cheese, and it runs in a row before Witch's House.
    expect(cheese!.quest).toBeUndefined();
    const parsed = parseStep(cheese!.text);
    expect(parsed.script).toBe('scripts/aio-skiller.ts');
    expect(parsed.args.slice(0, 4)).toEqual(['foraging', 'spawn', String(CHEESE), '1']);
    const owned = parseStatusView({ name: 'Iron', bank: [{ id: CHEESE, name: 'Cheese', count: 1 }] }, 'Iron');
    expect(stepDecision(cheese!, owned)).toEqual({ run: false, why: `item ${CHEESE} already owned` });
    expect(stepDecision(cheese!, view()).run).toBe(true);
    expect(parseStep(sweep!.text).env.QUEST_SWEEP_CARRY).toBe(`${LEATHER_GLOVES}:1`);
    expect(sweep!.quest).toBe('Waterfall Quest');
    const [cook] = (PLAN_ROWS['cooks-assistant'] as { steps: RowStep[] }).steps;
    expect(parseStep(cook!.text).env.COOK_ROUTE_END_KITCHEN).toBe('1');
    expect(parseStep(cook!.text).env.COOK_ROUTE_KNIFE).toBe('1');
});

test("the bench cases run the Waterfall row's cheese step and the strict sweep environment", async () => {
    const { buildSkillerAndWorkerCases } = await import('../measure/skiller-bench-cases');
    const c = buildSkillerAndWorkerCases().find((x) => x.key === 'extra:witch-cheese-from-doric')!;
    expect([c.script, ...c.scriptArgs!].join(' ')).toBe(WITCH_CHEESE_STEP.text);
    const { STRICT_SWEEP_CASE_ENV } = await import('../measure/quest-sweep-cases');
    expect(STRICT_SWEEP_CASE_ENV).toEqual(STRICT_SWEEP_ENV);
});

test('row supplies ride earlier rows: ranged-30 keeps the Demon Slayer bones, the dragon nail trip makes the willow axe, a started quest skips its nails', () => {
    const order = rows();
    const stepsOf = (row: string) => (PLAN_ROWS[row] as Extract<(typeof PLAN_ROWS)[string], { steps: RowStep[] }>).steps;
    // Demon Slayer (qp-free-late) needs 25 bones; the chicken row before it banks them.
    expect(order.indexOf('ranged-30-unlock')).toBeLessThan(order.indexOf('qp-free-late'));
    expect(stepsOf('ranged-30-unlock')[0]!.text).toContain(' RANGED_LOOT=0 RANGED_KEEP_BONES=25 ');
    // wc-3t-draynor runs after dragon-slayer and takes the best banked axe.
    expect(order.indexOf('dragon-slayer')).toBeLessThan(order.indexOf('wc-3t-draynor'));
    const dragonNails = stepsOf('dragon-slayer').find(s => s.text.startsWith('scripts/route/steel-nails.ts'))!;
    expect(parseStep(dragonNails.text).args).toEqual(['12', 'QUEST=dragon', 'MITHRIL_AXE=1', 'ADAMANT_AXE=1']);
    // The Knight's Sword gives Smithing 82, so its row makes the nails and the axe first; FastHaggis chops after it.
    expect(stepsOf('knights-sword').at(-1)).toEqual({ text: dragonNails.text });
    expect(stepsOf('knights-sword').flatMap(s => s.quest ?? [])).toEqual(["The Knight's Sword"]);
    for (const account of ['FastHaggis', 'HaggisAgain', 'HaggisBTW']) {
        const own = loadIronmanAccountOrder(account)!;
        expect(own.indexOf('smith-15-unlock')).toBeLessThan(own.indexOf('knights-sword'));
        expect(own.indexOf('knights-sword')).toBeLessThan(own.indexOf('wc-3t-draynor'));
    }
    const horrorNails = stepsOf('qp-frem-ikov-misc').find(s => s.text.startsWith('scripts/route/steel-nails.ts'))!;
    expect(parseStep(horrorNails.text).args).toEqual(['8', 'QUEST=horror']);
    expect(stepsOf('mine-zoo-iron')[0]).toBe(KNIFE_STEP);
    expect(stepDecision(KNIFE_STEP, view({ ownedIds: new Set([KNIFE]) })).run).toBe(false);
    expect(stepDecision(KNIFE_STEP, view({ ownedIds: new Set() })).run).toBe(true);
    expect(parseStep(stepsOf('mine-zoo-iron')[1]!.text).env.BANK_IRON).toBe('271');
    expect(order.indexOf('mine-zoo-iron')).toBeLessThan(order.indexOf('smith-iron-furnace'));
});

test('the quest sweep exits the Troll Stronghold before any surface bank or wool trip', () => {
    const order = rows();
    const trolls = order.indexOf('qp-troll-chain');
    expect(trolls).toBeGreaterThanOrEqual(0);
    expect(order[trolls - 1]).toBe('regicide');
    const prep = (PLAN_ROWS.regicide as { steps: RowStep[] }).steps[0]!;
    expect(parseStep(prep.text).env.EADGAR_GRAIN).toBe('10');
    const next = order[trolls + 1]!;
    const step = (PLAN_ROWS[next] as { steps: RowStep[] }).steps[0]!;
    expect(sweepQuestName(step.text)).toBe('vampire');
    expect(order.indexOf('qp-morytania-chain')).toBeLessThan(order.indexOf('sheep-shearer'));
});

test('family-crest picks the snape grass of Plague City and Legends prep at Falador, and its bench case plays the step', async () => {
    const { SNAPE_GRASS_STEP } = await import('./plan-stages');
    const order = rows();
    expect(order.indexOf('family-crest')).toBeLessThan(order.indexOf('plague-city'));
    expect(order.indexOf('family-crest')).toBeLessThan(order.indexOf('legends-quest'));
    expect((PLAN_ROWS['family-crest'] as { steps: RowStep[] }).steps[0]).toBe(SNAPE_GRASS_STEP);
    expect(parseStep(SNAPE_GRASS_STEP.text).args.slice(0, 4)).toEqual(['foraging', 'spawn', '231', '3']);
    const c = buildSkillerAndWorkerCases().find((x) => x.key === 'extra:snape-grass-from-falador')!;
    expect([c.script, ...c.scriptArgs!].join(' ')).toBe(SNAPE_GRASS_STEP.text);
});

test('bank the beads before the tower and get glass buckets while already cooking beside Arhein', async () => {
    const steps = (id: string) => (PLAN_ROWS[id] as { steps: RowStep[] }).steps;
    expect(steps('knight-coins')[0]!.text).toContain('STRICT_IMP_ATTACK=99');
    expect(planStageForRow('tree-gnome-village')!.outputs.questsComplete).toEqual(['Tree Gnome Village']);
    expect(planStageForRow('knight-coins')!.outputs).toMatchObject({
        itemsHeld: ['Red bead', 'Yellow bead', 'Black bead', 'White bead'],
        skillsAt99: expect.arrayContaining(['Attack']),
    });
    expect(planStageForRow('imp-catcher')!.outputs.questsComplete).toEqual(['Imp Catcher']);
    expect(steps('imp-catcher').map(s => sweepQuestName(s.text))).toEqual(['imp']);
    expect(parseStep(steps('imp-catcher')[0]!.text).env).toMatchObject({ QUEST_SWEEP_NO_TOLL_BANK: '1', QUEST_SWEEP_CARRY: '946:1@2903/3148' });
    const buckets = steps('cook-catherby')[1]!;
    expect(buckets.text).toContain('shop-buy data:arheinstore');
    const { derivedProfile } = await import('../../packages/workers/src/market/shop-profiles');
    expect(derivedProfile('arheinstore')!.items.some(i => i.re.test('Bucket'))).toBe(true);
    expect(stepDecision(buckets, view()).run).toBe(true);
    expect(stepDecision(buckets, parseStatusView({ name: 'Iron', bank: [{id: 1925, name: 'Bucket', count: 10}] }, 'Iron')).run).toBe(false);
});

test('finish Fletching before the long quest sweep and leave strings for Ikov and Ranged', async () => {
    const order = rows();
    expect(order.indexOf('fletch-banked-willows')).toBeLessThan(order.indexOf('qp-frem-ikov-misc'));
    expect(order.indexOf('fletch-banked-willows')).toBeLessThan(order.indexOf('fletch-willow'));
    expect(order.indexOf('fletch-willow')).toBeLessThan(order.indexOf('qp-frem-ikov-misc'));
    expect(order.indexOf('fletch-willow')).toBeLessThan(order.indexOf('ranged-dragons'));
    const { willowLogsForBankStrings } = await import('../../packages/workers/src/bank-artisan/fletching');
    // Seed 8 after the banked bows, then the two guaranteed quest rewards. One string each for Ikov and Ranged.
    const before = 318000;
    expect(before).toBeGreaterThanOrEqual(xpForLevel(65));
    const remaining = (xp: number) => willowLogsForBankStrings(xp, XP_99, 348 - 2, 145);
    expect(remaining(before + 70310 + 200000)).toBeLessThan(remaining(before));
    const [chop, string] = (PLAN_ROWS['fletch-willow'] as { steps: RowStep[] }).steps;
    expect(chop!.text).toContain('FLETCH_STRING_RESERVE=2');
    expect(string!.text).toContain('INPUT_RESERVES={"1777":2}');
    // A resumed row strings the banked bows with no walk to the willows: live NotHaggis had 346 bows and 348 strings at
    // Fletching 92, and its second cut step walked 225 ticks and cut nothing.
    const view = (bows: number, strings: number) => parseStatusView({ name: 'x', skills: [{ name: 'Fletching', xp: 639877 }], inventory: [], equipment: [], bank: [{ id: 58, count: bows }, { id: 1777, count: strings }] }, 'x');
    expect(stepDecision(chop!, view(346, 348))).toMatchObject({ run: false, why: expect.stringContaining('346 unstrung bows') });
    expect(stepDecision(string!, view(346, 348)).run).toBe(true);
    expect(stepDecision(chop!, view(340, 348)).run).toBe(true);
    expect(stepDecision(chop!, view(346, 347)).run).toBe(true);
    // With no bank read the counts are unknown.
    expect(stepDecision(chop!, parseStatusView({ name: 'x', skills: [], inventory: [{ id: 58, count: 346 }, { id: 1777, count: 348 }] }, 'x')).run).toBe(true);
});

test('the magic log is chopped on the Ikov prep Seers visit; ranged-dragons keeps the step and skips on the owned log', async () => {
    const { MAGIC_LOG_STEP } = await import('./plan-stages');
    const ikov = (PLAN_ROWS['qp-frem-ikov-misc'] as { steps: RowStep[] }).steps;
    const at = ikov.indexOf(MAGIC_LOG_STEP);
    expect(ikov[at - 1]!.text).toBe('scripts/aio-quester.ts sweep misc');
    expect(ikov[at + 1]!.text).toBe('scripts/route/frem-ikov-misc-prep.ts ikov');
    expect((PLAN_ROWS['ranged-dragons'] as { steps: RowStep[] }).steps[0]).toBe(MAGIC_LOG_STEP);
    expect(MAGIC_LOG_STEP.skipIfOwnedIds).toContain(1513);
    expect(rows().indexOf('qp-frem-ikov-misc')).toBeLessThan(rows().indexOf('ranged-dragons'));
});

test('family-crest banks Lundail laws for its own and Biohazard teleports after crest-prep, before the sweep', async () => {
    const { CREST_BIOHAZARD_LAWS, CREST_TELEPORT_LAWS, BIOHAZARD_TELEPORT_LAWS } = await import('./plan-stages');
    const presets = (await import('../../packages/workers/src/quest/presets-data.json')).default as Record<string, { inventory: { id: number; count: number }[] }>;
    const laws = (k: string) => presets[k]!.inventory.filter((i) => i.id === 563).reduce((n, i) => n + i.count, 0);
    expect(CREST_TELEPORT_LAWS).toBe(laws('quest_crest'));
    expect(BIOHAZARD_TELEPORT_LAWS).toBe(laws('quest_biohazard'));
    expect(CREST_BIOHAZARD_LAWS).toBe(10);
    const steps = (PLAN_ROWS['family-crest'] as { steps: RowStep[] }).steps.map((s) => s.text);
    const law = steps.findIndex((t) => t.startsWith('scripts/route/lundail-laws.ts '));
    expect(steps[law]).toBe('scripts/route/lundail-laws.ts 10');
    expect(steps[law - 1]).toBe('scripts/route/crest-prep.ts');
    expect(steps[law + 1]).toContain('crest');
    expect(rows().indexOf('family-crest')).toBeLessThan(rows().indexOf('biohazard'));
});

test('the curse-kit row banks the vambraces thread from the Varrock fancy dress shop', async () => {
    const { VAMBRACES_THREAD_NEED } = await import('../../packages/workers/src/combat/magic-own-curse');
    const { PROFILES } = await import('../../packages/workers/src/market/preflight');
    expect(CURSE_KIT_THREAD).toBe(VAMBRACES_THREAD_NEED);
    const steps = (PLAN_ROWS['curse-kit'] as { steps: RowStep[] }).steps;
    const thread = steps.find(st => /ITEMS=\^Thread\$/.test(st.text))!;
    expect(thread.text).toContain(`STOCK_TARGET=${CURSE_KIT_THREAD}`);
    expect(thread.text).toContain('shop-buy varrock_fancy_dress');
    // qp-free-early buys one more for Elemental Workshop's bellows (qp-mid-skilling), right after Shield of Arrav.
    const early = (PLAN_ROWS['qp-free-early'] as { steps: RowStep[] }).steps;
    // The bank walk takes the pair quester to Varrock first (it stalled on the walk from the Seers' bank).
    expect(early.map(s => s.quest)).toEqual(['Shield of Arrav', 'Shield of Arrav', undefined, undefined]);
    expect(early[0]!.text).toBe('scripts/aio-logistics.ts bank-all 3185 3436 0');
    // Lowe's shop is between the palace and the thread shop: ranged-30-unlock needs more than the 25 starter arrows.
    const arrows = early[2]!;
    expect(arrows).toBe(RANGED_30_ARROW_STEP);
    const quiver = (count: number) => parseStatusView({ name: 'Iron', bank: [{ id: 882, name: 'Bronze arrow', count }] }, 'Iron');
    expect(stepDecision(arrows, quiver(25)).run).toBe(true);
    expect(stepDecision(arrows, quiver(RANGED_30_ARROWS)).run).toBe(false);
    expect(stepDecision(arrows, view({ skills: { Ranged: 1_000_000 } })).run).toBe(false);
    const afterArrav = early[3]!;
    expect(afterArrav.text).toContain(`STOCK_TARGET=${CURSE_KIT_THREAD + 1}`);
    expect(afterArrav.text).toContain('shop-buy varrock_fancy_dress');
    const owned = parseStatusView({ name: 'Iron', bank: [{ id: 1734, name: 'Thread', count: CURSE_KIT_THREAD }] }, 'Iron');
    expect(stepDecision(afterArrav, owned).run).toBe(true);
    expect(stepDecision(thread, owned).run).toBe(false);
    expect((PLAN_ROWS['curse-kit'] as { items: string[] }).items).toEqual(['Staff of earth', 'Thread']);
    expect(PROFILES.varrock_fancy_dress!.items.some(i => i.re.test('Thread'))).toBe(true);
});

test("qp-free-late banks Fishing Contest's garlic from Morgan's cupboard; the row runs before fishing-contest", () => {
    const order = rows();
    expect(order.indexOf('qp-free-late')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('qp-free-late')).toBeLessThan(order.indexOf('fishing-contest'));
    // The planner holds the same edge, so no searched order puts Fishing Contest first.
    expect(loadIronmanActivities().find(a => a.id === 'fishing-contest')!.requires).toContain('qp-free-late');
    const steps = (PLAN_ROWS['qp-free-late'] as { steps: RowStep[] }).steps;
    const at = steps.indexOf(GARLIC_STEP);
    expect(steps[at - 1]!.quest).toBe('Ernest the Chicken');
    const bank = steps[at + 1]!;
    expect(bank.text).toContain('bank-all');
    expect(steps[at + 2]!.text).toBe('scripts/route/strict-wool.ts 3');
    expect(stepDecision(bank, parseStatusView({ name: 'Iron', inventory: [] }, 'Iron')).run).toBe(false);
    for (const id of [1737, BALL_OF_WOOL]) {
        expect(stepDecision(bank, parseStatusView({ name: 'Iron', inventory: [{ id, count: 1 }] }, 'Iron')).run).toBe(true);
    }
    expect(GARLIC_STEP.quest).toBeUndefined();
    expect(parseStep(GARLIC_STEP.text).args.slice(0, 4)).toEqual(['foraging', 'spawn', String(GARLIC), '1']);
    const owned = parseStatusView({ name: 'Iron', bank: [{ id: GARLIC, name: 'Garlic', count: 1 }] }, 'Iron');
    expect(stepDecision(GARLIC_STEP, owned)).toEqual({ run: false, why: `item ${GARLIC} already owned` });
    expect(stepDecision(GARLIC_STEP, view()).run).toBe(true);
});

test('an item gather step skips when every quest that uses the item is complete, and only then', () => {
    // The quest presets that hold the item name its users; the partner presets are no quests.
    expect(itemConsumerQuests(GARLIC)).toEqual(['Fishing Contest', 'Vampire Slayer']);
    expect(itemConsumerQuests(CHEESE)).toEqual(["Witch's House"]);
    expect(GARLIC_STEP.skipIfQuestsDone).toEqual(itemConsumerQuests(GARLIC));
    expect(WITCH_CHEESE_STEP.skipIfQuestsDone).toEqual(itemConsumerQuests(CHEESE));
    // An account that finished both garlic quests (and none of the qp-free-late quests it gathers beside) makes no trip.
    const done = view({ completeQuests: new Set(['fishing contest', 'vampire slayer']) });
    expect(stepDecision(GARLIC_STEP, done)).toEqual({ run: false, why: 'every quest that uses the item is complete (Fishing Contest, Vampire Slayer)' });
    expect(planErrandRows(planStages().find(s => s.id.endsWith('-qp-free-late'))!.id, done).flatMap(r => r.steps).some(s => s.gives?.id === GARLIC)).toBe(false);
    // One user still open: the step runs (its own owned-item skip still applies).
    const half = view({ completeQuests: new Set(['fishing contest']) });
    expect(stepDecision(GARLIC_STEP, half).run).toBe(true);
    expect(planErrandRows(planStages().find(s => s.id.endsWith('-qp-free-late'))!.id, half).flatMap(r => r.steps).some(s => s.gives?.id === GARLIC)).toBe(true);
    // The quests of the row the step sits in are not its users.
    expect(stepDecision(GARLIC_STEP, view({ completeQuests: new Set(['romeo & juliet', 'demon slayer', 'ernest the chicken', 'prince ali rescue', 'clock tower']) })).run).toBe(true);
});

test('bank the Tourist Trap hammer and MM wool before the Digsite junk drops, only when carried', () => {
    const [bank, , dig] = (PLAN_ROWS['dig-site'] as { steps: RowStep[] }).steps;
    expect(bank!.text).toContain('bank-all 3269 3167');
    expect(dig!.quest).toBe('Digsite Quest');
    for (const id of [2347, BALL_OF_WOOL]) {
        const tools = [{ id, count: 1 }];
        expect(stepDecision(bank!, parseStatusView({ name: 'Iron', inventory: tools }, 'Iron')).run).toBe(true);
        expect(stepDecision(bank!, parseStatusView({ name: 'Iron', inventory: [], bank: tools }, 'Iron')).run).toBe(false);
    }
});

test('the Sheep Shearer bank-all runs only when the pack lacks room for 20 balls and the shears', () => {
    const [bank] = (PLAN_ROWS['sheep-shearer'] as { steps: RowStep[] }).steps;
    expect(bank!.text).toContain('bank-all');
    expect(bank!.needsFreeSlots).toBe(SHEEP_WOOL_SLOTS);
    const slots = (n: number) => Array.from({ length: n }, (_, i) => ({ id: 1000 + i, name: `Item ${i}`, count: 1 }));
    expect(stepDecision(bank!, parseStatusView({ name: 'Iron', inventory: slots(17) }, 'Iron')).run).toBe(true);
    // Held wool blocks the finite wool order, so the bank step runs even with room.
    expect(stepDecision(bank!, parseStatusView({ name: 'Iron', inventory: [...slots(6), { id: 1759, name: 'Ball of wool', count: 1 }] }, 'Iron')).run).toBe(true);
    expect(stepDecision(bank!, parseStatusView({ name: 'Iron', inventory: slots(7) }, 'Iron'))).toEqual({ run: false, why: 'pack has 21 free slots >= 21' });
    // A status row with no inventory list says nothing about the pack: the step runs.
    expect(stepDecision(bank!, view()).run).toBe(true);
    expect(parseStatusView({ name: 'Iron' }, 'Iron')!.packUsed).toBeUndefined();
});

test('the bench case runs the garlic step from Draynor Manor', async () => {
    const { buildSkillerAndWorkerCases } = await import('../measure/skiller-bench-cases');
    const c = buildSkillerAndWorkerCases().find((x) => x.key === 'extra:garlic-from-draynor-manor')!;
    expect([c.script, ...c.scriptArgs!].join(' ')).toBe(GARLIC_STEP.text);
});

test('the knight stop covers both Digsite ropes and the Shilo rope', async () => {
    const { DIG_ROPE_STEP, DIG_ROPES, QUEST_ROPES, ROPE, SLAYER_ROPES } = await import('./plan-stages');
    const order = rows();
    expect(order.indexOf('thieve-knights')).toBeLessThan(order.indexOf('dig-site'));
    const steps = (PLAN_ROWS['thieve-knights'] as { steps: RowStep[] }).steps;
    expect(steps.at(-1)).toBe(DIG_ROPE_STEP);
    expect(DIG_ROPE_STEP.quest).toBeUndefined();
    expect(QUEST_ROPES).toBe(DIG_ROPES + 1);
    // The ropes of the Slayer row come with a purchase that is due, and make none due.
    expect(SLAYER_ROPES).toBe(3);
    expect(DIG_ROPE_STEP.text).toContain(`STOCK_TARGET=${QUEST_ROPES + SLAYER_ROPES} `);
    expect(DIG_ROPE_STEP.text).toContain('shop-buy data:adventurershop');
    const { derivedProfile } = await import('../../packages/workers/src/market/shop-profiles');
    expect(derivedProfile('adventurershop')!.items.some(i => i.re.test('Rope'))).toBe(true);
    const ropes = (n: number) => parseStatusView({ name: 'Iron', bank: n ? [{ id: ROPE, name: 'Rope', count: n }] : [] }, 'Iron');
    expect(stepDecision(DIG_ROPE_STEP, ropes(0)).run).toBe(true);
    expect(stepDecision(DIG_ROPE_STEP, ropes(1)).run).toBe(true);
    expect(stepDecision(DIG_ROPE_STEP, ropes(2)).run).toBe(true);
    expect(stepDecision(DIG_ROPE_STEP, ropes(3))).toEqual({ run: false, why: `items ${ROPE} owned 3 >= 3` });
    expect(stepDecision(DIG_ROPE_STEP, parseStatusView({ name: 'Iron', inventory: [{ id: ROPE, name: 'Rope', count: 1 }], bank: [{ id: ROPE, name: 'Rope', count: 2 }] }, 'Iron')).run).toBe(false);
    expect(stepDecision(DIG_ROPE_STEP, view()).run).toBe(true);
    // A step with no count keeps the any-owned skip.
    expect(stepDecision(GARLIC_STEP, parseStatusView({ name: 'Iron', bank: [{ id: GARLIC, name: 'Garlic', count: 1 }] }, 'Iron')).run).toBe(false);
});

test('the bench case buys the thieve-knights row rope step', () => {
    const c = buildSkillerAndWorkerCases().find((x) => x.key === 'extra:dig-ropes-from-knights')!;
    const step = (PLAN_ROWS['thieve-knights'] as { steps: RowStep[] }).steps.at(-1)!;
    expect(c.scriptArgs).toEqual([step.text]);
});

test('the tourist-trap row buys the mithril scimitar unless a weapon fireMeleeWeapon ranks as high is owned', async () => {
    const { FIRE_MELEE_WEAPON_IDS, FIRE_MELEE_WEAPON_STEP, MITHRIL_SCIMITAR } = await import('./plan-stages');
    const { fireMeleeWeapon } = await import('../../packages/workers/src/quest/sweep-plan');
    const { loadGear } = await import('../../packages/knowledge/src/gear-query');
    const order = rows();
    for (const q of ['grand-tree', 'monkey-madness']) expect(order.indexOf('tourist-trap')).toBeLessThan(order.indexOf(q));
    const steps = (PLAN_ROWS['tourist-trap'] as { steps: RowStep[] }).steps;
    expect(steps[0]!.quest).toBe('The Tourist Trap');
    expect(steps[1]).toBe(FIRE_MELEE_WEAPON_STEP);
    expect(FIRE_MELEE_WEAPON_STEP.quest).toBeUndefined();
    expect(FIRE_MELEE_WEAPON_STEP.text).toContain('shop-buy zeke');
    const level = () => 99;
    const atLeast = loadGear().map(g => g.id).filter(id => id === MITHRIL_SCIMITAR || fireMeleeWeapon([{ id: MITHRIL_SCIMITAR, count: 1 }, { id, count: 1 }], level) === id);
    const spear = [{ id: 4158, count: 1 }];
    expect(fireMeleeWeapon(spear, s => s === 'Slayer' ? 54 : 99)).toBeUndefined();
    expect(fireMeleeWeapon(spear, s => s === 'Slayer' ? 55 : 99)).toBe(4158);
    expect([...FIRE_MELEE_WEAPON_IDS].sort((a, b) => a - b)).toEqual([...new Set(atLeast)].sort((a, b) => a - b));
    expect(fireMeleeWeapon([{ id: 1277, count: 1 }, { id: MITHRIL_SCIMITAR, count: 1 }], level)).toBe(MITHRIL_SCIMITAR);
    const owns = (id: number) => parseStatusView({ name: 'Iron', bank: [{ id, name: 'Weapon', count: 1 }] }, 'Iron');
    expect(stepDecision(FIRE_MELEE_WEAPON_STEP, owns(1277)).run).toBe(true);
    expect(stepDecision(FIRE_MELEE_WEAPON_STEP, owns(MITHRIL_SCIMITAR)).run).toBe(false);
    expect(stepDecision(FIRE_MELEE_WEAPON_STEP, owns(1333)).run).toBe(false);
});

test('the bench case runs the tourist-trap weapon step before the Digsite sweep', async () => {
    const { FIRE_MELEE_WEAPON_STEP } = await import('./plan-stages');
    const { buildQuestSweepCases } = await import('../measure/quest-sweep-cases');
    const c = buildQuestSweepCases().find((x) => x.key === 'extra:dig-from-trap-end-zeke')!;
    expect(c.scriptArgs![0]).toBe(FIRE_MELEE_WEAPON_STEP.text);
});

test('accountPlanSchedule and planRowTicks(row, account) read the account its own order, as its live run plays', () => {
    const before = process.env[PLAN_ACCOUNT_ENV];
    delete process.env[PLAN_ACCOUNT_ENV];
    try {
        const own = loadIronmanAccountOrder('MoreHaggis')!;
        expect(own.length).toBeGreaterThan(0);
        const schedule = accountPlanSchedule('MoreHaggis');
        expect(schedule.order.map(s => s.id)).toEqual(simulateIronmanSchedule(own, loadIronmanActivities(), { takenAt: 'none', boards: new Map() }, 'realistic').order.map(s => s.id));
        expect(schedule.boards).not.toEqual(planSchedule().boards);
        const row = own.find(r => planRowTicks(r) !== planRowTicks(r, 'MoreHaggis'))!;
        const step = schedule.order.find(s => s.id === row)!;
        expect(planRowTicks(row, 'MoreHaggis')).toBe(step.workTicks + step.travelTicks);
        expect(accountPlanSchedule('NoSuchAccount').order.map(s => s.id)).toEqual(planOrder());
        expect(process.env[PLAN_ACCOUNT_ENV]).toBeUndefined();
    } finally {
        if (before === undefined) delete process.env[PLAN_ACCOUNT_ENV]; else process.env[PLAN_ACCOUNT_ENV] = before;
    }
});

test('ranged-dragons banks Snape grass from Falador West Bank after Ranged 99 so Plague City and family-crest reuse it', async () => {
    const { SNAPE_GRASS_STEP } = await import('./plan-stages');
    const rangedSteps = (PLAN_ROWS['ranged-dragons'] as { steps: RowStep[] }).steps;
    expect(rangedSteps[rangedSteps.length - 1]).toBe(SNAPE_GRASS_STEP);
    expect((PLAN_ROWS['family-crest'] as { steps: RowStep[] }).steps[0]).toBe(SNAPE_GRASS_STEP);
    // Skips once >= 1 Snape grass is already banked (e.g. family-crest after ranged-dragons + Plague City leaves 2 banked).
    const withTwo = parseStatusView({ name: 'Iron', skills: [], bank: [{ id: 231, name: 'Snape grass', count: 2 }] }, 'Iron');
    expect(stepDecision(SNAPE_GRASS_STEP, withTwo).run).toBe(false);
    // Skips if both Plague City and Legends Quest are already complete.
    const bothDone = { ...parseStatusView({ name: 'Iron', skills: [], bank: [] }, 'Iron')!, completeQuests: new Set(['plague city', 'legends quest']) };
    expect(stepDecision(SNAPE_GRASS_STEP, bothDone).run).toBe(false);
    // Runs when 0 Snape grass is owned and either consumer quest is still open.
    const plagueDoneOnly = { ...parseStatusView({ name: 'Iron', skills: [], bank: [] }, 'Iron')!, completeQuests: new Set(['plague city']) };
    expect(stepDecision(SNAPE_GRASS_STEP, plagueDoneOnly).run).toBe(true);
});

test('the iron arrows come before the 20 limpwurt roots, so the hobgoblins train Ranged with the bow', () => {
    const { accounts, next } = JSON.parse(readFileSync(resolve(import.meta.dir, '../../packages/planner/src/ironman-seeds.json'), 'utf8')) as { accounts: Record<string, string[]>; next: string[] };
    for (const order of [next, accounts.MoreHaggis!, accounts.NotHaggis!, accounts.FastHaggis!, accounts.HaggisAgain!]) {
        expect(order.indexOf('arrows-own')).toBeLessThan(order.indexOf('qp-frem-ikov-misc'));
        expect(order.indexOf('smith-iron-furnace')).toBeLessThan(order.indexOf('arrows-own'));
    }
});

test('a run short of laws visits Lundail before the Morytania chain, once, on coins to spare', () => {
    const view = (laws: number, coins: number, done: string[] = []) => ({
        ...parseStatusView({ name: 'Iron', bank: [{ id: 563, name: 'Law rune', count: laws }, { id: 995, name: 'Coins', count: coins }], skills: [{ name: 'Magic', xp: 732_012 }] }, 'Iron')!,
        completeQuests: new Set(done),
    });
    expect((PLAN_ROWS['qp-morytania-chain'] as { steps: RowStep[] }).steps[0]).toBe(MORYTANIA_LAW_STEP);
    // Live HaggisBTW: 5 laws and 16,038 coins. Live HaggisAgain: 35 laws.
    expect(stepDecision(MORYTANIA_LAW_STEP, view(5, 16_038)).run).toBe(true);
    expect(stepDecision(MORYTANIA_LAW_STEP, view(35, 16_003)).run).toBe(false);
    expect(stepDecision(MORYTANIA_LAW_STEP, view(5, 5_999)).run).toBe(false);
    // A restart inside the chain does not go back to Ardougne.
    expect(stepDecision(MORYTANIA_LAW_STEP, view(5, 16_038, ['priest in peril'])).run).toBe(false);
});

test('a step that spent the farmed coins and then lacks a few gets one more farm, and no third one', () => {
    const view = (coins: number) => parseStatusView({ name: 'Solo', skills: [{ name: 'Thieving', xp: XP_99 }], bank: [{ id: 995, name: 'Coins', count: coins }] }, 'Solo')!;
    const feud = 'scripts/aio-quester.ts feud', lacks = (have: number) => `RESULT fail The Feud has ${have} coins: missing 995:600`;
    expect(coinFarmAgain(0, feud, lacks(0), view(0))).toContain('thieving knights TARGET_COINS=600 ');
    expect(coinFarmAgain(1, feud, lacks(576), view(576))).toContain('thieving knights TARGET_COINS=');
    expect(coinFarmAgain(COIN_FARMS, feud, lacks(576), view(576))).toBeNull();
});

test('an account without a purse gets a new one: a shop said no, or a resumed quest starts at a step without a price', () => {
    const view = (coins: number) => ({
        ...parseStatusView({ name: 'Solo', skills: [{ name: 'Thieving', xp: XP_99 }], bank: [{ id: 995, name: 'Coins', count: coins }] }, 'Solo')!,
        startedQuests: new Set(["hero's quest"]),
    });
    // cut-sweep --die heroes-quest@35: hero-prep walked from shop to shop for 1,900 ticks with 0 coins.
    const said = "RESULT fail hero-prep kit short  xp= at=2946,3368,0 ticks=1905 msgs=You don't have enough coins. / You don't have enough coins.";
    expect(coinRepairStep('scripts/route/hero-prep.ts', said, view(0), 747)).toContain('thieving knights TARGET_COINS=');
    expect(coinRepairStep('scripts/route/hero-prep.ts', said, view(5_000), 747)).toBeNull();
    const steps = (PLAN_ROWS['heroes-quest'] as { steps: RowStep[] }).steps;
    expect(resumeBeforeFarm(steps, view(0), () => 0)).toBe(0);
    expect(resumeBeforeFarm(steps, view(5_000), () => 0)).toBeGreaterThan(0);
});

test('a step that found no coins gets a farm step for them, and any other failure gets none', () => {
    const view = (coins: number) => parseStatusView({ name: 'Solo', skills: [{ name: 'Thieving', xp: XP_99 }], bank: [{ id: 995, name: 'Coins', count: coins }] }, 'Solo')!;
    const buy = 'scripts/aio-market.ts ITEMS=^Air.rune$ MAX_SPEND=700 COIN_RESERVE=50 -- shop-buy betty 600';
    expect(coinRepairStep(buy, 'RESULT fail boughtTotal=0 coinsLeft=0 stop=coin-reserve targetMet=0', view(0))).toContain('thieving knights TARGET_COINS=750 ');
    expect(coinRepairStep(buy, 'RESULT fail boughtTotal=0 stop=coin-reserve', view(750))).toBeNull();
    // An early account that a death left without its runes: the row ended 154 coins short with no farm.
    const early = { coins: 10, skills: {}, completeQuests: new Set<string>() } as unknown as AccountView;
    const lack = 'RESULT fail quest-sweep waterfall bought 0 of 6 Water rune from 1 sellers: out of coins (10 left), missing 995:';
    expect(coinRepairStep('scripts/aio-quester.ts sweep waterfall', `${lack}154`, early)).toContain('pickpocket-at-site man 48 ');
    expect(coinRepairStep('scripts/aio-quester.ts sweep waterfall', `${lack}442`, early)).toContain('pickpocket-at-site man 144 ');
    expect(coinRepairStep('scripts/aio-quester.ts sweep waterfall', `${lack}600`, early)).toBeNull();
    expect(coinRepairStep('scripts/generated/quest-favour.ts LAMP_SKILL=runecraft', 'RESULT fail One Small Favour has 7 coins: missing 995:300', view(7))).toContain('thieving knights TARGET_COINS=');
    expect(coinRepairStep('scripts/aio-quester.ts sweep crest', 'RESULT fail quest-sweep crest missing 995:1900 to buy 560 (pack 0, bank 23, planned 23, shop 1900)', view(23)))
        .toContain('thieving knights TARGET_COINS=1877 ');
    expect(coinRepairStep('scripts/aio-quester.ts sweep scorpion', 'RESULT fail quest-sweep scorpion withdraw short 995:603', view(65))).toContain('thieving knights TARGET_COINS=603 ');
    // A shop of The Golem or the ferry of Between a Rock with no coins in the pack, and a shop that was empty.
    expect(coinRepairStep('scripts/aio-quester.ts sweep golem', `RESULT fail The Golem: ${shopFailure('no papyrus', 12, 200)}`, view(12))).toContain('thieving knights TARGET_COINS=');
    expect(coinRepairStep('scripts/aio-quester.ts sweep golem', `RESULT fail The Golem: ${shopFailure('no papyrus', 800, 200)}`, view(800))).toBeNull();
    // The Tourist Trap with no coins for the way back into the desert.
    expect(coinRepairStep('scripts/aio-quester.ts sweep desertrescue', `RESULT fail ${shopFailure('The Tourist Trap has no Shantay pass', 3, 100)}`, view(3))).toContain('thieving knights TARGET_COINS=');
    // Robin's games in Ghosts Ahoy used the coins of the kit.
    expect(coinRepairStep('scripts/aio-quester.ts sweep ahoy', 'RESULT fail Ghosts Ahoy: missing 995:300 for Rune-Draw', view(10))).toContain('thieving knights TARGET_COINS=');
    const slayer = 'scripts/route/slayer-training.ts 99', short = 'RESULT fail Slayer Error: Slayer stock, cash or pack space short for 175: want 1 stock ';
    expect(coinRepairStep(slayer, short + '10 price 432 coins 287 pack 18', view(287))).toContain('thieving knights TARGET_COINS=2713 ');
    expect(coinRepairStep(slayer, short + '0 price 432 coins 287 pack 18', view(287))).toBeNull();
    expect(coinRepairStep(slayer, short + '10 price 432 coins 4000 pack 28', view(4000))).toBeNull();
    expect(coinRepairStep(slayer, 'RESULT fail Slayer Error: Slayer bank lacks fare and supply reserve', view(40))).toContain('thieving knights TARGET_COINS=2960 ');
    // The Fremennik Trials with 4,303 coins: the trip also pays the quests that the row still owes.
    const viking = 'scripts/aio-quester.ts sweep viking', poor = 'RESULT fail quest-sweep viking missing 995:5302 for the quest (pack and bank 4303)';
    expect(coinRepairStep(viking, poor, view(4303))).toContain('thieving knights TARGET_COINS=999 ');
    expect(coinRepairStep(viking, poor, view(4303), 7000)).toContain('thieving knights TARGET_COINS=2697 ');
    const runes = 'RESULT fail quest-sweep horror bought 24 of 38 Chaos rune from 1 sellers: out of coins (85 left), missing 995:1345';
    expect(coinRepairStep('scripts/aio-quester.ts sweep horror', runes, view(85), 7000)).toContain('thieving knights TARGET_COINS=6915 ');
    expect(coinRepairStep(viking, 'RESULT fail quest-sweep viking died=true', view(4303), 7000)).toBeNull();
    expect(coinRepairStep(buy, 'RESULT fail stop=stock-out', view(0))).toBeNull();
    expect(coinRepairStep('scripts/aio-quester.ts sweep crest', 'RESULT fail quest-sweep crest missing 560:8', view(0))).toBeNull();
});
