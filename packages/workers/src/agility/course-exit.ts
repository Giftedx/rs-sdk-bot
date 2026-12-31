// The way off the ground of the skeletons on the Wilderness Agility course. The laps and the logout step both take it.
import type { Session } from '../../../core/src/inprocess';
import { clientReach } from '../../../core/src/reach';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { bySkeletons, COURSES, onCourse, type Pos } from './courses';

/** The clicks on the rocks, one each 6 ticks: the walk and the climb take 15, and the server drops a click on the log. */
const ROCKS_CLICKS = 7;
const SIDES = [[1, 0], [0, 1], [0, -1], [-1, 0]] as const;
/**
 * Ends a click that the server still carries out. A walk to the own tile does not end it: the account goes on to the log
 * and over it. A walk to a tile beside it does (18 clicks on the log, stopped 0 to 17 ticks later: 17 ended, and the last
 * was on the log already).
 */
async function dropClick(s: Pick<Session, 'sdk' | 'direct' | 'tick' | 'onTick' | 'ended' | 'client'>, at: () => Pos | undefined): Promise<void> {
    for (let tries = 0; tries < 3; tries++) {
        const p = at();
        if (!p || bySkeletons(p)) return;
        const reach = clientReach(s.client, () => ({ x: p.worldX, z: p.worldZ, level: p.level }));
        const beside = SIDES.map(([dx, dz]) => ({ x: p.worldX + dx, z: p.worldZ + dz }))
            .find(t => !bySkeletons({ worldX: t.x, worldZ: t.z, level: p.level }) && (reach?.({ ...t, level: p.level }, { maxSteps: 1 }) ?? true));
        const to = beside ?? { x: p.worldX, z: p.worldZ };
        await s.direct({ type: 'walkTo', ...to, running: true, reason: 'SDK' });
        await waitTicks(s as Session, 2);
        const now = at();
        if (!now || Math.max(Math.abs(now.worldX - to.x), Math.abs(now.worldZ - to.z)) <= 1) return;
    }
}

/**
 * Puts an account on the Wilderness course where the skeletons do not reach it, and tells if it stands there. A click on
 * the log that the server still carries out would walk the account to them, so a walk to a tile beside it takes its place.
 * From their ground the rocks lead to the start of the course (wilderness_course.rs2 wilderness_rocks: no slip).
 */
export async function leaveSkeletons(s: Pick<Session, 'sdk' | 'direct' | 'tick' | 'onTick' | 'ended' | 'client'>): Promise<boolean> {
    const at = (): (Pos & { isDead?: boolean }) | undefined => s.sdk.getState()?.player as never;
    const here = at();
    if (!here || !onCourse('wilderness', here)) return false;
    // The clock and the state stand still after the end of a session, so no tick ends the loop below then.
    let ended = false;
    void s.ended?.then(() => { ended = true; });
    if (!bySkeletons(here)) await dropClick(s, at);
    const rocks = COURSES.wilderness.steps.find(step => step.name === 'rocks')!;
    for (let clicks = 0; ; clicks++) {
        const p = at();
        if (!p || p.isDead) return false;
        if (!bySkeletons(p)) return true;
        if (ended || clicks >= ROCKS_CLICKS) return false;
        const x = Math.min(2995, Math.max(2993, p.worldX));
        await s.direct({ type: 'interactLoc', x, z: rocks.z, locId: rocks.id, optionIndex: 1, reason: 'SDK' });
        await waitUntil(s as Session, () => { const now = at(); return !now || !bySkeletons(now); }, { timeoutTicks: 6 });
    }
}
