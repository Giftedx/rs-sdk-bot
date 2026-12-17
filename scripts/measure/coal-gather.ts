// A live Ironman coal gather on the way to a quest start (quest sweep gatherOpts: offlineRespawn). HaggisIron's
// Elemental Workshop sweep left the Varrock east bank for the Barbarian Village rocks, which went bare, and asked for
// a wait offline. The case asks for more coal than one site holds and prints the ticks, the coal held and the
// result: null, or the wait offline that a live run takes as a relog.
// Usage: bun scripts/measure/coal-gather.ts <account> <count> <destination x> <destination z>
import { getWorld, openBot, settle } from '../../packages/core/src/bot';
import { gatherItems } from '../../packages/core/src/gather';
import { countById } from '../../packages/core/src/inventory-count';

const [name, countArg, dx, dz] = process.argv.slice(2);
const count = Number(countArg ?? 6);
if (!name || !Number.isSafeInteger(count) || process.env.SIM_LOCKSTEP !== '1') throw Error('requires lockstep practice');
const destination = { x: Number(dx ?? 2715), z: Number(dz ?? 3481), level: 0 };
const s = await openBot(name);
let closed = false;
try {
    const start = s.tick();
    const why = await gatherItems(s, await getWorld(), [{ id: 453, count, how: 'mine' }], undefined, { destination, offlineRespawn: true });
    const ticks = s.tick() - start;
    const held = countById(s.sdk.getInventory(), 453);
    closed = true;
    const receipt = JSON.stringify({ held, why, ticks });
    await settle([s], why === null, `coal gather ${receipt}`);
    console.log(`RESULT ${why === null ? 'ok' : 'fail'} coal-gather ${receipt}`);
} finally {
    if (!closed) await settle([s], false, 'coal gather failed');
}
