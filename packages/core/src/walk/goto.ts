// High-level goTo orchestration: guild preflight, ship-deck exit, trip planning, spell-fallback replan, and bank stops.
import type { Outcome } from '../act';
import { accountForSdk } from '../door-policy';
import { gameTextWatch } from '../game-messages';
import { noteSpellRefused } from '../guild-facts';
import { canStepLocal } from '../reach';
import { waitTicks } from '../ticks';
import type { TripPlan } from '../trip';
import { topUpFareFloat, unpaidFaresNear } from './fare-float';
import { bankBeyondHold, envReserveCounts, walkReserves, withoutReserveCounts, type WalkOptions, type Walker } from '../walk-leg';
import { blockedDoorsNear, installDoorPolicy, ROUTE_BUDGET_MS, type Account, type Tile, type World } from '../world';
import { eatBeforeWalk, restBeforeWalk, routeDangerText, routeHarm, stageFood } from './harm';
import { leaveIkovArmadyl, needsIkovShinyKeyExit } from './ikov-exit';
import { earnKaramjaFare, needsKaramjaFareEscape } from './karamja-fare';
import { EARLY_WALK_GRACE_MS, nearPlanStart, settle, spliceWorth, unwrap, walkWhilePlanning } from './early-walk';
import { walkRoute } from './legs';
import { leaveMineJail } from './mine-jail';
import { expandPath, type PathTile } from './path';
import { applyKnownDoorBlocks } from './session';
import { hasWatchOnlyGate } from '../watch-only-gate';
import { leaveDeck } from './travel';

// Tracks quest journals already inspected for a client session so repeated fallback walk attempts
// do not reopen the same quest journal and replan identically on every target.
const journalCheckedByClient = new WeakMap<object, Set<string>>();

/** The server's answers to a teleport that the account has not unlocked (teleport.rs2 magic_teleport). */
const SPELL_NOT_LEARNT = /have completed .+ to use this spell|haven't learnt how to cast this spell/i;
export const ROUTE_HARM_REFUSAL_TTL_MS = 30_000;
const ROUTE_HARM_REFUSAL_LIMIT = 64;
const SHORT_BYPASS_TILES = 40;
const SHORT_CLIENT_REACH_TILES = 20;
const SHORT_CLIENT_REACH_MAX_EXPANSIONS = 128;
const SHORT_BYPASS_DETOUR_PAD = 16;
// A timed-out trip search supplies no legs. Only a complete, bounded surface path from the guarded
// walk planner can replace it. Keep the standard routeHarm and walkRoute checks on that leg.
export function surfaceRecovery(from: Tile, to: Tile, path: readonly PathTile[]): TripPlan | null {
    const end = path.at(-1);
    const span = (a: PathTile, b: PathTile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
    const distance = span(from, to);
    if (!end || distance === 0 || distance > 384 || span(end, to) > 1) return null;
    if (from.level !== 0 || to.level !== 0 || from.z >= 3520 || to.z >= 3520 || path.some(p => p.z >= 3520)) return null;
    const bounded = (steps: number, dist: number) => steps <= dist * 2 + SHORT_BYPASS_DETOUR_PAD;
    if (bounded(path.length, distance)) return { cost: path.length, legs: [{ kind: 'walk', to }] };

    // The Falador wall creates a tight U-turn. Longer exits such as Draynor Manor bend nearer
    // one end. Only split a simple path, with a tighter detour ratio for long walks.
    if (path.length > 384 || path.length > (path.length > 200 ? distance * 3 : distance * 5 + SHORT_BYPASS_DETOUR_PAD)) return null;
    const pivots = path.length > 200 ? [0.5, 0.25, 0.75] : [0.5];
    const mid = pivots.map(f => Math.floor(path.length * f)).find(i =>
        bounded(i + 1, span(from, path[i]!)) && bounded(path.length - i - 1, span(path[i]!, to)));
    if (mid === undefined) return null;
    const turn = path[mid]!;
    const seen = new Set([`${from.x},${from.z}`]);
    let prev: PathTile = from;
    for (const tile of path) {
        const key = `${tile.x},${tile.z}`;
        if (span(prev, tile) !== 1 || seen.has(key)) return null;
        seen.add(key);
        prev = tile;
    }
    return { cost: path.length, legs: [{ kind: 'walk', to: { ...turn, level: 0 } }, { kind: 'walk', to }] };
}
const SCENE_SIZE = 104;
const LOCAL_DIRS: readonly [number, number][] = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]];
const localSeen = new Uint32Array(SCENE_SIZE * SCENE_SIZE);
const localBestG = new Uint16Array(SCENE_SIZE * SCENE_SIZE);
let localStamp = 0;

type SceneClient = {
    ensureCollision?(): void;
    collision?: ({ flags: ArrayLike<number> } | null)[];
    minusedlevel?: number;
    mapBuildBaseX?: number;
    mapBuildBaseZ?: number;
};

// Bounded 8-way Chebyshev A* over the loaded 104x104 scene: returns exact walk step count when reachable within
// `maxPathSteps` and `maxExpansions`, or null when blocked, detoured, or outside the scene.
function localShortWalkSteps(
    client: unknown,
    from: Tile,
    to: Tile,
    maxPathSteps: number,
    maxExpansions = SHORT_CLIENT_REACH_MAX_EXPANSIONS,
): number | null {
    const c = client as SceneClient | undefined;
    if (!c || !Array.isArray(c.collision) || typeof c.mapBuildBaseX !== 'number' || typeof c.mapBuildBaseZ !== 'number') return null;
    if (from.level !== to.level) return null;
    if (c.minusedlevel !== undefined && c.minusedlevel !== from.level) return null;
    c.ensureCollision?.();
    const map = c.collision[c.minusedlevel ?? from.level];
    if (!map?.flags || map.flags.length < SCENE_SIZE * SCENE_SIZE) return null;
    const bx = c.mapBuildBaseX, bz = c.mapBuildBaseZ;
    const fx = from.x - bx, fz = from.z - bz, tx = to.x - bx, tz = to.z - bz;
    const inScene = (lx: number, lz: number) => lx >= 0 && lz >= 0 && lx < SCENE_SIZE && lz < SCENE_SIZE;
    if (!inScene(fx, fz) || !inScene(tx, tz)) return null;
    const straight = Math.max(Math.abs(tx - fx), Math.abs(tz - fz));
    if (straight === 0) return 0;
    if (straight > maxPathSteps) return null;

    const flagsAt = (lx: number, lz: number): number | null => (inScene(lx, lz) ? (map.flags[lx * SCENE_SIZE + lz] ?? null) : null);
    if (flagsAt(fx, fz) === null) return null;

    if (localStamp >= 0xffff_ffff) {
        localSeen.fill(0);
        localStamp = 0;
    }
    const stamp = ++localStamp;
    const startIdx = fx * SCENE_SIZE + fz;
    localSeen[startIdx] = stamp;
    localBestG[startIdx] = 0;

    const buckets: number[][] = Array.from({ length: maxPathSteps + 1 }, () => []);
    buckets[straight]!.push((fx << 7) | fz);
    let expansions = 0;

    for (let f = straight; f <= maxPathSteps; f++) {
        const bucket = buckets[f]!;
        while (bucket.length > 0) {
            const packed = bucket.pop()!;
            const g = packed >>> 14;
            const cx = (packed >>> 7) & 127;
            const cz = packed & 127;
            if (g > localBestG[cx * SCENE_SIZE + cz]!) continue;
            if (cx === tx && cz === tz) return g;
            if (++expansions > maxExpansions) return null;
            const ng = g + 1;
            for (let d = 0; d < 8; d++) {
                const [dx, dz] = LOCAL_DIRS[d]!;
                const nx = cx + dx, nz = cz + dz;
                if (!inScene(nx, nz)) continue;
                const nf = ng + Math.max(Math.abs(nx - tx), Math.abs(nz - tz));
                if (nf > maxPathSteps) continue;
                const nidx = nx * SCENE_SIZE + nz;
                if (localSeen[nidx] === stamp && localBestG[nidx]! <= ng) continue;
                if (!canStepLocal(flagsAt, cx, cz, dx, dz)) continue;
                localSeen[nidx] = stamp;
                localBestG[nidx] = ng;
                buckets[nf]!.push((ng << 14) | (nx << 7) | nz);
            }
        }
    }
    return null;
}
const harmRefusalBySession = new WeakMap<object, Map<string, { at: number; detail: string }>>();

export function clearRouteHarmCache(s?: object): void {
    if (s) harmRefusalBySession.delete(s);
}

function harmRefusalKey(
    from: Tile,
    to: Tile,
    acct: Account,
    player: { hp?: number; maxHp?: number; runEnergy?: number } | undefined,
    prayers: Parameters<typeof import('../danger').stateWalkProfile>[2],
    canStageFood: boolean,
    bankItemsCount: number,
    profileFn: typeof import('../danger').stateWalkProfile,
): string {
    const prof = profileFn(acct, player, prayers);
    return `${from.level},${from.x},${from.z}>${to.level},${to.x},${to.z}|c${prof.combat}|h${prof.hp}/${prof.maxHp}|f${prof.foodHeal}|p${prof.protectedMelee ? 1 : 0}${prof.protectedMagic ? 1 : 0}${prof.protectedRanged ? 1 : 0}|a${acct.avoidHarm ? 1 : 0}|s${canStageFood ? 1 : 0}:${bankItemsCount}`;
}

export function unreadJournalQuests(client: object | undefined, quests: readonly string[], stages: Readonly<Record<string, number>> | undefined): string[] {
    const checked = client ? journalCheckedByClient.get(client) : undefined;
    return quests.filter(q => stages?.[q] === undefined && !checked?.has(q));
}

// The account with no law rune: no teleport spell is castable, so a route planned for it keeps to the ground.
export const withoutSpells = (a: Account): Account => ({ ...a, items: a.items.filter(i => i !== 'lawrune'), counts: { ...a.counts, lawrune: 0 } });
export const TELEPORT_JEWELRY_RE = /^(?:amulet_of_glory|ring_of_dueling|necklace_of_minigames|games_necklace)_[1-8]$/;
export const withoutJewelry = (a: Account): Account => {
    const items = a.items.filter(i => !TELEPORT_JEWELRY_RE.test(i));
    const counts: Record<string, number> = { ...a.counts };
    for (const k of Object.keys(counts)) if (TELEPORT_JEWELRY_RE.test(k)) counts[k] = 0;
    return { ...a, items, counts };
};
/** Masks teleport jewelry and/or law runes from a bank snapshot so goTo never plans a masked bank-stop teleport. */
export function applyWalkStockMask(
    rawStock: { coins: number; items?: Record<string, number> } | undefined,
    opts: Pick<WalkOptions, 'noJewelry' | 'noSpells'>,
): { coins: number; items?: Record<string, number> } | undefined {
    if (!rawStock || (!opts.noJewelry && !opts.noSpells)) return rawStock;
    const items = Object.fromEntries(
        Object.entries(rawStock.items ?? {}).filter(([k]) =>
            (!opts.noJewelry || !TELEPORT_JEWELRY_RE.test(k))
            && (!opts.noSpells || k !== 'lawrune'),
        ),
    );
    return { ...rawStock, items };
}
export const withoutTeleports = (a: Account): Account => withoutJewelry(withoutSpells(a));
export { withoutReserveCounts };
/**
 * True when a walk of this session may stop at a bank (trip.ts): it has a name for its bank snapshot and a bank to open.
 * A watch-only session (a site spotter, watch-only-gate.ts) cannot open a bank or withdraw, so it plans with its pack.
 */
export function canBankStop(s: { name?: string; bot?: unknown; client?: unknown }): boolean {
    return Boolean(s.name && typeof (s.bot as { openBank?: unknown } | undefined)?.openBank === 'function') && !hasWatchOnlyGate(s.client);
}
const applyWalkMask = (a: Account, opts: WalkOptions, env: Readonly<Record<string, string | undefined>> = process.env): Account => {
    let out = opts.noJewelry ? withoutJewelry(a) : a;
    if (opts.noSpells) out = withoutSpells(out);
    const reserve = opts.bankedAfterStaging ? walkReserves(opts).pack : envReserveCounts(env, opts.reserveCounts);
    if (reserve) out = withoutReserveCounts(out, reserve);
    return out;
};

// A route that goes round an unpaid fare in its box (fare-float.ts unpaidFaresNear) is worth a second search with the
// fare: when that is much cheaper, the walk logs WALK_DETOUR with both costs, and tools/tick-waste.ts counts the
// lost ticks.
export const DETOUR_MARGIN = 40;
// A route plan this slow is logged as WALK_PLAN_SLOW.
export const SLOW_PLAN_MS = 2000;
export function fareDetour(plan: { cost: number }, paid: { cost: number } | null): boolean {
    return !!paid && paid.cost + DETOUR_MARGIN < plan.cost;
}

function refreshAccount(sdk: Walker['sdk'], acct: Account): Account {
    const fresh = accountForSdk(sdk);
    return acct.avoidHarm ? { ...fresh, avoidHarm: true } : fresh;
}

async function preflightGuildEvidence(
    s: Walker,
    to: Tile,
    acct: Account,
): Promise<{ acct: Account; legendsEntry: 'crossed' | 'refused' | 'unknown' | undefined }> {
    let legendsEntry: 'crossed' | 'refused' | 'unknown' | undefined;
    await installDoorPolicy(s.sdk, s.client);
    if (s.client) {
        const before = s.sdk.getState()?.player;
        const requests: string[] = [];
        const legendsTarget = to.x >= 2725 && to.x <= 2748 && to.z >= 3350 && to.z <= 3385;
        if (before && Math.abs(before.worldX - 2570) <= 8 && Math.abs(before.worldZ - 3441) <= 8 && to.level > before.level && Math.abs(to.x - 2570) <= 8 && Math.abs(to.z - 3441) <= 8) requests.push('dwarf-tower');
        if (before && before.level === 0 && before.worldX >= 3041 && before.worldX <= 3062 && Math.abs(before.worldZ - 3483) <= 5 && to.level === 1 && to.x >= 3040 && to.x <= 3063 && to.z >= 3465 && to.z <= 3488) requests.push('prayer-guild');
        if (before && legendsTarget && Math.abs(before.worldX - 2728) <= 30 && Math.abs(before.worldZ - 3373) <= 30) requests.push('legendsquest');
        if (before && legendsTarget && before.level === 0 && before.worldX >= 2725 && before.worldX <= 2732 && before.worldZ >= 3344 && before.worldZ <= 3349) requests.push('legends-entry');
        if (requests.length) {
            const { refreshGuildEvidence } = await import('../guild-observation');
            const fresh = await refreshGuildEvidence(s as any, requests as any);
            if (requests.includes('legends-entry')) legendsEntry = fresh.admission?.legendsEntry ?? 'unknown';
        }
        acct = refreshAccount(s.sdk, acct);
    }
    return { acct, legendsEntry };
}

// The game server of a walker, for its bank snapshot (trip.ts bankStock).
export function walkerServer(s: Walker): string | undefined {
    const w = s as { lifecycle?: { server?: string }; sdk?: { config?: { browserLaunchUrl?: string } } };
    if (typeof w.lifecycle?.server === 'string' && w.lifecycle.server) return w.lifecycle.server;
    const url = w.sdk?.config?.browserLaunchUrl;
    if (typeof url === 'string') {
        try { return new URL(url).host || undefined; } catch { /* ignore malformed URL */ }
    }
    return undefined;
}

export async function goTo(s: Walker, world: World, to: Tile, acct: Account, opts: WalkOptions = {}): Promise<Outcome> {
    const started = s.tick();
    const preflight = await preflightGuildEvidence(s, to, acct);
    acct = applyWalkMask(preflight.acct, opts);
    const legendsEntry = preflight.legendsEntry;
    // A ferry lands on its ship's deck, level 1, and the walk crosses the gangplank next (travelLeg). A session cut
    // between the two starts its next walk on the deck, and no route leaves a deck (live: an account stood on the
    // Brimhaven deck at 2775,3234,1 until it was moved by hand; practice: "no route" at tick 0 from that tile). So a
    // walk that starts on level 1 beside a gangplank crosses it first.
    if (await leaveDeck(s, () => opts.signal?.aborted === true) === 'stuck') return { ok: false, reason: 'precondition', detail: 'on a ship deck and the gangplank did not take the account off', ticks: s.tick() - started };
    // The desert mining camp guards jail a caught player in a cell that no route leaves (live: Woodpecker and
    // BowBeforeMe at 3287,3032, "no route" to every target). The cell window and the cliff rocks take it out first.
    if (await leaveMineJail(s, to, () => opts.signal?.aborted === true) === 'stuck') return { ok: false, reason: 'precondition', detail: 'in the desert mining camp jail and the window and rocks did not take the account out', ticks: s.tick() - started };
    // The prayer probe may itself climb. Capture start and actor after it returns.
    const p = s.sdk.getState()?.player;
    if (!p) return { ok: false, reason: 'precondition', detail: 'no player state', ticks: 0 };
    let from = { x: p.worldX, z: p.worldZ, level: p.level };
    // A guarded first entry has already asked the server. A refusal cannot
    // become a global portal search, and missing publication is still unknown.
    const observedInside = from.level === 0 && from.x >= 2728 && from.x <= 2729 && from.z >= 3350 && from.z <= 3351;
    if (!observedInside && legendsEntry === 'refused') return { ok: false, reason: 'precondition', detail: 'Legends Guild guard refused first entry', ticks: s.tick() - started };
    if (!observedInside && legendsEntry === 'unknown' && (acct.questStages?.legendsquest ?? 0) < 1) return { ok: false, reason: 'precondition', detail: 'Legends Guild first entry was not observed', ticks: s.tick() - started };
    // A session with a bank snapshot may stop at a bank for fares first (trip.ts).
    const name = (s as { name?: string }).name, banker = s as unknown as Parameters<typeof import('../trip').takeItems>[0];
    if (opts.noJewelry) acct = withoutJewelry(acct);
    const hasBank = canBankStop(s);
    const [{ bankStock, DEFAULT_BANK_STOP_TICKS, planTripOutcome, planTrip, takeItems }, routePlanMod] = await Promise.all([
        import('../trip'),
        world.offThread ? import('../route-plan') : Promise.resolve(null),
    ]);
    let rawStock = hasBank ? bankStock(name!, { server: walkerServer(s) }) : undefined;
    // A walk from beside a bank through an unpaid fare takes the fare float there first (fare-float.ts).
    let fareToppedUp = false;
    if (hasBank && !opts.noFareFloat && await topUpFareFloat(s as Parameters<typeof topUpFareFloat>[0], to, { stop: () => opts.signal?.aborted === true, ...(rawStock ? { stock: rawStock } : {}), ...(walkerServer(s) ? { server: walkerServer(s)! } : {}) })) {
        fareToppedUp = true;
        const coins = accountForSdk(s.sdk).coins ?? 0;
        acct = { ...acct, coins, counts: { ...acct.counts, coins }, items: acct.items.includes('coins') ? acct.items : [...acct.items, 'coins'] };
        rawStock = bankStock(name!, { server: walkerServer(s) });
    }
    if (opts.bankedAfterStaging && rawStock?.items) {
        // The saved snapshot can predate the withdrawal. Exclude the same hold from bank detours.
        const items = { ...rawStock.items };
        for (const [name, held] of Object.entries(walkReserves(opts).bank)) {
            const free = Math.min(items[name] ?? 0, opts.bankedAfterStaging[name]!) - held;
            if (free > 0) items[name] = free;
            else delete items[name];
        }
        rawStock = { ...rawStock, items };
    } else if (rawStock?.items) rawStock = { ...rawStock, items: bankBeyondHold(rawStock.items, preflight.acct.counts ?? {}, opts.reserveCounts) };
    const stock = applyWalkStockMask(rawStock, opts);
    const budgetMs = opts.planBudgetMs ?? ROUTE_BUDGET_MS;
    const canStageFood = Boolean(hasBank && !opts.noFoodStage && rawStock);
    const bankItemsCount = rawStock?.items ? Object.keys(rawStock.items).length : 0;
    let harmKey: string | null = null;
    if (!opts.noHarmCheck) {
        const { stateWalkProfile } = await import('../danger');
        const stNow = s.sdk.getState();
        harmKey = harmRefusalKey(from, to, acct, stNow?.player, stNow?.prayers, canStageFood, bankItemsCount, stateWalkProfile);
        const cachedRefusal = harmRefusalBySession.get(s)?.get(harmKey);
        if (cachedRefusal && Date.now() - cachedRefusal.at < ROUTE_HARM_REFUSAL_TTL_MS) {
            return { ok: false, reason: 'precondition', detail: cachedRefusal.detail, ticks: 0 };
        }
    }
    let planMsTotal = 0;
    // Where the plans' time went (route-plan.ts PlanTiming), summed over the plans of this walk.
    const timing = { queueMs: 0, worldMs: 0, searchMs: 0, cached: 0, seen: false };
    let why = '';
    const ironStage = process.env.IRONMAN_LIVE_STAGE === '1';
    const tryShortSinglePlaneBypass = async (recover = false): Promise<TripPlan | null> => {
        if (!opts.noHarmCheck && acct.avoidHarm) return null;
        const straightDist = Math.max(Math.abs(from.x - to.x), Math.abs(from.z - to.z));
        if (from.level !== to.level || straightDist <= 0 || opts.signal?.aborted) return null;
        if (recover && (straightDist > 384 || from.level !== 0 || from.z >= 3520 || to.z >= 3520)) return null;
        if (!recover && straightDist >= (ironStage ? 61 : SHORT_BYPASS_TILES)) return null;
        const tempDoors = (s.sdk as { temporaryDoorBlocks?: { active?: () => { level?: number; x?: number; z?: number }[] } }).temporaryDoorBlocks?.active?.() ?? [];
        const hasNearTempDoor = tempDoors.some(d =>
            d.level === from.level
            && typeof d.x === 'number' && typeof d.z === 'number'
            && d.x >= Math.min(from.x, to.x) - 32 && d.x <= Math.max(from.x, to.x) + 32
            && d.z >= Math.min(from.z, to.z) - 32 && d.z <= Math.max(from.z, to.z) + 32,
        );
        if (straightDist <= SHORT_CLIENT_REACH_TILES && !hasNearTempDoor && blockedDoorsNear(from, to, acct).length === 0) {
            const maxPathSteps = Math.min(straightDist + SHORT_BYPASS_DETOUR_PAD, straightDist * 2 + 8);
            const steps = localShortWalkSteps(s.client, from, to, maxPathSteps, SHORT_CLIENT_REACH_MAX_EXPANSIONS);
            if (steps !== null) {
                return { cost: steps, legs: [{ kind: 'walk', to }] };
            }
        }
        if (routePlanMod && typeof routePlanMod.queryRouteOffThread === 'function') {
            try {
                const { stateWalkProfile, walkDangerAccount } = await import('../danger');
                const stNow = s.sdk.getState();
                const corners = await routePlanMod.queryRouteOffThread<PathTile[]>({
                    kind: 'walk-plan',
                    level: from.level,
                    from: { x: from.x, z: from.z },
                    to: { x: to.x, z: to.z },
                    blocks: applyKnownDoorBlocks(s.sdk, from.level, from, to),
                    tempDoors,
                    acct: walkDangerAccount(acct),
                    profile: stateWalkProfile(acct, stNow?.player, stNow?.prayers),
                }, { timeoutMs: Math.min(ironStage ? (recover ? 1900 : 500) : 5_000, budgetMs) });
                if (Array.isArray(corners) && corners.length > 0) {
                    const expanded = expandPath(from, corners);
                    if (recover || straightDist >= SHORT_BYPASS_TILES) {
                        return recover || expanded.length <= 60 ? surfaceRecovery(from, to, expanded) : null;
                    }
                    const lastTile = expanded[expanded.length - 1];
                    const endDist = lastTile ? Math.max(Math.abs(lastTile.x - to.x), Math.abs(lastTile.z - to.z)) : Infinity;
                    if (expanded.length > 0 && expanded.length <= straightDist + SHORT_BYPASS_DETOUR_PAD && endDist <= 2) {
                        return { cost: expanded.length, legs: [{ kind: 'walk', to }] };
                    }
                }
            } catch { /* fall back to full route planner */ }
        }
        return null;
    };
    const plan = async (a: Account, overrideBudgetMs?: number, liveWaitMs?: number): Promise<TripPlan | null> => {
        const effectiveBudgetMs = overrideBudgetMs ?? budgetMs;
        const startedAt = performance.now();
        const deadline = startedAt + effectiveBudgetMs;
        why = '';
        try {
            if (routePlanMod) {
                if (typeof routePlanMod.planTripOffThreadOutcome === 'function') {
                    const out = await routePlanMod.planTripOffThreadOutcome(from, to, a, stock, effectiveBudgetMs, 0, liveWaitMs === undefined ? {} : { liveWaitMs });
                    if (out.timing) {
                        timing.seen = true;
                        timing.queueMs += out.timing.queueMs ?? 0;
                        timing.worldMs += out.timing.worldMs ?? 0;
                        timing.searchMs += out.timing.searchMs ?? 0;
                        if (out.timing.cached) timing.cached++;
                    }
                    if (out.status === 'ok') return out.plan;
                    why = out.status;
                    return null;
                }
                return await routePlanMod.planTripOffThread(from, to, a, stock, effectiveBudgetMs);
            }
            if (stock) {
                const out: { plan: TripPlan | null; reason?: string } = planTripOutcome
                    ? planTripOutcome(world, from, to, a, stock, undefined, undefined, { deadline })
                    : { plan: planTrip(world, from, to, a, stock, undefined, undefined, { deadline }) };
                if (out.plan) return out.plan;
                if (out.reason) why = out.reason;
                return null;
            }
            const d = world.route(from, to, a, { deadline });
            if (!d.ok) why = d.reason;
            return d.ok ? { cost: d.cost, legs: d.legs } as TripPlan : null;
        } finally {
            planMsTotal += performance.now() - startedAt;
        }
    };
    const sameTile = (a: Tile, b: Tile) => a.x === b.x && a.z === b.z && a.level === b.level;
    // A plan made before a walk that stopped part way (early-walk.ts) is walked from a near tile.
    const pre = !fareToppedUp && !opts.noJewelry && opts.precomputedPlan && sameTile(opts.precomputedPlan.to, to)
        && (sameTile(opts.precomputedPlan.from, from) || (opts.precomputedPlan.near === true && nearPlanStart(from, opts.precomputedPlan.from)))
        ? opts.precomputedPlan.plan
        : null;
    let r = pre ?? (await tryShortSinglePlaneBypass());
    // Give the guarded query an idle worker before the trip search takes one. Both share the live wait window.
    const surface = !r && ironStage && routePlanMod ? tryShortSinglePlaneBypass(true) : null;
    // A plan that does not come in the grace: the account walks the ground path while the search goes on
    // (early-walk.ts), and a much cheaper plan stops that walk and is walked from where the account stands.
    let walkedEarly = false;
    if (!r && surface) {
        let ground: TripPlan | null = null;
        const planned = settle(plan(acct));
        const early = await walkWhilePlanning({
            planned,
            graceMs: EARLY_WALK_GRACE_MS,
            wants: p => {
                const q = s.sdk.getState()?.player;
                return spliceWorth(p, ground?.cost ?? 0, from, q ? { x: q.worldX, z: q.worldZ, level: q.level } : undefined);
            },
            walk: async signal => {
                ground = await surface;
                if (!ground || opts.signal?.aborted) return null;
                if (!opts.noHarmCheck && (await routeHarm(s, from, to, acct, ground, async () => null)).action !== 'clear') return null;
                walkedEarly = true;
                console.log(`WALK_EARLY ${JSON.stringify({ from, to, steps: ground.cost })}`);
                return walkRoute(s, ground.legs, { ...opts, signal: opts.signal ? AbortSignal.any([opts.signal, signal]) : signal });
            },
        });
        if (early.kind === 'plan') r = unwrap(early.plan);
        else {
            const q = s.sdk.getState()?.player;
            const here = q ? { x: q.worldX, z: q.worldZ, level: q.level } : from;
            console.log(`WALK_EARLY_END ${JSON.stringify({ from, to, at: here, end: early.kind === 'splice' ? 'splice' : early.walked.ok ? 'arrived' : 'stopped', ticks: s.tick() - started })}`);
            if (early.kind === 'walked' && early.walked.ok) return { ok: true, ticks: s.tick() - started };
            if (early.kind === 'walked' && (('reason' in early.walked && early.walked.reason === 'aborted') || opts.signal?.aborted)) return { ...early.walked, ticks: s.tick() - started };
            // The plan was made from the first tile: its first leg walks there from here, or casts from here.
            from = here;
            r = early.kind === 'splice' ? early.plan : unwrap(await planned);
        }
    } else r ??= await plan(acct);
    if (!r && surface && !walkedEarly && why === 'timeout' && !opts.signal?.aborted) {
        r = await surface;
        if (r) console.log(`WALK_SURFACE_RECOVERY ${JSON.stringify({ from, to, steps: r.cost })}`);
    }
    // No ground path to fall back on: another floor, underground (z >= 3520), past 384 tiles, or a ground query that gave
    // nothing. The live plan wait (2 s for a short trip) then failed the step while the service still searched:
    // IronKilt Regicide "Lathas landing failed: route-service timeout (2002 ms)" (2574,3331,0 -> 2574,3293,1) and "walk
    // to the guild runite: route-service timeout (2002 ms)", each a relog and a rerun. The walk waits for the search
    // instead, at most the search budget: the same request joins the search in flight (route-service planJoins).
    if (!r && why === 'timeout' && ironStage && !walkedEarly && !opts.signal?.aborted && routePlanMod) {
        const waitedMs = Math.round(planMsTotal);
        r = await plan(acct, undefined, budgetMs);
        console.log(`WALK_PLAN_WAIT_NO_GROUND ${JSON.stringify({ from, to, waitedMs, ms: Math.round(planMsTotal) - waitedMs, budgetMs, ok: !!r, ...(r ? {} : { why }) })}`);
    }
    const infraFailure = why === 'unavailable' || why === 'timeout';
    // Quest varps never reach the client, so a gate that opens from a quest stage stays shut while the stage is unknown.
    // With no route, only unread journals that name such a stage (guild-facts.ts JOURNAL_STAGES) are read once per session,
    // and the trip is replanned only when a stage value changed.
    if (!r && !infraFailure && s.client) {
        const { refreshGuildEvidence, startedJournalQuests } = await import('../guild-observation');
        const unread = unreadJournalQuests(s.client, startedJournalQuests(s.client), acct.questStages);
        if (unread.length) {
            let checked = journalCheckedByClient.get(s.client);
            if (!checked) {
                checked = new Set<string>();
                journalCheckedByClient.set(s.client, checked);
            }
            for (const q of unread) checked.add(q);
            const prevStages = JSON.stringify(acct.questStages ?? {});
            await refreshGuildEvidence(s as any, unread);
            acct = applyWalkMask(refreshAccount(s.sdk, acct), opts);
            const seen = acct.questStages ?? {};
            if (JSON.stringify(seen) !== prevStages) r = await plan(acct);
            console.log(`WALK_JOURNAL_REPLAN ${JSON.stringify({ quests: unread, stages: Object.fromEntries(unread.map(q => [q, seen[q] ?? null])), ok: !!r })}`);
        }
    }
    // Pocket escapes that unlock a missing route item/fare when no route exists:
    // 1. Temple of Ikov Armadyl room / McGrubor shack without Shiny key (85): fetch key at 2628,9859.
    // 2. Karamja island with < 30 coins: earn 30 coins via Luthas's banana crate job at Musa Point.
    if (!r && why !== 'unavailable' && why !== 'timeout' && !opts.signal?.aborted && needsIkovShinyKeyExit(from, to, acct)) {
        const escaped = await leaveIkovArmadyl(s, to, acct, () => opts.signal?.aborted === true);
        if (escaped === 'picked') {
            const after = s.sdk.getState()?.player;
            if (after) from = { x: after.worldX, z: after.worldZ, level: after.level };
            acct = applyWalkMask(refreshAccount(s.sdk, acct), opts);
            r = await plan(acct);
        }
    }
    if (!r && why !== 'unavailable' && why !== 'timeout' && !opts.signal?.aborted && needsKaramjaFareEscape(from, to, acct.coins ?? 0)) {
        const earned = await earnKaramjaFare(
            s,
            to,
            () => opts.signal?.aborted === true,
            async goal => (await goTo(s, world, goal, acct, { legTimeoutTicks: 120, ...(opts.signal ? { signal: opts.signal } : {}) })).ok,
        );
        if (earned === 'earned') {
            const after = s.sdk.getState()?.player;
            if (after) from = { x: after.worldX, z: after.worldZ, level: after.level };
            acct = applyWalkMask(refreshAccount(s.sdk, acct), opts);
            r = await plan(acct);
        }
    }
    // A login that has not seen the bank takes the hold of a later row off the pack. The last law rune then stays in the pack
    // of an account that has no other way off Karamja. The hold ends for a walk that has no route.
    if (!r && why !== 'unavailable' && why !== 'timeout' && !opts.signal?.aborted && !stock && !opts.bankedAfterStaging && process.env.WALK_RESERVE_COUNTS) {
        const whole = applyWalkMask(refreshAccount(s.sdk, acct), opts, {});
        r = await plan(whole);
        console.log(`WALK_RESERVE_LIFT ${JSON.stringify({ from, to, reserve: process.env.WALK_RESERVE_COUNTS, ok: !!r })}`);
        if (r) acct = whole;
    }
    // A slow plan that found a route: the live logs show how often a walk waits on a cold search (tools/route-prewarm.ts
    // reads these lines and WALK_NO_ROUTE).
    const planMs = Math.round(planMsTotal);
    const timingFields = timing.seen ? { queueMs: timing.queueMs, worldMs: timing.worldMs, searchMs: timing.searchMs, ...(timing.cached ? { cached: timing.cached } : {}) } : {};
    if (r && planMs >= SLOW_PLAN_MS) console.log(`WALK_PLAN_SLOW ${JSON.stringify({ from, to, ms: planMs, budgetMs, cost: r.cost, bank: !!r.bank, ...timingFields })}`);
    if (!r) {
        if (why === 'unavailable' || why === 'timeout') {
            if (why === 'timeout' && ironStage && !opts.signal?.aborted) routePlanMod?.rememberColdTrip?.(from, to, acct, stock);
            console.log(`WALK_ROUTE_INFRA ${JSON.stringify({ reason: why, from, to, ms: planMs, budgetMs })}`);
            return {
                ok: false,
                reason: why === 'timeout' ? 'timeout' : 'precondition',
                detail: why === 'timeout' ? `route-service timeout (${planMs} ms)` : 'route-service unavailable in hosted pool',
                ticks: s.tick() - started,
            };
        }
        // What the failed search started from: a live "no route" names only its target otherwise.
        console.log(`WALK_NO_ROUTE ${JSON.stringify({ from, to, ms: planMs, budgetMs, bank: !!stock, coins: acct.coins ?? 0, ...(why === 'budget' ? { why } : {}) })}`);
        return { ok: false, reason: 'precondition', detail: `no route${why === 'budget' ? ` (search over ${budgetMs} ms)` : ''} to ${to.x},${to.z},${to.level}`, ticks: 0 };
    }
    // Harm along the route (danger/exposure.ts): a route whose hunters would take the Hitpoints under the retreat line
    // goes by a safe route inside its bound, or walks and eats the pack food, or takes food from a bank first, or is
    // refused before it starts.
    if (!opts.noHarmCheck) {
        const detourBudgetMs = Math.max(10_000, Math.min(budgetMs, Math.max(15_000, budgetMs - Math.round(planMsTotal))));
        const harm = await routeHarm(s, from, to, acct, r, a => plan(a, detourBudgetMs));
        if (harm.action === 'detour') {
            r = harm.plan;
            if (harmKey) harmRefusalBySession.get(s)?.delete(harmKey);
        } else if (harm.action === 'eat' && harm.eatAbove > 0 && !await eatBeforeWalk(s, harm.eatAbove, () => opts.signal?.aborted === true)) {
            return { ok: false, reason: 'precondition', detail: `${routeDangerText(from, to)}: the Hitpoints stay at or under ${harm.eatAbove} after eating`, ticks: s.tick() - started };
        } else if (harm.action === 'refuse') {
            let rested = false;
            if (harm.needHeal > 0 && hasBank && !opts.noFoodStage && rawStock) {
                const staged = await stageFood(s, world, to, acct, rawStock, harm.needHeal, opts, goTo);
                if (staged) return { ...staged, ticks: s.tick() - started };
                rested = await restBeforeWalk(s, harm.needHeal, () => opts.signal?.aborted === true);
            }
            if (!rested) {
                const detail = `${routeDangerText(from, to)}: ${harm.zone} needs ${harm.needHeal} heal of food (expected damage ${harm.damage})`;
                if (harmKey) {
                    let cache = harmRefusalBySession.get(s);
                    if (!cache) harmRefusalBySession.set(s, cache = new Map());
                    if (cache.size >= ROUTE_HARM_REFUSAL_LIMIT) {
                        const oldest = cache.keys().next().value;
                        if (oldest !== undefined) cache.delete(oldest);
                    }
                    cache.set(harmKey, { at: Date.now(), detail });
                }
                return { ok: false, reason: 'precondition', detail, ticks: s.tick() - started };
            }
        } else if (harmKey) {
            harmRefusalBySession.get(s)?.delete(harmKey);
        }
    }
    // A route that walks round a fare the pack cannot pay (the Al Kharid toll gate with no coins: 307 path tiles
    // against 111) is logged with the cost of the paid route. The second search runs only for a route much longer
    // than its straight line with an unpaid fare in its box.
    const held = acct.coins ?? 0, straight = Math.max(Math.abs(from.x - to.x), Math.abs(from.z - to.z));
    if (from.level === to.level && r.cost > 1.5 * straight + DETOUR_MARGIN) {
        const { loadTravel } = await import('../travel');
        const unpaid = unpaidFaresNear(from, to, held, loadTravel());
        if (unpaid.length) {
            const fare = Math.max(...unpaid.map(t => t.coins)), rich: Account = { ...acct, coins: held + fare, counts: { ...acct.counts, coins: held + fare } };
            const logDetour = (paid: TripPlan | null) => {
                if (fareDetour(r!, paid)) {
                    const fares = paid!.legs.flatMap(l => l.kind === 'travel' && l.travel.coins > held ? [{ edge: l.travel.id, coins: l.travel.coins }] : []);
                    console.log(`WALK_DETOUR ${JSON.stringify({ from, to, cost: r!.cost, paidCost: paid!.cost, extra: r!.cost - paid!.cost, coins: held, bankCoins: stock?.coins ?? null, fares })}`);
                }
            };
            if (routePlanMod) {
                // Diagnostic only: never stall the bot before walkRoute starts while comparing against a paid route.
                void routePlanMod.planTripOffThread(from, to, rich, undefined, budgetMs).then(logDetour, () => {});
            } else {
                const d = world.route(from, to, rich, { deadline: performance.now() + budgetMs });
                logDetour(d.ok ? { cost: d.cost, legs: d.legs } as TripPlan : null);
            }
        }
    }
    // A spell leg that failed (the runes gone, a cast the server did not take) is not tried again: the legs are planned
    // once more from where the account stands for the pack it holds now, so the walk goes by foot, boat or a teleport
    // that the pack pays. A spell that the pack still pays did not land, so this replan casts no spell. The spell stays out
    // of later walks only when the server says that the account has not learnt it: a cast can also miss without an answer.
    // This covers the legs after a bank stop as well (live: HaggisIron at Edgeville bank with 2 air runes and no law
    // rune, "Camelot teleport: cannot cast now (needs 5 airrune, 1 lawrune)", failed its woodcutting bank route).
    const unlearnt = gameTextWatch(() => s.sdk.getState()?.gameMessages, SPELL_NOT_LEARNT);
    const replanCast = async (done: Outcome, legs: TripPlan['legs'], goal: Tile, part: 'route' | 'after-bank'): Promise<Outcome> => {
        const spells = legs.flatMap(l => l.kind === 'travel' && l.travel.kind === 'spell' ? [l.travel] : []);
        if (done.ok || done.reason === 'aborted' || opts.signal?.aborted || !spells.length) return done;
        const { travelAllowed } = await import('../travel');
        const q = s.sdk.getState()?.player, at = q ? { x: q.worldX, z: q.worldZ, level: q.level } : from;
        const now = applyWalkMask(refreshAccount(s.sdk, acct), opts);
        const refused = spells.filter(t => travelAllowed(t, now));
        if (unlearnt()) for (const t of refused) noteSpellRefused(s.client, t.needs);
        const grounded = refused.length ? withoutSpells(now) : now;
        const d = await packRoute(at, goal, grounded);
        console.log(`WALK_REPLAN_NO_SPELLS ${JSON.stringify({ from: at, to: goal, part, failed: done.detail, ok: !!d })}`);
        return d ? walkRoute(s, d.legs, opts) : done;
    };
    // A route for the pack alone: no bank stop.
    async function packRoute(at: Tile, goal: Tile, pack: Account): Promise<TripPlan | null> {
        return routePlanMod ? await routePlanMod.planTripOffThread(at, goal, pack, undefined, budgetMs)
            : (() => { const x = world.route(at, goal, pack, { deadline: performance.now() + budgetMs }); return x.ok ? { cost: x.cost, legs: x.legs } as TripPlan : null; })();
    }
    // Actor prerequisites are synchronous query masks, not long-lived refusal
    // walls: gear/stat changes and allowed exits must be re-evaluated.
    let first = await walkRoute(s, r.legs, opts);
    // A pocket exit that landed on another of its landings (the essence mine sends the player back to its wizard):
    // the walk is planned again from there, once. The same for a leg with no path from the tile of the player: a fence
    // stood between the player and the Sherpa's stile (hosted run 52597551653, extra:slayer-row-favour seed 9).
    const noPath = !first.ok && first.reason === 'rejected' && /\bNo path to \(/.test(first.detail);
    if (!first.ok && (first.offPlan || noPath) && (opts.offPlanReplans ?? 0) < 1) {
        const q = s.sdk.getState()?.player;
        console.log(`WALK_REPLAN_OFF_PLAN ${JSON.stringify({ from, to, at: q ? { x: q.worldX, z: q.worldZ, level: q.level } : null, failed: first.detail })}`);
        const again = await goTo(s, world, to, acct, { ...opts, offPlanReplans: (opts.offPlanReplans ?? 0) + 1, precomputedPlan: undefined });
        return { ...again, ticks: s.tick() - started };
    }
    // A trip with a bank stop ends its first legs at the bank, so a replan heads there and the stop still follows.
    first = await replanCast(first, r.legs, r.bank?.at ?? to, 'route');
    if (!first.ok || !r.bank) return first;
    const took = await takeItems(banker, r.bank.coins, r.bank.items, n => waitTicks(s, n),
        { stop: () => opts.signal?.aborted === true, deadline: performance.now() + 30_000, timeoutTicks: DEFAULT_BANK_STOP_TICKS });
    if (!took.ok) {
        const failed: Outcome = { ok: false, reason: 'precondition', detail: `bank stop at ${r.bank.at.x},${r.bank.at.z}: ${took.detail}`, ticks: s.tick() - started };
        if (opts.signal?.aborted) return failed;
        // A bank stop that took nothing or not all (a stale bank snapshot, a bank the session cannot use) does not end
        // the walk: it goes on from the bank by a route for the pack it holds now, as the replan after a failed cast does.
        // Live: the IronHaggis site spotter, "walk to shilo-gems: bank stop at 2947,3368: withdraw outcome unknown 556:0/5".
        const q = s.sdk.getState()?.player, at = q ? { x: q.worldX, z: q.worldZ, level: q.level } : r.bank.at;
        const d = await packRoute(at, to, applyWalkMask(refreshAccount(s.sdk, acct), opts));
        console.log(`WALK_REPLAN_BANK_STOP ${JSON.stringify({ from: at, to, failed: took.detail, ok: !!d })}`);
        if (!d) return failed;
        const rest = await replanCast(await walkRoute(s, d.legs, opts), d.legs, to, 'after-bank');
        return { ...rest, ticks: s.tick() - started };
    }
    const rest = await replanCast(await walkRoute(s, r.bank.then, opts), r.bank.then, to, 'after-bank');
    return { ...rest, ticks: s.tick() - started };
}
