// Practice only. The nail trip of the knights-sword row finds the adamantite rocks of the Dwarven Mine bare: this account
// empties the three rocks first and drops the ore. An ask for a logged-out wait is served as the row runner serves it
// (scripts/ironman-live-run/plan-row-live.ts runStep): a logout, the world runs on, a new login and the step again.
// The ticks count from the bare rocks to the end of the trip, with the relog penalty of each wait.
// Usage: bun scripts/measure/steel-nails-bare.ts <account>
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { openBot, serverFromEnv, settle } from '../../packages/core/src/bot';
import { countById } from '../../packages/core/src/inventory-count';
import { isLocalServer } from '../../packages/core/src/localserver';
import { resolveBotEnvPath } from '../../packages/core/src/practice-paths';
import { RELOG_PENALTY_TICKS } from '../../packages/core/src/relog-cost';
import { waitTicks } from '../../packages/core/src/ticks';
import { practiceOfflineWait, shouldWaitOffline } from '../../packages/core/src/wait-offline';
import { mine } from '../route/smith-unlock';
import { ADAMANTITE_ORE, ADAMANT_AXE, STEEL_NAILS, steelNails } from '../route/steel-nails';

const ROCK_IDS = [2104, 2105], CHAMBER = { x: 3040, z: 9770, tiles: 14 };
const name = process.argv[2] ?? '', port = Number(process.env.BENCH_SNAPSHOT_PORT);
if (!/^[A-Za-z0-9_]{1,12}$/.test(name) || process.env.SIM_LOCKSTEP !== '1' || !port) throw Error('requires a lockstep practice world with a save port');
if (!isLocalServer(serverFromEnv(readFileSync(resolveBotEnvPath(name, resolve(import.meta.dir, '../..')), 'utf8')))) throw Error('requires local practice');

let s = await openBot(name);
const held = (id: number) => countById(s.sdk.getInventory(), id);
const up = () => (s.sdk.getState()?.nearbyLocs ?? []).filter(l => ROCK_IDS.includes(l.id)).length;
let done = false, detail = 'the rocks were not emptied';
try {
    for (let i = 0; i < 30 && (i === 0 || up() > 0); i++) {
        await mine(s, [{ id: ADAMANTITE_ORE, count: 1, how: 'mine' }], CHAMBER).catch(() => undefined);
    }
    if (up() > 0) throw Error(detail);
    for (const ore of s.sdk.getInventory().filter(i => i.id === ADAMANTITE_ORE)) await s.direct({ type: 'dropItem', slot: ore.slot, reason: 'SDK' });
    await waitTicks(s, 2);
    console.log(`BARE_ROCKS ${JSON.stringify({ tick: s.tick(), held: held(ADAMANTITE_ORE) })}`);
    let ticks = 0, waits = 0, previous: string | undefined;
    for (;;) {
        const start = s.tick();
        const result = await steelNails(s, 12, { mithrilAxe: true, adamantAxe: true }).then(r => `ok ${JSON.stringify(r)}`, String);
        ticks += s.tick() - start;
        console.log(`BARE_TRIP ${JSON.stringify({ result, ticks })}`);
        const wait = shouldWaitOffline(result, waits, previous);
        if (wait === null) {
            detail = JSON.stringify({ axe: held(ADAMANT_AXE) > 0 ? 'adamant' : 'other', nails: held(STEEL_NAILS), waits, ticks: ticks + waits * RELOG_PENALTY_TICKS });
            done = result.startsWith('ok ');
            break;
        }
        previous = result;
        waits++;
        if (!await settle([s], true, `wait ${wait}`)) throw Error('no logout before the wait');
        await practiceOfflineWait(port, wait);
        s = await openBot(name);
    }
} catch (err) {
    detail = String(err);
} finally {
    const closed = await settle([s], done, detail);
    console.log(`RESULT ${done && closed ? 'ok' : 'fail'} steel-nails-bare ${detail}`);
    if (!done || !closed) process.exitCode = 1;
}
