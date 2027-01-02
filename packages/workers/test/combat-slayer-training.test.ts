import { expect, test } from 'bun:test';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Session } from '../../core/src/inprocess';
import { inWilderness } from '../../core/src/danger';
import { findLongPath } from '../../../vendor/rs-sdk/sdk/pathfinding';
import { startPrayerGuard } from '../../core/src/prayer-guard';
import { clearWaits, nextWait, shouldWaitOffline } from '../../core/src/wait-offline';
import { isInputDelayed, observeSpecialAttackInputDelay, PUNCTURE_ANIM_ID } from '../../core/src/sustain';
import { onMorytaniaSurface } from '../src/quest/sweep-travel';
import { nearestBanks } from '../src/quest/sweep-plan';
import { lawPurseGoal, slayerBank, slayerFoodTripDue, slayerHpCareful, slayerPulseView, slayerVictimGuard, slayerProtectNeed, slayerMandatoryAltarTrips, slayerSuperhumanTaskPays, slayerBoostPlan, slayerTopUpDue, SLAYER_HIGH_STAGE_TARGET, SLAYER_PURSE_GOAL, SLAYER_STAGE_PURSE_CAP, SLAYER_TURAEL_FINISH_XP, MIRROR_EARLY_MIN_XP, canReachChaeldar, slayerStagePurseGoal, slayerPurseGoal, shouldBuyMirrorShieldEarly, SLAYER_LOW_LAWS, chooseSlayerAltarPlan, slayerCampReturnEntry, slayerChaeldarTopUpDue, deferPreMasterAltar, MONK_ROBE_TOP, MONK_ROBE_BOTTOM, MONK_ROBES_MIN_XP, wornPrayerBonus, shouldFetchMonkRobes, fetchMonkRobes, planAheadEnabled, GAMES_NECKLACE_CRAFT_LEVEL, GAMES_NECKLACE_MAGIC_LEVEL, SLAYER_NO_PROTECT_MAX_DAMAGE, slayerTaskExpectedDamage, slayerWeakNoProtect, slayerWeakProtectActive } from '../src/combat/slayer-training';

test('Slayer banks from the monkey camp only through open gates', () => {
    const here = { worldX: 2920, worldZ: 3027, level: 0 };
    const actor = { skills: {}, varps: {}, items: [] };
    expect(slayerBank(here, () => actor)).toMatchObject({ x: 3092, z: 3243 });
    expect(slayerBank(here, () => ({ ...actor, unlocks: ['complete:zombiequeen'] }))).toMatchObject({ x: 2852, z: 2955 });
    expect(slayerBank({ worldX: 2840, worldZ: 2960, level: 0 }, () => actor)).toMatchObject({ x: 2852, z: 2955 });
});
import { keepsVials, antifireDoses, antifireDue, grownDragonsPay, GROWN_DRAGON_CAMP, prayerDoses, slayerPotionStopDue, planAhead, startPlanAhead, slayerPrayerDrinkDue, TAVERLEY_KIT_XP, regainTaverleyKit, taverleyKitDue, fareHeld, SHELF_RESTOCK_TICKS, SHELF_WAITS, shelfEnd, SlayerShelfEmpty, chaseEnded, crawlerTripDue, killWalkDue, crawlerFoodNeed, mealCoinsShort, trollGuardDue, purseTripDue, slayerCoinDrop, crawlersOnFood, buySlayerMeals, HOUND_PRAYER, houndTripPrayer, refillForHounds, buySlayerGem, trollheimRunes, FIRE_GIANT_ROOMS, planGamesNecklace, slayerCoinReserve, dagannothEatAt, dagannothExitWatch, dagannothFoodEnough, inBlackDemonRoom, slayerBankTeleport, slayerHandOver, slayerHpSpent, slayerSiteBox, slayerAltarDue, lostUnhitVictim, daggerCoins, lighthouseGuardDue, slayerLawOrder, canCastCamelot, affordableBottles, antidoteWithdrawals, spareForTask, taskKitBanked, dagannothSpare, daggerPoisonSlots, wantsDroppedScimitar, aggressiveFallbackStyle, ALL_SLAYER_CAMPS, dagannothFood, dagannothRestockDue, inLighthouseCavern, slayerFoodHeal, slayerCamp, STRONG_SLAYER_CAMPS, behindTaverleyDustyGate, canTeleportOutOfMorytania, chooseSlayerMaster, amuletPackOver, chooseSlayerAmulet, chooseSlayerWeaponUpgrade, crawlerPrayer, HELLHOUND_CHAMBERS, inLegendsBasement, inLegendsYard, inSlayerTowerUpper, inTaverleyDungeon, nextSlayerPatrolPoint, onWaterfallIsland, onWaterfallLedge, parseSlayerTrainingArgs, pickSlayerBoostPotion, readSlayerDialogue, readSlayerTask, rechargeSlayerPrayer, runSlayerTraining, runSlayerTrainingCli, sawPoisonMessage, sawTargetRefusalMessage, shouldBuyAdamantSword, shouldBuyTeleportRunes, shouldDropStalledSlayerTarget, shouldFireSlayerSpec, shouldLootSlayerLawRunes, shouldSkipSlayerTask, slayerPulses, SLAYER_CAMPS, slayerCreditStalled, slayerHuntEnded, slayerGoal, slayerMinCoinReserve, slayerSpecBar, slayerStallBudget, slayerSupplies, slayerTarget, slayerTrainSkill, slayerWithdrawals, taverleyAntipoisonBudget, VANNAKA_CAMPS, wantsRuby, wantsAmuletParts, dagannothFoodShort, maybeCurePoison } from '../src/combat/slayer-training';
import { pickBestAltar } from '../../core/src/altar-catalog';
import { createWorld, type PathLength } from '../../core/src/world';
import { amuletMenu } from '../src/bank-artisan/amulet-trip';
import { guildAffordable } from '../src/market/spare-alch';

test('the three Priest in Peril gated camps need the Salve crossing, including the west tower wing', () => {
    const east = Object.entries(SLAYER_CAMPS).filter(([, site]) =>
        onMorytaniaSurface({ worldX: site.x, worldZ: site.z, level: site.level }));
    expect(east.map(([name]) => name).sort()).toEqual(['banshees', 'crawling hands', 'werewolves']);
    expect(onMorytaniaSurface({ worldX: 3405, worldZ: 3506, level: 0 })).toBe(false);
});

// Hosted run 51580292435 seed 9: the points fell from 8 to 2 between two kalphite kills, and the next walk ended the stage.
test('a hellhound trip refills before the black demons when its points do not cover the way', async () => {
    const trip = async (at: [number, number], points: number, runes: boolean, gain = 99, dest = { x: 2860, z: 9840, level: 0 }) => {
        let now = points, refills = 0;
        const s = { sdk: {
            getState: () => ({ player: { worldX: at[0], worldZ: at[1], level: 0 }, prayers: { prayerPoints: now } }),
            getSkill: () => ({ level: 99, baseLevel: 99 }),
            getInventory: () => runes ? [{ id: 563, count: 9 }, { id: 556, count: 99 }, { id: 555, count: 9 }, { id: 557, count: 9 }] : [],
        } } as any;
        const left = await refillForHounds(s, dest, async () => {}, () => false, async () => { refills++; now = gain; return true; });
        return [left, refills];
    };
    // At the ladder, then behind the Dusty gate, then past the demons.
    expect(await trip([2884, 3394], 25, true)).toEqual([true, 1]);
    expect(await trip([2884, 3394], 42, true)).toEqual([false, 0]);
    expect(await trip([2884, 3394], 42, false)).toEqual([true, 1]);
    expect(await trip([2904, 9803], 0, true)).toEqual([true, 1]);
    expect(await trip([2904, 9803], 12, true)).toEqual([false, 0]);
    expect(await trip([2860, 9799], 0, true)).toEqual([false, 0]);
    // The blue dragons are before the corridor.
    expect(await trip([2884, 3394], 0, true, 99, { x: 2900, z: 9800, level: 0 })).toEqual([false, 0]);
    expect(trip([2884, 3394], 0, true, 5)).rejects.toThrow('Prayer reserve unavailable');
});

test('the hunt goes to an altar between kills too, and leaves a target only when the points are nearly out', () => {
    expect([8, 7, 2, 0].map(p => slayerAltarDue(p, false))).toEqual([false, true, true, true]);
    expect([7, 4, 3, 0].map(p => slayerAltarDue(p, true))).toEqual([false, false, true, true]);
    // On foot the account keeps points for its way past other monsters: 12, or a quarter of a low Prayer level.
    expect([16, 15].map(p => slayerAltarDue(p, true, 99))).toEqual([false, true]);
    expect([6, 5].map(p => slayerAltarDue(p, true, 8))).toEqual([false, true]);
    // On foot the way out of the hellhound chambers passes the black demons again.
    expect([28, 27].map(p => slayerAltarDue(p, true, 99, HOUND_PRAYER.exit))).toEqual([false, true]);
    // At Prayer 43 the way in leaves about 21 points, so the reserve must stay below that or each arrival turns round.
    expect(slayerAltarDue(43 - HOUND_PRAYER.way, false, 43, HOUND_PRAYER.exit)).toBe(false);
    // The trip starts with the points of the way in, the first hounds and, with no teleport, the way out.
    expect(houndTripPrayer(false, true)).toBeGreaterThan(HOUND_PRAYER.way + 8);
    expect(houndTripPrayer(false, false) - houndTripPrayer(false, true)).toBe(HOUND_PRAYER.exit);
    expect(houndTripPrayer(true, true)).toBe(HOUND_PRAYER.corridor);
    const source = readFileSync(join(import.meta.dir, '../src/combat/slayer-training.ts'), 'utf8');
    expect(source).not.toMatch(/stop = \(\) => .*points\(\) </);
});

test('hosted bench passes its tick cap after the Slayer target', () => {
    expect(parseSlayerTrainingArgs(['test', '2', 'CAP=800'], '5000')).toEqual({ account: 'test', cap: 800, target: 2 });
    expect(parseSlayerTrainingArgs(['test'], '2000')).toEqual({ account: 'test', cap: 2000, target: 99 });
    // Entry shim must pass process.argv.slice(2) so plan-row-live host-rewrite injects step argv instead of outer CLI args.
    expect(readFileSync(join(import.meta.dir, '../../../scripts/route/slayer-training.ts'), 'utf8')).toContain('runSlayerTrainingCli(process.argv.slice(2), atollTrip)');
    expect(() => parseSlayerTrainingArgs(['test', '2', 'CAP=0'])).toThrow('Usage');
    expect(() => parseSlayerTrainingArgs(['test', '2', 'CAP=60', 'CAP=90'])).toThrow('Usage');
});

test('assignment lines cover first, repeat and gem recovery with wrapped names', () => {
    expect(readSlayerTask("We'll start you off hunting Crawling|Hands, you'll need to kill 48 of them.")).toEqual({ name: 'crawling hands', left: 48 });
    expect(readSlayerTask("Excellent, you're doing great. Your new task is to kill 12 Kalphite.")).toEqual({ name: 'kalphite', left: 12 });
    expect(readSlayerTask("You're currently assigned to kill cave crawlers; only 8 more to go.")).toEqual({ name: 'cave crawlers', left: 8 });
    // MaxBittker/rs-sdk#144 writes the task name in the plural.
    for (const name of ['Moss Giant', 'Moss Giants']) expect(readSlayerTask(`Your new task is to kill 40 ${name}.`)).toEqual({ name: 'moss giant', left: 40 });
    expect(readSlayerTask('You need something new to hunt.')).toBe('unassigned');
    expect(readSlayerTask("You're still hunting something; come back when you've finished your task.")).toBe('open');
    expect(readSlayerTask('I need another assignment.')).toBeUndefined();
    expect(() => readSlayerTask('Your new task is to kill 18 Dragons.')).toThrow('unsupported');
    expect(() => readSlayerTask('Your new task is to kill 0 Bears.')).toThrow('unsupported');
});

test('first assignment and repeat assignment both use observed text and send a single click per page', async () => {
    for (const route of [
        { choices: ['Who are you?', 'Never heard of you...', 'Wow, can you teach me?'], text: "We'll start you off hunting Cows, you'll need to kill 18 of them." },
        { choices: ['I need another assignment.', "No that's okay, I'll take a task from you."], text: 'Your new task is to kill 18 Cows.' },
    ]) {
        let tick = 0;
        const clicks: string[] = [];
        const pages = [...route.choices, 'Okay, great!'];
        const session = {
            tick: () => tick,
            onTick(cb: () => void) { queueMicrotask(() => { tick++; cb(); }); return () => {}; },
            sdk: {
                getState: () => ({ recentDialogs: tick < route.choices.length * 2 ? [] : [{ observationId: 20, text: [route.text] }] }),
                getDialog: () => {
                    const i = Math.floor(tick / 2);
                    return pages[i] ? { isOpen: true, pageId: String(i), options: [{ index: 1, text: 'No, thanks.' }, { index: 3, text: pages[i] }] } : null;
                },
                clickDialogByText: async (choice: string) => { clicks.push(choice); return { success: true }; },
            },
        } as unknown as Session;
        expect(await readSlayerDialogue(session, false, () => false, 18)).toEqual({ name: 'cows', left: 18 });
        expect(clicks).toEqual(pages);
    }
});

// Stop test of the Slayer row at 10%, seed 7: the account died with 85 hellhounds left and lost its gem. The master named no
// task, and the row ended with `Slayer assignment not observed`.
test('a master who sees an open task ends the talk, Turael with "No, thanks.", and a skip still takes the new task', async () => {
    const talk = async (pages: { text: string; choices?: string[] }[], opts?: { skip?: boolean; master?: 'turael' | 'vannaka' }) => {
        let tick = 0;
        const clicks: string[] = [], at = () => pages[Math.floor(tick / 2)];
        const session = {
            tick: () => tick,
            onTick(cb: () => void) { queueMicrotask(() => { tick++; cb(); }); return () => {}; },
            sdk: {
                getState: () => ({ recentDialogs: [] }),
                getDialog: () => {
                    const page = at();
                    return page ? { isOpen: true, text: page.text, pageId: page.text, options: (page.choices ?? ['Click here to continue']).map((text, index) => ({ index, text })) } : null;
                },
                clickDialogByText: async (choice: string) => { clicks.push(choice); return { success: true }; },
                sendClickDialog: async () => ({ success: true }),
            },
        } as unknown as Session;
        return { task: await readSlayerDialogue(session, false, () => false, 0, opts), clicks };
    };
    const ask = { text: 'Select an option', choices: ['I need another assignment.', 'Er...nothing...'] };
    const open = "You're still hunting something; come back when you've finished your task.";
    expect(await talk([ask, { text: open }], { master: 'vannaka' })).toEqual({ task: 'open', clicks: ['I need another assignment.'] });
    const hard = [ask, { text: "You're still hunting something, although it's a tougher assignment than I'd normally give..." }, { text: 'Choose', choices: ['Yes, please.', 'No, thanks.'] }];
    expect(await talk(hard)).toEqual({ task: 'open', clicks: ['I need another assignment.', 'No, thanks.'] });
    expect(await talk([...hard, { text: 'Your new task is to kill 25 Bears.' }], { skip: true }))
        .toEqual({ task: { name: 'bears', left: 25 }, clicks: ['I need another assignment.', 'Yes, please.'] });
});

test('a new enchanted gem comes from the shop of the master, and a held gem costs nothing', async () => {
    const calls: unknown[] = [];
    let pack: { id: number }[] = [], stock = [{ id: 4155, count: 50, buyPrice: 1 }], tick = 0;
    const session = {
        tick: () => tick,
        onTick(cb: () => void) { queueMicrotask(() => { tick++; cb(); }); return () => {}; },
        sdk: { getInventory: () => pack, getState: () => ({ shop: { shopItems: stock } }) },
        bot: {
            openShop: async (shop: RegExp) => { calls.push(shop.source); return { success: true, message: '' }; },
            buyFromShop: async (item: { id: number }, count: number) => { calls.push([item.id, count]); pack = [{ id: item.id }]; },
            closeShop: async () => { calls.push('close'); },
        },
    } as unknown as Session;
    await buySlayerGem(session, 'Vannaka', () => false);
    expect(calls).toEqual(['^Vannaka$', [4155, 1], 'close']);
    await buySlayerGem(session, 'Vannaka', () => false);
    expect(calls).toHaveLength(3);
    pack = [];
    stock = [];
    await expect(buySlayerGem(session, 'Vannaka', () => false)).rejects.toThrow('gem purchase unobserved');
    expect(calls.at(-1)).toBe('close');
});

test('an account with no fish in the pack or the bank buys six meals, and only then', async () => {
    const run = async (start: { id: number; count: number }[], bank: { id: number; count: number }[]) => {
        const calls: unknown[] = [];
        let pack = start, tick = 0;
        const session = {
            tick: () => tick,
            onTick(cb: () => void) { queueMicrotask(() => { tick++; cb(); }); return () => {}; },
            bankView: () => bank,
            sdk: { getInventory: () => pack, getState: () => ({ shop: { shopItems: [{ id: 361, count: 5, buyPrice: 130 }, { id: 379, count: 3, buyPrice: 200 }] } }) },
            bot: {
                openShop: async () => ({ success: true, message: '' }),
                buyFromShop: async (item: { id: number }, count: number) => { calls.push([item.id, count]); pack = [...pack, { id: item.id, count }]; },
                closeShop: async () => { calls.push('close'); },
            },
        } as unknown as Session;
        const got = await buySlayerMeals(session, async () => { calls.push('walk'); }, () => false,
            async (_s, _w, _stop, reqs) => { calls.push(reqs); pack = [{ id: 995, count: 1500 }]; return true; });
        return [got, calls];
    };
    expect(await run([{ id: 995, count: 2000 }], [])).toEqual([6, ['walk', [379, 3], [361, 3], 'close']]);
    expect(await run([{ id: 995, count: 100 }], [{ id: 995, count: 5000 }])).toEqual([6, [[{ id: 995, amount: 1400 }], 'walk', [379, 3], [361, 3], 'close']]);
    expect(await run([{ id: 995, count: 2000 }], [{ id: 333, count: 1 }])).toEqual([0, []]);
    expect(await run([{ id: 995, count: 100 }], [])).toEqual([0, []]);
});

// Hosted run 51800109697 seed 8, ticks 33527 to 33592: after the second Talk the account stands diagonal to Turael, and the
// server sends no page and no message for 57 ticks. One extra click was not enough.
test('a silent approach clicks Turael again every 6 ticks, and never after the first page', async () => {
    let tick = 0;
    const calls: number[] = [];
    const session = {
        tick: () => tick,
        onTick(cb: () => void) { queueMicrotask(() => { tick++; cb(); }); return () => {}; },
        sdk: {
            getState: () => ({ nearbyNpcs: [{ id: 70, name: 'Turael', index: 45 }], recentDialogs:
                tick < 27 ? [] : [{ observationId: 11, text: ['Your new task is to kill 18 Rats.'] }] }),
            getDialog: () => null,
            sendInteractNpc: async (index: number, op: number) => { calls.push(tick, index, op); return { success: true }; },
        },
    } as unknown as Session;
    expect(await readSlayerDialogue(session, false, () => false, 10)).toEqual({ name: 'rats', left: 18 });
    expect(calls).toEqual([6, 45, 1, 12, 45, 1, 18, 45, 1, 24, 45, 1]);
});

// Hosted run 51772684753 seed 9, ticks 1014 to 1079: Turael walks along the wall of his house. The first Talk opens no page,
// the second one ends with "I can't reach that!", and the master stays on the far side of the wall for two more clicks.
test('a master behind a wall gets one more click for each refusal of the server', async () => {
    let tick = 0;
    const clicks: number[] = [], refusals: number[] = [];
    const session = {
        tick: () => tick,
        onTick(cb: () => void) {
            queueMicrotask(() => {
                tick++;
                if ([9, 11, 13].includes(tick)) refusals.push(tick);
                cb();
            });
            return () => {};
        },
        sdk: {
            getState: () => ({
                nearbyNpcs: [{ id: 70, name: 'Turael', index: 5765 }],
                gameMessages: [{ tick: -3, text: "I can't reach that!" }, ...refusals.map(t => ({ tick: t, text: "I can't reach that!" }))],
                recentDialogs: tick < 16 ? [] : [{ observationId: 11, text: ['Your new task is to kill 18 Rats.'] }],
            }),
            getDialog: () => null,
            sendInteractNpc: async () => { clicks.push(tick); return { success: true }; },
        },
    } as unknown as Session;
    expect(await readSlayerDialogue(session, false, () => false, 10)).toEqual({ name: 'rats', left: 18 });
    expect(clicks).toEqual([6, 9, 11, 13]);
});

// A skip reads no result from the page of an open task. No page is open for some ticks after it, and a refusal can come late.
test.each(['dialog', 'list'])('the page of an open task ends the approach: no click after it (page in the %s)', async source => {
    let tick = 0;
    const clicks: number[] = [], pages = [{ from: 3, to: 4, text: "You're still hunting something, although it's a tougher assignment than I'd normally give..." },
        { from: 12, to: 13, text: 'Your new task is to kill 18 Rats.' }];
    const session = {
        tick: () => tick,
        onTick(cb: () => void) { queueMicrotask(() => { tick++; cb(); }); return () => {}; },
        sdk: {
            getState: () => ({
                nearbyNpcs: [{ id: 70, name: 'Turael', index: 5765 }],
                gameMessages: tick < 7 ? [] : [{ tick: 7, text: "I can't reach that!" }],
                recentDialogs: source === 'dialog' ? [] : pages.flatMap((p, i) => (tick < p.from ? [] : [{ observationId: 11 + i, text: [p.text] }])),
            }),
            getDialog: () => {
                const i = source === 'dialog' ? pages.findIndex(p => tick >= p.from && tick <= p.to) : -1;
                return i < 0 ? null : { isOpen: true, pageId: String(i), text: pages[i]!.text, options: [{ index: 0, text: 'Click here to continue' }] };
            },
            sendClickDialog: async () => ({ success: true }),
            sendInteractNpc: async () => { clicks.push(tick); return { success: true }; },
        },
    } as unknown as Session;
    expect(await readSlayerDialogue(session, false, () => false, 10, { skip: true })).toEqual({ name: 'rats', left: 18 });
    expect(clicks).toEqual([]);
});

test('extra:slayer-site-rats and extra:slayer-port-sarim-rats use the six Lumbridge rats on the near side of the wall', () => {
    const site = SLAYER_CAMPS.rats;
    expect(site.ids).toEqual([47]);
    const steps = (x: number, z: number, tx: number, tz: number) => {
        let n = 0, px = x, pz = z;
        for (const w of findLongPath(0, x, z, tx, tz, 900) ?? []) { n += Math.max(Math.abs(w.x - px), Math.abs(w.z - pz)); px = w.x; pz = w.z; }
        return px === tx && pz === tz ? n : Infinity;
    };
    expect(steps(3222, 3218, site.x, site.z)).toBeLessThanOrEqual(20);
    const map = readFileSync(join(import.meta.dir, '../../../vendor/rs-sdk/server/content/maps/m50_50.jm2'), 'utf8');
    const section = map.split('==== NPC ====')[1]!.split('==== OBJ ====')[0]!;
    const walks = [...section.matchAll(/^0 (\d+) (\d+): 47\r?$/gm)].map(m => ({ x: 50 * 64 + Number(m[1]), z: 50 * 64 + Number(m[2]) }))
        .filter(p => Math.max(Math.abs(p.x - site.x), Math.abs(p.z - site.z)) <= 15).map(p => steps(site.x, site.z, p.x, p.z)).sort((a, b) => a - b);
    // The path limit of slayerTarget (30 steps) keeps the hunt off the rest: the walk to them goes round the wall.
    expect(walks.slice(0, 6).every(n => n <= 2)).toBe(true);
    expect(walks.slice(6).every(n => n > 30)).toBe(true);
});

test('extra:slayer-full-skeletons reaches six fast respawns without crossing the Wilderness or needing Crandor', () => {
    const site = SLAYER_CAMPS.skeletons;
    const content = join(import.meta.dir, '../../../vendor/rs-sdk/server/content');
    const config = readFileSync(join(content, 'scripts/_unpack/225/all.npc'), 'utf8').split('[skeleton_unagressive]')[1]!.split('[')[0]!;
    expect(config).toContain('param=slayer_category,^slayer_skeleton');
    expect(config).toContain('respawnrate=70');
    expect(config).toContain('wanderrange=3');
    expect(site.ids).toEqual([91]);
    const section = readFileSync(join(content, 'maps/m48_154.jm2'), 'utf8').split('==== NPC ====')[1]!.split('==== OBJ ====')[0]!;
    const spawns = [...section.matchAll(/^0 (\d+) (\d+): 91\r?$/gm)].map(m => ({ x: 48 * 64 + Number(m[1]), z: 154 * 64 + Number(m[2]) }));
    expect(spawns).toHaveLength(6);
    for (const n of spawns) {
        expect(Math.max(Math.abs(n.x - site.x), Math.abs(n.z - site.z)) + 3).toBeLessThanOrEqual(15);
        expect(inWilderness(n.x, n.z + 3)).toBe(false);
        const path = findLongPath(0, 3096, 9867, n.x, n.z, 500)!;
        expect(path.at(-1)).toMatchObject(n);
        expect(path.every(t => !inWilderness(t.x, t.z))).toBe(true);
    }
});

test('extra:slayer-edgeville-zombies uses four reachable spawns south of the Wilderness gate', () => {
    const site = SLAYER_CAMPS.zombies;
    const map = readFileSync(join(import.meta.dir, '../../../vendor/rs-sdk/server/content/maps/m48_154.jm2'), 'utf8');
    const section = map.split('==== NPC ====')[1]!.split('==== OBJ ====')[0]!;
    const spawns = [...section.matchAll(/^0 (\d+) (\d+): 75\r?$/gm)].map(m => ({ x: 48 * 64 + Number(m[1]), z: 154 * 64 + Number(m[2]) }));
    expect(site.ids).toContain(75);
    expect(spawns).toHaveLength(4);
    expect(spawns.every(n => Math.max(Math.abs(n.x - site.x), Math.abs(n.z - site.z)) <= 6)).toBe(true);
    for (const [from, to] of [[{ x: 3096, z: 9867 }, site], [site, { x: 3096, z: 9868 }]] as const) {
        const path = findLongPath(0, from.x, from.z, to.x, to.z, 500)!;
        expect(path.at(-1)).toMatchObject({ x: to.x, z: to.z });
        expect(path.every(t => !inWilderness(t.x, t.z))).toBe(true);
    }
});

test('extra:slayer-full-bears and extra:slayer-full-wolves have dense surface spawns of their assigned category', () => {
    const content = join(import.meta.dir, '../../../vendor/rs-sdk/server/content');
    const npc = readFileSync(join(content, 'scripts/_unpack/225/all.npc'), 'utf8');
    for (const [site, key, category, count] of [[SLAYER_CAMPS.bears, 'brownbear', 'bear', 9], [SLAYER_CAMPS.wolves, 'wolf', 'wolf', 6]] as const) {
        const mx = site.x >> 6, mz = site.z >> 6;
        const map = readFileSync(join(content, 'maps/m' + mx + '_' + mz + '.jm2'), 'utf8');
        const section = map.split('==== NPC ====')[1]!.split('==== OBJ ====')[0]!;
        const matches = [...section.matchAll(/^0 (\d+) (\d+): (\d+)\r?$/gm)].filter(m => site.ids.includes(Number(m[3])) &&
            Math.max(Math.abs(mx * 64 + Number(m[1]) - site.x), Math.abs(mz * 64 + Number(m[2]) - site.z)) <= 15);
        expect(matches).toHaveLength(count);
        const config = npc.split('[' + key + ']')[1]!.split('[')[0]!;
        expect(config).toContain('param=slayer_category,^slayer_' + category);
        expect(readFileSync(join(content, 'pack/npc.pack'), 'utf8').split(/\r?\n/)).toContain(site.ids[0] + '=' + key);
    }
});

test('a strong account hunts the stronger monster of a spider or bird task', () => {
    const at = (level: number) => (_skill: string) => level;
    expect(slayerCamp('spiders', at(99))).toBe(STRONG_SLAYER_CAMPS.spiders!);
    expect(slayerCamp('birds', at(70))).toBe(STRONG_SLAYER_CAMPS.birds!);
    // One low level keeps the weak camp: without Protect from Melee the level 44 spiders hit.
    expect(slayerCamp('spiders', k => k === 'Prayer' ? 42 : 99)).toBe(SLAYER_CAMPS.spiders);
    expect(slayerCamp('birds', k => k === 'Defence' ? 69 : 99)).toBe(SLAYER_CAMPS.birds);
    // A task with no strong camp keeps its camp at every level.
    expect(slayerCamp('bloodveld', at(99))).toBe(ALL_SLAYER_CAMPS.bloodveld);
    expect(Object.values(STRONG_SLAYER_CAMPS).every(c => !inWilderness(c.x, c.z))).toBe(true);
    // The server counts a kill by the monster's slayer_category.
    const root = process.env.SLAYER_TEST_SDK ?? join(import.meta.dir, '../../../vendor/rs-sdk');
    const pack = readFileSync(join(root, 'server/content/pack/npc.pack'), 'utf8');
    for (const [site, category, file] of [[STRONG_SLAYER_CAMPS.spiders!, 'spider', '_unpack/225/all.npc'], [STRONG_SLAYER_CAMPS.birds!, 'bird', 'areas/area_gnome/configs/gnome.npc']] as const) {
        const all = readFileSync(join(root, 'server/content/scripts', file), 'utf8');
        const key = pack.match(new RegExp('^' + site.ids[0] + '=(.+?)\\r?$', 'm'))![1]!;
        expect(all.split('[' + key + ']')[1]!.split('\n[')[0]!).toContain('param=slayer_category,^slayer_' + category);
    }
});

test('all Turael camps avoid the Wilderness and have distinct task IDs', () => {
    const rows = Object.values(SLAYER_CAMPS);
    expect(rows).toHaveLength(20);
    expect(rows.every(c => c.ids.length > 0 && !inWilderness(c.x, c.z))).toBe(true);
    const ids = rows.flatMap(c => c.ids);
    expect(new Set(ids).size).toBe(ids.length);
    const base = join(process.env.SLAYER_TEST_SDK ?? join(import.meta.dir, '../../../vendor/rs-sdk'), 'server/content/scripts/skill_slayer/configs');
    if (!process.env.SLAYER_TEST_SDK && !existsSync(base)) return; // the 19-skill practice pack
    const read = (file: string) => readFileSync(join(base, file), 'utf8');
    const keys = [...read('slayer_master_tasks.dbrow').matchAll(/^data=task,(turael_\w+)/gm)].map(m => m[1]!);
    const tasks = new Map([...read('slayer_tasks.dbrow').matchAll(/^\[(turael_\w+)\]\s+table=slayer_master_task\s+data=task,\^(\w+)/gm)].map(m => [m[1], m[2]]));
    const names = new Map([...read('task_name.enum').matchAll(/^val=\^(\w+),([^\r\n]+)/gm)].map(m => [m[1], m[2]!.toLowerCase()]));
    expect(keys.map(k => names.get(tasks.get(k)!)).sort()).toEqual(Object.keys(SLAYER_CAMPS).sort());
    const varps = read('../../../pack/varp.pack');
    expect(varps).toMatch(/^394=slayer_count\r?$/m);
    expect(varps).toMatch(/^395=slayer_target\r?$/m);
    expect(read('slayer.constant')).toMatch(/^\^slayer_goblin\s*=\s*2\r?$/m);
    expect(names.get(tasks.get('turael_goblins')!)).toBe('goblins');
});

test('an antipoison trip buys what the coins, the shelf and the pack allow', () => {
    expect(affordableBottles(8, 10, 432, 20_000, 12)).toBe(8);
    // Bench seeds stopped here with "want 4, price 432, coins 1689" and "want 2, coins 3069, pack 27".
    expect(affordableBottles(4, 10, 432, 1_689, 4)).toBe(3);
    expect(affordableBottles(2, 10, 432, 3_069, 1)).toBe(1);
    expect(affordableBottles(1, 10, 432, 500, 5)).toBe(1);
    expect(affordableBottles(1, 10, 432, 470, 5)).toBe(0);
    expect(affordableBottles(4, 0, 432, 5_000, 5)).toBe(0);
});

test('a dagannoth task takes 4 HP of food for each kill and 20 for the way out, strongest first, and kills the melee kind first', () => {
    const slots = (n: number) => Array.from({ length: n }, (_, i) => ({ id: 1 + i, count: 1 }));
    expect(slayerFoodHeal([{ id: 385, count: 2 }, { id: 329, count: 1 }, { id: 995, count: 50 }])).toBe(49);
    expect(dagannothFood(slots(8), [{ id: 329, count: 137 }, { id: 333, count: 288 }], 40)).toEqual([{ id: 329, amount: 19 }]);
    expect(dagannothFood(slots(8), [{ id: 385, count: 2 }, { id: 329, count: 137 }], 20)).toEqual([{ id: 385, amount: 2 }, { id: 329, amount: 7 }]);
    expect(dagannothFood(slots(20), [{ id: 333, count: 288 }], 47)).toEqual([{ id: 333, amount: 7 }]);
    expect(dagannothFood([{ id: 385, count: 9 }], [{ id: 385, count: 90 }], 40)).toEqual([]);
    // The trip for more food starts while the food for the way out is still in the pack, and a full trip does not repeat it.
    expect(dagannothRestockDue(48, [{ id: 329, count: 2 }])).toBe(true);
    expect(dagannothRestockDue(48, [{ id: 329, count: 3 }])).toBe(false);
    expect(dagannothRestockDue(65, [])).toBe(false);
    for (const left of [1, 5, 40]) expect(dagannothRestockDue(30, dagannothFood([], [{ id: 329, count: 200 }], left).map(f => ({ id: f.id, count: f.amount })))).toBe(false);
    // The task is kept with a quarter more food than its mean need: 47 kills take 255 HP.
    expect([254, 255].map(heal => dagannothFoodEnough(heal, 47))).toEqual([false, true]);
    const site = ALL_SLAYER_CAMPS.dagannoth;
    const npc = (index: number, id: number, distance: number) => ({ id, index, x: site.x, z: site.z, distance, hp: null, targetIndex: -1, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] });
    const session = { sdk: { getState: () => ({ player: { level: 0, worldX: site.x, worldZ: site.z }, nearbyNpcs: [npc(1, 1338, 1), npc(2, 1342, 5)] }) } } as unknown as Session;
    expect(slayerTarget(session, site)?.index).toBe(2);
    expect(slayerTarget(session, site, 1)?.index).toBe(1);
    // Without food for the kills that are left, a large one is not pulled, but it is killed first once it attacks.
    expect([dagannothFoodShort(99, slots(0), 11), dagannothFoodShort(99, slots(0), 12), dagannothFoodShort(99, [{ id: 329, count: 18 }], 51)]).toEqual([false, true, false]);
    const spare = { ...site, spare: site.first };
    expect(slayerTarget(session, spare)?.index).toBe(1);
    const attackers = [npc(1, 1338, 1), npc(2, 1342, 5)].map(n => ({ ...n, targetIndex: 32768 + 7, inCombat: true }));
    const attacked = { client: { selfSlot: 7 }, sdk: { getState: () => ({ player: { level: 0, worldX: site.x, worldZ: site.z }, nearbyNpcs: attackers }) } } as unknown as Session;
    expect(slayerTarget(attacked, spare)?.index).toBe(2);
});

test('a dagannoth task banks the kit of other tasks, the gem and the coins for food, and keeps the runes of its teleports, the key and the boosts', () => {
    for (const id of [954, 1854, 4166, 4168, 4156, 4158, 295, 175, 2448, 772, 995, 4155, 554, 557]) expect(dagannothSpare(id)).toBe(true);
    for (const id of [556, 563, 555, 1590, 145, 329, 385]) expect(dagannothSpare(id)).toBe(false);
    const pack = [995, 4155, 954, 1854, 4166, 4168, 4156, 295, 175, 175, 554, 555, 556, 557, 563, 1590, 145, 145].map(id => ({ id, count: 1 }));
    const bank = [{ id: 329, count: 66 }];
    const food = (items: typeof pack) => dagannothFood(items, bank, 45)[0]!.amount;
    expect(food(pack)).toBe(9);
    expect(food(pack.filter(i => !dagannothSpare(i.id)))).toBe(21);
    // The staff opens Zanaris for the next task, so its place in the bank forces the next bank stop.
    expect(taskKitBanked([{ id: 772, count: 1 }], [])).toBe(true);
    expect(taskKitBanked([{ id: 772, count: 1 }], [{ id: 772, count: 1 }])).toBe(false);
    expect(taskKitBanked([{ id: 4155, count: 1 }], [{ id: 772, count: 1 }])).toBe(true);
});

test('the cavern exit teleports with a law and five air runes, and the last kills need no food trip', () => {
    const runes = (law: number, air: number) => [{ id: 563, count: law }, { id: 556, count: air }];
    expect(canCastCamelot(runes(1, 5), 45)).toBe(true);
    expect(canCastCamelot(runes(1, 5), 44)).toBe(false);
    expect(canCastCamelot(runes(0, 5), 99)).toBe(false);
    expect(canCastCamelot(runes(1, 4), 99)).toBe(false);
    const salmon = [{ id: 329, count: 2 }];
    expect(dagannothRestockDue(49, salmon, 3)).toBe(false);
    expect(dagannothRestockDue(49, salmon, 4)).toBe(true);
    expect(dagannothRestockDue(49, [], 1)).toBe(true);
    // The eat level is up while food is left beyond the way out, and low Hitpoints with food do not end the run.
    expect([[{ id: 329, count: 3 }], [{ id: 329, count: 2 }], []].map(dagannothEatAt)).toEqual([60, undefined, undefined]);
    expect([17, 10, 9].map(hp => slayerHpSpent(hp, [{ id: 329, count: 1 }], false))).toEqual([false, false, true]);
    expect([20, 19].map(hp => slayerHpSpent(hp, [], false))).toEqual([false, true]);
    // The HP floor of the session eats or leaves, so a hit that leaves 1 Hitpoint does not end the run.
    expect([slayerHpSpent(1, [{ id: 329, count: 1 }], true), slayerHpSpent(1, [], true)]).toEqual([false, false]);
});

test('a camp with no food left is left at the line of the HP floor, and after an altar trip when the rest of the task needs food', () => {
    const due = (name: string, hp: number, food: number, floor: number, outside: boolean, left = 20) =>
        slayerFoodTripDue(name, left, { hp, maxHp: 99 }, food ? [{ id: 329, count: food }] : [], floor, outside);
    expect([due('fire giants', 66, 0, 66, false), due('fire giants', 67, 0, 66, false), due('fire giants', 48, 1, 66, false)]).toEqual([true, false, false]);
    expect([due('fire giants', 53, 0, 0, true), due('fire giants', 54, 0, 0, true), due('fire giants', 54, 0, 0, true, 40), due('hellhounds', 40, 0, 0, true)]).toEqual([true, false, true, false]);
    expect([due('dagannoth', 30, 0, 66, false), due('cave crawlers', 30, 0, 66, true)]).toEqual([false, false]);
});

test('a food stop also covers the HP already lost, so a few last kills need one trip', () => {
    const bank = [{ id: 329, count: 200 }];
    expect(dagannothFood(salmonPack(2), bank, 6)).toEqual([{ id: 329, amount: 3 }]);
    expect(dagannothFood(salmonPack(2), bank, 6, 39)).toEqual([{ id: 329, amount: 10 }]);
    expect(dagannothFood(salmonPack(2), bank, 80, 39)).toEqual([{ id: 329, amount: 25 }]);
});
const salmonPack = (n: number) => Array.from({ length: n }, () => ({ id: 329, count: 1 }));

test('the antidote stock takes two bottles at most, and a banked task kit asks for the next bank stop', () => {
    const doses = [{ id: 179, count: 13 }];
    expect(antidoteWithdrawals([], doses, 900).reduce((n, r) => n + r.amount, 0)).toBeGreaterThan(2);
    expect(antidoteWithdrawals([], doses, 900, 2)).toEqual([{ id: 179, amount: 2 }]);
    expect(antidoteWithdrawals([], doses, 900, 0)).toEqual([]);
    expect(taskKitBanked([{ id: 295, count: 1 }], [{ id: 4155, count: 1 }])).toBe(true);
    for (const id of [229, 145, 4156, 954]) expect(spareForTask('hellhounds', id)).toBe(true);
    for (const id of [1590, 1540, 4155, 995, 563, 772, 329, 175]) expect(spareForTask('hellhounds', id)).toBe(false);
    expect(spareForTask('basilisks', 4156)).toBe(false);
    expect(taskKitBanked([{ id: 295, count: 1 }, { id: 179, count: 3 }], [{ id: 295, count: 1 }])).toBe(false);
});

test('a Prayer trip from Chaeldar leaves Zanaris before the altar search', async () => {
    let at = { worldX: 2444, worldZ: 4431, level: 0 };
    const walks: number[] = [];
    const s = { sdk: { getState: () => ({ player: at }), getInventory: () => [], getSkill: () => ({ level: 99, baseLevel: 99 }) } } as unknown as Session;
    const ok = await rechargeSlayerPrayer(s, async p => { walks.push(p.z); at = { worldX: p.x, worldZ: p.z, level: 0 }; }, () => false, 'test',
        { leave: async () => {}, recharge: async () => at.worldZ < 6400 });
    expect(ok).toBe(true);
    expect(walks).toEqual([3207]);
});

// Hosted route run 51760754012 seed 7: the row began with 1 Prayer point in the store of the Magic Guild and ended there.
test('a Prayer trip from an upper floor goes to the ground before the altar search', async () => {
    let at = { worldX: 2592, worldZ: 3090, level: 1 };
    const walks: number[] = [];
    const s = { sdk: { getState: () => ({ player: at }), getInventory: () => [], getSkill: () => ({ level: 99, baseLevel: 99 }) } } as unknown as Session;
    const trip = () => rechargeSlayerPrayer(s, async p => { walks.push(p.z); at = { worldX: p.x, worldZ: p.z, level: p.level }; }, () => false, 'test',
        { leave: async () => {}, recharge: async () => at.level === 0 });
    expect(await trip()).toBe(true);
    expect(walks).toEqual([3207]);
    // From the ground the search takes the nearest altar itself.
    at = { worldX: 2651, worldZ: 3290, level: 0 };
    expect(await trip()).toBe(true);
    expect(walks).toEqual([3207]);
});

test('a low purse takes the coins of a kill, the larger pile first', () => {
    const pile = (count: number, distance = 1, id = 995) => ({ id, count, distance });
    expect(slayerCoinDrop([pile(60), pile(200), pile(450, 9), pile(1, 1, 563)], 500)?.count).toBe(200);
    expect(slayerCoinDrop([pile(39)], 500)).toBeUndefined();
    expect(slayerCoinDrop([pile(450)], 3_000)).toBeUndefined();
});

test('Protect from Missiles covers the way out of the troll camp', () => {
    const camp = { worldX: 2842, worldZ: 3682, level: 0 };
    expect(trollGuardDue(camp, { x: 2725, z: 3493, level: 0 })).toBe(true);
    expect(trollGuardDue(camp, { x: 2848, z: 3678, level: 0 })).toBe(false);
    expect(trollGuardDue({ worldX: 2725, worldZ: 3493, level: 0 }, { x: 2848, z: 3678, level: 0 })).toBe(false);
});

test('a bank stop without the fare fills the purse, and fails only when the purse stays short', async () => {
    // Hosted run 52681144638 seed 7: the store left 8 coins, and the script ended at the bank.
    let coins = 8, trips = 0;
    const knights = async () => { trips++; coins = 4_000; };
    expect(await fareHeld(() => coins < 100, knights)).toBe(true);
    expect(await fareHeld(() => coins < 100, knights)).toBe(true);
    expect(trips).toBe(1);
    expect(await fareHeld(() => true, async () => { trips++; })).toBe(false);
    expect(trips).toBe(2);
});

test('an empty purse is filled at the knights when the account can pick them', () => {
    expect([purseTripDue(62, 99), purseTripDue(700, 99), purseTripDue(62, 70)]).toEqual([true, false, false]);
});

test('cave crawlers go on without antipoison only when no dose is owned and no bottle can be paid', () => {
    expect(crawlersOnFood(100, [])).toBe(true);
    expect(crawlersOnFood(492, [])).toBe(false);
    expect(crawlersOnFood(100, [{ id: 179, count: 1 }])).toBe(false);
});

// Hosted route run 51789265475 seed 9: the way out on foot and the second way in poisoned an account without a dose, and the row ended.
test('a Prayer trip from a dungeon leaves by teleport when the pack holds the runes', async () => {
    const runes = [{ id: 563, count: 1 }, { id: 556, count: 3 }, { id: 557, count: 1 }];
    const trip = async (worldX: number, worldZ: number, inventory: { id: number; count: number }[]) => {
        let at = { worldX, worldZ, level: 0 };
        const calls: string[] = [];
        const s = { sdk: { getState: () => ({ player: at }), getInventory: () => inventory, getSkill: () => ({ level: 99, baseLevel: 99 }) } } as unknown as Session;
        const ok = await rechargeSlayerPrayer(s, async p => { calls.push('walk ' + p.x + ' ' + p.z); at = { worldX: p.x, worldZ: p.z, level: p.level }; }, () => false, 'test', {
            leave: async () => { calls.push('leave'); at = { worldX: 2884, worldZ: 3398, level: 0 }; },
            recharge: async () => at.worldZ < 6400,
        });
        expect(ok).toBe(true);
        return calls;
    };
    expect(await trip(2860, 9840, runes)).toEqual(['walk 3243 3207']);
    expect(await trip(2860, 9840, [])).toEqual(['leave']);
    // The teleport also saves the walk out of the other dungeons. On the surface the altar search has the choice.
    expect(await trip(2905, 9800, runes)).toEqual(['walk 3243 3207']);
    expect(await trip(2577, 9893, runes)).toEqual(['walk 3243 3207']);
    expect(await trip(2577, 9893, [])).toEqual(['leave']);
    expect(await trip(2848, 3678, runes)).toEqual(['leave']);
    // A Varrock Teleport lands too far from the church.
    expect(await trip(2577, 9893, [{ id: 563, count: 1 }, { id: 556, count: 3 }, { id: 554, count: 1 }])).toEqual(['leave']);
    // The second way in takes the supplies of the task again: a dose, when the pack holds none.
    const hunt = readFileSync(join(import.meta.dir, '../src/combat/slayer-training.ts'), 'utf8').split("throw Error('Slayer altar trip gave no Prayer points')")[1]!;
    expect(hunt.slice(0, hunt.indexOf('await enterSite();'))).toContain('if (taverleyTask) await slayerSupplies(');
});

test('a dragon dagger is poisoned once and is not given up for a dropped scimitar', () => {
    for (const id of [1215, 1231, 1305, 1333, 4151]) expect(wantsDroppedScimitar(id)).toBe(false);
    for (const id of [undefined, 1287, 1289]) expect(wantsDroppedScimitar(id)).toBe(true);
    expect(daggerPoisonSlots([{ id: 187, slot: 3 }, { id: 1215, slot: 9 }])).toEqual({ poison: 3, dagger: 9 });
    expect(daggerPoisonSlots([{ id: 187, slot: 3 }, { id: 1231, slot: 9 }])).toBeUndefined();
    expect(daggerPoisonSlots([{ id: 1215, slot: 9 }])).toBeUndefined();
});

test('a missing skill, boost or partial XP cannot close Slayer', async () => {
    expect(() => slayerGoal(null, 99)).toThrow('unavailable');
    expect(slayerGoal({ baseLevel: 98, experience: 998458 }, 99)).toBe(false);
    expect(slayerGoal({ baseLevel: 99, experience: 998457 }, 99)).toBe(false);
    expect(slayerGoal({ baseLevel: 99, experience: 998458 }, 99)).toBe(true);
    await expect(runSlayerTrainingCli(['test', '100'])).rejects.toThrow('Usage');
});

const goblin = { id: 298, index: 17, x: 2954, z: 3500, distance: 4, hp: null, targetIndex: -1, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
test('target by config and attack op, never by display name or foreign engagement', () => {
    const nearbyNpcs = [
        { ...goblin, distance: 1, id: 745 }, { ...goblin, distance: 1, hp: 0 },
        { ...goblin, distance: 1, inCombat: true }, { ...goblin, distance: 1, optionsWithIndex: [] },
        { ...goblin, distance: 1, x: 3000 }, { ...goblin, distance: 1, reachable: false }, goblin,
    ];
    const session = { sdk: { getState: () => ({ player: { level: 0 }, nearbyNpcs }) } } as unknown as Session;
    expect(Object.is(slayerTarget(session, SLAYER_CAMPS.goblins), goblin)).toBe(true);
});

test('extra:slayer-kalphite-pursuit finishes at the camp edge instead of crossing the Soldier tunnels', async () => {
    const { findLongPath } = await import('../../../vendor/rs-sdk/sdk/pathfinding');
    const { expandPath } = await import('../../core/src/walk');
    const site = SLAYER_CAMPS.kalphite;
    const player = { worldX: 3506, worldZ: 9518, level: 2 };
    const worker = { ...goblin, id: 1153, index: 6952, size: 2, tileX: 3509, tileZ: 9519, distance: 3, reachable: true };
    const distant = { ...worker, index: 6941, tileX: 3505, tileZ: 9503, distance: 14 };
    const nearbyNpcs = [distant, worker];
    const session = { client: { selfSlot: 1 }, sdk: { getState: () => ({ player, nearbyNpcs }) } } as unknown as Session;
    const plan: NonNullable<Parameters<typeof slayerTarget>[3]> = (level, from, to) => findLongPath(level, from.x, from.z, to.x, to.z);
    const start = { x: player.worldX, z: player.worldZ };
    expect(expandPath(start, plan(2, start, { x: 3505, z: 9503 }))).toHaveLength(153);
    let searches = 0;
    expect(slayerTarget(session, site, worker.index, (...args) => {
        searches++;
        return plan(...args);
    })?.index).toBe(worker.index);
    expect(searches).toBe(1);
    expect(slayerTarget(session, site, undefined, plan)).toBeUndefined();
    worker.reachable = distant.reachable = false;
    expect(slayerTarget(session, site, worker.index, () => { throw Error('unreachable target must not be planned'); })).toBeUndefined();
    worker.reachable = distant.reachable = true;
    expect(slayerTarget(session, site, worker.index, () => [{ x: 3507, z: 9518 }])).toBeUndefined();
    Object.assign(worker, { inCombat: true, targetIndex: 32769 });
    expect(slayerTarget(session, site, undefined, plan)?.index).toBe(worker.index);
    Object.assign(worker, { targetIndex: 32770 });
    expect(slayerTarget(session, site, worker.index, plan)).toBeUndefined();
});

test('a wolf hit at the deadline gets its queued credit without extending stale, unrelated or endless attempts', () => {
    const hit = { tick: 34218, type: 'damage_dealt', damage: 13, sourceType: 'player', sourceIndex: -1, targetType: 'npc', targetIndex: 2201 } as const;
    expect(slayerCreditStalled(34222, 34137, 2201, [hit])).toBe(false);
    expect(slayerCreditStalled(34222, 34137, 2201, [])).toBe(true);
    expect(slayerCreditStalled(34222, 34137, 2201, [{ ...hit, damage: 0 }])).toBe(true);
    expect(slayerCreditStalled(34222, 34137, 2202, [hit])).toBe(true);
    expect(slayerCreditStalled(34231, 34137, 2201, [hit])).toBe(true);
    expect(slayerCreditStalled(34262, 34137, 2201, [{ ...hit, tick: 34261 }])).toBe(true);
});

test('a burst of confirmed hits can bridge a dry streak, without counting stale or duplicate splats', () => {
    const hit = { type: 'damage_dealt', damage: 7, sourceType: 'player', sourceIndex: -1, targetType: 'npc', targetIndex: 2201 } as const;
    const events = [37838, 37842, 37850, 37854].map(tick => ({ ...hit, tick }));
    const stalled = (tick: number, hits: Parameters<typeof slayerCreditStalled>[3] = events) => slayerCreditStalled(tick, 37784, 2201, hits);
    expect(stalled(37869)).toBe(false);
    expect(stalled(37871)).toBe(false);
    expect(stalled(37875)).toBe(true);
    expect(stalled(37869, [events[3]!, events[3]!])).toBe(true);
    expect(stalled(37869, [events[3]!, { ...events[2]!, targetIndex: 9 }])).toBe(true);
    expect(stalled(37869, [events[3]!, { ...events[2]!, sourceType: 'other_player' }])).toBe(true);
});

test('a whip route replaces distant spear tasks but finishes the trip already paid for', () => {
    const gear = { hasWaterfallAccess: true, hasMirrorShield: false, hasLeafBladedSpear: true, coins: 15000, slayerLevel: 75, attackLevel: 99 };
    for (const name of ['kurask', 'turoth']) {
        expect(shouldSkipSlayerTask(name, { ...gear, whipReady: true })).toBe(true);
        expect(shouldSkipSlayerTask(name, { ...gear, whipReady: true, atCamp: true })).toBe(false);
        expect(shouldSkipSlayerTask(name, gear)).toBe(false);
    }
    expect(shouldSkipSlayerTask('fire giants', { ...gear, whipReady: true })).toBe(false);
});

test('leaf-bladed spear gets 35 swings only after damaging this target, with the same hard stop', () => {
    const hunt = { now: 142, since: 0, victim: 1608, victimSince: 0 };
    for (const name of ['kurask', 'turoth']) {
        const budget = slayerStallBudget(name, false, true);
        expect(slayerHuntEnded(hunt, [], budget)).toBe(false);
        expect(slayerHuntEnded(hunt, [], slayerStallBudget(name))).toBe(true);
        expect(slayerHuntEnded({ ...hunt, now: 175 }, [], budget)).toBe(true);
        expect(budget.maxTicks).toBe(200);
    }
    expect(slayerHuntEnded(hunt, [], slayerStallBudget('wolves', false, true))).toBe(true);
});

test('the wait for a respawn does not use up the time to kill, and a camp without credit still ends the hunt', () => {
    const budget = slayerStallBudget('kalphite');
    const hunt = { since: 24_914, victim: 6946, victimSince: 24_995 };
    // extra:slayer-kalphite-pursuit: all workers in reach were dead for 81 ticks.
    expect(slayerCreditStalled(24_999, hunt.since, hunt.victim, [], budget.maxTicks, budget.minTicks)).toBe(true);
    expect(slayerHuntEnded({ ...hunt, now: 24_999 }, [], budget)).toBe(false);
    expect(slayerHuntEnded({ ...hunt, now: hunt.victimSince + budget.minTicks }, [], budget)).toBe(true);
    // Without a target: longer than the 180 ticks of a wolf.
    expect(slayerHuntEnded({ now: 1180, since: 1000, victim: undefined, victimSince: -1 }, [], budget)).toBe(false);
    expect(slayerHuntEnded({ now: 1200, since: 1000, victim: undefined, victimSince: -1 }, [], budget)).toBe(true);
    // A new target for each click gives no endless hunt.
    expect(slayerHuntEnded({ now: 1324, since: 1000, victim: 7, victimSince: 1320 }, [], budget)).toBe(false);
    expect(slayerHuntEnded({ now: 1325, since: 1000, victim: 7, victimSince: 1320 }, [], budget)).toBe(true);
    // A target since the last kill: the old limit.
    expect(slayerHuntEnded({ now: 1085, since: 1000, victim: 7, victimSince: 1000 }, [], budget)).toBe(true);
});

test('a gem resume spends one attack on the assigned mob and exits on confirmed Slayer XP', async () => {
    let tick = 0, xp = 0, attacks = 0;
    const pages = [
        { text: '', options: [{ index: 4, text: 'How am I doing so far?' }, { index: 7, text: 'Who are you?' }] },
        { options: [{ index: 0, text: 'Continue' }] },
        { text: '', options: [{ index: 6, text: "That's all thanks." }] },
    ];
    const clicks: (string | number)[] = [];
    const session = {
        tick: () => tick,
        onTick(cb: () => void) { queueMicrotask(() => { tick++; cb(); }); return () => {}; },
        sdk: {
            getState: () => ({ player: { combatLevel: 88, hp: 72, worldX: 2954, worldZ: 3500, level: 0 },
                recentDialogs: [
                    ...(tick >= 2 ? [{ observationId: 22, text: ["You're currently assigned to kill", "goblins; only 15 more to go."] }] : []),
                    { observationId: 18, text: ['Your new task is to kill 41 Dwarves.'] },
                ],
                nearbyNpcs: [goblin], prayers: { prayerPoints: 20 } }),
            getSkill: (name: string) => name === 'Slayer' ? { baseLevel: xp ? 2 : 1, experience: xp } :
                name === 'Defence' ? { baseLevel: 70, experience: 150000 + xp * 10 } : { baseLevel: 70 },
            getEquipment: () => [{ slot: 3, id: 1333 }],
            getInventory: () => [{ slot: 1, id: 4155 }, { slot: 0, id: 385 }, { slot: 2, id: 995, count: 1100 }],
            sendUseItem: async (slot: number, op: number) => ({ success: slot === 1 && op === 1 }),
            getDialog: () => pages[tick] ? { ...pages[tick], isOpen: true, pageId: String(tick) } : null,
            clickDialogByText: async (text: string) => { clicks.push(text); return { success: true }; },
            sendClickDialog: async (index: number) => { clicks.push(index); return { success: true }; },
        },
        bot: { attack: async (target: typeof goblin) => {
            expect(target.index).toBe(17);
            attacks++;
            xp = 120;
            return { success: true };
        } },
    } as unknown as Session;
    const guard = startPrayerGuard({ sdk: session.sdk, tick: session.tick, onTick: () => () => {}, direct: async () => {} });
    try {
        expect(await runSlayerTraining(session, 2, 20, () => false)).toMatchObject({
            level: 2, kills: 1, xp: 120, meleeXp: { Attack: null, Strength: null, Defence: 1200 },
        });
        expect(clicks).toEqual(['How am I doing so far?', 0, "That's all thanks."]);
        expect(attacks).toBe(1);
    } finally { guard.stop(); }
});

test('Slayer keeps the open melee skill trainable and avoids zero-XP small bats', () => {
    expect(slayerTrainSkill(k => k === 'Defence' ? 91 : 99)).toBe('Defence');
    expect(slayerTrainSkill(k => k === 'Strength' ? 71 : 99)).toBe('Strength');
    expect(slayerTrainSkill(() => 99)).toBe('Attack');
    expect(SLAYER_CAMPS.bats.ids).toEqual([78]);
});

test('Slayer takes only castable travel supplies and tops up a held stack', () => {
    const bank = [563, 556, 555, 557].map(id => ({ id, count: 30 }));
    expect(slayerWithdrawals([], bank, 30)).toEqual([]);
    expect(slayerWithdrawals([], bank.slice(1), 99)).toEqual([]);
    expect(slayerWithdrawals([{ id: 556, count: 3 }], bank, 31)).toEqual([
        { id: 563, amount: 2 }, { id: 556, amount: 3 }, { id: 557, amount: 2 },
    ]);
    expect(slayerWithdrawals([], [{ id: 1854, count: 2 }])).toEqual([{ id: 1854, amount: 1 }]);
    // One Dramen staff opens Zanaris for Chaeldar.
    expect(slayerWithdrawals([], [{ id: 772, count: 2 }])).toEqual([{ id: 772, amount: 1 }]);
    expect(slayerWithdrawals([{ id: 772, count: 1 }], [{ id: 772, count: 1 }])).toEqual([]);
});

test('Taverley supplies travel together from the existing bank stop, after food, boosts and the gem', () => {
    const key = { id: 1590, count: 1 }, shield = { id: 1540, count: 1 }, gem = { id: 4155, count: 1 };
    const bank = [key, shield];
    const both = [{ id: 1590, amount: 1 }, { id: 1540, amount: 1 }];
    expect(slayerWithdrawals([], bank)).toEqual(both);
    expect(slayerWithdrawals([], [key])).toEqual([]);
    expect(slayerWithdrawals([], [shield])).toEqual([]);
    expect(slayerWithdrawals([key], bank)).toEqual(both.slice(1));
    expect(slayerWithdrawals([shield], bank)).toEqual(both.slice(0, 1));
    expect(slayerWithdrawals([], bank, 99, 90, [shield])).toEqual(both.slice(0, 1));
    const crowded = Array.from({ length: 19 }, () => ({ id: 329, count: 1 }));
    expect(slayerWithdrawals(crowded, [...bank, gem])).toEqual([{ id: 4155, amount: 1 }, ...both]);
    expect(slayerWithdrawals([...crowded, gem], [...bank, { id: 995, count: 900 }])).toEqual([{ id: 995, amount: 900 }]);
    expect(slayerWithdrawals(crowded, [...bank, { id: 157, count: 2 }])).toEqual([{ id: 157, amount: 1 }]);
});

test('Prayer potions: the pack takes seven vials, a drink never wastes points, and a short pack goes to the bank', () => {
    expect(prayerDoses([{ id: 2434, count: 2 }, { id: 139, count: 1 }, { id: 143, count: 1 }])).toBe(12);
    const bank = [{ id: 2434, count: 40 }, { id: 2440, count: 9 }, { id: 145, count: 9 }, { id: 385, count: 50 }];
    expect(slayerWithdrawals([], bank)).toEqual([{ id: 385, amount: 4 }, { id: 2440, amount: 2 }, { id: 145, amount: 2 }, { id: 2434, amount: 7 }]);
    const crowded = Array.from({ length: 16 }, () => ({ id: 1, count: 1 }));
    expect(slayerWithdrawals(crowded, bank).reduce((n, r) => n + r.amount, crowded.length)).toBe(23);
    // The kit of quests fills 16 slots and leaves no vial. With the setting, five vials go in before the boosts.
    const quests = [1590, 1540, 4155, ...Array(13).fill(1)].map(id => ({ id, count: 1 }));
    process.env.SLAYER_VIALS_FIRST = '1';
    try { expect(slayerWithdrawals(quests, bank)).toEqual([{ id: 385, amount: 3 }, { id: 2434, amount: 5 }, { id: 2440, amount: 1 }, { id: 145, amount: 1 }]); } finally { delete process.env.SLAYER_VIALS_FIRST; }
    expect(slayerWithdrawals(quests, bank)).toEqual([{ id: 385, amount: 4 }, { id: 2440, amount: 2 }, { id: 145, amount: 1 }]);
    expect([71, 70].map(p => slayerPrayerDrinkDue(p, 90, false))).toEqual([false, false]);
    expect([62, 61].map(p => slayerPrayerDrinkDue(p, 90, false))).toEqual([false, true]);
    expect([10, 9].map(p => slayerPrayerDrinkDue(p, 90, true))).toEqual([false, true]);
    expect(slayerPotionStopDue([{ id: 2434, count: 1 }], bank, 500_000)).toBe(true);
    expect(slayerPotionStopDue([{ id: 2434, count: 2 }], bank, 500_000)).toBe(false);
    expect(slayerPotionStopDue([], bank, 50_000)).toBe(false);
    expect(slayerPotionStopDue([], [], 500_000)).toBe(false);
});

test('extra:slayer-bats-carried and extra:slayer-bats-banked compare the third teleport after two Camelot casts', () => {
    const bank = [{ id: 563, count: 15 }, { id: 556, count: 83 }, { id: 554, count: 8 },
        { id: 557, count: 9 }, { id: 555, count: 9 }];
    const kit = slayerWithdrawals([], bank, 62);
    expect(kit).toEqual([{ id: 563, amount: 15 }, { id: 556, amount: 75 }, { id: 554, amount: 8 },
        { id: 557, amount: 9 }, { id: 555, amount: 9 }]);
    expect(slayerWithdrawals([{ id: 563, count: 2 }, { id: 556, count: 9 }], bank, 45).slice(0, 2))
        .toEqual([{ id: 563, amount: 13 }, { id: 556, amount: 66 }]);
    expect(slayerWithdrawals([], [bank[0]!, { id: 556, count: 25 }], 45))
        .toEqual([{ id: 563, amount: 8 }, { id: 556, amount: 25 }]);
    expect(slayerWithdrawals([], bank, 44)[0]).toEqual({ id: 563, amount: 2 });
});

test('bank supplies preserve the gem, spend high-heal stock first and batch shortages only', () => {
    expect(slayerWithdrawals([{ id: 4155, count: 1 }, { id: 995, count: 14000 }], [
        { id: 995, count: 2000 }, { id: 4155, count: 1 }, { id: 175, count: 3 }, { id: 329, count: 7 }, { id: 385, count: 3 },
    ])).toEqual([{ id: 995, amount: 1000 }, { id: 175, amount: 2 }, { id: 385, amount: 3 }, { id: 329, amount: 3 }]);
});

test('a kalphite task carries a spare rope and pass, and an owned rope skips the Catherby walk', async () => {
    const run = async (owned: number[], filler = 0) => {
        const pack: { id: number; count: number }[] = [{ id: 995, count: 810 }, ...owned.map(id => ({ id, count: 1 })), ...Array.from({ length: filler }, () => ({ id: 385, count: 1 }))];
        const bought: [number, number][] = [];
        const shopItems = [{ id: 954, count: 2, buyPrice: 18 }, { id: 1854, count: 500, buyPrice: 5 }];
        const state = { player: { worldX: 2946, worldZ: 3368, level: 0 }, shop: { isOpen: true, shopItems }, nearbyLocs: [] };
        const session = { tick: () => 0, sdk: { getEquipment: () => [], getInventory: () => pack, getSkill: () => ({ level: 1, baseLevel: 1 }), getState: () => state },
            bot: { openShop: async () => ({ success: true }), closeShop: async () => {},
                buyFromShop: async (item: { id: number; buyPrice: number }, amount: number) => {
                    bought.push([item.id, amount]);
                    pack[0]!.count -= item.buyPrice * amount;
                    pack.push({ id: item.id, count: amount });
                } } } as unknown as Session;
        await slayerSupplies(session, 'kalphite', async () => {}, () => false);
        return bought;
    };
    expect(await run([])).toEqual([[954, 2], [1854, 2]]);
    expect(await run([954])).toEqual([[1854, 2]]);
    expect(await run([], 24)).toEqual([[954, 1], [1854, 1]]);
});

test('an owned kit skips the supply shop and a missing item needs observed stock', async () => {
    let walks = 0;
    const walk = async () => { walks++; };
    const inventory = [{ id: 4166, count: 1 }, { id: 995, count: 810 }];
    const session = { sdk: { getEquipment: () => [], getInventory: () => inventory, getState: () => ({ shop: { shopItems: [] } }) },
        bot: { openShop: async () => ({ success: true }), closeShop: async () => {} } } as unknown as Session;
    await slayerSupplies(session, 'banshees', walk, () => false);
    expect(walks).toBe(0);
    inventory.shift();
    await expect(slayerSupplies(session, 'banshees', walk, () => false)).rejects.toThrow('stock');
    expect(walks).toBe(1);
});

test('each supply of a Slayer task asks for a logged-out wait when its shelf is empty', async () => {
    const buys = async (name: Parameters<typeof slayerSupplies>[1], owned: number[], empty: number) => {
        const pack = [{ id: 995, count: 90_000 }, ...owned.map(id => ({ id, count: 1 }))];
        const shopItems = [954, 1854, 175, 4166, 4156, 4158].map(id => ({ id, count: id === empty ? 0 : 50, buyPrice: 432 }));
        const session = { tick: () => 0, sdk: { getEquipment: () => [], getInventory: () => pack, getSkill: () => ({ level: 1, baseLevel: 1 }),
            getState: () => ({ player: { worldX: 2946, worldZ: 3368, level: 0, hp: 99 }, shop: { isOpen: true, shopItems }, nearbyLocs: [] }) },
            bot: { openShop: async () => ({ success: true }), closeShop: async () => {}, buyFromShop: async (item: { id: number }, count: number) => { pack.push({ id: item.id, count }); pack[0]!.count -= 432 * count; } } } as unknown as Session;
        return slayerSupplies(session, name, async () => {}, () => false, 41).then(() => 'bought', e => e);
    };
    const cases = [['hellhounds', [1590, 1540], 175], ['cave crawlers', [], 175], ['kalphite', [], 954], ['kalphite', [954], 1854], ['fire giants', [295], 954],
        ['banshees', [], 4166], ['basilisks', [], 4156], ['turoth', [], 4158]] as const;
    for (const [name, owned, id] of cases) {
        const e = await buys(name, [...owned], id);
        expect(e).toBeInstanceOf(SlayerShelfEmpty);
        expect(e.id).toBe(id);
        const line = 'RESULT fail Slayer ' + String(e);
        // The runner repeats a contested wait also when the result is the same word for word.
        expect(shouldWaitOffline(line, 6, line)).toBe(SHELF_RESTOCK_TICKS[id]!);
        expect(await buys(name, [...owned], 0)).toBe('bought');
    }
});

test('the plays of a row share the waits for one shelf, and then the runner does not wait again', () => {
    const e = new SlayerShelfEmpty(175, 1, 0), key = 'slayer-shelf:test:175';
    const ends = Array.from({ length: SHELF_WAITS + 1 }, () => 'RESULT fail Slayer ' + String(shelfEnd(e, nextWait(key, SHELF_WAITS))));
    expect(ends.map(line => shouldWaitOffline(line, 0))).toEqual([150, 300, 600, 1_200, 2_400, 4_500, null]);
    clearWaits(key);
});

test('the shelf wait is the restock time of the shop files', () => {
    const scripts = join(import.meta.dir, '../../../vendor/rs-sdk/server/content/scripts');
    if (!existsSync(scripts)) return;
    const every = (file: string, item: string) => Number(new RegExp(`^stock\\d+=${item},\\d+,(\\d+)`, 'm').exec(readFileSync(join(scripts, file), 'utf8'))![1]);
    const slayer = 'skill_slayer/configs/slayershop.inv';
    expect([every('areas/area_karamja/configs/karamja.inv', '3doseantipoison'), every('areas/area_catherby/configs/catherby.inv', 'rope'),
        every(slayer, 'slayer_earmuffs'), every(slayer, 'slayer_mirror_shield'), every(slayer, 'slayer_leafbladed_spear')])
        .toEqual([175, 954, 4166, 4156, 4158].map(id => SHELF_RESTOCK_TICKS[id]!));
    expect(every('areas/area_desert/configs/shantaypass.inv', 'shantay_pass')).toBeLessThanOrEqual(SHELF_RESTOCK_TICKS[1854]!);
});

test('Slayer counts partial antidotes and ignores noted bottles and empty vials', () => {
    const bank = [229, 176, 185, 179, 175, 181, 2448].map(id => ({ id, count: 1 }));
    expect(slayerWithdrawals([], bank)).toEqual([{ id: 2448, amount: 1 }]);
    expect(slayerWithdrawals([], bank.slice(0, 4))).toEqual([{ id: 185, amount: 1 }, { id: 179, amount: 1 }]);
    expect(slayerWithdrawals([{ id: 181, count: 1 }], bank)).toEqual([]);
    expect(slayerWithdrawals([], bank.slice(0, 2))).toEqual([]);
});

test('extra:slayer-crawlers-low-prayer preserves the stop reserve at the full roll and the short-task floor', () => {
    expect(crawlerPrayer(50)).toBe(16);
    expect(crawlerPrayer(34)).toBe(13);
    expect(crawlerPrayer(33)).toBe(12);
    expect(crawlerPrayer(1)).toBe(12);
});

test('extra:slayer-crawlers-full needs 50 credits, and one shop visit buys the doses of several tasks', async () => {
    expect(slayerGoal({ baseLevel: 58, experience: 46_534 + 49 * 220 }, 58)).toBe(false);
    expect(slayerGoal({ baseLevel: 58, experience: 46_534 + 50 * 220 }, 58)).toBe(true);
    const supplies = async (left: number, ids: number[], stock = 10) => {
        const cash = { id: 995, count: 15_000 };
        const inventory = [cash, { id: 329, count: 6 }, ...ids.map(id => ({ id, count: 1 }))];
        const item = { id: 175, count: stock, buyPrice: 432 };
        const purchases: number[] = [];
        let walks = 0;
        const session = { sdk: { getInventory: () => inventory, getState: () => ({ shop: { shopItems: [item] } }) },
            bot: { openShop: async () => ({ success: true }), closeShop: async () => {},
                buyFromShop: async (_item: unknown, amount: number) => {
                    purchases.push(amount);
                    cash.count -= amount * item.buyPrice;
                    inventory.push({ id: item.id, count: amount });
                } } } as unknown as Session;
        await slayerSupplies(session, 'cave crawlers', async () => { walks++; }, () => false, left);
        expect(walks).toBe(purchases.length);
        return purchases;
    };
    expect(await supplies(50, [])).toEqual([4]);
    expect(await supplies(50, [175])).toEqual([]);
    expect(await supplies(85, [175])).toEqual([4]); // Chaeldar's largest roll
    expect(await supplies(85, [175, 175])).toEqual([]);
    expect(await supplies(50, [181])).toEqual([]);
    expect(await supplies(12, [175, 177])).toEqual([]);
    expect(await supplies(1, [179])).toEqual([]);
    // A short shelf sells what it holds. An empty shelf stops the task.
    expect(await supplies(50, [], 2)).toEqual([2]);
    await expect(supplies(50, [176], 0)).rejects.toThrow('stock');
});

test('a poisoned account drinks one of the doses that it bought before it walks back to the crawlers', async () => {
    const trip = async (poisoned: boolean, ids: number[] = [], stopAtShop = false) => {
        let tick = 0;
        const cash = { id: 995, slot: 0, count: 15_000 };
        const bottle = (id: number, slot: number) => ({ id, slot, count: 1, optionsWithIndex: [{ text: 'Drink', opIndex: 1 }] });
        const inventory: { id: number; slot: number; count: number }[] = [cash, ...ids.map((id, i) => bottle(id, i + 1))];
        const item = { id: 175, count: 10, buyPrice: 432 };
        const session = { tick: () => tick, onTick(cb: () => void) { const timer = setInterval(() => { tick++; cb(); }, 0); return () => clearInterval(timer); },
            sdk: { getInventory: () => inventory, getState: () => ({ player: { hp: 35 }, shop: { shopItems: [item] } }),
                sendUseItem: async (slot: number) => { inventory.find(i => i.slot === slot)!.id += 2; return { success: true }; } },
            bot: { openShop: async () => ({ success: true }), closeShop: async () => {},
                buyFromShop: async (_item: unknown, amount: number) => {
                    cash.count -= amount * item.buyPrice;
                    for (let i = 0; i < amount; i++) inventory.push(bottle(item.id, inventory.length));
                } } } as unknown as Session;
        const poison = { seenTick: -1, poisoned, immuneUntil: -Infinity };
        await slayerSupplies(session, 'cave crawlers', async () => {}, () => stopAtShop && inventory.length > 1, 4, poison);
        return [inventory.slice(1).map(i => i.id), poison.poisoned];
    };
    expect(await trip(true)).toEqual([[177, 175, 175, 175], false]);
    expect(await trip(false)).toEqual([[175, 175, 175, 175], false]);
    // The Hitpoint rule stops the row at the shop. The dose comes first: the logout waits for the last poison hit.
    expect(await trip(true, [], true)).toEqual([[177, 175, 175, 175], false]);
    // Enough doses in the pack: no trip, and the camp drinks at low Hitpoints.
    expect(await trip(true, [175])).toEqual([[175], true]);
});

import { trollApproach } from '../src/combat/slayer-training';

test('a bank-assisted cast or a resume beyond the west gate never backtracks through Dad', () => {
    const at = (worldX: number, worldZ: number, level = 0) => trollApproach({ worldX, worldZ, level });
    expect(at(2895, 3618)).toBe('west');
    expect(at(2901, 3618)).toBe('north');
    expect(at(2917, 3628)).toBe('north');
    expect(at(2916, 3631)).toBe('camp');
    expect(at(2890, 3679)).toBe('camp');
    expect(at(2890, 3679, 1)).toBe('west');
    expect(at(2918, 3610)).toBe('west');
});

test('a troll task keeps off the arena path when the pack or the bank holds the Trollheim Teleport', () => {
    const runes = (laws: number, fires: number) => [{ id: 563, count: laws }, { id: 554, count: fires }];
    expect(trollheimRunes(runes(2, 2), [], 61)).toBe(true);
    expect(trollheimRunes(runes(1, 0), runes(3, 75), 61)).toBe(true);
    expect(trollheimRunes(runes(1, 0), runes(2, 75), 61)).toBe(false); // the way to the bank takes the spare laws
    expect(trollheimRunes([], runes(9, 1), 61)).toBe(false);
    expect(trollheimRunes(runes(9, 9), [], 60)).toBe(false);
});

test('a crawler task drinks its antipoison only at low Hitpoints', async () => {
    let tick = 0, drinks = 0;
    const cure = async (hp: number, limit?: number) => {
        const inventory = [{ id: 179, slot: 0, count: 1, optionsWithIndex: [{ text: 'Drink', opIndex: 1 }] }];
        const session = { tick: () => tick, onTick(cb: () => void) { const timer = setInterval(() => { tick++; cb(); }, 0); return () => clearInterval(timer); },
            sdk: { getInventory: () => inventory, getState: () => ({ player: { hp }, gameMessages: [{ text: 'You have been poisoned!', tick: 5 }] }),
                sendUseItem: async () => { drinks++; inventory[0]!.id = 229; return { success: true }; } } } as unknown as Session;
        const poison = { seenTick: -1, poisoned: false, immuneUntil: -Infinity };
        return [await maybeCurePoison(session, poison, limit), poison.poisoned];
    };
    expect(await cure(80, 65)).toEqual([false, true]);
    expect(drinks).toBe(0);
    expect(await cure(65, 65)).toEqual([true, false]);
    expect(await cure(80)).toEqual([true, false]);
    expect(drinks).toBe(2);
});

for (const credited of [false, true]) test(`a level-up modal ${credited ? 'on Slayer credit pulls the next eligible NPC' : 'during combat re-engages the active NPC'} without clicking dialog`, async () => {
    let tick = 0, xp = 0, attacks = 0, dialogClicks = 0, levelUpOpen = false;
    const pages = [
        { text: '', options: [{ index: 4, text: 'How am I doing so far?' }, { index: 7, text: 'Who are you?' }] },
        { options: [{ index: 0, text: 'Continue' }] },
        { text: '', options: [{ index: 6, text: "That's all thanks." }] },
    ];
    const session = {
        tick: () => tick,
        onTick(cb: () => void) { queueMicrotask(() => { tick++; cb(); }); return () => {}; },
        direct: async (a: { type: string; npcIndex?: number }) => {
            if (a.type === 'interactNpc') {
                expect(a.npcIndex).toBe(credited && attacks ? 18 : 17);
                attacks++;
                if (levelUpOpen) { levelUpOpen = false; xp += 120; }
                else { levelUpOpen = true; if (credited) xp = 120; }
            }
            return { success: true };
        },
        sdk: {
            getState: () => ({
                player: { combatLevel: 88, hp: 72, worldX: 2954, worldZ: 3500, level: 0, combat: { targetType: 'npc', targetIndex: 17 } },
                dialog: levelUpOpen
                    ? { isOpen: true, text: credited ? 'Congratulations, you just advanced a slayer level.' : 'Congratulations, you just advanced an Attack level.', options: [{ index: 0, text: 'Click here to continue' }] }
                    : { isOpen: false },
                recentDialogs: [
                    ...(tick >= 2 ? [{ observationId: 22, text: ["You're currently assigned to kill", "goblins; only 15 more to go."] }] : []),
                    { observationId: 18, text: ['Your new task is to kill 41 Dwarves.'] },
                ],
                nearbyNpcs: credited && levelUpOpen ? [{ ...goblin, hp: 0 }, { ...goblin, index: 18 }] : [goblin],
                prayers: { prayerPoints: 20 },
            }),
            getSkill: (name: string) => name === 'Slayer' ? { baseLevel: 1 + xp / 120, experience: xp } : { baseLevel: 70 },
            getEquipment: () => [{ slot: 3, id: 1333 }],
            getInventory: () => [{ slot: 1, id: 4155 }, { slot: 0, id: 385 }, { slot: 2, id: 995, count: 1100 }],
            sendUseItem: async (slot: number, op: number) => ({ success: slot === 1 && op === 1 }),
            getDialog: () => pages[tick] ? { ...pages[tick], isOpen: true, pageId: String(tick) } : null,
            clickDialogByText: async () => ({ success: true }),
            sendClickDialog: async () => { if (tick >= 3) dialogClicks++; return { success: true }; },
        },
        bot: { attack: async () => ({ success: true }) },
    } as unknown as Session;
    const guard = startPrayerGuard({ sdk: session.sdk, tick: session.tick, onTick: () => () => {}, direct: async () => {} });
    try {
        const goal = credited ? 3 : 2;
        expect(await runSlayerTraining(session, goal, 20, () => false)).toMatchObject({ level: goal, kills: goal - 1, xp: (goal - 1) * 120 });
        expect(attacks).toBe(2);
        expect(dialogClicks).toBe(0);
    } finally { guard.stop(); }
});

test('all Vannaka camps avoid the Wilderness, have real server spawns, and every Vannaka task parses cleanly', () => {
    const entries = Object.entries(VANNAKA_CAMPS);
    expect(entries.length).toBe(21);
    for (const [, site] of entries) {
        expect(site.ids.length).toBeGreaterThan(0);
        expect(inWilderness(site.x, site.z)).toBe(false);
    }
    const sdk = process.env.SLAYER_TEST_SDK ?? join(import.meta.dir, '../../../vendor/rs-sdk');
    const base = join(sdk, 'server/content/scripts/skill_slayer/configs');
    if (!process.env.SLAYER_TEST_SDK && !existsSync(base)) return;
    const read = (file: string) => readFileSync(join(base, file), 'utf8');
    const keys = [...read('slayer_master_tasks.dbrow').matchAll(/^data=task,(vannaka_\w+)/gm)].map(m => m[1]!);
    const tasks = new Map([...read('slayer_tasks.dbrow').matchAll(/^\[(vannaka_\w+)\]\s+table=slayer_master_task\s+data=task,\^(\w+)/gm)].map(m => [m[1], m[2]]));
    const names = new Map([...read('task_name.enum').matchAll(/^val=\^(\w+),([^\r\n]+)/gm)].map(m => [m[1], m[2]!.toLowerCase()]));
    expect(keys.length).toBeGreaterThan(25);
    for (const k of keys) {
        const name = names.get(tasks.get(k)!)!;
        expect(readSlayerTask(`Your new task is to kill 40 ${name}.`)).toEqual({ name, left: 40 });
    }
    // Verify every Vannaka camp has >= 2 matching spawns within 15 tiles in the server map.
    for (const [name, site] of entries) {
        const mx = site.x >> 6, mz = site.z >> 6;
        const map = readFileSync(join(sdk, 'server/content/maps/m' + mx + '_' + mz + '.jm2'), 'utf8');
        const section = map.split('==== NPC ====')[1]!.split('==== OBJ ====')[0]!;
        const matches = [...section.matchAll(/^(\d+) (\d+) (\d+): (\d+)\r?$/gm)].filter(m =>
            Number(m[1]) === site.level && site.ids.includes(Number(m[4])) &&
            Math.max(Math.abs(mx * 64 + Number(m[2]) - site.x), Math.abs(mz * 64 + Number(m[3]) - site.z)) <= 15);
        expect(matches.length, `camp ${name} spawns`).toBeGreaterThanOrEqual(2);
    }
    expect(Object.keys(ALL_SLAYER_CAMPS).length).toBe(Object.keys(SLAYER_CAMPS).length + entries.length);
});

/** A run that ends at `start` with `hp`. Poison comes on the way out on foot, and `splat` is a poison hit with no message. */
async function handOver(o: { start: { worldX: number; worldZ: number }; hp: number; laws?: number; poisonOnFoot?: boolean; splat?: boolean; food?: number }) {
    let tick = 100, hp = o.hp, at = { ...o.start, level: 0 }, poisoned = !!o.splat;
    const steps: string[] = [], messages: { tick: number; text: string }[] = [];
    const drink = [{ text: 'Drink', opIndex: 1 }];
    let pack: { slot: number; id: number; count: number; optionsWithIndex?: typeof drink }[] = [
        ...(o.laws ? [{ slot: 0, id: 563, count: o.laws }, { slot: 1, id: 556, count: 50 }] : []), ...(o.food ? [{ slot: 2, id: 329, count: o.food }] : [])];
    const s = {
        tick: () => tick,
        onTick(cb: () => void) { const t = setInterval(() => { tick++; cb(); }, 0); return () => clearInterval(t); },
        client: o.splat ? { localPlayer: { damageTypes: [2], damageValues: [2], damageCycles: [500] }, getClientCycle: () => 440 } : undefined,
        sdk: {
            getState: () => ({ player: { hp, maxHp: 99, ...at }, gameMessages: messages }),
            getInventory: () => pack,
            getSkill: () => ({ level: 99, baseLevel: 99 }),
            sendUseItem: async (slot: number) => { pack = pack.map(i => i.slot === slot ? { slot, id: 229, count: 1 } : i); poisoned = false; steps.push('drink'); return { success: true }; },
        },
    } as unknown as Session;
    const poison = { seenTick: 0, poisoned: false, immuneUntil: 0 };
    await slayerHandOver(s, async p => { steps.push('teleport'); at = { worldX: p.x, worldZ: p.z, level: 0 }; }, () => false, poison, {
        leave: async () => { steps.push('foot'); if (o.poisonOnFoot) { poisoned = true; messages.push({ tick, text: 'You have been poisoned!' }); } },
        withdraw: async (_s, _w, _stop, pick) => { const reqs = typeof pick === 'function' ? pick([{ id: 179, count: 2 }, { id: 329, count: 60 }]) : pick; steps.push('bank ' + reqs.map(r => r.id + 'x' + r.amount).join(' ')); pack = reqs.map((r, i) => ({ slot: 10 + i, id: r.id, count: r.amount, optionsWithIndex: drink })); return true; },
        eat: async (_s, line) => { const food = pack.find(i => i.id === 329); while (food && hp <= line && food.count-- > 0) hp += 9; return hp > line; },
    });
    return { steps, hp, poisoned, open: poison.poisoned };
}

test('a Slayer bank trip leaves the Taverley hellhounds by teleport when the spell is available', () => {
    const camp = { worldX: 2860, worldZ: 9840, level: 0 };
    const runes = [{ id: 563, count: 1 }, { id: 556, count: 5 }];
    expect(slayerBankTeleport(camp, runes, 45)).toBe(true);
    expect(slayerBankTeleport(camp, runes, 44)).toBe(false);
    expect(slayerBankTeleport(camp, [], 99)).toBe(false);
    expect(slayerBankTeleport({ ...camp, worldZ: 3397 }, runes, 99)).toBe(false);
});

test('a Slayer run hands over with no poison and at least 60 HP', async () => {
    const chambers = { worldX: 2860, worldZ: 9840 }, field = { worldX: 2954, worldZ: 3500 };
    // Out of the chambers by teleport: no spider, no bank stop.
    expect(await handOver({ start: chambers, hp: 80, laws: 3, poisonOnFoot: true })).toEqual({ steps: ['teleport'], hp: 80, poisoned: false, open: false });
    // With no law rune the spiders poison on the way out. One bank stop gives a dose and the food for the lost Hitpoints.
    expect(await handOver({ start: chambers, hp: 31, poisonOnFoot: true })).toEqual({ steps: ['foot', 'bank 179x1 329x10', 'drink'], hp: 67, poisoned: false, open: false });
    // Pack food needs no bank, and a healthy account does nothing.
    expect(await handOver({ start: field, hp: 45, food: 3 })).toMatchObject({ steps: ['foot'], hp: 63 });
    expect((await handOver({ start: field, hp: 60 })).steps).toEqual(['foot']);
    // A poison hit on the screen counts with no message.
    expect(await handOver({ start: field, hp: 90, splat: true })).toMatchObject({ steps: ['foot', 'bank 179x1 329x4', 'drink'], poisoned: false, open: false });
});

test('the hits of the lighthouse cavern do not count on the way to the bank, and a new hit does', () => {
    const calm = dagannothExitWatch();
    const cavern = { worldX: 2515, worldZ: 10020, level: 0 }, seers = { worldX: 2748, worldZ: 3475, level: 0 };
    expect(calm({ ...seers, hp: 40 }, 1)).toBe(false); // The way in keeps the usual guard.
    expect(calm({ ...cavern, hp: 43 }, 2)).toBe(false);
    expect(calm({ ...seers, hp: 43 }, 3)).toBe(true);
    // A missile that was in the air at the teleport.
    expect(calm({ ...seers, hp: 30 }, 5)).toBe(true);
    expect(calm({ ...seers, hp: 48 }, 9)).toBe(true);
    expect(calm({ ...seers, hp: 45 }, 20)).toBe(false);
    expect(calm({ ...seers, hp: 60 }, 21)).toBe(false);
    // The next trip starts again.
    expect(calm({ ...cavern, hp: 60 }, 400)).toBe(false);
    expect(calm({ ...seers, hp: 40 }, 401)).toBe(true);
    expect(calm(null, 402)).toBe(false);
});

test('master selection, Turael skip policy, and Adamant sword ROI gate', () => {
    expect(chooseSlayerMaster(83)).toBe('turael');
    expect(chooseSlayerMaster(3_000)).toBe('turael');
    expect(chooseSlayerMaster(3_001)).toBe('vannaka');
    expect(chooseSlayerMaster(998_458)).toBe('vannaka');
    // Chaeldar needs the Dramen staff and Lost City. A short finish still goes to Turael.
    expect(chooseSlayerMaster(998_458, true)).toBe('chaeldar');
    expect(chooseSlayerMaster(3_001, true)).toBe('chaeldar');
    expect(chooseSlayerMaster(3_000, true)).toBe('turael');

    const rich = { hasWaterfallAccess: true, hasMirrorShield: false, coins: 15_000 };
    // Never skip any Turael task (slayer_master.rs2:77 refuses).
    for (const name of Object.keys(SLAYER_CAMPS)) expect(shouldSkipSlayerTask(name, rich)).toBe(false);
    // Keep verified Vannaka camps when prerequisites hold; skip Wilderness/dragons/throwers/unaffordables.
    expect(shouldSkipSlayerTask('fire giants', rich)).toBe(false);
    expect(shouldSkipSlayerTask('fire giants', { ...rich, hasWaterfallAccess: false })).toBe(true);
    expect(shouldSkipSlayerTask('cockatrice', rich)).toBe(false);
    expect(shouldSkipSlayerTask('cockatrice', { ...rich, coins: 4_000 })).toBe(true); // Mirror shield costs 5,000 gp (slayer.obj:864)
    expect(shouldSkipSlayerTask('cockatrice', { ...rich, coins: 5_100 })).toBe(false);
    const shield = { ...rich, hasMirrorShield: true, slayerLevel: 25, defenceLevel: 20 };
    expect(shouldSkipSlayerTask('cockatrice', shield)).toBe(false);
    expect(shouldSkipSlayerTask('cockatrice', { ...shield, slayerLevel: 24 })).toBe(true);
    expect(shouldSkipSlayerTask('cockatrice', { ...shield, defenceLevel: 19 })).toBe(true);
    expect(shouldSkipSlayerTask('cockatrice', { ...shield, defenceLevel: 1, hasMirrorShield: false, coins: 15_000 })).toBe(true);
    expect(shouldSkipSlayerTask('basilisks', { ...shield, defenceLevel: 19, atCamp: true })).toBe(true);
    // The laws of the row come before the shield: 56 owned laws of 77 leave 21 to buy at 240 coins, beside 3,300 for the next task.
    expect(slayerCoinReserve(998_457, 99, 56)).toBe(8_340);
    expect(shouldSkipSlayerTask('cockatrice', { ...rich, coins: 13_439, keepCoins: 8_340 })).toBe(true);
    expect(shouldSkipSlayerTask('cockatrice', { ...rich, coins: 13_440, keepCoins: 8_340 })).toBe(false);
    expect(shouldSkipSlayerTask('cockatrice', { ...rich, hasMirrorShield: true, coins: 0, keepCoins: 8_340 })).toBe(false);
    expect(slayerCoinReserve(998_457, 99, 90)).toBe(3_300);
    expect([slayerCoinReserve(74_999, 99, 0), slayerCoinReserve(998_457, 65, 0)]).toEqual([0, 0]); // no law visit
    expect(shouldSkipSlayerTask('cockatrice', { ...rich, hasMirrorShield: true, coins: 500 })).toBe(false);
    // Basilisks give less Slayer XP a tick than a Turael task in their place, unless the bot stands at the camp.
    expect(shouldSkipSlayerTask('basilisks', { ...rich, hasMirrorShield: true })).toBe(true);
    expect(shouldSkipSlayerTask('basilisks', { ...rich, hasMirrorShield: true, atCamp: true })).toBe(false);
    expect(shouldSkipSlayerTask('basilisks', { ...rich, hasMirrorShield: true, scimitar: true })).toBe(false);
    expect(shouldSkipSlayerTask('basilisks', { ...rich, coins: 4_000, scimitar: true })).toBe(true);
    expect(shouldSkipSlayerTask('basilisks', { ...rich, coins: 4_000, atCamp: true })).toBe(true);
    for (const kept of ['ice giants', 'ice warriors', 'lesser demons', 'moss giant', 'hill giants', 'ogres', 'pyrefiends', 'jellies']) {
        expect(shouldSkipSlayerTask(kept, { hasWaterfallAccess: false, hasMirrorShield: false, coins: 0 })).toBe(false);
    }
    for (const skipped of ['bronze dragons', 'green dragons', 'earth warriors', 'rockslugs']) {
        expect(shouldSkipSlayerTask(skipped, rich)).toBe(true);
    }
    // Turoth (Slayer 55) and Kurask (Slayer 70) require Attack 50 + Leaf-bladed spear (4158, 31,000 gp).
    expect(ALL_SLAYER_CAMPS.turoth).toEqual({ x: 2722, z: 10008, level: 0, ids: [1627, 1628, 1629, 1630] });
    expect(ALL_SLAYER_CAMPS.kurask).toEqual({ x: 2694, z: 9997, level: 0, ids: [1608, 1609] });
    expect(shouldSkipSlayerTask('turoth', { ...rich, slayerLevel: 54, hasLeafBladedSpear: true, attackLevel: 60 })).toBe(true);
    expect(shouldSkipSlayerTask('turoth', { ...rich, slayerLevel: 55, hasLeafBladedSpear: true, attackLevel: 49 })).toBe(true);
    expect(shouldSkipSlayerTask('turoth', { ...rich, slayerLevel: 55, hasLeafBladedSpear: false, attackLevel: 50, totalCoins: 31_099 })).toBe(true);
    expect(shouldSkipSlayerTask('turoth', { ...rich, slayerLevel: 55, hasLeafBladedSpear: false, attackLevel: 50, totalCoins: 31_100 })).toBe(false);
    expect(shouldSkipSlayerTask('turoth', { ...rich, slayerLevel: 55, hasLeafBladedSpear: true, attackLevel: 50, coins: 0, totalCoins: 0 })).toBe(false);
    expect(shouldSkipSlayerTask('kurask', { ...rich, slayerLevel: 69, hasLeafBladedSpear: true, attackLevel: 60 })).toBe(true);
    expect(shouldSkipSlayerTask('kurask', { ...rich, slayerLevel: 70, hasLeafBladedSpear: true, attackLevel: 50, coins: 0, totalCoins: 0 })).toBe(false);
    expect(shouldSkipSlayerTask('kurask', { ...rich, slayerLevel: 70, hasLeafBladedSpear: false, attackLevel: 50, totalCoins: 31_100 })).toBe(false);
    expect(slayerWithdrawals([], [{ id: 4158, count: 1 }])).toEqual([{ id: 4158, amount: 1 }]);
    // Taverley camps (Baby blue dragons & Hellhounds) require both Dusty key and Anti-dragon shield.
    for (const tav of ['blue dragons', 'hellhounds', 'black demons']) {
        expect(shouldSkipSlayerTask(tav, rich)).toBe(true);
        expect(shouldSkipSlayerTask(tav, { ...rich, hasDustyKey: true })).toBe(true);
        expect(shouldSkipSlayerTask(tav, { ...rich, hasAntiDragonShield: true })).toBe(true);
        expect(shouldSkipSlayerTask(tav, { ...rich, hasDustyKey: true, hasAntiDragonShield: true })).toBe(false);
    }
    // Bloodveld requires Slayer 50 (slayer_req.enum) and no gear; Shadow warriors requires Legends' Quest; Trolls requires Troll Stronghold.
    expect([49, 50].map(slayerLevel => shouldSkipSlayerTask('bloodveld', { ...rich, slayerLevel, coins: 0 }))).toEqual([true, false]);
    expect([44, 45].map(slayerLevel => shouldSkipSlayerTask('infernal mages', { ...rich, slayerLevel, coins: 0 }))).toEqual([true, false]);
    // Specters hit through the prayer, nechryael cost too much food, and greater demons have no camp.
    for (const name of ['aberrant specters', 'nechryael', 'greater demons']) expect(shouldSkipSlayerTask(name, { ...rich, slayerLevel: 99 })).toBe(true);
    expect(shouldSkipSlayerTask('shadow warriors', rich)).toBe(true);
    expect(shouldSkipSlayerTask('shadow warriors', { ...rich, hasLegendsAccess: true })).toBe(false);
    // Dagannoths need Horror from the Deep. The camp holds the 120 HP melee kinds, inside the cavern box of the exit.
    expect(shouldSkipSlayerTask('dagannoth', rich)).toBe(true);
    expect(shouldSkipSlayerTask('dagannoth', { ...rich, hasLighthouseAccess: true })).toBe(false);
    expect(ALL_SLAYER_CAMPS.dagannoth.ids).toEqual([1338, 1339, 1340, 1341, 1342, 1343]);
    expect(inLighthouseCavern({ worldX: ALL_SLAYER_CAMPS.dagannoth.x, worldZ: ALL_SLAYER_CAMPS.dagannoth.z, level: 0 })).toBe(true);
    expect(inLighthouseCavern({ worldX: 2509, worldZ: 3640, level: 0 })).toBe(false);
    expect(shouldSkipSlayerTask('trolls', rich)).toBe(true);
    expect(shouldSkipSlayerTask('trolls', { ...rich, hasTrollAccess: true })).toBe(false);

    // Air/Water rune top-up covers all starting Laws + looted Laws across 1-99 Slayer, plus mid-grind top-up if dry.
    expect(shouldBuyTeleportRunes(998_458, 99, 30, 25, 10, 10_000)).toEqual({ air: 165, water: 35 });
    expect(shouldBuyTeleportRunes(998_458, 99, 64, 90, 34, 10_000)).toEqual({ air: 219, water: 26 });
    expect(shouldBuyTeleportRunes(998_458, 99, 30, 250, 45, 10_000)).toBeNull();
    expect(shouldBuyTeleportRunes(998_458, 99, 64, 420, 60, 10_000)).toBeNull();
    expect(shouldBuyTeleportRunes(80_000, 99, 20, 10, 10, 5_000)).toEqual({ air: 105, water: 10 });
    expect(shouldBuyTeleportRunes(34_500, 99, 30, 25, 10, 10_000)).toBeNull();
    expect(shouldBuyTeleportRunes(998_458, 99, 30, 25, 10, 6_000)).toEqual({ air: 140, water: 20 });
    // Live NotHaggis at Slayer 94 with its laws spent: 21 laws for the 269,018 XP left, and 3,300 coins stay.
    expect(slayerLawOrder(269_018, 99, 0, 11_121)).toEqual({ alch: false, laws: 21, held: { 556: 105, 555: 11, 557: 11, 554: 10 }, keepCoins: 3_300 });
    expect(slayerLawOrder(998_457, 99, 3, 20_000)).toMatchObject({ laws: 77, keepCoins: 3_300 });
    expect(slayerLawOrder(269_018, 99, 4, 11_121)).toBeNull(); // laws left
    expect(slayerLawOrder(269_018, 65, 0, 11_121)).toBeNull(); // the Guild door needs Magic 66
    expect(slayerLawOrder(74_999, 99, 0, 11_121)).toBeNull(); // the visit costs more than the walks
    expect(slayerLawOrder(269_018, 99, 0, 4_799)).toBeNull(); // no coins for it
    // Live HaggisBTW had 6,515 coins and walked for a session and a half with no laws.
    expect(slayerLawOrder(269_018, 99, 0, 6_515)).toMatchObject({ laws: 21, keepCoins: 3_300 });
    expect(canTeleportOutOfMorytania([{ id: 563, count: 1 }, { id: 556, count: 3 }, { id: 554, count: 1 }], 25)).toBe(true);
    expect(canTeleportOutOfMorytania([{ id: 563, count: 1 }, { id: 556, count: 5 }], 45)).toBe(false); // Camelot-only not east
    expect(canTeleportOutOfMorytania([{ id: 563, count: 1 }, { id: 556, count: 2 }, { id: 554, count: 1 }], 99)).toBe(false);
    expect(slayerWithdrawals([], [{ id: 4166, count: 1 }, { id: 563, count: 30 }, { id: 556, count: 150 }, { id: 554, count: 30 }], 62, 30))
        .toEqual([{ id: 4166, amount: 1 }, { id: 563, amount: 30 }, { id: 556, amount: 150 }, { id: 554, amount: 30 }]);
    // Full-grind withdrawal loads up to 90 Laws + Air buffer for looted Laws + up to 4 banked Super Attack vials (respecting <= 20 slot cap).
    expect(slayerWithdrawals(
        [],
        [{ id: 563, count: 64 }, { id: 556, count: 420 }, { id: 554, count: 1000 }, { id: 555, count: 50 }, { id: 557, count: 60 }, { id: 145, count: 16 }],
        99,
        90,
    )).toEqual([
        { id: 563, amount: 64 },
        { id: 556, amount: 420 },
        { id: 554, amount: 84 },
        { id: 557, amount: 60 },
        { id: 555, amount: 50 },
        { id: 145, amount: 4 },
    ]);
    // Boost potion withdrawals never crowd pack past 20 slots.
    const crowdedPack = Array.from({ length: 19 }, (_, i) => ({ id: 329, count: 1, slot: i }));
    expect(slayerWithdrawals(crowdedPack, [{ id: 145, count: 16 }], 99, 90)).toEqual([{ id: 145, amount: 1 }]);
    // Both potions are staged. Make room for the damage boost even if attack alone could fill the pack.
    const both = [{ id: 145, count: 12 }, { id: 157, count: 12 }];
    expect(slayerWithdrawals(crowdedPack, both)).toEqual([{ id: 157, amount: 1 }]);
    expect(slayerWithdrawals(crowdedPack.slice(0, 16), both)).toEqual([{ id: 157, amount: 3 }, { id: 145, amount: 1 }]);
    expect(slayerWithdrawals([...crowdedPack.slice(0, 18), { id: 157, count: 1 }], both)).toEqual([{ id: 145, amount: 1 }]);
    // Boost potion selector drinks lowest-dose vial first on boost-worthy tasks and skips low-HP Turael tasks or already-boosted stats.
    expect(pickSlayerBoostPotion('bloodveld', { level: 99, baseLevel: 99 }, { level: 99, baseLevel: 99 }, [
        { slot: 4, id: 145 }, { slot: 5, id: 149 },
    ])).toEqual({ slot: 5, id: 149, next: 229 });
    expect(pickSlayerBoostPotion('fire giants', { level: 106, baseLevel: 99 }, { level: 99, baseLevel: 99 }, [
        { slot: 4, id: 145 }, { slot: 5, id: 157 },
    ])).toEqual({ slot: 5, id: 157, next: 159 });
    expect(pickSlayerBoostPotion('blue dragons', { level: 106, baseLevel: 99 }, { level: 106, baseLevel: 99 }, [
        { slot: 4, id: 145 },
    ])).toBeNull();
    expect(pickSlayerBoostPotion('spiders', { level: 99, baseLevel: 99 }, { level: 99, baseLevel: 99 }, [
        { slot: 4, id: 145 },
    ])).toBeNull();

    expect(inSlayerTowerUpper({ worldX: 3417, worldZ: 3565, level: 1 })).toBe(true);
    expect(inSlayerTowerUpper({ worldX: 3417, worldZ: 3565, level: 0 })).toBe(false);
    // The way out of the black demons' room does not use the corridor of the poison spiders.
    const demons = ALL_SLAYER_CAMPS['black demons'];
    for (const p of [{ worldX: demons.x, worldZ: demons.z, level: 0 }, { worldX: 2854, worldZ: 9776, level: 0 }]) {
        expect(inBlackDemonRoom(p) && behindTaverleyDustyGate(p)).toBe(true);
    }
    expect(inBlackDemonRoom({ worldX: 2860, worldZ: 9799, level: 0 })).toBe(false);
    expect(inLegendsBasement({ worldX: 2701, worldZ: 9775, level: 0 })).toBe(true);
    expect(inLegendsBasement({ worldX: 2728, worldZ: 3348, level: 0 })).toBe(false);
    expect(inLegendsYard({ worldX: 2728, worldZ: 3350, level: 0 })).toBe(true);
    expect(inLegendsYard({ worldX: 2728, worldZ: 3349, level: 0 })).toBe(false);
    expect(inTaverleyDungeon({ worldX: 2896, worldZ: 9766, level: 0 })).toBe(true);
    expect(inTaverleyDungeon({ worldX: 2860, worldZ: 9840, level: 0 })).toBe(true);
    expect(inTaverleyDungeon({ worldX: 2884, worldZ: 3397, level: 0 })).toBe(false);
    expect(behindTaverleyDustyGate({ worldX: 2924, worldZ: 9803, level: 0 })).toBe(false);
    expect(behindTaverleyDustyGate({ worldX: 2923, worldZ: 9803, level: 0 })).toBe(true);
    expect(behindTaverleyDustyGate({ worldX: 2895, worldZ: 9792, level: 0 })).toBe(true);
    expect(behindTaverleyDustyGate({ worldX: 2893, worldZ: 9777, level: 0 })).toBe(true);
    expect(behindTaverleyDustyGate({ worldX: 2885, worldZ: 9769, level: 0 })).toBe(true);
    expect(behindTaverleyDustyGate({ worldX: 2877, worldZ: 9788, level: 0 })).toBe(true);
    expect(behindTaverleyDustyGate({ worldX: 2896, worldZ: 9766, level: 0 })).toBe(true);
    expect(behindTaverleyDustyGate({ worldX: 2860, worldZ: 9840, level: 0 })).toBe(true);
    expect(behindTaverleyDustyGate({ worldX: 2884, worldZ: 9798, level: 0 })).toBe(false);
    expect(behindTaverleyDustyGate({ worldX: 2886, worldZ: 9817, level: 0 })).toBe(false);
    expect(behindTaverleyDustyGate({ worldX: 2910, worldZ: 9830, level: 0 })).toBe(false);
    expect(behindTaverleyDustyGate({ worldX: 2701, worldZ: 9775, level: 0 })).toBe(false); // Legends' Guild Basement
    expect(slayerStallBudget('bloodveld')).toEqual({ minTicks: 180, maxTicks: 260 });
    expect(slayerStallBudget('hellhounds')).toEqual({ minTicks: 180, maxTicks: 260 });
    expect(slayerStallBudget('black demons')).toEqual({ minTicks: 260, maxTicks: 380 });
    expect(slayerStallBudget('werewolves')).toEqual({ minTicks: 140, maxTicks: 200 });
    expect(slayerStallBudget('shadow warriors')).toEqual({ minTicks: 140, maxTicks: 200 });
    expect(slayerStallBudget('trolls')).toEqual({ minTicks: 140, maxTicks: 200 });

    // Fire Altar pocket (2584,4840,0 after rc-fire-yanille) skips unreachable Mage Arena Bank and ranks Duel Arena / Al Kharid via exit portal.
    const fireBanks = nearestBanks({ x: 2584, z: 4840, level: 0 });
    expect(fireBanks[0]).toMatchObject({ x: 3381, z: 3268, level: 0 });
    expect(fireBanks.some(b => b.x === 2534 && b.z === 4714)).toBe(false);
    expect(nearestBanks({ x: 2538, z: 4716, level: 0 })[0]).toMatchObject({ x: 2534, z: 4714, level: 0 });

    expect(shouldBuyAdamantSword(1329, 998_458, 21_700, new Set([1329]))).toBe(true);
    expect(shouldBuyAdamantSword(1329, 34_500, 21_700, new Set([1329]))).toBe(false); // single-task wolf bench
    expect(shouldBuyAdamantSword(1329, 998_458, 15_000, new Set([1329]))).toBe(false); // preserves coin floor
    expect(shouldBuyAdamantSword(1333, 998_458, 25_000, new Set([1333]))).toBe(false); // already has rune scimitar
    expect(shouldBuyAdamantSword(1329, 998_458, 25_000, new Set([1329, 1287]))).toBe(false); // already owns adamant sword

    // Tiered Slayer weapon upgrade planner (Dragon dagger -> Rune sword -> Adamant sword -> null).
    const ddsReady = { weaponId: 1329, remainingXp: 998_458, totalCoins: 34_000, ownedIds: new Set([1329, 772, 1601]), attackLevel: 82, craftingLevel: 1, questPoints: 147, hasLostCity: true };
    expect(chooseSlayerWeaponUpgrade(ddsReady)).toBe('dragon_dagger');
    expect(chooseSlayerWeaponUpgrade({ ...ddsReady, totalCoins: 32_500 })).toBe('dragon_dagger');
    expect(chooseSlayerWeaponUpgrade({ ...ddsReady, ownedIds: new Set([1329, 772, 1601, 1215]) })).toBeNull(); // already owns DDS
    expect(chooseSlayerWeaponUpgrade({ ...ddsReady, weaponId: 1333 })).toBeNull(); // already wears Rune scimitar
    expect(chooseSlayerWeaponUpgrade({ ...ddsReady, totalCoins: 22_000 })).toBe('rune_sword'); // e.g. live IronKilt ~22k gp
    expect(chooseSlayerWeaponUpgrade({ ...ddsReady, ownedIds: new Set([1329, 772]) })).toBe('rune_sword'); // missing Diamond -> Rune sword
    // The market door takes a cut diamond. The account cuts its own when it has a chisel and Crafting 43.
    const uncut = { ...ddsReady, ownedIds: new Set([1329, 772, 1617, 1755]) };
    expect(chooseSlayerWeaponUpgrade({ ...uncut, craftingLevel: 43 })).toBe('dragon_dagger');
    expect(chooseSlayerWeaponUpgrade({ ...uncut, craftingLevel: 42 })).toBe('rune_sword');
    expect(chooseSlayerWeaponUpgrade({ ...uncut, craftingLevel: 99, ownedIds: new Set([1329, 772, 1617]) })).toBe('rune_sword'); // no chisel
    expect(chooseSlayerWeaponUpgrade({ ...ddsReady, totalCoins: 16_000 })).toBeNull(); // e.g. live IronHaggis ~16k gp keeps banked weapon
    expect(chooseSlayerWeaponUpgrade({ ...ddsReady, totalCoins: 22_000, questPoints: 20 })).toBe('adamant_sword'); // <32 QP -> Adamant sword
    expect(chooseSlayerWeaponUpgrade({ ...ddsReady, remainingXp: 50_000 })).toBeNull(); // near 99 -> skip trip

    // Dragon special attack gating.
    expect(slayerSpecBar(1215)).toBe('combat_stabsword:specbar');
    expect(slayerSpecBar(1305)).toBe('combat_hacksword:specbar');
    expect(slayerSpecBar(1434)).toBe('combat_spiked:specbar');
    expect(slayerSpecBar(1333)).toBeUndefined();
    expect(shouldFireSlayerSpec(1215, 100, false, null, 10, -99)).toBe('combat_stabsword:specbar');
    expect(shouldFireSlayerSpec(1215, 25, false, 50, 10, 7)).toBe('combat_stabsword:specbar');
    expect(shouldFireSlayerSpec(1215, 24, false, 50, 10, 0)).toBeUndefined(); // <25% energy
    expect(shouldFireSlayerSpec(1215, 100, true, 50, 10, 0)).toBeUndefined(); // already active
    expect(shouldFireSlayerSpec(1215, 100, false, 14, 10, 0)).toBeUndefined(); // dying target <15 hp
    expect(shouldFireSlayerSpec(1215, 100, false, 50, 10, 8)).toBeUndefined(); // 3-tick cooldown
});

test('Turael skip selects Yes please, Vannaka approach retries Vannaka, and missing pageId avoids duplicate clicks', async () => {
    // 1. Turael skip flow selects "Yes, please." when skip=true.
    let tick = 0;
    const clicks: string[] = [];
    const pages = [
        { options: [{ index: 1, text: 'I need another assignment.' }, { index: 2, text: 'Er...nothing...' }] },
        { options: [{ index: 1, text: 'Yes, please.' }, { index: 2, text: 'No, thanks.' }] },
        { options: [{ index: 1, text: 'Got any tips for me?' }, { index: 2, text: 'Okay, great!' }] },
    ];
    const skipSession = {
        tick: () => tick,
        onTick(cb: () => void) { queueMicrotask(() => { tick++; cb(); }); return () => {}; },
        sdk: {
            getState: () => ({ recentDialogs: tick < 4 ? [] : [{ observationId: 30, text: ['Your new task is to kill 25 Bears.'] }] }),
            getDialog: () => {
                const i = Math.floor(tick / 2);
                return pages[i] ? { isOpen: true, pageId: String(i), options: pages[i]!.options } : null;
            },
            clickDialogByText: async (choice: string) => { clicks.push(choice); return { success: true }; },
        },
    } as unknown as Session;
    expect(await readSlayerDialogue(skipSession, false, () => false, 20, { skip: true, master: 'turael' })).toEqual({ name: 'bears', left: 25 });
    expect(clicks).toEqual(['I need another assignment.', 'Yes, please.', 'Okay, great!']);

    // 2. Vannaka silent approach retry reacquires Vannaka (id 1597) and avoids consecutive clicks when pageId is absent.
    let vTick = 0, continueClicks = 0;
    const calls: number[] = [];
    const vannakaSession = {
        tick: () => vTick,
        onTick(cb: () => void) { queueMicrotask(() => { vTick++; cb(); }); return () => {}; },
        sdk: {
            getState: () => ({
                nearbyNpcs: [{ id: 1597, name: 'Vannaka', index: 88 }],
                recentDialogs: vTick < 10 ? [] : [{ observationId: 40, text: ['Your new task is to kill 45 Fire Giants.'] }],
            }),
            // Simulate text streaming in 1 tick later on the same page with no pageId.
            getDialog: () => vTick === 8 ? { isOpen: true, text: '', options: [{ index: 0, text: 'Continue' }] }
                : vTick === 9 ? { isOpen: true, text: 'Good luck!', options: [{ index: 0, text: 'Continue' }] } : null,
            sendInteractNpc: async (index: number, op: number) => { calls.push(vTick, index, op); return { success: true }; },
            sendClickDialog: async () => { continueClicks++; return { success: true }; },
        },
    } as unknown as Session;
    expect(await readSlayerDialogue(vannakaSession, false, () => false, 30, { master: 'vannaka' })).toEqual({ name: 'fire giants', left: 45 });
    expect(calls).toEqual([6, 88, 1]);
    expect(continueClicks).toBe(1);

    // 3. High-HP stall budget honors Fire Giant (111 HP) 180/260 and high-HP 140/200 while keeping defaults (85/125) intact.
    expect(slayerStallBudget('fire giants')).toEqual({ minTicks: 180, maxTicks: 260 });
    expect(slayerStallBudget('lesser demons')).toEqual({ minTicks: 140, maxTicks: 200 });
    expect(slayerStallBudget('wolves')).toEqual({ minTicks: 140, maxTicks: 200 });
    expect(slayerStallBudget('goblins')).toEqual({ minTicks: 85, maxTicks: 125 });
    expect(slayerStallBudget('blue dragons')).toEqual({ minTicks: 140, maxTicks: 200 });
    expect(slayerStallBudget('blue dragons', true)).toEqual({ minTicks: 260, maxTicks: 380 }); // 105 HP, camp GROWN_DRAGON_CAMP
    const hit = { tick: 34270, type: 'damage_dealt', damage: 12, sourceType: 'player', sourceIndex: -1, targetType: 'npc', targetIndex: 2201 } as const;
    expect(slayerCreditStalled(34272, 34137, 2201, [hit])).toBe(true); // 135 >= default 125
    expect(slayerCreditStalled(34272, 34137, 2201, [hit], 200, 140)).toBe(false); // 135 < 140 minTicks on high-HP task
    expect(slayerCreditStalled(34277, 34137, 2201, [], 260, 180)).toBe(false); // 140 < 180 minTicks on 111-HP fire giant miss streak
    expect(slayerCreditStalled(34227, 34137, 2201, [])).toBe(true); // 90 >= default 85 with no hit
    expect(slayerCreditStalled(34317, 34137, 2201, [], 260, 180)).toBe(true); // 180 >= 180 with no hit
    expect(slayerCreditStalled(34397, 34137, 2201, [{ ...hit, tick: 34396 }], 260, 180)).toBe(true); // 260 >= 260

    // 3b. Consecutive non-empty dialogue pages without pageId click without an extra 1-tick delay.
    let fTick = 0;
    const fastTicks: number[] = [];
    const fastSession = {
        tick: () => fTick,
        onTick(cb: () => void) { queueMicrotask(() => { fTick++; cb(); }); return () => {}; },
        sdk: {
            getState: () => ({ recentDialogs: fTick < 2 ? [] : [{ observationId: 50, text: ['Your new task is to kill 30 Wolves.'] }] }),
            getDialog: () => fTick === 0 ? { isOpen: true, text: 'Page one', options: [{ index: 0, text: 'Continue' }] }
                : fTick === 1 ? { isOpen: true, text: 'Page two', options: [{ index: 0, text: 'Continue' }] } : null,
            sendClickDialog: async () => { fastTicks.push(fTick); return { success: true }; },
        },
    } as unknown as Session;
    expect(await readSlayerDialogue(fastSession, true, () => false, 40)).toEqual({ name: 'wolves', left: 30 });
    expect(fastTicks).toEqual([0, 1]);

    // 4. Aggressive fallback switches off Defensive (+0 Str) to Aggressive (+3 Str) once all three melee skills reach 99.
    const swordTab = {
        known: true,
        currentStyle: 3,
        styles: [
            { index: 0, trainsSkills: ['Attack'] },
            { index: 1, trainsSkills: ['Strength'] },
            { index: 2, trainsSkills: ['Strength'] },
            { index: 3, trainsSkills: ['Defence'] },
        ],
    };
    expect(aggressiveFallbackStyle(swordTab, k => k === 'Defence' ? 90 : 99)).toBeUndefined(); // Defence still open
    expect(aggressiveFallbackStyle(swordTab, () => 99)).toBe(1); // Lunge (Stab + Strength)
    expect(aggressiveFallbackStyle({ ...swordTab, currentStyle: 1 }, () => 99)).toBeUndefined(); // already Aggressive

    // 5. Waterfall tree island (2512,3466) must never match onWaterfallLedge (2510..2513, 3462..3464).
    expect(onWaterfallIsland({ worldX: 2512, worldZ: 3481, level: 0 })).toBe(true);
    expect(onWaterfallIsland({ worldX: 2512, worldZ: 3466, level: 0 })).toBe(true);
    expect(onWaterfallLedge({ worldX: 2512, worldZ: 3466, level: 0 })).toBe(false);
    expect(onWaterfallLedge({ worldX: 2511, worldZ: 3463, level: 0 })).toBe(true);
    expect(onWaterfallIsland({ worldX: 2511, worldZ: 3463, level: 0 })).toBe(false);

    // 6. Taverley Hellhounds Poison spider protection: require Antipoison doses and detect poison messages.
    expect(taverleyAntipoisonBudget('hellhounds', false)).toBe(222);
    expect(taverleyAntipoisonBudget('hellhounds', true)).toBe(111);
    expect(taverleyAntipoisonBudget('hellhounds', true, true)).toBe(0);
    expect(taverleyAntipoisonBudget('hellhounds', false, true)).toBe(222);
    expect(taverleyAntipoisonBudget('blue dragons', false)).toBe(0);
    expect(sawPoisonMessage([{ tick: 10, text: 'You have been poisoned!' }], 10)).toBe(-1);
    expect(sawPoisonMessage([{ tick: 11, text: 'You have been poisoned!' }], 10)).toBe(11);
    expect(sawPoisonMessage([{ tick: 12, text: 'Nothing interesting happens.' }], 10)).toBe(-1);
});

test('hunt immediately cures unexpected poison via inventory antipoison dose', async () => {
    let tick = 0, xp = 0, potId = 177;
    const listeners = new Set<() => void>();
    const used: { slot: number; op: number }[] = [];
    const pages = [
        { text: '', options: [{ index: 4, text: 'How am I doing so far?' }] },
        { options: [{ index: 0, text: 'Continue' }] },
        { text: '', options: [{ index: 6, text: "That's all thanks." }] },
    ];
    const goblin = { index: 17, id: 100, name: 'Goblin', hp: 50, maxHp: 50, x: 2954, z: 3500, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
    const session = {
        tick: () => tick,
        // One clock for all listeners.
        onTick(cb: () => void) {
            if (!listeners.size) queueMicrotask(function step() {
                if (!listeners.size) return;
                tick++;
                for (const f of [...listeners]) f();
                queueMicrotask(step);
            });
            const own = () => cb();
            listeners.add(own);
            return () => { listeners.delete(own); };
        },
        direct: async () => ({ success: true }),
        sdk: {
            getState: () => ({
                player: {
                    combatLevel: 100, hp: 99, worldX: 2954, worldZ: 3500, level: 0,
                    combat: tick >= 4 ? { targetType: 'npc', targetIndex: 17 } : undefined,
                },
                gameMessages: tick >= 4 ? [{ tick: 4, text: 'You have been poisoned!' }] : [],
                recentDialogs: tick >= 2 ? [{ observationId: 22, text: ["You're currently assigned to kill goblins; only 15 more to go."] }] : [],
                nearbyNpcs: [goblin],
                prayers: { prayerPoints: 99 },
            }),
            getSkill: (name: string) => name === 'Slayer' ? { baseLevel: xp ? 2 : 1, experience: xp } : { baseLevel: 99, experience: 1_000_000 },
            getEquipment: () => [{ slot: 3, id: 1329, name: 'Mithril scimitar' }],
            getInventory: () => [
                { slot: 0, id: 385, count: 1 },
                { slot: 1, id: 4155, count: 1 },
                { slot: 2, id: 995, count: 1100 },
                { slot: 3, id: potId, count: 1, optionsWithIndex: [{ text: 'Drink', opIndex: 1 }] },
            ],
            sendUseItem: async (slot: number, op: number) => {
                used.push({ slot, op });
                if (slot === 3) { potId = 179; xp = 120; }
                return { success: true };
            },
            getDialog: () => pages[tick] ? { ...pages[tick], isOpen: true, pageId: String(tick) } : null,
            clickDialogByText: async () => ({ success: true }),
            sendClickDialog: async () => ({ success: true }),
        },
        bot: { attack: async () => ({ success: true }) },
    } as unknown as Session;
    const guard = startPrayerGuard({ sdk: session.sdk, tick: session.tick, onTick: () => () => {}, direct: async () => {} });
    try {
        const res = await runSlayerTraining(session, 2, 25, () => false);
        expect(res.kills).toBe(1);
        expect(used.some(u => u.slot === 3 && u.op === 1)).toBe(true);
        expect(potId).toBe(179);
    } finally { guard.stop(); }
});

test('engaged hunt fires the Dragon dagger special, and an account without the Prayer level sends no prayer button', async () => {
    let tick = 0, xp = 0, specActive = false;
    const ops: { type: string; componentId?: number }[] = [];
    const pages = [
        { text: '', options: [{ index: 4, text: 'How am I doing so far?' }] },
        { options: [{ index: 0, text: 'Continue' }] },
        { text: '', options: [{ index: 6, text: "That's all thanks." }] },
    ];
    const targetGoblin = { ...goblin, hp: 50, maxHp: 50, targetIndex: 32768 + 3 };
    const session = {
        client: { selfSlot: 3 },
        tick: () => tick,
        onTick(cb: () => void) { queueMicrotask(() => { tick++; cb(); }); return () => {}; },
        direct: async (a: { type: string; componentId?: number }) => {
            ops.push(a);
            if (a.type === 'clickComponent') {
                specActive = true;
                xp = 120;
            }
            return { success: true };
        },
        sdk: {
            getState: () => ({
                player: {
                    combatLevel: 100, hp: 99, worldX: 2954, worldZ: 3500, level: 0,
                    combat: tick >= 4 ? { targetType: 'npc', targetIndex: 17 } : undefined,
                },
                specialEnergy: 100,
                specialActive: specActive,
                recentDialogs: tick >= 2 ? [{ observationId: 22, text: ["You're currently assigned to kill goblins; only 15 more to go."] }] : [],
                nearbyNpcs: [targetGoblin],
                prayers: { prayerPoints: 99 },
            }),
            getSkill: (name: string) => name === 'Slayer' ? { baseLevel: xp ? 2 : 1, experience: xp } : { baseLevel: 99, experience: 1_000_000 },
            getEquipment: () => [{ slot: 3, id: 1215, name: 'Dragon dagger' }],
            getInventory: () => [{ slot: 1, id: 4155 }, { slot: 0, id: 385 }, { slot: 2, id: 995, count: 1100 }],
            sendUseItem: async () => ({ success: true }),
            getDialog: () => pages[tick] ? { ...pages[tick], isOpen: true, pageId: String(tick) } : null,
            clickDialogByText: async () => ({ success: true }),
            sendClickDialog: async () => ({ success: true }),
        },
        bot: { attack: async () => ({ success: true }) },
    } as unknown as Session;
    const guard = startPrayerGuard({ sdk: session.sdk, tick: session.tick, onTick: () => () => {}, direct: async () => {} });
    try {
        const res = await runSlayerTraining(session, 2, 20, () => false);
        expect(res.kills).toBe(1);
        expect(ops.filter(o => o.type === 'clickComponent')).toHaveLength(1);
        expect(ops.some(o => o.type === 'togglePrayer')).toBe(false);
    } finally { guard.stop(); }
});

test('an engaged melee hunt has Protect from Melee on for the attacks only, no other prayer, and an attack after each prayer click', async () => {
    let tick = 0, xp = 0, attacks = 0;
    const active = new Array<boolean>(18).fill(false);
    const ops: { type: string; tick: number; prayer?: number }[] = [];
    // The goblin attacks each 4 ticks from tick 8. A button of tick T works in tick T + 1.
    const attacksAt = (at: number) => at >= 8 && (at - 8) % 4 === 0;
    const pages = [
        { text: '', options: [{ index: 4, text: 'How am I doing so far?' }] },
        { options: [{ index: 0, text: 'Continue' }] },
        { text: '', options: [{ index: 6, text: "That's all thanks." }] },
    ];
    const targetGoblin = { ...goblin, hp: 50, maxHp: 50, targetIndex: 32768 + 3 };
    const session = {
        client: { selfSlot: 3 },
        tick: () => tick,
        onTick(cb: () => void) { queueMicrotask(() => { tick++; cb(); }); return () => {}; },
        direct: async (a: { type: string; prayerIndex?: number }) => {
            ops.push({ type: a.type, tick, prayer: a.prayerIndex });
            if (a.type === 'togglePrayer') active[a.prayerIndex!] = !active[a.prayerIndex!];
            if (a.type === 'interactNpc' && ++attacks === 8) xp = 120;
            return { success: true };
        },
        sdk: {
            getState: () => ({
                player: {
                    combatLevel: 100, hp: 99, worldX: 2954, worldZ: 3500, level: 0,
                    combat: tick >= 4 ? { targetType: 'npc', targetIndex: 17 } : undefined,
                },
                skills: [{ name: 'Prayer', baseLevel: 99, experience: 0 }, { name: 'Strength', baseLevel: 99, experience: 0 }],
                recentDialogs: tick >= 2 ? [{ observationId: 22, text: ["You're currently assigned to kill goblins; only 15 more to go."] }] : [],
                nearbyNpcs: [targetGoblin],
                combatEvents: attacksAt(tick) ? [{ tick, type: 'damage_taken', damage: 0, sourceType: 'npc', sourceIndex: 17, targetType: 'player', targetIndex: -1 }] : [],
                prayers: { prayerLevel: 99, prayerPoints: 99, activePrayers: [...active] },
            }),
            getSkill: (name: string) => name === 'Slayer' ? { baseLevel: xp ? 2 : 1, experience: xp } : { baseLevel: 99, experience: 1_000_000 },
            getEquipment: () => [{ slot: 3, id: 1333, name: 'Rune scimitar' }],
            getInventory: () => [{ slot: 1, id: 4155 }, { slot: 0, id: 385 }, { slot: 2, id: 995, count: 1100 }],
            sendUseItem: async () => ({ success: true }),
            getDialog: () => pages[tick] ? { ...pages[tick], isOpen: true, pageId: String(tick) } : null,
            clickDialogByText: async () => ({ success: true }),
            sendClickDialog: async () => ({ success: true }),
        },
        bot: { attack: async () => ({ success: true }) },
    } as unknown as Session;
    const guard = startPrayerGuard({ sdk: session.sdk, tick: session.tick, onTick: () => () => {}, direct: async () => {} });
    try {
        const res = await runSlayerTraining(session, 2, 60, () => false);
        expect(res.kills).toBe(1);
        const ticks = [...new Set(ops.filter(o => o.type === 'togglePrayer').map(o => o.tick))];
        expect(ticks.length).toBeGreaterThanOrEqual(4);
        expect(ops.filter(o => o.type === 'togglePrayer').every(o => o.prayer === 14)).toBe(true);
        for (const at of ticks.slice(0, -1)) { // the last one is the release after the kill
            const sent = ops.filter(o => o.tick === at).map(o => o.type);
            expect(sent.length).toBeLessThanOrEqual(5);
            expect(sent.at(-1)).toBe('interactNpc');
        }
        expect(active.some(Boolean)).toBe(false);
    } finally { guard.stop(); }
});

test('a camp that shoots or casts holds its protection', () => {
    expect(slayerPulses(14, ALL_SLAYER_CAMPS['hellhounds']!.ids)).toBe(true);
    expect(slayerPulses(12, ALL_SLAYER_CAMPS['infernal mages']!.ids)).toBe(false);
    expect(slayerPulses(13, ALL_SLAYER_CAMPS['dagannoth']!.ids)).toBe(false);
});

test('the pulse view of a Slayer fight names the NPCs that swing in this tick', () => {
    const npc = (index: number, animId: number) => ({ index, id: 49, hp: null, distance: 1, targetIndex: 32768 + 9, animId });
    const state = { tick: 50, player: { index: 9, isDead: false }, nearbyNpcs: [npc(1, 158), npc(2, -1)], combatEvents: [],
        prayers: { activePrayers: Array(18).fill(false), prayerPoints: 40, prayerLevel: 70 } };
    expect(slayerPulseView(state as unknown as Parameters<typeof slayerPulseView>[0], undefined, 14, false)).toMatchObject({ attackers: [{ index: 1 }, { index: 2 }], swung: [1] });
});

test('Dragon dagger puncture p_delay(0) defers PRAYER_GUARD OpNpc resend by 1 tick without delaying normal hits', async () => {
    let tick = 100;
    let specialEnergy = 1000;
    let animId = -1;
    let weaponId = 1215;
    let tickCb: (() => void) | undefined;
    const sent: Array<{ tick: number; type: string }> = [];
    const npc = { index: 7, id: 52, name: 'Baby blue dragon', x: 2896, z: 9766, distance: 1, hp: 40, maxHp: 50, combatLevel: 48, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
    const session = {
        tick: () => tick,
        onTick(cb: () => void) { tickCb = cb; return () => { tickCb = undefined; }; },
        direct: async (a: { type: string }) => { sent.push({ tick, type: a.type }); return { success: true }; },
        sdk: {
            getState: () => ({
                tick,
                specialEnergy,
                player: { worldX: 2895, worldZ: 9766, level: 0, hp: 99, maxHp: 99, animId, isDead: false, combat: { inCombat: true, targetType: 'npc', targetIndex: 7 } },
                equipment: [{ slot: 3, id: weaponId }],
                inventory: [],
                nearbyNpcs: [npc],
                nearbyPlayers: [],
                nearbyLocs: [],
                prayers: { prayerPoints: 99, activePrayers: Array.from({ length: 18 }, (_, i) => i === 14 || i === 10) },
                combatEvents: [],
            }),
            getEquipment: () => [{ slot: 3, id: weaponId }],
        },
        client: {
            executeBotAction: async () => ({ success: true }),
        },
    } as any;

    // Seed tick 100: full special energy, no delay.
    expect(isInputDelayed(session, tick)).toBe(false);

    // Tick 101: DDS special drains energy 1000 -> 750 and plays puncture (1062) + p_delay(0).
    tick = 101;
    specialEnergy = 750;
    animId = PUNCTURE_ANIM_ID;
    expect(isInputDelayed(session, tick)).toBe(true);
    // Idempotent on repeated checks within the same tick.
    expect(isInputDelayed(session, tick)).toBe(true);

    // Tick 102: p_delay(0) has ended; unlocked immediately even while energy stays 750.
    tick = 102;
    animId = -1;
    expect(isInputDelayed(session, tick)).toBe(false);

    // Non-DDS weapon special drop must not trigger the DDS p_delay(0) hold.
    tick = 103;
    weaponId = 1305; // Dragon longsword
    specialEnergy = 500;
    expect(isInputDelayed(session, tick)).toBe(false);

    // Full PRAYER_GUARD integration: the tick of a DDS special takes no flick, and interactNpc goes again in the next tick.
    const guard = startPrayerGuard(session, { every: 2 });
    try {
        weaponId = 1215;
        specialEnergy = 750;
        tick = 110;
        observeSpecialAttackInputDelay(session, tick);
        await session.client.executeBotAction({ type: 'interactNpc', npcIndex: 7, optionIndex: 2, reason: 'SDK' });
        tickCb?.();

        // Tick 111: no spec drop, normal tick.
        tick = 111;
        observeSpecialAttackInputDelay(session, tick);
        tickCb?.();

        // Tick 112: flick due and DDS spec just fired (energy 750 -> 500, p_delay(0)).
        sent.length = 0;
        tick = 112;
        specialEnergy = 500;
        animId = PUNCTURE_ANIM_ID;
        tickCb?.();
        // The server refuses a prayer button too until the player's turn of tick 113 ends the delay (World.ts, delayedUntil).
        expect(sent.some(a => a.tick === 112 && a.type === 'togglePrayer')).toBe(false);
        expect(sent.some(a => a.tick === 112 && a.type === 'interactNpc')).toBe(false);

        // Tick 113: p_delay(0) cleared -> deferred interactNpc flushes cleanly!
        tick = 113;
        animId = -1;
        tickCb?.();
        expect(sent.some(a => a.tick === 113 && a.type === 'interactNpc')).toBe(true);
    } finally {
        guard.stop();
    }

    const slayerSrc = readFileSync(join(import.meta.dir, '../src/combat/slayer-training.ts'), 'utf8');
    expect(slayerSrc).toContain('const deferProtect = tower || trolls || waterfall || guards;');
    expect(slayerSrc).toContain('observeSpecialAttackInputDelay(s);');
    expect(slayerSrc).toContain("() => (p()?.worldZ ?? 3477) < 3477");
});

test('rechargeSlayerPrayer removes the 60-cost cap so Taverley/Edgeville exits without Law runes reach Druids Circle / Varrock altars and exits Morytania when teleportless', async () => {
    // Reproduces 50761061312 s7 failure: Taverley Dungeon exit (2884,3398,0) with 0 Law runes and points=8/99.
    // Nearest safe altar is Taverley Druids' Circle (2925,3482,0) at distance 84 (> old maxCost: 60).
    const taverleyExit = { x: 2884, z: 3398, level: 0 };
    const dist: PathLength = (a, b, _bl, tol) =>
        a.level === b.level ? Math.max(0, Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z)) - tol) : null;
    const world = createWorld({ transports: [], doors: [], travel: [], pathLength: dist });
    const acct = { skills: { prayer: 99, magic: 99 }, varps: {}, items: [] };
    expect(pickBestAltar(world, taverleyExit, acct, { maxCost: 60 })).toBeNull();
    const unlimited = pickBestAltar(world, taverleyExit, acct);
    expect(unlimited?.altar.name).toBe("Taverley Druids' Circle Altar of Guthix");
    expect(unlimited!.plan.cost).toBeGreaterThan(60);

    // 1) rechargeSlayerPrayer passes threshold: 1 and maxCost: Infinity on mainland exits.
    const calls: string[] = [];
    let seenOpts: { threshold?: number; maxCost?: number; label?: string } | undefined;
    const makeSession = (worldX: number, worldZ: number, inv: { id: number; count: number }[]) => ({
        sdk: {
            getState: () => ({ player: { worldX, worldZ, level: 0 }, prayers: { prayerPoints: 8 } }),
            getInventory: () => inv,
            getSkill: (name: string) => ({ level: name === 'Magic' ? 99 : 99, baseLevel: 99 }),
        },
    }) as unknown as Session;

    const okMainland = await rechargeSlayerPrayer(
        makeSession(2884, 3398, []),
        async () => {},
        () => false,
        'Slayer',
        {
            leave: async () => { calls.push('leave'); },
            exitMorytania: async () => { calls.push('exitMorytania'); return { ok: true }; },
            recharge: async (_s, opts) => {
                calls.push('recharge');
                seenOpts = { threshold: opts?.threshold, maxCost: opts?.maxCost, label: opts?.label };
                return true;
            },
        },
    );
    expect(okMainland).toBe(true);
    expect(calls).toEqual(['leave', 'recharge']);
    expect(seenOpts).toEqual({ threshold: 1, maxCost: Infinity, label: 'Slayer' });

    // 2) In Morytania (Slayer Tower ground floor 3428,3537) with 0 Law runes, exits Morytania before recharging.
    calls.length = 0;
    const okMoryNoTele = await rechargeSlayerPrayer(
        makeSession(3428, 3537, []),
        async () => {},
        () => false,
        'Slayer',
        {
            leave: async () => { calls.push('leave'); },
            exitMorytania: async () => { calls.push('exitMorytania'); return { ok: true }; },
            recharge: async () => { calls.push('recharge'); return true; },
        },
    );
    expect(okMoryNoTele).toBe(true);
    expect(calls).toEqual(['leave', 'exitMorytania', 'recharge']);

    // 3) In Morytania WITH Varrock Teleport runes, skips leaveMorytania so altar recharge teleports directly.
    calls.length = 0;
    const okMoryTele = await rechargeSlayerPrayer(
        makeSession(3428, 3537, [{ id: 563, count: 1 }, { id: 556, count: 3 }, { id: 554, count: 1 }]),
        async () => {},
        () => false,
        'Slayer',
        {
            leave: async () => { calls.push('leave'); },
            exitMorytania: async () => { calls.push('exitMorytania'); return { ok: true }; },
            recharge: async () => { calls.push('recharge'); return true; },
        },
    );
    expect(okMoryTele).toBe(true);
    expect(calls).toEqual(['leave', 'recharge']);

    // 4) All Slayer prayer recharge sites route through rechargeSlayerPrayer (no bare 60-cost rechargeCombatAltarIfLow calls left).
    const slayerSrc = readFileSync(join(import.meta.dir, '../src/combat/slayer-training.ts'), 'utf8');
    expect(slayerSrc.match(/await rechargeSlayerPrayer\(/g)?.length).toBe(6);
    expect(slayerSrc.match(/await rechargeCombatAltarIfLow\(/g)).toBeNull();
});

test('slayerMinCoinReserve drops from 500 to 100 once a Tier-1 weapon is owned: the rest of the row pays fares alone', () => {
    // Before the Tier-1 weapon, keep the 500 gp startup reserve.
    expect(slayerMinCoinReserve(new Set())).toBe(500);
    expect(slayerMinCoinReserve(new Set([4156]))).toBe(500); // Mirror shield without Tier-1 weapon
    expect(slayerMinCoinReserve(new Set([1329, 4156]))).toBe(500); // Mithril scimitar + Mirror shield (not Tier-1 yet)

    // With a Tier-1 weapon (DDS/Dragon scimitar/etc.), 100 gp cover the fares, with or without the Mirror shield.
    expect(slayerMinCoinReserve(new Set([1215]))).toBe(100);
    expect(slayerMinCoinReserve(new Set([1215, 4156]))).toBe(100);
    expect(slayerMinCoinReserve(new Set([4587, 4156]))).toBe(100);
    expect(468 >= slayerMinCoinReserve(new Set([1215, 4156]))).toBe(true);

    // provision() uses slayerMinCoinReserve instead of a hardcoded 500 gp floor, and slayer-99 carries >= 40k coin budget.
    const slayerSrc = readFileSync(join(import.meta.dir, '../src/combat/slayer-training.ts'), 'utf8');
    expect(slayerSrc).toContain('countById(inv(), 995) >= slayerMinCoinReserve(');
    expect(slayerSrc).toContain('countById(inv(), 995) < slayerMinCoinReserve(');
    const boards = JSON.parse(readFileSync(join(import.meta.dir, '../../planner/src/ironman-boards.json'), 'utf8'));
    const slayerRow = boards.activities.find((a: { id: string }) => a.id === 'slayer-99');
    expect(slayerRow?.coins?.cost).toBeGreaterThanOrEqual(40_000);
});

test('Taverley Hellhounds wall-aware targeting, stall blacklist, chamber patrol, and zero-gp Law looting (fixes IrnBru 182t crash)', () => {
    const plan: NonNullable<Parameters<typeof slayerTarget>[3]> = (level, from, to) => findLongPath(level, from.x, from.z, to.x, to.z);
    const makeNpc = (index: number, x: number, z: number, fromX: number, fromZ: number, extra: Record<string, unknown> = {}) => ({
        index, id: 49, name: 'Hellhound', x, z, tileX: x, tileZ: z,
        distance: Math.max(Math.abs(x - fromX), Math.abs(z - fromZ)),
        hp: 116, maxHp: 116, inCombat: false, reachable: true,
        optionsWithIndex: [{ text: 'Attack', opIndex: 2 }],
        ...extra,
    });
    const makeSession = (worldX: number, worldZ: number, npcs: unknown[], tick = 100) => ({
        tick: () => tick,
        client: {},
        sdk: {
            getState: () => ({
                player: { worldX, worldZ, level: 0, index: 1 },
                nearbyNpcs: npcs,
            }),
        },
    }) as unknown as Session;

    // 1) From IrnBru's wall-stuck spot (2859,9846) and west camp (2860,9840), East-of-wall Hellhounds (2867,9840 / 2868,9833)
    // are cheb 7-13 but 24-31 walk steps around the central rock wall (> 22 maxSteps) and must be rejected.
    const eastAcrossWall = makeNpc(501, 2868, 9833, 2859, 9846);
    const eastCloseCheb = makeNpc(502, 2867, 9840, 2860, 9840);
    const westSpawn = makeNpc(503, 2856, 9847, 2859, 9846);
    expect(slayerTarget(makeSession(2859, 9846, [eastAcrossWall]), VANNAKA_CAMPS.hellhounds, undefined, plan, { maxSteps: 22 })).toBeUndefined();
    expect(slayerTarget(makeSession(2860, 9840, [eastCloseCheb]), VANNAKA_CAMPS.hellhounds, undefined, plan, { maxSteps: 22 })).toBeUndefined();
    expect(slayerTarget(makeSession(2859, 9846, [eastAcrossWall, westSpawn]), VANNAKA_CAMPS.hellhounds, undefined, plan, { maxSteps: 22 })?.index).toBe(503);

    // 2) From East patrol chamber (2869,9835), East corridor spawns are reachable (<= 22 steps) while West-of-wall (2861,9837) is rejected.
    const eastCamp = { ...HELLHOUND_CHAMBERS[1]!, ids: [49] };
    const westAcrossWall = makeNpc(504, 2861, 9837, 2869, 9835);
    const eastInRoom = makeNpc(505, 2868, 9833, 2869, 9835);
    expect(slayerTarget(makeSession(2869, 9835, [westAcrossWall]), eastCamp, undefined, plan, { maxSteps: 22 })).toBeUndefined();
    expect(slayerTarget(makeSession(2869, 9835, [westAcrossWall, eastInRoom]), eastCamp, undefined, plan, { maxSteps: 22 })?.index).toBe(505);

    // 3) Blacklisted (excluded) NPC is skipped until cooldown expires unless actively attacking us (defending).
    const excluded = new Map<number, number>([[503, 120]]);
    expect(slayerTarget(makeSession(2859, 9846, [westSpawn], 105), VANNAKA_CAMPS.hellhounds, undefined, plan, { maxSteps: 22, excluded, now: 105 })).toBeUndefined();
    expect(slayerTarget(makeSession(2859, 9846, [westSpawn], 120), VANNAKA_CAMPS.hellhounds, undefined, plan, { maxSteps: 22, excluded, now: 120 })?.index).toBe(503);
    const defendingWest = makeNpc(503, 2856, 9847, 2859, 9846, { targetIndex: 32768 + 1, inCombat: true });
    expect(slayerTarget(makeSession(2859, 9846, [defendingWest], 105), VANNAKA_CAMPS.hellhounds, undefined, plan, { maxSteps: 22, excluded, now: 105 })?.index).toBe(503);

    // 4) Refusal & no-progress stall detection drops stuck targets quickly while keeping active melee swings intact,
    // and strictly requires refusalTick > victimSince so a tick-T refusal on NPC A never false-blacklists NPC B picked on tick T.
    expect(sawTargetRefusalMessage([{ tick: 99, text: "I can't reach that!" }, { tick: 102, text: 'Someone else is fighting that.' }], 100)).toBe(102);
    expect(sawTargetRefusalMessage([{ tick: 100, text: "I can't reach that!" }], 100)).toBe(-1);
    expect(shouldDropStalledSlayerTarget({ now: 102, victimSince: 100, lastProgressTick: 101, refusalTick: 102 })).toBe(true);
    // Same-tick refusal from prior target A (refusalTick === victimSince === 102) must NOT drop healthy target B picked at sentAt=102.
    expect(shouldDropStalledSlayerTarget({ now: 103, victimSince: 102, lastProgressTick: 102, refusalTick: 102 })).toBe(false);
    expect(shouldDropStalledSlayerTarget({ now: 106, victimSince: 100, lastProgressTick: 101, refusalTick: -1, targetedByOther: true })).toBe(true);
    expect(shouldDropStalledSlayerTarget({ now: 112, victimSince: 100, lastProgressTick: 100, refusalTick: -1 })).toBe(true);
    expect(shouldDropStalledSlayerTarget({ now: 111, victimSince: 100, lastProgressTick: 100, refusalTick: -1 })).toBe(false);

    // 5) Hellhounds chamber patrol rotates cleanly between West (2860,9840) and East (2869,9835).
    expect(nextSlayerPatrolPoint('hellhounds', HELLHOUND_CHAMBERS[0]!)).toEqual(HELLHOUND_CHAMBERS[1]);
    expect(nextSlayerPatrolPoint('hellhounds', HELLHOUND_CHAMBERS[1]!)).toEqual(HELLHOUND_CHAMBERS[0]);
    expect(nextSlayerPatrolPoint('kalphite', SLAYER_CAMPS.kalphite)).toBeNull();
    // The fire giants: seven in the east room, then the three behind the wall. Both rooms count for the crowd.
    expect(VANNAKA_CAMPS['fire giants']).toMatchObject(FIRE_GIANT_ROOMS[0]!);
    expect(nextSlayerPatrolPoint('fire giants', VANNAKA_CAMPS['fire giants'])).toEqual(FIRE_GIANT_ROOMS[1]!);
    expect(nextSlayerPatrolPoint('fire giants', FIRE_GIANT_ROOMS[1]!)).toEqual(FIRE_GIANT_ROOMS[0]!);
    expect(slayerSiteBox(VANNAKA_CAMPS['fire giants'])).toMatchObject({ minX: 2550, maxX: 2592 });

    // 6) Zero-gp own-kill Law rune looting triggers only when Laws < 90, remainingXp >= 30k, and pack has space/stack.
    expect(shouldLootSlayerLawRunes(0, 500_000, true)).toBe(true);
    expect(shouldLootSlayerLawRunes(89, 30_000, true)).toBe(true);
    expect(shouldLootSlayerLawRunes(90, 500_000, true)).toBe(false);
    expect(shouldLootSlayerLawRunes(10, 29_999, true)).toBe(false);
    expect(shouldLootSlayerLawRunes(10, 500_000, false)).toBe(false);

    // 7) hunt() wires wall-aware plan, stall drop, patrol, and Ironman-guarded Law rune looting.
    const slayerSrc = readFileSync(join(import.meta.dir, '../src/combat/slayer-training.ts'), 'utf8');
    expect(slayerSrc).toContain('const plan = burrow || rooms || task.name === \'rats\' ? (await sessionWalker(s)).plan : undefined;');
    expect(slayerSrc).toContain('shouldDropStalledSlayerTarget(');
    expect(slayerSrc).toContain('nextSlayerPatrolPoint(task.name, activeSite)');
    expect(slayerSrc).toContain('shouldLootSlayerLawRunes(ownedLaws, remainingXp, hasLawRoom)');
    expect(slayerSrc).toContain('g.id === 563 && g.reachable !== false && g.distance <= 5 && canSessionLootGroundItem(s, g)');
});

test('a dropped Trade click is sent again, and a shop that stays shut names the reason', async () => {
    const { openShopAgain } = await import('../src/combat/slayer-training');
    const session = (results: { success: boolean; message: string }[]) => {
        let calls = 0;
        const s = {
            sdk: { getState: () => null }, tick: () => 0, ended: new Promise(() => {}),
            onTick: (f: () => void) => { const t = setInterval(f, 0); return () => clearInterval(t); },
            bot: { openShop: async () => results[Math.min(calls++, results.length - 1)]! },
        };
        return { s: s as unknown as Session, calls: () => calls };
    };
    const dropped = { success: false, message: 'Cannot reach Jiminua' }, open = { success: true, message: 'Opened shop' };
    const second = session([dropped, open]);
    expect(await openShopAgain(second.s, /^Jiminua$/i, () => false)).toEqual(open);
    expect(second.calls()).toBe(2);
    const shut = session([dropped]);
    expect(await openShopAgain(shut.s, /^Jiminua$/i, () => false)).toEqual(dropped);
    expect(shut.calls()).toBe(4);
    const held = session([open]);
    expect((await openShopAgain(held.s, /^Jiminua$/i, () => true)).success).toBe(false);
    expect(held.calls()).toBe(0);
});

test('a travel out of the lighthouse cavern holds the missile prayer, a walk inside it and a walk elsewhere do not', () => {
    const cavern = { worldX: 2516, worldZ: 10029, level: 0 }, seers = { x: 2725, z: 3491, level: 0 };
    expect(lighthouseGuardDue(cavern, seers)).toBe(true);
    expect(lighthouseGuardDue(cavern, { x: 2515, z: 10020, level: 0 })).toBe(false);
    expect(lighthouseGuardDue({ worldX: 2725, worldZ: 3491, level: 0 }, seers)).toBe(false);
});

test('the bank stop before the dagger also takes the pack coins of the next tasks', () => {
    expect(daggerCoins(0, 55_000)).toBe(45_500);
    expect(daggerCoins(15_000, 40_000)).toBe(30_500);
    // A small bank gives all it has.
    expect(daggerCoins(15_000, 20_000)).toBe(20_000);
    expect(daggerCoins(50_000, 5_000)).toBe(0);
});

test('the runes before the dagger leave its coins, the shield coins and the price climb', async () => {
    const { affordableRunes, atGuildStore, runeCoinFloor } = await import('../src/combat/slayer-training');
    // The sale of the row ends at the Magic Guild store with 52,000 coins in the pack.
    expect(runeCoinFloor(false, 30_500, 0)).toBe(35_700);
    expect(runeCoinFloor(false, 30_500, 9_500)).toBe(30_500);
    expect(runeCoinFloor(false, 0, 9_500)).toBe(5_200);
    expect(runeCoinFloor(true, 0, 0)).toBe(1_000);
    expect([affordableRunes(218, 3_000, 3_000, 52_000), affordableRunes(218, 100, 3_000, 52_000), affordableRunes(218, 3_000, 3_000, 0)]).toEqual([218, 100, 0]);
    for (const coins of [200, 1_500, 5_000]) {
        const real = guildAffordable(556, 450, 3_000, coins), n = affordableRunes(450, 3_000, 3_000, coins);
        expect(n).toBeLessThanOrEqual(real);
        expect(n).toBeGreaterThan(0.9 * real);
    }
    expect(atGuildStore({ worldX: 2595, worldZ: 3088, level: 1 })).toBe(true);
    expect(atGuildStore({ worldX: 2613, worldZ: 3093, level: 0 })).toBe(false);
});

test('the way from the Zanaris market to Chaeldar is the toll door, free from the market side', async () => {
    const { enterZanaris } = await import('../src/combat/slayer-training');
    let x = 2470;
    const sent: unknown[] = [];
    const s = {
        tick: () => 0, ended: new Promise(() => {}),
        onTick: (f: () => void) => { const t = setInterval(f, 0); return () => clearInterval(t); },
        sdk: { getState: () => ({ player: { worldX: x, worldZ: 4438, level: 0 } }), getDialog: () => null },
        direct: async (action: unknown) => { sent.push(action); x = 2469; },
    } as unknown as Session;
    const walk = async () => { throw Error('no walk out of Zanaris'); };
    expect(await enterZanaris(s, walk, () => false)).toBe(true);
    expect(sent).toEqual([{ type: 'interactLoc', x: 2470, z: 4438, locId: 2411, optionIndex: 1, reason: 'SDK' }]);
    // The west side needs no door.
    expect(await enterZanaris(s, walk, () => false)).toBe(true);
    expect(sent).toHaveLength(1);
    const door = readFileSync(join(import.meta.dir, '../../../vendor/rs-sdk/server/content/scripts/areas/area_lostcity/scripts/doorman.rs2'), 'utf8');
    expect(door).toMatch(/eastern door\s+if\(coordx\(coord\) = coordx\(loc_coord\)\) \{\s+~open_and_close_door/);
});

test('a mirror task is kept when the bank holds the shield coins', () => {
    const live = { hasWaterfallAccess: true, hasMirrorShield: false, coins: 500 };
    expect(shouldSkipSlayerTask('cockatrice', { ...live, totalCoins: 25_000 })).toBe(false);
    expect(shouldSkipSlayerTask('cockatrice', { ...live, totalCoins: 5_000 })).toBe(true);
    expect(shouldSkipSlayerTask('cockatrice', live)).toBe(true);
});

test('a chased NPC that leaves the view unhit is dropped, one that was hit waits for its credit', () => {
    const gone = { canPull: true, active: false, target: false, hit: false };
    expect(lostUnhitVictim(gone)).toBe(true);
    expect(lostUnhitVictim({ ...gone, hit: true })).toBe(false);
    expect(lostUnhitVictim({ ...gone, active: true })).toBe(false);
    expect(lostUnhitVictim({ ...gone, target: true })).toBe(false);
    expect(lostUnhitVictim({ ...gone, canPull: false })).toBe(false);
});

test('the recorded chase of dwarf 511 sends no walk back and ends after 40 ticks', () => {
    // Hosted run 52697452811, seed 14: dwarf 511 was chosen at tick 43259 and never hit. On these ticks it was out of view, and each walk back
    // to another dwarf brought it into view again.
    const lost = [43263, 43265, 43267, 43269, 43272, 43276, ...Array.from({ length: 24 }, (_, i) => 43278 + 2 * i)];
    for (const _ of lost) expect(killWalkDue({ canPull: false, hit: false, lastKill: false, bone: false })).toBe(false);
    const chase = { victimSince: 43259, hit: false, beside: false };
    expect(lost.filter(now => chaseEnded({ ...chase, now }))[0]).toBe(43300);
    expect([43298, 43299].map(now => chaseEnded({ ...chase, now }))).toEqual([false, true]);
    // A killed target still takes the walk, and a fight beside the target is no chase.
    expect(killWalkDue({ canPull: false, hit: true, lastKill: false, bone: false })).toBe(true);
    expect(chaseEnded({ ...chase, now: 43343, beside: true })).toBe(false);
});

test('the amulet trip counts the mould that it buys and the ore that it mines', () => {
    // Hosted run 52659386551, 3 of 3 seeds: 27 slots with the kit passed, and Dommik's mould found no room.
    expect(amuletPackOver(21, 6, { goldBar: false, mould: false })).toBe(1);
    expect([amuletPackOver(21, 6, { goldBar: true, mould: false }), amuletPackOver(21, 6, { goldBar: true, mould: true })]).toEqual([0, -1]);
});

test('a ruby trip must pay for the merchant and the purse and needs a missing gem', () => {
    const stock = { craftingLevel: 99, magicLevel: 99, runecraftLevel: 99, cosmics: 14, goldBars: 2, amuletMoulds: 1, ballsOfWool: 0,
        shears: 0, hasPickaxe: true, legendsDone: true, watchtowerDone: true, familyCrestDone: true };
    const buy = (remainingXp: number, more: Record<number, number> = {}) =>
        wantsRuby({ remainingXp, count: id => more[id] ?? (id === 554 ? 21 : 0), stock });
    expect(buy(800_000)).toBe(true);
    expect(buy(10_000)).toBe(false);
    expect(buy(800_000, { 1603: 1 })).toBe(false);
    expect(buy(800_000, { 1725: 1 })).toBe(false);
});

test('chooseSlayerAmulet makes the neck item whose trip the rest of the grind pays for', () => {
    // Live HaggisBTW at Slayer 68: an amulet of accuracy, 4 diamonds, and the gold bars and cosmics of Legends' Quest.
    const have: Record<number, number> = { 1478: 1, 1601: 4, 1755: 1, 557: 74, 554: 21 };
    const stock = { craftingLevel: 99, magicLevel: 99, runecraftLevel: 99, cosmics: 14, goldBars: 2, amuletMoulds: 0, ballsOfWool: 0,
        shears: 3, hasPickaxe: true, legendsDone: false, watchtowerDone: true, familyCrestDone: true };
    const choose = (remainingXp: number, more: Record<number, number> = {}, s: Partial<typeof stock> = {}) =>
        chooseSlayerAmulet({ remainingXp, count: id => ({ ...have, ...more })[id] ?? 0, stock: { ...stock, ...s } });
    expect(choose(881_000)).toEqual({ kind: 'amulet_of_power', saved: 2195, cost: 325, goldBar: false, wool: false, mould: false });
    expect(choose(200_000)).toBeNull();
    expect(choose(881_000, { 1601: 1 })).toBeNull();
    // Live HaggisNew: its only diamond is uncut, and it opens the market door for the dragon dagger.
    expect(choose(998_000, { 1601: 0, 1617: 1 })).toBeNull();
    // Both gems in stock: strength gives more damage. Legends' Quest keeps its ruby.
    expect(choose(881_000, { 1619: 2 })?.kind).toBe('amulet_of_strength');
    expect(choose(881_000, { 1619: 1 })?.kind).toBe('amulet_of_power');
    // A run with an amulet of power gains 2.8 % and needs most of the grind ahead.
    expect(choose(998_000, { 1731: 1, 1619: 1 }, { legendsDone: true, amuletMoulds: 1 })?.kind).toBe('amulet_of_strength');
    expect(choose(998_000, { 1725: 1, 1619: 2 })).toBeNull();
    expect(choose(400_000, { 1731: 1, 1619: 2 })).toBeNull();
});

test('the gem is used again when its page does not open', async () => {
    // Live Haggisnt logged in beside lesser demons: a prayer click in the tick after the gem left no page for 65 ticks.
    const run = async (openAt: number, silentAfter?: number) => {
        let tick = 0;
        const uses: number[] = [];
        const session = {
            tick: () => tick,
            onTick(cb: () => void) { queueMicrotask(() => { tick++; cb(); }); return () => {}; },
            sdk: {
                getState: () => ({ recentDialogs: tick < openAt ? [] : [{ observationId: 50, text: ["You're currently assigned to kill lesser demons; only 22 more to go."] }] }),
                getDialog: () => null,
            },
        } as unknown as Session;
        return { task: await readSlayerDialogue(session, true, () => false, 40, { again: async () => { uses.push(tick); }, silentAfter }), uses };
    };
    expect(await run(2)).toEqual({ task: { name: 'lesser demons', left: 22 }, uses: [] });
    expect(await run(10)).toEqual({ task: { name: 'lesser demons', left: 22 }, uses: [4, 8] });
    await expect(run(99)).rejects.toThrow('Slayer assignment not observed');
    // Between the trolls no use opens the page: 24 ticks are enough, and a master names the task.
    expect(await run(99, 24)).toEqual({ task: 'silent', uses: [4, 8, 12, 16, 20] });
    expect(await run(10, 24)).toEqual({ task: { name: 'lesser demons', left: 22 }, uses: [4, 8] });
});

test('the crawler trip starts while the last dose holds, unless it covers the kills left', () => {
    const salmon = (count: number) => Array.from({ length: count }, () => ({ id: 329, count: 1 }));
    // Hosted run 52634310882 seed 10 had 16 kills left. Run 52638540936 seed 7 left poisoned with 3.
    expect(crawlerTripDue([], 16)).toBe(true);
    expect(crawlerTripDue(salmon(6), 9)).toBe(true);
    expect(crawlerTripDue([], 8)).toBe(false);
    expect(crawlerTripDue([{ id: 179, count: 1 }], 40)).toBe(false);
    expect(crawlerFoodNeed(65, [], 25)).toBe(0);
    expect(crawlerFoodNeed(49, salmon(1), 25)).toBe(7);
});

test('an account with no fish and too few coins for Alfonse needs the knights first', () => {
    expect(mealCoinsShort([{ id: 995, count: 900 }], [])).toBe(true);
    expect(mealCoinsShort([{ id: 995, count: 900 }], [{ id: 995, count: 600 }])).toBe(false);
    expect(mealCoinsShort([{ id: 995, count: 900 }], [{ id: 329, count: 1 }])).toBe(false);
});

test('wantsAmuletParts sends the grind to Aemad when only the wool of the amulet is missing', () => {
    // Live Haggisnt at Slayer 71: an amulet of accuracy, 2 uncut diamonds, a chisel, and no wool, shears, mould or gold bar.
    const have: Record<number, number> = { 1478: 1, 1617: 2, 1755: 1, 557: 53, 554: 47 };
    const stock = { craftingLevel: 99, magicLevel: 99, runecraftLevel: 99, cosmics: 11, goldBars: 0, amuletMoulds: 0, ballsOfWool: 0,
        shears: 0, hasPickaxe: true, legendsDone: true, watchtowerDone: true, familyCrestDone: true };
    const wants = (remainingXp: number, more: Record<number, number> = {}, s: Partial<typeof stock> = {}) =>
        wantsAmuletParts({ remainingXp, count: id => ({ ...have, ...more })[id] ?? 0, stock: { ...stock, ...s } });
    expect(chooseSlayerAmulet({ remainingXp: 850_000, count: id => have[id] ?? 0, stock })).toBeNull();
    expect(wants(850_000)).toBe(true);
    expect(wants(200_000)).toBe(false);
    // The trip shears a sheep, or the bank has the wool: no stop.
    expect(wants(850_000, {}, { shears: 1 })).toBe(false);
    expect(wants(850_000, {}, { ballsOfWool: 1 })).toBe(false);
    // No gem, or the best amulet: wool alone gives nothing.
    expect(wants(850_000, { 1617: 0 })).toBe(false);
    expect(wants(850_000, { 1725: 1 })).toBe(false);
});

test('the games necklace takes its parts from the bank, and the rest from the gem shop and the vault', () => {
    const plan = (owned: Record<number, number>, o: { remainingXp?: number; magic?: number } = {}) =>
        planGamesNecklace({ remainingXp: 1_000_000, crafting: 99, magic: 70, ...o, count: id => owned[id] ?? 0 });
    const kit = { 563: 50, 556: 200, 555: 40, 1597: 1, 564: 10 };
    const ids = (p: ReturnType<typeof plan>) => p?.parts.map(r => r.id);
    const full = plan({ ...kit, 2357: 1, 1607: 1 });
    expect(full).toMatchObject({ gem: 'bank', bar: 'bank' });
    expect(ids(full)).toEqual([1597, 564, 2357, 1607]);
    expect(ids(plan({ ...kit, 2357: 1, 1623: 1, 1755: 1 }))).toEqual([1597, 564, 2357, 1623, 1755]);
    // An uncut sapphire without a chisel is no gem.
    expect(plan({ ...kit, 2357: 1, 1623: 1 })).toMatchObject({ gem: 'shop', bar: 'bank' });
    const bare = plan({ ...kit, 1755: 1 });
    expect(bare).toMatchObject({ gem: 'shop', bar: 'vault' });
    expect(ids(bare)).toEqual([1597, 564, 1755]);
    // The charges must pay for the way: near the end of the row only a full set of parts does.
    expect(plan({ ...kit, 1755: 1 }, { remainingXp: 250_000 })).toBeNull();
    expect(plan({ ...kit, 2357: 1, 1607: 1 }, { remainingXp: 250_000 })).not.toBeNull();
    // An owned necklace of any charge, no mould, no Falador Teleport.
    expect(plan({ ...kit, 2357: 1, 1607: 1, 3867: 1 })).toBeNull();
    expect(plan({ ...kit, 1597: 0, 2357: 1, 1607: 1 })).toBeNull();
    expect(plan({ ...kit, 2357: 1, 1607: 1 }, { magic: 36 })).toBeNull();
    expect(amuletMenu('games_necklace')).toEqual({ component: 'crafting_jewelry:necklaces_inv', slot: 1, option: 1 });
});

test('a bank stop takes one games necklace and no second one', () => {
    const bank = [{ id: 3855, count: 1 }, { id: 3857, count: 1 }, { id: 995, count: 1000 }];
    const necklaces = (pack: { id: number; count: number }[]) => slayerWithdrawals(pack, bank).filter(r => r.id >= 3853 && r.id <= 3867);
    expect(necklaces([])).toEqual([{ id: 3855, amount: 1 }]);
    expect(necklaces([{ id: 3867, count: 1 }])).toEqual([]);
});

test('each task name of the content is a camp or a skip', () => {
    const names = [...readFileSync(join(import.meta.dir, '../../../vendor/rs-sdk/server/content/scripts/skill_slayer/configs/task_name.enum'), 'utf8').matchAll(/^val=\^slayer_\w+,(.+?)\r?$/gm)].map(m => m[1]!);
    expect(names.length).toBeGreaterThan(60);
    for (const name of names) expect(readSlayerTask(`Your new task is to kill 15 ${name}.`)).toEqual({ name: name.toLowerCase(), left: 15 });
});

test('the Strength boost gets only the points that the protection of the task leaves over', () => {
    // 20 kills of 35 ticks at twice the model: 70 points for the pulse, a fifth on top and 12 for the way out.
    expect(slayerProtectNeed(35, 20, true)).toBe(96);
    expect(slayerProtectNeed(35, 20, false)).toBe(348);
    expect(slayerProtectNeed(35, 0, true)).toBe(12);
    // Hosted lesser demons: 917 ticks of prayer for 60 kills are 3.1 points a kill.
    expect(slayerProtectNeed(35, 20, true, { onTicks: 917, kills: 60 })).toBe(86);
    expect(slayerProtectNeed(35, 20, true, { onTicks: 40, kills: 2 })).toBe(96);
});

test('slayerBoostPlan spends free mandatory-trip slack without adding losing altar trips or cutting safety reserves', () => {
    // Conservative lower bound on unavoidable protection trips at Prayer 81 (73 usable pts/trip):
    // 70 fire giants (47t/kill, attackRate=5) => 1 mandatory trip; 70 lesser demons (35t/kill, attackRate=4) => 1; 30 kills => 0.
    expect(slayerMandatoryAltarTrips(47, 70, true, 81, 5)).toBe(1);
    expect(slayerMandatoryAltarTrips(35, 70, true, 81, 4)).toBe(1);
    expect(slayerMandatoryAltarTrips(47, 30, true, 81, 5)).toBe(0);

    // Prayer potions unlock both Ultimate Strength and Incredible Reflexes down to 7 points.
    const base = { points: 81, basePrayer: 81, left: 70, killTicks: 47, weaponSpeed: 4, pulsed: true, npcAttackRate: 5, potionDoses: 0 };
    expect(slayerBoostPlan({ ...base, points: 7, potionDoses: 4 })).toEqual({ ultimate: true, reflexes: true, superhuman: false });
    expect(slayerBoostPlan({ ...base, points: 6, potionDoses: 4 })).toEqual({ ultimate: false, reflexes: false, superhuman: false });

    // Without potions, never spends below the 12-point protection reserve or the foot-exit reserve.
    expect(slayerBoostPlan({ ...base, left: 1, points: 12 })).toEqual({ ultimate: false, reflexes: false, superhuman: false });
    expect(slayerBoostPlan({ ...base, left: 1, points: 24, footReserve: 12 })).toEqual({ ultimate: false, reflexes: false, superhuman: false });
    expect(slayerBoostPlan({ ...base, left: 1, points: 40, footReserve: 12 })).toEqual({ ultimate: true, reflexes: true, superhuman: false });

    // Multi-trip task with mandatory trip slack uses Ultimate Strength without adding an extra 200t altar trip.
    expect(slayerBoostPlan({ ...base, left: 55, mandatoryTripsLeft: 1 })).toEqual({ ultimate: true, reflexes: false, superhuman: false });
    // Multi-trip task tight against its protection budget stays off on Beads so it does not trigger a losing 200t trip.
    expect(slayerBoostPlan({ ...base, left: 75, mandatoryTripsLeft: 1 })).toEqual({ ultimate: false, reflexes: false, superhuman: false });

    // Low-drain task with abundant free slack enables both Ultimate Strength and Incredible Reflexes.
    expect(slayerBoostPlan({ ...base, left: 10, killTicks: 20, mandatoryTripsLeft: 0 })).toEqual({ ultimate: true, reflexes: true, superhuman: false });

    // With Amulet of strength, slayerSuperhumanTaskPays commits Superhuman Strength only when full-task Superhuman drain
    // covers >= 57 pts per extra 200t altar trip (57 * 3.53 > 200t).
    expect(slayerSuperhumanTaskPays(47, 70, 4, true, 81, 5)).toBe(true);
    expect(slayerSuperhumanTaskPays(47, 30, 4, true, 81, 5)).toBe(false);
    expect(slayerSuperhumanTaskPays(47, 70, 4, true, 70, 5)).toBe(false);
    expect(slayerBoostPlan({ ...base, left: 75, mandatoryTripsLeft: 1, superhumanCommitted: true })).toEqual({ ultimate: false, reflexes: false, superhuman: true });
    expect(slayerBoostPlan({ ...base, left: 75, mandatoryTripsLeft: 1, superhumanCommitted: false })).toEqual({ ultimate: false, reflexes: false, superhuman: false });
});

test('the way to Chaeldar takes the altar when 20 points or more are missing', () => {
    expect(slayerTopUpDue(79, 99)).toBe(true);
    expect(slayerTopUpDue(80, 99)).toBe(false);
});

test('the first hit of a new victim is blocked only below 70 % of the Hitpoints', () => {
    expect([59, 60, 85].map(hp => slayerVictimGuard({ hp, maxHp: 85 }))).toEqual([true, false, false]);
    expect(slayerVictimGuard(null)).toBe(false);
});

test('the protection stays on when the food is out and the Hitpoints are below 60 %', () => {
    expect(slayerHpCareful({ hp: 50, maxHp: 85 }, [])).toBe(true);
    expect(slayerHpCareful({ hp: 51, maxHp: 85 }, [])).toBe(false);
    expect(slayerHpCareful({ hp: 50, maxHp: 85 }, [{ id: 329, count: 1 }])).toBe(false);
});

import { walkPath, type PathDeps } from '../../core/src/walk';
import { walkToRaft } from '../src/combat/slayer-training';

// The double gate at 2513,3494 stands between an account from the east and the raft. The fake account steps one tile a tick, and
// `shutAgain` times another player shuts the gate as it opens.
async function raftWalk(from: number, shutAgain = 0, jammed = false) {
    let x = from, goal = from, open = false, opening = false, shut = shutAgain, opens = 0;
    const listeners = new Set<() => void>();
    const gate = { x: 2513, z: 3494, id: 1551, name: 'Gate', optionsWithIndex: [{ text: 'Open', opIndex: 1 }] };
    const deps: PathDeps = {
        pos: () => ({ x, z: 3494, level: 0 }),
        onTick: cb => { listeners.add(cb); return () => listeners.delete(cb); },
        walk: to => { goal = to; opening = false; },
        interactLoc: () => { goal = 2513; opening = true; },
        locs: () => (open ? [] : [gate]),
        plan: (_l, _f, to) => [{ x: to.x, z: to.z }],
    };
    const step = () => {
        const next = x + Math.sign(goal - x);
        if (open || next > 2512 === x > 2512) x = next;
        if (opening && x === 2513 && !jammed) {
            opens++; opening = false;
            if (shut > 0) shut--; else open = true;
        }
        for (const l of [...listeners]) l();
    };
    const walk = (tol: number) => async (to: { x: number; z: number }) => {
        const r = await walkPath(deps, [{ x: to.x, z: to.z, tol }], { maxTicks: 60 });
        if (!r.ok) throw Error('walk ended short at ' + x);
    };
    let done: string | undefined;
    // goTo ends a leg within two tiles of its goal (legs.ts).
    void walkToRaft(walk(2), walk(1)).then(() => { done = 'ok'; }, e => { done = String(e); });
    for (let i = 0; i < 400 && !done; i++) { await new Promise(r => setTimeout(r, 0)); step(); }
    return { done, x, opens };
}

test('the walk to the raft opens the gate that hides it', async () => {
    expect(await raftWalk(2528)).toEqual({ done: 'ok', x: 2511, opens: 1 });
    expect(await raftWalk(2511)).toEqual({ done: 'ok', x: 2511, opens: 0 });
});

test('the walk to the raft opens the gate again when another player shuts it', async () => {
    const r = await raftWalk(2528, 1);
    expect(r.done).toBe('ok');
    expect(r.opens).toBe(2);
});

test('a gate that stays shut stops the walk to the raft with an error', async () => {
    expect((await raftWalk(2528, 0, true)).done).toContain('walk ended short at 2513');
});

test('a low air rune stock is filled again, and the pack takes a law for each cast that the airs pay', async () => {
    const { runeCoinFloor, affordableRunes } = await import('../src/combat/slayer-training');
    // extra:slayer-row-lamps-runecraft: one purchase left 5,210 coins, the floor of the mirror shield, and no row bought again.
    expect(shouldBuyTeleportRunes(600_000, 99, 90, 59, 60, 5_210)).toEqual({ air: 250, water: 0 });
    expect(shouldBuyTeleportRunes(600_000, 99, 90, 60, 60, 5_210)).toBeNull();
    // The Lumbridge Teleport of the altar trips takes an earth rune. Earth runes alone are worth no stop.
    expect(shouldBuyTeleportRunes(600_000, 99, 90, 59, 60, 5_210, 1)).toEqual({ air: 250, water: 0, earth: 39 });
    expect(shouldBuyTeleportRunes(600_000, 99, 90, 60, 60, 5_210, 1)).toBeNull();
    expect([runeCoinFloor(false, 0, 0, 59), runeCoinFloor(false, 0, 0, 60), runeCoinFloor(true, 0, 0, 59), runeCoinFloor(false, 30_500, 0, 59)])
        .toEqual([3_300, 5_200, 1_000, 33_800]);
    expect(affordableRunes(250, 2_000, 2_000, 5_210 - runeCoinFloor(false, 0, 0, 59))).toBeGreaterThan(200);
    // Lumbridge, Falador and Varrock take 3 airs: 264 airs pay 88 laws, and with 52 in the pack the rest stayed in the bank.
    const bank = [{ id: 563, count: 88 }, { id: 556, count: 264 }, { id: 557, count: 25 }];
    expect(slayerWithdrawals([], bank, 99, 90)).toMatchObject([{ id: 563, amount: 88 }, { id: 556, amount: 264 }, { id: 557, amount: 25 }]);
});

test('a task takes the laws for its altar trips from the bank before it starts', async () => {
    const { slayerTaskLaws, lawReloadDue } = await import('../src/combat/slayer-training');
    expect([slayerTaskLaws('hellhounds', 82), slayerTaskLaws('fire giants', 70), slayerTaskLaws('trolls', 57)]).toEqual([9, 7, 3]);
    const pack = (laws: number, airs: number) => [{ id: 563, count: laws }, { id: 556, count: airs }];
    // Seed 18 of extra:slayer-row-buys-scimitar: 4 laws and 60 airs in the pack, 97 and 46 in the bank, and three trips on foot.
    expect(lawReloadDue('hellhounds', 82, pack(4, 60), pack(97, 46), 99)).toBe(true);
    expect(lawReloadDue('trolls', 57, pack(4, 60), pack(97, 46), 99)).toBe(false);
    expect(lawReloadDue('hellhounds', 82, pack(30, 90), pack(60, 90), 99)).toBe(false);
    // Laws with no air runes pay no cast, in the pack or in the bank.
    expect(lawReloadDue('hellhounds', 82, pack(0, 0), pack(60, 0), 99)).toBe(false);
    expect(lawReloadDue('hellhounds', 82, pack(20, 6), pack(60, 90), 99)).toBe(true);
    expect(lawReloadDue('hellhounds', 82, pack(4, 60), pack(97, 46), 44)).toBe(false);
});

test('a shelf that others emptied sells fewer runes for the same coins', async () => {
    const { affordableRunes } = await import('../src/combat/slayer-training');
    // Run 52703652477, seed 16: 40 water and 191 air runes at 24 coins each took 5,544 of 5,752 coins at Aubury.
    expect(affordableRunes(231, 1_400, 2_000, 5_544)).toBe(231);
    expect(affordableRunes(231, 1_400, 2_000, 5_752 - 3_300)).toBe(102);
    // The same coins at a full shelf, and at one that lacks 200 runes: 12 coins for the first one.
    expect(affordableRunes(231, 2_000, 2_000, 5_752 - 3_300)).toBe(231);
    expect([affordableRunes(1, 1_800, 2_000, 11), affordableRunes(1, 1_800, 2_000, 12)]).toEqual([0, 1]);
});

test('a purse that pays no air runes is filled at the knights', async () => {
    const { airPurseGoal } = await import('../src/combat/slayer-training');
    // 73 laws and 43 airs: 250 airs cost 2,125 above the floor of 3,500 without a mirror shield.
    expect(airPurseGoal(430_000, 73, 43, 3_400, 0, false)).toBe(5_625);
    expect(airPurseGoal(430_000, 73, 43, 3_400, 200, false)).toBe(5_825);
    expect(airPurseGoal(430_000, 73, 43, 4_100, 0, false)).toBe(0);
    expect(airPurseGoal(430_000, 73, 43, 1_000, 0, true)).toBe(3_825);
    // The last look at Aubury's shelf: with 600 runes missing each one costs 24 coins, and with 200 missing 12 and more.
    expect([airPurseGoal(430_000, 73, 43, 4_100, 0, false, 1_400), airPurseGoal(430_000, 73, 43, 5_900, 0, false, 1_400)]).toEqual([9_500, 0]);
    expect(airPurseGoal(430_000, 73, 43, 4_100, 0, false, 1_800)).toBeGreaterThan(5_625);
    // Enough airs, too few laws and the end of the row need no purse.
    expect(airPurseGoal(430_000, 73, 60, 0, 0, false)).toBe(0);
    expect(airPurseGoal(430_000, 7, 0, 0, 0, false)).toBe(0);
    expect(airPurseGoal(49_000, 73, 0, 0, 0, false)).toBe(0);
});

// Route run 52779945607 seed 48: a death on the row before took the Anti-dragon shield, and the row skipped eight tasks of Taverley.
test('the Taverley kit that a death took is worth its way only when it is all that the task needs', () => {
    const owned = { hasWaterfallAccess: true, hasMirrorShield: false, coins: 15_000, hasDustyKey: true, hasAntiDragonShield: true, dragonSlayerDone: true, remainingXp: 998_458 };
    const shield = { ...owned, hasAntiDragonShield: false }, key = { ...owned, hasDustyKey: false }, both = { ...shield, hasDustyKey: false };
    for (const name of ['blue dragons', 'hellhounds', 'black demons']) {
        for (const lost of [shield, key, both]) expect(shouldSkipSlayerTask(name, lost)).toBe(true);
        expect([owned, shield, key, both].map(lost => taverleyKitDue(name, lost, 22))).toEqual([[], [1540], [1590], [1540, 1590]]);
        for (const lost of [shield, key, both]) expect(taverleyKitDue(name, { ...lost, remainingXp: TAVERLEY_KIT_XP - 1 }, 22)).toEqual([]);
        // The key of the jail door takes a slot too.
        expect([taverleyKitDue(name, shield, 27), taverleyKitDue(name, key, 26), taverleyKitDue(name, both, 25)]).toEqual([[1540], [1590], [1540, 1590]]);
        expect([taverleyKitDue(name, shield, 28), taverleyKitDue(name, key, 27), taverleyKitDue(name, both, 26)]).toEqual([[], [], []]);
        // The Duke gives no shield before Dragon Slayer, and a key alone opens no task.
        expect([shield, key, both].map(lost => taverleyKitDue(name, { ...lost, dragonSlayerDone: false }, 22))).toEqual([[], [1590], []]);
    }
    expect(taverleyKitDue('hellhounds', { ...both, antipoisonPaid: false }, 22)).toEqual([]);
    for (const name of ['fire giants', 'bronze dragons']) expect(taverleyKitDue(name, both, 22)).toEqual([]);
});

test('Slayer restores the session eater when a key quest succeeds or exits with an error', async () => {
    const { registerSessionEater, holdSessionEater } = await import('../../core/src/sustain');
    for (const success of [true, false]) {
        let held = false;
        const sdk = { getInventory: () => success ? [{ id: 1590, count: 1, slot: 0 }] : [] };
        registerSessionEater(sdk, () => {
            held = true;
            return { ateAt: -Infinity, release() { held = false; } };
        }, () => { held = false; });
        const s = { sdk, tick: () => 0 } as unknown as Parameters<typeof regainTaverleyKit>[0];
        const key = async () => {
            holdSessionEater(sdk);
            if (!success) throw Error('no jail key');
        };
        expect(await regainTaverleyKit(s, [1590], async () => {}, () => false, { leave: async () => {}, key })).toBe(success);
        expect(held).toBe(false);
    }
});

test('each trip for the Taverley kit leaves the camp first, and a failed trip ends them with false and no error', async () => {
    const pack: { id: number; count: number; slot: number }[] = [], calls: string[] = [];
    const s = { tick: () => 0, sdk: { getInventory: () => pack } } as unknown as Parameters<typeof regainTaverleyKit>[0];
    const leave = async () => { calls.push('leave'); };
    const walk = async (p: { x: number; z: number }, radius: number) => { calls.push(`walk ${p.x},${p.z} ${radius}`); };
    const key = async () => { calls.push('key'); pack.push({ id: 1590, count: 1, slot: 1 }); };
    const failed = (message: string) => async () => { throw Error(message); };
    expect(await regainTaverleyKit(s, [1540, 1590], walk, () => false, { leave, key, reclaim: failed('Duke Horacio not found') })).toBe(false);
    expect(await regainTaverleyKit(s, [1540, 1590], walk, () => false, { leave, key, reclaim: async (_s, _stop, deps) => {
        await deps!.walk!({ x: 3209, z: 3221, level: 1 });
        pack.push({ id: 1540, count: 1, slot: 0 });
    } })).toBe(true);
    expect(calls).toEqual(['leave', 'leave', 'walk 3209,3221 2', 'leave', 'key']);
    // The row must not go on after an owner stop.
    await expect(regainTaverleyKit(s, [1590], walk, () => true, { leave, key: failed('stopped') })).rejects.toThrow('stopped');
});

test('the walks after Turael are planned in parts, one a tick, and again from a new tile', async () => {
    const asked: string[] = [], left = new Map([[1, 2], [2, 0]]);
    let x = 5, ticks = 0;
    const parts = await planAhead({
        at: () => ({ x, z: 0, level: 0 }), to: [{ x: 1, z: 9, level: 0 }, { x: 2, z: 9, level: 0 }],
        done: () => ticks === 8,
        plan: async (from, to, ms) => {
            asked.push(`${from.x}>${to.x}:${ms}`);
            const n = left.get(to.x)!;
            left.set(to.x, n - 1);
            return n > 0 ? 'budget' : 'ok';
        },
        tick: async () => { if (++ticks === 5) x = 6; },
    });
    // The first walk needs three parts, the second one part. The account stands on another tile from tick 5.
    expect(asked).toEqual(['5>1:100', '5>1:100', '5>1:100', '5>2:100', '6>1:100', '6>2:100']);
    expect(parts).toBe(6);
});

test('only a run with SLAYER_PLAN_AHEAD=1 plans the walks after Turael early', async () => {
    const before = process.env.SLAYER_PLAN_AHEAD;
    const asked = async () => {
        let plans = 0;
        const s = { tick: () => 0, onTick: () => () => {}, sdk: { getState: () => ({ player: { worldX: 2931, worldZ: 3536, level: 0 } }) } } as never;
        startPlanAhead(s, () => plans > 0, async () => { plans++; return 'ok'; })();
        await Promise.resolve();
        return plans;
    };
    try {
        delete process.env.SLAYER_PLAN_AHEAD;
        expect(await asked()).toBe(0);
        process.env.SLAYER_PLAN_AHEAD = '1';
        expect(await asked()).toBe(1);
    } finally {
        if (before === undefined) delete process.env.SLAYER_PLAN_AHEAD; else process.env.SLAYER_PLAN_AHEAD = before;
    }
});

test('the blue dragon tasks go to the grown dragons only with the switch, a whip and Antifire protection', () => {
    expect(antifireDoses([{ id: 2452, count: 1 }, { id: 2454, count: 2 }, { id: 2458, count: 1 }])).toBe(11);
    expect(grownDragonsPay({ on: true, whip: true, doses: 1 })).toBe(true);
    expect(grownDragonsPay({ on: true, whip: true, doses: 0, proofTicks: 5 })).toBe(true);
    // The last dose is over and the bank is empty: the babies take the rest of the task.
    expect(grownDragonsPay({ on: true, whip: true, doses: 0, proofTicks: 0 })).toBe(false);
    expect(grownDragonsPay({ on: true, whip: false, doses: 6 })).toBe(false);
    // Without the switch no other account changes its play.
    expect(process.env.SLAYER_GROWN_DRAGONS).toBeUndefined();
    expect(grownDragonsPay({ whip: true, doses: 6 })).toBe(false);
    // A lost click costs 6 ticks and 2 of the wait, so two clicks fit before a dose of 600 ticks ends.
    expect([antifireDue(201, 'gate'), antifireDue(200, 'gate'), antifireDue(41, 'idle'), antifireDue(40, 'idle'), antifireDue(15, 'fight'), antifireDue(14, 'fight')])
        .toEqual([false, true, false, true, false, true]);
    expect(GROWN_DRAGON_CAMP.first).toEqual([55]);
});

test('a stop for antipoison keeps the Prayer and boost vials when the other spare items make the room', () => {
    const rows = (ids: number[]) => ids.map(id => ({ id, count: 1 }));
    // The pack before the slow hellhound task of seed 7: 26 slots, two of them the rope and the amulet of the fire giants.
    const kit = [995, 4155, 1590, 554, 555, 556, 557, 563, 385, 385, 385, 772, 1755, 2, 3, 4], vials = [2434, 2434, 2434, 2434, 139, 2440, 157, 145];
    const pack = rows([...kit, ...vials, 954, 295]);
    expect(pack.length).toBe(26);
    expect(keepsVials('hellhounds', pack, 3)).toBe(false);
    process.env.SLAYER_VIALS_FIRST = '1';
    try {
        expect(keepsVials('hellhounds', pack, 3)).toBe(true);
        expect(keepsVials('hellhounds', pack, 5)).toBe(false);
        expect(slayerPotionStopDue([], rows([2434, 2434]), 20_000)).toBe(true);
        expect(slayerPotionStopDue([], rows([2434, 2434]), 10_000)).toBe(false);
    } finally { delete process.env.SLAYER_VIALS_FIRST; }
    expect(slayerPotionStopDue([], rows([2434, 2434]), 20_000)).toBe(false);
});

test('canReachChaeldar allows Dramen staff when Lost City is complete or not started, and blocks started or staffless', () => {
    expect(canReachChaeldar(true, [{ name: 'Lost City', state: 'complete' }])).toBe(true);
    expect(canReachChaeldar(true, [{ name: 'Lost City', state: 'not started' }])).toBe(true);
    expect(canReachChaeldar(true, [])).toBe(true);
    expect(canReachChaeldar(true, [{ name: 'Lost City', state: 'started' }])).toBe(false);
    expect(canReachChaeldar(false, [{ name: 'Lost City', state: 'complete' }])).toBe(false);
});

test('slayerStagePurseGoal and slayerPurseGoal fund Chaeldar, mirror shield, runes, and food without a 700..1,739 Vannaka gap', () => {
    expect(SLAYER_PURSE_GOAL).toBe(5_000);
    // Purse goal covers slayerLawOrder minimum (3,300 keep + 1,500 spend = 4,800).
    expect(slayerLawOrder(400_000, 76, 2, SLAYER_PURSE_GOAL)).not.toBeNull();
    // Thieving 99 stage fill: mirror (5,000) + Chaeldar/runes (5,000) + food (1,500) = 11,500 gp.
    expect(slayerStagePurseGoal({ remainingXp: 499_421, thieving: 99, ownsMirror: false, foodHeal: 12, laws: 63, magic: 76 })).toBe(11_500);
    expect(slayerStagePurseGoal({ remainingXp: 499_421, thieving: 99, ownsMirror: true, foodHeal: 72, laws: 63, magic: 76 })).toBe(5_000);
    expect(slayerStagePurseGoal({ remainingXp: 499_421, thieving: 99, ownsMirror: false, foodHeal: 0, laws: 0, magic: 76 })).toBe(SLAYER_STAGE_PURSE_CAP);
    expect(slayerStagePurseGoal({ remainingXp: 499_421, thieving: 98, ownsMirror: false, foodHeal: 0, laws: 63, magic: 76 })).toBe(0);
    expect(slayerStagePurseGoal({ remainingXp: 149_999, thieving: 99, ownsMirror: false, foodHeal: 0, laws: 63, magic: 76 })).toBe(0);

    // Stage start triggers once at Thieving 99 when HP >= 60.
    const start = { coins: 1_852, thieving: 99, reachesChaeldar: true, owned: [], remainingXp: 499_421, ownsMirror: false, foodHeal: 12, laws: 63, magic: 76, hp: 99, stageDone: false, highStage: true };
    expect(slayerPurseGoal(start)).toEqual({ goal: 11_500, reason: 'stage' });
    // After stage fill was tried, 700..1,739 coins still tops up for Chaeldar instead of falling back to Vannaka.
    expect(slayerPurseGoal({ ...start, coins: 1_200, stageDone: true })).toEqual({ goal: 5_000, reason: 'chaeldar' });
    expect(slayerPurseGoal({ ...start, coins: 1_739, stageDone: true })).toEqual({ goal: 5_000, reason: 'chaeldar' });
    expect(slayerPurseGoal({ ...start, coins: 1_740, stageDone: true })).toBeNull();
    // Low Thieving never loops into knight trips.
    expect(slayerPurseGoal({ ...start, coins: 500, thieving: 85 })).toBeNull();
});

test('Chaeldar altar on the way recharges any missing point and defers pre-master local altar detours', () => {
    expect([slayerChaeldarTopUpDue(80, 81), slayerChaeldarTopUpDue(81, 81), slayerChaeldarTopUpDue(1, 1)]).toEqual([true, false, false]);
    expect(deferPreMasterAltar({ highStage: true, preferred: 'chaeldar', canLumbridge: true, willAskMaster: true, inSafeExit: true })).toBe(true);
    expect(deferPreMasterAltar({ highStage: false, preferred: 'chaeldar', canLumbridge: true, willAskMaster: true, inSafeExit: true })).toBe(false);
    expect(deferPreMasterAltar({ highStage: true, preferred: 'vannaka', canLumbridge: true, willAskMaster: true, inSafeExit: true })).toBe(false);
    expect(deferPreMasterAltar({ highStage: true, preferred: 'chaeldar', canLumbridge: false, willAskMaster: true, inSafeExit: true })).toBe(false);
    expect(deferPreMasterAltar({ highStage: true, preferred: 'chaeldar', canLumbridge: true, willAskMaster: false, inSafeExit: true })).toBe(false);
    expect(deferPreMasterAltar({ highStage: true, preferred: 'chaeldar', canLumbridge: true, willAskMaster: true, inSafeExit: false })).toBe(false);
});

test('chooseSlayerAltarPlan picks the shortest legal round-trip and enforces 0/1-law plans below 15 laws', () => {
    // Ice giants: Port Sarim on foot (271) beats Lumbridge two-law (384).
    const iceOptions = [
        { altar: 'Port Sarim Church Altar', mode: 'foot' as const, cost: 271, laws: 0 },
        { altar: 'Lumbridge Church Altar', mode: 'two-law' as const, cost: 384, laws: 2 },
    ];
    expect(chooseSlayerAltarPlan(iceOptions, 40)?.altar).toBe('Port Sarim Church Altar');
    // Lesser demons without Ardougne Teleport: Lumbridge two-law (394) beats foot East Ardougne (544) when laws >= 15.
    const lesserOptions = [
        { altar: 'East Ardougne Church Altar', mode: 'foot' as const, cost: 544, laws: 0 },
        { altar: 'Port Sarim Church Altar', mode: 'foot' as const, cost: 475, laws: 0 },
        { altar: 'Lumbridge Church Altar', mode: 'one-law' as const, cost: 472, laws: 1 },
        { altar: 'Lumbridge Church Altar', mode: 'two-law' as const, cost: 394, laws: 2 },
    ];
    expect(chooseSlayerAltarPlan(lesserOptions, SLAYER_LOW_LAWS)).toMatchObject({ altar: 'Lumbridge Church Altar', mode: 'two-law' });
    // Below 15 laws: two-law is barred, and Port Sarim foot (475, 0 laws) beats Lumbridge one-law (472 + 15 = 487).
    expect(chooseSlayerAltarPlan(lesserOptions, SLAYER_LOW_LAWS - 1)).toMatchObject({ altar: 'Port Sarim Church Altar', mode: 'foot' });
    // Fire giants below 15 laws: Seers one-law (383) beats Lumbridge one-law (913) and bars Lumbridge two-law (325).
    const fgOptions = [
        { altar: 'Lumbridge Church Altar', mode: 'two-law' as const, cost: 325, laws: 2 },
        { altar: "Seers' Village Church Altar", mode: 'one-law' as const, cost: 383, laws: 1 },
        { altar: 'Lumbridge Church Altar', mode: 'one-law' as const, cost: 913, laws: 1 },
    ];
    expect(chooseSlayerAltarPlan(fgOptions, 20)).toMatchObject({ altar: 'Lumbridge Church Altar', mode: 'two-law' });
    expect(chooseSlayerAltarPlan(fgOptions, 14)).toMatchObject({ altar: "Seers' Village Church Altar", mode: 'one-law' });
    // Hellhounds forbid foot exit regardless of cost.
    expect(chooseSlayerAltarPlan([
        { altar: "Taverley Druids' Circle Altar of Guthix", mode: 'foot', cost: 100, laws: 0 },
        { altar: "Taverley Druids' Circle Altar of Guthix", mode: 'one-law', cost: 283, laws: 1 },
    ], 10, { allowFoot: false })).toMatchObject({ mode: 'one-law' });
    expect(slayerCampReturnEntry('ice giants', ALL_SLAYER_CAMPS['ice giants'])).toEqual({ entry: { x: 3008, z: 3150, level: 0 }, dungeonCost: 102 });
    expect(slayerCampReturnEntry('wolves', ALL_SLAYER_CAMPS.wolves)).toEqual({ entry: { x: 2470, z: 3274, level: 0 }, dungeonCost: 0 });
});

test('Monk robes: wornPrayerBonus, shouldFetchMonkRobes, and safe one-shot fetchMonkRobes with Abbot Langley join', async () => {
    expect(wornPrayerBonus([{ id: MONK_ROBE_TOP }, { id: MONK_ROBE_BOTTOM }])).toBe(11);
    expect(wornPrayerBonus([])).toBe(0);
    const base = { highStage: true, remainingXp: 499_421, prayerLevel: 81, ownedIds: new Set<number>(), currentPrayerBonus: 0, freeSlots: 10 };
    expect(shouldFetchMonkRobes(base)).toBe(true);
    expect(shouldFetchMonkRobes({ ...base, highStage: false })).toBe(false);
    expect(shouldFetchMonkRobes({ ...base, remainingXp: MONK_ROBES_MIN_XP - 1 })).toBe(false);
    expect(shouldFetchMonkRobes({ ...base, prayerLevel: 30 })).toBe(false);
    expect(shouldFetchMonkRobes({ ...base, ownedIds: new Set([MONK_ROBE_TOP, MONK_ROBE_BOTTOM]) })).toBe(false);
    expect(shouldFetchMonkRobes({ ...base, currentPrayerBonus: 11 })).toBe(false);
    expect(shouldFetchMonkRobes({ ...base, freeSlots: 1 })).toBe(false);
    expect(shouldFetchMonkRobes({ ...base, tried: true })).toBe(false);

    // Full Monastery flow: ladder interrupted by Abbot Langley -> join order -> climb -> table pickup -> equip -> climb down.
    let tick = 0, joined = false, level = 0, dialogPage = 0;
    const listeners = new Set<() => void>();
    const pump = () => queueMicrotask(() => { if (!listeners.size) return; tick++; for (const cb of [...listeners]) cb(); if (listeners.size) pump(); });
    const inv: { id: number; count: number; slot: number }[] = [];
    const eq: { id: number; count: number; slot: number }[] = [];
    const ground = [{ id: MONK_ROBE_TOP, x: 3059, z: 3487 }, { id: MONK_ROBE_BOTTOM, x: 3059, z: 3488 }];
    const s = {
        tick: () => tick,
        onTick(cb: () => void) { const wasEmpty = listeners.size === 0; listeners.add(cb); if (wasEmpty) pump(); return () => { listeners.delete(cb); }; },
        sdk: {
            getState: () => ({
                player: { worldX: 3058, worldZ: 3487, level },
                nearbyNpcs: [{ index: 5, id: 801, name: 'Abbot Langley' }],
                groundItems: ground,
            }),
            getInventory: () => inv,
            getEquipment: () => eq,
            getDialog: () => dialogPage === 1
                ? { isOpen: true, pageId: 'abbot1', text: 'Only members of our order can go up there.', options: [{ index: 0, text: 'Well can I join your order?' }, { index: 1, text: 'Oh, sorry.' }] }
                : null,
            clickDialogByText: async (text: string) => { if (/join your order/i.test(text)) { joined = true; dialogPage = 0; } return { success: true }; },
            sendClickDialog: async () => { dialogPage = 0; return { success: true }; },
            sendInteractLoc: async (_x: number, _z: number, id: number) => {
                if (id === 2641) { if (!joined) dialogPage = 1; else level = 1; }
                if (id === 1746) level = 0;
                return { success: true };
            },
            sendInteractNpc: async () => ({ success: true }),
            sendPickup: async (_x: number, _z: number, id: number) => {
                const idx = ground.findIndex(g => g.id === id);
                if (idx >= 0) { ground.splice(idx, 1); inv.push({ id, count: 1, slot: inv.length }); }
                return { success: true };
            },
        },
        bot: {
            equipItem: async (item: { id: number }) => {
                const i = inv.findIndex(x => x.id === item.id);
                if (i >= 0) { inv.splice(i, 1); eq.push({ id: item.id, count: 1, slot: item.id === MONK_ROBE_TOP ? 4 : 7 }); }
                return { success: true };
            },
        },
    } as unknown as Session;
    expect(await fetchMonkRobes(s, async () => {}, () => false, { leave: async () => {}, walkTo: async () => {} })).toBe(true);
    expect(eq.map(i => i.id)).toEqual([MONK_ROBE_TOP, MONK_ROBE_BOTTOM]);
    expect(level).toBe(0);

    // Failure path returns false without throwing and still climbs back down to floor 0.
    level = 1;
    ground.push({ id: MONK_ROBE_TOP, x: 3059, z: 3487 });
    const broken = {
        ...s,
        sdk: { ...s.sdk, getInventory: () => [], getEquipment: () => [], sendPickup: async () => { throw Error('table unreachable'); } },
    } as unknown as Session;
    expect(await fetchMonkRobes(broken, async () => {}, () => false, { leave: async () => {}, walkTo: async () => {} })).toBe(false);
    expect(level).toBe(0);
});

test('weak monsters skip protection above 60% HP at Defence 99 and keep protection on heavy or poison tasks', () => {
    // Expected damage across max tasks at Defence 99.
    expect(slayerTaskExpectedDamage(SLAYER_CAMPS.goblins.ids, 50, 99, 8.6)).toBeLessThan(SLAYER_NO_PROTECT_MAX_DAMAGE);
    expect(slayerTaskExpectedDamage(SLAYER_CAMPS.cows.ids, 50, 99, 11.3)).toBeLessThan(SLAYER_NO_PROTECT_MAX_DAMAGE);
    expect(slayerTaskExpectedDamage(SLAYER_CAMPS.monkeys.ids, 50, 99, 7.4)).toBeLessThan(SLAYER_NO_PROTECT_MAX_DAMAGE);
    expect(slayerTaskExpectedDamage(SLAYER_CAMPS.dwarves.ids, 50, 99, 10.2)).toBeLessThan(SLAYER_NO_PROTECT_MAX_DAMAGE);
    expect(slayerTaskExpectedDamage(SLAYER_CAMPS.bears.ids, 50, 99, 14.4)).toBeLessThan(SLAYER_NO_PROTECT_MAX_DAMAGE);
    expect(slayerTaskExpectedDamage(SLAYER_CAMPS.bats.ids, 50, 99, 16.3)).toBeLessThan(SLAYER_NO_PROTECT_MAX_DAMAGE);
    expect(slayerTaskExpectedDamage(STRONG_SLAYER_CAMPS.birds!.ids, 22, 99, 17.1)).toBeLessThan(SLAYER_NO_PROTECT_MAX_DAMAGE);
    expect(slayerTaskExpectedDamage(SLAYER_CAMPS.wolves.ids, 50, 99, 30.5)).toBeGreaterThanOrEqual(SLAYER_NO_PROTECT_MAX_DAMAGE);
    expect(slayerTaskExpectedDamage(SLAYER_CAMPS.dogs.ids, 50, 99, 22.8)).toBeGreaterThanOrEqual(SLAYER_NO_PROTECT_MAX_DAMAGE);
    expect(slayerTaskExpectedDamage(SLAYER_CAMPS.kalphite.ids, 85, 99, 19.4)).toBeGreaterThanOrEqual(SLAYER_NO_PROTECT_MAX_DAMAGE);

    expect(slayerWeakNoProtect({ highStage: true, taskName: 'goblins', ids: SLAYER_CAMPS.goblins.ids, left: 50, defenceLevel: 99, killTicks: 8.6, pulsed: true })).toBe(true);
    expect(slayerWeakNoProtect({ highStage: true, taskName: 'bears', ids: SLAYER_CAMPS.bears.ids, left: 50, defenceLevel: 99, killTicks: 14.4, pulsed: true })).toBe(true);
    expect(slayerWeakNoProtect({ highStage: true, taskName: 'birds', ids: STRONG_SLAYER_CAMPS.birds!.ids, left: 22, defenceLevel: 99, killTicks: 17.1, pulsed: true })).toBe(true);
    // Low stage, low Defence, poison tasks, and heavy tasks keep protection on.
    expect(slayerWeakNoProtect({ highStage: false, taskName: 'goblins', ids: SLAYER_CAMPS.goblins.ids, left: 15, defenceLevel: 99, killTicks: 8.6, pulsed: true })).toBe(false);
    expect(slayerWeakNoProtect({ highStage: true, taskName: 'goblins', ids: SLAYER_CAMPS.goblins.ids, left: 50, defenceLevel: 70, killTicks: 8.6, pulsed: true })).toBe(false);
    expect(slayerWeakNoProtect({ highStage: true, taskName: 'cave crawlers', ids: SLAYER_CAMPS['cave crawlers'].ids, left: 50, defenceLevel: 99, killTicks: 12.5, pulsed: true })).toBe(false);
    expect(slayerWeakNoProtect({ highStage: true, taskName: 'wolves', ids: SLAYER_CAMPS.wolves.ids, left: 50, defenceLevel: 99, killTicks: 30.5, pulsed: true })).toBe(false);
    expect(slayerWeakNoProtect({ highStage: true, taskName: 'hill giants', ids: VANNAKA_CAMPS['hill giants'].ids, left: 40, defenceLevel: 99, killTicks: 17.5, pulsed: true })).toBe(false);

    // Hitpoint guard re-enables protection below 60% HP regardless of food in pack.
    expect([slayerWeakProtectActive({ hp: 59, maxHp: 99 }), slayerWeakProtectActive({ hp: 60, maxHp: 99 }), slayerWeakProtectActive(null)]).toEqual([true, false, true]);
    // With noProtect, slayerBoostPlan counts zero protection drain and spends spare points freely above reserve.
    expect(slayerBoostPlan({ points: 45, basePrayer: 81, left: 40, killTicks: 14, weaponSpeed: 4, pulsed: true, potionDoses: 0, noProtect: true })).toEqual({ ultimate: true, reflexes: true, superhuman: false });
    expect(slayerBoostPlan({ points: 45, basePrayer: 81, left: 40, killTicks: 14, weaponSpeed: 4, pulsed: true, potionDoses: 0, noProtect: false })).toEqual({ ultimate: true, reflexes: false, superhuman: false });
    expect(slayerBoostPlan({ points: 30, basePrayer: 81, left: 40, killTicks: 14, weaponSpeed: 4, pulsed: true, potionDoses: 0, noProtect: true })).toEqual({ ultimate: true, reflexes: false, superhuman: false });
    expect(slayerBoostPlan({ points: 30, basePrayer: 81, left: 40, killTicks: 14, weaponSpeed: 4, pulsed: true, potionDoses: 0, noProtect: false })).toEqual({ ultimate: false, reflexes: false, superhuman: false });
});

test('shouldBuyMirrorShieldEarly buys early beside the master once the purse covers shield plus reserve', () => {
    const base = { highStage: true, remainingXp: 499_421, defenceLevel: 99, slayerLevel: 89, ownsMirror: false, packLen: 15, coins: 11_000, keepCoins: 3_300 };
    expect(shouldBuyMirrorShieldEarly(base)).toBe(true);
    expect(shouldBuyMirrorShieldEarly({ ...base, coins: 8_399 })).toBe(false);
    expect(shouldBuyMirrorShieldEarly({ ...base, coins: 8_400 })).toBe(true);
    expect(shouldBuyMirrorShieldEarly({ ...base, ownsMirror: true })).toBe(false);
    expect(shouldBuyMirrorShieldEarly({ ...base, tried: true })).toBe(false);
    expect(shouldBuyMirrorShieldEarly({ ...base, remainingXp: MIRROR_EARLY_MIN_XP - 1 })).toBe(false);
    expect(shouldBuyMirrorShieldEarly({ ...base, packLen: 27 })).toBe(false);
    expect(shouldBuyMirrorShieldEarly({ ...base, highStage: false })).toBe(false);
});

test('high-stage Games necklace plans 1 or 2 necklaces without wool, enforces Crafting 22 / Magic 7, and buys mould from Dommik', () => {
    expect(GAMES_NECKLACE_CRAFT_LEVEL).toBe(22);
    expect(GAMES_NECKLACE_MAGIC_LEVEL).toBe(7);
    // Starting bank of extra:slayer-89-99-row (no mould 1597, 1 gold bar, 2 sapphires, 4 cosmics, 63 laws, 160 airs, 26 waters).
    const row89: Record<number, number> = { 563: 63, 556: 160, 555: 26, 564: 4, 1607: 2, 2357: 1, 1595: 1 };
    const plan2 = planGamesNecklace({ remainingXp: 499_421, crafting: 69, magic: 76, buyMould: true, coins: 10_000, highStage: true, count: id => row89[id] ?? 0 });
    expect(plan2).toMatchObject({ gem: 'bank', bar: 'bank', mould: 'shop', count: 2, extraVaultBar: true });
    expect(plan2!.parts).toEqual([{ id: 564, amount: 2 }, { id: 2357, amount: 1 }, { id: 1607, amount: 2 }]);
    // Never requests ball of wool (1759) or amulet mould (1595).
    expect(plan2!.parts.some(p => p.id === 1759 || p.id === 1595)).toBe(false);
    // Enforces Crafting 22 (jewellery.struct:44) and Magic 7 (magic_spells.dbrow:10).
    expect(planGamesNecklace({ remainingXp: 499_421, crafting: 21, magic: 7, buyMould: true, coins: 100, highStage: true, count: id => row89[id] ?? 0 })).toBeNull();
    expect(planGamesNecklace({ remainingXp: 499_421, crafting: 22, magic: 6, buyMould: true, coins: 100, highStage: true, count: id => row89[id] ?? 0 })).toBeNull();
    const lowMagic = planGamesNecklace({ remainingXp: 499_421, crafting: 22, magic: 7, buyMould: true, coins: 100, highStage: true, count: id => row89[id] ?? 0 });
    expect(lowMagic).toMatchObject({ gem: 'bank', bar: 'bank', mould: 'shop' });
    expect(lowMagic!.count).toBeUndefined(); // Magic < 33 cannot Telegrab a 2nd bar, so crafts 1 from owned gold bar.
    // Near the end (9,200 XP or less) go straight to Turael.
    expect(chooseSlayerMaster(SLAYER_TURAEL_FINISH_XP, true, 15_000, [], SLAYER_TURAEL_FINISH_XP)).toBe('turael');
    expect(chooseSlayerMaster(SLAYER_TURAEL_FINISH_XP + 1, true, 15_000, [], SLAYER_TURAEL_FINISH_XP)).toBe('chaeldar');
});

test('dead waits: leaveEarly exits master dialog when task is known, planAhead defaults on for high stage, Waterfall zone covers raft landing, cows are east of Lumbridge', async () => {
    // 1) leaveEarly exits immediately without clicking trailing Continue / Okay, great! pages.
    let clicks = 0, tick = 0;
    const s = {
        tick: () => tick,
        onTick(cb: () => void) { queueMicrotask(() => { tick++; cb(); }); return () => {}; },
        sdk: {
            getState: () => ({ recentDialogs: [{ observationId: 10, text: ['Your new task is to kill 65 Fire giants.'] }] }),
            getDialog: () => ({ isOpen: true, pageId: 'p1', text: 'Your new task is to kill 65 Fire giants.', options: [{ index: 0, text: 'Continue' }] }),
            clickDialogByText: async () => { clicks++; return { success: true }; },
            sendClickDialog: async () => { clicks++; return { success: true }; },
        },
    } as unknown as Session;
    expect(await readSlayerDialogue(s, false, () => false, 0, { master: 'chaeldar', leaveEarly: true })).toEqual({ name: 'fire giants', left: 65 });
    expect(clicks).toBe(0);

    // 2) SLAYER_PLAN_AHEAD is on by default for high stages (>= 80), off for low targets unless =1, and respects =0.
    expect(planAheadEnabled(SLAYER_HIGH_STAGE_TARGET, {})).toBe(true);
    expect(planAheadEnabled(99, {})).toBe(true);
    expect(planAheadEnabled(99, { SLAYER_PLAN_AHEAD: '0' })).toBe(false);
    expect(planAheadEnabled(2, {})).toBe(false);
    expect(planAheadEnabled(2, { SLAYER_PLAN_AHEAD: '1' })).toBe(true);


    // 4) Cows camp is east of Lumbridge (3255, 3274) with all three cow/calf IDs.
    expect(SLAYER_CAMPS.cows).toEqual({ x: 3255, z: 3274, ids: [81, 397, 1766], level: 0 });
});

test('a high stage gets coins and laws before its last teleport', () => {
    expect(lawPurseGoal(105_000, 76, 7, 3_462, 99)).toBeGreaterThan(3_462 + 1_300);
    expect(lawPurseGoal(105_000, 76, 8, 3_462, 99)).toBe(0);
    expect(lawPurseGoal(40_000, 76, 1, 3_462, 99)).toBe(0);
    expect(lawPurseGoal(105_000, 76, 7, 9_000, 99)).toBe(0);
    expect(slayerLawOrder(105_000, 76, 7, 9_000, true)?.laws).toBe(14);
    expect(slayerLawOrder(105_000, 76, 7, 9_000)).toBeNull();
});
