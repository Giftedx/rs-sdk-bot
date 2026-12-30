// Minimap click-ahead path stepper (research/walking.md): clicks ahead along a precomputed path,
// opens shut doors along the planned path, and detours around live hunter squares.
import { executionContext } from '../../../../vendor/rs-sdk/sdk/execution-context';
import { passingAltarPrayOp, PRAYER_ALTARS } from '../altar-catalog';
import { watchTickStream } from '../tick-stream';

export interface PathTile { x: number; z: number }
// `level`: the floor a quest corridor point is on. A point with no level is on the ground floor for a routed walk, and
// its arrival does not check the floor.
export interface PathPoint extends PathTile { tol?: number; level?: number }
export interface PathLoc { x: number; z: number; id: number; name?: string; options?: readonly string[]; optionsWithIndex?: { text: string; opIndex: number }[] }
export interface PathDeps {
    tick?(): number | undefined;
    pos(): { x: number; z: number; level: number } | null;
    onTick(cb: () => void): () => void;
    tickIdleMs?: number;
    ended?: Promise<unknown>;
    walk(x: number, z: number): unknown;
    interactLoc(loc: PathLoc, op: number): unknown;
    // Clicks the run button on (controls:com_5). Sent when run is off and energy meets threshold.
    runOn?(): unknown;
    // Live run mode and energy (0-100): skips redundant start clicks and re-enables run after depletion.
    runState?(): { enabled: boolean; energy: number } | null;
    locs(): PathLoc[];
    buildArea?(): { readonly mapBuildBaseX?: number; readonly mapBuildBaseZ?: number } | undefined;
    messages?(): readonly { text: string; tick: number; observationId?: number }[];
    // UNSET_MAP_FLAG packets this client received (the SDK's opFeedback.mapFlagUnsetCount); null when unknown.
    mapFlagUnsets?(): number | null;
    playerDelayed?(): boolean;
    blockDoor?(level: number, loc: PathTile): boolean;
    doorBlocked?(level: number, loc: PathTile): boolean;
    // Path corners from `from` to `to`, without `from` (the rs-sdk findLongPath format). `avoid` tiles are closed
    // for this query; `from` and `to` stay open.
    plan(level: number, from: PathTile, to: PathTile, avoid?: readonly PathTile[]): PathTile[];
    // Async path planner (sessionWalker -> route-service.ts): used by walkPath when present so bots avoid local WASM.
    planAsync?(level: number, from: PathTile, to: PathTile, avoid?: readonly PathTile[]): Promise<PathTile[]>;
    // Visible monsters that hunt this account, each with the square the walk keeps out of (danger.ts liveHunters).
    // sessionWalker leaves out a hunter that cannot hurt the account on a walk across its ground (harmlessHunter).
    hunters?(): readonly { x: number; z: number; r: number }[];
    // The tiles of visible monsters that no step can enter (blockwalk=all). The plan does not know them, so a walk that
    // stood still plans round them.
    blockers?(): readonly PathTile[];
    // The harm verdict of a planned path (danger/exposure.ts walkVerdict) and whether its first tile is already in a
    // hunter's reach. walkPath does not start a `refuse` walk from outside a hunter's reach.
    danger?(level: number, tiles: readonly PathTile[]): { verdict: 'clear' | 'eat' | 'refuse'; start: boolean; summary: { zone: string; damage: number; need: number; needHeal: number; eatFirst?: number; floorLine?: number } };
    dangerAsync?(level: number, tiles: readonly PathTile[]): Promise<{ verdict: 'clear' | 'eat' | 'refuse'; start: boolean; summary: { zone: string; damage: number; need: number; needHeal: number; eatFirst?: number; floorLine?: number } }>;
    // Eats one piece of pack food (sessionWalker: bot.eatFood), for a walk that must eat before its first step.
    eat?(): Promise<unknown>;
    // Whether the client can walk from the bot's tile to `to` in its loaded scene (reach.ts); null when unknown.
    reach?(to: { x: number; z: number; level: number }, opts?: { adjacentOk?: boolean; maxTiles?: number }): boolean | null;
    // A paid crossing at this door tile (travel.ts fareCrossings): its Open starts a dialogue that takes the fare.
    // With `dialog` and `answer` the walk answers its choices; `coins` is the pack's coins, null when unknown.
    fare?(level: number, loc: PathTile): { coins: number; choices: readonly string[]; label: string; waived?: boolean } | null;
    coins?(): number | null;
    dialog?(): { isOpen: boolean; isWaiting?: boolean; text?: string; options: { index: number; text: string }[] } | null;
    answer?(index: number): unknown;
    // Runs once before the walk plans (sessionWalker: the fare float at the start bank, fare-float.ts).
    prepare?(goal: { x: number; z: number; level: number }): Promise<unknown>;
    // Live prayer points and max level for opportunistic passing-altar recharge during safe overland walks.
    prayer?(): { points: number; max: number } | null;
    inCombat?(): boolean;
    inWilderness?(): boolean;
    // True when the player is out of combat and has no modal, dialog or interface open. A walk packet's only effects
    // other than the path are to clear the pending action and close the modal (MoveClickHandler clearPendingAction),
    // so then a walk to the tile the bot stands still on changes nothing. Absent or false: every walk is sent.
    idle?(): boolean;
    // Casts a spell that delays the player and keeps the walk queue (High Alchemy: OpHeldTHandler, then p_delay), while
    // the last click still gives `left` ticks of movement before its end and before the edge of a map square. Returns
    // the ticks to send nothing, because the server refuses each click of a delayed player, or 0 with no cast.
    weave?(left: number): number;
}
export interface PathOptions {
    signal?: AbortSignal;
    idleMs?: number;        // monotonic deadline for a client that stops publishing game ticks
    look?: number;          // tiles ahead to click (default 20; the client routes inside its 104x104 scene)
    reclickAt?: number;     // click again when this many tiles of the last click remain (default 6: 3 ticks running)
    runThreshold?: number;  // minimum run energy (0-100) to re-enable run after depletion (default DEFAULT_RUN_THRESHOLD)
    maxTicks?: number;      // tick budget (default: path tiles + 60)
    immediateHunterDetours?: boolean; // take a complete live-hunter detour immediately instead of waiting for a short one
    stop?: () => boolean;   // checked on every tick (death, abort)
    eatenFirst?: boolean;   // set by walkPath itself after it ate before the first step: it does not eat again
    noPassingAltar?: boolean; // skip opportunistic passing-altar prayer recharges on this walk
    passingAltarMinMissing?: number; // minimum missing prayer points to trigger adjacent passing-altar pray (default max(4, 10%))
    passingAltarMaxRange?: number;   // max Chebyshev range from player/path to passing altar (default 8)
    log?: (msg: string) => void;
}
// `next` is the index of the first point the bot has not passed yet: a retry can start from points.slice(next).
export interface PathResult { ok: boolean; ticks: number; still: number; clicks: number; repaths: number; doors: number; next: number; detail?: string }

interface HunterSquare { x: number; z: number; r: number }

/** Where a run out of the Wilderness on foot goes: south to the level where a teleport works (glory 30, spell 20, none 0). A run keeps the goal of
 *  its first tile. A goal a few tiles south of each new tile sends the plan back and forth between two dead ends. A walk may stop 2 tiles short.
 *  West of x 2958 and east of 3330 the south edge ends at the mountain and the river, north of the safe land. */
export const wildEscapeGoal = (from: PathTile, reach: number): PathTile => ({ x: Math.min(3330, Math.max(2958, from.x)), z: 3517 + 8 * reach });

export const DEFAULT_RUN_THRESHOLD = 20;
const RUN_TOGGLE_COOLDOWN = 2;
const DETOUR = 15, HOLD = 30, SHORT = 4;
const sameSquare = (a: PathTile, b: PathTile) => a.x >> 6 === b.x >> 6 && a.z >> 6 === b.z >> 6;
// The tiles from path index `idx` to `end`, or to the last tile before the edge of a map square. The edge queues an
// engine script ([mapzone] and [mapzoneexit], NetworkPlayer.ts), and a delayed player with a queued script does not move
// (Player.ts updateMovement).
function freeTiles(from: PathTile, tiles: readonly PathTile[], idx: number, end: number): number {
    for (let i = Math.max(0, idx); i <= end; i++) if (!sameSquare(tiles[i]!, from)) return Math.max(0, i - 1 - idx);
    return end - idx;
}
// The tiles left of the last click at which a weaving walk clicks again, so that the next cast has a full route.
const WEAVE_RECLICK = 12;
// The tiles that the client search looks at for a click of a weaving walk: each tile within the default 20 steps. The
// default of 400 (reach.ts) ends 10 steps away on open ground, and a cast needs 12 tiles after the first step.
const WEAVE_REACH = 41 * 41;
/** A walk that gains no tile for so many ticks ends, so its caller can take another way. The waits at a door, at an altar, before a monster's square and in a stun do not count. */
export const NO_STEP_TICKS = 30;
const d8 = (a: PathTile, b: PathTile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
const tileKey = (x: number, z: number) => (x + 131072) * 262144 + (z + 131072);
// Open chests and cupboards are not route edges. Legacy path adapters omit names;
// live SDK locations supply them. Preserve unnamed adapters' door contract.
// knowledge/doors.json gives kind 'open' to passages with an Open op and other names, and the planner masks their
// walls: the secret wall out of Elvarg's lair (dragonsecretdoor 2606 "Wall" at 2836,9600, crandor.rs2:11-25), the
// curtains (loc_1528 "Curtain") and the Ape Atoll doorway (mm_bamboo_door_secure "Doorway").
// The two doors through Dad's arena use the passage name on both leaves (quest_troll.loc).
const DOOR_OR_GATE_RE = /\b(?:doors?|gates?|doorways?|walls?|curtains?)\b|^arena (?:entrance|exit)$/i;
const OPEN_OPT_RE = /^open$/i;
const openOp = (l: PathLoc) => l.name && !DOOR_OR_GATE_RE.test(l.name)
    ? undefined : (l.optionsWithIndex ?? []).find(o => OPEN_OPT_RE.test(o.text));
const messageKey = (m: { text: string; tick: number; observationId?: number }) => `${m.observationId ?? m.tick}:${m.text}`;
const normText = (x: string) => x.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');

// Corners to single tiles. rs-sdk path segments are straight or diagonal, so a step by sign is exact for them.
export function expandPath(from: PathTile, corners: PathTile[]): PathTile[] {
    const out: PathTile[] = [];
    let cx = from.x, cz = from.z;
    for (const c of corners) {
        while (cx !== c.x || cz !== c.z) {
            cx += Math.sign(c.x - cx);
            cz += Math.sign(c.z - cz);
            out.push({ x: cx, z: cz });
        }
    }
    return out;
}

function collectHunterSquares(hunters: readonly HunterSquare[] | undefined, p: PathTile, look: number): { squares: HunterSquare[]; inside: boolean } {
    const squares: HunterSquare[] = [];
    let inside = false;
    for (const h of hunters ?? []) {
        const d = d8(h, p);
        if (d > look * 2) continue;
        if (d > h.r) squares.push(h);
        else { inside = true; if (d >= 1) squares.push({ x: h.x, z: h.z, r: d - 1 }); }
    }
    return { squares, inside };
}

function expandClosedSquares(squares: readonly HunterSquare[]): PathTile[] {
    const out: PathTile[] = [];
    for (let s = 0; s < squares.length; s++) {
        const h = squares[s]!;
        for (let x = h.x - h.r; x <= h.x + h.r; x++) {
            for (let z = h.z - h.r; z <= h.z + h.r; z++) out.push({ x, z });
        }
    }
    return out;
}

function buildSegmentedPath(
    deps: PathDeps,
    level: number,
    from: PathTile,
    points: readonly PathPoint[],
    firstPoint: number,
    blockedDoor: (loc: PathTile) => boolean,
    avoid: readonly PathTile[] = [],
): { tiles: PathTile[]; seg: number[]; planned: boolean } {
    const tiles: PathTile[] = [], seg: number[] = [];
    let cur = from, planned = true;
    for (let k = firstPoint; k < points.length; k++) {
        // rs-sdk's collision map can call the bot's own tile blocked (seen: 2774,3228 beside the Brimhaven
        // customs officer gives 0 waypoints). Then take the straight line: the client routes each click itself.
        const corners = avoid.length ? deps.plan(level, cur, points[k]!, avoid) : deps.plan(level, cur, points[k]!);
        if (!corners.length && d8(cur, points[k]!) > 0) planned = false;
        const t = expandPath(cur, corners.length ? corners : [points[k]!]);
        // A door coordinate anchors a wall edge, not a blocked floor tile.
        // Trust a nonempty edge-aware plan; only an unverified straight
        // fallback must reject a known blocked anchor.
        if (!corners.length && t.some(blockedDoor)) return { tiles: [], seg: [], planned: false };
        for (const x of t) { tiles.push(x); seg.push(k); }
        if (t.length) cur = t[t.length - 1]!;
    }
    return { tiles, seg, planned };
}

async function buildSegmentedPathAsync(
    deps: PathDeps,
    level: number,
    from: PathTile,
    points: readonly PathPoint[],
    firstPoint: number,
    blockedDoor: (loc: PathTile) => boolean,
    avoid: readonly PathTile[] = [],
): Promise<{ tiles: PathTile[]; seg: number[]; planned: boolean }> {
    const tiles: PathTile[] = [], seg: number[] = [];
    let cur = from, planned = true;
    for (let k = firstPoint; k < points.length; k++) {
        const corners = deps.planAsync
            ? (avoid.length ? await deps.planAsync(level, cur, points[k]!, avoid) : await deps.planAsync(level, cur, points[k]!))
            : (avoid.length ? deps.plan(level, cur, points[k]!, avoid) : deps.plan(level, cur, points[k]!));
        if (!corners.length && d8(cur, points[k]!) > 0) planned = false;
        const t = expandPath(cur, corners.length ? corners : [points[k]!]);
        if (!corners.length && t.some(blockedDoor)) return { tiles: [], seg: [], planned: false };
        for (const x of t) { tiles.push(x); seg.push(k); }
        if (t.length) cur = t[t.length - 1]!;
    }
    return { tiles, seg, planned };
}

const shutDoorAheadMap = new Map<number, number>();
function findShutDoorAt(
    deps: PathDeps,
    level: number,
    tiles: readonly PathTile[],
    from: number,
    to: number,
    blockedDoor: (loc: PathTile) => boolean,
): { l: PathLoc; i: number } | null {
    const startIdx = Math.max(0, from), endIdx = Math.min(tiles.length - 1, to);
    const ahead = shutDoorAheadMap;
    ahead.clear();
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = startIdx; i <= endIdx; i++) {
        const t = tiles[i]!;
        if (t.x < minX) minX = t.x;
        if (t.x > maxX) maxX = t.x;
        if (t.z < minZ) minZ = t.z;
        if (t.z > maxZ) maxZ = t.z;
        const tk = tileKey(t.x, t.z);
        if (!ahead.has(tk)) ahead.set(tk, i);
    }
    // A shut door on the tile the bot stands on blocks it as well, and the path's tiles leave that tile out. Live:
    // Doric's Quest ends on his doorway (door 1530 at 2952,3453), and every walk click out was refused.
    // It counts only when the client cannot reach the next path tile: the wall of a door is on one edge of its
    // tile, and a bot past that edge is not blocked. The Karamja shipyard gate (2438 at 2945,3041) puts the
    // player on the gate tile, inside the yard; an Open from there moves the player out again
    // (quest_grandtree.rs2 open_shipyard_gate), away from the foreman.
    const here = deps.pos();
    let hereKey = -1;
    if (here && here.level === level) {
        const hk = tileKey(here.x, here.z);
        if (!ahead.has(hk)) {
            hereKey = hk;
            ahead.set(hk, startIdx);
            if (here.x < minX) minX = here.x;
            if (here.x > maxX) maxX = here.x;
            if (here.z < minZ) minZ = here.z;
            if (here.z > maxZ) maxZ = here.z;
        }
    }
    if (ahead.size === 0) return null;
    let hereBlocks: boolean | undefined;
    const blocksHere = (): boolean => {
        if (hereBlocks === undefined) {
            const next = tiles[startIdx];
            hereBlocks = !next || deps.reach?.({ x: next.x, z: next.z, level }) !== true;
        }
        return hereBlocks;
    };
    const lastIdx = tiles.length - 1;
    let best: { l: PathLoc; i: number } | null = null;
    const locs = deps.locs();
    for (let k = 0; k < locs.length; k++) {
        const l = locs[k]!;
        if (l.x < minX || l.x > maxX || l.z < minZ || l.z > maxZ) continue;
        const lk = tileKey(l.x, l.z);
        const i = ahead.get(lk);
        if (i === undefined || (best && i >= best.i) || !openOp(l) || blockedDoor(l)) continue;
        if (lk === hereKey && !blocksHere()) continue;
        // A shut door on the final goal tile sits on one wall edge of that tile: when the goal tile is already
        // reachable without crossing that edge, walking onto it must not open the door (an open_and_close_door such as
        // cavewitch_door 3270 at 2158,4566 would teleport past the goal tile and arm a landing hold).
        if (lk !== hereKey && i === lastIdx && deps.reach?.({ x: l.x, z: l.z, level }) === true) continue;
        best = { l, i };
    }
    return best;
}

function findNearestPathIndex(
    deps: PathDeps,
    level: number,
    tiles: readonly PathTile[],
    idx: number,
    look: number,
    p: PathTile,
    blockedDoor: (loc: PathTile) => boolean,
): { i: number; d: number } {
    let best = { i: Math.max(0, idx), d: Infinity };
    const hi = Math.min(tiles.length - 1, Math.max(0, idx) + look * 2);
    // A path that folds back past a shut door has later tiles as near as the door tile. A tie must not
    // cross the first shut door, or the door leaves the open lookahead and the client refuses the click.
    // A strictly nearer tile still crosses it: the door can shut again behind a bot that walked through.
    const door = findShutDoorAt(deps, level, tiles, idx, hi, blockedDoor)?.i ?? Infinity;
    for (let i = Math.max(0, idx); i <= hi; i++) {
        const d = d8(tiles[i]!, p);
        if (d < best.d || (d === best.d && !(best.i <= door && i > door))) best = { i, d };   // a tie goes forward
    }
    return best;
}

function lineHitsSquare(from: PathTile, to: PathTile, squares: readonly HunterSquare[]): boolean {
    let cx = from.x, cz = from.z;
    while (cx !== to.x || cz !== to.z) {
        cx += Math.sign(to.x - cx);
        cz += Math.sign(to.z - cz);
        for (let i = 0; i < squares.length; i++) {
            const h = squares[i]!;
            if (Math.max(Math.abs(cx - h.x), Math.abs(cz - h.z)) <= h.r) return true;
        }
    }
    return false;
}

/** Is the straight or diagonal line from `from` the only shortest way to `to`, and is it free of `blocks`? A diagonal step needs both tiles beside it. */
function onlyWayClear(from: PathTile, to: PathTile, blocks: readonly PathTile[]): boolean {
    const dx = to.x - from.x, dz = to.z - from.z;
    if (dx && dz && Math.abs(dx) !== Math.abs(dz)) return false;
    const sx = Math.sign(dx), sz = Math.sign(dz), blocked = (x: number, z: number) => blocks.some(b => b.x === x && b.z === z);
    for (let x = from.x, z = from.z; x !== to.x || z !== to.z; x += sx, z += sz) {
        if (blocked(x + sx, z + sz) || (sx && sz && (blocked(x + sx, z) || blocked(x, z + sz)))) return false;
    }
    return true;
}

function selectClickIndex(
    deps: PathDeps,
    level: number,
    tiles: readonly PathTile[],
    idx: number,
    span: number,
    squares: readonly HunterSquare[],
    inside: boolean,
    held: number,
    look: number,
    holdsGoal: (h: HunterSquare) => boolean = () => false,
): number {
    // The furthest tile within `span` the client can reach; a tile behind a closed door or out of the scene is
    // skipped (rs2b0t selectClickTarget). Without a reach probe, the tile `span` ahead.
    let top = Math.min(tiles.length - 1, Math.max(0, idx) + span);
    // The client routes each click itself, not always along the straight line (seed 5: a 20-tile click round a
    // giant spider went north first, at it). With a live square within one lookahead a click goes at most SHORT
    // tiles ahead, and one whose straight line crosses a square is moved back along the path until the line
    // clears it. No clear tile ahead: hold (-1), unless a square holds the bot.
    const here = deps.pos();
    if (squares.length && here && top > Math.max(0, idx)) {
        if (squares.some(h => d8(h, here) <= look + h.r)) top = Math.min(top, Math.max(0, idx) + SHORT);
        let clear = top;
        while (clear > Math.max(0, idx) && lineHitsSquare(here, tiles[clear]!, squares)) clear--;
        if (clear > Math.max(0, idx)) top = clear;
        else if (!inside && held < HOLD && !squares.some(holdsGoal)) return -1;
    }
    if (!deps.reach) return top;
    const probe = deps.weave ? { maxTiles: WEAVE_REACH } : undefined;
    for (let i = top; i > Math.max(0, idx); i--) if (deps.reach({ ...tiles[i]!, level }, probe) !== false) return i;
    return top;
}

// True once a paid toll gate crossing (border_gate.rs2) moved the player to the far side rather than onto the
// pre-crossing alignment tile (border_gate.rs2:73-75 p_teleport($loc_coord); p_delay(2) when approaching from the east).
/**
 * Server truth (`BuildArea.ts:95-96` + `OpLocHandler.ts:20-24`): `OpLoc` rejects any loc outside
 * `[originX - 52, originX + 52] x [originZ - 52, originZ + 52]`. When `walkPath` observed the rebuild, `origin` is
 * exact (`d8(origin, shut) > 52`). When `walkPath` started mid-build-area (`origin === undefined`), `originX` is
 * bounded in `[baseX + 48, baseX + 55]`, so only `[baseX + 3, baseX + 100] x [baseZ + 3, baseZ + 100]` is guaranteed
 * accepted by `OpLocHandler`.
 */
export function doorOutsideSafeOpLocBounds(
    shut: PathTile,
    origin: PathTile | undefined,
    baseX: number | undefined,
    baseZ: number | undefined,
): boolean {
    if (origin) return d8(origin, shut) > 52;
    if (baseX === undefined || baseZ === undefined) return false;
    return shut.x < baseX + 3 || shut.x > baseX + 100 || shut.z < baseZ + 3 || shut.z > baseZ + 100;
}

export function fareGateCrossed(pre: PathTile, p: PathTile, loc: PathTile, idx: number, doorIdx: number): boolean {
    if ((p.x === pre.x && p.z === pre.z) || idx < doorIdx) return false;
    return !(p.x === loc.x && p.z === loc.z && pre.x >= loc.x);
}

/** Walks through waypoints the way a player clicks ahead on the minimap. */
// Resolves after `n` ticks of deps.onTick.
function waitDepsTicks(deps: PathDeps, n: number): Promise<void> {
    return new Promise(done => {
        let left = n;
        const off = deps.onTick(() => { if (--left <= 0) { off(); done(); } });
    });
}

export function walkPath(deps: PathDeps, points: PathPoint[], opts: PathOptions = {}): Promise<PathResult> {
    const goal = points[points.length - 1], at = deps.pos();
    if (!deps.prepare || !goal || !at) return walkPathFrom(deps, points, opts);
    return deps.prepare({ x: goal.x, z: goal.z, level: at.level }).then(() => walkPathFrom(deps, points, opts), () => walkPathFrom(deps, points, opts));
}

function walkPathFrom(deps: PathDeps, points: PathPoint[], opts: PathOptions): Promise<PathResult> {
    const look = opts.look ?? 20;
    const reclickAt = opts.reclickAt ?? 6;
    const log = opts.log ?? (() => {});
    const res: PathResult = { ok: false, ticks: 0, still: 0, clicks: 0, repaths: 0, doors: 0, next: 0 };
    const signals = [...new Set([opts.signal, executionContext.getStore()?.signal].filter((signal): signal is AbortSignal => !!signal))];
    if (signals.some(signal => signal.aborted)) return Promise.resolve({ ...res, detail: 'stopped' });
    const start = deps.pos();
    const goal = points[points.length - 1];
    if (!start) return Promise.resolve({ ...res, detail: 'no position' });
    if (!goal) return Promise.resolve({ ...res, ok: true });
    const level = start.level;
    const goalTol = goal.tol ?? 2;
    const failedDoors = new Set<string>();
    const doorKey = (loc: PathTile) => `${level},${loc.x},${loc.z}`;
    const blockedDoor = (loc: PathTile) => failedDoors.has(doorKey(loc)) || deps.doorBlocked?.(level, loc) === true;

    // Path tiles through every point in order. seg[i] is the index of the point that tile i leads to.
    let tiles: PathTile[] = [];
    let seg: number[] = [];
    // Live hunters (deps.hunters): each square within two lookaheads is closed for each plan; one further away moves
    // before the bot gets there. A square that holds the bot shrinks to just inside the bot's distance, so no step
    // goes nearer that monster (seed 5: dropping it let the bot run on to a giant spider), and the bot never holds.
    let squares: HunterSquare[] = [];
    let inside = false;
    const seen = (p: PathTile) => {
        ({ squares, inside } = collectHunterSquares(deps.hunters?.(), p, look));
        return squares;
    };
    // A square that holds every tile that ends the walk: the walk must go in to finish, so a hold at its edge only
    // waits HOLD ticks and then walks in (shilo-village, route chain 50247987017: an Undead One on the tile beside the
    // tomb door held the walk 31 ticks, seeds 8 and 9). Plans still go round it, and a caller can refuse a plan that
    // stops short of the goal.
    const holdsGoal = (h: HunterSquare) => d8(h, goal) + goalTol <= h.r;
    // Plans round the live squares; when that finds no plan, plans without them (the walk goes on as before).
    // A way round more than DETOUR tiles longer than the plain plan is refused for the first HOLD ticks of holding:
    // the bot waits at the edge of the square for the monster to wander off. Taking each shortest way round as the
    // Karamja scorpions moved swung the bot between the road and the far side of the volcano for 200 ticks (seed 5).
    let held = 0;
    // A tree of Mort Myre stood on the path 600 ticks: each new plan went through it again.
    let stalled = false;
    const build = (from: PathTile, firstPoint: number, avoid: readonly PathTile[] = []) => {
        const standing = stalled ? deps.blockers?.() ?? [] : [];
        const plain = buildSegmentedPath(deps, level, from, points, firstPoint, blockedDoor, avoid);
        if (!standing.length) return plain;
        const round = buildSegmentedPath(deps, level, from, points, firstPoint, blockedDoor, [...avoid, ...standing]);
        return round.planned && endDist(round.tiles) <= endDist(plain.tiles) ? round : plain;
    };
    const buildAsync = async (from: PathTile, firstPoint: number, avoid: readonly PathTile[] = []) => {
        const standing = stalled ? deps.blockers?.() ?? [] : [];
        const plain = await buildSegmentedPathAsync(deps, level, from, points, firstPoint, blockedDoor, avoid);
        if (!standing.length) return plain;
        const round = await buildSegmentedPathAsync(deps, level, from, points, firstPoint, blockedDoor, [...avoid, ...standing]);
        return round.planned && endDist(round.tiles) <= endDist(plain.tiles) ? round : plain;
    };
    const endDist = (pathTiles: readonly PathTile[]) => pathTiles.length ? d8(pathTiles[pathTiles.length - 1]!, goal) : Infinity;
    const buildAround = (from: PathTile, firstPoint: number) => {
        if (squares.length) {
            const round = build(from, firstPoint, expandClosedSquares(squares));
            if (round.planned) {
                const roundEnd = endDist(round.tiles);
                const plain = build(from, firstPoint);
                const plainEnd = endDist(plain.tiles);
                // Reject an avoidance detour whose corridor is severed short of the goal when the open plan reaches it.
                if (roundEnd > Math.max(3, goalTol + 2) && plain.planned && plainEnd + 3 < roundEnd) {
                    tiles = plain.tiles; seg = plain.seg; return;
                }
                if (opts.immediateHunterDetours || held >= HOLD || !plain.tiles.length || round.tiles.length <= plain.tiles.length + DETOUR) {
                    tiles = round.tiles; seg = round.seg; return;
                }
                tiles = plain.tiles; seg = plain.seg; return;
            }
        }
        const plain = build(from, firstPoint);
        tiles = plain.tiles; seg = plain.seg;
    };
    const buildAroundAsync = async (from: PathTile, firstPoint: number) => {
        if (squares.length) {
            const round = await buildAsync(from, firstPoint, expandClosedSquares(squares));
            if (round.planned) {
                const roundEnd = endDist(round.tiles);
                const plain = await buildAsync(from, firstPoint);
                const plainEnd = endDist(plain.tiles);
                if (roundEnd > Math.max(3, goalTol + 2) && plain.planned && plainEnd + 3 < roundEnd) {
                    tiles = plain.tiles; seg = plain.seg; return;
                }
                if (opts.immediateHunterDetours || held >= HOLD || !plain.tiles.length || round.tiles.length <= plain.tiles.length + DETOUR) {
                    tiles = round.tiles; seg = round.seg; return;
                }
                tiles = plain.tiles; seg = plain.seg; return;
            }
        }
        const plain = await buildAsync(from, firstPoint);
        tiles = plain.tiles; seg = plain.seg;
    };
    const startLoop = (harm: ReturnType<NonNullable<PathDeps['danger']>> | undefined): Promise<PathResult> => {
        if (tiles.length === 0 && d8(start, goal) > goalTol) return Promise.resolve({ ...res, detail: `no path to ${goal.x},${goal.z}` });
        const eatFirst = harm && harm.verdict === 'eat' && !harm.start ? harm.summary.eatFirst ?? 0 : 0;
        if (eatFirst > 0 && deps.eat && !opts.eatenFirst) {
            return (async () => {
                for (let i = 0; i < 28; i++) {
                    const now = deps.dangerAsync ? await deps.dangerAsync(level, tiles) : deps.danger!(level, tiles);
                    if (now.verdict !== 'eat' || (now.summary.eatFirst ?? 0) <= 0) break;
                    const r = await deps.eat!() as { success?: boolean } | undefined;
                    if (r && r.success === false) break;
                    await waitDepsTicks(deps, 3);
                }
                return walkPathFrom(deps, points, { ...opts, eatenFirst: true });
            })();
        }
        if (harm && (harm.verdict === 'refuse' || eatFirst > 0) && !harm.start) {
            console.log(`WALK_DANGER ${JSON.stringify({ action: 'refuse', from: { ...start }, to: { x: goal.x, z: goal.z, level }, ...harm.summary })}`);
            const head = `walk danger from ${start.x},${start.z},${level}: route danger to ${goal.x},${goal.z},${level}`;
            return Promise.resolve({ ...res, detail: eatFirst > 0
                ? `${head}: ${harm.summary.zone} must eat above ${harm.summary.floorLine ?? '?'} Hitpoints before the walk (expected damage ${harm.summary.damage})`
                : `${head}: ${harm.summary.zone} needs ${harm.summary.needHeal} heal of food (expected damage ${harm.summary.damage})` });
        }
        const maxTicks = opts.maxTicks ?? tiles.length + 60;

        let idx = -1;          // path tile nearest the bot
        let target = -1;       // path index of the last walk click
        // REBUILD_NORMAL sends the centre zone, not the exact origin tile used by OpLocHandler.
        // Learn the tile only when this walk sees a scene change and the player in that zone.
        const initialArea = deps.buildArea?.();
        let baseX = initialArea?.mapBuildBaseX, baseZ = initialArea?.mapBuildBaseZ;
        let origin: PathTile | undefined;
        // `acked`: the client has answered the Open dispatch. A client that takes no input (seen for 42 ticks after a
        // practice login in the Clock Tower) leaves the door shut, which is not evidence that the door stays closed.
        // A paid crossing (`fare`) also keeps the dialogue it showed (`talk`), the tile the bot stood on when the dialogue
        // opened (`pre`) and the path index of the door tile (`i`): a bot moved off `pre` to `i` or past it has crossed.
        type DoorTry = { loc: PathLoc; sentAt: number; messages: Set<string>; acked: boolean; i: number; flags?: number;
            fare?: NonNullable<ReturnType<NonNullable<PathDeps['fare']>>>; talk: string[]; pre?: PathTile; landedAt?: number };
        type AltarTry = { loc: PathLoc; sentAt: number; prePoints: number; dist: number };
        let door: DoorTry | null = null;
        let altarTry: AltarTry | null = null;
        const triedAltars = new Set<string>();
        const doorAttempts = new Map<string, number>();
        const doorRefusals = new Map<string, number>();
        let last = { x: start.x, z: start.z };
        let still = 0, noStep = 0;
        let ticks = 0;
        let ranOn = false;
        let runClickedAt = -Infinity;
        const runThreshold = Math.max(1, Math.min(100, opts.runThreshold ?? DEFAULT_RUN_THRESHOLD));
        let sentThisTick = false;
        let lastSendWalk = false;
        let replanning = false;
        let crossed = false;  // the last step entered a new map square, whose script is still queued
        let wovenUntil = 0;   // the first tick at which the server takes a click after a woven cast
        let movementEpoch = 0, rejectedWalks = 0, movementRepaths = 0;
        let rejectionReplan = false, rejectionReplanned = false;
        let dodged = '', dodges = 0;
        let bestGoalDist = d8(start, points[0] ?? goal), maxSeg = 0, progressTick = 0, progressDoors = 0;
        let boxMinX = start.x, boxMaxX = start.x, boxMinZ = start.z, boxMaxZ = start.z, boxRepaths = 0;
        const boxVisited = new Set<number>([tileKey(start.x, start.z)]);
        let walkReply: (reply: unknown, from: { x: number; z: number; level: number }, to: PathTile, epoch: number) => void = () => {};

        const shutDoorAt = (from: number, to: number) => findShutDoorAt(deps, level, tiles, from, to, blockedDoor);
        const nearest = (p: PathTile) => findNearestPathIndex(deps, level, tiles, idx, look, p, blockedDoor);
        const send = (what: string, f: () => unknown, reply?: (value: unknown) => void): boolean => {
            if (sentThisTick) return false;
            sentThisTick = true;
            lastSendWalk = /^(walk|hold) /.test(what);
            try {
                const r = f() as { then?: unknown } | undefined;
                if (r && typeof r.then === 'function') Promise.resolve(r).then(value => reply?.(value), error => reply?.({ success: false, phase: 'dispatch', reason: 'exception', message: String(error) }));
                else reply?.(r);
            } catch (error) { reply?.({ success: false, phase: 'dispatch', reason: 'exception', message: String(error) }); }
            log(what);
            return true;
        };
        let holdAt = '';
        const holdKey = (p: PathTile) => [p.x, p.z, idx, ...squares.flatMap(h => [h.x, h.z, h.r])].join(',');
        // The rest of the walk costs Hitpoints that the account holds, and a walking player does not retaliate, so a hold
        // only loses ticks: the trolls behind the wall at 2843,3607 never leave its edge (extra:walk-tenzing-to-slayer-cave).
        // Damage 0 beside a live square means that the hunter has no damage facts: hold.
        const walksThrough = () => {
            const harm = deps.danger?.(level, tiles.slice(Math.max(0, idx)));
            return harm?.verdict === 'clear' && harm.summary.damage > 0;
        };
        // A delayed player takes no click, food or prayer for its ticks: a cast waits while the tiles up to the last click
        // can cost Hitpoints.
        const safeToCast = () => deps.inCombat?.() !== true && deps.inWilderness?.() !== true && !squares.length
            && !((deps.danger?.(level, tiles.slice(Math.max(0, idx), target + 1)).summary.damage ?? 0) > 0);
        const clickAhead = (span: number) => {
            let i = selectClickIndex(deps, level, tiles, idx, span, squares, inside, held, look, holdsGoal);
            if (i < 0 && !sentThisTick && walksThrough()) i = selectClickIndex(deps, level, tiles, idx, span, squares, inside, HOLD, look, holdsGoal);
            if (sentThisTick) return;
            const from = deps.pos();
            if (!from) return;
            // The client routes a click itself and does not know a standing monster, so beside one a click has one way only.
            const near = Math.max(0, idx), blocks = stalled ? deps.blockers?.() ?? [] : [];
            if (i > near && blocks.some(b => tiles.slice(near, i + 1).some(t => d8(t, b) <= 1))) {
                // The nearest path tile can lie past the first step round the monster, so the search goes back to that step.
                const first = Math.max(0, near - 2);
                let k = Math.min(i, near + SHORT);
                while (k >= first && (d8(tiles[k]!, from) === 0 || !onlyWayClear(from, tiles[k]!, blocks))) k--;
                if (k >= first) i = k;
            }
            holdAt = i < 0 ? holdKey(from) : '';
            if (i < 0) {
                // Hold: a bot still running toward its last click is stopped on its own tile, short of the square.
                held++;
                if (still === 0 && send(`hold ${from.x},${from.z}`, () => deps.walk(from.x, from.z))) target = -1;
                return;
            }
            // Skip redundant re-clicks to the exact tile the bot is already moving toward.
            if (i === target && still === 0 && target >= 0) return;
            const t = tiles[i]!;
            // The bot stands still on the click tile (the last tile of a plan that ends short of the goal): the walk
            // moves nothing. Sent only when it can clear a door click of this walk, a fight or an open modal.
            if (still > 0 && t.x === from.x && t.z === from.z && lastSendWalk && deps.idle?.() === true) { target = i; return; }
            const epoch = movementEpoch;
            res.clicks++; // Dispatch attempts, including an explicit client refusal.
            if (send(`walk ${t.x},${t.z}`, () => deps.walk(t.x, t.z), reply => walkReply(reply, from, t, epoch))) target = i;
        };
        const replan = (p: PathTile, why: string): boolean => {
            buildAround(p, seg[Math.max(0, idx)] ?? 0);
            idx = -1; target = -1; res.repaths++; boxRepaths++;
            log(`re-plan: ${why}`);
            if (tiles.length === 0) return false;
            idx = nearest(p).i;
            return true;
        };

        return new Promise<PathResult>(resolve => {
            let done = false;
            const abortSubscriptions: (() => void)[] = [];
            const finish = (ok: boolean, detail?: string) => {
                if (done) return;
                done = true;
                off();
                for (const unsubscribe of abortSubscriptions) unsubscribe();
                resolve({ ...res, ok, ticks, next: ok ? points.length : (seg[Math.max(0, idx)] ?? 0), detail });
            };
            const replanThen = (p: PathTile, why: string, failDetail: string, after: (cur: { x: number; z: number; level: number }) => void): boolean => {
                if (!deps.planAsync) {
                    if (!replan(p, why)) { finish(false, failDetail); return false; }
                    after({ ...p, level });
                    return true;
                }
                if (replanning) return false;
                replanning = true;
                const firstPoint = seg[Math.max(0, idx)] ?? 0;
                void buildAroundAsync(p, firstPoint).then(() => {
                    replanning = false;
                    if (done) return;
                    const cur = deps.pos();
                    if (!cur) { finish(false, 'no position'); return; }
                    if (cur.level !== level) { finish(false, `left level ${level}`); return; }
                    idx = -1; target = -1; res.repaths++; boxRepaths++;
                    log(`re-plan: ${why}`);
                    if (tiles.length === 0) { finish(false, failDetail); return; }
                    idx = nearest(cur).i;
                    after(cur);
                }, error => {
                    replanning = false;
                    if (done) return;
                    if (signals.some(s => s.aborted)) { finish(false, 'stopped'); return; }
                    finish(false, String(error));
                });
                return false;
            };
            const failedDoor = (loc: PathLoc, why: string, p: PathTile) => {
                const attempts = doorAttempts.get(doorKey(loc)) ?? 0;
                const detail = `no progress: door ${loc.id}@${loc.x},${loc.z},${level} stayed closed after ${attempts} Open attempts at=${p.x},${p.z} goal=${goal.x},${goal.z}: ${why}`;
                // A paid crossing that fails is never a silent detour: the line names the fare, the coins and the dialogue,
                // and WALK_DETOUR gives the path tiles left through the crossing and round it.
                const fare = deps.fare?.(level, loc) ?? null, talk = door?.loc === loc ? door.talk : [];
                const through = tiles.length - Math.max(0, idx);
                if (fare) console.log(`WALK_FARE_FAIL ${JSON.stringify({ crossing: fare.label, loc: { x: loc.x, z: loc.z, level }, fare: fare.coins, coins: deps.coins?.() ?? null, at: { x: p.x, z: p.z }, goal: { x: goal.x, z: goal.z }, attempts, why, dialog: talk.slice(-4) })}`);
                failedDoors.add(doorKey(loc));
                const registered = deps.blockDoor?.(level, loc) === true;
                door = null;
                log(detail);
                if (!registered) return finish(false, detail);
                replanThen(p, detail, detail, () => {
                    if (fare) console.log(`WALK_DETOUR ${JSON.stringify({ crossing: fare.label, at: { x: p.x, z: p.z, level }, goal: { x: goal.x, z: goal.z }, throughTiles: through, roundTiles: tiles.length - Math.max(0, idx) })}`);
                    clickAhead(look);
                });
            };
            walkReply = (value, from, to, epoch) => {
                const p = deps.pos();
                if (done || epoch !== movementEpoch || !p || p.level !== from.level || d8(p, from) !== 0) return;
                const reply = value as { success?: boolean; phase?: unknown; reason?: unknown; message?: unknown } | null | undefined;
                if (reply?.success !== false) return; // Undefined fakes and accepted dispatches remain movement-checked.
                // A slow reply may arrive after the normal still-path replan. That already spent this attempt.
                if (res.repaths > movementRepaths) { rejectionReplanned = true; rejectionReplan = false; }
                rejectedWalks++;
                const detail = `no progress: walk rejected ${rejectedWalks} times start=${start.x},${start.z},${level} at=${p.x},${p.z},${p.level} target=${to.x},${to.z} reply=${JSON.stringify({ phase: reply.phase, reason: reply.reason, message: reply.message })}`;
                log(detail);
                if (rejectedWalks >= 3) { finish(false, detail); return; }
                if (!rejectionReplanned) rejectionReplan = true;
            };
            const continueDecide = (p: { x: number; z: number; level: number }) => {
                if (ticks < wovenUntil) return;
                const curSeg = seg[Math.max(0, idx)] ?? 0;
                const advancedSeg = curSeg > maxSeg;
                if (advancedSeg) maxSeg = curSeg;
                const activeTarget = points[Math.min(points.length - 1, maxSeg)] ?? goal;
                const gd = d8(p, activeTarget);
                if (advancedSeg || gd <= bestGoalDist - 2 || res.doors !== progressDoors) {
                    bestGoalDist = advancedSeg ? gd : Math.min(bestGoalDist, gd);
                    progressTick = ticks;
                    progressDoors = res.doors;
                    boxMinX = boxMaxX = p.x;
                    boxMinZ = boxMaxZ = p.z;
                    boxRepaths = 0;
                    boxVisited.clear();
                    boxVisited.add(tileKey(p.x, p.z));
                } else {
                    boxMinX = Math.min(boxMinX, p.x); boxMaxX = Math.max(boxMaxX, p.x);
                    boxMinZ = Math.min(boxMinZ, p.z); boxMaxZ = Math.max(boxMaxZ, p.z);
                    if (boxVisited.size < 32) boxVisited.add(tileKey(p.x, p.z));
                    // Require at least two visited tiles so a pure stationary stall still hits its tick budget.
                    if (ticks - progressTick >= 120 && boxVisited.size >= 2 && Math.max(boxMaxX - boxMinX, boxMaxZ - boxMinZ) <= 28 && boxRepaths >= 8) {
                        return finish(false, `no progress: walk oscillating near ${p.x},${p.z} target=${goal.x},${goal.z}`);
                    }
                }

                // A live hunter's square reaches the next lookahead of path: plan round it, once for each set of squares.
                if (deps.hunters) {
                    seen(p);
                    if (squares.length) {
                        const lo = Math.max(0, idx), hi = Math.min(tiles.length - 1, lo + look);
                        const hit: HunterSquare[] = [];
                        for (let s = 0; s < squares.length; s++) {
                            const h = squares[s]!;
                            for (let i = lo; i <= hi; i++) if (d8(tiles[i]!, h) <= h.r) { hit.push(h); break; }
                        }
                        if (hit.length) {
                            const key = hit.map(h => `${h.x},${h.z},${h.r}`).join(' ');
                            if (key !== dodged && dodges < 60 && !door) {
                                dodged = key; dodges++;
                                replanThen(p, `hunter at ${key}`, `no path from ${p.x},${p.z}`, () => clickAhead(look));
                                return;
                            }
                        }
                    }
                }

                const openDoorNow = (ahead: { l: PathLoc; i: number }): boolean => {
                    const shut = ahead.l;
                    const op = openOp(shut)!.opIndex;
                    const fare = deps.fare?.(level, shut) ?? undefined, held = fare ? deps.coins?.() ?? null : null;
                    // Short of the fare, the guard only says so (border_gate.rs2 "I don't actually seem to have enough money").
                    if (fare && held !== null && held < fare.coins && !fare.waived) { failedDoor(shut, `fare ${fare.coins} coins, the pack holds ${held}`, p); return true; }
                    // A visible door at the scene edge can be outside the server's inclusive 52-tile
                    // range (including when walkPath started mid-build-area and origin is unknown).
                    // Keep running towards it until the next rebuild, without spending a refused Open.
                    if (doorOutsideSafeOpLocBounds(shut, origin, baseX, baseZ) && d8(p, shut) > 1 && ahead.i > idx + 1) {
                        if (still > 0 || target < idx + 2) clickAhead(ahead.i - idx - 1);
                        return true;
                    }
                    const baseline = new Set((deps.messages?.() ?? []).map(messageKey));
                    const flags = deps.mapFlagUnsets?.();
                    const entry: DoorTry = { loc: shut, sentAt: ticks, messages: baseline, acked: false, i: ahead.i, ...(typeof flags === 'number' ? { flags } : {}), ...(fare ? { fare } : {}), talk: [] };
                    if (send(`open ${shut.x},${shut.z} id${shut.id}`, () => deps.interactLoc(shut, op), () => { if (!entry.acked) { entry.acked = true; entry.sentAt = ticks; } })) {
                        door = entry;
                        doorAttempts.set(doorKey(shut), (doorAttempts.get(doorKey(shut)) ?? 0) + 1);
                        res.doors++; target = -1;
                    }
                    return true;
                };

                // A door the bot asked to open: click past it (or immediately open the next shut door) on the tick it opens.
                if (door) {
                    const d = door;
                    const shutNow = deps.locs().some(l => l.x === d.loc.x && l.z === d.loc.z && l.id === d.loc.id && openOp(l));
                    if (!shutNow) {
                        // border_gate.rs2:122-124 ends with p_teleport($destination); p_stopaction; p_delay(0), holding
                        // the player delayed for 1 tick on arrival before MoveClick is accepted.
                        if (d.fare && d.pre && d.landedAt === undefined) {
                            d.landedAt = ticks;
                            return;
                        }
                        door = null; doorAttempts.delete(doorKey(d.loc)); log('door open');
                        const nextShut = shutDoorAt(idx, idx + look);
                        if (nextShut && (nextShut.l.x !== d.loc.x || nextShut.l.z !== d.loc.z)) { openDoorNow(nextShut); return; }
                        clickAhead(look); return;
                    }
                    if (d.fare) {
                        const talk = deps.dialog?.();
                        if (talk?.isOpen) {
                            d.sentAt = ticks; d.pre ??= { x: p.x, z: p.z };
                            const text = (talk.text || talk.options.map(o => o.text).join(' | ')).slice(0, 160);
                            if (text && d.talk[d.talk.length - 1] !== text) d.talk.push(text);
                            if (talk.isWaiting) return;
                            const pick = talk.options.find(o => d.fare!.choices.some(c => normText(c) === normText(o.text)));
                            const index = pick?.index ?? (talk.options.length === 0 ? 0
                                : talk.options.length === 1 && /continue/i.test(talk.options[0]!.text) ? talk.options[0]!.index : undefined);
                            if (index === undefined) return failedDoor(d.loc, `unmapped fare dialogue: ${text}`, p);
                            send(`answer ${index}`, () => deps.answer?.(index));
                            return;
                        }
                        // The gate shuts again on the tick after it moves the bot through (border_gate.rs2 p_teleport).
                        if (d.pre && fareGateCrossed(d.pre, p, d.loc, idx, d.i)) {
                            if (d.landedAt === undefined) {
                                d.landedAt = ticks;
                                return;
                            }
                            door = null; doorAttempts.delete(doorKey(d.loc)); log(`fare paid: ${d.fare.label}`); clickAhead(look); return;
                        }
                    }
                    const refusal = deps.messages?.().find(m => !d.messages.has(messageKey(m)) && /\b(?:door|gate).{0,32}\blocked\b|\b(?:cannot|can't) open\b/i.test(m.text));
                    if (refusal) return failedDoor(d.loc, refusal.text, p);
                    // The server drops an open that it refuses (OpLocHandler: a tile outside originX/originZ +/- 52, the
                    // build area that it last sent, no loc of that id, or a delayed player) and sends UNSET_MAP_FLAG. It
                    // still takes the move packet sent with the open, so the bot walks to the door and stands there. A walk
                    // that ends unsets the flag too, beside the door. An unset with the bot more than a tile from the door
                    // signals a refusal. Retry at most twice outside the count of three normal opens.
                    const flags = d.flags === undefined ? undefined : deps.mapFlagUnsets?.();
                    const key = doorKey(d.loc);
                    if (d.acked && d.flags !== undefined && typeof flags === 'number' && flags > d.flags && d8(p, d.loc) > 1 && (doorRefusals.get(key) ?? 0) < 2) {
                        // The engine drops loc ops during p_delay. Keep the refusal until input is accepted.
                        if (deps.playerDelayed?.()) return;
                        const again = shutDoorAt(idx, idx + look);
                        if (again && doorKey(again.l) === key) {
                            doorRefusals.set(key, (doorRefusals.get(key) ?? 0) + 1);
                            doorAttempts.set(key, Math.max(0, (doorAttempts.get(key) ?? 1) - 1));
                            door = null; log('door open refused, open again');
                            openDoorNow(again); return;
                        }
                    }
                    // "I can't reach that!" answers an open that the client sent with no route (ActionExecutor "unrouted -
                    // ap-range attempt"), the tick after a door the bot just passed: the witch's back door (2862) shuts its
                    // tile for 3 ticks, and the walk's open of the front door (2861) waited 6 ticks for no effect (route
                    // chain 50247987017, witchs-house, every seed). Send it again from where the bot stands, up to 3 opens;
                    // past that the no-effect rule below decides.
                    const unreachable = deps.messages?.().some(m => !d.messages.has(messageKey(m)) && /\bcan'?t reach that\b/i.test(m.text));
                    // Open may first walk to the door, then wait for a delayed server
                    // action. Count unchanged ticks, not distance or accepted dispatches.
                    // A paid crossing tries twice, once when the pack is short (a quest that waives the fare is the only
                    // way through then): its dialogue said why it did not open.
                    if (unreachable && d.acked && ticks - d.sentAt >= 2 && (doorAttempts.get(doorKey(d.loc)) ?? 0) < 3) {
                        door = null; log('door unreachable, open again');
                    } else if (d.acked && still >= 6 && ticks - d.sentAt >= 6) {
                        const limit = d.fare ? ((deps.coins?.() ?? Infinity) < d.fare.coins ? 1 : 2) : 3;
                        if ((doorAttempts.get(doorKey(d.loc)) ?? 0) >= limit) return failedDoor(d.loc, d.fare ? 'fare crossing did not move the bot' : 'no open effect observed', p);
                        door = null;
                    } else return;
                }
                const ahead = shutDoorAt(idx, idx + look);
                if (ahead) { openDoorNow(ahead); return; }

                // Opportunistic passing-altar recharge when walking safely past an altar with depleted prayer.
                if (altarTry) {
                    const pr = deps.prayer?.();
                    const key = `${level},${altarTry.loc.x},${altarTry.loc.z}`;
                    const squareHazard = inside || (squares.length > 0 && (squares.some(h => d8(h, altarTry!.loc) <= h.r) || lineHitsSquare(p, altarTry.loc, squares)));
                    if (squareHazard || !pr || pr.points >= pr.max || pr.points > altarTry.prePoints || ticks - altarTry.sentAt >= Math.max(10, altarTry.dist * 2 + 4)) {
                        triedAltars.add(key);
                        altarTry = null;
                        clickAhead(look);
                    }
                    return;
                }
                if (!opts.noPassingAltar && !inside && !deps.inCombat?.() && !deps.inWilderness?.()) {
                    const pr = deps.prayer?.();
                    if (pr && pr.max > 1 && pr.points < pr.max) {
                        const missing = pr.max - pr.points;
                        const minMissing = Math.max(opts.passingAltarMinMissing ?? 4, Math.ceil(pr.max * 0.1));
                        const maxRange = opts.passingAltarMaxRange ?? 8;
                        const lowPrayer = pr.points <= Math.floor(pr.max * 0.65);
                        if ((!squares.length && missing >= minMissing) || lowPrayer) {
                            const pathStart = Math.max(0, idx);
                            const pathEnd = Math.min(tiles.length - 1, pathStart + look);
                            const safeFromSquares = (loc: PathTile) =>
                                !squares.length || (!squares.some(h => d8(h, loc) <= h.r) && !lineHitsSquare(p, loc, squares));
                            let picked: { loc: PathLoc; op: number; d: number } | null = null;
                            for (const l of deps.locs()) {
                                const op = passingAltarPrayOp(l, level);
                                if (op === null) continue;
                                const catalogAltar = PRAYER_ALTARS.find(a => a.id === l.id && a.level === level && d8(a, l) <= 1);
                                if (catalogAltar && !catalogAltar.safe) continue;
                                const key = `${level},${l.x},${l.z}`;
                                if (triedAltars.has(key)) continue;
                                const d = d8(p, l);
                                if (d > (lowPrayer ? 14 : maxRange)) continue;
                                if (!lowPrayer) {
                                    let nearPath = d <= 6;
                                    for (let ti = pathStart; ti <= pathEnd && !nearPath; ti++) {
                                        if (d8(tiles[ti]!, l) <= 6) nearPath = true;
                                    }
                                    if (!nearPath) continue;
                                }
                                if (!safeFromSquares(l)) continue;
                                if (deps.reach?.({ x: l.x, z: l.z, level }, { adjacentOk: true }) === false) continue;
                                if (!picked || d < picked.d) picked = { loc: l, op, d };
                            }
                            if (picked && send(`pray altar ${picked.loc.x},${picked.loc.z} id${picked.loc.id}`, () => deps.interactLoc(picked!.loc, picked!.op))) {
                                altarTry = { loc: picked.loc, sentAt: ticks, prePoints: pr.points, dist: picked.d };
                                target = -1;
                                console.log(`WALK_PASSING_ALTAR ${JSON.stringify({ x: picked.loc.x, z: picked.loc.z, level, id: picked.loc.id, points: pr.points, max: pr.max })}`);
                                return;
                            }
                        }
                    }
                }
                // No tile gained for 2 ticks: plan again from where the bot stands.
                if (still >= 2) {
                    const span = rejectedWalks >= 2
                        ? Math.max(2, Math.floor(look / 4))
                        : rejectedWalks === 1 || still >= 3
                            ? Math.ceil(look / 2)
                            : look;
                    if (rejectedWalks === 0) {
                        // A deliberate stop at an unchanged hunter square is not a failed walk.
                        // Recheck the click every tick, and plan again as soon as the hold expires.
                        if (holdAt && held < HOLD && !inside && holdAt === holdKey(p)) {
                            clickAhead(span);
                            return;
                        }
                        stalled = true;
                        replanThen(p, `still ${still}`, `no path from ${p.x},${p.z}`, () => clickAhead(span));
                        return;
                    }
                    // Only doors on the planned leg are attempted. A nearby unrelated
                    // Open option is not evidence that it blocks this route.
                    clickAhead(span);
                    return;
                }
                if (deps.weave && !sentThisTick && !crossed && still === 0 && ticks > 0 && target >= 0 && safeToCast()) {
                    const busy = deps.weave(Math.floor(freeTiles(p, tiles, idx, target) / (deps.runState?.()?.enabled === false ? 1 : 2)));
                    if (busy > 0) { sentThisTick = true; lastSendWalk = false; wovenUntil = ticks + busy; return; }
                }
                if (still >= 1 || target < 0 || target - idx <= (deps.weave ? Math.max(reclickAt, WEAVE_RECLICK) : reclickAt)) {
                    // The last click already ends at the goal, and the bot is still moving toward it.
                    if (target === tiles.length - 1 && still === 0) return;
                    const span = rejectedWalks >= 2
                        ? Math.max(2, Math.floor(look / 4))
                        : rejectedWalks === 1
                            ? Math.ceil(look / 2)
                            : look;
                    clickAhead(span);
                }
            };
            const decide = () => {
                if (replanning) return;
                sentThisTick = false;
                const p = deps.pos();
                if (!p) return finish(false, 'no position');
                if (p.level !== level) return finish(false, `left level ${level}`);
                const area = deps.buildArea?.();
                if (area?.mapBuildBaseX !== baseX || area?.mapBuildBaseZ !== baseZ) {
                    baseX = area?.mapBuildBaseX;
                    baseZ = area?.mapBuildBaseZ;
                    origin = baseX === ((p.x >> 3) - 6) * 8 && baseZ === ((p.z >> 3) - 6) * 8
                        ? { x: p.x, z: p.z } : undefined;
                }
                // Near the goal is arrival, unless the goal is out of reach and a closed door lies on the path: then
                // the door is opened first (a bot two tiles from an NPC, behind its house wall, cannot talk to it).
                if (d8(p, goal) <= goalTol && !(deps.reach?.({ x: goal.x, z: goal.z, level }, { adjacentOk: true }) === false && shutDoorAt(Math.max(0, idx), tiles.length - 1))) return finish(true);
                if (opts.stop?.()) return finish(false, 'stopped');
                if (ticks > maxTicks) return finish(false, `budget ${maxTicks} ticks at ${p.x},${p.z}`);
                const moved = p.x !== last.x || p.z !== last.z;
                if (moved) { movementEpoch++; rejectedWalks = 0; movementRepaths = res.repaths; rejectionReplan = false; rejectionReplanned = false; }
                crossed = !sameSquare(last, p);
                last = { x: p.x, z: p.z };
                still = moved ? 0 : still + 1;
                if (ticks > 0 && !moved) res.still++;
                noStep = moved || door || altarTry || (holdAt && held < HOLD && !inside) || deps.playerDelayed?.() ? 0 : noStep + 1;
                if (noStep > NO_STEP_TICKS) return finish(false, `no step for ${NO_STEP_TICKS} ticks at ${p.x},${p.z}`);

                // The run button does not count as the tick's input: the server takes 5 per tick.
                // Send it AFTER continueDecide so MoveClick/OpLoc clears any deferred CloseModal (ModalState.SIDE from
                // leaveBank) first — Player.isComponentVisible refuses IfButton(153) while ModalState.SIDE is still set.
                // Capture `hadDoor` before continueDecide so starting a walk toward a closed door still activates run on tick 0.
                const hadDoor = !!door;
                const pressRun = () => {
                    ranOn = true;
                    const prevWalk = lastSendWalk;
                    sentThisTick = false;
                    send('run on', () => deps.runOn!());
                    // The button drops the Open of this tick and keeps its walk ([if_button,controls:com_5] of
                    // player_controls.rs2 calls p_clearpendingaction), so the bot would stand at the shut door. Click again.
                    const clicked = hadDoor ? null : door;
                    sentThisTick = false;
                    if (clicked) send(`open ${clicked.loc.x},${clicked.loc.z} after run`, () => deps.interactLoc(clicked.loc, openOp(clicked.loc)!.opIndex));
                    lastSendWalk = prevWalk;
                    sentThisTick = false;
                };
                const maybeRunOn = () => {
                    if (done || replanning || !deps.runOn) return;
                    const rs = deps.runState?.();
                    if (rs) {
                        if (rs.enabled) {
                            ranOn = true;
                        } else if (!hadDoor && ticks - runClickedAt >= RUN_TOGGLE_COOLDOWN && rs.energy >= (ranOn ? runThreshold : 1)) {
                            runClickedAt = ticks;
                            pressRun();
                        }
                    } else if (!ranOn) pressRun();
                };

                if (rejectionReplan) {
                    rejectionReplan = false; rejectionReplanned = true;
                    if (!replanThen(p, 'client walk rejection', `no path from ${p.x},${p.z}`, cur => {
                        if (deps.planAsync) { continueDecide(cur); maybeRunOn(); }
                    })) return;
                }
                const n = nearest(p);
                if (!altarTry && n.d > 3) {
                    // Off the planned path (the client routed round something): plan again from here.
                    if (!replanThen(p, `off path by ${n.d}`, `no path from ${p.x},${p.z}`, cur => {
                        if (deps.planAsync) { continueDecide(cur); maybeRunOn(); }
                    })) return;
                } else idx = n.i;
                continueDecide(p);
                maybeRunOn();
            };
            const off = watchTickStream(deps, () => { ticks++; decide(); }, error => finish(false, error.message), opts.idleMs);
            const onAbort = () => finish(false, 'stopped');
            for (const signal of signals) {
                if (signal.aborted) { onAbort(); break; }
                signal.addEventListener('abort', onAbort, { once: true });
                abortSubscriptions.push(() => signal.removeEventListener('abort', onAbort));
            }
            void deps.ended?.then(() => finish(false, 'session ended'));
            if (!done) decide();
        });
    };
    seen(start);
    if (!deps.planAsync && !deps.dangerAsync) {
        buildAround(start, 0);
        return startLoop(deps.danger?.(level, tiles));
    }
    return (async () => {
        await buildAroundAsync(start, 0);
        if (signals.some(signal => signal.aborted)) return { ...res, detail: 'stopped' };
        const harm = deps.dangerAsync ? await deps.dangerAsync(level, tiles) : deps.danger?.(level, tiles);
        if (signals.some(signal => signal.aborted)) return { ...res, detail: 'stopped' };
        return startLoop(harm);
    })();
}
