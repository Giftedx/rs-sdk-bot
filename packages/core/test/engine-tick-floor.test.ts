import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dir, '..', '..', '..');
const engineSrc = (rel: string) => readFileSync(resolve(root, 'vendor', 'rs-sdk', 'server', 'engine', 'src', rel), 'utf8');

test('engine web/index.ts disables perMessageDeflate under SIM_LOCKSTEP=1 to avoid main-thread zlib overhead', () => {
    const webIndex = engineSrc('web/index.ts');
    expect(webIndex).toContain("perMessageDeflate: (offThread || process.env.SIM_LOCKSTEP === '1') ? false : true");
});

test('engine World.ts uses eviction-based processInfo, dirty-list processCleanup, flat active NPC loops, and skips clean world shops', () => {
    const worldSrc = engineSrc('engine/World.ts');
    expect(worldSrc).toContain('if (!inv.needsRestock)');
    expect(worldSrc.match(/\bnpcs\.prepareActiveCache\(\)/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(worldSrc).toContain('this.syncPlayerInfoBox(');
    expect(worldSrc).toContain('rsbuf.evictNpcZone(');
    expect(worldSrc).toContain('this.dirtyCleanupNpcsA');
    expect(worldSrc).toContain('clearNpcDirtyLists(): void');
    expect(worldSrc).toContain('hasPlayerNear(');

    const invSrc = engineSrc('engine/Inventory.ts');
    expect(invSrc).toContain('needsRestock = true;');
});

test('dirty-shop restock state machine matches naive full-shop restock on every tick including understock, overstock, and allstock decay', () => {
    type ShopType = { restock: boolean; stockcount: number[]; stockrate: number[]; allstock: boolean };
    type Slot = { id: number; count: number } | null;
    type Shop = { type: number; items: Slot[]; update: boolean; needsRestock: boolean };
    const INV_STOCKRATE = 100;
    const types: Record<number, ShopType> = {
        1: { restock: true, stockcount: [10, 5], stockrate: [3, 5], allstock: false },
        2: { restock: true, stockcount: [10], stockrate: [4], allstock: true },
        3: { restock: false, stockcount: [], stockrate: [], allstock: false },
    };

    const makeShops = (): Shop[] => [
        { type: 1, items: [{ id: 100, count: 10 }, { id: 101, count: 5 }], update: true, needsRestock: true },
        { type: 2, items: [{ id: 200, count: 10 }, null], update: true, needsRestock: true },
        { type: 3, items: [{ id: 300, count: 1 }], update: true, needsRestock: true },
    ];

    const naive = makeShops();
    const fast = makeShops();
    let fastScans = 0;

    const stepNaive = (tick: number) => {
        for (const inv of naive) {
            inv.update = false;
            const t = types[inv.type]!;
            if (!t.restock || !t.stockcount || !t.stockrate) continue;
            for (let i = 0; i < inv.items.length; i++) {
                const item = inv.items[i];
                if (!item) continue;
                if (item.count < t.stockcount[i]! && tick % t.stockrate[i]! === 0) {
                    item.count++;
                    inv.update = true;
                    continue;
                }
                if (item.count > t.stockcount[i]! && tick % t.stockrate[i]! === 0) {
                    item.count--;
                    if (item.count === 0) inv.items[i] = null;
                    inv.update = true;
                    continue;
                }
                if (t.allstock && !t.stockcount[i] && tick % INV_STOCKRATE === 0) {
                    item.count--;
                    if (item.count === 0) inv.items[i] = null;
                    inv.update = true;
                }
            }
        }
    };

    const stepFast = (tick: number) => {
        for (const inv of fast) {
            if (inv.update) {
                inv.update = false;
                inv.needsRestock = true;
            }
            if (!inv.needsRestock) continue;
            fastScans++;
            const t = types[inv.type]!;
            if (!t.restock || !t.stockcount || !t.stockrate) {
                inv.needsRestock = false;
                continue;
            }
            let offStock = false;
            for (let i = 0; i < inv.items.length; i++) {
                const item = inv.items[i];
                if (!item) continue;
                const target = t.stockcount[i];
                if (item.count < target!) {
                    if (tick % t.stockrate[i]! === 0) {
                        item.count++;
                        inv.update = true;
                    }
                    if ((inv.items[i]?.count ?? 0) !== target) offStock = true;
                    continue;
                }
                if (item.count > target!) {
                    if (tick % t.stockrate[i]! === 0) {
                        item.count--;
                        if (item.count === 0) inv.items[i] = null;
                        inv.update = true;
                    }
                    if ((inv.items[i]?.count ?? 0) !== target) offStock = true;
                    continue;
                }
                if (t.allstock && !target) {
                    if (tick % INV_STOCKRATE === 0) {
                        item.count--;
                        if (item.count === 0) inv.items[i] = null;
                        inv.update = true;
                    }
                    if (inv.items[i]) offStock = true;
                }
            }
            inv.needsRestock = offStock;
        }
    };

    for (let tick = 0; tick <= 450; tick++) {
        // Player buys from shop 1 on tick 10 (understock), sells to shop 1 on tick 50 (overstock),
        // and sells unlisted item to general store (shop 2) on tick 120 (allstock decay).
        if (tick === 10) {
            for (const s of [naive[0]!, fast[0]!]) { s.items[0]!.count = 7; s.update = true; }
        }
        if (tick === 50) {
            for (const s of [naive[0]!, fast[0]!]) { s.items[1]!.count = 8; s.update = true; }
        }
        if (tick === 120) {
            for (const s of [naive[1]!, fast[1]!]) { s.items[1] = { id: 999, count: 2 }; s.update = true; }
        }
        stepNaive(tick);
        stepFast(tick);
        expect(fast.map(s => s.items)).toEqual(naive.map(s => s.items));
        expect(fast.map(s => s.update)).toEqual(naive.map(s => s.update));
    }

    // Untouched ticks must skip clean shops: naive scans 3*451=1353 shop-ticks, fast scans far fewer.
    expect(fastScans).toBeLessThan(260);
    expect(fast.every(s => !s.needsRestock)).toBe(true);
});

test('GameMap.ts caches warm maps-server.zip entries behind PRACTICE_SAVE_PORT and reuses lands buffer', () => {
    const gm = engineSrc('engine/GameMap.ts');
    expect(gm).toContain('private static cachedMapZip:');
    expect(gm).toContain('const warmCache = Boolean(process.env.PRACTICE_SAVE_PORT);');
    expect(gm).toContain('lands.fill(0);');
    expect(gm).toContain('fastReset(): boolean');
    expect(gm).toContain('rsmod.collisionFlags.freezeBaseline();');
});

test('World.processWorld scans only rsbuf.getObservedNpcIds() and engine keeps Wave 4/5/6/7/9/11/12/13/14 fast-paths', () => {
    const worldSrc = engineSrc('engine/World.ts');
    expect(worldSrc).toContain('const observed = rsbuf.getObservedNpcIds();');
    expect(worldSrc).toContain('this.syncPlayerInfoBox(');
    expect(worldSrc).toContain('rsbuf.evictNpcZone(');
    expect(worldSrc).toContain('this.dirtyCleanupNpcsA');
    expect(worldSrc).toContain('hasPlayerNear(');
    expect(worldSrc).toContain('processNpcsFastAll');
    expect(worldSrc).toContain('this.soa');
    expect(worldSrc).toContain('syncNpcFromSoa(');
    expect(worldSrc).toContain('FAST_NPC_DIRTY');
    expect(worldSrc).toContain('FAST_LARGE');
    expect(worldSrc).toContain('soaMovePacked');
    expect(worldSrc).toContain('flushSimTrace(');
    expect(worldSrc).toContain('simNpcHashSoa(');
    expect(worldSrc).toContain('Jagfile.load(\'data/pack/client/config\')');

    const infoSrc = engineSrc('network/rsbuf/info.ts');
    expect(infoSrc).toContain('decNpcObservers');

    const pathingSrc = engineSrc('engine/entity/PathingEntity.ts');
    expect(pathingSrc).toContain('step1x1NormalAndOcc');
    expect(pathingSrc).toContain('step1x1StrategyAndOcc');
    expect(pathingSrc).toContain('step2x2NormalAndOcc');

    const ceSrc = engineSrc('engine/routefinder/CollisionEngine.ts');
    expect(ceSrc).toContain('zoneEpochs');
    expect(ceSrc).toContain('step1x1NormalInZone');
    expect(ceSrc).toContain('step2x2NormalInZone');
    expect(ceSrc).toContain('allocateAndGetZone(');

    const simSrc = engineSrc('simseed.ts');
    expect(simSrc).toContain('simRandState');
    expect(simSrc).toContain('export function simNpcHashSoa(');

    const npcSrc = engineSrc('engine/entity/Npc.ts');
    expect(npcSrc).toContain('this.cachedHuntIsPlayer');
    expect(npcSrc).toContain('(this.huntMode === -1 || huntIsPlayer)');
    expect(npcSrc).toContain('this.targetOp === NpcMode.WANDER || this.targetOp === NpcMode.NONE');
    expect(npcSrc).toContain('NPC_MODE_TRIGGER');
    expect(npcSrc).toContain('stepFastWalk');

    const scriptRunnerSrc = engineSrc('engine/script/ScriptRunner.ts');
    expect(scriptRunnerSrc).toContain('STATE_POOL');
    expect(scriptRunnerSrc).toContain('static release(');
    expect(scriptRunnerSrc).toContain('private static runLoop(');
    expect(scriptRunnerSrc).toContain('case ScriptOpcode.GOSUB_WITH_PARAMS:');
    expect(scriptRunnerSrc).toContain('EMPTY_PLAYER_ITERATOR');

    const scriptStateSrc = engineSrc('engine/script/ScriptState.ts');
    expect(scriptStateSrc).toContain('intLocalPool');
    expect(scriptStateSrc).toContain('stringLocalPool');

    const iterSrc = engineSrc('engine/script/ScriptIterators.ts');
    expect(iterSrc).toContain('ZoneNpcScanIterator');

    const midiSrc = engineSrc('cache/midi/Midi.ts');
    expect(midiSrc).toContain('new Array(count).fill(-1)');

    const animFrameSrc = engineSrc('cache/graphics/AnimFrame.ts');
    expect(animFrameSrc).toContain('static loadDelays(');

    const seqSrc = engineSrc('cache/config/SeqType.ts');
    expect(seqSrc).toContain('get duration(): number');

    const providerSrc = engineSrc('engine/script/ScriptProvider.ts');
    expect(providerSrc).toContain('private static rawDat:');

    const packetSrc = engineSrc('io/Packet.ts');
    expect(packetSrc).toContain('private latin1Buf:');
    expect(packetSrc).toContain('private getView(): DataView');

    const appSrc = engineSrc('app.ts');
    expect(appSrc).toContain("await import('#tools/pack/PackAll.js')");

    const fontSrc = engineSrc('cache/config/FontType.ts');
    expect(fontSrc).toContain('private static ensureLoaded(): void');

    const wordEncSrc = engineSrc('cache/wordenc/WordEnc.ts');
    expect(wordEncSrc).toContain('private static ensureLoaded(): void');

    expect(ceSrc).toContain('allocateMapsquarePlane(');
    expect(ceSrc).toContain('addLocStatic(');

    const zoneSrc = engineSrc('engine/zone/Zone.ts');
    expect(zoneSrc).toContain('private _events: Set<ZoneEvent> | null = null;');
});

test('rsbuf OBSERVED_NPCS tracks multi-observer refcounts in ascending nid order and clears on remove', async () => {
    const { Npc, incNpcObservers, decNpcObservers, clearObservedNpc, getObservedNpcIds } = await import(
        resolve(root, 'vendor', 'rs-sdk', 'server', 'engine', 'src', 'network', 'rsbuf', 'npc.ts')
    );
    const n10 = new Npc(10, 1);
    const n3 = new Npc(3, 2);
    const n7 = new Npc(7, 3);
    try {
        expect(getObservedNpcIds()).toEqual([]);
        incNpcObservers(n10);
        incNpcObservers(n3);
        incNpcObservers(n10); // 2nd observer on nid 10
        incNpcObservers(n7);
        expect(getObservedNpcIds()).toEqual([3, 7, 10]);

        decNpcObservers(n10); // still 1 observer left
        expect(getObservedNpcIds()).toEqual([3, 7, 10]);
        decNpcObservers(n10); // 0 observers -> removed
        expect(getObservedNpcIds()).toEqual([3, 7]);

        clearObservedNpc(3);
        expect(getObservedNpcIds()).toEqual([7]);
        decNpcObservers(n7);
        expect(getObservedNpcIds()).toEqual([]);
    } finally {
        clearObservedNpc(10);
        clearObservedNpc(3);
        clearObservedNpc(7);
    }
});

test('CollisionEngine CoW freezeBaseline/restoreBaseline reverts mutated, dynamically allocated, and deallocated zones bit-for-bit', async () => {
    const { default: CollisionEngine } = await import(
        resolve(root, 'vendor', 'rs-sdk', 'server', 'engine', 'src', 'engine', 'routefinder', 'CollisionEngine.ts')
    );
    const { CollisionFlag } = await import(
        resolve(root, 'vendor', 'rs-sdk', 'server', 'engine', 'src', 'engine', 'routefinder', 'flags.ts')
    );
    const ce = new CollisionEngine();
    expect(ce.restoreBaseline()).toBe(false); // cannot restore before freeze

    // Baseline static map: two allocated zones with distinct flags
    ce.set(3200, 3200, 0, CollisionFlag.WALL_NORTH | CollisionFlag.FLOOR);
    ce.set(3201, 3200, 0, CollisionFlag.NPC_OCC);
    ce.set(2952, 3451, 0, CollisionFlag.LOC);
    ce.freezeBaseline();

    // Simulate gameplay mutations: open door (remove wall), move NPC, deallocate baseline zone, allocate new dynamic zone
    ce.remove(3200, 3200, 0, CollisionFlag.WALL_NORTH);
    ce.moveSquare(3201, 3200, 0, 3202, 3200, 0, 1, CollisionFlag.NPC_OCC);
    ce.deallocateIfPresent(2952, 3451, 0);
    ce.set(3100, 3100, 1, CollisionFlag.LOC); // dynamic zone not in baseline
    expect(ce.get(3200, 3200, 0)).toBe(CollisionFlag.FLOOR);
    expect(ce.get(3201, 3200, 0)).toBe(0);
    expect(ce.get(3202, 3200, 0)).toBe(CollisionFlag.NPC_OCC);
    expect(ce.isZoneAllocated(2952, 3451, 0)).toBe(false);
    expect(ce.isZoneAllocated(3100, 3100, 1)).toBe(true);

    // Restore 1: every zone returns bit-for-bit to baseline
    expect(ce.restoreBaseline()).toBe(true);
    expect(ce.get(3200, 3200, 0)).toBe(CollisionFlag.WALL_NORTH | CollisionFlag.FLOOR);
    expect(ce.get(3201, 3200, 0)).toBe(CollisionFlag.NPC_OCC);
    expect(ce.get(3202, 3200, 0)).toBe(0);
    expect(ce.isZoneAllocated(2952, 3451, 0)).toBe(true);
    expect(ce.get(2952, 3451, 0)).toBe(CollisionFlag.LOC);
    expect(ce.isZoneAllocated(3100, 3100, 1)).toBe(false);
    expect(ce.get(3100, 3100, 1)).toBe(CollisionFlag.NULL);

    // Restore 2: repeated mutations after first restore are still tracked and reverted cleanly
    ce.add(3200, 3200, 0, CollisionFlag.PLAYER_OCC);
    expect(ce.restoreBaseline()).toBe(true);
    expect(ce.get(3200, 3200, 0)).toBe(CollisionFlag.WALL_NORTH | CollisionFlag.FLOOR);
});
