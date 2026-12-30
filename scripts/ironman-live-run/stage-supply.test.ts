import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'bun:test';
import { deathSupplySteps, escapeAgain, FIGHT_TRIES, fightAgain, fightFeedStep, fightFoodLack, fightReady, inPlaceResumeStepIndex, KNIGHT_COINS_PER_TICK, lostSickleSteps, openRowSweeps, resumeBeforeFarm, resumedSweepFloor, rowCoinFarm, rowEndFarm, shutInQuestIndex, startedResumeSweep, stepDecision, type AccountView } from './plan-row-live';
import { planRowInfo, planStageForRow } from './plan-stages';
import { LOW_SHELF_PRICE, stageSupply, supplyCoinShort } from './stage-supply';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { questSweepNeeds } from '../../packages/workers/src/quest/bank-needs';
import { coldTripScope, preparedLeg } from '../../packages/core/src/route-plan';
import { SHILO_STAGE } from '../../packages/workers/src/quest/resume';
import { partnerStep, releaseBeforeStep, resolveInProcessStep, withOfflineTrip } from './plan-row-live';
import { gatherItems } from '../../packages/core/src/gather';
import { druidTripOptions, druidBankAlternative, rememberDruidTripTimeout, resumeDruidSupplies, YANILLE_BANK, EDGEVILLE_BANK, type HerbloreDruidsOptions } from '../../packages/workers/src/bank-artisan/herblore-druids';
import { waitOfflineText } from '../../packages/core/src/wait-offline';
import { deathBefore, isDeath } from './row-death';

test('Watchtower logout resumes the Yanille bank leg without restarting the shop circuit', async () => {
    const key = '2934,4714,2,2612,3093,0';
    const player = { worldX: 2934, worldZ: 4714, level: 2 };
    const from = { x: player.worldX, z: player.worldZ, level: player.level };
    const acct = { items: [], skills: {}, varps: {} };
    const plan = { cost: 82, legs: [] };
    for (const label of ['Yanille trip', 'combat gear bank', 'combat gear startup bank']) {
        const checkedEyes = label !== 'combat gear startup bank';
        const failure = `Error: ${label} walk failed: route-service timeout (2000 ms)`;
        const outcome = await withOfflineTrip(async () => {
            const scope = coldTripScope.getStore()!;
            const trip = scope.prepared;
            if (!trip) {
                scope.trip = { key, prepare: async () => {
                    scope.trip!.take = preparedLeg(from, YANILLE_BANK, acct, { coins: 50 }, plan);
                    return 'ok';
                } };
                rememberDruidTripTimeout(scope.trip, ['yanille', 'edgeville'], checkedEyes, failure);
                expect(resumeDruidSupplies(scope.trip, player, YANILLE_BANK)).toBeUndefined();
                return `RESULT fail herblore-druids ${failure}`;
            }
            const unrelated = { ...trip };
            rememberDruidTripTimeout(unrelated, ['yanille'], true, 'refresh bank walk failed: route-service timeout');
            expect(resumeDruidSupplies(unrelated, player, YANILLE_BANK)).toBeUndefined();
            expect(resumeDruidSupplies(trip, { ...player, level: 1 }, YANILLE_BANK)).toBeUndefined();
            expect(resumeDruidSupplies(trip, player, EDGEVILLE_BANK)).toBeUndefined();
            const retry = resumeDruidSupplies(trip, player, YANILLE_BANK);
            expect(retry).toEqual({ startBank: YANILLE_BANK, checkedEyes });
            expect(trip.take!(from, retry!.startBank, acct, { coins: 49 })).toBeUndefined();
            expect(trip.take!(from, retry!.startBank, acct, { coins: 50 })).toBe(plan);
            return 'RESULT ok';
        }, async () => true, () => {});
        expect(outcome).toBe('RESULT ok');
    }
});

test('a failed Yanille bank search only selects local druids after logout and a confirmed route miss', async () => {
    const opts: HerbloreDruidsOptions = {
        site: 'yanille', sites: ['yanille', 'edgeville', 'taverley', 'ardougne'], targetLevel: 99,
        useWizardsVials: true, reserveHighHerbsFor34: false, dropGuams: false, maxDruidTrips: 80, cap: 150000,
    };
    const key = '2945,3368,0,2612,3093,0';
    expect(druidBankAlternative(['yanille'], key)).toBeUndefined();
    expect(druidBankAlternative(['yanille','edgeville'], key)).toBeUndefined();
    expect(druidBankAlternative(opts.sites, '2945,3368,0,2613,9485,0')).toBeUndefined();
    expect(druidBankAlternative(opts.sites, '2945,3368,1,2612,3093,0')).toBeUndefined();
    for (const status of ['ok','budget','no_route','timeout','unavailable'] as const) {
        const events: string[] = [];
        await withOfflineTrip(async () => {
            const scope = coldTripScope.getStore()!;
            const next = druidTripOptions(opts, scope.prepared);
            events.push(next.site!);
            if (scope.prepared) return 'RESULT ok';
            scope.trip = { key,
                prepare: async () => { events.push('plan'); return status; } };
            rememberDruidTripTimeout(scope.trip, opts.sites, false, 'Yanille trip walk failed: route-service timeout');
            return 'RESULT fail herblore-druids Yanille trip walk failed: route-service timeout (2000 ms)';
        }, async () => { events.push('logout'); return true; }, () => {});
        const retry = status === 'ok' ? ['yanille'] : status === 'budget' || status === 'no_route' ? ['taverley'] : [];
        expect(events).toEqual(['yanille','logout','plan',...retry]);
        expect(opts.sites).toEqual(['yanille','edgeville','taverley','ardougne']);
    }
});

test('seaweed timeout returns the first request for offline planning and resumes once', async () => {
    const trips: number[][] = [];
    const events: string[] = [];
    const inv: { id: number; count: number }[] = [];
    const p = { worldX: 2590, worldZ: 3088, level: 0 };
    const s = { sdk: { getState: () => ({player: p, inventory: inv, groundItems: []}) }, tick: () => 1 };
    const outcome = await withOfflineTrip(async () => {
        const scope = coldTripScope.getStore()!;
        const why = await gatherItems(s as any, {} as any, [{ id: 401, how: 'spawn', count: 1 }], async to => {
            trips.push([to.x,to.z]);
            const key = [p.worldX,p.worldZ,0,to.x,to.z,0].join(',');
            if (scope.prepared?.key === key) {
                inv.push({id:401,count:1});
                return {ok:true};
            }
            scope.trip = { key, prepare: async () => { events.push('prepare'); return 'ok'; } };
            return { ok:false, reason:'timeout', detail:'route-service timeout (2000 ms)' };
        }, { offlineTravel:true, destination:{x:2755,z:3071,level:0} });
        return why ? 'RESULT fail '+why : 'RESULT ok';
    }, async () => { events.push('logout'); return true; }, () => {});
    expect(outcome).toBe('RESULT ok');
    expect(events).toEqual(['logout','prepare']);
    expect(trips.length).toBe(2);
    expect(trips[1]).toEqual(trips[0]);
});

test('seaweed keeps alternate sources after an offline route miss, but a service outage stays offline', async () => {
    for (const status of ['no_route', 'budget', 'timeout', 'unavailable'] as const) {
        const player = { worldX: 3012, worldZ: 3260, level: 0 };
        const inventory: { id: number; count: number }[] = [];
        const s = { sdk: { getState: () => ({ player, inventory, groundItems: [] }) }, tick: () => 1 };
        const keys: string[] = [];
        let logouts = 0;
        const result = await withOfflineTrip(async () => {
            const why = await gatherItems(s as any, {} as any, [{ id: 401, how: 'spawn', count: 1 }], async to => {
                const key = [3012, 3260, 0, to.x, to.z, to.level].join(',');
                keys.push(key);
                if (key !== keys[0]) {
                    inventory.push({ id: 401, count: 1 });
                    return { ok: true };
                }
                coldTripScope.getStore()!.trip = { key, prepare: async () => status };
                return { ok: false, reason: 'timeout', detail: 'route-service timeout (2000 ms)' };
            }, { offlineTravel: true, destination: { x: 2782, z: 3086, level: 0 } });
            return why ? 'RESULT fail quest-sweep tbwt ' + why : 'RESULT ok';
        }, async () => { logouts++; return true; }, () => {});
        expect(logouts).toBe(1);
        const fallback = status === 'no_route' || status === 'budget';
        expect(keys.length).toBe(fallback ? 2 : 1);
        expect(result.startsWith('RESULT ok')).toBe(fallback);
        if (fallback) expect(keys[1]).not.toBe(keys[0]);
    }
});

for (const [x, z, miss] of [[3030, 3309, true], [3029, 3312, false], [3030, 3306, false],
    [3032, 3309, false], [2922, 3290, false]] as const) {
    test(`Druidic Ritual rat site from ${x},${z} with offline miss=${miss}`, async () => {
        const player: { worldX: number; worldZ: number; level: number } = { worldX: x, worldZ: z, level: 0 };
        const inventory: { id: number; count: number }[] = [];
        const s = { sdk: { getState: () => ({ player, inventory, groundItems: [] }) }, tick: () => 1 };
        const sites: number[][] = [];
        const result = await withOfflineTrip(async () => {
            const why = await gatherItems(s as any, {} as any, [
                { id: 2134, how: 'kill', count: 1 },
                { id: 2136, how: 'kill', count: 1 },
                { id: 2138, how: 'kill', count: 1 },
            ], async to => {
                sites.push([to.x, to.z]);
                if (miss && to.x === 2999 && to.z === 3194) {
                    const key = [player.worldX, player.worldZ, 0, to.x, to.z, to.level].join(',');
                    coldTripScope.getStore()!.trip = { key, prepare: async () => 'no_route' };
                    return { ok: false, reason: 'timeout', detail: 'route-service timeout (2001 ms)' };
                }
                for (const id of [2134, 2136, 2138]) inventory.push({ id, count: 1 });
                return { ok: true };
            }, { offlineTravel: true, destination: { x: 2925, z: 3487, level: 0 } });
            return why ? 'RESULT fail ' + why : 'RESULT ok';
        }, async () => { player.worldZ = 3323; return true; }, () => {});
        expect(result).toBe('RESULT ok');
        expect(sites).toEqual(miss ? [[2999, 3194], [2935, 3248]] : [[2999, 3194]]);
    });
}

test('a stale, unsafe, unrelated or already-prepared trip cannot cut off gather alternatives', async () => {
    for (const mode of ['stale','unsafe','moved','unrelated','prepared','no route','outside','disabled']) {
        let count = 0;
        const player = { worldX: 2590, worldZ: 3088, level: 0 };
        const inv: {id:number;count:number}[] = [];
        const s = { sdk: { getState: () => ({ player, inventory: inv, groundItems: [] }) }, tick: () => 1 };
        const first = { key:'2590,3088,0,2755,3071,0', prepare: async () => 'ok' as const };
        const task = () => gatherItems(s as any, {} as any, [{ id:401, how:'spawn', count:1 }], async to => {
            if (++count === 2) { inv.push({id:401,count:1}); return {ok:true}; }
            const scope = coldTripScope.getStore();
            if (scope && mode !== 'stale') scope.trip = {
                ...first, key: mode === 'unrelated' ? 'other' : [2590,3088,0,to.x,to.z,to.level].join(','),
            };
            if (mode === 'moved') player.worldX++;
            return mode === 'no route' ? {ok:false,reason:'precondition',detail:'no route to destination'}
                : {ok:false,reason:'timeout',detail:'route-service timeout (2000 ms)'};
        }, { offlineTravel:mode !== 'disabled', destination:{x:2755,z:3071,level:0} });
        const result = mode === 'outside' ? await task() : await coldTripScope.run({
            trip:mode==='stale'?first:undefined, unsafe:mode==='unsafe', prepared:mode==='prepared'?first:undefined,
        },task);
        expect(result).toBeNull();
        expect(count).toBe(2);
    }
});

test('a partner row can contain solo travel after Arrav and before Heroes without replaying the handoff', async () => {
    for (const [text, partner] of [
        ['scripts/aio-quester.ts arrav', true],
        ['scripts/aio-quester.ts hero', true],
        ['scripts/aio-quester.ts sweep haunted', false],
        ['scripts/route/hero-prep.ts', false],
    ] as const) {
        const step = await resolveInProcessStep(text, 'partner');
        expect(step.args.includes('partner')).toBe(partner);
        expect(partnerStep(step.script)).toBe(partner);
    }
});

test('an offline plan belongs to one identical request and cannot survive a supply or position change', () => {
    const from = {x:2717,z:3302,level:0}, to = {x:3185,z:3436,level:0}, acct = {skills:{},varps:{},items:[],coins:30};
    const plan = {cost:100,legs:[]};
    const take = preparedLeg(from, to, acct, undefined, plan)!;
    expect(take({...from,level:1},to,acct)).toBeUndefined();
    expect(take(from,to,{...acct,coins:29})).toBeUndefined();
    expect(take(from,to,{...acct,unlocks:['complete:quest']})).toBeUndefined();
    expect(take({...from,x:from.x+1},to,acct)).toBeUndefined();
    expect(take(from,to,acct,{coins:100,items:{}})).toBeUndefined();
    expect(take(from,to,acct)).toBe(plan);
    expect(take(from,to,acct)).toBeUndefined();
});

test('offline legs survive reordered observations but require the same visible transport and protection inputs', () => {
    const from = {x:2683,z:3271,level:0}, to = {x:2702,z:3404,level:3};
    const loc = {...from,id:42};
    const acct = {skills:{prayer:47},varps:{},items:[],visibleLocs:[loc,{...loc,id:44}]};
    const plan = {cost:1,legs:[{kind:'transport' as const,at:from,to,exact:true,loc:'ladder',option:'climb',requires:{visibleLoc:loc}}]};
    const take = preparedLeg(from, to, acct, undefined, plan)!;
    expect(take(from, to, {...acct, visibleLocs:[]})).toBeUndefined();
    expect(take(from, to, {...acct, skills:{prayer:0}})).toBeUndefined();
    expect(take({level:0,z:3271,x:2683}, to, {...acct, visibleLocs:[loc]})).toBe(plan);
});

test('the helper prepares offline from the main clock, while a staged partner needs no new login', () => {
    expect(releaseBeforeStep('scripts/generated/quest-arrav.ts', false)).toBe(true);
    expect(releaseBeforeStep('scripts/generated/quest-arrav.ts', true)).toBe(false);
    expect(releaseBeforeStep('scripts/generated/quest-hero.ts', false)).toBe(false);
    expect(releaseBeforeStep('scripts/route/retry-safe-stop.ts', true)).toBe(true);
    expect(releaseBeforeStep('scripts/route/regicide-prep.ts', false)).toBe(true);
});

test('returning to the same bank after training is a new trip, but stalled and unbounded retries stop', async () => {
    const repeat = async (xp: (number | undefined)[], keys: string[]) => {
        let i = -1;
        await withOfflineTrip(async () => {
            i++;
            if (i === xp.length) return 'RESULT ok';
            coldTripScope.getStore()!.trip = { key: keys[i % keys.length]!, prepare: async () => 'ok' };
            return 'RESULT fail route-service timeout (2001 ms)';
        }, async () => true, () => {}, () => xp[i]);
        return i;
    };
    const leg = '3094,3489,0,2612,3093,0';
    const via = '3215,3422,0,2612,3093,0';
    expect(await repeat([500012,533492,533492], [leg, via])).toBe(3);
    expect(await repeat([500012,500012,500012], [leg, via])).toBe(2);
    expect(await repeat([500012,undefined], [leg])).toBe(1);
    expect(await repeat([undefined,533492], [leg])).toBe(1);
    expect(await repeat([500012,499990], [leg])).toBe(1);
    expect(await repeat([1,2,3,4,5,6,7], [leg])).toBe(5);
});

test('only re-enter after confirmed logout and a prepared trip, once per failed leg', async () => {
    const attempt = async (logout: boolean, ready: boolean, unsafe = false, result = 'RESULT fail walk: route-service timeout (2000 ms)') => {
        const order: string[] = [];
        await withOfflineTrip(async () => {
            order.push('run');
            const request = coldTripScope.getStore()!;
            request.unsafe = unsafe;
            request.trip = { key:'leg', prepare: async () => { order.push('prepare'); return ready ? 'ok' : 'no_route'; } };
            return result;
        }, async () => { order.push('logout'); return logout; }, () => {});
        return order;
    };
    expect(await attempt(true, true)).toEqual(['run','logout','prepare','run']);
    expect(await attempt(false, true)).toEqual(['run','logout']);
    expect(await attempt(true, false)).toEqual(['run','logout','prepare']);
    expect(await attempt(true, true, true)).toEqual(['run']);
    for (const reason of ['ranged-train funded travel unavailable', 'route: no funded HP-safe route', 'quest corridor exhausted bounded retries',
        'quest-sweep zanaris nearest prayer altar recharge failed: no reachable safe prayer altar from 2819,3450,0']) {
        expect(await attempt(true, true, false, 'RESULT fail ' + reason)).toEqual(['run','logout','prepare','run']);
    }
    for (const reason of ['ranged-train travel budget refused', 'route-service timeout died=true', 'diagnostic', 'route-service timeout wait_offline=2']) {
        expect(await attempt(true, true, false, 'RESULT fail ' + reason)).toEqual(['run']);
    }
});

// Skill XP of an account with melee and Thieving at 99.
const SKILLS = {
    Attack: 2554875, Defence: 1413750, Strength: 2492125, Hitpoints: 1351075, Ranged: 26975, Prayer: 341262,
    Magic: 129700, Cooking: 146180, Thieving: 2985027,
};
const DEATH = 560, FIRE = 554, LAW = 563;
const ALL_DRAINED = (_npc: number, item: number) => item === DEATH;

test('the Squire sweep funds pie ingredients and uses the existing pickaxe for blurite', () => {
    const cost = (pick: number) => stageSupply(['squire'], { ...SKILLS, Mining: 2000 }, id => id === pick ? 1 : 0, 22348, ALL_DRAINED);
    expect(cost(1265).coins.floor).toBe(45);
    expect(supplyCoinShort(cost(1265))).toBe(0);
    // With none owned, the sweep takes a bronze pickaxe for 1 coin, not a rune pickaxe for 32,000.
    expect(cost(0).coins.floor).toBe(45);
});

test('the plan-45 sweeps take 40 death runes: 31 held leaves 9 short, with every seller drained', () => {
    // The account holds 31 death runes and every death-rune seller reads 0.
    const owned = new Map([[DEATH, 31], [FIRE, 202]]);
    const s = stageSupply(['horror', 'viking', 'misc', 'ikov'], SKILLS, id => owned.get(id) ?? 0, 3171, ALL_DRAINED);
    const death = s.items.find(i => i.id === DEATH)!;
    expect(death).toMatchObject({ name: 'Death rune', owned: 31, short: 9, sold: true, drained: true });
    expect(death.need).toBe(40);
    expect(s.items[0]!.short).toBeGreaterThanOrEqual(9);
    expect(s.items.find(i => i.id === FIRE)).toMatchObject({ short: 0, drained: false });
    expect(s.coins.held).toBe(3171);
});

test('regicide counts its 5 law runes; a held stock leaves no shortfall and adds no coins', () => {
    const none = stageSupply(['regicide'], SKILLS, () => 0, 0, () => false);
    expect(none.items.find(i => i.id === LAW)).toMatchObject({ need: 5, short: 5, sold: true, drained: false });
    const held = stageSupply(['regicide'], SKILLS, id => (id === LAW ? 5 : 0), 0, () => false);
    expect(held.items.find(i => i.id === LAW)!.short).toBe(0);
    // The 5 law runes are worth 40 each: holding them takes 200 coins off the floor.
    expect(none.coins.floor - held.coins.floor).toBe(200);
});

test('the farm before Horror from the Deep leaves the coins of The Fremennik Trials', () => {
    // The runes and coins of seeds 48 and 49 of run 52723361446 at the start of qp-mid-late. `paid`: the most coins that
    // one of five plays spent between the farm and The Fremennik Trials (the bank after the farm, less the coins left).
    const quests = ['scorpion', 'horror', 'viking', 'chompybird', 'totem', 'tbwt', 'misc'], maxed = { ...SKILLS, Magic: 13034431 };
    const viking = questSweepNeeds('viking', () => 99).coins;
    expect(viking).toBe(5302);
    for (const [held, paid, runes] of [
        [6095, 9795 - 2576, { 554: 31, 555: 10, 556: 118 }],
        [5035, 9535 - 2755, { 554: 19, 555: 30, 556: 218, 557: 7 }],
    ] as const) {
        const stock = new Map(Object.entries(runes).map(([id, n]) => [Number(id), n]));
        const price = (row: string[]) => stageSupply(row, maxed, id => stock.get(id) ?? 0, held, () => false).coins.floor;
        const rest = price(quests.slice(2));
        expect(rest).toBeGreaterThanOrEqual(viking);
        expect(price(quests)).toBeGreaterThanOrEqual(paid + rest);
    }
});

const HORROR_RUNES = { 554: 120, 555: 100, 556: 200, 557: 100 }, MAGIC_99 = xpForLevel(99), MAGIC_65 = xpForLevel(65);
const horrorFloor = (runes: Record<number, number>, magic = MAGIC_99) =>
    stageSupply(['horror'], { ...SKILLS, Magic: magic }, id => runes[id] ?? 0, 0, () => false).coins.floor;

test('an account that owns the cast runes of Horror from the Deep buys none', () => {
    expect(horrorFloor({ ...HORROR_RUNES, 562: 50 })).toBe(horrorFloor({ ...HORROR_RUNES, 565: 40 }));
});

test('the floor of Horror from the Deep prices the mind runes, also when the sweep can order chaos runes', () => {
    for (const magic of [MAGIC_65, MAGIC_99])
        expect(horrorFloor(HORROR_RUNES, magic) - horrorFloor({ ...HORROR_RUNES, 562: 50 }, magic)).toBe(80 * 3 * LOW_SHELF_PRICE);
});

test('an owned elemental staff takes its runes off the floor of Horror from the Deep', () => {
    // The staff of air (1381) casts for the air runes. The strange wall still takes one.
    const staff = { ...HORROR_RUNES, 1381: 1, 562: 50 };
    expect(horrorFloor({ ...staff, 556: 1 })).toBe(horrorFloor(staff));
    expect(horrorFloor({ ...staff, 556: 0 }) - horrorFloor(staff)).toBe(4 * LOW_SHELF_PRICE);
});

test('the coin floor counts the preset coins; Mort\'ton buys no vial of water', () => {
    // Mort'ton's preset carries 4,000 coins. The quest fills its own vials (sweep-plan.ts QUEST_FINDS), so no vial is
    // short. The regicide test above prices a lacking shop item.
    const s = stageSupply(['mortton'], SKILLS, () => 0, 0, () => false);
    expect(s.coins.floor).toBeGreaterThanOrEqual(4000);
    expect(s.items.some(i => i.id === 227)).toBe(false);
    expect(supplyCoinShort(s)).toBe(s.coins.floor);
    expect(supplyCoinShort({ ...s, coins: { held: s.coins.floor + 1, floor: s.coins.floor } })).toBe(0);
});

const view = (coins: number, thieving: number, complete: string[] = []): AccountView => ({
    skills: { ...SKILLS, Thieving: thieving }, completeQuests: new Set(complete.map(q => q.toLowerCase())), coins,
});

test('the knight farm covers the sweeps\' coin floor only with Thieving at 99', () => {
    expect(rowCoinFarm(0, 5000, view(3171, 2985027))).toEqual({
        text: `scripts/aio-skiller.ts thieving knights TARGET_COINS=1829 TICKS=${1000 + Math.ceil(3658 / KNIGHT_COINS_PER_TICK)}`, short: 1829,
    });
    expect(rowCoinFarm(0, 5000, view(3171, 500000))).toBeNull();
    expect(rowCoinFarm(0, 3000, view(3171, 2985027))).toBeNull();
    // The row's own cost fails without Thieving 99.
    expect(rowCoinFarm(4000, 0, view(3171, 500000))).toEqual({ error: 'row needs 829 more coins and Thieving is below 99' });
    expect(rowCoinFarm(0, 5000, null)).toBeNull();
    // The row cost already prices its quests' shop items: the larger of the two decides, not their sum.
    expect(rowCoinFarm(3000, 2500, view(3171, 2985027))).toBeNull();
    expect(rowCoinFarm(4000, 5000, view(3171, 2985027))).toMatchObject({ short: 1829 });
});

test('a complete quest takes no part in the stage count', () => {
    const info = planRowInfo(planStageForRow('qp-mid-skilling')!.id);
    if (!info || 'gap' in info.spec) throw new Error('qp-mid-skilling has no row');
    expect(openRowSweeps(info.spec.steps, view(0, 0))).toEqual(['scorpion', 'elemental', 'chompybird', 'zanaris']);
    expect(openRowSweeps(info.spec.steps, view(0, 0, ['Elemental Workshop', 'Lost City']))).toEqual(['scorpion', 'chompybird']);
    const shilo = planRowInfo(planStageForRow('shilo-village')!.id);
    if (!shilo || 'gap' in shilo.spec) throw new Error('shilo-village has no row');
    expect(openRowSweeps(shilo.spec.steps, view(0, 0))).toEqual(['junglepotion', 'zombiequeen']);
    expect(openRowSweeps(shilo.spec.steps, view(0, 0, ['Jungle Potion']))).toEqual(['zombiequeen']);
});

test('the Scorpion floor counts the barcrawl drinks, and the antipoison only when the account owns none', () => {
    // HaggisIron's live Scorpion sweep paid 432 for an Antipoison(3) and 60 in fares from 739 coins, then failed the
    // barcrawl at the Dragon Inn holding 9. The floor was 0, so the row farmed no coins first.
    const lacks = stageSupply(['scorpion'], SKILLS, () => 0, 9, () => false);
    const holds = stageSupply(['scorpion'], SKILLS, id => (id === 175 ? 1 : 0), 9, () => false);
    expect(holds.coins.floor).toBe(268);
    expect(lacks.coins.floor - holds.coins.floor).toBe(288);
    expect(rowCoinFarm(0, holds.coins.floor, view(9, 2985027))).toMatchObject({ short: 259 });
});

test('the floor counts the fees of lacking gather items and the boat fares from the account tile', () => {
    // Heckel's chocolate dust for Plague City is a 106-coin fee, not a shop item (sweep-plan.ts HECKEL_DUST).
    const elena = (dust: number) => stageSupply(['elena'], SKILLS, id => (id === 1975 ? dust : 0), 0, () => false).coins.floor;
    expect(elena(0) - elena(1)).toBe(106);
    // From Ardougne, west of the White Wolf Mountain, the Goblin Diplomacy start costs a 60-coin boat fare.
    const gobdip = (from?: { x: number; z: number; level: number }) => stageSupply(['gobdip'], SKILLS, () => 99, 0, () => false, from).coins.floor;
    expect(gobdip({ x: 2655, z: 3283, level: 0 }) - gobdip()).toBe(60);
    expect(gobdip({ x: 3185, z: 3436, level: 0 })).toBe(gobdip());
});

test('a started Legends Quest without its fares farms before the quest', () => {
    // Live FastHaggis held 19 coins: the farm was put off to the row end, and the captain's fare is 30.
    const info = planRowInfo(planStageForRow('legends-quest')!.id);
    if (!info || 'gap' in info.spec) throw new Error('legends-quest has no row');
    const steps = info.spec.steps;
    const at = (coins: number) => resumeBeforeFarm(steps, { ...view(coins, 998_458), startedQuests: new Set(['legends quest']) }, () => 0);
    expect(at(19)).toBe(0);
    expect(at(5_000)).toBe(steps.length);
});

test('a Shilo Village row that stopped during Jungle Potion goes on with Jungle Potion, without the wire trip to a bank', () => {
    const info = planRowInfo(planStageForRow('shilo-village')!.id);
    if (!info || 'gap' in info.spec) throw new Error('shilo-village has no row');
    const steps = info.spec.steps, WIRE = 1794, BEADS = 616, TRUFITUS = { x: 2809, z: 3086, level: 0 };
    const wires = Number(steps[0]!.text.split(' ')[1] ?? 1);
    const mid = (owned: number, ...started: string[]): AccountView => ({
        ...view(17_685, 5_000_000), startedQuests: new Set(started), ownedIds: new Set(owned ? [WIRE] : []), ownedCounts: new Map([[WIRE, owned]]),
    });
    expect(startedResumeSweep(steps, mid(wires, 'jungle potion'))).toBe('junglepotion');
    expect(inPlaceResumeStepIndex(steps, 'junglepotion', 3, { here: TRUFITUS, held: () => 0 })).toBe(1);
    // A wire short: the step that makes it runs first.
    expect(startedResumeSweep(steps, mid(wires - 1, 'jungle potion'))).toBeUndefined();
    // The beads take one wire, and by then Shilo Village itself is started.
    const late = mid(wires - 1, 'shilo village');
    expect(startedResumeSweep(steps, late)).toBe('zombiequeen');
    // With the beads made, the journal stage shows that the quest took its wire: no new one for the rest of the row.
    const wireRuns = (counts: readonly [number, number][]) => stepDecision(steps[0]!, { ...late, ownedCounts: new Map(counts), questStages: new Map([['shilo village', SHILO_STAGE.dolmen]]) }).run;
    expect(wireRuns([[WIRE, wires - 1]])).toBe(true);
    expect(wireRuns([[WIRE, wires - 1], [BEADS, 1]])).toBe(false);
});

test('a farm with no way out of the Haunted Mine gives the turn to the started quest', () => {
    const info = planRowInfo(planStageForRow('qp-morytania-chain')!.id);
    if (!info || 'gap' in info.spec) throw new Error('qp-morytania-chain has no row');
    const steps = info.spec.steps, quest = steps.findIndex(s => s.text.startsWith('scripts/aio-quester.ts sweep hauntedmine'));
    const inMine = { ...view(1_131, 2_985_027, ['Nature Spirit', 'In Search of the Myreque']), startedQuests: new Set(['haunted mine']) };
    const noWay = 'PLAN_ROW_STEP_FAILED plan-73: scripts/aio-skiller.ts thieving knights: RESULT fail Error: travel to Ardougne from 2791,4454,0 failed: precondition no route to 2654,3283,0';
    expect(quest).toBeGreaterThan(0);
    expect(shutInQuestIndex(steps, inMine, noWay)).toBe(quest);
    // Any other failure of the farm, and an account with no started quest in the row, end the row as before.
    expect(shutInQuestIndex(steps, inMine, noWay.replace('no route to', 'no route (search over 45000 ms) to'))).toBe(-1);
    expect(shutInQuestIndex(steps, { ...inMine, startedQuests: new Set() }, noWay)).toBe(-1);
    expect(shutInQuestIndex(steps, null, noWay)).toBe(-1);
});

test('a lost Treus fight fetches food and plays Haunted Mine again', () => {
    const sweep = 'scripts/aio-quester.ts sweep hauntedmine';
    const lost = [
        'RESULT fail Treus healing reserve reached, exited boss room  xp= at=2808,4453,0 ticks=840 hpMin=46 eats=11 died=false',
        'RESULT fail walk center to boss door: quest corridor exhausted bounded retries; the routed walk to its start did not arrive  at=3215,3422,0 died=false',
        'RESULT fail quest-sweep hauntedmine food short: 9 meals for the fight, 7 short',
    ];
    for (const result of lost) {
        expect(fightAgain(sweep, result, false, 0)).toEqual({ prep: 'scripts/route/morytania-prep.ts fenk' });
        expect(fightAgain(sweep, result, false, FIGHT_TRIES)).toBeNull();
        expect(fightAgain('scripts/aio-quester.ts sweep fenk', result, false, 0)).toBeNull();
    }
    expect(fightAgain(sweep, 'RESULT fail worker finished: died', false, 0)).toBeNull();
    expect(fightAgain(sweep, 'RESULT fail quest-sweep hauntedmine bought 60 of 75 Chaos rune from 1 sellers: out of coins (1 left)', false, 0)).toBeNull();
});

test('a quest that counts too few meals for its fight steals them, and no death reads out of a JSON result', () => {
    const quest = 'scripts/aio-quester.ts sweep biohazard', short = 'RESULT fail quest-sweep biohazard food short: 3 meals for the fight, 2 short';
    expect(fightAgain(quest, short, false, 0)).toEqual({ prep: 'scripts/route/stall-cakes.ts 3', feed: false });
    expect(fightAgain(quest, short, false, FIGHT_TRIES)).toBeNull();
    const essence = 'RESULT fail essence {"ok":false,"died":false,"failure":"Error: no eligible owned native pickaxe"}';
    expect([isDeath(essence), isDeath(essence.replace('"died":false', '"died":true')), isDeath('RESULT fail x died=false'), isDeath('RESULT fail worker finished: died')]).toEqual([false, true, false, true]);
});

test('a walk goes on after a flee, with no trip for the meals of a fight', () => {
    const walk = 'scripts/aio-logistics.ts walk-to 2523 3495 0 --leave=995:20@2809,3440';
    const fled = 'RESULT fail fled at low hitpoints: flee_guard id=97 at=2842,3501 ticks=5';
    expect(fightAgain(walk, fled, false, 0)).toEqual({ prep: null, feed: false });
    expect(fightAgain(walk, fled, false, FIGHT_TRIES)).toBeNull();
    expect(fightAgain(walk, 'RESULT fail walk-to {"ok":false,"reason":"no-route"}', false, 0)).toBeNull();
    expect(fightAgain(walk, 'RESULT fail worker finished: died', false, 0)).toBeNull();
    expect(fightAgain('scripts/aio-logistics.ts restore-prayer', fled, false, 0)).toBeNull();
});

test('a flee from the demon at the totem pole waits logged out for the demon and leaves the meals to the quest', () => {
    const legends = 'scripts/aio-quester.ts legends solo LEG_SOLO=1';
    const fled = (at: string) => `RESULT fail fled at low hitpoints: flee_guard id=934 at=${at} ticks=26`;
    expect(fightAgain(legends, fled('2776,2893'), false, 0)).toEqual({ prep: null, feed: false, wait: 500 });
    expect(fightAgain(legends, fled('2776,2893'), false, FIGHT_TRIES)).toBeNull();
    const floored = (by: string, at: string) => `RESULT fail stop=hp-floor hp=29/99 floor=34 maxHit=17 food=0 by=${by} escape=walk at=${at},0 ticks=17`;
    expect(fightAgain(legends, floored('Nezikchened#934', '2772,2929'), false, 0)).toEqual({ prep: null, feed: false, wait: 500 });
    expect(fightAgain(legends, floored('Nezikchened#934', '2389,4688'), false, 0)).toEqual({ prep: null });
    expect(fightAgain(legends, floored('Undead One#504', '2772,2929'), false, 0)).toEqual({ prep: null });
    // In the caves he is another fight, and another monster in the jungle stays no 500 ticks.
    expect(fightAgain(legends, fled('2389,4688'), false, 0)).toEqual({ prep: null });
    expect(fightAgain(legends, 'RESULT fail fled at low hitpoints: flee_guard id=504 at=2776,2893 ticks=9', false, 0)).toEqual({ prep: null });
});

test('each quest step plays again after a flee, at most twice in a row, and never after a death', () => {
    // Forced losses of the last Legends fight (hosted run 52682258593, seeds 8 and 9).
    const floor = 'RESULT fail stop=hp-floor hp=60/99 floor=60 maxHit=30 food=0 by=unseen escape=teleport at=2756,3479,0 ticks=20';
    const walk = 'RESULT fail walk out final belt: quest corridor exhausted bounded retries; the routed walk to its start did not arrive';
    for (const quest of ['scripts/aio-quester.ts legends solo LEG_SOLO=1', 'scripts/aio-quester.ts sweep arena']) {
        expect(fightAgain(quest, floor, false, 0)).toEqual({ prep: null });
        expect(fightAgain(quest, 'RESULT fail fled at low hitpoints: flee_guard id=934', false, 0)).toEqual({ prep: null });
        expect(fightAgain(quest, 'RESULT fail retreat during wait: hp 24 of 99, no food, teleported by magic:camelot_teleport', false, 0)).toEqual({ prep: null });
        expect(fightAgain(quest, walk, true, 0)).toEqual({ prep: null });
        expect(fightAgain(quest, walk, false, 0)).toBeNull();
        expect(fightAgain(quest, floor, false, FIGHT_TRIES)).toBeNull();
        expect(fightAgain(quest, 'RESULT fail worker finished: died', true, 0)).toBeNull();
    }
    expect(fightAgain('scripts/slayer.ts', floor, false, 0)).toBeNull();
});

describe('one more try after an escape at low Hitpoints', () => {
    const at = (o: Partial<Parameters<typeof escapeAgain>[2]> = {}) => ({ from: null, attempt: 1, partner: false, deaths: { first: null }, ...o });
    const smith = { text: 'scripts/route/gnome-mine.ts smith -- NAILS=12 BRONZE_WIRE=4' }, purse = { text: 'scripts/route/herb-purse.ts 99 CAP=20000' };
    // Hosted run 52813612188, seed 7: the two steps that ended the row.
    const refused = 'RESULT fail gnome-mine Error: anvil use refused: hp floor: the session escapes at low Hitpoints';
    const retreat = 'RESULT fail herb-purse {"idle":1,"hpMin":1,"stop":"Error: retreat during to cave exit: hp 1 of 99, no food, teleported by magic:varrock_teleport"}';

    test('a step of the row plays again when the floor escaped, whatever text it ends with', () => {
        expect(escapeAgain(smith, refused, at())).toBe(true);
        expect(escapeAgain(purse, retreat, at({ from: 'unseen' }))).toBe(true);
        expect(escapeAgain(purse, 'RESULT fail stop=hp-floor hp=9/99 floor=34 maxHit=17 food=0 by=Jogre#113 escape=walk at=2869,9517,0 ticks=17', at())).toBe(true);
        expect(escapeAgain(purse, retreat, at())).toBe(false);
        expect(escapeAgain(smith, 'RESULT fail gnome-mine Error: no hammer', at())).toBe(false);
    });

    test('a refused click after an attack by a player gets no new try, and after a monster it gets one', () => {
        for (const result of [refused, retreat]) {
            expect(escapeAgain(smith, result, at({ from: 'player:Someone' }))).toBe(false);
            expect(escapeAgain(smith, result, at({ from: 'Skeleton#92,player:Someone' }))).toBe(false);
            expect(escapeAgain(smith, result, at({ from: 'Skeleton#92' }))).toBe(true);
        }
    });

    test('a step gets one such try in a row entry, also after a death', () => {
        expect(escapeAgain(smith, refused, at({ attempt: 2 }))).toBe(false);
        expect(escapeAgain(smith, refused, at({ deaths: { first: null, escaped: new Set([smith.text]) } }))).toBe(false);
        expect(escapeAgain(purse, retreat, at({ from: 'unseen', deaths: { first: null, escaped: new Set([smith.text]) } }))).toBe(true);
        expect(escapeAgain(smith, refused, at({ deaths: { first: deathBefore(smith.text) } }))).toBe(false);
    });

    test('a good end, a death, a logged-out wait and a step that must not play twice get none', () => {
        const no = (text: string, result = refused, o = {}) => expect(escapeAgain({ text }, result, at({ from: 'unseen', ...o }))).toBe(false);
        no(smith.text, 'RESULT ok gnome-mine {}');
        no(smith.text, 'RESULT fail worker finished: died');
        no(smith.text, `RESULT fail ${waitOfflineText(500)}`);
        no(smith.text, refused, { partner: true });
        no('scripts/route/bone-yard.ts 99 CAP=12000', 'RESULT fail stop=hp-floor hp=30/99 floor=34 maxHit=17 food=0 by=player:Someone escape=walk at=3240,3700,0 ticks=9');
        no('scripts/aio-market.ts ITEMS=^Rune.pickaxe$ STOCK_TARGET=1 -- shop-buy nurmof');
        no('scripts/aio-skiller.ts magic teleport ardougne 14 200 MEMBERS=1');
        no('scripts/route/retry-safe-stop.ts "scripts/aio-skiller.ts thieving knights -- TARGET_COINS=1500"');
        no('scripts/aio-quester.ts sweep arena');
        no('scripts/aio-logistics.ts walk-to 2523 3495 0');
        // The meals, farms and tools that the runner adds are repairs of another step.
        expect(escapeAgain(null, refused, at({ from: 'unseen' }))).toBe(false);
    });

    test('the runner counts the try in the row entry and leaves out a step that has its goods', () => {
        const src = readFileSync(join(import.meta.dir, 'plan-row-live.ts'), 'utf8').replace(/\s+/g, ' ');
        expect(src).toContain('if (escaped) (deaths.escaped ??= new Set()).add(step!.text);');
        expect(src).toContain('const again = escaped ? stepDecision(step!, observedView()) : null;');
    });
});

test('the next try starts at three quarters of the hitpoints with meals for half of them', () => {
    const view = (now: number, meals: [number, number][]) => ({ hp: { now, max: 99 }, ownedCounts: new Map(meals) });
    expect(fightFeedStep(99)).toBe('scripts/eat-to-full.ts AT=75 CARRY=50 BANK=1');
    expect(fightFoodLack(view(35, []))).toBe(90);
    // 5 lobsters heal 60, a cake heals 12 over its three bites, and coins heal nothing.
    expect(fightFoodLack(view(35, [[379, 5], [1891, 1], [995, 500]]))).toBe(18);
    expect(fightFoodLack(view(75, [[379, 5]]))).toBe(0);
    expect(fightFoodLack(null)).toBe(0);
    // A full pack beside a bank with sharks: the meals of the bank do not start the fight.
    const pack = (now: number, ids: number[]) => ({ hp: { now, max: 99 }, packIds: new Set(ids) });
    expect(fightReady(pack(80, [385]))).toBe(true);
    expect(fightReady(pack(80, [995]))).toBe(false);
    expect(fightReady(pack(41, [385]))).toBe(false);
});

test('the farm that waited for the end of a row leaves out the coins that the row has spent', () => {
    // A stop in Elvarg's lair: the second start finished the quest with 803 coins, then farmed its map and its ship again.
    const after = view(803, 2985027, ['Dragon Slayer']);
    expect(rowCoinFarm(12112, 0, after)).toMatchObject({ short: 11309 });
    expect(rowEndFarm(0, after)).toBeNull();
    // The order of a later quest that the row funds stays.
    expect(rowEndFarm(5000, after)).toMatchObject({ short: 4197 });
});

test('a row restart runs the started quest\'s own steps before the knight farm', () => {
    // Live HaggisIron stopped on Thorvald's balcony after Koschei (Fremennik Trials started, Horror complete). The restart
    // priced a 5,482-coin farm and walked to Ardougne first: the status bank missed the coins Peer banked.
    const info = planRowInfo(planStageForRow('qp-frem-ikov-misc')!.id);
    if (!info || 'gap' in info.spec) throw new Error('qp-frem-ikov-misc has no row');
    const steps = info.spec.steps;
    // The row makes the gold ring before Horror; the copy after the Trials serves an account that has none by then.
    const at = (text: string) => steps.findLastIndex(s => s.text === text);
    const mid = { ...view(4799, 2985027, ['Horror from the Deep']), startedQuests: new Set(['the fremennik trials']) };
    expect(startedResumeSweep(steps, mid)).toBe('viking');
    // Seven votes (journal stage 9, resume.ts vikingJournalStage): the stage spent the preset coins (vikingSpent).
    const level = () => 99;
    const whole = (q: string) => stageSupply([q], mid.skills, () => 0, mid.coins, () => false).coins.floor;
    const floor = (q: string) => q === 'viking' ? resumedSweepFloor(q, 9, whole(q), level) : whole(q);
    expect(whole('viking')).toBeGreaterThan(mid.coins);
    expect(floor('viking')).toBeLessThanOrEqual(mid.coins);
    // Before Draugen (stage 3) and with no stage read, the sweep stages the preset coins: the floor stays whole.
    expect(resumedSweepFloor('viking', 3, whole('viking'), level)).toBe(whole('viking'));
    expect(resumedSweepFloor('viking', undefined, whole('viking'), level)).toBe(whole('viking'));
    // The viking prep (the resume bank) and the sweep run first; the farm goes before the Miscellania prep.
    expect(resumeBeforeFarm(steps, mid, floor)).toBe(at('scripts/route/frem-ikov-misc-prep.ts misc'));
    // A sweep that needs more coins than the view holds farms first.
    expect(resumeBeforeFarm(steps, mid, () => mid.coins + 1)).toBe(0);
    // No started quest, or a first step to run that is not part of the started quest: the farm runs first.
    expect(resumeBeforeFarm(steps, view(4799, 2985027, ['Horror from the Deep']), floor)).toBe(0);
    expect(resumeBeforeFarm(steps, { ...view(4799, 2985027), startedQuests: new Set(['the fremennik trials']) }, floor)).toBe(0);
    expect(resumeBeforeFarm(steps, null, floor)).toBe(0);
    expect(resumeBeforeFarm(steps, mid, whole)).toBe(0);
    expect(startedResumeSweep(steps, view(4799, 2985027, ['Horror from the Deep']))).toBeUndefined();
    // The started quest's steps are the last to run: the farm waits for the row end.
    const head = steps.slice(0, at('scripts/route/frem-ikov-misc-prep.ts misc'));
    expect(resumeBeforeFarm(head, mid, floor)).toBe(head.length);
});

test('a sickle or the nails that a death took play the preparation of Morytania again', () => {
    const steps = (planRowInfo(planStageForRow('qp-morytania-chain')!.id)!.spec as { steps: { text: string }[] }).steps;
    const nature = 'scripts/aio-quester.ts sweep druidspirit', myreque = 'scripts/aio-quester.ts sweep routequest', prep = steps.find(s => /morytania-prep\.ts(?: fenk)?$/.test(s.text))!;
    expect(prep).toBeDefined();
    expect(lostSickleSteps(nature, 'RESULT fail quest-sweep druidspirit missing 2961:1', steps)).toEqual([prep]);
    expect(lostSickleSteps(myreque, 'RESULT fail quest-sweep routequest missing 2963:1 (unsold; others in shops)', steps)).toEqual([prep]);
    expect(lostSickleSteps(myreque, 'RESULT fail quest-sweep routequest missing 1277:2,1539:30', [])).toEqual([{ text: 'scripts/route/morytania-prep.ts' }]);
    // Other goods, another quest and a death with no missing goods play nothing.
    expect(lostSickleSteps(myreque, 'RESULT fail quest-sweep routequest missing 1277:2', steps)).toEqual([]);
    expect(lostSickleSteps('scripts/aio-quester.ts sweep dragon', 'RESULT fail quest-sweep dragon missing 1539:12', steps)).toEqual([]);
    expect(lostSickleSteps(nature, 'RESULT fail died during wait condition quest sustain  died=true', steps)).toEqual([]);
});

test('a death during a quest plays the supply steps of that quest again before the next try', () => {
    const steps = (row: string) => (planRowInfo(planStageForRow(row)!.id)!.spec as { steps: { text: string; quest?: string }[] }).steps;
    const crest = steps('family-crest'), sweep = crest.find(s => s.text.includes(' sweep crest'))!, died = 'RESULT fail died during to jolly boar  died=true';
    expect(deathSupplySteps(sweep, died, crest).map(s => s.text.split(' ')[0]!)).toEqual(['scripts/route/crest-prep.ts', 'scripts/route/lundail-laws.ts']);
    const regicide = steps('regicide'), end = regicide.at(-1)!;
    expect(deathSupplySteps(end, died, regicide)).toEqual([regicide[0]!]);
    // The login saw the death, and the result names only the walk that it ended.
    const fenk = steps('qp-fenkenstrain'), castle = fenk.find(s => s.text.includes(' sweep fenk'))!, walk = 'RESULT fail quest-sweep fenk Error: Morytania walk failed: quest corridor stopped/deadline';
    expect(deathSupplySteps(castle, walk, fenk, true).map(s => s.text)).toContain('scripts/route/bronze-wire.ts 3');
    expect(deathSupplySteps(castle, walk, fenk)).toEqual([]);
    // A failure with the life still on, a supply step and a quest with no supply step play nothing.
    expect(deathSupplySteps(sweep, 'RESULT fail step join crest  died=false', crest)).toEqual([]);
    expect(deathSupplySteps(crest[1]!, died, crest)).toEqual([]);
    const ghost = steps('restless-ghost');
    expect(deathSupplySteps(ghost.at(-1)!, died, ghost)).toEqual([]);
    // The supplies of another quest in the row stay out.
    const chain = steps('qp-troll-chain'), troll = chain.find(s => s.text.includes(' sweep troll'))!, death = chain.find(s => s.text.includes(' sweep death'))!;
    expect(deathSupplySteps(troll, died, chain)).toEqual([]);
    expect(deathSupplySteps(death, died, chain)).toHaveLength(2);
});
