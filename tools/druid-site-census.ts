// Counts the players at each chaos druid site from the public world feed. No account logs in.
// Usage: bun tools/druid-site-census.ts [--sites=worker|all|<site,...>] [--exclude=<name,...>] [--max-others=1]
//          [--consecutive=2] [--interval-s=120] [--wait-max-min=0] [--out=<file.ndjson>]
// Without --wait-max-min it prints one census and exits 0 when a site of --sites is free, else 3.
// With --wait-max-min=N it takes a census every --interval-s seconds until a site of --sites is free in --consecutive
// censuses in a row (exit 0, `DRUID_SITE_FREE {...}`) or N minutes pass (exit 3). A feed failure exits 2.
import { appendFileSync } from 'node:fs';
import { RosterFeed, type RosterRow } from '../packages/core/src/roster-feed';
import { gameDialAddress, installGameWebSocketProxy } from '../packages/core/src/websocket-proxy';
import {
    censusDruidSites,
    CENSUS_SITES,
    FREE_CONSECUTIVE_SAMPLES,
    FREE_MAX_OTHERS,
    freeSites,
    parseCensusSites,
    type DruidCensus,
} from '../packages/workers/src/bank-artisan/druid-site-census';

const FEED = 'wss://rs-sdk-demo.fly.dev/worldfeed';

export type CensusArgs = {
    sites: ReturnType<typeof parseCensusSites>;
    exclude: Set<string>;
    maxOthers: number;
    consecutive: number;
    intervalS: number;
    waitMaxMin: number;
    out?: string;
};

export function parseCensusArgs(argv: readonly string[]): CensusArgs {
    const get = (k: string) => argv.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3);
    const num = (k: string, d: number, min: number) => {
        const raw = get(k);
        if (raw === undefined) return d;
        const n = Number(raw);
        if (!Number.isFinite(n) || n < min) throw Error(`invalid --${k}=${raw}`);
        return n;
    };
    const out = get('out');
    return {
        sites: parseCensusSites(get('sites')),
        exclude: new Set((get('exclude') ?? '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean)),
        maxOthers: num('max-others', FREE_MAX_OTHERS, 0),
        consecutive: num('consecutive', FREE_CONSECUTIVE_SAMPLES, 1),
        intervalS: num('interval-s', 120, 10),
        waitMaxMin: num('wait-max-min', 0, 0),
        ...(out ? { out } : {}),
    };
}

/** One full roster from the world feed, or an error after `timeoutMs`. */
export function readRoster(timeoutMs = 30_000): Promise<RosterRow[]> {
    return new Promise((resolve, reject) => {
        const feed = new RosterFeed();
        const ws = new WebSocket(gameDialAddress(FEED));
        const done = (f: () => void) => { clearTimeout(timer); try { ws.close(); } catch { /* closed */ } f(); };
        const timer = setTimeout(() => done(() => reject(Error('world feed: no roster'))), timeoutMs);
        ws.onopen = () => ws.send(JSON.stringify({ t: 'roster', on: true }));
        ws.onmessage = e => {
            const m = feed.expand(JSON.parse(String(e.data))) as { t?: string; p?: RosterRow[] };
            if (m.t === 'roster' && Array.isArray(m.p)) done(() => resolve(m.p as RosterRow[]));
        };
        ws.onerror = () => done(() => reject(Error('world feed: socket error')));
    });
}

async function main() {
    installGameWebSocketProxy();
    const args = parseCensusArgs(process.argv.slice(2));
    const history: DruidCensus[] = [];
    const deadline = Date.now() + args.waitMaxMin * 60_000;
    for (;;) {
        const census = censusDruidSites(await readRoster(), args.exclude);
        history.push(census);
        const free = freeSites(history, args.sites, args.maxOthers, args.waitMaxMin > 0 ? args.consecutive : 1);
        const line = JSON.stringify({
            at: new Date().toISOString(),
            others: Object.fromEntries(CENSUS_SITES.map(s => [s, census[s].length])),
            names: census,
            free,
        });
        console.log(`DRUID_SITE_CENSUS ${line}`);
        if (args.out) appendFileSync(args.out, line + '\n');
        if (free.length) {
            console.log(`DRUID_SITE_FREE ${JSON.stringify({ site: free[0], free })}`);
            process.exit(0);
        }
        if (args.waitMaxMin <= 0 || Date.now() + args.intervalS * 1000 > deadline) process.exit(3);
        await new Promise(r => setTimeout(r, args.intervalS * 1000));
    }
}

if (import.meta.main) main().catch(err => { console.error(String(err)); process.exit(2); });
