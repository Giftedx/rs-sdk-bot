// Discovery and launch helpers for the checkout's shared route-service.ts process.
// Kept free of world/trip/danger/route-worker imports so route-query.ts and world/pathfinding.ts stay acyclic.
import { spawn, spawnSync, type StdioOptions } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { stripSensitiveEnv } from './base-env';
import { leanBunEnv } from './lean-bun-env';
import { pidAlive, spawnAsyncTimed } from './proc';
import { cachedReleaseFor, cachedReleaseForAsync, forgetReleaseMemory } from './worker-release';

export { pidAlive };

const repoRoot = resolve(import.meta.dir, '..', '..', '..');
export const SERVICE_FILE = join(repoRoot, '.practice', 'cache', 'route-service.json');
const ROUTE_WORKER_ENTRY = 'packages/core/src/route-worker.ts';
const REV_MEMO_TTL_MS = 5_000;
// RELEASE_PIN: the shared service runs the checkout, not the release of the live run that started it (release-pin-load.ts).
const EXTRA_STRIPPED_ENV = new Set(['BUN_JSC_forceRAMSize', 'RS_HOST_POOL', 'HOST_POOL', 'RELEASE_PIN']);

export type ServiceInfo = { pid: number; port: number; rev: string; dataKey: string; workers: number; started: number };

const SHA40_RE = /^[0-9a-f]{40}$/i;

// Fast direct .git HEAD resolution without spawning git: supports normal checkouts, worktrees, and packed-refs.
export function readCheckoutRevDirect(root: string): string | null {
    try {
        const dotGit = join(root, '.git');
        if (!existsSync(dotGit)) return null;
        let gitDir = dotGit;
        if (statSync(dotGit).isFile()) {
            const ptr = readFileSync(dotGit, 'utf8').match(/^gitdir:\s*(.+)$/m)?.[1]?.trim();
            if (!ptr) return null;
            gitDir = resolve(root, ptr);
        }
        const headText = readFileSync(join(gitDir, 'HEAD'), 'utf8').trim();
        if (SHA40_RE.test(headText)) return headText.toLowerCase();
        const refMatch = headText.match(/^ref:\s*(\S+)$/);
        if (!refMatch) return null;
        const refName = refMatch[1]!;
        let commonDir = gitDir;
        const commonPtr = join(gitDir, 'commondir');
        if (existsSync(commonPtr)) {
            const rel = readFileSync(commonPtr, 'utf8').trim();
            if (rel) commonDir = resolve(gitDir, rel);
        }
        for (const base of commonDir === gitDir ? [gitDir] : [gitDir, commonDir]) {
            const loose = join(base, ...refName.split('/'));
            if (existsSync(loose)) {
                const sha = readFileSync(loose, 'utf8').trim();
                if (SHA40_RE.test(sha)) return sha.toLowerCase();
            }
        }
        const packed = join(commonDir, 'packed-refs');
        if (existsSync(packed)) {
            for (const line of readFileSync(packed, 'utf8').split(/\r?\n/)) {
                if (!line || line[0] === '#' || line[0] === '^') continue;
                const sp = line.indexOf(' ');
                if (sp === 40 && line.slice(sp + 1).trim() === refName) {
                    const sha = line.slice(0, 40);
                    if (SHA40_RE.test(sha)) return sha.toLowerCase();
                }
            }
        }
        return null;
    } catch {
        return null;
    }
}

// The commit or route-worker compatibility key of this checkout. Never cached permanently so live-update advances
// do not strand long-lived host processes on stale memos.
const revMemoByRoot = new Map<string, { rev: string; at: number }>();
const revInFlightByRoot = new Map<string, Promise<string>>();
export function clearCheckoutRevMemo(): void {
    revMemoByRoot.clear();
    revInFlightByRoot.clear();
    forgetReleaseMemory();
}
export function checkoutRev(root = repoRoot): string {
    const key = resolve(root);
    const now = Date.now();
    const cached = revMemoByRoot.get(key);
    if (cached !== undefined && now - cached.at < REV_MEMO_TTL_MS) return cached.rev;
    const direct = readCheckoutRevDirect(root);
    if (direct !== null) {
        revMemoByRoot.set(key, { rev: direct, at: now });
        return direct;
    }
    const r = spawnSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true, timeout: 3_000 });
    const rev = r.status === 0 ? r.stdout.trim() : '';
    revMemoByRoot.set(key, { rev, at: now });
    return rev;
}

export async function checkoutRevAsync(root = repoRoot): Promise<string> {
    const key = resolve(root);
    const now = Date.now();
    const cached = revMemoByRoot.get(key);
    if (cached !== undefined && now - cached.at < REV_MEMO_TTL_MS) return cached.rev;
    const direct = readCheckoutRevDirect(root);
    if (direct !== null) {
        revMemoByRoot.set(key, { rev: direct, at: now });
        return direct;
    }
    const pending = revInFlightByRoot.get(key);
    if (pending) return pending;
    const task = (async () => {
        const r = await spawnAsyncTimed(['git', '-C', key, 'rev-parse', 'HEAD'], 3_000);
        const rev = r.exitCode === 0 ? r.stdout.trim() : '';
        revMemoByRoot.set(key, { rev, at: Date.now() });
        return rev;
    })().finally(() => {
        if (revInFlightByRoot.get(key) === task) revInFlightByRoot.delete(key);
    });
    revInFlightByRoot.set(key, task);
    return task;
}

export function routeServiceRev(root = repoRoot, opts: { ttlMs?: number; refresh?: boolean } = {}): string {
    const resolved = resolve(root);
    if (opts.refresh) forgetReleaseMemory();
    if (!existsSync(join(resolved, ROUTE_WORKER_ENTRY))) return checkoutRev(root);
    try {
        return cachedReleaseFor([ROUTE_WORKER_ENTRY], resolved, { ttlMs: opts.ttlMs ?? REV_MEMO_TTL_MS });
    } catch {
        return checkoutRev(root);
    }
}

export async function routeServiceRevAsync(root = repoRoot, opts: { ttlMs?: number; refresh?: boolean } = {}): Promise<string> {
    const resolved = resolve(root);
    if (opts.refresh) forgetReleaseMemory();
    if (!existsSync(join(resolved, ROUTE_WORKER_ENTRY))) return checkoutRevAsync(root);
    try {
        return await cachedReleaseForAsync([ROUTE_WORKER_ENTRY], resolved, { ttlMs: opts.ttlMs ?? REV_MEMO_TTL_MS });
    } catch {
        return checkoutRevAsync(root);
    }
}

export function readServiceInfo(file = SERVICE_FILE): ServiceInfo | null {
    try {
        const v = JSON.parse(readFileSync(file, 'utf8')) as ServiceInfo;
        return Number.isInteger(v?.pid) && Number.isInteger(v?.port) && typeof v.rev === 'string' && typeof v.dataKey === 'string' ? v : null;
    } catch { return null; }
}

// The info of a live service that plans with this process's code and route data, or null.
export function usableService(info: ServiceInfo | null, rev: string, dataKey: string, alive = pidAlive): ServiceInfo | null {
    return info && rev && info.rev === rev && info.dataKey === dataKey && alive(info.pid) ? info : null;
}

// Route service runs lean GC/WASM thread settings while keeping DFG JIT enabled and avoiding a low bot RAM cap,
// and never inherits host credential/vault/token secrets. The JIT memory is 16 MiB, as in a host pool: with the lean
// 2 MiB the route code runs in the interpreter, and a scope label build took 10.6 s in place of 0.9 s and a plan's 33 leg
// measures 3,064 ms in place of 209 ms (the live service took 9 to 15 s for each build, service.log ROUTE_PLAN_SLOW).
export function routeServiceEnv(env: Record<string, string | undefined> = process.env): Record<string, string | undefined> {
    const out = leanBunEnv(stripSensitiveEnv({
        ...env,
        BUN_JSC_useConcurrentGC: '1',
        BUN_JSC_forceMiniVMMode: '0',
        BUN_JSC_numberOfGCMarkers: '2',
        UV_THREADPOOL_SIZE: '4',
        BUN_JSC_useDFGJIT: '1',
        BUN_JSC_jitMemoryReservationSize: '16777216',
    }));
    for (const key of EXTRA_STRIPPED_ENV) delete out[key];
    return out;
}

// Bun reads the .env of the working folder in each child, so a child with the environment of routeServiceEnv gets the
// secrets of the root .env again without this flag.
export const NO_ENV_FILE = '--no-env-file';

export function spawnService(root: string, args: readonly string[], stdio: StdioOptions): void {
    spawn(process.execPath, [NO_ENV_FILE, join(root, 'packages', 'core', 'src', 'route-service.ts'), ...args], {
        cwd: root, detached: true, windowsHide: true, stdio, env: routeServiceEnv(process.env),
    }).unref();
}

// Starts one detached service through a launcher that exits at once. The service's parent is then a dead process, so
// a tree kill of the bot that asked for it (taskkill /T) does not stop the service that other bots use.
export const launchService = (root = repoRoot): void => spawnService(root, ['--launch'], 'ignore');
