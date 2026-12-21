import { expect, test } from 'bun:test';
import { BotSDK } from '../../../vendor/rs-sdk/sdk/index';
import { createShim } from '../src/inprocess';
import { createLandingHold, delayedModalTable, landingHoldTable, locOpKey, messageHoldDelay, messageHoldTable, messageMatchers, npcOpKey } from '../src/landing-hold';

const TABLE = {
    '2893:1': { delay: 0, dialogFree: true as const },
    '2919:1': { delay: 2 },
    '3522:1': { delay: 2, free: true as const },
    '2902:1': { dialogDelay: 4 },
};
const plant: any = { type: 'interactLoc', locId: 2893, x: 2816, z: 2939, optionIndex: 1, reason: 'test' };

test('a click after a listed loc op lands waits to the landing tick + 1 + the script delay', () => {
    // Live HaggisIron plan-61, ticks 151-156: the plant click, then the landing at 155. The click sent at 155 was dropped.
    const h = createLandingHold(TABLE);
    h.sent(plant, 151);
    for (let t = 152; t < 155; t++) h.tick(t, false, false);
    h.tick(155, true, true);
    expect(h.readyAt(plant, 155)).toBe(156);
    expect(h.readyAt({ type: 'walkTo' }, 155)).toBe(156);
    expect(h.readyAt(plant, 156)).toBe(156);
    // A boulder (quest_legends.rs2:549-552, p_delay(2)) holds 3 ticks.
    const b = createLandingHold(TABLE);
    b.sent({ type: 'interactLoc', locId: 2919, optionIndex: 1 }, 70);
    b.tick(74, true, true);
    expect(b.readyAt(plant, 74)).toBe(77);
});

test('no hold without a listed, armed loc op and a teleport that moved the player', () => {
    const ladder = createLandingHold(TABLE);
    ladder.sent({ type: 'interactLoc', locId: 1747, optionIndex: 1 }, 10);
    ladder.tick(12, true, true);
    expect(ladder.readyAt(plant, 12)).toBe(12);
    // The druid jump has a path that lands with no delay: the bot cannot tell which path ran.
    const free = createLandingHold(TABLE);
    free.sent({ type: 'interactLoc', locId: 3522, optionIndex: 1 }, 10);
    free.tick(12, true, true);
    expect(free.readyAt(plant, 12)).toBe(12);
    // A map rebuild places the player by op 3 on the same tile; a walk step moves it with no teleport.
    const still = createLandingHold(TABLE);
    still.sent(plant, 10);
    still.tick(11, true, false);
    still.tick(12, false, true);
    expect(still.readyAt(plant, 12)).toBe(12);
    // Another click ends the op, and an op left too long is not armed.
    const other = createLandingHold(TABLE);
    other.sent(plant, 10);
    other.sent({ type: 'interactNpc', npcIndex: 4, optionIndex: 2 }, 11);
    other.tick(12, true, true);
    expect(other.readyAt(plant, 12)).toBe(12);
    const late = createLandingHold(TABLE);
    late.sent(plant, 10);
    late.tick(41, true, true);
    expect(late.readyAt(plant, 41)).toBe(41);
});

test('a dialogue after the op picks the dialogue kind of path, and a repeat click keeps it', () => {
    // Live HaggisIron plan-61, ticks 958-975: the cave rock asks to crawl (quest_legends.rs2:337-341), the bot answers,
    // clicks the rock again in the delay, and lands at 970. The script holds p_delay(1) + p_delay(2): clicks before 975 drop.
    const rock = { type: 'interactLoc', locId: 2902, optionIndex: 1 };
    const h = createLandingHold(TABLE);
    h.sent(rock, 958);
    h.tick(960, false, false, true);
    h.tick(963, false, false, false);
    h.sent(rock, 967);
    h.tick(970, true, true, false);
    expect(h.readyAt(plant, 970)).toBe(975);
    // With no dialogue the rock has no path that moves: no hold.
    const direct = createLandingHold(TABLE);
    direct.sent(rock, 958);
    direct.tick(970, true, true);
    expect(direct.readyAt(plant, 970)).toBe(970);
    // The plant's dialogue path (the jungle escape) can land with no delay: no hold after a dialogue.
    const escape = createLandingHold(TABLE);
    escape.sent(plant, 10);
    escape.tick(11, false, false, true);
    escape.tick(13, true, true);
    expect(escape.readyAt(plant, 13)).toBe(13);
});

test('dialogue, interface and prayer input is never held', () => {
    const h = createLandingHold(TABLE);
    h.sent(plant, 10);
    h.tick(11, true, true);
    for (const type of ['clickDialogOption', 'closeModal', 'togglePrayer', 'clickComponent', 'say']) expect(h.readyAt({ type }, 11)).toBe(11);
    expect(locOpKey({ type: 'useItemOnLoc', locId: 2276 })).toBe('2276:u');
    expect(locOpKey({ type: 'spellOnLoc', locId: 9 })).toBe('9:t');
    expect(locOpKey({ type: 'interactNpc', locId: 9 })).toBeNull();
});

test('the committed table matches the holds seen in the live tick records', () => {
    const t = landingHoldTable();
    expect(t['2892:1']).toMatchObject({ delay: 0 });
    expect(t['2893:1']).toMatchObject({ delay: 0 });
    for (const id of [2919, 2920, 2921]) expect(t[`${id}:1`]).toMatchObject({ delay: 2 });
    expect(t['2902:1']).toMatchObject({ dialogDelay: 4 }); // cave rock: accepted at landing + 5
    expect(t['2276:u']).toMatchObject({ delay: 2 }); // rope swing: p_exactmove, then accepted at landing + 3
    expect(t['2882:1']).toMatchObject({ dialogDelay: 0 }); // toll gate: accepted at landing + 1
    expect(t['2438:1']).toMatchObject({ delay: 0, dialogDelay: 0 }); // shipyard gate left: open_shipyard_gate p_delay(0)
    expect(t['2439:1']).toMatchObject({ delay: 0, dialogDelay: 0 }); // shipyard gate right: open_shipyard_gate p_delay(0)
    expect(t['npc:925:1']).toMatchObject({ dialogDelay: 0 }); // borderguard1: accepted at landing + 1
    expect(t['npc:926:1']).toMatchObject({ dialogDelay: 0 }); // borderguard2: accepted at landing + 1
    expect(t['npc:1419:1']).toMatchObject({ dialogDelay: 0 }); // mm_lumdo: accepted at landing + 1
    expect(t['npc:1462:1']).toMatchObject({ dialogDelay: 0 }); // mm_elder_guard_2: accepted at landing + 1
    expect(t['190:1']).toMatchObject({ delay: 0 }); // gnome gate: its forcemove ends with p_delay(0)
    expect(t['1747:1']).toBeUndefined(); // ladder: p_delay(0) comes before p_telejump (ladders.rs2 climb_ladder)
});

function fixture(opts?: { npc?: Record<number, { type?: { id?: number } }>; dialogOpen?: () => boolean; statXP?: number[]; mainModalId?: () => number; inventory?: () => any[] }) {
    let pos = { worldX: 2816, worldZ: 2936, level: 0 };
    let onTick: (() => void) | null = null;
    const sent: [number, string][] = [];
    const acks: number[] = [];
    const localPlayer = { teleport(_jump: boolean, _x: number, _z: number) {} };
    const client: any = {
        localPlayer,
        npc: opts?.npc ?? {},
        ...(opts?.statXP ? { statXP: opts.statXP } : {}),
        get mainModalId() { return opts?.mainModalId ? opts.mainModalId() : -1; },
        flush() {},
        writeOpcode() { acks.push(shim.tick()); },
        collectBotState: (tick: number) => ({
            tick, inGame: true, player: { ...pos }, skills: [], inventory: opts?.inventory ? opts.inventory() : [], gameMessages: [],
            ...(opts?.dialogOpen ? { dialog: { isOpen: opts.dialogOpen() } } : {}),
        }),
        executeBotAction: (a: { type: string }) => { sent.push([shim.tick(), a.type]); return { success: true }; },
        setOnGameTickCallback: (cb: (() => void) | null) => { onTick = cb; },
    };
    const sdk = new BotSDK({ botUsername: 'landingfixture', password: 'fixture', autoLaunchBrowser: false, autoReconnect: false } as any);
    const shim = createShim(client, sdk);
    shim.start();
    const land = (dz: number) => { localPlayer.teleport(false, 0, 0); pos = { ...pos, worldZ: pos.worldZ + dz }; onTick!(); };
    return { shim, sdk, sent, acks, tick: () => onTick!(), land };
}

test('the practice clock acknowledges a queued landing wait without sending the walk early', async () => {
    const old = process.env.SIM_LOCKSTEP;
    process.env.SIM_LOCKSTEP = '1';
    const f = fixture();
    try {
        await f.shim.direct(plant);
        f.tick();
        f.land(2);
        const walk = f.sdk.sendWalk(2816, 2941);
        // Allow microtasks and the normal acknowledgement turn, without advancing the game clock.
        await new Promise<void>(resolve => setImmediate(() => setImmediate(resolve)));
        expect(f.sent).toEqual([[0, 'interactLoc']]);
        expect(f.acks).toContain(2);
        f.tick();
        await walk;
        expect(f.sent).toEqual([[0, 'interactLoc'], [3, 'walkTo']]);
    } finally {
        f.shim.stop('done');
        if (old === undefined) delete process.env.SIM_LOCKSTEP; else process.env.SIM_LOCKSTEP = old;
    }
});

test('the shim holds a direct click in the landing tick and sends it in the next tick', async () => {
    const f = fixture();
    try {
        await f.shim.direct(plant);
        f.tick();
        f.land(2);
        expect(f.shim.tick()).toBe(2);
        const next = f.shim.direct({ ...plant, locId: 2892, z: 2941 });
        await Promise.resolve();
        expect(f.sent).toEqual([[0, 'interactLoc']]);
        f.tick();
        await next;
        expect(f.sent).toEqual([[0, 'interactLoc'], [3, 'interactLoc']]);
        // The prayer that a guard sends in the landing tick is not held.
        f.land(2);
        await f.shim.direct({ type: 'togglePrayer', prayer: 'protect_from_melee' } as any);
        expect(f.sent.at(-1)).toEqual([4, 'togglePrayer']);
    } finally { f.shim.stop('fixture-ended'); }
});

test('a stop releases a held click without sending it', async () => {
    const f = fixture();
    await f.shim.direct(plant);
    f.tick();
    f.land(2);
    const held = f.shim.direct({ ...plant, locId: 2892 });
    f.shim.stop('fixture-ended');
    expect(await held).toMatchObject({ success: false, message: 'session stopped' });
    expect(f.sent).toEqual([[0, 'interactLoc']]);
});

test('a click after a listed last game message waits to the message tick + 1 + the script delay', () => {
    // Route chain 50304550294 seed 8, Shilo Village: the dig printed its last message at 26746 and ran p_delay(1); the
    // candle used on the fissure in that tick was dropped.
    const crawl = 'You might just be able to crawl through it...';
    const MESSAGES = { [crawl]: { delay: 1 }, 'You find <tostring($n)> coins.': { delay: 2 } };
    const candle = { type: 'useItemOnLoc', locId: 2218, x: 2921, z: 2999 };
    const h = createLandingHold({}, MESSAGES);
    h.sent({ type: 'useItemOnLoc', locId: 2217, x: 2921, z: 2999 }, 26738);
    h.tick(26746, false, false, false, [crawl]);
    expect(h.readyAt(candle, 26746)).toBe(26748);
    expect(h.readyAt(candle, 26748)).toBe(26748);
    expect(h.readyAt({ type: 'clickDialogOption' }, 26746)).toBe(26746);
    // A computed part of the text matches any text.
    const c = createLandingHold({}, MESSAGES);
    c.sent(candle, 10);
    c.tick(11, false, false, false, ['You find 25 coins.']);
    expect(c.readyAt(candle, 11)).toBe(14);
    // A message long after the bot's last op is not its script's: no hold.
    const late = createLandingHold({}, MESSAGES);
    late.sent(candle, 10);
    late.tick(100, false, false, false, [crawl]);
    expect(late.readyAt(candle, 100)).toBe(100);
    expect(messageMatchers(MESSAGES)[0]!.re.test(`${crawl} extra`)).toBe(false);
    // The built table holds the Shilo fissure message, intermediate Biohazard pigeons/rope-ladder holds,
    // and pickpocket attempt/fail template holds.
    const built = messageHoldTable();
    expect(built[crawl]?.delay).toBe(1);
    expect(built['The pigeons fly towards the watch tower']?.delay).toBe(4);
    expect(built['You climb up the rope ladder...']?.delay).toBe(3);
    expect(built['You start digging...']?.delay).toBe(1);
    expect(built['You attempt to pick the <$pocket>.']?.delay).toBe(0);
    // Exact-map and template-regex paths both hold through createLandingHold.
    const live = createLandingHold({}, built);
    live.sent({ type: 'useInventoryItem', slot: 0 }, 100);
    live.tick(101, false, false, false, ['The pigeons fly towards the watch tower']);
    expect(live.readyAt({ type: 'walkTo' }, 101)).toBe(106);
    live.sent({ type: 'interactNpc', npcIndex: 5, optionIndex: 3 }, 110);
    live.tick(111, false, false, false, ["You attempt to pick the knight's pocket."]);
    expect(live.readyAt({ type: 'walkTo' }, 111)).toBe(112);
});

test('consecutive forcemove landings extend a held direct or queued walk until the final step clears', async () => {
    // Route chain 50644421306 s7: gnome_areagate (190:1) and mine_log_balance1 (2296:1) step 1 tile per tick with
    // p_delay(0). A walkTo queued on the penultimate tile waited 1 tick and fired into the final step's p_delay(0).
    const gate: any = { type: 'interactLoc', locId: 190, x: 2459, z: 3383, optionIndex: 1, reason: 'test' };
    const f = fixture();
    try {
        await f.shim.direct(gate);
        f.tick();
        f.land(1); // tick 2: penultimate forcemove step -> until = 3
        expect(f.shim.tick()).toBe(2);
        const directWalk = f.shim.direct({ type: 'walkTo', x: 2461, z: 3387, running: true, reason: 'test' } as any);
        await Promise.resolve();
        expect(f.sent).toEqual([[0, 'interactLoc']]);
        f.land(1); // tick 3: final forcemove step -> extends until = 4
        await Promise.resolve();
        expect(f.sent).toEqual([[0, 'interactLoc']]);
        f.tick(); // tick 4: delay cleared
        await directWalk;
        expect(f.sent).toEqual([[0, 'interactLoc'], [4, 'walkTo']]);
    } finally { f.shim.stop('fixture-ended'); }

    const q = fixture();
    try {
        await q.shim.direct(gate);
        q.tick();
        q.land(1); // tick 2 -> until = 3
        const queuedWalk = q.sdk.sendWalk(2461, 3387);
        await new Promise<void>(r => setImmediate(r));
        expect(q.sent).toEqual([[0, 'interactLoc']]);
        q.land(1); // tick 3 -> extends until = 4
        await new Promise<void>(r => setImmediate(r));
        expect(q.sent).toEqual([[0, 'interactLoc']]);
        q.tick(); // tick 4: delay cleared
        await queuedWalk;
        expect(q.sent).toEqual([[0, 'interactLoc'], [4, 'walkTo']]);
    } finally { q.shim.stop('fixture-ended'); }
});

test('npc ops arm landing holds via client npc type id and disarm on non-run interface clicks', async () => {
    expect(npcOpKey({ type: 'interactNpc', npcIndex: 7, optionIndex: 1 }, 925)).toBe('npc:925:1');
    expect(npcOpKey({ type: 'talkToNpc', npcIndex: 7 }, 925)).toBe('npc:925:1');
    expect(npcOpKey({ type: 'useItemOnNpc', npcIndex: 7 }, 925)).toBe('npc:925:u');
    expect(npcOpKey({ type: 'spellOnNpc', npcIndex: 7 }, 925)).toBe('npc:925:t');
    // Interface button click (e.g. Gnome Glider map) disarms an armed NPC op; run toggle (153) keeps it armed.
    const h = createLandingHold({ 'npc:170:1': { dialogDelay: 4 } });
    h.sent({ type: 'interactNpc', npcIndex: 3, optionIndex: 1 }, 10, 170);
    h.tick(11, false, false, true);
    h.sent({ type: 'clickComponent', componentId: 153 }, 12);
    h.tick(13, true, true, false);
    expect(h.readyAt({ type: 'walkTo' }, 13)).toBe(18);
    const g = createLandingHold({ 'npc:170:1': { dialogDelay: 4 } });
    g.sent({ type: 'interactNpc', npcIndex: 3, optionIndex: 1 }, 10, 170);
    g.tick(11, false, false, true);
    g.sent({ type: 'clickComponent', componentId: 3058 }, 12);
    g.tick(13, true, true, false);
    expect(g.readyAt({ type: 'walkTo' }, 13)).toBe(13);
    // Live Al Kharid borderguard1 (925): interactNpc -> dialog -> p_teleport + p_delay(0) holds walkTo 1 tick.
    let dlg = false;
    const f = fixture({ npc: { 42: { type: { id: 925 } } }, dialogOpen: () => dlg });
    try {
        await f.shim.direct({ type: 'interactNpc', npcIndex: 42, optionIndex: 1, reason: 'test' } as any);
        dlg = true;
        f.tick(); // tick 1: dialog open
        dlg = false;
        f.land(1); // tick 2: teleported through gate -> until = 3
        const walk = f.shim.direct({ type: 'walkTo', x: 3270, z: 3227, running: true, reason: 'test' } as any);
        await Promise.resolve();
        expect(f.sent).toEqual([[0, 'interactNpc']]);
        f.tick(); // tick 3: delay cleared
        await walk;
        expect(f.sent).toEqual([[0, 'interactNpc'], [3, 'walkTo']]);
    } finally { f.shim.stop('fixture-ended'); }
});

test('telegrab holds delayed actions for p_delay(1) (2 ticks) once Magic XP arrives', async () => {
    // Run 50670547089 s7 plan-38-craft-flax: telegrab.rs2:70-77 runs p_delay(2), ~give_spell_xp + obj_takeitem, then
    // p_delay(1). Walking on the XP/item tick sent 2 refused MoveClick|delayed per cast (108/seed on Entrana seaweed).
    const cast: any = { type: 'spellOnGroundItem', x: 2805, z: 3382, itemId: 401, spellComponent: 1168, reason: 'test' };
    const h = createLandingHold({});
    h.sent(cast, 56407, undefined, 100_000);
    for (let t = 56408; t <= 56410; t++) {
        h.tick(t, false, false, false, [], 100_000);
        expect(h.readyAt({ type: 'walkTo' }, t)).toBe(t);
    }
    // Tick 56411: p_delay(2) finishes -> ~give_spell_xp + obj_takeitem + p_delay(1) -> locked on 56411 & 56412, ready at 56413.
    h.tick(56411, false, false, false, [], 101_075);
    expect(h.readyAt({ type: 'walkTo' }, 56411)).toBe(56413);
    expect(h.readyAt({ type: 'walkTo' }, 56412)).toBe(56413);
    expect(h.readyAt({ type: 'walkTo' }, 56413)).toBe(56413);
    expect(h.readyAt({ type: 'togglePrayer' }, 56411)).toBe(56411);
    // Disarmed on another held action (e.g. walkTo cancels telegrab); no false hold if a later XP gain happens.
    const cancelled = createLandingHold({});
    cancelled.sent(cast, 10, undefined, 100_000);
    cancelled.sent({ type: 'walkTo', x: 2805, z: 3381 }, 11, undefined, 100_000);
    cancelled.tick(12, false, false, false, [], 101_075);
    expect(cancelled.readyAt({ type: 'walkTo' }, 12)).toBe(12);
    // End-to-end through createShim: queued sendSpellOnGroundItem + statXP[6] bump holds direct walkTo 2 ticks.
    const statXP = new Array(21).fill(0);
    statXP[6] = 100_000;
    const f = fixture({ statXP });
    try {
        await f.sdk.sendSpellOnGroundItem(2805, 3382, 401, 1168);
        f.tick(); // tick 1
        f.tick(); // tick 2
        f.tick(); // tick 3
        statXP[6] = 101_075;
        f.tick(); // tick 4: ~give_spell_xp + p_delay(1) -> until = 6
        const walk = f.shim.direct({ type: 'walkTo', x: 2809, z: 3387, running: true, reason: 'test' } as any);
        await Promise.resolve();
        expect(f.sent).toEqual([[0, 'spellOnGroundItem']]);
        f.tick(); // tick 5: still delayed
        await Promise.resolve();
        expect(f.sent).toEqual([[0, 'spellOnGroundItem']]);
        f.tick(); // tick 6: p_delay(1) cleared -> walkTo leaves now
        await walk;
        expect(f.sent).toEqual([[0, 'spellOnGroundItem'], [6, 'walkTo']]);
    } finally { f.shim.stop('fixture-ended'); }
});

test('delayed cutscene main modals (ship_journey, misc_shipjourney) hold world ops until if_close', async () => {
    // Run 50670547089 s7: misc_sailor.rs2 teleports then opens misc_shipjourney (11092) + p_delay(6) + if_close;
    // walkTo sent while mainModalId=11092 emitted 12 refused MoveClick|delayed across Miscellania/Rellekka.
    // Committed table includes the three non-interactive delaying sailing modals and excludes open-ended modals (inter_199).
    const modals = delayedModalTable();
    expect(modals.has(3281)).toBe(true);
    expect(modals.has(11092)).toBe(true);
    expect(modals.has(11902)).toBe(true);
    expect(modals.has(11104)).toBe(false);
    let modal = 11092;
    const f = fixture({ mainModalId: () => modal });
    try {
        f.tick(); // tick 1: mainModalId=11092 active
        const walk = f.shim.direct({ type: 'walkTo', x: 2629, z: 3686, running: true, reason: 'test' } as any);
        await Promise.resolve();
        expect(f.sent).toEqual([]);
        // Non-delayed inputs (prayers, dialogs) still pass through immediately while modal is open.
        await f.shim.direct({ type: 'togglePrayer', prayerIndex: 14, reason: 'test' } as any);
        expect(f.sent).toEqual([[1, 'togglePrayer']]);
        f.tick(); // tick 2: still sailing
        await Promise.resolve();
        expect(f.sent).toEqual([[1, 'togglePrayer']]);
        modal = -1;
        f.tick(); // tick 3: if_close cleared mainModalId -> walkTo releases immediately
        await walk;
        expect(f.sent).toEqual([[1, 'togglePrayer'], [3, 'walkTo']]);
    } finally { f.shim.stop('fixture-ended'); }
});

test('messageHoldDelay resolves mid-dialogue p_delay messages like Timfraku concentration', () => {
    expect(messageHoldDelay('Timfraku appears to concentrate very deeply.')).toBe(4);
    expect(messageHoldDelay('Nothing interesting happens.')).toBeUndefined();
});

test('queue cutscene message holds arm even >LANDING_ARM_TICKS after the last op while op messages stay bounded', () => {
    const built = messageHoldTable();
    expect(built['San Tojalon: Arrghhhhh']).toMatchObject({ delay: 1, queue: true });
    expect(built['Nezikchened: Haha hah ha ha ha ha....']).toMatchObject({ delay: 8, queue: true });
    expect(built['You go through the gate.']).toMatchObject({ delay: 1, queue: true });
    expect(built['You smear the doll of Iban in the poisoned blood...']).toMatchObject({ delay: 1, queue: true });
    // After a 50-tick boss fight (> LANDING_ARM_TICKS=30), a queue cutscene still holds, while an op message does not.
    const h = createLandingHold({}, built);
    h.sent({ type: 'interactNpc', npcIndex: 5, optionIndex: 2 }, 10);
    h.tick(100, false, false, false, ['San Tojalon: Arrghhhhh']);
    expect(h.readyAt({ type: 'walkTo' }, 100)).toBe(102);
    const opOnly = createLandingHold({}, built);
    opOnly.sent({ type: 'interactLoc', locId: 1, optionIndex: 1 }, 10);
    opOnly.tick(100, false, false, false, ['The pigeons fly towards the watch tower']);
    expect(opOnly.readyAt({ type: 'walkTo' }, 100)).toBe(100);
});

test('multi-menu jump(label) holds Dwarf Cannon repairs and excludes shared consume_messages.dbrow strings', () => {
    expect(messageHoldDelay('You use your tool kit and attempt to fix the pipe...')).toBe(2);
    expect(messageHoldDelay('After some tinkering you manage to fix it.')).toBe(2);
    expect(messageHoldDelay("It's too hard you fail to fix it.")).toBe(0);
    expect(messageHoldDelay('Oh dear you are...')).toBe(4);
    expect(messageHoldDelay('You eat the Karambwan.')).toBeUndefined();
    expect(messageHoldDelay('You drink the cocktail.')).toBeUndefined();
    expect(landingHoldTable()['npc:1407:1']).toMatchObject({ loc: 'mm_daero', dialogDelay: 4 });
});

test('OpHeld1 p_delay consumables hold subsequent delayed ops to exact unlock tick while keeping combo eats and prayers unheld', async () => {
    // Unit check: OpHeld1 p_delay(2) unlocks at T+4 (e.g. gnome food / karambwan); prayers & dialogs never held.
    const h = createLandingHold({}, {});
    h.sent({ type: 'useInventoryItem', slot: 0, optionIndex: 1 }, 23080, undefined, undefined, 4);
    expect(h.readyAt({ type: 'walkTo' }, 23080)).toBe(23084);
    expect(h.readyAt({ type: 'walkTo' }, 23083)).toBe(23084);
    expect(h.readyAt({ type: 'walkTo' }, 23084)).toBe(23084);
    expect(h.readyAt({ type: 'togglePrayer' }, 23080)).toBe(23080);

    // End-to-end shim check across gnome food (4t), potion (3t), bone bury (2t), plain food (0t), drop (0t), and combo eat.
    const inv = [
        { id: 329, slot: 0, count: 1, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }, { text: 'Drop', opIndex: 5 }] }, // Salmon (0t)
        { id: 2219, slot: 1, count: 1, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }, { text: 'Drop', opIndex: 5 }] }, // Worm batta (4t)
        { id: 2446, slot: 2, count: 1, optionsWithIndex: [{ text: 'Drink', opIndex: 1 }, { text: 'Empty', opIndex: 4 }] }, // Antipoison(4) (3t)
        { id: 526, slot: 3, count: 1, optionsWithIndex: [{ text: 'Bury', opIndex: 1 }, { text: 'Drop', opIndex: 5 }] }, // Bones (2t)
        { id: 3144, slot: 4, count: 1, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }, { text: 'Drop', opIndex: 5 }] }, // Cooked karambwan (4t)
    ];
    const f = fixture({ inventory: () => inv });
    try {
        f.tick(); // tick 1: publish initial inventory
        // Plain food (salmon) + drop of worm_batta do not p_delay: same-tick walkTo sends immediately.
        await f.shim.direct({ type: 'useInventoryItem', slot: 0, optionIndex: 1, reason: 'test' });
        await f.shim.direct({ type: 'useInventoryItem', slot: 1, optionIndex: 5, reason: 'test' });
        await f.shim.direct({ type: 'walkTo', x: 2803, z: 2720, running: true, reason: 'test' });
        expect(f.sent).toEqual([[1, 'useInventoryItem'], [1, 'useInventoryItem'], [1, 'walkTo']]);

        // Eating worm_batta at tick 2 holds same-tick walkTo until tick 6 (T+4), while togglePrayer fires immediately.
        f.tick(); // tick 2
        await f.shim.direct({ type: 'useInventoryItem', slot: 1, optionIndex: 1, reason: 'test' });
        const heldWalk = f.shim.direct({ type: 'walkTo', x: 2800, z: 2720, running: true, reason: 'test' });
        await f.shim.direct({ type: 'togglePrayer', prayerIndex: 14, reason: 'test' } as any);
        expect(f.sent.slice(3)).toEqual([[2, 'useInventoryItem'], [2, 'togglePrayer']]);
        f.tick(); f.tick(); f.tick(); // ticks 3, 4, 5: still held
        await Promise.resolve();
        expect(f.sent.slice(3)).toEqual([[2, 'useInventoryItem'], [2, 'togglePrayer']]);
        f.tick(); // tick 6: unlocks
        await heldWalk;
        expect(f.sent.at(-1)).toEqual([6, 'walkTo']);

        // Drinking antipoison(4) at tick 6 holds walkTo until tick 9 (T+3).
        await f.shim.direct({ type: 'useInventoryItem', slot: 2, optionIndex: 1, reason: 'test' });
        const potWalk = f.shim.direct({ type: 'walkTo', x: 2800, z: 2718, running: true, reason: 'test' });
        f.tick(); f.tick(); // ticks 7, 8
        await Promise.resolve();
        expect(f.sent.at(-1)).toEqual([6, 'useInventoryItem']);
        f.tick(); // tick 9
        await potWalk;
        expect(f.sent.at(-1)).toEqual([9, 'walkTo']);

        // Burying bones at tick 9 holds walkTo until tick 11 (T+2).
        await f.shim.direct({ type: 'useInventoryItem', slot: 3, optionIndex: 1, reason: 'test' });
        const buryWalk = f.shim.direct({ type: 'walkTo', x: 2800, z: 2716, running: true, reason: 'test' });
        f.tick(); // tick 10
        await Promise.resolve();
        expect(f.sent.at(-1)).toEqual([9, 'useInventoryItem']);
        f.tick(); // tick 11
        await buryWalk;
        expect(f.sent.at(-1)).toEqual([11, 'walkTo']);

        // Same-tick combo eat (salmon 0t then cooked karambwan 4t) both send on tick 11, then hold walkTo to tick 15.
        await f.shim.direct({ type: 'useInventoryItem', slot: 0, optionIndex: 1, reason: 'test' });
        await f.shim.direct({ type: 'useInventoryItem', slot: 4, optionIndex: 1, reason: 'test' });
        const comboWalk = f.shim.direct({ type: 'walkTo', x: 2800, z: 2714, running: true, reason: 'test' });
        expect(f.sent.slice(-2)).toEqual([[11, 'useInventoryItem'], [11, 'useInventoryItem']]);
        f.tick(); f.tick(); f.tick(); // ticks 12, 13, 14
        await Promise.resolve();
        expect(f.sent.at(-1)).toEqual([11, 'useInventoryItem']);
        f.tick(); // tick 15
        await comboWalk;
        expect(f.sent.at(-1)).toEqual([15, 'walkTo']);
    } finally { f.shim.stop('fixture-ended'); }
});
