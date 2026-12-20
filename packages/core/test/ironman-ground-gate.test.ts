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
import { ServerProt } from '../../../vendor/rs-sdk/server/webclient/src/io/ServerProt';
import { installHeadlessClientSlim } from '../src/inprocess/headless-slim';
import { vendor } from '../src/inprocess/transport';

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
    for (const source of ['private', 'public', 'merge', 'contested merge', 'reload', 'bystander'] as const) {
        test(`fired arrows on a shared tile: ${source} goes through the zone decoder and pickup gate`, async () => {
            installHeadlessClientSlim();
            await import(vendor('server/webclient/src/lite/dom-shim.ts'));
            const { dispatch } = await import(vendor('server/webclient/src/lite/protocol/incoming.ts'));
            const Packet = (await import(vendor('server/webclient/src/io/Packet.ts'))).default;
            const arrow = { ...law, id: 884 };
            const state: any = {
                player: { ...me, combat: { targetType: 'npc', targetIndex: 7 } },
                equipment: [{ slot: 13, id: arrow.id, count: 300 }], nearbyNpcs: [druid(20)],
                nearbyPlayers: [], groundItems: [], inventory: [],
            };
            const { client, session, written } = makeGatedSession(state);
            Object.assign(client, {
                selfSlot: 27, activate() {}, minusedlevel: 0, zoneUpdateX: 0, zoneUpdateZ: 0,
                mapBuildBaseX: arrow.x, mapBuildBaseZ: arrow.z, groundObj: [[]], world: { clearZoneOverlay() {} },
            });
            const { stop } = attachOwnKillLootGuard(session, { log: () => {} });
            const send = (op: number, ...bytes: number[]) => dispatch(client, op, new Packet(Uint8Array.from(bytes)), bytes.length);
            const step = (tick: number) => {
                const list = client.groundObj[0][0][0];
                state.groundItems = [];
                for (let p = list.head(); p; p = list.next()) state.groundItems.push({ ...arrow, id: p.id, count: p.count });
                session.step(tick);
            };
            session.step(100);
            const pile = [0, arrow.id >> 8, arrow.id & 255];
            send(ServerProt.OBJ_ADD, ...pile, 0, 18);
            step(104);
            expect(canSessionLootGroundItem(session, arrow)).toBe(true);
            if (source === 'public') {
                // An immediately public player-death drop arrives without an ObjReveal.
                send(ServerProt.UPDATE_ZONE_PARTIAL_ENCLOSED, 0, 0, ServerProt.OBJ_ADD, ...pile, 0, 6);
            } else if (source === 'reload') {
                send(ServerProt.UPDATE_ZONE_FULL_FOLLOWS, 0, 0);
                send(ServerProt.UPDATE_ZONE_PARTIAL_FOLLOWS, 0, 0);
                send(ServerProt.OBJ_ADD, ...pile, 0, 18);
                send(ServerProt.OBJ_ADD, ...pile, 0, 6);
            } else {
                for (let t = 110; t <= 200; t += 10) step(t);
                send(ServerProt.UPDATE_ZONE_PARTIAL_ENCLOSED, 0, 0, ServerProt.OBJ_REVEAL, ...pile, 0, 18, 0, client.selfSlot);
                if (source === 'contested merge') {
                    state.nearbyPlayers = [{ name: 'Rival', combatTargetType: 'npc', combatTargetIndex: 7 }];
                    step(204);
                    state.nearbyPlayers = [];
                    state.nearbyNpcs = [{ ...druid(20), index: 8 }];
                    state.player.combat.targetIndex = 8;
                }
                if (source === 'bystander') state.nearbyPlayers = [{ name: 'Rival', worldX: arrow.x, worldZ: arrow.z }];
                if (source === 'private' || source === 'bystander') send(ServerProt.OBJ_ADD, ...pile, 0, 6);
                else send(ServerProt.OBJ_COUNT, ...pile, 0, 18, 0, 24);
            }
            step(source === 'public' || source === 'reload' ? 107 : 205);
            expect(state.groundItems.map((p: any) => p.count)).toEqual(source.endsWith('merge') ? [24] : [18, 6]);
            const result = await session.direct({ type: 'pickupItem', x: arrow.x, z: arrow.z, itemId: arrow.id });
            expect(written).toEqual(source === 'private' ? [OPOBJ3] : []);
            expect(result.success).toBe(source === 'private');
            stop();
        });
    }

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
