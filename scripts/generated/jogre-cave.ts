// Climb out of the jogre cave during Jungle Potion and Tai Bwo Wannai Trio.
import type { openQuest } from './quest-lib';

const HAND_HOLDS = { id: 2585, x: 2830, z: 9522 };
type CaveQuest = Pick<Awaited<ReturnType<typeof openQuest>>, 'walk' | 'pos' | 'step' | 'opLoc' | 'converse'>;

// jp_caverocksout opens a message before jumping to 2823,3120. Keep the
// interaction tile beside the hand holds and advance the message on arrival.
export async function leaveJogreCave(q: CaveQuest) {
    const outside = () => {
        const p = q.pos();
        return !!p && p.level === 0 && p.worldZ < 9000;
    };
    await q.walk('to cave exit', [{ x: HAND_HOLDS.x + 1, z: HAND_HOLDS.z, tol: 0 }]);
    await q.step('leave cave', async () => {
        await q.opLoc(HAND_HOLDS, 1);
        await q.converse([], outside, 8, false);
    }, outside, 10, 4);
}
