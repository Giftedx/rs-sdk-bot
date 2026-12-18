// Plans the slow walks that live bots planned again, in the background, so their legs are in the shared leg store
// (packages/core/src/leg-cache.ts) before a bot walks them. A cold plan costs a live walk 10 to 92 s (56 WALK_NO_ROUTE
// lines over 10 s in one day, 16 over 45 s); the same trip planned again in a new process with the store from the
// first takes 7.4 s against 107 s.
// Usage: bun tools/route-prewarm.ts [--logs <dir>] [--hours 24] [--min-ms 5000] [--budget-ms 1200000] [--store <file>] [--root <checkout for status rows>] [--ironman] [--force] [--dry]
// live-update (packages/fleet/src/live-update/reload.ts) starts it after an update that changes route code.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { freemem, setPriority } from 'node:os';
import { basename, join, resolve } from 'node:path';
import type { Account, Tile } from '../packages/core/src/world';
import { statusReadDirs } from '../packages/core/src/practice-paths';
import { PLAN_CACHE_NEAR_TILES } from '../packages/core/src/plan-cache';
import { PLACE_HUBS } from './ironman-travel';
import { listStageLogFiles, stageLogsRoot } from '../scripts/ironman-live-run/stage-logs';

const root = resolve(import.meta.dir, '..');
export const PREWARM_FREE_GB = 7; // FREE_FLOOR_GB (4) plus one route world (about 2.5 GB) and a margin
export const DEFAULT_PREWARM_WALK_BUDGET_MS = 25_000;
export const DEFAULT_PREWARM_PACE_MS = 500;
export const DEFAULT_PREWARM_BACKOFF_MS = 2_000;
export const MAX_PREWARM_BACKOFF_MS = 15_000;
// stock: false when the live search had no bank stock (a quest sweep plans without one); a prewarm plans the same search,
// so the route service keeps the plan under the key the live walk asks for (plan-cache.ts planCacheKey).
// row: the place of the walk's row in the rows the account runs next; -1 for the walk from the logout tile to the next
// row's first goal (collectPrewarmWalks `from`).
export type SlowWalk = { bot: string; from: Tile; to: Tile; ms: number; stock?: false; row?: number };
export type RouteHealthSample = {
    liveInFlight?: number;
    liveQueueDepth?: number;
    planInFlight?: number;
    queryInFlight?: number;
    queueDepth?: number;
};

/** Returns true when live bots have active or queued work in route-service so prewarm should yield. */
export function shouldYieldToLiveTraffic(health: RouteHealthSample | null): boolean {
    if (!health) return false;
    if (typeof health.liveInFlight === 'number' || typeof health.liveQueueDepth === 'number') {
        return (health.liveInFlight ?? 0) > 0 || (health.liveQueueDepth ?? 0) > 0;
    }
    return (health.planInFlight ?? 0) > 0 || (health.queryInFlight ?? 0) > 0 || (health.queueDepth ?? 0) > 0;
}

/** Backs off exponentially while route-service reports live bot load, stopping once idle or deadline passes. */
export async function waitForRouteServiceIdle(
    checkHealth: () => Promise<RouteHealthSample | null>,
    opts: {
        deadlineMs: number;
        baseBackoffMs?: number;
        maxBackoffMs?: number;
        now?: () => number;
        sleep?: (ms: number) => Promise<void>;
    },
): Promise<{ ready: boolean; yields: number }> {
    const now = opts.now ?? Date.now;
    const sleep = opts.sleep ?? (ms => Bun.sleep(ms));
    const base = Math.max(10, opts.baseBackoffMs ?? DEFAULT_PREWARM_BACKOFF_MS);
    const max = Math.max(base, opts.maxBackoffMs ?? MAX_PREWARM_BACKOFF_MS);
    let backoff = base;
    let yields = 0;
    for (;;) {
        const left = opts.deadlineMs - now();
        if (left <= 0) return { ready: false, yields };
        const health = await checkHealth().catch(() => null);
        if (!shouldYieldToLiveTraffic(health)) return { ready: true, yields };
        yields++;
        const waitMs = Math.min(backoff, left);
        if (waitMs <= 0) return { ready: false, yields };
        await sleep(waitMs);
        backoff = Math.min(max, backoff * 2);
    }
}

const LINE = /(?:^|\s)(WALK_NO_ROUTE|WALK_PLAN_SLOW) (\{.*\})\s*$/;
// A live wait line logged before route-plan.ts named the stock: the sweep line after it shows a search with no stock.
const STOCKLESS_NEXT = /^(?:QUEST_SWEEP_SPELL|QUEST_WALK_MULTIMODAL_SKIP|QUEST_WALK_MULTIMODAL) /;
function searchStock(lines: readonly string[], i: number, d: { stock?: unknown; reason?: unknown }, to: Tile): false | undefined {
    if (d.stock === false) return false;
    if (d.stock === true || d.reason !== 'live wait limit') return undefined;
    const goal = `"to":{"x":${to.x},"z":${to.z}`;
    for (const next of lines.slice(i + 1, i + 4)) if (STOCKLESS_NEXT.test(next) && next.includes(goal)) return false;
    return undefined;
}
const tile = (t: unknown): t is Tile => !!t && typeof t === 'object' && ['x', 'z', 'level'].every(k => Number.isSafeInteger((t as Record<string, unknown>)[k]));
// The walks of one bot log that took at least `minMs` to plan, the slowest first, one row for each start and goal.
export function slowWalks(text: string, bot: string, minMs: number): SlowWalk[] {
    const best = new Map<string, SlowWalk>();
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        const m = line.match(LINE);
        if (!m) continue;
        let d: { from?: unknown; to?: unknown; ms?: unknown; stock?: unknown; reason?: unknown };
        try { d = JSON.parse(m[2]!); } catch { continue; }
        if (!tile(d.from) || !tile(d.to) || typeof d.ms !== 'number' || d.ms < minMs) continue;
        const stock = searchStock(lines, i, d, d.to);
        const key = `${d.from.level},${d.from.x},${d.from.z}>${d.to.level},${d.to.x},${d.to.z}${stock === false ? '|nostock' : ''}`, old = best.get(key);
        if (!old || old.ms < d.ms) best.set(key, { bot, from: d.from, to: d.to, ms: d.ms, ...(stock === false ? { stock } : {}) });
    }
    return [...best.values()].sort((a, b) => b.ms - a.ms);
}

const WALK_LINE = /(?:^|\s)((?:WALK|QUEST_SWEEP|QUEST_WALK)_[A-Z_]+|QUEST_TELEPORT(?:_WALK)?|QUEST_CORRIDOR_ROUTE) (\{.*\})\s*$/;
/** The goal of the first walk line of a stage run, and `stock: false` when that search had no bank stock. */
export function firstWalk(text: string): { to: Tile; stock?: false } | null {
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
        const m = lines[i]!.match(WALK_LINE);
        if (!m) continue;
        let d: { from?: unknown; to?: unknown; stock?: unknown; reason?: unknown };
        try { d = JSON.parse(m[2]!); } catch { continue; }
        if (!tile(d.from) || !tile(d.to)) continue;
        const stock = STOCKLESS_NEXT.test(`${m[1]} `) ? false : searchStock(lines, i, d, d.to);
        return { to: d.to, ...(stock === false ? { stock } : {}) };
    }
    return null;
}

/** The tile of the account's status row: where it logged out, and where its next session starts. */
export function statusPos(bot: string, dirs: readonly string[]): Tile | null {
    for (const dir of dirs) {
        try {
            const pos = JSON.parse(readFileSync(join(dir, `${bot}.json`), 'utf8')).pos;
            return tile(pos) ? { x: pos.x, z: pos.z, level: pos.level } : null;
        } catch { /* the next status directory */ }
    }
    return null;
}

export const IRONMAN_SEED_BOT = 'ironman-seed';
export const IRONMAN_EXTRA_HUBS: Readonly<Record<string, Tile>> = {
    'wizards-tower': { x: 3109, z: 3167, level: 0 },
    'gnome-stronghold': { x: 2461, z: 3382, level: 0 },
    'seers': { x: 2727, z: 3492, level: 0 },
    'lighthouse-bridge': { x: 2599, z: 3608, level: 0 },
    'port-sarim': { x: 3012, z: 3259, level: 0 },
    'taverley': { x: 2925, z: 3487, level: 0 },
};
export const IRONMAN_SEED_HUBS: Readonly<Record<string, Tile>> = {
    ...PLACE_HUBS,
    ...IRONMAN_EXTRA_HUBS,
};
export const IRONMAN_SEED_LEGS: ReadonlyArray<readonly [string, string]> = [
    ['ardougne', 'falador'],
    ['falador', 'ardougne'],
    ['falador', 'lumbridge'],
    ['lumbridge', 'falador'],
    ['wizards-tower', 'ardougne'],
    ['ardougne', 'wizards-tower'],
    ['gnome-stronghold', 'ardougne'],
    ['ardougne', 'gnome-stronghold'],
    ['draynor', 'varrock'],
    ['varrock', 'draynor'],
    ['draynor', 'falador'],
    ['falador', 'draynor'],
    ['draynor', 'catherby'],
    ['catherby', 'draynor'],
    ['lumbridge', 'draynor'],
    ['draynor', 'lumbridge'],
    ['lumbridge', 'varrock'],
    ['varrock', 'lumbridge'],
    ['lumbridge', 'al-kharid'],
    ['al-kharid', 'lumbridge'],
    ['lumbridge', 'wizards-tower'],
    ['wizards-tower', 'lumbridge'],
    ['varrock', 'edgeville'],
    ['edgeville', 'varrock'],
    ['varrock', 'falador'],
    ['falador', 'varrock'],
    ['falador', 'catherby'],
    ['catherby', 'falador'],
    ['catherby', 'ardougne'],
    ['ardougne', 'catherby'],
    ['ardougne', 'yanille'],
    ['yanille', 'ardougne'],
    ['ardougne', 'fremennik'],
    ['fremennik', 'ardougne'],
    ['ardougne', 'karamja'],
    ['karamja', 'ardougne'],
    ['karamja', 'shilo'],
    ['shilo', 'karamja'],
    ['lighthouse-bridge', 'seers'],
    ['seers', 'lighthouse-bridge'],
    ['fremennik', 'seers'],
    ['seers', 'fremennik'],
    ['seers', 'catherby'],
    ['catherby', 'seers'],
    ['seers', 'ardougne'],
    ['ardougne', 'seers'],
    ['port-sarim', 'falador'],
    ['falador', 'port-sarim'],
    ['port-sarim', 'yanille'],
    ['yanille', 'port-sarim'],
    ['taverley', 'falador'],
    ['falador', 'taverley'],
    ['taverley', 'catherby'],
    ['catherby', 'taverley'],
];

const walkKey = (from: Tile, to: Tile, stock?: false): string => `${from.level},${from.x},${from.z}>${to.level},${to.x},${to.z}${stock === false ? '|nostock' : ''}`;

/** Builds deduped Ironman hub and slow-leg seed walks so cold leg stores never start empty. */
export function ironmanSeedWalks(bot = IRONMAN_SEED_BOT): SlowWalk[] {
    const seen = new Set<string>();
    const out: SlowWalk[] = [];
    for (const [fromHub, toHub] of IRONMAN_SEED_LEGS) {
        const from = IRONMAN_SEED_HUBS[fromHub];
        const to = IRONMAN_SEED_HUBS[toHub];
        if (!from || !to) continue;
        const key = walkKey(from, to);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ bot, from, to, ms: 0 });
    }
    return out;
}

// An Ironman stage log (.practice/ironman-live-run/logs/<account>/plan-*.log, or the shared logs/plan-*.log of earlier
// runs, scripts/ironman-live-run/stage-logs.ts) is named for its stage, and each run of the stage
// appends a START line that names its account, whose status gives the walk its skills, quests and bank. The walks of a
// run belong to the account on the START line above them; a log with no START line (a fleet bot log) is named for its bot.
const STAGE_ACCOUNT = /\bSTART (\S+) account=([A-Za-z0-9_]+)/;
export function logRuns(text: string, file: string): { account: string; stage?: string; text: string }[] {
    const runs: { account: string; stage?: string; lines: string[] }[] = [{ account: basename(file, '.log'), lines: [] }];
    for (const line of text.split(/\r?\n/)) {
        const m = line.match(STAGE_ACCOUNT);
        if (m) runs.push({ account: m[2]!, stage: m[1], lines: [] });
        else runs[runs.length - 1]!.lines.push(line);
    }
    return runs.filter(r => r.lines.length > 0).map(r => ({ account: r.account, ...(r.stage ? { stage: r.stage } : {}), text: r.lines.join('\n') }));
}

/** The planner row of an Ironman stage id: plan-22-dragon-slayer -> dragon-slayer. Stage numbers differ between runs. */
export function stageRow(stage: string | undefined): string | undefined {
    return stage?.replace(/^(?:plan|manual)-\d+[a-z]?-/, '');
}

// The fleet bot logs and the Ironman stage logs: the Ironman run walks only in the second.
export const DEFAULT_PREWARM_LOG_DIRS = [join(root, '.practice', 'swarm-logs'), stageLogsRoot(join(root, '.practice', 'ironman-live-run'))];

// The logs of a folder and of its account folders (the Ironman stage logs of each account). `name` is the file name:
// a log with no START line counts for the bot it names.
const logFiles = (dir: string): { path: string; name: string; mtimeMs: number }[] =>
    listStageLogFiles(dir, { match: f => f.endsWith('.log') && !f.startsWith('host-') }).map(f => ({ ...f, name: basename(f.path) }));

/** The time of the newest log in `dirs`, or 0 with none. */
export function newestLogMs(dirs: readonly string[]): number {
    return Math.max(0, ...dirs.flatMap(d => logFiles(d).map(f => f.mtimeMs)));
}

// A prewarm is current when it ran on this HEAD after the newest log: a live run on the same HEAD logs new slow walks.
export function prewarmCurrent(stamp: { head?: string; at?: number } | null, head: string, newestLog: number): boolean {
    return !!stamp && stamp.head === head && typeof stamp.at === 'number' && stamp.at >= newestLog;
}

// The window of each log folder ends at its newest log, not at the clock: the Ironman account waits offline between
// runs (logged-out time counts on no board), and the walks of its last run are the ones its next run walks again.
/** Collects slow walks from recent logs, seeding Ironman hub legs when `--ironman` is set or logs have none. */
export function collectPrewarmWalks(opts: {
    logsDir: string | readonly string[];
    hours: number;
    minMs: number;
    ironman?: boolean;
    /** Only these accounts' walks, plus the walks of `rows`. */
    bots?: readonly string[];
    /**
     * Planner rows the account runs next, in order: their walks from any account's stage logs, at any age, the first
     * row's first. A stage run of another row gives no walk, not even the account's own: live HaggisIron's prewarm before
     * plan-24 spent about 230 s of its 300 s on 25 walks of rows it had passed (Dragon Slayer, Dig Site, The Knight's
     * Sword), 7 of its 8 failed walks among them, and ran out before the last Shilo Village walk.
     */
    rows?: readonly string[];
    /** Plan every walk for this account: a plan is searched for one account's skills and bank. */
    as?: string;
    /**
     * The tile the next session starts on (the logout tile). The walk from it to the first goal of each past run of the
     * first row goes first: a route plan keyed on that start (plan-cache.ts planCacheKey) is ready at login. Live stage
     * runs that started with a login waited for that first plan in 45 of 85 runs, 391.6 s in all.
     */
    from?: Tile;
}): SlowWalk[] {
    const best = new Map<string, SlowWalk>();
    const only = opts.bots?.length ? new Set(opts.bots.map(b => b.toLowerCase())) : null;
    const rowOrder = opts.rows ?? [];
    const rows = rowOrder.length ? new Set(rowOrder) : null;
    for (const dir of typeof opts.logsDir === 'string' ? [opts.logsDir] : opts.logsDir) {
        const files = logFiles(dir);
        const since = Math.max(0, ...files.map(f => f.mtimeMs)) - opts.hours * 3_600_000;
        for (const { path: p, name: f, mtimeMs } of files) {
            const recent = mtimeMs >= since;
            if (!recent && !rows) continue;
            for (const run of logRuns(readFileSync(p, 'utf8'), f)) {
                const rowAt = rows && run.stage ? rowOrder.indexOf(stageRow(run.stage) ?? '') : -1;
                const rowHit = rowAt >= 0;
                if (!recent && !rowHit) continue;
                if (rows && run.stage && !rowHit) continue;
                const first = opts.from && rowAt === 0 ? firstWalk(run.text) : null;
                if (first && opts.from && (first.to.x !== opts.from.x || first.to.z !== opts.from.z || first.to.level !== opts.from.level)) {
                    const w: SlowWalk = { bot: opts.as ?? run.account, from: opts.from, to: first.to, ms: 0, row: -1, ...(first.stock === false ? { stock: false as const } : {}) };
                    const key = walkKey(w.from, w.to, w.stock);
                    if (!best.has(key)) best.set(key, w);
                }
                for (const found of slowWalks(run.text, run.account, opts.minMs)) {
                    if (only && !only.has(found.bot.toLowerCase()) && !rowHit) continue;
                    const named = opts.as ? { ...found, bot: opts.as } : found;
                    const w = rowHit ? { ...named, row: Math.min(rowAt, best.get(walkKey(named.from, named.to, named.stock))?.row ?? rowAt) } : named;
                    const key = walkKey(w.from, w.to, w.stock);
                    const old = best.get(key);
                    if (!old || old.ms < w.ms) best.set(key, w);
                    else if (w.row !== undefined && (old.row === undefined || w.row < old.row)) best.set(key, { ...old, row: w.row });
                }
            }
        }
    }
    if (opts.ironman || best.size === 0) {
        for (const seed of ironmanSeedWalks()) {
            const key = walkKey(seed.from, seed.to);
            if (!best.has(key)) best.set(key, seed);
        }
    }
    // The next row's walks first: a prewarm that runs out of budget leaves the later rows cold.
    return dropNearStarts([...best.values()].sort((a, b) => (a.row ?? Infinity) - (b.row ?? Infinity) || b.ms - a.ms));
}

/**
 * The walks less each walk whose plan an earlier one gives: the same account, goal and stock, from a start on the same
 * level at most PLAN_CACHE_NEAR_TILES away. The route service answers such a trip with the earlier walk's plan
 * (plan-cache.ts), so the prewarm budget goes to another goal.
 */
export function dropNearStarts(walks: readonly SlowWalk[]): SlowWalk[] {
    const kept: SlowWalk[] = [];
    const goal = (w: SlowWalk) => `${w.bot}|${w.to.level},${w.to.x},${w.to.z}${w.stock === false ? '|nostock' : ''}`;
    const byGoal = new Map<string, SlowWalk[]>();
    for (const w of walks) {
        const same = byGoal.get(goal(w)) ?? [];
        if (same.some(k => k.from.level === w.from.level && Math.max(Math.abs(k.from.x - w.from.x), Math.abs(k.from.z - w.from.z)) <= PLAN_CACHE_NEAR_TILES)) continue;
        kept.push(w);
        byGoal.set(goal(w), [...same, w]);
    }
    return kept;
}

/** Fallback Account profile for Ironman seed walks when no live status snapshot exists yet. */
export function defaultIronmanSeedAccount(): Account {
    return {
        skills: {},
        baseSkills: {},
        combatLevel: 3,
        varps: {},
        items: [],
        coins: 1000,
        unlocks: [],
        questStages: {},
    };
}

// An account for the route search from a bot's status row, as the live walk builds it (door-policy.ts accountForSdk):
// levels, combat level, pack and worn items, the guild facts, and the `complete:<varp>` unlock of each quest the quest
// list shows complete. The route service keeps a plan under the account's route rights (plan-cache.ts planCacheKey),
// so a prewarm with fewer unlocks plans a trip that the live walk never asks for.
export async function statusAccount(bot: string, dirs: readonly string[]) {
    const [{ accountFromState }, { questListUnlocks }] = await Promise.all([
        import('../packages/core/src/door-policy'), import('../packages/core/src/guild-facts'),
    ]);
    for (const dir of dirs) {
        try {
            const st = JSON.parse(readFileSync(join(dir, `${bot}.json`), 'utf8'));
            const skills = (st.skills ?? []).map((s: { name: string; level: number; currentLevel?: number }) => ({ name: s.name, level: s.currentLevel ?? s.level, baseLevel: s.level }));
            const equipment = Array.isArray(st.equipment) && st.equipmentObserved !== false ? st.equipment : undefined;
            const player = Number.isSafeInteger(st.combat) ? { combatLevel: st.combat } : undefined;
            const acct = accountFromState({ skills, inventory: st.inventory ?? [], equipment, player });
            // The quest stages, varps and unlocks the session observed (status.ts guildFacts, as accountForSdk adds them).
            const facts = st.guildFacts && typeof st.guildFacts === 'object' ? st.guildFacts : {};
            const unlocks = [...(Array.isArray(facts.unlocks) ? facts.unlocks : []), ...questListUnlocks(Array.isArray(st.quests) ? st.quests : [])];
            return { ...acct, ...facts, unlocks };
        } catch { /* the next status directory */ }
    }
    return null;
}

export async function resolvePrewarmAccount(bot: string, dirs: readonly string[]): Promise<Account | null> {
    const direct = await statusAccount(bot, dirs);
    if (direct) return direct;
    if (bot === IRONMAN_SEED_BOT) {
        return (await statusAccount('IronHaggis', dirs)) ?? defaultIronmanSeedAccount();
    }
    return null;
}

if (import.meta.main) {
    if (process.argv.slice(2).some(a => a === '--help' || a === '-h')) {
        console.log('Usage: bun tools/route-prewarm.ts [--logs <dir>] [--hours 24] [--min-ms 5000] [--budget-ms 1200000] [--walk-budget-ms 25000] [--pace-ms 500] [--store <file>] [--root <checkout>] [--bot <account>] [--rows <row,...>] [--ironman] [--force] [--dry]');
        process.exit(0);
    }
    const arg = (name: string, d: string) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] ?? d : d; };
    const logs = process.argv.includes('--logs') ? [resolve(arg('--logs', ''))] : DEFAULT_PREWARM_LOG_DIRS, hours = Number(arg('--hours', '24'));
    const minMs = Number(arg('--min-ms', '5000')), budgetMs = Number(arg('--budget-ms', '1200000'));
    const walkBudgetMs = Math.max(1_000, Number(arg('--walk-budget-ms', String(DEFAULT_PREWARM_WALK_BUDGET_MS))));
    const paceMs = Math.max(0, Number(arg('--pace-ms', String(DEFAULT_PREWARM_PACE_MS))));
    const dry = process.argv.includes('--dry'), force = process.argv.includes('--force'), ironman = process.argv.includes('--ironman');
    const useService = !process.argv.includes('--store');
    const base = resolve(arg('--root', root)), statusDirs = statusReadDirs(base);
    const bot = process.argv.includes('--bot') ? arg('--bot', '') : '';
    const stampDir = join(root, '.practice', 'route-prewarm'), stamp = join(stampDir, bot ? `last-${bot.toLowerCase()}.json` : 'last.json');
    const head = (() => { try { const h = Bun.spawnSync(['git', 'rev-parse', 'HEAD'], { cwd: root, windowsHide: true }); return h.exitCode === 0 ? h.stdout.toString().trim() : 'unknown'; } catch { return 'unknown'; } })();
    const lastRun = (() => { try { return JSON.parse(readFileSync(stamp, 'utf8')) as { head?: string; at?: number }; } catch { return null; } })();
    if (!force && prewarmCurrent(lastRun, head, newestLogMs(logs))) { console.log(`PREWARM skip: done for ${head.slice(0, 10)} after the newest log`); process.exit(0); }
    const freeGB = freemem() / 2 ** 30;
    if (freeGB < PREWARM_FREE_GB) { console.log(`PREWARM skip: ${freeGB.toFixed(1)} GB free, under ${PREWARM_FREE_GB} GB`); process.exit(0); }
    try { setPriority(process.pid, 19); } catch { /* lowest priority is a courtesy */ }
    const rows = arg('--rows', '').split(',').filter(Boolean);
    const from = bot && rows.length ? statusPos(bot, statusDirs) : null;
    const walks = collectPrewarmWalks({ logsDir: logs, hours, minMs, ironman, bots: bot ? [bot] : undefined, rows, as: bot || undefined, ...(from ? { from } : {}) });
    console.log(`PREWARM walks=${walks.length} minMs=${minMs} budgetMs=${budgetMs} walkBudgetMs=${walkBudgetMs} paceMs=${paceMs}${ironman ? ' ironman' : ''}${dry ? ' dry' : ''}`);
    if (dry) { for (const w of walks) console.log(`PREWARM walk ${w.bot} ${JSON.stringify(w.from)} -> ${JSON.stringify(w.to)} ${w.ms} ms${w.stock === false ? ' stock=false' : ''}${w.row !== undefined ? ` row=${w.row < 0 ? 'login' : rows[w.row]}` : ''}`); process.exit(0); }
    const { bankStock } = await import('../packages/core/src/trip');
    const readServiceHealth = useService ? await (async () => {
        const { discoverRouteService } = await import('../packages/core/src/route-query');
        return async (): Promise<RouteHealthSample | null> => {
            const info = await discoverRouteService();
            if (!info) return null;
            const res = await fetch(`http://127.0.0.1:${info.port}/health`, { signal: AbortSignal.timeout(1_500) });
            if (!res.ok) return null;
            return await res.json() as RouteHealthSample;
        };
    })() : null;
    // The plans go to the host route service (packages/core/src/route-service.ts) with priority='low' so live bots
    // always jump ahead of prewarm. It writes the same shared leg store and keeps its warm search state for the bots.
    // --store (another leg store file, for a proof run on an empty store) plans in this process.
    const planWalk = await (async () => {
        if (useService) {
            process.env.ROUTE_SERVICE = '1';
            const { planTripOffThread } = await import('../packages/core/src/route-plan');
            return (w: SlowWalk, acct: Account, ms: number) => planTripOffThread(w.from, w.to, acct, w.stock === false ? undefined : bankStock(w.bot, { base }), ms, 0, { priority: 'low' });
        }
        const [{ loadPathfinding }, { createWorld, rsPathLength }, { planTrip }, { legCache }] = await Promise.all([
            import('../packages/core/src/pathcache'), import('../packages/core/src/world'), import('../packages/core/src/trip'), import('../packages/core/src/leg-cache'),
        ]);
        await loadPathfinding();
        const world = createWorld({ pathLength: await rsPathLength({ legs: legCache(resolve(arg('--store', ''))) }) });
        return async (w: SlowWalk, acct: Account, ms: number) => planTrip(world, w.from, w.to, acct, w.stock === false ? undefined : bankStock(w.bot, { base }), undefined, undefined, { deadline: performance.now() + ms });
    })();
    const end = Date.now() + budgetMs;
    let done = 0;
    let yields = 0;
    for (const w of walks) {
        if (Date.now() >= end) break;
        const curFreeGB = freemem() / 2 ** 30;
        if (curFreeGB < PREWARM_FREE_GB) {
            console.log(`PREWARM stop: ${curFreeGB.toFixed(1)} GB free, under ${PREWARM_FREE_GB} GB`);
            break;
        }
        if (readServiceHealth) {
            const gate = await waitForRouteServiceIdle(readServiceHealth, { deadlineMs: end });
            yields += gate.yields;
            if (!gate.ready) break;
        }
        const left = end - Date.now();
        if (left <= 0) break;
        const acct = await resolvePrewarmAccount(w.bot, statusDirs);
        if (!acct) continue;
        const t0 = performance.now(), plan = await planWalk(w, acct, Math.min(left, walkBudgetMs));
        done++;
        console.log(`PREWARM ${JSON.stringify({ bot: w.bot, from: w.from, to: w.to, liveMs: w.ms, ...(w.stock === false ? { stock: false } : {}), ...(w.row !== undefined ? { row: w.row < 0 ? 'login' : rows[w.row] } : {}), ms: Math.round(performance.now() - t0), ok: !!plan })}`);
        if (paceMs > 0 && Date.now() + paceMs < end) await Bun.sleep(paceMs);
    }
    mkdirSync(stampDir, { recursive: true });
    writeFileSync(stamp, JSON.stringify({ head, at: Date.now(), walks: walks.length, planned: done, yields }));
    console.log(`PREWARM done planned=${done} of ${walks.length} yields=${yields}`);
    process.exit(0);
}
