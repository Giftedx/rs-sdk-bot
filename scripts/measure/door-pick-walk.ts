// Bench worker for a walk that starts beside a door locked on one side (packages/core/src/walk-start-doors.ts): the
// Yanille druid room door loc_2559 at 2601,9482, which opens freely from inside the room and is locked from outside.
// The account picks the lock from outside, waits WAIT ticks, then walks into the room with walkLeg, the shared walk of
// the quest corridor. After a pick the door is an invisible wall for 3 ticks; live, the walk starts after they end, and
// the SDK walker opened the door beside its first step and went back out (IronKilt plan-61). A WAIT of 4 does the same
// on practice.
// Usage: bun scripts/measure/door-pick-walk.ts <bot> [WAIT ticks, default 4]
import { finish, openBot } from '../../packages/core/src/bot';
import { walkLeg } from '../../packages/core/src/walk-leg';

const DOOR = { id: 2559, x: 2601, z: 9482 }, ROOM = { x: 2613, z: 9485, level: 0 };

if (import.meta.main) {
    const [name, waitArg] = process.argv.slice(2);
    if (!name) await finish([], false, 'usage: door-pick-walk.ts <bot> [WAIT ticks]');
    const wait = Number(waitArg ?? 4);
    const s = await openBot(name!).catch(e => finish([], false, `login: ${String(e)}`));
    const at = () => { const p = s.sdk.getState()?.player; return p ? { x: p.worldX, z: p.worldZ, level: p.level } : null; };
    // The room is north of the door's wall (the south edge of 2601,9482).
    const inRoom = () => { const p = at(); return !!p && p.z >= DOOR.z; };
    let picks = 0;
    for (let i = 0; i < 20 && !inRoom(); i++) {
        const loc = (s.sdk.getState()?.nearbyLocs ?? []).find(l => l.id === DOOR.id && l.x === DOOR.x && l.z === DOOR.z);
        if (!loc) { await s.sdk.waitForTicks(1); continue; }
        picks++;
        await s.bot.interactLoc(loc, /pick lock/i);
        for (let t = 0; t < 4 && !inRoom(); t++) await s.sdk.waitForTicks(1);
    }
    if (!inRoom()) await finish([s], false, `mode=door-pick-walk picks=${picks} not in the room at=${JSON.stringify(at())}`);
    const start = at();
    await s.sdk.waitForTicks(wait);
    const r = await walkLeg(s as any, ROOM, {}, 1);
    const end = at();
    const reached = !!end && Math.max(Math.abs(end.x - ROOM.x), Math.abs(end.z - ROOM.z)) <= 1 && inRoom();
    console.log(`DOOR_PICK_WALK ${JSON.stringify({ wait, picks, start, end, reached, walk: { ok: r.ok, detail: (r as { detail?: string }).detail } })}`);
    await finish([s], reached, `mode=door-pick-walk wait=${wait} reached=${reached}`);
}
