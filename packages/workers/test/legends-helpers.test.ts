import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    LEGENDS_LEAVE_PART,
    legendsGateWing,
    legendsLeavesFinal,
    legendsDaggerStep,
    legendsFurnaceCrystals,
    legendsHeroesToFight,
    legendsJournalEntry,
    legendsJournalStage,
    legendsViyeldiDead,
    LEGENDS_FIRE_SUMMON_RE,
    LEGENDS_WATER_SUMMON_RE,
    LEGENDS_ITEMS,
    LEGENDS_PRAYER_POTS,
    LEGENDS_CAVES_MIN_PRAYER,
    legendsBoostReserve,
    legendsDaggerThrown,
    legendsHoldPrayer,
    legendsSummonPrayer,
    needsLegendsCavesAltarRecharge,
    quietBullroarerSpot,
    watchGujuoMeditation,
    legendsGateLanding,
    legendsGuardToAsk,
    LEGENDS_REWARD_PLANNER,
    createTrainingPicker,
    decideKharaziBeltStep,
    inKharaziBelt,
    KHARAZI_JUNGLE_RECLICK_TICKS,
    LEGENDS_BOULDER_RECLICK_TICKS,
    guildLawTarget,
    legendsMagicGuildLawTarget,
    shouldWatchtowerToYanille,
    chooseLegendsAltarTeleport,
    planObliShiloNeed,
    hasObliShiloNeed,
    obliShiloBuySpecs,
    LEGENDS_RUNE_WALL,
    missingLegendsSupplies,
    shiloSwapLoadout,
    legendsOrbKeep,
    legendsOrbSpell,
    legendsRunesShort,
    legendsBoulderApproachWaypoints,
    legendsRockPocket,
    LEGENDS_DRIVE_POST_DIALOG_TICKS,
    legendsArdougneGemShopPlan,
    shiloGemExtraDropSlots,
    shouldEquipLegendsFinalAxe,
    LEGENDS_YOMMI_MAX_REFILLS,
    planYommiSeedStep,
    recordLegendsDialogPage,
} from '../src/quest/legends-helpers';
import { campReservedSlots, enterLegendsOctagram, legendsHandInGoods, soloSwapBFight, mineAndCutShiloGems, prepareLegendsSummon, SHILO_GEM_DRY_TICKS, SHILO_GEM_EMPTY_VISITS, SHILO_GEM_MAX_RELOGS, shiloGemsBuyable, shiloGemsEmptyError, shiloGemsLeave } from '../src/quest/legends-prep';
import { behindYanilleWeb, enterArdyDruidTower, ensurePrayerPots, farmRanarrFor, ICE_DUNGEON_CAMP, LAW_TRAVEL_RESERVE, inArdyDruidTower, inCampBox, inYanilleAgilityDungeon, pickYanilleBars, pickYanilleLedge, YANILLE_LEDGE_SOUTH_STAND, nearestLegendsCoinSeller, snapeGrassToPick } from '../src/quest/legends-prep';
import { LEGENDS_FARE_COINS, LEGENDS_GEM_PAIRS, LEGENDS_STARTED_COINS, legendsTrialGoodsLost, legendsWallRunesShort, legendsGuildDone, legendsKitHeld, legendsRowCoins, legendsRubySoldOut, planLegendsCoinBudget } from '../src/quest/legends-helpers';

import { FLEE_HP } from '../../core/src/hp-floor';
import { campFightActive, interruptedCampTarget, leaveKaramjaForAltar } from '../src/quest/legends-prep';
import { druidSitesTakenError, LEGENDS_DRUID_OFFLINE_TICKS, LEGENDS_DRUID_RESOURCE_SITE, legendsDruidWalk } from '../src/quest/legends-prep';
import { acquireUnpoweredOrb, soloOrbForCaves, exitYanilleAgilityDungeon, inYanilleDruidRoom, inYanilleStairsCell, inYanilleTownDungeon, prepSoloSegA } from '../src/quest/legends-prep';
import { CAMP_CONTEST_FAST_REFUSALS, CAMP_CONTEST_SAMPLE_TICKS, CAMP_IDLE_LEAVE_TICKS, campKitTeleportRunes, campLeaveReason, legendsDruidSiteOrder, orderLegendsDruidSites, shouldLeaveContestedDruidSite } from '../src/quest/legends-helpers';
import { classifyDruidRefusal, druidRefusalStep } from '../src/bank-artisan/druid-loop-steps';
import { DRUID_CENSUS_SITES } from '../src/bank-artisan/druid-site-census';
import { parseSiteToken, RESOURCE_SITES } from '../../core/src/site-census';
import { isContestedWait, parseWaitOffline } from '../../core/src/wait-offline';
import { relogHandle } from '../src/quest/prep-utils';
import { componentId } from '../../core/src/logout';
import { questDefinitions } from '../../core/src/quest-status';

describe('Legends ranarr druid sites', () => {
    test('the site order follows the druid worker: fastest empty site first, with its door needs', () => {
        // Live HaggisIron and IronKilt: Thieving 99, Agility 82 and 99, a banked lockpick.
        expect(legendsDruidSiteOrder({ agility: 82, thieving: 99, lockpick: true })).toEqual(['yanille', 'taverley', 'ardougne']);
        expect(legendsDruidSiteOrder({ agility: 82, thieving: 99, lockpick: false })).toEqual(['taverley', 'ardougne']);
        expect(legendsDruidSiteOrder({ agility: 56, thieving: 99, lockpick: true })).toEqual(['taverley', 'ardougne']);
        expect(legendsDruidSiteOrder({ agility: 99, thieving: 45, lockpick: true })).toEqual(['taverley']);
    });

    test('contested messages block the druid, then the camp leaves', () => {
        const refusal = classifyDruidRefusal('Someone else is fighting that.');
        expect(refusal).toBe('contested');
        expect(druidRefusalStep(refusal!, { stateTick: 10, lastDamageTick: -1 })).toEqual({ kind: 'block', ticks: 8 });
        // Kills keep the camp; 4 refusals in the 100-tick sample reach the druid worker's switch rate.
        expect(campLeaveReason({ now: 100, siteStartTick: 0, lastProgressTick: 95, refusals: 3 })).toBeNull();
        expect(campLeaveReason({ now: CAMP_CONTEST_SAMPLE_TICKS - 1, siteStartTick: 0, lastProgressTick: 95, refusals: CAMP_CONTEST_FAST_REFUSALS - 1 })).toBeNull();
        expect(campLeaveReason({ now: CAMP_CONTEST_SAMPLE_TICKS, siteStartTick: 0, lastProgressTick: 95, refusals: 4 })).toBe('contested');
        // Live IronKilt plan-61: 25 refusals at Yanille and 24 at Taverley in 100 site ticks; 8 come at about 33.
        expect(CAMP_CONTEST_FAST_REFUSALS).toBe(8);
        expect(campLeaveReason({ now: 33, siteStartTick: 0, lastProgressTick: 30, refusals: CAMP_CONTEST_FAST_REFUSALS })).toBe('contested');
        // No XP and no loot for a full druid respawn and more: idle, well before the 120-tick live watch abort.
        expect(campLeaveReason({ now: CAMP_IDLE_LEAVE_TICKS - 1, siteStartTick: 0, lastProgressTick: 0, refusals: 0 })).toBeNull();
        expect(campLeaveReason({ now: CAMP_IDLE_LEAVE_TICKS, siteStartTick: 0, lastProgressTick: 0, refusals: 0 })).toBe('idle');
    });

    test('each druid site has a census box equal to the druid worker census', () => {
        for (const [site, key] of Object.entries(LEGENDS_DRUID_RESOURCE_SITE)) {
            const { druids: _druids, ...box } = DRUID_CENSUS_SITES[site as keyof typeof DRUID_CENSUS_SITES];
            expect(RESOURCE_SITES[key] as object).toEqual(box);
            expect(parseSiteToken(druidSitesTakenError('ranarr', [site as keyof typeof LEGENDS_DRUID_RESOURCE_SITE]))).toBe(key);
        }
    });

    test('shouldLeaveContestedDruidSite stays on the best live site when every remaining site is worse', () => {
        // Without a census, leaves whenever another site remains.
        expect(shouldLeaveContestedDruidSite('yanille', ['taverley', 'ardougne'])).toBe(true);
        expect(shouldLeaveContestedDruidSite('yanille', [])).toBe(false);
        // Live MoreHaggis snapshot: yanille=3 (62.4t/h), taverley=8 (166.3t/h), ardougne=2 (119.0t/h).
        const live = { yanille: 3, taverley: 8, ardougne: 2 };
        expect(shouldLeaveContestedDruidSite('yanille', ['taverley', 'ardougne'], live)).toBe(false);
        expect(shouldLeaveContestedDruidSite('taverley', ['ardougne'], live)).toBe(true);
        // Moves when a remaining site is empty or strictly beats the current rate.
        expect(shouldLeaveContestedDruidSite('yanille', ['taverley', 'ardougne'], { yanille: 3, taverley: 0, ardougne: 2 })).toBe(true);
        expect(shouldLeaveContestedDruidSite('yanille', ['ardougne'], { yanille: 8, ardougne: 1 })).toBe(true);
    });

    test('orderLegendsDruidSites skips inline-contested sites without emptying a single-site list', () => {
        expect(orderLegendsDruidSites(['yanille', 'taverley', 'ardougne'], new Set(['yanille']))).toEqual(['taverley', 'ardougne']);
        expect(orderLegendsDruidSites(['yanille'], new Set(['yanille']))).toEqual(['yanille']);
        expect(orderLegendsDruidSites(['taverley', 'ardougne'])).toEqual(['taverley', 'ardougne']);
    });

    test('campKitTeleportRunes withdraws surplus teleport runes while preserving quest reserve laws', () => {
        expect(campKitTeleportRunes({ 563: 6, 555: 20, 556: 50 })).toEqual([]);
        expect(campKitTeleportRunes({ 563: 9, 555: 37, 556: 186 })).toEqual([
            { id: 563, amount: 3 },
            { id: 555, amount: 6 },
            { id: 556, amount: 12 },
        ]);
        expect(campKitTeleportRunes({ 563: 15, 555: 2, 556: 0 })).toEqual([
            { id: 563, amount: 4 },
            { id: 555, amount: 2 },
        ]);
    });
});

test('a pickup interrupts only the outgoing camp attack and permits a bounded retry', () => {
    const box = { x0: 2560, x1: 2564, z0: 3354, z1: 3359 };
    const camp = { label: 'tower', npc: /^chaos druid$/i, npcBox: box, lootBox: box, home: { x: 2562, z: 3356 } };
    const npc = { index: 6061, hp: 12, x: 2563, z: 3356, reachable: true, name: 'Chaos druid', targetIndex: 32769, inCombat: true };
    const pick = (patch = {}, targetType = 'none', until = 0) => interruptedCampTarget(
        { player: { combat: { inCombat: true, targetType } }, nearbyNpcs: [{ ...npc, ...patch }] },
        camp, 6061, 1, 219, new Map([[6061, until]]));
    expect(pick()).toEqual(npc);
    expect(pick({}, 'none', 219)).toEqual(npc);
    expect(pick({}, 'none', 220)).toBeUndefined();
    for (const target of ['npc', 'player']) expect(pick({}, target)).toBeUndefined();
    for (const patch of [{ hp: 0 }, { reachable: false }, { x: 2569 }, { name: 'Guard' }, { targetIndex: 32770 }])
        expect(pick(patch)).toBeUndefined();
});

test('with no target of its own the camp fights the druid that hits the account, its last target first', () => {
    const box = { x0: 2607, x1: 2618, z0: 9481, z1: 9490 };
    const camp = { label: 'room', npc: /^chaos druid$/i, npcBox: box, lootBox: box, home: { x: 2613, z: 9485 } };
    const druid = (index: number) => ({ index, hp: 8, x: 2615, z: 9486, reachable: true, name: 'Chaos druid', targetIndex: 32769, inCombat: true });
    const pick = (last: number | undefined, npcs: ReturnType<typeof druid>[], held: Array<[number, number]> = []) => interruptedCampTarget(
        { player: { combat: { inCombat: true, targetType: 'none' } }, nearbyNpcs: npcs }, camp, last, 1, 100, new Map(held))?.index;
    expect(pick(undefined, [druid(2411)])).toBe(2411);
    expect(pick(2409, [druid(2411)])).toBe(2411);
    expect(pick(2411, [druid(2409), druid(2411)])).toBe(2411);
    expect(pick(undefined, [druid(2411)], [[2411, 101]])).toBeUndefined();
});

test('a stale hit bar does not hold the druid camp after the kill', () => {
    const player = { combat: { inCombat: true, targetType: 'npc', targetIndex: 11 } };
    const ended = { player, nearbyNpcs: [{ index: 11, hp: 0 }] };
    expect(campFightActive(ended, 11, 4)).toBe(false);
    expect(campFightActive({ player, nearbyNpcs: [] }, 11, 4)).toBe(false);
    expect(campFightActive({ player }, 11, 4)).toBe(true);
    expect(campFightActive({ player, nearbyNpcs: [{ index: 11, hp: 1 }] }, 11, 4)).toBe(true);
    expect(campFightActive({ player, nearbyNpcs: [{ index: 12, targetType: 'player', targetIndex: 4 }] }, 11, 4)).toBe(true);
});

test('a refused druid that another player keeps hitting is not the camp fight', () => {
    // After the refusal the account still faces druid 11; the rival's hits keep inCombat true.
    const player = { combat: { inCombat: true, targetType: 'npc', targetIndex: 11 } };
    const rival = { player, nearbyNpcs: [{ index: 11, hp: 9, targetType: 'player', targetIndex: 7 }] };
    expect(campFightActive(rival, undefined, 4)).toBe(true);
    expect(campFightActive(rival, undefined, 4, 11)).toBe(false);
    // A druid that hits the account is a fight, refused or not; another target is not the refused one.
    expect(campFightActive({ player, nearbyNpcs: [{ index: 11, hp: 9, targetType: 'player', targetIndex: 4 }] }, undefined, 4, 11)).toBe(true);
    expect(campFightActive(rival, undefined, 4, 12)).toBe(true);
});

test('Gujuo suppresses six three-tick restarts per fresh ritual, never extending on stale text', () => {
    const line = 'Gujuo places the bowl on the floor in front of you, and leads you into a deep';
    const texts = ['#1:' + line];
    const meditating = watchGujuoMeditation(texts);
    expect(meditating(46864)).toBe(false);
    texts.push('#46866:' + line, '#46866:meditation...');
    for (let t = 46867; t <= 46882; t += 3) expect(meditating(t)).toBe(true);
    texts.push('Would you like to try again?');
    expect(meditating(46885)).toBe(false);
    texts.push('#46889:' + line);
    expect(meditating(46890)).toBe(true);
    expect(meditating(46908)).toBe(false);
});

test('bullroarer avoids animals inside the inclusive ten-tile retaliation radius', () => {
    expect(quietBullroarerSpot([])).toEqual({ x: 2815, z: 2935 });
    expect(quietBullroarerSpot([{ x: 2821, z: 2927 }]).x).toBe(2810);
    expect(quietBullroarerSpot([{ x: 2800, z: 2933 }]).x).toBe(2815);
    expect(quietBullroarerSpot([{ x: 2821, z: 2927, hp: 0 }]).x).toBe(2815);
    expect(quietBullroarerSpot([{ x: 2826, z: 2927, tileX: 2821 }]).x).toBe(2810);
});

test('Legends entry requires a gate landing even when the guard wanders north', () => {
    expect(legendsGateLanding(2732, 3350)).toBe(false);
    expect(legendsGateLanding(2729, 3348)).toBe(false);
    expect(legendsGateLanding(2728, 3350)).toBe(true);
    expect(legendsGateLanding(2729, 3350)).toBe(true);
});

/** The part of a session that a teleport cast reads: ticks that go on by themselves, and the law runes in the pack. */
const castSession = (laws: () => number, cast: (componentId: number) => void) => {
    let tick = 0;
    return {
        tick: () => tick,
        onTick(callback: () => void) {
            let active = true;
            const step = () => { if (active) { tick++; callback(); queueMicrotask(step); } };
            queueMicrotask(step);
            return () => { active = false; };
        },
        sdk: { getSkill: () => ({ baseLevel: 99 }), getState: () => ({}), getInventory: () => [{ id: LEGENDS_ITEMS.law, count: laws(), slot: 0 }] },
        direct: async (a: any) => { cast(a.componentId); return { success: true }; },
    };
};

test('a funded Shilo recharge casts before trying a cross-island walk, checks the landing and casts a dropped spell again', async () => {
    const casts: number[] = [];
    let worldZ = 2956;
    const q = {
        pos: () => ({ worldX: worldZ === 2956 ? 2853 : 2758, worldZ }),
        cnt: (id: number) => id === 563 ? 3 : id === 556 ? 25 : 0,
        s: castSession(() => 3, id => { if (casts.push(id) === 2) worldZ = 3477; }),
    };
    expect(await leaveKaramjaForAltar(q as any)).toBe('camelot');
    await leaveKaramjaForAltar(q as any);
    expect(casts).toEqual([componentId('magic:camelot_teleport'), componentId('magic:camelot_teleport')]);
});

test('the cave wall runes are the server wall order, and a recharge before the wall leaves its 2 laws', async () => {
    // quest_legends.rs2 [oplocu,lgancientwalldoor]: soul, mind, earth, law, law.
    expect([...LEGENDS_RUNE_WALL]).toEqual([[566, 1], [558, 1], [557, 1], [563, 2]]);
    // Live HaggisIron plan-61 held only the 2 wall laws; a Camelot Teleport spent one and the wall refused the second.
    const shilo = { worldX: 2853, worldZ: 2956 };
    let casts = 0, pos = shilo;
    let keep: ReadonlyMap<number, number> | undefined = LEGENDS_RUNE_WALL;
    let laws = 2;
    const q = {
        pos: () => pos,
        cnt: (id: number) => id === 563 ? laws : id === 556 ? 25 : 0,
        keptForQuest: () => keep,
        s: castSession(() => laws, () => { casts++; pos = { worldX: 2757, worldZ: 3478 }; }),
    };
    await leaveKaramjaForAltar(q as any);
    expect(casts).toBe(0);
    laws = 3;
    await leaveKaramjaForAltar(q as any);
    expect(casts).toBe(1);
    pos = shilo;
    laws = 2;
    keep = undefined;
    await leaveKaramjaForAltar(q as any);
    expect(casts).toBe(2);
});
describe('createTrainingPicker', () => {
    test('tracks repeated skill selections like 3x Prayer + 1x Herblore until each XP gain occurs', () => {
        const xp: Record<string, number> = { Prayer: 75_000, Herblore: 2_673_000 };
        const picker = createTrainingPicker(LEGENDS_REWARD_PLANNER, (k) => xp[k] ?? 0);

        expect(picker.remaining()).toEqual(['Prayer', 'Herblore']);
        expect(picker.isSatisfied()).toBe(false);
        expect(picker.pickPatterns().some((r) => r.test('* Prayer *'))).toBe(true);

        // 1st Prayer reward (+191,250 XP)
        xp.Prayer! += 191_250;
        expect(picker.counts()).toEqual({ Prayer: 1, Herblore: 0 });
        expect(picker.remaining()).toEqual(['Prayer', 'Herblore']);

        // 2nd Prayer reward (+191,250 XP)
        xp.Prayer! += 191_250;
        expect(picker.counts()).toEqual({ Prayer: 2, Herblore: 0 });
        expect(picker.remaining()).toEqual(['Prayer', 'Herblore']);

        // 3rd Prayer reward (+191,250 XP) -> Prayer fulfilled, only Herblore left
        xp.Prayer! += 191_250;
        expect(picker.counts()).toEqual({ Prayer: 3, Herblore: 0 });
        expect(picker.remaining()).toEqual(['Herblore']);
        expect(picker.pickPatterns().some((r) => r.test('* Prayer *'))).toBe(false);
        expect(picker.pickPatterns().some((r) => r.test('* Herblore *'))).toBe(true);
        expect(picker.isSatisfied()).toBe(false);

        // 4th pick: Herblore reward
        xp.Herblore! += 191_250;
        expect(picker.counts()).toEqual({ Prayer: 3, Herblore: 1 });
        expect(picker.remaining()).toEqual([]);
        expect(picker.isSatisfied()).toBe(true);
    });

    test('supports 4 distinct skills', () => {
        const xp: Record<string, number> = { Attack: 100, Defence: 100, Strength: 100, Hitpoints: 100 };
        const picker = createTrainingPicker(['Attack', 'Defence', 'Strength', 'Hitpoints'], (k) => xp[k] ?? 0);
        xp.Attack! += 30_000;
        xp.Defence! += 30_000;
        expect(picker.remaining()).toEqual(['Strength', 'Hitpoints']);
        xp.Strength! += 30_000;
        xp.Hitpoints! += 30_000;
        expect(picker.isSatisfied()).toBe(true);
    });
});

test('the pocket west of the plants is not the belt: a run there goes round to a column that opens', () => {
    // Whole route 51817277049, seed 11: the talk with Gujuo ended at 2813,2937, and the run waited for a plant at 2813,2940.
    expect(inKharaziBelt({ x: 2813, z: 2937 })).toBe(false);
    expect(inKharaziBelt({ x: 2816, z: 2937 })).toBe(true);
    expect(inKharaziBelt({ x: 2819, z: 2939 })).toBe(true);
    expect(inKharaziBelt({ x: 2816, z: 2936 })).toBe(false);
    expect(inKharaziBelt({ x: 2816, z: 2940 })).toBe(false);
});

describe('decideKharaziBeltStep', () => {
    test('returns done when past target z and aligns/chops/waits cleanly', () => {
        expect(decideKharaziBeltStep([], { x: 2816, z: 2940 }, 2816, 1, 2940, () => false)).toEqual({ kind: 'done' });
        expect(decideKharaziBeltStep([], { x: 2816, z: 2936 }, 2816, -1, 2936, () => false)).toEqual({ kind: 'done' });
        expect(decideKharaziBeltStep([], { x: 2817, z: 2940 }, 2816, -1, 2936, (tx, tz) => tx === 2816 && tz === 2940)).toEqual({
            kind: 'align',
            x: 2816,
            z: 2940,
        });
        expect(
            decideKharaziBeltStep(
                [{ id: 2887, x: 2816, z: 2937 }],
                { x: 2816, z: 2936 },
                2816,
                1,
                2940,
                () => false,
            ),
        ).toEqual({ kind: 'chop', loc: { id: 2887, x: 2816, z: 2937 } });
        expect(
            decideKharaziBeltStep(
                [{ id: 2888, x: 2816, z: 2937 }],
                { x: 2816, z: 2936 },
                2816,
                1,
                2940,
                () => false,
            ),
        ).toEqual({ kind: 'wait_respawn', x: 2816, z: 2937 });
    });
});

describe('Nezikchened summons', () => {
    const actor = (points: number, doses: number, effect: 'both' | 'points' | 'inventory' = 'both', receiptTicks = 1) => {
        const held = (id: number) => LEGENDS_PRAYER_POTS[4 - doses] === id;
        const sent: number[] = [];
        const inputs: number[] = [];
        let tick = 0;
        const q = {
            st: () => ({ prayers: { prayerPoints: points } }),
            has: held, cnt: (id: number) => Number(held(id)), slot: (id: number) => held(id) ? 6 : undefined,
            guard: async () => {}, waitUntil: async (f: () => boolean) => f(),
            waitTicks: async (n: number) => { tick += n; },
            fail: async (message: string) => { throw Error(message); },
            s: {
                tick: () => tick,
                sdk: { getSkill: () => ({ baseLevel: 83 }) },
                direct: async (action: { slot: number }) => {
                    sent.push(action.slot);
                    inputs.push(tick);
                    tick += receiptTicks;
                    if (effect !== 'inventory') points = Math.min(83, points + 27);
                    if (effect !== 'points') doses--;
                },
            },
        };
        return { q: q as any, sent, inputs, remaining: () => doses, points: () => points };
    };
    test('scripted losses use base Prayer even when partly depleted, and partial bottles count by dose', () => {
        const count = (id: number) => Number(id === 141 || id === 143);
        expect(legendsSummonPrayer('fire', 83, 0, count)).toMatchObject({ drain: 74, doses: 3, needed: 0, covered: true, after: true });
        expect(legendsSummonPrayer('water', 83, 18, count).drain).toBe(18);
        // One dose stays for the points after the drain; the heroes before the final drain need 70 points.
        expect(legendsSummonPrayer('final', 83, 71, count)).toMatchObject({ drain: 62, needed: 0, after: true });
        expect(legendsSummonPrayer('final', 83, 20, count)).toMatchObject({ needed: 2, covered: true, after: true });
        expect(legendsSummonPrayer('final', 83, 20, id => Number(id === 143)).covered).toBe(false);
        // Full points do not replace the dose after the drain (hosted runs 52638297594 and 52638404001).
        expect(legendsSummonPrayer('final', 83, 83, () => 0)).toMatchObject({ needed: 0, covered: false });
        expect(legendsSummonPrayer('final', 83, 83, id => Number(id === 143))).toMatchObject({ needed: 0, covered: true, after: true });
        expect(legendsSummonPrayer('fire', 83, 42, id => Number(id === 143))).toMatchObject({ needed: 0, covered: true, after: true });
        expect(legendsSummonPrayer('fire', 83, 42, () => 0)).toMatchObject({ covered: false, after: false });
        expect(legendsSummonPrayer('fire', 43, 43, count)).toMatchObject({ drain: 38, needed: 0 });
    });
    test('the prayer is on before a hero dies and through the summon, where the server drops its button', () => {
        expect(legendsHoldPrayer({ healthPercent: 90 }, false)).toBe(false);
        expect(legendsHoldPrayer({ healthPercent: null }, false)).toBe(false);
        expect(legendsHoldPrayer({ healthPercent: 20 }, false)).toBe(true);
        expect(legendsHoldPrayer(undefined, false)).toBe(true);
        expect(legendsHoldPrayer({ healthPercent: 100 }, true)).toBe(true);
        // The quest ends with Nezikchened, so no prayer has to stay on for a summon after him.
        expect(legendsHoldPrayer({ healthPercent: 20 }, false, true)).toBe(false);
        expect(legendsHoldPrayer({ healthPercent: 20 }, true, true)).toBe(true);
        const thrown = { tick: 4865, text: 'The demon takes out a dark dagger and throws it at you.' };
        expect(legendsDaggerThrown({ tick: 4865, gameMessages: [thrown, { tick: 4865, text: 'But you neatly manage to dodge the attack.' }] })).toBe(true);
        expect(legendsDaggerThrown({ tick: 4867, gameMessages: [thrown] })).toBe(false);
        expect(legendsDaggerThrown({ tick: 4865, gameMessages: [{ tick: 4865, text: 'You hit Viyeldi squarely with the dagger.' }] })).toBe(false);
    });
    test('the boost of a Legends fight leaves the points of the later fights that have no refill before them', () => {
        // The caves: 85 points at the first hero. The water summon needs 22 after the last one, and its fight 20 more.
        expect(legendsBoostReserve('hero 936', 'san', 100)).toBe(74);
        expect(legendsBoostReserve('hero 938', 'ranalph', 0)).toBeGreaterThanOrEqual(42);
        expect(legendsBoostReserve('nezikchened water', 'nez', 0)).toBe(Infinity);
        // The final fight: each hero keeps the protection of the next ones, and the summon after them drains the rest.
        expect(legendsBoostReserve('final', 'san', 0)).toBe(legendsBoostReserve('final', 'irvig', 100));
        expect(legendsBoostReserve('final', 'irvig', 0)).toBe(legendsBoostReserve('final', 'ranalph', 100));
        expect(legendsBoostReserve('final', 'nez', 50)).toBe(9);
        // No boost makes a fight drink a dose (below 6 points) that a later drain needs.
        for (const [fight, foe] of [['nezikchened', 'nez'], ['final', 'ranalph']]) expect(legendsBoostReserve(fight!, foe, 0)).toBeGreaterThanOrEqual(8);
        // No known foe in view: no boost.
        expect(legendsBoostReserve('final', undefined, 100)).toBe(Infinity);
    });
    test('needsLegendsCavesAltarRecharge catches MoreHaggis s7/s8 36-pt dry caves entry and counts partial doses', () => {
        const zero = () => 0;
        // Exact MoreHaggis 50761061312 s7/s8 state at soloSwapC: base=86, points=36, 0 prayer pots left.
        // Previously passed (!water.covered || (!water.doses && points < 35)) and drained to 0 before Shilo Bank
        // (s8 protectableTaken=5 from Jungle Wolf/Undead One at points=0).
        const s8Water = legendsSummonPrayer('water', 86, 36, zero);
        expect(s8Water.covered).toBe(true);
        expect(s8Water.doses).toBe(0);
        expect(needsLegendsCavesAltarRecharge(86, 36, s8Water)).toBe(true);
        expect(needsLegendsCavesAltarRecharge(86, LEGENDS_CAVES_MIN_PRAYER - 1, legendsSummonPrayer('water', 86, LEGENDS_CAVES_MIN_PRAYER - 1, zero))).toBe(true);
        expect(needsLegendsCavesAltarRecharge(86, LEGENDS_CAVES_MIN_PRAYER, legendsSummonPrayer('water', 86, LEGENDS_CAVES_MIN_PRAYER, zero))).toBe(false);

        // Partial 1-dose potion (28 pts at base 86): 10 + 28 = 38 < 55 still recharges; 30 + 28 = 58 >= 55 skips.
        const oneDose = (id: number) => Number(id === 143);
        expect(needsLegendsCavesAltarRecharge(86, 10, legendsSummonPrayer('water', 86, 10, oneDose))).toBe(true);
        expect(needsLegendsCavesAltarRecharge(86, 30, legendsSummonPrayer('water', 86, 30, oneDose))).toBe(false);

        // Low Prayer (base < LEGENDS_CAVES_MIN_PRAYER) caps threshold at base so full Prayer skips altar.
        expect(needsLegendsCavesAltarRecharge(47, 47, legendsSummonPrayer('water', 47, 47, zero))).toBe(false);
        expect(needsLegendsCavesAltarRecharge(47, 46, legendsSummonPrayer('water', 47, 46, zero))).toBe(true);
        expect(needsLegendsCavesAltarRecharge(47, 35, legendsSummonPrayer('water', 47, 35, oneDose))).toBe(false);

        // Uncovered water summon always recharges.
        expect(needsLegendsCavesAltarRecharge(86, 18, legendsSummonPrayer('water', 86, 18, zero))).toBe(true);
    });
    test('each summon verifies the minimum sips, leaves positive Prayer after the drain and skips redundant drinks', async () => {
        for (const [fight, points, doses, used, drain] of [
            ['fire', 42, 3, 0, 74], ['fire', 79, 0, 0, 74], ['water', 18, 2, 1, 18], ['final', 20, 3, 2, 62], ['final', 71, 1, 0, 62],
        ] as const) {
            const a = actor(points, doses);
            await prepareLegendsSummon(a.q, fight);
            expect(a.sent).toEqual(Array(used).fill(6));
            // The points after the drain, with the dose that is left for them.
            expect(Math.max(0, a.points() - drain) + a.remaining() * 27).toBeGreaterThan(0);
            expect(a.remaining()).toBe(doses - used);
        }
    });
    test('two sips and the summon are spaced by the potion input delay, counting receipt time once', async () => {
        for (const receipt of [1, 2, 3, 4]) {
            const a = actor(20, 3, 'both', receipt);
            const spacing = Math.max(3, receipt);
            await prepareLegendsSummon(a.q, 'final');
            expect(a.inputs).toEqual([0, spacing]);
            expect(a.q.s.tick()).toBe(2 * spacing);
            expect(a.remaining()).toBe(1);
        }
    });
    test('the fire wall takes no dose before its drain, and the book waits for the first unblocked input cycle', async () => {
        const a = actor(54, 1);
        await enterLegendsOctagram(a.q, async () => {
            expect(a.remaining()).toBe(1);
            expect(a.q.s.tick()).toBe(0);
        });
        expect(a.q.s.tick() + 1).toBe(3);
        expect(a.sent).toEqual([]);
        let crossed = false;
        await expect(enterLegendsOctagram(actor(54, 0).q, async () => { crossed = true; })).rejects.toThrow('insufficient Prayer');
        expect(crossed).toBe(false);
    });
    test('a missing or unverified dose cannot start a summon or trigger a duplicate input', async () => {
        await expect(prepareLegendsSummon(actor(62, 0).q, 'final')).rejects.toThrow('insufficient Prayer');
        for (const effect of ['points', 'inventory'] as const) {
            const a = actor(18, 2, effect);
            await expect(prepareLegendsSummon(a.q, 'final')).rejects.toThrow('unconfirmed prayer dose');
            expect(a.sent).toEqual([6]);
        }
    });
    test('altar fallback carries the return fare and keeps the book, bowl and food within 27 slots', () => {
        const bank = { 730: 1, 726: 1, 715: 1, 716: 1, 975: 1, 1359: 1, 143: 1, 385: 25, 995: 400, 556: 10, 563: 2 };
        const kit = Object.fromEntries(shiloSwapLoadout('B_FIGHT', bank, true).map(it => [it.id, it.amount]));
        expect(kit).toMatchObject({ 730: 1, 726: 1, 143: 1, 995: 250, 556: 5, 563: 1, 385: 17 });
    });
});

describe('missingLegendsSupplies & shiloSwapLoadout', () => {
    test('the guild purchase covers the dungeon exit without spending the turn-in law', () => {
        // Four banked after the exit leave none for Camelot after the gate, wall and altar.
        expect(guildLawTarget(0, true)).toBe(8);
        expect(guildLawTarget(1, true) - 2 + 1 - 1 - 2 - 1).toBeGreaterThanOrEqual(1);
        expect(guildLawTarget(8, true)).toBe(2);
        expect(guildLawTarget(3, false)).toBe(3);
        expect(guildLawTarget(6, false)).toBe(0);
    });

    test('the C trip takes the adamant pickaxe over the mithril one', () => {
        const ids = shiloSwapLoadout('C', { 1273: 1, 1271: 1 }).map(i => i.id);
        expect(ids).toContain(1271);
        expect(ids).not.toContain(1273);
    });

    test('the mapping trip and two teleports cannot spend the gate runes', () => {
        const id = LEGENDS_ITEMS.water;
        const stock = 30 + missingLegendsSupplies({ [id]: 30 }).needWater;
        const mapping = shiloSwapLoadout('A', { [id]: stock }).find(i => i.id === id)!.amount;
        const atGate = stock - mapping - 2 * 2;
        expect(shiloSwapLoadout('C', { [id]: atGate }).find(i => i.id === id)?.amount).toBe(30);
    });

    test('the second way into the caves pays the magic gate with the runes that are left', () => {
        const spell = (bank: Record<number, number>, magic: number) => legendsOrbSpell(id => bank[id] ?? 0, magic)?.spell;
        const spent = { [LEGENDS_ITEMS.water]: 26, [LEGENDS_ITEMS.earth]: 99, [LEGENDS_ITEMS.fire]: 80, [LEGENDS_ITEMS.air]: 40 };
        expect(spell({ ...spent, [LEGENDS_ITEMS.water]: 30 }, 99)).toBe('magic:water_orb');
        expect(spell(spent, 99)).toBe('magic:earth_orb');
        expect(spell(spent, 59)).toBeUndefined();
        expect(spell({ ...spent, [LEGENDS_ITEMS.earth]: 29 }, 99)).toBe('magic:fire_orb');
        expect(shiloSwapLoadout('C', spent, false, 99)).toContainEqual({ id: LEGENDS_ITEMS.earth, amount: 30 });
        expect(shiloSwapLoadout('C', { ...spent, [LEGENDS_ITEMS.water]: 30 }, false, 99).some(i => i.id === LEGENDS_ITEMS.earth)).toBe(false);
    });

    test('the kit of the caves takes the crystals out of the bank, for a hero gives each one once', () => {
        const bank = { [LEGENDS_ITEMS.crystalA]: 1, [LEGENDS_ITEMS.crystalB]: 1, [LEGENDS_ITEMS.shark]: 20, [LEGENDS_ITEMS.bowlBless]: 1 };
        expect(shiloSwapLoadout('C', { [LEGENDS_ITEMS.daggerDone]: 1 })).toContainEqual({ id: LEGENDS_ITEMS.daggerDone, amount: 1 });
        const kit = shiloSwapLoadout('C', bank);
        expect(kit).toContainEqual({ id: LEGENDS_ITEMS.crystalA, amount: 1 });
        expect(kit).toContainEqual({ id: LEGENDS_ITEMS.crystalB, amount: 1 });
        // The pieces take the place of food, so the kit needs no more slots.
        expect(kit).toContainEqual({ id: LEGENDS_ITEMS.shark, amount: 6 });
    });

    test('a death that took the lockpick, the bowl or the wall runes names them, and the kit then has the parts of a bowl', () => {
        const count = (o: Record<number, number>) => (id: number) => o[id] ?? 0;
        const all = { [LEGENDS_ITEMS.lockpick]: 1, [LEGENDS_ITEMS.bowlBless]: 1, [LEGENDS_ITEMS.orb]: 1, [LEGENDS_ITEMS.water]: 30, [LEGENDS_ITEMS.axe]: 1 };
        expect(legendsTrialGoodsLost('C', count(all))).toBeNull();
        expect(legendsTrialGoodsLost('B', count({ [LEGENDS_ITEMS.lockpick]: 1, [LEGENDS_ITEMS.bar]: 2, [LEGENDS_ITEMS.axe]: 1 }))).toBeNull();
        expect(legendsTrialGoodsLost('B', count({ [LEGENDS_ITEMS.lockpick]: 1 }))).toEqual({ lockpick: false, bars: 2, axe: true, orb: true, charge: false, soul: 1, mind: 1, earth: 1 });
        expect(legendsTrialGoodsLost('C', count({ [LEGENDS_ITEMS.bowlBless]: 1, [LEGENDS_ITEMS.orb]: 1, [LEGENDS_ITEMS.earth]: 30, [LEGENDS_ITEMS.axe]: 1 }), 60)).toEqual({ lockpick: true, bars: 0, axe: false, orb: false, charge: false, soul: 0, mind: 0, earth: 0 });
        // The magic gate takes the orb, so a lost one alone counts for the caves.
        const noOrb = count({ [LEGENDS_ITEMS.axe]: 1, [LEGENDS_ITEMS.lockpick]: 1, [LEGENDS_ITEMS.bowlBless]: 1, [LEGENDS_ITEMS.water]: 30 });
        expect(legendsTrialGoodsLost('C', noOrb)).toEqual({ lockpick: false, bars: 0, axe: false, orb: true, charge: false, soul: 0, mind: 0, earth: 0 });
        // Two Ardougne teleports took water runes, and the gate then answered "You do not have enough Water Runes".
        const spent = count({ ...all, [LEGENDS_ITEMS.water]: 26 });
        expect(legendsOrbKeep(count(all), 56)).toEqual(new Map([[LEGENDS_ITEMS.water, 30]]));
        expect(legendsOrbKeep(spent, 56).size).toBe(0);
        // A death took 25 air runes, and the last kit then had no teleport out of the jungle.
        expect(legendsRunesShort(count({ [LEGENDS_ITEMS.water]: 39, [LEGENDS_ITEMS.air]: 6 }))).toEqual({ water: 5, air: 39 });
        expect(legendsRunesShort(() => 60)).toEqual({ water: 0, air: 0 });
        expect(legendsTrialGoodsLost('C', spent)).toEqual({ lockpick: false, bars: 0, axe: false, orb: false, charge: true, soul: 0, mind: 0, earth: 0 });
        expect(legendsTrialGoodsLost('B', spent)).toBeNull();
        expect(legendsTrialGoodsLost('B', noOrb)).toBeNull();
        // Walks past a bank spent the earth runes on teleports. Before the wall each missing rune counts; at the wall it can be placed already.
        const kitB = { ...all, [LEGENDS_ITEMS.soul]: 1, [LEGENDS_ITEMS.mind]: 1, [LEGENDS_ITEMS.law]: 59 };
        expect(legendsTrialGoodsLost('B', count(kitB))).toBeNull();
        expect(legendsTrialGoodsLost('B', count(kitB), 56, true)).toEqual({ lockpick: false, bars: 0, axe: false, orb: false, charge: false, soul: 0, mind: 0, earth: 1 });
        expect(legendsTrialGoodsLost('B', count({ ...kitB, [LEGENDS_ITEMS.earth]: 1 }), 56, true)).toBeNull();
        // A shelf without one of them stops the trip there, not at the wall.
        expect(legendsWallRunesShort(count(kitB))).toEqual(['Earth']);
        expect(legendsWallRunesShort(() => 1)).toEqual([]);
        const kit = shiloSwapLoadout('C', { [LEGENDS_ITEMS.hammer]: 1, [LEGENDS_ITEMS.bar]: 9, [LEGENDS_ITEMS.shark]: 20 });
        expect(kit).toContainEqual({ id: LEGENDS_ITEMS.bar, amount: 4 });
        expect(kit).toContainEqual({ id: LEGENDS_ITEMS.hammer, amount: 1 });
        expect(kit).toContainEqual({ id: LEGENDS_ITEMS.shark, amount: 3 });
        // The Yommi tree asks for the rune axe and the bowl alone.
        expect(legendsTrialGoodsLost('TREE', count({ [LEGENDS_ITEMS.bowlBless]: 1, [LEGENDS_ITEMS.axe]: 1 }))).toBeNull();
        expect(legendsTrialGoodsLost('TREE', count({}))).toEqual({ lockpick: false, bars: 2, axe: true, orb: false, charge: false, soul: 0, mind: 0, earth: 0 });
    });

    test('an unblessed bowl in the bank goes along, and no gold for a second one', () => {
        const bank = { [LEGENDS_ITEMS.bowl]: 1, [LEGENDS_ITEMS.bar]: 1, [LEGENDS_ITEMS.shark]: 20 };
        for (const seg of ['TREE', 'B_FIGHT', 'C'] as const) {
            const out = shiloSwapLoadout(seg, bank);
            expect(out).toContainEqual({ id: LEGENDS_ITEMS.bowl, amount: 1 });
            expect(out.some(item => item.id === LEGENDS_ITEMS.bar)).toBe(false);
            expect(shiloSwapLoadout(seg, { ...bank, [LEGENDS_ITEMS.bowlBless]: 1 })).toContainEqual({ id: LEGENDS_ITEMS.bowlBless, amount: 1 });
        }
    });

    test('the kit of the Yommi tree has the seeds and the bowl, or the gold of one, with slots for the reed and the totem', () => {
        const bank = { [LEGENDS_ITEMS.comp]: 1, [LEGENDS_ITEMS.bull]: 1, [LEGENDS_ITEMS.axe]: 1, [LEGENDS_ITEMS.machete]: 1, [LEGENDS_ITEMS.seedsGerm]: 3, [LEGENDS_ITEMS.seeds]: 3,
            [LEGENDS_ITEMS.hammer]: 1, [LEGENDS_ITEMS.bar]: 9, [LEGENDS_ITEMS.law]: 20, [LEGENDS_ITEMS.air]: 90, [LEGENDS_ITEMS.coins]: 900, [LEGENDS_ITEMS.shark]: 99, 2434: 4 };
        const slots = (kit: Array<{ id: number; amount: number }>) => kit.reduce((n, i) => n + ([LEGENDS_ITEMS.law, LEGENDS_ITEMS.air, LEGENDS_ITEMS.coins].includes(i.id as 563) ? 1 : i.amount), 0);
        const gold = shiloSwapLoadout('TREE', bank), bowl = shiloSwapLoadout('TREE', { ...bank, [LEGENDS_ITEMS.bowlBless]: 1 });
        for (const id of [LEGENDS_ITEMS.comp, LEGENDS_ITEMS.axe, LEGENDS_ITEMS.machete, LEGENDS_ITEMS.seedsGerm, LEGENDS_ITEMS.seeds]) expect([id, gold.some(i => i.id === id)]).toEqual([id, true]);
        expect(gold).toContainEqual({ id: LEGENDS_ITEMS.bar, amount: 4 });
        expect(bowl).toContainEqual({ id: LEGENDS_ITEMS.bowlBless, amount: 1 });
        expect(bowl.some(i => i.id === LEGENDS_ITEMS.bar)).toBe(false);
        for (const kit of [gold, bowl]) { expect(slots(kit)).toBeLessThanOrEqual(26); expect(kit.find(i => i.id === LEGENDS_ITEMS.shark)!.amount).toBeGreaterThan(3); }
    });

    test('the kits take what the quest gave last out of the bank', () => {
        expect(shiloSwapLoadout('C', { [LEGENDS_ITEMS.holyforce]: 1 })).toContainEqual({ id: LEGENDS_ITEMS.holyforce, amount: 1 });
        expect(shiloSwapLoadout('A', { [LEGENDS_ITEMS.gift]: 1 })).toContainEqual({ id: LEGENDS_ITEMS.gift, amount: 1 });
        // Without the bowl, the fight before the fire wall takes the gold of another one.
        expect(shiloSwapLoadout('B_FIGHT', { [LEGENDS_ITEMS.book]: 1, [LEGENDS_ITEMS.hammer]: 1, [LEGENDS_ITEMS.bar]: 2 })).toContainEqual({ id: LEGENDS_ITEMS.bar, amount: 2 });
    });

    test('the Shilo fight restock keeps an evaporated blessed bowl for the refill at the pool', () => {
        const bank = { 730: 1, 722: 1, 715: 1, 716: 1, 975: 1, 1359: 1, 329: 130 };
        const out = shiloSwapLoadout('B_FIGHT', bank);
        expect(out).toContainEqual({ id: LEGENDS_ITEMS.bowlBless, amount: 1 });
        expect(out).toContainEqual({ id: LEGENDS_ITEMS.book, amount: 1 });
        expect(out.find(i => i.id === 329)!.amount).toBeGreaterThanOrEqual(10);
        expect(out.reduce((n, it) => n + it.amount, 0)).toBe(27);
    });

    test('identifies missing supplies cleanly and keeps Shilo loadouts under 28 slots', () => {
        const fullBank: Record<number, number> = {
            [LEGENDS_ITEMS.coins]: 56_434,
            [LEGENDS_ITEMS.papyrus]: 5,
            [LEGENDS_ITEMS.charcoal]: 5,
            [LEGENDS_ITEMS.axe]: 1,
            [LEGENDS_ITEMS.lockpick]: 1,
            [LEGENDS_ITEMS.pick]: 1,
            [LEGENDS_ITEMS.bar]: 2,
            [LEGENDS_ITEMS.hammer]: 1,
            [LEGENDS_ITEMS.chisel]: 1,
            [LEGENDS_ITEMS.rope]: 1,
            [LEGENDS_ITEMS.vialWater]: 1,
            [LEGENDS_ITEMS.orb]: 1,
            [LEGENDS_ITEMS.soul]: 1,
            [LEGENDS_ITEMS.mind]: 1,
            [LEGENDS_ITEMS.earth]: 1,
            [LEGENDS_ITEMS.water]: 40,
            [LEGENDS_ITEMS.cosmic]: 5,
            [LEGENDS_ITEMS.law]: 30,
            [LEGENDS_ITEMS.air]: 80,
            [LEGENDS_ITEMS.shark]: 30,
            [LEGENDS_ITEMS.machete]: 1,
            [LEGENDS_ITEMS.comp]: 1,
            [LEGENDS_ITEMS.bull]: 1,
            [LEGENDS_ITEMS.bowl]: 1,
            [LEGENDS_ITEMS.bowlBless]: 1,
            [LEGENDS_ITEMS.bowlPure]: 1,
            [LEGENDS_ITEMS.seedsGerm]: 3,
            [LEGENDS_ITEMS.totem]: 1,
            2434: 2,
            1611: 1,
            1609: 1,
            1605: 1,
            1603: 1,
            1601: 1,
            1607: 1,
            1613: 1,
        };
        const miss = missingLegendsSupplies(fullBank);
        expect(miss.needRuneAxe).toBe(false);
        expect(miss.needGoldBars).toBe(0);
        expect(miss.missingGems).toEqual([]);

        const stackable = new Set<number>([
            LEGENDS_ITEMS.coins,
            LEGENDS_ITEMS.soul,
            LEGENDS_ITEMS.mind,
            LEGENDS_ITEMS.earth,
            LEGENDS_ITEMS.water,
            LEGENDS_ITEMS.cosmic,
            LEGENDS_ITEMS.law,
            LEGENDS_ITEMS.air,
            LEGENDS_ITEMS.seedsGerm,
        ]);
        const slotsUsed = (items: ReadonlyArray<{ id: number; amount: number }>) =>
            items.reduce((sum, it) => sum + (stackable.has(it.id) ? 1 : it.amount), 0);

        expect(slotsUsed(shiloSwapLoadout('A', fullBank))).toBeLessThanOrEqual(26);
        expect(slotsUsed(shiloSwapLoadout('B', fullBank))).toBeLessThanOrEqual(27);
        expect(slotsUsed(shiloSwapLoadout('B_SOLO', fullBank))).toBeLessThanOrEqual(27);
        expect(slotsUsed(shiloSwapLoadout('C', fullBank))).toBeLessThanOrEqual(27);
        expect(shiloSwapLoadout('C', fullBank)).toContainEqual({ id: 2434, amount: 1 });
        const last = { ...fullBank, 2434: 0, 141: 1 };
        expect(shiloSwapLoadout('C', last).some(i => i.id === 141)).toBe(false);
        expect(shiloSwapLoadout('E', last)).toContainEqual({ id: 141, amount: 1 });
        const final = shiloSwapLoadout('E', fullBank);
        expect(slotsUsed(final)).toBe(27);
        expect(final).toContainEqual({ id: LEGENDS_ITEMS.shark, amount: 18 });
        expect(slotsUsed(shiloSwapLoadout('E', { ...fullBank, 2434: 0 }))).toBe(27);
        const boosted = shiloSwapLoadout('E', { ...fullBank, 161: 1, 2440: 1 });
        expect(slotsUsed(boosted)).toBe(27);
        expect(boosted).toContainEqual({ id: 161, amount: 1 });
        expect(boosted).toContainEqual({ id: LEGENDS_ITEMS.shark, amount: 17 });
    });

    test('B_FIGHT takes the book, the pure-water bowl, the tools, every prayer potion and fills 27 slots with food', () => {
        const bank = { 730: 1, 726: 1, 715: 1, 716: 1, 975: 1, 143: 1, 2434: 2, 329: 131, 333: 251 };
        const out = shiloSwapLoadout('B_FIGHT', bank);
        const got = Object.fromEntries(out.map(it => [it.id, it.amount]));
        expect(got[730]).toBe(1);
        expect(got[726]).toBe(1);
        expect((got[2434] ?? 0) + (got[143] ?? 0)).toBe(3);
        expect(out.reduce((n, it) => n + it.amount, 0)).toBe(27);
        expect(got[329]).toBe(27 - 8);
    });
});

describe('ensurePrayerPots', () => {
    // A fake account at the Ardougne south bank. Thieving 60 and Agility 50 leave out the Yanille room, so the farm
    // tries Taverley, then Ardougne; Thieving 99 and Agility 99 try the Yanille room first. At a site in `contested`
    // each attack gets "Someone else is fighting that." and no XP; elsewhere each attack drops a grimy ranarr and
    // gives XP. As on live IronKilt plan-61, the quest corridor (q.travel) finds no walk to or from a tile in the
    // Yanille dungeon; the scene walk (legendsDruidWalk.sceneGround) does.
    type FarmSite = 'yanille' | 'taverley' | 'ardougne';
    // faceRefused: as on live, the account keeps facing the refused druid and the rival's hits keep inCombat true.
    const druidFarm = (contested: ReadonlySet<FarmSite>, levels = { thieving: 60, agility: 50 }, faceRefused = false, farPickup = false) => {
        let tick = 0;
        let xp = 0;
        let obs = 0;
        let deadUntil = -1;
        const attacks = { yanille: 0, taverley: 0, ardougne: 0 };
        const attackTicks: number[] = [];
        let onUs = false;
        const moves: Array<{ label: string; x: number; z: number; tick: number }> = [];
        let bankItems: Array<{ id: number; name: string; count: number; slot: number }> = [
            { id: 1523, name: 'Lockpick', count: 1, slot: 0 },
            { id: 385, name: 'Shark', count: 10, slot: 1 },
            { id: 1333, name: 'Rune scimitar', count: 1, slot: 2 },
            { id: 227, name: 'Vial of water', count: 2, slot: 3 },
            { id: 231, name: 'Snape grass', count: 2, slot: 4 },
        ];
        const state: any = {
            player: { worldX: 2616, worldZ: 3333, level: 0, combat: { inCombat: false } },
            inventory: [] as Array<{ id: number; name: string; count: number; slot: number }>,
            equipment: [] as Array<{ id: number; name: string; slot: number }>,
            bank: { isOpen: true, items: bankItems },
            nearbyLocs: [
                { id: 2213, name: 'Bank booth', x: 2616, z: 3332, distance: 1, optionsWithIndex: [{ text: 'Use-quickly', opIndex: 2 }] },
                { id: 2554, name: 'Door', x: 2565, z: 3356, distance: 1, optionsWithIndex: [{ text: 'Open', opIndex: 1 }, { text: 'Picklock', opIndex: 2 }] },
                { id: 1759, name: 'Ladder', x: 2884, z: 3397, distance: 1, optionsWithIndex: [{ text: 'Climb-down', opIndex: 1 }] },
                { id: 1755, name: 'Ladder', x: 2884, z: 9797, distance: 1, optionsWithIndex: [{ text: 'Climb-up', opIndex: 1 }] },
                { id: 1733, name: 'Staircase', x: 2603, z: 3078, distance: 1, optionsWithIndex: [{ text: 'Climb-down', opIndex: 1 }] },
                { id: 1734, name: 'Staircase', x: 2603, z: 9478, distance: 1, optionsWithIndex: [{ text: 'Climb-up', opIndex: 1 }] },
                { id: 2559, name: 'Door', x: 2601, z: 9482, distance: 1, optionsWithIndex: [{ text: 'Open', opIndex: 1 }, { text: 'Pick Lock', opIndex: 2 }] },
            ],
            groundItems: [] as Array<{ id: number; name: string; x: number; z: number; distance: number; count: number }>,
            gameMessages: [] as Array<{ text: string; observationId: number; tick: number }>,
        };
        const site = (): FarmSite => (state.player.worldZ > 9700 ? 'taverley' : state.player.worldZ > 9400 ? 'yanille' : 'ardougne');
        const druidAt: Record<FarmSite, { index: number; x: number; z: number }> = {
            yanille: { index: 31, x: 2613, z: 9485 },
            taverley: { index: 21, x: 2933, z: 9849 },
            ardougne: { index: 11, x: 2562, z: 3356 },
        };
        Object.defineProperty(state, 'nearbyNpcs', {
            // A killed druid shows hp 0 for its death ticks.
            get: () => [{ ...druidAt[site()], id: 181, name: 'Chaos druid', distance: 1, reachable: true, hp: tick < deadUntil ? 0 : onUs ? 8 : 20,
                inCombat: onUs, targetIndex: onUs ? 32769 : -1 }],
        });
        const dungeonTravels: string[] = [];
        const sceneMoves: Array<{ x: number; z: number }> = [];
        const reindex = () => {
            state.inventory = state.inventory.map((it: any, idx: number) => ({ ...it, slot: idx }));
            state.bank.items = bankItems.filter((b) => b.count > 0);
        };
        const addInv = (id: number, count: number, name = `Item ${id}`) => {
            const ex = state.inventory.find((i: any) => i.id === id);
            if (ex && (id === 995)) ex.count += count;
            else {
                for (let k = 0; k < count; k++) state.inventory.push({ id, name, count: 1, slot: state.inventory.length });
            }
            reindex();
        };
        const rmInv = (id: number, count: number) => {
            let rem = count;
            state.inventory = state.inventory.filter((it: any) => {
                if (it.id !== id || rem <= 0) return true;
                rem--;
                return false;
            });
            reindex();
        };
        const addBank = (id: number, count: number, name = `Item ${id}`) => {
            const ex = bankItems.find((b) => b.id === id);
            if (ex) ex.count += count;
            else bankItems.push({ id, name, count, slot: bankItems.length });
            reindex();
        };
        const listeners = new Set<() => void>();
        let pumping = false;
        const pump = () => {
            if (pumping || listeners.size === 0) return;
            pumping = true;
            queueMicrotask(() => {
                pumping = false;
                if (listeners.size === 0) return;
                tick++;
                for (const cb of [...listeners]) cb();
                if (listeners.size > 0) pump();
            });
        };
        const q: any = {
            s: {
                tick: () => tick,
                onTick: (cb: () => void) => { listeners.add(cb); pump(); return () => listeners.delete(cb); },
                ended: new Promise(() => {}),
                bankObservation: () => (state.bank.isOpen ? { items: state.bank.items, generation: tick } : undefined),
                sdk: {
                    getState: () => state,
                    getInventory: () => state.inventory,
                    getEquipment: () => state.equipment,
                    getNearbyLocs: () => state.nearbyLocs,
                    getSkill: (name: string) => ({ baseLevel: name === 'Thieving' ? levels.thieving : name === 'Agility' ? levels.agility : name === 'Prayer' ? 47 : 50 }),
                    sendUseEquipmentItem: async (slot: number) => {
                        const eq = state.equipment.find((e: any) => e.slot === slot);
                        if (eq) {
                            state.equipment = state.equipment.filter((e: any) => e.slot !== slot);
                            addInv(eq.id, 1, eq.name);
                        }
                        return { success: true };
                    },
                },
                bot: {
                    openBank: async () => { state.bank.isOpen = true; return { success: true }; },
                    equipItem: async (item: any) => {
                        rmInv(item.id, 1);
                        state.equipment.push({ id: item.id, name: item.name, slot: 3 });
                        return { success: true };
                    },
                    depositItem: async (item: any) => {
                        const cnt = state.inventory.filter((i: any) => i.id === item.id).length;
                        rmInv(item.id, cnt);
                        addBank(item.id, cnt, item.name);
                        return { success: true };
                    },
                    pickupItem: async (g: any) => {
                        state.groundItems = state.groundItems.filter((it: any) => it !== g);
                        addInv(g.id, 1, g.name);
                        if (farPickup) {
                            // The first click on the drop was refused, and it ended our attack on the druid.
                            state.gameMessages.push({ text: "I can't reach that!", observationId: ++obs, tick });
                            state.player.combat = { inCombat: true, targetType: 'none', targetIndex: -1 };
                        }
                        return { success: true };
                    },
                    interactLoc: async (loc: any) => {
                        if (loc.id === 1759) Object.assign(state.player, { worldX: 2884, worldZ: 9797 });
                        else if (loc.id === 1755) Object.assign(state.player, { worldX: 2884, worldZ: 3397 });
                        else if (loc.id === 1733) Object.assign(state.player, { worldX: 2603, worldZ: 9479 });
                        else if (loc.id === 1734) Object.assign(state.player, { worldX: 2603, worldZ: 3080 });
                        return { success: true };
                    },
                },
                direct: async (cmd: any) => {
                    if (cmd.type === 'closeModal') state.bank.isOpen = false;
                    else if (cmd.type === 'bankWithdraw') {
                        const b = bankItems.find((x: any) => x.slot === cmd.slot);
                        if (b) {
                            const take = cmd.amount === -1 ? b.count : Math.min(b.count, cmd.amount);
                            b.count -= take;
                            addInv(b.id, take, b.name);
                        }
                    } else if (cmd.type === 'bankDeposit') {
                        const c = state.inventory.find((x: any) => x.slot === cmd.slot);
                        if (c) {
                            rmInv(c.id, 1);
                            addBank(c.id, 1, c.name);
                        }
                    } else if (cmd.type === 'useInventoryItem') {
                        const it = state.inventory.find((x: any) => x.slot === cmd.slot);
                        if (it?.id === 207) {
                            rmInv(207, 1);
                            addInv(257, 1, 'Ranarr weed');
                        }
                    } else if (cmd.type === 'walkTo') {
                        state.player.worldX = cmd.x;
                        state.player.worldZ = cmd.z;
                    } else if (cmd.type === 'interactLoc' && cmd.locId === 2559) {
                        // A Pick Lock from the stairs cell lets the account in to the door tile; Open from inside lets it out.
                        if (cmd.optionIndex === 2 && state.player.worldZ === 9481) Object.assign(state.player, { worldX: 2601, worldZ: 9482 });
                        else if (cmd.optionIndex === 1 && state.player.worldZ >= 9482) Object.assign(state.player, { worldX: 2601, worldZ: 9481 });
                    }
                    return { success: true };
                },
            },
            st: () => state,
            pos: () => ({ worldX: state.player.worldX, worldZ: state.player.worldZ, level: 0 }),
            inv: () => state.inventory,
            cnt: (id: number) => state.inventory.filter((i: any) => i.id === id).length,
            has: (id: number) => state.inventory.some((i: any) => i.id === id),
            slot: (id: number) => state.inventory.find((i: any) => i.id === id)?.slot,
            near: (tx: number, tz: number, tol = 0) => Math.max(Math.abs(state.player.worldX - tx), Math.abs(state.player.worldZ - tz)) <= tol,
            cheb: (tx: number, tz: number) => Math.max(Math.abs(state.player.worldX - tx), Math.abs(state.player.worldZ - tz)),
            lvl: () => 0,
            dialogOpen: () => false,
            guard: async () => undefined,
            xp: () => xp,
            travel: async (label: string, to: { x: number; z: number }) => {
                if ((to.z > 9400 && to.z < 9600) || (state.player.worldZ > 9400 && state.player.worldZ < 9600)) {
                    dungeonTravels.push(label);
                    throw new Error(`walk ${label}: quest corridor exhausted bounded retries`);
                }
                moves.push({ label, x: to.x, z: to.z, tick });
                // The client drops the facing of a druid left behind.
                state.player.combat = { inCombat: false, targetType: 'none', targetIndex: -1 };
                state.player.worldX = to.x;
                state.player.worldZ = to.z;
            },
            walk: async (label: string, pts: Array<{ x: number; z: number }>) => {
                const to = pts.at(-1)!;
                moves.push({ label, x: to.x, z: to.z, tick });
                // The client drops the facing of a druid left behind.
                state.player.combat = { inCombat: false, targetType: 'none', targetIndex: -1 };
                state.player.worldX = to.x;
                state.player.worldZ = to.z;
            },
            findLoc: (pred: (l: any) => boolean) => state.nearbyLocs.find(pred),
            opIndex: (target: any, re: RegExp) => target.optionsWithIndex?.find((o: any) => re.test(o.text))?.opIndex ?? 0,
            opLoc: async (loc: any, op: number) => {
                if (loc.id === 2554 && op === 2) state.player.worldX = 2564;
                else if (loc.id === 2554 && op === 1) state.player.worldX = 2565;
            },
            attackNpc: async (npc: { index: number }) => {
                const here = site();
                attacks[here]++;
                attackTicks.push(tick);
                if (contested.has(here)) {
                    state.gameMessages.push({ text: 'Someone else is fighting that.', observationId: ++obs, tick });
                    if (faceRefused) state.player.combat = { inCombat: true, targetType: 'npc', targetIndex: npc.index };
                    return { success: true };
                }
                xp += 40;
                if (farPickup && !onUs) {
                    // One hit; an older drop lies beside the fight.
                    onUs = true;
                    state.player.combat = { inCombat: true, targetType: 'npc', targetIndex: npc.index };
                    state.groundItems.push({ id: 207, name: 'Herb', x: state.player.worldX, z: state.player.worldZ, distance: 1, count: 1 });
                    return { success: true };
                }
                onUs = false;
                deadUntil = tick + 3;
                state.groundItems.push({ id: 207, name: 'Herb', x: state.player.worldX, z: state.player.worldZ, distance: 1, count: 1 });
                return { success: true };
            },
            useOnItem: async (a: number, b: number) => {
                if ((a === 257 && b === 227) || (a === 227 && b === 257)) {
                    rmInv(257, 1); rmInv(227, 1); addInv(99, 1, 'Ranarr potion (unf)');
                } else if ((a === 231 && b === 99) || (a === 99 && b === 231)) {
                    rmInv(231, 1); rmInv(99, 1); addInv(139, 1, 'Prayer potion(3)');
                }
            },
            waitTicks: async (n = 1) => { tick += n; },
            waitUntil: async (pred: () => boolean, n = 4) => { tick++; return pred() || n < 0; },
            fail: async (msg: string) => { throw new Error(msg); },
        };

        const sceneGround = async () => async (gx: number, gz: number) => {
            sceneMoves.push({ x: gx, z: gz });
            tick += 2;
            Object.assign(state.player, { worldX: gx, worldZ: gz });
            return true;
        };
        return { q, moves, attacks, attackTicks, listeners, sceneGround, sceneMoves, dungeonTravels };
    };
    const FARM_BANK = { 1523: 1, 385: 10, 1333: 1, 227: 2, 231: 2 };

    test('returns immediately when bank already has wantPots and farms druids when Ranarrs are missing', async () => {
        const fast = await ensurePrayerPots({} as any, { 2434: 1, 139: 1 }, 2);
        expect(fast).toEqual({ 2434: 1, 139: 1 });

        const h = druidFarm(new Set());
        try {
            const outBank = await ensurePrayerPots(h.q, FARM_BANK, 3);
            // Taverley comes first (58 ticks a herb against Ardougne's 70) and gives both ranarrs.
            expect(h.moves.some((m) => m.x === 2933 && m.z === 9849)).toBe(true);
            expect(h.moves.some((m) => m.x === 2566 && m.z === 3356)).toBe(false);
            expect(outBank[139]).toBe(2);
            // The two banked snape grass cover the batch: no walk to the Rimmington snape grass.
            expect(h.moves.some((m) => m.x >= 2900 && m.x <= 2925 && m.z >= 3270 && m.z <= 3300)).toBe(false);
        } finally {
            h.listeners.clear();
        }
    });

    test('the Yanille room trip walks the dungeon legs as the druid worker does, not by the quest corridor', async () => {
        const h = druidFarm(new Set(), { thieving: 99, agility: 99 });
        const real = legendsDruidWalk.sceneGround;
        legendsDruidWalk.sceneGround = h.sceneGround as typeof real;
        try {
            const outBank = await ensurePrayerPots(h.q, FARM_BANK, 3);
            expect(h.dungeonTravels).toEqual([]);
            // Stairs down, the stairs cell south of the door, Pick Lock, the room; out by the door and the stairs.
            expect(h.sceneMoves).toContainEqual({ x: 2601, z: 9481 });
            expect(h.sceneMoves).toContainEqual({ x: 2613, z: 9485 });
            expect(h.attacks.yanille).toBeGreaterThan(0);
            expect(h.attacks.taverley + h.attacks.ardougne).toBe(0);
            expect(h.q.pos().worldZ).toBeLessThan(6400);
            expect(outBank[139]).toBe(2);
        } finally {
            legendsDruidWalk.sceneGround = real;
            h.listeners.clear();
        }
    });

    // Live IronKilt plan-61 logged in on 2600,9481 and walked "to monkeybars back": "no route to 2599,9489,0".
    const leaveTownDungeon = async (start: { x: number; z: number }, run: (q: any) => Promise<void>) => {
        const h = druidFarm(new Set());
        Object.assign(h.q.st().player, { worldX: start.x, worldZ: start.z });
        const real = legendsDruidWalk.sceneGround;
        legendsDruidWalk.sceneGround = h.sceneGround as typeof real;
        try {
            await run(h.q);
        } finally {
            legendsDruidWalk.sceneGround = real;
            h.listeners.clear();
        }
        return h;
    };

    test('from the stairs cell the exit climbs loc 1734, not the monkey bars', async () => {
        const h = await leaveTownDungeon({ x: 2600, z: 9481 }, q => exitYanilleAgilityDungeon(q));
        expect(h.moves.map(m => m.label)).not.toContain('to monkeybars back');
        expect(h.sceneMoves[0]).toEqual({ x: 2602, z: 9478 });
        expect(h.q.pos()).toMatchObject({ worldX: 2612, worldZ: 3093 });
    });

    test('from the druid room the exit opens the door, then climbs the stairs', async () => {
        const h = await leaveTownDungeon({ x: 2611, z: 9481 }, q => exitYanilleAgilityDungeon(q));
        expect(h.moves.map(m => m.label)).not.toContain('to monkeybars back');
        expect(h.sceneMoves.slice(0, 2)).toEqual([{ x: 2601, z: 9482 }, { x: 2602, z: 9478 }]);
        expect(h.q.pos()).toMatchObject({ worldX: 2612, worldZ: 3093 });
    });

    test('the solo start leaves the stairs cell before its first bank walk', async () => {
        const h = await leaveTownDungeon({ x: 2600, z: 9481 }, async q => {
            await prepSoloSegA(q).catch(() => undefined);
        });
        expect(h.dungeonTravels).toEqual([]);
        expect(h.moves.map(m => m.label)).not.toContain('to monkeybars back');
        expect(h.sceneMoves[0]).toEqual({ x: 2602, z: 9478 });
    });

    test('a camp keeps a slot for each wanted drop and each worn item, and two for the trip on', () => {
        expect(campReservedSlots(1, 8)).toBe(11);
        expect(campReservedSlots(-1, 0)).toBe(2);
    });

    test('the camp logs each kill and drop with its site ticks split by loop branch', async () => {
        const h = druidFarm(new Set());
        const logs: string[] = [];
        const log = console.log;
        console.log = (...a: unknown[]) => { logs.push(a.join(' ')); };
        try {
            await ensurePrayerPots(h.q, FARM_BANK, 3);
        } finally {
            console.log = log;
            h.listeners.clear();
        }
        const lines = (tag: string) => logs.filter((l) => l.startsWith(tag + ' ')).map((l) => JSON.parse(l.slice(tag.length + 1)));
        const kills = lines('LEGENDS_CAMP_KILL');
        const drops = lines('LEGENDS_CAMP_DROP');
        const [end] = lines('LEGENDS_CAMP_END');
        expect(kills.length).toBeGreaterThan(0);
        expect(kills.map((k) => k.kills)).toEqual(kills.map((_, i) => i + 1));
        expect(drops.length).toBeGreaterThan(0);
        expect(drops.every((d) => d.id === 207)).toBe(true);
        expect(end.kills).toBe(kills.length);
        const spent = Object.values(end.spent as Record<string, number>).reduce((a, b) => a + b, 0);
        expect(spent).toBe(end.siteTicks);
    });

    test('a contested site blocks the refused druid, then the farm moves to the next site', async () => {
        const h = druidFarm(new Set(['taverley']));
        try {
            const outBank = await ensurePrayerPots(h.q, FARM_BANK, 3);
            const arrive = h.moves.find((m) => m.x === 2933 && m.z === 9849)!;
            const door = h.moves.find((m) => m.x === 2566 && m.z === 3356)!;
            expect(arrive).toBeDefined();
            expect(door).toBeDefined();
            // The camp leaves before the live watch's 120-tick no-progress abort (RUBBER_BAND).
            expect(door.tick - arrive.tick).toBeLessThan(120);
            // Each refusal blocks the druid for the 8-tick combat window: at most one click each 10 ticks.
            expect(h.attacks.taverley).toBeGreaterThan(0);
            expect(h.attacks.taverley).toBeLessThanOrEqual(Math.ceil(CAMP_IDLE_LEAVE_TICKS / 10) + 1);
            expect(outBank[139]).toBe(2);
        } finally {
            h.listeners.clear();
        }
    });

    test('facing a refused druid that a rival hits does not hold the camp', async () => {
        const h = druidFarm(new Set(['taverley']), undefined, true);
        const logs: string[] = [];
        const log = console.log;
        console.log = (...a: unknown[]) => { logs.push(a.join(' ')); };
        try {
            const outBank = await ensurePrayerPots(h.q, FARM_BANK, 3);
            console.log = log;
            const arrive = h.moves.find((m) => m.x === 2933 && m.z === 9849)!;
            const door = h.moves.find((m) => m.x === 2566 && m.z === 3356)!;
            expect(door.tick - arrive.tick).toBeLessThan(120);
            const leave = JSON.parse(logs.find((l) => l.startsWith('LEGENDS_CAMP_LEAVE '))!.slice('LEGENDS_CAMP_LEAVE '.length));
            // The one druid is clicked again each 8-tick block: no fake fight between the refusals.
            expect(leave.camp).toBe('ranarr taverley druid');
            expect(leave.refusals).toBeGreaterThanOrEqual(CAMP_IDLE_LEAVE_TICKS / 10);
            expect(outBank[139]).toBe(2);
        } finally {
            console.log = log;
            h.listeners.clear();
        }
    });

    test('a refused click on a drop does not end the fight with the druid that hits the account', async () => {
        const h = druidFarm(new Set(), undefined, false, true);
        h.q.s.client = { selfSlot: 1 };
        try {
            // Two herbs: the drop beside the fight, then the drop of the druid that still fights.
            const outBank = await ensurePrayerPots(h.q, FARM_BANK, 3);
            expect(outBank[139]).toBe(2);
            expect(h.attackTicks.length).toBe(2);
            for (let i = 1; i < h.attackTicks.length; i++) expect(h.attackTicks[i]! - h.attackTicks[i - 1]!).toBeLessThanOrEqual(12);
        } finally {
            h.listeners.clear();
        }
    });

    test('with every site contested the step fails with a logged-out wait and the census token', async () => {
        const h = druidFarm(new Set(['taverley', 'ardougne']));
        try {
            const err = await ensurePrayerPots(h.q, FARM_BANK, 3).then(() => '', (e: Error) => e.message);
            expect(err).toBe(druidSitesTakenError('ranarr', ['taverley', 'ardougne']));
            expect(parseSiteToken(err)).toBe('taverley-druids');
            expect(isContestedWait(err)).toBe(true);
            expect(parseWaitOffline(err)).toBe(LEGENDS_DRUID_OFFLINE_TICKS);
            // The fail comes after the account left the tower.
            expect(h.q.pos().worldX).toBeGreaterThanOrEqual(2565);
        } finally {
            h.listeners.clear();
        }
    });

    test('ensurePrayerPots skips inline-contested Yanille instead of walking back there', async () => {
        const h = druidFarm(new Set(), { thieving: 99, agility: 99 });
        const real = legendsDruidWalk.sceneGround;
        legendsDruidWalk.sceneGround = h.sceneGround as typeof real;
        try {
            const outBank = await ensurePrayerPots(h.q, FARM_BANK, 3, { skipSites: new Set(['yanille']) });
            expect(h.attacks.yanille).toBe(0);
            expect(h.attacks.taverley).toBeGreaterThan(0);
            expect(outBank[139]).toBe(2);
        } finally {
            legendsDruidWalk.sceneGround = real;
            h.listeners.clear();
        }
    });

    test('enterArdyDruidTower retries failed picklocks on the next tick and fails on missing Thieving level', async () => {
        const makeHandle = (onPick: (attempt: number, msgs: Array<{ text: string; observationId: number; tick: number }>, setX: (nx: number) => void) => void) => {
            let tick = 0;
            let worldX = 2566;
            let obs = 0;
            let picks = 0;
            const msgs: Array<{ text: string; observationId: number; tick: number }> = [];
            const q: any = {
                s: { tick: () => tick, direct: async () => {} },
                pos: () => ({ worldX, worldZ: 3356, level: 0 }),
                st: () => ({ gameMessages: msgs }),
                travel: async () => { worldX = 2566; },
                guard: async () => {},
                findLoc: (pred: (l: any) => boolean) => [{ id: 2554, x: 2565, z: 3356, name: 'Door', optionsWithIndex: [{ text: 'Pick-lock', opIndex: 2 }] }].find(pred),
                opIndex: (target: any, re: RegExp) => target.optionsWithIndex?.find((o: any) => re.test(o.text))?.opIndex ?? 0,
                opLoc: async () => {
                    picks++;
                    tick += 1;
                    onPick(picks, msgs, (nx) => { worldX = nx; });
                    if (msgs.length > 0) msgs[msgs.length - 1]!.observationId = ++obs;
                },
                waitUntil: async (pred: () => boolean, maxTicks = 5) => {
                    for (let i = 0; i < maxTicks; i++) {
                        if (pred()) return true;
                        tick += 1;
                    }
                    return pred();
                },
                fail: async (msg: string) => { throw new Error(msg); },
            };
            return { q, getTick: () => tick, getPicks: () => picks };
        };

        const ok = makeHandle((attempt, msgs, setX) => {
            if (attempt < 3) msgs.push({ text: 'You fail to pick the lock.', observationId: 0, tick: attempt });
            else setX(2564);
        });
        await enterArdyDruidTower(ok.q, 'ranarr');
        expect(ok.getPicks()).toBe(3);
        expect(ok.getTick()).toBeLessThanOrEqual(6);

        const blocked = makeHandle((attempt, msgs) => {
            msgs.push({ text: 'You need level 46 Thieving to pick this lock.', observationId: 0, tick: attempt });
        });
        await expect(enterArdyDruidTower(blocked.q, 'ranarr')).rejects.toThrow('Pick Lock needs Thieving 46');
        expect(blocked.getPicks()).toBe(1);
    });

    test('snapeGrassToPick counts banked snape grass first', () => {
        expect(snapeGrassToPick({ 231: 1 }, 1)).toBe(0);
        expect(snapeGrassToPick({ 231: 1 }, 3)).toBe(2);
        expect(snapeGrassToPick({}, 2)).toBe(2);
    });

    test('nearestLegendsCoinSeller sells at Arhein from Seers and Catherby, at the Falador general store from Falador', () => {
        // The Legends stage start beside Seers' Village (2758,3479).
        expect(nearestLegendsCoinSeller({ x: 2758, z: 3479 }).label).toBe('catherby arhein store');
        expect(nearestLegendsCoinSeller({ x: 2809, z: 3441 }).label).toBe('catherby arhein store');
        expect(nearestLegendsCoinSeller({ x: 2964, z: 3378 }).label).toBe('falador general store');
    });

    test('the row asks the coins of its missing supplies, and a started quest only the fares', () => {
        const bare = legendsRowCoins({}, false);
        expect(bare).toBeGreaterThan(4_000);
        expect(legendsRowCoins({ 995: 3_238, 566: 1 }, false)).toBeLessThan(bare);
        // A started quest without its ruby pays for one, unless the gems are spent (Book of Binding owned).
        const noRuby = legendsRowCoins({ 995: 19 }, true);
        expect(legendsArdougneGemShopPlan({ 995: noRuby, 1605: 1, 1607: 1 }).specs.map((s) => s.id)).toEqual([1603]);
        for (const id of [1603, 1619, 730]) expect(legendsRowCoins({ 995: 19, [id]: 1 }, true)).toBe(LEGENDS_STARTED_COINS);
        // A sold-out shelf asks no ruby price: the ruby comes from the Shilo rocks.
        expect(legendsRowCoins({ 995: 19 }, true, true)).toBe(LEGENDS_STARTED_COINS);
        const look = (at: number, count: number) => ({ at, tick: 1, bot: 'A', shop: 'ardougne-gem-stall', items: [{ id: 1603, name: 'Ruby', count }] });
        const refill = 60_000 * 400;
        expect(legendsRubySoldOut('A', 1_000, [])).toBe(false);
        expect(legendsRubySoldOut('A', 1_000, [look(0, 0), look(500, 1)])).toBe(false);
        expect(legendsRubySoldOut('A', refill - 1, [look(0, 0)])).toBe(true);
        expect(legendsRubySoldOut('A', refill, [look(0, 0)])).toBe(false);
        // The refills come on fixed world ticks. The live looks of 24 December: the ruby came back between 09:14 and 10:54, so
        // also between 22:34 and 00:15, after the empty shelf of 22:25.
        const day = 24 * 3_600_000, at = (h: number, m: number) => 100 * day + (h * 60 + m) * 60_000;
        const seen = [look(at(9, 14), 0), look(at(10, 54), 1), look(at(14, 33), 0), look(at(19, 7), 1), look(at(19, 28), 0), look(at(22, 25), 0)];
        expect(legendsRubySoldOut('A', at(23, 50), seen)).toBe(true);
        expect(legendsRubySoldOut('A', at(24, 25), seen)).toBe(false);
        // The rise of 14:33 to 19:07 allows a refill before the look of 22:25, so alone it proves none before 05:05.
        expect(legendsRubySoldOut('A', at(28, 55), seen.slice(2))).toBe(true);
        expect(legendsRubySoldOut('A', at(29, 10), seen.slice(2))).toBe(false);
        // A rise of three days ago proves none: the server can restart in between.
        expect(legendsRubySoldOut('A', at(28, 45), [look(at(28, 45) - 3 * day, 0), look(at(28, 40) - 3 * day, 1), look(at(28, 40), 0)])).toBe(true);
        // With the Soul rune still owned the prep's shops are ahead: four law runes and the fares.
        const shops = { 566: 1, 558: 7, 557: 1, 555: 39, 556: 14, 1523: 1 };
        expect(legendsRowCoins({ ...shops, 563: 2 }, true)).toBeGreaterThan(4 * 240 + LEGENDS_FARE_COINS);
        expect(legendsRowCoins({ ...shops, 563: 2 }, true)).toBeGreaterThan(legendsRowCoins({ ...shops, 563: 5 }, true));
        expect(LEGENDS_STARTED_COINS).toBeGreaterThan(30);
    });

    test('a started quest takes the notes and the machete from the bank, and then skips the guild', () => {
        const kit = shiloSwapLoadout('A', { 995: 900, 714: 1, 975: 1 }, true);
        expect(kit).toContainEqual({ id: 714, amount: 1 });
        expect(kit).toContainEqual({ id: 975, amount: 1 });
        expect(legendsGuildDone(id => kit.some(i => i.id === id))).toBe(true);
        expect(legendsGuildDone(id => id === 714)).toBe(false);
        expect(kit).toContainEqual({ id: 995, amount: LEGENDS_STARTED_COINS });
    });

    test('planLegendsCoinBudget covers Soul rune, Yanille exit runes, Cosmic, and Obli store', () => {
        const budget = planLegendsCoinBudget({
            needSoul: 1,
            needLaw: 6,
            needWater: 2,
            needMind: 1,
            needEarth: 0,
            needAir: 12,
            needCosmic: 3,
            needLockpick: true,
            needPapyrus: 5,
            needCharcoal: 5,
            needHammer: true,
            needChisel: false,
            needRope: true,
            needVialWater: true,
        });
        expect(budget).toBeGreaterThanOrEqual(4500);
        const minimal = planLegendsCoinBudget({
            needSoul: 0, needLaw: 0, needWater: 0, needMind: 0, needEarth: 0, needAir: 0,
            needCosmic: 0, needLockpick: false, needPapyrus: 0, needCharcoal: 0,
            needHammer: false, needChisel: false, needRope: false, needVialWater: false,
        });
        expect(minimal).toBe(1500);
    });
});

describe('pickYanilleBars', () => {
    // maps/m40_148.jm2: loc 2321 at local 37/38,17 (south end) and 37/38,22 (north end) of region x 2560, z 9472.
    const locs = [
        { id: 2321, x: 2597, z: 9494, name: 'Monkeybars' },
        { id: 2321, x: 2598, z: 9494, name: 'Monkeybars' },
        { id: 2321, x: 2597, z: 9489, name: 'Monkeybars' },
        { id: 2321, x: 2598, z: 9489, name: 'Monkeybars' },
    ];
    test('from the south side the bot operates the south end at z 9489, not the unreachable north end', () => {
        expect(pickYanilleBars(locs, true)?.z).toBe(9489);
    });
    test('from the north side the bot operates the north end at z 9494', () => {
        expect(pickYanilleBars(locs, false)?.z).toBe(9494);
    });
});

describe('inYanilleAgilityDungeon', () => {
    test('the town dungeon cell and druid room are not in it; the far side of the bars and the ledge are', () => {
        // maps/m40_148.jm2 with door loc_2559 shut: the cell is x 2599-2604, z 9476-9481; the room holds the bars' south end.
        for (const [px, pz] of [[2600, 9481], [2603, 9479], [2599, 9477], [2604, 9476]]) {
            expect(inYanilleStairsCell({ worldX: px, worldZ: pz, level: 0 })).toBe(true);
            expect(inYanilleAgilityDungeon({ worldX: px, worldZ: pz, level: 0 })).toBe(false);
        }
        for (const [px, pz] of [[2611, 9481], [2613, 9485], [2601, 9482], [2598, 9489], [2621, 9496]]) {
            expect(inYanilleDruidRoom({ worldX: px, worldZ: pz, level: 0 })).toBe(true);
            expect(inYanilleAgilityDungeon({ worldX: px, worldZ: pz, level: 0 })).toBe(false);
        }
        expect(inYanilleTownDungeon({ worldX: 2600, worldZ: 9481, level: 1 })).toBe(false);
        expect(inYanilleDruidRoom({ worldX: 2600, worldZ: 9481, level: 0 })).toBe(false);
        expect(inYanilleAgilityDungeon({ worldX: 2599, worldZ: 9494, level: 0 })).toBe(true);
        expect(inYanilleAgilityDungeon({ worldX: 2580, worldZ: 9512, level: 0 })).toBe(true);
        expect(inYanilleAgilityDungeon({ worldX: 2615, worldZ: 9571, level: 0 })).toBe(true);
        expect(inYanilleAgilityDungeon({ worldX: 2606, worldZ: 3093, level: 0 })).toBe(false);
        expect(inYanilleAgilityDungeon({ worldX: 2534, worldZ: 4714, level: 0 })).toBe(false);
    });
});

describe('pickYanilleLedge', () => {
    // maps/m40_148.jm2: loc 2303 at local 20,41 (2580,9513) and 20,47 (2580,9519).
    const locs = [{ id: 2303, x: 2580, z: 9519, name: 'Balancing ledge' }, { id: 2303, x: 2580, z: 9513, name: 'Balancing ledge' }];
    test('from the south the bot stands on 2580,9512 and operates the south end at z 9513', () => {
        expect(YANILLE_LEDGE_SOUTH_STAND).toEqual({ x: 2580, z: 9512 });
        expect(pickYanilleLedge(locs, true)?.z).toBe(9513);
    });
    test('from the north the bot operates the north end at z 9519', () => {
        expect(pickYanilleLedge(locs, false)?.z).toBe(9519);
    });
});

describe('behindYanilleWeb', () => {
    test('the live stop tile after the dungeon stairs is behind the web; the street south of it is not', () => {
        expect(behindYanilleWeb({ worldX: 2573, worldZ: 3120, level: 0 })).toBe(true);
        expect(behindYanilleWeb({ worldX: 2569, worldZ: 3117, level: 0 })).toBe(false);
        expect(behindYanilleWeb({ worldX: 2573, worldZ: 9520, level: 0 })).toBe(false);
    });
});

describe('inArdyDruidTower', () => {
    test('the live stop tile inside the tower counts; the door tile and the street outside do not', () => {
        expect(inArdyDruidTower({ worldX: 2564, worldZ: 3355, level: 0 })).toBe(true);
        expect(inArdyDruidTower({ worldX: 2565, worldZ: 3356, level: 0 })).toBe(false);
        expect(inArdyDruidTower({ worldX: 2566, worldZ: 3356, level: 0 })).toBe(false);
        expect(inArdyDruidTower({ worldX: 2562, worldZ: 3356, level: 1 })).toBe(false);
    });
});

describe('farmRanarrFor', () => {
    test('a Prayer 70+ account needs one potion for the summons and can recharge between them', () => {
        expect(farmRanarrFor(0, 0, 83)).toBe(1);
        expect(farmRanarrFor(0, 0, 70)).toBe(1);
        expect(farmRanarrFor(0, 1, 70)).toBe(0);
        expect(farmRanarrFor(0, 0, 69)).toBe(2);
        expect(farmRanarrFor(1, 0, 43)).toBe(1);
        expect(farmRanarrFor(1, 1, 43)).toBe(0);
    });
});

describe('LAW_TRAVEL_RESERVE', () => {
    test('holds back every law rune (563) from the travel router', () => {
        expect(LAW_TRAVEL_RESERVE.get(563)).toBeGreaterThanOrEqual(1_000_000);
        expect([...LAW_TRAVEL_RESERVE.keys()]).toEqual([563]);
    });
});

describe('ICE_DUNGEON_CAMP', () => {
    test('covers the ice warrior and ice giant spawns south of Port Sarim', () => {
        for (const s of [[3044, 9581], [3062, 9576], [3057, 9566], [3054, 9564], [3065, 9571], [3049, 9590]]) {
            expect(inCampBox(ICE_DUNGEON_CAMP.npcBox, { x: s[0]!, z: s[1]! })).toBe(true);
        }
        expect(ICE_DUNGEON_CAMP.npc.test('Ice warrior')).toBe(true);
        expect(ICE_DUNGEON_CAMP.npc.test('Ice giant')).toBe(true);
        expect(ICE_DUNGEON_CAMP.npc.test('Ice spider')).toBe(false);
    });
});

// The roll ticks of one jungle bush that the bot clicks at tick 0 and again every `every` ticks, by the timing rules of
// quest_legends/scripts/jungle_tree.rs2: a click with %action_delay passed sets it 3 ticks on; the chop loop sets it 4
// ticks on after a roll and rolls when it is due.
function jungleRolls(every: number, rolls: number): number[] {
    const out: number[] = [];
    let delay = -1, chopFrom = Infinity;
    for (let t = 0; out.length < rolls && t < 500; t++) {
        if (t % every === 0) {
            if (delay < t) { delay = t + 3; chopFrom = t + 1; } else chopFrom = t;
        }
        if (t < chopFrom) continue;
        if (delay < t) delay = t + 4;
        if (delay === t) out.push(t);
    }
    return out;
}

test('a click on a Kharazi jungle plant every KHARAZI_JUNGLE_RECLICK_TICKS makes its rolls 4 ticks apart', () => {
    // Hosted run 50285529406 clicked every 14 ticks: the plant at 2816,2939 rolled at 977, 982 and 987 (5 apart).
    expect(jungleRolls(14, 4)).toEqual([3, 8, 13, 17]);
    expect(jungleRolls(KHARAZI_JUNGLE_RECLICK_TICKS, 4)).toEqual([3, 7, 11, 15]);
});

test('LEGENDS_BOULDER_RECLICK_TICKS exceeds walk + two-stage boulder delay so landing-hold never bounces north', () => {
    // Probe 50680385222 s7 & s9 failed boulder2 (z=9323): boulder1 landed at z=9326 with 3t landing-hold, then
    // boulder2 walked 2t (9326->9324) + p_teleport(9323) p_delay(2) (3t) + p_teleport(9322) p_delay(2) (3t) = 8t.
    // Re-clicking at every=6 queued a second OpLoc that fired on tick 14 from z=9322 (< 9323) and ran $move=2 -> 9325.
    const priorHold = 3;
    const walkTicks = 2;
    const midDelay = 3; // p_delay(2) after p_teleport(loc_coord)
    const farDelay = 3; // p_delay(2) after p_teleport(dest)
    const crossDuration = walkTicks + midDelay + farDelay;
    // With last recorded after start() (post-hold dispatch), no second click fires before the far-side landing clears.
    expect(LEGENDS_BOULDER_RECLICK_TICKS).toBeGreaterThan(crossDuration);
    // Pre-fix every=6 fired inside [priorHold + walkTicks, priorHold + walkTicks + midDelay] -> mid-crossing bounce.
    expect(6).toBeLessThan(priorHold + walkTicks + midDelay);
});

describe('Legends journal', () => {
    // The string literals of legends_journal.rs2 as the client receives them: colour tags and | line breaks included.
    const JOURNAL = [...readFileSync(join(import.meta.dir, '../../../vendor/rs-sdk/server/content/scripts/quests/quest_legends/scripts/legends_journal.rs2'), 'utf8')
        .matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(m => m[1]!);
    const page = (parts: string[]) => parts.map(p => {
        const hit = JOURNAL.find(l => l.includes(p));
        if (hit === undefined) throw Error(`no literal with ${p}`);
        return hit;
    }).join('');
    // The lines that each stage adds, in journal order (the if blocks of legends_journal.rs2).
    const A = ['@str@Radimus Erkle asked me to map', '@str@I have mapped the Kharazi', "which I used to attract 'Gujuo'"];
    const B = [...A, '@str@I agreed to help Gujuo by freeing', '@str@The Shaman Ungadulu is trapped', '@str@Ungadulu acted strange', '@str@I used sacred water on flames', '@str@I used the book of binding on Ungadulu and'];
    const C = [...B, '@str@I used the book of binding to force'];
    const C14 = [...C, '@str@Ungadulu studies supernatural', '@str@I used sacred water to germinate'];
    const D = [...C14, '@str@Gujuo said the sacred water source is in the Viyeldi caves.|@str@I had to'];
    const D22 = [...D, '@str@The spirit Echnid Zeikin gave me a dagger'];
    const D32 = [...D22, '@str@I made a Yommi tree totem pole by growing', '@str@I used the totem pole on an evil totem pole'];
    const cases: Array<[number, string[]]> = [
        [5, [...A, 'who is being held in some @dre@caves']],
        [11, [...B, 'I need to release @dre@Ungadulu']],
        [12, [...C, 'from @dre@Ungadulu@dbl@ now that I have released him']],
        [13, [...C, 'I have some @dre@germinated Yommi tree seeds']],
        [14, [...C14, 'I need to get some more @dre@sacred water']],
        [19, [...D, '@str@A strange spirit seems to be guarding', 'I need to find a way to get some']],
        [20, [...D, '@str@The spirit gave me a dagger', 'once I had @dre@killed Viyeldi', 'I need to find a way to get some']],
        [21, [...D, 'returned it to|@str@the spirit, but it turned into the demon', 'I need to find a way to get some']],
        [30, [...D22, '@str@I collected some sacred water in order to', "I've got a @dre@Yommi tree totem pole"]],
        [32, [...D32, 'and the @dre@Viyeldi fighters@dbl@ in order to replace']],
        [35, [...D32, '@str@I fought Nezikchened and finally', 'I need to replace the @dre@evil totem pole']],
        [45, [...D32, '@str@I fought Nezikchened and finally', '@str@I replaced the evil totem', '@str@Gujuo gave me a fine gilded']],
        [50, ["I've handed the totem pole and map over", 'asked me to join him inside the']],
    ];
    // The script fills these two words in: Radimus trains four times, and each session is a stage of its own.
    const trained = (left: string, sessions: string) => page(["I've handed the totem pole and map over", 'I still have @dre@'])
        .replace('<$training_sessions>', left).replace('<$session_left>', sessions);
    test('each journal names its stage', () => {
        for (const [stage, parts] of cases) expect([stage, legendsJournalStage(page(parts))]).toEqual([stage, stage]);
        expect([['three', 'sessions'], ['two', 'sessions'], ['one', 'session']].map(([n, s]) => legendsJournalStage(trained(n!, s!)))).toEqual([55, 60, 65]);
        expect(legendsJournalStage('The Legends Quest')).toBeUndefined();
    });
    test('every stage has the segment that plays it, so no stopped run asks Radimus for the notes again', () => {
        expect(legendsJournalEntry(5)).toEqual({ from: 'B' });
        expect(legendsJournalEntry(8)).toEqual({ from: 'B', env: 'LEG_B_BOWL' });
        expect(legendsJournalEntry(11)).toEqual({ from: 'B', env: 'LEG_B2' });
        expect(legendsJournalEntry(14)).toEqual({ from: 'C', env: 'LEG_C2' });
        expect(legendsJournalEntry(21)).toEqual({ from: 'D', env: 'LEG_D_WATER' });
        expect(legendsJournalEntry(30)).toEqual({ from: 'D', env: 'LEG_D2' });
        expect(legendsJournalEntry(32)).toEqual({ from: 'D', env: 'LEG_D2' });
        expect(legendsJournalEntry(45)).toEqual({ from: 'E' });
        for (const [from, stages] of [['A', [0, 1, 2, 3, 4]], ['B', [5, 6, 7, 8, 10, 11]], ['C', [12, 13, 14, 15, 16, 17, 18, 19]], ['D', [20, 21, 22, 25, 30, 32, 35, 40]], ['E', [45, 50, 55, 60, 65]]] as const) {
            expect([from, stages.map(stage => legendsJournalEntry(stage).from)]).toEqual([from, stages.map(() => from)]);
        }
        // The two stages at which HaggisNew's practice row stopped (cuts at 50% and 75%).
        expect(legendsJournalEntry(15)).toEqual({ from: 'C', env: 'LEG_C2' });
        expect(legendsJournalEntry(25)).toEqual({ from: 'D', env: 'LEG_D_WATER' });
    });
    // Hosted cut sweep, legends-quest at 70% on seed 9: the death took the glowing dagger after Viyeldi fell, and the run
    // waited at the hat for a Viyeldi that comes once.
    test('stage 20 goes on from what is left of the dagger', () => {
        const dead = [...D, '@str@The spirit gave me a dagger', "@str@I've killed Viyeldi with a dagger", 'said I should return the @dre@dagger@dbl@ to him.', 'I need to find a way to get some'];
        const alive = [...D, '@str@The spirit gave me a dagger', 'once I had @dre@killed Viyeldi', 'I need to find a way to get some'];
        expect([legendsJournalStage(page(dead)), legendsViyeldiDead(page(dead)), legendsViyeldiDead(page(alive))]).toEqual([20, true, false]);
        const step = (killed: boolean, ...ids: number[]) => legendsDaggerStep(killed, id => ids.includes(id));
        expect(step(false, LEGENDS_ITEMS.dagger)).toBe('viyeldi');
        expect(step(false)).toBe('spirit');
        expect(step(true, LEGENDS_ITEMS.daggerDone)).toBe('boulder');
        // A second dagger never glows: the shaman trades it for the spell that shows the demon.
        expect(step(true)).toBe('spirit');
        expect(step(true, LEGENDS_ITEMS.dagger)).toBe('shaman');
        expect(step(true, LEGENDS_ITEMS.holyforce)).toBe('boulder');
        expect(LEGENDS_WATER_SUMMON_RE.test('Nezikchened: Perish, Vacu!')).toBe(true);
    });
    test('stage 16 fights only the heroes whose crystal is neither held nor in the furnace', () => {
        const S16 = [...D, "I'm able to access the @dre@Viyeldi Caves"];
        const one = page([...S16, "I've placed a @dre@crystal@dbl@ chunk"]), more = page([...S16, "I've place some @dre@crystal chunks"]);
        expect([legendsFurnaceCrystals(page(S16)), legendsFurnaceCrystals(one), legendsFurnaceCrystals(more)]).toEqual([0, 1, 2]);
        expect(legendsJournalStage(more)).toBe(16);
        expect(legendsHeroesToFight([false, false, false], 0)).toEqual([0, 1, 2]);
        expect(legendsHeroesToFight([true, true, false], 0)).toEqual([2]);
        expect(legendsHeroesToFight([false, false, false], 1)).toEqual([1, 2]);
        expect(legendsHeroesToFight([false, false, true], 1)).toEqual([1]);
        expect(legendsHeroesToFight([false, false, false], 2)).toEqual([2]);
    });
    test('a run that still holds the kit of a segment skips the bank trip', () => {
        const kit = (seg: 'B' | 'C') => new Set(shiloSwapLoadout(seg, Object.fromEntries([...Object.values(LEGENDS_ITEMS), ...LEGENDS_GEM_PAIRS.map(([cut]) => cut)].map(id => [id, 50]))).map(i => i.id));
        for (const seg of ['B', 'C'] as const) {
            const held = kit(seg);
            expect([seg, legendsKitHeld(seg, id => held.has(id))]).toEqual([seg, true]);
            held.delete(LEGENDS_ITEMS.lockpick);
            expect([seg, legendsKitHeld(seg, id => held.has(id))]).toEqual([seg, false]);
        }
        // The guild trades the notes for nothing more: the finished map stands for them.
        expect(legendsGuildDone(id => id === LEGENDS_ITEMS.comp || id === LEGENDS_ITEMS.machete)).toBe(true);
        expect(legendsKitHeld('A', id => id === LEGENDS_ITEMS.comp || id === LEGENDS_ITEMS.axe)).toBe(true);
        expect(legendsKitHeld('A', id => id === LEGENDS_ITEMS.axe)).toBe(false);
    });
    test('summon patterns match server fire and water Nezikchened messages', () => {
        expect(LEGENDS_FIRE_SUMMON_RE.test('Nezikchened: Your faith will help you little here.')).toBe(true);
        expect(LEGENDS_FIRE_SUMMON_RE.test('A sense of hopelessness fills your body...')).toBe(true);
        expect(LEGENDS_WATER_SUMMON_RE.test('Nezikchened: Now I am revealed to you, Vacu, so shall ye perish.')).toBe(true);
        expect(LEGENDS_WATER_SUMMON_RE.test('The rock is motionless and impossible to budge.')).toBe(true);
        expect(LEGENDS_WATER_SUMMON_RE.test('You hit the demon.')).toBe(false);
    });
});

describe('acquireUnpoweredOrb Entrana contraband check', () => {
    // A quest handle that stands at an open bank. A stack of the bank with a count is one row, as on the server.
    const atBank = (owned: Array<{ id: number; name: string; count: number }>, equipment: Array<{ id: number; name: string; slot: number }>) => {
        let tick = 0;
        const bankItems = owned.map((i, slot) => ({ ...i, slot }));
        const state: any = {
            player: { worldX: 3269, worldZ: 3167, level: 0 },
            inventory: [] as Array<{ id: number; name: string; count: number; slot: number }>,
            equipment,
            bank: { isOpen: true, items: bankItems },
            nearbyLocs: [
                { id: 2213, name: 'Bank booth', x: 3269, z: 3166, distance: 1, optionsWithIndex: [{ text: 'Use-quickly', opIndex: 2 }] },
            ],
            groundItems: [],
            gameMessages: [],
            modalInterface: -1,
        };
        const reindex = () => {
            state.inventory = state.inventory.map((it: any, i: number) => ({ ...it, slot: i }));
            state.bank.items = bankItems.filter((b) => b.count > 0);
        };
        const addInv = (id: number, count: number, name = `Item ${id}`) => {
            const ex = state.inventory.find((i: any) => i.id === id);
            if (ex && id === 995) ex.count += count;
            else for (let k = 0; k < count; k++) state.inventory.push({ id, name, count: 1, slot: state.inventory.length });
            reindex();
        };
        const rmInv = (id: number, count: number) => {
            let rem = count;
            state.inventory = state.inventory.filter((it: any) => {
                if (it.id !== id || rem <= 0) return true;
                rem--;
                return false;
            });
            reindex();
        };
        const addBank = (id: number, count: number, name = `Item ${id}`) => {
            const ex = bankItems.find((b) => b.id === id);
            if (ex) ex.count += count;
            else bankItems.push({ id, name, count, slot: bankItems.length });
            reindex();
        };
        let sailCheckInv: number[] = [];
        let sailCheckWorn: number[] = [];
        const listeners = new Set<() => void>();
        let pumping = false;
        const pump = () => {
            if (pumping || listeners.size === 0) return;
            pumping = true;
            queueMicrotask(() => {
                pumping = false;
                if (listeners.size === 0) return;
                tick++;
                for (const cb of [...listeners]) cb();
                if (listeners.size > 0) pump();
            });
        };
        const q: any = {
            s: {
                tick: () => tick,
                onTick: (cb: () => void) => { listeners.add(cb); pump(); return () => listeners.delete(cb); },
                ended: new Promise(() => {}),
                bankObservation: () => (state.bank.isOpen ? { items: state.bank.items, generation: tick } : undefined),
                sdk: {
                    getState: () => state,
                    getInventory: () => state.inventory,
                    getEquipment: () => state.equipment,
                    getDialog: () => ({ isOpen: false, options: [] }),
                    sendClickDialog: async () => ({ success: true }),
                    findNearbyLoc: () => undefined,
                    sendUseEquipmentItem: async (slot: number) => {
                        const eq = state.equipment.find((e: any) => e.slot === slot);
                        if (eq) {
                            state.equipment = state.equipment.filter((e: any) => e.slot !== slot);
                            addInv(eq.id, 1, eq.name);
                        }
                        return { success: true };
                    },
                },
                bot: {
                    openBank: async () => { state.bank.isOpen = true; return { success: true }; },
                    depositItem: async (item: any) => {
                        const cnt = state.inventory.filter((i: any) => i.id === item.id).length;
                        rmInv(item.id, cnt);
                        addBank(item.id, cnt, item.name);
                        return { success: true };
                    },
                    talkTo: async (npc: RegExp) => {
                        if (/monk of entrana/i.test(npc.source)) {
                            sailCheckInv = state.inventory.map((i: any) => i.id);
                            sailCheckWorn = state.equipment.map((e: any) => e.id);
                            const contraband = sailCheckInv.includes(LEGENDS_ITEMS.goldsmithGauntlets)
                                || sailCheckWorn.includes(LEGENDS_ITEMS.goldsmithGauntlets);
                            if (!contraband) {
                                // Clean check: abort right after verifying contraband-free boarding state.
                                throw new Error('SAIL_CLEAN_REACHED');
                            }
                            return { success: true };
                        }
                        return { success: true };
                    },
                    interactLoc: async () => ({ success: true }),
                },
                direct: async (cmd: any) => {
                    if (cmd.type === 'closeModal') state.bank.isOpen = false;
                    else if (cmd.type === 'bankWithdraw') {
                        const b = bankItems.find((x: any) => x.slot === cmd.slot);
                        if (b) {
                            const take = cmd.amount === -1 ? b.count : Math.min(b.count, cmd.amount);
                            b.count -= take;
                            addInv(b.id, take, b.name);
                        }
                    } else if (cmd.type === 'bankDeposit') {
                        const c = state.inventory.find((x: any) => x.slot === cmd.slot);
                        if (c) {
                            rmInv(c.id, c.count);
                            addBank(c.id, c.count, c.name);
                        }
                    }
                    return { success: true };
                },
            },
            st: () => state,
            pos: () => state.player,
            inv: () => state.inventory,
            cnt: (id: number) => state.inventory.filter((i: any) => i.id === id).length,
            has: (id: number) => state.inventory.some((i: any) => i.id === id),
            slot: (id: number) => state.inventory.find((i: any) => i.id === id)?.slot,
            dialogOpen: () => false,
            guard: async () => undefined,
            travel: async (_l: string, to: { x: number; z: number }) => { state.player.worldX = to.x; state.player.worldZ = to.z; },
            walk: async (_l: string, pts: Array<{ x: number; z: number }>) => { const to = pts.at(-1)!; state.player.worldX = to.x; state.player.worldZ = to.z; },
            findLoc: (pred: (l: any) => boolean) => state.nearbyLocs.find(pred),
            waitTicks: async (n = 1) => { tick += n; },
            waitUntil: async (pred: () => boolean) => { tick++; return pred(); },
            fail: async (msg: string) => { throw new Error(msg); },
        };
        return { q, state, bankItems, addInv, rmInv, sail: () => ({ inv: sailCheckInv, worn: sailCheckWorn }), end: () => listeners.clear() };
    };

    test('unequips and banks worn goldsmith gauntlets before leaving the bank for Entrana', async () => {
        // Qualification 50678483750 s7 & s9 failed plan-59-legends-quest at 3044,3236: acquireGoldBars left
        // goldsmith gauntlets (776, armour_hands) equipped, post-gold bank skipped unequipAll, and
        // acquireUnpoweredOrb called unequipAll AFTER closeBankChecked — carrying 776 into inv so the
        // Monk of Entrana rejected both sail attempts (monk_of_entrana.rs2:27).
        const { q, bankItems, sail, end } = atBank([
            { id: LEGENDS_ITEMS.glassPipe, name: 'Glassblowing pipe', count: 1 },
            { id: LEGENDS_ITEMS.bucket, name: 'Bucket', count: 12 },
            { id: LEGENDS_ITEMS.coins, name: 'Coins', count: 32895 },
        ], [{ id: LEGENDS_ITEMS.goldsmithGauntlets, name: 'Goldsmith gauntlets', slot: 9 }]);
        const bank = { [LEGENDS_ITEMS.glassPipe]: 1, [LEGENDS_ITEMS.bucket]: 12, [LEGENDS_ITEMS.coins]: 32895 };
        try {
            await expect(acquireUnpoweredOrb(q, bank)).rejects.toThrow('SAIL_CLEAN_REACHED');
            expect(sail().worn).toEqual([]);
            expect(sail().inv).not.toContain(LEGENDS_ITEMS.goldsmithGauntlets);
            expect(bankItems.find((b) => b.id === LEGENDS_ITEMS.goldsmithGauntlets)?.count).toBe(1);
        } finally {
            end();
        }
    });

    test('a stop past the magic gate makes a second orb, and the gear is on again after it', async () => {
        const scimitar = { id: LEGENDS_ITEMS.scim, name: 'Rune scimitar', count: 1 };
        const { q, state, bankItems, addInv, rmInv, end } = atBank([
            { id: LEGENDS_ITEMS.glassPipe, name: 'Glassblowing pipe', count: 1 },
            { id: LEGENDS_ITEMS.moltenGlass, name: 'Molten glass', count: 1 },
            { id: LEGENDS_ITEMS.earth, name: 'Earth rune', count: 99 },
            scimitar,
        ], []);
        // The glass menu is a chat box (glass.rs2 craft_glass_interface): its buttons are options of the dialog, not a modal window.
        const orbButton = componentId('glass_crafting:com_11');
        let menu = false;
        q.useOnItem = async () => { menu = true; };
        q.s.sdk.getDialog = () => ({ isOpen: menu, options: menu ? [{ text: 'Orb', componentId: orbButton }] : [] });
        q.s.sdk.sendClickComponent = async (id: number) => {
            if (menu && id === orbButton) {
                menu = false;
                rmInv(LEGENDS_ITEMS.moltenGlass, 1);
                addInv(LEGENDS_ITEMS.orb, 1, 'Unpowered orb');
            }
            return { success: true };
        };
        q.s.sdk.getSkill = () => ({ baseLevel: 99, level: 99 });
        q.s.bot.equipItem = async (item: any) => {
            rmInv(item.id, 1);
            state.equipment.push({ id: item.id, name: item.name, slot: 3 });
            return { success: true };
        };
        const held = (id: number) => state.inventory.filter((i: any) => i.id === id).length;
        try {
            await soloOrbForCaves(q);
            expect(held(LEGENDS_ITEMS.orb)).toBe(1);
            expect(state.equipment.map((e: any) => e.id)).toEqual([scimitar.id]);
            expect(state.bank.isOpen).toBe(false);
            // With the orb in the pack and the gear on there is nothing left to do.
            const before = JSON.stringify([state.inventory, bankItems]);
            await soloOrbForCaves(q);
            expect(JSON.stringify([state.inventory, bankItems])).toBe(before);
        } finally {
            end();
        }
    });

    test('stage 11 without the book of binding asks for the trials again, and stage 45 takes the two hand-ins', async () => {
        const fight = atBank([{ id: LEGENDS_ITEMS.bowlBless, name: 'Blessed gold bowl', count: 1 }], []);
        Object.assign(fight.state.player, { worldX: 2852, worldZ: 2955 });
        Object.assign(fight.q, { lvl: () => 0, cheb: () => 0 });
        try {
            expect(await soloSwapBFight(fight.q)).toBe(false);
            expect(fight.state.bank.isOpen).toBe(false);
        } finally { fight.end(); }
        const last = atBank([{ id: LEGENDS_ITEMS.gift, name: 'Gilded totem', count: 1 }, { id: LEGENDS_ITEMS.comp, name: 'Complete map', count: 1 }], []);
        try {
            await legendsHandInGoods(last.q);
            expect(last.state.inventory.map((i: any) => i.id).sort()).toEqual([LEGENDS_ITEMS.comp, LEGENDS_ITEMS.gift]);
        } finally { last.end(); }
    });

    test('a banked orb needs no second one', async () => {
        const { q, state, end } = atBank([{ id: LEGENDS_ITEMS.orb, name: 'Unpowered orb', count: 1 }], [{ id: LEGENDS_ITEMS.scim, name: 'Rune scimitar', slot: 3 }]);
        try {
            await soloOrbForCaves(q);
            expect(state.inventory).toEqual([]);
            expect(state.bank.isOpen).toBe(false);
        } finally {
            end();
        }
    });

    test('legendsBoulderApproachWaypoints clears the 2x2 blockwalk=all boulder footprint from every surrounding tile', () => {
        const b = { x: 2386, z: 4689 };
        // Exact Qual #12 s8 failure tile (2387,4691) north of the boulder -> steps east to (2388,4691) before (2388,4689).
        expect(legendsBoulderApproachWaypoints({ x: 2387, z: 4691 }, b)).toEqual([
            { x: 2388, z: 4691 },
            { x: 2388, z: 4689 },
        ]);
        expect(legendsBoulderApproachWaypoints({ x: 2388, z: 4689 }, b)).toEqual([]);
        expect(legendsBoulderApproachWaypoints({ x: 2390, z: 4691 }, b)).toEqual([{ x: 2388, z: 4689 }]);
        expect(legendsBoulderApproachWaypoints({ x: 2385, z: 4690 }, b)).toEqual([
            { x: 2385, z: 4691 },
            { x: 2388, z: 4691 },
            { x: 2388, z: 4689 },
        ]);
        // Exhaustively verify no leg enters [bx..bx+1, bz..bz+1] for any non-boulder tile in the 7x6 room around all 3 boulders.
        for (const boulder of [{ x: 2373, z: 4692 }, { x: 2386, z: 4689 }, { x: 2392, z: 4678 }]) {
            const inBoulder = (tx: number, tz: number) =>
                tx >= boulder.x && tx <= boulder.x + 1 && tz >= boulder.z && tz <= boulder.z + 1;
            for (let z = boulder.z - 2; z <= boulder.z + 3; z++) {
                for (let x = boulder.x - 2; x <= boulder.x + 4; x++) {
                    if (inBoulder(x, z)) continue;
                    const wps = legendsBoulderApproachWaypoints({ x, z }, boulder);
                    let cx = x, cz = z;
                    for (const wp of wps) {
                        while (cx !== wp.x || cz !== wp.z) {
                            const dx = Math.sign(wp.x - cx), dz = Math.sign(wp.z - cz);
                            cx += dx; cz += dz;
                            expect(inBoulder(cx, cz)).toBe(false);
                        }
                    }
                    expect({ x: cx, z: cz }).toEqual({ x: boulder.x + 2, z: boulder.z });
                }
            }
        }
    });

    test('legendsRockPocket classifies rocky_ledge (2377,4717) and stumble-hang (2377,4718) as HANG until landed on (2376,4717)', () => {
        expect(legendsRockPocket(2378, 4717)).toBe('A');
        expect(legendsRockPocket(2377, 4717)).toBe('HANG');
        expect(legendsRockPocket(2377, 4718)).toBe('HANG');
        expect(legendsRockPocket(2376, 4717)).toBe('K');
        expect(legendsRockPocket(2377, 4727)).toBe('K');
        expect(legendsRockPocket(2378, 4727)).toBe('HANG');
        expect(readFileSync(join(import.meta.dir, '../../../scripts/generated/quest-legends.ts'), 'utf8')).toContain('legendsRockPocket(');
        expect(LEGENDS_DRIVE_POST_DIALOG_TICKS).toBe(4);
        expect(readFileSync(join(import.meta.dir, '../../../scripts/generated/quest-legends.ts'), 'utf8')).toContain('LEGENDS_DRIVE_POST_DIALOG_TICKS');
    });

    test('shouldEquipLegendsFinalAxe keeps 4t Adamant sword over 5t Rune axe and equips axe when weaker or unarmed', () => {
        expect(shouldEquipLegendsFinalAxe(1287, true)).toBe(false);
        expect(shouldEquipLegendsFinalAxe(1333, true)).toBe(false);
        expect(shouldEquipLegendsFinalAxe(1359, true)).toBe(false);
        expect(shouldEquipLegendsFinalAxe(1277, true)).toBe(true);
        expect(shouldEquipLegendsFinalAxe(undefined, true)).toBe(true);
        expect(shouldEquipLegendsFinalAxe(undefined, false)).toBe(false);
    });

    test('legendsArdougneGemShopPlan buys missing cut Ruby/Emerald/Sapphire within coin reserve and respects uncuts and drained shelves', () => {
        // Bank has uncut sapphire (1623) + uncut emerald (1621), missing ruby (1603/1619) -> buys Ruby only (1500 gp).
        const rubyOnly = legendsArdougneGemShopPlan({ 995: 13000, 1601: 4, 1623: 2, 1621: 2 });
        expect(rubyOnly.specs.map((s) => s.id)).toEqual([1603]);
        expect(rubyOnly.totalCost).toBe(1500);
        // Missing all 3 with enough coins -> buys Ruby, Emerald, Sapphire (2625 gp).
        const allThree = legendsArdougneGemShopPlan({ 995: 3500 });
        expect(allThree.specs.map((s) => s.id)).toEqual([1603, 1605, 1607]);
        expect(allThree.totalCost).toBe(2625);
        // Below the price of all three plus the reserve (2625 + 800 = 3425) -> the ruby first, then what the coins allow.
        const part = legendsArdougneGemShopPlan({ 995: 3400 });
        expect(part.specs.map((s) => s.id)).toEqual([1603, 1605]);
        expect(part.totalCost).toBe(2250);
        // Live FastHaggis: 3,002 coins bought no gem under the all-or-nothing rule, and the ruby then took thousands of ticks at the contested rocks.
        expect(legendsArdougneGemShopPlan({ 995: 3002 }).specs.map((s) => s.id)).toEqual([1603, 1607]);
        expect(legendsArdougneGemShopPlan({ 995: 1100 })).toEqual({ specs: [], totalCost: 0 });
        // Drained shelf for ruby -> skips ruby, still buys emerald & sapphire.
        const drained = legendsArdougneGemShopPlan({ 995: 5000 }, (id) => id === 1603);
        expect(drained.specs.map((s) => s.id)).toEqual([1605, 1607]);
        expect(drained.totalCost).toBe(1125);
    });

    test('shiloGemExtraDropSlots drops crushed and unneeded uncuts while preserving tools, knife, protected log, and needed gems', () => {
        const missing = new Set([1611, 1609, 1613]); // jade, opal, red topaz
        const inv = [
            { id: 1265, slot: 0 }, // bronze pickaxe
            { id: 1755, slot: 1 }, // chisel
            { id: 946, slot: 2 },  // knife
            { id: 1511, slot: 3 }, // protected normal logs
            { id: 1633, slot: 4 }, // crushed gem -> drop
            { id: 1623, slot: 5 }, // uncut sapphire (not missing) -> drop
            { id: 1627, slot: 6 }, // first uncut jade (needed) -> keep
            { id: 1627, slot: 7 }, // duplicate uncut jade -> drop
            { id: 1609, slot: 8 }, // cut opal (needed & cut) -> keep
            { id: 1625, slot: 9 }, // uncut opal (already have cut opal) -> drop
        ];
        expect(shiloGemExtraDropSlots(inv, missing, 1265, 3)).toEqual([4, 5, 7, 9]);
    });

    test('mineAndCutShiloGems batches 3-tick knife-reset mining and skips per-gem drops until pack >= 25', async () => {
        let curTick = 100;
        let miningXp = 1000;
        const inv: Array<{ id: number; slot: number; count: number }> = [
            { id: 1265, slot: 0, count: 1 }, // bronze pick
            { id: 1755, slot: 1, count: 1 }, // chisel
            { id: 946, slot: 2, count: 1 },  // knife
            { id: 1511, slot: 3, count: 1 }, // normal logs
        ];
        const sentByTick = new Map<number, any[]>();
        const rock = { id: 2111, x: 2824, z: 2997, distance: 1, reachable: true };
        const q: any = {
            s: {
                tick: () => curTick,
                direct: async (a: any) => {
                    const list = sentByTick.get(curTick) ?? [];
                    list.push(a);
                    sentByTick.set(curTick, list);
                    return { success: true };
                },
                sdk: {
                    getSkill: (name: string) => ({ baseLevel: name === 'Fletching' ? 99 : 99 }),
                    getSkillXp: () => miningXp,
                },
            },
            st: () => ({ nearbyLocs: [rock] }),
            pos: () => ({ worldX: 2825, worldZ: 2997 }),
            inv: () => inv,
            has: (id: number) => inv.some((i) => i.id === id),
            cnt: (id: number) => inv.filter((i) => i.id === id).reduce((s, i) => s + i.count, 0),
            dialogOpen: () => false,
            guard: async () => undefined,
            walk: async () => undefined,
            findLoc: (pred: (l: any) => boolean) => (pred(rock) ? rock : undefined),
            opLoc: async () => { throw Error('expected knife-reset direct batch, not plain opLoc'); },
            useOnItem: async (_a: number, uncutId: number) => {
                const idx = inv.findIndex((i) => i.id === uncutId);
                if (idx >= 0) inv[idx] = { id: 1609, slot: inv[idx]!.slot, count: 1 };
            },
            waitTicks: async (n: number) => { curTick += n; },
            waitUntil: async (pred: () => boolean, max: number) => {
                for (let i = 0; i < max; i++) {
                    if (pred()) return true;
                    curTick++;
                    // First roll at tick 103 mines an unneeded uncut sapphire (1623); second roll at 106 mines uncut opal (1625).
                    if (curTick === 103) { inv.push({ id: 1623, slot: 4, count: 1 }); miningXp += 1625; }
                    if (curTick === 106) { inv.push({ id: 1625, slot: 5, count: 1 }); miningXp += 1625; }
                    if (pred()) return true;
                }
                return pred();
            },
        };
        await mineAndCutShiloGems(q, [1609], 1265);
        expect(q.has(1609)).toBe(true);
        // Batched [useItemOnItem(knife,log), clickComponent(make1), interactLoc(2111)] at tick 100 and 103 (3t apart).
        expect((sentByTick.get(100) ?? []).map((a) => a.type)).toEqual(['useItemOnItem', 'clickComponent', 'interactLoc']);
        expect((sentByTick.get(103) ?? []).map((a) => a.type)).toEqual(['useItemOnItem', 'clickComponent', 'interactLoc']);
        // No dropItem fired while inventory had < 25 items.
        const allSent = [...sentByTick.values()].flat();
        expect(allSent.some((a) => a.type === 'dropItem')).toBe(false);
    });
});

// A copy of the server rules that matter (mining.rs2 mining_firstswing/mining_continue, cut_logs.rs2): the cut sets the
// action delay to 2 ticks later, a roll needs the delay on this very tick, and a cut that is not dropped spends the log.
async function gemSiteWithRival(rollsWanted: number, players: { name: string; x: number; z: number }[] = []) {
    const ROCKS = [{ x: 2823, z: 2999, at: 0 }, { x: 2821, z: 3000, at: 5 }, { x: 2823, z: 3002, at: 10 }, { x: 2825, z: 3001, at: 15 }];
    const PERIOD = 60, UP = 4;
    let tick = 100, delay = 0, weakAt = -1, target: string | null = null;
    const pos = { x: 2825, z: 2997 };
    const opened = (r: { at: number }) => { const t = tick - 110 - r.at; return t >= 0 && t % PERIOD < UP ? t % PERIOD : -1; };
    const inv: Array<{ id: number; slot: number; count: number }> = [
        { id: 1265, slot: 0, count: 1 }, { id: 1755, slot: 1, count: 1 }, { id: 946, slot: 2, count: 1 }, { id: 1511, slot: 3, count: 1 },
    ];
    let inputs: any[] = [];
    const rolls: { offset: number; cycle: number }[] = [];
    let logsSpent = 0, most = 0;
    const locs = () => ROCKS.filter(r => opened(r) >= 0).map(r => ({ id: 2111, x: r.x, z: r.z, reachable: true, distance: Math.max(Math.abs(r.x - pos.x), Math.abs(r.z - pos.z)) }));
    const listeners = new Set<() => void>();
    const step = () => {
        tick++;
        most = Math.max(most, inputs.length);
        for (const a of inputs) {
            if (a.type === 'clickComponent') { if (delay < tick) delay = tick + 2; weakAt = delay; target = null; }
            if (a.type === 'closeModal') weakAt = -1;
            if (a.type === 'walkTo') { weakAt = -1; target = null; pos.x = a.x; pos.z = a.z; }
            if (a.type === 'interactLoc') { weakAt = -1; target = `${a.x},${a.z}`; }
        }
        inputs = [];
        if (weakAt === tick) { logsSpent++; weakAt = -1; }
        const rock = ROCKS.find(r => `${r.x},${r.z}` === target);
        if (rock && opened(rock) >= 0) {
            if (delay === tick) {
                rolls.push({ offset: opened(rock), cycle: Math.floor((tick - 110 - rock.at) / PERIOD) });
                if (rolls.length >= rollsWanted) inv.push({ id: 1625, slot: 4, count: 1 });
            } else if (delay < tick) delay = tick + 3;
        } else target = null;
        for (const cb of listeners) cb();
        if (tick > 2_000) throw Error('no gem');
    };
    const q: any = {
        s: {
            tick: () => tick,
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            direct: async (a: any) => { inputs.push(a); return { success: true }; },
            sdk: { getSkill: () => ({ baseLevel: 99 }), getSkillXp: () => 0 },
        },
        st: () => ({ nearbyLocs: locs(), nearbyPlayers: players }),
        fail: async (why: string) => { throw Error(`${why} at=${tick}`); },
        pos: () => ({ worldX: pos.x, worldZ: pos.z }),
        inv: () => inv,
        has: (id: number) => inv.some(i => i.id === id),
        cnt: (id: number) => inv.filter(i => i.id === id).length,
        dialogOpen: () => false,
        guard: async () => undefined,
        walk: async () => undefined,
        findLoc: (pred: (l: any) => boolean) => locs().find(pred),
        useOnItem: async (_a: number, uncut: number) => { inv.find(i => i.id === uncut)!.id = 1609; },
        waitTicks: async (n: number) => { for (let i = 0; i < n; i++) step(); },
        waitUntil: async (pred: () => boolean, max: number) => { for (let i = 0; i < max && !pred(); i++) step(); return pred(); },
    };
    await mineAndCutShiloGems(q, [1609], 1265);
    return { rolls, logsSpent, most, listeners: listeners.size };
}

/** The site with each rock down and nobody in view. `gemAt`: the tick at which one gem is mined. */
async function emptyGemSite(name: string, o: { relog: boolean; missing?: number[]; gemAt?: number }) {
    let tick = 0, relogs = 0;
    const q: any = {
        s: {
            name, tick: () => tick, direct: async () => ({ success: true }),
            sdk: { getSkill: () => ({ baseLevel: 99 }), getSkillXp: () => (tick >= (o.gemAt ?? Infinity) ? 65 : 0) },
        },
        st: () => ({ nearbyLocs: [], nearbyPlayers: [] }),
        fail: async (why: string) => { throw Error(why); },
        pos: () => ({ worldX: 2823, worldZ: 3000 }),
        inv: () => [], has: () => false, cnt: () => 0, dialogOpen: () => false,
        guard: async () => undefined, walk: async () => undefined, findLoc: () => undefined,
        waitTicks: async (n: number) => { tick += n; if (tick > 2_000) throw Error('no end'); },
        waitUntil: async () => false,
        relogWait: async () => { if (o.relog) { relogs++; tick += 2; } return o.relog; },
    };
    const why = await mineAndCutShiloGems(q, o.missing ?? [1609], 1265).then(() => '', (e: Error) => e.message);
    return { why, tick, relogs };
}

describe('Shilo gem rocks that stay empty with nobody in view', () => {
    test('after its relogs a visit goes on logged in, and ends as a lost race below the stall limit of 450 ticks', async () => {
        const visit = await emptyGemSite('empty-one', { relog: true });
        expect(visit.relogs).toBe(SHILO_GEM_MAX_RELOGS);
        expect(visit.tick).toBeGreaterThanOrEqual(SHILO_GEM_DRY_TICKS);
        expect(visit.tick - 2 * SHILO_GEM_MAX_RELOGS).toBeLessThan(400);
        expect(isContestedWait(visit.why)).toBe(true);
        expect(parseSiteToken(visit.why)).toBe('shilo-gems');
        expect(visit.why).toContain('wait_offline=3000');
    });

    test('with no relog the visit ends below the stall limit of 450 ticks', async () => {
        const visit = await emptyGemSite('empty-refused', { relog: false });
        expect(visit.relogs).toBe(0);
        expect(visit.tick).toBeGreaterThanOrEqual(SHILO_GEM_DRY_TICKS);
        expect(visit.tick).toBeLessThan(400);
        expect(isContestedWait(visit.why)).toBe(true);
    });

    test('the visits without a gem have a bound, and the last one names the cause and asks for no wait', async () => {
        for (let i = 1; i < SHILO_GEM_EMPTY_VISITS; i++) expect(isContestedWait((await emptyGemSite('empty-bound', { relog: true })).why)).toBe(true);
        const { why } = await emptyGemSite('empty-bound', { relog: true });
        expect(why).toContain(`empty in ${SHILO_GEM_EMPTY_VISITS} visits with no player in view, missing gems 1609, and no shop to buy them. Wait logged out, then give the job a new repair mark`);
        expect(parseWaitOffline(why)).toBeNull();
        expect(isContestedWait(why)).toBe(false);
    });

    test('a mined gem starts the count again', async () => {
        for (let i = 1; i < SHILO_GEM_EMPTY_VISITS; i++) await emptyGemSite('empty-gem', { relog: true });
        const visit = await emptyGemSite('empty-gem', { relog: false, gemAt: 50 });
        expect(visit.why).toContain('empty in 1 visits');
        expect(visit.tick).toBeGreaterThanOrEqual(50 + SHILO_GEM_DRY_TICKS);
    });

    test('at the bound the shop is tried once when it sells each missing gem', () => {
        const open = () => false;
        expect(shiloGemsBuyable([1603, 1605], open)).toBe(true);
        expect(shiloGemsBuyable([1603, 1609], open)).toBe(false);
        expect(shiloGemsBuyable([1603], (id) => id === 1603)).toBe(false);
        expect(isContestedWait(shiloGemsEmptyError(SHILO_GEM_EMPTY_VISITS, [1605], true))).toBe(true);
        expect(parseWaitOffline(shiloGemsEmptyError(SHILO_GEM_EMPTY_VISITS + 1, [1605], true))).toBeNull();
    });
});

describe('Shilo gem rocks beside a rival that takes each rock 4 ticks after it opens', () => {
    test('a round without a gem beside another player ends in a logged-out wait at the site', async () => {
        const why = await gemSiteWithRival(99, [{ name: 'Rival', x: 2820, z: 2999 }]).then(() => '', (e: Error) => e.message);
        expect(why).toMatch(/shilo gem rocks taken by Rival wait_offline=200 contested site=shilo-gems/);
        expect(isContestedWait(why)).toBe(true);
        expect(parseSiteToken(why)).toBe('shilo-gems');
        expect(Number(why.match(/at=(\d+)/)![1])).toBeLessThan(100 + 180);
    });

    test('without the knife kit 40 dry ticks end the race, with it a rate worse than 75 ticks for each gem', () => {
        expect(shiloGemsLeave({ knifeKit: false, dry: 39, elapsed: 39, gems: 0 })).toBe(false);
        expect(shiloGemsLeave({ knifeKit: false, dry: 40, elapsed: 400, gems: 9 })).toBe(true);
        expect(shiloGemsLeave({ knifeKit: true, dry: 120, elapsed: 149, gems: 0 })).toBe(false);
        expect(shiloGemsLeave({ knifeKit: true, dry: 90, elapsed: 150, gems: 1 })).toBe(true);
        expect(shiloGemsLeave({ knifeKit: true, dry: 90, elapsed: 420, gems: 10 })).toBe(false);
    });

    test('a player outside the site does not end the mining', async () => {
        const run = await gemSiteWithRival(16, [{ name: 'Passer', x: 2840, z: 2999 }]);
        expect(run.rolls.length).toBe(16);
    });

    test('from the second round on, each opening gets a roll before the rival takes the rock', async () => {
        const run = await gemSiteWithRival(16);
        const known = run.rolls.filter(r => r.cycle >= 2);
        // A click goes out on the tick the rock is seen up (offset 0), so offset 1 is the first tick that can roll.
        // The rocks open 5 ticks apart and a swing takes 3, so some openings meet the roll on offset 2 or 3.
        expect(known.length).toBe(8);
        expect(Math.max(...known.map(r => r.offset))).toBeLessThanOrEqual(3);
        expect(known.filter(r => r.offset === 1).length).toBeGreaterThanOrEqual(known.length / 2);
        expect(run.logsSpent).toBe(0);
        expect(run.most).toBeLessThanOrEqual(5);
        expect(run.listeners).toBe(0);
    });
});

/** The 7 Shilo gem rocks for one player: a click gives a gem after 10 ticks, and the rock comes back 200 ticks later. */
async function gemSiteAlone(o: { rubyAt: number; relog: boolean; players?: { name: string; x: number; z: number }[] }) {
    const RESPAWN = 200;
    const rocks = [[2820, 2998], [2821, 2998], [2821, 3000], [2823, 2999], [2823, 3002], [2825, 3001], [2825, 3003]].map(([x, z]) => ({ x: x!, z: z!, back: 0 }));
    let world = 1_000, online = 0, gems = 0;
    const waits: { label: string; ticks: number; rocksUp: number }[] = [];
    const inv: Array<{ id: number; slot: number; count: number }> = [{ id: 1265, slot: 0, count: 1 }, { id: 1755, slot: 1, count: 1 }];
    const up = () => rocks.filter(r => r.back <= world);
    const locs = () => up().map(r => ({ id: 2111, x: r.x, z: r.z, reachable: true, distance: 1 }));
    const step = () => { world++; online++; if (online > 5_000) throw Error('no ruby'); };
    const q: any = {
        s: { tick: () => online, direct: async () => ({ success: true }), sdk: { getSkill: () => ({ baseLevel: 1 }), getSkillXp: () => gems * 65 } },
        st: () => ({ nearbyLocs: locs(), nearbyPlayers: o.players ?? [] }),
        fail: async (why: string) => { throw Error(why); },
        pos: () => ({ worldX: 2823, worldZ: 3000 }),
        inv: () => inv,
        has: (id: number) => inv.some(i => i.id === id),
        cnt: (id: number) => inv.filter(i => i.id === id).length,
        dialogOpen: () => false,
        guard: async () => undefined,
        walk: async () => undefined,
        findLoc: (pred: (l: any) => boolean) => locs().find(pred),
        opLoc: async (l: any) => {
            for (let i = 0; i < 10; i++) step();
            rocks.find(r => r.x === l.x && r.z === l.z)!.back = world + RESPAWN;
            if (++gems === o.rubyAt) inv.push({ id: 1619, slot: 2, count: 1 });
        },
        useOnItem: async (_a: number, uncut: number) => { inv.find(i => i.id === uncut)!.id = 1603; },
        waitTicks: async (n: number) => { for (let i = 0; i < n; i++) step(); },
        waitUntil: async (pred: () => boolean, max: number) => { for (let i = 0; i < max && !pred(); i++) step(); return pred(); },
    };
    if (o.relog) q.relogWait = async (label: string, ticks: number) => { waits.push({ label, ticks, rocksUp: up().length }); world += ticks; return true; };
    await mineAndCutShiloGems(q, [1603], 1265);
    return { online, waits };
}

describe('Shilo gem rocks without another player', () => {
    test('each empty site is a logged-out wait of one respawn, and the quest goes on at the rocks', async () => {
        const run = await gemSiteAlone({ rubyAt: 16, relog: true });
        expect(run.waits.map(w => w.rocksUp)).toEqual([0, 0]);
        for (const w of run.waits) expect(w.ticks).toBeGreaterThanOrEqual(200);
        // 16 gems of 10 ticks, and no wait for a respawn.
        expect(run.online).toBeLessThan(16 * 10 + 20);
    });

    test('a session that cannot relog waits at the rocks', async () => {
        const run = await gemSiteAlone({ rubyAt: 16, relog: false });
        expect(run.online).toBeGreaterThan(16 * 10 + 200);
    });

    test('beside another player the mining stays online until its own rule ends it', async () => {
        await expect(gemSiteAlone({ rubyAt: 16, relog: true, players: [{ name: 'Rival', x: 2820, z: 2999 }] })).rejects.toThrow(/taken by Rival/);
    });
});

describe('a quest handle that goes on after a relog', () => {
    test('all calls reach the new handle, with the items that the quest keeps', () => {
        const made = (name: string) => {
            let keep: ReadonlyMap<number, number> | undefined;
            return { name, s: { name }, keepForQuest: (k?: ReadonlyMap<number, number>) => { keep = k; }, keptForQuest: () => keep };
        };
        const h = relogHandle(made('first'));
        const name = () => h.q.name;
        h.q.keepForQuest(new Map([[563, 2]]));
        h.swap(made('second'));
        expect(name()).toBe('second');
        expect(h.q.s.name).toBe('second');
        expect(h.q.keptForQuest()?.get(563)).toBe(2);
    });
});

describe('Legends Yommi seed planting and Ungadulu refill recovery', () => {
    test('recordLegendsDialogPage captures consecutive identical mesboxes after a dialog closes', () => {
        const texts: string[] = [];
        const wither = 'You planted the seed incorrectly in the fertile soil. The plant withers and dies.';
        let last = '';
        // Attempt 1 opens wither mesbox across two ticks: recorded once.
        last = recordLegendsDialogPage(texts, last, wither);
        last = recordLegendsDialogPage(texts, last, wither);
        expect(texts).toEqual([wither]);
        // shut() closes the dialog -> resets lastText so attempt 2's identical wither mesbox is recorded.
        last = recordLegendsDialogPage(texts, last, '');
        expect(last).toBe('');
        const mark2 = texts.length;
        last = recordLegendsDialogPage(texts, last, wither);
        expect(texts.slice(mark2)).toEqual([wither]);
        // Attempt 3 closes and reopens the same wither mesbox again: also captured.
        last = recordLegendsDialogPage(texts, last, '');
        const mark3 = texts.length;
        last = recordLegendsDialogPage(texts, last, wither);
        expect(texts.slice(mark3)).toEqual([wither]);
        expect(texts).toHaveLength(3);
    });

    test('planYommiSeedStep routes plant, Ungadulu refill, germination, surface water refill, and bounded failure', () => {
        // Ready to plant with germinated seeds and sacred water.
        expect(planYommiSeedStep({ seedsGerm: 3, seedsRaw: 0, hasBowlPure: true, hasBowlBless: false, refillsDone: 0 })).toEqual({ kind: 'plant' });
        // All 3 seeds withered -> fetch 3 fresh seeds from Ungadulu.
        expect(planYommiSeedStep({ seedsGerm: 0, seedsRaw: 0, hasBowlPure: true, hasBowlBless: false, refillsDone: 0 })).toEqual({ kind: 'fetch_seeds' });
        // Fresh seeds obtained with pure bowl -> germinate (empties bowl to goldbowlbless_empty).
        expect(planYommiSeedStep({ seedsGerm: 0, seedsRaw: 3, hasBowlPure: true, hasBowlBless: false, refillsDone: 1 })).toEqual({ kind: 'germinate' });
        // Germinated seeds with empty blessed bowl -> refill pure water at surface sacred pool.
        expect(planYommiSeedStep({ seedsGerm: 3, seedsRaw: 0, hasBowlPure: false, hasBowlBless: true, refillsDone: 1 })).toEqual({ kind: 'refill_water' });
        // Raw seeds with empty blessed bowl -> refill water first, then germinate, then refill water again.
        expect(planYommiSeedStep({ seedsGerm: 0, seedsRaw: 3, hasBowlPure: false, hasBowlBless: true, refillsDone: 1 })).toEqual({ kind: 'refill_water' });
        // Strictly bounded: fails cleanly once LEGENDS_YOMMI_MAX_REFILLS trips are exhausted.
        expect(planYommiSeedStep({ seedsGerm: 0, seedsRaw: 0, hasBowlPure: true, hasBowlBless: false, refillsDone: LEGENDS_YOMMI_MAX_REFILLS })).toEqual({
            kind: 'fail',
            reason: 'every seed withered',
        });
        // Missing blessed bowl fails explicitly rather than looping.
        expect(planYommiSeedStep({ seedsGerm: 0, seedsRaw: 0, hasBowlPure: false, hasBowlBless: false, refillsDone: 0 }).kind).toBe('fail');
        expect(planYommiSeedStep({ seedsGerm: 2, seedsRaw: 0, hasBowlPure: false, hasBowlBless: false, refillsDone: 0 }).kind).toBe('fail');
    });
});

describe('Legends prep route & altar optimizations', () => {
    test('shouldWatchtowerToYanille gates on Watch Tower complete, Magic 58, 2 Laws + 2 Earths, floor 0, and dist > 120', () => {
        const base = { pos: { x: 3092, z: 3242, level: 0 }, magicLevel: 99, watchtowerComplete: true, bankLaws: 11, bankEarths: 88 };
        expect(shouldWatchtowerToYanille(base)).toBe(true);
        // Near Yanille already (e.g. Yanille bank 2612,3092): walk directly without spending 2 Laws.
        expect(shouldWatchtowerToYanille({ ...base, pos: { x: 2612, z: 3092, level: 0 } })).toBe(false);
        expect(shouldWatchtowerToYanille({ ...base, watchtowerComplete: false })).toBe(false);
        expect(shouldWatchtowerToYanille({ ...base, magicLevel: 57 })).toBe(false);
        expect(shouldWatchtowerToYanille({ ...base, bankLaws: 1 })).toBe(false);
        expect(shouldWatchtowerToYanille({ ...base, bankEarths: 1 })).toBe(false);
        expect(shouldWatchtowerToYanille({ ...base, pos: { x: 3092, z: 3242, level: 1 } })).toBe(false);
    });

    test('legendsMagicGuildLawTarget preserves guildLawTarget at 0 extra and adds Ardy altar Law margin when requested', () => {
        expect(legendsMagicGuildLawTarget(5, true, 0)).toBe(guildLawTarget(5, true));
        // With 5 left in bank after taking 6 (2 Watchtower + 4 carried), +3 extra altar Laws targets 6 leaving shop (11 total).
        expect(legendsMagicGuildLawTarget(5, true, 3)).toBe(6);
        expect(legendsMagicGuildLawTarget(9, true, 3)).toBe(2);
    });

    test('chooseLegendsAltarTeleport prefers Ardougne Teleport while respecting Charge Water Orb and segE Law reserves', () => {
        expect(chooseLegendsAltarTeleport({ freeLaws: 5, freeWaters: 7, freeAirs: 45, magicLevel: 99, plagueCityComplete: true, reserveSegELaw: true })).toBe('ardougne');
        // With only 2 free Laws and reserveSegELaw=true, keep 1 Law for segE Camelot turn-in -> fall back to Camelot (1 Law).
        expect(chooseLegendsAltarTeleport({ freeLaws: 2, freeWaters: 7, freeAirs: 45, magicLevel: 99, plagueCityComplete: true, reserveSegELaw: true })).toBe('camelot');
        // Without segE reserve, 2 free Laws allow Ardougne Teleport.
        expect(chooseLegendsAltarTeleport({ freeLaws: 2, freeWaters: 2, freeAirs: 45, magicLevel: 99, plagueCityComplete: true, reserveSegELaw: false })).toBe('ardougne');
        // Free waters below 2 (e.g. 30 Waters reserved for Charge Water Orb): never touch orb waters -> fall back to Camelot.
        expect(chooseLegendsAltarTeleport({ freeLaws: 5, freeWaters: 1, freeAirs: 45, magicLevel: 99, plagueCityComplete: true, reserveSegELaw: true })).toBe('camelot');
        // Plague City incomplete or Magic < 51: fall back to Camelot.
        expect(chooseLegendsAltarTeleport({ freeLaws: 5, freeWaters: 7, freeAirs: 45, magicLevel: 99, plagueCityComplete: false, reserveSegELaw: true })).toBe('camelot');
        expect(chooseLegendsAltarTeleport({ freeLaws: 5, freeWaters: 7, freeAirs: 45, magicLevel: 50, plagueCityComplete: true, reserveSegELaw: true })).toBe('camelot');
        expect(chooseLegendsAltarTeleport({ freeLaws: 0, freeWaters: 7, freeAirs: 45, magicLevel: 99, plagueCityComplete: true, reserveSegELaw: true })).toBeNull();
    });

    test('leaveKaramjaForAltar casts Ardougne Teleport when Plague City is complete and protects waterReserve', async () => {
        const castComps: number[] = [];
        let waterCount = 37;
        let lawCount = 5;
        let pos = { worldX: 2853, worldZ: 2956 };
        const plagueId = questDefinitions().find((d) => d.name === 'Plague City')!.id;
        const ardyComp = componentId('magic:ardougne_teleport');
        const q = {
            pos: () => pos,
            cnt: (id: number) => id === LEGENDS_ITEMS.law ? lawCount : id === LEGENDS_ITEMS.water ? waterCount : id === LEGENDS_ITEMS.air ? 45 : 0,
            s: {
                client: { ingame: true, ifType: (id: number) => ({ colour: id === plagueId ? 0x00f800 : 0xf80000 }) },
                ...castSession(() => lawCount, id => {
                    castComps.push(id);
                    if (id === ardyComp) pos = { worldX: 2661, worldZ: 3301 };
                    else pos = { worldX: 2757, worldZ: 3478 };
                }),
            },
        };
        const landedArdy = await leaveKaramjaForAltar(q as any, { waterReserve: 30, reserveSegELaw: true });
        expect(landedArdy).toBe('ardougne');
        // With only 31 waters and waterReserve=30 (1 free water), falls back to Camelot instead of spending orb waters.
        pos = { worldX: 2853, worldZ: 2956 };
        waterCount = 31;
        const landedCam = await leaveKaramjaForAltar(q as any, { waterReserve: 30, reserveSegELaw: true });
        expect(landedCam).toBe('camelot');
        expect(castComps).toEqual([ardyComp, componentId('magic:camelot_teleport')]);
        // The keep of the quest and the reserve are the same 30 runes, so 32 pay for the teleport.
        pos = { worldX: 2853, worldZ: 2956 };
        waterCount = 32;
        const keeps = { ...q, keptForQuest: () => legendsOrbKeep(q.cnt, 56) };
        expect(await leaveKaramjaForAltar(keeps as any, { waterReserve: 30, reserveSegELaw: true })).toBe('ardougne');
    });

    test('deferred Obli Shilo buy fits segA loadout alongside notes+machete and segE altarTrip carries 2 waters in 27 slots', () => {
        const need = planObliShiloNeed({ [LEGENDS_ITEMS.coins]: 10_000, [LEGENDS_ITEMS.bar]: 2 });
        expect(hasObliShiloNeed(need)).toBe(true);
        const specs = obliShiloBuySpecs(need, {});
        expect(specs.map((s) => [s.id, s.wantTotal])).toEqual([
            [LEGENDS_ITEMS.papyrus, 5],
            [LEGENDS_ITEMS.charcoal, 5],
            [LEGENDS_ITEMS.hammer, 1],
            [LEGENDS_ITEMS.chisel, 1],
            [LEGENDS_ITEMS.rope, 1],
            [LEGENDS_ITEMS.vialWater, 1],
        ]);
        const segADeferred = shiloSwapLoadout('A', {
            [LEGENDS_ITEMS.coins]: 10_000,
            [LEGENDS_ITEMS.axe]: 1,
            [LEGENDS_ITEMS.law]: 10,
            [LEGENDS_ITEMS.air]: 50,
            [LEGENDS_ITEMS.water]: 40,
            [LEGENDS_ITEMS.shark]: 20,
        }, true);
        expect(segADeferred).toContainEqual({ id: LEGENDS_ITEMS.coins, amount: 700 });
        expect(segADeferred).toContainEqual({ id: LEGENDS_ITEMS.shark, amount: 4 });
        const segASlots = segADeferred.reduce((n, it) => n + ([995, 563, 556, 555].includes(it.id) ? 1 : it.amount), 0);
        // 9 withdrawn + 2 (notes + machete) + 14 max Obli items = 25 <= 28 slots (3 free).
        expect(segASlots + 2 + 14).toBeLessThanOrEqual(28);

        const segEAltar = shiloSwapLoadout('E', {
            [LEGENDS_ITEMS.comp]: 1,
            [LEGENDS_ITEMS.totem]: 1,
            [LEGENDS_ITEMS.bull]: 1,
            [LEGENDS_ITEMS.axe]: 1,
            [LEGENDS_ITEMS.machete]: 1,
            [LEGENDS_ITEMS.law]: 10,
            [LEGENDS_ITEMS.air]: 30,
            [LEGENDS_ITEMS.water]: 10,
            [LEGENDS_ITEMS.coins]: 1000,
            [LEGENDS_ITEMS.shark]: 25,
        }, true);
        expect(segEAltar).toContainEqual({ id: LEGENDS_ITEMS.water, amount: 2 });
        const segESlots = segEAltar.reduce((n, it) => n + ([995, 563, 556, 555].includes(it.id) ? 1 : it.amount), 0);
        expect(segESlots).toBe(27);
    });

    test('quest-legends defers Obli to MILESTONE shilo and visits palm before vine in segC', () => {
        const src = readFileSync(join(import.meta.dir, '../../../scripts/generated/quest-legends.ts'), 'utf8');
        expect(src).toContain('ensureObliSuppliesAtShilo(q as any)');
        expect(src.indexOf("await walk('palm'")).toBeLessThan(src.indexOf("await walk('vine'"));
    });
});

test('a guard behind the fence is passed over for one that the player can reach', () => {
    const inside = { id: 398, distance: 1, reachable: false }, outside = { id: 399, distance: 6, reachable: true };
    expect(legendsGuardToAsk([inside, outside])).toBe(outside);
    expect(legendsGuardToAsk([inside])).toBeUndefined();
    expect(legendsGuardToAsk([outside, { id: 398, distance: 2 }])?.id).toBe(398);
});

// Hosted route run 52677289004 seed 13: the Death wings took 84 Hitpoints, the bank held no fish, and the last fight began at 34 of 99.
describe('the way to the last fight', () => {
    test('a wing that hunts nobody and stands apart is left alone', () => {
        const self = 32769;
        const wing = (index: number, distance: number, targetIndex = -1, z = 9310) => ({ index, distance, targetIndex, z });
        expect(legendsGateWing([wing(15, 5), wing(16, 5)], self, 19)).toBeUndefined();
        expect(legendsGateWing([wing(15, 5), wing(19, 3, self)], self, -1)?.index).toBe(19);
        expect(legendsGateWing([wing(15, 1), wing(19, 1, self)], self, 19)?.index).toBe(19);
        expect(legendsGateWing([wing(20, 2, self, 9316)], self, -1)).toBeUndefined();
    });
    test('the last kit takes the pizzas, pies and cut cakes that a bank without fish holds', () => {
        const bank = { 749: 1, 995: 5000, 563: 48, 556: 28, 2293: 1, 2327: 1, 1893: 6, 2323: 3 };
        const kit = shiloSwapLoadout('E', bank, true);
        for (const [id, amount] of [[2293, 1], [2327, 1], [1893, 6], [2323, 3]] as const) expect(kit).toContainEqual({ id, amount });
        expect(shiloSwapLoadout('E', { ...bank, 385: 28 }, true).some(row => row.id === 1893)).toBe(false);
    });
    test('the last fight is left before the flee line, only without a meal and with a teleport', () => {
        expect(legendsLeavesFinal(44, 99, 0, true)).toBe(true);
        expect(legendsLeavesFinal(50, 99, 0, true)).toBe(false);
        expect(legendsLeavesFinal(44, 99, 1, true)).toBe(false);
        expect(legendsLeavesFinal(44, 99, 0, false)).toBe(false);
        expect(99 * LEGENDS_LEAVE_PART).toBeGreaterThan(99 * FLEE_HP + 10);
    });
});
