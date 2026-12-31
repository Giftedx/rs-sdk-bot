// The first quest walk of a process loads the world graph and the talk pages (0.7 to 2 seconds). Before the login that costs no tick.
import { getWorld, warmStaticBotTables } from '../packages/core/src/bot';
import { warmLastPages } from './generated/last-page';

type Spot = { x: number; z: number };

/** Loads them with one plan on foot between two places of the route. */
export async function warmQuestWalks(from: Spot, to: Spot): Promise<void> {
    const [world, { sweepPlan }] = await Promise.all([getWorld(), import('../packages/workers/src/quest/sweep-travel'), warmStaticBotTables()]);
    warmLastPages();
    await sweepPlan(world, { ...from, level: 0 }, { ...to, level: 0 }, { skills: {}, varps: {}, items: [] }, 10_000).catch(() => null);
}
