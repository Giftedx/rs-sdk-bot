// A plan row whose resource another player holds does not stop an Iron Man run: the runner (live-runner.ts) plays a later
// row that does not need it, and looks at the site again at the next stage edge. The world feed census costs no
// logged-in tick (packages/core/src/site-census.ts), and a login that finds the rocks taken costs 348 ticks on each open
// board (live NotHaggis plan-40-rune-axe, both runite rocks held by two players for more than an hour).
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { writeAtomicFile } from '../../packages/core/src/atomic-file';
import { liveRoot } from '../../packages/core/src/practice-paths';
import { censusExclude, parseSiteToken, playersIn, readWorldRoster, RESOURCE_SITES, siteToken, type ResourceSite, type RosterRow } from '../../packages/core/src/site-census';
import { isSpotSite, SPOT_SITES } from '../../packages/core/src/spot-hold';
import { offlineWaitMs, parseWaitOffline } from '../../packages/core/src/wait-offline';
import { isLiveWorld, LIVE_TICK_MS } from '../../packages/core/src/websocket-proxy';
import { siteOfStep } from '../../packages/workers/src/gather/runite-spot';
import type { StageDef } from './stage-receipt';

/**
 * The sites that defer their row. A runite rock comes back after about 1,700 ticks, so a crowd takes the ore from each
 * login. A Shilo gem rock comes back within 200 ticks, so its row waits logged out (gateRerunLogin) and is not deferred.
 */
export const DEFER_SITES: ReadonlySet<ResourceSite> = new Set<ResourceSite>(['heroes-runite']);

/**
 * The rows that ironman-boards.json puts after the rune axe only for its speed. Each one plays with the axe that the
 * account holds: the server takes the best axe in the pack or worn, bronze to rune (woodcut.rs2 woodcutting_axe_checker),
 * and the worker withdraws the best banked axe. fletch-willow cuts Draynor willows (extra:fletch-willow-73-mithril
 * against extra:fletch-willow-73-rune). ranged-dragons cuts one magic log (extra:wc-magic-log-1-mithril), and
 * qp-frem-ikov-misc banks that log first. The order drops this need only while other players hold the rocks.
 */
export const SPEED_ONLY_REQUIRES: Readonly<Record<string, readonly string[]>> = {
    'fletch-willow': ['rune-axe'],
    'ranged-dragons': ['rune-axe'],
};

/**
 * The rows that cannot play without the row they name, where ironman-boards.json does not say so. The Yommi tree takes
 * only a rune axe (quest_legends.rs2 yommitree_adult), and the Legends prep without one stands at the runite rocks.
 */
export const HARD_REQUIRES: Readonly<Record<string, readonly string[]>> = { 'legends-quest': ['rune-axe'] };
/** True when no row of `order` stands before a row that HARD_REQUIRES gives it. */
export const hardNeedsMet = (order: readonly string[]): boolean => order.every((row, i) =>
    (HARD_REQUIRES[row] ?? []).every(need => order.indexOf(need) <= i));

/**
 * The rows that wait for a later place also when their site is free: `row` holds until `until` is the next row, once no
 * row of `after` is left to play. The rune axe costs the same ticks at each place, and each open board pays them, so with
 * the willows cut it goes behind the rows that close Ranged and Agility. Between those rows only the magic log rolls on
 * the axe (extra:wc-magic-log-1-mithril: 12 ticks more on average). The planner puts the axe 2,927 board ticks lower
 * before family-crest than right after fletch-willow, and the same before legends-quest; the earlier place leaves the
 * rows up to Legends for a deferral when other players hold the rocks.
 */
export const HOLD_ROWS: readonly { row: string; after: readonly string[]; until: string }[] = [
    { row: 'rune-axe', after: ['fletch-willow'], until: 'family-crest' },
];
/** True when the row at `at` waits and the row at `target` plays first. */
export function holdsRow(rows: readonly string[], at: number, target: number): boolean {
    const hold = HOLD_ROWS.find(h => h.row === rows[at]), later = rows.slice(at + 1);
    return !!hold && target > at && !hold.after.some(r => later.includes(r)) && rows.indexOf(hold.until, at + 1) > target;
}

/** The planned ticks from which a row is too long to go before a contested row that is at its place. */
export const DEFER_MAX_TICKS = 10_000;
/**
 * True when the contested row at `at` stands at its place and the row at `target` is a long grind (`ticks` gives the planned
 * ticks, undefined for a row with no price). The contested row then plays with logged-out waits: five live runs with the
 * rock watcher got their ore after 1 to 7 waits. Without this rule the rune axe and Legends' Quest went behind Runecraft and
 * Slayer in four live runs, and Prayer and Quest Points closed 110,000 ticks late. Before its HOLD_ROWS place a row still
 * defers past every row. The row also waits when `target` stands behind a row that HARD_REQUIRES gives it: that row (Legends'
 * Quest closes Prayer for HaggisNew) then waits for the ore and for `target` too, 21,700 board ticks for the Herblore wall.
 * A long `target` that stands before the first such row goes first: that row keeps its place, and the crowd has the time of
 * `target` to leave (the Morytania quests before Legends' Quest).
 */
export function waitsOutCrowd(rows: readonly string[], at: number, target: number, ticks: (row: string) => number | undefined): boolean {
    const hold = HOLD_ROWS.find(h => h.row === rows[at]);
    if (hold && rows.indexOf(hold.until, at + 1) >= target) return false;
    const user = rows.findIndex((r, i) => i > at && HARD_REQUIRES[r]?.includes(rows[at]!));
    if (user >= 0) return user < target;
    return (ticks(rows[target]!) ?? Infinity) >= DEFER_MAX_TICKS;
}

/** `order` as the runner plays it when no other player holds a site: each HOLD_ROWS row stands right before its `until`. */
export function heldOrder<T extends { readonly row: string }>(order: readonly T[]): T[] {
    const out = [...order];
    for (const hold of HOLD_ROWS) {
        const at = out.findIndex(r => r.row === hold.row), until = out.findIndex(r => r.row === hold.until);
        if (at < 0 || until <= at) continue;
        const [row] = out.splice(at, 1);
        out.splice(until - 1, 0, row!);
    }
    return out;
}

/**
 * The stage that the run started last, when it has not passed: a new release, a stop or a fault ended it part-way. A restart
 * plays it before a contested row, because the account stands at its place with its kit, and the contested row is a trip
 * away and back (live NotHaggis: 571 ticks between the two steps of fletch-willow).
 */
export function partWayStage(records: Readonly<Record<string, { status: string; startedAt?: string }>>): string | null {
    let last: { id: string; at: number } | null = null;
    for (const [id, r] of Object.entries(records)) {
        const at = Date.parse(r.startedAt ?? '');
        if (Number.isFinite(at) && (!last || at > last.at)) last = { id, at };
    }
    return last && records[last.id]!.status !== 'passed' ? last.id : null;
}

/** Set for a stage that the runner can defer: its lost respawn races end the stage (leavesLostRace, plan-row-live.ts). */
export const DEFER_SITE_ENV = 'IRONMAN_DEFER_SITE';
/**
 * The logged-out waits at a lost site before its row is deferred. The account stands at the rock then: a wait costs the
 * relog and a look, about 9 ticks, and the trip back costs about 250 (live Haggisnt: 296 ticks for a visit with no ore).
 * Five live runs got their ore after 1 to 7 waits.
 */
export const WAITS_BEFORE_DEFER = 7;
/** True when a deferrable row leaves its lost site after `waits` logged-out waits there. */
export const leavesLostRace = (deferSite: string | undefined, lostSite: ResourceSite | null, waits: number): boolean =>
    lostSite !== null && deferSite === lostSite && waits >= WAITS_BEFORE_DEFER;
/** The text of the stage failure that defers the row. It is not a fault and does not count as a repeat. */
export const ROW_CONTESTED = 'PLAN_ROW_CONTESTED';
export const rowContestedError = (stage: string, site: ResourceSite): Error => Error(`${ROW_CONTESTED} ${stage} ${siteToken(site)}`);
export const isRowContested = (text: string): boolean => new RegExp(`Stage failed: ${ROW_CONTESTED} `).test(text);

/** The site that defers a row with these steps, or null. */
export function deferSiteOf(steps: readonly string[]): ResourceSite | null {
    for (const step of steps) {
        const site = siteOfStep(step);
        if (site && DEFER_SITES.has(site)) return site;
    }
    return null;
}

/**
 * The place in `rows` of the row to play before the contested row at `at`: the first later row that `plays` accepts.
 * `plays` is false for an order in which a row lacks what it requires. `before` holds the rows played already and `after`
 * the rows that this run does not play. -1 when no row can go first. The nearest row keeps the order in which the rows
 * collect items for each other; the row with the lowest planned total (Witch's Potion, 23 rows ahead) saves 539 of
 * 2,705,974 board ticks for NotHaggis.
 */
export function deferTarget(
    rows: readonly string[], at: number, plays: (order: string[]) => boolean,
    o: { before?: readonly string[]; after?: readonly string[] } = {},
): number {
    for (let i = at + 1; i < rows.length; i++) {
        if (plays([...(o.before ?? []), ...rows.slice(0, at), rows[i]!, ...rows.slice(at, i), ...rows.slice(i + 1), ...(o.after ?? [])])) return i;
    }
    return -1;
}

/**
 * `stage` with the outputs that hold while the stages of `waiting` have not played. The outputs of a planned stage are
 * cumulative (plan-stages.ts planStages): its quest points and its 99s include those of every stage planned before it.
 * So a stage that goes before a deferred one must not ask for what the deferred one adds. `stages` is the planned order.
 */
export function withoutWaiting(stage: StageDef, stages: readonly StageDef[], waiting: readonly StageDef[]): StageDef {
    const at = stages.indexOf(stage), late = new Set(waiting);
    let qp = 0;
    const skills = new Set<string>();
    for (let i = 1; i < at; i++) {
        if (!late.has(stages[i]!)) continue;
        const before = stages[i - 1]!.outputs, after = stages[i]!.outputs;
        qp += (after.qpAtLeast ?? 0) - (before.qpAtLeast ?? 0);
        for (const s of after.skillsAt99 ?? []) if (!before.skillsAt99?.includes(s)) skills.add(s);
    }
    if (!qp && !skills.size) return stage;
    const { outputs } = stage;
    return { ...stage, outputs: {
        ...outputs,
        ...(outputs.qpAtLeast !== undefined ? { qpAtLeast: outputs.qpAtLeast - qp } : {}),
        ...(outputs.skillsAt99 ? { skillsAt99: outputs.skillsAt99.filter(s => !skills.has(s)) } : {}),
    } };
}

/**
 * The outputs of a stage that goes before a waiting one, for the module that plays it. run-module.ts finds its stage again
 * in the planned order and judges it before the runner does, so it needs the same outputs as the runner.
 */
export const STAGE_OUTPUTS_ENV = 'IRONMAN_STAGE_OUTPUTS';
/** The value of STAGE_OUTPUTS_ENV: undefined for a stage that keeps its planned outputs. */
export const stageOutputsEnv = (stage: StageDef, planned: StageDef): string | undefined =>
    stage === planned ? undefined : JSON.stringify({ stage: stage.id, outputs: stage.outputs });
/** `planned` with the outputs that the runner set for this stage id, else as planned. */
export function withEnvOutputs(planned: StageDef, value: string | undefined): StageDef {
    if (!value) return planned;
    const set = JSON.parse(value) as { stage: string; outputs: StageDef['outputs'] };
    return set.stage === planned.id ? { ...planned, outputs: set.outputs } : planned;
}

/** One look at a site: the other players there and the rows of the roster, or why the feed gave no roster. */
export type SiteLook = { players: string[]; rows: number } | { error: string };

/**
 * Reads the world feed once; null when the world is not live, so the row plays as planned. A roster with no row is a feed
 * fault, because the live world always holds players. The read ends after `timeoutMs`: a carried session can be logged in.
 */
export async function lookAtSite(o: {
    site: ResourceSite; account: string; server: string | undefined; owned: (server: string) => Iterable<string>;
    read?: () => Promise<RosterRow[]>; timeoutMs?: number;
}): Promise<SiteLook | null> {
    if (!isLiveWorld(o.server)) return null;
    try {
        const roster = await (o.read ?? (() => readWorldRoster(o.timeoutMs ?? LOOK_TIMEOUT_MS)))();
        if (!roster.length) return { error: 'empty roster' };
        return { players: playersIn(roster, RESOURCE_SITES[o.site], censusExclude({ site: o.site, account: o.account, owned: o.owned(o.server!) })), rows: roster.length };
    } catch (e) {
        return { error: String(e instanceof Error ? e.message : e) };
    }
}
/** The longest read of one look. A read takes about 4 seconds. */
export const LOOK_TIMEOUT_MS = 10_000;

/** What the runs know of a site. Times are wall-clock milliseconds. */
export interface SiteMemory {
    /** The last look with other players, or the last lost race, and the players of the last look that saw any. */
    heldAt?: number; players?: string[];
    /** The first look that saw no player after `heldAt`. */
    emptySince?: number;
    /** After a lost race: the end of the worker's wait_offline. It is the full respawn delay when nobody saw the ore go. */
    waitUntil?: number;
}
export type SiteVerdict = { defer: boolean; why: 'players' | 'respawn' | 'held-before' | 'feed-error' | 'free' | 'feed-error-no-crowd'; memory: SiteMemory };

/** A crowd older than this does not hold a site. The longest planned row (qp-frem-ikov-misc, 15,497 ticks) is 1.7 hours. */
export const CROWD_MEMORY_MS = 4 * 3600_000;
/** The full respawn delay of the site: the player count only shortens it (spot-hold.ts SPOT_SITES). */
export const siteRespawnMs = (site: ResourceSite): number => (isSpotSite(site) ? SPOT_SITES[site].respawnTicks : SPOT_SITES['heroes-runite'].respawnTicks) * LIVE_TICK_MS;

/**
 * Whether the row of a site waits after `look`. Players come back to a runite rock at each respawn, so one empty look after
 * a crowd proves nothing: the site is free when two looks at least one respawn apart, and each look between them, saw no
 * other player. A lost race holds the site until its wait ends. A feed fault defers beside a remembered crowd.
 */
export function judgeSite(memory: SiteMemory, look: SiteLook, nowMs: number, respawnMs: number): SiteVerdict {
    if ('players' in look && look.players.length) {
        const { emptySince: _, ...rest } = memory;
        return { defer: true, why: 'players', memory: { ...rest, heldAt: nowMs, players: look.players } };
    }
    const held = memory.heldAt !== undefined && nowMs - memory.heldAt < CROWD_MEMORY_MS;
    const next: SiteMemory = 'players' in look && held ? { ...memory, emptySince: memory.emptySince ?? nowMs } : memory;
    if (memory.waitUntil !== undefined && nowMs < memory.waitUntil) return { defer: true, why: 'respawn', memory: next };
    if ('error' in look) return held ? { defer: true, why: 'feed-error', memory: next } : { defer: false, why: 'feed-error-no-crowd', memory: next };
    if (held && nowMs - next.emptySince! < respawnMs) return { defer: true, why: 'held-before', memory: next };
    return { defer: false, why: 'free', memory: {} };
}

/** The memory after a lost race. `text` is the output of the stage (rune-axe.ts RUNITE_PLAYERS and wait_offline lines). */
export function afterLostRace(memory: SiteMemory, text: string, site: ResourceSite, nowMs: number): SiteMemory {
    const line = text.split('\n').filter(l => /^RESULT fail /.test(l) && parseSiteToken(l) === site).at(-1);
    const ticks = line ? parseWaitOffline(line) : null;
    const names = [...(text.match(/^RUNITE_PLAYERS (\[.*\])\s*$/m)?.[1] ?? '').matchAll(/"name":"([^"]+)"/g)].map(m => m[1]!);
    const { emptySince: _, ...rest } = memory;
    return { ...rest, heldAt: nowMs, ...(names.length ? { players: names } : {}), waitUntil: nowMs + (ticks === null ? siteRespawnMs(site) : offlineWaitMs(ticks)) };
}

/** The memory of every deferred site, one file for all runs of this machine. It stays through a runner restart. */
export const siteMemoryPath = (base?: string): string => join(liveRoot(base), 'contested-sites.json');
function readSites(path: string): Record<string, SiteMemory> {
    try {
        const all: unknown = JSON.parse(readFileSync(path, 'utf8'));
        return all && typeof all === 'object' && !Array.isArray(all) ? all as Record<string, SiteMemory> : {};
    } catch {
        return {};
    }
}
export const readSiteMemory = (site: ResourceSite, path = siteMemoryPath()): SiteMemory => readSites(path)[site] ?? {};
/** A failed write only loses the memory, so it does not stop a run. */
export function writeSiteMemory(site: ResourceSite, memory: SiteMemory, path = siteMemoryPath()): void {
    try {
        writeAtomicFile(path, `${JSON.stringify({ ...readSites(path), [site]: memory })}\n`, { ensureDir: true });
    } catch (e) {
        console.log(`[live-runner] SITE_MEMORY_WRITE_FAILED ${String(e)}`);
    }
}

/**
 * The look of the runner before a row that needs `site`: true defers the row. It reads the feed a second time after a
 * fault, only when the row would play. Each read and the verdict go to the log. False on a world that is not live.
 */
export async function siteDefers(o: Parameters<typeof lookAtSite>[0] & {
    stage: string; now?: () => number; path?: string; log?: (line: string) => void;
    /** False for one read only: a carried session is logged in, and each read costs its ticks. */
    readAgain?: boolean;
}): Promise<boolean> {
    const now = o.now ?? Date.now, log = o.log ?? (l => console.log(l));
    for (let read = 1; ; read++) {
        const look = await lookAtSite(o);
        if (!look) return false;
        const { defer, why, memory } = judgeSite(readSiteMemory(o.site, o.path), look, now(), siteRespawnMs(o.site));
        writeSiteMemory(o.site, memory, o.path);
        log(`[live-runner] SITE_LOOK ${JSON.stringify({ stage: o.stage, site: o.site, read, ...look, defer, why, memory })}`);
        if (defer || !('error' in look) || read === 2 || o.readAgain === false) return defer;
    }
}

/** A logged-out wait at a contested site: the stage, the RESULT line that asked for it and the time that its rest ends. */
export interface SiteWait { stage: string; result: string; untilMs: number }
const siteWaitPath = (account: string, root: string) => join(root, 'site-wait', `${account.toLowerCase()}.json`);
/**
 * Records the wait, so a new runner process goes on with it. A release that lands in the wait ends the process, and the
 * row starts again from its first step: without the record its login skips the rest of the wait and the site census.
 */
export function writeSiteWait(account: string, wait: SiteWait, root = liveRoot()): void {
    const path = siteWaitPath(account, root);
    mkdirSync(dirname(path), { recursive: true });
    writeAtomicFile(path, JSON.stringify(wait));
}
export const clearSiteWait = (account: string, root = liveRoot()): void => rmSync(siteWaitPath(account, root), { force: true });
/** The wait that an ended process left for this stage; null for another stage, a result with no site, or no record. */
export function readSiteWait(account: string, stage: string, root = liveRoot()): SiteWait | null {
    try {
        const w = JSON.parse(readFileSync(siteWaitPath(account, root), 'utf8')) as SiteWait;
        return w.stage === stage && parseSiteToken(w.result) && Number.isFinite(w.untilMs) ? w : null;
    } catch { return null; }
}
