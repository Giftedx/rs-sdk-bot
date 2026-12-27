// A bench run of the Entrana glass loop that is stopped and started again: at each of the STOPS (logged-in ticks of the
// whole run) the worker gets a stop, the account logs out, and a new login starts the worker with the same settings.
// The default stops are 25, 50 and 75 percent of the ticks of extra:craft-flax-relog-row (extra:craft-flax-relog-stops).
// With RIVAL=<bot> (extra:craft-flax-relog-rival) a second account makes glass at the same shore for the whole run, with
// the plain settings. The world runs on with it while the first account is logged out.
// RESULT ok when the goal is reached and the account came to the island once with one kit (the pipe and the buckets).
// Usage: bun scripts/measure/entrana-glass-stops.ts <bot> [STOPS=2055,4110,6165] [RIVAL=<bot>] [KEY=value of the glass worker ...]
import { chainTick, finish, latestSession, openBot, settle } from '../../packages/core/src/bot';
import { onEntrana } from '../../packages/core/src/danger';
import { countById } from '../../packages/core/src/inventory-count';
import { RELOG_PENALTY_TICKS } from '../../packages/core/src/relog-cost';
import { waitTicks } from '../../packages/core/src/ticks';
import type { OfflineClock } from '../../packages/core/src/wait-offline';
import { entranaGlassOptions, runEntranaGlass } from '../../packages/workers/src/bank-artisan/crafting';

const PACK = { seaweed: 401, ash: 1781, sand: 1783, bucket: 1925, glass: 1775, pipe: 1785 };

const [bot, ...rest] = process.argv.slice(2);
if (!bot) throw Error('Usage: bun scripts/measure/entrana-glass-stops.ts <bot> [STOPS=2055,4110,6165] [KEY=value ...]');
const env = { ...process.env, ...Object.fromEntries(rest.map(a => [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)])) };
const stops = (env.STOPS ?? '2055,4110,6165').split(',').filter(Boolean).map(Number);
const o = entranaGlassOptions(env);
const rival = env.RIVAL ? await openBot(env.RIVAL, { log: line => console.log(`MILESTONE rival ${line}`), onStop: async () => {} }) : null;
let over = false;
const rivalRun = rival && runEntranaGlass(rival, entranaGlassOptions({ MEMBERS: '1', TARGET_LEVEL: env.TARGET_LEVEL, CAP: env.CAP }), () => over);
const rivalClock = (tick: () => number): OfflineClock => {
    const t0 = tick();
    let run = 0;
    return {
        dialTicks: 0,
        elapsed: () => tick() - t0 + run,
        wait: async n => {
            await waitTicks(rival!, Math.round(n), { idleMs: 50_000 });
            run += Math.round(n);
        },
    };
};
let ticks = 0, relogs = 0, made = 0, landings = 0, ashore = false;
for (let entry = 0; ; entry++) {
    const root = await openBot(bot);
    const player = () => latestSession(root).sdk.getState()?.player;
    // The worker asks for a stop on each tick, so this also sees each landing on the island.
    const stop = () => {
        const p = player(), here = !!p && onEntrana({ x: p.worldX, z: p.worldZ, level: p.level });
        if (here && !ashore) landings++;
        ashore = here;
        return ticks + chainTick(root) >= (stops[entry] ?? Infinity);
    };
    const r = await runEntranaGlass(root, o, stop, rival ? { clock: rivalClock } : {});
    ticks += chainTick(root);
    relogs += 'relogs' in r ? r.relogs : 0;
    made += r.made;
    const inv = latestSession(root).sdk.getInventory();
    const pack = Object.fromEntries(Object.entries(PACK).map(([name, id]) => [name, countById(inv, id)]));
    const p = player();
    console.log('GLASS_STOP ' + JSON.stringify({ entry, ticks, relogs, made, at: p && `${p.worldX},${p.worldZ},${p.level}`, pack, failure: r.failure }));
    if (entry < stops.length && !r.ok) {
        if (!await settle([root], true, `stop ${entry + 1}`)) throw Error('no logout at the stop');
        relogs++;
        continue;
    }
    const oneKit = landings === 1 && pack.pipe === 1 && pack.bucket! + pack.sand! === o.bucketCount;
    const boardTicks = ticks + relogs * RELOG_PENALTY_TICKS;
    over = true;
    const other = await rivalRun;
    await finish(rival ? [root, rival] : [root], r.ok && oneKit, `entrana-glass-stops ${JSON.stringify({ entries: entry + 1, landings, made, ticks, relogs, boardTicks, ...(other ? { rivalSeaweed: other.gatheredSeaweed } : {}) })}`);
}
