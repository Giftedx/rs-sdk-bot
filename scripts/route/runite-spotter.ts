// Spotter for the Heroes' Guild runite rocks: stands in the basement, mines nothing, and writes the time each rock goes
// from up to mined out to RUNITE_SPOT_PATH (packages/workers/src/gather/runite-spot.ts). scripts/route/rune-axe.ts reads
// it to wait logged out until just before a respawn. Use a finished account: its boards are frozen, so its logged-in
// ticks cost nothing.
// Usage: bun scripts/route/runite-spotter.ts <account> [HOURS=12] [RESPAWN=<ticks>]
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { accountOf, getWorld, openBot, settle } from '../../packages/core/src/bot';
import { liveRoot } from '../../packages/core/src/practice-paths';
import { waitTicks } from '../../packages/core/src/ticks';
import { goTo } from '../../packages/core/src/walk';
import { RUNITE_SPOT_PATH, runiteSpotter, writeRuniteSpot, type RuniteSpot } from '../../packages/workers/src/gather/runite-spot';

/** A tile in view of both rocks that blocks neither stand tile (runite-spot.ts SNIPE_STANDS). */
export const SPOTTER_STAND = { x: 2939, z: 9886, level: 0 };
/** Write the record at least this often so the miner sees a live spotter. */
export const SPOT_HEARTBEAT_MS = 5_000;
/** A file that ends the spotter: the rune axe is made. */
export const SPOT_DONE_PATH = join(liveRoot(), 'runite-spot.done');

if (import.meta.main) {
    const [account, ...rest] = process.argv.slice(2);
    if (!account) {
        console.log('RESULT fail usage: bun scripts/route/runite-spotter.ts <account> [HOURS=12] [RESPAWN=<ticks>]');
        process.exit(2);
    }
    const hours = Number(rest.find(a => a.startsWith('HOURS='))?.slice(6) ?? 12);
    // A respawn delay measured before this run, used until the spotter measures one.
    const respawnArg = Number(rest.find(a => a.startsWith('RESPAWN='))?.slice(8)) || undefined;
    let stopped = '';
    const s = await openBot(account, { onStop: async (_session, detail) => { stopped = String(detail); } });
    try {
        const p = () => s.sdk.getState()!.player!;
        if (p().level !== 0 || Math.max(Math.abs(p().worldX - SPOTTER_STAND.x), Math.abs(p().worldZ - SPOTTER_STAND.z)) > 8) {
            const r = await goTo(s, await getWorld(), SPOTTER_STAND, accountOf(s));
            if (!r.ok) throw Error(`walk to the runite rocks: ${r.detail ?? r.reason}`);
        }
        // The last measured respawn delay carries over a spotter restart: the player count moves slowly.
        let carried: number | undefined;
        try { carried = (JSON.parse(readFileSync(RUNITE_SPOT_PATH, 'utf8')) as RuniteSpot).respawnTicks; } catch { /* no record */ }
        const spotter = runiteSpotter(undefined, carried ?? respawnArg);
        const endAt = Date.now() + hours * 3_600_000;
        let lastWrite = 0;
        let changes = 0;
        while (!stopped && Date.now() < endAt && !existsSync(SPOT_DONE_PATH)) {
            const now = Date.now();
            const changed = spotter.observe(s.sdk.getState()?.nearbyLocs ?? [], now);
            for (const c of changed) console.log(`RUNITE_SPOT ${JSON.stringify(c)}`);
            changes += changed.length;
            if (changed.length > 0 || now - lastWrite >= SPOT_HEARTBEAT_MS) {
                writeRuniteSpot(spotter.snapshot(now));
                lastWrite = now;
            }
            await waitTicks(s, 1);
        }
        const ok = await settle([s], true, `runite-spotter changes=${changes}`);
        console.log(`RESULT ${ok ? 'ok' : 'fail'} runite-spotter changes=${changes} file=${RUNITE_SPOT_PATH}${stopped ? ` stopped=${stopped}` : ''}`);
        if (!ok) process.exitCode = 1;
    } catch (err) {
        await settle([s], false, String(err));
        console.error(`RESULT fail runite-spotter ${String(err)}`);
        process.exitCode = 1;
    }
}
