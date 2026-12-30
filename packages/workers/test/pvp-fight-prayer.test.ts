import { expect, test } from 'bun:test';
import { startPrayerGuard } from '../../core/src/prayer-guard';
import { fightPlayer, PRAYER } from '../src/pvp/fight';

// One fighter against a dummy that does not die, on a model of the server rules that its prayers depend on:
// - a prayer button toggles its prayer (skill_prayer/scripts/prayers/*.rs2) and turns the others of its group off
//   (prayer.rs2 prayer_deactivate_conflicting);
// - the server reads 5 inputs of a player in a tick and keeps the rest for the next tick (engine NetworkPlayer.ts
//   decodeIn, ClientGameProtCategory.USER_EVENT);
// - `lag` holds each input that many ticks more before the server can read it, as a late network write does;
// - the button of a prayer in `refuse` changes nothing, as for a Prayer level under the prayer's level.
// `guard` starts the prayer guard of the session (packages/core/src/bot/open.ts starts one in every session).
// `dieAt`: the fighter dies that many ticks into the fight, skulled (head icon 1). `prayers`: the prayers on at the
// start. `fight`: more fight options.
async function arena(o: { guard: boolean; lag?: number; ticks?: number; refuse?: number[]; dieAt?: number; prayers?: number[]; foe?: number; foeAt?: (tick: number) => number; pack?: number[]; fight?: Record<string, unknown> }) {
    const lag = o.lag ?? 0, ticks = o.ticks ?? 60;
    let tick = 10, dead = false;
    const active: boolean[] = new Array(15).fill(false);
    for (const p of o.prayers ?? []) active[p] = true;
    const inbox: { a: any; at: number }[] = [];
    const listeners = new Set<() => void>();
    const appearance = new Uint16Array(12);
    appearance[3] = (o.foe ?? 1231) + 512; // by default the dummy holds a dragon dagger: Protect from Melee is its overhead
    const client: any = {
        selfSlot: 7, var: { 300: 0, 301: 0, 172: 1 }, localPlayer: { headicons: 1 },
        players: [null, { headicons: 0, appearance, health: 99, totalHealth: 99 }],
        executeBotAction(a: any) { inbox.push({ a, at: tick }); return { success: true }; },
    };
    const state = (): any => ({
        tick,
        player: { worldX: 3094, worldZ: 3555, level: 0, combatLevel: 126, hp: 99, maxHp: 99, runEnergy: 100, lifeId: dead ? 2 : 1, isDead: false, animId: -1, combat: { inCombat: false, targetType: 'none', targetIndex: -1 } },
        skills: ['Attack', 'Strength', 'Defence', 'Hitpoints', 'Ranged', 'Magic', 'Prayer'].map(name => ({ name, level: 99, baseLevel: 99 })),
        prayers: { prayerPoints: 99, prayerLevel: 99, activePrayers: [...active] },
        inventory: [...(o.pack ?? []).map((id, i) => ({ slot: 5 + i, id, name: 'Rune', count: 20, optionsWithIndex: [] })), { slot: 0, id: 385, name: 'Shark', count: 1, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] }, { slot: 1, id: 1381, name: 'Staff of air', count: 1, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] }],
        equipment: [{ slot: 3, id: 1231, name: 'Dragon dagger(p)', count: 1, optionsWithIndex: [] }],
        nearbyPlayers: [{ index: 1, name: 'Dummy', combatLevel: 126, x: 3095, z: 3555, distance: 1 }],
        nearbyNpcs: [], combatEvents: [], gameMessages: [],
        dialog: { isOpen: false }, interface: { isOpen: false }, bank: { isOpen: false }, shop: { isOpen: false }, modalOpen: false,
    });
    let published = state();
    // The SDK calls go through the client, where the prayer guard watches every input of the script.
    const send = (a: any) => client.executeBotAction({ ...a, reason: 'SDK' });
    const session: any = {
        name: 'Fighter', client, tick: () => tick, ended: new Promise(() => {}),
        onTick(cb: () => void) { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async (a: any) => client.executeBotAction(a),
        sdk: {
            getState: () => published,
            sendTogglePrayer: (prayerIndex: number) => send({ type: 'togglePrayer', prayerIndex }),
            sendInteractPlayer: (playerIndex: number, optionIndex: number) => send({ type: 'interactPlayer', playerIndex, optionIndex }),
            sendSpellOnPlayer: (playerIndex: number, spell: number) => send({ type: 'spellOnPlayer', playerIndex, spell }),
            sendUseItem: (slot: number, optionIndex: number) => send({ type: 'useInventoryItem', slot, optionIndex }),
            sendClickComponent: (componentId: number) => send({ type: 'clickComponent', componentId }),
            sendWalk: (x: number, z: number) => send({ type: 'walkTo', x, z }),
            sendSetCombatStyle: (style: number) => send({ type: 'setCombatStyle', style }),
        },
    };
    const guard = o.guard ? startPrayerGuard(session, { protect: false }) : null;
    const logs: string[] = [];
    const read1: { type: string; slot?: number; tick: number }[] = [], overheads = new Set<number>();
    let done = false, itemOff = 0, counted = 0;
    const fight = fightPlayer(session, 'Dummy', { kit: { melee: [1231] }, rotation: ['melee'], prayerFlick: false, freeze: false, cap: ticks, log: l => logs.push(l), ...o.fight })
        .finally(() => { done = true; });
    const start = tick, prayed: (number | null)[] = [];
    while (!done) {
        // The server's tick: 5 inputs that it can read, in the order they came.
        let read = 0;
        for (let i = 0; i < inbox.length && read < 5;) {
            if (inbox[i]!.at + lag >= tick) { i++; continue; }
            const { a } = inbox.splice(i, 1)[0]!;
            read++;
            read1.push({ type: a.type, slot: a.slot, tick });
            if (a.type !== 'togglePrayer' || o.refuse?.includes(a.prayerIndex)) continue;
            active[a.prayerIndex] = !active[a.prayerIndex];
            if (active[a.prayerIndex]) for (const group of [[0, 3, 9], [1, 4, 10], [2, 5, 11], [12, 13, 14]]) if (group.includes(a.prayerIndex)) for (const g of group) if (g !== a.prayerIndex) active[g] = false;
        }
        tick++;
        if (o.dieAt !== undefined && tick - start >= o.dieAt) dead = true;
        if (o.foeAt) appearance[3] = o.foeAt(tick - start) + 512;
        published = state();
        prayed.push([PRAYER.magic, PRAYER.missiles, PRAYER.melee].find(p => active[p]) ?? null);
        // After 4 ticks of set-up, each tick of the fight should hold Protect Item.
        if (tick - start > 4) { counted++; if (!active[PRAYER.item]) itemOff++; }
        if (tick - start > 6) for (const p of [PRAYER.magic, PRAYER.missiles, PRAYER.melee]) if (active[p]) overheads.add(p);
        for (const cb of [...listeners]) cb();
        await new Promise(r => setTimeout(r, 0));
    }
    return { read: read1, prayed, overheads: [...overheads], res: await fight, itemOff, counted, logs, guard: guard?.stats() };
}

test('with one sender and no late input, Protect Item stays on', async () => {
    const r = await arena({ guard: false });
    expect(r.counted).toBeGreaterThan(40);
    expect(r.itemOff).toBe(0);
});

test('the prayer guard of the session sends no prayer input during a fight, so Protect Item stays on', async () => {
    const r = await arena({ guard: true });
    expect(r.counted).toBeGreaterThan(40);
    expect(r.itemOff).toBe(0);
});

test('an escaping run still holds Protect Item and overhead prayers before walking out', async () => {
    const r = await arena({ guard: true, prayers: [PRAYER.item, PRAYER.steelSkin, PRAYER.melee], ticks: 30, fight: { flee: true } });
    expect(r.logs.some(l => /walks out of the Wilderness/.test(l))).toBe(true);
    expect(r.itemOff).toBe(0);
    expect(r.guard!.flicks).toBe(0);
});

test('deep-Wilderness escape activates Protect Item, drinks emergency prayer restore, switches overhead, and gates glory teleport on karambwan delay', async () => {
    let tick = 10;
    let worldZ = 3760; // Wilderness level 30+ (above Edgeville glory limit, then drops <= 30 after walk)
    let hp = 20;
    let prayerPoints = 3; // Triggers emergency prayer restore during escape
    const active: boolean[] = new Array(15).fill(false);
    const actions: any[] = [];
    let perTickActions = 0;
    const listeners = new Set<() => void>();
    const appearance = new Uint16Array(12);
    appearance[3] = 1387 + 512; // Staff of fire (rev-289) -> mage threat -> Protect from Magic
    let dialogOpen = false;
    let inv = [
        { slot: 0, id: 2434, name: 'Prayer potion(4)', count: 1, optionsWithIndex: [{ text: 'Drink', opIndex: 1 }] },
        { slot: 1, id: 1712, name: 'Amulet of glory(4)', count: 1, optionsWithIndex: [{ text: 'Rub', opIndex: 4 }] },
        { slot: 2, id: 3144, name: 'Cooked karambwan', count: 1, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] },
    ];
    const client: any = {
        selfSlot: 7, var: { 300: 0, 301: 0, 172: 1 }, localPlayer: { headicons: 0 },
        players: [null, { headicons: 0, appearance, health: 99, totalHealth: 99 }],
        executeBotAction(a: any) {
            perTickActions++;
            actions.push({ tick, ...a });
            // Each prayer click, meal, potion and walk closes the choice of the glory on the server (if_close, clearPendingAction).
            const asked = dialogOpen;
            if (a.type !== 'clickDialogOption') dialogOpen = false;
            if (a.type === 'togglePrayer') active[a.prayerIndex] = !active[a.prayerIndex];
            if (a.type === 'useInventoryItem' && a.slot === 0) prayerPoints = 35;
            if (a.type === 'useInventoryItem' && a.slot === 1) dialogOpen = true;
            if (a.type === 'useInventoryItem' && a.slot === 2) {
                inv = inv.filter(i => i.slot !== 2);
                hp = 38;
            }
            if (a.type === 'clickDialogOption' && asked) {
                dialogOpen = false;
                worldZ = 3087; // Teleported to Edgeville
            }
            if (a.type === 'walkTo' && worldZ > 3750) worldZ = 3752; // Walked down into Wildy <= 30
            return { success: true };
        },
    };
    const state = () => ({
        tick,
        player: { worldX: 3094, worldZ, level: 0, combatLevel: 126, hp, maxHp: 99, runEnergy: 100, lifeId: 1, isDead: false, animId: 1979, combat: { inCombat: true, targetType: 'player', targetIndex: 1 } },
        skills: ['Attack', 'Strength', 'Defence', 'Hitpoints', 'Ranged', 'Magic', 'Prayer'].map(name => ({ name, level: 99, baseLevel: 99 })),
        prayers: { prayerPoints, prayerLevel: 99, activePrayers: [...active] },
        inventory: inv,
        equipment: [{ slot: 3, id: 1231, name: 'Dragon dagger(p)', count: 1, optionsWithIndex: [] }],
        nearbyPlayers: [{ index: 1, name: 'MageThreat', combatLevel: 126, x: 3095, z: worldZ, distance: 1 }],
        nearbyNpcs: [], combatEvents: [], gameMessages: [],
        dialog: dialogOpen
            ? { isOpen: true, isWaiting: false, options: [{ index: 1, text: 'Edgeville' }] }
            : { isOpen: false },
        interface: { isOpen: false }, bank: { isOpen: false }, shop: { isOpen: false }, modalOpen: false,
    });
    const send = (a: any) => client.executeBotAction({ ...a, reason: 'SDK' });
    const session: any = {
        name: 'Escaper', client, tick: () => tick, ended: new Promise(() => {}),
        onTick(cb: () => void) { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async (a: any) => client.executeBotAction(a),
        sdk: {
            getState: state,
            sendTogglePrayer: (prayerIndex: number) => send({ type: 'togglePrayer', prayerIndex }),
            sendInteractPlayer: (playerIndex: number, optionIndex: number) => send({ type: 'interactPlayer', playerIndex, optionIndex }),
            sendSpellOnPlayer: (playerIndex: number, spell: number) => send({ type: 'spellOnPlayer', playerIndex, spell }),
            sendUseItem: (slot: number, optionIndex: number) => send({ type: 'useInventoryItem', slot, optionIndex }),
            sendClickComponent: (componentId: number) => send({ type: 'clickComponent', componentId }),
            sendWalk: (x: number, z: number) => send({ type: 'walkTo', x, z }),
            sendSetCombatStyle: (style: number) => send({ type: 'setCombatStyle', style }),
            clickDialogByText: async (re: RegExp) => re.test('Edgeville') ? send({ type: 'clickDialogOption', optionIndex: 1 }) : { success: false },
        },
    };
    const logs: string[] = [];
    let maxEventsPerTick = 0;
    let done = false;
    const p = fightPlayer(session, 'MageThreat', {
        kit: { melee: [1231] },
        rotation: ['melee'],
        eatAt: 45,
        flee: true,
        cap: 20,
        log: l => logs.push(l),
    }).finally(() => { done = true; });
    while (!done) {
        maxEventsPerTick = Math.max(maxEventsPerTick, perTickActions);
        perTickActions = 0;
        tick++;
        for (const cb of [...listeners]) cb();
        await new Promise(r => setTimeout(r, 0));
    }
    const res = await p;
    expect(res.outcome).toBe('escaped');
    expect(active[PRAYER.item]).toBe(true);
    expect(prayerPoints).toBe(35);
    expect(actions.some(a => a.type === 'togglePrayer' && a.prayerIndex === PRAYER.magic)).toBe(true);
    // Karambwan ate on first escape tick -> glory rub & Edgeville click waited until after delayedUntil, and <=5 actions/tick.
    const eatTick = actions.find(a => a.type === 'useInventoryItem' && a.slot === 2)?.tick ?? 0;
    const rubTick = actions.find(a => a.type === 'useInventoryItem' && a.slot === 1)?.tick ?? 999;
    expect(rubTick).toBeGreaterThanOrEqual(eatTick + 4);
    // The first rub is answered: no other click comes before the choice in its tick, and the prayers of the rub tick stay on.
    expect(actions.filter(a => a.type === 'useInventoryItem' && a.slot === 1)).toHaveLength(1);
    expect(actions.at(-1)).toMatchObject({ tick: rubTick + 1, type: 'clickDialogOption' });
    expect(maxEventsPerTick).toBeLessThanOrEqual(5);
});

test('a prayer input that the server reads a tick late is not sent again, so Protect Item stays on', async () => {
    const r = await arena({ guard: false, lag: 1 });
    expect(r.counted).toBeGreaterThan(40);
    expect(r.itemOff).toBe(0);
});

test('the death line counts the kept items from the Protect Item varp, not from the choice of the loop', async () => {
    // The loop wants Protect Item, but its button changes nothing: a skulled death keeps 0 items.
    const off = await arena({ guard: false, refuse: [PRAYER.item], dieAt: 20 });
    expect(off.res.outcome).toBe('died');
    expect(off.logs.find(l => l.startsWith('PK died'))).toMatch(/ skull=1 keeps=0 /);
    const on = await arena({ guard: false, dieAt: 20 });
    expect(on.logs.find(l => l.startsWith('PK died'))).toMatch(/ skull=1 keeps=1 /);
});

// The ticks from each decoy to the attack before it. The dummy fixture wields nothing, so each cycle shows the decoy once.
const decoyLags = (read: { type: string; slot?: number; tick: number }[]) => read.filter(a => a.type === 'useInventoryItem' && a.slot === 1)
    .map(d => d.tick - Math.max(...read.filter(a => a.type === 'interactPlayer' && a.tick <= d.tick).map(a => a.tick)));

test('fakieSwitch shows the staff in the first free cooldown tick, and fakieLast only in the last one', async () => {
    const kit = { melee: [1231], magic: [1381] }, base = { kit, rotation: ['melee'], fakieSwitch: 'magic' };
    const early = decoyLags((await arena({ guard: false, fight: base })).read), last = decoyLags((await arena({ guard: false, fight: { ...base, fakieLast: true } })).read);
    expect(early.length).toBeGreaterThan(5);
    expect(new Set(early)).toEqual(new Set([1]));
    expect(last.length).toBeGreaterThan(5);
    expect(new Set(last)).toEqual(new Set([3]));
});

test('contactMelee holds Protect from Melee at an adjacent opponent that shows a staff', async () => {
    expect((await arena({ guard: false, foe: 1381 })).overheads).toEqual([PRAYER.magic]);
    expect((await arena({ guard: false, foe: 1381, fight: { contactMelee: true } })).overheads).toEqual([PRAYER.melee]);
    // A bow at contact still gets Protect from Missiles.
    expect((await arena({ guard: false, foe: 861, fight: { contactMelee: true } })).overheads).toEqual([PRAYER.missiles]);
});

test("contactMelee 'read' waits for one decoy, and follows the staff of an opponent that casts", async () => {
    // A staff for the one tick before each melee hit, from tick 20 on.
    const decoy = (t: number) => (t >= 20 && t % 4 === 3 ? 1381 : 1231);
    const magicTicks = (r: { prayed: (number | null)[] }) => r.prayed.flatMap((p, t) => (p === PRAYER.magic ? [t] : []));
    const off = magicTicks(await arena({ guard: false, foeAt: decoy })), read = magicTicks(await arena({ guard: false, foeAt: decoy, fight: { contactMelee: 'read' } }));
    expect(off.length).toBeGreaterThan(5);
    expect(read).toEqual(off.slice(0, 1));
    // A caster wears the staff for the whole cooldown of its spell: no decoy, so the prayers are those without the option.
    const caster = (t: number) => (t % 9 < 5 ? 1381 : 1231);
    expect((await arena({ guard: false, foeAt: caster, fight: { contactMelee: 'read' } })).prayed).toEqual((await arena({ guard: false, foeAt: caster })).prayed);
});

test('teleBlockShare: a member casts no Tele Block while another one of its group has one on the way or on the target', async () => {
    const pack = [563, 562, 560], casts = (r: { read: { type: string }[] }) => r.read.filter(a => a.type === 'spellOnPlayer').length;
    const share = { clock: () => 0, until: 1 };
    expect(casts(await arena({ guard: false, pack, fight: { teleBlock: true, teleBlockShare: share } }))).toBe(0);
    share.until = 0;
    // The clock stands still, so the first cast closes the share for the rest of the fight.
    expect(casts(await arena({ guard: false, pack, fight: { teleBlock: true, teleBlockShare: share } }))).toBe(1);
    expect(share.until).toBe(3);
    expect(casts(await arena({ guard: false, pack, fight: { teleBlock: true } }))).toBeGreaterThan(1);
});
