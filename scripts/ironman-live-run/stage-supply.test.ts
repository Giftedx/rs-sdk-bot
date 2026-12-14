import { expect, test } from 'bun:test';
import { KNIGHT_COINS_PER_TICK, openRowSweeps, rowCoinFarm, type AccountView } from './plan-row-live';
import { planRowInfo, planStageForRow } from './plan-stages';
import { stageSupply, supplyCoinShort } from './stage-supply';
import { coldTripScope, preparedLeg } from '../../packages/core/src/route-plan';
import { partnerStep, releaseBeforeStep, resolveInProcessStep, withOfflineTrip } from './plan-row-live';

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
    expect(cost(0).coins.floor).toBe(32045);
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
    expect(openRowSweeps(info.spec.steps, view(0, 0))).toEqual(['elemental', 'chompybird', 'totem', 'scorpion', 'tbwt', 'zanaris']);
    expect(openRowSweeps(info.spec.steps, view(0, 0, ['Elemental Workshop', 'Lost City']))).toEqual(['chompybird', 'totem', 'scorpion', 'tbwt']);
    const shilo = planRowInfo(planStageForRow('shilo-village')!.id);
    if (!shilo || 'gap' in shilo.spec) throw new Error('shilo-village has no row');
    expect(openRowSweeps(shilo.spec.steps, view(0, 0))).toEqual(['junglepotion', 'zombiequeen']);
    expect(openRowSweeps(shilo.spec.steps, view(0, 0, ['Jungle Potion']))).toEqual(['zombiequeen']);
});
