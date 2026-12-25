// Restarts and plan cache use of the route service, from its log (packages/core/src/route-service.ts SERVICE_LOG).
// Usage: bun tools/route-service-report.ts [--log <file>] [--since <ISO time>]
// Without --log it reads both parts of the log: a full one moves to <log>.1 (packages/core/src/log-rotate.ts).
// A service counts from its ROUTE_SERVICE_START; its last ROUTE_SERVICE_STATS or ROUTE_SERVICE_STOP gives its totals.
import { existsSync, readFileSync } from 'node:fs';
import { SERVICE_LOG } from '../packages/core/src/route-service';

export type ServiceRun = { pid: number; started: number; stop: string | null; plans: number; hits: number; nearHits: number; loaded: number; holds: number };
export type ServiceReport = { services: number; stops: Record<string, number>; plans: number; hits: number; nearHits: number; loaded: number; holds: number; hitShare: number };

/** The services of a route service log, in start order. */
export function serviceRuns(text: string): ServiceRun[] {
    const runs: ServiceRun[] = [];
    const byPid = new Map<number, ServiceRun>();
    for (const line of text.split('\n')) {
        const m = /^(ROUTE_SERVICE_START|ROUTE_SERVICE_STATS|ROUTE_SERVICE_STOP|ROUTE_PLAN_CACHE_LOAD|ROUTE_SERVICE_IDLE_HOLD) (\{.*\})\s*$/.exec(line);
        if (!m) continue;
        let d: Record<string, unknown>;
        try { d = JSON.parse(m[2]!); } catch { continue; }
        const pid = typeof d.pid === 'number' ? d.pid : NaN;
        if (m[1] === 'ROUTE_SERVICE_START') {
            const run: ServiceRun = { pid, started: typeof d.started === 'number' ? d.started : 0, stop: null, plans: 0, hits: 0, nearHits: 0, loaded: 0, holds: 0 };
            runs.push(run);
            byPid.set(pid, run);
            continue;
        }
        const run = byPid.get(pid);
        if (!run) continue;
        if (m[1] === 'ROUTE_PLAN_CACHE_LOAD') run.loaded = typeof d.loaded === 'number' ? d.loaded : 0;
        else if (m[1] === 'ROUTE_SERVICE_IDLE_HOLD') run.holds++;
        else {
            // The counters only grow in one service: the largest seen is its total.
            if (typeof d.planCount === 'number') run.plans = Math.max(run.plans, d.planCount);
            if (typeof d.planCacheHits === 'number') run.hits = Math.max(run.hits, d.planCacheHits);
            if (typeof d.planCacheNearHits === 'number') run.nearHits = Math.max(run.nearHits, d.planCacheNearHits);
            if (m[1] === 'ROUTE_SERVICE_STOP') run.stop = typeof d.why === 'string' ? d.why : '?';
        }
    }
    return runs;
}

export function serviceReport(runs: readonly ServiceRun[], since = 0): ServiceReport {
    const kept = runs.filter(r => r.started >= since);
    const stops: Record<string, number> = {};
    for (const r of kept) if (r.stop) stops[r.stop] = (stops[r.stop] ?? 0) + 1;
    const sum = (k: 'plans' | 'hits' | 'nearHits' | 'loaded' | 'holds') => kept.reduce((n, r) => n + r[k], 0);
    const plans = sum('plans'), hits = sum('hits');
    return { services: kept.length, stops, plans, hits, nearHits: sum('nearHits'), loaded: sum('loaded'), holds: sum('holds'), hitShare: plans ? Math.round((hits / plans) * 1000) / 1000 : 0 };
}

if (import.meta.main) {
    const args = process.argv.slice(2), arg = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
    const since = arg('--since') ? Date.parse(arg('--since')!) : 0;
    if (Number.isNaN(since)) throw Error('--since needs an ISO time');
    const log = arg('--log'), parts = log ? [log] : [`${SERVICE_LOG}.1`, SERVICE_LOG].filter(p => existsSync(p));
    console.log(JSON.stringify(serviceReport(serviceRuns(parts.map(p => readFileSync(p, 'utf8')).join('\n')), since)));
}
