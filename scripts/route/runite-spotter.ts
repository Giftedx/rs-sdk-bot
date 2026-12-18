// The site spotter: stands at a contested site, takes nothing, and writes the time each unit goes from up to taken to
// the site's spot record (core/src/spot-hold.ts SPOT_SITES, with `by` set to the spotter). SITE=heroes-runite (the
// default) watches the Heroes' Guild runite rocks for scripts/route/rune-axe.ts; SITE=shilo-gems watches the Shilo gem
// rocks for scripts/route/crest-prep.ts. The Iron Man runner holds a logged-out rerun while the record shows every
// unit taken and none due within the login lead (site-census.ts gateRerunLogin).
// Use a finished account: its boards are complete, so its logged-in ticks cost nothing (spotterAccountRefusal refuses
// the main account, reserved specialists and the Iron Man runs). The watch-only gate (core/src/watch-only-gate.ts) is
// on the client before the first step: the spotter cannot buy, sell, drop, take, attack or trade.
// FOR=<account> names the account it serves: the spotter ends when that account's status row shows the site done
// (a rune axe, Family Crest complete). It also ends at HOURS or at the site's done file written after it started.
// Usage: bun scripts/route/runite-spotter.ts <account> [SITE=heroes-runite|shilo-gems] [FOR=<account>] [HOURS=12] [RESPAWN=<ticks>]
import { readFileSync } from 'node:fs';
import { accountOf, getWorld, openBot, settle } from '../../packages/core/src/bot';
import { readStatusRow } from '../../packages/core/src/practice-paths';
import { SPOT_HEARTBEAT_MS as SITE_HEARTBEAT_MS, isSpotSite, spotDonePath, spotSitePath, spotterAccountRefusal, type SpotSiteKey } from '../../packages/core/src/spot-hold';
import { waitTicks } from '../../packages/core/src/ticks';
import { goTo } from '../../packages/core/src/walk';
import { installWatchOnlyGate, stateLocOp } from '../../packages/core/src/watch-only-gate';
import {
    SITE_WATCH,
    SPOT_END_CHECK_MS,
    readSpotSeed,
    rockSpotter,
    spotDoneMtime,
    spotterEnd,
    writeRuniteSpot,
    type RuniteSpot,
} from '../../packages/workers/src/gather/runite-spot';

/** The heroes-runite stand tile (SITE_WATCH). */
export const SPOTTER_STAND = SITE_WATCH['heroes-runite'].stand;
/** Write the record at least this often so the runner sees a live spotter. */
export const SPOT_HEARTBEAT_MS = SITE_HEARTBEAT_MS;

export type SpotterArgs = { account: string; site: SpotSiteKey; served?: string; hours: number; respawn?: number };

/** The spotter's arguments, or the reason to refuse the run. */
export function spotterArgs(argv: readonly string[]): SpotterArgs | { error: string } {
    const [account, ...rest] = argv;
    if (!account) return { error: 'usage: bun scripts/route/runite-spotter.ts <account> [SITE=heroes-runite|shilo-gems] [FOR=<account>] [HOURS=12] [RESPAWN=<ticks>]' };
    const arg = (k: string) => rest.find(a => a.startsWith(`${k}=`))?.slice(k.length + 1);
    const site = arg('SITE') ?? 'heroes-runite';
    if (!isSpotSite(site)) return { error: `unknown SITE=${site}` };
    const served = arg('FOR') || undefined;
    const refused = spotterAccountRefusal(account, served);
    if (refused) return { error: `spotter refused: ${refused}` };
    const hours = Number(arg('HOURS') ?? 12);
    // A respawn delay measured before this run, used until the spotter measures one.
    const respawn = Number(arg('RESPAWN')) || undefined;
    return { account, site, hours: Number.isFinite(hours) && hours > 0 ? hours : 12, ...(served ? { served } : {}), ...(respawn ? { respawn } : {}) };
}

if (import.meta.main) {
    const args = spotterArgs(process.argv.slice(2));
    if ('error' in args) {
        console.log(`RESULT fail runite-spotter ${args.error}`);
        process.exit(2);
    }
    const { account, site, served, hours } = args;
    const watch = SITE_WATCH[site];
    const path = spotSitePath(site);
    // The spotter gains no XP, items or dialog by design: the 900-tick no-progress stop (core/src/bot/rules.ts) ended
    // live IrnBru spotter runs. Read at session open; a pool host scopes process.env per bot (core/src/host.ts).
    process.env.STALL_TICKS ??= '0';
    let stopped = '';
    const s = await openBot(account, { onStop: async (_session, detail) => { stopped = String(detail); } });
    try {
        installWatchOnlyGate((s as unknown as { client: Record<string, unknown> }).client, { account, locOp: stateLocOp(() => s.sdk.getState() as never) });
        const p = () => s.sdk.getState()!.player!;
        if (p().level !== watch.stand.level || Math.max(Math.abs(p().worldX - watch.stand.x), Math.abs(p().worldZ - watch.stand.z)) > 8) {
            const r = await goTo(s, await getWorld(), watch.stand, accountOf(s));
            if (!r.ok) throw Error(`walk to ${site}: ${r.detail ?? r.reason}`);
        }
        // The last measured respawn delay carries over a spotter restart: the player count moves slowly.
        let carried: number | undefined;
        try { carried = (JSON.parse(readFileSync(path, 'utf8')) as RuniteSpot).respawnTicks; } catch { /* no record */ }
        // The depletion times of units still down carry over too: live HaggisIron lost them at a release-move restart
        // and its miner left on a blind 600-tick wait.
        const seed = readSpotSeed(Date.now(), path);
        const spotter = rockSpotter({ rocks: watch.rocks, isUp: watch.isUp, respawnTicks: carried ?? args.respawn, trackUnknown: true, seed });
        const startedAtMs = Date.now();
        const endAtMs = startedAtMs + hours * 3_600_000;
        let lastWrite = 0;
        let lastCheck = 0;
        let changes = 0;
        let end: ReturnType<typeof spotterEnd> = null;
        console.log(`SITE_SPOTTER ${JSON.stringify({ site, for: served ?? null, hours, respawnTicks: carried ?? args.respawn ?? null, seed: seed?.rocks ?? null })}`);
        while (!stopped) {
            const now = Date.now();
            if (now - lastCheck >= SPOT_END_CHECK_MS) {
                lastCheck = now;
                end = spotterEnd({ startedAtMs, nowMs: now, endAtMs, doneMtimeMs: spotDoneMtime(spotDonePath(site)), servedRow: served ? readStatusRow(served) : undefined, site });
                if (end) break;
            }
            const changed = spotter.observe(s.sdk.getState()?.nearbyLocs ?? [], now);
            for (const c of changed) console.log(`SITE_SPOT ${JSON.stringify({ site, ...c })}`);
            changes += changed.length;
            if (changed.length > 0 || now - lastWrite >= SPOT_HEARTBEAT_MS) {
                writeRuniteSpot({ ...spotter.snapshot(now), by: account }, path);
                lastWrite = now;
            }
            await waitTicks(s, 1);
        }
        const ok = await settle([s], true, `runite-spotter site=${site} changes=${changes} end=${end ?? 'stop'}`);
        console.log(`RESULT ${ok ? 'ok' : 'fail'} runite-spotter site=${site} changes=${changes} end=${end ?? 'stop'} file=${path}${stopped ? ` stopped=${stopped}` : ''}`);
        if (!ok) process.exitCode = 1;
    } catch (err) {
        await settle([s], false, String(err));
        console.error(`RESULT fail runite-spotter site=${site} ${String(err)}`);
        process.exitCode = 1;
    }
}
