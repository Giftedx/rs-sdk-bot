// The quiet walk (packages/workers/src/quest/quiet-walk.ts) on a quest session: Karamja's jungle and the jogre cave for an
// account that their monsters attack.
import { canStepLocal } from '../../packages/core/src/reach';
import { type CanStep, type KiteTile } from '../../packages/workers/src/quest/kite';
import { quietClick, quietDanger, quietPath, quietUnsafe, type QuietFoe } from '../../packages/workers/src/quest/quiet-walk';
import type { openQuest } from './quest-lib';

/** huntrange of the monsters by npc id: the jungle spider, the hobgoblin, the jogre and the tribesman. */
const HUNTERS: Readonly<Record<number, number>> = { 62: 1, 122: 1, 113: 2, 191: 1 };
const SCENE = 104;
/** The ticks that one walk may stand for a monster to pass. */
const HOLD_TICKS = 30;
/** How near a point of the way counts as reached. At 4, the first point of the snake weed way was reached behind the wall of a house. */
const WAY_TOL = 3;
type QuietQuest = Pick<Awaited<ReturnType<typeof openQuest>>, 's' | 'pos' | 'waitTicks' | 'fail'>;

export async function quietWay(q: QuietQuest, label: string, points: readonly KiteTile[], tol = 0): Promise<void> {
    const s = q.s, start = s.tick();
    const canStep: CanStep = (x, z, dx, dz) => {
        const c = s.client as any, map = c?.collision?.[c.minusedlevel ?? 0];
        const flags = (lx: number, lz: number): number | null => lx >= 0 && lz >= 0 && lx < SCENE && lz < SCENE ? map?.flags?.[lx * SCENE + lz] ?? null : null;
        return canStepLocal(flags, x - c.mapBuildBaseX, z - c.mapBuildBaseZ, dx, dz);
    };
    const foes = (): QuietFoe[] => (s.sdk.getState()?.nearbyNpcs ?? []).filter(n => HUNTERS[n.id] !== undefined && n.healthPercent !== 0)
        .map(n => ({ x: n.tileX ?? n.x, z: n.tileZ ?? n.z, range: HUNTERS[n.id]! }));
    let held = 0, stuck = 0, unsafe = 0;
    for (const [i, point] of points.entries()) {
        for (;;) {
            const p = q.pos();
            if (!p) { await q.waitTicks(1); continue; }
            const me = { x: p.worldX, z: p.worldZ }, around = foes(), danger = quietDanger(around, canStep);
            if (Math.max(Math.abs(me.x - point.x), Math.abs(me.z - point.z)) <= (i === points.length - 1 ? tol : WAY_TOL)) break;
            // A point outside the loaded scene: walk to its edge, and the scene moves on.
            const c = s.client as any, inside = (v: number, base: number) => Math.min(base + SCENE - 4, Math.max(base + 3, v));
            const goal = { x: inside(point.x, c.mapBuildBaseX), z: inside(point.z, c.mapBuildBaseZ) };
            const near = goal.x !== point.x || goal.z !== point.z ? 10 : i === points.length - 1 ? tol : WAY_TOL;
            const path = quietPath({ me, goal, tol: near, danger, canStep });
            if (!path?.length) {
                if (++stuck > 8) await q.fail(`quiet way ${label}: no way from ${me.x},${me.z} to ${goal.x},${goal.z}`);
            } else {
                const to = quietClick({ me, path, foes: around, danger, mayHold: held < HOLD_TICKS });
                if (quietUnsafe(me, danger)) unsafe++;
                if (to) await s.direct({ type: 'walkTo', x: to.x, z: to.z, running: true, reason: 'SDK' });
                else { if (held++ === 0 || held % 2 === 0) await s.direct({ type: 'walkTo', x: me.x, z: me.z, running: true, reason: 'SDK' }); }
                if (process.env.QUIET_TRACE) console.log(`QUIET_T ${s.tick()} me=${me.x},${me.z} to=${to ? `${to.x},${to.z}` : 'hold'} left=${path.length} foes=${around.map(f => `${f.x},${f.z}`).join(' ')}`);
            }
            await q.waitTicks(1);
        }
    }
    console.log(`QUIET_WAY ${JSON.stringify({ label, ticks: s.tick() - start, held, unsafe, hp: s.sdk.getSkill('Hitpoints')?.level })}`);
}
