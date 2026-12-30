import { healthAt, healthFell } from '../src/hp-floor';
import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BotSDK } from '../../../vendor/rs-sdk/sdk/index';
import { classifyRawWorkerExit } from '../../brain/src/outcome-classifier';
import { classify as classifyHost, keptHostLine, superviseHost } from '../../practice/src/supervise-host';
import { isHpFloorLine, isHpFloorStop, supervise } from '../../practice/src/supervise';
import { startEatGuard } from '../src/eat-guard';
import { FLEE_HP } from '../src/death-recovery';
import { CALM_TICKS, COVERED_TICKS, ESCAPE_BUDGET, FREEZE_RUN_TICKS, anyPlannedLowHp, floorLine, freezeLine, hpFloorOf, hpFloorOff, playerMaxHitEstimate, startHpFloor, type HpFloorConfig } from '../src/hp-floor';
import { PROTECT, startPrayerGuard } from '../src/prayer-guard';
import { startInProcessSession } from '../src/inprocess';
import { questFoodDefinitions } from '../src/sustain';

const SHARK = 385;
const food = (id: number, slot: number, count = 1) => ({ id, slot, count, name: `food ${id}`, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] });
const SELF = 7;

// A small model of the game: each tick the client takes the inputs of the last tick. An eat heals; a walk moves the
// player one tile toward its target unless the target is in `walls` (the client refuses it). `hit` lowers Hitpoints.
function world(init: { hp?: number; max?: number; inventory?: any[]; at?: { x: number; z: number } } = {}) {
    let tick = 0;
    const w = {
        hp: init.hp ?? 10, max: init.max ?? 10, inventory: init.inventory ?? [] as any[],
        x: init.at?.x ?? 3200, z: init.at?.z ?? 3200, level: 0, dead: false, lifeId: 1,
        npcs: [] as any[], players: [] as any[], target: null as null | { x: number; z: number },
        walls: new Set<string>(), sent: [] as any[], eaten: 0,
    };
    const inbox: any[] = [];
    const listeners = new Set<() => void>();
    // Splat slots as the client keeps them (own-hitsplats.ts): a type and an end cycle, 30 cycles a tick.
    const splat = { damageTypes: [0, 0, 0, 0], damageCycles: [0, 0, 0, 0], next: 0 };
    const client = {
        localPlayer: splat,
        getClientCycle: () => tick * 30,
        executeBotAction(a: any) {
            w.sent.push(a);
            if (a.type === 'walkTo' && w.walls.has(`${a.x},${a.z}`)) return { success: false, reason: 'client_rejected', message: 'Failed to walk' };
            inbox.push(a);
            return { success: true };
        },
    };
    const state = () => ({
        tick,
        player: { worldX: w.x, worldZ: w.z, level: w.level, isDead: w.dead, hp: w.hp, maxHp: w.max, lifeId: w.lifeId },
        skills: [{ name: 'Hitpoints', level: w.hp, baseLevel: w.max }, { name: 'Magic', level: 1, baseLevel: 1 }],
        inventory: w.inventory.map(i => ({ ...i })), equipment: [], nearbyNpcs: w.npcs, nearbyPlayers: w.players,
    });
    let published = state();
    const s = {
        name: 'Fixture',
        sdk: { getState: () => published }, tick: () => tick, client,
        onTick(cb: () => void) { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async (a: any) => client.executeBotAction(a) as { success: boolean },
    };
    const advance = (n = 1) => {
        for (let k = 0; k < n; k++) {
            for (const a of inbox.splice(0)) {
                if (a.type === 'useInventoryItem') {
                    const item = w.inventory.find(i => i.slot === a.slot);
                    if (!item) continue;
                    if (--item.count <= 0) w.inventory.splice(w.inventory.indexOf(item), 1);
                    w.hp = Math.min(w.max, w.hp + (questFoodDefinitions().get(item.id)?.heal ?? 0));
                    w.eaten++;
                } else if (a.type === 'walkTo') w.target = { x: a.x, z: a.z };
            }
            if (w.target) {
                w.x += Math.sign(w.target.x - w.x); w.z += Math.sign(w.target.z - w.z);
                if (w.x === w.target.x && w.z === w.target.z) w.target = null;
            }
            tick++;
            published = state();
            for (const cb of [...listeners]) cb();
        }
    };
    const hit = (n: number) => { w.hp = Math.max(0, w.hp - n); };
    // A poison tick: the damage and a poison splat (hitmark_poison 2) that shows from the next tick on.
    const poison = (n: number) => {
        hit(n);
        const i = splat.next++ % 4;
        splat.damageTypes[i] = 2;
        splat.damageCycles[i] = (tick + 3) * 30;
    };
    const attacker = (over: Record<string, unknown> = {}) => ({ index: 3, id: 13, name: 'Wizard', combatLevel: 9, x: w.x + 1, z: w.z, distance: 1, targetIndex: 32768 + SELF, ...over });
    return { w, s, client, advance, hit, poison, attacker };
}

const start = (s: any, cfg: HpFloorConfig = {}) => {
    const lines: string[] = [], stops: string[] = [];
    const floor = startHpFloor(s, { log: l => lines.push(l), stop: r => { stops.push(r); }, ...cfg });
    return { floor, lines, stops };
};

test('Elvarg escape goes through the gate while a dry pack still has several breaths of HP', () => {
    const {w,s,advance,attacker,hit}=world({hp:64,max:99,at:{x:2855,z:9633}});
    const state=s.sdk.getState;
    s.sdk.getState=()=>({...state(),equipment:[{id:1540,slot:5}] as any,
        nearbyLocs:[{id:2607,x:2847,z:9636,optionsWithIndex:[{opIndex:1,text:'Open'}]}]});
    w.npcs=[attacker({id:742,name:'Elvarg',combatLevel:83})];
    const {floor,stops}=start(s);
    advance();
    hit(10);advance();
    expect(floor.escaping()).toBe(true);
    expect(w.sent.at(-1)).toMatchObject({type:'interactLoc',locId:2607,x:2847,z:9636,reason:'hp-floor'});
    w.x=2846;w.z=9636;advance(4);
    expect(w.sent.filter(a=>a.type==='interactLoc')).toHaveLength(1);
    expect(w.sent.filter(a=>a.type==='walkTo')).toEqual([{ type:'walkTo', x:2833, z:9658, running:true, reason:'hp-floor' }]);
    w.npcs=[attacker({id:93,name:'Skeleton',combatLevel:25})];
    s.sdk.getState=()=>({...state(), nearbyLocs:[{id:2610,x:2833,z:9657}]});
    advance(4);
    expect(w.sent.filter(a=>a.locId===2610)).toEqual([{type:'interactLoc', x:2833, z:9657,locId:2610,optionIndex:1,reason:'hp-floor'}]);
    expect(stops).toHaveLength(0);
    w.npcs=[];w.x=2833;w.z=3257;w.target=null;
    advance(CALM_TICKS + 1);
    expect(w.sent.at(-1).locId).toBe(2610);
    expect(stops[0]).toContain('escape=lair-rope at=2833,3257,0');
    floor.stop();
});

test('with a teleport in the pack, Elvarg gets the fight down to three breaths before the escape', async () => {
    const { w, s, advance, attacker, hit } = world({ hp: 61, max: 99, at: { x: 2848, z: 9637 }, inventory: [{ id: 556, slot: 0, count: 5, name: 'Air rune' }, { id: 563, slot: 1, count: 1, name: 'Law rune' }] });
    const state = s.sdk.getState;
    s.sdk.getState = () => ({ ...state(), equipment: [{ id: 1540, slot: 5 }] as any, skills: [{ name: 'Magic', level: 70, baseLevel: 70 }], nearbyLocs: [] });
    w.npcs = [attacker({ id: 742, name: 'Elvarg', combatLevel: 83 })];
    const { floor } = start(s);
    await new Promise(r => setTimeout(r, 0));
    while (!(await import('../src/magic-data')).nativeTeleport('camelot')) advance();
    await new Promise(r => setTimeout(r, 0));
    advance();
    // 51 of 99 is the point at which seed 12 of hosted run 52699455071 left Elvarg with 13 of 120 Hitpoints.
    hit(10); advance();
    expect(floor.escaping()).toBe(false);
    hit(10); advance();
    expect(w.hp).toBe(41);
    expect(floor.escaping()).toBe(false);
    hit(10); advance();
    expect(floor.escaping()).toBe(true);
    expect(w.sent.at(-1)).toMatchObject({ type: 'clickComponent', reason: 'hp-floor' });
    floor.stop();
});

test('with a teleport, only cakes hold the fight with Elvarg down to two breaths and not to the end of the cakes', async () => {
    const { w, s, advance, attacker, hit } = world({ hp: 41, max: 99, at: { x: 2849, z: 9634 }, inventory: [food(1891, 0), food(1893, 1), { id: 556, slot: 2, count: 5, name: 'Air rune' }, { id: 563, slot: 3, count: 1, name: 'Law rune' }] });
    const state = s.sdk.getState;
    s.sdk.getState = () => ({ ...state(), equipment: [{ id: 1540, slot: 5 }] as any, skills: [{ name: 'Magic', level: 70, baseLevel: 70 }], nearbyLocs: [] });
    w.npcs = [attacker({ id: 742, name: 'Elvarg', combatLevel: 83 })];
    const { floor } = start(s);
    await new Promise(r => setTimeout(r, 0));
    while (!(await import('../src/magic-data')).nativeTeleport('camelot')) advance();
    await new Promise(r => setTimeout(r, 0));
    advance();
    hit(10); advance();
    hit(10); advance();
    expect(w.hp).toBe(21);
    expect(floor.escaping()).toBe(false);
    hit(1); advance();
    expect(floor.escaping()).toBe(true);
    expect(w.sent.at(-1)).toMatchObject({ type: 'clickComponent', reason: 'hp-floor' });
    floor.stop();
});

test.each([1893, 2309])('Elvarg takes the gate at the flee line with cake and item %i before a generic walk can take over', secondFood => {
    const { w, s, advance, attacker, hit, client } = world({
        hp: 34, max: 99, at: { x: 2849, z: 9634 }, inventory: [food(1891, 0), food(secondFood, 1), { id: 35, slot: 2, count: 1 }],
    });
    const state = s.sdk.getState;
    s.sdk.getState = () => ({ ...state(), equipment: [{ id: 1540, slot: 5 }] as any,
        nearbyLocs: [{ id: 2607, x: 2847, z: 9636, optionsWithIndex: [{ opIndex: 1, text: 'Open' }] }] });
    w.npcs = [attacker({ id: 742, name: 'Elvarg', combatLevel: 83 })];
    let takeovers = 0;
    const { floor } = start(s, { fleeActive: () => false, takeOver: () => { takeovers++; } });
    advance();
    hit(w.hp - Math.floor(w.max * FLEE_HP) - 1);
    advance();
    expect(floor.escaping()).toBe(false);
    hit(1);
    advance();
    expect(w.hp).toBe(29);
    expect(takeovers).toBe(1);
    expect(w.sent.at(-1)).toMatchObject({ type: 'interactLoc', locId: 2607, x: 2847, z: 9636, reason: 'hp-floor' });
    expect(client.executeBotAction({ type: 'walkTo', x: 2857, z: 9626, reason: 'random-event' }).success).toBe(false);
    hit(13);
    advance();
    expect(w.sent.at(-1)).toMatchObject({ type: 'useInventoryItem', reason: 'hp-floor' });
    expect(takeovers).toBe(1);
    floor.stop();
});

test('a busy watcher alone, plain food, or a different attacker cannot trigger the lair retreat', () => {
    const { w, s, advance, attacker, hit } = world({
        hp: 29, max: 99, at: { x: 2849, z: 9634 }, inventory: [food(1895, 0)],
    });
    const dragon = attacker({ id: 742, name: 'Elvarg', combatLevel: 83 });
    w.npcs = [dragon];
    const { floor } = start(s, { fleeActive: () => true });
    advance();
    expect(floor.escaping()).toBe(false);
    w.inventory.push(food(SHARK, 1));
    hit(1);
    advance();
    expect(floor.escaping()).toBe(false);
    w.inventory.pop();
    w.npcs = [attacker()];
    hit(1);
    advance();
    expect(floor.escaping()).toBe(false);
    floor.stop();
});

test('a protected scorpion pursuing an escape still blocks logout and cannot strip melee cover', () => {
    const { w, s, advance, hit, attacker } = world({ hp: 10, max: 10, at: { x: 2603, z: 3155 } });
    const state = s.sdk.getState;
    let engaged = true, covered = false;
    const requests = () => w.sent.filter(a => a.type === 'togglePrayer').map(a => a.prayerIndex);
    s.sdk.getState = () => ({ ...state(), player: { ...state().player, combat: { inCombat: engaged, lastDamageTick: 2 } },
        prayers: { prayerLevel: 47, prayerPoints: 45, activePrayers: [...Array(14).fill(false), covered] } });
    const { floor, stops } = start(s);
    const guard = startPrayerGuard(s, { protect: false });
    try {
        advance(1);
        w.npcs = [attacker({ id: 271, name: 'Khazard Scorpion', combatLevel: 44 })];
        hit(2);
        advance(1);
        expect(floor.escaping()).toBe(true);
        covered = true;
        advance(18);
        expect(stops).toHaveLength(0);
        expect(requests()).toEqual([14]);
        expect(floor.stats().walks).toBeGreaterThan(1);
        w.npcs = [];
        advance(1);
        expect(stops).toHaveLength(0);
        engaged = false;
        advance(1);
        expect(stops).toHaveLength(1);
        covered = false;
        advance(1);
        expect(requests()).toEqual([14, 14]);
        expect(guard.stats().flicks).toBe(0);
        covered = true;
        floor.stop();
        advance(10);
        expect(requests().length).toBeGreaterThan(2);
    } finally {
        guard.stop();
        floor.stop();
    }
});

test('the floor line is two hits of the largest hit in reach, never a fixed number', () => {
    expect(floorLine(0)).toBe(0);
    expect(floorLine(3)).toBe(6);
    expect(floorLine(13)).toBe(26);
    expect(playerMaxHitEstimate(100)).toBe(26);
    expect(playerMaxHitEstimate(3)).toBe(4);
});

test('a quest can yield to the floor while its meal is pending and on cooldown', () => {
    const { w, s, advance, hit, attacker } = world({ hp: 20, max: 20, inventory: [food(SHARK, 0), food(SHARK, 1)] });
    const { floor } = start(s);
    try {
        advance(1);
        expect(floor.mealInFlight()).toBe(false);
        w.npcs = [attacker()];
        hit(17);
        advance(1);
        expect(floor.mealInFlight()).toBe(true);
        advance(1);
        expect(w.eaten).toBe(1);
        expect(floor.mealInFlight()).toBe(true);
        w.npcs = [];
        advance(3);
        expect(floor.mealInFlight()).toBe(false);
    } finally { floor.stop(); }
});

test('eats held food at the floor with no script attack, and logs one HP_FLOOR eat line', () => {
    const { w, s, advance, hit, attacker } = world({ hp: 10, max: 10, inventory: [food(SHARK, 0), food(SHARK, 1)] });
    const { floor, lines } = start(s);
    w.npcs = [attacker()];
    advance(2);
    hit(5);
    advance(2);
    expect(w.eaten).toBe(1);
    expect(floor.stats().eats).toBe(1);
    expect(lines.filter(l => l.startsWith('HP_FLOOR eat ')).length).toBe(1);
    expect(floor.escaping()).toBe(false);
});

test('food that freezes the player never pins it in a crowd (route chain 51582777842 seed 11)', () => {
    const BATTA = 2231;
    const eatTicks = (w: any) => w.sent.filter((a: any) => a.type === 'useInventoryItem').length;
    expect(freezeLine(168, 14, 75)).toBe(37);
    expect(freezeLine(168, 25, 75)).toBe(50);
    expect(freezeLine(20, 25, 75)).toBe(20);
    // Seven archers in view: the line is above 75 Hitpoints. One hit of 14 is no reason to stand still.
    const crowd = (attacker: any) => Array.from({ length: 7 }, (_, i) => attacker({ index: 10 + i, id: 1458, name: 'Monkey Archer', combatLevel: 86 }));
    const run = world({ hp: 75, max: 75, inventory: Array.from({ length: 12 }, (_, i) => food(BATTA, i)) });
    const { floor } = start(run.s);
    run.w.npcs = crowd(run.attacker);
    run.advance(2); run.hit(14); run.advance(6);
    expect(floor.line().floor).toBeGreaterThan(75);
    expect(eatTicks(run.w)).toBe(0);
    expect(floor.escaping()).toBe(false);
    // At low Hitpoints it eats once, then leaves ticks to move.
    run.hit(30); run.advance(4 + FREEZE_RUN_TICKS - 1);
    expect(eatTicks(run.w)).toBe(1);
    // Food with no freeze goes first, at the full line.
    const both = world({ hp: 75, max: 75, inventory: [food(BATTA, 0), food(SHARK, 1)] });
    start(both.s);
    both.w.npcs = crowd(both.attacker);
    both.advance(2); both.hit(14); both.advance(2);
    expect(both.w.inventory.map((i: any) => i.id)).toEqual([BATTA]);
});

test('does not eat above the floor, and not while no damage arrives', () => {
    const { w, s, advance, hit } = world({ hp: 50, max: 60, inventory: [food(SHARK, 0)] });
    start(s);
    advance(2);
    hit(4);
    advance(3);
    // One hit of 4: the floor is 8, Hitpoints 46.
    expect(w.eaten).toBe(0);
    // Low Hitpoints with no damage and no attacker: no eat, no escape.
    const low = world({ hp: 5, max: 60, inventory: [food(SHARK, 0)] });
    const quiet = start(low.s);
    low.advance(40);
    expect(low.w.eaten).toBe(0);
    expect(quiet.floor.escaping()).toBe(false);
});

test('with no food left a fight that hits half the Hitpoints escapes even at full Hitpoints', () => {
    const { w, s, advance, hit, attacker } = world({ hp: 10, max: 10, inventory: [food(SHARK, 0)] });
    const { floor } = start(s);
    w.npcs = [attacker()];
    advance(1);
    hit(5);
    advance(2);
    // The shark healed to 10; the floor is two hits of 5, so the next tick escapes with no food.
    expect(w.eaten).toBe(1);
    expect(floor.line().floor).toBe(10);
    expect(floor.escaping()).toBe(true);
});

test('aggressive NPCs that target the player without a hit never start an escape at full Hitpoints', () => {
    const { w, s, advance, hit, attacker } = world({ hp: 68, max: 68 });
    const { floor, lines, stops } = start(s);
    // Four attackers of combat level 57-73: the estimate floor reaches the full 68 Hitpoints.
    w.npcs = [
        attacker({ index: 3, id: 99001, combatLevel: 57 }),
        attacker({ index: 4, id: 99002, combatLevel: 57 }),
        attacker({ index: 5, id: 99003, combatLevel: 73 }),
        attacker({ index: 6, id: 99004, combatLevel: 25 }),
    ];
    advance(20);
    expect(floor.line().floor).toBeGreaterThanOrEqual(68);
    expect(floor.escaping()).toBe(false);
    expect(lines.some(l => l.startsWith('HP_FLOOR escape '))).toBe(false);
    expect(stops).toEqual([]);
    // A hit that lands at the floor with no food still escapes.
    hit(3);
    advance(1);
    expect(floor.escaping()).toBe(true);
});

test('an attacker the bot does not see (npc@-1) still sets the floor from the Hitpoints it lost', () => {
    const { w, s, advance, hit } = world({ hp: 10, max: 10 });
    const { floor, lines } = start(s);
    advance(2);
    hit(2);
    advance(1);
    hit(2);
    advance(1);
    expect(floor.line()).toEqual({ floor: 4, maxHit: 2 });
    expect(lines.some(l => /^HP_FLOOR escape hp=6\/10 floor=4 /.test(l))).toBe(false);
    hit(2);
    advance(1);
    expect(lines.some(l => /^HP_FLOOR escape hp=4\/10 floor=4 maxHit=2 food=0 .* by=unseen /.test(l))).toBe(true);
});

test('a poison tick with a big hit still in the window never escapes (route chain 50382762132 seed 7)', () => {
    const { s, advance, hit, poison } = world({ hp: 99, max: 99 });
    const { floor, lines, stops } = start(s);
    advance(2);
    hit(27);
    advance(1);
    expect(floor.line()).toEqual({ floor: 54, maxHit: 27 });
    advance(40);
    expect(floor.poisonHit()).toBe(false);
    for (let k = 0; k < 6; k++) { poison(4); advance(30); }
    expect(floor.poisonHit()).toBe(true);
    expect(lines.some(l => l.startsWith('HP_FLOOR escape '))).toBe(false);
    expect(floor.escaping()).toBe(false);
    expect(stops).toEqual([]);
    // An attacker's hit at the floor with no food still escapes.
    hit(4);
    advance(1);
    expect(floor.poisonHit()).toBe(false);
    expect(lines.some(l => /^HP_FLOOR escape hp=44\/99 floor=54 /.test(l))).toBe(true);
});

test('with no food the floor refuses script moves, walks back along its trail, and stops the run once calm', async () => {
    const { w, s, client, advance, hit, attacker } = world({ hp: 10, max: 10, at: { x: 3190, z: 3200 } });
    const { floor, lines, stops } = start(s);
    // The bot walks east 12 tiles to the Wizard: those tiles are its trail.
    for (let i = 0; i < 12; i++) { w.x++; advance(1); }
    w.npcs = [attacker()];
    hit(5);
    advance(1);
    expect(floor.escaping()).toBe(true);
    expect(lines.filter(l => l.startsWith('HP_FLOOR escape ')).length).toBe(1);
    // A script input that moves or attacks is refused; an eat or a logout click passes.
    expect((client.executeBotAction({ type: 'interactNpc', npcIndex: 3, optionIndex: 2 }) as any).success).toBe(false);
    expect((client.executeBotAction({ type: 'walkTo', x: 3203, z: 3200 }) as any).success).toBe(false);
    expect((client.executeBotAction({ type: 'clickComponent', componentId: 1 }) as any).success).toBe(true);
    const walk = w.sent.find(a => a.type === 'walkTo' && a.reason === 'hp-floor');
    expect(walk).toBeDefined();
    // A trail tile at least ESCAPE_DIST tiles from the Wizard, back the way the bot came (west).
    expect(walk.x).toBe(3193);
    expect(walk.z).toBe(3200);
    await Bun.sleep(0);
    // The Wizard drops the target: once no damage arrived for CALM_TICKS ticks the run ends.
    w.npcs = [];
    advance(CALM_TICKS + 1);
    expect(stops.length).toBe(1);
    expect(stops[0]).toMatch(/^stop=hp-floor hp=5\/10 floor=\d+ maxHit=\d+ food=0 by=Wizard#13 escape=walk at=/);
    expect(lines.filter(l => l.startsWith('HP_FLOOR stop ')).length).toBe(1);
    advance(20);
    expect(stops.length).toBe(1);
});

test.each(['seen', 'out of sight'])('a chased player never runs back to the far end of the trail, with the attacker %s', view => {
    // A hunter in the Wilderness bone yard: the bot came from the south-west, stood in the yard, and fled the same way.
    const { w, s, advance, hit } = world({ hp: 99, max: 99, at: { x: 3200, z: 3720 } });
    const { floor } = start(s);
    for (let i = 0; i < 25; i++) { w.x++; w.z++; advance(1); }
    advance(3);
    const yard = { x: w.x, z: w.z };
    const hunter: any = { index: 865, name: 'Hunter', combatLevel: 126, combatTargetType: 'player', combatTargetIndex: SELF, x: w.x + 1, z: w.z };
    w.players = [hunter];
    expect(floor.escapedFrom()).toBeNull();
    hit(60);
    advance(1);
    let far = 0;
    for (let i = 0; i < 40; i++) {
        hunter.x = w.x + 5; hunter.z = w.z + 5;
        if (view !== 'seen') w.players = [];
        if (i % 5 === 0) hit(1);
        advance(1);
        const away = Math.max(yard.x - w.x, yard.z - w.z);
        expect(away).toBeGreaterThanOrEqual(far - 1);
        far = Math.max(far, away);
    }
    expect(far).toBeGreaterThan(20);
    expect(floor.escapedFrom()).toBe('player:Hunter');
});

test('crossing a locked boundary breaks the trail and a rejected direction costs no tick', async () => {
    const { w, s, advance, hit, attacker } = world({ hp: 10, max: 10, at: { x: 2617, z: 3168 } });
    const { floor } = start(s);
    advance(10);
    w.x = 2603; w.z = 3155;
    w.walls.add('2597,3155');
    w.npcs = [attacker()];
    hit(5);
    advance(1);
    await Bun.sleep(0);
    const walks = w.sent.filter(a => a.type === 'walkTo');
    expect(walks).toHaveLength(2);
    expect(walks[0]).toMatchObject({ x: 2597, z: 3155 });
    expect(walks[1].x).toBeLessThan(2603);
    expect(floor.stats().refusedTiles).toBe(1);
    floor.stop();
});

test('a walk the client refuses is never sent again; the floor picks another tile', async () => {
    const { w, s, advance, hit, attacker } = world({ hp: 10, max: 10 });
    start(s);
    // No trail: the rays. The first ray (straight away from the Wizard, west) is a wall.
    w.walls.add(`${w.x - 6},${w.z}`);
    w.npcs = [attacker()];
    advance(1);
    hit(5);
    for (let i = 0; i < 6; i++) { advance(1); await Bun.sleep(0); }
    const walks = w.sent.filter(a => a.type === 'walkTo' && a.reason === 'hp-floor').map(a => `${a.x},${a.z}`);
    expect(walks[0]).toBe(`${3200 - 6},3200`);
    expect(walks.filter(k => k === walks[0]).length).toBe(1);
    expect(new Set(walks).size).toBeGreaterThanOrEqual(2);
});

test('the escape ends the run at its budget when the damage goes on', async () => {
    const { w, s, advance, hit, attacker } = world({ hp: 30, max: 30 });
    const { stops } = start(s);
    w.npcs = [attacker({ combatLevel: 33 })];
    advance(1);
    hit(20);
    for (let i = 0; i < ESCAPE_BUDGET + 2; i++) { w.npcs = [attacker({ combatLevel: 33 })]; advance(1); await Bun.sleep(0); }
    expect(stops.length).toBe(1);
    expect(stops[0]).toMatch(/escape=walk-timeout /);
});

test('while the flee guard moves the player the floor sends no walk; when it stands still the floor takes over', () => {
    const { w, s, advance, hit, attacker } = world({ hp: 10, max: 10 });
    let busy = true, took = 0;
    start(s, { fleeActive: () => busy, takeOver: () => { took++; busy = false; } });
    w.npcs = [attacker()];
    advance(1);
    hit(5);
    for (let i = 0; i < 3; i++) { w.x--; advance(1); }
    expect(w.sent.filter(a => a.reason === 'hp-floor').length).toBe(0);
    expect(took).toBe(0);
    advance(4);
    expect(took).toBe(1);
    expect(w.sent.some(a => a.type === 'walkTo' && a.reason === 'hp-floor')).toBe(true);
});

test("the flee job's own walk passes the floor while the floor delegates; after the take-over it does not", () => {
    const { w, s, advance, hit, attacker } = world({ hp: 10, max: 10 });
    let busy = true;
    start(s, { fleeActive: () => busy, takeOver: () => { busy = false; } });
    w.npcs = [attacker()];
    advance(1);
    hit(5);
    advance(1);
    // gate.ts send adds reason 'random-event' to the flee job's walk.
    expect((s.client.executeBotAction({ type: 'walkTo', x: 3190, z: 3200, reason: 'random-event' }) as any).success).toBe(true);
    expect((s.client.executeBotAction({ type: 'walkTo', x: 3190, z: 3200 }) as any).success).toBe(false);
    busy = false;
    advance(1);
    expect((s.client.executeBotAction({ type: 'walkTo', x: 3190, z: 3200, reason: 'random-event' }) as any).success).toBe(false);
});

test('a death ends the escape and lets death recovery move the player', () => {
    const { w, s, client, advance, hit, attacker } = world({ hp: 10, max: 10 });
    const { floor, lines } = start(s);
    w.npcs = [attacker()];
    advance(1);
    hit(5);
    advance(1);
    expect(floor.escaping()).toBe(true);
    w.dead = true;
    advance(1);
    expect(floor.escaping()).toBe(false);
    expect(lines.some(l => l.startsWith('HP_FLOOR dead '))).toBe(true);
    expect((client.executeBotAction({ type: 'walkTo', x: 1, z: 1 }) as any).success).toBe(true);
});

test("the floor's eat does not make the eat guard yield to a script eater", () => {
    const { w, s, advance, hit, attacker } = world({ hp: 10, max: 10, inventory: [food(SHARK, 0), food(SHARK, 1)] });
    startHpFloor(s, { log: () => {}, stop: () => {} });
    const guard = startEatGuard(s as any, { fightOnly: true });
    w.npcs = [attacker()];
    advance(1);
    hit(5);
    advance(2);
    expect(w.eaten).toBeGreaterThanOrEqual(1);
    expect(guard.stats().yielded).toBe(false);
});

test('every session that startInProcessSession opens has the floor; SESSION_HP_FLOOR=0 removes it only on a local server', async () => {
    const base = mkdtempSync(join(tmpdir(), 'hp-floor-'));
    class FakeActions { constructor(public sdk: unknown) {} }
    const fakeStart = async (o: any) => {
        let done = false, resolveStopped!: (v: unknown) => void;
        const stopped = new Promise(r => { resolveStopped = r; });
        const end = (reason: string) => { if (done) return; done = true; o.onEnd({ reason }); resolveStopped({ reason }); };
        const client: any = { collectBotState: () => ({}), executeBotAction: () => ({ success: true }), setOnGameTickCallback: () => {}, end };
        o.onClient(client);
        return { client, stop: () => end('stopped'), stopped };
    };
    const open = (name: string) => startInProcessSession({ name, password: 'fixture-only', server: 'localhost:8888' }, {
        startSession: fakeStart, sdk: new BotSDK({ botUsername: name, password: 'fixture-only', autoLaunchBrowser: false, autoReconnect: false } as any),
        Actions: FakeActions as any, cacheDir: base, lifecycle: { root: join(base, 'lifecycle') }, recordOwned: () => {},
    });
    const prior = process.env.SESSION_HP_FLOOR;
    try {
        delete process.env.SESSION_HP_FLOOR;
        const a = await open('FloorA');
        expect(hpFloorOf(a)).toBeDefined();
        process.env.SESSION_HP_FLOOR = '0';
        const b = await open('FloorB');
        expect(hpFloorOf(b)).toBeUndefined();
        (a.client as any).end('logged-out'); (b.client as any).end('logged-out');
    } finally {
        if (prior === undefined) delete process.env.SESSION_HP_FLOOR; else process.env.SESSION_HP_FLOOR = prior;
        rmSync(base, { recursive: true, force: true });
    }
});

test('only a local server runs a session with no floor', () => {
    expect(hpFloorOff({}, false, 'scripts/pk.ts')).toBe(false);
    expect(hpFloorOff({ SESSION_HP_FLOOR: '0' }, false, 'scripts/woodcutting.ts')).toBe(false);
    expect(hpFloorOff({ SESSION_HP_FLOOR: '0' }, true, 'scripts/woodcutting.ts')).toBe(true);
    expect(hpFloorOff({}, true, 'C:\\repo\\scripts\\measure\\pk-spar-climb.ts')).toBe(true);
    expect(hpFloorOff({}, true, 'scripts/gather-combat.ts')).toBe(false);
    expect(hpFloorOff({}, true, 'packages/workers/test/pvp-kill-feed.test.ts')).toBe(false);
    expect(hpFloorOff({}, true, 'C:\\repo\\scripts\\pk-spar.spec.ts')).toBe(false);
    expect(hpFloorOff({}, true, 'scripts/ironman-live-run/run-module.ts')).toBe(false);
});

test('a hp-floor end is a defect: the supervisor blocks the job and the brain quarantines the activity', async () => {
    const result = 'RESULT fail stop=hp-floor hp=4/59 floor=10 maxHit=5 food=0 by=Giant#117 escape=walk at=3110,9840,0 ticks=14';
    expect(isHpFloorStop(result)).toBe(true);
    expect(isHpFloorStop('RESULT ok stop=hp-floor')).toBe(false);
    expect(isHpFloorLine('  | HP_FLOOR escape hp=4/59 floor=10')).toBe(true);
    let runs = 0;
    const r = await supervise({ run: async () => { runs++; return { stdout: result, exitCode: 1 }; }, stopped: () => false, pause: async () => {}, maxRestarts: 20 });
    expect(r).toEqual({ reason: 'blocked', runs: 1 });
    expect(runs).toBe(1);
    // A script that printed its own RESULT after the floor's escape: the HP_FLOOR line still ends the job.
    const own = await supervise({ run: async () => ({ stdout: 'HP_FLOOR escape hp=2/10 floor=6\nRESULT fail Error: combat travel original owner/life/stop', exitCode: 1 }), stopped: () => false, pause: async () => {}, maxRestarts: 20 });
    expect(own.reason).toBe('blocked');
    expect(classifyHost(result, false)).toBe('blocked');
    // A hosted account whose script printed another failure after the floor's escape ends as blocked; its peer retries.
    expect(keptHostLine('[Ana]   | HP_FLOOR escape hp=2/10 floor=6')).toBe('HAna');
    let hostRuns = 0;
    const host = await superviseHost(['Ana', 'Bob'], {
        run: async () => { hostRuns++; return { stdout: '[Ana] HP_FLOOR escape hp=2/10 floor=6\n[Ana] RESULT fail Error: combat travel original owner/life/stop\n[Bob] RESULT ok', exitCode: 1 }; },
        stopped: () => false, pause: async () => {}, maxRestarts: 5,
    });
    expect(host.ends).toEqual({ Ana: 'blocked', Bob: 'done' });
    expect(hostRuns).toBe(1);
    const out = classifyRawWorkerExit({ activityId: 'gather-combat:giant', account: 'Bot1', exitCode: 1, status: result, ticksElapsed: 300 });
    expect(out.kind).toBe('worker_defect');
    expect((out as { faultSignature?: string }).faultSignature).toBe('hp-floor');
});

test('escape wields an inventory elemental staff before casting teleport, and supports members teleports', async () => {
    const { nativeTeleport } = await import('../src/magic-data');
    const { componentId } = await import('../src/logout');
    const varrockCom = componentId(nativeTeleport('varrock').component);
    const camelotCom = componentId(nativeTeleport('camelot').component);

    // 1) Staff of air (1381) in inventory + 1 Fire (554) + 1 Law (563) + 0 Air -> equips staff then clicks Varrock teleport.
    let tick = 0, hp = 10, x = 3200, z = 3200, equipment: any[] = [];
    const inventory: any[] = [
        { id: 1381, slot: 0, count: 1, name: 'Staff of air', optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] },
        { id: 554, slot: 1, count: 1, name: 'Fire rune' },
        { id: 563, slot: 2, count: 1, name: 'Law rune' },
    ];
    const sent: any[] = [];
    const listeners = new Set<() => void>();
    const makeSession = (magicLevel: number, inv: any[], at = { x: 3200, z: 3200 }) => {
        tick = 0; hp = 10; x = at.x; z = at.z; equipment = []; sent.length = 0; listeners.clear();
        const s: any = {
            name: 'TeleBot',
            tick: () => tick,
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            sdk: {
                getState: () => ({
                    tick,
                    player: { worldX: x, worldZ: z, level: 0, isDead: false, hp, maxHp: 10 },
                    skills: [{ name: 'Hitpoints', level: hp, baseLevel: 10 }, { name: 'Magic', level: magicLevel, baseLevel: magicLevel }],
                    inventory: inv, equipment,
                    nearbyNpcs: [{ index: 3, id: 13, name: 'Wizard', combatLevel: 9, x: x + 1, z, distance: 1, targetIndex: 32768 + SELF }],
                    nearbyPlayers: [],
                }),
            },
            direct: async (a: any) => {
                sent.push(a);
                if (a.type === 'useInventoryItem' && inv[a.slot]?.id === 1381) {
                    equipment = [{ id: 1381, slot: 3, count: 1 }];
                } else if (a.type === 'clickComponent' && (a.componentId === varrockCom || a.componentId === camelotCom)) {
                    x = 3213; z = 3424;
                }
                return { success: true };
            },
        };
        const floor = startHpFloor(s, { log: () => {}, stop: () => {} });
        const step = async (n = 1) => {
            for (let i = 0; i < n; i++) { tick++; for (const cb of [...listeners]) cb(); await Bun.sleep(0); }
        };
        return { floor, step };
    };

    const a = makeSession(25, inventory);
    await Bun.sleep(20);
    await a.step(1);
    hp = 5;
    await a.step(3);
    expect(sent.map(x => x.type)).toEqual(['useInventoryItem', 'clickComponent']);
    expect(sent[1].componentId).toBe(varrockCom);
    expect(a.floor.stats().teleports).toBe(1);
    a.floor.stop();

    // 2) Members fallback: Magic 45 + 5 Air (556) + 1 Law (563), no Fire/Earth/Water -> casts Camelot.
    const b = makeSession(45, [
        { id: 556, slot: 0, count: 5, name: 'Air rune' },
        { id: 563, slot: 1, count: 1, name: 'Law rune' },
    ]);
    await b.step(1);
    hp = 5;
    await b.step(2);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ type: 'clickComponent', componentId: camelotCom });
    expect(b.floor.stats().teleports).toBe(1);
    b.floor.stop();

    // 3) On Entrana with Staff of air in inventory (no Air runes): does NOT attempt staff equip, walks instead.
    const c = makeSession(25, inventory, { x: 2834, z: 3335 });
    await c.step(1);
    hp = 5;
    await c.step(2);
    expect(sent.some(act => act.type === 'useInventoryItem')).toBe(false);
    expect(sent.some(act => act.type === 'walkTo')).toBe(true);
    c.floor.stop();
});

test('a script that resumes goes on after the teleport: no stop, no refused walk and no second escape', async () => {
    const { nativeTeleport } = await import('../src/magic-data');
    const { componentId } = await import('../src/logout');
    const camelot = componentId(nativeTeleport('camelot').component);
    // The server drops the first `lost` casts.
    for (const [resumes, lost] of [[true, 0], [true, 1], [false, 0]] as const) {
        let casts = 0;
        const f = world({ hp: 99, max: 99, inventory: [{ id: 556, slot: 0, count: 5, name: 'Air rune' }, { id: 563, slot: 1, count: 1, name: 'Law rune' }] });
        const read = f.s.sdk.getState;
        f.s.sdk.getState = () => { const st = read(); st.skills[1] = { name: 'Magic', level: 45, baseLevel: 45 }; return st; };
        const send = f.s.direct;
        f.s.direct = async (a: any) => {
            if (a.type === 'clickComponent' && a.componentId === camelot && casts++ >= lost) { f.w.x = 2757; f.w.z = 3477; f.w.npcs = []; return { success: true }; }
            return send(a);
        };
        let taken = 0;
        const { floor, lines, stops } = start(f.s, { resumes: () => resumes, takeOver: () => { taken++; } });
        await Bun.sleep(20);
        const step = async (n: number) => { for (let i = 0; i < n; i++) { f.advance(); await Bun.sleep(0); } };
        await step(1);
        f.w.npcs = [f.attacker()];
        f.hit(60);
        await step(4 + 6 * lost);
        const walk = f.client.executeBotAction({ type: 'walkTo', x: 2760, z: 3480 });
        await step(40);
        expect([floor.stats().escapes, floor.escaping(), stops.length, taken, (walk as any).success, lines.filter(l => l.includes('resume')).length])
            .toEqual(resumes ? [1, false, 0, 0, true, 1] : [1, true, 1, 1, false, 0]);
        floor.stop();
    }
});

test('quest-locked members teleports stay gated until completed and simWorn preserves non-weapon equipment', async () => {
    const { nativeTeleport } = await import('../src/magic-data');
    const { componentId } = await import('../src/logout');
    const { questDefinitions } = await import('../src/quest-status');
    const ardougneCom = componentId(nativeTeleport('ardougne').component);
    const plagueCityId = questDefinitions().find(q => q.key === 'elena' || q.key === 'plaguecity' || /plague city/i.test(q.name))!.id;

    const runCase = async (opts: { varps?: Record<string, number>; completeQuestId?: number; inv: any[]; equip?: any[] }) => {
        let tick = 0, hp = 10, x = 3200, z = 3200;
        let equipment = opts.equip ? [...opts.equip] : [];
        const sent: any[] = [];
        const listeners = new Set<() => void>();
        const s: any = {
            name: 'QuestTeleBot',
            tick: () => tick,
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            client: {
                ingame: true,
                ifType: (id: number) => ({ colour: id === opts.completeQuestId ? 0x00f800 : 0xf80000 }),
            },
            sdk: {
                getState: () => ({
                    tick,
                    player: { worldX: x, worldZ: z, level: 0, isDead: false, hp, maxHp: 10 },
                    skills: [{ name: 'Hitpoints', level: hp, baseLevel: 10 }, { name: 'Magic', level: 61, baseLevel: 61 }],
                    inventory: opts.inv,
                    equipment,
                    ...(opts.varps ? { varps: opts.varps } : {}),
                    nearbyNpcs: [{ index: 3, id: 13, name: 'Wizard', combatLevel: 9, x: x + 1, z, distance: 1, targetIndex: 32768 + SELF }],
                    nearbyPlayers: [],
                }),
            },
            direct: async (a: any) => {
                sent.push(a);
                if (a.type === 'useInventoryItem') {
                    const item = opts.inv.find(i => i.slot === a.slot);
                    equipment = [...equipment.filter(e => e.slot !== 3), { id: item?.id ?? 1383, slot: 3, count: 1 }];
                } else if (a.type === 'clickComponent') {
                    x = 2661; z = 3305;
                }
                return { success: true };
            },
        };
        const floor = startHpFloor(s, { log: () => {}, stop: () => {} });
        await Bun.sleep(20);
        tick++; for (const cb of [...listeners]) cb(); await Bun.sleep(0);
        hp = 5;
        for (let i = 0; i < 3; i++) { tick++; for (const cb of [...listeners]) cb(); await Bun.sleep(0); }
        floor.stop();
        return { sent, equipment };
    };

    // Magic 61 with Ardougne/Watchtower/Trollheim runes (no Air runes for F2P/Camelot) and no quest completion -> skips quest teleports, walks immediately.
    const gated = await runCase({
        inv: [
            { id: 563, slot: 0, count: 10, name: 'Law rune' },
            { id: 555, slot: 1, count: 5, name: 'Water rune' },
            { id: 557, slot: 2, count: 5, name: 'Earth rune' },
            { id: 554, slot: 3, count: 5, name: 'Fire rune' },
        ],
    });
    expect(gated.sent.some(a => a.type === 'clickComponent')).toBe(false);
    expect(gated.sent.some(a => a.type === 'walkTo')).toBe(true);

    // Live questlist completion unlock enables Ardougne teleport while preserving non-weapon equipment on staff swap.
    const unlocked = await runCase({
        completeQuestId: plagueCityId,
        equip: [{ id: 1052, slot: 1, count: 1 }],
        inv: [
            { id: 1383, slot: 0, count: 1, name: 'Staff of water', optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] },
            { id: 563, slot: 1, count: 2, name: 'Law rune' },
        ],
    });
    expect(unlocked.sent.map(x => x.type)).toEqual(['useInventoryItem', 'clickComponent']);
    expect(unlocked.sent[1].componentId).toBe(ardougneCom);
    expect(unlocked.equipment.some(e => e.slot === 1 && e.id === 1052)).toBe(true);

    // varps fallback also unlocks Ardougne teleport for unit tests without live questlist flags.
    const viaVarp = await runCase({
        varps: { elenaquest: 29 },
        inv: [
            { id: 563, slot: 0, count: 2, name: 'Law rune' },
            { id: 555, slot: 1, count: 2, name: 'Water rune' },
        ],
    });
    expect(viaVarp.sent).toEqual([{ type: 'clickComponent', componentId: ardougneCom, reason: 'hp-floor' }]);
});

test('uses Rev-289 npcThreats maxHit when id is known and zeroes single-style attackers matching active protection prayer', () => {
    let tick = 0, hp = 99, prayerPoints = 50;
    let activePrayers = Array(15).fill(false);
    let npcs: any[] = [];
    const listeners = new Set<() => void>();
    const s: any = {
        name: 'PrayerFloor',
        tick: () => tick,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        sdk: {
            getState: () => ({
                tick,
                player: { worldX: 3200, worldZ: 3200, level: 0, isDead: false, hp, maxHp: 99 },
                skills: [{ name: 'Hitpoints', level: hp, baseLevel: 99 }, { name: 'Prayer', level: prayerPoints, baseLevel: 99 }],
                prayers: { activePrayers, prayerPoints },
                inventory: [food(SHARK, 0), food(SHARK, 1)],
                equipment: [],
                nearbyNpcs: npcs,
                nearbyPlayers: [],
            }),
        },
        direct: async () => ({ success: true }),
    };
    const floor = startHpFloor(s, { log: () => {}, stop: () => {} });
    const step = () => { tick++; for (const cb of [...listeners]) cb(); };

    // Skeleton #1471 (combatLevel 142, npcMaxHitEstimate=19, npcThreats maxHit=10, single-style melee).
    npcs = [{ index: 1, id: 1471, name: 'Skeleton', combatLevel: 142, x: 3201, z: 3200, targetIndex: 32768 + SELF }];
    step();
    expect(floor.line()).toEqual({ floor: 20, maxHit: 10 });

    // Protect from Melee (14) with prayerPoints > 0 zeroes Skeleton's estimate; drops (e.g. falling rocks) still count.
    activePrayers = Array.from({ length: 15 }, (_, i) => i === 14);
    step();
    expect(floor.line()).toEqual({ floor: 0, maxHit: 0 });
    hp = 97;
    step();
    expect(floor.line()).toEqual({ floor: 4, maxHit: 2 });

    // Prayer points = 0 restores Skeleton's estimate (10 -> floor 20).
    prayerPoints = 0;
    step();
    expect(floor.line()).toEqual({ floor: 20, maxHit: 10 });

    // Multi-style Black dragon #54 is NOT zeroed by Protect from Magic (12) alone.
    prayerPoints = 50;
    activePrayers = Array.from({ length: 15 }, (_, i) => i === 12);
    npcs = [{ index: 2, id: 54, name: 'Black dragon', combatLevel: 227, x: 3201, z: 3200, targetIndex: 32768 + SELF }];
    step();
    expect(floor.line().maxHit).toBeGreaterThan(2);

    // Shadow spider #58 uses Rev-289 maxHit=5 (floor 10) rather than npcMaxHitEstimate(52)=8 (floor 16).
    activePrayers = Array(15).fill(false);
    npcs = [{ index: 3, id: 58, name: 'Shadow spider', combatLevel: 52, x: 3201, z: 3200, targetIndex: 32768 + SELF }];
    step();
    expect(floor.line()).toEqual({ floor: 10, maxHit: 5 });

    // Missing id falls back to npcMaxHitEstimate(combatLevel).
    npcs = [{ index: 4, name: 'Unknown', combatLevel: 52, x: 3201, z: 3200, targetIndex: 32768 + SELF }];
    step();
    expect(floor.line()).toEqual({ floor: 16, maxHit: 8 });
    floor.stop();
});

test('plannedLowHp skips eating and escaping while tracking Hitpoints drops and trail', () => {
    const { w, s, advance, hit, attacker } = world({ hp: 99, max: 99, inventory: [food(SHARK, 0)] });
    let lowPlanned = true;
    const { floor, stops } = start(s, { plannedLowHp: () => lowPlanned });
    w.npcs = [attacker({ index: 3, id: 99010, combatLevel: 60 })];
    advance(1);
    // Simulate walking along a trail while taking damage down to 1 HP (e.g. Koschei 4th form).
    w.x++;
    hit(90);
    advance(2);
    w.x++;
    hit(8);
    advance(2);
    expect(w.hp).toBe(1);
    expect(w.eaten).toBe(0);
    expect(floor.escaping()).toBe(false);
    expect(stops).toEqual([]);
    // Drop of 90 was still tracked while plannedLowHp was true.
    expect(floor.line()).toEqual({ floor: 180, maxHit: 90 });

    // Once plannedLowHp turns off, the floor acts normally using the tracked HP and trail.
    lowPlanned = false;
    advance(2);
    expect(w.eaten).toBe(1);
    floor.stop();
});

test('a plan for low Hitpoints ends an escape that began before it', () => {
    const { w, s, advance, hit, attacker } = world({ hp: 17, max: 17, inventory: [] });
    let lowPlanned = false;
    const { floor, stops } = start(s, { plannedLowHp: () => lowPlanned });
    w.npcs = [attacker({ index: 3, id: 99010, combatLevel: 60 })];
    advance(1);
    hit(8);
    advance(1);
    expect(floor.escaping()).toBe(true);
    lowPlanned = true;
    advance(1);
    expect(floor.escaping()).toBe(false);
    expect(stops).toEqual([]);
    floor.stop();
});

test('unreachable, distant melee-only, knockout-only, and non-attackable NPCs do not bloat HP floor estimate', () => {
    const { w, s, advance, attacker } = world({ hp: 78, max: 78, inventory: [food(SHARK, 0)] });
    const { floor } = start(s);
    // Unreachable melee guard, distant chasing melee guard (>2), named knockout guard, and Talk-to NPC give 0 estimate.
    w.npcs = [
        attacker({ index: 1, id: 1455, name: 'Monkey Guard', combatLevel: 149, reachable: false, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] }),
        attacker({ index: 4, id: 1455, name: 'Monkey Guard', combatLevel: 149, x: w.x + 8, z: w.z, distance: 8, reachable: true, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] }),
        attacker({ index: 5, id: 1446, name: 'Uodai', combatLevel: 149, reachable: true, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] }),
        attacker({ index: 2, id: 1441, name: 'Garkor', combatLevel: 0, reachable: true, optionsWithIndex: [{ text: 'Talk-to', opIndex: 1 }] }),
    ];
    advance(1);
    expect(floor.line()).toEqual({ floor: 0, maxHit: 0 });
    expect(w.eaten).toBe(0);

    // Unreachable ranged NPC (Monkey Archer across ravine) IS still counted.
    w.npcs.push(attacker({ index: 3, id: 1457, name: 'Monkey Archer', combatLevel: 86, reachable: false, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] }));
    advance(1);
    expect(floor.line().maxHit).toBeGreaterThan(0);
    floor.stop();
});

test('hpFloorOf resolves through a Proxy delegating Symbols (borrowed session)', async () => {
    const base = mkdtempSync(join(tmpdir(), 'hp-floor-proxy-'));
    class FakeActions { constructor(public sdk: unknown) {} }
    const fakeStart = async (o: any) => {
        let done = false, resolveStopped!: (v: unknown) => void;
        const stopped = new Promise(r => { resolveStopped = r; });
        const end = (reason: string) => { if (done) return; done = true; o.onEnd({ reason }); resolveStopped({ reason }); };
        const client: any = { collectBotState: () => ({}), executeBotAction: () => ({ success: true }), setOnGameTickCallback: () => {}, end };
        o.onClient(client);
        return { client, stop: () => end('stopped'), stopped };
    };
    const prior = process.env.SESSION_HP_FLOOR;
    try {
        delete process.env.SESSION_HP_FLOOR;
        const real = await startInProcessSession({ name: 'FloorProxy', password: 'fixture-only', server: 'localhost:8888' }, {
            startSession: fakeStart, sdk: new BotSDK({ botUsername: 'FloorProxy', password: 'fixture-only', autoLaunchBrowser: false, autoReconnect: false } as any),
            Actions: FakeActions as any, cacheDir: base, lifecycle: { root: join(base, 'lifecycle') }, recordOwned: () => {},
        });
        const proxy = new Proxy(real as unknown as Record<PropertyKey, unknown>, {
            get(target, prop) {
                const v = Reflect.get(target, prop, target);
                return typeof v === 'function' ? v.bind(target) : v;
            },
        });
        expect(hpFloorOf(proxy)).toBeDefined();
        expect(hpFloorOf(proxy)).toBe(hpFloorOf(real));
        (real.client as any).end('logged-out');
    } finally {
        if (prior === undefined) delete process.env.SESSION_HP_FLOOR; else process.env.SESSION_HP_FLOOR = prior;
        rmSync(base, { recursive: true, force: true });
    }
});

test('targetsMe uses exact selfSlot when player.index is known and melee prayer clears active attacker calm/attacked state', () => {
    let tick = 0, hp = 99, prayerPoints = 50;
    let activePrayers = Array(15).fill(false);
    let npcs: any[] = [];
    const listeners = new Set<() => void>();
    const s: any = {
        name: 'SelfSlotFloor',
        tick: () => tick,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        sdk: {
            getState: () => ({
                tick,
                player: { index: SELF, worldX: 3200, worldZ: 3200, level: 0, isDead: false, hp, maxHp: 99 },
                skills: [{ name: 'Hitpoints', level: hp, baseLevel: 99 }, { name: 'Prayer', level: prayerPoints, baseLevel: 99 }],
                prayers: { activePrayers, prayerPoints },
                inventory: [food(SHARK, 0)],
                equipment: [],
                nearbyNpcs: npcs,
                nearbyPlayers: [],
            }),
        },
        direct: async () => ({ success: true }),
    };
    // Take an earlier hit (floor=20), then drop HP to 15 while plannedLowHp holds actions; after ATTACK_TICKS
    // elapse with Protect from Melee active, the protected melee NPC does not trigger attacked eats.
    let lowPlanned = false;
    const eaten: string[] = [];
    const floor = startHpFloor(s, { log: l => eaten.push(l), stop: () => {}, plannedLowHp: () => lowPlanned });
    const step = () => { tick++; for (const cb of [...listeners]) cb(); };

    // NPC targeting another player slot (99) not in nearbyPlayers is ignored when player.index === SELF.
    npcs = [{ index: 1, id: 1471, name: 'Skeleton', combatLevel: 142, x: 3201, z: 3200, targetIndex: 32768 + 99 }];
    step();
    expect(floor.line()).toEqual({ floor: 0, maxHit: 0 });

    activePrayers = Array.from({ length: 15 }, (_, i) => i === 14);
    npcs = [{ index: 1, id: 1471, name: 'Skeleton', combatLevel: 142, x: 3201, z: 3200, targetIndex: 32768 + SELF }];
    lowPlanned = true;
    hp = 89;
    step();
    hp = 15;
    for (let i = 0; i < 18; i++) step();
    lowPlanned = false;
    step();
    expect(eaten.some(l => l.startsWith('HP_FLOOR eat '))).toBe(false);
    // Dropping Protect from Melee immediately exposes the active attacker and triggers the eat.
    activePrayers = Array(15).fill(false);
    step();
    expect(eaten.some(l => l.startsWith('HP_FLOOR eat '))).toBe(true);
    floor.stop();
});

test('hp-floor uses client.selfSlot when player.index is absent', () => {
    const { w, s, client, advance, attacker } = world({ hp: 4, max: 99 });
    (client as any).selfSlot = SELF;
    const { floor } = start(s);
    w.npcs = [attacker({ targetIndex: 32768 + 99 })];
    advance(2);
    expect(floor.line()).toEqual({ floor: 0, maxHit: 0 });
    w.npcs = [attacker({ targetIndex: 32768 + SELF })];
    advance(1);
    expect(floor.line().floor).toBeGreaterThan(0);
    floor.stop();
});

test('isPlannedLowHp and anyPlannedLowHp reflect configured plannedLowHp and clean up on stop', () => {
    const { s } = world({ hp: 10, max: 99 });
    let low = false;
    const { floor } = start(s, { plannedLowHp: () => low });
    expect(floor.isPlannedLowHp()).toBe(false);
    expect(anyPlannedLowHp()).toBe(false);
    low = true;
    expect(floor.isPlannedLowHp()).toBe(true);
    expect(anyPlannedLowHp()).toBe(true);
    floor.stop();
    expect(anyPlannedLowHp()).toBe(false);
});

test('unshielded dragonfire raises maxHit to 50 even with Protect from Melee, respects Anti-dragon shield and Protect from Magic', () => {
    const { w, s, advance, attacker, hit } = world({ hp: 50, max: 99, inventory: [food(SHARK, 0)] });
    let equipment: any[] = [];
    let activePrayers: boolean[] = Array(15).fill(false);
    activePrayers[14] = true; // Protect from Melee does not block dragonfire
    const baseGetState = s.sdk.getState;
    s.sdk.getState = () => ({
        ...baseGetState(),
        equipment: equipment as any,
        prayers: { prayerPoints: 50, prayerLevel: 83, activePrayers },
    });
    w.npcs = [attacker({ id: 55, name: 'Blue dragon', combatLevel: 111, distance: 3 })];
    const { floor, lines } = start(s);
    advance(1);
    expect(floor.line()).toEqual({ floor: 100, maxHit: 50 });
    expect(lines.some(l => l.startsWith('HP_FLOOR eat '))).toBe(true);

    // Protect from Magic reduces chromatic dragonfire max hit to 10 (dragon.rs2:114-115).
    activePrayers = Array(15).fill(false);
    activePrayers[12] = true;
    advance(1);
    expect(floor.line()).toEqual({ floor: 20, maxHit: 10 });

    // Metal dragon breath ignores Protect from Magic (metal_dragon.rs2:28).
    w.npcs = [attacker({ id: 1591, name: 'Iron dragon', combatLevel: 189, distance: 3 })];
    advance(1);
    expect(floor.line()).toEqual({ floor: 100, maxHit: 50 });

    // Wearing Anti-dragon shield (1540) drops dragonfire back to the normal threat maxHit (10).
    equipment = [{ id: 1540, slot: 5 }];
    w.npcs = [attacker({ id: 55, name: 'Blue dragon', combatLevel: 111, distance: 3 })];
    hit(0);
    advance(1);
    expect(floor.line()).toEqual({ floor: 20, maxHit: 10 });

    // A safespotted chromatic dragon (distant or unreachable) cannot breathe fire (dragon.rs2:17-20).
    equipment = [];
    activePrayers = Array(15).fill(false);
    w.npcs = [attacker({ id: 55, name: 'Blue dragon', combatLevel: 111, x: w.x + 4, z: w.z, distance: 4, reachable: false })];
    advance(1);
    expect(floor.line()).toEqual({ floor: 0, maxHit: 0 });

    // Even when client reports reachable=true on a 4x4 dragon at meleeGap=2 from a safespot, chromatic breath requires meleeGap <= 1.
    w.npcs = [attacker({ id: 55, name: 'Blue dragon', combatLevel: 111, x: w.x + 2, z: w.z, distance: 2, reachable: true })];
    advance(1);
    expect(floor.line()).toEqual({ floor: 20, maxHit: 10 });

    // Stepping into meleeGap=1 unshielded brings chromatic dragonfire back in reach (50 max hit).
    w.npcs = [attacker({ id: 55, name: 'Blue dragon', combatLevel: 111, x: w.x + 1, z: w.z, distance: 1, reachable: true })];
    advance(1);
    expect(floor.line()).toEqual({ floor: 100, maxHit: 50 });
    floor.stop();
});

test('safe: Hitpoints above half of the maximum and above two of the largest hit, food above its reserve, and no escape', () => {
    const { w, s, advance, hit } = world({ hp: 40, max: 40, inventory: [food(SHARK, 0, 2)] });
    let reserve = 0, planned = false;
    const { floor } = start(s, { reserved: () => ({ [SHARK]: reserve }), plannedLowHp: () => planned });
    advance();
    expect(floor.safe()).toBe(true);
    reserve = 2;
    expect(floor.safe()).toBe(false);
    reserve = 0;
    planned = true;
    expect(floor.safe()).toBe(false);
    planned = false;

    hit(12);
    advance();
    expect([w.hp, floor.safe()]).toEqual([28, true]);
    hit(4);
    advance();
    // 24 is two hits of 12.
    expect([w.hp, floor.safe()]).toEqual([24, false]);
    w.hp = 25;
    advance();
    expect(floor.safe()).toBe(true);
    w.inventory.length = 0;
    advance();
    expect(floor.safe()).toBe(false);
    // In a room with no way out the fight goes on with no food and under half, down to the floor of two hits.
    expect(floor.safe({ closed: true })).toBe(true);
    hit(12);
    advance();
    expect([w.hp, floor.safe(), floor.safe({ closed: true })]).toEqual([28, false, true]);
    hit(4);
    advance();
    expect([w.hp, floor.safe({ closed: true })]).toEqual([24, false]);
});

test('safe without food: only under a protection prayer that lets no hit through', () => {
    const { w, s, advance, hit } = world({ hp: 40, max: 40 });
    const state = s.sdk.getState;
    let prayer: number = PROTECT.melee, points = 5;
    s.sdk.getState = () => ({ ...state(), prayers: { prayerPoints: points, activePrayers: Array.from({ length: 15 }, (_, i) => i === prayer) } });
    // This check runs before the floor reads the tick.
    const first: boolean[] = [];
    s.onTick(() => { first.push(floor.safe()); });
    const { floor } = start(s);
    advance();
    expect(floor.safe()).toBe(true);
    prayer = PROTECT.missiles;
    expect(floor.safe()).toBe(true);
    points = 0;
    expect(floor.safe()).toBe(false);
    points = 5;
    prayer = 10;
    expect(floor.safe()).toBe(false);
    prayer = PROTECT.melee;

    hit(1);
    advance();
    expect([first.at(-1), floor.safe()]).toEqual([false, false]);
    advance(COVERED_TICKS - 1);
    expect(floor.safe()).toBe(false);
    advance();
    expect(floor.safe()).toBe(true);
    // Food carries the account over a hit.
    hit(1);
    w.inventory.push(food(SHARK, 0));
    advance();
    expect(floor.safe()).toBe(true);
    floor.stop();
});

test('safe: half of the maximum Hitpoints is not enough, and a floor that stopped vouches for nothing', () => {
    const { w, s, advance } = world({ hp: 21, max: 40, inventory: [food(SHARK, 0)] });
    const { floor } = start(s);
    advance();
    expect(floor.safe()).toBe(true);
    w.hp = 20;
    advance();
    expect(floor.safe()).toBe(false);
    w.hp = 40;
    advance();
    floor.stop();
    expect(floor.safe()).toBe(false);
});

test('eats that a knockout drops never start an escape once the server carries the player to the jail', () => {
    const lobsters = [{ slot: 0, id: 379, name: 'Lobster', count: 7, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] }];
    const run = (jail: boolean) => {
        const { w, s, client, advance, hit } = world({ hp: 63, max: 77, inventory: structuredClone(lobsters), at: { x: 2803, z: 2733 } });
        const { floor, lines } = start(s);
        advance(2);
        // The knockout: the server drops each input of the held player, and the jump to the cell ends the hold.
        const send = client.executeBotAction;
        client.executeBotAction = (a: any) => (a.type === 'useInventoryItem' ? { success: true } : send(a));
        hit(30);
        advance(6);
        if (jail) { w.x = 2776; w.z = 2793; }
        advance(4);
        client.executeBotAction = send;
        advance(4);
        return { floor, lines, eaten: w.eaten };
    };
    const jailed = run(true);
    expect(jailed.lines.filter(l => l.startsWith('HP_FLOOR escape '))).toEqual([]);
    expect(jailed.eaten).toBeGreaterThan(0);
    // The same dropped eats with no jump still start the escape.
    expect(run(false).floor.escaping()).toBe(true);
});

test('a hit from before a dungeon ladder starts no escape above it (Glarial, 1 of 10 Hitpoints, no food)', () => {
    const run = (z: number) => {
        const { w, s, advance, hit } = world({ hp: 10, max: 10, inventory: [], at: { x: 2557, z: 9844 } });
        let planned = true;
        const { floor, lines } = start(s, { plannedLowHp: () => planned });
        advance(2);
        hit(9);
        advance(2);
        w.x = 2557; w.z = z;
        advance(1);
        planned = false;
        advance(4);
        const escapes = lines.filter(l => l.startsWith('HP_FLOOR escape ')).length;
        floor.stop();
        return escapes;
    };
    expect(run(3444)).toBe(0);
    // A step inside the dungeon leaves nobody behind.
    expect(run(9843)).toBe(1);
});

test('a job that ends on a hit goes on when a natural Hitpoint comes back', () => {
    expect([healthFell(9, 10), healthFell(10, 10), healthFell(11, 10), healthFell(undefined, 10)]).toEqual([true, false, false, true]);
    expect([healthAt(9, 9), healthAt(10, 9), healthAt(11, 9), healthAt(8, 9)]).toEqual([true, true, false, false]);
});

test('the floor gives the last hit of an attacker, and poison leaves it as it is', () => {
    const f = world({ hp: 60, max: 99 }), { floor } = start(f.s);
    // A splat of an attacker: type 1 with damage, type 0 for a blocked hit.
    const splat = (type: number, damage: number) => { f.hit(damage); f.client.localPlayer.damageTypes[3] = type; f.client.localPlayer.damageCycles[3] = (f.s.tick() + 3) * 30; };
    f.advance(5); splat(1, 4); f.advance();
    expect(floor.attackerHitAt()).toBe(6);
    f.advance(9); f.poison(3); f.advance();
    expect(floor.attackerHitAt()).toBe(6);
    f.advance(4); splat(0, 0); f.advance();
    expect(floor.attackerHitAt()).toBe(21);
    // A boost that ends takes 1 point with no splat. A larger fall with no splat still counts as a hit.
    f.w.hp = 105; f.advance(3); f.hit(1); f.advance();
    expect(floor.attackerHitAt()).toBe(21);
    f.hit(2); f.advance();
    expect(floor.attackerHitAt()).toBe(26);
    floor.stop();
    expect(floor.attackerHitAt()).toBeUndefined();
});
