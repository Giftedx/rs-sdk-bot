import { expect, test } from 'bun:test';
import { BotSDK } from '../../../vendor/rs-sdk/sdk/index';
import { createShim } from '../src/inprocess';
import { createLandingHold, landingHoldTable, locOpKey } from '../src/landing-hold';

const TABLE = { '2893:1': { delay: 0 }, '2919:1': { delay: 2 }, '3522:1': { delay: 2, free: true as const } };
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

test('dialogue, interface and prayer input is never held', () => {
    const h = createLandingHold(TABLE);
    h.sent(plant, 10);
    h.tick(11, true, true);
    for (const type of ['clickDialogOption', 'closeModal', 'togglePrayer', 'clickComponent', 'say']) expect(h.readyAt({ type }, 11)).toBe(11);
    expect(locOpKey({ type: 'useItemOnLoc', locId: 2276 })).toBe('2276:u');
    expect(locOpKey({ type: 'spellOnLoc', locId: 9 })).toBe('9:t');
    expect(locOpKey({ type: 'interactNpc', locId: 9 })).toBeNull();
});

test('the committed table holds after the Legends belt and boulders and not after a ladder', () => {
    const t = landingHoldTable();
    expect(t['2892:1']).toMatchObject({ delay: 0 });
    expect(t['2893:1']).toMatchObject({ delay: 0 });
    for (const id of [2919, 2920, 2921]) expect(t[`${id}:1`]).toMatchObject({ delay: 2 });
    expect(t['2276:u']).toMatchObject({ delay: 1 });
    expect(t['1747:1']).toBeUndefined(); // ladder: p_delay(0) comes before p_telejump (ladders.rs2 climb_ladder)
});

function fixture() {
    let pos = { worldX: 2816, worldZ: 2936, level: 0 };
    let onTick: (() => void) | null = null;
    const sent: [number, string][] = [];
    const localPlayer = { teleport(_jump: boolean, _x: number, _z: number) {} };
    const client: any = {
        localPlayer,
        collectBotState: (tick: number) => ({ tick, inGame: true, player: { ...pos }, skills: [], inventory: [], gameMessages: [] }),
        executeBotAction: (a: { type: string }) => { sent.push([shim.tick(), a.type]); return { success: true }; },
        setOnGameTickCallback: (cb: (() => void) | null) => { onTick = cb; },
    };
    const sdk = new BotSDK({ botUsername: 'landingfixture', password: 'fixture', autoLaunchBrowser: false, autoReconnect: false } as any);
    const shim = createShim(client, sdk);
    shim.start();
    const land = (dz: number) => { localPlayer.teleport(false, 0, 0); pos = { ...pos, worldZ: pos.worldZ + dz }; onTick!(); };
    return { shim, sent, tick: () => onTick!(), land };
}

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
