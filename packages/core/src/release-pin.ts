// Makes the snapshot of a release that release-pin-load.ts serves. The live Ironman runner pins the release it loaded at
// its start (scripts/ironman-live-run/live-runner.ts), so a pull in the middle of a plan row does not stop the row.
// The snapshot is content-addressed under .practice/cache/release-pin/: blobs/<sha256> holds the bytes of each code file
// under PIN_ROOTS, and <release>.json names the blob of each path and the stamp and hash of each other release file.
// Two runs on one release share one manifest, and a new release adds only the blobs of its changed files.
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { writeAtomicFile } from './atomic-file';
import { PIN_CODE, PIN_VERSION, blobPath, sha256, type PinManifest, type PinStamp } from './release-pin-load';
import { cachedReleaseFiles, workerSourceRoots } from './worker-release';
import { repoRoot } from './practice-paths';

export { RELEASE_PIN_ENV, activePin, installReleasePin, pinnedEnv, pinnedSource } from './release-pin-load';

// The repository's own code: every worker source root but the vendor trees. A vendor file stays on disk, checked for
// drift: other plugins rewrite vendor modules, and live-update lands no SDK change while a live session is open.
export const PIN_ROOTS = workerSourceRoots.filter(r => !r.startsWith('vendor/'));

// JSON files that the pin serves as it serves code. Their one reader (packages/planner/src/ironman-schedule.ts) takes them
// through pinnedSource, so a new row price or a new order stops no live row.
export const PINNED_JSON = ['packages/planner/src/ironman-boards.json', 'packages/planner/src/ironman-seeds.json'];

export const pinDir = (base: string) => join(base, '.practice', 'cache', 'release-pin');
// A manifest that no runner has made or read for this long has no live run: no run keeps one release that long.
export const PIN_KEEP_MS = 30 * 24 * 3_600_000;
const SKIP_DIRS = new Set(['node_modules', '.git', '.practice']);
const posix = (p: string) => p.replaceAll('\\', '/');

/** Every code file under the roots, repository-relative: the files a step can import, in the release or not. */
export function codeFiles(base: string, roots: readonly string[]): string[] {
    const out: string[] = [];
    const walk = (dir: string) => {
        let entries;
        try { entries = readdirSync(join(base, dir), { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
            const rel = dir ? `${dir}/${e.name}` : e.name;
            if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(rel); }
            else if (e.isFile() && PIN_CODE.test(e.name)) out.push(rel);
        }
    };
    for (const r of roots) walk(posix(r));
    return out.sort();
}

/**
 * Writes the snapshot of the files in the checkout `base` as release `release` and returns its manifest path. The caller
 * checks that the release did not move while the snapshot was read (live-runner.ts pinLoadedRelease).
 */
export function createReleasePin(release: string, base = repoRoot, opts: {
    startOnly?: readonly string[];
    now?: number;
    roots?: readonly string[];
    json?: readonly string[];
    releaseFiles?: (base: string) => readonly string[];
} = {}): string {
    const dir = pinDir(base), roots = [...opts.roots ?? PIN_ROOTS];
    const code: Record<string, string> = {}, data: Record<string, PinStamp> = {};
    const stampOf = (rel: string): PinStamp => {
        const abs = join(base, rel), s = statSync(abs);
        return { size: s.size, mtimeMs: s.mtimeMs, sha: sha256(readFileSync(abs)) };
    };
    const json = (opts.json ?? PINNED_JSON).filter(rel => existsSync(join(base, rel)));
    for (const rel of [...codeFiles(base, roots), ...json]) {
        const bytes = readFileSync(join(base, rel)), sha = sha256(bytes);
        code[rel] = sha;
        const blob = blobPath(dir, sha);
        if (!existsSync(blob)) writeAtomicFile(blob, bytes, { ensureDir: true });
    }
    for (const rel of (opts.releaseFiles ?? (b => cachedReleaseFiles([], b)))(base)) {
        if (code[rel] || data[rel]) continue;
        try { if (!statSync(join(base, rel)).isFile()) continue; } catch { continue; }
        data[rel] = stampOf(rel);
    }
    const manifest: PinManifest = { version: PIN_VERSION, release, root: base, roots, code, data, startOnly: [...opts.startOnly ?? []].map(posix) };
    const file = join(dir, `${release}.json`);
    writeAtomicFile(file, JSON.stringify(manifest), { ensureDir: true });
    prunePins(dir, file, opts.now ?? Date.now());
    return file;
}

/** Removes manifests older than PIN_KEEP_MS (never `keep`) and each blob that no manifest left names. */
export function prunePins(dir: string, keep: string, now = Date.now()): { manifests: number; blobs: number } {
    let names: string[];
    try { names = readdirSync(dir).filter(n => n.endsWith('.json')); } catch { return { manifests: 0, blobs: 0 }; }
    const live = new Set<string>();
    let manifests = 0, blobs = 0, unreadable = false;
    for (const n of names) {
        const file = join(dir, n);
        try {
            if (file !== keep && now - statSync(file).mtimeMs > PIN_KEEP_MS) { rmSync(file, { force: true }); manifests++; continue; }
            for (const sha of Object.values((JSON.parse(readFileSync(file, 'utf8')) as PinManifest).code ?? {})) live.add(sha);
        } catch { unreadable = true; }
    }
    // A manifest that cannot be read may name any blob: keep them all.
    if (manifests === 0 || unreadable) return { manifests, blobs };
    for (const fan of safeList(join(dir, 'blobs'))) {
        for (const sha of safeList(join(dir, 'blobs', fan))) {
            if (!live.has(sha)) { rmSync(join(dir, 'blobs', fan, sha), { force: true }); blobs++; }
        }
    }
    return { manifests, blobs };
}

function safeList(dir: string): string[] {
    try { return readdirSync(dir); } catch { return []; }
}
