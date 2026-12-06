import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { analyze, behindRefusal, compareSeeds, definitionChanges, formatCompare, pairRuns, pickBaseRun, routeRunTitle, segmentSignature } from './route-impact';
import type { SeedRun } from './route-runs';

const routes = [
  { name: 'strict', segments: [{ id: 'start', key: 'r:strict:00' }, { id: 'cook', key: 'r:strict:01' }, { id: 'hetty', key: 'r:strict:02' }] },
  { name: 'ghost', segments: [{ id: 'start', key: 'r:ghost:00' }, { id: 'ghost', key: 'r:ghost:01' }] },
];
const closures = new Map([
  ['r:strict:00', new Set(['start.ts'])],
  ['r:strict:01', new Set(['cook-job.ts', 'modes.ts', 'wool.ts'])],
  ['r:strict:02', new Set(['cook-job.ts', 'modes.ts', 'wool.ts'])],
  ['r:ghost:00', new Set(['start.ts'])],
  ['r:ghost:01', new Set(['priest.ts', 'modes.ts', 'wool.ts'])],
  ['case:wool', new Set(['wool.ts'])],
]);
const base = { routes, closures, harness: new Set(['bench-exec.ts']), definitionChanged: new Set<string>(), otherCases: ['case:wool'] };

test('a changed worker marks the segments that run it and every later segment of the route', () => {
  const x = analyze({ ...base, changed: ['cook-job.ts'] });
  const strict = x.routes.find(r => r.name === 'strict')!;
  expect(strict.first).toBe(1);
  expect(strict.segments.map(s => [s.id, s.files, s.downstream])).toEqual([['start', [], false], ['cook', ['cook-job.ts'], false], ['hetty', ['cook-job.ts'], true]]);
  expect(x.routes.find(r => r.name === 'ghost')!.first).toBeNull();
});

test('a later segment with no changed code is still listed: its start state may change', () => {
  const x = analyze({ ...base, changed: ['start.ts'] });
  const strict = x.routes.find(r => r.name === 'strict')!;
  expect(strict.first).toBe(0);
  expect(strict.segments.filter(s => s.downstream).map(s => s.id)).toEqual(['cook', 'hetty']);
});

test('module records narrow the static closure; a segment without a record keeps it', () => {
  const runtime = new Map([['r:strict:01', new Set(['cook-job.ts'])], ['r:strict:02', new Set(['cook-job.ts'])]]);
  const x = analyze({ ...base, changed: ['wool.ts'], runtime });
  expect(x.routes.find(r => r.name === 'strict')!.first).toBeNull();
  const ghost = x.routes.find(r => r.name === 'ghost')!.segments[1]!;
  expect([ghost.files, ghost.source]).toEqual([['wool.ts'], 'static']);
  expect(x.cases).toEqual([{ key: 'case:wool', files: ['wool.ts'] }]);
});

test('a module record keeps the data files of the static closure', () => {
  const withData = new Map([...closures, ['r:strict:01', new Set(['cook-job.ts', 'talk-plans.json'])]]);
  const runtime = new Map([['r:strict:01', new Set(['cook-job.ts'])]]);
  const x = analyze({ ...base, closures: withData, changed: ['talk-plans.json'], runtime });
  expect(x.routes.find(r => r.name === 'strict')!.segments[1]!.files).toEqual(['talk-plans.json']);
});

test('a route-table entry change marks its segment with no code change', () => {
  const x = analyze({ ...base, changed: ['route-cases.ts'], definitionChanged: new Set(['r:strict:01']) });
  const strict = x.routes.find(r => r.name === 'strict')!;
  expect(strict.first).toBe(1);
  expect(strict.segments[1]!.definition).toBe(true);
});

test('a harness change affects every segment and case', () => {
  const x = analyze({ ...base, changed: ['bench-exec.ts'] });
  expect(x.routes.every(r => r.first === 0)).toBe(true);
  expect(x.harness).toEqual(['bench-exec.ts']);
});

test('entry scripts outside every case are reported when they run changed code', () => {
  const entries = new Map([['scripts/swarm.ts', new Set(['cook-job.ts'])], ['scripts/other.ts', new Set(['x.ts'])]]);
  expect(analyze({ ...base, changed: ['cook-job.ts'], entries }).uncovered).toEqual([{ entry: 'scripts/swarm.ts', files: ['cook-job.ts'] }]);
});

test('route-table signatures: a new or edited segment is a change, an equal one is not', () => {
  const s = (args: string[]) => segmentSignature({ script: 'a.ts', args, pass: (t: string) => t === 'ok' });
  expect(definitionChanges({ k1: s(['A']), k2: s(['B']) }, { k1: s(['A']), k2: s(['B', 'C']), k3: s([]) })).toEqual(new Set(['k2', 'k3']));
});

const seed = (ticks: (number | null)[]): SeedRun => ({
  route: 'strict', seed: 7, sha: 'x'.repeat(40), dir: '.', ok: ticks.every(t => t !== null), ticks: null,
  segments: ticks.map((t, i) => ({ i, id: `s${i}`, name: `0${i}-s${i}`, save: null, log: null, modules: null, row: t === null ? { ok: false, ticks: null } : { ok: true, ticks: t } })),
});

test('comparing runs pairs segments and flags a failed head segment', () => {
  const rows = compareSeeds(seed([5, 400, 250]), seed([5, 390, null]));
  expect(rows.map(r => [r.segment, r.baseTicks, r.headTicks, r.headOk])).toEqual([['00-s0', 5, 5, true], ['01-s1', 400, 390, true], ['02-s2', 250, null, false]]);
  const out = formatCompare(rows);
  expect(out.failed).toBe(true);
  expect(out.text).toContain('400->390 -10');
  expect(out.text).toContain('250->FAIL');
});

test('a segment only the head route has is shown as new, not as a base failure', () => {
  const out = formatCompare(compareSeeds(seed([5, 400]), seed([5, 400, 239])));
  expect(out.text).toContain('new 239');
  expect(out.text).not.toContain('FAIL');
  expect([out.failed, out.outcome]).toEqual([false, true]);
});

test('a segment the change removes is an outcome change, not a head failure', () => {
  const out = formatCompare(compareSeeds(seed([5, 400, 239]), seed([5, 400])));
  expect(out.text).toContain('239->removed');
  expect([out.failed, out.outcome]).toEqual([false, true]);
});

test('a segment put into the route pairs every later segment by its bare id, in head order', () => {
  // ironman-board-order: fm-30-unlock went in at 15, so 15-wc-3t-draynor became 16-wc-3t-draynor.
  const run = (segs: [string, number | null][]): SeedRun => ({
    ...seed([]), segments: segs.map(([id, t], i) => ({ i: 14 + i, id, name: `${14 + i}-${id}`, save: null, log: null, modules: null, row: t === null ? { ok: false, ticks: null } : { ok: true, ticks: t } })),
  });
  const base = run([['smith-15-unlock', 300], ['wc-3t-draynor', 900], ['fm-willows', 700], ['old-tail', 50]]);
  const head = run([['smith-15-unlock', 300], ['fm-30-unlock', 400], ['wc-3t-draynor', 880], ['fm-willows', 720]]);
  const rows = compareSeeds(base, head);
  expect(rows.map(r => [r.segment, r.baseSegment ?? null, r.baseTicks, r.headTicks, !!r.baseAbsent, !!r.headAbsent])).toEqual([
    ['14-smith-15-unlock', null, 300, 300, false, false],
    ['15-fm-30-unlock', null, null, 400, true, false],
    ['16-wc-3t-draynor', '15-wc-3t-draynor', 900, 880, false, false],
    ['17-fm-willows', '16-fm-willows', 700, 720, false, false],
    ['17-old-tail', null, 50, null, false, true],
  ]);
  const out = formatCompare(rows);
  expect(out.text).toContain('900->880 -20');
  expect(out.text).toContain('new 400');
  expect(out.text).toContain('50->removed');
  expect(out.text).toContain('moved (base -> head): 15-wc-3t-draynor -> 16-wc-3t-draynor, 16-fm-willows -> 17-fm-willows');
  expect(out.text.indexOf('15-fm-30-unlock')).toBeLessThan(out.text.indexOf('16-wc-3t-draynor'));
  expect([out.failed, out.outcome]).toEqual([false, true]);
});

test('a seed with no artifact on either side, or no rows at all, is missing evidence and fails', () => {
  const s = (seedNo: number) => ({ ...seed([5, 400]), seed: seedNo });
  const p = pairRuns([s(7), s(8)], [s(7)], [7, 8, 9]);
  expect(p.missing).toEqual(['head strict seed 8: no artifact', 'head strict seed 9: no artifact', 'base strict seed 9: no artifact']);
  expect(formatCompare(p.rows, p.missing).failed).toBe(true);
  const none = formatCompare([], []);
  expect([none.failed, none.text.includes('RESULT evidence missing')]).toEqual([true, true]);
});

test('pickBaseRun reuses only a plain passing or running run of the same route and seeds', () => {
  const jobs: Record<number, string[]> = {
    1: ['route-chain strict s7', 'route-chain strict s8', 'route-chain strict s9'],
    2: ['route-chain strict s7', 'route-chain strict s8', 'route-chain strict s9'],
    3: ['route-chain strict s7'],
    4: ['route-chain ghost s7', 'route-chain ghost s8', 'route-chain ghost s9'],
    5: ['route-chain strict s7', 'route-chain strict s8', 'route-chain strict s9'],
    6: ['route-chain strict s7', 'route-chain strict s8', 'route-chain strict s9'],
  };
  const title = routeRunTitle('strict', '7,8,9');
  const run = (id: number, status: string, conclusion: string | null, display_title = title) => ({ id, status, conclusion, display_title });
  const sha = 'a'.repeat(40);
  const art = (seedNo: number, expired = false, route = 'strict') => ({ name: `route-chain-${route}-s${seedNo}-${sha}`, expired });
  const arts: Record<number, ReturnType<typeof art>[]> = { 2: [art(7), art(8), art(9)], 5: [], 6: [art(7), art(8), art(9)], 7: [art(7), art(8, true), art(9)], 8: [art(7), art(8), art(9, false, 'ghost')] };
  jobs[7] = jobs[8] = jobs[2]!;
  const pick = (runs: ReturnType<typeof run>[]) => pickBaseRun(runs, id => jobs[id]!, 'strict', '7,8,9', id => arts[id] ?? []);
  expect(pick([run(1, 'completed', 'failure'), run(2, 'completed', 'success')])).toBe('2');
  expect(pick([run(5, 'in_progress', null)])).toBe('5');
  expect(pick([run(1, 'completed', 'cancelled'), run(3, 'completed', 'success'), run(4, 'completed', 'success')])).toBeUndefined();
  // A run started with route arguments (--from, --set), with a bench_ref, or before ci.yml named its runs is never a base.
  expect(pick([run(6, 'completed', 'success', 'CI route=strict seeds=7,8,9 args=--from cook ref=')])).toBeUndefined();
  expect(pick([run(6, 'completed', 'success', 'CI route=strict seeds=7,8,9 args= ref=claude/other')])).toBeUndefined();
  expect(pick([run(6, 'completed', 'success', 'CI route=strict seeds=7,8,9 args=')])).toBeUndefined();
  expect(pick([run(6, 'completed', 'success', 'CI')])).toBeUndefined();
  // A finished run whose artifact for a seed expired, or holds another route's, gives no base: the next one is used.
  expect(pick([run(7, 'completed', 'success'), run(8, 'completed', 'success'), run(2, 'completed', 'success')])).toBe('2');
});

test('ci.yml route run titles name the bench_ref, as routeRunTitle expects', () => {
  const yml = readFileSync(resolve(import.meta.dir, '../.github/workflows/ci.yml'), 'utf8');
  const runName = /^run-name: (.*)$/m.exec(yml)?.[1] ?? '';
  expect(runName).toContain("format('CI route={0} seeds={1} args={2} ref={3}', inputs.route_chain, inputs.bench_seeds, inputs.route_args, inputs.bench_ref)");
  expect(routeRunTitle('strict', '7,8,9')).toBe('CI route=strict seeds=7,8,9 args= ref=');
});

test('--run refuses a branch that lacks base commits: their changes would read as the branch change', () => {
  expect(behindRefusal(0, 'claude/x', 'master')).toBeNull();
  expect(behindRefusal(4, 'claude/x', 'master')).toBe('rebase claude/x onto origin/master first: it lacks 4 commit(s) of master, whose changes would show as its own');
});
