// Tells a CI job whether a cache folder changed while it ran, so the job saves a new cache entry only then.
//
// actions/cache never saves again after an exact key hit, so a fixed key keeps the first copy for good. The test jobs
// save under a new key each run instead, and this check keeps them from storing an unchanged copy each time.
//
// Usage: bun tools/cache-stamp.ts <dir> --save <stamp file>      before the tests: write the folder's digest
//        bun tools/cache-stamp.ts <dir> --compare <stamp file>   after: print changed=true|false, also to $GITHUB_OUTPUT
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, relative } from 'node:path';

// SQLite rewrites its -shm file at each open, also for a read: it holds no data.
const SKIP = /-shm$/;

// One line for each file under `dir`: its path from `dir` and the SHA-1 of its bytes, sorted.
export function folderDigest(dir: string): string {
  const lines: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile() && !SKIP.test(e.name)) lines.push(`${relative(dir, p).replaceAll('\\', '/')} ${createHash('sha1').update(readFileSync(p)).digest('hex')}`);
    }
  };
  if (existsSync(dir)) walk(dir);
  return createHash('sha256').update(lines.sort().join('\n')).digest('hex');
}

if (import.meta.main) {
  const [dir, mode, stamp] = process.argv.slice(2);
  if (!dir || !stamp || (mode !== '--save' && mode !== '--compare')) throw new Error('usage: bun tools/cache-stamp.ts <dir> --save|--compare <stamp file>');
  const now = folderDigest(dir);
  // A runner with no restored cache has no .practice folder yet.
  if (mode === '--save') { mkdirSync(dirname(stamp), { recursive: true }); writeFileSync(stamp, now); process.exit(0); }
  const changed = !existsSync(stamp) || readFileSync(stamp, 'utf8').trim() !== now;
  console.log(`changed=${changed}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed}\n`);
}
