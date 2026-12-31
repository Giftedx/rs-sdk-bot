// The way off the ground of the skeletons on the Wilderness Agility course. The laps and the logout step both take it.
import { ownTileWalk } from '../../../core/src/bank-trip';
import type { Session } from '../../../core/src/inprocess';
import { holdSessionStop } from '../../../core/src/stop-hold';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { bySkeletons, COURSES, onCourse, type Pos } from './courses';

/** The clicks on the rocks, one each 6 ticks: the walk and the climb take 15, and the server drops a click on the log. */
const ROCKS_CLICKS = 7;

/**
 * Puts an account on the Wilderness course where the skeletons do not reach it, and tells if it stands there. A click on
 * the log that the server still carries out would walk the account to them, so a walk to the own tile takes its place.
 * That walk is `ownTileWalk`: the client's own `walkTo` sends no packet for it, and then the account goes on over the log.
 * The stop then stays at that place (stop-hold.ts), because the walk of the logout step away from monsters goes over the
 * ridge to the wolves. From their ground the rocks lead to the start of the course (wilderness_course.rs2 wilderness_rocks: no slip).
 */
export async function leaveSkeletons(s: Pick<Session, 'sdk' | 'direct' | 'tick' | 'onTick' | 'ended' | 'client'>): Promise<boolean> {
    const at = (): (Pos & { isDead?: boolean }) | undefined => s.sdk.getState()?.player as never;
    const here = at();
    if (!here || !onCourse('wilderness', here)) return false;
    // The clock and the state stand still after the end of a session, so no tick ends the loop below then.
    let ended = false;
    void s.ended?.then(() => { ended = true; });
    if (!bySkeletons(here)) {
        await ownTileWalk(s);
        await waitTicks(s as Session, 2);
    }
    const rocks = COURSES.wilderness.steps.find(step => step.name === 'rocks')!;
    for (let clicks = 0; ; clicks++) {
        const p = at();
        if (!p || p.isDead) return false;
        if (!bySkeletons(p)) {
            holdSessionStop(s.sdk, { calm: true }).release({ stay: true });
            return true;
        }
        if (ended || clicks >= ROCKS_CLICKS) return false;
        const x = Math.min(2995, Math.max(2993, p.worldX));
        await s.direct({ type: 'interactLoc', x, z: rocks.z, locId: rocks.id, optionIndex: 1, reason: 'SDK' });
        await waitUntil(s as Session, () => { const now = at(); return !now || !bySkeletons(now); }, { timeoutTicks: 6 });
    }
}
