import {expect, test} from 'bun:test';
import {Database} from 'bun:sqlite';
import {mkdirSync, mkdtempSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename, join} from 'node:path';
import {RESTOCK_WAIT_MAX_TICKS} from '../../core/src/wait-offline';
import {createSaveData} from '../../../vendor/rs-sdk/sdk/test/utils/save-generator';
import {advanceWhileAlone, advanceWhileOffline, frameReceiptsEnabled, handleSaveRequest, observePracticeFrames, observeQuestPoints, observeWorldPhases, serveSaveRequest, type SaveWorld} from '../src/save-endpoint';

test('practice timing preserves engine order, isolates warm cases and tolerates a closed sink', () => {
    let time = 0;
    const lines: string[] = [];
    const w = {
        n: 0, simTrace() { time += 1; }, processNpcs() { time += 2; },
        processInfo() { time += 3; }, processCleanup() { time += 4; },
        cycle() { this.simTrace(); this.processNpcs(); this.processInfo(); this.processCleanup(); return ++this.n; }
    };
    const reset = observeWorldPhases(w, line => { lines.push(line); throw Error('closed'); }, () => time)!;
    expect(w.cycle()).toBe(1);
    reset();
    for (let i = 0; i < 99; i++) w.cycle();
    expect(lines).toEqual([]);
    expect(w.cycle()).toBe(101);
    expect(lines).toEqual(['SIM_PHASE_US 100000 200000 300000 400000 1000000\n']);
    expect(observeWorldPhases({}, () => {})).toBeUndefined();
});
import {addEntry, endpointBase, entryBytes, findEntry, loadSnapshot, readLibrary, replaceCheckpoint, summarize} from '../src/save-library';

test('server receipts require an instrumented lockstep action trace', () => {
    const env = { SIM_LOCKSTEP: '1', BENCH_PACKET_COUNTS: '1', SIM_ACTION_FILE: 'trace.actions' };
    expect(frameReceiptsEnabled(env)).toBe(true);
    for (const key of Object.keys(env)) expect(frameReceiptsEnabled({ ...env, [key]: '' })).toBe(false);
    expect(frameReceiptsEnabled({ ...env, BENCH_PACKET_COUNTS: '0' })).toBe(false);
});

test('frame receipts count complete reads per connection, preserve dispatch and omit payloads', () => {
    class MoveClick { secret = 'never logged'; }
    let tick = 7;
    const lines: string[] = [];
    const decoder = { calls: 0, decode() { this.calls++; return new MoveClick(); } };
    const handler = { calls: 0, handle(_message: object, player: { delayed: boolean }) {
        this.calls++;
        player.delayed = true;
        return this.calls === 1;
    } };
    const repo = {
        decoders: new Map([[77, decoder]]), handlers: new Map([[77, handler]]),
        getDecoder(prot: { id: number }) { return this.decoders.get(prot.id); },
    };
    class Player {
        client = {};
        delayed = false;
        opcode = 77;
        constructor(public username: string) {}
        read() {
            if (this.opcode < 0) return false;
            const codec = repo.getDecoder({ id: this.opcode });
            if (codec) repo.handlers.get(this.opcode)?.handle(codec.decode(), this);
            return true;
        }
    }
    const reset = observePracticeFrames(Player.prototype, repo, 181, () => tick, line => lines.push(line));
    const a = new Player('runner'), b = new Player('other');
    expect(a.read()).toBe(true);
    a.opcode = -1;
    expect(a.read()).toBe(false);
    a.opcode = 181;
    expect(a.read()).toBe(true);
    b.opcode = 99;
    b.read();
    tick++;
    a.client = {};
    a.opcode = -1;
    expect(a.read()).toBe(false);
    a.client = {};
    a.opcode = 77;
    a.read();
    reset();
    a.read();
    expect(decoder.calls).toBe(3);
    expect(handler.calls).toBe(3);
    expect(lines).toEqual([
        't=7 runner frame session=1 ordinal=1 opcode=77 kind=MoveClick ok=true delayed=true',
        't=7 runner frame session=1 ordinal=2 opcode=181 kind=NoTimeout ok=false delayed=true',
        't=7 other frame session=1 ordinal=1 opcode=99 kind=Undecoded ok=false delayed=false',
        't=8 runner frame session=3 ordinal=1 opcode=77 kind=MoveClick ok=false delayed=true',
        't=8 runner frame session=1 ordinal=1 opcode=77 kind=MoveClick ok=false delayed=true',
    ]);
});

test('practice snapshots carry the QP transition clock and relogs only for the player who changed QP', async () => {
    class Player {
        vars = new Int32Array(102);
        playtime = 11;
        playtimeMs = 4400;
        relogs: number | undefined = 2;
        setVar(id: number, value: number | string) {
            if (typeof value === 'number') this.vars[id] = value;
        }
        save() { return new Uint8Array([23]); }
    }
    let qpId = -1;
    const changes: unknown[] = [];
    observeQuestPoints(Player.prototype, () => qpId, (p, stamp) => changes.push([p, stamp]));
    const player = new Player();
    const get = (p: Player) => handleSaveRequest({ currentTick: 99, getPlayerByUsername: () => p },
        new Request('http://127.0.0.1:8912/save/runner'));
    player.setVar(4, 7);
    expect(player.vars[4]).toBe(7);
    qpId = 101;
    player.vars[101] = 144;
    player.setVar(101, 144);
    expect(get(player).headers.get('x-quest-clock')).toBeNull();
    player.setVar(101, 145);
    player.playtime += 3;
    player.playtimeMs += 1200;
    player.relogs = 5;
    player.setVar(101, 145);
    player.setVar(101, 'ignored');
    player.setVar(100, 145);
    const response = get(player);
    expect(await response.bytes()).toEqual(new Uint8Array([23]));
    expect(JSON.parse(response.headers.get('x-quest-clock')!)).toEqual({ before: 144, qp: 145, playtime: 11, playtimeMs: 4400, relogs: 2 });
    expect(changes).toEqual([[player, JSON.parse(response.headers.get('x-quest-clock')!)]]);
    // A later quest keeps the change that closed the board before it.
    player.setVar(101, 147);
    player.playtime += 4;
    player.playtimeMs += 1600;
    player.setVar(101, 150);
    expect(JSON.parse(get(player).headers.get('x-quest-clock')!)).toEqual({ before: 147, qp: 150, playtime: 18, playtimeMs: 7200, relogs: 5, earlier: [
        { before: 144, qp: 145, playtime: 11, playtimeMs: 4400, relogs: 2 },
        { before: 145, qp: 147, playtime: 14, playtimeMs: 5600, relogs: 5 },
    ] });
    expect(changes.at(-1)).toEqual([player, { before: 147, qp: 150, playtime: 18, playtimeMs: 7200, relogs: 5 }]);
    // The next login of the same name goes on with the history, and a reset to an older save starts a new one.
    const login = (username: string, qp: number, playtime: number) => {
        const next: InstanceType<typeof Player> & { username?: string } = new Player();
        next.username = username;
        next.vars[101] = qp;
        next.playtime = playtime;
        return next;
    };
    const steps = (p: InstanceType<typeof Player>): number[] => {
        const clock = JSON.parse(get(p).headers.get('x-quest-clock')!) as { qp: number; earlier?: { qp: number }[] };
        return [...clock.earlier ?? [], clock].map(c => c.qp);
    };
    const one = login('ironrun', 145, 20);
    one.setVar(101, 147);
    const two = login('ironrun', 147, 30);
    expect(get(two).headers.get('x-quest-clock')).toBeNull();
    two.setVar(101, 148);
    expect(steps(two)).toEqual([147, 148]);
    const older = login('ironrun', 148, 10);
    older.setVar(101, 150);
    expect(steps(older)).toEqual([150]);
    const other = login('ironrun', 145, 40);
    other.setVar(101, 147);
    expect(steps(other)).toEqual([147]);
    const legacyPlayer = new Player();
    legacyPlayer.relogs = undefined;
    legacyPlayer.vars[101] = 144;
    legacyPlayer.setVar(101, 145);
    expect(JSON.parse(get(legacyPlayer).headers.get('x-quest-clock')!)).toEqual({ before: 144, qp: 145, playtime: 11, playtimeMs: 4400 });
    expect(get(new Player()).headers.get('x-quest-clock')).toBeNull();
});

test('offline wait starts after pending logout clears and advances only once', async () => {
    const world: SaveWorld = { currentTick: 7, logoutRequests: new Map([['runner', {}]]), cycle() { this.currentTick++; }, getPlayerByUsername: () => undefined };
    const {SIM_LOCKSTEP, SIM_DET} = process.env;
    try {
        process.env.SIM_LOCKSTEP = process.env.SIM_DET = '1';
        const result = serveSaveRequest(world, new Request('http://127.0.0.1/offline/102', {method:'POST'}));
        expect(world.currentTick).toBe(7);
        world.logoutRequests = new Map();
        expect(await (await result).json()).toEqual({start:7, tick:109});
    } finally {
        if (SIM_LOCKSTEP === undefined) delete process.env.SIM_LOCKSTEP; else process.env.SIM_LOCKSTEP = SIM_LOCKSTEP;
        if (SIM_DET === undefined) delete process.env.SIM_DET; else process.env.SIM_DET = SIM_DET;
    }
});

test('only the idle lockstep world can advance a logged-out respawn', () => {
    const world: SaveWorld = { currentTick: 71, cycle() { this.currentTick++; }, getPlayerByUsername: () => undefined };
    expect(advanceWhileOffline(world, 102, false).ok).toBe(false);
    expect(advanceWhileOffline(world, RESTOCK_WAIT_MAX_TICKS + 1, true).ok).toBe(false);
    world.players = [{}];
    expect(advanceWhileOffline(world, 102, true).ok).toBe(false);
    world.players = [];
    world.loginRequests = {size: 1};
    expect(advanceWhileOffline(world, 102, true).ok).toBe(false);
    expect(world.currentTick).toBe(71);
    world.loginRequests.size = 0;
    expect(advanceWhileOffline(world, 102, true).ok).toBe(true);
    expect(world.currentTick).toBe(173);
    // The longest wait that the runner takes whole.
    expect(advanceWhileOffline(world, RESTOCK_WAIT_MAX_TICKS, true).ok).toBe(true);
});

test('a character with a dead client keeps the parked world running until the engine takes it out', async () => {
    const player = { username: 'aiob_7', levels: new Uint8Array(21).fill(40), client: { state: 1 } };
    const world: SaveWorld = {
        currentTick: 100, players: [undefined, player], getPlayerByUsername: () => undefined,
        cycle() {
            this.currentTick++;
            player.levels[3] = this.currentTick === 105 ? 7 : 20;
            if (this.currentTick === 130) this.players = [undefined, undefined];
        },
    };
    expect(advanceWhileAlone(world, 10, false).ok).toBe(false);
    expect(advanceWhileAlone(world, 1001, true).ok).toBe(false);
    expect(advanceWhileAlone(world, 10, true).ok).toBe(false);
    expect(world.currentTick).toBe(100);
    player.client = { state: 0 };
    expect(await advanceWhileAlone(world, 10, true).json()).toEqual({ start: 100, tick: 110, standing: ['aiob_7'], low: { aiob_7: 7 } });
    expect(await advanceWhileAlone(world, 100, true).json()).toEqual({ start: 110, tick: 130, standing: [], low: { aiob_7: 20 } });
});
import {checkExpect, pointBotAt, TickWindow} from '../src/rehearse';
import {pidsFile} from '../src/stack';

// createSaveData stamps the clock into each save, so the fixture is built once.
const SMITH = createSaveData({position: {x: 3274, z: 3186, level: 0}, skills: {Smithing: 50},
    inventory: [{id: 440, count: 1}, {id: 440, count: 1}, {id: 2351, count: 1}], bank: [{id: 440, count: 200}, {id: 995, count: 77}]});
const smith = () => SMITH.slice();
const tmp = (p: string) => mkdtempSync(join(tmpdir(), p));

test('summary reads position, trained skills, pack, worn and bank from the binary save', () => {
    const s = summarize(smith());
    expect(s.position).toEqual({x: 3274, z: 3186, level: 0});
    expect(s.skills.Smithing!.level).toBe(50);
    expect(s.skills.Hitpoints!.level).toBe(10);
    expect(s.skills.Magic).toBeUndefined();
    expect(s.inventory).toEqual({440: 2, 2351: 1});
    expect(s.bank).toEqual({440: 200, 995: 77});
    expect(s.worn).toEqual({});
});

test('a corrupt save is refused before the library writes anything', () => {
    const dir = tmp('savelib-');
    const bad = smith().slice();
    bad[10] ^= 1;
    expect(() => addEntry({name: 'bad', bytes: bad, source: {account: 'x', via: 'file', tick: null}, segment: 's', rsSdk: 'r'}, dir)).toThrow(/CRC/);
    expect(readLibrary(dir).entries).toEqual([]);
});

test('library entry keeps name, source, segment, engine revision and summary; replace keeps one entry; segments survive', () => {
    const dir = tmp('savelib-');
    writeFileSync(join(dir, 'library.json'), JSON.stringify({entries: [], segments: [{id: 'keep'}]}));
    const input = {name: 'smith-50', bytes: smith(), source: {account: 'flsmith1', via: 'endpoint' as const, tick: 1234}, segment: 'anvil input', rsSdk: 'b565f2d9'};
    addEntry(input, dir);
    const e = addEntry({...input, segment: 'anvil input, replaced'}, dir);
    const lib = readLibrary(dir) as {entries: unknown[]; segments: unknown[]};
    expect(lib.entries.length).toBe(1);
    expect(lib.segments).toEqual([{id: 'keep'}]);
    expect(findEntry('smith-50', dir)).toEqual(e);
    expect(e.source).toEqual({account: 'flsmith1', via: 'endpoint', tick: 1234});
    expect(e.engine).toEqual({rsSdk: 'b565f2d9', saveVersion: summarize(smith()).version});
    expect(e.summary.inventory[2351]).toBe(1);
    expect(entryBytes(e, dir)).toEqual(Buffer.from(smith()));
    writeFileSync(join(dir, e.file), Buffer.from(smith()).fill(0xff, 20, 21));
    expect(() => entryBytes(e, dir)).toThrow(/sha256/);
    expect(() => addEntry({...input, name: 'Bad Name'}, dir)).toThrow(/invalid library name/);
    expect(() => addEntry({...input, name: 'ok', segment: ' '}, dir)).toThrow(/route segment/);
});

function fakeRoot(version = 9) {
    const root = tmp('rssdk-');
    mkdirSync(join(root, 'server/engine/src/engine/entity'), {recursive: true});
    writeFileSync(join(root, 'server/engine/src/engine/entity/PlayerLoading.ts'), `public static readonly SAV_VERSION: number = ${version};`);
    mkdirSync(join(root, 'server/engine/data'), {recursive: true});
    return root;
}

test('load writes the snapshot under another account and replaces its market checkpoint', async () => {
    const dir = tmp('savelib-'), root = fakeRoot();
    addEntry({name: 'smith-50', bytes: smith(), source: {account: 'flsmith1', via: 'file', tick: null}, segment: 'anvil input', rsSdk: 'r'}, dir);
    const db = new Database(join(root, 'server/engine/data/market.sqlite'));
    db.exec('CREATE TABLE accounts(owner TEXT PRIMARY KEY, save BLOB)');
    db.query('INSERT INTO accounts VALUES(?,?)').run('rhtest1', new Uint8Array([1, 2, 3]));
    db.close();
    const r = await loadSnapshot('smith-50', 'RhTest1', {dir, root, online: async () => false});
    expect(r.checkpointReplaced).toBe(true);
    expect(readFileSync(join(root, 'server/engine/data/players/main/rhtest1.sav'))).toEqual(Buffer.from(smith()));
    const check = new Database(join(root, 'server/engine/data/market.sqlite'));
    expect(Buffer.from(check.query<{save: Uint8Array}, [string]>('SELECT save FROM accounts WHERE owner=?').get('rhtest1')!.save)).toEqual(Buffer.from(smith()));
    check.close();
});

test('load refuses an online account, a newer save version and a bad account name', async () => {
    const dir = tmp('savelib-');
    addEntry({name: 'smith-50', bytes: smith(), source: {account: 'a', via: 'file', tick: null}, segment: 's', rsSdk: 'r'}, dir);
    await expect(loadSnapshot('smith-50', 'rhtest1', {dir, root: fakeRoot(), online: async () => true})).rejects.toThrow(/online/);
    await expect(loadSnapshot('smith-50', 'rhtest1', {dir, root: fakeRoot(1), online: async () => false})).rejects.toThrow(/save version/);
    await expect(loadSnapshot('smith-50', '../x', {dir, root: fakeRoot(), online: async () => false})).rejects.toThrow(/invalid practice account/);
    await expect(loadSnapshot('missing', 'rhtest1', {dir, root: fakeRoot(), online: async () => false})).rejects.toThrow(/no library save/);
    expect(replaceCheckpoint(join(tmp('none-'), 'market.sqlite'), 'x', smith())).toBe(false);
});

test('endpoint URLs are local only', () => {
    expect(endpointBase(8912)).toBe('http://127.0.0.1:8912');
    expect(() => endpointBase(8888, 'rs-sdk-demo.fly.dev')).toThrow(/local practice server/);
});

test('save endpoint: tick, online state and in-memory save without logout', async () => {
    let saves = 0;
    const world: SaveWorld = {currentTick: 77, logoutRequests: new Map([['leaving', {}]]),
        getPlayerByUsername: n => n === 'smith' ? {save: (checkpoint?: boolean) => { saves++; expect(checkpoint).toBe(false); return smith(); }} : undefined};
    const get = (path: string, method = 'GET') => handleSaveRequest(world, new Request(`http://127.0.0.1:8912${path}`, {method}));
    expect(await get('/tick').json()).toEqual({tick: 77});
    expect(await get('/online/Smith').json()).toEqual({tick: 77, online: true, pendingLogout: false});
    expect(await get('/online/leaving').json()).toEqual({tick: 77, online: false, pendingLogout: true});
    const r = get('/save/smith');
    expect(r.status).toBe(200);
    expect(r.headers.get('x-tick')).toBe('77');
    expect(new Uint8Array(await r.arrayBuffer())).toEqual(smith());
    expect(saves).toBe(1);
    expect(get('/save/nobody').status).toBe(404);
    expect(get('/save/bad..name').status).toBe(400);
    expect(get('/save/smith', 'POST').status).toBe(405);
    expect(get('/kick/smith').status).toBe(404);
});

test('warm-reset endpoint resets idle world ticks, queues, NPCs, map, and RNG, and refuses when busy', async () => {
    const { handleSaveRequest, resetPracticeWorld } = await import('../src/save-endpoint');
    let cleared = 0, removed = 0, reloaded = 0, mapped = 0, reseeded = 0;
    const npc = { nid: 7, isActive: true, cleanup() { removed++; } };
    const npcs = Object.assign([npc], { remove() { removed++; } });
    const list = { clear() { cleared++; } };
    const world: any = {
        currentTick: 120,
        simAnchorTick: 15,
        simLate: 2,
        shutdownTick: 200,
        players: [undefined, { username: 'bot1' }],
        playersByUid: new Map([[37, { username: 'bot1' }]]),
        nextPlayerUid: 37,
        loginRequests: new Map(),
        logoutRequests: new Map(),
        newPlayers: new Set(),
        queue: list,
        npcEventQueue: list,
        objDelayedQueue: list,
        locObjTracker: list,
        zonesTracking: new Set(['z1']),
        npcs,
        removeNpc() { npc.isActive = false; removed++; },
        reload() { reloaded++; },
        gameMap: { init() { mapped++; } },
        getPlayerByUsername: () => undefined,
    };
    const postReset = () => handleSaveRequest(world, new Request('http://127.0.0.1/reset', { method: 'POST' }), w => resetPracticeWorld(w, {
        recreateMap: () => ({ init() { mapped++; } }),
        reseed: () => { reseeded++; },
    }));
    expect(postReset().status).toBe(409);
    world.players = [];
    expect(postReset().status).toBe(409);
    expect(world.nextPlayerUid).toBe(37);
    world.playersByUid.clear();
    const res = postReset();
    expect(res.status).toBe(200);
    expect(world.nextPlayerUid).toBe(0);
    expect(await res.json()).toMatchObject({ ok: true, tick: 0 });
    expect(world.currentTick).toBe(0);
    expect(world.simAnchorTick).toBe(0);
    expect(world.simLate).toBe(0);
    expect(world.shutdownTick).toBe(-1);
    expect(world.zonesTracking.size).toBe(0);
    expect([cleared, removed, reloaded, mapped, reseeded]).toEqual([4, 3, 1, 1, 1]);
});

test('adversarial BUG-A1: resetPracticeWorld clears collision, World.vars/varsString, npcs lastUsedIndex/free, dead NPC rsbuf slots, GE SQLite, pmCount, and simTraceDraws', async () => {
    const { Database } = await import('bun:sqlite');
    const { resetMarketDatabase, resetPracticeWorld } = await import('../src/save-endpoint');
    const order: string[] = [];
    const rsbufRemoved: number[] = [];
    let rsbufCleaned = 0;
    let reloadCalls = 0;

    // 1. Real SQLite MarketStore schema with dirty accounts/offers/trades + AUTOINCREMENT sequence.
    const db = new Database(':memory:', { strict: true });
    db.exec(`
        CREATE TABLE accounts(owner TEXT PRIMARY KEY, save BLOB NOT NULL);
        CREATE TABLE offers(id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT NOT NULL);
        CREATE TABLE trades(id INTEGER PRIMARY KEY AUTOINCREMENT, item INTEGER NOT NULL);
        INSERT INTO accounts VALUES('dirtybot', X'0102');
        INSERT INTO offers(owner) VALUES('dirtybot');
        INSERT INTO trades(item) VALUES(995);
    `);
    expect((db.query('SELECT COUNT(*) AS n FROM offers').get() as { n: number }).n).toBe(1);

    // 2. Dirty EntityList-like npcs containing both an active NPC and a dead/respawning (!isActive) NPC,
    //    with shifted lastUsedIndex and scrambled free Set order.
    const activeNpc = { nid: 4, isActive: true, cleanup() { order.push('cleanup:4'); } };
    const deadNpc = { nid: 9, isActive: false, cleanup() { order.push('cleanup:9'); } };
    const npcs: any = Object.assign([activeNpc, deadNpc], {
        lastUsedIndex: 42,
        ids: new Int32Array([0, -1, -1, -1, 0, -1, -1, -1, -1, 1]),
        free: new Set([8, 3, 2, 1]),
        activeVersion: 17,
        remove(nid: number) { this.ids[nid] = -1; },
    });

    // 3. Dirty collision map (simulating opened doors / fires / NPC occupancy).
    let collisionDirty = true;
    let randDraws = 12345;
    const world: any = {
        currentTick: 999,
        simAnchorTick: 50,
        simLate: 4,
        simTickSentAt: 9999,
        simGen: 88,
        simStat: { ticks: 24, waitMs: 500, ackTicks: 20, ioTicks: 2, idleTicks: 2, cycleMs: 100 },
        simTraceDraws: 10,
        simTraceLines: ['stale-line'],
        shutdownTick: 1500,
        pmCount: 77,
        tickHistoryCount: 200,
        lastCycleStart: 99999,
        sessionLogs: [{ a: 1 }],
        pendingTelemetry: [{ b: 2 }],
        wealthTransactionGroup: new Map([['k', {}]]),
        wealthTransactions: [{ c: 3 }],
        vars: new Int32Array([9, 8, 7]),
        varsString: ['dirty', 'text', 'leak'],
        invs: new Set(['dirty-shop']),
        players: [],
        loginRequests: new Map(),
        logoutRequests: new Map(),
        newPlayers: new Set(),
        queue: { clear() {} },
        npcEventQueue: { clear() {} },
        objDelayedQueue: { clear() {} },
        locObjTracker: { clear() {} },
        zonesTracking: new Set(['z']),
        npcs,
        removeNpc(npc: { nid: number; isActive: boolean }) { npc.isActive = false; order.push(`removeNpc:${npc.nid}`); },
        reload() { reloadCalls++; },
        gameMap: { init() { order.push('oldMapInit'); } },
        getPlayerByUsername: () => undefined,
    };

    try {
        resetPracticeWorld(world, {
            resetCollision: () => { collisionDirty = false; order.push('resetCollision'); },
            resetSharedState: w => {
                w.invs?.clear();
                w.vars!.set([0, -1, 0]);
                w.varsString = [undefined, undefined, undefined];
                order.push('resetSharedState');
            },
            removeRsbufNpc: nid => { rsbufRemoved.push(nid); },
            cleanupRsbuf: () => { rsbufCleaned++; order.push('cleanupRsbuf'); },
            recreateMap: () => ({ init() { expect(collisionDirty).toBe(false); order.push('newMapInit'); } }),
            resetMarket: () => { resetMarketDatabase(db); order.push('resetMarket'); },
            reseed: () => { randDraws += 5; order.push('reseed'); },
            currentRandDraws: () => randDraws,
            runBootTick: w => { expect(w.currentTick).toBe(0); w.currentTick = 1; order.push('bootTick'); },
        });

        // All 5 BUG-A1 state classes verified clean:
        expect(world.currentTick).toBe(1);
        expect(order.indexOf('reseed')).toBeLessThan(order.indexOf('bootTick'));
        expect(collisionDirty).toBe(false);
        expect(order.indexOf('resetCollision')).toBeLessThan(order.indexOf('newMapInit'));
        expect(Array.from(world.vars)).toEqual([0, -1, 0]);
        expect(world.varsString).toEqual([undefined, undefined, undefined]);
        expect(world.invs.size).toBe(0);
        expect(reloadCalls).toBe(0); // skips slow full disk reload when resetSharedState is provided
        expect(npcs.lastUsedIndex).toBe(0);
        expect(Array.from(npcs.ids)).toEqual(new Array(10).fill(-1));
        expect(Array.from(npcs.free)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
        expect(npcs.activeVersion).toBe(18);
        expect(rsbufRemoved).toEqual([4, 9]); // BOTH active AND dead/respawning (!isActive) NPCs removed from rsbuf
        expect(rsbufCleaned).toBe(1);
        expect(world.pmCount).toBe(1);
        expect(world.simGen).toBe(88); // active simAwaitAcks poll token must stay live
        expect(world.simTickSentAt).toBe(9999);
        expect(world.simTraceDraws).toBe(12350);
        expect(world.simTraceLines).toEqual([]);
        expect(world.simStat).toEqual({ ticks: 0, waitMs: 0, ackTicks: 0, ioTicks: 0, idleTicks: 0, cycleMs: 0 });
        expect(world.tickHistoryCount).toBe(0);
        expect(world.sessionLogs).toEqual([]);
        expect(world.pendingTelemetry).toEqual([]);
        expect(world.wealthTransactionGroup.size).toBe(0);
        expect(world.wealthTransactions).toEqual([]);

        // GE SQLite tables emptied AND AUTOINCREMENT reset back to 1:
        expect((db.query('SELECT COUNT(*) AS n FROM accounts').get() as { n: number }).n).toBe(0);
        expect((db.query('SELECT COUNT(*) AS n FROM offers').get() as { n: number }).n).toBe(0);
        expect((db.query('SELECT COUNT(*) AS n FROM trades').get() as { n: number }).n).toBe(0);
        db.exec("INSERT INTO offers(owner) VALUES('fresh')");
        expect((db.query('SELECT id FROM offers').get() as { id: number }).id).toBe(1);
    } finally {
        db.close();
    }
});

test('reset snapshots the live SDK draw count after reseeding and before the boot tick', async () => {
    const { resetPracticeWorld, simDrawCounter } = await import('../src/save-endpoint');
    let draws = 123;
    for (const source of [{ get simRandDraws() { return draws; } }, { getSimRandDraws: () => draws }]) {
        const currentRandDraws = simDrawCounter(source);
        const world = { currentTick: 99, simTraceDraws: 0, getPlayerByUsername: () => undefined };
        for (const bootDraws of [4, 7]) {
            resetPracticeWorld(world, {
                currentRandDraws,
                reseed: () => { draws += 3; },
                runBootTick: () => {
                    draws += bootDraws;
                    expect(draws - world.simTraceDraws).toBe(bootDraws);
                },
            });
        }
    }
});

test('resetPracticeWorld uses fastResetMap CoW path when available and falls back to recreateMap when false', async () => {
    const { resetPracticeWorld } = await import('../src/save-endpoint');
    let fastCalls = 0, fullCollision = 0, fullInit = 0, unlinked = 0, zoneReset = 0;
    const makeWorld = () => ({
        currentTick: 50,
        players: [],
        zonesTracking: new Set([{ reset: () => { zoneReset++; } }]),
        npcs: Object.assign(
            [{ nid: 1, isActive: false, cleanup() {}, unlink2() { unlinked++; } }],
            { remove() {}, lastUsedIndex: 1, ids: new Int32Array(4), free: new Set([0, 1, 2, 3]), activeVersion: 1 },
        ),
        gameMap: { init() { fullInit++; } },
        getPlayerByUsername: () => undefined,
    });
    resetPracticeWorld(makeWorld() as any, {
        fastResetMap: () => { fastCalls++; return true; },
        resetCollision: () => { fullCollision++; },
        recreateMap: () => ({ init() { fullInit++; } }),
    });
    expect(fastCalls).toBe(1);
    expect(fullCollision).toBe(0);
    expect(fullInit).toBe(0);
    expect(unlinked).toBe(1);
    expect(zoneReset).toBe(1);

    resetPracticeWorld(makeWorld() as any, {
        fastResetMap: () => { fastCalls++; return false; },
        resetCollision: () => { fullCollision++; },
        recreateMap: () => ({ init() { fullInit++; } }),
    });
    expect(fastCalls).toBe(2);
    expect(fullCollision).toBe(1);
    expect(fullInit).toBe(1);
});

test('rehearsal expectation checks skills, items by container and position', () => {
    const s = summarize(smith());
    expect(checkExpect(s, {skills: {Smithing: 50}, items: {2351: {min: 1, in: 'inventory'}, 440: {min: 202}}, position: {x: 3275, z: 3186, level: 0, radius: 1}}))
        .toEqual({'skill.Smithing>=50': true, 'item.2351.inventory': true, 'item.440.any': true, position: true});
    expect(checkExpect(s, {skills: {Magic: 2}, items: {2351: {min: 1, in: 'bank'}, 995: {max: 10}}, position: {x: 3200, z: 3186, level: 0, radius: 5}}))
        .toEqual({'skill.Magic>=2': false, 'item.2351.bank': false, 'item.995.any': false, position: false});
    expect(() => checkExpect(s, {skills: {Sailing: 1}})).toThrow(/unknown skill/);
});

test('tick window counts from first seen in world to first seen gone', () => {
    const w = new TickWindow();
    w.observe(10, false);
    expect(w.ticks).toBeNull();
    w.observe(12, true); w.observe(40, true); w.observe(55, false); w.observe(60, true); w.observe(70, false);
    expect([w.enter, w.leave, w.ticks]).toEqual([12, 55, 43]);
});

test('rehearsal bots are pointed at the local isolated engine', () => {
    const env = join(tmp('botenv-'), 'bot.env');
    writeFileSync(env, 'BOT_USERNAME=x\r\nSERVER=localhost\r\nPASSWORD=p\r\n');
    pointBotAt(env, 8910, 7791);
    const text = readFileSync(env, 'utf8');
    expect(text).toContain('SERVER=localhost:8910\n');
    expect(text).toContain('GATEWAY_URL=ws://localhost:7791');
    expect(text).not.toContain('\r');
});

test('every library segment uses the expectation schema and starts from a library save that exists', () => {
    const lib = readLibrary() as unknown as {entries: {name: string}[]; segments: import('../src/rehearse').Segment[]};
    const empty = summarize(smith());
    for (const seg of lib.segments) {
        expect(() => checkExpect(empty, seg.expect)).not.toThrow();
        if (seg.capture?.when) {
            expect(Object.keys(checkExpect(empty, seg.capture.when)).length).toBeGreaterThan(0);
        }
        if ('snapshot' in seg.start) expect(lib.entries.map(e => e.name)).toContain(seg.start.snapshot);
    }
    expect(() => checkExpect(empty, {skill: 'Magic', level: 8} as never)).toThrow(/unknown expectation keys/);
});

test('a named stack instance has its own pid file', () => {
    expect(basename(pidsFile())).toBe('pids.json');
    expect(basename(pidsFile('rehearse'))).toBe('pids-rehearse.json');
    expect(() => pidsFile('../x')).toThrow(/invalid stack instance/);
});

// db0cc51e Player.save: version 10 appends playtimeMs and 21 levelPlaytimeMs (8 bytes each) before the CRC.
// The vendor generator writes version 6 (4-byte varps), so the base is an engine-written version 9 library save.
const engineSave = () => entryBytes(findEntry('smithing-50-alkharid-iron-bars'));
const withVersion = (version: number) => {
    const body = Buffer.concat([Buffer.from(engineSave()).subarray(0, -4), Buffer.alloc(8 * 22)]);
    body.writeUInt16BE(version, 2);
    const out = Buffer.alloc(body.length + 4);
    body.copy(out);
    out.writeUInt32BE(Bun.hash.crc32(body) >>> 0, body.length);
    return out;
};
test('a version 10 save summarizes like version 9; a newer version is refused', () => {
    const {version, ...s} = summarize(withVersion(10));
    const {version: old9, ...old} = summarize(engineSave());
    expect(old9).toBe(9);
    expect(version).toBe(10);
    expect(s).toEqual(old);
    expect(() => summarize(withVersion(11))).toThrow(/unsupported local save version/);
});
