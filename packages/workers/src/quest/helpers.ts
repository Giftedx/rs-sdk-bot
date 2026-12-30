import type { Session } from '../../../core/src/inprocess';
import { PRAYER_ALTARS } from '../../../core/src/altar-catalog';
import { inWilderness } from '../../../core/src/danger';
import { componentId } from '../../../core/src/logout';
import type { PathOptions, PathPoint, PathResult } from '../../../core/src/walk';
import { waitUntil } from '../../../core/src/ticks';
import { resolveExitRuneTower, resolveOpenQuest, resolveWalkTargetPersist } from './runtime';

/** The Lumbridge knife (maps/m50_50.jm2). Its house is about 38 tiles off each road that passes it. */
export const LUMBRIDGE_KNIFE = { x: 3224, z: 3202, id: 946 };
export const LUMBRIDGE_KNIFE_REACH = 40;
/** The knife is worth the stop when the account holds none, stands near it and has room for the kit of the quest. */
export const takesLumbridgeKnife = (on: boolean, at: { x: number; z: number; level?: number }, pack: readonly { id: number }[], worn: readonly { id: number }[] = []): boolean =>
    on && (at.level ?? 0) === 0 && Math.max(Math.abs(at.x - LUMBRIDGE_KNIFE.x), Math.abs(at.z - LUMBRIDGE_KNIFE.z)) <= LUMBRIDGE_KNIFE_REACH
    && pack.length <= 24 && ![...pack, ...worn].some(i => i.id === LUMBRIDGE_KNIFE.id);

interface ChurchIO {
    s: { sdk: { getSkill(name: string): { baseLevel?: number } | null | undefined } };
    st(): any;
    T(): number;
    guard(label: string): Promise<unknown>;
    findLoc(pred: (l: any) => boolean): any;
    opIndex(l: any, re: RegExp): number;
    opLoc(l: any, op: number): Promise<unknown>;
    waitUntil(pred: () => boolean, ticks: number): Promise<unknown>;
}
export const LUMBRIDGE_CHURCH = { x: 3243, z: 3207 };
export const VARROCK_CHURCH = { x: 3253, z: 3486 };
export const ARDOUGNE_CHURCH = { x: 2617, z: 3309 };
/** Walks to the altar at `church` and prays when fewer than `below` points are left. Returns whether the points are full. */
export async function prayAtChurch(q: ChurchIO, church: { x: number; z: number }, below: number, walk: (label: string, to: { x: number; z: number; tol: number }[]) => Promise<void>): Promise<boolean> {
    const points = (): number => q.st()?.prayers?.prayerPoints ?? 0;
    const base = q.s.sdk.getSkill('Prayer')?.baseLevel ?? 1;
    const altar = PRAYER_ALTARS.find(a => a.x === church.x && a.z === church.z);
    if (!altar || points() >= Math.min(below, base)) return false;
    const p0 = points(), t0 = q.T();
    await walk('to church', [{ x: altar.stand.x, z: altar.stand.z, tol: 1 }]);
    for (let i = 0; i < 3 && points() < base; i++) {
        await q.guard('church altar');
        const l = q.findLoc(k => k.id === altar.id && Math.max(Math.abs(k.x - altar.x), Math.abs(k.z - altar.z)) <= 2);
        if (!l) break;
        await q.opLoc(l, q.opIndex(l, /pray/i));
        await q.waitUntil(() => points() >= base, 8);
    }
    console.log(`NOTE church prayer ${p0} -> ${points()} ticks=${q.T() - t0}`);
    return points() >= base;
}

/** Walk to the knife and take it. Another player can hold it, and no quest here needs it: with none in view, go on at once. */
export async function takeLumbridgeKnife(s: Session, walk: (to: { x: number; z: number; tol: number }) => Promise<boolean>): Promise<boolean> {
    const { x, z, id } = LUMBRIDGE_KNIFE;
    const walked = await walk({ x, z, tol: 2 });
    const seen = () => !!s.sdk.getState()?.groundItems.some(i => i.id === id && i.x === x && i.z === z);
    const taken = () => s.sdk.getInventory().some(i => i.id === id);
    if (walked && await waitUntil(s, seen, { timeoutTicks: 2 })) {
        await s.direct({ type: 'pickupItem', x, z, itemId: id, reason: 'SDK' });
        await waitUntil(s, () => taken() || !seen(), { timeoutTicks: 8 });
        await waitUntil(s, taken, { timeoutTicks: 2 });
    }
    console.log('LUMBRIDGE_KNIFE ' + JSON.stringify({ taken: taken(), walk: walked, tick: s.tick() }));
    return taken();
}

type Dock = { x: number; z: number };
type ShipQuest = {
    st(): { modalInterface?: number | null; interface?: { interfaceId?: number } | null } | null | undefined;
    lvl(): number;
    near(x: number, z: number, range: number): boolean;
    talk(label: string, npc: RegExp, options: RegExp[], done: () => boolean, at: Dock, ticks: number): Promise<void>;
    waitUntil(done: () => boolean, ticks: number): Promise<boolean>;
    fail(reason: string): Promise<unknown>;
    converse(options: RegExp[], done: () => boolean, ticks: number): Promise<boolean>;
    dialogOpen(): boolean;
    findLoc(match: (loc: any) => boolean): unknown;
    climb(label: string, find: () => any, option: RegExp, done: () => boolean, tries: number): Promise<void>;
};

// set_sail closes the dialogue before a 7-tick customs journey. Stop talking when the journey
// opens, but require the destination deck and its gangplank before continuing on land.
export function questSail(q: ShipQuest) {
    return async (label: string, re: RegExp, pats: RegExp[], at: Dock, deck: Dock) => {
        const journey = componentId('ship_journey');
        const arrived = () => q.lvl() === 1 && q.near(deck.x, deck.z, 6);
        const sailing = () => q.st()?.modalInterface === journey || q.st()?.interface?.interfaceId === journey;
        await q.talk(label, re, pats, () => sailing() || arrived(), at, 60);
        if (!await q.waitUntil(arrived, 20)) { await q.fail(`${label} missed the ship deck`); return; }
        await q.converse([], () => !q.dialogOpen(), 6);
        const gangplank = () => q.findLoc(l => /gangplank/i.test(l.name) && (l.optionsWithIndex ?? []).length > 0 && l.distance <= 8);
        if (q.lvl() === 1) await q.climb(`${label} disembark`, gangplank, /cross|walk|disembark/i, () => q.lvl() === 0, 4);
    };
}

// The queued constellation dialogue checks the professor's range a second time. A view or an open
// page can disappear without a reward. Once the reward lands, never use the telescope again.
export async function awaitConstellation(io: {
    views(): number;
    ready(): boolean;
    look(before: number): Promise<void>;
    waitForChoice(): Promise<void>;
    answer(): Promise<void>;
    rewarded(): boolean;
}): Promise<boolean> {
    for (let attempt = 0; attempt < 3 && !io.rewarded(); attempt++) {
        if (!io.ready()) await io.look(io.views());
        if (!io.rewarded() && !io.ready()) await io.waitForChoice();
        if (!io.rewarded() && io.ready()) await io.answer();
    }
    return io.rewarded();
}

export function retainedGhostSkull(
    state: string,
    pack: readonly { id: number; count: number }[],
    worn: readonly { id: number; count: number }[],
) {
    if (state !== 'started') return false;
    let skulls = 0;
    for (let i = 0; i < pack.length; i++) {
        const row = pack[i]!;
        if (row.id === 553) skulls += row.count;
    }
    return skulls === 1 && worn.some((i) => i.id === 552 && i.count === 1);
}

export function retainedGhostBankSkull(
    state: string,
    pack: readonly { id: number; count: number }[],
    worn: readonly { id: number; count: number }[],
    bank: readonly { id: number; count: number }[],
) {
    return (
        state === 'started' &&
        !pack.some((i) => i.id === 553 && i.count > 0) &&
        worn.some((i) => i.id === 552 && i.count === 1) &&
        bank.some((i) => i.id === 553 && i.count > 0)
    );
}

type Position = { worldX: number; worldZ: number; level: number };

export interface GhostBasementExit {
    pos: () => Position | null | undefined;
    openDoor: (label: string, x: number, z: number) => Promise<void>;
    dash: (label: string, x: number, z: number, tol: number) => Promise<void>;
    waitForLadder: () => Promise<boolean>;
    climbLadder: () => Promise<void>;
    waitForLanding: () => Promise<boolean>;
}

type Door = { x: number; z: number };

export interface DoorDash {
    pos: () => Position | null | undefined;
    walk: (x: number, z: number) => Promise<void>;
    arrived: (x: number, z: number, tol: number) => Promise<boolean>;
    closedDoor: (within: number) => Door | undefined;
    open: (door: Door) => Promise<void>;
}

// A try that ends where it started re-opens the nearest closed door within 2 tiles (closed again, loaded late or on the
// next tile) before the next try. A stall with no door to open fails at once instead of idling into the ladder wait.
export async function dashThroughDoor(io: DoorDash, label: string, x: number, z: number, tol: number, tries = 3) {
    const near = () => {
        const p = io.pos();
        return !!p && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= tol;
    };
    for (let i = 0; i < tries && !near(); i++) {
        const before = io.pos();
        await io.walk(x, z);
        if (await io.arrived(x, z, tol)) return;
        const after = io.pos();
        if (before && after && (before.worldX !== after.worldX || before.worldZ !== after.worldZ || before.level !== after.level)) {
            continue;
        }
        const door = io.closedDoor(2);
        if (!door) {
            throw Error(`ghost exit: ${label} blocked at ${after?.worldX},${after?.worldZ} with no closed door within 2 tiles`);
        }
        await io.open(door);
    }
}

// The Wizards' Tower basement with the skull room (quest_priest.rs2): underground on level 0, x 3100-3125, z 9550-9580.
export const inGhostBasement = (p: Position | null | undefined): boolean =>
    !!p && p.level === 0 && p.worldX >= 3100 && p.worldX <= 3125 && p.worldZ >= 9550 && p.worldZ <= 9580;

// The ghost skull room is underground on level 0. It cannot use a same-floor surface walk.
export async function leaveGhostBasement(io: GhostBasementExit) {
    const p = io.pos();
    if (!p) throw Error('ghost exit: position unknown');
    if (p.level === 0 && p.worldZ < 4000) return;
    if (!inGhostBasement(p)) throw Error('ghost exit: unknown basement');
    await io.openDoor('skull exit door', 3111, 9559);
    await io.dash('skull exit corridor', 3109, 9560, 1);
    await io.dash('skull exit ladder approach', 3104, 9576, 1);
    if (!(await io.waitForLadder())) throw Error('ghost exit: basement ladder unobserved');
    await io.climbLadder();
    const landing = io.pos();
    if (!landing || landing.level !== 0 || landing.worldZ >= 4000) {
        throw Error('ghost exit: surface transition unobserved');
    }
    await resolveExitRuneTower(io, 'skull exit');
}

type ContestWalkIO = {
    pos: () => { worldX: number; worldZ: number; level: number } | undefined;
    dash: (label: string, x: number, z: number, tol?: number) => Promise<void>;
    locAt: (x: number, z: number) => any;
    opLoc: (loc: any, opIndex?: number) => Promise<unknown>;
    step: (label: string, fn: () => Promise<unknown>, ok: () => boolean, tries?: number, wait?: number) => Promise<void>;
    walk: (label: string, points: PathPoint[]) => Promise<void>;
    spareCast?: (label: string, comp: string, landing: { x: number; z: number }, dest: { x: number; z: number }) => Promise<boolean>;
};

/** Camelot Teleport and its landing: the two long legs of Fishing Contest. */
export const CAMELOT_CAST = { comp: 'magic:camelot_teleport', x: 2757, z: 3478 } as const;

// quest_fishingcompo.rs2:22-35 moves a winner from the west gate tile to its east neighbour.
// A walk planner cannot perform this controlled crossing. The return stays east of McGrubor's gate.
export async function returnFishingContestTrophy(q: ContestWalkIO): Promise<void> {
    const gate = { id: 47, x: 2642, z: 3442 };
    await q.dash('contest exit approach', gate.x, gate.z, 0);
    await q.step(
        'contest gate exit',
        () => q.opLoc(q.locAt(gate.x, gate.z) ?? gate, 1),
        () => {
            const p = q.pos();
            return p?.level === 0 && p.worldX === gate.x + 1 && p.worldZ === gate.z;
        },
        8,
        4,
    );
    const dwarf = { x: 2820, z: 3487, tol: 2 };
    if (await q.spareCast?.('camelot teleport dwarf', CAMELOT_CAST.comp, CAMELOT_CAST, dwarf)) return q.walk('trophy to west dwarf', [dwarf]);
    await q.walk('trophy to west dwarf', [
        { x: 2645, z: 3459, tol: 2 },
        { x: 2666, z: 3462, tol: 2 },
        { x: 2679, z: 3472, tol: 2 },
        { x: 2731, z: 3484, tol: 3 },
        dwarf,
    ]);
}

// knowledge/doors.json gives the rat cage gate (loc 37 at 2595,9657) kind unknown, so the door policy keeps it shut
// after the lever opens it for 500 ticks (quest_cog_gates_and_levers.rs2:28-42). The policy plan then ends at the
// cage bars (2588,9661), and walkPath crosses them in a straight line. One client-routed click goes through the gate.
export const CLOCK_TROUGH = { x: 2588, z: 9656 };

export async function walkClockTowerTrough(q: { dash: (label: string, x: number, z: number, tol?: number) => Promise<void> }): Promise<void> {
    await q.dash('to trough', CLOCK_TROUGH.x, CLOCK_TROUGH.z, 1);
}

// Brother Kojo wanders between his room (z >= 3246) and the middle room through door loc 1530 at 2567,3245 (north
// wall, maps/m40_50.jm2). When it is shut and he is across it, the SDK finds no local route: interactNpc returns
// cant_reach and sends nothing, so talk() sees no "can't reach" message and opens no door (Wandwaver at 2570,3248,0,
// Kojo at 2568,3245). Open it from the bot's side before the talk; an open door is left alone.
export const KOJO_DOOR = { x: 2567, z: 3245 };

type KojoDoorIO = {
    pos: () => { worldX: number; worldZ: number; level: number } | undefined;
    near: (x: number, z: number, r: number) => boolean;
    walk: (label: string, points: PathPoint[]) => Promise<void>;
    shutAt: (x: number, z: number) => any;
    openDoor: (label: string, x: number, z: number) => Promise<void>;
    npc: (re: RegExp) => any;
};

export async function openKojoDoor(q: KojoDoorIO): Promise<void> {
    const side = { x: KOJO_DOOR.x, z: (q.pos()?.worldZ ?? 0) > KOJO_DOOR.z ? KOJO_DOOR.z + 1 : KOJO_DOOR.z };
    if (!q.near(side.x, side.z, 0)) await q.walk('kojo door side', [{ ...side, tol: 0 }]);
    const shut = !!q.shutAt(KOJO_DOOR.x, KOJO_DOOR.z);
    await q.openDoor('kojo middle door', KOJO_DOOR.x, KOJO_DOOR.z);
    const k = q.npc(/^brother kojo$/i);
    const p = q.pos();
    console.log(
        `CLOCK_KOJO_DOOR ${JSON.stringify({ shut, open: !q.shutAt(KOJO_DOOR.x, KOJO_DOOR.z), kojo: k && { x: k.x, z: k.z }, at: p && { x: p.worldX, z: p.worldZ, level: p.level } })}`,
    );
}

// Keep the donor route/task distinction (Scotho/idlescape tutorial enter-mine;
// rs2b2t/rs2b0t quest-pitfalls-32): finishing a prerequisite/partial leg is not
// finishing its route. Our PathResult.next supplies the existing resume cursor.
// A retry retains every unfinished corridor point and the original deadline.
export async function walkQuestCorridor(
    io: {
        tick: () => number;
        stop: () => boolean;
        near: (point: PathPoint, tolerance: number) => boolean;
        walk: (points: PathPoint[], options: PathOptions) => Promise<PathResult>;
        onAttempt?: (attempt: number, result: PathResult) => void;
    },
    points: PathPoint[],
    deadline: number,
): Promise<{ ok: boolean; detail?: string }> {
    if (!points.length) return { ok: false, detail: 'empty quest corridor' };
    const goal = points[points.length - 1]!;
    const tolerance = goal.tol ?? 2;
    let cursor = 0;
    for (let attempt = 0; attempt < 3; attempt++) {
        if (io.stop() || io.tick() >= deadline) return { ok: false, detail: 'quest corridor stopped/deadline' };
        if (io.near(goal, tolerance)) return { ok: true };
        const remaining = points.slice(cursor);
        const budget = deadline - io.tick();
        const r = await io.walk(remaining, { maxTicks: budget, stop: () => io.stop() || io.tick() >= deadline });
        io.onAttempt?.(attempt, r);
        if (r.detail?.startsWith('tick stream stalled:')) return { ok: false, detail: r.detail };
        if (io.stop()) return { ok: false, detail: 'quest corridor stopped/deadline' };
        if (!Number.isSafeInteger(r.next) || r.next < 0 || r.next > remaining.length) {
            return { ok: false, detail: 'invalid quest corridor cursor' };
        }
        if (r.ok) {
            return io.tick() <= deadline && io.near(goal, tolerance + 1)
                ? { ok: true }
                : { ok: false, detail: 'quest corridor arrival unobserved' };
        }
        if (io.tick() >= deadline || r.detail === 'stopped') return { ok: false, detail: 'quest corridor stopped/deadline' };
        cursor += r.next;
        if (cursor === points.length) return { ok: false, detail: 'quest corridor arrival unobserved' };
    }
    return { ok: false, detail: QUEST_CORRIDOR_EXHAUSTED };
}
export const QUEST_CORRIDOR_EXHAUSTED = 'quest corridor exhausted bounded retries';

// The Titan regenerates during combat. Extend only for a new HP low, never a repeated hit after healing.
export function grailTitanProgress() {
    let lowest = 142, lastDrop = 0;
    return (tick: number, hp: number | null | undefined): boolean => {
        if (typeof hp === 'number' && hp >= 0 && hp < lowest) {
            lowest = hp;
            lastDrop = tick;
        }
        return tick < 600 && tick - lastDrop < 150;
    };
}

// npc_find tests both axes inclusively. Choose the closest reachable ringing tile outside the wall.
export function grailBellTile(from: { x: number; z: number }, maidens: readonly { x: number; z: number; tileX?: number; tileZ?: number }[],
    reach: (tile: { x: number; z: number; level: number }) => boolean | null) {
    for (let radius = 0; radius <= 6; radius++) {
        for (let dx = -radius; dx <= radius; dx++) for (let dz = -radius; dz <= radius; dz++) {
            if (Math.max(Math.abs(dx), Math.abs(dz)) !== radius) continue;
            const x = from.x + dx, z = from.z + dz;
            if (!maidens.some(m => Math.max(Math.abs((m.tileX ?? m.x) - x), Math.abs((m.tileZ ?? m.z) - z)) <= 4)) continue;
            const tile = { x, z, level: 0 };
            if (radius === 0 || reach(tile)) return tile;
        }
    }
}

// Dad's flyback (troll_champion.rs2, p_delay(1)) rejects movement and attacks for two ticks.
// During combat check the target each tick and let the guard restore its own prayer flicks.
export function trollAttackDelay(dad: boolean, player: {
    animId?: number;
    combat?: { inCombat?: boolean; targetType?: string; targetIndex?: number };
} | undefined, index: number, guardSent: boolean): number {
    if (dad && player?.animId === 1157) return 2;
    const target = player?.combat;
    if (guardSent || (target?.inCombat && target.targetType === 'npc' && target.targetIndex === index)) return 1;
    return 0;
}

// Jeremy's ogre walks to Justin and swings before control returns (jeremy_servil.rs2).
// arena_release_scorp and arena_release_bouncer hold the player for one and two ticks after retaliation.
export function arenaReleaseTicks(label: string, npc: { tileX?: number; tileZ?: number; targetIndex?: number }): number {
    if (npc.tileX !== 2605) return 0;
    if (label === 'ogre' && npc.tileZ === 3165 && npc.targetIndex === -1) return 8;
    if (label === 'scorpion' && npc.tileZ === 3159) return 1;
    if (label === 'bouncer' && npc.tileZ === 3162) return 2;
    return 0;
}

/**
 * The NPC to fight in the arena. General Khazard faces the player after each of his talks, so his target index alone is
 * no attack, and a blow at him starts a second fight that locks out Bouncer. `refused` is the NPC whose click gave "I'm
 * already under attack!": the other attacker holds the fight, General Khazard included.
 */
export function arenaFoe<T extends { index: number; name?: string }>(attacker: (ignore?: number) => T | null, refused?: number): T | null {
    const other = refused === undefined ? null : attacker(refused);
    if (other) return other;
    const foe = attacker();
    return foe && /^general khazard$/i.test(foe.name ?? '') ? attacker(foe.index) : foe;
}

// Zero-damage splats prove contact even when no Hitpoints XP is awarded.
export function arenaContactTick(events: readonly { tick: number; type: string; targetType: string; targetIndex: number }[],
    target: number, previous: number, now: number, sessionTick = now): number {
    for (const e of events) {
        // StateCollector stamps splats in session ticks. Quest time starts at entry, even after other quests.
        const tick = now - (sessionTick - e.tick);
        if (e.type === 'damage_dealt' && e.targetType === 'npc' && e.targetIndex === target &&
            tick > previous && tick <= now) previous = tick;
    }
    return previous;
}

// Arrival at a corridor point: within its tolerance, and on its floor when the point names one. Rune Mysteries walked
// to the Duke's door (3207,3221) from the Troll Stronghold upstairs: the routed walk took the ground floor's tile, and
// the x,z check passed it (route chain 50051113099 seed 8, "duke: no npc" at 3207,3221,0).
export function atCorridorPoint(at: { x: number; z: number; level: number } | null, point: PathPoint, tolerance: number): boolean {
    return !!at && Math.max(Math.abs(at.x - point.x), Math.abs(at.z - point.z)) <= tolerance && (point.level === undefined || at.level === point.level);
}

/** The tile a routed walk to a corridor point goes to: the point's floor, else the ground floor. */
export const corridorRouteTarget = (point: PathPoint): { x: number; z: number; level: number } => ({ x: point.x, z: point.z, level: point.level ?? 0 });

// Past this many tiles, a routed walk to a point upstairs goes to the ground tile below it first.
export const CORRIDOR_GROUND_FIRST_TILES = 64;
// The ground walk stops on the surface this near the point: the tile below the Duke's door is in a room behind the
// castle's east door (3213,3220), and bench run 50066362266 seed 9 lost 86 ticks on that door ("cant_reach" 3 times)
// before it turned to the stairs at 3205,3209. From 24 tiles the search to the point's floor is short.
export const CORRIDOR_GROUND_NEAR_TILES = 24;

/** True when a ground walk toward an upstairs corridor point is near enough to hand over to the walk up the stairs. */
export function nearCorridorGround(at: { x: number; z: number; level: number } | null, ground: { x: number; z: number; level: number }): boolean {
    return !!at && at.level === ground.level && at.z < 6400
        && Math.max(Math.abs(at.x - ground.x), Math.abs(at.z - ground.z)) <= CORRIDOR_GROUND_NEAR_TILES;
}

// The routed walks to a corridor point, in order. A far trip to a point upstairs searches much longer than the same
// trip to the ground floor: the Troll Stronghold (2840,10049,1) to the Duke's door took 5.5 s, 15.2 s and over the 15 s
// budget to 3207,3221,1 (route chain 50059665101 seeds 8, 9 and 7; seed 7 "no route (search over 15000 ms)"), and 2.7 s
// to 3207,3221,0. So a far walk goes to the ground tile, then up the stairs on a short search. If the ground walk fails,
// the walk to the point's floor still runs.
export function corridorRouteTargets(point: PathPoint, at: { x: number; z: number; level: number } | null): { x: number; z: number; level: number }[] {
    const target = corridorRouteTarget(point);
    if (target.level === 0) return [target];
    const far = !at || Math.max(Math.abs(at.x - target.x), Math.abs(at.z - target.z)) > CORRIDOR_GROUND_FIRST_TILES;
    return far ? [{ ...target, level: 0 }, target] : [target];
}

// A walk to one ground tile has no bend to skip, so the router can rescue it at any time in a run. The helpers of
// NotHaggis and FastHaggis both failed "walk to baraek" at 3223,3470: the client refused the straight walk out of the
// Varrock palace, and the routed walk of the next login came through its doors.
export function routesMidRun(points: readonly PathPoint[], at: { x: number; z: number; level: number } | null | undefined): boolean {
    const to = points.length === 1 ? points[0]! : undefined;
    return !!to && !!at && at.level === 0 && (to.level ?? 0) === 0 && at.z < 6400 && to.z < 6400
        && !inWilderness(at.x, at.z) && !inWilderness(to.x, to.z);
}

// A quest job that restarts after a failure starts where the last run stopped: underground, upstairs or away from the
// corridor's first leg. walkPath keeps to one floor and its local plan, so from there the corridor gets no further.
// Then one routed walk (the world router knows the ladders, stairs and doors) takes the account to the corridor's
// first point, and the corridor runs again whole: the corridor itself still never skips a bend.
export async function walkQuestCorridorRecovering(
    io: Parameters<typeof walkQuestCorridor>[0] & { route?: (to: PathPoint) => Promise<boolean> },
    points: PathPoint[],
    deadline: number,
): Promise<{ ok: boolean; detail?: string; routed?: boolean }> {
    const first = await walkQuestCorridor(io, points, deadline);
    if (first.ok || !io.route || first.detail !== QUEST_CORRIDOR_EXHAUSTED || io.stop() || io.tick() >= deadline) return first;
    const reached = await io.route(points[0]!);
    if (!reached || io.stop() || io.tick() >= deadline) return { ok: false, detail: `${QUEST_CORRIDOR_EXHAUSTED}; the routed walk to its start did not arrive`, routed: true };
    const again = await walkQuestCorridor(io, points, deadline);
    return { ...again, routed: true };
}

export const DUSTY_KEY = 1590;
export const JAIL_KEY = 1591;

// Brings an account that Sea Slug left on the fishing platform or the island back to the Witchaven shore.
export async function runSeaslugLeave(cap = 600, account?: string, existingSession?: Session): Promise<void> {
    const PLATFORM = { x: 2782, z: 3273 };
    const ISLAND = { x: 2800, z: 3320 };
    const SHORE = { x: 2722, z: 3305 };
    const openQuest = await resolveOpenQuest();
    const q = await openQuest({
        cap,
        eatAt: 40,
        ...(account ? { name: account } : {}),
        ...(existingSession ? { session: existingSession } : {}),
    });
    try {
        for (let i = 0; i < 3 && !q.near(SHORE.x, SHORE.z, 12); i++) {
            if (q.near(ISLAND.x, ISLAND.z, 20)) {
                await q.talk(
                    'kent',
                    /^kent$/i,
                    [],
                    () => q.sawText(/thanks kent/i) || q.sawText(/please go back and get my boy/i),
                    { x: 2793, z: 3321 },
                    60,
                );
                await q.converse([], () => !q.dialogOpen(), 20);
                await q.talk('holgart island', /^holgart$/i, [], () => q.near(PLATFORM.x, PLATFORM.z, 6), ISLAND, 40);
                await q.converse([], () => !q.dialogOpen(), 10);
            } else if (q.near(PLATFORM.x, PLATFORM.z, 25)) {
                await q.talk(
                    'holgart platform',
                    /^holgart$/i,
                    [/okay, let'?s go back/i],
                    () => q.near(SHORE.x, SHORE.z, 6) || q.near(ISLAND.x, ISLAND.z, 8),
                    PLATFORM,
                    40,
                );
                await q.converse([], () => !q.dialogOpen(), 10);
            } else {
                break;
            }
        }
        if (existingSession) {
            if (!q.near(SHORE.x, SHORE.z, 12)) throw Error('seaslug-leave: did not reach Witchaven shore');
        } else {
            await q.end(q.near(SHORE.x, SHORE.z, 12), 'seaslug-leave');
        }
    } catch (e) {
        if (existingSession) throw e;
        await q.fail(String(e));
    }
}

// Acquires the untradeable Dusty Key from Taverley Dungeon (Jailer -> Jail key -> Velrak -> Dusty key -> surface).
export async function runDustyKey(cap = 3000, account?: string, existingSession?: Session): Promise<void> {
    const TAV_LADDER = { x: 2884, z: 3397 };
    const LADDER_FOOT = { x: 2884, z: 9797 };
    const JAILER = { id: 201, x: 2933, z: 9693 };
    const JAIL_DOOR = { id: 2631, x: 2931, z: 9690 };
    const VELRAK = { x: 2931, z: 9685 };
    const GATE = { x: 2924, z: 9803 };

    const openQuest = await resolveOpenQuest();
    const walkTargetPersist = await resolveWalkTargetPersist();
    const q = await openQuest({
        cap,
        eatAt: 50,
        lumbridgeOk: false,
        ...(account ? { name: account } : {}),
        ...(existingSession ? { session: existingSession } : {}),
    });
    const failOrThrow = async (msg: string): Promise<never> => {
        if (existingSession) throw Error(msg);
        await q.fail(msg);
        throw Error(msg);
    };
    try {
        const z = () => q.pos()?.worldZ ?? 0;
        const inDungeon = () => {
            const p = q.pos();
            return !!p && p.worldX >= 2816 && p.worldX < 2970 && p.worldZ >= 9664 && p.worldZ < 9920;
        };
        const ladderAt = (at: { x: number; z: number }, re: RegExp) => () =>
            q.findLoc(
                (l: any) =>
                    /ladder/i.test(l.name) &&
                    Math.max(Math.abs(l.x - at.x), Math.abs(l.z - at.z)) <= 1 &&
                    (l.optionsWithIndex ?? []).some((o: any) => re.test(o.text)),
            );
        const npc = (id: number): any =>
            (q.st()?.nearbyNpcs ?? [])
                .filter((n: any) => n.id === id)
                .sort((a: any, b: any) => a.distance - b.distance)[0];
        const ground = (id: number): any =>
            (q.st()?.groundItems ?? [])
                .filter((g: any) => g.id === id)
                .sort((a: any, b: any) => a.distance - b.distance)[0];

        if (q.has(DUSTY_KEY)) {
            if (existingSession) return;
            await q.end(true, 'dusty key held');
        }
        if (!inDungeon()) {
            const there = await walkTargetPersist(q.s, { x: TAV_LADDER.x, z: TAV_LADDER.z + 1, level: 0 });
            if (!there.ok) await failOrThrow(`route to the Taverley ladder: ${there.reason ?? ''} ${there.detail ?? ''}`);
            await q.climb('taverley ladder', ladderAt(TAV_LADDER, /climb-down/i), /climb-down/i, inDungeon);
        }
        q.milestone('dungeon');
        q.blockDoor(0, GATE.x, GATE.z);
        await q.walk('to jailer', [{ x: JAILER.x - 3, z: JAILER.z - 1, tol: 3 }]);
        for (let t = 0; t < 200 && !q.has(JAIL_KEY); t++) {
            await q.guard('jailer');
            const g = ground(JAIL_KEY);
            const n = npc(JAILER.id);
            if (g) {
                if (t % 3 === 0) await q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' });
            } else if (n && (t % 5 === 0 || q.pos()?.targetIndex !== n.index)) {
                await q.attackNpc(n);
            }
            await q.waitTicks(1);
        }
        if (!q.has(JAIL_KEY)) await failOrThrow('jail key');
        q.milestone('jail key');
        const inCell = () => z() < JAIL_DOOR.z;
        await q.step('cell door', () => q.useOnLoc(JAIL_KEY, JAIL_DOOR), inCell, 15, 4);
        await q.talk(
            'velrak',
            /^velrak/i,
            [/know anywhere good to explore/i, /yes please/i],
            () => q.has(DUSTY_KEY),
            VELRAK,
            40,
        );
        q.milestone('dusty key');
        await q.step('leave cell', () => q.opLoc(JAIL_DOOR, 1), () => !inCell(), 15, 4);
        await q.walk('to ladder', [{ x: LADDER_FOOT.x, z: LADDER_FOOT.z + 1, tol: 1 }]);
        await q.climb('ladder up', ladderAt(LADDER_FOOT, /climb-up/i), /climb-up/i, () => z() < 9000);
        q.milestone('surface');
        if (existingSession) {
            if (!q.has(DUSTY_KEY)) throw Error('dustyKey=0');
        } else {
            await q.end(q.has(DUSTY_KEY), `dustyKey=${q.has(DUSTY_KEY) ? 1 : 0}`);
        }
    } catch (e) {
        if (existingSession) throw e;
        await q.fail(String(e));
    }
}

export interface SeenNpc { index: number; name?: string; id?: number; x: number; z: number; tileX?: number; tileZ?: number; distance?: number; targetIndex?: number; hp?: number | null }
/**
 * How one player's NPC is told from the same NPC of another player.
 * `spawn`: it is also the own one when it first shows within `r` tiles of this tile after `wake`.
 * `shared`: the server lets this account fight each one that no other player fights, so `find` also gives a free one.
 */
export interface OwnNpcRule { is: (n: SeenNpc) => boolean; spawn?: { x: number; z: number; r?: number }; shared?: boolean }

const named = (re: RegExp) => (n: SeenNpc): boolean => re.test(n.name ?? '');
const typed = (...ids: number[]) => (n: SeenNpc): boolean => n.id !== undefined && ids.includes(n.id);
/** The quest NPCs that the server adds for one player (npc_add with %npc_attacking_uid or %npc_aggressive_player). */
export const OWN_NPCS = {
    /** hauntedmine_boss_ghost.rs2: npc_add at 0_43_69_36_42. No fight spot is on that tile. */
    treus: { is: named(/treus dayth|^ghost$/i), spawn: { x: 2788, z: 4458 } },
    /** quest_vampire.rs2 vampcoffin: npc_add at 0_48_152_6_46. He turns to the player only after a tick or more. */
    countDraynor: { is: named(/^count draynor$/i), spawn: { x: 3078, z: 9774, r: 1 } },
    /** glough.rs2: npc_add at 0_38_154_47_11, then a cutscene of 6 ticks before he attacks. */
    blackDemon: { is: named(/^black demon$/i), spawn: { x: 2479, z: 9867, r: 2 } },
    /** horror_lighthousekeeper.rs2 dagannoth_jr_attack: 3 by 8 tiles from 0_39_72_10_32, then an intro of 5 ticks. */
    dagannothJunior: { is: typed(1344, 1345, 1346, 1347), spawn: { x: 2507, z: 4643, r: 4 } },
    /** horror_dagannoth.rs2 spawn_dagmother: npc_add at 0_39_72_10_34; 1348-1350 are her intro. */
    dagannothMother: { is: typed(1348, 1349, 1350, 1351, 1352, 1353, 1354, 1355, 1356), spawn: { x: 2506, z: 4642, r: 2 } },
    /** viking_thorvald.rs2 spawn_viking_enemy: "That is not your opponent!". */
    koschei: { is: typed(1290, 1291, 1292, 1293) },
    /** viking_sigil.rs2 draugen_locate: "That is someone else's prey...". */
    draugen: { is: typed(1279) },
    /** route_cutscene.rs2 and routequest_myreque.rs2: "It's not after you...". */
    hellhound: { is: named(/^skeleton hellhound$/i), spawn: { x: 3506, z: 9834, r: 2 } },
    /** mm_demon.rs2 spawn_jungle_demon: "That is not your enemy!". */
    jungleDemon: { is: named(/^jungle demon$/i) },
    /** arrg.rs2 trollromance_arrg_combat: each player gets an own Arrg in the same arena. */
    arrg: { is: named(/^arrg$/i) },
    /** feud_leaders.rs2 feud_send_fighter: "It's not after you...". */
    feudFighter: { is: named(/^(?:tough guy|bandit champion)$/i) },
    /** quest_troll.rs2 adds a second Dad while another player fights the first. */
    dad: { is: named(/^dad$/i), shared: true },
    /** quest_zanaris.rs2 dramentree adds no spirit while one stands within 6 tiles. */
    treeSpirit: { is: named(/^tree spirit$/i), shared: true },
    /** quest_regicide.rs2 spawn_tyras_guard, and the guards of the Tyras camp. */
    tyrasGuard: { is: typed(1200, 1203), shared: true },
    /** chompy_bird.rs2: "This is not your Chompy Bird to shoot.". A bird never turns to a player. */
    chompy: { is: named(/^chompy bird$/i), shared: true },
} satisfies Record<string, OwnNpcRule>;

/**
 * Follows the own NPC of a quest where each client also sees the ones of other players. An NPC that faces this account
 * (`me`: 32768 plus its player slot) is the own one. `wake` runs at each action that calls the NPC, and `see` on each
 * tick: with `spawn`, the NPC on that tile that was not in view at `wake` is the own one before it turns. The own NPC
 * keeps its index while it changes its type. A call that adds none, because the own one still lives, keeps it.
 */
export function ownNpc(rule: OwnNpcRule) {
    let others = new Set<number>(), mine: number | undefined, waking = false;
    const refused = new Map<number, number>();
    const spawn = rule.spawn;
    return {
        wake(npcs: readonly SeenNpc[]) {
            others = new Set(npcs.filter(rule.is).map(n => n.index));
            waking = true;
        },
        see(npcs: readonly SeenNpc[], me?: number) {
            const facing = me === undefined ? [] : npcs.filter(n => rule.is(n) && n.targetIndex === me);
            if (facing.length) {
                mine = (facing.find(n => n.index === mine) ?? facing.find(n => n.hp !== 0) ?? facing[0]!).index;
                waking = false;
            } else if (waking && spawn) {
                const own = npcs.find(n => rule.is(n) && !others.has(n.index)
                    && Math.max(Math.abs((n.tileX ?? n.x) - spawn.x), Math.abs((n.tileZ ?? n.z) - spawn.z)) <= (spawn.r ?? 0));
                if (own) { mine = own.index; waking = false; }
            }
        },
        /** The server refused an attack on this NPC: `find` leaves it out until that tick. */
        refuse(index: number, until: number) {
            refused.set(index, until);
            if (mine === index) mine = undefined;
        },
        find<T extends SeenNpc>(npcs: readonly T[], tick = 0): T | undefined {
            const own = mine === undefined ? undefined : npcs.find(n => n.index === mine && rule.is(n));
            if (own || !rule.shared) return own;
            return npcs.filter(n => rule.is(n) && !((n.targetIndex ?? -1) >= 32768) && (refused.get(n.index) ?? -Infinity) <= tick)
                .sort((a, b) => (a.distance ?? 0) - (b.distance ?? 0))[0];
        },
    };
}
