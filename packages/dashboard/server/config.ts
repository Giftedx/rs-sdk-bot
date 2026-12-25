import { appendFileSync, closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import publicHiscores from '../../planner/src/public-hiscores.json';
import { loadContentTable } from '../appearance';
import { folderScan } from '../folder-scan';
import { scanJsonlTail, tailJsonlFile } from '../jsonl-tail';
import { type PriceIdentity } from '../item-prices';
import { isFleetAccountName } from '../../core/src/account-name';
import { writeAtomicFile } from '../../core/src/atomic-file';
import { serverFromEnv } from '../../core/src/bot-env-server';
import { SIDE_NAME } from '../../core/src/fleet';
import { canonicalSnapshots, isSnapshotFile, type OwnerOf } from '../../core/src/fleet-snapshots';
import { leanBunEnv } from '../../core/src/lean-bun-env';
import { isProtectedIronmanName } from '../../core/src/ironman-accounts';
import { isLiveWorld } from '../../core/src/websocket-proxy';
import { resolveFleetDataDir, simStatusDir, statusReadDirs } from '../../core/src/practice-paths';
import { buildMapBytesFromCollision, readCachedMapBytes, writeMapCacheFile } from './build-map';

// DASH_ROOT lets a server in a worktree read the data of another checkout.
export const dashboardDir = resolve(import.meta.dir, '..');
export const shellFiles = ['map-shell.css', 'map-shell.js', 'client-shell.css', 'client-shell.js', 'client-viewer.css', 'operations.css', 'operations.js', 'xp-tracker.js', 'race.js', 'race.css', 'runelite-chrome.css'];
export const sourceRoot = resolve(import.meta.dir, '..', '..', '..'), startedAt = Date.now();
export const root = resolve(process.env.DASH_ROOT ?? sourceRoot);
export const practice = join(root, '.practice');
export const statusDirs = [...new Set([...statusReadDirs(root), simStatusDir(root)])];
const botsDir = join(root, 'vendor', 'rs-sdk', 'bots');
export const FILES = {
    events: join(practice, 'events.jsonl'),
    results: join(practice, 'results.jsonl'),
    ranks: join(practice, 'rank-history.jsonl'),
    rankLatest: join(practice, 'rank-latest.json'),
    vault: join(practice, 'vault-log.jsonl'),
    swarm: join(practice, 'swarm-state.json'),
    requests: join(root, 'research', 'owner-requests.md'),
    scoreboard: join(practice, 'live', 'scoreboard.json'),
    fleet: join(resolveFleetDataDir(root), 'fleet'),
};
export const PORT = Number(process.env.DASH_PORT ?? 3100);
export const PAGE_FILE = resolve(process.env.DASH_PAGE ?? join(dashboardDir, 'index.html'));
// The state holds bot positions, inventories, banks and account names, so only this PC listens by default.
// DASH_HOST=0.0.0.0 opens it to the network on purpose (the reveal routes still answer loopback only).
export const HOST = process.env.DASH_HOST ?? '127.0.0.1';
export const DEMO = 'https://rs-sdk-demo.fly.dev';
export const BANKER = 'Moneyshot';
export const MAIN = 'Haggis';
// A script started by hand (outside the swarm) reports its file name as the goal, and the swarm still lists the
// account's old job. This map names what the script does, so the roster shows the run, not the stale job.
export const SCRIPT_ROLE: Record<string, { role: string; skill?: string; goal: string }> = {
    'fishcook.ts': { role: 'cooking', skill: 'Cooking', goal: 'food chain: fish and cook' },
    'foodcourier.ts': { role: 'courier', goal: 'food chain: courier' },
    'goldfarm.ts': { role: 'thieving', goal: 'gold farm: knights, food by trade' },
    'banker.ts': { role: 'bank', goal: 'bank' },
    'give-to-banker.ts': { role: 'give', goal: 'give to the bank' },
};
// Skill slots follow the rev 289 client. Category 20 stays unused between Slayer and Runecraft.
export const SKILL_SLOTS = publicHiscores.categoriesAfterOverall;
export const TRAINED_SKILLS = SKILL_SLOTS.filter(s => s !== null);
// A role named after a skill trains that skill; the combat role trains Attack.
export const ROLE_SKILL: Record<string, string> = { ...Object.fromEntries(TRAINED_SKILLS.map(s => [s.toLowerCase(), s])), combat: 'Attack' };
// A goal such as "train Prayer to 99 burying trooper bones" names its skill and level, and wins over the role.
export function goalTraining(goal: unknown): { skill: string; level: number } | null {
    const m = String(goal ?? '').match(/^train (\w+) to (\d{1,2})\b/i);
    const skill = m ? TRAINED_SKILLS.find(s => s.toLowerCase() === m[1]!.toLowerCase()) : undefined, level = m ? Number(m[2]) : NaN;
    return skill && level >= 2 && level <= 99 ? { skill, level } : null;
}
export const NL = String.fromCharCode(10);

export type Status = Record<string, any> & { name: string; at: number; server: string };
export type Item = PriceIdentity & { name: string; count: number; unconfirmed?: true };
export type Row = { board: string; rank: number; level: number; time: string };

type CompactCatalogItem = { id: number; name: string; debugname?: string; cost?: number; tradeable?: boolean; baseId?: number };
export function compactItemsCatalog(file = join(root, 'knowledge', 'items.json')): CompactCatalogItem[] {
    return cached<CompactCatalogItem[]>(file, text => {
        const raw = JSON.parse(text);
        if (!Array.isArray(raw)) return [];
        const out: CompactCatalogItem[] = [];
        for (let i = 0; i < raw.length; i++) {
            const it = raw[i];
            if (!it || typeof it !== 'object') continue;
            out.push({
                id: it.id,
                name: it.name,
                ...(it.debugname !== undefined ? { debugname: it.debugname } : {}),
                ...(it.cost !== undefined ? { cost: it.cost } : {}),
                ...(it.tradeable !== undefined ? { tradeable: it.tradeable } : {}),
                ...(it.baseId !== undefined ? { baseId: it.baseId } : {}),
            });
        }
        return out;
    }, []);
}

export const OBJS = loadContentTable(join(root, 'vendor', 'rs-sdk', 'server', 'content'), 'obj');

export function tailJsonl<T>(file: string, n: number): T[] { return tailJsonlFile<T>(file, n); }
export function scanJsonl<T>(file: string, n: number, visit: (row: T) => void): void { scanJsonlTail<T>(file, n, visit); }
const DEFAULT_JSONL_MAX_BYTES = 4 * 1024 * 1024;
const DEFAULT_JSONL_KEEP_BYTES = 2 * 1024 * 1024;

function trimJsonlTail(file: string, maxBytes = DEFAULT_JSONL_MAX_BYTES, keepBytes = DEFAULT_JSONL_KEEP_BYTES): boolean {
    if (!Number.isFinite(maxBytes) || maxBytes <= 0) return false;
    try {
        const size = statSync(file).size;
        if (size <= maxBytes) return false;
        const readBytes = Math.min(size, Math.max(256, Math.min(keepBytes, maxBytes)));
        const fd = openSync(file, 'r');
        let tail = '';
        try {
            const buf = Buffer.alloc(readBytes);
            const n = readSync(fd, buf, 0, readBytes, size - readBytes);
            tail = buf.subarray(0, n).toString('utf8');
        } finally { closeSync(fd); }
        const firstNl = tail.indexOf('\n');
        const trimmed = firstNl >= 0 ? tail.slice(firstNl + 1) : '';
        writeAtomicFile(file, trimmed, { maxRetries: 0 });
        return true;
    } catch {
        return false;
    }
}

export function append(file: string, doc: unknown, maxBytes = DEFAULT_JSONL_MAX_BYTES, keepBytes = DEFAULT_JSONL_KEEP_BYTES) {
    if (process.env.DASH_READ_ONLY === '1') return;
    try {
        appendFileSync(file, JSON.stringify(doc) + NL);
        trimJsonlTail(file, maxBytes, keepBytes);
    } catch { /* locked or full: memory still has it */ }
}
// Runs a slow read at most once per `ms` for a key; between runs the last value is returned.
const everyCache = new Map<string, { at: number; value: unknown }>();
export function every<T>(ms: number, key: string, read: () => T): T {
    const hit = everyCache.get(key);
    if (hit && Date.now() - hit.at < ms) return hit.value as T;
    const value = read();
    everyCache.set(key, { at: Date.now(), value });
    return value;
}
// Re-reads a file when modified within the last second or when its mtime or size changes.
const fileCache = new Map<string, { mtime: number; size: number; value: unknown }>();
export function cached<T>(file: string, parse: (text: string) => T, empty: T): T {
    try {
        const st = statSync(file), hit = fileCache.get(file);
        if (hit && Date.now() - st.mtimeMs > 1000 && hit.mtime === st.mtimeMs && hit.size === st.size) return hit.value as T;
        const value = parse(readFileSync(file, 'utf8'));
        fileCache.set(file, { mtime: st.mtimeMs, size: st.size, value });
        return value;
    } catch {
        if (!existsSync(file)) {
            fileCache.delete(file);
            return empty;
        }
        return (fileCache.get(file)?.value as T) ?? empty;
    }
}

// ---------- map: 2 tiles per pixel; 0 void, 1 land, 2 water/blocked floor, 3 objects/walls ----------
export const MAP = { x0: 2368, z0: 2880, w: 640, h: 416, scale: 2 };
let mapBytes: Uint8Array<ArrayBuffer> | null = null;
export function getMapBytes(): Uint8Array<ArrayBuffer> | null { return mapBytes; }
async function buildMap() {
    const t0 = Date.now();
    const collisionFile = join(root, 'vendor', 'rs-sdk', 'sdk', 'collision-data.json');
    const cacheFile = join(practice, 'dashboard-map.bin');
    const cachedBytes = readCachedMapBytes(cacheFile, collisionFile, MAP);
    if (cachedBytes) {
        mapBytes = cachedBytes;
        console.log(`map loaded from cache in ${Date.now() - t0} ms`);
        return;
    }
    if (process.env.DASH_READ_ONLY !== '1') {
        try {
            const p = Bun.spawn(
                [process.execPath, '--smol', join(import.meta.dir, 'build-map.ts'), collisionFile, cacheFile, String(MAP.x0), String(MAP.z0), String(MAP.w), String(MAP.h), String(MAP.scale)],
                { cwd: root, env: leanBunEnv(process.env), stdout: 'ignore', stderr: 'pipe', windowsHide: true, timeout: 30_000 },
            );
            if (await p.exited === 0) {
                const built = readCachedMapBytes(cacheFile, collisionFile, MAP);
                if (built) {
                    mapBytes = built;
                    console.log(`map built via child in ${Date.now() - t0} ms`);
                    return;
                }
            }
        } catch { /* fall back to in-process build */ }
    }
    try {
        await Promise.resolve();
        mapBytes = process.env.DASH_READ_ONLY === '1'
            ? buildMapBytesFromCollision(collisionFile, MAP)
            : writeMapCacheFile(collisionFile, cacheFile, MAP);
        console.log(`map built in ${Date.now() - t0} ms`);
    } catch (e) { console.log(`map build failed: ${String(e)}`); }
    // The 27 MB collision JSON parses into a large heap; give it back now, not at some later GC.
    setTimeout(() => Bun.gc(true), 0);
}
export function startMapBuild() {
    setTimeout(() => { void buildMap(); }, 100);
}

// The bots folder holds thousands of practice bot dirs, so track only live accounts in memory and let the watcher pick up new dirs.
// Seed known directories from a local cache file so restarts read bot.env only for live accounts and new dirs.
export function createLiveAccountsScanner(opts: {
    botsDir: string;
    cacheFile?: string;
    readOnly?: boolean;
    ttlMs?: number;
    cycle?: number;
    listMs?: number;
    now?: () => number;
}) {
    const nowFn = opts.now ?? Date.now;
    const ttlMs = opts.ttlMs ?? 30_000;
    const scan = folderScan(opts.botsDir, { cycle: opts.cycle ?? 120, listMs: opts.listMs ?? 120_000, now: nowFn });
    const live = new Set<string>();
    const known = new Set<string>();
    let seeded = false;
    let cache = { at: -Infinity, names: [] as string[] };
    let lastSavedSig = '';

    const loadSeed = () => {
        seeded = true;
        if (!opts.cacheFile || !existsSync(opts.cacheFile)) return null;
        try {
            const raw = JSON.parse(readFileSync(opts.cacheFile, 'utf8'));
            if (raw?.version !== 1 || raw?.botsDir !== opts.botsDir || !Array.isArray(raw.live) || !Array.isArray(raw.known)) return null;
            return {
                live: new Set<string>(raw.live.filter((n: unknown): n is string => typeof n === 'string')),
                known: new Set<string>(raw.known.filter((n: unknown): n is string => typeof n === 'string')),
            };
        } catch {
            return null;
        }
    };

    const saveSeed = () => {
        if (opts.readOnly || !opts.cacheFile) return;
        const liveArr = [...live].sort();
        const sig = `${known.size}:${liveArr.join(',')}`;
        if (sig === lastSavedSig) return;
        lastSavedSig = sig;
        try {
            writeAtomicFile(opts.cacheFile, JSON.stringify({ version: 1, botsDir: opts.botsDir, live: liveArr, known: [...known] }), { ensureDir: true, maxRetries: 1 });
        } catch { /* cache is optional */ }
    };

    const read = (): string[] => {
        const now = nowFn();
        if (now - cache.at < ttlMs) return cache.names;
        const { check, gone } = scan();
        for (const n of gone) { live.delete(n); known.delete(n); }

        let toCheck = check;
        if (!seeded) {
            const seed = loadSeed();
            if (seed) {
                const present = new Set(check);
                toCheck = [];
                for (const n of check) {
                    if (n === '_template') continue;
                    if (seed.live.has(n) || !seed.known.has(n)) toCheck.push(n);
                    else known.add(n);
                }
                for (const n of seed.live) if (!present.has(n)) live.delete(n);
            }
        }

        for (const n of toCheck) {
            if (n === '_template') continue;
            try {
                if (isLiveWorld(serverFromEnv(readFileSync(join(opts.botsDir, n, 'bot.env'), 'utf8')))) live.add(n);
                else live.delete(n);
                known.add(n);
            } catch {
                if (existsSync(join(opts.botsDir, n))) scan.retry(n);
                else { live.delete(n); known.delete(n); }
            }
        }
        const names = [...live].sort();
        cache = { at: now, names };
        saveSeed();
        if (toCheck.length > 500) Bun.gc(true);
        return names;
    };
    read.close = () => scan.close();
    return read;
}

const liveAccountsScanner = createLiveAccountsScanner({
    botsDir,
    cacheFile: join(practice, 'dashboard-live-accounts.json'),
    readOnly: process.env.DASH_READ_ONLY === '1',
});
export function liveAccounts(): string[] {
    return liveAccountsScanner();
}

const EMPTY_OWNER: OwnerOf = () => undefined;
function parseOwners(text: string): OwnerOf {
    const raw = JSON.parse(text) as { accounts?: Record<string, { side?: string; server?: string }> };
    const out = new Map<string, string>();
    for (const [name, o] of Object.entries(raw.accounts ?? {})) {
        if (!isFleetAccountName(name) || typeof o?.side !== 'string' || !SIDE_NAME.test(o.side) || typeof o.server !== 'string') {
            throw Error(`fleet owners: bad entry ${name}`);
        }
        out.set(name.toLowerCase(), o.side);
    }
    return name => out.get(name.toLowerCase());
}
export function cachedOwnerOf(fleetDir = FILES.fleet): OwnerOf {
    return cached<OwnerOf>(join(fleetDir, 'owners.json'), parseOwners, EMPTY_OWNER);
}

// Each side's last fleet-data sync (snapshots) and the cross-side orders not yet done (orders and receipts); a side with no snapshot is not listed.
export function fleetList(dir: string): any[] { return every(10_000, dir, () => existsSync(dir) ? readdirSync(dir).filter(f => f.endsWith('.json')).map(f => cached<any>(join(dir, f), JSON.parse, null)) : []); }
// One row per account: an account that changed side shows once, under the side that owns it (packages/core/src/fleet-snapshots.ts).
export function snapshotFiles() { return canonicalSnapshots(fleetList(join(FILES.fleet, 'snapshots')).filter(isSnapshotFile), cachedOwnerOf(FILES.fleet)); }
// A side's own published names also need ranks and nameplates when this container has no local credentials yet.
export function remoteNames(): string[] { return snapshotFiles().flatMap(s => (s?.accounts ?? []).map((a: any) => String(a?.name ?? ''))).filter(n => isFleetAccountName(n)); }

// Named places on the food-chain route (the food-courier of scripts/aio-logistics.ts), by box; null elsewhere.
const PLACES: [string, number, number, number, number][] = [
    ['Ardougne', 2560, 3200, 2720, 3340], ['Brimhaven', 2740, 3140, 2960, 3240], ['Port Sarim', 2990, 3140, 3070, 3270],
    ['Draynor', 3071, 3200, 3130, 3300], ['Lumbridge', 3130, 3140, 3280, 3300], ['at sea', 2700, 3100, 3000, 3290],
];
export function placeOf(p: { x: number; z: number } | undefined | null): string | null {
    if (!p) return null;
    const hit = PLACES.find(([, x0, z0, x1, z1]) => p.x >= x0 && p.x <= x1 && p.z >= z0 && p.z <= z1);
    return hit ? hit[0] : null;
}

const PAGE_EVENTS = 160;
/**
 * The events for the chat of the page, newest first. An event of an Iron Man run is a step code ("totem 4051"), and the
 * race shows that run: it leaves before the cut, so that it takes no place of another account.
 */
export function chatEvents<T extends { name: string }>(newestFirst: readonly T[]): T[] {
    return newestFirst.filter(e => !isProtectedIronmanName(e.name)).slice(0, PAGE_EVENTS);
}
/** A chat line shows its hour and no day, so the page gets the events of the last 24 hours only. */
export function pageEvents<T extends { at: number; name: string; text: string }>(events: readonly T[], practice: ReadonlySet<string>, now: number) {
    return events.filter(e => now - e.at < 86_400_000).map(e => ({ ...e, text: shortPhase(e.text), full: e.text, practice: practice.has(e.name) }));
}
const shortPhaseCache = new Map<string, string>();
export function shortPhase(ph: string) {
    const hit = shortPhaseCache.get(ph);
    if (hit !== undefined) return hit;
    let res = ph;
    // "gave 1 Shortbow, 1 Bronze sword, ..." -> "gave 19 items": never ship item lists to the roster.
    const m = ph.match(/^(\w+(?: \w+)?)\s+\d+ [A-Za-z][^,]*(?:,\s*\d+ [^,]+)+/);
    if (m) {
        const parts = m[0].slice(m[1]!.length).split(',').map(p => p.trim().match(/^(\d+) (.+?)(?: t=\d+)?$/));
        const n = parts.reduce((k, p) => k + Number(p?.[1] ?? 0), 0);
        const fish = parts.every(p => p && /^(trout|salmon|lobster|tuna|swordfish|shark)$/i.test(p[2]!));
        res = `${m[1]} ${n} ${fish ? 'fish' : 'items'}`;
    } else if (/^t=\d+ \w+=/.test(ph)) {
        // A key=value progress line ("t=2000 banked=28850 packCoins=5100 ... food=10"): the two numbers a viewer wants.
        const kv = Object.fromEntries([...ph.matchAll(/(\w+)=(-?\d+)/g)].map(x => [x[1], Number(x[2])]));
        const k = (v: number) => v >= 1e6 ? (v / 1e6).toFixed(2) + 'M' : v >= 1e4 ? (v / 1e3).toFixed(1) + 'K' : String(v);
        const out = [kv.banked != null ? `banked ${k(kv.banked)}` : '', kv.food != null ? `food ${kv.food}` : '', kv.picks != null ? `${k(kv.picks)} picks` : ''].filter(Boolean);
        if (out.length) res = out.join(' · ');
    } else {
        // A courier leg milestone ("received129 708", "sarim 204"): drop the run tick.
        const leg = ph.match(/^([a-z]+?)(\d*) \d+$/);
        if (leg) res = leg[2] ? `${leg[1]} ${leg[2]}` : leg[1]!;
    }
    if (shortPhaseCache.size >= 2048) shortPhaseCache.clear();
    shortPhaseCache.set(ph, res);
    return res;
}
