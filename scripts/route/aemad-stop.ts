// The ropes of Digsite Quest and Shilo Village and the ball of wool of Monkey Madness from Aemad's shop in East Ardougne
// (quest/passing-stops.ts aemadStop), for a row that walks past it: Tree Gnome Village ends south of the city, and the knights
// stand at the market. With all of them owned, no free slot or no coins it goes nowhere and ends ok.
// Usage: bun scripts/route/aemad-stop.ts <account>
import { finish, openBot } from '../../packages/core/src/bot';
import { aemadStop, routeHandle } from '../../packages/workers/src/quest/passing-stops';

if (import.meta.main) {
    const account = process.argv[2];
    if (!account) { console.log('RESULT fail usage: bun scripts/route/aemad-stop.ts <account>'); process.exit(2); }
    const s = await openBot(account);
    try {
        const start = s.tick();
        await aemadStop(routeHandle(s));
        await finish([s], true, `aemad-stop ticks=${s.tick() - start}`);
    } catch (e) { await finish([s], false, `aemad-stop ${String(e)}`); }
}
