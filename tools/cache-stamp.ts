// Tells a CI job whether a cache folder changed while it ran, so the job saves a new cache entry only then.
//
// actions/cache never saves again after an exact key hit, so a fixed key keeps the first copy for good. Jobs that
// update a rolling cache save under a new key each run, and this check keeps them from storing an unchanged or shrunk
// copy. SQLite databases are WAL-checkpointed (`PRAGMA wal_checkpoint(TRUNCATE)`) before hashing so newly written WAL
// rows are folded into the main database file and never lost or hashed inconsistently.
//
// Usage: bun tools/cache-stamp.ts <dir> --save <stamp file> [--only a,b]
//        bun tools/cache-stamp.ts <dir> --compare <stamp file> [--only a,b] [--no-shrink <rel>] [--require-nonempty <rel>]
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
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
}

/** Computes a deterministic content digest and file sizes under `dir` after checkpointing SQLite WAL files. */
export function folderSnapshot(dir: string, only?: ReadonlySet<string>): FolderSnapshot {
  checkpointSqliteFiles(dir, only);
  const lines: string[] = [];
  const sizes: Record<string, number> = {};
  const hashes: Record<string, string> = {};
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
      lines.push(`${rel} ${sha1}`);
    }
  };
  if (existsSync(dir)) walk(dir);
  return {
    digest: createHash('sha256').update(lines.sort().join('\n')).digest('hex'),
    sizes,
    hashes,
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
      if (typeof v.digest === 'string') return { digest: v.digest, sizes: v.sizes ?? {}, hashes: v.hashes };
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
  // Release lookups key each record by its source bytes and rebuild misses. Batch small
  // additions against the last uploaded archive. Other changes still save immediately.
  if (opts.batchRelease && before?.hashes && after.hashes) {
    let growth = 0;
    for (const rel of new Set([...Object.keys(before.hashes), ...Object.keys(after.hashes)])) {
      if (before.hashes[rel] === after.hashes[rel]) continue;
      if (!PORTABLE_RELEASE.has(rel)) return true;
      const old = before.sizes[rel], next = after.sizes[rel];
      if (!old || !next || next <= old) return true;
      growth += next - old;
    }
    if (growth > 0 && growth < 16 * 1024) return false;
  }
  return true;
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
