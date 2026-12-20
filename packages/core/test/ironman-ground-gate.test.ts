import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
    GROUND_ITEM_OPCODES,
    REVEAL_LEDGER_FLAG,
    PUBLIC_GROUND_DECODER_FLAG,
    installIronmanGroundGate,
    isProtectedIronmanAccount,
} from '../src/ironman-ground-gate';
import { attachOwnKillLootGuard, canSessionLootGroundItem, guardGatedSession, ownKillLootGuardOf } from '../src/loot';
import { writeOpObjU } from '../src/op-obj-u';
import { ClientProt } from '../../../vendor/rs-sdk/server/webclient/src/io/ClientProt';

const OPOBJ3 = ClientProt.OPOBJ3;
const OPOBJU = ClientProt.OPOBJU;

// A lite client double: the executor calls the client's ground methods, which write the opcode (lite/actions.ts).
function makeGatedSession(state: any, opts: { gate?: boolean; account?: string } = {}) {
    let tick = state.tick ?? 100;
    const listeners = new Set<() => void>();
    const written: number[] = [];
    const payload: number[] = [];
    const client: any = {
        writeOpcode(op: number) { written.push(op); },
        out: { p2(v: number) { payload.push(v); } },
        flush() {},
        pickupGroundItem(x: number, z: number, id: number) { this.writeOpcode(OPOBJ3); this.out.p2(x); this.out.p2(z); this.out.p2(id); return { success: true }; },
        interactGroundItem(x: number, z: number, id: number) { this.writeOpcode(ClientProt.OPOBJ1); this.out.p2(x); this.out.p2(z); this.out.p2(id); return { success: true }; },
        spellOnGroundItem(x: number, z: number, id: number) { this.writeOpcode(ClientProt.OPOBJT); this.out.p2(x); this.out.p2(z); this.out.p2(id); return { success: true }; },
        executeBotAction(a: any) {
            if (a.type === 'pickupItem') return this.pickupGroundItem(a.x, a.z, a.itemId);
            if (a.type === 'interactGroundItem') return this.interactGroundItem(a.x, a.z, a.itemId, a.optionIndex ?? 1);
            if (a.type === 'spellOnGroundItem') return this.spellOnGroundItem(a.x, a.z, a.itemId, 1);
            return { success: true };
        },
    };
    const lines: string[] = [];
    if (opts.gate !== false) installIronmanGroundGate(client, { account: opts.account ?? 'HaggisIron', log: l => lines.push(l) });
    const session: any = {
        name: opts.account ?? 'HaggisIron',
        tick: () => tick,
        sdk: { getState: () => ({ ...state, tick }) },
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        direct: (a: unknown) => Promise.resolve(client.executeBotAction(a)),
        client,
        ended: new Promise(() => {}),
        step: (t?: number) => { tick = t ?? tick + 1; for (const cb of [...listeners]) cb(); },
    };
    return { session, client, written, payload, lines };
}

const me = { name: 'HaggisIron', worldX: 2935, worldZ: 9846, level: 0, combat: { targetType: 'none', targetIndex: -1 } };
const law = { id: 563, x: 2936, z: 9846, count: 1, reachable: true, distance: 1 };
const druid = (hp: number) => ({ index: 7, id: 181, tileX: 2936, tileZ: 9846, x: 2936, z: 9846, size: 1, hp });

let ledgerBefore: unknown;
let decoderBefore: unknown;
beforeEach(() => {
    decoderBefore = (globalThis as any)[PUBLIC_GROUND_DECODER_FLAG];
    (globalThis as any)[PUBLIC_GROUND_DECODER_FLAG] = true;
    ledgerBefore = (globalThis as any)[REVEAL_LEDGER_FLAG];
    (globalThis as any)[REVEAL_LEDGER_FLAG] = true;
});
afterEach(() => {
    (globalThis as any)[PUBLIC_GROUND_DECODER_FLAG] = decoderBefore;
    (globalThis as any)[REVEAL_LEDGER_FLAG] = ledgerBefore;
});

// Kills the druid at 2936,9846 through the session and puts its law rune on the tile.
async function ownKill(t: ReturnType<typeof makeGatedSession>, state: any, revealFirst = false) {
    state.nearbyNpcs = [druid(5)];
    t.session.step(100);
    await t.session.direct({ type: 'interactNpc', npcIndex: 7, optionIndex: 2 });
    state.player.combat = { targetType: 'npc', targetIndex: 7 };
    t.session.step(101);
    state.nearbyNpcs = [druid(0)];
    t.session.step(102);
    if (revealFirst) t.client.revealedGround = [{ x: law.x, z: law.z, level: 0, id: law.id, pid: 55 }];
    state.nearbyNpcs = [];
    state.player.combat = { targetType: 'none', targetIndex: -1 };
    state.groundItems = [law];
    t.session.step(104);
}

describe('Iron Man ground gate', () => {
    test('a gated session with no loot guard sends no ground packet by any path', async () => {
        const state: any = { player: { ...me }, nearbyNpcs: [], nearbyPlayers: [], groundItems: [law], inventory: [] };
        const t = makeGatedSession(state);
        expect(canSessionLootGroundItem(t.session, law)).toBe(false);
        const r: any = await t.session.direct({ type: 'pickupItem', x: law.x, z: law.z, itemId: law.id });
        expect(r.success).toBe(false);
        expect(r.reason).toBe('ironman_ground_gate');
        expect(() => t.client.writeOpcode(OPOBJ3)).toThrow(/IRONMAN_GROUND_GATE/);
        expect(writeOpObjU(t.client, { x: law.x, z: law.z, obj: law.id, useObj: 590, useSlot: 0 })).toBe(false);
        expect(t.written.filter(op => GROUND_ITEM_OPCODES.has(op))).toEqual([]);
        expect(t.lines.some(l => l.startsWith('IRONMAN_GROUND_REFUSED'))).toBe(true);
    });

    test('the own kill drop is taken and its packet names the item and tile', async () => {
        const state: any = { player: { ...me }, nearbyNpcs: [], nearbyPlayers: [], groundItems: [], inventory: [] };
        const t = makeGatedSession(state);
        attachOwnKillLootGuard(t.session, { log: () => {} });
        await ownKill(t, state);
        expect(canSessionLootGroundItem(t.session, law)).toBe(true);
        const r: any = await t.session.direct({ type: 'pickupItem', x: law.x, z: law.z, itemId: law.id });
        expect(r.success).toBe(true);
        expect(t.written).toEqual([OPOBJ3]);
        expect(t.payload).toEqual([law.x, law.z, law.id]);
        expect(t.lines.some(l => l.startsWith('IRONMAN_GROUND_OP'))).toBe(true);
    });

    test('a gated session outside the stage runner gets the loot guard and takes its own kill drop (mmtha0205 plan-19 Jonny)', async () => {
        const state: any = { player: { ...me }, nearbyNpcs: [], nearbyPlayers: [], groundItems: [], inventory: [] };
        const t = makeGatedSession(state, { account: 'mmtha0205' });
        expect(guardGatedSession(t.session, { log: () => {} })).toBe(true);
        const guard = ownKillLootGuardOf(t.session);
        // A second call, or the stage runner's own attach, keeps the guard that is there.
        expect(guardGatedSession(t.session, { log: () => {} })).toBe(false);
        expect(attachOwnKillLootGuard(t.session, { log: () => {} }).guard).toBe(guard!);
        await ownKill(t, state);
        expect(canSessionLootGroundItem(t.session, law)).toBe(true);
        const r: any = await t.session.direct({ type: 'pickupItem', x: law.x, z: law.z, itemId: law.id });
        expect(r.success).toBe(true);
        expect(t.written).toEqual([OPOBJ3]);
    });

    test('a session with no ground gate gets no guard from guardGatedSession', () => {
        const t = makeGatedSession({ player: { ...me }, nearbyNpcs: [], nearbyPlayers: [], groundItems: [], inventory: [] }, { gate: false });
        expect(guardGatedSession(t.session, { log: () => {} })).toBe(false);
        expect(ownKillLootGuardOf(t.session)).toBeUndefined();
    });

    test('a pile the client saw turn public on the own kill tile is refused (HaggisIron plan-50 ground_pickup)', async () => {
        const state: any = { player: { ...me }, nearbyNpcs: [], nearbyPlayers: [], groundItems: [], inventory: [] };
        const t = makeGatedSession(state);
        attachOwnKillLootGuard(t.session, { log: () => {} });
        await ownKill(t, state, true);
        expect(canSessionLootGroundItem(t.session, law)).toBe(false);
        const r: any = await t.session.direct({ type: 'pickupItem', x: law.x, z: law.z, itemId: law.id });
        expect(r.success).toBe(false);
        expect(t.written).toEqual([]);
    });

    for (const flag of [REVEAL_LEDGER_FLAG, PUBLIC_GROUND_DECODER_FLAG]) test(`without ${flag} the gated guard approves nothing`, async () => {
        (globalThis as any)[flag] = false;
        const state: any = { player: { ...me }, nearbyNpcs: [], nearbyPlayers: [], groundItems: [], inventory: [] };
        const t = makeGatedSession(state);
        attachOwnKillLootGuard(t.session, { log: () => {} });
        await ownKill(t, state);
        const r: any = await t.session.direct({ type: 'pickupItem', x: law.x, z: law.z, itemId: law.id });
        expect(r.success).toBe(false);
        expect(t.written).toEqual([]);
    });

    test('a stopped guard leaves the gate closed', async () => {
        const state: any = { player: { ...me }, nearbyNpcs: [], nearbyPlayers: [], groundItems: [], inventory: [] };
        const t = makeGatedSession(state);
        const handle = attachOwnKillLootGuard(t.session, { log: () => {} });
        await ownKill(t, state);
        handle.stop();
        const r: any = await t.session.direct({ type: 'pickupItem', x: law.x, z: law.z, itemId: law.id });
        expect(r.success).toBe(false);
        expect(t.written).toEqual([]);
    });

    test('an approval covers only its own item and tile', async () => {
        const state: any = { player: { ...me }, nearbyNpcs: [], nearbyPlayers: [], groundItems: [], inventory: [] };
        const t = makeGatedSession(state);
        attachOwnKillLootGuard(t.session, { log: () => {} });
        await ownKill(t, state);
        // A worker calls the client's ground method straight, past the bot action path.
        expect((t.client.pickupGroundItem(law.x, law.z, law.id) as any).success).toBe(false);
        expect(t.written).toEqual([]);
    });

    test('a raw use-on-ground packet goes out only for a pile the guard calls own', async () => {
        const state: any = { player: { ...me }, nearbyNpcs: [], nearbyPlayers: [], groundItems: [], inventory: [] };
        const t = makeGatedSession(state);
        attachOwnKillLootGuard(t.session, { log: () => {} });
        await ownKill(t, state);
        const foreign = { id: 1511, x: 2940, z: 9846 };
        state.groundItems = [law, { ...foreign, reachable: true, distance: 5 }];
        t.session.step(105);
        expect(writeOpObjU(t.client, { x: foreign.x, z: foreign.z, obj: foreign.id, useObj: 590, useSlot: 0 })).toBe(false);
        expect(writeOpObjU(t.client, { x: law.x, z: law.z, obj: law.id, useObj: 590, useSlot: 0 })).toBe(true);
        expect(t.written).toEqual([OPOBJU]);
    });

    test('an ungated session keeps the guard\'s normal answers', async () => {
        const state: any = { player: { ...me, name: 'Fisher' }, nearbyNpcs: [], nearbyPlayers: [], groundItems: [law], inventory: [] };
        const t = makeGatedSession(state, { gate: false, account: 'Fisher' });
        expect(canSessionLootGroundItem(t.session, law)).toBe(true);
        const r: any = await t.session.direct({ type: 'pickupItem', x: law.x, z: law.z, itemId: law.id });
        expect(r.success).toBe(true);
    });
});

describe('protected Iron Man accounts', () => {
    test('the protection follows the account, not the process environment', () => {
        expect(isProtectedIronmanAccount('HaggisIron', {})).toBe(true);
        expect(isProtectedIronmanAccount('haggisiron', {})).toBe(true);
        expect(isProtectedIronmanAccount('Fisher', {})).toBe(false);
        expect(isProtectedIronmanAccount('Fisher', { IRONMAN_LIVE_STAGE: '1' })).toBe(true);
        expect(isProtectedIronmanAccount('Fisher', { IRONMAN_ELIGIBLE: '1' })).toBe(true);
        expect(isProtectedIronmanAccount('IronKilt', {})).toBe(true);
        expect(isProtectedIronmanAccount('MoreHaggis', {})).toBe(true);
        expect(isProtectedIronmanAccount('HaggisIron', { IRONMAN_LEGACY: '1' })).toBe(true);
        expect(isProtectedIronmanAccount('Fisher', { IRONMAN_LEGACY: '1' })).toBe(false);
    });
});
