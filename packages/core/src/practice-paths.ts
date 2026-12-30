// Shared layout for .practice/live/ runtime state and .practice/sim/ simulation, bench, and test artifacts.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isLocalServer } from './localserver';

export const repoRoot = resolve(import.meta.dir, '..', '..', '..');

export const practiceRoot = (base = repoRoot): string => join(base, '.practice');
export const liveRoot = (base = repoRoot): string => join(base, '.practice', 'live');
export const simRoot = (base = repoRoot): string => join(base, '.practice', 'sim');

// Live runtime paths under .practice/live/
export const liveStatusDir = (base = repoRoot): string => join(liveRoot(base), 'status');
export const liveStatusArchiveDir = (base = repoRoot): string => join(liveRoot(base), 'status-archive');
export const liveLifecycleRoot = (base = repoRoot): string => join(liveRoot(base), 'session-lifecycle');
export const liveFleetDataDir = (base = repoRoot): string => join(liveRoot(base), 'fleet-data');
export const fleetStateFile = (base = repoRoot): string => join(liveRoot(base), 'fleet-state.json');
export const loopLagFile = (base = repoRoot): string => join(liveRoot(base), 'loop-lag.jsonl');
export const liveSpecialistLaunchDir = (base = repoRoot): string => join(liveRoot(base), 'specialist-launch');
export const specialistHiscoresRelPaths = (): readonly string[] => [
    '.practice/live/specialist-launch/hiscores.json',
    '.practice/specialist-launch/hiscores.json',
];
export const specialistHiscoresPaths = (base = repoRoot): string[] =>
    specialistHiscoresRelPaths().map(rel => join(base, rel));
export function resolveSpecialistHiscoresRel(base = repoRoot): string {
    for (const rel of specialistHiscoresRelPaths()) {
        if (existsSync(join(base, rel))) return rel;
    }
    return '.practice/live/specialist-launch/hiscores.json';
}
export function resolveSpecialistHiscoresPath(base = repoRoot): string {
    return join(base, resolveSpecialistHiscoresRel(base));
}
export const operatorCommandsDir = (base = repoRoot): string => join(liveRoot(base), 'operator-commands');
export const liveStopFile = (flag: string, base = repoRoot): string => join(liveRoot(base), `stop-${flag}`);

// Simulation, practice, bench, and test paths under .practice/sim/
export const simStatusDir = (base = repoRoot): string => join(simRoot(base), 'status');
export const simLifecycleRoot = (base = repoRoot): string => join(simRoot(base), 'session-lifecycle');
export const simStopFile = (flag: string, base = repoRoot): string => join(simRoot(base), 'stops', `stop-${flag}`);
export const simBotsDir = (base = repoRoot): string => join(simRoot(base), 'bots');
export const simBenchDir = (base = repoRoot): string => join(simRoot(base), 'aio-bench');
export const simProofsDir = (base = repoRoot): string => join(simRoot(base), 'proofs');
export const simRehearseDir = (base = repoRoot): string => join(simRoot(base), 'rehearse');
export const simLogsDir = (base = repoRoot): string => join(simRoot(base), 'logs');
export const simCacheDir = (base = repoRoot): string => join(simRoot(base), 'cache');

export const statusDirForServer = (server: string, base = repoRoot): string =>
    isLocalServer(server) ? simStatusDir(base) : liveStatusDir(base);

export const lifecycleRootForServer = (server: string, base = repoRoot): string =>
    isLocalServer(server) ? simLifecycleRoot(base) : liveLifecycleRoot(base);

// .practice/status is the legacy status location; no writer uses it. A reader gets it only while one of its rows
// (*.json) was written in the last LEGACY_STATUS_MAX_AGE_MS. Row times, not the directory time: status-prune moves
// files out of it, which sets the directory time but keeps each row's time. The newest row time is cached per
// directory and read again when the directory time changes or after LEGACY_STATUS_RESCAN_MS (one scan of about
// 100 rows costs several milliseconds on Windows).
export const LEGACY_STATUS_MAX_AGE_MS = 24 * 3600_000;
export const LEGACY_STATUS_RESCAN_MS = 60_000;
export const legacyStatusDir = (base = repoRoot): string => join(practiceRoot(base), 'status');
const legacyNewest = new Map<string, { dirMtime: number; scannedAt: number; newest: number }>();
function newestLegacyRow(dir: string): number {
    const dirMtime = statSync(dir, { throwIfNoEntry: false })?.mtimeMs;
    if (dirMtime === undefined) { legacyNewest.delete(dir); return -Infinity; }
    const cached = legacyNewest.get(dir), wall = Date.now();
    // A scan taken within 2 s of the directory time can miss a file created in the same instant: it is not reused.
    if (cached && cached.dirMtime === dirMtime && cached.scannedAt - dirMtime > 2000 && wall - cached.scannedAt < LEGACY_STATUS_RESCAN_MS) return cached.newest;
    let newest = -Infinity;
    try {
        for (const f of readdirSync(dir)) {
            if (!f.endsWith('.json')) continue;
            const t = statSync(join(dir, f), { throwIfNoEntry: false })?.mtimeMs;
            if (t !== undefined && t > newest) newest = t;
        }
    } catch { /* unreadable: no row */ }
    legacyNewest.set(dir, { dirMtime, scannedAt: wall, newest });
    return newest;
}
export function statusReadDirs(base = repoRoot, now = Date.now()): string[] {
    const legacy = legacyStatusDir(base);
    return now - newestLegacyRow(legacy) < LEGACY_STATUS_MAX_AGE_MS ? [liveStatusDir(base), legacy] : [liveStatusDir(base)];
}

/** The status file of one account: the first status directory that holds `<name>.json`, else the live path. */
export function statusRowFile(name: string, base = repoRoot): string {
    const dirs = statusReadDirs(base);
    for (const dir of dirs) { const file = join(dir, `${name}.json`); if (existsSync(file)) return file; }
    return join(dirs[0]!, `${name}.json`);
}

/** The rows that the sessions of this process write (status.ts), by file. */
const ownRows = new Map<string, () => string | null>();
/** Names the row that `file` is to hold. The function returned ends that, unless a later session of the account took the file over. */
export function ownStatusFile(file: string, row: () => string | null): () => void {
    const key = resolve(file);
    ownRows.set(key, row);
    return () => { if (ownRows.get(key) === row) ownRows.delete(key); };
}
/**
 * A status file as its account is now. A session writes its row behind itself: up to 12 ticks live and 1,000 in a practice world.
 * So the row of an account with a session in this process comes from that session. Throws when there is no row.
 */
export const readStatusFile = (file: string): any => JSON.parse(ownRows.get(resolve(file))?.() ?? readFileSync(file, 'utf8'));

/** The status row of one account from statusRowFile; undefined when it is missing or unreadable. */
export function readStatusRow(name: string, base = repoRoot): any {
    try { return readStatusFile(statusRowFile(name, base)); } catch { return undefined; }
}

export const lifecycleReadRoots = (base = repoRoot): string[] => [
    liveLifecycleRoot(base),
    join(practiceRoot(base), 'session-lifecycle'),
];

export function lifecycleRootForRead(server: string, base = repoRoot): string {
    if (isLocalServer(server)) return simLifecycleRoot(base);
    const preferred = liveLifecycleRoot(base);
    const legacy = join(practiceRoot(base), 'session-lifecycle');
    return existsSync(preferred) || !existsSync(legacy) ? preferred : legacy;
}

export function resolveFleetDataDir(base = repoRoot): string {
    const preferred = liveFleetDataDir(base);
    const legacy = join(practiceRoot(base), 'fleet-data');
    return existsSync(preferred) || !existsSync(legacy) ? preferred : legacy;
}

// Backwards-compatible stop lookup across .practice/live/stop-* and root .practice/stop-*.
export function stopFilePaths(flag: string, base = repoRoot): string[] {
    const names = flag.toLowerCase() === flag ? [`stop-${flag}`] : [`stop-${flag}`, `stop-${flag.toLowerCase()}`];
    const dirs = [liveRoot(base), practiceRoot(base)];
    const out: string[] = [];
    const seen = new Set<string>();
    for (const dir of dirs) {
        for (const name of names) {
            const full = join(dir, name);
            const key = process.platform === 'win32' ? full.toLowerCase() : full;
            if (!seen.has(key)) {
                seen.add(key);
                out.push(full);
            }
        }
    }
    return out;
}

export function findStopFile(flag: string, base = repoRoot): string | null {
    for (const candidate of stopFilePaths(flag, base)) {
        if (existsSync(candidate)) return candidate;
    }
    const targetLower = `stop-${flag.toLowerCase()}`;
    for (const dir of [liveRoot(base), practiceRoot(base)]) {
        if (!existsSync(dir)) continue;
        try {
            const match = readdirSync(dir).find(name => name.toLowerCase() === targetLower);
            if (match) return join(dir, match);
        } catch { /* unreadable dir */ }
    }
    return null;
}

export const hasStopFile = (flag: string, base = repoRoot): boolean => findStopFile(flag, base) !== null;

export function readStopFile(flag: string, base = repoRoot): string | undefined {
    const file = findStopFile(flag, base);
    if (!file) return undefined;
    try { return readFileSync(file, 'utf8'); } catch { return undefined; }
}

export function simStopPaths(flag: string, base = repoRoot): string[] {
    const names = flag.toLowerCase() === flag ? [`stop-${flag}`] : [`stop-${flag}`, `stop-${flag.toLowerCase()}`];
    const out: string[] = [];
    for (const dir of [join(simRoot(base), 'stops'), practiceRoot(base)]) {
        for (const name of names) out.push(join(dir, name));
    }
    return out;
}

export const hasSimStopFile = (flag: string, base = repoRoot): boolean =>
    simStopPaths(flag, base).some(p => existsSync(p));

export type StopFileEntry = {
    name: string;
    flag: string;
    path: string;
    location: 'live' | 'legacy' | 'sim';
    text: string;
};

export function listStopEntries(base = repoRoot): StopFileEntry[] {
    const roots: readonly { dir: string; location: StopFileEntry['location'] }[] = [
        { dir: liveRoot(base), location: 'live' },
        { dir: practiceRoot(base), location: 'legacy' },
        { dir: join(simRoot(base), 'stops'), location: 'sim' },
    ];
    const entries: StopFileEntry[] = [];
    for (const { dir, location } of roots) {
        if (!existsSync(dir)) continue;
        let files: string[] = [];
        try { files = readdirSync(dir); } catch { continue; }
        for (const name of files) {
            if (!name.startsWith('stop-')) continue;
            const path = join(dir, name);
            let text = '';
            try { text = readFileSync(path, 'utf8'); } catch { continue; }
            entries.push({ name, flag: name.slice('stop-'.length), path, location, text });
        }
    }
    return entries;
}

export function resolveBotEnvPath(name: string, base = repoRoot): string {
    const simPath = join(simBotsDir(base), name, 'bot.env');
    if (existsSync(simPath)) return simPath;
    return join(base, 'vendor', 'rs-sdk', 'bots', name, 'bot.env');
}
