// Compare two lockstep engine traces of the same case (BENCH_TRACE, or route-chain.ts --trace) and name the first tick
// where they part. A .trace file has one line per tick with a hash of every player and npc tile and the Math.random
// draws (World.simTrace); a .actions file has every packet the engine took in and every interaction it ran, per tick.
// Account names differ per run (prove.ts runBotName), so each name is replaced by its order of first appearance.
//
// Usage: bun scripts/measure/trace-diff.ts <dir or file A> <dir or file B> [--context n]
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export function normalizeNames(lines: string[]): string[] {
  const names = new Map<string, string>();
  return lines.map(line => line.replace(/\b(aiob[a-z0-9]+(?:_[a-z0-9]+)?)\b/gi, m => {
    const k = m.toLowerCase();
    if (!names.has(k)) names.set(k, `P${names.size}`);
    return names.get(k)!;
  }));
}

const tickOf = (line: string) => Number(/(?:^| )t=(-?\d+)/.exec(line)?.[1] ?? NaN);

// The first index where the two line lists differ, with the tick of that line in each.
export function firstDifference(a: string[], b: string[]): { index: number; tickA: number; tickB: number } | null {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i] !== b[i]) return { index: i, tickA: a[i] === undefined ? NaN : tickOf(a[i]!), tickB: b[i] === undefined ? NaN : tickOf(b[i]!) };
  }
  return null;
}

function files(path: string, ext: string): string | undefined {
  if (!existsSync(path)) return undefined;
  if (!statSync(path).isDirectory()) return path.endsWith(ext) ? path : undefined;
  const f = readdirSync(path).find(x => x.endsWith(ext));
  return f ? join(path, f) : undefined;
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const ci = argv.indexOf('--context');
  const context = ci >= 0 ? Number(argv.splice(ci, 2)[1]) : 4;
  const [a, b] = argv;
  if (!a || !b) { console.log('usage: bun scripts/measure/trace-diff.ts <A> <B> [--context n]'); process.exit(2); }
  let same = true;
  for (const ext of ['.actions', '.trace']) {
    const fa = files(a, ext), fb = files(b, ext);
    if (!fa || !fb) { console.log(`${ext}: missing in ${!fa ? a : b}`); continue; }
    const la = normalizeNames(readFileSync(fa, 'utf8').split('\n').filter(Boolean));
    const lb = normalizeNames(readFileSync(fb, 'utf8').split('\n').filter(Boolean));
    const d = firstDifference(la, lb);
    if (!d) { console.log(`${ext}: identical (${la.length} lines)`); continue; }
    same = false;
    console.log(`${ext}: first difference at line ${d.index + 1}, tick ${d.tickA} in A, ${d.tickB} in B`);
    const from = Math.max(0, d.index - context);
    for (let i = from; i < d.index + context; i++) {
      if (la[i] === lb[i]) { if (la[i] !== undefined) console.log(`  = ${la[i]}`); continue; }
      if (la[i] !== undefined) console.log(`  A ${la[i]}`);
      if (lb[i] !== undefined) console.log(`  B ${lb[i]}`);
    }
  }
  process.exit(same ? 0 : 1);
}
