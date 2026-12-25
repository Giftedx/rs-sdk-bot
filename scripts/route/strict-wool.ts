// Balls of wool for a strict solo account: the ground shears west of Fred's farm when the pack holds none, N woolly sheep
// shorn in Fred's pen and the wool spun on the Lumbridge Castle wheel (runWool's finite order in
// packages/workers/src/gather/foraging.ts). Prince Ali Rescue takes 3 for Ned's wig; the quest sweep after it buys or
// gathers the rest of the kit. Nothing is traded; the shearing and spinning train Crafting.
// Usage: bun scripts/route/strict-wool.ts <account> [balls=3]   Env: CAP (default 2200 ticks), ASHES=1 (a fire in the pen
// gives the ashes of Prince Ali Rescue, and a second log stays in the pack for Monk's Friend).
import { finish, openBot } from '../../packages/core/src/bot';
import { runWool } from '../../packages/workers/src/gather/foraging';

if (import.meta.main) {
    const [account, balls = '3'] = process.argv.slice(2);
    if (!account) { console.log('RESULT fail usage: bun scripts/route/strict-wool.ts <account> [balls]'); process.exit(2); }
    const s = await openBot(account);
    try {
        // 20 balls (Sheep Shearer) stages back at Fred so sweep('sheep') banks at Draynor instead of paying the Al Kharid toll; 4 balls (Prince Ali) skips Fred.
        const r = await runWool(s, { cap: Number(process.env.CAP ?? 2200), questBalls: Number(balls), returnToFred: Number(balls) >= 20, ashes: process.env.ASHES === '1' });
        await finish([s], r.ok, `strict-wool ${JSON.stringify(r)}`);
    } catch (e) { await finish([s], false, `strict-wool ${String(e)}`); }
}
