import { expect, test } from 'bun:test';
import { PLAIN_FOOD, noGuardScript, startEatGuard, type EatGuardOptions, type EatGuardSession } from '../src/eat-guard';
import { walkEat } from '../src/walk/harm';
import { canRestoreSessionEater, holdSessionEater, questFoodDefinitions, restoreSessionEater, startQuestSustain } from '../src/sustain';

const SHARK = 385, LOBSTER = 379;
// The tests of the eat rules run with fightOnly off. The tests at the end of the file cover the default.
const start = (s: EatGuardSession, o: EatGuardOptions = {}) => startEatGuard(s, { fightOnly: false, ...o });
const food = (id: number, slot: number, count = 1) => ({ id, slot, count, name: `food ${id}`, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] });
const giant = { index: 3, id: 117, hp: 35, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
const attack = { type: 'interactNpc', npcIndex: 3, optionIndex: 2 };

// A model of the server rules the guard depends on (engine OpHeldHandler.ts, consume.rs2 player_consume_item): an
// item click is dropped while the player is delayed; an accepted click closes the open window and clears the
// interaction; food is then refused for 2 more ticks.
function world(init: { hp?: number; max?: number; inventory?: any[] } = {}) {
    let tick = 0;
    const w = {
        hp: init.hp ?? 99, max: init.max ?? 99, inventory: init.inventory ?? [food(SHARK, 0), food(SHARK, 1), food(SHARK, 2)],
        window: false, windowsClosed: 0, interaction: null as string | null, cleared: 0, delayed: false, anim: -1,
        eatUntil: -1, eaten: 0, tooSoon: 0, dropped: 0, npcs: [giant] as any[], perTick: [] as string[][],
    };
    const inbox: any[] = [];
    const listeners = new Set<() => void>();
    const client = { selfSlot: 7, executeBotAction(a: any) { inbox.push(a); return { success: true }; } };
    const state = () => ({
        player: { worldX: 3200, worldZ: 3200, level: 0, animId: w.anim, isDead: false },
        skills: [{ name: 'Hitpoints', level: w.hp, baseLevel: w.max }],
        inventory: w.inventory.map(i => ({ ...i })), nearbyNpcs: w.npcs, nearbyPlayers: [], modalOpen: w.window,
        dialog: { isOpen: false }, interface: { isOpen: false }, bank: { isOpen: false }, shop: { isOpen: false },
    });
    let published = state();
    const s = {
        sdk: { getState: () => published }, tick: () => tick, client,
        onTick(cb: () => void) { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async (a: any) => client.executeBotAction(a) as { success: boolean },
    };
    const advance = (n = 1) => {
        for (let k = 0; k < n; k++) {
            const got = inbox.splice(0);
            w.perTick.push(got.map(a => a.type));
            for (const a of got) {
                if (a.type === 'useInventoryItem') {
                    const item = w.inventory.find(i => i.slot === a.slot);
                    if (!item) continue;
                    if (w.delayed) { w.dropped++; continue; }
                    if (w.window) { w.window = false; w.windowsClosed++; }
                    if (w.interaction) { w.interaction = null; w.cleared++; }
                    const heal = questFoodDefinitions().get(item.id)?.heal;
                    if (heal === undefined) continue;
                    if (w.eatUntil >= tick) { w.tooSoon++; continue; }
                    w.eatUntil = tick + 2;
                    if (--item.count <= 0) w.inventory.splice(w.inventory.indexOf(item), 1);
                    w.hp = Math.min(w.max, w.hp + heal);
                    w.eaten++;
                } else if (a.type === 'interactNpc' || a.type === 'interactLoc') w.interaction = `${a.type}:${a.npcIndex ?? a.locId}`;
            }
            tick++;
            published = state();
            for (const cb of [...listeners]) cb();
        }
    };
    const hit = (n: number) => { w.hp = Math.max(1, w.hp - n); };
    // For an eater that reads the reply of its input: each tick ends before the next one starts.
    const run = async (n: number) => { for (let k = 0; k < n; k++) { advance(); await Bun.sleep(0); } };
    return { w, s, client, advance, run, hit };
}

test('eats when a hit takes Hitpoints to the eat level', () => {
    const { w, s, advance, hit } = world();
    const guard = start(s);
    advance(3);
    hit(50);
    advance(3);
    expect(w.eaten).toBe(0);
    hit(10);
    advance(2);
    expect(w.eaten).toBe(1);
    expect(w.hp).toBe(59);
    expect(guard.stats()).toMatchObject({ eats: 1, healed: 20, refused: 0, yielded: false });
});

test('a worker raises the eat level of its session, and clears it again', () => {
    const { w, s, advance, hit } = world();
    (s as { eatAtHp?: number }).eatAtHp = 60;
    const guard = start(s);
    advance(1);
    hit(40);
    advance(3);
    expect(w.eaten).toBe(1);
    (s as { eatAtHp?: number }).eatAtHp = undefined;
    hit(25);
    advance(6);
    expect(w.eaten).toBe(1);
    guard.stop();
});

test('an account with low Hitpoints and no damage keeps its food and its open window', () => {
    for (const hp of [30, 20, 3]) {
        const { w, s, advance } = world({ hp });
        start(s);
        w.window = true;
        advance(300);
        expect(w.eaten).toBe(0);
        expect(w.windowsClosed).toBe(0);
    }
    const { w, s, advance, hit } = world({ hp: 20 });
    const guard = start(s);
    advance(300);
    hit(1);
    advance(2);
    expect(w.eaten).toBe(1);
    expect(guard.stats().urgent).toBe(1);
});

test('no item outside the plain food list is eaten, at any Hitpoints level', () => {
    const others = [...questFoodDefinitions().keys()].filter(id => !PLAIN_FOOD.includes(id));
    expect(others.length).toBeGreaterThan(80);
    // 28 slots at a time: each item that heals and is not plain food, with an Eat option.
    for (let from = 0; from < others.length; from += 28) {
        const inventory = others.slice(from, from + 28).map((id, slot) => food(id, slot));
        const { w, s, advance, hit } = world({ hp: 60, inventory });
        const guard = start(s);
        for (let i = 0; i < 60; i++) { hit(1); advance(); }
        expect(w.hp).toBe(1);
        expect(w.eaten).toBe(0);
        expect(w.perTick.flat()).toEqual([]);
        expect(w.inventory.map(i => i.id)).toEqual(others.slice(from, from + 28));
        expect(guard.stats().eats).toBe(0);
    }
});

test('plain food among other items: only the plain food is eaten', () => {
    const CAKE = 1891, CHEESE = 1985, BREAD = 2309, REDBERRY_PIE = 2325, LAVA_EEL = 2149;
    const { w, s, advance, hit } = world({ hp: 60, inventory: [food(CAKE, 0), food(CHEESE, 1), food(BREAD, 2), food(REDBERRY_PIE, 3), food(LAVA_EEL, 4), food(LOBSTER, 5), food(SHARK, 6)] });
    start(s);
    for (let i = 0; i < 80; i++) { hit(3); advance(); }
    expect(w.eaten).toBe(2);
    expect(w.inventory.map(i => i.id)).toEqual([CAKE, CHEESE, BREAD, REDBERRY_PIE, LAVA_EEL]);
});

test('a plain food item with no Eat option is not eaten', () => {
    const drink = { ...food(SHARK, 0), optionsWithIndex: [{ text: 'Drink', opIndex: 1 }] };
    const use = { ...food(SHARK, 1), optionsWithIndex: [{ text: 'Use', opIndex: 1 }] };
    const { w, s, advance, hit } = world({ hp: 60, inventory: [drink, use] });
    start(s);
    for (let i = 0; i < 40; i++) { hit(1); advance(); }
    expect(w.eaten).toBe(0);
    expect(w.perTick.flat()).toEqual([]);
});

test('a hold with no release keeps the guard off for the whole session', () => {
    const { w, s, advance, hit } = world({ hp: 60 });
    const guard = start(s);
    holdSessionEater(s.sdk);
    for (let i = 0; i < 59; i++) { hit(1); advance(); }
    expect(w.hp).toBe(1);
    expect(w.eaten).toBe(0);
    expect(w.perTick.flat()).toEqual([]);
    expect(guard.stats()).toMatchObject({ eats: 0, yielded: false });
});

test('a script that eats an item outside the plain food list also turns the guard off', () => {
    const CAKE = 1891;
    const { w, s, client, advance, hit } = world({ hp: 99, inventory: [food(CAKE, 0), food(SHARK, 1)] });
    const guard = start(s);
    hit(10);
    advance(2);
    client.executeBotAction({ type: 'useInventoryItem', slot: 0, optionIndex: 1 });
    advance(2);
    expect(guard.stats().yielded).toBe(true);
    hit(70);
    advance(20);
    expect(w.inventory.map(i => i.id)).toEqual([SHARK]);
});

test('a script with quest or microbot in its file name gets no guard', () => {
    for (const script of ['scripts/quest-sweep.ts', 'scripts/generated/quest-crest.ts', 'F:\\repo\\scripts\\quest-items-order.ts', 'scripts/aio-quester.ts', 'scripts/Quest-order.ts',
        'scripts/microbot-c-clue-guardian.ts', 'scripts/microbot-special-swap.ts']) expect(noGuardScript(script)).toBe(true);
    for (const script of ['scripts/aio-fighter.ts', 'scripts/aio-boss.ts', 'quests/scripts/fishcook.ts', 'microbot/cook-food.ts', '']) expect(noGuardScript(script)).toBe(false);
});

test('damage older than calmTicks no longer counts', () => {
    const { w, s, advance, hit } = world({ hp: 80, inventory: [] });
    start(s, { calmTicks: 10 });
    advance(2);
    hit(45);
    advance(20);
    w.inventory.push(food(SHARK, 0));
    advance(20);
    expect(w.eaten).toBe(0);
    hit(1);
    advance(2);
    expect(w.eaten).toBe(1);
});

test('an open window is closed only at the urgent level', () => {
    const { w, s, advance, hit } = world({ hp: 60 });
    const guard = start(s);
    w.window = true;
    advance(2);
    hit(25);
    advance(10);
    expect(w.eaten).toBe(0);
    expect(w.windowsClosed).toBe(0);
    expect(guard.stats().holds).toBeGreaterThan(0);
    hit(16);
    advance(2);
    expect(w.eaten).toBe(1);
    expect(w.windowsClosed).toBe(1);
});

test('an interaction that is not an attack is held until the player stands idle', () => {
    const { w, s, client, advance, hit } = world({ hp: 60 });
    start(s);
    client.executeBotAction({ type: 'interactLoc', locId: 2090, optionIndex: 1 });
    w.anim = 625;
    advance(2);
    hit(25);
    advance(10);
    expect(w.eaten).toBe(0);
    expect(w.cleared).toBe(0);
    w.anim = -1;
    advance(8);
    expect(w.eaten).toBe(1);
});

test('the attack is sent again in the tick of the eat', () => {
    const { w, s, client, advance, hit } = world({ hp: 60 });
    const guard = start(s);
    client.executeBotAction({ ...attack });
    advance(2);
    hit(25);
    advance(2);
    expect(w.eaten).toBe(1);
    expect(w.cleared).toBe(1);
    expect(w.interaction).toBe('interactNpc:3');
    expect(w.perTick.some(t => t.join() === 'useInventoryItem,interactNpc')).toBe(true);
    expect(guard.stats().resends).toBe(1);
});

test('an attack on a dead target is not sent again', () => {
    const { w, s, client, advance, hit } = world({ hp: 60 });
    const guard = start(s);
    client.executeBotAction({ ...attack });
    advance(2);
    w.npcs = [];
    hit(25);
    advance(2);
    expect(w.eaten).toBe(1);
    expect(guard.stats().resends).toBe(0);
});

test('under constant damage the server refuses no eat', () => {
    const { w, s, advance, hit } = world({ hp: 30, inventory: Array.from({ length: 20 }, (_, i) => food(LOBSTER, i)) });
    const guard = start(s);
    for (let i = 0; i < 40; i++) { hit(5); advance(); }
    expect(w.tooSoon).toBe(0);
    expect(w.eaten).toBeGreaterThan(10);
    expect(guard.stats().eats).toBe(w.eaten);
    expect(guard.stats().refused).toBe(0);
});

test('an eat that the server dropped is counted and sent again', () => {
    const { w, s, advance, hit } = world({ hp: 60 });
    const guard = start(s);
    advance(2);
    w.delayed = true;
    hit(25);
    advance(4);
    expect(w.eaten).toBe(0);
    expect(w.dropped).toBe(1);
    w.delayed = false;
    advance(4);
    expect(w.eaten).toBe(1);
    expect(guard.stats().refused).toBeGreaterThan(0);
});

test('a script that eats on its own turns the guard off', () => {
    const { w, s, client, advance, hit } = world({ hp: 99 });
    const guard = start(s);
    hit(10);
    advance(2);
    client.executeBotAction({ type: 'useInventoryItem', slot: 0, optionIndex: 1 });
    advance(2);
    expect(w.eaten).toBe(1);
    expect(guard.stats().yielded).toBe(true);
    hit(70);
    advance(20);
    expect(w.eaten).toBe(1);
});

test('a bite of a walk leaves the guard on, and a bite in the food delay of the guard lands', async () => {
    const { w, s, client, run, hit } = world({ hp: 60 });
    const guard = start(s);
    const bot = { eatFood: async () => client.executeBotAction({ type: 'useInventoryItem', slot: w.inventory[0].slot, optionIndex: 1 }) };
    await run(2);
    hit(50);
    await run(2);
    expect(w.eaten).toBe(1);
    const bite = walkEat({ ...s, bot });
    await run(6);
    await bite;
    expect(w).toMatchObject({ eaten: 2, tooSoon: 0 });
    expect(guard.stats()).toMatchObject({ eats: 1, yielded: false });
    hit(40);
    await run(4);
    expect(w.eaten).toBe(3);
});

test('a restore at the next stage turns the guard on again after a script ate on its own', () => {
    const { w, s, client, advance, hit } = world({ hp: 99 });
    const guard = start(s);
    hit(10);
    advance(2);
    client.executeBotAction({ type: 'useInventoryItem', slot: 0, optionIndex: 1 });
    advance(6);
    guard.restore();
    hit(70);
    advance(6);
    expect(w.eaten).toBe(2);
    expect(guard.stats()).toMatchObject({ eats: 1, yielded: false });
});

test('a script eat in the food delay of a guard eat is sent when the delay ends', () => {
    const { w, s, client, advance, hit } = world({ hp: 60 });
    const guard = start(s);
    advance(2);
    hit(50);
    advance(2);
    expect(w.eaten).toBe(1);
    expect(w.hp).toBe(30);
    expect(client.executeBotAction({ type: 'useInventoryItem', slot: 1, optionIndex: 1 })).toMatchObject({ success: true });
    advance(1);
    expect(w.eaten).toBe(1);
    advance(3);
    expect(w.eaten).toBe(2);
    expect(w.tooSoon).toBe(0);
    expect(guard.stats()).toMatchObject({ eats: 1, late: 1, yielded: true });
    advance(20);
    expect(w.eaten).toBe(2);
});

test('a late script eat is dropped when its slot holds another item', () => {
    const { w, s, client, advance, hit } = world({ hp: 60 });
    start(s);
    advance(2);
    hit(50);
    advance(2);
    client.executeBotAction({ type: 'useInventoryItem', slot: 1, optionIndex: 1 });
    w.inventory.find(i => i.slot === 1)!.id = LOBSTER;
    advance(5);
    expect(w.eaten).toBe(1);
});

test('a script input on an item that is not food does not turn the guard off', () => {
    const { w, s, client, advance, hit } = world({ hp: 60, inventory: [{ id: 995, slot: 0, count: 5, name: 'Coins', optionsWithIndex: [{ text: 'Use', opIndex: 1 }] }, food(SHARK, 1)] });
    const guard = start(s);
    client.executeBotAction({ type: 'useInventoryItem', slot: 0, optionIndex: 1 });
    advance(2);
    hit(25);
    advance(2);
    expect(guard.stats().yielded).toBe(false);
    expect(w.eaten).toBe(1);
});

test('a forced cutscene consumes no eat attempts and the first free tick dispatches the meal', async () => {
    const { w, s, run, hit } = world({ hp: 60, inventory: [food(SHARK, 0)] });
    w.delayed = true;
    const sustain = startQuestSustain(s, { food: [SHARK], eatAt: 40, dropRetries: 2, inputLocked: () => w.delayed });
    hit(25);
    await run(21);
    expect(w.dropped).toBe(0);
    expect(w.eaten).toBe(0);
    w.delayed = false;
    await run(2);
    expect(w.eaten).toBe(1);
    expect(sustain.failure()).toBeNull();
    sustain.stop();
});

test('a quest sustain holds the guard, and the guard eats again after the sustain stops', async () => {
    const { w, s, advance, run, hit } = world({ hp: 60, inventory: Array.from({ length: 10 }, (_, i) => food(SHARK, i)) });
    const guard = start(s);
    const sustain = startQuestSustain(s, { food: [SHARK], eatAt: 40 });
    await run(2);
    hit(25);
    await run(12);
    expect(w.eaten).toBe(1);
    expect(guard.stats()).toMatchObject({ eats: 0, yielded: false });
    expect(sustain.failure()).toBeNull();
    sustain.stop();
    hit(30);
    advance(3);
    expect(w.eaten).toBe(2);
    expect(guard.stats().eats).toBe(1);
});

test('a hold with no release (a quest worker) ends at a restore, and an older release after it changes nothing', () => {
    const { w, s, advance, hit } = world({ hp: 60, inventory: Array.from({ length: 10 }, (_, i) => food(SHARK, i)) });
    start(s);
    expect(canRestoreSessionEater(s.sdk)).toBe(true);
    const quest = holdSessionEater(s.sdk);
    holdSessionEater(s.sdk);
    advance(2);
    hit(30);
    advance(4);
    expect(w.eaten).toBe(0);
    // The carried session enters a stage with no quest (plan-row-live.ts): the guard eats again.
    expect(restoreSessionEater(s.sdk)).toBe(true);
    quest.release();
    const fight = holdSessionEater(s.sdk);
    quest.release();
    advance(4);
    expect(w.eaten).toBe(0);
    fight.release();
    advance(4);
    expect(w.eaten).toBe(1);
    expect(restoreSessionEater({})).toBe(false);
    expect(canRestoreSessionEater({})).toBe(false);
});

test('a quest sustain that starts after an eat of the guard waits for the food delay', async () => {
    const { w, s, advance, run, hit } = world({ hp: 60, inventory: Array.from({ length: 10 }, (_, i) => food(LOBSTER, i)) });
    start(s);
    advance(2);
    hit(50);
    advance(1);
    const sustain = startQuestSustain(s, { food: [LOBSTER], eatAt: 40 });
    await run(12);
    expect(w.eaten).toBeGreaterThan(1);
    expect(w.tooSoon).toBe(0);
    expect(sustain.failure()).toBeNull();
});

test('reserved food is not eaten', () => {
    const { w, s, advance, hit } = world({ hp: 60, inventory: [food(SHARK, 0, 1), food(LOBSTER, 1, 1)] });
    start(s, { reserved: () => ({ [SHARK]: 1 }) });
    advance(2);
    hit(55);
    advance(10);
    expect(w.eaten).toBe(1);
    expect(w.inventory.map(i => i.id)).toEqual([SHARK]);
});

test('the eat waits one tick when the tick already holds 4 inputs', () => {
    const { w, s, client, advance, hit } = world({ hp: 60 });
    // The prayer guard starts first, so its flick is sent before the eat guard runs: 4 inputs in one tick.
    let flick = false;
    s.onTick(() => { if (flick) { flick = false; for (let i = 0; i < 4; i++) client.executeBotAction({ type: 'togglePrayer', prayerIndex: 14 }); } });
    const guard = start(s);
    client.executeBotAction({ ...attack });
    advance(2);
    hit(25);
    flick = true;
    advance(1);
    expect(guard.stats().waits).toBe(1);
    advance(2);
    expect(w.eaten).toBe(1);
    expect(Math.max(...w.perTick.map(t => t.length))).toBeLessThanOrEqual(5);
});

test('stop prints one EAT_GUARD line and restores the client input function', () => {
    const { s, client, advance, hit } = world({ hp: 60 });
    const original = client.executeBotAction;
    const lines: string[] = [];
    const guard = start(s, { log: l => lines.push(l) });
    expect(client.executeBotAction).not.toBe(original);
    advance(2);
    hit(25);
    advance(3);
    guard.stop();
    guard.stop();
    expect(client.executeBotAction).toBe(original);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toStartWith('EAT_GUARD {"eats":1,');
    expect(JSON.parse(lines[0]!.slice('EAT_GUARD '.length))).toMatchObject({ held: false, hp: [60, 35, 55] });
});

test('by default the guard eats nothing in a session that sent no attack', () => {
    const { w, s, client, advance, hit } = world({ hp: 60 });
    const guard = startEatGuard(s);
    // A cook: item inputs and a loc click, damage down to 1 Hitpoint, plain fish in the inventory.
    client.executeBotAction({ type: 'interactLoc', locId: 2728, optionIndex: 1 });
    client.executeBotAction({ type: 'useItemOnLoc', itemSlot: 0, locId: 2728 });
    client.executeBotAction({ type: 'walkTo', x: 3200, z: 3201 });
    for (let i = 0; i < 80; i++) { hit(1); advance(); }
    expect(w.hp).toBe(1);
    expect(w.eaten).toBe(0);
    expect(w.inventory).toHaveLength(3);
    expect(guard.stats().eats).toBe(0);
});

test('by default the guard eats after the script sent an attack', () => {
    const { w, s, client, advance, hit } = world({ hp: 60 });
    startEatGuard(s);
    hit(25);
    advance(5);
    expect(w.eaten).toBe(0);
    client.executeBotAction({ ...attack });
    hit(1);
    advance(3);
    expect(w.eaten).toBe(1);
    expect(w.interaction).toBe('interactNpc:3');
});

test('a talk to an NPC is not an attack, and a combat spell is one', () => {
    const talk = world({ hp: 60 });
    startEatGuard(talk.s);
    talk.client.executeBotAction({ type: 'interactNpc', npcIndex: 3, optionIndex: 1 });
    for (let i = 0; i < 59; i++) { talk.hit(1); talk.advance(); }
    expect(talk.w.eaten).toBe(0);
    const mage = world({ hp: 60 });
    startEatGuard(mage.s);
    mage.client.executeBotAction({ type: 'spellOnNpc', npcIndex: 3, spellComponent: 1152 });
    for (let i = 0; i < 59; i++) { mage.hit(1); mage.advance(); }
    expect(mage.w.eaten).toBeGreaterThan(0);
});

test('the EAT_GUARD line shows if the script fought', () => {
    const lines: string[] = [];
    const { s, client, advance } = world();
    const guard = startEatGuard(s, { log: l => lines.push(l) });
    advance(2);
    guard.stop();
    const fighter = world();
    const second = startEatGuard(fighter.s, { log: l => lines.push(l) });
    fighter.client.executeBotAction({ ...attack });
    fighter.advance(2);
    second.stop();
    expect(lines.map(l => JSON.parse(l.slice('EAT_GUARD '.length)).fought)).toEqual([false, true]);
    expect(client.executeBotAction).toBeFunction();
});
