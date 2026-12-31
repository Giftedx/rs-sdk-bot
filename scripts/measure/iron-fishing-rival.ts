// The Iron Man Fishing route with two other players at its shared items. The first one takes the nearest pile of swamp tar each
// time it lies there. The second one takes the knife of Karamja just before the account arrives. The route then has to use
// the next pile of tar and has to wait for the knife (extra:specialist-iron-fishing-rival).
// Usage: bun scripts/measure/iron-fishing-rival.ts <account> <rival at the tar> <rival at the knife>
import { openBot } from '../../packages/core/src/bot';
import type { Session } from '../../packages/core/src/inprocess';
import { waitTicks } from '../../packages/core/src/ticks';
import { logoutSession } from '../gathering-specialist-lib';
import { playIronFishing } from '../iron-fishing-specialist';

const TAR = { id: 1939, x: 3164, z: 3187 }, KNIFE = { id: 946, x: 2903, z: 3148 };

if (import.meta.main) {
    const [account, tarName, knifeName] = process.argv.slice(2);
    if (!account || !tarName || !knifeName) throw Error('usage: bun scripts/measure/iron-fishing-rival.ts <account> <rival at the tar> <rival at the knife>');
    // The end of a rival's login is no end of the route.
    const quiet = { onSessionEnd: async () => {} };
    const tar = await openBot(tarName, quiet), knife = await openBot(knifeName, quiet);
    const held = (s: Session, id: number) => s.sdk.getInventory().filter(i => i.id === id).length;
    const near = (s: Session, at: { x: number; z: number }, d: number) => {
        const p = s.sdk.getState()?.player;
        return !!p && Math.max(Math.abs(p.worldX - at.x), Math.abs(p.worldZ - at.z)) <= d;
    };
    /** Takes `item` whenever it lies there, until `done`. Returns the count that this player took. */
    const hoard = async (s: Session, item: typeof TAR, done: () => boolean) => {
        while (!done()) {
            const pile = (s.sdk.getState()?.groundItems ?? []).find(g => g.id === item.id && g.x === item.x && g.z === item.z);
            if (pile) await s.direct({ type: 'pickupItem', x: item.x, z: item.z, itemId: item.id, reason: 'SDK' });
            await waitTicks(s, 1);
        }
        const count = held(s, item.id);
        await logoutSession(s);
        return count;
    };
    let main: Session | undefined;
    const has = (id: number) => !!main && held(main, id) > 0;
    void hoard(tar, TAR, () => has(TAR.id)).then(count => console.log(`IRON_FISH_RIVAL tar=${count}`)).catch(e => console.log(`WARN rival at the tar: ${e}`));
    void (async () => {
        while (!(main && near(main, KNIFE, 30))) {
            // A player who stands still for long is logged out.
            for (const z of [3150, 3152]) { await knife.direct({ type: 'walkTo', x: 2904, z, running: true, reason: 'SDK' }); await waitTicks(knife, 20); if (main && near(main, KNIFE, 30)) break; }
        }
        console.log(`IRON_FISH_RIVAL knife=${await hoard(knife, KNIFE, () => held(knife, KNIFE.id) > 0)}`);
    })().catch(e => console.log(`WARN rival at the knife: ${e}`));
    await playIronFishing(account, s => { main = s; });
}
