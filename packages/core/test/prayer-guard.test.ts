import { expect, test } from 'bun:test';
import { BONE_BURY_INPUT_DELAY, consumeInputDelayMap, isInputDelayed, KARAMBWAN_INPUT_DELAY, opHeldActionInputDelay, POTION_INPUT_DELAY, recordOpHeldInputDelay, schedulePostDelayAction } from '../src/sustain';
import { npcAttackStyles } from '../../knowledge/src/npc-attack-styles';
import { npcHunters } from '../../knowledge/src/npc-hunters';
import { afterToggle, holdSessionPrayer, protectByStyle, boostSessionPrayer, protectSessionPrayer, startPrayerGuard, wildernessLevel, worthPoints, PROTECT, type AttackStyle, type Hunter } from '../src/prayer-guard';
import { componentId } from '../src/logout';

// A model of the server rules the guard depends on (skill_prayer/scripts/prayer.rs2 and prayers/*.rs2): a prayer
// button closes the open window and clears the interaction; the drain timer starts at 5 when the first prayer goes
// on, is cleared when none is on, and counts down in the tick that set it. The server drains more: it adds the drain of
// each active prayer in each tick (prayer-guard/pulse.ts), so `protectedTicks` and `strongTicks` measure the points.
function world(init: { prayers?: number[]; level?: number; points?: number; equipment?: { id: number; count: number; name?: string }[] } = {}) {
    const active = Array(15).fill(false);
    for (const i of init.prayers ?? []) active[i] = true;
    let tick = 0, timer: number | null = active.some(Boolean) ? 5 : null;
    const w = {
        plane: 0, dead: false, maxHp: undefined as number | undefined,
        active, points: init.points ?? 50, drains: 0, toggles: 0, windowsClosed: 0, cleared: 0, window: false, anim: -1,
        interaction: null as string | null, ground: [] as { id: number; x: number; z: number }[], most: 0, fish: { delay: -1, mode: null as null | 'start' | 'loop', rolls: 0, casts: 0, river: false, catchEach: 1, xp: 0, says: true }, aggressor: null as number | null, refused: 0, fought: 0, messages: [] as any[], x: 3200, locs: [] as any[], dialog: { isOpen: false } as any, said: [] as any[], pack: [] as { id: number; count: number }[], equipment: init.equipment ?? [] as { id: number; count: number; name?: string }[], z: 3200, combat: 50, players: [] as any[], npcs: [] as any[], events: [] as any[], offSeen: 0, hp: undefined as number | undefined,
        holds: false, busyUntil: -1, lost: 0,
        duel: null as null | { attacks: number; open: number; swings: number; strong: number; protectedTicks: number; strongTicks: number },
    };
    const inbox: any[] = [];
    const listeners = new Set<() => void>();
    const client = { selfSlot: 7, executeBotAction(a: any) { inbox.push(a); return { success: true }; } };
    const state = () => ({ tick,
        player: { worldX: w.x, worldZ: w.z, level: w.plane, animId: w.anim, hp: w.hp, maxHp: w.maxHp, isDead: w.dead, combatLevel: w.combat, combat: w.interaction?.startsWith('interactNpc:') ? { inCombat: true, targetType: 'npc', targetIndex: Number(w.interaction.split(':')[1]) } : { inCombat: false, targetType: 'none', targetIndex: -1 } },
        prayers: { activePrayers: [...active], prayerPoints: w.points, prayerLevel: init.level ?? 50 },
        nearbyNpcs: w.npcs, nearbyPlayers: w.players, gameMessages: w.messages, nearbyLocs: w.locs, groundItems: w.ground, inventory: w.pack, equipment: w.equipment, combatEvents: w.events, modalOpen: w.window, skills: [{ name: 'Fishing', level: 50, baseLevel: 50, experience: w.fish.xp }],
        dialog: w.dialog, recentDialogs: w.said, interface: { isOpen: false }, bank: { isOpen: false }, shop: { isOpen: false },
    });
    let published = state();
    const s = {
        sdk: { getState: () => published }, tick: () => tick, client,
        onTick(cb: () => void) { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async (a: any) => client.executeBotAction(a),
    };
    const advance = (n = 1) => {
        for (let k = 0; k < n; k++) {
            w.most = Math.max(w.most, inbox.length);
            // The server reads 5 inputs in a tick and keeps the rest (engine NetworkPlayer.ts:70).
            for (const a of inbox.splice(0, 5)) {
                // OpHeldHandler.ts and p_finduid: a player in the delay of a meal takes no input, and a prayer button is lost.
                if (w.holds && tick < w.busyUntil) { if (a.type === 'togglePrayer') w.lost++; continue; }
                if (w.holds && a.type === 'useInventoryItem') w.busyUntil = tick + opHeldActionInputDelay(a, published as any);
                if (a.type === 'togglePrayer') {
                    w.toggles++;
                    w.fish.mode = null;
                    if (w.window) { w.window = false; w.windowsClosed++; }
                    if (w.interaction) { w.interaction = null; w.cleared++; }
                    active[a.prayerIndex] = !active[a.prayerIndex];
                    // A prayer turns the others of its group off (prayer.rs2:52, prayer_deactivate_conflicting).
                    if (active[a.prayerIndex]) for (const group of [[0, 3, 9], [1, 4, 10], [2, 5, 11], [12, 13, 14]]) if (group.includes(a.prayerIndex)) for (const i of group) if (i !== a.prayerIndex) active[i] = false;
                    if (active[a.prayerIndex]) { if (timer === null) timer = 5; } else if (!active.some(Boolean)) timer = null;
                } else if (a.type === 'interactNpc' && w.aggressor !== null && a.npcIndex !== w.aggressor) {
                    // skill_combat/scripts/player/player_combat.rs2:118
                    w.refused++; w.messages.push({ tick: tick + 1, text: "I'm already under attack!" });
                } else if (a.type === 'interactNpc' || a.type === 'interactLoc') {
                    w.interaction = `${a.type}:${a.npcIndex ?? a.locId}`;
                    w.fish.mode = w.npcs.some((n: any) => n.index === a.npcIndex && n.name === 'Fishing spot') ? 'start' : null;
                }
            }
            // skill_fishing/scripts/fishing_spots: the click (`start`) and the hidden option (`loop`). saltfish.rs2: a
            // click on a tick with nothing to do ends the fishing, and the loop starts its timer at 5. freshfish.rs2
            // (`river`): such a click goes on to the loop with no roll, and the loop starts its timer at 4.
            const roll = () => { if (++w.fish.rolls % w.fish.catchEach === 0) w.fish.xp += 50; };
            if (w.fish.mode === 'start') {
                if (w.fish.delay < tick) w.fish.delay = tick + 4;
                else if (w.fish.delay === tick + 3) { w.fish.casts++; if (w.fish.says) w.messages.push({ tick: tick + 1, text: w.fish.river ? 'You cast out your line...' : 'You cast out your net...' }); if (!w.fish.river) w.fish.mode = 'loop'; }
                else if (w.fish.river) w.fish.mode = 'loop';
                else { if (w.fish.delay === tick) roll(); w.fish.mode = null; }
            } else if (w.fish.mode === 'loop') {
                if (w.fish.delay < tick) w.fish.delay = tick + (w.fish.river ? 4 : 5);
                else if (w.fish.delay === tick) roll();
            }
            // The aggressor hits each 4 ticks, and auto-retaliate then fights it.
            if (w.aggressor !== null && tick % 4 === 0 && w.interaction === null) w.interaction = `interactNpc:${w.aggressor}`;
            if (w.interaction === `interactNpc:${w.aggressor}`) w.fought++;
            if (timer !== null && --timer === 0) { w.drains++; timer = 5; }
            tick++;
            if (w.duel && w.npcs.length) {
                // The NPC attacks each 4 ticks, and reads the protection prayer on that tick. The player swings 2 ticks later,
                // and the splat of the swing shows one tick after it.
                w.events = w.events.filter((e: any) => tick - e.tick < 8);
                if (tick % 4 === 0) { w.duel.attacks++; if (!active[PROTECT.melee]) w.duel.open++; w.events.push({ tick, type: 'damage_taken', damage: 0, sourceType: 'npc', sourceIndex: w.npcs[0].index, targetType: 'player', targetIndex: -1 }); }
                if (tick % 4 === 2 && w.interaction?.startsWith('interactNpc:')) { w.duel.swings++; if (active[10]) w.duel.strong++; }
                if (tick % 4 === 3 && w.interaction?.startsWith('interactNpc:')) w.events.push({ tick, type: 'damage_dealt', damage: 1, sourceType: 'player', sourceIndex: -1, targetType: 'npc', targetIndex: w.npcs[0].index });
                if (active[PROTECT.melee]) w.duel.protectedTicks++;
                if (active[10]) w.duel.strongTicks++;
            }
            published = state();
            for (const cb of [...listeners]) cb();
        }
    };
    return { w, s, client, advance };
}
const on = (w: { active: boolean[] }) => w.active.flatMap((v, i) => (v ? [i] : []));
const cow = (target: number) => ({ index: 3, id: 81, hp: 8, targetIndex: target, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] });

test('burial sends no prayer button in its delay and leaves the first legal NPC input to the scheduled re-attack', async () => {
    const { w, s, advance } = world({ prayers: [PROTECT.melee, 10] });
    w.npcs.push(cow(32768 + 7));
    const sent: { tick: number; type: string }[] = [];
    const direct = s.direct;
    s.direct = async a => { sent.push({ tick: s.tick(), type: a.type }); return direct(a); };
    startPrayerGuard(s, { protect: false, every: 2 });
    const attack = { type: 'interactNpc', npcIndex: 3, optionIndex: 2 };
    await s.direct(attack);
    advance();
    const tick = s.tick();
    const unlock = recordOpHeldInputDelay(s, tick, BONE_BURY_INPUT_DELAY);
    schedulePostDelayAction(s, unlock, attack);
    await s.direct({ type: 'useInventoryItem', slot: 0, optionIndex: 1 });
    advance(2);
    expect(sent.filter(a => a.tick === tick + 1 && a.type === 'togglePrayer')).toHaveLength(0);
    expect(sent.filter(a => a.tick > tick && a.type === 'interactNpc').map(a => a.tick)).toEqual([tick + 2]);
    expect(w.active[PROTECT.melee]).toBe(true);
    expect(w.most).toBeLessThanOrEqual(5);
});

test('a cancelled post-burial attack cannot be revived by the next flick', async () => {
    const { w, s, advance } = world({ prayers: [PROTECT.melee] });
    w.npcs.push(cow(32768 + 7));
    const guard = startPrayerGuard(s, { protect: false, every: 2 });
    const attack = { type: 'interactNpc', npcIndex: 3, optionIndex: 2 };
    await s.direct(attack);
    advance();
    const unlock = recordOpHeldInputDelay(s, s.tick(), BONE_BURY_INPUT_DELAY);
    schedulePostDelayAction(s, unlock, attack, () => false);
    await s.direct({ type: 'useInventoryItem', slot: 0, optionIndex: 1 });
    w.interaction = null; // p_stopaction
    advance(4);
    expect(guard.stats().resends).toBe(0);
    expect(w.interaction).toBeNull();
});

test('an active prayer costs no points over 200 ticks', () => {
    const { w, s, advance } = world({ prayers: [PROTECT.melee] });
    const guard = startPrayerGuard(s, { protect: false });
    for (let i = 0; i < 200; i++) { advance(); expect(w.active[PROTECT.melee]).toBe(true); }
    expect(w.drains).toBe(0);
    expect(guard.stats().flicks).toBeGreaterThan(40);
});

test('without the guard the same prayer drains', () => {
    const { w, advance } = world({ prayers: [PROTECT.melee] });
    advance(200);
    expect(w.drains).toBe(40);
});

test('two, three and four prayers cost no points; five are held', () => {
    for (const prayers of [[10, PROTECT.melee], [9, 10, PROTECT.melee], [8, 9, 10, PROTECT.melee]]) {
        const { w, s, advance } = world({ prayers });
        startPrayerGuard(s, { protect: false, every: 4 });
        let full = 0;
        for (let i = 0; i < 200; i++) {
            advance();
            // The protection prayer is on at the end of each tick.
            expect(w.active[PROTECT.melee]).toBe(true);
            if (on(w).length === prayers.length) full++;
        }
        expect(w.drains).toBe(0);
        expect(w.most).toBeLessThanOrEqual(5);
        // Two prayers are all on at the end of each tick. Three and four have one tick in four with a prayer off.
        expect(full).toBeGreaterThanOrEqual(prayers.length === 2 ? 200 : 148);
    }
    const five = world({ prayers: [6, 8, 9, 10, PROTECT.melee] });
    const guard = startPrayerGuard(five.s, { protect: false });
    five.advance(100);
    expect(five.w.toggles).toBe(0);
    expect(guard.stats().holds).toBeGreaterThan(0);
});

test('a script input in the first tick of a three-prayer flick: 5 inputs at most, and no prayer gets two toggles', () => {
    // Protect Item, Steel Skin and Protect from Melee, and a script that walks each 3 ticks (fight.ts walks out so).
    const { w, s, client, advance } = world({ prayers: [8, 9, PROTECT.melee] });
    startPrayerGuard(s, { protect: false, every: 4 });
    let itemOff = 0;
    for (let i = 0; i < 120; i++) {
        advance();
        if (i % 3 === 0) client.executeBotAction({ type: 'walkTo', x: 3200, z: 3190, reason: 'SDK' });
        if (!w.active[8]) itemOff++;
    }
    expect(w.most).toBeLessThanOrEqual(5);
    expect(w.drains).toBe(0);
    // A flick of three prayers has one tick in four with Protect Item off (backFirst: it comes back in the second tick).
    expect(itemOff).toBeLessThanOrEqual(30);
});

test('a held guard sends no input, and flicks again once the hold ends', () => {
    const { w, s, client, advance } = world({ prayers: [9, 10, PROTECT.melee] });
    w.npcs = [cow(-1)];
    const guard = startPrayerGuard(s, { protect: false });
    advance(8);
    expect(w.toggles).toBeGreaterThan(0);
    const held = holdSessionPrayer(s.sdk);
    // Inputs that the guard sent before the hold can still be in the server's queue.
    advance(2);
    const mark = w.toggles, flicks = guard.stats().flicks;
    // An attack of the script while held: the guard sends nothing before it and keeps no attack to send again.
    client.executeBotAction({ type: 'interactNpc', npcIndex: 3, optionIndex: 2 });
    advance(40);
    expect(w.toggles).toBe(mark);
    expect(guard.stats()).toMatchObject({ flicks, resends: 0 });
    held.release();
    held.release();
    advance(12);
    expect(w.toggles).toBeGreaterThan(mark);
    expect(guard.stats().flicks).toBeGreaterThan(flicks);
});

test('three and four prayers in an attack: 5 inputs at most in a tick, the attack stays', () => {
    for (const prayers of [[9, 10, PROTECT.melee], [8, 9, 10, PROTECT.melee]]) {
        const { w, s, client, advance } = world({ prayers });
        w.npcs = [cow(-1)];
        startPrayerGuard(s, { protect: false, every: 4 });
        advance();
        client.executeBotAction({ type: 'interactNpc', npcIndex: 3, optionIndex: 2 });
        let lost = 0;
        for (let i = 0; i < 120; i++) { advance(); expect(w.active[PROTECT.melee]).toBe(true); if (w.interaction !== 'interactNpc:3') lost++; }
        expect(w.drains).toBe(0);
        expect(w.most).toBeLessThanOrEqual(5);
        // Four prayers leave no input for the attack in the first tick: it is back one tick later.
        expect(lost).toBeLessThanOrEqual(prayers.length === 4 ? 40 : 0);
        advance(2);
        expect(w.interaction).toBe('interactNpc:3');
    }
});

test('a script prayer input between the two ticks of a flick: the prayers the script chose come back', () => {
    const { w, s, client, advance } = world({ prayers: [9, 10, PROTECT.melee] });
    startPrayerGuard(s, { protect: false });
    let before = w.toggles;
    for (let i = 0; i < 10 && w.toggles === before; i++) advance();
    // The first tick of a flick has arrived at the server: Strength is off. The script turns Attack on.
    expect(on(w)).not.toContain(10);
    client.executeBotAction({ type: 'togglePrayer', prayerIndex: 11 });
    // Four prayers are now on. A flick leaves three of them off for one tick, so the check reads 12 ticks.
    let full = 0;
    for (let i = 0; i < 12; i++) { advance(); expect(w.active[PROTECT.melee]).toBe(true); if (on(w).join() === [9, 10, 11, PROTECT.melee].join()) full++; }
    expect(full).toBeGreaterThanOrEqual(6);
    expect(w.drains).toBe(0);
});

test('an open window is never closed: the prayer is held', () => {
    const { w, s, advance } = world({ prayers: [PROTECT.melee] });
    startPrayerGuard(s, { protect: false });
    w.window = true;
    advance(50);
    expect(w.windowsClosed).toBe(0);
    expect(w.toggles).toBe(0);
    expect(w.drains).toBe(10);
    w.window = false;
    const before = w.drains;
    advance(50);
    expect(w.drains - before).toBeLessThanOrEqual(1);
});

test('an attack is sent again in the tick of each flick', () => {
    const { w, s, client, advance } = world({ prayers: [PROTECT.melee] });
    w.npcs = [cow(-1)];
    const guard = startPrayerGuard(s, { protect: false });
    advance();
    const before = guard.stats().flicks;
    client.executeBotAction({ type: 'interactNpc', npcIndex: 3, optionIndex: 2 });
    for (let i = 0; i < 60; i++) { advance(); expect(w.interaction).toBe('interactNpc:3'); }
    expect(w.drains).toBe(0);
    expect(guard.stats().resends).toBe(guard.stats().flicks - before - guard.stats().early);
    expect(guard.stats().resends).toBeGreaterThan(10);
});

test('an interaction that is not an attack is never cleared', () => {
    const { w, s, client, advance } = world({ prayers: [PROTECT.melee] });
    startPrayerGuard(s, { protect: false });
    w.anim = 625;
    client.executeBotAction({ type: 'interactLoc', x: 1, z: 1, locId: 2090, optionIndex: 1 });
    advance(40);
    expect(w.cleared).toBe(0);
    expect(w.interaction).toBe('interactLoc:2090');
    // The player stands idle: the interaction is over and the flick starts again.
    w.anim = -1; w.interaction = null;
    const before = w.drains;
    advance(40);
    expect(w.drains - before).toBeLessThanOrEqual(2);
});

test('an attacking NPC turns protection on once; calm turns it off', () => {
    const { w, s, advance } = world();
    const guard = startPrayerGuard(s, { calmTicks: 10 });
    advance(5);
    expect(w.toggles).toBe(0);
    w.npcs = [cow(32768 + 7)];
    advance(3);
    expect(w.active[PROTECT.melee]).toBe(true);
    advance(60);
    expect(w.active[PROTECT.melee]).toBe(true);
    expect(w.drains).toBe(0);
    expect(guard.stats().protects).toBe(1);
    w.npcs = [];
    advance(20);
    expect(w.active.some(Boolean)).toBe(false);
});

test('a prayer the script turned on stays on after the threat ends', () => {
    const { w, s, advance } = world({ prayers: [PROTECT.melee] });
    startPrayerGuard(s, { calmTicks: 5 });
    advance(40);
    expect(w.active[PROTECT.melee]).toBe(true);
});

test('a Prayer level below the protection prayer sends nothing', () => {
    const { w, s, advance } = world({ level: 42 });
    startPrayerGuard(s);
    w.npcs = [cow(32768 + 7)];
    advance(20);
    expect(w.toggles).toBe(0);
});

test('after a prayer input from the script the guard keeps that prayer free and turns no protection on', () => {
    const { w, s, client, advance } = world();
    const guard = startPrayerGuard(s);
    advance(2);
    client.executeBotAction({ type: 'togglePrayer', prayerIndex: PROTECT.magic });
    w.npcs = [cow(32768 + 7)];
    advance(100);
    expect(on(w)).toEqual([PROTECT.magic]);
    expect(w.drains).toBe(0);
    expect(guard.stats()).toMatchObject({ manual: true, yielded: false, protects: 0 });
    client.executeBotAction({ type: 'togglePrayer', prayerIndex: PROTECT.magic });
    advance(15);
    expect(w.toggles % 2).toBe(0);
    expect(on(w)).toEqual([]);
});

// Two buttons at Daga left the guard off for the 85,000 ticks after them (hosted run 52677266127, seed 10).
test('the guard protects again when the prayers of a script are off and some ticks have passed', () => {
    for (const flick of [false, true]) {
        const { w, s, client, advance } = world();
        const guard = startPrayerGuard(s), press = () => client.executeBotAction({ type: 'togglePrayer', prayerIndex: PROTECT.missiles });
        advance(2);
        press();
        if (flick) { press(); press(); }
        advance(5);
        press();
        advance(2);
        expect(on(w)).toEqual([]);
        expect(guard.stats()).toMatchObject({ manual: true, yielded: flick });
        advance(60);
        expect(guard.stats()).toMatchObject({ manual: false, yielded: false });
        w.npcs = [cow(32768 + 7)];
        advance(6);
        expect(on(w)).toEqual([PROTECT.melee]);
        guard.stop();
    }
});

test('a wrong record of a delay does not hold the protection back', () => {
    const { w, s, advance } = world();
    const guard = startPrayerGuard(s);
    advance(2);
    recordOpHeldInputDelay(s, 60_000, 4);
    w.npcs = [cow(32768 + 7)];
    advance(6);
    expect(on(w)).toEqual([PROTECT.melee]);
    guard.stop();
});

test('a protection that a script asks for comes on at once after a button of a script', () => {
    const { w, s, client, advance } = world();
    const guard = startPrayerGuard(s);
    advance(2);
    client.executeBotAction({ type: 'togglePrayer', prayerIndex: PROTECT.missiles });
    advance(5);
    client.executeBotAction({ type: 'togglePrayer', prayerIndex: PROTECT.missiles });
    advance(3);
    const scope = protectSessionPrayer(s.sdk, PROTECT.melee, 'steady');
    advance(4);
    expect(on(w)).toEqual([PROTECT.melee]);
    scope.release();
    guard.stop();
});

test('a steady Protect from Missiles for a walk is on in the walk and off 5 ticks after its release', () => {
    const { w, s, advance } = world({ prayers: [] });
    const guard = startPrayerGuard(s, {});
    const scope = protectSessionPrayer(s.sdk, PROTECT.missiles, 'steady');
    advance(4);
    expect(on(w)).toEqual([PROTECT.missiles]);
    advance(20);
    expect(on(w)).toEqual([PROTECT.missiles]);
    scope.release();
    advance(5);
    expect(on(w)).toEqual([]);
    guard.stop();
});

test('a script that sends a prayer input in each tick ends with the prayers it chose, at no cost', () => {
    const { w, s, client, advance } = world({ prayers: [10] });
    startPrayerGuard(s, { protect: false });
    let chosen = [10];
    for (let i = 0; i < 12; i++) {
        const prayer = [4, 5, PROTECT.melee, PROTECT.magic][i % 4]!;
        client.executeBotAction({ type: 'togglePrayer', prayerIndex: prayer });
        chosen = afterToggle(chosen, prayer);
        advance(1);
    }
    advance(8);
    let full = 0;
    for (let i = 0; i < 12; i++) { advance(); if (on(w).join() === [...chosen].sort((x, y) => x - y).join()) full++; }
    expect(full).toBeGreaterThanOrEqual(6);
    // Three prayers and a script prayer input in each of 12 ticks: no two free ticks for a flick. One timer step.
    expect(w.drains).toBeLessThanOrEqual(1);
});

test('a script that changes the protection prayer in the tick of a flick gets the prayer it chose', () => {
    for (let lead = 0; lead < 6; lead++) {
        const { w, s, client, advance } = world({ prayers: [PROTECT.melee] });
        startPrayerGuard(s, { protect: false });
        advance(lead);
        // The script acts after the guard in the tick: it saw melee on and turns missiles on.
        client.executeBotAction({ type: 'togglePrayer', prayerIndex: PROTECT.missiles });
        advance(6);
        expect(on(w)).toEqual([PROTECT.missiles]);
        advance(40);
        expect(on(w)).toEqual([PROTECT.missiles]);
    }
});

test('a script with its own flick ends the guard for the session', () => {
    const { w, s, client, advance } = world({ prayers: [PROTECT.melee] });
    const guard = startPrayerGuard(s, { protect: false });
    advance(1);
    client.executeBotAction({ type: 'togglePrayer', prayerIndex: PROTECT.melee });
    client.executeBotAction({ type: 'togglePrayer', prayerIndex: PROTECT.melee });
    advance(2);
    const after = w.toggles;
    advance(30);
    expect(w.toggles).toBe(after);
    expect(guard.stats().yielded).toBe(true);
});

test('afterToggle: one button on the active prayers', () => {
    expect(afterToggle([14], 14)).toEqual([]);
    expect(afterToggle([14, 10], 13)).toEqual([10, 13]);
    expect(afterToggle([9, 14], 3)).toEqual([14, 3]);
    expect(afterToggle([8], 10)).toEqual([8, 10]);
});

test('release turns the guard prayer off and sends nothing after', async () => {
    const { w, s, advance } = world();
    const guard = startPrayerGuard(s);
    w.npcs = [cow(32768 + 7)];
    advance(5);
    expect(w.active[PROTECT.melee]).toBe(true);
    const released = guard.release();
    advance(3);
    await released;
    expect(w.active.some(Boolean)).toBe(false);
    const after = w.toggles;
    advance(20);
    expect(w.toggles).toBe(after);
});

test('an input that can start a skill batch holds the prayer; eating does not', () => {
    const { w, s, client, advance } = world({ prayers: [PROTECT.melee] });
    startPrayerGuard(s, { protect: false });
    advance(1);
    client.executeBotAction({ type: 'useInventoryItem', slot: 0, optionIndex: 1 });
    advance(20);
    expect(w.drains).toBe(0);
    w.anim = 1248;
    client.executeBotAction({ type: 'useItemOnItem', sourceSlot: 0, targetSlot: 1 });
    advance(1);
    const before = w.toggles;
    advance(20);
    expect(w.toggles).toBe(before);
});

test('stop puts the client input function back', () => {
    const { s, client } = world();
    const original = client.executeBotAction;
    const guard = startPrayerGuard(s);
    expect(client.executeBotAction).not.toBe(original);
    guard.stop();
    expect(client.executeBotAction).toBe(original);
});

const styles = new Map<number, readonly AttackStyle[]>([[66, ['ranged']], [13, ['magic']], [173, ['melee', 'magic']]]);
const npc = (id: number, distance: number, size = 1) => ({ ...cow(32768 + 7), id, distance, size });

test('a ranged NPC turns Protect from Missiles on; a magic NPC turns Protect from Magic on', () => {
    for (const [id, prayer] of [[66, PROTECT.missiles], [13, PROTECT.magic], [81, PROTECT.melee]] as const) {
        const { w, s, advance } = world();
        startPrayerGuard(s, { protect: protectByStyle(styles) });
        w.npcs = [npc(id, id === 81 ? 1 : 6)];
        advance(8);
        expect(w.active.flatMap((on, i) => (on ? [i] : []))).toEqual([prayer]);
        expect(w.drains).toBe(0);
    }
});

test('an NPC with melee and magic: magic from a distance, melee next to the player', () => {
    const { w, s, advance } = world();
    const guard = startPrayerGuard(s, { protect: protectByStyle(styles) });
    w.npcs = [npc(173, 7, 4)];
    advance(20);
    expect(w.active[PROTECT.magic]).toBe(true);
    w.npcs = [{ ...npc(173, 3, 4), x: w.x - 4, z: w.z }];
    advance(8);
    expect(w.active.flatMap((on, i) => (on ? [i] : []))).toEqual([PROTECT.melee]);
    expect(w.drains).toBe(0);
    expect(guard.stats().protects).toBe(2);
});

test('Prayer 40 protects from a ranged NPC and not from a melee NPC', () => {
    const { w, s, advance } = world({ level: 40 });
    startPrayerGuard(s, { protect: protectByStyle(styles) });
    w.npcs = [npc(81, 1)];
    advance(10);
    expect(w.toggles).toBe(0);
    w.npcs = [npc(66, 6)];
    advance(10);
    expect(w.active[PROTECT.missiles]).toBe(true);
});

// 82: hunt range 2, wander 5, level 20, too-strong rule. 934: no too-strong rule.
const hunters = new Map<number, Hunter>([[82, { range: 2, wander: 5, level: 20, tooStrong: true }], [934, { range: 5, wander: 2, level: 20, tooStrong: false }]]);
const idle = (id: number, distance: number) => ({ ...cow(-1), id, distance, size: 1 });

test('stationary throwers trigger missiles at the walker boundary but do not preempt an attacker', () => {
    for (const id of [1101, 1130]) {
        const { w, s, advance } = world();
        startPrayerGuard(s, { hunters: npcHunters(), protect: protectByStyle(npcAttackStyles()) });
        w.npcs = [idle(id, 12)];
        advance(3);
        expect(w.toggles).toBe(0);
        w.npcs = [idle(id, 11)];
        advance(3);
        expect(w.active[PROTECT.missiles]).toBe(true);
        w.npcs = [idle(id, 11), npc(81, 1)];
        advance(3);
        expect(w.active[PROTECT.melee]).toBe(true);
    }
});

test('an in-range thrower keeps missiles over a melee hunter still outside its hunt range', () => {
    for (const reversed of [false, true]) {
        const { w, s, advance } = world({ prayers: [PROTECT.missiles] });
        w.combat = 123;
        startPrayerGuard(s, { hunters: npcHunters(), protect: protectByStyle(npcAttackStyles()) });
        const thrower = idle(1105, 8);
        const troll = { ...idle(1112, 2), index: 4 };
        w.npcs = reversed ? [troll, thrower] : [thrower, troll];
        advance(2); // Publish the threats, then apply the queued prayer buttons before launch.
        expect(w.active[PROTECT.missiles]).toBe(true);
        expect(w.active[PROTECT.melee]).not.toBe(true);
        w.npcs = [thrower, { ...npc(1112, 1), index: 4 }];
        advance(3);
        expect(w.active[PROTECT.melee]).toBe(true);
    }
});

test('an idle Death Plateau guard cannot displace protection from incoming rocks', () => {
    for (const id of [1097, 1098]) {
        const { w, s, advance } = world();
        startPrayerGuard(s, { hunters: npcHunters(), protect: protectByStyle(npcAttackStyles()) });
        const thrower = npc(1105, 4);
        w.npcs = [thrower, { ...idle(id, 1), index: 4, size: 2 }];
        advance(3);
        expect(w.active[PROTECT.missiles]).toBe(true);
        w.npcs = [thrower, { ...npc(id, 1, 2), index: 4 }];
        advance(3);
        expect(w.active[PROTECT.melee]).toBe(true);
    }
});

test('an NPC that attacks first turns protection on before it attacks', () => {
    const { w, s, advance } = world();
    w.combat = 40;
    startPrayerGuard(s, { hunters });
    // It can walk 5 tiles to the player, and most of the time it does not.
    w.npcs = [idle(82, 7)];
    advance(20);
    expect(w.toggles).toBe(0);
    w.npcs = [idle(82, 2)];
    advance(60);
    expect(w.active[PROTECT.melee]).toBe(true);
    expect(w.drains).toBe(0);
});

test('the too-strong rule: no protection above two times the NPC level, except in the Wilderness', () => {
    const { w, s, advance } = world();
    w.combat = 41;
    startPrayerGuard(s, { hunters });
    w.npcs = [idle(82, 2)];
    advance(10);
    expect(w.toggles).toBe(0);
    w.z = 3600;
    advance(10);
    expect(w.active[PROTECT.melee]).toBe(true);
});

test('an NPC without the too-strong rule is a threat at each combat level', () => {
    const { w, s, advance } = world();
    w.combat = 126;
    startPrayerGuard(s, { hunters });
    w.npcs = [idle(934, 2)];
    advance(10);
    expect(w.active[PROTECT.melee]).toBe(true);
});

test('an NPC that does not attack first is no threat', () => {
    const { w, s, advance } = world();
    startPrayerGuard(s, { hunters });
    w.npcs = [idle(81, 1)];
    advance(20);
    expect(w.toggles).toBe(0);
});

test('near an NPC that attacks first, a window and a skill action still get no prayer input', () => {
    const { w, s, client, advance } = world();
    w.combat = 30;
    startPrayerGuard(s, { hunters });
    w.npcs = [idle(82, 2)];
    w.window = true;
    advance(20);
    expect(w.toggles).toBe(0);
    expect(w.windowsClosed).toBe(0);
    w.anim = 625;
    client.executeBotAction({ type: 'interactLoc', x: 1, z: 1, locId: 2090, optionIndex: 1 });
    advance(1);
    w.window = false;
    advance(20);
    expect(w.toggles).toBe(0);
    expect(w.interaction).toBe('interactLoc:2090');
});

const rival = (combatLevel: number, distance: number, z: number, more: object = {}) => ({ index: 9, name: 'Rival', combatLevel, distance, worldX: 3200, worldZ: z, ...more });

test('the Wilderness level of a tile', () => {
    expect(wildernessLevel(3200, 3519)).toBe(0);
    expect(wildernessLevel(3200, 3520)).toBe(1);
    expect(wildernessLevel(3200, 3528)).toBe(2);
    expect(wildernessLevel(3200, 3600)).toBe(11);
    expect(wildernessLevel(3100, 9920)).toBe(1);
    expect(wildernessLevel(2943, 3600)).toBe(0);
});

test('a player in the Wilderness inside the level range turns protection on', () => {
    const { w, s, advance } = world();
    startPrayerGuard(s, { players: {} });
    w.z = 3600; w.combat = 50;
    w.players = [rival(62, 8, 3600)];
    advance(10);
    expect(w.toggles).toBe(0);
    w.players = [rival(61, 8, 3600)];
    advance(60);
    expect(on(w)).toEqual([8, PROTECT.magic]);
    expect(w.drains).toBe(0);
});

test('the lower Wilderness level of the two tiles sets the range', () => {
    const { w, s, advance } = world();
    startPrayerGuard(s, { players: {} });
    w.z = 3600; w.combat = 50;
    w.players = [rival(55, 8, 3528)];
    advance(10);
    expect(w.toggles).toBe(0);
    w.players = [rival(52, 8, 3528)];
    advance(10);
    expect(on(w)).toEqual([8, PROTECT.magic]);
});

test('outside the Wilderness a player is no threat', () => {
    const { w, s, advance } = world();
    startPrayerGuard(s, { players: {} });
    w.players = [rival(50, 1, 3200)];
    advance(20);
    expect(w.toggles).toBe(0);
});

test('an own account is no threat', () => {
    const { w, s, advance } = world();
    startPrayerGuard(s, { players: { ignore: new Set(['rival']) } });
    w.z = 3600;
    w.players = [rival(50, 1, 3600)];
    advance(20);
    expect(w.toggles).toBe(0);
});

test('the prayer follows the weapon of the player; without a weapon style, melee on the next tile', () => {
    for (const [style, distance, prayer] of [['ranged', 6, PROTECT.missiles], ['melee', 6, PROTECT.melee], [null, 1, PROTECT.melee], [null, 6, PROTECT.magic]] as const) {
        const { w, s, advance } = world();
        startPrayerGuard(s, { players: { style: () => style } });
        w.z = 3600;
        w.players = [rival(50, distance, 3600)];
        advance(10);
        expect(on(w)).toEqual([8, prayer]);
    }
});

test('a player that attacks comes before an NPC that attacks', () => {
    const { w, s, advance } = world();
    startPrayerGuard(s, { players: { style: () => 'ranged' } });
    w.z = 3600;
    w.npcs = [cow(32768 + 7)];
    w.players = [rival(50, 6, 3600)];
    advance(10);
    expect(on(w)).toEqual([8, PROTECT.melee]);
    w.players = [rival(50, 6, 3600, { combatTargetType: 'player', combatTargetIndex: 7 })];
    advance(10);
    expect(on(w)).toEqual([8, PROTECT.missiles]);
});

test('a pickup holds the prayer only until the item is in the pack', () => {
    const { w, s, client, advance } = world({ prayers: [PROTECT.melee] });
    startPrayerGuard(s, { protect: false });
    advance(1);
    for (let i = 0; i < 26; i++) {
        w.anim = 422;
        client.executeBotAction({ type: 'pickupItem', x: 1, z: 1, itemId: 532 });
        advance(1);
        const before = w.toggles;
        advance(1);
        // No prayer input before the item arrives.
        expect(w.toggles).toBe(before);
        w.pack = [{ id: 532, count: i + 1 }];
        advance(8);
    }
    expect(w.drains).toBeLessThanOrEqual(2);
});

test('a pickup that fails ends after 2 idle ticks', () => {
    const { w, s, client, advance } = world({ prayers: [PROTECT.melee] });
    const guard = startPrayerGuard(s, { protect: false });
    advance(1);
    client.executeBotAction({ type: 'pickupItem', x: 1, z: 1, itemId: 532 });
    advance(4);
    const before = guard.stats().flicks;
    advance(6);
    expect(guard.stats().flicks).toBeGreaterThan(before);
});

test('a pickup whose walk starts late holds the prayer while the item lies on the ground', () => {
    const { w, s, client, advance } = world({ prayers: [PROTECT.melee] });
    startPrayerGuard(s, { protect: false });
    advance(1);
    w.ground = [{ id: 532, x: w.x - 1, z: w.z }];
    client.executeBotAction({ type: 'pickupItem', x: w.x - 1, z: w.z, itemId: 532 });
    // The flick of the click itself goes first.
    advance(1);
    const before = w.toggles;
    // The live client shows the walk of the click 3 ticks after it.
    advance(2);
    w.x -= 1;
    advance(2);
    expect(w.toggles).toBe(before);
    w.ground = []; w.pack = [{ id: 532, count: 1 }];
    advance(8);
    expect(w.toggles).toBeGreaterThan(before);
});

test('a pickup that fails with the item in view ends after 4 idle ticks', () => {
    const { w, s, client, advance } = world({ prayers: [PROTECT.melee] });
    startPrayerGuard(s, { protect: false });
    advance(1);
    w.ground = [{ id: 532, x: w.x - 1, z: w.z }];
    client.executeBotAction({ type: 'pickupItem', x: w.x - 1, z: w.z, itemId: 532 });
    advance(1);
    const before = w.toggles;
    advance(2);
    expect(w.toggles).toBe(before);
    advance(4);
    expect(w.toggles).toBeGreaterThan(before);
});

test('a script that clicks a rock again and again under attack pays nothing: the flick goes right before each click', () => {
    const { w, s, client, advance } = world();
    const guard = startPrayerGuard(s);
    w.npcs = [cow(32768 + 7)];
    advance(4);
    expect(on(w)).toEqual([PROTECT.melee]);
    w.anim = 625;
    for (let i = 0; i < 40; i++) {
        client.executeBotAction({ type: 'interactLoc', x: 1, z: 1, locId: 2090, optionIndex: 1 });
        advance(4);
        // The click is never cancelled.
        expect(w.interaction).toBe('interactLoc:2090');
        expect(w.active[PROTECT.melee]).toBe(true);
    }
    expect(w.drains).toBe(0);
    expect(guard.stats().early).toBeGreaterThanOrEqual(20);
    expect(guard.stats().holds).toBeGreaterThan(0);
});

test('with no threat, the guard prayer goes off right before a skill action, so the action holds nothing', () => {
    const { w, s, client, advance } = world();
    startPrayerGuard(s, { calmTicks: 50 });
    w.npcs = [cow(32768 + 7)];
    advance(4);
    expect(on(w)).toEqual([PROTECT.melee]);
    w.npcs = [];
    advance(10);
    w.anim = 625;
    client.executeBotAction({ type: 'interactLoc', x: 1, z: 1, locId: 2090, optionIndex: 1 });
    advance(60);
    expect(on(w)).toEqual([]);
    expect(w.interaction).toBe('interactLoc:2090');
    expect(w.drains).toBe(0);
});

test('a level-up message is no window: the flick goes on', () => {
    const { w, s, client, advance } = world({ prayers: [PROTECT.melee] });
    const guard = startPrayerGuard(s, { protect: false });
    w.dialog = { isOpen: true, options: [{ index: 0, text: 'Click here to continue' }] };
    w.said = [{ tick: 0, interfaceId: 1, text: ['A wizard greets you.'] }, { tick: 1, interfaceId: 2, text: ['Congratulations, you just advanced a strength level.', 'Your Strength level is now 61.'] }];
    advance(30);
    // The script clicks the message away: that click holds nothing.
    client.executeBotAction({ type: 'clickDialogOption', optionIndex: 0 });
    advance(30);
    expect(w.drains).toBe(0);
    expect(guard.stats().holds).toBe(0);
    w.dialog = { isOpen: true, options: [{ index: 1, text: 'Yes' }, { index: 2, text: 'No' }] };
    w.said = [...w.said, { tick: 70, interfaceId: 3, text: ['Would you like to buy a ticket?'] }];
    const before = w.toggles;
    advance(1);
    const sent = w.toggles;
    advance(20);
    expect(w.toggles).toBe(sent);
    expect(sent - before).toBeLessThanOrEqual(2);
});

test('a hit of another player on an NPC is no hit on the account', () => {
    const { w, s, advance } = world();
    startPrayerGuard(s);
    for (let i = 0; i < 20; i++) {
        w.events = [{ tick: i, type: 'damage_taken', damage: 5, sourceType: 'other_player', targetType: 'npc', targetIndex: 3 }];
        advance();
    }
    expect(w.toggles).toBe(0);
    w.events = [{ tick: 20, type: 'damage_taken', damage: 5, sourceType: 'npc', targetType: 'player', targetIndex: -1 }];
    advance(3);
    expect(on(w)).toEqual([PROTECT.melee]);
});

const duel = () => ({ attacks: 0, open: 0, swings: 0, strong: 0, protectedTicks: 0, strongTicks: 0 });

test('the prayers that a lost connection left on get the pulse of a fight, and go off after it', () => {
    const { w, s, client, advance } = world({ level: 45, prayers: [10, PROTECT.melee] });
    w.npcs = [cow(32768 + 7)];
    w.hp = 40;
    startPrayerGuard(s, { offence: true, atLogin: true, npcThreats: new Map([[81, { maxHit: 5 }]]) as any });
    advance(2);
    client.executeBotAction({ type: 'interactNpc', npcIndex: 3, optionIndex: 2 });
    w.duel = duel();
    advance(16);
    Object.assign(w.duel, duel());
    advance(60);
    expect(w.duel.open).toBe(0);
    expect(w.duel.protectedTicks).toBeLessThanOrEqual(16);
    expect(w.duel.strongTicks).toBeLessThanOrEqual(16);
    w.npcs = []; w.duel = null; w.interaction = null;
    advance(30);
    expect(w.active.some(Boolean)).toBe(false);
});

test('a login that the guard sees late, or that shows a prayer after a button of the guard, leaves no prayer on', () => {
    const late = world({ level: 45, prayers: [10, PROTECT.melee] });
    const { getState } = late.s.sdk;
    let seen = false;
    late.s.sdk.getState = (() => seen ? getState() : { ...getState(), player: null }) as any;
    startPrayerGuard(late.s, { atLogin: true });
    late.advance(12);
    expect(late.w.active[10]).toBe(true);
    seen = true;
    late.advance(12);
    expect(late.w.active.some(Boolean)).toBe(false);

    const second = world({ level: 45 });
    second.w.npcs = [cow(32768 + 7)];
    second.w.hp = 40;
    startPrayerGuard(second.s, { atLogin: true, npcThreats: new Map([[81, { maxHit: 5 }]]) as any });
    second.advance(2);
    expect(second.w.active[PROTECT.melee]).toBe(true);
    second.w.active[10] = true;
    second.advance(12);
    expect(second.w.active[10]).toBe(false);

    const held = world({ level: 45, prayers: [PROTECT.melee] });
    const hold = startPrayerGuard(held.s, { atLogin: true }).hold();
    held.advance(8);
    hold.release();
    held.advance(12);
    expect(held.w.active[PROTECT.melee]).toBe(false);
});

test('the guard waits some ticks for the prayers of a login, and a login without prayers changes nothing', () => {
    const late = world({ level: 45 });
    startPrayerGuard(late.s, { atLogin: true });
    late.advance(2);
    late.w.active[10] = true;
    late.advance(12);
    expect(late.w.active[10]).toBe(false);
    const fight = (atLogin: boolean) => {
        const { w, s, client, advance } = world({ level: 45 });
        w.npcs = [cow(32768 + 7)];
        w.hp = 40;
        startPrayerGuard(s, { offence: true, atLogin, npcThreats: new Map([[81, { maxHit: 5 }]]) as any });
        client.executeBotAction({ type: 'interactNpc', npcIndex: 3, optionIndex: 2 });
        w.duel = duel();
        const ticks: string[] = [];
        for (let i = 0; i < 80; i++) { advance(); ticks.push(w.active.map(Number).join('')); }
        return { ticks, toggles: w.toggles, duel: w.duel };
    };
    expect(fight(true)).toEqual(fight(false));
});

test('a fight: protection on at each attack of the NPC, strength on at each own swing, both off between them, all off after', () => {
    const { w, s, client, advance } = world({ level: 45 });
    w.npcs = [cow(-1)];
    startPrayerGuard(s, { offence: true, npcThreats: new Map([[81, { maxHit: 5 }]]) as any });
    advance(2);
    client.executeBotAction({ type: 'interactNpc', npcIndex: 3, optionIndex: 2 });
    w.npcs = [cow(32768 + 7)];
    w.hp = 40;
    w.duel = duel();
    advance(16);
    Object.assign(w.duel, duel());
    for (let i = 0; i < 120; i++) { advance(); expect(w.interaction).toBe('interactNpc:3'); }
    expect(w.duel.attacks).toBe(30);
    expect(w.duel.open).toBe(0);
    expect(w.duel.strong).toBe(w.duel.swings);
    // One tick in four each: 12 of the 60 drain a point, so 120 ticks take 12 points and not 48.
    expect(w.duel.protectedTicks).toBeLessThanOrEqual(31);
    expect(w.duel.strongTicks).toBeLessThanOrEqual(31);
    expect(w.most).toBeLessThanOrEqual(5);
    w.npcs = [];
    client.executeBotAction({ type: 'walkTo', x: 1, z: 1 });
    advance(6);
    expect(on(w)).toEqual([]);
});

/** A fight at 20 of 50 points, below the half: the swings with Strength, with Attack too, and the attacks without protection. */
const lowPointFight = (o: { reserve?: number; steady?: boolean; more?: number[] } = {}) => {
    const { w, s, client, advance } = world({ points: 20 });
    const foes = (target: number) => [3, ...(o.more ?? [])].map(index => ({ ...cow(target), index }));
    w.npcs = foes(-1);
    const guard = startPrayerGuard(s, { offence: true, npcThreats: new Map([[81, { maxHit: 9, attackRate: 4 }]]) as any });
    const cover = o.steady ? protectSessionPrayer(s.sdk, PROTECT.melee, 'steady') : null;
    const boost = o.reserve === undefined ? null : boostSessionPrayer(s.sdk, () => o.reserve!);
    advance(2);
    client.executeBotAction({ type: 'interactNpc', npcIndex: 3, optionIndex: 2 });
    w.npcs = foes(32768 + 7);
    w.duel = duel();
    advance(16);
    Object.assign(w.duel, duel());
    let both = 0, hits = 0, open = 0;
    s.onTick(() => {
        if (s.tick() % 4 === 2 && w.active[10] && w.active[11]) both++;
        for (const index of o.more ?? []) if (s.tick() % 4 === index % 4) {
            hits++; if (!w.active[PROTECT.melee]) open++;
            w.events.push({ tick: s.tick(), type: 'damage_taken', damage: w.active[PROTECT.melee] ? 0 : 9, sourceType: 'npc', sourceIndex: index, targetType: 'player', targetIndex: -1 } as any);
        }
    });
    for (let i = 0; i < 80; i++) { advance(); expect(w.interaction).toBe('interactNpc:3'); }
    const { swings, strong, strongTicks, protectedTicks } = w.duel;
    boost?.release(); cover?.release();
    w.npcs = [];
    client.executeBotAction({ type: 'walkTo', x: 1, z: 1 });
    advance(8);
    const after = on(w);
    guard.stop();
    return { swings, strong, both, strongTicks, protectedTicks, open: w.duel.open + open, hits: w.duel.attacks + hits, most: w.most, after };
};
test('a fight that names its reserve boosts each own swing with Strength and Attack down to it, and no other fight changes', () => {
    expect(lowPointFight()).toMatchObject({ swings: 20, strong: 0, both: 0, open: 0 });
    expect(lowPointFight({ reserve: 20 })).toMatchObject({ swings: 20, strong: 0, both: 0, open: 0 });
    const boosted = lowPointFight({ reserve: 19 });
    expect(boosted).toMatchObject({ swings: 20, strong: 20, both: 20, open: 0, after: [] });
    expect(boosted.strongTicks).toBeLessThanOrEqual(21);
    expect(boosted.most).toBeLessThanOrEqual(5);
});
test('the boost of a named fight goes on beside a steady prayer, which stays on', () => {
    const r = lowPointFight({ reserve: 5, steady: true });
    expect(r).toMatchObject({ swings: 20, strong: 20, both: 20, open: 0, protectedTicks: 80, after: [] });
    expect(r.strongTicks).toBeLessThanOrEqual(21);
    expect(r.most).toBeLessThanOrEqual(5);
    expect(lowPointFight({ steady: true })).toMatchObject({ strong: 0, protectedTicks: 80 });
});
test('with three attackers a named reserve leaves no more hits open than a fight without one', () => {
    const plain = lowPointFight({ more: [5, 6] }), named = lowPointFight({ more: [5, 6], reserve: 5 });
    expect(named.hits).toBe(plain.hits);
    expect(named.open).toBeLessThanOrEqual(plain.open);
    expect(named.strong).toBeGreaterThan(plain.strong);
});

test('the prayer stays on between the attacks of an NPC that hits for 25 or more, also with full Hitpoints', () => {
    for (const { maxHit, steady } of [{ maxHit: 38, steady: true }, { maxHit: 24, steady: false }]) {
        const { w, s, advance } = world({ level: 45, points: 45 });
        startPrayerGuard(s, { npcThreats: new Map([[81, { maxHit }]]) as any });
        w.npcs = [cow(32768 + 7)];
        w.hp = 99;
        w.duel = duel();
        advance(16);
        Object.assign(w.duel, duel());
        advance(40);
        expect([maxHit, w.duel.protectedTicks === 40, w.duel.open]).toEqual([maxHit, steady, 0]);
    }
});

test('an action of the script between two attacks runs with the prayer on, and no button of the guard ends it', () => {
    const { w, s, client, advance } = world({ level: 45, points: 45 });
    startPrayerGuard(s, { npcThreats: new Map([[81, { maxHit: 5 }]]) as any });
    w.npcs = [cow(32768 + 7)];
    w.hp = 40;
    w.duel = duel();
    for (let k = 0; k < 4; k++) {
        // Each phase of the attack: 0 to 3 ticks after the last one.
        advance(16);
        while (s.tick() % 4 !== k) advance();
        client.executeBotAction({ type: 'interactLoc', x: 3201, z: 3200, locId: 4775, optionIndex: 1, reason: 'SDK' });
        const cleared = w.cleared;
        advance(3);
        expect(w.cleared).toBe(cleared);
        expect(w.interaction).toBe('interactLoc:4775');
    }
    expect(w.duel.open).toBe(0);
});

test('an action with a chaser out of reach starts with the prayer on, and only for a hit that matters', () => {
    for (const { hp, on: prayers } of [{ hp: 23, on: [PROTECT.melee] }, { hp: 99, on: [] }]) for (const held of [false, true]) {
        const { w, s, client, advance } = world({ level: 45, points: 28, prayers: held ? [PROTECT.melee] : [] });
        startPrayerGuard(s, { npcThreats: new Map([[81, { maxHit: 8 }]]) as any });
        w.hp = hp;
        w.npcs = [{ ...cow(32768 + 7), tileX: 3204, tileZ: 3200, distance: 4 }];
        advance(3);
        client.executeBotAction({ type: 'interactLoc', x: 3200, z: 3201, locId: 1747, optionIndex: 1, reason: 'SDK' });
        advance(2);
        if (!held || prayers.length) expect(on(w)).toEqual(prayers);
        expect(w.interaction).toBe('interactLoc:1747');
    }
});

test('protection stays on when one hit can kill', () => {
    const { w, s, advance } = world({ level: 45 });
    startPrayerGuard(s, { npcThreats: new Map([[81, { maxHit: 12 }]]) as any });
    w.npcs = [cow(32768 + 7)];
    w.duel = duel();
    w.hp = 12;
    advance(4);
    for (let i = 0; i < 40; i++) { advance(); expect(w.active[PROTECT.melee]).toBe(true); }
});

test('worthPoints: a deadly hit always, a hit of a tenth above a quarter of the points or in a named fight, and a hunter that did not choose the player when deadly or above half of the points', () => {
    expect(worthPoints(5, 20, 1, 50)).toBe(true);
    expect(worthPoints(5, 21, 1, 50)).toBe(false);
    expect(worthPoints(5, 50, 13, 50)).toBe(true);
    expect(worthPoints(5, 50, 12, 50)).toBe(false);
    expect(worthPoints(5, 50, 12, 50, true, true)).toBe(true);
    expect(worthPoints(5, 51, 50, 50, true, true)).toBe(false);
    expect(worthPoints(5, 51, 50, 50)).toBe(false);
    expect(worthPoints(1, 10, 50, 50)).toBe(false);
    // An NPC that has not chosen the player can strike in the next tick. More than half of the points pay for that strike.
    expect(worthPoints(11, 77, 98, 99, false)).toBe(true);
    expect(worthPoints(5, 50, 26, 50, false)).toBe(true);
    expect(worthPoints(5, 50, 25, 50, false)).toBe(false);
    expect(worthPoints(5, 51, 50, 50, false)).toBe(false);
    expect(worthPoints(5, 20, 50, 50, false)).toBe(true);
});

test('an attacker that has to walk to the player costs nothing until it is in reach', () => {
    const { w, s, advance } = world({ level: 45 });
    startPrayerGuard(s);
    w.npcs = [npc(81, 11)];
    advance(20);
    expect(w.toggles).toBe(0);
    w.npcs = [npc(81, 2)];
    advance(2);
    expect(w.active[PROTECT.melee]).toBe(true);
    w.npcs = [npc(81, 6)];
    advance(5);
    expect(w.active[PROTECT.melee]).toBe(false);
});

test('attack prayers follow the Prayer level and the weapon', () => {
    for (const [level, melee, prayers] of [[20, true, [4, 5]], [8, true, [1, 2]], [45, false, []], [3, true, []]] as const) {
        const { w, s, client, advance } = world({ level });
        w.npcs = [cow(-1)];
        startPrayerGuard(s, { offence: true, melee: () => melee });
        advance(2);
        client.executeBotAction({ type: 'interactNpc', npcIndex: 3, optionIndex: 2 });
        w.npcs = [cow(32768 + 7)];
        w.duel = duel();
        let seen = false;
        for (let i = 0; i < 24; i++) { advance(); if (on(w).join() === [...prayers].join()) seen = true; }
        expect(seen).toBe(true);
    }
});

test('a script input between the two ticks of a flick finishes the flick first', () => {
    const { w, s, client, advance } = world({ prayers: [9, 10, PROTECT.melee] });
    startPrayerGuard(s, { protect: false });
    const before = w.toggles;
    for (let i = 0; i < 10 && w.toggles === before; i++) advance();
    expect(on(w)).not.toContain(10);
    // The script starts a skill action in the second tick of the flick. Without the finish, Strength would stay off.
    w.anim = 625;
    client.executeBotAction({ type: 'interactLoc', x: 1, z: 1, locId: 2090, optionIndex: 1 });
    advance(3);
    expect(on(w)).toEqual([9, 10, PROTECT.melee]);
    expect(w.interaction).toBe('interactLoc:2090');
});

test('the guard counts the points the state shows going down', () => {
    const { w, s, advance } = world({ prayers: [9, 10, 11, 12, 6] });
    const guard = startPrayerGuard(s, { protect: false });
    advance(30);
    expect(guard.stats().holds).toBeGreaterThan(0);
    expect(guard.stats().spent).toBe(0);
});

test('held ticks are counted by cause', () => {
    const { w, s, client, advance } = world({ prayers: [PROTECT.melee] });
    const guard = startPrayerGuard(s, { protect: false });
    w.window = true;
    advance(5);
    w.window = false; w.anim = 625;
    client.executeBotAction({ type: 'interactLoc', x: 1, z: 1, locId: 2090, optionIndex: 1 });
    advance(5);
    const by = guard.stats().holdsBy;
    expect(by.window).toBe(5);
    expect(by.interactLoc).toBeGreaterThanOrEqual(4);
    expect(guard.stats().holds).toBe(Object.values(by).reduce((a, b) => a + b, 0));
});

test('the inputs of a flick and the script input after them leave in one network write', async () => {
    const lockstep = process.env.SIM_LOCKSTEP;
    delete process.env.SIM_LOCKSTEP;
    try {
        const { w, s, client, advance } = world({ prayers: [PROTECT.melee] });
        const writes: number[] = [];
        let unsent = 0;
        // The client's own flush is on the prototype, as in the lite client.
        const proto = { flush() { writes.push(unsent); unsent = 0; } };
        Object.setPrototypeOf(client, proto);
        const inner = client.executeBotAction;
        client.executeBotAction = function (a: any) { const r = inner.call(this, a); unsent++; (this as any).flush(); return r; };
        startPrayerGuard(s, { protect: false });
        w.npcs = [cow(-1)];
        advance(2);
        writes.length = 0;
        client.executeBotAction({ type: 'interactNpc', npcIndex: 3, optionIndex: 2 });
        await new Promise(done => setImmediate(done));
        // Two prayer inputs and the attack: one write of three inputs.
        expect(writes).toEqual([3]);
        writes.length = 0;
        advance(4);
        await new Promise(done => setImmediate(done));
        expect(writes.length).toBe(1);
        expect(writes[0]).toBe(3);
        expect(Object.prototype.hasOwnProperty.call(client, 'flush')).toBe(false);
    } finally { if (lockstep !== undefined) process.env.SIM_LOCKSTEP = lockstep; }
});

test('a pickup in a fight: the attack prayers go off, and the protection prayer is flicked in the same moment', () => {
    const { w, s, client, advance } = world({ level: 45 });
    w.npcs = [cow(-1)];
    const lines: string[] = [];
    const guard = startPrayerGuard(s, { offence: true, every: 4, trace: line => lines.push(line) });
    advance(2);
    client.executeBotAction({ type: 'interactNpc', npcIndex: 3, optionIndex: 2 });
    w.npcs = [cow(32768 + 7)];
    for (let i = 0; i < 30; i++) {
        advance(7);
        const before = guard.stats().early;
        client.executeBotAction({ type: 'pickupItem', x: 1, z: 1, itemId: 532 });
        if (on(w).length === 3) expect(guard.stats().early).toBe(before + 1);
        advance(1);
        expect(w.active[PROTECT.melee]).toBe(true);
        w.pack = [{ id: 532, count: i + 1 }];
        advance(1);
        client.executeBotAction({ type: 'interactNpc', npcIndex: 3, optionIndex: 2 });
    }
    expect(w.drains).toBe(0);
    expect(w.most).toBeLessThanOrEqual(5);
    expect(lines.every(l => /^GUARD t=\d+ (prayer=\d+ \S|hit |levels |message |fight )/.test(l))).toBe(true);
});

test('a ranged NPC that reaches the player now comes before a nearer melee NPC that must walk first', () => {
    const { w, s, advance } = world();
    const table = new Map<number, Hunter>([[1101, { range: 8, wander: 0, level: 67, tooStrong: false }], [1106, { range: 1, wander: 9, level: 69, tooStrong: false }]]);
    startPrayerGuard(s, { hunters: table, protect: protectByStyle(new Map<number, readonly AttackStyle[]>([[1101, ['ranged']]])) });
    w.npcs = [idle(1106, 4), idle(1101, 5)];
    advance(3);
    expect(on(w)).toEqual([PROTECT.missiles]);
    // The melee NPC arrives: it is the nearer one that reaches.
    w.npcs = [idle(1106, 1), idle(1101, 5)];
    advance(3);
    expect(on(w)).toEqual([PROTECT.melee]);
});

test('mining under attack costs nothing: the guard flicks and sends the same click again', () => {
    const { w, s, client, advance } = world();
    const guard = startPrayerGuard(s);
    w.npcs = [cow(32768 + 7)];
    w.locs = [{ id: 2092, x: 3294, z: 3310, optionsWithIndex: [{ text: 'Mine', opIndex: 1 }] }];
    advance(4);
    w.anim = 625;
    client.executeBotAction({ type: 'interactLoc', x: 3294, z: 3310, locId: 2092, optionIndex: 1 });
    for (let i = 0; i < 100; i++) { advance(); expect(w.interaction).toBe('interactLoc:2092'); expect(w.active[PROTECT.melee]).toBe(true); }
    expect(w.drains).toBe(0);
    expect(guard.stats().holds).toBe(0);
    expect(guard.stats().resends).toBeGreaterThan(20);
    // The rock is empty: the click is not sent again.
    w.locs = [{ id: 450, x: 3294, z: 3310, optionsWithIndex: [{ text: 'Mine', opIndex: 1 }] }];
    w.interaction = null;
    advance(8);
    expect(w.interaction).toBe(null);
});

test('temple repair survives a flick but never replays against a changed wall or another repair task', () => {
    for (const id of [4068, 4079, 1530]) {
        const { w, s, client, advance } = world();
        const guard = startPrayerGuard(s);
        w.npcs = [cow(32768 + 7)];
        w.locs = [{ id, x: 3201, z: 3200, optionsWithIndex: [{ text: 'Repair', opIndex: 1 }] }];
        advance(4);
        w.anim = 832;
        client.executeBotAction({ type: 'interactLoc', x: 3201, z: 3200, locId: id, optionIndex: 1 });
        advance(12);
        expect(guard.stats().resends > 0).toBe(id !== 1530);
        w.locs[0].id++;
        w.interaction = null;
        advance(8);
        expect(w.interaction).toBeNull();
    }
});

test('a click on a door is never sent again', () => {
    const { w, s, client, advance } = world();
    const guard = startPrayerGuard(s);
    w.npcs = [cow(32768 + 7)];
    w.locs = [{ id: 1530, x: 3200, z: 3201, optionsWithIndex: [{ text: 'Open', opIndex: 1 }] }];
    advance(4);
    w.anim = 625;
    client.executeBotAction({ type: 'interactLoc', x: 3200, z: 3201, locId: 1530, optionIndex: 1 });
    advance(20);
    expect(guard.stats().resends).toBe(0);
});

test('a change of the prayer set is a flick: no late flick after it', () => {
    const { w, s, client, advance } = world({ level: 45 });
    w.npcs = [cow(-1)];
    // Pin 4t here so the 4+8 tick loop cadence does not align walkTo onto a 5-input flick tick.
    startPrayerGuard(s, { offence: true, every: 4 });
    // The attack starts and stops again and again: the attack prayers come on and go off each time.
    for (let i = 0; i < 40; i++) {
        w.npcs = [cow(32768 + 7)];
        client.executeBotAction({ type: 'interactNpc', npcIndex: 3, optionIndex: 2 });
        advance(4);
        client.executeBotAction({ type: 'walkTo', x: 1, z: 1 });
        advance(8);
    }
    expect(w.drains).toBe(0);
    expect(w.most).toBeLessThanOrEqual(5);
});

test('an auto-retaliate fight goes on through each flick', () => {
    const { w, s, advance } = world();
    const guard = startPrayerGuard(s);
    w.npcs = [cow(32768 + 7)];
    advance(4);
    expect(on(w)).toEqual([PROTECT.melee]);
    // The game starts the fight: the script sent no attack.
    w.interaction = 'interactNpc:3';
    let lost = 0;
    // The game starts the fight again at the NPC's next hit, as in the first tick here: a flick was on its way
    // before the state showed the fight.
    for (let i = 0; i < 90; i++) { advance(); if (w.interaction !== 'interactNpc:3') { lost++; w.interaction = 'interactNpc:3'; } }
    expect(lost).toBeLessThanOrEqual(1);
    expect(w.drains).toBe(0);
    expect(w.most).toBeLessThanOrEqual(5);
    expect(guard.stats().resends).toBeGreaterThan(20);
});

test('a script that walks away from an auto-retaliate fight is not sent back into it', () => {
    const { w, s, client, advance } = world();
    const guard = startPrayerGuard(s);
    w.npcs = [cow(32768 + 7)];
    advance(4);
    w.interaction = 'interactNpc:3';
    advance(6);
    const before = guard.stats().resends;
    client.executeBotAction({ type: 'walkTo', x: 3210, z: 3200 });
    w.interaction = null;
    for (let i = 0; i < 12; i++) { w.x++; advance(); }
    expect(guard.stats().resends).toBe(before);
    expect(w.interaction).toBe(null);
});

test('no auto-retaliate attack from the guard when the NPC does not target the player or auto-retaliate is off', () => {
    const { w, s, advance } = world({ prayers: [PROTECT.melee] });
    const guard = startPrayerGuard(s, { protect: false });
    w.npcs = [cow(-1)];
    w.interaction = 'interactNpc:3';
    advance(12);
    expect(guard.stats().resends).toBe(0);
});

test('an NPC whose spell binds: magic protection next to it too', () => {
    const { w, s, advance } = world();
    startPrayerGuard(s, { protect: protectByStyle(new Map<number, readonly AttackStyle[]>([[181, ['magic', 'melee']], [173, ['melee', 'magic']]])) });
    w.npcs = [{ ...cow(32768 + 7), id: 181, distance: 1, size: 1 }];
    advance(6);
    expect(on(w)).toEqual([PROTECT.magic]);
    w.npcs = [{ ...cow(32768 + 7), id: 173, distance: 1, size: 1 }];
    advance(6);
    expect(on(w)).toEqual([PROTECT.melee]);
});

test('another NPC attacks during the script fight: the guard sends the attack on the attacker, not on the refused target', () => {
    const { w, s, client, advance } = world({ level: 45 });
    const other = { ...cow(32768 + 7), index: 9 };
    w.npcs = [cow(-1), other];
    // Pin 3t here so the 5+9 tick loop cadence does not align walkTo onto a 5-input flick-first-tick.
    startPrayerGuard(s, { offence: true, every: 3 });
    advance(2);
    client.executeBotAction({ type: 'interactNpc', npcIndex: 3, optionIndex: 2 });
    advance(3);
    // NPC 9 attacks: the game refuses each attack on NPC 3 from now on.
    w.aggressor = 9;
    w.interaction = null;
    const before = w.fought;
    advance(100);
    expect(w.refused).toBeLessThanOrEqual(2);
    expect(w.fought - before).toBeGreaterThanOrEqual(90);
    expect(w.drains).toBe(0);
    // The attacker dies and the script attacks NPC 3 again: the guard follows the script.
    w.aggressor = null; w.npcs = [cow(32768 + 7)];
    client.executeBotAction({ type: 'interactNpc', npcIndex: 3, optionIndex: 2 });
    for (let i = 0; i < 30; i++) { advance(); expect(w.interaction as string | null).toBe('interactNpc:3'); }
});

test('fishing under attack costs nothing: the guard flicks and sends the same click on the spot again', () => {
    const { w, s, client, advance } = world();
    const guard = startPrayerGuard(s);
    const spot = { index: 12, id: 309, name: 'Fishing spot', hp: null, targetIndex: -1, optionsWithIndex: [{ text: 'Lure', opIndex: 1 }, { text: 'Bait', opIndex: 3 }] };
    w.npcs = [cow(32768 + 7), spot];
    advance(4);
    w.anim = 622;
    client.executeBotAction({ type: 'interactNpc', npcIndex: 12, optionIndex: 1 });
    for (let i = 0; i < 100; i++) { advance(); expect(w.interaction as string | null).toBe('interactNpc:12'); }
    expect(w.drains).toBe(0);
    expect(guard.stats().holds).toBe(0);
    // The spot moves away: the click is not sent again.
    w.npcs = [cow(32768 + 7)];
    w.interaction = null;
    advance(8);
    expect(w.interaction as string | null).toBe(null);
});

test('fishing with a prayer on: each cycle of 5 ticks rolls, on a sea spot and on a river spot, from each start of the timer', () => {
    // `late`: the timer still runs at the script's click, for this number of ticks. `catchEach`: one catch in this
    // number of rolls.
    // `says`: the state shows the game's message for the cast.
    for (const says of [true, false]) for (const river of [false, true]) for (const late of [-1, 0, 1, 2, 3, 4, 5]) for (const catchEach of [1, 3, 1000]) {
        const { w, s, client, advance } = world();
        const guard = startPrayerGuard(s);
        const spot = { index: 12, id: 309, name: 'Fishing spot', hp: null, targetIndex: -1, optionsWithIndex: [{ text: 'Net', opIndex: 1 }] };
        w.npcs = [cow(32768 + 7), spot];
        w.fish.river = river; w.fish.catchEach = catchEach; w.fish.says = says;
        advance(4);
        // The click is read on tick 5.
        w.fish.delay = 5 + late;
        client.executeBotAction({ type: 'interactNpc', npcIndex: 12, optionIndex: 1 });
        advance(60);
        const before = w.fish.rolls;
        advance(200);
        // One roll in each 5 ticks. With no message and no catch the guard cannot find the roll tick, and some
        // cycles lose their roll.
        expect([says, river, late, catchEach, w.fish.rolls - before >= (catchEach === 1000 && !says ? 16 : 38)]).toEqual([says, river, late, catchEach, true]);
        expect([river, late, catchEach, w.drains]).toEqual([river, late, catchEach, 0]);
        expect(w.active[PROTECT.melee]).toBe(true);
        expect(guard.stats().holds).toBe(0);
        expect(w.most).toBeLessThanOrEqual(5);
    }
});

test('an NPC slot with hp 0 and no damage seen is alive: the attack on it is an attack, and after seen damage it is dead', () => {
    const { w, s, client, advance } = world({ level: 45 });
    const guard = startPrayerGuard(s, { offence: true });
    const fresh = { ...cow(32768 + 7), hp: 0, lastCombatTick: null as number | null };
    w.npcs = [fresh];
    advance(4);
    client.executeBotAction({ type: 'interactNpc', npcIndex: 3, optionIndex: 2 });
    for (let i = 0; i < 40; i++) { advance(); expect(w.interaction as string | null).toBe('interactNpc:3'); }
    expect(guard.stats().holds).toBe(0);
    expect(w.drains).toBe(0);
    // The state saw damage on it one tick ago: it is dying, and the guard sends no attack on it.
    fresh.lastCombatTick = 43;
    w.interaction = null as string | null;
    advance(6);
    expect(w.interaction as string | null).toBe(null);
    // An attack click of the script on the dying NPC is no action: it holds nothing.
    client.executeBotAction({ type: 'interactNpc', npcIndex: 3, optionIndex: 2 });
    advance(12);
    expect(guard.stats().holds).toBe(0);
});

test('Rapid Restore or Rapid Heal on: the guard sends no flick, because each button of those two starts the regen timer again', () => {
    for (const prayer of [6, 7]) {
        const { w, s, client, advance } = world({ prayers: [prayer] });
        const guard = startPrayerGuard(s);
        w.npcs = [cow(32768 + 7)];
        advance(3);
        client.executeBotAction({ type: 'interactNpc', npcIndex: 3, optionIndex: 2 });
        advance(60);
        // The protection prayer comes on with one input; no prayer goes off.
        expect([prayer, w.toggles]).toEqual([prayer, 1]);
        expect(w.active[prayer] && w.active[PROTECT.melee]).toBe(true);
        expect(guard.stats().flicks).toBe(0);
        expect(guard.stats().holdsBy.regen).toBeGreaterThan(40);
    }
});

test('the result names the source of each hit and the protection prayer that was on', () => {
    const { w, s, advance } = world();
    const guard = startPrayerGuard(s, { protect: false });
    w.npcs = [{ ...cow(32768 + 7), name: 'Cow' }];
    advance(3);
    w.events.push({ type: 'damage_taken', targetType: 'player', damage: 4, tick: 3 });
    advance(2);
    expect(guard.stats().takenFrom).toEqual({ 'Cow/none': 4 });
});

test('default 4t lockstep flick cycle waits 4 ticks and auto-retaliate recovers lastEngagedNpcIndex when targetIndex drops to -1', () => {
    const savedLockstep = process.env.SIM_LOCKSTEP;
    process.env.SIM_LOCKSTEP = '1';
    try {
    const { w, s, client, advance } = world({ prayers: [PROTECT.melee] });
    w.npcs = [cow(32768 + 7)];
    const sent: any[] = [];
    const origExec = client.executeBotAction;
    client.executeBotAction = (a: any) => {
        sent.push(a);
        return origExec.call(client, a);
    };
    const guard = startPrayerGuard(s, { protect: false, every: 4 });
    advance(3);
    expect(guard.stats().flicks).toBe(0);
    advance(1);
    expect(guard.stats().flicks).toBe(1);

    // Engage via script, walk/clear pending state, then simulate a prayer toggle clearing targetIndex to -1 while inCombat remains true.
    client.executeBotAction({ type: 'interactNpc', npcIndex: 3, optionIndex: 2 });
    advance(1);
    sent.length = 0;
    const origGetState = s.sdk.getState;
    s.sdk.getState = () => {
        const st = origGetState();
        return {
            ...st,
            player: { ...st.player, combat: { inCombat: true, targetType: 'npc', targetIndex: -1 } },
        };
    };
    // Simulate auto-retaliate path after pending cleared (e.g. a flick/interaction clear >3t after walk).
    client.executeBotAction({ type: 'walkTo', x: 1, z: 1 });
    advance(5);
    // Re-set lastEngagedNpcIndex via state seeing targetIndex 3, then dropping to -1 while inCombat stays true.
    s.sdk.getState = () => {
        const st = origGetState();
        return { ...st, player: { ...st.player, combat: { inCombat: true, targetType: 'npc', targetIndex: 3 } } };
    };
    advance(1);
    sent.length = 0;
    s.sdk.getState = () => {
        const st = origGetState();
        return { ...st, player: { ...st.player, combat: { inCombat: true, targetType: 'npc', targetIndex: -1 } } };
    };
    advance(4);
    expect(sent.some(a => a.type === 'interactNpc' && a.npcIndex === 3)).toBe(true);
    } finally {
        if (savedLockstep === undefined) delete process.env.SIM_LOCKSTEP;
        else process.env.SIM_LOCKSTEP = savedLockstep;
    }
});

test('protectByStyle picks Protect from Melee for dragons when Anti-dragon shield (1540) is worn, and keeps Magic on KBD at range', () => {
    const dragonStyles = new Map<number, readonly AttackStyle[]>([
        [55, ['melee', 'magic']], // Blue dragon
        [50, ['melee', 'magic']], // King Black Dragon
    ]);
    const chooser = protectByStyle(dragonStyles);
    const dfsState = { player: { worldX: 2587, worldZ: 9447 }, equipment: [{ id: 1540, count: 1 }] };
    const noDfsState = { player: { worldX: 2587, worldZ: 9447 }, equipment: [] };
    // Blue dragon (size=4) SW corner (2583, 9444) has distance=4 but NE edge is adjacent to (2587, 9447)
    expect(chooser({ id: 55, name: 'Blue dragon', size: 4, distance: 4, x: 2583, z: 9444 }, dfsState)).toBe(PROTECT.melee);
    expect(chooser({ id: 55, name: 'Blue dragon', size: 4, distance: 7 }, dfsState)).toBe(PROTECT.melee);
    // Without the shield Protect from Magic caps the breath at 10 of 50 (dragon.rs2 dragon_fire). The dragon breathes only
    // from the next tile, so a far one needs no prayer.
    expect(chooser({ id: 55, name: 'Blue dragon', size: 4, distance: 1 }, noDfsState)).toBe(PROTECT.magic);
    expect(chooser({ id: 55, name: 'Blue dragon', size: 4, distance: 5 }, noDfsState)).toBe(PROTECT.magic);
    expect(chooser({ id: 55, name: 'Blue dragon', size: 4, distance: 7 }, noDfsState)).toBe(PROTECT.melee);
    // The breath of a metal dragon ignores Protect from Magic (metal_dragon.rs2).
    expect(protectByStyle(new Map<number, readonly AttackStyle[]>([[1590, ['melee', 'magic']]]))({ id: 1590, name: 'Bronze dragon', size: 4, distance: 1 }, noDfsState)).toBe(PROTECT.melee);
    // KBD keeps Protect from Magic outside melee range even with DFS, switches to Melee inside range
    expect(chooser({ id: 50, name: 'King black dragon', size: 5, distance: 7, x: 2575, z: 9447 }, dfsState)).toBe(PROTECT.magic);
    expect(chooser({ id: 50, name: 'King black dragon', size: 5, distance: 3, x: 2582, z: 9445 }, dfsState)).toBe(PROTECT.melee);

    // End-to-end startPrayerGuard integration with DFS worn against Blue dragon at distance=4
    const { w, s, advance } = world({ equipment: [{ id: 1540, count: 1, name: 'Anti-dragon shield' }] });
    startPrayerGuard(s, { protect: chooser });
    w.npcs = [{ ...cow(32768 + 7), id: 55, name: 'Blue dragon', size: 4, distance: 4, x: w.x - 4, z: w.z }];
    advance(8);
    expect(w.active.flatMap((on, i) => (on ? [i] : []))).toEqual([PROTECT.melee]);
});

test('protection of an attacker with no known max hit is on at each tick boundary, with Protect Item in the Wilderness', () => {
    // No own swing has landed, so the Strength prayer stays off.
    for (const scenario of [
        { name: '1 prayer', level: 45, offence: false, wild: false, expected: [PROTECT.melee] },
        { name: 'offence', level: 45, offence: true, wild: false, expected: [PROTECT.melee] },
        { name: 'Wilderness + offence', level: 45, offence: true, wild: true, expected: [8, PROTECT.melee] },
    ]) {
        const { w, s, client, advance } = world({ level: scenario.level });
        w.npcs = [cow(32768 + 7)];
        if (scenario.wild) {
            w.z = 3600;
            w.players = [rival(50, 5, 3600)];
        }
        const guard = startPrayerGuard(s, { offence: scenario.offence, ...(scenario.wild ? { players: { style: () => 'melee' } } : {}) });
        advance(2);
        client.executeBotAction({ type: 'interactNpc', npcIndex: 3, optionIndex: 2 });
        advance(2);
        for (let i = 0; i < 120; i++) {
            advance();
            expect(w.active[PROTECT.melee]).toBe(true);
            expect(on(w).length).toBeLessThanOrEqual(2);
            expect(w.interaction).toBe('interactNpc:3');
        }
        expect(on(w)).toEqual(scenario.expected);
        expect(w.drains).toBe(0);
        expect(w.most).toBeLessThanOrEqual(5);
        expect(guard.stats().spent).toBe(0);
        guard.stop();
    }
});

test('non-lockstep live default uses every=3 so 1 tick of network jitter never leaks a prayer point', () => {
    const savedLockstep = process.env.SIM_LOCKSTEP;
    delete process.env.SIM_LOCKSTEP;
    try {
        const { w, s, advance } = world({ prayers: [PROTECT.melee] });
        const guard = startPrayerGuard(s, { protect: false });
        // Default live cadence flicks after 3 ticks (leaving a 1-tick margin before the 5-tick prayer_drain timer).
        advance(2);
        expect(guard.stats().flicks).toBe(0);
        advance(1);
        expect(guard.stats().flicks).toBe(1);
        advance(100);
        expect(w.drains).toBe(0);
        expect(guard.stats().flicks).toBeGreaterThanOrEqual(33);
        guard.stop();
    } finally {
        if (savedLockstep !== undefined) process.env.SIM_LOCKSTEP = savedLockstep;
    }
});

test('a scope with a question keeps the protection on for the tick after a yes, and flicks in the others', () => {
    const run = (ask: () => boolean) => {
        const { w, s, client, advance } = world({ points: 20 });
        w.hp = 40; w.npcs = [{ ...cow(-1), index: 3 }];
        const guard = startPrayerGuard(s, { offence: true, npcThreats: new Map([[81, { maxHit: 5 }]]) as any });
        const yes = new Set<number>(), off: number[] = [];
        const cover = protectSessionPrayer(s.sdk, PROTECT.melee, () => { if (!ask()) return false; yes.add(s.tick()); return true; });
        advance(2);
        client.executeBotAction({ type: 'interactNpc', npcIndex: 3, optionIndex: 2 });
        w.npcs = [{ ...cow(32768 + 7), index: 3 }];
        w.duel = duel();
        advance(16);
        yes.clear(); Object.assign(w.duel, duel());
        s.onTick(() => { if (yes.has(s.tick() - 1) && !w.active[PROTECT.melee]) off.push(s.tick()); });
        advance(100);
        cover.release(); guard.stop();
        return { asked: yes.size, off: off.length, on: w.duel.protectedTicks };
    };
    expect(run(() => false).on).toBeLessThan(60);
    let n = 0;
    const every = run(() => ++n % 5 === 0);
    expect(every).toMatchObject({ asked: 20, off: 0 });
    expect(every.on).toBeLessThan(90);
});

test('a steady entry keeps protection on without flicks, repairs a drop and hands back to the fight', () => {
    const { w, s, advance } = world({ level: 47 });
    const guard = startPrayerGuard(s);
    const fight = protectSessionPrayer(s.sdk, PROTECT.melee);
    const entry = protectSessionPrayer(s.sdk, PROTECT.melee, 'steady');
    advance(5);
    expect(w.active[PROTECT.melee]).toBe(true);
    w.active[PROTECT.melee] = false;
    advance(4);
    expect(w.active[PROTECT.melee]).toBe(true);
    expect(guard.stats().flicks).toBe(0);
    // The scope of the fight only names the prayer for an attacker in reach.
    entry.release();
    advance(12);
    expect(w.active[PROTECT.melee]).toBe(false);
    w.npcs = [cow(32768 + 7)];
    advance(4);
    expect(w.active[PROTECT.melee]).toBe(true);
    w.npcs = [];
    fight.release();
    advance(25);
    expect(w.active[PROTECT.melee]).toBe(false);
    guard.stop();
});

test('a scope costs nothing until an attacker comes, does not set stats.manual, and releases cleanly', () => {
    const { w, s, advance } = world({ level: 45 });
    const guard = startPrayerGuard(s);
    const scope = protectSessionPrayer(s.sdk, PROTECT.melee);
    advance(40);
    expect(w.toggles).toBe(0);
    w.npcs = [cow(32768 + 7)];
    advance(4);
    expect(w.active[PROTECT.melee]).toBe(true);
    expect(guard.stats().manual).toBe(false);
    w.npcs = [];
    scope.release();
    advance(25);
    expect(w.active[PROTECT.melee]).toBe(false);
    expect(guard.stats().manual).toBe(false);
    guard.stop();
});

test('nested prayer holds return scoped protection to the guard without adopting manual prayers', () => {
    for (const initial of ['guard', 'holder', 'manual']) {
        const { w, s, client, advance } = world({ level: 45, prayers: initial === 'manual' ? [PROTECT.melee] : [] });
        const guard = startPrayerGuard(s);
        const scope = protectSessionPrayer(s.sdk, PROTECT.melee);
        w.npcs = [cow(32768 + 7)];
        if (initial !== 'holder') advance(4);
        const first = holdSessionPrayer(s.sdk);
        const second = holdSessionPrayer(s.sdk);
        const toggle = () => client.executeBotAction({ type: 'togglePrayer', prayerIndex: PROTECT.melee });
        if (initial !== 'holder') toggle();
        toggle();
        advance(3);
        expect(w.active[PROTECT.melee]).toBe(true);
        first.release();
        first.release();
        const count = w.toggles;
        advance(3);
        expect(w.toggles).toBe(count);
        second.release();
        advance(3);
        expect(w.active[PROTECT.melee]).toBe(true);
        w.npcs = [];
        scope.release();
        advance(25);
        expect(w.active[PROTECT.melee]).toBe(initial === 'manual');
        expect(guard.stats()).toMatchObject({ manual: false, yielded: false });
        guard.stop();
    }
});

test('prayer inputs sent under a hold leave automatic and forced protection on after the release', () => {
    const { w, s, client, advance } = world({ level: 45 });
    const guard = startPrayerGuard(s);
    advance(2);
    const held = holdSessionPrayer(s.sdk);
    client.executeBotAction({ type: 'togglePrayer', prayerIndex: 9 });
    advance(3);
    // The holder flicks its own prayer: the same button two times in one tick.
    client.executeBotAction({ type: 'togglePrayer', prayerIndex: 9 });
    client.executeBotAction({ type: 'togglePrayer', prayerIndex: 9 });
    client.executeBotAction({ type: 'togglePrayer', prayerIndex: 9 });
    advance(3);
    expect(w.active[9]).toBe(false);
    held.release();
    expect(guard.stats()).toMatchObject({ manual: false, yielded: false });
    const scope = protectSessionPrayer(s.sdk, PROTECT.melee);
    w.npcs = [cow(32768 + 7)];
    advance(8);
    expect(w.active[PROTECT.melee]).toBe(true);
    w.npcs = [];
    scope.release();
    advance(25);
    w.npcs = [cow(32768 + 7)];
    advance(5);
    expect(w.active[PROTECT.melee]).toBe(true);
    guard.stop();
});

test('attack prayers that a fight loop leaves on go off after its hold, also when the loop presses them once more', () => {
    for (const again of [false, true]) {
        const { w, s, client, advance } = world({ level: 47 });
        const guard = startPrayerGuard(s, { offence: true });
        const scope = protectSessionPrayer(s.sdk, PROTECT.melee);
        w.npcs = [cow(32768 + 7)];
        advance(4);
        const press = (...prayers: number[]) => { for (const prayerIndex of prayers) client.executeBotAction({ type: 'togglePrayer', prayerIndex }); };
        const held = holdSessionPrayer(s.sdk);
        press(10, 11);
        advance(3);
        expect(on(w)).toEqual([10, 11, PROTECT.melee]);
        // The kill opens a box, so the loop sends no button before its release.
        w.window = true;
        held.release();
        advance();
        w.window = false;
        advance();
        if (again) {
            // The guard turned both off in this tick, and the state still shows them on.
            const second = holdSessionPrayer(s.sdk);
            press(10, 11);
            second.release();
        }
        advance(12);
        expect(on(w)).toEqual([PROTECT.melee]);
        const drains = w.drains;
        client.executeBotAction({ type: 'interactLoc', x: 1, z: 1, locId: 2186, optionIndex: 1 });
        advance(12);
        expect(on(w)).toEqual([PROTECT.melee]);
        expect(w.drains - drains).toBeLessThanOrEqual(3);
        // The next fight gets an attack prayer from the guard again, for its own swings.
        w.duel = duel();
        w.npcs = [cow(32768 + 7)];
        advance();
        client.executeBotAction({ type: 'interactNpc', npcIndex: 3, optionIndex: 2 });
        advance(24);
        expect(w.duel.strong).toBeGreaterThan(0);
        scope.release();
        expect(guard.stats()).toMatchObject({ manual: false, yielded: false });
        guard.stop();
    }
});

test('a holder turns its protection prayer off before the release: the guard flicks one that is left on to the end', () => {
    for (const left of [true, false]) {
        const { w, s, client, advance } = world({ level: 45 });
        const guard = startPrayerGuard(s);
        advance(2);
        const held = holdSessionPrayer(s.sdk);
        const toggle = () => client.executeBotAction({ type: 'togglePrayer', prayerIndex: PROTECT.melee });
        toggle();
        advance(3);
        if (!left) toggle();
        held.release();
        advance(40);
        expect(w.active[PROTECT.melee]).toBe(left);
        const count = w.toggles;
        advance(40);
        expect(w.toggles > count).toBe(left);
        expect(guard.stats()).toMatchObject({ manual: false, yielded: false });
        guard.stop();
    }
});

test('monkey greegree suppresses Ape Atoll monkey hunter threat in prayer-guard', () => {
    const archerHunters = new Map<number, Hunter>([[1457, { range: 15, wander: 2, level: 86, tooStrong: false }]]);
    const { w, s, advance } = world({ equipment: [{ id: 4024, count: 1, name: 'Monkey greegree' }] });
    startPrayerGuard(s, { hunters: archerHunters });
    w.npcs = [idle(1457, 6)];
    advance(10);
    expect(w.toggles).toBe(0);
    expect(on(w)).toEqual([]);
});

test('Draynor jail guard (447) is aggressive_melee and activates Protect from Melee above combat 52 with zero drain', () => {
    const hunters = npcHunters();
    const jailGuard = hunters.get(447);
    expect(jailGuard).toBeDefined();
    expect(jailGuard?.tooStrong).toBe(false);
    const { w, s, advance } = world({ level: 43, points: 43 });
    w.combat = 85;
    const guard = startPrayerGuard(s, { hunters, every: 3 });
    w.npcs = [idle(447, 2)];
    advance(30);
    expect(w.active[PROTECT.melee]).toBe(true);
    expect(guard.stats().flicks).toBeGreaterThan(5);
    guard.stop();
});

test('protectSessionPrayer activates immediately over stale non-pickup pending action and log omits low-level hits from protectableTaken', () => {
    const lines: string[] = [];
    const { w, s, client, advance } = world({ level: 1, points: 1 });
    const guard = startPrayerGuard(s, { log: line => lines.push(line) });
    w.events = [{ tick: 1, type: 'damage_taken', targetType: 'player', damage: 3 }];
    w.npcs = [{ id: 105, index: 1, name: 'Bear', distance: 1, targetIndex: 32768 + 7 }];
    advance(2);
    guard.stop();
    const lowLog = JSON.parse(lines.pop()!.replace(/^PRAYER_GUARD /, ''));
    expect(lowLog.taken).toBe(3);
    expect(lowLog.protectableTaken).toBe(0);

    const lines2: string[] = [];
    const w2 = world({ level: 47, points: 47 });
    const g2 = startPrayerGuard(w2.s, { log: line => lines2.push(line) });
    w2.client.executeBotAction({ type: 'interactNpc', npcIndex: 5, optionIndex: 1 });
    const scope = protectSessionPrayer(w2.s.sdk, PROTECT.melee);
    w2.w.npcs = [cow(32768 + 7)];
    w2.advance(2);
    expect(w2.w.active[PROTECT.melee]).toBe(true);
    w2.advance(10);
    expect(w2.w.drains).toBe(0);
    scope.release();
    g2.stop();
});

test('protection activates immediately over pending non-pickup interaction when idle threat engages', () => {
    const hunters = new Map<number, Hunter>([[78, { range: 2, wander: 3, level: 27, tooStrong: false }]]);
    const { w, s, client, advance } = world({ level: 45, points: 45 });
    const guard = startPrayerGuard(s, { hunters, every: 4 });
    client.executeBotAction({ type: 'interactLoc', x: 3201, z: 3200, locId: 100, optionIndex: 1 });
    advance(1);
    expect(on(w)).toEqual([]);
    w.anim = -1;
    w.npcs = [idle(78, 1)];
    advance(2);
    expect(w.active[PROTECT.melee]).toBe(true);
    advance(10);
    expect(w.drains).toBe(0);
    guard.stop();
});

test('stale level-up entry in recentDialogs does not let prayer-guard flick during a newer dialog', () => {
    const { w, s, advance } = world({ level: 45, points: 45, prayers: [PROTECT.melee] });
    w.npcs = [cow(32768 + 7)];
    const guard = startPrayerGuard(s, { every: 4 });
    advance(2);
    // Stale level-up from tick 2; dialog closes before tick 5.
    w.said = [{ tick: 2, text: ['Congratulations, you just advanced a Hitpoints level.'] }];
    advance(3);
    // Cutscene/quest dialog opens on tick 5 with no new recentDialogs entry yet.
    const togglesBefore = w.toggles;
    w.dialog = { isOpen: true };
    advance(6);
    expect(w.toggles).toBe(togglesBefore);
    expect(guard.stats().holdsBy.window).toBeGreaterThan(0);
    guard.stop();

    // Fresh level-up at the tick the dialog opened still allows flicking.
    const w2 = world({ level: 45, points: 45, prayers: [PROTECT.melee] });
    w2.w.npcs = [cow(32768 + 7)];
    const g2 = startPrayerGuard(w2.s, { every: 4 });
    w2.advance(2);
    w2.w.dialog = { isOpen: true };
    w2.w.said = [{ tick: 2, text: ['Congratulations, you just advanced a Hitpoints level.'] }];
    const t2 = w2.w.toggles;
    w2.advance(6);
    expect(w2.w.toggles).toBeGreaterThan(t2);
    expect(w2.w.drains).toBe(0);
    g2.stop();

    // Live getDialogText recognizes repeated level-ups even when recentDialogs stays stale at an older tick.
    const w3 = world({ level: 45, points: 45, prayers: [PROTECT.melee] });
    w3.w.npcs = [cow(32768 + 7)];
    (w3.client as any).getDialogText = () => ['Congratulations, you just advanced a Ranged level.'];
    const g3 = startPrayerGuard(w3.s, { every: 4 });
    w3.advance(2);
    w3.w.said = [{ tick: 1, text: ['Congratulations, you just advanced a Ranged level.'] }];
    w3.w.dialog = { isOpen: true };
    const t3 = w3.w.toggles;
    w3.advance(6);
    expect(w3.w.toggles).toBeGreaterThan(t3);
    expect(g3.stats().holdsBy.window ?? 0).toBe(0);
    expect(w3.w.drains).toBe(0);
    g3.stop();
});

test('walking to an altar with no prayer active sends only the original interaction', () => {
    const { w, s, client, advance } = world({ level: 45, points: 45, prayers: [] });
    const inputs: string[] = [];
    const execute = client.executeBotAction;
    client.executeBotAction = (a: any) => { inputs.push(a.type); return execute(a); };
    const guard = startPrayerGuard(s);
    try {
        advance(2);
        client.executeBotAction({ type: 'interactLoc', x: 3210, z: 3200, locId: 200, optionIndex: 1 });
        for (let i = 0; i < 9; i++) {
            w.x++;
            advance(1);
        }
        expect(inputs).toEqual(['interactLoc']);
        expect(guard.stats()).toMatchObject({ flicks: 0, resends: 0 });
        expect(w.interaction).toBe('interactLoc:200');
    } finally {
        guard.stop();
    }
});

test('prayer flicks never resend the staircase from the floor just left', () => {
    for (const change of [false, true]) {
        const { w, s, client, advance } = world({ prayers: [PROTECT.melee] });
        w.npcs = [cow(32768 + 7)];
        const guard = startPrayerGuard(s, { every: 2 });
        w.plane = 2;
        advance(2);
        client.executeBotAction({ type: 'interactLoc', x: 3203, z: 3200, locId: 3789, optionIndex: 1 });
        if (change) w.plane = 1;
        w.x -= 2;
        advance(3);
        expect(guard.stats().resends > 0).toBe(!change);
        expect(w.active[PROTECT.melee]).toBe(true);
        guard.stop();
    }
});

// Route chain 50382762132 seeds 8 and 9: Protect from Missiles went on 2 tiles from the Ape Atoll west tower ladder,
// the climb was lost, and the bot stood 13 ticks at the ladder.
test('a loc click lost 2 tiles from the loc is sent again when the player stands still beside it, never after it ran', () => {
    for (const ran of ['none', 'anim', 'message', 'loc', 'script'] as const) {
        const { w, s, client, advance } = world({ level: 45, points: 45 });
        const locSends: number[] = [];
        const direct = s.direct;
        s.direct = async (a: any) => { if (a.type === 'interactLoc') locSends.push(s.tick()); return direct(a); };
        const guard = startPrayerGuard(s);
        w.locs = [{ id: 4775, x: 3203, z: 3200, optionsWithIndex: [{ text: 'Climb-up', opIndex: 1 }] }];
        advance(2);
        w.x = 3201;
        client.executeBotAction({ type: 'interactLoc', x: 3203, z: 3200, locId: 4775, optionIndex: 1, reason: 'SDK' });
        w.npcs = [cow(32768 + 7)];
        advance(1);
        // The protect toggle went with the tick: 2 tiles away, the guard does not send the click at once.
        w.x = 3202;
        advance(1);
        expect(w.active[PROTECT.melee]).toBe(true);
        expect(w.cleared).toBe(1);
        expect(locSends).toEqual([]);
        if (ran === 'anim') w.anim = 828;
        if (ran === 'message') w.messages.push({ tick: s.tick(), text: 'You climb up the ladder.' });
        if (ran === 'loc') w.locs[0].id = 4776;
        if (ran === 'script') client.executeBotAction({ type: 'walkTo', x: 3202, z: 3205, reason: 'SDK' });
        advance(5);
        expect(locSends.length).toBe(ran === 'none' ? 1 : 0);
        expect(guard.stats().resends).toBe(ran === 'none' ? 1 : 0);
        guard.stop();
    }
});

test('distant non-pickup interactLoc flicks and resends while walking idle; animated adjacent loc does not resend', () => {
    const { w, s, client, advance } = world({ level: 45, points: 45, prayers: [PROTECT.melee] });
    w.npcs = [cow(32768 + 7)];
    const guard = startPrayerGuard(s, { every: 4 });
    advance(2);
    const flicksBefore = guard.stats().flicks;
    client.executeBotAction({ type: 'interactLoc', x: 3210, z: 3200, locId: 200, optionIndex: 1 });
    for (let i = 0; i < 8; i++) {
        w.x++;
        advance(1);
    }
    expect(guard.stats().flicks).toBeGreaterThan(flicksBefore + 1);
    expect(guard.stats().resends).toBeGreaterThan(0);
    expect(w.cleared).toBeGreaterThan(0);
    expect(w.drains).toBe(0);
    expect(w.interaction).toBe('interactLoc:200');
    guard.stop();

    const w2 = world({ level: 45, points: 45, prayers: [PROTECT.melee] });
    w2.w.npcs = [cow(32768 + 7)];
    const g2 = startPrayerGuard(w2.s, { every: 4 });
    w2.advance(2);
    w2.client.executeBotAction({ type: 'interactLoc', x: 3201, z: 3200, locId: 201, optionIndex: 1 });
    w2.w.anim = 827;
    w2.advance(1);
    const tAfterClick = w2.w.toggles;
    w2.advance(5);
    expect(w2.w.toggles).toBe(tAfterClick);
    expect(g2.stats().resends).toBe(0);
    g2.stop();
});

test('asFlick caps inputs at 5 and keeps protection active when distant interactNpc takes 2 MOVE+OP slots', () => {
    const { w, s, client, advance } = world({ level: 45, points: 45, prayers: [10, PROTECT.melee] });
    const farNpc = { index: 3, id: 81, hp: 8, targetIndex: 32768 + 7, tileX: 3205, tileZ: 3200, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
    w.npcs = [farNpc];
    const guard = startPrayerGuard(s, { offence: true, every: 4 });
    advance(2);
    client.executeBotAction({ type: 'interactNpc', npcIndex: 3, optionIndex: 2 });
    advance(1);
    expect(w.active[PROTECT.melee]).toBe(true);
    expect(w.most).toBeLessThanOrEqual(5);
    advance(6);
    expect(w.drains).toBe(0);
    expect(guard.stats().flicks).toBeGreaterThan(0);
    guard.stop();
});

test('shadow spider prayer drain and pickpocket fail damage are excluded from spent and protectableTaken', () => {
    const lines: string[] = [];
    const { w, s, advance } = world({ level: 45, points: 46 });
    const guard = startPrayerGuard(s, { log: line => lines.push(line) });
    advance(1);
    w.messages.push({ tick: 1, text: 'The spider drains your prayer.' });
    w.points = 23;
    advance(1);
    w.messages.push({ tick: 2, text: "You fail to pick the Knight's pocket." });
    w.events = [{ tick: 5, type: 'damage_taken', targetType: 'player', damage: 3 }];
    w.npcs = [{ id: 23, index: 4, name: 'Knight of Ardougne', distance: 1, targetIndex: 32768 + 7 }];
    advance(4);
    expect(w.active[PROTECT.melee]).toBe(false);
    guard.stop();
    const parsed = JSON.parse(lines.pop()!.replace(/^PRAYER_GUARD /, ''));
    expect(parsed.spent).toBe(0);
    expect(parsed.taken).toBe(3);
    expect(parsed.protectableTaken).toBe(0);
});

test('adjacent Pickpocket clears pending immediately so Guard dog attack flicks at zero drain', () => {
    const { w, s, client, advance } = world({ level: 45, points: 45 });
    const knight = { index: 4, id: 23, name: 'Knight of Ardougne', tileX: 3201, tileZ: 3200, distance: 1, targetIndex: -1, optionsWithIndex: [{ text: 'Pickpocket', opIndex: 3 }] };
    const dog = { index: 5, id: 99, name: 'Guard dog', tileX: 3200, tileZ: 3201, distance: 1, targetIndex: 32768 + 7, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
    w.npcs = [knight, dog];
    const guard = startPrayerGuard(s, { every: 3 });
    advance(2);
    expect(w.active[PROTECT.melee]).toBe(true);
    for (let i = 0; i < 20; i++) {
        w.x = 3200 + (i % 2);
        knight.tileX = w.x + 1;
        client.executeBotAction({ type: 'interactNpc', npcIndex: 4, optionIndex: 3 });
        advance(2);
    }
    expect(w.active[PROTECT.melee]).toBe(true);
    expect(w.drains).toBe(0);
    expect(guard.stats().holdsBy.interactNpc ?? 0).toBe(0);
    guard.stop();
});

test('buttons that the server drops in the delay of a wall leave no wrong side: the next door click has the prayer on', () => {
    for (const lost of [1, 2, 3, 4, 5]) {
        const { w, s, client, advance } = world({ level: 45, points: 28 });
        const origExec = client.executeBotAction;
        let drop = lost;
        client.executeBotAction = (a: any) => {
            if (a?.type === 'togglePrayer' && drop > 0) { drop--; return { success: true }; }
            return origExec.call(client, a);
        };
        startPrayerGuard(s, { npcThreats: new Map([[81, { maxHit: 8 }]]) as any });
        w.hp = 23;
        w.npcs = [cow(32768 + 7)];
        for (let i = 0; i < 20 && drop > 0; i++) advance();
        advance();
        w.events = [{ tick: s.tick() + 1, type: 'damage_taken', targetType: 'player', damage: 4 }];
        advance();
        w.npcs = [{ ...cow(32768 + 7), tileX: 3203, tileZ: 3200, distance: 3 }];
        advance(1);
        client.executeBotAction({ type: 'interactLoc', x: 3200, z: 3201, locId: 1530, optionIndex: 1, reason: 'SDK' });
        advance(2);
        expect([lost, on(w)]).toEqual([lost, [PROTECT.melee]]);
    }
});

test('dropped off-toggle during beforeInput or calm transition stays owned and turns off after state lag', () => {
    const { w, s, client, advance } = world({ level: 45, points: 45 });
    const origExec = client.executeBotAction;
    let dropNextToggle = false;
    client.executeBotAction = (a: any) => {
        if (dropNextToggle && a?.type === 'togglePrayer') { dropNextToggle = false; return { success: false }; }
        return origExec.call(client, a);
    };
    w.npcs = [cow(32768 + 7)];
    const guard = startPrayerGuard(s, { every: 3, calmTicks: 20 });
    advance(2);
    expect(w.active[PROTECT.melee]).toBe(true);

    // Threat ends and onTick updates threatNow=false; off-before-input fires on interactLoc,
    // but the server drops that off-toggle. It must remain owned and turn off once state lag expires.
    w.npcs = [];
    advance(1);
    expect(w.active[PROTECT.melee]).toBe(true);
    dropNextToggle = true;
    client.executeBotAction({ type: 'interactLoc', locId: 1533, x: 3201, z: 3200, optionIndex: 1 });
    expect(w.active[PROTECT.melee]).toBe(true);
    advance(6);
    expect(w.active[PROTECT.melee]).toBe(false);
    const drainedBefore = w.drains;
    advance(30);
    expect(w.active[PROTECT.melee]).toBe(false);
    expect(w.drains).toBe(drainedBefore);
    guard.stop();
});

test('unreachable melee hunter does not activate protection while reachable hunter does', () => {
    const hunters = new Map([[917, { range: 5, wander: 5, level: 26, tooStrong: false }]]);
    const { w, s, advance } = world({ level: 45, points: 45 });
    const guard = startPrayerGuard(s, { hunters });
    w.npcs = [{ id: 917, index: 4, name: 'Jail guard', distance: 2, targetIndex: -1, reachable: false, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] }];
    advance(6);
    expect(w.active[PROTECT.melee]).toBe(false);
    expect(w.drains).toBe(0);
    w.npcs = [{ id: 917, index: 4, name: 'Jail guard', distance: 2, targetIndex: -1, reachable: true, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] }];
    advance(3);
    expect(w.active[PROTECT.melee]).toBe(true);
    guard.stop();
});

test('beforeInput flicks during STATE_LAG before non-walkTo action and LOCAL_NEUTRAL does not consume input slots', () => {
    const { w, s, client, advance } = world({ level: 45, points: 45 });
    w.npcs = [cow(32768 + 7)];
    const guard = startPrayerGuard(s, { every: 4 });
    advance(4);
    expect(w.active[PROTECT.melee]).toBe(true);
    const flicksBefore = guard.stats().flicks;
    // Next tick is 1 tick after last flick (inside STATE_LAG), with activePrayers[14]=true.
    client.executeBotAction({ type: 'scanNearbyLocs' });
    client.executeBotAction({ type: 'interactLoc', locId: 1533, x: 3201, z: 3200, optionIndex: 1 });
    expect(guard.stats().flicks).toBe(flicksBefore + 1);
    expect(guard.stats().early).toBeGreaterThanOrEqual(1);
    expect(w.drains).toBe(0);
    guard.stop();
});

test('a protection prayer that the server dropped comes back', () => {
    const { w, s, client, advance } = world({ level: 45, points: 45 });
    w.npcs = [cow(32768 + 7)];
    const guard = startPrayerGuard(s, { offence: true });
    advance(1);
    client.executeBotAction({ type: 'interactNpc', npcIndex: 3, optionIndex: 2 });
    advance(2);
    expect(on(w)).toEqual([PROTECT.melee]);
    // Simulate a dropped toggle.
    w.active[PROTECT.melee] = false;
    advance(3);
    expect(on(w)).toEqual([PROTECT.melee]);
    guard.stop();
});

test("I can't reach that clears stale pending interaction and pickpocket stun ignores npc playerface", () => {
    const { w, s, client, advance } = world({ level: 45, points: 45 });
    const guard = startPrayerGuard(s);
    const knight = { index: 4, id: 23, name: 'Knight of Ardougne', tileX: 3201, tileZ: 3200, distance: 1, targetIndex: -1, optionsWithIndex: [{ text: 'Pickpocket', opIndex: 3 }, { text: 'Attack', opIndex: 2 }] };
    w.npcs = [knight];
    advance(1);
    client.executeBotAction({ type: 'interactNpc', npcIndex: 4, optionIndex: 3 });
    advance(1);
    w.messages.push({ tick: s.tick(), text: "I can't reach that!" });
    w.messages.push({ tick: s.tick(), text: "You fail to pick the Knight's pocket." });
    w.interaction = null;
    knight.targetIndex = 32768 + 7;
    advance(2);
    expect(w.active[PROTECT.melee]).toBe(false);
    // An aggressive dog attacking separately still activates protection cleanly without pending hold.
    w.npcs.push({ index: 5, id: 99, name: 'Guard dog', distance: 1, targetIndex: 32768 + 7, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] });
    advance(3);
    expect(w.active[PROTECT.melee]).toBe(true);
    expect(w.drains).toBe(0);
    guard.stop();
});

test('unreachable melee attacker and Talk-to after stale hit drop protection cleanly', () => {
    const { w, s, client, advance } = world({ level: 45, points: 45 });
    const guard = startPrayerGuard(s);
    // Unreachable melee attacker (behind a shut jail door) does not keep melee protection active.
    w.npcs = [{ id: 917, index: 4, name: 'Jail guard', distance: 2, targetIndex: 32768 + 7, reachable: false, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] }];
    advance(4);
    expect(w.active[PROTECT.melee]).toBe(false);
    // After stepping through a locked door right after taking a hit, Talk-to drops protection despite stale hit.
    w.events = [{ tick: s.tick(), type: 'damage_taken', targetType: 'player', damage: 0 }];
    w.npcs = [{ id: 1503, index: 6, name: 'Golrie', distance: 1, targetIndex: -1, reachable: true, optionsWithIndex: [{ text: 'Talk-to', opIndex: 1 }] }];
    advance(2);
    expect(w.active[PROTECT.melee]).toBe(true);
    client.executeBotAction({ type: 'interactNpc', npcIndex: 6, optionIndex: 1 });
    advance(2);
    expect(w.active[PROTECT.melee]).toBe(false);
    // useItemOnLoc / useItemOnNpc also drops protection when only a stale hit remains and no active attacker/hunter is reachable.
    w.events = [{ tick: s.tick(), type: 'damage_taken', targetType: 'player', damage: 0 }];
    advance(2);
    expect(w.active[PROTECT.melee]).toBe(true);
    client.executeBotAction({ type: 'useItemOnLoc', itemSlot: 0, locId: 2000, x: 3201, z: 3200 });
    advance(2);
    expect(w.active[PROTECT.melee]).toBe(false);
    expect(w.drains).toBe(0);
    guard.stop();
});

test('beforeInput does not early-flick during STATE_LAG before repeated attack inputs', () => {
    const { w, s, client, advance } = world({ level: 45, points: 45 });
    w.npcs = [cow(32768 + 7)];
    const guard = startPrayerGuard(s, { offence: true, every: 3 });
    advance(4);
    expect(w.active[PROTECT.melee]).toBe(true);
    // Next tick after an attack flick leaves expect non-null during STATE_LAG: repeated attack clicks must not flick every tick.
    client.executeBotAction({ type: 'interactNpc', npcIndex: 3, optionIndex: 2 });
    advance(2);
    const early0 = guard.stats().early;
    advance(1);
    const toggles0 = w.toggles;
    client.executeBotAction({ type: 'interactNpc', npcIndex: 3, optionIndex: 2 });
    expect(guard.stats().early).toBe(early0);
    expect(w.toggles).toBe(toggles0);
    expect(w.drains).toBe(0);
    guard.stop();
});

test('a melee attacker replacing a ranged threat just after a flick gets the next available input', () => {
    const { w, s, advance } = world();
    const guard = startPrayerGuard(s, { protect: protectByStyle(new Map([[1458, ['ranged']]])) });
    w.npcs = [{ ...cow(32768 + 7), id: 1458, distance: 6 }];
    advance(4);
    expect(on(w)).toEqual([PROTECT.missiles]);
    expect(guard.stats().flicks).toBe(1);
    w.npcs = [{ ...cow(32768 + 7), name: 'Spider', distance: 1 }];
    advance(2);
    expect(on(w)).toEqual([PROTECT.melee]);
    expect(w.most).toBeLessThanOrEqual(5);
    expect(w.drains).toBe(0);
    guard.stop();
});

test('guard records a protectable hit once with its event tick, observed tile and candidate attacker', () => {
    const lines: string[] = [];
    const { w, s, advance } = world();
    const guard = startPrayerGuard(s, { log: line => lines.push(line) });
    w.npcs = [{ ...cow(32768 + 7), name: 'Cow', distance: 1 }];
    w.events = [{ tick: 1, type: 'damage_taken', targetType: 'player', targetIndex: -1, damage: 1, sourceIndex: -1 }];
    advance(3);
    guard.stop();
    const hits = lines.filter(line => line.startsWith('PRAYER_DAMAGE '));
    expect(hits).toHaveLength(1);
    expect(JSON.parse(hits[0]!.slice('PRAYER_DAMAGE '.length))).toMatchObject({
        tick: 1, observedAt: 1, tile: [3200, 3200, 0], damage: 1, target: -1, facing: -1,
        candidate: { id: 81, index: 3, name: 'Cow' }, worn: -1, believed: -1, needed: 14, reason: 'protectable',
    });
    expect(JSON.parse(lines.at(-1)!.slice('PRAYER_GUARD '.length)).protectableTaken).toBe(1);
});

test('a hit that the guard let through on purpose is spared, and each other hit of the same attacker is protectable', () => {
    // Cow 81 hits 5 of the 99 Hitpoints at most: under a tenth. With a max hit of 10 the guard prays, so a hit is a miss.
    const reasonOf = (maxHit: number, attacksFrom: number, points = 50, damage = 3) => {
        const lines: string[] = [], { w, s, advance } = world({ points });
        w.hp = 99;
        const guard = startPrayerGuard(s, { log: line => lines.push(line), npcThreats: new Map([[81, { maxHit }]]) as any });
        for (let i = 1; i <= 6; i++) {
            w.npcs = [{ ...cow(i < attacksFrom ? -1 : 32768 + 7), name: 'Cow', distance: 1 }];
            if (i === 6) w.events = [{ tick: s.tick() + 1, type: 'damage_taken', targetType: 'player', targetIndex: -1, damage, sourceIndex: -1 }];
            advance(1);
        }
        advance(2);
        guard.stop();
        const hit = JSON.parse(lines.find(line => line.startsWith('PRAYER_DAMAGE '))!.slice('PRAYER_DAMAGE '.length));
        const total = JSON.parse(lines.at(-1)!.slice('PRAYER_GUARD '.length));
        if (hit.reason === 'spared') expect(hit.before).toMatchObject({ at: hit.tick - 1, hp: 99, worn: -1, needed: null, manual: false, saw: { index: 3, incoming: maxHit } });
        return [hit.reason, total.protectableTaken, total.sparedTaken];
    };
    expect(reasonOf(5, 1)).toEqual(['spared', 0, 3]);
    expect(reasonOf(5, 6)).toEqual(['protectable', 3, 0]);
    expect(reasonOf(10, 6)).toEqual(['protectable', 3, 0]);
    expect(reasonOf(12, 1, 12)).toEqual(['few-points', 3, 0]);
    // The hit was higher than the guard expected.
    expect(reasonOf(5, 1, 50, 6)).toEqual(['protectable', 6, 0]);
});

test('the first hit of a hunter that had not chosen the player is a first-hit, and still counts as protectable damage', () => {
    // Hunter 82 hits 12 of the 99 Hitpoints at most: worth points when it attacks, and with half of the points left not while it only hunts.
    const lines: string[] = [], { w, s, advance } = world({ level: 99, points: 49 });
    w.hp = 99;
    w.combat = 30;
    const guard = startPrayerGuard(s, { log: line => lines.push(line), hunters, npcThreats: new Map([[82, { maxHit: 12 }]]) as any });
    w.npcs = [{ ...idle(82, 1), name: 'Lesser demon' }];
    advance(6);
    expect(on(w)).toEqual([]);
    w.npcs = [{ ...idle(82, 1), name: 'Lesser demon', targetIndex: 32768 + 7 }];
    w.events = [{ tick: s.tick() + 1, type: 'damage_taken', targetType: 'player', targetIndex: -1, damage: 12, sourceIndex: -1 }];
    advance(3);
    guard.stop();
    const hits = lines.filter(line => line.startsWith('PRAYER_DAMAGE ')).map(line => JSON.parse(line.slice('PRAYER_DAMAGE '.length)).reason);
    expect([hits, JSON.parse(lines.at(-1)!.slice('PRAYER_GUARD '.length)).protectableTaken]).toEqual([['first-hit'], 12]);
});

test('the record of a hit that came while a script held the guard has the Hitpoints of its tick', () => {
    const lines: string[] = [], { w, s, advance } = world();
    w.hp = 99;
    const guard = startPrayerGuard(s, { log: line => lines.push(line), npcThreats: new Map([[81, { maxHit: 5 }]]) as any });
    w.npcs = [{ ...cow(32768 + 7), name: 'Cow', distance: 1 }];
    advance(4);
    const hold = holdSessionPrayer(s.sdk);
    const tick = s.tick() + 1;
    w.hp = 31;
    w.events = [{ tick, type: 'damage_taken', targetType: 'player', targetIndex: -1, damage: 4, sourceIndex: -1 }];
    advance(3);
    w.hp = 50;
    advance(3);
    hold.release();
    advance(2);
    guard.stop();
    const hit = JSON.parse(lines.find(line => line.startsWith('PRAYER_DAMAGE '))!.slice('PRAYER_DAMAGE '.length));
    expect([hit.tick, hit.observedAt > tick + 3, hit.hpAfter]).toEqual([tick, true, 31]);
});

test('the damage line of a deadly hit shows the tick of the hit, not the respawn', () => {
    const lines: string[] = [];
    const { w, s, advance } = world({ points: 47, prayers: [PROTECT.melee] });
    const trace = { SIM_LOCKSTEP: process.env.SIM_LOCKSTEP, BENCH_PACKET_COUNTS: process.env.BENCH_PACKET_COUNTS };
    Object.assign(process.env, { SIM_LOCKSTEP: '1', BENCH_PACKET_COUNTS: '1' });
    const guard = startPrayerGuard(s, { log: line => lines.push(line) });
    for (const [key, value] of Object.entries(trace)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
    w.npcs = [{ ...cow(32768 + 7), id: 1681, name: 'Moss giant', distance: 1 }];
    advance(4);
    expect(on(w)).toEqual([PROTECT.melee]);
    const tick = s.tick() + 1, points = w.points;
    w.events = [{ tick, type: 'damage_taken', targetType: 'player', targetIndex: -1, damage: 10, sourceIndex: -1 }];
    w.dead = true;
    advance(3);
    w.dead = false; w.active.fill(false); w.npcs = []; w.x = 3219; w.z = 3218;
    advance(2);
    guard.stop();
    const hits = lines.filter(line => line.startsWith('PRAYER_DAMAGE '));
    expect(hits).toHaveLength(1);
    expect(JSON.parse(hits[0]!.slice('PRAYER_DAMAGE '.length))).toMatchObject({
        tick, tile: [3200, 3200, 0], damage: 10, candidate: { id: 1681, name: 'Moss giant' },
        worn: PROTECT.melee, believed: PROTECT.melee, needed: PROTECT.melee, reason: 'worn', points,
    });
});

test('the two arrows of a tripwire are damage of a script, and each other hit beside a Dire Wolf stays prayable', () => {
    // The step over the wire at 2287,3188 with a Dire Wolf 3 tiles away: the arrows land 4 ticks after the text.
    const taken = (events: [tick: number, damage: number][], text = 'You snag the trip wire as you step over it.') => {
        const lines: string[] = [], { w, s, advance } = world({ level: 98, points: 69 });
        w.hp = 99;
        const guard = startPrayerGuard(s, { log: line => lines.push(line) });
        w.npcs = [{ ...cow(32768 + 7), id: 1198, index: 7403, name: 'Dire Wolf', distance: 3 }];
        advance(1);
        w.messages.push({ tick: 2, text });
        w.events = events.map(([tick, damage]) => ({ tick, type: 'damage_taken', targetType: 'player', targetIndex: -1, damage, sourceIndex: -1 }));
        // The guard sees an event in its own tick.
        const all = w.events;
        for (let t = 2; t <= 9; t++) { w.events = all.filter((e: any) => e.tick <= t); advance(1); }
        guard.stop();
        const stats = JSON.parse(lines.at(-1)!.slice('PRAYER_GUARD '.length));
        return [stats.protectableTaken, stats.takenFrom['trap/none'] ?? stats.takenFrom[`trap/${PROTECT.melee}`] ?? 0];
    };
    expect(taken([[6, 5], [6, 5]])).toEqual([0, 10]);
    // No text, another tick, another size and a third hit: the wolf did it.
    expect(taken([[6, 5], [6, 5]], 'You successfully step over the tripwire.')).toEqual([10, 0]);
    expect(taken([[7, 5]])).toEqual([5, 0]);
    expect(taken([[6, 4]])).toEqual([4, 0]);
    expect(taken([[6, 5], [6, 5], [6, 5]])).toEqual([5, 10]);
});

test.each(['You slip and fall to the pit below.', 'You slip and fall onto the spikes below.', '...You lose your footing and fall into the lava.'])(
    'a fall on the Wilderness course is no attack of a player: %s', text => {
        const lines: string[] = [];
        const { w, s, advance } = world({ points: 50 });
        const guard = startPrayerGuard(s, { log: line => lines.push(line) });
        w.x = 3002; w.z = 3945;
        advance(3);
        w.messages.push({ tick: 4, text });
        w.events = [{ tick: 4, type: 'damage_taken', targetType: 'player', damage: 15 }];
        advance(3);
        expect(w.toggles).toBe(0);
        // The same damage with no such text is a player killer: it counts, and the guard answers it.
        w.events = [...w.events, { tick: 7, type: 'damage_taken', targetType: 'player', damage: 9 }];
        advance(3);
        expect(w.toggles).toBeGreaterThan(0);
        guard.stop();
        expect(lines.filter(line => line.startsWith('PRAYER_DAMAGE '))).toHaveLength(1);
        expect(JSON.parse(lines.at(-1)!.slice('PRAYER_GUARD '.length))).toMatchObject({ taken: 24, protectableTaken: 9, takenFrom: { 'fall/none': 15, 'player/none': 9 } });
    });

test('a hit of an NPC in the tick that it spawns beside the player is not protectable, and the same hit one tick later is', () => {
    const run = (seenTicks: number, step: number) => {
        const lines: string[] = [];
        const { w, s, advance } = world();
        const guard = startPrayerGuard(s, { log: line => lines.push(line) });
        advance(3);
        if (seenTicks) { w.npcs = [{ ...cow(-1), name: 'Vampire', distance: 1 }]; advance(seenTicks); }
        w.x += step;
        w.npcs = [{ ...cow(32768 + 7), name: 'Vampire', distance: 1 }];
        w.events = [{ tick: 4 + seenTicks, type: 'damage_taken', targetType: 'player', damage: 2 }];
        advance(1);
        guard.stop();
        return JSON.parse(lines.at(-1)!.slice('PRAYER_GUARD '.length)).protectableTaken;
    };
    expect(run(0, 2)).toBe(0);
    expect(run(1, 2)).toBe(2);
    // After a teleport or a staircase the script chooses the prayer before it arrives.
    expect(run(0, 40)).toBe(2);
});

test('packet-counted practice keeps same-tick unknown hits separate without inventing an attacker', () => {
    const lines: string[] = [];
    const { w, s, advance } = world();
    const prior = [process.env.SIM_LOCKSTEP, process.env.BENCH_PACKET_COUNTS];
    try {
        process.env.SIM_LOCKSTEP = process.env.BENCH_PACKET_COUNTS = '1';
        const guard = startPrayerGuard(s, { log: line => lines.push(line) });
        w.events = [2, 3].map(damage => ({ tick: 1, type: 'damage_taken', targetType: 'player', damage }));
        advance(3);
        guard.stop();
        const hits = lines.filter(line => line.startsWith('PRAYER_DAMAGE ')).map(line => JSON.parse(line.slice('PRAYER_DAMAGE '.length)));
        expect(hits.map(hit => [hit.damage, hit.candidate, hit.reason])).toEqual([[2, null, 'unknown-source'], [3, null, 'unknown-source']]);
        expect(JSON.parse(lines.at(-1)!.slice('PRAYER_GUARD '.length))).toMatchObject({ taken: 5, protectableTaken: 0 });
    } finally {
        for (const [i, key] of ['SIM_LOCKSTEP', 'BENCH_PACKET_COUNTS'].entries()) {
            if (prior[i] === undefined) delete process.env[key];
            else process.env[key] = prior[i];
        }
    }
});

test('Ape Atoll switches before a jungle scorpion hunts on contact, then returns to the archer', () => {
    const { w, s, advance } = world({ points: 32 });
    startPrayerGuard(s, { hunters: npcHunters(), protect: protectByStyle(npcAttackStyles()) });
    w.x = 2745; w.z = 2761;
    const archer = { ...npc(1457, 15), tileX: 2731, tileZ: 2753 };
    const scorpion = { ...idle(1477, 2), index: 7777, tileX: 2747, tileZ: 2759 };
    w.npcs = [archer, scorpion];
    advance(3);
    expect(on(w)).toEqual([PROTECT.missiles]);
    w.x = 2746; w.z = 2759;
    advance(); // The server hunts before the player moves on to 2748.
    w.x = 2748;
    w.npcs = [archer];
    advance();
    expect(on(w)).toEqual([PROTECT.melee]);
    advance();
    expect(on(w)).toEqual([PROTECT.missiles]);
    expect(w.most).toBeLessThanOrEqual(2);
    w.equipment = [{ id: 4024, count: 1 }];
    w.npcs = [archer, scorpion];
    advance(2);
    expect(on(w)).toEqual([PROTECT.missiles]);
});

test('Ape Atoll keeps missile cover for an unavailable scorpion or multiple archers in reach', () => {
    const scorpion = { ...idle(1477, 1), index: 7777, tileX: 2747, tileZ: 2759 };
    const archer = npc(1457, 15);
    for (const other of [
        [{ ...scorpion, tileZ: 2760 }],
        [{ ...scorpion, reachable: false }],
        [{ ...scorpion, targetIndex: 32768 + 8 }],
        [{ ...scorpion, hp: 0, lastCombatTick: 0 }],
        [scorpion, { ...idle(1458, 6), index: 22 }],
        [scorpion, { ...npc(1457, 14), index: 23 }],
    ]) {
        const { w, s, advance } = world();
        startPrayerGuard(s, { hunters: npcHunters(), protect: protectByStyle(npcAttackStyles()) });
        w.x = 2746; w.z = 2759;
        w.npcs = [archer, ...other];
        advance(3);
        expect(on(w)).toEqual([PROTECT.missiles]);
    }
});

test('ranged attacker takes precedence over non-adjacent melee attacker and simultaneous ranged+melee excludes forced off-style hit from protectableTaken', () => {
    const lines: string[] = [];
    const hunters = new Map<number, Hunter>([[1458, { range: 6, wander: 0, level: 86, tooStrong: false }], [1477, { range: 1, wander: 5, level: 38, tooStrong: false }]]);
    const stylesMap = new Map<number, readonly AttackStyle[]>([[1458, ['ranged']], [1477, ['melee']]]);
    const { w, s, advance } = world({ level: 45, points: 45 });
    const guard = startPrayerGuard(s, { hunters, protect: protectByStyle(stylesMap), log: line => lines.push(line) });
    // Distant melee spider/scorpion targeting the player must not mask a shooting archer.
    w.npcs = [
        { id: 1477, index: 1, name: 'Scorpion', distance: 4, targetIndex: 32768 + 7, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] },
        { id: 1458, index: 2, name: 'Monkey Archer', distance: 6, targetIndex: 32768 + 7, reachable: false, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] },
    ];
    advance(3);
    expect(on(w)).toEqual([PROTECT.missiles]);
    // Simultaneous Scorpion melee hit while Protect from Missiles guards the active archer is not protectableTaken.
    w.events = [{ tick: s.tick(), type: 'damage_taken', targetType: 'player', damage: 9 }];
    advance(1);
    guard.stop();
    const parsed = JSON.parse(lines.pop()!.replace(/^PRAYER_GUARD /, ''));
    expect(parsed.protectableTaken).toBe(0);
});

test('non-attackable Talk-to NPC targeting player is excluded from damageSourceName and protectableTaken', () => {
    const lines: string[] = [];
    const { w, s, advance } = world({ level: 45, points: 45 });
    const guard = startPrayerGuard(s, { log: line => lines.push(line) });
    w.npcs = [{ id: 1441, index: 1, name: 'Garkor', distance: 1, targetIndex: 32768 + 7, optionsWithIndex: [{ text: 'Talk-to', opIndex: 1 }] }];
    w.events = [{ tick: 1, type: 'damage_taken', targetType: 'player', damage: 1 }];
    advance(1);
    guard.stop();
    const parsed = JSON.parse(lines.pop()!.replace(/^PRAYER_GUARD /, ''));
    expect(parsed.takenFrom).toEqual({ 'unknown/none': 1 });
    expect(parsed.protectableTaken).toBe(0);
});

test('cant_reach interactLoc does not hold protection and size-2 tileX/tileZ keeps melee priority over ranged', () => {
    const hunters = new Map<number, Hunter>([[112, { range: 8, wander: 2, level: 67, tooStrong: false }]]);
    const stylesMap = new Map<number, readonly AttackStyle[]>([[1556, ['melee', 'ranged']], [112, ['ranged']]]);
    const { w, s, client, advance } = world({ level: 45, points: 45 });
    const inner = client.executeBotAction;
    client.executeBotAction = (a: any) => a.type === 'interactLoc' ? { success: false, reason: 'cant_reach' } : inner(a);
    const guard = startPrayerGuard(s, { hunters, protect: protectByStyle(stylesMap) });
    w.anim = 625;
    client.executeBotAction({ type: 'interactLoc', x: 3201, z: 3200, locId: 2088, optionIndex: 1 });
    w.npcs = [
        { id: 1556, index: 1, name: 'Arrg', size: 2, combatLevel: 113, tileX: 3201, tileZ: 3200, x: 3202, z: 3201, distance: 2, targetIndex: 32768 + 7, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] },
        { id: 112, index: 2, name: 'Thrower Troll', size: 1, combatLevel: 67, tileX: 3200, tileZ: 3206, distance: 6, targetIndex: 32768 + 7, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] },
    ];
    advance(3);
    expect(on(w)).toEqual([PROTECT.melee]);
    expect(guard.stats().holds).toBe(0);
    guard.stop();
});

test('a blue dragon beside an account with no Anti-dragon shield gets Protect from Magic before its first breath', () => {
    const chooser = protectByStyle(new Map<number, readonly AttackStyle[]>([[55, ['melee', 'magic']]]));
    const npcThreats = new Map([[55, { maxHit: 10 }]]), hunters = new Map([[55, { range: 4, wander: 4, level: 111, tooStrong: true }]]);
    const play = (equipment: any[], targetIndex: number): number[] => {
        const { w, s, advance } = world({ level: 99, points: 85, equipment });
        w.hp = 83;
        const guard = startPrayerGuard(s, { protect: chooser, npcThreats, hunters });
        w.npcs = [{ ...cow(targetIndex), id: 55, name: 'Blue dragon', size: 4, combatLevel: 111, distance: 4, x: w.x - 4, z: w.z }];
        advance(3);
        guard.stop();
        return on(w);
    };
    expect(play([], 32768 + 7)).toEqual([PROTECT.magic]);
    // It has not chosen the player: its breath of 50 is deadly, and with the shield 85 of 99 points pay for its first melee hit.
    expect(play([], -1)).toEqual([PROTECT.magic]);
    expect(play([{ id: 1540, count: 1, name: 'Anti-dragon shield' }], -1)).toEqual([PROTECT.melee]);
});

test('the first strike of a Hellhound that has not chosen the player is covered from two tiles, above half of the points', () => {
    const run = (points: number): number[][] => {
        const { w, s, advance } = world({ level: 99, points });
        w.hp = 77;
        const x = w.x - 8;
        const guard = startPrayerGuard(s, { npcThreats: new Map([[49, { maxHit: 11 }]]), hunters: new Map([[49, { range: 6, wander: 5, level: 122, tooStrong: true }]]) });
        // The state shows the prayer in the tick after the click: the click goes out at two tiles.
        const seen = [8, 6, 4, 2, 2].map(gap => {
            w.x = x + gap;
            w.npcs = [{ ...cow(-1), id: 49, name: 'Hellhound', size: 1, combatLevel: 122, distance: gap, x, z: w.z }];
            advance();
            return on(w);
        });
        guard.stop();
        return seen;
    };
    expect(run(98)).toEqual([[], [], [], [], [PROTECT.melee]]);
    expect(run(49)).toEqual([[], [], [], [], []]);
});

test('an in-flight ranged projectile after the melee guard is not protectableTaken', () => {
    const stylesMap = new Map<number, readonly AttackStyle[]>([[55, ['melee', 'magic']], [112, ['ranged']]]);
    const chooser = protectByStyle(stylesMap);
    const lines: string[] = [];
    const { w, s, advance } = world({ level: 45, points: 45, prayers: [PROTECT.melee] });
    const guard = startPrayerGuard(s, { protect: chooser, log: line => lines.push(line) });
    w.npcs = [
        { id: 110, index: 1, name: 'Mountain Troll', distance: 1, targetIndex: 32768 + 7, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] },
        { id: 112, index: 2, name: 'Thrower Troll', distance: 6, targetIndex: 32768 + 7, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] },
    ];
    advance(1);
    w.npcs = [{ id: 112, index: 2, name: 'Thrower Troll', distance: 6, targetIndex: 32768 + 7, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] }];
    w.events = [{ tick: s.tick(), type: 'damage_taken', targetType: 'player', damage: 5 }];
    advance(1);
    guard.stop();
    const parsed = JSON.parse(lines.pop()!.replace(/^PRAYER_GUARD /, ''));
    expect(parsed.protectableTaken).toBe(0);
});

test('Koschei form 4 (1293) draining prayer to 0 is excluded from spent and protectableTaken', () => {
    const lines: string[] = [];
    const { w, s, advance } = world({ level: 45, points: 0 });
    const guard = startPrayerGuard(s, { protect: protectByStyle(new Map([[1293, ['melee']]])), log: line => lines.push(line) });
    w.npcs = [{ id: 1293, index: 1, name: 'Koschei the deathless', distance: 1, targetIndex: 32768 + 7, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] }];
    w.events = [{ tick: 1, type: 'damage_taken', targetType: 'player', damage: 4 }];
    advance(1);
    expect(guard.stats().spent).toBe(0);
    guard.stop();
    const parsed = JSON.parse(lines.pop()!.replace(/^PRAYER_GUARD /, ''));
    expect(parsed.protectableTaken).toBe(0);
    expect(parsed.spent).toBe(0);

    const chargedLines: string[] = [];
    const charged = world({ level: 45, points: 10 });
    const chargedGuard = startPrayerGuard(charged.s, { protect: protectByStyle(new Map([[1293, ['melee']]])), log: line => chargedLines.push(line) });
    charged.w.npcs = [{ id: 1293, index: 1, name: 'Koschei the deathless', distance: 1, targetIndex: 32768 + 7, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] }];
    charged.w.events = [{ tick: 1, type: 'damage_taken', targetType: 'player', damage: 4 }];
    charged.advance(1);
    chargedGuard.stop();
    const chargedParsed = JSON.parse(chargedLines.pop()!.replace(/^PRAYER_GUARD /, ''));
    expect(chargedParsed.protectableTaken).toBe(4);
});

test('Koschei transform forms (1291, 1292) keep Protect from Melee active even while hp=0 on transition', () => {
    const { w, s, advance } = world({ level: 45, points: 40, prayers: [PROTECT.melee] });
    const guard = startPrayerGuard(s, { protect: protectByStyle(new Map([[1291, ['melee']], [1292, ['melee']]])) });
    w.npcs = [{ id: 1291, index: 1, name: 'Koschei the deathless', hp: 0, lastCombatTick: s.tick(), distance: 1, targetIndex: 32768 + 7, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] }];
    advance(2);
    expect(on(w)).toEqual([PROTECT.melee]);
    w.npcs = [{ id: 1292, index: 1, name: 'Koschei the deathless', hp: 0, lastCombatTick: s.tick(), distance: 1, targetIndex: 32768 + 7, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] }];
    advance(2);
    expect(on(w)).toEqual([PROTECT.melee]);
    guard.stop();
});

test('dropped non-flick activation repairs with a single toggle instead of double-toggling off', () => {
    const { w, s, client, advance } = world({ level: 45, points: 45 });
    const origExec = client.executeBotAction;
    let dropNextToggle = true;
    client.executeBotAction = (a: any) => {
        if (dropNextToggle && a?.type === 'togglePrayer') { dropNextToggle = false; return { success: false }; }
        return origExec.call(client, a);
    };
    const guard = startPrayerGuard(s, { every: 2, protect: protectByStyle(new Map([[62, ['melee']]])) });
    w.npcs = [{ id: 62, index: 1, name: 'Jungle spider', distance: 1, targetIndex: 32768 + 7, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] }];
    advance(2);
    // The initial activation was dropped; 2 ticks later at every=2, guard repairs with 1 toggle (leaving prayer ON), not 2 toggles.
    advance(2);
    expect(on(w)).toEqual([PROTECT.melee]);
    expect(guard.stats().repairs).toBeGreaterThanOrEqual(1);
    guard.stop();
});

test('Dagannoth mother melee counter-switch while Protect from Missiles was just active is not protectableTaken', () => {
    const lines: string[] = [];
    const chooser = protectByStyle(new Map([[1355, ['melee', 'ranged']]]));
    const { w, s, advance } = world({ level: 45, points: 45, prayers: [PROTECT.missiles] });
    const guard = startPrayerGuard(s, { protect: chooser, log: line => lines.push(line) });
    w.npcs = [{ id: 1355, index: 1, name: 'Dagannoth mother', size: 3, distance: 4, targetIndex: 32768 + 7, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] }];
    advance(1);
    w.npcs = [{ id: 1355, index: 1, name: 'Dagannoth mother', size: 3, distance: 1, targetIndex: 32768 + 7, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] }];
    w.events = [{ tick: s.tick(), type: 'damage_taken', targetType: 'player', damage: 7 }];
    advance(1);
    guard.stop();
    const parsed = JSON.parse(lines.pop()!.replace(/^PRAYER_GUARD /, ''));
    expect(parsed.protectableTaken).toBe(0);
});

test('a poison splat is no hit: the guard turns Protect from Melee on for a hit, not for poison', () => {
    // Practice chain 50310931159: poison each 30 ticks kept Protect from Melee on in the Monkey Madness jail cell.
    for (const type of [1, 2]) {
        const { w, s, client, advance } = world();
        let cycle = 0;
        const lp = { damageTypes: [0, 0, 0, 0], damageCycles: [0, 0, 0, 0] };
        Object.assign(client, { localPlayer: lp, getClientCycle: () => cycle });
        const guard = startPrayerGuard(s);
        advance(3);
        cycle = 90;
        w.events = [{ tick: 3, type: 'damage_taken', targetType: 'player', damage: 1 }];
        lp.damageTypes[0] = type; lp.damageCycles[0] = cycle + 70;
        advance(3);
        expect(w.active[PROTECT.melee]).toBe(type !== 2);
        guard.stop();
    }
});

test('same-tick clickDialogOption(0) on a level-up modal is suppressed after a prayer toggle sends if_close', async () => {
    const { w, s, client, advance } = world({ prayers: [PROTECT.melee] });
    const raw: any[] = [];
    const orig = client.executeBotAction;
    Object.assign(client, {
        resumedPauseButton: false,
        executeBotAction(a: any) { raw.push({ tick: s.tick(), type: a.type, optionIndex: a.optionIndex }); return orig.call(client, a); },
    });
    const guard = startPrayerGuard(s, { protect: false, every: 2 });
    advance(1);
    // Open a level-up modal on the next tick when the guard flicks.
    w.dialog = { isOpen: true, pageId: 4267, options: [{ index: 0, text: 'Click here to continue' }] };
    w.said = [{ tick: s.tick() + 1, text: ['Congratulations, you just advanced an Attack level.'] }];
    advance(1); // tick 2: guard flicks (sending if_close via prayer IfButton)
    const flickTick = s.tick();
    expect(raw.filter(r => r.tick === flickTick && r.type === 'togglePrayer').length).toBe(2);
    const res = await s.direct({ type: 'clickDialogOption', optionIndex: 0 });
    expect(res).toMatchObject({ success: true });
    expect((client as any).resumedPauseButton).toBe(true);
    expect(raw.filter(r => r.tick === flickTick && r.type === 'clickDialogOption')).toHaveLength(0);
    // A normal NPC dialog is never suppressed (nor does the guard flick on it).
    w.dialog = { isOpen: true, pageId: 4882, options: [{ index: 0, text: 'Click here to continue' }] };
    w.said = [{ tick: s.tick() + 1, text: ['Hello adventurer!'] }];
    advance(1);
    const npcTick = s.tick();
    await s.direct({ type: 'clickDialogOption', optionIndex: 0 });
    expect(raw.filter(r => r.tick === npcTick && r.type === 'clickDialogOption')).toHaveLength(1);
    guard.stop();
});

test('drinking a potion auto-records OpHeld p_delay(1) with 5-input carryover and defers guard resend to unlock', async () => {
    // Direct drink (carry=0): sent on tick T -> delayed on T+1, T+2; the guard sends nothing until T+3, and then attacks again.
    const { w, s, advance } = world({ prayers: [PROTECT.melee, 10] });
    w.npcs.push(cow(32768 + 7));
    w.pack.push({ id: 2446, slot: 0, count: 1, optionsWithIndex: [{ text: 'Drink', opIndex: 1 }] } as any);
    const sent: { tick: number; type: string }[] = [];
    const origDirect = s.direct;
    s.direct = async a => { sent.push({ tick: s.tick(), type: a.type }); return origDirect(a); };
    const guard = startPrayerGuard(s, { protect: false, every: 3 });
    const attack = { type: 'interactNpc', npcIndex: 3, optionIndex: 2 };
    await s.direct(attack);
    advance(4); // tick 3 flicked (flickAt = 3); tick 4 has 0 prior inputs
    const drinkTick = s.tick();
    await s.direct({ type: 'useInventoryItem', slot: 0, optionIndex: 1 });
    expect(isInputDelayed(s, drinkTick + 2)).toBe(true);
    expect(isInputDelayed(s, drinkTick + 3)).toBe(false);
    advance(3); // tick 6 = drinkTick+2 (the server takes no input), tick 7 = drinkTick+3 (unlocks, resends)
    expect(sent.filter(a => a.tick === drinkTick + 2 && a.type === 'togglePrayer')).toHaveLength(0);
    expect(sent.filter(a => a.tick === drinkTick + 2 && a.type === 'interactNpc')).toHaveLength(0);
    expect(sent.filter(a => a.tick === drinkTick + 3 && a.type === 'interactNpc')).toHaveLength(1);
    guard.stop();

    // 6th-input carryover: 5 packets already sent on tick T (4 prayer toggles + 1 attack), then potion on tick T
    // executes on server tick T+1, so unlock is T+4 and tick T+3 stays delayed.
    const c = world({ prayers: [PROTECT.melee, 10] });
    c.w.npcs.push(cow(32768 + 7));
    c.w.pack.push({ id: 2446, slot: 0, count: 1, optionsWithIndex: [{ text: 'Drink', opIndex: 1 }] } as any);
    const cSent: { tick: number; type: string }[] = [];
    const cOrig = c.s.direct;
    c.s.direct = async a => { cSent.push({ tick: c.s.tick(), type: a.type }); return cOrig(a); };
    const g2 = startPrayerGuard(c.s, { protect: false, every: 2 });
    await c.s.direct(attack);
    c.advance(2); // flicks (4 toggles) + resend (1 attack) = 5 inputs in this tick
    const carryTick = c.s.tick();
    expect(cSent.filter(a => a.tick === carryTick)).toHaveLength(5);
    await c.s.direct({ type: 'useInventoryItem', slot: 0, optionIndex: 1 });
    expect(isInputDelayed(c.s, carryTick + 3)).toBe(true);
    expect(isInputDelayed(c.s, carryTick + 4)).toBe(false);
    g2.stop();
});

test('opHeldActionInputDelay maps server consume_messages.dbrow delays and skips plain food/wine/equip', () => {
    const map = consumeInputDelayMap();
    expect(map.get(2446)).toBe(POTION_INPUT_DELAY); // 4doseantipoison -> p_delay(1) -> 3
    expect(map.get(2434)).toBe(POTION_INPUT_DELAY); // 4doseprayerrestore -> p_delay(1) -> 3
    expect(map.get(3144)).toBe(KARAMBWAN_INPUT_DELAY); // cooked karambwan -> p_delay(2) -> 4
    expect(map.get(385)).toBeUndefined(); // shark -> no p_delay
    expect(map.get(1993)).toBeUndefined(); // jug of wine -> no p_delay
    const st = {
        inventory: [
            { id: 2446, slot: 0, optionsWithIndex: [{ text: 'Drink', opIndex: 1 }, { text: 'Empty', opIndex: 4 }] },
            { id: 526, slot: 1, optionsWithIndex: [{ text: 'Bury', opIndex: 1 }] },
            { id: 3144, slot: 2, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] },
            { id: 385, slot: 3, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] },
            { id: 1333, slot: 4, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] },
        ],
    };
    expect(opHeldActionInputDelay({ type: 'useInventoryItem', slot: 0, optionIndex: 1 }, st)).toBe(POTION_INPUT_DELAY);
    expect(opHeldActionInputDelay({ type: 'useInventoryItem', slot: 0, optionIndex: 4 }, st)).toBe(0);
    expect(opHeldActionInputDelay({ type: 'useInventoryItem', slot: 1, optionIndex: 1 }, st)).toBe(BONE_BURY_INPUT_DELAY);
    expect(opHeldActionInputDelay({ type: 'useInventoryItem', slot: 2, optionIndex: 1 }, st)).toBe(KARAMBWAN_INPUT_DELAY);
    expect(opHeldActionInputDelay({ type: 'useInventoryItem', slot: 3, optionIndex: 1 }, st)).toBe(0);
    expect(opHeldActionInputDelay({ type: 'useInventoryItem', slot: 4, optionIndex: 2 }, st)).toBe(0);
});

test('pendingResend unlocking on a flick tick emits interactNpc after togglePrayer and retries when tick budget is full', async () => {
    // P1: every=2, drink at T (delay=3 -> unlock T+3), no input at T+1 and T+2, unlock+flick at T+3.
    // The interactNpc resend must come AFTER the T+3 togglePrayer packets so p_clearpendingaction does not cancel it.
    const { w, s, advance } = world({ prayers: [PROTECT.melee] });
    w.npcs.push(cow(32768 + 7));
    w.pack.push({ id: 2446, slot: 0, count: 1, optionsWithIndex: [{ text: 'Drink', opIndex: 1 }] } as any);
    const sent: { tick: number; type: string }[] = [];
    const origDirect = s.direct;
    s.direct = async a => { sent.push({ tick: s.tick(), type: a.type }); return origDirect(a); };
    const guard = startPrayerGuard(s, { protect: false, every: 2 });
    const attack = { type: 'interactNpc', npcIndex: 3, optionIndex: 2 };
    await s.direct(attack);
    advance(3); // tick 2 flicks (flickAt=2); tick 3 has 0 prior inputs, next flick at tick 4 = drinkTick+1
    const drinkTick = s.tick();
    await s.direct({ type: 'useInventoryItem', slot: 0, optionIndex: 1 });
    advance(1); // tick drinkTick+1: the OpHeld delay blocks each input -> pendingResend = true
    expect(sent.filter(a => a.tick === drinkTick + 1).map(a => a.type)).toEqual([]);
    advance(2); // tick drinkTick+3: unlock + every=2 flick both fire on the same tick
    expect(sent.filter(a => a.tick === drinkTick + 3).map(a => a.type)).toEqual(['togglePrayer', 'togglePrayer', 'interactNpc']);
    guard.stop();

    // P2: if the unlock tick already hit TICK_INPUTS (5/5 used), pendingResend stays queued and fires on unlock+1.
    const c = world({ prayers: [PROTECT.melee, 10] });
    c.w.npcs.push(cow(32768 + 7));
    c.w.pack.push(
        { id: 2446, slot: 0, count: 1, optionsWithIndex: [{ text: 'Drink', opIndex: 1 }] } as any,
        { id: 385, slot: 1, count: 1, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] } as any,
    );
    const cSent: { tick: number; type: string }[] = [];
    const cOrig = c.s.direct;
    c.s.direct = async a => { cSent.push({ tick: c.s.tick(), type: a.type }); return cOrig(a); };
    let fillOnTick = -1;
    // Register before guard so script neutral inputs fill TICK_INPUTS before guard's onTick on the unlock tick.
    c.s.onTick(() => {
        if (c.s.tick() === fillOnTick) {
            for (let k = 0; k < 5; k++) void c.s.direct({ type: 'useInventoryItem', slot: 1, optionIndex: 1 });
        }
    });
    const g3 = startPrayerGuard(c.s, { protect: false, every: 3 });
    await c.s.direct(attack);
    c.advance(4); // tick 3 flicked; tick 4 has 0 prior inputs
    const t4 = c.s.tick();
    fillOnTick = t4 + 3; // on unlock tick t4+3: 5 neutral inputs already fill TICK_INPUTS -> no room for resend
    await c.s.direct({ type: 'useInventoryItem', slot: 0, optionIndex: 1 });
    c.advance(2); // t4+2: each input blocked by the delay -> pendingResend = true
    expect(cSent.filter(a => a.tick === t4 + 2 && a.type === 'interactNpc')).toHaveLength(0);
    c.advance(1); // t4+3: 5/5 inputs used -> pendingResend must NOT send and must NOT be dropped
    expect(cSent.filter(a => a.tick === t4 + 3 && a.type === 'interactNpc')).toHaveLength(0);
    c.advance(1); // t4+4: 0 inputs used -> deferred pendingResend retries and fires now!
    expect(cSent.filter(a => a.tick === t4 + 4 && a.type === 'interactNpc')).toHaveLength(1);
    g3.stop();
});

test('QuietHunters generation tracking resets on movement, absence, and handles non-dense indices', async () => {
    const { QuietHunters, QUIET_MARGIN } = await import('../src/prayer-guard');
    const qh = new QuietHunters();
    const map = new Map<number, Hunter>([[82, { range: 4, wander: 2, level: 20, tooStrong: false, rate: 2 }]]);
    const p = { worldX: 3200, worldZ: 3200, level: 0 };
    const denseNpc = { index: 12, id: 82, tileX: 3202, tileZ: 3200, targetIndex: -1 };
    const overflowNpc = { index: 99999, id: 82, tileX: 3203, tileZ: 3200, targetIndex: null as any };
    // Quiet threshold = rate (2) + QUIET_MARGIN (3) = 5 ticks
    for (let t = 1; t <= 5; t++) {
        qh.update({ nearbyNpcs: [denseNpc, overflowNpc] }, p, map, t);
        expect(qh.quiet(denseNpc, map)).toBe(false);
        expect(qh.quiet(overflowNpc, map)).toBe(false);
    }
    qh.update({ nearbyNpcs: [denseNpc, overflowNpc] }, p, map, 1 + 2 + QUIET_MARGIN);
    expect(qh.quiet(denseNpc, map)).toBe(true);
    expect(qh.quiet(overflowNpc, map)).toBe(true);
    // Absence for one tick clears quiet state via generation mismatch
    qh.update({ nearbyNpcs: [overflowNpc] }, p, map, 10);
    expect(qh.quiet(denseNpc, map)).toBe(false);
    expect(qh.quiet(overflowNpc, map)).toBe(true);
    // Player movement resets quiet timer
    qh.update({ nearbyNpcs: [overflowNpc] }, { ...p, worldX: 3201 }, map, 11);
    expect(qh.quiet(overflowNpc, map)).toBe(false);
});

test('useItemOnLoc clears pending once the observed target loc transforms so flicks never resend into a rope swim', async () => {
    // Qual #13 s7 t=233041..233051: Waterfall rock 1996 at (2512,3468) transforms to roped rock 1997 during the swim;
    // prayer guard must keep flicking PFM (0 drain) without resending refused OpLocU/MoveClick.
    const { w, s, advance } = world({ prayers: [PROTECT.melee] });
    w.x = 2512;
    w.z = 3477;
    w.locs.push({ id: 1996, x: 2512, z: 3468, level: 0, name: 'Rock', optionsWithIndex: [] } as any);
    advance(1);
    const guard = startPrayerGuard(s, { protect: false, every: 2 });
    await s.direct({ type: 'useItemOnLoc', itemSlot: 0, locId: 1996, x: 2512, z: 3468 });
    // Before loc_change (still walking toward 1996): resends normally when flicking > 2 tiles away.
    advance(2);
    const resendsBefore = guard.stats().resends;
    expect(resendsBefore).toBeGreaterThanOrEqual(1);
    // loc_change(1996 -> 1997): target loc transformed; wading south must NOT resend useItemOnLoc while still flicking.
    w.locs.splice(0, w.locs.length, { id: 1997, x: 2512, z: 3468, level: 0, name: 'Rock', optionsWithIndex: [] } as any);
    w.z = 3474;
    advance(2);
    w.z = 3472;
    advance(2);
    w.z = 3470;
    advance(2);
    expect(guard.stats().resends).toBe(resendsBefore);
    expect(guard.stats().flicks).toBeGreaterThanOrEqual(3);
    guard.stop();
});

test('useItemOnLoc clears pending once the player moves and stops before loc_change so flicks never resend into Waterfall p_delay', async () => {
    // Qual #15 s7 t=303204..303208: ~forcewalk2 moves 2512,3477 -> 2512,3476 and pauses in p_delay before loc_change(1997).
    const { w, s, advance } = world({ prayers: [PROTECT.melee] });
    w.x = 2512;
    w.z = 3477;
    w.locs.push({ id: 1996, x: 2512, z: 3468, level: 0, name: 'Rock', optionsWithIndex: [] } as any);
    advance(1);
    const guard = startPrayerGuard(s, { protect: false, every: 2 });
    await s.direct({ type: 'useItemOnLoc', itemSlot: 0, locId: 1996, x: 2512, z: 3468 });
    // Tick 1: ~forcewalk2 steps south to 2512,3476.
    w.z = 3476;
    advance(1);
    // Ticks 2-4: standing at 2512,3476 in p_delay while 1996 is still present — must flick without resending OpLocU.
    advance(3);
    expect(guard.stats().resends).toBe(0);
    expect(guard.stats().flicks).toBeGreaterThanOrEqual(1);
    guard.stop();
});

test('Brimhaven Agility Arena environmental trap damage does not activate Protect from Melee or resend obstacles', () => {
    // Qual #15 s7 t=148794..148807: spike/sawblade/dart trap hits on level 3 (2790,9579) with no NPCs must not turn on PFM.
    const { w, s, advance } = world({ prayers: [] });
    w.x = 2790;
    w.z = 9579;
    w.plane = 3;
    const guard = startPrayerGuard(s);
    advance(1);
    w.events = [{ tick: s.tick(), type: 'damage_taken', targetType: 'player', damage: 6, sourceType: 'npc', sourceIndex: -1, targetIndex: -1 }];
    advance(3);
    expect(w.active[PROTECT.melee]).toBe(false);
    expect(guard.stats().flicks).toBe(0);
    guard.stop();
});

test('pure @toggle_sa special-attack specbar clicks stay neutral without holding prayer guard or dropping offensive prayers', async () => {
    // skill_combat/scripts/player/specwep.rs2: combat_stabsword:specbar and combat_hacksword:specbar (non-Excalibur)
    // only toggle %sa_attack with no p_clearpendingaction or world interaction.
    const { w, s, advance } = world({ prayers: [], level: 70, equipment: [{ id: 1215, count: 1 }] });
    w.npcs.push({ index: 3, id: 81, hp: 50, combatLevel: 70, targetIndex: 32768 + 7, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] });
    const guard = startPrayerGuard(s, { offence: true, every: 3 });
    await s.direct({ type: 'interactNpc', npcIndex: 3, optionIndex: 2 });
    advance(2);
    expect(w.active[PROTECT.melee]).toBe(true);

    const stabSpec = componentId('combat_stabsword:specbar');
    for (let i = 0; i < 6; i++) {
        await s.direct({ type: 'clickComponent', componentId: stabSpec });
        advance(3);
    }
    expect(guard.stats().holds).toBe(0);
    expect(guard.stats().holdsBy.clickComponent).toBeUndefined();
    expect(guard.stats().repairs).toBe(0);
    expect(w.drains).toBe(0);
    expect(w.active[PROTECT.melee]).toBe(true);

    // combat_hacksword:specbar is neutral for Dragon longsword (1305) but holds for Excalibur (35) self-buff.
    const hackSpec = componentId('combat_hacksword:specbar');
    w.equipment = [{ id: 1305, count: 1 }];
    advance(1);
    await s.direct({ type: 'clickComponent', componentId: hackSpec });
    advance(3);
    expect(guard.stats().holdsBy.clickComponent).toBeUndefined();

    w.equipment = [{ id: 35, count: 1 }];
    advance(1);
    await s.direct({ type: 'clickComponent', componentId: hackSpec });
    advance(3);
    expect(guard.stats().holdsBy.clickComponent ?? 0).toBeGreaterThan(0);
    guard.stop();
});

test('Elemental Workshop rock 3403 is excluded from repeatable skillTarget and does not resend OpLoc on flicks', async () => {
    // Qual #15 s7 t=48038..48043 at 2706,9905: rock 3403 (Mine) spawns Earth Elemental after p_delay(3);
    // resending OpLoc on PFM flicks was refused while delayed.
    const { w, s, advance } = world({ prayers: [PROTECT.melee] });
    w.x = 2706;
    w.z = 9905;
    w.locs.push({ id: 3403, x: 2708, z: 9905, level: 0, name: 'Elemental rock', optionsWithIndex: [{ text: 'Mine', opIndex: 1 }] } as any);
    advance(1);
    const guard = startPrayerGuard(s, { protect: false, every: 2 });
    await s.direct({ type: 'interactLoc', locId: 3403, x: 2708, z: 9905, optionIndex: 1 });
    advance(4);
    expect(guard.stats().resends).toBe(0);
    guard.stop();
});

test('already-reached gate/door (startDist <= 2) moving sideways during forcemove does not resend OpLoc', async () => {
    // Qual #15 s7 t=307987..307989: Gnome Stronghold gate 190 at 2459,3383 clicked from 2459,3385 (startDist=2),
    // then ~forcemove steps sideways to 2460,3385 (dist still 2); prayer flick must not resend OpLoc into p_delay.
    const { w, s, advance } = world({ prayers: [PROTECT.melee] });
    w.x = 2459;
    w.z = 3385;
    w.locs.push({ id: 190, x: 2459, z: 3383, level: 0, name: 'Gate', optionsWithIndex: [{ text: 'Open', opIndex: 1 }] } as any);
    advance(1);
    const guard = startPrayerGuard(s, { protect: false, every: 2 });
    await s.direct({ type: 'interactLoc', locId: 190, x: 2459, z: 3383, optionIndex: 1 });
    w.x = 2460;
    advance(2);
    expect(guard.stats().resends).toBe(0);
    guard.stop();
});

test('multi-tile 3x3 Yommi tree clears pending on item consumption, animation end, and interactLoc loc_change without resending', async () => {
    // Qual 50741396388 s7 t=141432..141452: player at (2779,2919) next to 3x3 SOIL (2778,2916, Chebyshev dist 3 > 2).
    const { w, s, advance } = world({ prayers: [PROTECT.melee] });
    w.x = 2779;
    w.z = 2919;
    // Stage 1: watering sapling 2946 replaces goldbowlbless_pure (745) with empty (744) on tick 0.
    w.pack = [{ slot: 2, id: 745, count: 1 }] as any;
    w.locs.push({ id: 2946, x: 2778, z: 2916, level: 0, name: 'Yommi tree', optionsWithIndex: [] } as any);
    advance(1);
    const guard = startPrayerGuard(s, { protect: false, every: 2 });
    await s.direct({ type: 'useItemOnLoc', itemSlot: 2, locId: 2946, x: 2778, z: 2916 });
    w.pack = [{ slot: 2, id: 744, count: 1 }] as any;
    advance(4);
    expect(guard.stats().resends).toBe(0);

    // Stage 2: chopping adult 2948 plays woodcutting anim on tick 0, then ends anim before loc_change.
    w.pack = [{ slot: 3, id: 1359, count: 1 }] as any;
    w.locs.splice(0, w.locs.length, { id: 2948, x: 2778, z: 2916, level: 0, name: 'Yommi tree', optionsWithIndex: [] } as any);
    await s.direct({ type: 'useItemOnLoc', itemSlot: 3, locId: 2948, x: 2778, z: 2916 });
    w.anim = 867;
    advance(2);
    w.anim = -1;
    advance(3);
    expect(guard.stats().resends).toBe(0);

    // Stage 3: lifting totem 2954 transforms loc to damaged_earth (2956).
    w.locs.splice(0, w.locs.length, { id: 2954, x: 2778, z: 2916, level: 0, name: 'Totem pole', optionsWithIndex: [{ text: 'Take', opIndex: 1 }] } as any);
    await s.direct({ type: 'interactLoc', locId: 2954, x: 2778, z: 2916, optionIndex: 1 });
    w.locs.splice(0, w.locs.length, { id: 2956, x: 2778, z: 2916, level: 0, name: 'Damaged earth', optionsWithIndex: [] } as any);
    advance(3);
    expect(guard.stats().resends).toBe(0);
    guard.stop();
});

test('pauseFlicks stops 2- and 4-packet flick bursts during settlement while keeping steady overhead protection', () => {
    const { w, s, client, advance } = world({ level: 45, prayers: [10, PROTECT.melee] });
    w.npcs = [cow(32768 + 7)];
    const guard = startPrayerGuard(s, { offence: true, every: 2 });
    advance(4);
    expect(guard.stats().flicks).toBeGreaterThan(0);

    // Pause flicks for logout/settlement: drain any pre-pause tick inbox, then verify zero flicks (including beforeInput).
    guard.pauseFlicks(true);
    advance(1);
    const togglesAfterPause = w.toggles;
    const flicksAfterPause = guard.stats().flicks;
    const earlyAfterPause = guard.stats().early;
    client.executeBotAction({ type: 'clickComponent', componentId: 2458 });
    advance(12);
    expect(w.toggles).toBe(togglesAfterPause);
    expect(guard.stats().flicks).toBe(flicksAfterPause);
    expect(guard.stats().early).toBe(earlyAfterPause);
    expect(w.active[PROTECT.melee]).toBe(true);

    // If overhead drops while paused under combat threat, steady mode re-enables ONLY overhead (1 toggle, 0 flicks).
    w.active[PROTECT.melee] = false;
    advance(2);
    expect(w.active[PROTECT.melee]).toBe(true);
    expect(w.toggles).toBe(togglesAfterPause + 1);
    expect(guard.stats().flicks).toBe(flicksAfterPause);

    // Unpausing restores normal zero-drain flicking.
    guard.pauseFlicks(false);
    advance(6);
    expect(guard.stats().flicks).toBeGreaterThan(flicksAfterPause);
    guard.stop();
});

test('same-tick clickDialogOption(0) is skipped after prior modal-closing actions (togglePrayer, teleport, walkTo, interactLoc, interactNpc) without blocking dialog-first bursts', async () => {
    const { actionClosesChatModal } = await import('../src/prayer-guard');
    const varrockTele = componentId('magic:varrock_teleport');
    const autoRetalOn = componentId('controls:com_2');
    const autoRetalOff = componentId('controls:com_3');
    const stabSpec = componentId('combat_stabsword:specbar');
    expect(actionClosesChatModal({ type: 'togglePrayer', prayerIndex: 14 })).toBe(true);
    expect(actionClosesChatModal({ type: 'closeModal' })).toBe(true);
    expect(actionClosesChatModal({ type: 'walkTo', x: 3200, z: 3200 })).toBe(true);
    expect(actionClosesChatModal({ type: 'interactLoc', locId: 100, x: 3200, z: 3200, optionIndex: 1 })).toBe(true);
    expect(actionClosesChatModal({ type: 'interactNpc', npcIndex: 1, optionIndex: 2 })).toBe(true);
    expect(actionClosesChatModal({ type: 'clickComponent', componentId: varrockTele })).toBe(true);
    expect(actionClosesChatModal({ type: 'clickComponent', componentId: autoRetalOn })).toBe(true);
    expect(actionClosesChatModal({ type: 'clickComponent', componentId: autoRetalOff })).toBe(true);
    expect(actionClosesChatModal({ type: 'clickComponent', componentId: stabSpec })).toBe(false);
    expect(actionClosesChatModal({ type: 'clickDialogOption', optionIndex: 0 })).toBe(false);

    const { w, s, client, advance } = world({ prayers: [PROTECT.melee] });
    const rawCalls: unknown[] = [];
    const baseExec = client.executeBotAction;
    client.executeBotAction = (action: unknown) => {
        rawCalls.push(action);
        return baseExec(action);
    };
    const guard = startPrayerGuard(s, { protect: false, every: 4 });
    w.dialog = { isOpen: true, options: [{ index: 0, text: 'Click here to continue' }] } as any;
    advance(1);

    // 1. Dialog-first burst: [clickDialogOption(0), walkTo] on the same tick keeps clickDialogOption intact.
    rawCalls.length = 0;
    client.executeBotAction({ type: 'clickDialogOption', optionIndex: 0 });
    client.executeBotAction({ type: 'walkTo', x: 3201, z: 3200 });
    expect(rawCalls.map((a: any) => a.type)).toEqual(['clickDialogOption', 'walkTo']);

    // 2. Prior walkTo / interactLoc / togglePrayer / teleport clickComponent on the same tick skips subsequent clickDialogOption(0)
    // WITHOUT latching client.resumedPauseButton = true so tick T+1 retries cleanly if the server rejected the prior action.
    (client as any).resumedPauseButton = false;
    for (const prior of [
        { type: 'togglePrayer', prayerIndex: 10 },
        { type: 'clickComponent', componentId: varrockTele },
        { type: 'clickComponent', componentId: autoRetalOff },
        { type: 'walkTo', x: 3202, z: 3200 },
        { type: 'interactLoc', locId: 100, x: 3202, z: 3200, optionIndex: 1 },
        { type: 'interactNpc', npcIndex: 2, optionIndex: 1 },
    ] as const) {
        advance(1);
        rawCalls.length = 0;
        (client as any).resumedPauseButton = false;
        client.executeBotAction(prior);
        const res = client.executeBotAction({ type: 'clickDialogOption', optionIndex: 0 }) as { success: boolean; message?: string };
        expect(res.success).toBe(true);
        expect(res.message).toMatch(/Dialog closed by prior action/);
        expect((client as any).resumedPauseButton).toBe(false);
        expect(rawCalls.map((a: any) => a.type)).toEqual([prior.type]);
        // Tick T+1 still dispatches clickDialogOption(0) if the dialog remained open server-side.
        advance(1);
        rawCalls.length = 0;
        client.executeBotAction({ type: 'clickDialogOption', optionIndex: 0 });
        expect(rawCalls.map((a: any) => a.type)).toEqual(['clickDialogOption']);
    }

    // 3. While player.delayed === true, walkTo/interactNpc/interactLoc return false before clearPendingAction() on server,
    // so they must not suppress same-tick clickDialogOption(0) (whereas togglePrayer still runs if_close unconditionally).
    const baseState = s.sdk.getState;
    let mockDelayed = true;
    (s.sdk as any).getState = () => {
        const st = baseState();
        return st ? { ...st, player: st.player ? { ...st.player, delayed: mockDelayed } : st.player } : st;
    };
    advance(1);
    rawCalls.length = 0;
    client.executeBotAction({ type: 'walkTo', x: 3203, z: 3200 });
    client.executeBotAction({ type: 'clickDialogOption', optionIndex: 0 });
    expect(rawCalls.map((a: any) => a.type)).toEqual(['walkTo', 'clickDialogOption']);
    advance(1);
    rawCalls.length = 0;
    client.executeBotAction({ type: 'interactNpc', npcIndex: 2, optionIndex: 1 });
    client.executeBotAction({ type: 'clickDialogOption', optionIndex: 0 });
    expect(rawCalls.map((a: any) => a.type)).toEqual(['interactNpc', 'clickDialogOption']);
    advance(1);
    rawCalls.length = 0;
    client.executeBotAction({ type: 'togglePrayer', prayerIndex: 10 });
    client.executeBotAction({ type: 'clickDialogOption', optionIndex: 0 });
    expect(rawCalls.map((a: any) => a.type)).toEqual(['togglePrayer']);
    mockDelayed = false;
    (s.sdk as any).getState = baseState;

    // 4. Closed dialog or multi-option menu is not intercepted.
    w.dialog = { isOpen: false, options: [] } as any;
    advance(1);
    rawCalls.length = 0;
    client.executeBotAction({ type: 'walkTo', x: 3204, z: 3200 });
    client.executeBotAction({ type: 'clickDialogOption', optionIndex: 0 });
    expect(rawCalls.map((a: any) => a.type)).toEqual(['walkTo', 'clickDialogOption']);
    w.dialog = { isOpen: true, options: [{ index: 1, text: 'Yes' }, { index: 2, text: 'No' }] } as any;
    advance(1);
    rawCalls.length = 0;
    client.executeBotAction({ type: 'walkTo', x: 3205, z: 3200 });
    client.executeBotAction({ type: 'clickDialogOption', optionIndex: 0 });
    expect(rawCalls.map((a: any) => a.type)).toEqual(['walkTo', 'clickDialogOption']);
    w.dialog = { isOpen: true, options: [{ index: 0, text: 'Click here to continue' }] } as any;
    advance(1);

    // 5. When 5 inputs are already queued this tick (USER_EVENT_CAP carryover), a 6th action does not close this tick's modal.
    advance(1);
    rawCalls.length = 0;
    for (let i = 0; i < 5; i++) client.executeBotAction({ type: 'useInventoryItem', slot: 0, optionIndex: 1 });
    client.executeBotAction({ type: 'togglePrayer', prayerIndex: 10 });
    client.executeBotAction({ type: 'clickDialogOption', optionIndex: 0 });
    expect(rawCalls.some((a: any) => a.type === 'clickDialogOption')).toBe(true);

    guard.stop();
});

test('stops resending interactNpc after "Someone else is fighting that."', async () => {
    const { w, s, advance } = world({ prayers: [PROTECT.melee] });
    w.npcs.push(cow(-1));
    const guard = startPrayerGuard(s, { protect: false, every: 2 });
    await s.direct({ type: 'interactNpc', npcIndex: 3, optionIndex: 2 });
    advance();
    w.interaction = null;
    w.messages.push({ tick: s.tick() + 1, text: 'Someone else is fighting that.' });
    advance(6);
    expect(guard.stats().resends).toBe(0);
    expect(w.interaction).toBeNull();
    guard.stop();
});

test('stops resending interactNpc after "I can\'t reach that!"', async () => {
    const { w, s, advance } = world({ prayers: [PROTECT.melee] });
    w.npcs.push(cow(-1));
    const guard = startPrayerGuard(s, { protect: false, every: 2 });
    await s.direct({ type: 'interactNpc', npcIndex: 3, optionIndex: 2 });
    advance();
    w.interaction = null;
    w.messages.push({ tick: s.tick() + 1, text: "I can't reach that!" });
    advance(6);
    expect(guard.stats().resends).toBe(0);
    expect(w.interaction).toBeNull();
    guard.stop();
});

test('protectSessionPrayer + holdSessionPrayer keeps Protect from Melee across useItemOnItem handoff and drops it once calm', () => {
    const { w, s, client, advance } = world({ level: 45 });
    const guard = startPrayerGuard(s);
    const scope = protectSessionPrayer(s.sdk, PROTECT.melee);
    const held = holdSessionPrayer(s.sdk);
    client.executeBotAction({ type: 'togglePrayer', prayerIndex: PROTECT.melee });
    advance(2);
    expect(w.active[PROTECT.melee]).toBe(true);
    w.npcs = [cow(32768 + 7)];
    held.release();
    scope.release();
    client.executeBotAction({ type: 'useItemOnItem', sourceSlot: 0, targetSlot: 1 });
    advance(3);
    expect(w.active[PROTECT.melee]).toBe(true);
    w.npcs = [];
    advance(25);
    expect(w.active[PROTECT.melee]).toBe(false);
    expect(guard.stats()).toMatchObject({ manual: false, yielded: false });
    guard.stop();
});

test('activating a missing protection prayer breaks pending useItemOnItem even while animating', () => {
    const { w, s, client, advance } = world({ level: 45 });
    const guard = startPrayerGuard(s);
    w.anim = 1248;
    client.executeBotAction({ type: 'useItemOnItem', sourceSlot: 0, targetSlot: 1 });
    advance(1);
    expect(w.active[PROTECT.melee]).toBe(false);
    w.npcs = [cow(32768 + 7)];
    advance(2);
    expect(w.active[PROTECT.melee]).toBe(true);
    guard.stop();
});

// Food 2229 holds the player for 3 ticks after the bite, so with a bite each 4 ticks the only free tick is that of the next one.
const mealFight = (o: { loopFirst: boolean; walk?: boolean; feed?: boolean; shown?: boolean }) => {
    const { w, s, advance } = world();
    w.holds = true;
    w.hp = 60;
    w.pack.push({ id: 2229, slot: 0, count: 9, name: 'Toad batta', optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] } as any);
    for (const index of [3, 4, 5]) w.npcs.push({ ...cow(32768 + 7), index });
    const read = s.sdk.getState;
    if (o.shown) s.sdk.getState = () => { const st = read(); return { ...st, player: { ...st.player, delayed: s.tick() < w.busyUntil } } as any; };
    const loop = () => {
        if (o.walk) s.client.executeBotAction({ type: 'walkTo', x: 1, z: 1 });
        if (o.feed !== false && s.tick() % 4 === 0) s.client.executeBotAction({ type: 'useInventoryItem', slot: 0, optionIndex: 1 });
    };
    if (o.loopFirst) s.onTick(loop);
    const guard = startPrayerGuard(s, { npcThreats: new Map([[81, { maxHit: 12, attackRate: 4 }]]) as any });
    if (!o.loopFirst) s.onTick(loop);
    let hits = 0, open = 0;
    // Each guard attacks each 4 ticks, one tick after the other.
    s.onTick(() => {
        w.events = w.events.filter((e: any) => s.tick() - e.tick < 8);
        for (const n of [0, 1, 2]) if (s.tick() % 4 === n + 1) {
            hits++; if (!w.active[PROTECT.melee]) open++;
            w.events.push({ tick: s.tick(), type: 'damage_taken', damage: w.active[PROTECT.melee] ? 0 : 12, sourceType: 'npc', sourceIndex: n + 3, targetType: 'player', targetIndex: -1 } as any);
        }
    });
    // The bot lands between the guards and bites at once, before a tick shows them.
    if (o.feed !== false) s.client.executeBotAction({ type: 'useInventoryItem', slot: 0, optionIndex: 1 });
    advance(40);
    guard.stop();
    return { hits, open, lost: w.lost };
};
test('a meal that holds the player leaves no hit of three guards open after the second bite', () => {
    for (const loopFirst of [true, false]) for (const walk of [false, true]) for (const shown of [false, true]) {
        const r = mealFight({ loopFirst, walk, shown });
        // The guards hit 30 times. The first bite can come before the prayer: at most the 3 hits of its delay are open.
        expect({ loopFirst, walk, shown, hits: r.hits, open: r.open <= 3, lost: r.lost }).toEqual({ loopFirst, walk, shown, hits: 30, open: true, lost: 0 });
    }
});

test('a potion or a crossing that holds the player starts behind the prayer when an NPC can come in reach meanwhile', () => {
    const play = (gap: number, action: object, points = 98, targetIndex = -1): number[] => {
        const { w, s, advance } = world({ level: 99, points });
        w.holds = true;
        w.hp = 90;
        w.pack.push({ id: 2229, slot: 0, count: 9, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] } as any);
        w.locs = [{ id: 3921, x: w.x - 1, z: w.z }, { id: 3922, x: w.x - 6, z: w.z }] as any;
        const guard = startPrayerGuard(s, { npcThreats: new Map([[49, { maxHit: 11 }]]) as any, hunters: new Map([[49, { range: 6, wander: 5, level: 122, tooStrong: true }]]) });
        w.npcs = [{ ...cow(targetIndex), id: 49, name: 'Hellhound', size: 1, combatLevel: 122, distance: gap, x: w.x + gap, z: w.z }];
        advance(2);
        expect(on(w)).toEqual([]);
        s.client.executeBotAction(action);
        advance();
        guard.stop();
        return on(w);
    };
    const drink = { type: 'useInventoryItem', slot: 0, optionIndex: 1 };
    const cross = (x: number, locId: number) => ({ type: 'interactLoc', locId, x, z: 3200, optionIndex: 1 });
    expect([play(4, drink), play(4, drink, 40, 32768 + 7), play(4, drink, 40), play(9, drink)]).toEqual([[PROTECT.melee], [PROTECT.melee], [], []]);
    // A loc that is some steps away holds the player later, and the guard sees more ticks before it.
    expect([play(4, cross(3199, 3921)), play(4, cross(3194, 3922)), play(9, cross(3199, 3921))]).toEqual([[PROTECT.melee], [], []]);
});

// Three hits of the Iron Man route at 10 of 10 Hitpoints with the prayer off (Waterfall Quest).
const FRAIL_NPCS = { npcThreats: new Map([[87, { maxHit: 1, attackRate: 4 }], [78, { maxHit: 3, attackRate: 4 }], [73, { maxHit: 2, attackRate: 4 }]]) as any,
    hunters: new Map([[87, { range: 1, wander: 6, level: 6, tooStrong: true }], [78, { range: 2, wander: 8, level: 27, tooStrong: true }], [73, { range: 1, wander: 9, level: 13, tooStrong: true }]]) };
test('with less than 20 full Hitpoints a rat is worth the points, before its first strike and below half of the points', () => {
    const play = (points: number, targetIndex: number, hp: number, maxHp: number, gap = 2): number[] => {
        const { w, s, advance } = world({ level: 47, points });
        w.hp = hp; w.maxHp = maxHp; w.combat = 9;
        const guard = startPrayerGuard(s, FRAIL_NPCS);
        w.npcs = [{ ...cow(targetIndex), index: 5057, id: 87, name: 'Giant rat', size: 1, combatLevel: 6, distance: gap, tileX: w.x + gap, tileZ: w.z }];
        advance(2);
        guard.stop();
        return on(w);
    };
    const ME = 32768 + 7;
    // Tick 1835: 40 points, a hunter with no target. Tick 1929: 43 points, the rat has the player as its target.
    expect([play(40, -1, 10, 10), play(43, ME, 10, 10), play(5, -1, 10, 10), play(5, ME, 19, 19)]).toEqual(Array(4).fill([PROTECT.melee]));
    // A rat out of reach takes no points, and from 20 full Hitpoints the points come first.
    expect([play(43, ME, 10, 10, 5), play(43, ME, 20, 20), play(43, -1, 20, 20), play(43, ME, 10, 20)]).toEqual([[], [], [], []]);
});

test('a search of a crate one tick after the swing of a bat starts behind the prayer', () => {
    // [player x, z, then x, z of the bats 1540, 1538 and 1541 and of the zombie], ticks 1998 to 2011 of the record. The bats 1538
    // and 1541 turn to the player on the swing of tick 2005, and the click goes out on tick 2006. The zombie hunts no one, but
    // it is the nearest NPC in reach on that tick, so the guard looks at its max hit and not at the bats behind the player.
    const ME = 32768 + 7, ticks = [[2537, 9555, 2542, 9557], [2539, 9555, 2542, 9557], [2541, 9555, 2542, 9557], [2542, 9557, 2542, 9557, 2541, 9565, 2539, 9565],
        [2543, 9559, 2542, 9557, 2542, 9565, 2540, 9565], [2543, 9561, 2542, 9557, 2543, 9565, 2541, 9565, 2550, 9568], [2543, 9563, 2542, 9557, 2543, 9565, 2541, 9564, 2550, 9567],
        [2545, 9565, 2542, 9557, 2543, 9564, 2541, 9564, 2551, 9566], [2547, 9566, 2542, 9557, 2543, 9564, 2541, 9565, 2551, 9566], [2548, 9566, 2542, 9557, 2544, 9564, 2542, 9565, 2551, 9566],
        [2548, 9566, 2542, 9557, 2545, 9564, 2543, 9565, 2551, 9566], [2548, 9566, 2542, 9557, 2545, 9565, 2543, 9565, 2551, 9566], [2548, 9566, 2542, 9557, 2545, 9566, 2543, 9565, 2551, 9566],
        [2548, 9566, 2542, 9557, 2546, 9566, 2544, 9565, 2551, 9566]];
    const { w, s, advance } = world({ level: 47, points: 40 });
    w.holds = true;
    w.hp = w.maxHp = 10; w.combat = 9;
    w.locs = [{ id: 1990, x: 2548, z: 9565 }] as any;
    const guard = startPrayerGuard(s, FRAIL_NPCS), worn: number[][] = [];
    ticks.forEach(([x, z, ...bats], i) => {
        w.x = x!; w.z = z!;
        w.npcs = [1540, 1538, 1541, 1542].flatMap((index, k) => bats[2 * k] === undefined ? [] : [{ ...cow(k % 3 && i >= 7 ? ME : -1), index, ...(k < 3 ? { id: 78, name: 'Giant bat', combatLevel: 27 } : { id: 73, name: 'Zombie', combatLevel: 13 }), size: 1,
            tileX: bats[2 * k], tileZ: bats[2 * k + 1], distance: Math.max(Math.abs(bats[2 * k]! - x!), Math.abs(bats[2 * k + 1]! - z!)) }]);
        w.events = i === 7 ? [{ tick: s.tick() + 1, type: 'damage_taken', damage: 0, sourceType: 'npc', sourceIndex: -1, targetType: 'player', targetIndex: -1 }] : [];
        advance();
        worn.push(on(w));
        if (i === 8) s.client.executeBotAction({ type: 'interactLoc', locId: 1990, x: 2548, z: 9565, optionIndex: 1 });
        // The search holds the player for four ticks.
        if (i === 9) w.busyUntil = s.tick() + 4;
    });
    guard.stop();
    expect(worn.slice(9)).toEqual(Array(5).fill([PROTECT.melee]));
});

test('a refused meal adds no delay, and a prayer button of the script in a delay changes no belief', async () => {
    const { w, s, advance } = world();
    w.holds = true;
    w.pack.push({ id: 2229, slot: 0, count: 9, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] } as any);
    w.npcs.push(cow(32768 + 7));
    const guard = startPrayerGuard(s, { npcThreats: new Map([[81, { maxHit: 12, attackRate: 4 }]]) as any });
    const bite = () => s.client.executeBotAction({ type: 'useInventoryItem', slot: 0, optionIndex: 1 });
    bite();
    // A loop that clicks in each tick of the delay.
    for (let i = 0; i < 3; i++) { advance(); bite(); }
    expect(isInputDelayed(s, 3)).toBe(true);
    expect(isInputDelayed(s, 4)).toBe(false);
    advance();
    bite();
    advance();
    expect({ on: on(w), lost: w.lost }).toEqual({ on: [PROTECT.melee], lost: 0 });
    guard.stop();
});

test('a meal between two pulses goes out behind the prayer, in 5 inputs at most', () => {
    const { w, s, advance } = world();
    w.holds = true;
    w.hp = 40;
    w.duel = { attacks: 0, open: 0, swings: 0, strong: 0, protectedTicks: 0, strongTicks: 0 };
    w.pack.push({ id: 2229, slot: 0, count: 9, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] } as any);
    w.npcs.push(cow(32768 + 7));
    const guard = startPrayerGuard(s, { npcThreats: new Map([[81, { maxHit: 5, attackRate: 4 }]]) as any });
    advance(20);
    const open = w.duel.open;
    for (let i = 0; i < 8 && on(w).length; i++) advance();
    expect(on(w)).toEqual([]);
    // The delay of the meal is as long as the time between two attacks, so one attack falls in it.
    s.client.executeBotAction({ type: 'useInventoryItem', slot: 0, optionIndex: 1 });
    advance(4);
    expect({ open: w.duel.open - open, lost: w.lost, most: w.most <= 5 }).toEqual({ open: 0, lost: 0, most: true });
    guard.stop();
});
