// Session-bound PathDeps adapter and door-policy masking for in-process bot walks.
import { blockedDoorsNear, installDoorPolicy, npcBlockTiles, type Account, type Door, type DoorBlock } from '../world';
import { inWilderness as isInWilderness, walkDangerAccount } from '../danger';
import { accountForSdk, withDoorPolicy } from '../door-policy';
import { offThreadRouteWanted, queryRouteOffThread } from '../route-query';
import type { WalkDangerResult } from '../route-worker';
import { fareCrossingAt, fareCrossings, type FareCrossing } from '../travel';
import { topUpFareFloat } from './fare-float';
import { walkEat } from './harm';
import type { PathDeps, PathTile } from './path';
import { countById } from '../inventory-count';

// The door blocks of a plan. A paid crossing (travel.ts fareCrossings) stays open when the account holds its fare:
// walkPath pays it (PathDeps.fare). Kept shut, it sends every ground walk between Lumbridge and Al Kharid round the
// fence by Varrock, 307 path tiles against 111 through the toll gate.
export function applyKnownDoorBlocks(sdk: any, level: number, from: PathTile, to: PathTile, doors?: readonly Door[], fares: readonly FareCrossing[] = fareCrossings()): DoorBlock[] {
    const account = accountForSdk(sdk);
    const coins = account.coins ?? 0;
    return blockedDoorsNear({ ...from, level }, { ...to, level }, account, doors)
        .filter(b => { const f = fareCrossingAt(b.level, b, fares); return !f || f.coins > coins; });
}

// The coins in the pack, or null when the state has no inventory.
const packCoins = (sdk: any): number | null => {
    const inv = sdk.getState()?.inventory;
    return Array.isArray(inv) ? countById(inv, 995, { missing: 0 }) : null;
};

const walkWeaves = new WeakMap<object, NonNullable<PathDeps['weave']>>();

/** Gives every walk of this session a cast to weave (PathDeps.weave). `undefined` takes it away. */
export function setWalkWeave(s: { sdk: object }, weave: PathDeps['weave'] | undefined): void {
    if (weave) walkWeaves.set(s.sdk, weave);
    else walkWeaves.delete(s.sdk);
}

// PathDeps for an in-process session (packages/core/src/inprocess.ts). Inputs go straight to the client, not
// through the SDK action queue, so a click leaves on the tick it is decided.
export async function sessionWalker(s: {
    sdk: any;
    client?: unknown;
    onTick(cb: () => void): () => void;
    tickIdleMs?: number;
    direct(a: { type: string; [k: string]: unknown }): Promise<unknown>;
    ended?: Promise<unknown>;
    bot?: { eatFood?(target?: unknown): Promise<unknown> };
}, walkOpts: { noFareFloat?: boolean } = {}): Promise<PathDeps> {
    const [{ dangerSummary, guardProtectsMelee, guardWalk, harmlessHunter, huntersNear, liveHunters, npcReach, planAroundHarm, protectedFromMelee, stateWalkProfile, walkExposure, walkVerdict, withDanger }, { clientReach }] = await Promise.all([
        import('../danger'),
        import('../reach'),
    ]);
    let localPf: any = null, localGrid: any = null, harmReach: ReturnType<typeof npcReach> | null = null;
    if (!offThreadRouteWanted()) {
        [localPf, localGrid] = await Promise.all([
            import('../../../../vendor/rs-sdk/sdk/pathfinding') as Promise<any>,
            import('../../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder'),
        ]);
    }
    const ensureLocalPf = () => {
        if (!localPf) localPf = require('../../../../vendor/rs-sdk/sdk/pathfinding');
        if (!localGrid) localGrid = require('../../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder');
        harmReach ??= npcReach(localGrid as any, localPf.getDoorAt);
        return { pf: localPf, grid: localGrid, reach: harmReach };
    };
    const noExposure = { tiles: 0, damage: 0, maxHit: 0, burst: 0, zones: [] };
    await installDoorPolicy(s.sdk, s.client);
    const pos = () => { const p = s.sdk.getState()?.player; return p ? { x: p.worldX, z: p.worldZ, level: p.level } : null; };
    const reach = clientReach(s.client, pos);
    // Harm ground (danger/exposure.ts) is priced with the Hitpoints, food, prayer and run energy of each plan's moment.
    const profile = () => { const st = s.sdk.getState(); return stateWalkProfile(accountForSdk(s.sdk), st?.player, st?.prayers); };
    const planLocal: PathDeps['plan'] = (level, from, to, avoid) => {
        const { pf, grid, reach: hr } = ensureLocalPf();
        pf.initPathfinding();
        const blocks = applyKnownDoorBlocks(s.sdk, level, from, to).map(b => b.whenAxis === undefined ? { ...b, ...pf.getDoorAt(b.level, b.x, b.z) } : b);
        const find = () => withDoorPolicy(grid, blocks, () => pf.findLongPath(level, from.x, from.z, to.x, to.z, 500, s.sdk.temporaryDoorBlocks?.active?.() ?? []));
        // Deadly hunters' ground stays closed too (danger.ts), and the live hunters' squares walkPath passes. Harm
        // ground is the outer scope: the plan goes round it inside its bound (planAroundHarm).
        const guarded = () => guardWalk(grid, accountForSdk(s.sdk), { ...from, level }, { ...to, level }, 32, () => avoid?.length ? withDanger(grid, avoid.map(t => ({ ...t, level })), [{ ...from, level }, { ...to, level }], find, 'live') : find());
        return planAroundHarm(grid, profile(), level, from, to, 32, guarded, { reach: hr });
    };
    const dangerLocal: NonNullable<PathDeps['danger']> = (level, tiles) => {
        const { reach: hr } = ensureLocalPf();
        const p = profile(), exposure = walkExposure(p, level, tiles, { reach: hr }), verdict = walkVerdict(p, exposure);
        return { verdict: verdict.verdict, start: walkExposure(p, level, tiles.slice(0, 1), { reach: hr }).tiles > 0, summary: dangerSummary(exposure, verdict) };
    };
    return {
        tick: () => s.sdk.getState()?.tick,
        pos,
        ...(reach ? { reach } : {}),
        onTick: cb => s.onTick(cb),
        // Read at each step: a quest makes its one walker before the kit of the casts is in the pack.
        get weave() { return walkWeaves.get(s.sdk); },
        ...(s.tickIdleMs !== undefined ? { tickIdleMs: s.tickIdleMs } : {}),
        ended: s.ended,
        walk: (x, z) => s.direct({ type: 'walkTo', x, z, running: true, reason: 'SDK' }),
        interactLoc: (l, op) => s.direct({ type: 'interactLoc', x: l.x, z: l.z, locId: l.id, optionIndex: op, reason: 'SDK' }),
        runOn: () => s.direct({ type: 'clickComponent', componentId: 153, reason: 'SDK' }),
        runState: () => {
            const p = s.sdk.getState()?.player;
            const varps = (s.client as { var?: ArrayLike<number> } | undefined)?.var;
            if (!p || !Number.isFinite(p.runEnergy) || !varps) return null;
            return { enabled: varps[173] === 1, energy: p.runEnergy };
        },
        locs: () => s.sdk.getState()?.nearbyLocs ?? [],
        buildArea: () => s.client as { mapBuildBaseX?: number; mapBuildBaseZ?: number } | undefined,
        messages: () => s.sdk.getState()?.gameMessages ?? [],
        mapFlagUnsets: () => s.sdk.getState()?.opFeedback?.mapFlagUnsetCount ?? null,
        playerDelayed: () => s.sdk.getState()?.player?.delayed === true,
        fare: (level, loc) => fareCrossingAt(level, loc) ?? null,
        coins: () => packCoins(s.sdk),
        dialog: () => s.sdk.getDialog?.() ?? null,
        answer: index => s.direct({ type: 'clickDialogOption', optionIndex: index, reason: 'SDK' }),
        // A session with a bank (a name and bot.openBank) takes the fare float before a walk through an unpaid fare.
        ...(walkOpts.noFareFloat ? {} : { prepare: (goal: { x: number; z: number; level: number }) => topUpFareFloat(s as unknown as Parameters<typeof topUpFareFloat>[0], goal) }),
        blockDoor: (level, loc) => s.sdk.blockDoorTemporarily?.(level, loc.x, loc.z) === true,
        doorBlocked: (level, loc) => s.sdk.isDoorTemporarilyBlocked?.(level, loc.x, loc.z) === true,
        // The session's temporary door blocks (doors walkTo found locked) stay walls for this plan too.
        plan: planLocal,
        async planAsync(this: PathDeps | undefined, level: number, from: PathTile, to: PathTile, avoid?: readonly PathTile[]) {
            if (this && this.plan !== planLocal) return this.plan(level, from, to, avoid);
            if (offThreadRouteWanted()) {
                const st = s.sdk.getState();
                const acct = accountForSdk(s.sdk);
                const blocks = applyKnownDoorBlocks(s.sdk, level, from, to);
                const tempDoors = s.sdk.temporaryDoorBlocks?.active?.() ?? [];
                return queryRouteOffThread<PathTile[]>({
                    kind: 'walk-plan',
                    level,
                    from,
                    to,
                    ...(avoid?.length ? { avoid: [...avoid] } : {}),
                    blocks,
                    tempDoors,
                    acct: walkDangerAccount(acct),
                    profile: stateWalkProfile(acct, st?.player, st?.prayers),
                });
            }
            return planLocal(level, from, to, avoid);
        },
        ...(typeof s.bot?.eatFood === 'function' ? { eat: () => walkEat(s as Parameters<typeof walkEat>[0]) } : {}),
        danger: dangerLocal,
        async dangerAsync(this: PathDeps | undefined, level: number, tiles: readonly PathTile[]) {
            if (this && this.danger !== dangerLocal) {
                return this.danger
                    ? this.danger(level, tiles)
                    : { verdict: 'clear' as const, start: false, summary: dangerSummary(noExposure, walkVerdict(profile(), noExposure)) };
            }
            const p = profile();
            if (!tiles.length) return { verdict: 'clear', start: false, summary: dangerSummary(noExposure, walkVerdict(p, noExposure)) };
            let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
            for (const t of tiles) { if (t.x < minX) minX = t.x; if (t.x > maxX) maxX = t.x; if (t.z < minZ) minZ = t.z; if (t.z > maxZ) maxZ = t.z; }
            if (!huntersNear(p.combat, level, { minX, maxX, minZ, maxZ })) {
                return { verdict: 'clear', start: false, summary: dangerSummary(noExposure, walkVerdict(p, noExposure)) };
            }
            if (offThreadRouteWanted()) {
                return queryRouteOffThread<WalkDangerResult>({ kind: 'walk-danger', level, tiles: [...tiles], profile: p });
            }
            return dangerLocal(level, tiles);
        },
        // Protect from Melee, base combat stats and Hitpoints are read from the live state at each call. A hunter whose
        // whole ground a walk can cross with a clear verdict gets no square (danger/exposure.ts harmlessHunter).
        hunters: () => {
            const st = s.sdk.getState();
            if (!st?.player) return [];
            const p = profile(), level = st.player.level ?? 0;
            return liveHunters(st.nearbyNpcs ?? [], accountForSdk(s.sdk), 2, undefined, undefined, guardProtectsMelee(st) || protectedFromMelee(st))
                .filter(h => !harmlessHunter(p, h.id, level, h.x, h.z));
        },
        blockers: () => npcBlockTiles(s.sdk.getState()?.nearbyNpcs ?? [], { x: pos()?.x ?? 0, z: pos()?.z ?? 0, level: pos()?.level ?? 0 }, { x: 0, z: 0, level: -1 }),
        prayer: () => {
            const st = s.sdk.getState() as { prayers?: { prayerPoints?: number }; skills?: { name?: string; baseLevel?: number; level?: number }[] } | undefined;
            if (!st?.prayers || !Array.isArray(st.skills)) return null;
            const sk = st.skills.find(k => k.name === 'Prayer');
            const max = sk?.baseLevel ?? sk?.level ?? 1;
            const points = st.prayers.prayerPoints ?? max;
            return { points, max };
        },
        inCombat: () => {
            const st = s.sdk.getState() as { player?: { combat?: { inCombat?: boolean } } } | undefined;
            return st?.player?.combat?.inCombat === true;
        },
        idle: () => {
            const st = s.sdk.getState() as { player?: { combat?: { inCombat?: boolean } }; modalOpen?: boolean; dialog?: { isOpen?: boolean }; interface?: { isOpen?: boolean } } | undefined;
            return st?.player?.combat?.inCombat === false && st.modalOpen === false && st.dialog?.isOpen === false && st.interface?.isOpen === false;
        },
        inWilderness: () => {
            const p = pos();
            return !!p && isInWilderness(p.x, p.z);
        },
    };
}
