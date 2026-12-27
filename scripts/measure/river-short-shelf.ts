// Practice only. The river row finds Gerrant's feathers short: a second account holds the shelf at a count during each
// login of the first one. SHELF=300,0 is 300 feathers in the first login and none in the second. When the list ends, the
// second account leaves and the shelf fills. The steps run in this process, and each ask for a logged-out wait is served
// as the row runner serves it (scripts/ironman-live-run/plan-row-live.ts runStep).
// RESULT ok when each step ends ok. boardTicks are the logged-in ticks and the penalty of each relog.
// Usage: bun scripts/measure/river-short-shelf.ts <bot> <rival> SHELF=<count,...> "scripts/aio-skiller.ts <arguments>" [...]
import { finishHooks, openBot, openHooks, settle } from '../../packages/core/src/bot';
import { parseStep } from '../../packages/core/src/chain-step';
import { countById } from '../../packages/core/src/inventory-count';
import { RELOG_PENALTY_TICKS } from '../../packages/core/src/relog-cost';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { practiceOfflineWait, shouldWaitOffline } from '../../packages/core/src/wait-offline';
import { openShopNpc } from '../../packages/workers/src/bank-artisan/amulet-trip';
import { burstShopBuy } from '../../packages/workers/src/gather/foraging';
import { runAioSkiller } from '../aio-skiller';

const FEATHER = 314;
/** A world tick can wait for the route planner of the other session (lockstep ROUTE_HOLD_MS, 45 s). */
const TICK_IDLE_MS = 50_000;

const [bot = '', rivalName = '', shelf = '', ...texts] = process.argv.slice(2), port = Number(process.env.BENCH_SNAPSHOT_PORT);
const counts = /^SHELF=(\d+(?:,\d+)*)$/.exec(shelf)?.[1]!.split(',').map(Number) ?? [];
const steps = texts.map(parseStep);
if (!bot || !rivalName || !counts.length || !steps.length || steps.some(st => st.script !== 'scripts/aio-skiller.ts')) {
    throw Error('Usage: bun scripts/measure/river-short-shelf.ts <bot> <rival> SHELF=<count,...> "scripts/aio-skiller.ts <arguments>" [...]');
}
if (process.env.SIM_LOCKSTEP !== '1' || !port) throw Error('requires a lockstep practice world with a save port');

// The rival stands at the shop, so its session gets no stall watch.
const stall = process.env.STALL_TICKS;
process.env.STALL_TICKS = '0';
const rival = await openBot(rivalName, { log: line => console.log(`MILESTONE rival ${line}`), onStop: async () => {} });
if (stall === undefined) delete process.env.STALL_TICKS;
else process.env.STALL_TICKS = stall;

let level = counts[0]!, left = false;
void rival.ended.then(() => { left = true; });
const feathers = () => rival.sdk.getState()?.shop?.shopItems.find(i => i.id === FEATHER);
const hold = (async () => {
    while (!left) {
        await openShopNpc(rival, /^gerrant$/i, 'rival');
        const row = feathers();
        if (row && row.count > level + 1) {
            await burstShopBuy(rival, /^feather$/i, countById(rival.sdk.getInventory(), FEATHER) + row.count - level, () => left);
            continue;
        }
        // The shelf gets one feather a tick. A buy in each tick takes it before the first account sees it.
        if (row && level === 0) await rival.direct({ type: 'shopBuy', slot: row.slot, amount: 1, reason: 'SDK' });
        await waitTicks(rival, 1, { idleMs: TICK_IDLE_MS });
    }
})();
const leave = async () => {
    if (left) return;
    left = true;
    await hold;
    await settle([rival], true, 'the rival leaves');
};

let ticks = 0;
const account = bot.toLowerCase();
openHooks.set(account, (name, opts) => openBot(name, { ...opts, log: line => {
    ticks += Number(/^LEDGER ticks=(\d+)/.exec(line)?.[1] ?? 0);
    console.log(line);
} }));
/** One login of a step, from the login to the logout: its RESULT line. */
const play = (step: (typeof steps)[number]) => new Promise<string>(done => {
    finishHooks.set(account, (ok, detail) => done(`RESULT ${ok ? 'ok' : 'fail'} ${typeof detail === 'function' ? detail(ok) : detail}`));
    runAioSkiller(bot, step.args, { ...process.env, ...step.env }).catch(err => done(`RESULT fail ${String(err)}`));
});

let ok = true, logins = 0;
const waits: number[] = [];
for (const step of steps) {
    let previous: string | undefined;
    for (let reruns = 0; ; reruns++) {
        if (!left) await waitUntil(rival, () => left || (feathers()?.count ?? Infinity) <= level + 1, { timeoutTicks: 100, idleMs: TICK_IDLE_MS });
        const before = ticks, held = left ? null : level;
        const result = await play(step);
        logins++;
        console.log(`RIVER_LOGIN ${JSON.stringify({ login: logins, shelf: held, ticks: ticks - before, result: result.slice(0, 40) })}`);
        if (logins < counts.length) level = counts[logins]!;
        else await leave();
        const wait = shouldWaitOffline(result, reruns, previous);
        ok = /^RESULT ok(?: |$)/.test(result);
        if (wait === null) break;
        previous = result;
        waits.push(wait);
        if (left) await practiceOfflineWait(port, wait);
        else await waitTicks(rival, wait, { idleMs: TICK_IDLE_MS });
    }
    if (!ok) break;
}
await leave();
console.log(`RESULT ${ok ? 'ok' : 'fail'} river-short-shelf ${JSON.stringify({ logins, waits, ticks, boardTicks: ticks + (logins - 1) * RELOG_PENALTY_TICKS })}`);
process.exit(ok ? 0 : 1);
