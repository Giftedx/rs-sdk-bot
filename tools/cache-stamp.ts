// Tells a CI job whether a cache folder changed while it ran, so the job saves a new cache entry only then.
//
// actions/cache never saves again after an exact key hit, so a fixed key keeps the first copy for good. Jobs that
// update a rolling cache save under a new key each run, and this check keeps them from storing an unchanged or shrunk
// copy. SQLite databases are WAL-checkpointed (`PRAGMA wal_checkpoint(TRUNCATE)`) before hashing so newly written WAL
// rows are folded into the main database file and never lost or hashed inconsistently.
//
// Usage: bun tools/cache-stamp.ts <dir> --save <stamp file> [--only a,b]
//        bun tools/cache-stamp.ts <dir> --compare <stamp file> [--only a,b] [--no-shrink <rel>] [--require-nonempty <rel>]
//        bun tools/cache-stamp.ts --prune-superseded [--repo owner/name] [--keep 2] [--min-age-min 15] [--max-deletes 100] [--dry-run]
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, relative } from 'node:path';
import { Database } from 'bun:sqlite';

// SQLite rewrites its -shm file on read and holds no durable data. Release stamp records and the four
// mtimeMs-stamped index JSONs (`shop-sellers.json`, `danger-v1.json`, `travel-v8.json`, `obj-spawns.json`) record
// runner-local git checkout mtimes that differ on every fresh runner and never hit across CI runners; `ci.tsbuildinfo`
// has its own dedicated cache key.
const SKIP_SHM = /-shm$/;
const SKIP_WAL = /-wal$/;
const SKIP_RELEASE = /(?:^|\/)release(?:\/|$)/;
// Only these two release tables key each entry by source bytes and extension
// and check the compiler and digest format versions on read.
const PORTABLE_RELEASE = new Set(['release/digests.json', 'release/links.json']);
const REV289_NAMES_CACHE = 'rev289-names-v1.json';
export const RELEASE_BATCH_BYTES = 256 * 1024;
export const REV289_BATCH_FILES = 40;
const SKIP_VOLATILE_RE = /^knowledge\/item-sources-static-.*\.json$/;
const SKIP_VOLATILE_FILES = new Set([
  'shop-sellers.json',
  'danger-v1.json',
  'travel-v8.json',
  'obj-spawns.json',
  'ci.tsbuildinfo',
  'route-service.json',
]);

/** Folds any pending SQLite WAL frames into the main database file so hashes and saved caches stay complete. */
export function checkpointSqliteFiles(dir: string, only?: ReadonlySet<string>): void {
  if (!existsSync(dir)) return;
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      const rel = relative(dir, p).replaceAll('\\', '/');
      if (e.isDirectory()) {
        if (!SKIP_RELEASE.test(rel)) walk(p);
      } else if (e.isFile() && e.name.endsWith('.sqlite')) {
        if (only && !only.has(rel)) continue;
        try {
          // Only open valid SQLite headers so synthetic test fixtures or truncated files are untouched.
          const buf = readFileSync(p);
          if (buf.length < 16 || buf.subarray(0, 15).toString('ascii') !== 'SQLite format 3') continue;
          const db = new Database(p);
          try { db.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } finally { db.close(); }
        } catch { /* non-SQLite or locked file: fall back to hashing raw bytes including any -wal */ }
      }
    }
  };
  walk(dir);
}

export interface FolderSnapshot {
  digest: string;
  sizes: Record<string, number>;
  hashes?: Record<string, string>;
  rev289Meta?: string;
  rev289Entries?: Record<string, string>;
}

function readRev289Snapshot(bytes: Buffer): { meta: string; entries: Record<string, string> } | undefined {
  try {
    const parsed = JSON.parse(bytes.toString('utf8')) as { version?: unknown; tsVersion?: unknown; files?: Record<string, { sha256?: unknown }> };
    if (!parsed || typeof parsed !== 'object' || typeof parsed.version !== 'number' || typeof parsed.tsVersion !== 'string' || !parsed.files || typeof parsed.files !== 'object') return undefined;
    const entries: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed.files)) {
      if (v && typeof v.sha256 === 'string') entries[k] = v.sha256.slice(0, 16);
    }
    return { meta: `${parsed.version}:${parsed.tsVersion}`, entries };
  } catch {
    return undefined;
  }
}

/** Computes a deterministic content digest and file sizes under `dir` after checkpointing SQLite WAL files. */
export function folderSnapshot(dir: string, only?: ReadonlySet<string>): FolderSnapshot {
  checkpointSqliteFiles(dir, only);
  const lines: string[] = [];
  const sizes: Record<string, number> = {};
  const hashes: Record<string, string> = {};
  let rev289Snap: { meta: string; entries: Record<string, string> } | undefined;
  const matchesOnly = (rel: string) => !only || only.has(rel) || (SKIP_WAL.test(rel) && only.has(rel.replace(SKIP_WAL, '')));
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      const rel = relative(dir, p).replaceAll('\\', '/');
      if (e.isDirectory()) {
        if (rel === 'release' || !SKIP_RELEASE.test(rel)) walk(p);
        continue;
      }
      if (
        !e.isFile()
        || SKIP_SHM.test(e.name)
        || (SKIP_RELEASE.test(rel) && !PORTABLE_RELEASE.has(rel))
        || (!only && (SKIP_VOLATILE_FILES.has(rel) || SKIP_VOLATILE_RE.test(rel)))
        || !matchesOnly(rel)
      ) continue;
      const bytes = readFileSync(p);
      // An empty 0-byte -wal file holds no frames; any non-empty -wal is hashed so uncheckpointed writes are never dropped.
      if (SKIP_WAL.test(e.name) && bytes.length === 0) continue;
      const sha1 = createHash('sha1').update(bytes).digest('hex');
      sizes[rel] = bytes.length;
      hashes[rel] = sha1;
      if (rel === REV289_NAMES_CACHE) rev289Snap = readRev289Snapshot(bytes);
      lines.push(`${rel} ${sha1}`);
    }
  };
  if (existsSync(dir)) walk(dir);
  return {
    digest: createHash('sha256').update(lines.sort().join('\n')).digest('hex'),
    sizes,
    hashes,
    ...(rev289Snap ? { rev289Meta: rev289Snap.meta, rev289Entries: rev289Snap.entries } : {}),
  };
}

// One line for each file under `dir`: its path from `dir` and the SHA-1 of its bytes, sorted.
export function folderDigest(dir: string, only?: ReadonlySet<string>): string {
  return folderSnapshot(dir, only).digest;
}

export function parseStamp(raw: string): FolderSnapshot {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) {
    try {
      const v = JSON.parse(trimmed) as Partial<FolderSnapshot>;
      if (typeof v.digest === 'string') return { digest: v.digest, sizes: v.sizes ?? {}, hashes: v.hashes, rev289Meta: v.rev289Meta, rev289Entries: v.rev289Entries };
    } catch { /* fall through to legacy plain digest */ }
  }
  return { digest: trimmed, sizes: {} };
}

export function shouldSaveCache(
  before: FolderSnapshot | null,
  after: FolderSnapshot,
  opts: { noShrink?: readonly string[]; requireNonEmpty?: readonly string[]; batchRelease?: boolean } = {},
): boolean {
  const changed = !before || before.digest !== after.digest;
  if (!changed) return false;
  for (const rel of opts.requireNonEmpty ?? []) {
    if (!((after.sizes[rel] ?? 0) > 0)) return false;
  }
  for (const rel of opts.noShrink ?? []) {
    const prev = before?.sizes[rel] ?? 0;
    const next = after.sizes[rel] ?? 0;
    if (next < prev) return false;
  }
  // Release lookups and the rev289 AST cache key each record by source bytes and rebuild misses cheaply.
  // Batch modest per-commit drift against the last uploaded archive so every master push does not upload 10-18 MB.
  // Other cache changes (route legs, path snapshot, knowledge tables) still save immediately.
  if (opts.batchRelease && before?.hashes && after.hashes) {
    let releaseGrowth = 0;
    let deferredAny = false;
    for (const rel of new Set([...Object.keys(before.hashes), ...Object.keys(after.hashes)])) {
      if (before.hashes[rel] === after.hashes[rel]) continue;
      if (PORTABLE_RELEASE.has(rel)) {
        const old = before.sizes[rel], next = after.sizes[rel];
        if (!old || !next || next < old) return true;
        releaseGrowth += next - old;
        deferredAny = true;
      } else if (rel === REV289_NAMES_CACHE) {
        if (!before.rev289Entries || !after.rev289Entries || before.rev289Meta !== after.rev289Meta) return true;
        let diff = 0;
        for (const k of new Set([...Object.keys(before.rev289Entries), ...Object.keys(after.rev289Entries)])) {
          if (before.rev289Entries[k] !== after.rev289Entries[k]) diff++;
        }
        if (diff >= REV289_BATCH_FILES) return true;
        deferredAny = true;
      } else {
        return true;
      }
    }
    if (deferredAny && releaseGrowth < RELEASE_BATCH_BYTES) return false;
  }
  return true;
}

export interface ActionsCacheEntry {
  id: number;
  key: string;
  ref?: string;
  size_in_bytes: number;
  created_at: string;
  last_accessed_at?: string;
}

const ROLLING_CACHE_PATTERNS = [
  /^(practice-cache-v2-[^-]+-part\d+)-[0-9a-f]+-\d+-\d+$/,
  /^(tsc-buildinfo-[^-]+)-[0-9a-f]+-[0-9a-f]+$/,
  /^(route-legs-v3-[^-]+)-[0-9a-f]+-\d+-[\w-]+$/,
];

/** Returns the logical rolling cache slot for a versioned key, or null for non-rolling caches that must never be pruned. */
export function rollingCacheGroup(key: string): string | null {
  for (const re of ROLLING_CACHE_PATTERNS) {
    const m = re.exec(key);
    if (m) return m[1]!;
  }
  return null;
}

/** Selects superseded rolling cache entries eligible for deletion while retaining the newest `keep` per group and respecting `minAgeMs`. */
export function selectSupersededCaches(
  entries: readonly ActionsCacheEntry[],
  opts: { keep?: number; minAgeMs?: number; maxDeletes?: number; nowMs?: number } = {},
): ActionsCacheEntry[] {
  const keep = Math.max(1, opts.keep ?? 2);
  const minAgeMs = Math.max(0, opts.minAgeMs ?? 15 * 60_000);
  const maxDeletes = Math.max(0, opts.maxDeletes ?? 100);
  const nowMs = opts.nowMs ?? Date.now();
  const byGroup = new Map<string, ActionsCacheEntry[]>();
  for (const entry of entries) {
    const group = rollingCacheGroup(entry.key);
    if (!group) continue;
    const slot = `${group}\0${entry.ref ?? ''}`;
    let list = byGroup.get(slot);
    if (!list) byGroup.set(slot, list = []);
    list.push(entry);
  }
  const eligible: ActionsCacheEntry[] = [];
  for (const list of byGroup.values()) {
    list.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id);
    for (const candidate of list.slice(keep)) {
      const created = Date.parse(candidate.created_at);
      if (!Number.isFinite(created) || nowMs - created < minAgeMs) continue;
      eligible.push(candidate);
    }
  }
  eligible.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id - b.id);
  return eligible.slice(0, maxDeletes);
}

async function pruneSupersededCachesCli(argv: string[]): Promise<void> {
  const flag = (name: string) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const dryRun = argv.includes('--dry-run');
  const keep = Number(flag('--keep') ?? '2');
  const minAgeMin = Number(flag('--min-age-min') ?? '15');
  const maxDeletes = Number(flag('--max-deletes') ?? '100');
  if (!Number.isSafeInteger(keep) || keep < 1 || !Number.isFinite(minAgeMin) || minAgeMin < 0 || !Number.isSafeInteger(maxDeletes) || maxDeletes < 1) {
    throw new Error('invalid --keep, --min-age-min, or --max-deletes');
  }
  const repo = flag('--repo') ?? Bun.spawnSync(['gh', 'repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'], { stdout: 'pipe', stderr: 'pipe', windowsHide: true }).stdout.toString().trim();
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`invalid --repo: ${repo}`);
  const list = Bun.spawnSync(
    ['gh', 'api', '--paginate', `repos/${repo}/actions/caches?per_page=100`, '--jq', '.actions_caches[] | {id, key, ref, size_in_bytes, created_at, last_accessed_at}'],
    { stdout: 'pipe', stderr: 'pipe', windowsHide: true },
  );
  if (list.exitCode !== 0) throw new Error(`gh api list caches failed: ${list.stderr.toString().trim()}`);
  const entries = list.stdout.toString().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line) as ActionsCacheEntry);
  const victims = selectSupersededCaches(entries, { keep, minAgeMs: minAgeMin * 60_000, maxDeletes });
  const victimMb = (victims.reduce((s, v) => s + (v.size_in_bytes || 0), 0) / 1e6).toFixed(1);
  if (dryRun || !victims.length) {
    console.log(`cache-stamp: ${dryRun ? 'dry-run would prune' : 'pruned'} ${victims.length} of ${entries.length} caches (${victimMb} MB)`);
    return;
  }
  let deleted = 0, failed = 0, freedBytes = 0;
  const CONCURRENCY = 4;
  let cursor = 0;
  const worker = async () => {
    while (cursor < victims.length) {
      const v = victims[cursor++]!;
      const p = Bun.spawn(['gh', 'api', '-X', 'DELETE', `repos/${repo}/actions/caches/${v.id}`], { stdout: 'ignore', stderr: 'pipe', windowsHide: true });
      const [code] = await Promise.all([p.exited, new Response(p.stderr).text()]);
      if (code === 0) { deleted++; freedBytes += v.size_in_bytes || 0; } else failed++;
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, victims.length) }, worker));
  console.log(`cache-stamp: pruned ${deleted}/${victims.length} superseded caches (${(freedBytes / 1e6).toFixed(1)} MB freed, ${failed} failed, ${entries.length - deleted} remaining)`);
}

function summarizeDiff(before: FolderSnapshot | null, after: FolderSnapshot): string {
  if (!before?.hashes || !after.hashes) return 'no prior stamp';
  const added: string[] = [], modified: string[] = [], removed: string[] = [];
  for (const [k, v] of Object.entries(after.hashes)) {
    if (!(k in before.hashes)) added.push(k);
    else if (before.hashes[k] !== v) modified.push(k);
  }
  for (const k of Object.keys(before.hashes)) if (!(k in after.hashes)) removed.push(k);
  const sample = [...added.map(f => `+${f}`), ...modified.map(f => `~${f}`), ...removed.map(f => `-${f}`)].slice(0, 8);
  return `+${added.length} ~${modified.length} -${removed.length}${sample.length ? ` [${sample.join(', ')}]` : ''}`;
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  if (argv.includes('--prune-superseded')) {
    await pruneSupersededCachesCli(argv);
    process.exit(0);
  }
  const [dir, mode, stamp] = argv;
  if (!dir || !stamp || (mode !== '--save' && mode !== '--compare')) {
    throw new Error('usage: bun tools/cache-stamp.ts <dir> --save|--compare <stamp file> [--only a,b] [--no-shrink <rel>] [--require-nonempty <rel>]');
  }
  const rest = argv.slice(3);
  const flagValues = (name: string): string[] => {
    const out: string[] = [];
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === name && rest[i + 1]) out.push(...rest[++i]!.split(',').map(s => s.trim()).filter(Boolean));
    }
    return out;
  };
  const onlyList = flagValues('--only');
  const only = onlyList.length ? new Set(onlyList) : undefined;
  const noShrink = flagValues('--no-shrink');
  const requireNonEmpty = flagValues('--require-nonempty');

  const now = folderSnapshot(dir, only);
  // A runner with no restored cache has no .practice folder yet.
  if (mode === '--save') {
    mkdirSync(dirname(stamp), { recursive: true });
    writeFileSync(stamp, JSON.stringify(now));
    process.exit(0);
  }
  const before = existsSync(stamp) ? parseStamp(readFileSync(stamp, 'utf8')) : null;
  const changed = shouldSaveCache(before, now, { noShrink, requireNonEmpty, batchRelease: rest.includes('--batch-release') });
  if (!changed && rest.includes('--batch-release') && before && before.digest !== now.digest) {
    console.error('cache-stamp: deferred release index growth ' + summarizeDiff(before, now));
  }
  console.log(`changed=${changed}`);
  if (changed) console.error(`cache-stamp: ${summarizeDiff(before, now)}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed}\n`);
}
