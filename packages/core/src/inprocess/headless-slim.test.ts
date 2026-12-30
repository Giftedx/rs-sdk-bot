import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertVendorRewritesApplied, clearVendorRewriteMisses, vendorRewriteMisses } from '../vendor-rewrite';
import {
    SLIM_TRANSFORMS,
    installHeadlessClientSlim,
    releaseSessionClient,
    slimActionsSource,
    slimCacheSource,
    slimClientEntitySource,
    slimClientStreamSource,
    slimCollisionBuilderSource,
    slimEntitiesSource,
    slimIfTypeSource,
    slimIncomingSource,
    slimInterfacesSource,
    slimLiteClientSource,
    slimLocIndexSource,
    slimLoad,
    slimLruCacheSource,
    slimModelSource,
    slimPacketSource,
    slimPix3dSource,
    slimReachSource,
    slimSceneLiteSource,
    slimSeqTypeSource,
    slimSpotTypeSource,
    slimStateCollectorSource,
    slimZoneSource,
} from './headless-slim';
import { createShim } from './shim';
import { vendor } from './transport';
import { installIronmanGroundGate, REVEAL_LEDGER_FLAG } from '../ironman-ground-gate';
import { attachOwnKillLootGuard, canSessionLootGroundItem } from '../loot';
import { ServerProt } from '../../../../vendor/rs-sdk/server/webclient/src/io/ServerProt';
import { ClientProt } from '../../../../vendor/rs-sdk/server/webclient/src/io/ClientProt';
import { stateDelta, tickRecorder } from '../tick-record';
import { SKILL_NAMES } from '../../../../vendor/rs-sdk/server/webclient/src/bot/types';

const readVendor = (rel: string) => readFileSync(vendor(rel), 'utf8').replace(/\r\n/g, '\n');

test('every headless-slim transform matches its pinned vendor source and falls back cleanly on unknown source', () => {
    const cases: [string, (s: string) => string][] = [
        ['server/webclient/src/io/ClientStream.ts', slimClientStreamSource],
        ['server/webclient/src/io/Packet.ts', slimPacketSource],
        ['server/webclient/src/dash3d/ClientEntity.ts', slimClientEntitySource],
        ['server/webclient/src/datastruct/LruCache.ts', slimLruCacheSource],
        ['server/webclient/src/dash3d/Model.ts', slimModelSource],
        ['server/webclient/src/dash3d/Pix3D.ts', slimPix3dSource],
        ['server/webclient/src/lite/cache.ts', slimCacheSource],
        ['server/webclient/src/config/IfType.ts', slimIfTypeSource],
        ['server/webclient/src/config/SeqType.ts', slimSeqTypeSource],
        ['server/webclient/src/config/SpotType.ts', slimSpotTypeSource],
        ['server/webclient/src/lite/interfaces.ts', slimInterfacesSource],
        ['server/webclient/src/lite/LiteClient.ts', slimLiteClientSource],
        ['server/webclient/src/bot/reach.ts', slimReachSource],
        ['server/webclient/src/lite/actions.ts', slimActionsSource],
        ['server/webclient/src/bot/StateCollector.ts', slimStateCollectorSource],
        ['server/webclient/src/lite/world/LocIndex.ts', slimLocIndexSource],
        ['server/webclient/src/lite/world/SceneLite.ts', slimSceneLiteSource],
        ['server/webclient/src/lite/protocol/zone.ts', slimZoneSource],
        ['server/webclient/src/lite/protocol/entities.ts', slimEntitiesSource],
        ['server/webclient/src/lite/protocol/incoming.ts', slimIncomingSource],
        ['server/webclient/src/lite/world/CollisionBuilder.ts', slimCollisionBuilderSource],
    ];
    const warns: string[] = [];
    const origWarn = console.warn;
    console.warn = (...a: unknown[]) => warns.push(a.map(String).join(' '));
    try {
        expect(SLIM_TRANSFORMS).toHaveLength(cases.length);
        for (const [rel, fn] of cases) {
            expect(SLIM_TRANSFORMS.some(([re, tx]) => re.test(vendor(rel)) && tx === fn)).toBe(true);
            const raw = readVendor(rel);
            const out = fn(raw);
            expect(out).not.toBe(raw);
        }
        expect(warns.filter(w => w.includes('HEADLESS_SLIM_MISS'))).toEqual([]);
        for (const [, fn] of cases) {
            expect(fn('export const unrelated = 1;\n')).toBe('export const unrelated = 1;\n');
        }
        expect(warns.filter(w => w.includes('HEADLESS_SLIM_MISS')).length).toBe(cases.length);
    } finally {
        console.warn = origWarn;
    }
});

test('an offer from a trade view with no item list yet carries the id of the inventory slot', async () => {
    installHeadlessClientSlim();
    await import(vendor('server/webclient/src/lite/dom-shim.ts'));
    const IfType = (await import(vendor('server/webclient/src/config/IfType.ts'))).default as any;
    const ObjType = (await import(vendor('server/webclient/src/config/ObjType.ts'))).default as any;
    const { clickInterfaceIop } = await import(vendor('server/webclient/src/lite/actions.ts'));
    const list = IfType.list, obj = ObjType.list;
    try {
        IfType.list = [];
        IfType.list[3214] = { linkObjType: new Int32Array([1437, 0]) };
        IfType.list[3322] = { linkObjType: null };
        IfType.list[2006] = { linkObjType: null };
        ObjType.list = (id: number) => ({ id });
        const sent = (componentId: number, slot: number) => {
            const out: number[] = [];
            expect(clickInterfaceIop({ isInGame: () => true, writeOpcode: () => {}, out: { p2: (v: number) => out.push(v) } } as any, componentId, 4, slot)).toBe(true);
            return out;
        };
        expect(sent(3322, 0)).toEqual([1436, 0, 3322]);
        expect(sent(3322, 1)).toEqual([0, 1, 3322]);
        expect(sent(2006, 0)).toEqual([0, 0, 2006]);
        IfType.list[3322].linkObjType = new Int32Array([564, 0]);
        expect(sent(3322, 0)).toEqual([563, 0, 3322]);
    } finally {
        IfType.list = list;
        ObjType.list = obj;
    }
});

test('slimmed InterfaceTable isolates per-client overrides on one shared active list and releases cleanly', async () => {
    installHeadlessClientSlim();
    await import(vendor('server/webclient/src/lite/dom-shim.ts'));
    const IfType = (await import(vendor('server/webclient/src/config/IfType.ts'))).default as any;
    const { InterfaceTable, captureBaseInterfaces, resetBaseInterfaces } = await import(vendor('server/webclient/src/lite/interfaces.ts'));
    const prevList = IfType.list;
    resetBaseInterfaces();
    try {
        const mk = (id: number, text: string) => Object.assign(new IfType(), {
            id, text, linkObjType: new Int32Array([1, 2]), linkObjNumber: new Int32Array([10, 20]),
        });
        IfType.list = [undefined, mk(1, 'base1'), mk(2, 'base2')];
        captureBaseInterfaces();

        const a = new InterfaceTable();
        const b = new InterfaceTable();
        const a1 = a.mutable(1)!;
        a1.text = 'clientA';
        a1.linkObjNumber![0] = 99;
        expect(a.owns(1)).toBe(true);
        expect(a.clonedCount).toBe(1);
        expect(b.owns(1)).toBe(false);

        a.activate();
        expect(IfType.list[1].text).toBe('clientA');
        expect(IfType.list[1].linkObjNumber[0]).toBe(99);

        b.activate();
        expect(IfType.list[1].text).toBe('base1');
        expect(IfType.list[1].linkObjNumber[0]).toBe(10);

        const b2 = b.mutable(2)!;
        b2.text = 'clientB';
        expect(b.list[2].text).toBe('clientB');
        expect(a.list[1].text).toBe('clientA');
        expect(a.list[2].text).toBe('base2');

        a.release();
        expect(a.clonedCount).toBe(0);
        b.release();
        expect(IfType.list[1].text).toBe('base1');
        expect(IfType.list[2].text).toBe('base2');
    } finally {
        resetBaseInterfaces();
        IfType.list = prevList;
    }
});

test('slimmed CollisionBuilder shares static base maps and copy-on-writes when overlay is non-empty', async () => {
    installHeadlessClientSlim();
    await import(vendor('server/webclient/src/lite/dom-shim.ts'));
    const { buildCollision } = await import(vendor('server/webclient/src/lite/world/CollisionBuilder.ts'));
    const fakeIndex = {
        size: 0,
        lookup: () => 0,
        mapFlags: (_l: number, x: number, z: number) => (x === 3205 && z === 3205 ? 1 : 0),
    };
    const mapsA: any[] = [null, null, null, null];
    const mapsB: any[] = [null, null, null, null];
    buildCollision(fakeIndex, 3200, 3200, mapsA, new Map());
    buildCollision(fakeIndex, 3200, 3200, mapsB, new Map());
    expect(mapsA[0]).toBe(mapsB[0]);
    expect(mapsA[0].flags[5 * 104 + 5]).not.toBe(0);

    // Non-empty level-0 overlay allocates a private map only for level 0 while sharing levels 1..3.
    const overlay = new Map<number, number>([[((2) * 0x40000000) + ((0) * 0x10000000) + ((3206) * 0x4000) + 3206, -1]]);
    buildCollision(fakeIndex, 3200, 3200, mapsB, overlay);
    expect(mapsB[0]).not.toBe(mapsA[0]);
    expect(mapsB[1]).toBe(mapsA[1]);
    expect(mapsB[2]).toBe(mapsA[2]);
    expect(mapsB[3]).toBe(mapsA[3]);

    // A level-1 overlay on a LinkBelow bridge tile marks level 0 dirty too.
    const bridgeIndex = {
        size: 0,
        lookup: () => 0,
        mapFlags: (l: number, x: number, z: number) => (l === 1 && x === 3207 && z === 3207 ? 2 : 0),
    };
    const bridgeA: any[] = [null, null, null, null];
    const bridgeB: any[] = [null, null, null, null];
    buildCollision(bridgeIndex, 3200, 3200, bridgeA, new Map());
    const bridgeOv = new Map<number, number>([[((2) * 0x40000000) + ((1) * 0x10000000) + ((3207) * 0x4000) + 3207, -1]]);
    buildCollision(bridgeIndex, 3200, 3200, bridgeB, bridgeOv);
    expect(bridgeB[0]).not.toBe(bridgeA[0]);
    expect(bridgeB[1]).toBe(bridgeA[1]);
    expect(bridgeB[2]).toBe(bridgeA[2]);
    expect(bridgeB[3]).toBe(bridgeA[3]);

    // Switching origins across REBUILD_NORMAL with a dirty overlay must allocate a fresh map rather than
    // mutating the previous origin's shared static CollisionMap in place.
    const crossIndex = {
        size: 0,
        lookup: () => 0,
        mapFlags: (_l: number, x: number, z: number) => (x === 3097 && z === 3209 ? 1 : 0),
    };
    const crossMaps: any[] = [null, null, null, null];
    buildCollision(crossIndex, 3136, 3200, crossMaps, new Map());
    expect(crossMaps[0].flags[1 * 104 + 1]).toBe(0);
    const doorOverlay = new Map<number, number>([[((0) * 0x40000000) + ((0) * 0x10000000) + ((3128) * 0x4000) + 3246, -1]]);
    buildCollision(crossIndex, 3096, 3208, crossMaps, doorOverlay);
    expect(crossMaps[0].flags[1 * 104 + 1]).not.toBe(0);
    buildCollision(crossIndex, 3136, 3200, crossMaps, new Map());
    expect(crossMaps[0].flags[1 * 104 + 1]).toBe(0);
});

test('createShim delivers state and action results directly to BotSDK without JSON.stringify round-trip', async () => {
    const { BotSDK } = await import(vendor('sdk/index.ts'));
    const sdk = new BotSDK({ botUsername: 'direct', password: 'pw', autoLaunchBrowser: false, autoReconnect: false, showChat: false });
    let handleMessageCalls = 0;
    const origProto = BotSDK.prototype.handleMessage;
    const client: any = {
        collectBotState: (tick: number) => ({
            tick,
            inGame: true,
            player: { name: 'direct', worldX: 3200, worldZ: 3200, level: 0 },
            skills: [{ name: 'Hitpoints', level: 10, baseLevel: 10, experience: 1154 }, { name: 'Stat99', level: 1, baseLevel: 1, experience: 0 }],
            inventory: [],
            equipment: [],
            nearbyNpcs: [],
            nearbyPlayers: [{ index: 1, name: 'ally', x: 3201, z: 3202, combatLevel: 3 }],
            nearbyLocs: [],
            groundItems: [],
            gameMessages: [
                { type: 0, text: 'Welcome', sender: '', tick },
                { type: 2, text: 'hello', sender: 'ally', tick },
            ],
            trade: { isOpen: true, myOffer: [{ id: 995, count: 50 }], theirOffer: [{ id: 1511, count: 3 }] },
        }),
        executeBotAction: () => ({ success: true, message: 'dispatched' }),
        setOnGameTickCallback(cb: (() => void) | null) { this._cb = cb; },
        getMaxMessageLength: () => 250,
    };
    (BotSDK.prototype as any).handleMessage = function (...args: unknown[]) {
        handleMessageCalls++;
        return (origProto as any).apply(this, args);
    };
    try {
        const shim = createShim(client, sdk);
        shim.start();
        let observedTick = -1;
        const off = sdk.onStateUpdate((st: { tick: number }) => { observedTick = st.tick; });
        client._cb();
        expect(handleMessageCalls).toBe(0);
        expect(observedTick).toBe(1);
        const st: any = sdk.getState();
        expect(st.skills.Hitpoints.baseLevel).toBe(10);
        expect(st.skills.Stat99).toBeUndefined();
        expect(st.nearbyPlayers[0].worldX).toBe(3201);
        expect(st.nearbyPlayers[0].worldZ).toBe(3202);
        expect(st.trade.myOffer[0].amount).toBe(50);
        expect(st.trade.theirOffer[0].amount).toBe(3);
        expect(st.gameMessages).toHaveLength(1);
        expect(st.gameMessages[0].text).toBe('Welcome');
        expect((sdk as any).serverMaxMessageLength).toBe(250);

        const res = await sdk.sendAction({ type: 'noop', reason: 'test' } as any);
        expect(res.success).toBe(true);
        expect(handleMessageCalls).toBe(0);
        off();
        shim.stop('stopped');
    } finally {
        (BotSDK.prototype as any).handleMessage = origProto;
    }
});

// A target pick, a trade and the prayer guard read the refusals and results of the server from state.gameMessages.
test('a line that a player typed never reaches the messages of the state, and sdk.getChat still gives it', async () => {
    const { BotSDK } = await import(vendor('sdk/index.ts'));
    const refusal = 'Someone else is fighting that.';
    const heard = (showChat?: boolean) => {
        const sdk = new BotSDK({ botUsername: 'direct', password: 'pw', autoLaunchBrowser: false, autoReconnect: false, showChat });
        const typed = [1, 2, 3, 6, 7].map((type, i) => ({ type, text: refusal, sender: `Stranger ${type}`, tick: 1, observationId: i + 2, fromSelf: false }));
        const client: any = {
            collectBotState: (tick: number) => ({
                tick, inGame: true, player: { name: 'direct', worldX: 3200, worldZ: 3200, level: 0 }, skills: [], inventory: [],
                gameMessages: [{ type: 0, text: 'Welcome', sender: '', tick: 1, observationId: 1, fromSelf: false }, ...typed,
                    { type: 4, text: 'wishes to trade with you.', sender: 'ally', tick: 1, observationId: 9, fromSelf: false }],
            }),
            executeBotAction: () => ({ success: true, message: 'dispatched' }),
            setOnGameTickCallback(cb: (() => void) | null) { this._cb = cb; },
        };
        const shim = createShim(client, sdk);
        shim.start();
        client._cb();
        const out = {
            state: sdk.getState()!.gameMessages.map((m: { text: string }) => m.text),
            chat: sdk.getChat({ limit: 0 }).map((m: { sender: string; text: string }) => `${m.sender}: ${m.text}`),
        };
        shim.stop('stopped');
        return out;
    };
    expect(heard().state).toEqual(['Welcome', 'wishes to trade with you.']);
    expect(heard().chat).toEqual([1, 2, 3, 6, 7].map(type => `Stranger ${type}: ${refusal}`));
    expect(heard(false)).toEqual({ state: ['Welcome', 'wishes to trade with you.'], chat: [] });
});

test('releaseSessionClient clears heavy arrays while preserving status-readable fields', () => {
    const client: any = {
        ingame: false,
        membersAccount: 1,
        mainOverlayId: -1,
        varServ: new Int32Array(5000),
        groundObj: [[new Array(104)], [], [], []],
        collision: [{ flags: new Int32Array(4) }, null, null, null],
        npc: [null, { id: 1 }],
        players: [null, { id: 2 }],
        playerAppearanceBuffer: [null, {}],
        dialogHistory: [{ text: ['hi'], tick: 1, interfaceId: 1 }],
        collector: { heavy: true },
        executor: { heavy: true },
    };
    client.varServ[101] = 32;
    releaseSessionClient(client);
    expect(client.groundObj).toEqual([[], [], [], []]);
    expect(client.collision).toEqual([null, null, null, null]);
    expect(client.npc).toHaveLength(0);
    expect(client.players).toHaveLength(0);
    expect(client.playerAppearanceBuffer).toHaveLength(0);
    expect(client.dialogHistory).toHaveLength(0);
    expect(client.collector).toBeNull();
    expect(client.executor).toBeNull();
    expect(client.varServ[101]).toBe(32);
    expect(client.membersAccount).toBe(1);
});

test('slimmed SeqType preserves preanim_move and postanim_move for walkmerge and plain sequences', async () => {
    installHeadlessClientSlim();
    await import(vendor('server/webclient/src/lite/dom-shim.ts'));
    const SeqType = (await import(`${vendor('server/webclient/src/config/SeqType.ts')}?slimtest=1`)).default as any;
    const Packet = (await import(vendor('server/webclient/src/io/Packet.ts'))).default as any;

    // Code 1 (1 frame: frame=7, iframe=65535, delay=5), code 3 (walkmerge len=2: [1, 2]), code 0 (end).
    const withMerge = new SeqType();
    const bufMerge = new Packet(new Uint8Array([1, 1, 0, 7, 255, 255, 0, 5, 3, 2, 1, 2, 0]));
    withMerge.decode(bufMerge);
    expect(bufMerge.pos).toBe(bufMerge.length);
    expect(withMerge.numFrames).toBe(1);
    expect(withMerge.delay[0]).toBe(5);
    expect(withMerge.iframes).toBeNull();
    expect(withMerge.walkmerge).toBeNull();
    expect(withMerge.preanim_move).toBe(2); // PreanimMove.MERGE
    expect(withMerge.postanim_move).toBe(2); // PostanimMove.MERGE

    // Plain sequence without walkmerge: both default to DELAYMOVE (0).
    const plain = new SeqType();
    const bufPlain = new Packet(new Uint8Array([1, 1, 0, 9, 0, 1, 0, 3, 0]));
    plain.decode(bufPlain);
    expect(bufPlain.pos).toBe(bufPlain.length);
    expect(plain.frames).toBeNull();
    expect(plain.iframes).toBeNull();
    expect(plain.walkmerge).toBeNull();
    expect(plain.preanim_move).toBe(0); // PreanimMove.DELAYMOVE
    expect(plain.postanim_move).toBe(0); // PostanimMove.DELAYMOVE
});

test('slimmed IfType stores defaults on prototype with zero own properties on new instances', async () => {
    installHeadlessClientSlim();
    await import(vendor('server/webclient/src/lite/dom-shim.ts'));
    const IfType = (await import(`${vendor('server/webclient/src/config/IfType.ts')}?slimproto=1`)).default as any;
    const com = new IfType();
    expect(Object.keys(com)).toHaveLength(0);
    expect(com.id).toBe(-1);
    expect(com.layerId).toBe(-1);
    expect(com.hide).toBe(false);
    expect(com.colour).toBe(0);
    expect(com.modelAnim).toBe(0);
    expect(com.modelAnim2).toBe(0);
    expect(com.targetMask).toBe(0);
    expect(com.text).toBeNull();
    com.text = 'Hello';
    expect(new IfType().text).toBeNull();
});

test('slimmed ReachProbe shares scratch arrays safely across interleaved multi-bot probes', async () => {
    installHeadlessClientSlim();
    await import(vendor('server/webclient/src/lite/dom-shim.ts'));
    const CollisionMap = (await import(vendor('server/webclient/src/dash3d/CollisionMap.ts'))).default as any;
    const { ReachProbe } = await import(`${vendor('server/webclient/src/bot/reach.ts')}?slimreach=1`);

    const mapA = new CollisionMap();
    const mapB = new CollisionMap();
    // Wall off tile (10, 10) in mapB so (10, 10) is unreachable from (5, 5) in mapB, reachable in mapA.
    for (let z = 1; z < 103; z++) mapB.blockGround(8, z);

    const probeA = new ReachProbe({ collision: [mapA], minusedlevel: 0, localPlayer: { routeX: new Int32Array([5]), routeZ: new Int32Array([5]) } });
    const probeB = new ReachProbe({ collision: [mapB], minusedlevel: 0, localPlayer: { routeX: new Int32Array([5]), routeZ: new Int32Array([5]) } });

    expect(probeA.canReachTile(10, 10)).toBe(true);
    expect(probeB.canReachTile(10, 10)).toBe(false);
    expect(probeA.canReachTile(10, 10)).toBe(true);
    expect(probeB.canReachTile(6, 5)).toBe(true);

    // Stationary unchanged queries on the current sharedOwner reuse the fill (0 extra generations).
    const genB = probeB.generation;
    expect(probeB.canReachTile(7, 5)).toBe(true);
    expect(probeB.canReachTile(10, 10)).toBe(false);
    expect(probeB.generation).toBe(genB);

    // Interleaving probeA switches sharedOwner and forces probeA to refill (never reads probeB's SHARED_STAMP).
    expect(probeA.canReachTile(10, 10)).toBe(true);
    expect(probeA.canReachTile(10, 11)).toBe(true);
    expect(probeB.canReachTile(10, 10)).toBe(false);

    // Mutating mapB opens a doorway and invalidates probeB without calling invalidate().
    mapB.unblockGround(8, 5);
    expect(probeB.canReachTile(10, 10)).toBe(true);
    mapB.blockGround(8, 5);
    expect(probeB.canReachTile(10, 10)).toBe(false);
});

test('LocIndex chunk cache and SceneLite.locShapeAngle match exact coordinates across chunk boundaries, levels, and overlays', async () => {
    const { LocIndex, valueAngle, valueLocId, valueShape } = await import(vendor('server/webclient/src/lite/world/LocIndex.ts'));
    const { SceneLite } = await import(vendor('server/webclient/src/lite/world/SceneLite.ts'));

    const packKey = (level: number, x: number, z: number) => ((level & 0x3) << 28) | ((x & 0x3fff) << 14) | (z & 0x3fff);
    const packValue = (locId: number, shape: number, angle: number) => (locId << 7) | ((shape & 0x1f) << 2) | (angle & 0x3);

    // Build sorted key/value tables spanning chunk boundaries (x=63/64, z=63/64), level 0..3, and all 5 sections.
    const rawEntries: Array<[number, number, number, number, number]> = [
        // [section, level, x, z, value]
        [0, 0, 3200 + 63, 3200 + 63, packValue(1516, 0, 1)],  // wall chunk (50, 50) last cell
        [0, 0, 3200 + 64, 3200 + 64, packValue(1519, 2, 3)],  // wall chunk (51, 51) first cell
        [1, 0, 3200 + 64, 3200 + 63, packValue(2001, 5, 2)],  // decor chunk (51, 50)
        [2, 0, 3200 + 63, 3200 + 63, packValue(1276, 10, 0)], // ground overlapping same tile as wall
        [2, 1, 3200 + 63, 3200 + 64, packValue(1738, 10, 2)], // level 1 crossing z boundary
        [3, 3, 3200 + 65, 3200 + 65, packValue(3005, 22, 1)], // gdecor level 3
        [4, 0, 3200 + 63, 3200 + 63, 0x1],                    // mapFlags Block
        [4, 1, 3200 + 63, 3200 + 63, 0x2],                    // mapFlags LinkBelow
    ];

    const layers = Array.from({ length: 5 }, (_, section) => {
        const list = rawEntries
            .filter(e => e[0] === section)
            .map(([, l, x, z, v]) => ({ k: packKey(l, x, z), v }))
            .sort((a, b) => a.k - b.k);
        return {
            keys: Int32Array.from(list.map(e => e.k)),
            values: Int32Array.from(list.map(e => e.v)),
        };
    });

    const expected = new Map<string, number>();
    for (const [s, l, x, z, v] of rawEntries) expected.set(`${s}:${l}:${x}:${z}`, v);

    const index = new (LocIndex as any)(layers);
    // Sweep across chunk boundary (62..66) x (62..66), interleaved across all 5 sections & levels (including empty chunks).
    for (let l = 0; l < 4; l++) {
        for (let wx = 3260; wx <= 3266; wx++) {
            for (let wz = 3260; wz <= 3266; wz++) {
                for (let s = 0; s < 4; s++) {
                    expect(index.lookup(s, l, wx, wz)).toBe(expected.get(`${s}:${l}:${wx}:${wz}`) ?? 0);
                }
                expect(index.mapFlags(l, wx, wz)).toBe(expected.get(`4:${l}:${wx}:${wz}`) ?? 0);
            }
        }
    }

    // SceneLite.locShapeAngle must match wall/decor/scene/gd + typeCode2 order on static, overlapping, and overlay mutations.
    const scene = new SceneLite(index);
    scene.setBase(3200, 3200);
    expect(scene.locShapeAngle(0, 63, 63, 1516)).toEqual({ shape: 0, angle: 1 });
    expect(scene.locShapeAngle(0, 63, 63, 1276)).toEqual({ shape: 10, angle: 0 });
    expect(scene.locShapeAngle(0, 63, 63, 9999)).toBeNull();
    expect(scene.locShapeAngle(0, 64, 64, 1519)).toEqual({ shape: 2, angle: 3 });

    // Opening door (LOC_DEL) + placing new wall (LOC_ADD_CHANGE) updates locShapeAngle immediately.
    scene.delLoc(0, 3264, 3264, 2);
    expect(scene.locShapeAngle(0, 64, 64, 1519)).toBeNull();
    scene.addLoc(0, 3264, 3264, 1520, 0, 1);
    expect(scene.locShapeAngle(0, 64, 64, 1520)).toEqual({ shape: 0, angle: 1 });
    expect({ shape: valueShape(packValue(1520, 0, 1)), angle: valueAngle(packValue(1520, 0, 1)), id: valueLocId(packValue(1520, 0, 1)) })
        .toEqual({ shape: 0, angle: 1, id: 1520 });
});

test('adversarial: connected-component ReachProbe reuse matches fresh uncached BFS across random walls, rooms, diagonals, and blocked start tiles', async () => {
    installHeadlessClientSlim();
    await import(vendor('server/webclient/src/lite/dom-shim.ts'));
    const CollisionMap = (await import(vendor('server/webclient/src/dash3d/CollisionMap.ts'))).default as any;
    const { ReachProbe } = await import(`${vendor('server/webclient/src/bot/reach.ts')}?slimreachcc=1`);

    let rng = 0x12345678;
    const nextInt = (n: number) => {
        rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
        return rng % n;
    };

    const map = new CollisionMap();
    // Build a walled room (x=20..30, z=20..30) with one doorway at (25, 20), plus random walls/locs/blocks.
    for (let x = 20; x <= 30; x++) {
        if (x !== 25) map.addWall(x, 20, 0, 3, false);
        map.addWall(x, 30, 0, 1, false);
    }
    for (let z = 20; z <= 30; z++) {
        map.addWall(20, z, 0, 0, false);
        map.addWall(30, z, 0, 2, false);
    }
    for (let i = 0; i < 40; i++) {
        const x = 10 + nextInt(40), z = 10 + nextInt(40);
        const kind = nextInt(4);
        if (kind === 0) map.addWall(x, z, 0, nextInt(4), false);
        else if (kind === 1) map.addWall(x, z, 2, nextInt(4), false); // WALL_L
        else if (kind === 2) map.addWall(x, z, 1, nextInt(4), false); // WALL_DIAGONAL_CORNER
        else map.blockGround(x, z);
    }

    const pos = { routeX: new Int32Array([25]), routeZ: new Int32Array([25]) };
    const cached = new ReachProbe({ collision: [map], minusedlevel: 0, localPlayer: pos });

    // Walk across tiles in the same component, then teleport onto a blocked tile, then seal the doorway.
    const startPoints: Array<[number, number, boolean]> = [
        [25, 25, false],
        [24, 24, true],  // same component -> zero extra flood
        [25, 21, true],  // same component -> zero extra flood
        [25, 19, true],  // walked through doorway -> same component
        [15, 15, true],  // still same component
    ];

    let prevGen = -1;
    const snapshots: Array<{ sx: number; sz: number; grid: boolean[] }> = [];
    for (const [sx, sz, expectReuse] of startPoints) {
        pos.routeX[0] = sx;
        pos.routeZ[0] = sz;
        cached.available();
        if (expectReuse && prevGen >= 0) {
            expect((cached as any).generation).toBe(prevGen);
        }
        prevGen = (cached as any).generation;
        const grid: boolean[] = [];
        for (let tx = 10; tx <= 40; tx += 2) {
            for (let tz = 10; tz <= 40; tz += 2) {
                grid.push(cached.canReachTile(tx, tz));
            }
        }
        snapshots.push({ sx, sz, grid });
    }
    for (const { sx, sz, grid } of snapshots) {
        const fresh = new ReachProbe({ collision: [map], minusedlevel: 0, localPlayer: { routeX: new Int32Array([sx]), routeZ: new Int32Array([sz]) } });
        let idx = 0;
        for (let tx = 10; tx <= 40; tx += 2) {
            for (let tz = 10; tz <= 40; tz += 2) {
                expect(grid[idx++]).toBe(fresh.canReachTile(tx, tz));
            }
        }
    }

    // Place player ON a blocked tile: must NOT reuse the unblocked fill (stepping OUT of a blocked tile is asymmetric).
    map.blockGround(26, 26);
    pos.routeX[0] = 26;
    pos.routeZ[0] = 26;
    const genBeforeBlocked = (cached as any).generation;
    expect(cached.canReachTile(26, 25)).toBe(true);
    expect((cached as any).generation).toBeGreaterThan(genBeforeBlocked);
    // Moving off the blocked tile back to an unblocked tile must also refill (because source was blocked).
    const genOnBlocked = (cached as any).generation;
    pos.routeX[0] = 26;
    pos.routeZ[0] = 25;
    cached.available();
    expect((cached as any).generation).toBeGreaterThan(genOnBlocked);

    // Seal doorway at (25, 20): room (25, 25) becomes disconnected from (15, 15).
    map.addWall(25, 20, 0, 3, false);
    pos.routeX[0] = 25;
    pos.routeZ[0] = 25;
    expect(cached.canReachTile(15, 15)).toBe(false);
    // Teleporting across wall to (15, 15) must miss connected-component reuse and refill.
    const genInside = (cached as any).generation;
    pos.routeX[0] = 15;
    pos.routeZ[0] = 15;
    expect(cached.canReachTile(15, 15)).toBe(true);
    expect(cached.canReachTile(25, 25)).toBe(false);
    expect((cached as any).generation).toBeGreaterThan(genInside);
});

test('the headless cache decodes the complete multi-variable record before the next opcode', async () => {
    installHeadlessClientSlim();
    await import(vendor('server/webclient/src/lite/dom-shim.ts'));
    const { default: Packet } = await import(vendor('server/webclient/src/io/Packet.ts'));
    const { default: LocType } = await import(vendor('server/webclient/src/config/LocType.ts'));
    const { default: NpcType } = await import(vendor('server/webclient/src/config/NpcType.ts'));
    const loc = new LocType();
    const hasVarp = 'multivarp' in loc;
    const decode = (type: any, opcode: number, field: string) => {
        // A single varbit ID in the legacy cache, or no varbit and varp 399. The
        // second child is hidden. Opcode 2 follows the list and supplies a name.
        const ids = hasVarp ? [255, 255, 1, 143] : [0, 7];
        const bytes = Uint8Array.of(opcode, ...ids, 1, 20, 60, 255, 255, 2, 65, 10, 0);
        const packet = new Packet(bytes);
        type.decode(packet);
        expect(packet.pos).toBe(bytes.length);
        expect(type.name).toBe('A');
        expect(type.multivarbit).toBe(hasVarp ? -1 : 7);
        if (hasVarp) expect(type.multivarp).toBe(399);
        expect(Array.from(type[field])).toEqual([5180, -1]);
    };
    decode(loc, 77, 'multiloc');
    if (hasVarp) decode(new NpcType(), 106, 'multinpc');
});

test('slimmed StateCollector and SceneLite lazily materialize nearbyLocs, memoize stationary ticks, invalidate on mutations, and cache chat by sequence', async () => {
    installHeadlessClientSlim();
    await import(vendor('server/webclient/src/lite/dom-shim.ts'));
    const CollisionMap = (await import(vendor('server/webclient/src/dash3d/CollisionMap.ts'))).default as any;
    const LocType = (await import(vendor('server/webclient/src/config/LocType.ts'))).default as any;
    const VarBitType = (await import(vendor('server/webclient/src/config/VarBitType.ts'))).default as any;
    const ObjType = (await import(vendor('server/webclient/src/config/ObjType.ts'))).default as any;
    const { LocIndex } = await import(`${vendor('server/webclient/src/lite/world/LocIndex.ts')}?slimidx=1`);
    const { SceneLite } = await import(`${vendor('server/webclient/src/lite/world/SceneLite.ts')}?slimscene=1`);
    const { BotStateCollector } = await import(`${vendor('server/webclient/src/bot/StateCollector.ts')}?slimsc=1`);

    const origLocList = LocType.list;
    const origBits = VarBitType.list;
    const origObjList = ObjType.list;
    const locDefs: Record<number, any> = {
        1276: { id: 1276, name: 'Tree', active: true, width: 1, length: 1, forceapproach: 0, op: ['Chop down', null, null, null, null] },
        1516: { id: 1516, name: 'Door', active: true, width: 1, length: 1, forceapproach: 0, op: ['Open', null, null, null, null] },
        2090: { id: 2090, name: 'Rocks', active: true, width: 1, length: 1, forceapproach: 0, op: ['Mine', 'Prospect', null, null, null] },
    };
    const objDefs: Record<number, any> = {
        995: { id: 995, name: 'Coins', iop: [null, null, null, null, null] },
    };
    LocType.list = (id: number) => locDefs[id] ?? { id, name: null, active: false, width: 1, length: 1, forceapproach: 0, op: null };
    ObjType.list = (id: number) => objDefs[id] ?? { id, name: 'Unknown', iop: null };

    try {
        const packKey = (l: number, x: number, z: number) => ((l & 0x3) << 28) | ((x & 0x3fff) << 14) | (z & 0x3fff);
        const packVal = (id: number, shape: number, angle: number) => (id << 7) | ((shape & 0x1f) << 2) | (angle & 0x3);
        const raw = [
            [0, 0, 3212, 3210, packVal(1516, 0, 1)],
            [2, 0, 3211, 3210, packVal(2090, 10, 0)],
            [2, 0, 3214, 3210, packVal(1276, 10, 0)],
        ] as const;
        const layers = Array.from({ length: 5 }, (_, s) => {
            const list = raw.filter(e => e[0] === s).map(([, l, x, z, v]) => ({ k: packKey(l, x, z), v })).sort((a, b) => a.k - b.k);
            return { keys: Int32Array.from(list.map(e => e.k)), values: Int32Array.from(list.map(e => e.v)) };
        });
        const index = new (LocIndex as any)(layers);
        const scene = new SceneLite(index);
        scene.setBase(3200, 3200);

        let rawCalls = 0;
        const origRawAt = scene.rawAt.bind(scene);
        scene.rawAt = (...a: any[]) => { rawCalls++; return origRawAt(...a); };
        const origChunkAt = scene.chunkAt.bind(scene);
        scene.chunkAt = (...a: any[]) => { rawCalls++; return origChunkAt(...a); };

        const map = new CollisionMap();
        const client: any = {
            world: scene,
            collision: [map, null, null, null],
            minusedlevel: 0,
            mapBuildBaseX: 3200,
            mapBuildBaseZ: 3200,
            ingame: true,
            mainModalId: -1,
            chatModalId: -1,
            npcCount: 0,
            npcIds: new Int32Array(16),
            npc: [],
            playerCount: 0,
            playerIds: new Int32Array(16),
            players: [],
            groundObj: [[], [], [], []],
            statEffectiveLevel: new Int32Array(21).fill(1),
            statBaseLevel: new Int32Array(21).fill(1),
            statXP: new Int32Array(21),
            var: new Int32Array(2048),
            chatText: ['Welcome', null],
            chatUsername: ['', null],
            chatType: [0, 0],
            messageTick: [1, 0],
            messageSequence: [1, 0],
            nextMessageSequence: 1,
            localPlayer: { name: 'Hero', x: 10 * 128, z: 10 * 128, routeX: new Int32Array([10]), routeZ: new Int32Array([10]), primaryAnim: -1, spotanimId: -1 },
            getClientCycle: () => 50,
            locSceneInfo: (sx: number, sz: number, id: number) => scene.locShapeAngle(0, sx, sz, id),
        };

        const collector = new BotStateCollector(client);

        // Tick 1: unread nearbyLocs must perform ZERO scene scans.
        const st1 = collector.collectState(1, true);
        expect(rawCalls).toBe(0);
        expect(st1.groundItems).toEqual([]);
        expect(st1.gameMessages).toHaveLength(1);
        expect(st1.gameMessages[0]!.text).toBe('Welcome');

        // First read of st1.nearbyLocs scans once and yields distance-sorted locs with rock renaming.
        const locs1 = st1.nearbyLocs;
        expect(rawCalls).toBeGreaterThan(0);
        expect(locs1.map((l: any) => [l.id, l.name, l.distance, l.reachable])).toEqual([
            [2090, 'Rocks copper ore', 1, true],
            [1516, 'Door', 2, true],
            [1276, 'Tree', 4, true],
        ]);
        const callsAfterFirst = rawCalls;

        // Tick 2 (stationary, unchanged scene/collision): reading nearbyLocs hits memo cache (0 extra rawAt scans).
        client.varVersion = 1;
        const st2 = collector.collectState(2, true);
        expect(st2.nearbyLocs).toEqual(locs1);
        expect(rawCalls).toBe(callsAfterFirst);
        // Chat sequence unchanged -> returns equivalent messages with preserved observationId.
        expect(st2.gameMessages).toEqual(st1.gameMessages);

        // Scene mutation (door removed via delLoc) bumps scene.version and invalidates memo cache immediately.
        scene.delLoc(0, 3212, 3210, 0);
        const st3 = collector.collectState(3, true);
        expect(st3.nearbyLocs.map((l: any) => l.id)).toEqual([2090, 1276]);
        expect(rawCalls).toBeGreaterThan(callsAfterFirst);

        // Versionless CollisionMap must not reuse _locCache when reachability is active.
        const savedVer = map.version;
        delete map.version;
        const callsBeforeNoVer = rawCalls;
        expect(collector.collectState(4, true).nearbyLocs.map((l: any) => l.id)).toEqual([2090, 1276]);
        const callsAfterNoVer1 = rawCalls;
        expect(callsAfterNoVer1).toBeGreaterThan(callsBeforeNoVer);
        expect(collector.collectState(5, true).nearbyLocs.map((l: any) => l.id)).toEqual([2090, 1276]);
        expect(rawCalls).toBeGreaterThan(callsAfterNoVer1);
        map.version = savedVer;

        // Chat sequence bump invalidates chat cache immediately.
        client.chatText.unshift('You swing your pick at the rock.');
        client.chatUsername.unshift('');
        client.chatType.unshift(0);
        client.messageTick.unshift(3);
        client.messageSequence.unshift(2);
        client.nextMessageSequence = 2;
        const st4 = collector.collectState(4, true);
        expect(st4.gameMessages.map((m: any) => m.text)).toEqual(['Welcome', 'You swing your pick at the rock.']);

        // Fenkenstrain's table has no base name. Use a synthetic hidden state and op2
        // to check the visible menu while retaining the scene ID for OpLocHandler.
        locDefs[5182] = { id: 5182, name: null, width: 4, length: 2, multivarbit: -1, multivarp: 399, multiloc: Int32Array.of(5180, -1, 5180, 5181) };
        locDefs[5180] = { id: 5180, name: 'Table', op: null };
        locDefs[5181] = { id: 5181, name: 'Table', op: [null, 'Inspect'] };
        client.varVersion++;
        scene.addLoc(0, 3212, 3210, 5182, 10, 0);
        const table = (tick: number) => collector.collectState(tick, true).nearbyLocs.find((l: any) => l.id === 5182);
        expect(table(5)).toMatchObject({ name: 'Table', id: 5182, options: [] });
        client.var[399] = 1;
        client.varVersion++;
        expect(table(6)).toBeUndefined();
        client.var[399] = 3;
        client.varVersion++;
        expect(table(7)).toMatchObject({ id: 5182, optionsWithIndex: [{ text: 'Inspect', opIndex: 2 }] });
        // Legacy opcode 77 supplies a varbit only. Without a version, do not cache it.
        VarBitType.list = [{ basevar: 400, startbit: 1, endbit: 2 }];
        locDefs[5182].multivarbit = 0;
        delete locDefs[5182].multivarp;
        delete client.varVersion;
        client.var[400] = 0b1011;
        expect(table(8)).toBeUndefined();
        client.var[400] = 0b1111;
        expect(table(9)?.options).toEqual(['Inspect']);
    } finally {
        LocType.list = origLocList;
        VarBitType.list = origBits;
        ObjType.list = origObjList;
    }
});

test('createShim skips redundant post-action collectBotState for wait/scan actions and exposes non-Proxy named skills', async () => {
    const { BotSDK } = await import(vendor('sdk/index.ts'));
    const sdk = new BotSDK({ botUsername: 'skills', password: 'pw', autoLaunchBrowser: false, autoReconnect: false, showChat: false });
    let collects = 0;
    const client: any = {
        selfSlot: 42,
        collectBotState: (tick: number) => {
            collects++;
            return {
                tick, inGame: true,
                player: { name: 'skills', worldX: 3200, worldZ: 3200, level: 0 },
                skills: [
                    { name: 'Attack', level: 40, baseLevel: 40, experience: 37224 },
                    { name: 'Hitpoints', level: 10, baseLevel: 10, experience: 1154 },
                    { name: 'Stat21', level: 1, baseLevel: 1, experience: 0 },
                ],
                inventory: [], equipment: [], nearbyNpcs: [], nearbyPlayers: [], nearbyLocs: [], groundItems: [], gameMessages: [],
            };
        },
        executeBotAction: () => ({ success: true, data: [] }),
        setOnGameTickCallback(cb: (() => void) | null) { this._cb = cb; },
        getMaxMessageLength: () => 400,
    };
    const shim = createShim(client, sdk);
    shim.start();
    try {
        client._cb();
        expect(collects).toBe(1);
        const st: any = sdk.getState();
        expect(Array.isArray(st.skills)).toBe(true);
        expect(st.skills.Attack.baseLevel).toBe(40);
        expect(st.skills.Hitpoints.level).toBe(10);
        expect(st.skills.Stat21).toBeUndefined();
        expect('Attack' in st.skills).toBe(true);
        expect(Object.keys(st.skills)).toEqual(['0', '1', '2']);
        expect(JSON.parse(JSON.stringify(st.skills))).toHaveLength(3);

        // Read-only scan action and wait action must not trigger an extra collectBotState().
        await (sdk as any).sendAction({ type: 'scanGroundItems', reason: 'test' });
        expect(collects).toBe(1);
        const waitP = (sdk as any).sendAction({ type: 'wait', ticks: 1, reason: 'test' });
        client._cb();
        await waitP;
        expect(collects).toBe(2); // 1 for the tick publish only, 0 redundant post-wait pushState
    } finally {
        shim.stop('stopped');
    }
});

test('slimmed ClientStream sync reader and tickCycles match async/per-cycle behaviour', async () => {
    installHeadlessClientSlim();
    const ClientStream = (await import(`${vendor('server/webclient/src/io/ClientStream.ts')}?syncstream=1`)).default as any;
    const sock: any = { url: 'ws://127.0.0.1:8888' };
    const stream = new ClientStream(sock);
    const msg = sock.onmessage;
    msg({ data: new Uint8Array([1, 2, 3, 4]).buffer });
    msg({ data: new Uint8Array([5, 6]).buffer });
    expect(stream.available).toBe(6);
    const out = new Uint8Array(5);
    expect(stream.readBytesSync(out, 0, 5)).toBe(true);
    expect(Array.from(out)).toEqual([1, 2, 3, 4, 5]);
    expect(stream.available).toBe(1);
    expect(stream.readBytesSync(out, 0, 2)).toBe(false);
    expect(stream.available).toBe(1);
    const tail = new Uint8Array(1);
    expect(stream.readBytesSync(tail, 0, 1)).toBe(true);
    expect(tail[0]).toBe(6);

    const SeqType = (await import(vendor('server/webclient/src/config/SeqType.ts'))).default as any;
    const { LiteClient } = await import(`${vendor('server/webclient/src/lite/LiteClient.ts')}?synclite=1`);
    const origSeqList = SeqType.list;
    SeqType.list = [{ numFrames: 2, loops: -1, maxloops: 1, getDelay: () => 2 }];
    try {
        const makeClient = () => {
            const c = Object.create(LiteClient.prototype) as any;
            c.cycle = { value: 0 };
            c.tickSpeedMultiplier = 1;
            c.playerCount = 0;
            c.playerIds = new Int32Array(4);
            c.players = [];
            c.npcCount = 1;
            c.npcIds = new Int32Array([3]);
            c.npc = [];
            c.npc[3] = { spotanimId: -1, spotanimLastCycle: 0, spotanimFrame: 0, spotanimCycle: 0, primaryAnim: 0, primaryAnimDelay: 2, primaryAnimFrame: 0, primaryAnimCycle: 0, primaryAnimLoop: 0 };
            c.localPlayer = { spotanimId: -1, spotanimLastCycle: 0, spotanimFrame: 0, spotanimCycle: 0, primaryAnim: -1, primaryAnimDelay: 0, primaryAnimFrame: 0, primaryAnimCycle: 0, primaryAnimLoop: 0 };
            c.interfaces = { activate: () => {} };
            return c;
        };
        const a = makeClient();
        const b = makeClient();
        for (let i = 0; i < 15; i++) a.tickCycle();
        b.tickCycles(15);
        expect(b.cycle.value).toBe(a.cycle.value);
        expect(b.npc[3].primaryAnim).toBe(a.npc[3].primaryAnim);
        expect(b.npc[3].primaryAnimDelay).toBe(a.npc[3].primaryAnimDelay);
        expect(b.npc[3].primaryAnimFrame).toBe(a.npc[3].primaryAnimFrame);
        expect(b.npc[3].primaryAnimCycle).toBe(a.npc[3].primaryAnimCycle);
    } finally {
        SeqType.list = origSeqList;
    }
});

test('createShim preserves lazy getters on nearbyPlayers/trade/skills and lazy BotState skips unused collectors', async () => {
    installHeadlessClientSlim();
    const { BotSDK } = await import(vendor('sdk/index.ts'));
    const sdk = new BotSDK({ botUsername: 'lazy', password: 'pw', autoLaunchBrowser: false, autoReconnect: false, showChat: false });
    let npReads = 0, trReads = 0, skReads = 0;
    const client: any = {
        selfSlot: 42,
        collectBotState: (tick: number) => {
            const st: any = {
                tick, inGame: true,
                player: { name: 'lazy', worldX: 3200, worldZ: 3200, level: 0 },
                inventory: [], equipment: [], nearbyNpcs: [], nearbyLocs: [], groundItems: [], gameMessages: [],
            };
            Object.defineProperty(st, 'nearbyPlayers', {
                enumerable: true, configurable: true,
                get: () => { npReads++; return [{ name: 'p1', combatLevel: 3, x: 3201, z: 3202, index: 1 }]; },
            });
            Object.defineProperty(st, 'trade', {
                enumerable: true, configurable: true,
                get: () => { trReads++; return { isOpen: true, screen: 'main', partner: 'p1', myOffer: [{ id: 995, name: 'Coins', count: 5, slot: 0 }], theirOffer: [], myAccepted: false, partnerAccepted: false }; },
            });
            Object.defineProperty(st, 'skills', {
                enumerable: true, configurable: true,
                get: () => { skReads++; return SKILL_NAMES.map(name => ({ name, level: 1, baseLevel: 1, experience: 0 })); },
            });
            return st;
        },
        executeBotAction: () => ({ success: true, data: [] }),
        setOnGameTickCallback(cb: (() => void) | null) { this._cb = cb; },
        getMaxMessageLength: () => 400,
    };
    const shim = createShim(client, sdk);
    shim.start();
    try {
        client._cb();
        expect(npReads).toBe(0);
        expect(trReads).toBe(0);
        expect(skReads).toBe(0);
        const st: any = sdk.getState();
        expect(st.player.index).toBe(42);
        expect(st.nearbyPlayers[0].worldX).toBe(3201);
        expect(st.nearbyPlayers[0].worldZ).toBe(3202);
        expect(st.trade.myOffer[0].amount).toBe(5);
        expect(st.skills.Attack.level).toBe(1);
        for (const [index, name] of SKILL_NAMES.entries()) {
            expect(st.skills[name]).toBe(name.startsWith('Stat') ? undefined : st.skills[index]);
            expect(Object.hasOwn(st.skills, name)).toBe(false);
        }
        expect(npReads).toBe(1);
        expect(trReads).toBe(1);
        expect(skReads).toBe(1);
        // Memoized on st after first read
        expect(st.nearbyPlayers[0].worldX).toBe(3201);
        expect(npReads).toBe(1);
    } finally {
        shim.stop('stopped');
    }
});

// A runtime rewrite miss of a vendor file refuses a live login (vendor-rewrite.ts, plan M-05).
const withMisses = (body: (dir: string) => void) => {
    const dir = mkdtempSync(join(tmpdir(), 'slim-miss-')), quiet = console.warn;
    clearVendorRewriteMisses();
    console.warn = () => {};
    try { body(dir); } finally { console.warn = quiet; clearVendorRewriteMisses(); rmSync(dir, { recursive: true, force: true }); }
};

test('a headless-slim miss refuses a live login naming the file and warns once for a practice login', () => withMisses(dir => {
    const file = join(dir, 'LruCache.ts');
    writeFileSync(file, 'export const unrelated = 1;\n');
    expect(slimLoad(file, slimLruCacheSource)).toEqual({ contents: 'export const unrelated = 1;\n', loader: 'ts' });
    expect(vendorRewriteMisses().map(m => m.rewrite)).toEqual(['headless-slim']);
    expect(() => assertVendorRewritesApplied(true)).toThrow(/live login refused: a vendor rewrite missed in .*LruCache\.ts \(headless-slim: step 0 needle/);
    const warns: string[] = [];
    assertVendorRewritesApplied(false, w => warns.push(w));
    assertVendorRewritesApplied(false, w => warns.push(w));
    expect(warns).toHaveLength(1);
    expect(warns[0]).toContain('VENDOR_REWRITE_MISS');
    expect(warns[0]).toContain('LruCache.ts');
}));

test('the pinned vendor file rewrites without a miss, so live logins pass', () => withMisses(() => {
    const out = slimLoad(vendor('server/webclient/src/datastruct/LruCache.ts'), slimLruCacheSource);
    expect(out?.contents).toContain('table: HashTable<T> | null = null;');
    expect(vendorRewriteMisses()).toEqual([]);
    expect(() => assertVendorRewritesApplied(true)).not.toThrow();
}));

for (const source of ['private', 'public', 'merge', 'contested merge', 'reload', 'bystander'] as const) {
    test(`fired arrows on a shared tile: ${source} goes through the zone decoder and pickup gate`, async () => {
        installHeadlessClientSlim();
        await import(vendor('server/webclient/src/lite/dom-shim.ts'));
        const { dispatch } = await import(vendor('server/webclient/src/lite/protocol/incoming.ts'));
        const Packet = (await import(vendor('server/webclient/src/io/Packet.ts'))).default;
        const arrow = { id: 884, x: 2936, z: 9846, count: 1, reachable: true, distance: 1 };
        const druid = (hp: number) => ({ index: 7, id: 181, tileX: arrow.x, tileZ: arrow.z, x: arrow.x, z: arrow.z, size: 1, hp });
        const me = { name: 'Solo', worldX: arrow.x - 1, worldZ: arrow.z, level: 0 };
        const state: any = {
            player: { ...me, combat: { targetType: 'npc', targetIndex: 7 } },
            equipment: [{ slot: 13, id: arrow.id, count: 300 }], nearbyNpcs: [druid(20)],
            nearbyPlayers: [], groundItems: [], inventory: [],
        };
        const written: number[] = [];
        const client: any = {
            writeOpcode(op: number) { written.push(op); },
            pickupGroundItem() { this.writeOpcode(ClientProt.OPOBJ3); return { success: true }; },
            executeBotAction(a: any) { return this.pickupGroundItem(a.x, a.z, a.itemId); },
            selfSlot: 27, activate() {}, minusedlevel: 0, zoneUpdateX: 0, zoneUpdateZ: 0,
            mapBuildBaseX: arrow.x, mapBuildBaseZ: arrow.z, groundObj: [[]], world: { clearZoneOverlay() {} },
        };
        installIronmanGroundGate(client, { account: me.name, log: () => {} });
        let tick = 100, observe = () => {};
        const session: any = {
            client, tick: () => tick, sdk: { getState: () => ({ ...state, tick }) },
            onTick(cb: () => void) { observe = cb; return () => {}; },
            step(t: number) { tick = t; observe(); },
            direct: (action: unknown) => client.executeBotAction(action),
        };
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
        expect(written).toEqual(source === 'private' ? [ClientProt.OPOBJ3] : []);
        expect(result.success).toBe(source === 'private');
        stop();
    });
}

test('the zone.ts rewrite records the reveal of another player and sets the reveal ledger flag', () => {
    const out = slimZoneSource(readVendor('server/webclient/src/lite/protocol/zone.ts'));
    expect(out).toContain('revealedGround');
    expect(out).toContain(`${REVEAL_LEDGER_FLAG} = true`);
    // The reveal record sits inside the branch that skips the account's own reveal (pid !== c.selfSlot).
    const branch = out.slice(out.indexOf('case ServerProt.OBJ_REVEAL'));
    expect(branch.indexOf('pid !== c.selfSlot')).toBeGreaterThan(-1);
    expect(branch.indexOf('pid !== c.selfSlot')).toBeLessThan(branch.indexOf('revealedGround'));
    expect(branch.indexOf('revealedGround')).toBeLessThan(branch.indexOf('return;'));
});

test('slimmed StateCollector cache tokens match uncached stateDelta byte-for-byte across mutations', async () => {
    installHeadlessClientSlim();
    await import(vendor('server/webclient/src/lite/dom-shim.ts'));
    const CollisionMap = (await import(vendor('server/webclient/src/dash3d/CollisionMap.ts'))).default as any;
    const LocType = (await import(vendor('server/webclient/src/config/LocType.ts'))).default as any;
    const ObjType = (await import(vendor('server/webclient/src/config/ObjType.ts'))).default as any;
    const IfType = (await import(vendor('server/webclient/src/config/IfType.ts'))).default as any;
    const { LocIndex } = await import(`${vendor('server/webclient/src/lite/world/LocIndex.ts')}?slimtok=1`);
    const { SceneLite } = await import(`${vendor('server/webclient/src/lite/world/SceneLite.ts')}?slimtok=1`);
    const { BotStateCollector } = await import(`${vendor('server/webclient/src/bot/StateCollector.ts')}?slimtok=1`);

    const origLocList = LocType.list, origObjList = ObjType.list, origIfList = IfType.list;
    try {
        LocType.list = (id: number) => ({ id, name: id === 1516 ? 'Door' : 'Tree', active: true, width: 1, length: 1, forceapproach: 0, op: ['Open', null, null, null, null] });
        ObjType.list = (id: number) => ({ id, name: `Obj${id}`, cost: 10, iop: ['Eat', null, null, null, 'Drop'] });
        IfType.list = [];
        IfType.list[3214] = { linkObjType: Int32Array.of(996, 0), linkObjNumber: Int32Array.of(100, 0) };
        IfType.list[1688] = { linkObjType: Int32Array.of(0, 0, 0, 1334), linkObjNumber: Int32Array.of(0, 0, 0, 1) };

        const packKey = (l: number, x: number, z: number) => ((l & 0x3) << 28) | ((x & 0x3fff) << 14) | (z & 0x3fff);
        const packVal = (id: number, shape: number, angle: number) => (id << 7) | ((shape & 0x1f) << 2) | (angle & 0x3);
        const layers = Array.from({ length: 5 }, (_, s) => s === 0
            ? { keys: Int32Array.of(packKey(0, 3212, 3210)), values: Int32Array.of(packVal(1516, 0, 1)) }
            : { keys: new Int32Array(0), values: new Int32Array(0) });
        const scene = new SceneLite(new (LocIndex as any)(layers));
        scene.setBase(3200, 3200);
        const map = new CollisionMap();
        const client: any = {
            world: scene, collision: [map, null, null, null], minusedlevel: 0, mapBuildBaseX: 3200, mapBuildBaseZ: 3200,
            ingame: true, mainModalId: -1, chatModalId: -1, sideIcon: [2423],
            npcCount: 0, npcIds: new Int32Array(8), npc: [], playerCount: 0, playerIds: new Int32Array(8), players: [],
            groundObj: [[], [], [], []], groundObjVersion: 1,
            statEffectiveLevel: new Int32Array(21).fill(10), statBaseLevel: new Int32Array(21).fill(10), statXP: new Int32Array(21), statVersion: 1,
            invVersion: 1, var: new Int32Array(2048), varVersion: 1,
            chatText: ['Hello', null], chatUsername: ['', null], chatType: [0, 0], messageTick: [1, 0], messageSequence: [1, 0], nextMessageSequence: 1,
            menuNumEntries: 0, resumedPauseButton: false, mapFlagUnsetCount: 0,
            localPlayer: { name: 'Hero', x: 10 * 128, z: 10 * 128, routeX: Int32Array.of(10), routeZ: Int32Array.of(10), primaryAnim: -1, spotanimId: -1 },
            getClientCycle: () => 50, locSceneInfo: (sx: number, sz: number, id: number) => scene.locShapeAngle(0, sx, sz, id),
            getDialogHistory: () => [], isShopOpen: () => false, isBankOpen: () => false,
        };
        const collector = new BotStateCollector(client);
        const recorded: string[] = [];
        const rec = tickRecorder({ account: 'Hero', server: 'localhost:8888', script: 'scripts/t.ts', argv: [], startedAt: 1 }, { write: l => recorded.push(l), close() {} });
        const refPrev = new Map<string, string>();
        const expected: string[] = [];

        const step = (t: number) => {
            const st = collector.collectState(t, true);
            rec.publish(t, st, 's');
            const delta = stateDelta(refPrev, st);
            expected.push(JSON.stringify({ k: 's', t, d: delta.d, ...(delta.x ? { x: delta.x } : {}) }) + '\n');
        };
        step(1); // cold
        step(2); // stationary cache hit across all fields
        client.statXP[0] += 50; client.statVersion++; step(3); // stat change
        IfType.list[3214].linkObjNumber[0] = 200; client.invVersion++; step(4); // inv change
        scene.delLoc(0, 3212, 3210, 0); step(5); // scene change
        client.var[115] = 1; client.varVersion++; step(6); // bank noteMode toggle + prayer varVersion
        client.chatText.unshift('Done'); client.chatUsername.unshift(''); client.chatType.unshift(0);
        client.messageTick.unshift(7); client.messageSequence.unshift(2); client.nextMessageSequence = 2; step(7); // chat change
        client.mapFlagUnsetCount = 1; step(8); // opFeedback change
        client.localPlayer.x = 11 * 128; client.localPlayer.routeX[0] = 11; step(9); // move
        step(10); // stationary again
        rec.end(10, 'done');

        expect(recorded.filter(l => l.startsWith('{"k":"s"'))).toEqual(expected);
    } finally {
        LocType.list = origLocList; ObjType.list = origObjList; IfType.list = origIfList;
    }
});

test('Wave 8 column loc cache, connected-component reach cache, NPC value-diff, combat-event fast path, and stateFastJson match uncached stateDelta byte-for-byte', async () => {
    installHeadlessClientSlim();
    await import(vendor('server/webclient/src/lite/dom-shim.ts'));
    const CollisionMap = (await import(vendor('server/webclient/src/dash3d/CollisionMap.ts'))).default as any;
    const LocType = (await import(vendor('server/webclient/src/config/LocType.ts'))).default as any;
    const NpcType = (await import(vendor('server/webclient/src/config/NpcType.ts'))).default as any;
    const ObjType = (await import(vendor('server/webclient/src/config/ObjType.ts'))).default as any;
    const IfType = (await import(vendor('server/webclient/src/config/IfType.ts'))).default as any;
    const { LocIndex } = await import(`${vendor('server/webclient/src/lite/world/LocIndex.ts')}?slimw8=1`);
    const { SceneLite } = await import(`${vendor('server/webclient/src/lite/world/SceneLite.ts')}?slimw8=1`);
    const { BotStateCollector } = await import(`${vendor('server/webclient/src/bot/StateCollector.ts')}?slimw8=1`);

    const origLocList = LocType.list, origNpcList = NpcType.list, origObjList = ObjType.list, origIfList = IfType.list;
    try {
        const locDefs: Record<number, any> = {
            1276: { id: 1276, name: 'Tree "Oak" \\ 1', active: true, width: 1, length: 1, forceapproach: 0, op: ['Chop down', null, null, null, null] },
            1516: { id: 1516, name: 'Door', active: true, width: 1, length: 1, forceapproach: 0, op: ['Open', null, null, null, null] },
            2090: { id: 2090, name: 'Rocks', active: true, width: 1, length: 1, forceapproach: 0, op: ['Mine', 'Prospect', null, null, null] },
            5182: { id: 5182, name: null, width: 1, length: 1, forceapproach: 0, multivarbit: -1, multivarp: 399, multiloc: Int32Array.of(-1, 5181) },
            5181: { id: 5181, name: 'Shrine', width: 1, length: 1, forceapproach: 0, op: [null, 'Pray'] },
        };
        LocType.list = (id: number) => locDefs[id] ?? { id, name: null, active: false, width: 1, length: 1, forceapproach: 0, op: null };
        ObjType.list = (id: number) => ({ id, name: `Obj${id}`, cost: 10, iop: ['Eat', null, null, null, 'Drop'] });
        IfType.list = [];
        IfType.list[3214] = { linkObjType: Int32Array.of(996, 0), linkObjNumber: Int32Array.of(50, 0) };
        IfType.list[1688] = { linkObjType: Int32Array.of(0, 0, 0, 1334), linkObjNumber: Int32Array.of(0, 0, 0, 1) };

        const packKey = (l: number, x: number, z: number) => ((l & 0x3) << 28) | ((x & 0x3fff) << 14) | (z & 0x3fff);
        const packVal = (id: number, shape: number, angle: number) => (id << 7) | ((shape & 0x1f) << 2) | (angle & 0x3);
        const raw = [
            [0, 0, 3212, 3210, packVal(1516, 0, 1)],
            [2, 0, 3211, 3210, packVal(2090, 10, 0)],
            [2, 0, 3214, 3212, packVal(1276, 10, 0)],
            [2, 0, 3213, 3210, packVal(5182, 10, 0)], // hidden multiloc until var[399]=1
        ] as const;
        const layers = Array.from({ length: 5 }, (_, s) => {
            const list = raw.filter(e => e[0] === s).map(([, l, x, z, v]) => ({ k: packKey(l, x, z), v })).sort((a, b) => a.k - b.k);
            return { keys: Int32Array.from(list.map(e => e.k)), values: Int32Array.from(list.map(e => e.v)) };
        });
        const scene = new SceneLite(new (LocIndex as any)(layers));
        scene.setBase(3200, 3200);

        let scanCalls = 0;
        const origRawAt = scene.rawAt.bind(scene);
        scene.rawAt = (...a: any[]) => { scanCalls++; return origRawAt(...a); };
        const origChunkAt = scene.chunkAt.bind(scene);
        scene.chunkAt = (...a: any[]) => { scanCalls++; return origChunkAt(...a); };

        const map = new CollisionMap();
        const knightType = { id: 23, name: 'Knight "Ardy"', vislevel: 46, size: 1, op: ['Talk-to', 'Attack', 'Pickpocket', null, null] };
        const npc0 = {
            type: knightType, x: 11 * 128, z: 10 * 128, routeX: Int32Array.of(11), routeZ: Int32Array.of(10),
            damageCycles: new Int32Array(4), damageValues: new Int32Array(4),
            faceEntity: -1, combatCycle: -1000, health: 0, totalHealth: 0, primaryAnim: -1, spotanimId: -1,
        };
        const npc1 = {
            type: knightType, x: 13 * 128, z: 11 * 128, routeX: Int32Array.of(13), routeZ: Int32Array.of(11),
            damageCycles: new Int32Array(4), damageValues: new Int32Array(4),
            faceEntity: -1, combatCycle: -1000, health: 0, totalHealth: 0, primaryAnim: -1, spotanimId: -1,
        };
        const client: any = {
            world: scene, collision: [map, null, null, null], minusedlevel: 0, mapBuildBaseX: 3200, mapBuildBaseZ: 3200,
            ingame: true, mainModalId: -1, chatModalId: -1, sideIcon: [2423],
            npcCount: 2, npcIds: Int32Array.of(5, 9), npc: Object.assign([], { 5: npc0, 9: npc1 }),
            playerCount: 0, playerIds: new Int32Array(8), players: [],
            groundObj: [[], [], [], []], groundObjVersion: 1,
            statEffectiveLevel: new Int32Array(21).fill(10), statBaseLevel: new Int32Array(21).fill(10), statXP: new Int32Array(21), statVersion: 1,
            invVersion: 1, var: new Int32Array(2048), varVersion: 1,
            chatText: ['He said "hi" \\ test', null], chatUsername: ['@cr1@Mod', null], chatType: [2, 0], messageTick: [1, 0], messageSequence: [1, 0], nextMessageSequence: 1,
            menuNumEntries: 0, resumedPauseButton: false, mapFlagUnsetCount: 0,
            localPlayer: { name: 'Hero "1"', combatLevel: 40, x: 10 * 128, z: 10 * 128, routeX: Int32Array.of(10), routeZ: Int32Array.of(10), damageCycles: new Int32Array(4), damageValues: new Int32Array(4), primaryAnim: -1, spotanimId: -1 },
            getClientCycle: () => 50, locSceneInfo: (sx: number, sz: number, id: number) => scene.locShapeAngle(0, sx, sz, id),
            getDialogHistory: () => [], isShopOpen: () => false, isBankOpen: () => false,
        };

        const collector: any = new BotStateCollector(client);
        const recorded: string[] = [];
        const expected: string[] = [];
        const refPrev = new Map<string, string>();
        const rec = tickRecorder({ account: 'Hero', server: 'localhost:8888', script: 'scripts/w8.ts', argv: [], startedAt: 1 }, { write: l => recorded.push(l), close() {} });

        const step = (t: number) => {
            const st = collector.collectState(t, true);
            rec.publish(t, st, 's');
            const delta = stateDelta(refPrev, st);
            expected.push(JSON.stringify({ k: 's', t, d: delta.d, ...(delta.x ? { x: delta.x } : {}) }) + '\n');
            return st;
        };

        // Tick 1: cold populate columns + reach fill; zero-damage NPCs must NOT populate lastNpcDamageCycles.
        const st1 = step(1);
        expect(collector.lastNpcDamageCycles.size).toBe(0);
        expect(st1.nearbyLocs.map((l: any) => l.id)).toEqual([2090, 1516, 1276]);
        expect(st1.nearbyLocs.every((l: any) => l.reachable === true)).toBe(true);
        const scansAfterTick1 = scanCalls;
        const fillStampAfterTick1 = collector.reachProbe.getFillStamp();

        // Tick 2: move player north inside already-cached columns & same connected component -> 0 extra scans & 0 extra fills!
        client.localPlayer.z = 11 * 128; client.localPlayer.routeZ[0] = 11;
        const st2 = step(2);
        expect(scanCalls).toBe(scansAfterTick1);
        expect(collector.reachProbe.getFillStamp()).toBe(fillStampAfterTick1);
        expect(st2.nearbyLocs.find((l: any) => l.id === 1276)?.distance).toBe(4);

        // Tick 3: stationary -> NPC value-diff reuses token, loc cache hits.
        step(3);

        // Tick 4: seal off tile (14, 12) (Tree 1276) with walls -> map.version bumps -> reach cache MUST flip reachable to false!
        map.blockGround(13, 12); map.blockGround(15, 12); map.blockGround(14, 11); map.blockGround(14, 13); map.blockGround(14, 12);
        const st4 = step(4);
        expect(st4.nearbyLocs.find((l: any) => l.id === 1276)?.reachable).toBe(false);

        // Tick 5: reveal hidden multiloc 5182 via var[399] = 1 + varVersion bump + botDelayed toggle + NPC damage event.
        client.var[399] = 1; client.var[1003] = 2; client.varVersion++;
        npc0.damageCycles[0] = 55; npc0.damageValues[0] = 4; npc0.combatCycle = 400; npc0.health = 16; npc0.totalHealth = 20;
        const st5 = step(5);
        expect(st5.nearbyLocs.find((l: any) => l.id === 5182)?.name).toBe('Shrine');
        expect(st5.player.delayed).toBe(true);
        expect(collector.lastNpcDamageCycles.size).toBe(1);
        expect(st5.combatEvents.length).toBe(1);

        // Tick 6 -> 7: NPCs empty -> same NPCs return (token transition non-empty -> -1 -> non-empty must emit both deltas).
        client.npcCount = 0;
        step(6);
        client.npcCount = 2;
        step(7);

        // Tick 8: chat bump with sequence=0 fallback + botDelayed=false.
        client.var[1003] = 1; client.varVersion++;
        client.chatText.unshift('Plain fallback'); client.chatUsername.unshift(''); client.chatType.unshift(0);
        client.messageTick.unshift(8); client.messageSequence.unshift(0); client.nextMessageSequence = 2;
        step(8);

        rec.end(8, 'done');
        expect(recorded.filter(l => l.startsWith('{"k":"s"'))).toEqual(expected);
    } finally {
        LocType.list = origLocList; NpcType.list = origNpcList; ObjType.list = origObjList; IfType.list = origIfList;
    }
});

test('collisionDirty door-open invalidates groundItems/nearbyLocs caches before ensureCollision, refreshes activeMapVer after prepareFill, and invalidates dialog page even when state.dialog was unread', async () => {
    installHeadlessClientSlim();
    await import(vendor('server/webclient/src/lite/dom-shim.ts'));
    const CollisionMap = (await import(vendor('server/webclient/src/dash3d/CollisionMap.ts'))).default as any;
    const LocType = (await import(vendor('server/webclient/src/config/LocType.ts'))).default as any;
    const ObjType = (await import(vendor('server/webclient/src/config/ObjType.ts'))).default as any;
    const IfType = (await import(vendor('server/webclient/src/config/IfType.ts'))).default as any;
    const { getDialogPageId } = await import(vendor('server/webclient/src/bot/dialog-page.ts'));
    const { LocIndex } = await import(`${vendor('server/webclient/src/lite/world/LocIndex.ts')}?slimw8r=1`);
    const { SceneLite } = await import(`${vendor('server/webclient/src/lite/world/SceneLite.ts')}?slimw8r=1`);
    const { BotStateCollector } = await import(`${vendor('server/webclient/src/bot/StateCollector.ts')}?slimw8r=1`);

    const origLocList = LocType.list, origObjList = ObjType.list, origIfList = IfType.list;
    try {
        LocType.list = (id: number) => ({
            id,
            name: id === 1516 ? 'Door' : 'Crate',
            active: true,
            width: 1,
            length: 1,
            forceapproach: 0,
            op: [id === 1516 ? 'Open' : 'Search', null, null, null, null],
        });
        ObjType.list = (id: number) => ({ id, name: `Item${id}`, cost: 1, iop: [null, null, null, null, 'Drop'] });
        IfType.list = [];
        IfType.list[4882] = { id: 4882, text: 'Hello hero', buttonText: 'Click here to continue', buttonType: 0, hide: false, children: null };

        const packKey = (l: number, x: number, z: number) => ((l & 0x3) << 28) | ((x & 0x3fff) << 14) | (z & 0x3fff);
        const packVal = (id: number, shape: number, angle: number) => (id << 7) | ((shape & 0x1f) << 2) | (angle & 0x3);
        const layers = Array.from({ length: 5 }, (_, s) => {
            if (s === 0) return { keys: Int32Array.of(packKey(0, 3211, 3210)), values: Int32Array.of(packVal(1516, 0, 1)) };
            if (s === 2) return { keys: Int32Array.of(packKey(0, 3212, 3210)), values: Int32Array.of(packVal(354, 10, 0)) };
            return { keys: new Int32Array(0), values: new Int32Array(0) };
        });
        const scene = new SceneLite(new (LocIndex as any)(layers));
        scene.setBase(3200, 3200);

        // Room around (12, 10): sealed on N/S/E, and West entrance (11, 10) blocked while doorClosed is true.
        let doorClosed = true;
        const buildMap = () => {
            const m = new CollisionMap();
            m.blockGround(12, 9);
            m.blockGround(12, 11);
            m.blockGround(13, 10);
            m.blockGround(11, 9);
            m.blockGround(11, 11);
            if (doorClosed) m.blockGround(11, 10);
            return m;
        };
        const groundRow: any[] = [];
        groundRow[10] = { head: () => ({ id: 995, count: 10 }), next: () => null };
        const groundLevel: any[] = [];
        groundLevel[12] = groundRow;

        const client: any = {
            world: scene,
            collision: [buildMap(), null, null, null],
            minusedlevel: 0,
            mapBuildBaseX: 3200,
            mapBuildBaseZ: 3200,
            ingame: true,
            mainModalId: -1,
            chatModalId: -1,
            sideIcon: [2423],
            npcCount: 0,
            npcIds: new Int32Array(8),
            npc: [],
            playerCount: 0,
            playerIds: new Int32Array(8),
            players: [],
            groundObj: [groundLevel, [], [], []],
            groundObjVersion: 1,
            statEffectiveLevel: new Int32Array(21).fill(10),
            statBaseLevel: new Int32Array(21).fill(10),
            statXP: new Int32Array(21),
            statVersion: 1,
            invVersion: 1,
            var: new Int32Array(2048),
            varVersion: 1,
            chatText: [],
            chatUsername: [],
            chatType: [],
            messageTick: [],
            messageSequence: [],
            nextMessageSequence: 0,
            menuNumEntries: 0,
            resumedPauseButton: false,
            mapFlagUnsetCount: 0,
            localPlayer: { name: 'Hero', x: 10 * 128, z: 10 * 128, routeX: Int32Array.of(10), routeZ: Int32Array.of(10), primaryAnim: -1, spotanimId: -1 },
            getClientCycle: () => 50,
            locSceneInfo: (sx: number, sz: number, id: number) => scene.locShapeAngle(0, sx, sz, id),
            getDialogHistory: () => [],
            isShopOpen: () => false,
            isBankOpen: () => false,
            ensureCollision() {
                if (!scene.collisionDirty) return;
                // Mirrors buildCollision(): replaces collision[0] (or bumps its version) when clearing collisionDirty.
                client.collision[0] = buildMap();
                scene.collisionDirty = false;
            },
        };

        const collector: any = new BotStateCollector(client);

        // Tick 1: door closed -> ground item and crate behind door are unreachable; open dialog without reading state.dialog.
        client.chatModalId = 4882;
        const page1 = getDialogPageId(client);
        expect(page1).toBeDefined();
        const st1 = collector.collectState(1, true);
        expect(st1.groundItems[0]?.reachable).toBe(false);
        expect(st1.nearbyLocs.find((l: any) => l.id === 354)?.reachable).toBe(false);

        // Tick 2: door opens (scene.collisionDirty = true, groundObjVersion unchanged, player stationary) and dialog closes.
        // Client does NOT run ensureCollision() until ReachProbe.fill() runs!
        doorClosed = false;
        scene.delLoc(0, 3211, 3210, 0);
        expect(scene.collisionDirty).toBe(true);
        client.chatModalId = -1;
        const st2 = collector.collectState(2, true);
        // P1 #1: groundItems MUST NOT return stale cached reachable:false before ensureCollision()!
        expect(st2.groundItems[0]?.reachable).toBe(true);
        // P1 #2: nearbyLocs MUST record the post-ensureCollision() CollisionMap + version!
        expect(st2.nearbyLocs.find((l: any) => l.id === 354)?.reachable).toBe(true);
        expect(collector._locCacheMap).toBe(client.collision[0]);
        expect(collector._locCacheMapVer).toBe(client.collision[0].version);
        const locTokAfterOpen = collector._locTok;

        // Tick 3: stationary tick after door-open MUST hit _locCache (no rebuild of _locTok),
        // AND P2 #3: reopening the same chatModalId must yield a fresh dialog pageId (not stale page1)!
        client.chatModalId = 4882;
        const page2 = getDialogPageId(client);
        expect(page2).toBeDefined();
        expect(page2).not.toBe(page1);
        const st3 = collector.collectState(3, true);
        expect(st3.nearbyLocs.find((l: any) => l.id === 354)?.reachable).toBe(true);
        expect(collector._locTok).toBe(locTokAfterOpen);

        // Tick 4: close the door again and read nearbyLocs FIRST (so ensureCollision runs inside probe.prepareFill()
        // and mutates client.collision[0].version in-place!). Exercises P1 #2 directly.
        doorClosed = true;
        client.ensureCollision = () => {
            if (!scene.collisionDirty) return;
            client.collision[0].blockGround(11, 10); // bumps existing map.version in place!
            scene.collisionDirty = false;
        };
        scene.addLoc(0, 3211, 3210, 1516, 0, 1);
        expect(scene.collisionDirty).toBe(true);
        const st4 = collector.collectState(4, true);
        expect(st4.nearbyLocs.find((l: any) => l.id === 354)?.reachable).toBe(false);
        expect(collector._locCacheMap).toBe(client.collision[0]);
        expect(collector._locCacheMapVer).toBe(client.collision[0].version);
        expect(st4.groundItems[0]?.reachable).toBe(false);
        const locTokAfterClose = collector._locTok;

        // Tick 5: stationary after close MUST hit _locCache (no rebuild of _locTok) and keep reachable:false.
        const st5 = collector.collectState(5, true);
        expect(st5.nearbyLocs.find((l: any) => l.id === 354)?.reachable).toBe(false);
        expect(collector._locTok).toBe(locTokAfterClose);
    } finally {
        LocType.list = origLocList; ObjType.list = origObjList; IfType.list = origIfList;
    }
});

test('incremental buildCollision patch matches full buildCollisionInto bit-for-bit across walls, multi-tile locs, LinkBelow bridges, outer-ring bounds, and SceneLite.colVersions', async () => {
    installHeadlessClientSlim();
    await import(vendor('server/webclient/src/lite/dom-shim.ts'));
    const CollisionMap = (await import(vendor('server/webclient/src/dash3d/CollisionMap.ts'))).default as any;
    const LocType = (await import(vendor('server/webclient/src/config/LocType.ts'))).default as any;
    const { MapFlag } = await import(vendor('server/webclient/src/dash3d/MapFlag.ts'));
    const { buildCollision } = await import(`${vendor('server/webclient/src/lite/world/CollisionBuilder.ts')}?slimw10=1`);
    const { SceneLite } = await import(`${vendor('server/webclient/src/lite/world/SceneLite.ts')}?slimw10=1`);

    const origLocList = LocType.list;
    try {
        LocType.list = (id: number) => {
            if (id === 101) return { id, name: 'Door', blockwalk: true, blockrange: true, width: 1, length: 1, active: true };
            if (id === 102) return { id, name: 'BigTree', blockwalk: true, blockrange: true, width: 3, length: 2, active: true };
            if (id === 103) return { id, name: 'DecorBlock', blockwalk: true, blockrange: false, width: 1, length: 1, active: true };
            if (id === 104) return { id, name: 'Flower', blockwalk: true, blockrange: false, width: 1, length: 1, active: false };
            if (id === 105) return { id, name: 'BridgeWall', blockwalk: true, blockrange: true, width: 1, length: 1, active: true };
            return { id, name: 'Other', blockwalk: true, blockrange: true, width: 1, length: 1, active: true };
        };

        const baseX = 3200, baseZ = 3200;
        const ovKey = (layer: number, level: number, wx: number, wz: number) =>
            ((layer & 0x3) * 0x40000000) + ((level & 0x3) * 0x10000000) + ((wx & 0x3fff) * 0x4000) + (wz & 0x3fff);
        const packVal = (id: number, shape: number, angle: number) => (id << 7) | ((shape & 0x1f) << 2) | (angle & 0x3);

        // Build a synthetic LocIndex with overlapping walls, rotated 3x2 centrepiece, active/inactive ground decor,
        // a wall at sx=1 (adjacent to _BOUNDS outer ring sx=0), and a LinkBelow bridge tile at (3220, 3220).
        const staticLocs = new Map<number, number>([
            [ovKey(0, 0, baseX + 1, baseZ + 10), packVal(101, 0, 0)],   // wall on sx=1 facing west into outer ring sx=0
            [ovKey(0, 0, baseX + 10, baseZ + 10), packVal(101, 0, 1)],  // door at (10,10) north
            [ovKey(0, 0, baseX + 10, baseZ + 11), packVal(101, 2, 2)],  // overlapping L-wall at (10,11)
            [ovKey(2, 0, baseX + 9, baseZ + 10), packVal(102, 10, 1)],  // rotated 3x2 (becomes 2x3) overlapping (10,10..12)
            [ovKey(3, 0, baseX + 10, baseZ + 10), packVal(103, 22, 0)], // active ground decor under door
            [ovKey(3, 0, baseX + 15, baseZ + 15), packVal(104, 22, 0)], // inactive ground decor (never blocks)
            [ovKey(0, 1, baseX + 20, baseZ + 20), packVal(105, 0, 2)],  // LinkBelow level-1 wall pushing to level 0
            [ovKey(2, 1, baseX + 20, baseZ + 20), packVal(102, 10, 0)], // LinkBelow level-1 3x2 loc pushing to level 0
        ]);
        const flags = new Map<string, number>([
            [`0,${baseX + 10},${baseZ + 10}`, MapFlag.Block],            // floor blocked under door
            [`1,${baseX + 20},${baseZ + 20}`, MapFlag.LinkBelow | MapFlag.Block], // bridge LinkBelow + floor block
        ]);
        const fakeIndex: any = {
            mapFlags: (lvl: number, wx: number, wz: number) => flags.get(`${lvl},${wx},${wz}`) ?? 0,
            lookup: (layer: number, lvl: number, wx: number, wz: number) => staticLocs.get(ovKey(layer, lvl, wx, wz)) ?? 0,
        };

        // Helper: force full buildCollisionInto reference by padding overlay with 33 out-of-bounds keys (>32 threshold).
        const assertExactParity = (ov: Map<number, number>) => {
            const patched: any[] = [null, null, null, null];
            const reference: any[] = [null, null, null, null];
            buildCollision(fakeIndex, baseX, baseZ, patched, ov);
            const padded = new Map(ov);
            for (let k = 0; k < 35; k++) padded.set(ovKey(0, 0, 100 + k, 100), -1);
            buildCollision(fakeIndex, baseX, baseZ, reference, padded);
            for (let l = 0; l < 4; l++) {
                expect(Buffer.compare(Buffer.from(patched[l].flags.buffer), Buffer.from(reference[l].flags.buffer))).toBe(0);
            }
            return patched;
        };

        // 1. Delete wall at sx=1 (must preserve _BOUNDS outer ring at sx=0) + delete door at (10,10) (must preserve floor, decor, 3x2, L-wall).
        const m1 = assertExactParity(new Map([
            [ovKey(0, 0, baseX + 1, baseZ + 10), -1],
            [ovKey(0, 0, baseX + 10, baseZ + 10), -1],
        ]));
        expect(m1[0].flags[0 * 104 + 10]).toBe(new CollisionMap().flags[0 * 104 + 10]);

        // 2. Delete LinkBelow level-1 wall & replace level-1 3x2 loc with 1x1 wall -> level 0 must update bit-identically.
        assertExactParity(new Map([
            [ovKey(0, 1, baseX + 20, baseZ + 20), -1],
            [ovKey(2, 1, baseX + 20, baseZ + 20), packVal(101, 10, 0)],
        ]));

        // 3. Pure additive overlay on empty tiles + replace inactive decor with active decor.
        assertExactParity(new Map([
            [ovKey(2, 0, baseX + 40, baseZ + 40), packVal(102, 10, 3)],
            [ovKey(3, 0, baseX + 15, baseZ + 15), packVal(103, 22, 0)],
        ]));

        // 4. Verify SceneLite.colVersions bumps ONLY touched columns on addLoc/delLoc/clearZoneOverlay.
        const scene = new SceneLite(fakeIndex);
        scene.setBase(baseX, baseZ);
        const vCol10 = scene.colVersions[10];
        const vCol25 = scene.colVersions[25];
        scene.addLoc(0, baseX + 10, baseZ + 10, 101, 0, 2);
        expect(scene.colVersions[10]).toBe(vCol10 + 1);
        expect(scene.colVersions[25]).toBe(vCol25);
        scene.clearZoneOverlay(0, baseX + 8, baseZ + 8);
        expect(scene.colVersions[10]).toBe(vCol10 + 2);
        expect(scene.colVersions[25]).toBe(vCol25);
    } finally {
        LocType.list = origLocList;
    }
});

test('slimmed Packet, ClientStream, ClientEntity, drainPacketsSync, and tickCycles match reference decoding bit-for-bit', async () => {
    installHeadlessClientSlim();
    await import(vendor('server/webclient/src/lite/dom-shim.ts'));
    const Packet = (await import(vendor('server/webclient/src/io/Packet.ts'))).default as any;
    const ClientStream = (await import(vendor('server/webclient/src/io/ClientStream.ts'))).default as any;
    const ClientNpc = (await import(vendor('server/webclient/src/dash3d/ClientNpc.ts'))).default as any;
    const ClientPlayer = (await import(vendor('server/webclient/src/dash3d/ClientPlayer.ts'))).default as any;
    const Isaac = (await import(vendor('server/webclient/src/io/Isaac.ts'))).default as any;
    const SeqType = (await import(vendor('server/webclient/src/config/SeqType.ts'))).default as any;
    const { ServerProtSizes } = await import(vendor('server/webclient/src/io/ServerProt.ts'));
    const { LiteClient } = await import(vendor('server/webclient/src/lite/LiteClient.ts'));

    // 1. Packet direct Uint8Array decoding matches DataView bit-for-bit across signed/unsigned/smart/bits/gjstr.
    const raw = new Uint8Array([
        0x80, 0x7f, 0xff, 0x00,
        0x80, 0x01, 0x7f, 0xff,
        0x12, 0x34, 0x56,
        0xde, 0xad, 0xbe, 0xef,
        0x3f, 0x80, 0x81,
        0x3f, 0x80, 0x81,
        0x48, 0x69, 0x0a,
        0xaa, 0x55, 0xf0, 0x0f, 0x99,
    ]);
    const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    const pkt = new Packet(raw.slice());
    expect(pkt.g1()).toBe(dv.getUint8(0));
    expect(pkt.g1b()).toBe(dv.getInt8(1));
    expect(pkt.g1b()).toBe(dv.getInt8(2));
    expect(pkt.g1b()).toBe(dv.getInt8(3));
    expect(pkt.g2()).toBe(dv.getUint16(4));
    expect(pkt.g2b()).toBe(dv.getInt16(6));
    expect(pkt.g3()).toBe((dv.getUint8(8) << 16) | dv.getUint16(9));
    expect(pkt.g4()).toBe(dv.getInt32(11));
    expect(pkt.gsmart()).toBe(0x3f);
    expect(pkt.gsmart()).toBe(0x8081 - 0x8000);
    expect(pkt.gsmarts()).toBe(0x3f - 0x40);
    expect(pkt.gsmarts()).toBe(0x8081 - 0xc000);
    expect(pkt.gjstr()).toBe('Hi');
    pkt.gBitStart();
    const widths = [1, 2, 3, 5, 8, 11, 1, 9];
    const bitStart = 24 * 8;
    let refBit = bitStart;
    for (const w of widths) {
        let expected = 0;
        for (let b = 0; b < w; b++) {
            const p = refBit++;
            expected = (expected << 1) | ((raw[p >>> 3]! >>> (7 - (p & 7))) & 1);
        }
        expect(pkt.gBit(w)).toBe(expected);
    }
    pkt.gBitEnd();
    expect(pkt.pos).toBe(29);
    // gjstr without trailing newline stops before reading past buffer end.
    const noNl = new Packet(new Uint8Array([65, 66, 67]));
    expect(noNl.gjstr()).toBe('AB');
    expect(noNl.pos).toBe(3);

    // 2. ClientStream readByteSync / readU16Sync / readBytesSync handle cross-frame splits & >64B copies identically.
    const fakeWs: any = { readyState: 1, bufferedAmount: 0, binaryType: 'arraybuffer', onmessage: null, onclose: null, onerror: null, send() {}, close() {} };
    const stream = new ClientStream(fakeWs);
    const payload = new Uint8Array(100);
    for (let i = 0; i < payload.length; i++) payload[i] = (i * 37 + 11) & 0xff;
    // Deliver across 1B + 1B + 5B + 93B split frames to exercise multi-event readU16Sync and >64B readBytesSync.
    fakeWs.onmessage({ data: payload.slice(0, 1).buffer });
    fakeWs.onmessage({ data: payload.slice(1, 2).buffer });
    fakeWs.onmessage({ data: payload.slice(2, 7).buffer });
    fakeWs.onmessage({ data: payload.slice(7).buffer });
    expect(stream.available).toBe(100);
    expect(stream.readByteSync()).toBe(payload[0]);
    expect(stream.readU16Sync()).toBe((payload[1]! << 8) | payload[2]!);
    const outSmall = new Uint8Array(4);
    expect(stream.readBytesSync(outSmall, 0, 4)).toBe(true);
    expect(outSmall).toEqual(payload.slice(3, 7));
    const outLarge = new Uint8Array(93);
    expect(stream.readBytesSync(outLarge, 0, 93)).toBe(true);
    expect(outLarge).toEqual(payload.slice(7));
    expect(stream.available).toBe(0);
    expect(stream.readByteSync()).toBe(-1);
    // Next frame on idle reader exercises reusableEvent fast path.
    fakeWs.onmessage({ data: new Uint8Array([0x12, 0x34, 0x56]).buffer });
    expect(stream.readU16Sync()).toBe(0x1234);
    expect(stream.readByteSync()).toBe(0x56);

    // 3. ClientEntity.moveCode matches all 8 directions & out-of-range without shifting unused route history.
    const npc = new ClientNpc();
    npc.teleport(true, 50, 50);
    const dirs: [number, number, number][] = [
        [0, -1, 1], [1, 0, 1], [2, 1, 1], [3, -1, 0], [4, 1, 0], [5, -1, -1], [6, 0, -1], [7, 1, -1], [8, 0, 0],
    ];
    for (const [d, dx, dz] of dirs) {
        const x0 = npc.routeX[0], z0 = npc.routeZ[0];
        npc.moveCode(d % 2 === 1, d);
        expect(npc.routeX[0]).toBe(x0 + dx);
        expect(npc.routeZ[0]).toBe(z0 + dz);
    }

    // 4. LiteClient.pumpPackets (drainPacketsSync) + tickCycles(30) match per-cycle tickCycle() & chunk splits.
    const origSeq = SeqType.list;
    try {
        SeqType.list = [];
        SeqType.list[881] = { numFrames: 3, loops: -1, maxloops: 99, priority: 5, duplicatebehaviour: 1, getDelay: () => 5 };
        const makeClient = () => {
            const ws: any = { readyState: 1, bufferedAmount: 0, binaryType: 'arraybuffer', onmessage: null, onclose: null, onerror: null, send() {}, close() {} };
            const cs = new ClientStream(ws);
            const c: any = Object.create(LiteClient.prototype);
            Object.assign(c, {
                conn: { stream: cs, in: new Packet(new Uint8Array(4096)), out: new Packet(new Uint8Array(256)), randomIn: new Isaac(new Int32Array([9, 8, 7, 6])), isClosed: false, close() {} },
                loggedOut: false, ingame: true, ptype: -1, psize: 0, ptype0: -1, ptype1: -1, ptype2: -1,
                packetsReceived: 0, cycle: { value: 0 }, tickSpeedMultiplier: 1.4, lastTickTime: 0, measuredTickInterval: 300,
                _fixedTickSpeed: true, onGameTickCallback: null,
                localPlayer: new ClientPlayer(), players: [], playerAppearanceBuffer: [], playerIds: new Int32Array(16), playerCount: 0,
                npc: [], npcIds: new Int32Array(16), npcCount: 0,
                entityUpdateIds: new Int32Array(16), entityRemovalIds: new Int32Array(16), entityUpdateCount: 0, entityRemovalCount: 0,
                statEffectiveLevel: new Int32Array(24), statBaseLevel: new Int32Array(24), statXP: new Int32Array(24),
                var: new Int32Array(2048), varServ: new Int32Array(2048),
                minusedlevel: 0, mapBuildBaseX: 2600, mapBuildBaseZ: 3250, zoneUpdateX: 0, zoneUpdateZ: 0, groundObj: [[], [], [], []],
                interfaces: { activate() {} }, activate() {}, ifMutable() { return undefined; }, addChat() {},
                recordDispatchError(_op: number, err: unknown) { throw err; },
            });
            c.localPlayer.teleport(true, 40, 40);
            c.players[2047] = c.localPlayer;
            return { c, ws };
        };
        const { c: fast, ws: wsFast } = makeClient();
        const { c: ref, ws: wsRef } = makeClient();
        const enc = new Isaac(new Int32Array([9, 8, 7, 6]));
        const frame = new Uint8Array([
            (ServerProt.VARP_SMALL + enc.nextInt) & 0xff, 0x00, 0x65, 0x2a,
            (ServerProt.UPDATE_STAT + enc.nextInt) & 0xff, 17, 0x00, 0x01, 0x86, 0xa0, 55,
        ]);
        expect(ServerProtSizes[ServerProt.VARP_SMALL]).toBe(3);
        expect(ServerProtSizes[ServerProt.UPDATE_STAT]).toBe(6);
        // Feed fast in 1-byte trickles to verify partial-packet state machine parity.
        for (let i = 0; i < frame.length; i++) {
            wsFast.onmessage({ data: frame.slice(i, i + 1).buffer });
            await fast.pumpPackets();
        }
        wsRef.onmessage({ data: frame.buffer });
        await ref.pumpPackets();
        expect(fast.var[101]).toBe(42);
        expect(fast.var[101]).toBe(ref.var[101]);
        expect(fast.statXP[17]).toBe(100000);
        expect(fast.statXP[17]).toBe(ref.statXP[17]);
        expect(fast.packetsReceived).toBe(2);

        // Compare tickCycles(30) vs 30x tickCycle() with active animation retiring mid-batch.
        fast.localPlayer.primaryAnim = 881;
        ref.localPlayer.primaryAnim = 881;
        fast.tickCycles(30);
        for (let k = 0; k < 30; k++) ref.tickCycle();
        expect(fast.cycle.value).toBe(ref.cycle.value);
        expect(fast.localPlayer.primaryAnim).toBe(ref.localPlayer.primaryAnim);
        expect(fast.localPlayer.primaryAnimFrame).toBe(ref.localPlayer.primaryAnimFrame);
        expect(fast.localPlayer.primaryAnimCycle).toBe(ref.localPlayer.primaryAnimCycle);
        expect(fast.localPlayer.primaryAnimDelay).toBe(ref.localPlayer.primaryAnimDelay);
    } finally {
        SeqType.list = origSeq;
    }
});

test('direct-shim StateCollector skips tagging when unrecorded, exposes StandardSkillsArray & worldX/amount natively, and invalidates NPC reach cache on wall/move changes', async () => {
    installHeadlessClientSlim();
    await import(vendor('server/webclient/src/lite/dom-shim.ts'));
    const CollisionMap = (await import(vendor('server/webclient/src/dash3d/CollisionMap.ts'))).default as any;
    const ObjType = (await import(vendor('server/webclient/src/config/ObjType.ts'))).default as any;
    const IfType = (await import(vendor('server/webclient/src/config/IfType.ts'))).default as any;
    const { LocIndex } = await import(`${vendor('server/webclient/src/lite/world/LocIndex.ts')}?slimdirect=1`);
    const { SceneLite } = await import(`${vendor('server/webclient/src/lite/world/SceneLite.ts')}?slimdirect=1`);
    const { BotStateCollector } = await import(`${vendor('server/webclient/src/bot/StateCollector.ts')}?slimdirect=1`);

    const origObjList = ObjType.list, origIfList = IfType.list;
    try {
        ObjType.list = (id: number) => ({ id, name: `Obj${id}`, cost: 10, iop: [null, null, null, null, 'Drop'] });
        IfType.list = [];
        IfType.list[3214] = { linkObjType: Int32Array.of(996, 0), linkObjNumber: Int32Array.of(50, 0) };
        IfType.list[1688] = { linkObjType: Int32Array.of(0, 0, 0, 1334), linkObjNumber: Int32Array.of(0, 0, 0, 1) };
        IfType.list[3415] = { linkObjType: Int32Array.of(996, 0), linkObjNumber: Int32Array.of(77, 0) };
        IfType.list[3416] = { linkObjType: Int32Array.of(0), linkObjNumber: Int32Array.of(0) };

        const layers = Array.from({ length: 5 }, () => ({ keys: new Int32Array(0), values: new Int32Array(0) }));
        const scene = new SceneLite(new (LocIndex as any)(layers));
        scene.setBase(3200, 3200);
        const map = new CollisionMap();
        map.version = 1;
        const otherPlayer = { name: 'Rival', x: 12 * 128, z: 10 * 128, routeX: Int32Array.of(12), routeZ: Int32Array.of(10), combatLevel: 40, primaryAnim: -1, spotanimId: -1, appearance: [], headicons: 0, totalHealth: 0, health: 0, combatCycle: 0 };
        const npc1 = { type: { id: 23, name: 'Knight', vislevel: 46, size: 1, op: ['Attack', null, null, null, null] }, x: 15 * 128, z: 10 * 128, routeX: Int32Array.of(15), routeZ: Int32Array.of(10), primaryAnim: -1, spotanimId: -1, faceEntity: -1, health: 40, totalHealth: 40, combatCycle: 0 };
        const client: any = {
            world: scene, collision: [map, null, null, null], minusedlevel: 0, mapBuildBaseX: 3200, mapBuildBaseZ: 3200,
            ingame: true, mainModalId: -1, chatModalId: -1, sideIcon: [2423], selfSlot: 1,
            npcCount: 1, npcIds: Int32Array.of(1), npc: [null, npc1],
            playerCount: 2, playerIds: Int32Array.of(1, 2), players: [null, null, otherPlayer],
            groundObj: [[], [], [], []], groundObjVersion: 1,
            statEffectiveLevel: new Int32Array(21).fill(70), statBaseLevel: new Int32Array(21).fill(70), statXP: new Int32Array(21).fill(5000), statVersion: 1,
            invVersion: 1, var: new Int32Array(2048), varVersion: 1,
            chatText: [null], chatUsername: [null], chatType: [0], messageTick: [0], messageSequence: [0], nextMessageSequence: 0,
            menuNumEntries: 0, resumedPauseButton: false, mapFlagUnsetCount: 0,
            localPlayer: { name: 'Hero', x: 10 * 128, z: 10 * 128, routeX: Int32Array.of(10), routeZ: Int32Array.of(10), primaryAnim: -1, spotanimId: -1 },
            getClientCycle: () => 100, locSceneInfo: () => null, getDialogHistory: () => [], isShopOpen: () => false, isBankOpen: () => false,
            executeBotAction: () => ({ success: true }), pumpPackets: () => Promise.resolve(),
            setOnGameTickCallback(cb: any) { client._onTick = cb; },
        };
        client.players[1] = client.localPlayer;
        const collector = new BotStateCollector(client);
        client.collectBotState = (t: number) => collector.collectState(t, true);

        const sdk: any = Object.assign(Object.create({ handleMessage() {} }), {
            state: null, stateReceivedAt: 0, stateListeners: new Set(), pendingActions: new Map(),
            chatHistory: { record() {} }, config: { showChat: true },
        });
        const shim = createShim(client, sdk);
        shim.start();

        // Tick 1: unrecorded direct-shim state has lazy skills/inventory/equipment/nearbyLocs and native StandardSkillsArray + worldX/worldZ.
        client._onTick();
        const st1 = sdk.state;
        expect(typeof Object.getOwnPropertyDescriptor(st1, 'skills')?.get).toBe('function');
        expect(Array.isArray(st1.skills)).toBe(true);
        expect(st1.skills.Hitpoints).toBe(st1.skills[3]);
        expect(st1.skills.Fishing).toBe(st1.skills[10]);
        expect(st1.nearbyPlayers[0].worldX).toBe(3212);
        expect(st1.nearbyPlayers[0].worldZ).toBe(3210);

        // Tick 2 (skillsHit = true, unrecorded): skills stays lazy and still exposes named getters without Object.setPrototypeOf.
        client._onTick();
        const st2 = sdk.state;
        expect(typeof Object.getOwnPropertyDescriptor(st2, 'skills')?.get).toBe('function');
        expect(st2.skills.Hitpoints).toBe(st2.skills[3]);
        expect(st2.nearbyNpcs[0].reachable).toBe(true);

        // Trade open: amount populated natively on trade items.
        client.mainModalId = 3323;
        client._onTick();
        expect(sdk.state.trade.isOpen).toBe(true);
        expect(sdk.state.trade.myOffer[0].amount).toBe(77);
        client.mainModalId = -1;

        // Enclose NPC at (15,10) with walls and bump map.version -> per-tile NPC reach cache must invalidate immediately.
        map.addWall(15, 10, 0, 0, true);
        map.addWall(15, 10, 0, 1, true);
        map.addWall(15, 10, 0, 2, true);
        map.addWall(15, 10, 0, 3, true);
        map.version = 2;
        client._onTick();
        expect(sdk.state.nearbyNpcs[0].reachable).toBe(false);

        // Moving routeX[0] inside the enclosed tile without snapping player.x (and/or reachProbe.invalidate()) must invalidate via fillStamp.
        client.localPlayer.routeX[0] = 15;
        client._onTick();
        expect(sdk.state.nearbyNpcs[0].reachable).toBe(true);
        client.localPlayer.routeX[0] = 10;
        (collector as any).reachProbe.invalidate();
        client._onTick();
        expect(sdk.state.nearbyNpcs[0].reachable).toBe(false);

        // shim.record(next) / shim.record(null) must toggle _scNoRecord and keep cache tokens + _chatJsons fresh across transitions.
        const published: any[] = [];
        const fakeRec: any = {
            publish(_t: number, st: any) { published.push(st); },
            action() {}, result() {}, packets() {}, mark() {}, end() {}, stats: () => ({ ticks: 0, rawBytes: 0, cpuMs: 0, cut: false }),
        };
        client.chatText[0] = 'Hello';
        client.chatUsername[0] = '';
        client.messageTick[0] = 1;
        client.messageSequence[0] = 1;
        client.nextMessageSequence = 1;
        client._onTick();
        expect(sdk.state.gameMessages.length).toBe(1);
        expect(client._scNoRecord).toBe(true);
        // Attach recorder mid-session: _scNoRecord flips false, cache tokens + _chatJsons rebuild cleanly.
        shim.record(fakeRec);
        expect(client._scNoRecord).toBe(false);
        expect(published.length).toBe(1);
        expect(published[0].gameMessages.length).toBe(1);
        expect((collector as any)._chatJsons).toHaveLength(1);
        const skillsTokBefore = (collector as any)._skillsTok;
        const chatTokBefore = (collector as any)._chatTok;
        // Detach recorder, mutate chat (same length 1 -> 1) and skills while unrecorded, then re-attach recorder.
        shim.record(null);
        expect(client._scNoRecord).toBe(true);
        client.chatText[0] = 'Updated';
        client.messageSequence[0] = 2;
        client.nextMessageSequence = 2;
        client.statXP[0] = 9999;
        client.statVersion = 2;
        client._onTick();
        expect(sdk.state.skills[0].experience).toBe(9999);
        expect((collector as any)._chatJsons).toBeNull();
        expect((collector as any)._skillsTok).toBeGreaterThan(skillsTokBefore);
        expect((collector as any)._chatTok).toBeGreaterThan(chatTokBefore);
        shim.record(fakeRec);
        expect(client._scNoRecord).toBe(false);
        expect((collector as any)._chatJsons).toHaveLength(1);
        expect((collector as any)._chatJsons[0]).toContain('"Updated"');
        expect(published[1].skills[0].experience).toBe(9999);
        shim.record(null);
        expect(client._scNoRecord).toBe(true);

        // Synthetic non-collector state delivered via shim still receives fallback normalization.
        client.collectBotState = () => ({ nearbyPlayers: [{ x: 3201, z: 3202 }], trade: { myOffer: [{ id: 995, count: 12 }], theirOffer: [] }, skills: Array.from({ length: 21 }, (_, i) => ({ name: st1.skills[i].name, level: 1, baseLevel: 1, experience: 0 })) });
        client._onTick();
        expect(sdk.state.nearbyPlayers[0].worldX).toBe(3201);
        expect(sdk.state.trade.myOffer[0].amount).toBe(12);
        expect(sdk.state.skills.Hitpoints).toBe(sdk.state.skills[3]);

        shim.stop('done');
        expect(client._scNoRecord).toBeUndefined();
        expect(client._scDirectShim).toBeUndefined();
        expect(client._scTrustedRecord).toBeUndefined();
    } finally {
        ObjType.list = origObjList;
        IfType.list = origIfList;
    }
});

test('trusted shim TickRecorder fast-token path and raw NPC snapshot match stateDelta byte-for-byte while preserving lazy getters', async () => {
    installHeadlessClientSlim();
    await import(vendor('server/webclient/src/lite/dom-shim.ts'));
    const CollisionMap = (await import(vendor('server/webclient/src/dash3d/CollisionMap.ts'))).default as any;
    const ObjType = (await import(vendor('server/webclient/src/config/ObjType.ts'))).default as any;
    const IfType = (await import(vendor('server/webclient/src/config/IfType.ts'))).default as any;
    const { LocIndex } = await import(`${vendor('server/webclient/src/lite/world/LocIndex.ts')}?slimfastrec=1`);
    const { SceneLite } = await import(`${vendor('server/webclient/src/lite/world/SceneLite.ts')}?slimfastrec=1`);
    const { BotStateCollector } = await import(`${vendor('server/webclient/src/bot/StateCollector.ts')}?slimfastrec=1`);
    const { FAST_STATE_RECORD_KEY, stateDelta, tickRecorder } = await import('../tick-record');

    const origObjList = ObjType.list, origIfList = IfType.list;
    try {
        ObjType.list = (id: number) => ({ id, name: `Obj${id}`, cost: 10, iop: [null, null, null, null, 'Drop'] });
        IfType.list = [];
        IfType.list[3214] = { linkObjType: Int32Array.of(996, 0), linkObjNumber: Int32Array.of(50, 0) };
        IfType.list[1688] = { linkObjType: Int32Array.of(0, 0, 0, 1334), linkObjNumber: Int32Array.of(0, 0, 0, 1) };

        const layers = Array.from({ length: 5 }, () => ({ keys: new Int32Array(0), values: new Int32Array(0) }));
        const scene = new SceneLite(new (LocIndex as any)(layers));
        scene.setBase(3200, 3200);
        const map = new CollisionMap();
        map.version = 1;
        const npcTypeA = { id: 23, name: 'Knight', vislevel: 46, size: 1, op: ['Attack', 'Pickpocket', null, null, null] };
        const npcTypeB = { id: 24, name: 'Guard', vislevel: 21, size: 1, op: ['Attack', null, null, null, null] };
        const multiType = {
            id: 99, multinpc: true,
            getVisible: (vars: Int32Array) => (vars[500] === 1 ? npcTypeB : npcTypeA),
        };
        const npc1: any = { type: npcTypeA, x: 15 * 128, z: 10 * 128, routeX: Int32Array.of(15), routeZ: Int32Array.of(10), primaryAnim: -1, spotanimId: -1, faceEntity: -1, health: 40, totalHealth: 40, combatCycle: 0, damageCycles: new Int32Array(4) };
        const npc2: any = { type: multiType, x: 16 * 128, z: 10 * 128, routeX: Int32Array.of(16), routeZ: Int32Array.of(10), primaryAnim: -1, spotanimId: -1, faceEntity: -1, health: 22, totalHealth: 22, combatCycle: 0, damageCycles: new Int32Array(4) };
        let cycle = 100;
        const client: any = {
            world: scene, collision: [map, null, null, null], minusedlevel: 0, mapBuildBaseX: 3200, mapBuildBaseZ: 3200,
            ingame: true, mainModalId: -1, chatModalId: -1, sideIcon: [2423], selfSlot: 1,
            npcCount: 2, npcIds: Int32Array.of(1, 2), npc: [null, npc1, npc2],
            playerCount: 1, playerIds: Int32Array.of(1), players: [null, null],
            groundObj: [[], [], [], []], groundObjVersion: 1,
            statEffectiveLevel: new Int32Array(21).fill(70), statBaseLevel: new Int32Array(21).fill(70), statXP: new Int32Array(21).fill(5000), statVersion: 1,
            invVersion: 1, var: new Int32Array(2048), varVersion: 1,
            chatText: ['Welcome'], chatUsername: [''], chatType: [0], messageTick: [1], messageSequence: [1], nextMessageSequence: 1,
            menuNumEntries: 0, resumedPauseButton: false, mapFlagUnsetCount: 0,
            localPlayer: { name: 'Hero', x: 10 * 128, z: 10 * 128, routeX: Int32Array.of(10), routeZ: Int32Array.of(10), primaryAnim: -1, spotanimId: -1, damageCycles: new Int32Array(4) },
            getClientCycle: () => cycle, locSceneInfo: () => null, getDialogHistory: () => [], isShopOpen: () => false, isBankOpen: () => false,
            executeBotAction: () => ({ success: true }), pumpPackets: () => Promise.resolve(),
            setOnGameTickCallback(cb: any) { client._onTick = cb; },
        };
        client.players[1] = client.localPlayer;
        const collector = new BotStateCollector(client);
        client.collectBotState = (t: number) => collector.collectState(t, true);

        const sdk: any = Object.assign(Object.create({ handleMessage() {} }), {
            state: null, stateReceivedAt: 0, stateListeners: new Set(), pendingActions: new Map(),
            chatHistory: { record() {} }, config: { showChat: true },
        });
        const shim = createShim(client, sdk);
        const fastLines: string[] = [];
        const rec = tickRecorder(
            { account: 'Hero', server: 'localhost:8888', script: 'test.ts', argv: [], startedAt: 1 },
            { write(line) { fastLines.push(line); }, close() {} },
        );
        const refPrev = new Map<string, string>();
        const refLines: string[] = [];
        let lastSnapshotBeforeDeliver: any = null;
        const origCollect = client.collectBotState;
        client.collectBotState = (t: number) => {
            const st = origCollect(t);
            lastSnapshotBeforeDeliver = st;
            return st;
        };

        shim.start();
        shim.record(rec);
        // Reference first 'p' publication from shim.record(rec)
        const recSnap0 = JSON.parse(JSON.stringify(lastSnapshotBeforeDeliver));
        const d0 = stateDelta(refPrev, recSnap0);
        refLines.push(JSON.stringify({ k: 'p', t: 0, d: d0.d, ...(d0.x ? { x: d0.x } : {}) }) + '\n');

        const stepAndCheck = (t: number, expectLazyUnchanged: boolean) => {
            client._onTick();
            const st = sdk.state;
            // _scTrustedRecord must be false after pushState returns, so isCurrent() is false outside recorder.publish.
            expect(client._scTrustedRecord).toBe(false);
            expect((st as any)[FAST_STATE_RECORD_KEY]?.isCurrent(st)).toBe(false);
            if (expectLazyUnchanged) {
                expect(typeof Object.getOwnPropertyDescriptor(st, 'skills')?.get).toBe('function');
                expect(typeof Object.getOwnPropertyDescriptor(st, 'inventory')?.get).toBe('function');
                expect(typeof Object.getOwnPropertyDescriptor(st, 'equipment')?.get).toBe('function');
                expect(typeof Object.getOwnPropertyDescriptor(st, 'nearbyNpcs')?.get).toBe('function');
                expect(typeof Object.getOwnPropertyDescriptor(st, 'nearbyLocs')?.get).toBe('function');
                expect(typeof Object.getOwnPropertyDescriptor(st, 'dialog')?.get).toBe('function');
            }
            // Strip player.index added by deliverState to match the pre-deliver state passed to recorder.publish.
            const clone = JSON.parse(JSON.stringify(st));
            if (clone.player) delete clone.player.index;
            const d = stateDelta(refPrev, clone);
            refLines.push(JSON.stringify({ k: 's', t, d: d.d, ...(d.x ? { x: d.x } : {}) }) + '\n');
        };

        // Tick 1: completely stationary -> all lazy getters remain lazy across recorder.publish!
        stepAndCheck(1, true);
        // Tick 2: NPC1 enters combat hitbar window -> snapshot invalidates and emits HP!
        npc1.combatCycle = 150;
        npc1.health = 28;
        stepAndCheck(2, false);
        // Tick 3: stationary inside hitbar window -> stays lazy!
        cycle = 120;
        stepAndCheck(3, true);
        // Tick 4: cycle crosses combatCycle (hitbar expires) -> snapshot invalidates and clears HP to null!
        cycle = 160;
        stepAndCheck(4, false);
        // Tick 5: multinpc varVersion changes -> npc2 transforms from Knight to Guard!
        client.var[500] = 1;
        client.varVersion = 2;
        stepAndCheck(5, false);
        // Tick 6: NPC1 moves + wall encloses it -> reachability invalidates!
        map.addWall(15, 10, 0, 0, true);
        map.addWall(15, 10, 0, 1, true);
        map.addWall(15, 10, 0, 2, true);
        map.addWall(15, 10, 0, 3, true);
        map.version = 2;
        stepAndCheck(6, false);
        // Tick 7: bank noteMode toggles while closed -> bank token switches -4 -> -3!
        client.var[115] = 1;
        client.varVersion = 3;
        stepAndCheck(7, false);
        // Tick 8: stationary again -> lazy getters preserved!
        stepAndCheck(8, true);

        shim.stop('done');
        const actualDeltaLines = fastLines.filter(l => l.startsWith('{"k":"s"') || l.startsWith('{"k":"p"'));
        expect(actualDeltaLines).toEqual(refLines);
    } finally {
        ObjType.list = origObjList;
        IfType.list = origIfList;
    }
});

test('drainPacketsSync invokes overridden client.activate per packet while keeping unpatched prototype fast path', async () => {
    installHeadlessClientSlim();
    await import(vendor('server/webclient/src/lite/dom-shim.ts'));
    const { LiteClient } = await import(vendor('server/webclient/src/lite/LiteClient.ts'));
    const { drainPacketsSync } = await import(vendor('server/webclient/src/lite/protocol/incoming.ts'));
    const { default: Packet } = await import(vendor('server/webclient/src/io/Packet.ts'));
    const { ServerProtSizes } = await import(vendor('server/webclient/src/io/ServerProt.ts'));

    // Build a minimal synchronous stream reader carrying encoded packets with zero-key ISAAC.
    const makeStream = (raw: number[]) => {
        const bytes = Uint8Array.from(raw);
        let pos = 0;
        return {
            get available() { return bytes.length - pos; },
            readByteSync() { return pos < bytes.length ? bytes[pos++]! : -1; },
            readU16Sync() {
                if (pos + 2 > bytes.length) return -1;
                const v = (bytes[pos]! << 8) | bytes[pos + 1]!;
                pos += 2;
                return v;
            },
            readBytesSync(dst: Uint8Array, off: number, len: number) {
                if (pos + len > bytes.length) return false;
                dst.set(bytes.subarray(pos, pos + len), off);
                pos += len;
                return true;
            },
        };
    };

    // Opcode 115 (HINT_ARROW, 6 bytes: type=2, x=2785, z=9579, height=0) + 23 (IF_CLOSE, 0 bytes) + 119 (IF_OPENMAIN, 2 bytes: id=3559).
    expect(ServerProtSizes[115]).toBe(6);
    expect(ServerProtSizes[23]).toBe(0);
    expect(ServerProtSizes[119]).toBe(2);
    const wireBytes = [
        115, 2, (2785 >> 8) & 0xff, 2785 & 0xff, (9579 >> 8) & 0xff, 9579 & 0xff, 0,
        23,
        119, (3559 >> 8) & 0xff, 3559 & 0xff,
    ];

    const makeClient = (raw: number[]) => {
        const c = Object.create(LiteClient.prototype) as any;
        c.loggedOut = false;
        c.ptype = -1;
        c.ptype0 = -1;
        c.ptype1 = -1;
        c.ptype2 = -1;
        c.psize = 0;
        c.packetsReceived = 0;
        c.mainModalId = -1;
        c.chatModalId = -1;
        c.sideModalId = -1;
        c.dialogHistory = [];
        c.interfaces = { activate() {} };
        c.recordDispatchError = (op: number, err: unknown) => { throw new Error(`dispatch ${op}: ${String(err)}`); };
        c.conn = {
            stream: makeStream(raw),
            in: new Packet(new Uint8Array(64)),
            randomIn: { get nextInt() { return 0; } },
        };
        return c;
    };

    // 1. An observer such as recoveryWireTrace sees each packet with ptype0, psize and in.data populated.
    const hooked = makeClient(wireBytes);
    const origActivate = hooked.activate;
    const seen: { op: number; psize: number; recv: number; hintX?: number; hintZ?: number }[] = [];
    hooked.activate = function (this: any) {
        const entry: { op: number; psize: number; recv: number; hintX?: number; hintZ?: number } = {
            op: this.ptype0,
            psize: this.psize,
            recv: this.packetsReceived,
        };
        if (this.ptype0 === 115 && this.psize === 6) {
            const d: Uint8Array = this.conn.in.data;
            if (d[0] === 2) {
                entry.hintX = ((d[1]! & 0xff) << 8) | (d[2]! & 0xff);
                entry.hintZ = ((d[3]! & 0xff) << 8) | (d[4]! & 0xff);
            }
        }
        seen.push(entry);
        return origActivate.call(this);
    };
    expect(drainPacketsSync(hooked, 32)).toBe(3);
    expect(seen).toEqual([
        { op: 115, psize: 6, recv: 1, hintX: 2785, hintZ: 9579 },
        { op: 23, psize: 0, recv: 2 },
        { op: 119, psize: 2, recv: 3 },
    ]);
    expect(hooked.mainModalId).toBe(3559);
    expect([hooked.hintType, hooked.hintTileX, hooked.hintTileZ]).toEqual([2, 2785, 9579]);

    // 2. Restoring origActivate (= LiteClient.prototype.activate) returns to the hoisted 1-call-per-drain fast path.
    hooked.activate = origActivate;
    hooked.hintType = 0;
    hooked.hintTileX = hooked.hintTileZ = -1;
    let protoActivateCalls = 0;
    hooked.interfaces = { activate() { protoActivateCalls++; } };
    hooked.conn.stream = makeStream(wireBytes);
    expect(drainPacketsSync(hooked, 32)).toBe(3);
    expect(protoActivateCalls).toBe(1);
    expect([hooked.hintType, hooked.hintTileX, hooked.hintTileZ]).toEqual([2, 2785, 9579]);
});

test('direct-record serializers emit byte-for-byte identical nearbyLocs and nearbyNpcs while keeping lazy getters unmaterialized', async () => {
    installHeadlessClientSlim();
    await import(vendor('server/webclient/src/lite/dom-shim.ts'));
    const CollisionMap = (await import(vendor('server/webclient/src/dash3d/CollisionMap.ts'))).default as any;
    const ObjType = (await import(vendor('server/webclient/src/config/ObjType.ts'))).default as any;
    const LocType = (await import(vendor('server/webclient/src/config/LocType.ts'))).default as any;
    const IfType = (await import(vendor('server/webclient/src/config/IfType.ts'))).default as any;
    const { LocIndex } = await import(`${vendor('server/webclient/src/lite/world/LocIndex.ts')}?slimdirectrec=1`);
    const { SceneLite } = await import(`${vendor('server/webclient/src/lite/world/SceneLite.ts')}?slimdirectrec=1`);
    const { BotStateCollector } = await import(`${vendor('server/webclient/src/bot/StateCollector.ts')}?slimdirectrec=1`);
    const { stateDelta, tickRecorder } = await import('../tick-record');

    const origObjList = ObjType.list, origLocList = LocType.list, origIfList = IfType.list;
    try {
        ObjType.list = (id: number) => ({ id, name: `Obj${id}`, cost: 10, iop: [null, null, null, null, 'Drop'] });
        LocType.list = (id: number) => ({ id, name: id === 1276 ? 'Tree' : 'Door', op: [id === 1276 ? 'Chop down' : 'Open', null, null, null, null], width: 1, length: 1, blockwalk: id === 1276, forceapproach: 0 });
        IfType.list = [];
        IfType.list[3214] = { linkObjType: Int32Array.of(996, 0), linkObjNumber: Int32Array.of(25, 0) };
        IfType.list[1688] = { linkObjType: Int32Array.of(0, 0, 0, 1334), linkObjNumber: Int32Array.of(0, 0, 0, 1) };

        // Dense column (>10 locs across z=5..95) exercises binary search minZ + drCache across back-and-forth walking.
        const keysL2: number[] = [];
        const valsL2: number[] = [];
        for (let z = 5; z <= 95; z += 4) {
            const wx = 3220, wz = 3200 + z;
            const id = (z & 4) ? 1276 : 1530;
            keysL2.push(wx * 0x4000 + wz);
            valsL2.push((id << 7) | (10 << 2));
        }
        const layers = [
            { keys: new Int32Array(0), values: new Int32Array(0) },
            { keys: new Int32Array(0), values: new Int32Array(0) },
            { keys: Int32Array.from(keysL2), values: Int32Array.from(valsL2) },
            { keys: new Int32Array(0), values: new Int32Array(0) },
            { keys: new Int32Array(0), values: new Int32Array(0) },
        ];
        const scene = new SceneLite(new (LocIndex as any)(layers));
        scene.setBase(3200, 3200);
        const map = new CollisionMap();
        map.version = 1;

        const npcTypeA = { id: 23, name: 'Knight', vislevel: 46, size: 1, op: ['Attack', 'Pickpocket', null, null, null] };
        const npc1: any = { type: npcTypeA, x: 22 * 128, z: 50 * 128, routeX: Int32Array.of(22), routeZ: Int32Array.of(50), primaryAnim: -1, spotanimId: -1, faceEntity: -1, health: 40, totalHealth: 40, combatCycle: 0, damageCycles: new Int32Array(4) };
        let cycle = 100;
        const localPlayer: any = { name: 'Hero', x: 18 * 128, z: 50 * 128, routeX: Int32Array.of(18), routeZ: Int32Array.of(50), primaryAnim: -1, spotanimId: -1, damageCycles: new Int32Array(4) };
        const client: any = {
            world: scene, collision: [map, null, null, null], minusedlevel: 0, mapBuildBaseX: 3200, mapBuildBaseZ: 3200,
            ingame: true, mainModalId: -1, chatModalId: -1, sideIcon: [2423], selfSlot: 1,
            npcCount: 1, npcIds: Int32Array.of(1), npc: [null, npc1],
            playerCount: 1, playerIds: Int32Array.of(1), players: [null, localPlayer],
            groundObj: [[], [], [], []], groundObjVersion: 1,
            statEffectiveLevel: new Int32Array(21).fill(70), statBaseLevel: new Int32Array(21).fill(70), statXP: new Int32Array(21).fill(5000), statVersion: 1,
            invVersion: 1, var: new Int32Array(2048), varVersion: 1,
            chatText: [], chatUsername: [], chatType: [], messageTick: [], messageSequence: [], nextMessageSequence: 0,
            menuNumEntries: 0, resumedPauseButton: false, mapFlagUnsetCount: 0,
            localPlayer,
            getClientCycle: () => cycle, locSceneInfo: () => null, getDialogHistory: () => [], isShopOpen: () => false, isBankOpen: () => false,
            executeBotAction: () => ({ success: true }), pumpPackets: () => Promise.resolve(),
            setOnGameTickCallback(cb: any) { client._onTick = cb; },
        };
        const collector = new BotStateCollector(client);
        client.collectBotState = (t: number) => collector.collectState(t, true);

        const sdk: any = Object.assign(Object.create({ handleMessage() {} }), {
            state: null, stateReceivedAt: 0, stateListeners: new Set(), pendingActions: new Map(),
            chatHistory: { record() {} }, config: { showChat: true },
        });
        const shim = createShim(client, sdk);
        const fastLines: string[] = [];
        const rec = tickRecorder(
            { account: 'Hero', server: 'localhost:8888', script: 'test.ts', argv: [], startedAt: 1 },
            { write(line) { fastLines.push(line); }, close() {} },
        );
        const refPrev = new Map<string, string>();
        const refLines: string[] = [];
        let lastCollected: any = null;
        const origCollect = client.collectBotState;
        client.collectBotState = (t: number) => {
            const st = origCollect(t);
            lastCollected = st;
            return st;
        };

        shim.start();
        shim.record(rec);
        const d0 = stateDelta(refPrev, JSON.parse(JSON.stringify(lastCollected)));
        refLines.push(JSON.stringify({ k: 'p', t: 0, d: d0.d, ...(d0.x ? { x: d0.x } : {}) }) + '\n');

        const step = (t: number, materializeLocs = false, materializeNpcs = false) => {
            client._onTick();
            const st = sdk.state;
            // Direct recording must keep nearbyLocs & nearbyNpcs lazy even on walking/moving ticks.
            expect(typeof Object.getOwnPropertyDescriptor(st, 'nearbyLocs')?.get).toBe('function');
            expect(typeof Object.getOwnPropertyDescriptor(st, 'nearbyNpcs')?.get).toBe('function');
            if (materializeLocs) expect(st.nearbyLocs.length).toBeGreaterThan(0);
            if (materializeNpcs) expect(st.nearbyNpcs.length).toBe(1);
            const clone = JSON.parse(JSON.stringify(st));
            if (clone.player) delete clone.player.index;
            const d = stateDelta(refPrev, clone);
            refLines.push(JSON.stringify({ k: 's', t, d: d.d, ...(d.x ? { x: d.x } : {}) }) + '\n');
        };

        // Tick 1: walk east -> direct locs & npcs serialize without materializing lazy getters
        localPlayer.x = 19 * 128; localPlayer.routeX[0] = 19;
        step(1);
        // Tick 2: stationary -> both _locDirectTok and _npcSnapReady skip in O(1)
        step(2);
        // Tick 3: walk back west (exercises drCache reuse) + NPC moves + script materializes both after publish
        localPlayer.x = 18 * 128; localPlayer.routeX[0] = 18;
        npc1.x = 23 * 128; npc1.routeX[0] = 23;
        step(3, true, true);
        // Tick 4: stationary after script materialization -> shared tokens keep skipping cleanly
        step(4);
        // Tick 5: scanNearbyLocs invalidates direct loc cache cleanly, then NPC enters hitbar window
        collector.scanNearbyLocs();
        npc1.combatCycle = 150; npc1.health = 25;
        step(5);

        shim.stop('done');
        const actual = fastLines.filter(l => l.startsWith('{"k":"s"') || l.startsWith('{"k":"p"'));
        expect(actual).toEqual(refLines);
    } finally {
        ObjType.list = origObjList;
        LocType.list = origLocList;
        IfType.list = origIfList;
    }
});
