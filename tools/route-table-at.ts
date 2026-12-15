// A module and its relative import closure at another revision, read in batches and written under .practice, so
// it can be imported without a second checkout (the route table at a base commit, or at the ref a hosted run checks
// out). It imports no other tool, so hosted-route.ts and route-impact.ts can both use it without an import cycle.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';

const ROOT = resolve(import.meta.dir, '..');

const git = (args: string[], cwd: string) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${(r.stderr || r.stdout).trim().slice(0, 300)}`);
  return r.stdout;
};

const REL_IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"](\.{1,2}\/[^'"]+)['"]/g;
const SIBLING_JSON = /['"]((?:\.{1,2}\/)*[\w.-]+(?:\/[\w.-]+)*\.json)['"]/g;

export function gitBlobsAt(sha: string, missing: readonly string[], cwd: string) {
  const result = new Map<string, Buffer>();
  if (!missing.length) return result;
  if (missing.some(path => /[\r\n]/.test(path))) throw Error('invalid Git path');
  const input = missing.map(p => `${sha}:${p}\n`).join('');
  const r = spawnSync('git', ['cat-file', '--batch'], { cwd, input, maxBuffer: 256 * 1024 * 1024, windowsHide: true });
  if (r.status !== 0 || !r.stdout) throw Error('cannot read Git objects for ' + sha);
  const buf = Buffer.isBuffer(r.stdout) ? r.stdout : Buffer.from(r.stdout);
  let pos = 0;
  for (const relPath of missing) {
    const nl = buf.indexOf(0x0a, pos);
    if (nl < 0) throw Error('missing Git object header');
    const header = buf.subarray(pos, nl).toString('utf8');
    pos = nl + 1;

    if (header.endsWith(' missing')) continue;
    const parts = header.split(' ');
    const size = Number(parts[2]);
    if (!Number.isSafeInteger(size) || size < 0 || buf[pos + size] !== 10) throw Error('invalid Git object size');
    const content = buf.subarray(pos, pos + size);
    pos += size + 1; // trailing newline
    if (parts[1] === 'blob') result.set(relPath, content);
  }
  return result;
}

export function materializeAt(rev: string, entry: string, cwd = ROOT): string {
  const sha = git(['rev-parse', '--verify', rev + '^{commit}'], cwd).trim();
  const dir = join(cwd, '.practice', 'route-impact', sha);
  const sdk = 'vendor/rs-sdk/';
  let pin: string | undefined;
  const queue = new Set([entry]), seen = new Set<string>();
  // Read a whole import depth per process, including both file and directory candidates.
  while (queue.size) {
    const batch = [...queue];
    queue.clear();
    for (const rel of batch) {
      if (/^(?:\.\.\/|\/)|[\\:\r\n]/.test(rel) || posix.normalize(rel) !== rel) throw Error('invalid route dependency ' + rel);
      seen.add(rel);
    }
    const blobs = gitBlobsAt(sha, batch.filter(p => !p.startsWith(sdk)), cwd);
    const vendor = batch.filter(p => p.startsWith(sdk)).map(p => p.slice(sdk.length));
    if (vendor.length) {
      // A gitlink records a commit, not its files. Never substitute the working SDK for that revision.
      pin ??= git(['rev-parse', '--verify', sha + ':vendor/rs-sdk'], cwd).trim();
      for (const [path, bytes] of gitBlobsAt(pin, vendor, join(cwd, sdk))) blobs.set(sdk + path, bytes);
    }
    for (const [rel, bytes] of blobs) {
      const out = join(dir, rel);
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, bytes);
      if (!rel.endsWith('.ts')) continue;
      const text = bytes.toString('utf8');
      for (const m of text.matchAll(REL_IMPORT)) {
        const base = posix.normalize(posix.join(posix.dirname(rel), m[1]!)).replace(/\.(?:jsx?|tsx?)$/, '');
        for (const cand of [base + '.ts', base + '/index.ts']) if (!seen.has(cand)) queue.add(cand);
      }
      // Some catalog readers resolve names from ROOT rather than the importing directory.
      for (const m of text.matchAll(/['"]knowledge['"],\s*['"]([\w.-]+\.json)['"]/g)) {
        const file = 'knowledge/' + m[1]!;
        if (!seen.has(file)) queue.add(file);
      }
      for (const m of text.matchAll(SIBLING_JSON)) {
        const file = posix.join(posix.dirname(rel), m[1]!);
        if (!seen.has(file)) queue.add(file);
      }
    }
  }
  return join(dir, entry);
}
