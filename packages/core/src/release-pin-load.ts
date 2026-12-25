// Serves each code module of a process from the snapshot of the release that the process pinned (release-pin.ts makes
// the snapshot). A live Ironman runner pins the release it loaded at its start (scripts/ironman-live-run/live-runner.ts).
// A pull can then move the checkout in the middle of a plan row: every module that a later step imports comes from the
// snapshot, at its real path, so the step runs the code of one release and the row goes on. The runner takes the new
// release at a later stage edge (scripts/ironman-live-run/session-plan.ts keepsPinnedRelease).
// A child process takes the same pin through RELEASE_PIN and BUN_OPTIONS=--preload <this file> (pinnedEnv); a Worker
// thread through its preload option (the Worker wrap below). This file imports only node builtins: as a preload it
// loads from the checkout before any pin is in place.
// The pin serves the repository's own code (PIN_ROOTS in release-pin.ts: scripts and packages) at plain paths. An import
// with a query (a hosted step, host.ts and plan-row-live.ts) belongs to the plugin of its owner, which reads the bytes
// through pinnedSource. Every other file of the release stays on disk: the data files (JSON, wasm, lock and manifest
// files) and the vendor trees, whose modules other plugins rewrite (collision-lazy.ts, bunzip-cache.ts,
// inprocess/headless-slim.ts). drift() names those that changed since the pin. A JSON file of PINNED_JSON (release-pin.ts)
// is no such file: its only reader takes it through pinnedSource.
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { extname, isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const RELEASE_PIN_ENV = 'RELEASE_PIN';
export const PIN_VERSION = 1;
// The code files that the pin serves under its roots.
export const PIN_CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/;

export type PinStamp = { size: number; mtimeMs: number; sha: string };
export type PinManifest = {
    version: number;
    release: string;
    root: string;
    roots: string[];
    // Each pinned code or JSON file, repository-relative with forward slashes: the sha256 of its bytes (its blob name).
    code: Record<string, string>;
    // Each file that stays on disk and must not change while the pin holds.
    data: Record<string, PinStamp>;
    // Files that the process reads only before its first login (ready-rows.json): a change is no drift.
    startOnly: string[];
};
export type ActivePin = {
    release: string;
    manifest: string;
    drift(): string[];
    changed(of: (rel: string) => boolean): string[];
    source(path: string): string;
};

export const pinDirOf = (manifestPath: string) => resolve(manifestPath, '..');
export const blobPath = (pinDir: string, sha: string) => join(pinDir, 'blobs', sha.slice(0, 2), sha);
export const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const posix = (p: string) => p.replaceAll('\\', '/');

const LOADERS: Record<string, 'ts' | 'tsx' | 'js' | 'jsx'> = {
    '.ts': 'ts', '.mts': 'ts', '.cts': 'ts', '.tsx': 'tsx', '.js': 'js', '.mjs': 'js', '.cjs': 'js', '.jsx': 'jsx',
};
export const loaderOf = (path: string) => LOADERS[extname(path.replace(/\?.*$/, '')).toLowerCase()] ?? 'js';

const regexText = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
// Each letter as both cases and each separator as either slash: Windows gives a path in any case.
const pathPattern = (p: string) => [...posix(p)].map(c => c === '/' ? '[\\\\/]' : /[a-z]/i.test(c) ? `[${c.toLowerCase()}${c.toUpperCase()}]` : regexText(c)).join('');

/** The plugin filter: a code file under one of the pinned roots of the checkout, at a plain path or with the `?run=` of a quest script that runs again (freshScript in sweep-travel.ts). */
export function pinFilter(root: string | readonly string[], roots: readonly string[]): RegExp {
    const base = ([] as string[]).concat(root).map(r => pathPattern(resolve(r))).join('|');
    return new RegExp(`^(?:${base})[\\\\/](?:${roots.map(pathPattern).join('|')})[\\\\/][^?]*\\.(?:[cm]?[jt]s|[jt]sx)(?:\\?run=[^?]*)?$`);
}

/**
 * The checkout root as the manifest names it and as the file system resolves it. Bun loads a module at its real path,
 * and a root can be a link or a short 8.3 path (Windows CI: tmpdir() is C:\Users\RUNNER~1\...).
 */
export function rootSpellings(root: string): string[] {
    let real = root;
    try { real = realpathSync.native(root); } catch { /* a missing root keeps its one spelling */ }
    return [...new Set([resolve(root), resolve(real)])];
}

/** The repository-relative path of a module path that the filter matched, with no query. */
export function pinKey(root: string | readonly string[], path: string): string {
    const file = path.replace(/\?.*$/, ''), bases = ([] as string[]).concat(root);
    const under = bases.map(r => relative(resolve(r), file)).find(p => p && !p.startsWith('..') && !isAbsolute(p));
    return posix(under ?? relative(resolve(bases[0]!), file));
}

/**
 * The files of `data` that changed since the pin: the stamp first, then the bytes. A file whose stamp moved but whose
 * bytes are the same is no drift (a pull that rewrote it unchanged). A missing file is drift.
 */
export function driftOf(
    m: Pick<PinManifest, 'root' | 'data' | 'startOnly'>,
    seen: Map<string, PinStamp | 'drift'> = new Map(),
    read: (abs: string) => Uint8Array = readFileSync,
    stat: (abs: string) => { size: number; mtimeMs: number } = statSync,
): string[] {
    const skip = new Set(m.startOnly), out: string[] = [];
    for (const [rel, pinned] of Object.entries(m.data)) {
        if (skip.has(rel)) continue;
        const known = seen.get(rel) ?? pinned;
        if (known === 'drift') { out.push(rel); continue; }
        const abs = join(m.root, rel);
        try {
            const s = stat(abs);
            if (s.size === known.size && s.mtimeMs === known.mtimeMs) continue;
            if (s.size === pinned.size && sha256(read(abs)) === pinned.sha) { seen.set(rel, { ...pinned, size: s.size, mtimeMs: s.mtimeMs }); continue; }
        } catch { /* a missing file is drift */ }
        seen.set(rel, 'drift');
        out.push(rel);
    }
    return out;
}

/** The pinned files that `of` picks and that the checkout holds with other bytes, or no more. */
export function changedOf(m: Pick<PinManifest, 'root' | 'code'>, of: (rel: string) => boolean, read: (abs: string) => Uint8Array = readFileSync): string[] {
    return Object.entries(m.code).filter(([rel, sha]) => {
        if (!of(rel)) return false;
        try { return sha256(read(join(m.root, rel))) !== sha; } catch { return true; }
    }).map(([rel]) => rel);
}

const KEY = Symbol.for('rsbot.releasePin');
type PinGlobal = { [KEY]?: ActivePin };
/** The pin of this thread, or null. */
export const activePin = (): ActivePin | null => (globalThis as PinGlobal)[KEY] ?? null;
const SELF_URL = pathToFileURL(import.meta.path).href;

/**
 * The source text of a module or JSON file: its pinned bytes when this thread has a pin that holds the file, else the
 * file on disk. A plugin that rewrites a module of the repository (host.ts, plan-row-live.ts) and the reader of a
 * PINNED_JSON file read through this.
 */
export function pinnedSource(path: string): string {
    const pin = activePin();
    return pin ? pin.source(path) : readFileSync(path.replace(/\?.*$/, ''), 'utf8');
}

export function readPinManifest(manifestPath: string): PinManifest {
    const m = JSON.parse(readFileSync(manifestPath, 'utf8')) as PinManifest;
    if (m?.version !== PIN_VERSION || typeof m.release !== 'string' || typeof m.root !== 'string' || !Array.isArray(m.roots) || !m.code || !m.data) {
        throw Error(`release pin ${manifestPath} has another format (version ${String(m?.version)})`);
    }
    return { ...m, startOnly: Array.isArray(m.startOnly) ? m.startOnly : [] };
}

/**
 * Serves this thread's code modules from the pinned snapshot from now on, and gives each new Worker thread the same
 * pin. A module that this thread loaded before stays as it is. Returns the pin; a second call returns the first pin.
 */
export function installReleasePin(manifestPath: string): ActivePin {
    const held = activePin();
    if (held) return held;
    const m = readPinManifest(manifestPath), pinDir = pinDirOf(manifestPath), bases = rootSpellings(m.root);
    // A file the snapshot does not hold (one that the pull added) comes from the checkout.
    const source = (path: string) => {
        const file = path.replace(/\?.*$/, ''), sha = m.code[pinKey(bases, file)];
        return readFileSync(sha ? blobPath(pinDir, sha) : file, 'utf8');
    };
    Bun.plugin({
        name: 'release-pin',
        setup(build) {
            build.onLoad({ filter: pinFilter(bases, m.roots) }, args => ({ contents: source(args.path), loader: loaderOf(args.path) }));
        },
    });
    const Base = globalThis.Worker;
    if (typeof Base === 'function') {
        class PinnedWorker extends Base {
            constructor(url: string | URL, options?: WorkerOptions & { preload?: string | string[]; env?: unknown }) {
                const preload = options?.preload === undefined ? [] : ([] as string[]).concat(options.preload);
                // A Worker gets the environment the process started with, not a later change: the pin goes in its env.
                const env = options?.env && typeof options.env === 'object' ? options.env as Record<string, string | undefined> : process.env;
                super(url, { ...options, preload: [...preload, SELF_URL], env: { ...env, [RELEASE_PIN_ENV]: manifestPath } } as WorkerOptions);
            }
        }
        globalThis.Worker = PinnedWorker as typeof Worker;
    }
    const seen = new Map<string, PinStamp | 'drift'>();
    const pin: ActivePin = { release: m.release, manifest: manifestPath, drift: () => driftOf(m, seen), changed: of => changedOf(m, of), source };
    (globalThis as PinGlobal)[KEY] = pin;
    return pin;
}

/** The environment that gives a child process this pin. BUN_OPTIONS needs forward slashes and no space in the path. */
export function pinnedEnv(env: Readonly<Record<string, string | undefined>>, manifestPath: string): Record<string, string | undefined> {
    const preload = posix(import.meta.path);
    const opts = env.BUN_OPTIONS ?? '';
    if (/\s/.test(preload) || opts.includes(preload)) return { ...env, [RELEASE_PIN_ENV]: manifestPath };
    return { ...env, [RELEASE_PIN_ENV]: manifestPath, BUN_OPTIONS: [opts, `--preload ${preload}`].filter(Boolean).join(' ') };
}

// As a preload (BUN_OPTIONS or a Worker's preload option): pin the process or thread to RELEASE_PIN. A pin that cannot be
// read leaves the process on the checkout; its release check (worker-release/peers.ts) then refuses a login if the
// checkout moved.
const fromEnv = process.env[RELEASE_PIN_ENV];
if (fromEnv && !activePin()) {
    try { installReleasePin(fromEnv); } catch (e) { console.error(`[release-pin] not installed: ${e instanceof Error ? e.message : String(e)}`); }
}
