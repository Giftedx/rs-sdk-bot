// A module and its relative import closure at another revision, read with `git show` and written under .practice, so
// it can be imported without a second checkout (the route table at a base commit, or at the ref a hosted run checks
// out). It imports no other tool, so hosted-route.ts and route-impact.ts can both use it without an import cycle.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';

const ROOT = resolve(import.meta.dir, '..');

const git = (args: string[]) => {
  const r = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${(r.stderr || r.stdout).trim().slice(0, 300)}`);
  return r.stdout;
};

const REL_IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"](\.{1,2}\/[^'"]+)['"]/g;
const SIBLING_JSON = /['"]((?:\.{1,2}\/)*[\w.-]+(?:\/[\w.-]+)*\.json)['"]/g;

export function materializeAt(rev: string, entry: string): string {
  const sha = git(['rev-parse', rev]).trim();
  const dir = join(ROOT, '.practice', 'route-impact', sha);
  const queue = [entry], seen = new Set<string>();
  while (queue.length) {
    const rel = queue.shift()!;
    if (seen.has(rel)) continue;
    seen.add(rel);
    let text: string;
    try { text = git(['show', `${sha}:${rel}`]); } catch { continue; }
    const out = join(dir, rel);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, text);
    for (const m of text.matchAll(REL_IMPORT)) {
      const base = posix.normalize(posix.join(posix.dirname(rel), m[1]!)).replace(/\.(?:jsx?|tsx?)$/, '');
      for (const cand of [`${base}.ts`, `${base}/index.ts`]) queue.push(cand);
    }
    // A data file that the code reads beside itself (join(import.meta.dir, 'x.json')) is not an import.
    if (rel.endsWith('.ts')) for (const m of text.matchAll(SIBLING_JSON)) queue.push(posix.normalize(posix.join(posix.dirname(rel), m[1]!)));
  }
  return join(dir, entry);
}
