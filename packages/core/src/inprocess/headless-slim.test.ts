import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
    SLIM_TRANSFORMS,
    installHeadlessClientSlim,
    releaseSessionClient,
    slimCacheSource,
    slimCollisionBuilderSource,
    slimCollisionMapSource,
    slimIfTypeSource,
    slimIncomingSource,
    slimInterfacesSource,
    slimLiteClientSource,
    slimLocTypeSource,
    slimLruCacheSource,
    slimModelSource,
    slimNpcTypeSource,
    slimObjTypeSource,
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

const readVendor = (rel: string) => readFileSync(vendor(rel), 'utf8').replace(/\r\n/g, '\n');

test('every headless-slim transform matches its pinned vendor source and falls back cleanly on unknown source', () => {
    const cases: [string, (s: string) => string][] = [
        ['server/webclient/src/datastruct/LruCache.ts', slimLruCacheSource],
        ['server/webclient/src/dash3d/Model.ts', slimModelSource],
        ['server/webclient/src/dash3d/Pix3D.ts', slimPix3dSource],
        ['server/webclient/src/lite/cache.ts', slimCacheSource],
        ['server/webclient/src/config/IfType.ts', slimIfTypeSource],
        ['server/webclient/src/config/LocType.ts', slimLocTypeSource],
        ['server/webclient/src/config/NpcType.ts', slimNpcTypeSource],
        ['server/webclient/src/config/ObjType.ts', slimObjTypeSource],
        ['server/webclient/src/config/SeqType.ts', slimSeqTypeSource],
        ['server/webclient/src/config/SpotType.ts', slimSpotTypeSource],
        ['server/webclient/src/lite/interfaces.ts', slimInterfacesSource],
        ['server/webclient/src/lite/LiteClient.ts', slimLiteClientSource],
        ['server/webclient/src/lite/world/SceneLite.ts', slimSceneLiteSource],
        ['server/webclient/src/dash3d/CollisionMap.ts', slimCollisionMapSource],
        ['server/webclient/src/bot/StateCollector.ts', slimStateCollectorSource],
        ['server/webclient/src/bot/reach.ts', slimReachSource],
        ['server/webclient/src/lite/protocol/zone.ts', slimZoneSource],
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
    expect(com.modelAnim).toBe(-1);
    expect(com.targetMask).toBe(-1);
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
});

test('adversarial: ReachProbe reuses fill on invalidate when CollisionMap is unchanged, and recomputes on CollisionMap mutation', async () => {
    installHeadlessClientSlim();
    await import(vendor('server/webclient/src/lite/dom-shim.ts'));
    const CollisionMap = (await import(`${vendor('server/webclient/src/dash3d/CollisionMap.ts')}?slimver=1`)).default as any;
    const { ReachProbe } = await import(`${vendor('server/webclient/src/bot/reach.ts')}?slimver=1`);

    const map = new CollisionMap();
    const initialVersion = map.version;
    expect(typeof initialVersion).toBe('number');

    const probe = new ReachProbe({ collision: [map], minusedlevel: 0, localPlayer: { routeX: new Int32Array([5]), routeZ: new Int32Array([5]) } });
    expect(probe.canReachTile(10, 10)).toBe(true);
    const genAfterFirst = (probe as any).generation;

    // Invalidate without changing CollisionMap or player tile -> reuses cached fill!
    probe.invalidate();
    expect(probe.canReachTile(11, 11)).toBe(true);
    expect((probe as any).generation).toBe(genAfterFirst);

    // Adversarial mutation: wall off tile (10, 10) WITHOUT moving player -> version increments, fill MUST recompute!
    for (let z = 1; z < 103; z++) map.blockGround(8, z);
    expect(map.version).toBeGreaterThan(initialVersion);
    probe.invalidate();
    expect(probe.canReachTile(10, 10)).toBe(false);
    expect((probe as any).generation).toBeGreaterThan(genAfterFirst);

    // Unblock doorway without moving player -> recomputes again and restores reachability!
    map.unblockGround(8, 5);
    probe.invalidate();
    expect(probe.canReachTile(10, 10)).toBe(true);
});

test('adversarial: LiteClient.tickCycles(n) matches n sequential tickCycle() calls across delayed, looping, and spot anims', async () => {
    installHeadlessClientSlim();
    await import(vendor('server/webclient/src/lite/dom-shim.ts'));
    const { LiteClient } = await import(`${vendor('server/webclient/src/lite/LiteClient.ts')}?slimbatch=1`) as any;
    const SeqType = (await import(vendor('server/webclient/src/config/SeqType.ts'))).default as any;
    const SpotType = (await import(vendor('server/webclient/src/config/SpotType.ts'))).default as any;

    const prevSeqList = SeqType.list;
    const prevSpotList = SpotType.list;
    try {
        const mkSeq = (delays: number[], loops: number, maxloops: number) => ({
            numFrames: delays.length,
            loops,
            maxloops,
            getDelay: (f: number) => delays[f] ?? 1,
        });
        SeqType.list = [
            mkSeq([2, 3, 2], -1, 99),   // 0: one-shot
            mkSeq([1, 2], 2, 3),        // 1: looping
            mkSeq([1, 1, 1], 1, 2),     // 2: fast multi-loop
        ];
        SpotType.list = [
            { seq: mkSeq([2, 2, 3], -1, 99) },
            {}, // no seq
        ];

        const makeEntity = (overrides: Record<string, number>) => ({
            spotanimId: -1, spotanimLastCycle: 0, spotanimFrame: -1, spotanimCycle: 0,
            primaryAnim: -1, primaryAnimDelay: 0, primaryAnimFrame: 0, primaryAnimCycle: 0, primaryAnimLoop: 0,
            ...overrides,
        });

        const cases = [
            { animSpeed: 1, entity: makeEntity({ primaryAnim: 0, primaryAnimDelay: 0 }) },
            { animSpeed: 2, entity: makeEntity({ primaryAnim: 0, primaryAnimDelay: 5 }) },
            { animSpeed: 2, entity: makeEntity({ primaryAnim: 1, primaryAnimDelay: 3, spotanimId: 0, spotanimLastCycle: 105 }) },
            { animSpeed: 3, entity: makeEntity({ primaryAnim: 2, primaryAnimDelay: 0, spotanimId: 1, spotanimLastCycle: 112 }) },
            { animSpeed: 2, entity: makeEntity({ primaryAnim: 99, primaryAnimDelay: 4, spotanimId: 0, spotanimLastCycle: 120 }) },
        ];

        for (const count of [1, 2, 7, 15, 30]) {
            for (const c of cases) {
                const a = Object.create(LiteClient.prototype);
                a.cycle = { value: 100 };
                a.tickSpeedMultiplier = c.animSpeed;
                a.playerCount = 0; a.npcCount = 0; a.playerIds = []; a.npcIds = []; a.players = []; a.npc = [];
                a.interfaces = { activate() {} };
                a.localPlayer = { ...c.entity };

                const b = Object.create(LiteClient.prototype);
                b.cycle = { value: 100 };
                b.tickSpeedMultiplier = c.animSpeed;
                b.playerCount = 0; b.npcCount = 0; b.playerIds = []; b.npcIds = []; b.players = []; b.npc = [];
                b.interfaces = { activate() {} };
                b.localPlayer = { ...c.entity };

                for (let i = 0; i < count; i++) a.tickCycle();
                b.tickCycles(count);

                expect(b.cycle.value).toBe(a.cycle.value);
                expect(b.localPlayer).toEqual(a.localPlayer);
            }
        }
    } finally {
        SeqType.list = prevSeqList;
        SpotType.list = prevSpotList;
    }
});

test('regression: LocType.list and NpcType.list cache distinct IDs across >15 IDs without ring-buffer aliasing and reset on init()', async () => {
    installHeadlessClientSlim();
    await import(vendor('server/webclient/src/lite/dom-shim.ts'));
    const Packet = (await import(vendor('server/webclient/src/io/Packet.ts'))).default as any;
    const LocType = (await import(`${vendor('server/webclient/src/config/LocType.ts')}?slimloc=1`)).default as any;
    const NpcType = (await import(`${vendor('server/webclient/src/config/NpcType.ts')}?slimnpc=1`)).default as any;

    const buildConfig = (count: number, namePrefix: string, op0Prefix?: string) => {
        const datPkt = Packet.alloc(2);
        const idxPkt = Packet.alloc(1);
        datPkt.p2(count);
        idxPkt.p2(count);
        for (let i = 0; i < count; i++) {
            const start = datPkt.pos;
            datPkt.p1(2);
            datPkt.pjstr(`${namePrefix}${i}`);
            if (op0Prefix) {
                datPkt.p1(30);
                datPkt.pjstr(`${op0Prefix}${i}`);
            }
            datPkt.p1(0);
            idxPkt.p2(datPkt.pos - start);
        }
        return {
            dat: datPkt.data.subarray(0, datPkt.pos),
            idx: idxPkt.data.subarray(0, idxPkt.pos),
        };
    };

    const prevLoc = { numDefinitions: LocType.numDefinitions, idx: LocType.idx, dat: LocType.dat, recent: LocType.recent, all: LocType.all };
    const prevNpc = { numDefinitions: NpcType.numDefinitions, idx: NpcType.idx, dat: NpcType.dat, recent: NpcType.recent, all: NpcType.all };
    try {
        const locA = buildConfig(25, 'Door-', 'Open-');
        LocType.init({ read: (n: string) => (n === 'loc.dat' ? locA.dat : locA.idx) });

        // Fetch 20 distinct IDs (>10 ring buffer size): previously returned objects would be mutated in place on slot wraparound.
        const refs = Array.from({ length: 20 }, (_, i) => LocType.list(i));
        for (let i = 0; i < 20; i++) {
            expect(refs[i].id).toBe(i);
            expect(refs[i].name).toBe(`Door-${i}`);
            expect(refs[i].op?.[0]).toBe(`Open-${i}`);
            expect(LocType.list(i)).toBe(refs[i]);
        }

        // Re-running init() with new data must discard previous all[] entries cleanly.
        const locB = buildConfig(12, 'Gate-', 'Push-');
        LocType.init({ read: (n: string) => (n === 'loc.dat' ? locB.dat : locB.idx) });
        expect(LocType.list(0)).not.toBe(refs[0]);
        expect(LocType.list(0).name).toBe('Gate-0');
        expect(LocType.list(0).op?.[0]).toBe('Push-0');

        const npcA = buildConfig(25, 'Npc-', 'Talk-');
        NpcType.init({ read: (n: string) => (n === 'npc.dat' ? npcA.dat : npcA.idx) });
        const npcRefs = Array.from({ length: 24 }, (_, i) => NpcType.list(i));
        for (let i = 0; i < 24; i++) {
            expect(npcRefs[i].id).toBe(i);
            expect(npcRefs[i].name).toBe(`Npc-${i}`);
            expect(NpcType.list(i)).toBe(npcRefs[i]);
        }
    } finally {
        Object.assign(LocType, prevLoc);
        Object.assign(NpcType, prevNpc);
    }
});

test('adversarial: ObjType.list cache invalidates on memServer flip and re-init()', async () => {
    installHeadlessClientSlim();
    await import(vendor('server/webclient/src/lite/dom-shim.ts'));
    const Packet = (await import(vendor('server/webclient/src/io/Packet.ts'))).default as any;
    const ObjType = (await import(`${vendor('server/webclient/src/config/ObjType.ts')}?slimobj=1`)).default as any;

    const buildObjConfig = (label: string) => {
        const datPkt = Packet.alloc(1);
        const idxPkt = Packet.alloc(1);
        datPkt.p2(2);
        idxPkt.p2(2);
        // 0: f2p item
        let start = datPkt.pos;
        datPkt.p1(2); datPkt.pjstr(`${label}-f2p`); datPkt.p1(0);
        idxPkt.p2(datPkt.pos - start);
        // 1: members item
        start = datPkt.pos;
        datPkt.p1(2); datPkt.pjstr(`${label}-mem`); datPkt.p1(16); datPkt.p1(0);
        idxPkt.p2(datPkt.pos - start);
        return {
            dat: datPkt.data.subarray(0, datPkt.pos),
            idx: idxPkt.data.subarray(0, idxPkt.pos),
        };
    };

    const prevObj = { numDefinitions: ObjType.numDefinitions, idx: ObjType.idx, dat: ObjType.dat, recent: ObjType.recent, memServer: ObjType.memServer, all: ObjType.all, allMembers: ObjType.allMembers };
    try {
        const cfgA = buildObjConfig('A');
        ObjType.init({ read: (n: string) => (n === 'obj.dat' ? cfgA.dat : cfgA.idx) }, true);
        expect(ObjType.list(0).name).toBe('A-f2p');
        expect(ObjType.list(1).name).toBe('A-mem');

        // Flip memServer to false: members item cache must invalidate and return 'Members Object'.
        ObjType.memServer = false;
        expect(ObjType.list(1).name).toBe('Members Object');

        // Flip back to true and re-init with different names: cache must reset.
        const cfgB = buildObjConfig('B');
        ObjType.init({ read: (n: string) => (n === 'obj.dat' ? cfgB.dat : cfgB.idx) }, true);
        expect(ObjType.list(0).name).toBe('B-f2p');
        expect(ObjType.list(1).name).toBe('B-mem');
    } finally {
        Object.assign(ObjType, prevObj);
    }
});

test('adversarial: slimmed SceneLite observes addLoc, delLoc, and clearZoneOverlay even with overlay.size > 0 guard', async () => {
    installHeadlessClientSlim();
    await import(vendor('server/webclient/src/lite/dom-shim.ts'));
    const LocType = (await import(vendor('server/webclient/src/config/LocType.ts'))).default as any;
    const { SceneLite } = await import(`${vendor('server/webclient/src/lite/world/SceneLite.ts')}?slimscene=1`) as any;

    const origList = LocType.list;
    try {
        LocType.list = () => ({ active: true });
        const staticLocs = new Map<string, number>([['0,3200,3200,0', (100 << 7) | (10 << 2) | 0]]);
        const index = {
            lookup: (layer: number, level: number, wx: number, wz: number) =>
                staticLocs.get(`${level},${wx},${wz},${layer}`) ?? 0,
        };
        const scene = new SceneLite(index);
        scene.setBase(3190, 3190);

        // Static lookup when overlay is empty (wall layer id=100 is LocLayer.WALL=0 when shape=0, ground=2 when shape=10).
        expect((scene.wallType(0, 10, 10) >> 14) & 0x7fff).toBe(100);
        // Add wall overlay (shape=0, wall id=200) at (3200, 3200)
        scene.addLoc(0, 3200, 3200, 200, 0, 1);
        expect((scene.wallType(0, 10, 10) >> 14) & 0x7fff).toBe(200);
        // Delete it
        scene.delLoc(0, 3200, 3200, 0);
        expect(scene.wallType(0, 10, 10)).toBe(0);
        // Reset its 8x8 zone (3200..3207, 3200..3207) -> reverts back to static id 100
        scene.clearZoneOverlay(0, 3200, 3200);
        expect((scene.wallType(0, 10, 10) >> 14) & 0x7fff).toBe(100);
    } finally {
        LocType.list = origList;
    }
});
