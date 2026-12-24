// The site spotter: stands at a contested site, takes nothing, and writes the time each unit goes from up to taken to
// the site's spot record (core/src/spot-hold.ts SPOT_SITES, with `by` set to the spotter). SITE=heroes-runite (the
// default) watches the Heroes' Guild runite rocks for scripts/route/rune-axe.ts; SITE=shilo-gems watches the Shilo gem
// rocks for scripts/route/crest-prep.ts. The Iron Man runner holds a logged-out rerun while the record shows every
// unit taken and none due within the login lead (site-census.ts gateRerunLogin).
// AHEAD=<rows> with FOR=<account> goes ahead of that account along the planned order (plan-stages.ts planStages): it
// waits logged out until a row that needs a site is at most <rows> rows ahead of the account's current row (the
// runner state file, stage-receipt.ts currentRowOf), then logs in, walks to that site and watches it until the
// account's current row is past that row. Then it goes on to the next site in reach, or logs out. With SITE= too it
// watches only that site, and it ends when the account's status row shows the site done.
// Use a finished account: its boards are complete, so its logged-in ticks cost nothing (spotterAccountRefusal refuses
// the main account, reserved specialists and the Iron Man runs). The watch-only gate (core/src/watch-only-gate.ts) is
// on the client before the first step: the spotter cannot buy, sell, drop, take, attack or trade.
// FOR=<account> names the account it serves: with SITE=, the spotter ends when that account's status row shows the site
// done (a rune axe, Family Crest complete). It also ends at HOURS or at the site's done file written after it started.
// Usage: bun scripts/route/runite-spotter.ts <account> [SITE=heroes-runite|shilo-gems] [AHEAD=<rows>] [FOR=<account>] [HOURS=12] [RESPAWN=<ticks>]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { accountOf, getWorld, openBot, settle } from '../../packages/core/src/bot';
import type { Session } from '../../packages/core/src/inprocess';
import { hasStopFile, readStatusRow, repoRoot } from '../../packages/core/src/practice-paths';
import { SPOT_HEARTBEAT_MS as SITE_HEARTBEAT_MS, isSpotSite, spotDonePath, spotSitePath, spotterAccountRefusal, type SpotSiteKey } from '../../packages/core/src/spot-hold';
import { waitTicks } from '../../packages/core/src/ticks';
import { goTo } from '../../packages/core/src/walk';
import { heldOrder } from '../ironman-live-run/contested-defer';
import { currentRowOf, stageRow } from '../ironman-live-run/stage-receipt';
import { installWatchOnlyGate, stateLocOp } from '../../packages/core/src/watch-only-gate';
import {
    SITE_WATCH,
    SPOT_END_CHECK_MS,
    nextSpotStop,
    readSpotSeed,
    rockSpotter,
    rowPassed,
    siteStop,
    spotDoneMtime,
    spotterEnd,
    writeRuniteSpot,
    type OrderRow,
    type RuniteSpot,
} from '../../packages/workers/src/gather/runite-spot';

/** The heroes-runite stand tile (SITE_WATCH). */
export const SPOTTER_STAND = SITE_WATCH['heroes-runite'].stand;
/** Write the record at least this often so the runner sees a live spotter. */
export const SPOT_HEARTBEAT_MS = SITE_HEARTBEAT_MS;
/** The time between two reads of the served account's row while the spotter waits logged out. */
export const AHEAD_POLL_MS = 30_000;
/** The runner state files (scripts/ironman-live-run/live-runner.ts LIVE_DIR). */
export const RUNNER_LIVE_DIR = join(repoRoot, '.practice', 'ironman-live-run');

/**
 * The longest logged-out wait with no output line: the supervisor ends a worker after STALL_MS (15 min) with no output
 * and no status write (packages/practice/src/supervise.ts). Live: the IronHaggis AHEAD spotter ended 4 times with "no
 * worker progress: stalled with no output and no status write for 15 min" while it waited for HaggisIron.
 */
export const AHEAD_WAIT_LINE_MS = 5 * 60_000;

/** True when the logged-out wait should print a line: the served row changed, or AHEAD_WAIT_LINE_MS went by. */
export function aheadWaitLine(last: { at: string | null; ms: number }, at: string | null, nowMs: number): boolean {
    return at !== last.at || nowMs - last.ms >= AHEAD_WAIT_LINE_MS;
}

export type SpotterArgs = { account: string; site?: SpotSiteKey; ahead?: number; served?: string; hours: number; respawn?: number };

/** The spotter's arguments, or the reason to refuse the run. */
export function spotterArgs(argv: readonly string[]): SpotterArgs | { error: string } {
    const [account, ...rest] = argv;
    if (!account) return { error: 'usage: bun scripts/route/runite-spotter.ts <account> [SITE=heroes-runite|shilo-gems] [AHEAD=<rows>] [FOR=<account>] [HOURS=12] [RESPAWN=<ticks>]' };
    const arg = (k: string) => rest.find(a => a.startsWith(`${k}=`))?.slice(k.length + 1);
    const served = arg('FOR') || undefined;
    const refused = spotterAccountRefusal(account, served);
    if (refused) return { error: `spotter refused: ${refused}` };
    const hoursArg = Number(arg('HOURS') ?? 12);
    const hours = Number.isFinite(hoursArg) && hoursArg > 0 ? hoursArg : 12;
    // A respawn delay measured before this run, used until the spotter measures one.
    const respawn = Number(arg('RESPAWN')) || undefined;
    const common = { account, hours, ...(served ? { served } : {}), ...(respawn ? { respawn } : {}) };
    const aheadArg = arg('AHEAD');
    if (aheadArg !== undefined) {
        const ahead = Number(aheadArg);
        if (!Number.isInteger(ahead) || ahead < 0) return { error: `AHEAD=${aheadArg} is not a row count` };
        if (!served) return { error: 'AHEAD needs FOR=<account>: the order is that account\'s' };
        const only = arg('SITE');
        if (only !== undefined && !isSpotSite(only)) return { error: `unknown SITE=${only}` };
        return { ...common, ahead, ...(only ? { site: only } : {}) };
    }
    const site = arg('SITE') ?? 'heroes-runite';
    if (!isSpotSite(site)) return { error: `unknown SITE=${site}` };
    return { ...common, site };
}

type LocDef = { op: (string | null)[] | null } | null;
/** The client's own loc table, read after the login loaded it. An id that the table does not hold gives null. */
async function clientLocDefs(): Promise<(locId: number) => LocDef> {
    const table = (await import(join(repoRoot, 'vendor', 'rs-sdk', 'server/webclient/src/config/LocType.ts'))).default as { numDefinitions: number; list: (id: number) => LocDef };
    return locId => Number.isInteger(locId) && locId >= 0 && locId < table.numDefinitions ? table.list(locId) : null;
}
type LocOp = Parameters<typeof installWatchOnlyGate>[1]['locOp'];
/**
 * The loc op text for the watch-only gate: the state's, else the config table's. The state does not list a loc that
 * the map holds one level up, such as the Coal Trucks log bridge (mine_log_balance1 at 2599,3477), and the gate
 * refuses an op with no text: live IrnBru ended twice at that bridge. The gate still refuses a gather op by its text.
 */
export const spotterLocOp = (shown: LocOp, def: (locId: number) => LocDef): LocOp =>
    (x, z, locId, optionIndex) => shown(x, z, locId, optionIndex) ?? (def(locId)?.op?.[optionIndex - 1] || null);

type Stop = () => string | null;

/** Watches `site` from `s` until `stop` gives a reason. Walks to the stand first. Returns the reason and the changes. */
async function watchSite(s: Session, account: string, site: SpotSiteKey, respawnArg: number | undefined, stop: Stop): Promise<{ end: string; changes: number }> {
    const watch = SITE_WATCH[site];
    const path = spotSitePath(site);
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
    const spotter = rockSpotter({ rocks: watch.rocks, isUp: watch.isUp, respawnTicks: carried ?? respawnArg, trackUnknown: true, seed });
    console.log(`SITE_SPOTTER ${JSON.stringify({ site, respawnTicks: carried ?? respawnArg ?? null, seed: seed?.rocks ?? null })}`);
    let lastWrite = 0, lastCheck = 0, changes = 0;
    for (;;) {
        const now = Date.now();
        if (now - lastCheck >= SPOT_END_CHECK_MS) {
            lastCheck = now;
            const end = stop();
            if (end) return { end, changes };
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
}

/**
 * The planned order of the served account: each plan stage's row and the text of its steps. Each run has its own order
 * (ironman-seeds.json, usePlanAccount in live-runner.ts). Live: with the default order, family-crest came 16 rows
 * before qp-morytania-chain, so the spotter for HaggisIron (crest 1 row after the Morytania chain) never went ahead.
 * A row that the runner holds for a later place stands at that place (contested-defer.ts heldOrder).
 */
export async function plannedOrder(served: string | undefined): Promise<OrderRow[]> {
    const { planStages, PLAN_ROWS, usePlanAccount } = await import('../ironman-live-run/plan-stages');
    if (served) usePlanAccount(served);
    return heldOrder(planStages().map(st => {
        const row = stageRow(st.id);
        const spec = PLAN_ROWS[row];
        return { row, steps: spec && 'steps' in spec ? spec.steps.map(step => step.text) : [] };
    }));
}

if (import.meta.main) {
    const args = spotterArgs(process.argv.slice(2));
    if ('error' in args) {
        console.log(`RESULT fail runite-spotter ${args.error}`);
        process.exit(2);
    }
    const { account, served, hours } = args;
    const startedAtMs = Date.now();
    const endAtMs = startedAtMs + hours * 3_600_000;
    // The spotter gains no XP, items or dialog by design: the 900-tick no-progress stop (core/src/bot/rules.ts) ended
    // live IrnBru spotter runs. Read at session open; a pool host scopes process.env per bot (core/src/host.ts).
    process.env.STALL_TICKS ??= '0';
    let stopped = '';
    const held: { s: Session | null } = { s: null };
    const open = async () => {
        if (held.s) return held.s;
        const session = await openBot(account, { onStop: async (_session, detail) => { stopped = String(detail); } });
        const locDef = await clientLocDefs();
        installWatchOnlyGate(session.client as unknown as Record<string, unknown>, { account, locOp: spotterLocOp(stateLocOp(() => session.sdk.getState() as never), locDef) });
        held.s = session;
        return session;
    };
    let changes = 0;
    let end = 'stop';
    try {
        if (args.ahead === undefined) {
            const site = args.site!;
            const session = await open();
            const r = await watchSite(session, account, site, args.respawn, () => stopped ? 'stop'
                : spotterEnd({ startedAtMs, nowMs: Date.now(), endAtMs, doneMtimeMs: spotDoneMtime(spotDonePath(site)), servedRow: served ? readStatusRow(served) : undefined, site }));
            changes = r.changes;
            end = r.end;
        } else {
            const ahead = args.ahead, only = args.site;
            const order = await plannedOrder(served);
            const current = () => (served ? currentRowOf(RUNNER_LIVE_DIR, served) : null);
            console.log(`SITE_SPOTTER_AHEAD ${JSON.stringify({ for: served, ahead, ...(only ? { site: only } : {}), rows: order.length, at: current() })}`);
            const onlyEnd = () => only
                ? spotterEnd({ startedAtMs, nowMs: Date.now(), endAtMs, doneMtimeMs: spotDoneMtime(spotDonePath(only)), servedRow: served ? readStatusRow(served) : undefined, site: only })
                : Date.now() >= endAtMs ? 'hours' : null;
            let lastLine = { at: current(), ms: Date.now() };
            for (;;) {
                // The session's stop monitor only exists while the spotter is logged in.
                if (stopped || (!held.s && hasStopFile(account))) break;
                const over = onlyEnd();
                if (over) { end = over; break; }
                const stop = only ? siteStop(order, current(), ahead, only) : nextSpotStop(order, current(), ahead);
                if (!stop) {
                    // Nothing near: log out (a spotter's ticks cost no board, but its slot and memory do) and look again.
                    if (held.s) { await settle([held.s], true, 'runite-spotter ahead: no site near'); held.s = null; }
                    const at = current();
                    if (aheadWaitLine(lastLine, at, Date.now())) {
                        console.log(`SITE_SPOTTER_WAIT ${JSON.stringify({ for: served, at })}`);
                        lastLine = { at, ms: Date.now() };
                    }
                    await Bun.sleep(AHEAD_POLL_MS);
                    continue;
                }
                console.log(`SITE_SPOTTER_STOP ${JSON.stringify({ ...stop, for: served })}`);
                const session = await open();
                const r = await watchSite(session, account, stop.site, args.respawn, () => stopped ? 'stop'
                    : onlyEnd() ?? (!only && rowPassed(order, current(), stop.row) ? 'passed' : null));
                changes += r.changes;
                if (r.end !== 'passed') { end = r.end; break; }
            }
        }
        const ok = held.s ? await settle([held.s], true, `runite-spotter changes=${changes} end=${end}`) : true;
        console.log(`RESULT ${ok ? 'ok' : 'fail'} runite-spotter ${[args.site && `site=${args.site}`, args.ahead !== undefined && `ahead=${args.ahead}`].filter(Boolean).join(' ')} changes=${changes} end=${end}${stopped ? ` stopped=${stopped}` : ''}`);
        if (!ok) process.exitCode = 1;
    } catch (err) {
        if (held.s) await settle([held.s], false, String(err));
        console.error(`RESULT fail runite-spotter ${String(err)}`);
        process.exitCode = 1;
    }
}
