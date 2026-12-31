import { ownTileWalk } from '../../../core/src/bank-trip';
import type { Session } from '../../../core/src/inprocess';
import { waitTicks } from '../../../core/src/ticks';
import { expandPath } from '../../../core/src/walk';

export interface TombTile { x: number; z: number }
export interface TombSeen {
    me: TombTile;
    /** The guardians, and the skeletons and zombies. */
    giants: readonly TombTile[];
    others: readonly TombTile[];
    /** Ticks since the last blow on the account, also a blow of 0. */
    sinceBlow: number;
}
/** The ticks that one visit waits at most. After them each walk is the plain one. */
export const TOMB_WAIT_TICKS = 14;
/** The guardians of the tomb: roving_mossgiant. */
const GIANT = 1681;
const LOOK = 3, HUNT = 2, FETCH = 5;
/** No NPC takes a new target for 8 ticks after a blow (hunt.ts, %lastcombat). The client sees the blow up to 2 ticks late. */
const SHIELD = 6;
const far = (a: TombTile, b: TombTile): number => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

/**
 * The step of one tick in the tomb of Glarial. Protect from Melee stops the skeletons and zombies, but not each attack of
 * a guardian. A blow of a skeleton keeps the guardians off for 8 ticks, so the walk past one of them waits for it. With no
 * skeleton in reach the walk waits, inside the limit of the visit, until the guardian has moved away from it.
 * `ahead` is the plain walk, one tile for each of the next ticks.
 */
export function tombStep(seen: TombSeen, ahead: readonly TombTile[], steps: (to: TombTile) => number | null): 'go' | 'hold' | TombTile {
    const { me, giants, others } = seen, covered = Math.max(0, SHIELD - seen.sinceBlow);
    const near = (t: TombTile) => giants.some(g => far(t, g) <= HUNT);
    if (near(me) || !ahead.slice(covered, LOOK).some(near)) return 'go';
    if (others.some(o => far(o, me) <= 1)) return 'hold';
    let best: TombTile | null = null, least = FETCH + 1;
    for (const o of others) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const t = { x: o.x + dx, z: o.z + dz };
        if (far(t, me) >= least || near(t)) continue;
        const n = steps(t);
        if (n !== null && n < least) { best = t; least = n; }
    }
    return best ?? 'hold';
}

type Path = (from: TombTile, to: TombTile) => TombTile[] | null;
async function clientPath(): Promise<Path> {
    const pf = await import('../../../../vendor/rs-sdk/sdk/pathfinding') as unknown as {
        initPathfinding(): void; findLongPath(level: number, x: number, z: number, toX: number, toZ: number, max: number): TombTile[];
    };
    pf.initPathfinding();
    return (from, to) => {
        const tiles = expandPath(from, pf.findLongPath(0, from.x, from.z, to.x, to.z, 500)), end = tiles.at(-1) ?? from;
        return end.x === to.x && end.z === to.z ? tiles : null;
    };
}

/** Walks of one visit that wait for a skeleton before a guardian. Each ends 2 tiles before its goal: the caller goes on. */
export async function tombShield(s: Session, stop: () => boolean, route?: Path): Promise<{ walk(to: TombTile): Promise<void>; waited(): number }> {
    const path = route ?? await clientPath();
    let left = TOMB_WAIT_TICKS;
    const walk = async (to: TombTile): Promise<void> => {
        let sent = '', last = '';
        for (let i = 0; i < 60 && left > 0 && !stop(); i++) {
            const state = s.sdk.getState(), p = state?.player;
            if (!state || !p) return;
            const me = { x: p.worldX, z: p.worldZ }, tiles = path(me, to);
            if (!tiles || tiles.length <= 2) return;
            const npcs = (state.nearbyNpcs ?? []).map(n => ({ id: n.id, x: n.tileX ?? n.x, z: n.tileZ ?? n.z }));
            const blow = (state.combatEvents ?? []).filter(e => e.type === 'damage_taken' && e.targetType === 'player').at(-1)?.tick ?? -99;
            const ahead = Array.from({ length: LOOK }, (_, k) => tiles[Math.min(2 * k + 1, tiles.length - 1)]!);
            const step = tombStep({ me, giants: npcs.filter(n => n.id === GIANT), others: npcs.filter(n => n.id !== GIANT), sinceBlow: s.tick() - blow }, ahead, t => path(me, t)?.length ?? null);
            const here = `${me.x},${me.z}`, goal = step === 'go' ? to : step === 'hold' ? null : step, key = goal ? `${goal.x},${goal.z}` : 'hold';
            if (step !== 'go') left--;
            if (key !== sent || (goal && here === last)) {
                sent = key;
                if (!goal) await ownTileWalk(s);
                else if ((await s.direct({ type: 'walkTo', ...goal, running: true, reason: 'SDK' }) as { success?: boolean } | undefined)?.success === false) return;
            }
            last = here;
            await waitTicks(s, 1);
        }
    };
    return { walk, waited: () => TOMB_WAIT_TICKS - left };
}
