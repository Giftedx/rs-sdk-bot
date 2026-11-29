// Practice-only save & warm-reset endpoint. Loaded with `bun --preload` into a local practice engine only when
// stack.ts receives enginePreload with PRACTICE_SAVE_PORT set. It changes no pinned source: it reads World and calls
// Player.save(false), which serializes without the market checkpoint, the same bytes a logout writes, and supports
// POST /reset when idle to reset ticks, queues, NPCs, shared inventories/vars, map state, and deterministic RNG.
// World.cycle() is synchronous, so a request runs between two ticks and the snapshot is a whole tick boundary. It binds 127.0.0.1 only.
// Idea source: UberMouse/rs-sdk conductor `GET /save/<name>` (9df2d4c9, MIT). No code is copied.
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';
import {isMainThread} from 'node:worker_threads';

export const SAVE_PORT_ENV = 'PRACTICE_SAVE_PORT';
export interface SaveWorld {
    currentTick: number;
    simAnchorTick?: number;
    simLate?: number;
    shutdownTick?: number;
    players?: readonly unknown[];
    loginRequests?: {size: number};
    logoutRequests?: Map<string, unknown>;
    newPlayers?: {size: number};
    queue?: {clear(): void};
    npcEventQueue?: {clear(): void};
    objDelayedQueue?: {clear(): void};
    locObjTracker?: {clear(): void};
    zonesTracking?: {clear(): void};
    npcs?: Iterable<{nid: number; isActive: boolean; cleanup(): void}> & {remove(nid: number): void};
    removeNpc?(npc: {nid: number; isActive: boolean}, duration: number): void;
    reload?(clearInvs?: boolean): void;
    gameMap?: {init(): void};
    getPlayerByUsername(name: string): {save(checkpoint?: boolean): Uint8Array} | undefined;
}
const NAME = /^[a-z0-9_ ]{1,12}$/i;
const json = (body: unknown, status = 200) => Response.json(body, {status});

export function isWorldIdle(world: SaveWorld): boolean {
    if (world.players?.some(Boolean)) return false;
    if ((world.loginRequests?.size ?? 0) > 0) return false;
    if ((world.logoutRequests?.size ?? 0) > 0) return false;
    if ((world.newPlayers?.size ?? 0) > 0) return false;
    return true;
}

export function resetPracticeWorld(world: SaveWorld, extras?: {recreateMap?: () => {init(): void}; reseed?: () => void}): void {
    if (!isWorldIdle(world)) throw new Error('world is not idle');
    world.queue?.clear();
    world.npcEventQueue?.clear();
    world.objDelayedQueue?.clear();
    world.locObjTracker?.clear();
    world.zonesTracking?.clear();
    if (world.npcs) {
        for (const npc of [...world.npcs]) {
            if (npc.isActive) world.removeNpc?.(npc, -1);
            world.npcs.remove(npc.nid);
            npc.cleanup();
        }
    }
    world.currentTick = 0;
    if ('simAnchorTick' in world) world.simAnchorTick = 0;
    if ('simLate' in world) world.simLate = 0;
    if ('shutdownTick' in world) world.shutdownTick = -1;
    world.reload?.(true);
    if (extras?.recreateMap) {
        world.gameMap = extras.recreateMap();
        world.gameMap.init();
    } else {
        world.gameMap?.init();
    }
    extras?.reseed?.();
}

// GET /tick, GET /online/<name>, GET /save/<name>, POST /reset. Anything else is 404.
export function handleSaveRequest(world: SaveWorld, req: Request, resetWorld?: (world: SaveWorld) => void): Response {
    const parts = new URL(req.url).pathname.split('/').filter(Boolean);
    if (req.method === 'POST' && parts.length === 1 && parts[0] === 'reset') {
        if (!isWorldIdle(world)) return json({error: 'world busy', tick: world.currentTick}, 409);
        if (!resetWorld) return json({error: 'reset unsupported'}, 501);
        resetWorld(world);
        return json({ok: true, tick: world.currentTick});
    }
    if (req.method !== 'GET') return json({error: 'method'}, 405);
    if (parts.length === 1 && parts[0] === 'tick') return json({tick: world.currentTick});
    const [route, raw] = parts;
    if (parts.length !== 2 || (route !== 'online' && route !== 'save')) return json({error: 'not found'}, 404);
    const name = decodeURIComponent(raw!).toLowerCase();
    if (!NAME.test(name)) return json({error: 'invalid name'}, 400);
    const player = world.getPlayerByUsername(name);
    const pendingLogout = world.logoutRequests?.has(name) ?? false;
    if (route === 'online') return json({tick: world.currentTick, online: !!player, pendingLogout});
    if (!player) return json({error: 'not online', tick: world.currentTick, pendingLogout}, 404);
    const bytes = player.save(false);
    return new Response(bytes.slice(), {headers: {'content-type': 'application/octet-stream', 'x-tick': String(world.currentTick)}});
}

export function serveSaves(world: SaveWorld, port: number, resetWorld?: (world: SaveWorld) => void) {
    return Bun.serve({hostname: '127.0.0.1', port, fetch: req => handleSaveRequest(world, req, resetWorld)});
}

async function installFromEngine(engineRoot: string, port: number) {
    const load = (p: string) => import(pathToFileURL(join(engineRoot, p)).href);
    // Same import order as shark-fishing-diagnostic.ts: the pack tools first, then World.
    await load('tools/pack/PackAll.ts');
    const World = (await load('src/engine/World.ts')).default as SaveWorld;
    const GameMap = (await load('src/engine/GameMap.ts')).default as new (members: boolean) => {init(): void};
    const Environment = (await load('src/util/Environment.ts')).default as {node: {members: boolean}};
    const JavaRandom = (await load('src/util/JavaRandom.ts')).default as {setSeed(seed: number): void};
    const {simSeed, simReseed} = (await load('src/simseed.ts')) as {simSeed: number | null; simReseed(n: number): number};
    const resetWorld = (w: SaveWorld) => resetPracticeWorld(w, {
        recreateMap: () => new GameMap(Environment.node.members),
        reseed: () => { if (simSeed !== null) JavaRandom.setSeed(simReseed(0)); },
    });
    serveSaves(World, port, resetWorld);
}

// Main engine thread only: the login/friend/logger worker threads must never load a second World.
if (!import.meta.main && isMainThread && process.env[SAVE_PORT_ENV])
    await installFromEngine(process.cwd(), Number(process.env[SAVE_PORT_ENV]));
