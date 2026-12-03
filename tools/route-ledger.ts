// Where a hosted route run's ticks went, per seed and segment: ticks, the LEDGER kinds (move, idle, anim, dialog), the
// idle causes, the longest idle stretches, the worker's MILESTONE ticks and its RESULT line. With --trace (a run started
// with route-chain --trace) it also prints each segment's input timeline from the engine's .actions file: every input
// except walking clicks that follow another input within 3 ticks, refused inputs (ok=false), and the tick gaps with no
// input of at least --gap ticks.
//
// Usage: bun tools/route-ledger.ts --run <id> [--route <name>] [--seed <n>] [--segment <id>] [--trace] [--gap 8]
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseLedgers } from '../scripts/measure/route-chain';
import { fetchRun, type SeedRun } from './route-runs';

export type LedgerView = {
  ledger: ReturnType<typeof parseLedgers>;
  longestIdle: string[];
  milestones: { label: string; tick: number }[];
  result: string | null;
};

export function readWorkerLog(text: string): LedgerView {
  // longestIdle=<ticks>@t<tick>(<x>,<z>),...: the tile holds a comma, so each entry is matched whole.
  const longestIdle = [...text.matchAll(/^LEDGER .*? longestIdle=(\S+)/gm)].flatMap(m => m[1]!.match(/\d+@t\d+\([^)]*\)/g) ?? []);
  // MILESTONE <label> <tick> (quest-lib), MILESTONE <label> t=<tick> ... (gather workers).
  const milestones = [...text.matchAll(/^MILESTONE (\S+) (?:t=)?(\d+)/gm)].map(m => ({ label: m[1]!, tick: Number(m[2]) }));
  const result = text.split(/\r?\n/).filter(l => /^RESULT /.test(l)).at(-1) ?? null;
  return { ledger: parseLedgers(text), longestIdle, milestones, result };
}

export type ActionLine = { tick: number; kind: string; ok: boolean; at: string; raw: string };

// One .actions line: `t=<tick> <account> in <Packet> ok=<bool> ... at=<x,z>` or `t=<tick> <account> act ...`.
export function parseActions(text: string): ActionLine[] {
  return text.split(/\r?\n/).flatMap(raw => {
    const m = /^t=(\d+) \S+ (in|act) (\S+)(?:.*? ok=(true|false))?.*? at=(\S+)/.exec(raw);
    if (!m) return [];
    return [{ tick: Number(m[1]), kind: m[2] === 'act' ? 'act' : m[3]!, ok: m[4] !== 'false', at: m[5]!, raw }];
  });
}

export function timeline(actions: readonly ActionLine[], gap = 8): { inputs: string[]; refused: number; waits: { from: number; to: number }[] } {
  const inputs: string[] = [], waits: { from: number; to: number }[] = [];
  const ins = actions.filter(a => a.kind !== 'act');
  let last = -Infinity;
  for (const a of ins) {
    if (a.tick - last >= gap && Number.isFinite(last)) waits.push({ from: last, to: a.tick });
    if (a.kind !== 'MoveClick' || a.tick - last > 3 || !a.ok) inputs.push(`t=${a.tick} ${a.kind}${a.ok ? '' : ' REFUSED'} at=${a.at}`);
    last = a.tick;
  }
  return { inputs, refused: ins.filter(a => !a.ok).length, waits };
}

function printSeed(r: SeedRun, opts: { segment?: string; trace: boolean; gap: number }) {
  console.log(`\n${r.route} seed ${r.seed} (${r.sha.slice(0, 10)}) ${r.ok ? `${r.ticks} ticks` : 'FAILED'}`);
  for (const s of r.segments) {
    if (opts.segment && s.id !== opts.segment) continue;
    const ticks = typeof s.row?.ticks === 'number' ? s.row.ticks : null;
    const v = s.log ? readWorkerLog(readFileSync(s.log, 'utf8')) : null;
    const l = v?.ledger;
    console.log(`  ${s.name}: ${ticks ?? 'FAIL'} ticks${l ? `  move ${l.move}  idle ${l.idle}  anim ${l.anim}  dialog ${l.dialog}  stun ${l.stun}` : ''}`);
    if (l && Object.keys(l.idleBy).length) console.log(`    idle by: ${Object.entries(l.idleBy).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ')}`);
    if (v?.longestIdle.length) console.log(`    longest idle: ${v.longestIdle.join(', ')}`);
    if (v?.milestones.length) console.log(`    milestones: ${v.milestones.map(m => `${m.label}@${m.tick}`).join(', ')}`);
    if (v?.result) console.log(`    ${v.result.slice(0, 240)}`);
    if (!opts.trace) continue;
    const dir = join(r.dir, 'trace', s.name);
    const file = existsSync(dir) ? readdirSync(dir).find(f => f.endsWith('.actions')) : undefined;
    if (!file) { console.log('    (no trace: start the run with --args "--trace")'); continue; }
    const t = timeline(parseActions(readFileSync(join(dir, file), 'utf8')), opts.gap);
    console.log(`    inputs (${t.refused} refused; ${t.waits.length} waits of ${opts.gap}+ ticks):`);
    for (const line of t.inputs) console.log(`      ${line}`);
    if (t.waits.length) console.log(`    waits: ${t.waits.map(w => `${w.from}-${w.to}`).join(', ')}`);
  }
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const value = (flag: string) => { const i = argv.indexOf(flag); return i >= 0 ? argv.splice(i, 2)[1] : undefined; };
  const has = (flag: string) => { const i = argv.indexOf(flag); if (i < 0) return false; argv.splice(i, 1); return true; };
  const run = value('--run'), route = value('--route'), seed = value('--seed'), segment = value('--segment');
  const trace = has('--trace'), gap = Number(value('--gap') ?? 8);
  if (!run) throw new Error('usage: bun tools/route-ledger.ts --run <id> [--route <name>] [--seed <n>] [--segment <id>] [--trace] [--gap 8]');
  const seeds = fetchRun(run, { route }).filter(r => !seed || r.seed === Number(seed));
  if (!seeds.length) throw new Error(`run ${run} has no route-chain artifacts${route ? ` for ${route}` : ''}`);
  for (const r of seeds) printSeed(r, { segment, trace, gap });
}
