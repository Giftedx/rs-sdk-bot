// Plan time of a trip planned twice in one process: the first plan, then the same plan again (world/route-cache.ts).
// The real route graph builds in process (about 1 GB of RSS and up to 30 s cold); run it only with 6 GiB free.
// Usage: bun tools/measure/route-plan-repeat.ts ['<x,z>to<x,z>;...'] [--no-cache] [--ground]
//   --no-cache  plans with the route cache off (the time of each repeat without reuse)
//   --ground    plans with an empty bank, as a fresh Ironman (no bank stop to compare)
//   --bot <name> plans as that account from its status file and bank record (statusAccount, bankStock)
//   --root <dir> the checkout whose .practice holds those records (default: this checkout)
import { loadPathfinding } from '../../packages/core/src/pathcache';
import { bankStock, planTripOutcome, type BankStock } from '../../packages/core/src/trip';
import { statusReadDirs } from '../../packages/core/src/practice-paths';
import { statusAccount } from '../route-prewarm';
import { createWorld, rsPathLength, type Account, type Tile } from '../../packages/core/src/world';

const args = process.argv.slice(2);
const flag = (name: string) => { const at = args.indexOf(name); return at >= 0 ? args.splice(at, 2)[1] : undefined; };
const bot = flag('--bot'), base = flag('--root');
const trips = (args.find(a => !a.startsWith('--')) ?? '3253,3420to2946,3368;2951,3451to2655,3310;3214,3424to3097,3468').split(';');
const tile = (s: string): Tile => { const [x, z] = s.split(',').map(Number); return { x: x!, z: z!, level: 0 }; };

await loadPathfinding();
const world = createWorld({ pathLength: await rsPathLength(), routeCache: !args.includes('--no-cache') });
const skills: Record<string, number> = {};
for (const s of ['attack', 'strength', 'defence', 'hitpoints', 'ranged', 'prayer', 'magic', 'agility', 'thieving']) skills[s] = 60;
const botAcct = bot ? await statusAccount(bot, statusReadDirs(base)) : null;
if (bot && !botAcct) throw new Error(`no status file for ${bot}`);
const acct: Account = botAcct ?? { skills, varps: {}, items: ['coins'], coins: 200, counts: { coins: 200 } };
const stock: BankStock = bot ? bankStock(bot, { base }) ?? { coins: 0, items: {} } : args.includes('--ground')
    ? { coins: 0, items: {} }
    : { coins: 100_000, items: { lawrune: 40, airrune: 200, waterrune: 200, earthrune: 200, firerune: 200, amulet_of_glory_4: 1, games_necklace_8: 1, ring_of_dueling_8: 1 } };
const warm = { x: 3222, z: 3218, level: 0 };
world.route(warm, { x: 3210, z: 3220, level: 0 }, acct, {});
for (const trip of trips) {
    const [a, b] = trip.split('to');
    const times: number[] = [];
    let last = '';
    for (let i = 0; i < 2; i++) {
        const started = performance.now();
        const out = planTripOutcome(world, tile(a!), tile(b!), acct, stock, undefined, undefined, { deadline: performance.now() + 45_000 });
        times.push(Math.round(performance.now() - started));
        last = out.plan ? `cost ${out.plan.cost}${out.plan.bank ? ' bank' : ''}` : out.reason;
    }
    console.log(`${trip}: first ${times[0]} ms, repeat ${times[1]} ms, ${last}`);
}
process.exit(0);
