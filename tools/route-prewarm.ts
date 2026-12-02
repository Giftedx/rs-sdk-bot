// Plans the slow walks that live bots planned again, in the background, so their legs are in the shared leg store
// (packages/core/src/leg-cache.ts) before a bot walks them. A cold plan costs a live walk 10 to 92 s (56 WALK_NO_ROUTE
// lines over 10 s in one day, 16 over 45 s); the same trip planned again in a new process with the store from the
// first takes 7.4 s against 107 s.
// Usage: bun tools/route-prewarm.ts [--logs <dir>] [--hours 24] [--min-ms 5000] [--budget-ms 1200000] [--store <file>] [--root <checkout for status rows>] [--force] [--dry]
// live-update (packages/fleet/src/live-update/reload.ts) starts it after an update that changes route code.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { freemem, setPriority } from 'node:os';
import { basename, join, resolve } from 'node:path';
import type { Tile } from '../packages/core/src/world';

const root = resolve(import.meta.dir, '..');
export const PREWARM_FREE_GB = 7; // FREE_FLOOR_GB (4) plus one route world (about 2.5 GB) and a margin
export const DEFAULT_PREWARM_WALK_BUDGET_MS = 25_000;
export const DEFAULT_PREWARM_PACE_MS = 500;
export const DEFAULT_PREWARM_BACKOFF_MS = 2_000;
export const MAX_PREWARM_BACKOFF_MS = 15_000;
export type SlowWalk = { bot: string; from: Tile; to: Tile; ms: number };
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
const tile = (t: unknown): t is Tile => !!t && typeof t === 'object' && ['x', 'z', 'level'].every(k => Number.isSafeInteger((t as Record<string, unknown>)[k]));
// The walks of one bot log that took at least `minMs` to plan, the slowest first, one row for each start and goal.
export function slowWalks(text: string, bot: string, minMs: number): SlowWalk[] {
    const best = new Map<string, SlowWalk>();
    for (const line of text.split(/\r?\n/)) {
        const m = line.match(LINE);
        if (!m) continue;
        let d: { from?: unknown; to?: unknown; ms?: unknown };
        try { d = JSON.parse(m[2]!); } catch { continue; }
        if (!tile(d.from) || !tile(d.to) || typeof d.ms !== 'number' || d.ms < minMs) continue;
        const key = `${d.from.level},${d.from.x},${d.from.z}>${d.to.level},${d.to.x},${d.to.z}`, old = best.get(key);
        if (!old || old.ms < d.ms) best.set(key, { bot, from: d.from, to: d.to, ms: d.ms });
    }
    return [...best.values()].sort((a, b) => b.ms - a.ms);
}

// An account for the route search from a bot's status row: its levels and pack (door-policy.ts accountFromState).
export async function statusAccount(bot: string, dirs: readonly string[]) {
    const { accountFromState } = await import('../packages/core/src/door-policy');
    for (const dir of dirs) {
        try {
            const st = JSON.parse(readFileSync(join(dir, `${bot}.json`), 'utf8'));
            const skills = (st.skills ?? []).map((s: { name: string; level: number; currentLevel?: number }) => ({ name: s.name, level: s.currentLevel ?? s.level, baseLevel: s.level }));
            const acct = accountFromState({ skills, inventory: st.inventory ?? [], equipment: Array.isArray(st.equipment) ? st.equipment : undefined });
            // The quest stages, varps and unlocks the session observed (status.ts guildFacts, as accountForSdk adds them).
            const facts = st.guildFacts && typeof st.guildFacts === 'object' ? st.guildFacts : {};
            return { ...acct, ...facts, unlocks: Array.isArray(facts.unlocks) ? facts.unlocks : [] };
        } catch { /* the next status directory */ }
    }
    return null;
}

if (import.meta.main) {
    if (process.argv.slice(2).some(a => a === '--help' || a === '-h')) {
        console.log('Usage: bun tools/route-prewarm.ts [--logs <dir>] [--hours 24] [--min-ms 5000] [--budget-ms 1200000] [--walk-budget-ms 25000] [--pace-ms 500] [--store <file>] [--root <checkout>] [--force] [--dry]');
        process.exit(0);
    }
    const arg = (name: string, d: string) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] ?? d : d; };
    const logs = resolve(arg('--logs', join(root, '.practice', 'swarm-logs'))), hours = Number(arg('--hours', '24'));
    const minMs = Number(arg('--min-ms', '5000')), budgetMs = Number(arg('--budget-ms', '1200000'));
    const walkBudgetMs = Math.max(1_000, Number(arg('--walk-budget-ms', String(DEFAULT_PREWARM_WALK_BUDGET_MS))));
    const paceMs = Math.max(0, Number(arg('--pace-ms', String(DEFAULT_PREWARM_PACE_MS))));
    const dry = process.argv.includes('--dry'), force = process.argv.includes('--force');
    const useService = !process.argv.includes('--store');
    const base = resolve(arg('--root', root)), statusDirs = [join(base, '.practice', 'live', 'status'), join(base, '.practice', 'status')];
    const stampDir = join(root, '.practice', 'route-prewarm'), stamp = join(stampDir, 'last.json');
    const head = (() => { try { const h = Bun.spawnSync(['git', 'rev-parse', 'HEAD'], { cwd: root, windowsHide: true }); return h.exitCode === 0 ? h.stdout.toString().trim() : 'unknown'; } catch { return 'unknown'; } })();
    if (!force && existsSync(stamp) && JSON.parse(readFileSync(stamp, 'utf8')).head === head) { console.log(`PREWARM skip: done for ${head.slice(0, 10)}`); process.exit(0); }
    const freeGB = freemem() / 2 ** 30;
    if (freeGB < PREWARM_FREE_GB) { console.log(`PREWARM skip: ${freeGB.toFixed(1)} GB free, under ${PREWARM_FREE_GB} GB`); process.exit(0); }
    try { setPriority(process.pid, 19); } catch { /* lowest priority is a courtesy */ }
    const since = Date.now() - hours * 3_600_000, walks: SlowWalk[] = [];
    for (const f of readdirSync(logs)) {
        if (!f.endsWith('.log') || f.startsWith('host-')) continue;
        const p = join(logs, f);
        if (statSync(p).mtimeMs < since) continue;
        walks.push(...slowWalks(readFileSync(p, 'utf8'), basename(f, '.log'), minMs));
    }
    walks.sort((a, b) => b.ms - a.ms);
    console.log(`PREWARM walks=${walks.length} minMs=${minMs} budgetMs=${budgetMs} walkBudgetMs=${walkBudgetMs} paceMs=${paceMs}${dry ? ' dry' : ''}`);
    if (dry) { for (const w of walks) console.log(`PREWARM walk ${w.bot} ${JSON.stringify(w.from)} -> ${JSON.stringify(w.to)} ${w.ms} ms`); process.exit(0); }
    const { bankStock } = await import('../packages/core/src/trip');
    type Acct = NonNullable<Awaited<ReturnType<typeof statusAccount>>>;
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
            return (w: SlowWalk, acct: Acct, ms: number) => planTripOffThread(w.from, w.to, acct, bankStock(w.bot, { base }), ms, 0, { priority: 'low' });
        }
        const [{ loadPathfinding }, { createWorld, rsPathLength }, { planTrip }, { legCache }] = await Promise.all([
            import('../packages/core/src/pathcache'), import('../packages/core/src/world'), import('../packages/core/src/trip'), import('../packages/core/src/leg-cache'),
        ]);
        await loadPathfinding();
        const world = createWorld({ pathLength: await rsPathLength({ legs: legCache(resolve(arg('--store', ''))) }) });
        return async (w: SlowWalk, acct: Acct, ms: number) => planTrip(world, w.from, w.to, acct, bankStock(w.bot, { base }), undefined, undefined, { deadline: performance.now() + ms });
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
        const acct = await statusAccount(w.bot, statusDirs);
        if (!acct) continue;
        const t0 = performance.now(), plan = await planWalk(w, acct, Math.min(left, walkBudgetMs));
        done++;
        console.log(`PREWARM ${JSON.stringify({ bot: w.bot, from: w.from, to: w.to, liveMs: w.ms, ms: Math.round(performance.now() - t0), ok: !!plan })}`);
        if (paceMs > 0 && Date.now() + paceMs < end) await Bun.sleep(paceMs);
    }
    mkdirSync(stampDir, { recursive: true });
    writeFileSync(stamp, JSON.stringify({ head, at: Date.now(), walks: walks.length, planned: done, yields }));
    console.log(`PREWARM done planned=${done} of ${walks.length} yields=${yields}`);
    process.exit(0);
}
