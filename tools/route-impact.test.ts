import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { SAVE_FINGERPRINT_VERSION } from '../packages/core/src/player-save';
import { DEP_CACHE_VERSION, ROUTE_QUERY_MODULE } from '../scripts/measure/dep-cache';
import { buildRouteManifest } from '../scripts/measure/route-manifest';
import {
  analyze, behindRefusal, changedFilesBetween, classifyGitStatus, compareSeeds, definitionChanges, DIRTY_TREE_STATUS_ARGS, dirtyTreeRefusal,
  dispatchBatch, findModuleRunsAsync, formatCompare, formatImpact, gitBlobDigestAt, gitSdkPatchFilesAt, gitTreeEntry,
  orderRoutesLongestFirst, pairRuns, parseDispatchedRunId, pickContentAddressedRun, planClosureReuse,
  materializeAt, prefetchGitBlobDigestsAt, routeRunTitle, segmentSignature, staticFullChainRefusal, type ClosureCacheSnapshot,
} from './route-impact';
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

test('pickContentAddressedRun reuses only a plain passing or running run of the same route and seeds', () => {
  const jobs: Record<number, string[]> = {
    1: ['route-chain strict s7', 'route-chain strict s8', 'route-chain strict s9'],
    2: ['route-chain strict s7', 'route-chain strict s8', 'route-chain strict s9'],
    3: ['route-chain strict s7'],
    4: ['route-chain ghost s7', 'route-chain ghost s8', 'route-chain ghost s9'],
    5: ['route-chain strict s7', 'route-chain strict s8', 'route-chain strict s9'],
    6: ['route-chain strict s7', 'route-chain strict s8', 'route-chain strict s9'],
  };
  const title = routeRunTitle('strict', '7,8,9');
  const sha = 'a'.repeat(40);
  const run = (id: number, status: string, conclusion: string | null, display_title = title) => ({ id, status, conclusion, display_title, head_sha: sha });
  const art = (seedNo: number, expired = false, route = 'strict') => ({ name: `route-chain-${route}-s${seedNo}-${sha}`, expired });
  const arts: Record<number, ReturnType<typeof art>[]> = { 2: [art(7), art(8), art(9)], 5: [], 6: [art(7), art(8), art(9)], 7: [art(7), art(8, true), art(9)], 8: [art(7), art(8), art(9, false, 'ghost')] };
  jobs[7] = jobs[8] = jobs[2]!;
  const pick = (runs: ReturnType<typeof run>[]) => pickContentAddressedRun({
    runs, route: 'strict', seeds: '7,8,9', targetSha: sha, segmentSignatures: [],
    harnessFiles: [], sdkPatchFiles: [], conservativeClosure: new Set(),
    jobsOf: id => jobs[id]!, artifactsOf: id => arts[id] ?? [], manifestsOf: () => null,
    diffBetween: () => [], treeEntryAt: () => '160000 commit deadbeef\tvendor/rs-sdk', digestAt: () => '-',
  })?.id;
  expect(pick([run(1, 'completed', 'failure'), run(2, 'completed', 'success')])).toBe('2');
  expect(pick([run(5, 'in_progress', null)])).toBe('5');
  expect(pick([run(1, 'completed', 'cancelled'), run(3, 'completed', 'success'), run(4, 'completed', 'success')])).toBeUndefined();
  // A run started with route arguments (--from, --set), with a bench_ref, or before ci.yml named its runs is never a base.
  expect(pick([run(6, 'completed', 'success', 'CI route=strict seeds=7,8,9 args=--from cook ref=')])).toBeUndefined();
  expect(pick([run(6, 'completed', 'success', 'CI route=strict seeds=7,8,9 args= ref=claude/other')])).toBeUndefined();
  expect(pick([run(6, 'completed', 'success', 'Rehearsal CI route=strict seeds=7,8,9 args= ref=')])).toBeUndefined();
  expect(pick([run(6, 'completed', 'success', 'CI route=strict seeds=7,8,9 args=')])).toBeUndefined();
  expect(pick([run(6, 'completed', 'success', 'CI')])).toBeUndefined();
  // A finished run whose artifact for a seed expired, or holds another route's, gives no base: the next one is used.
  expect(pick([run(7, 'completed', 'success'), run(8, 'completed', 'success'), run(2, 'completed', 'success')])).toBe('2');
});

test('ci.yml route run titles name the bench_ref, as routeRunTitle expects', () => {
  const yml = readFileSync(resolve(import.meta.dir, '../.github/workflows/ci.yml'), 'utf8');
  const runName = /^run-name: (.*)$/m.exec(yml)?.[1] ?? '';
  expect(runName).toStartWith("${{ (inputs.public_plan != '' || inputs.plan_account != '') && 'Rehearsal ' || '' }}");
  expect(runName).toContain("format('CI route={0} seeds={1} args={2} ref={3}', inputs.route_chain, inputs.bench_seeds, inputs.route_args, inputs.bench_ref)");
  expect(routeRunTitle('strict', '7,8,9')).toBe('CI route=strict seeds=7,8,9 args= ref=');
});

test('--run refuses a branch that lacks base commits: their changes would read as the branch change', () => {
  expect(behindRefusal(0, 'claude/x', 'master')).toBeNull();
  expect(behindRefusal(4, 'claude/x', 'master')).toBe('rebase claude/x onto origin/master first: it lacks 4 commit(s) of master, whose changes would show as its own');
  expect(dirtyTreeRefusal('')).toBeNull();
  expect(dirtyTreeRefusal(' m vendor/rs-sdk\n')).toBeNull();
  expect(dirtyTreeRefusal(' M packages/core/src/walk.ts\n')).toContain('commit and push');
  expect(dirtyTreeRefusal(' m vendor/rs-sdk\n M packages/core/src/walk.ts\n')).toContain('commit and push');
  expect(DIRTY_TREE_STATUS_ARGS).toContain('--ignore-submodules=dirty');
});

test('BUG-R1: runtime module records still mark Worker thread scripts, content packs, and bunfig.toml', () => {
  const runtime = new Map([
    ['r:strict:01', new Set(['cook-job.ts', ROUTE_QUERY_MODULE, 'packages/core/src/loop-watchdog.ts', 'packages/core/src/obj-pack.ts'])],
  ]);
  for (const file of [
    'packages/core/src/route-worker.ts',
    'packages/core/src/loop-watchdog-worker.ts',
    'vendor/rs-sdk/server/content/pack/obj.pack',
    'bunfig.toml',
  ]) {
    const out = analyze({ ...base, changed: [file], runtime });
    expect(out.routes[0]!.first).toBe(1);
    expect(out.routes[0]!.segments[1]!.files).toEqual([file]);
  }
});

test('pickContentAddressedRun reuses a head run dispatched with only --hydrate-run, never one with other arguments', () => {
  const sha = 'c'.repeat(40);
  const jobs = [7, 8, 9].map(s => `route-chain strict s${s}`);
  const arts = [7, 8, 9].map(s => ({ name: `route-chain-strict-s${s}-${sha}`, expired: false }));
  const pick = (title: string) => pickContentAddressedRun({
    runs: [{ id: 200, status: 'completed', conclusion: 'success', display_title: title, head_sha: sha, head_branch: 'agent/topic' }],
    route: 'strict', seeds: '7,8,9', targetSha: sha, segmentSignatures: [],
    harnessFiles: [], sdkPatchFiles: [], conservativeClosure: new Set(),
    jobsOf: () => jobs, artifactsOf: () => arts, manifestsOf: () => null,
    diffBetween: () => [], treeEntryAt: () => '160000 commit deadbeef\tvendor/rs-sdk', digestAt: () => '-',
  });
  expect(pick(routeRunTitle('strict', '7,8,9', '--hydrate-run 123456'))).toEqual({ id: '200', sha, branch: 'agent/topic', mode: 'exact' });
  expect(pick(routeRunTitle('strict', '7,8,9', '--hydrate-run 123456 --set FOO=1'))).toBeUndefined();
  expect(pick(routeRunTitle('strict', '7,8,9', '--hydrate-run abc'))).toBeUndefined();
  expect(pick(routeRunTitle('strict', '7,8,9', '--no-cache'))).toBeUndefined();
});

test('BUG-R2: segmentSignature includes companion definitions', () => {
  const a = segmentSignature({ script: 'a.ts', args: [], pass: () => true, companions: [{ suffix: 'alt', preset: 'p1' }] });
  const b = segmentSignature({ script: 'a.ts', args: [], pass: () => true, companions: [{ suffix: 'alt', preset: 'p2' }] });
  expect(a).not.toBe(b);
});

test('BUG-R5: pickContentAddressedRun reuses queued runs with no materialized jobs yet and checks artifact SHA', () => {
  const title = routeRunTitle('strict', '7,8,9');
  const shaA = 'a'.repeat(40), shaB = 'b'.repeat(40);
  const runs = [
    { id: 10, status: 'queued', conclusion: null, display_title: title, head_sha: shaA },
    { id: 11, status: 'completed', conclusion: 'success', display_title: title, head_sha: shaA },
  ];
  const pick = (run: (typeof runs)[number], jobs: string[], arts: { name: string; expired: boolean }[]) => pickContentAddressedRun({
    runs: [run], route: 'strict', seeds: '7,8,9', targetSha: shaA, segmentSignatures: [],
    harnessFiles: [], sdkPatchFiles: [], conservativeClosure: new Set(),
    jobsOf: () => jobs, artifactsOf: () => arts, manifestsOf: () => null,
    diffBetween: () => [], treeEntryAt: () => '160000 commit deadbeef\tvendor/rs-sdk', digestAt: () => '-',
  })?.id;
  expect(pick(runs[0]!, [], [])).toBe('10');
  const wrongShaArts = [7, 8, 9].map(s => ({ name: `route-chain-strict-s${s}-${shaB}`, expired: false }));
  expect(pick(runs[1]!, [7, 8, 9].map(s => `route-chain strict s${s}`), wrongShaArts)).toBeUndefined();
});

test('content-addressed cross-commit and cross-branch reuse hits on unchanged inputs and fails closed on every adversarial mutation', () => {
  const title = routeRunTitle('strict', '7,8,9');
  const shaBase = '1'.repeat(40);
  const shaPr = '2'.repeat(40);
  const shaMaster = '3'.repeat(40);
  const jobs = [7, 8, 9].map(s => `route-chain strict s${s}`);
  const arts = (sha: string) => [7, 8, 9].map(s => ({ name: `route-chain-strict-s${s}-${sha}`, expired: false }));
  const segSigs = [{ key: 'r:strict:00', signature: 'sig0' }, { key: 'r:strict:01', signature: 'sig1' }];
  const harnessFiles = ['bunfig.toml', 'scripts/measure/bench-exec.ts'];
  const sdkPatchFiles = ['patches/rs-sdk-working.patch', 'rs-sdk.pin'];
  const conservativeClosure = new Set([
    ...harnessFiles, ...sdkPatchFiles, 'scripts/measure/route-cases.ts', 'seg0.ts', 'seg1.ts', 'unused-branch.ts',
    'packages/core/src/route-worker.ts', 'vendor/rs-sdk/server/content/pack/obj.pack',
  ]);

  const filesBySha: Record<string, Record<string, string>> = {
    [shaBase]: {
      'bunfig.toml': 'h1', 'scripts/measure/bench-exec.ts': 'h2',
      'patches/rs-sdk-working.patch': 'p1', 'rs-sdk.pin': 'p2',
      'seg0.ts': 's0', 'seg1.ts': 's1', 'unused-branch.ts': 'u1',
      'packages/core/src/route-worker.ts': 'rw1', 'vendor/rs-sdk/server/content/pack/obj.pack': 'obj1',
    },
    [shaPr]: {
      'bunfig.toml': 'h1', 'scripts/measure/bench-exec.ts': 'h2',
      'patches/rs-sdk-working.patch': 'p1', 'rs-sdk.pin': 'p2',
      'seg0.ts': 's0', 'seg1.ts': 's1', 'unused-branch.ts': 'u2-changed',
      'packages/core/src/route-worker.ts': 'rw1', 'vendor/rs-sdk/server/content/pack/obj.pack': 'obj1',
    },
    [shaMaster]: {
      'bunfig.toml': 'h1', 'scripts/measure/bench-exec.ts': 'h2',
      'patches/rs-sdk-working.patch': 'p1', 'rs-sdk.pin': 'p2',
      'seg0.ts': 's0', 'seg1.ts': 's1', 'unused-branch.ts': 'u2-changed',
      'packages/core/src/route-worker.ts': 'rw1', 'vendor/rs-sdk/server/content/pack/obj.pack': 'obj1',
    },
  };
  const digestAt = (sha: string, rel: string) => filesBySha[sha]?.[rel] ?? '-';
  const makeManifest = (seed: number, depVer = DEP_CACHE_VERSION, fpVer = SAVE_FINGERPRINT_VERSION) => ({
    ...buildRouteManifest({
      route: 'strict',
      seed,
      harness: { 'bunfig.toml': 'h1', 'scripts/measure/bench-exec.ts': 'h2' },
      sdkAndPatches: { 'patches/rs-sdk-working.patch': 'p1', 'rs-sdk.pin': 'p2' },
      vendorTreeDigest: 'v1',
      segments: [
        { i: 0, id: 'start', key: 'r:strict:00', signature: 'sig0', caseHash: 'c0', startFingerprint: 'new-account', endFingerprint: 'fp0', ticks: 3, ok: true, depSource: 'loaded', deps: { 'seg0.ts': 's0', 'bunfig.toml': 'h1' } },
        { i: 1, id: 'cook', key: 'r:strict:01', signature: 'sig1', caseHash: 'c1', startFingerprint: 'fp0', endFingerprint: 'fp1', ticks: 360, ok: true, depSource: 'loaded', deps: { 'seg1.ts': 's1', 'packages/core/src/route-worker.ts': 'rw1', 'vendor/rs-sdk/server/content/pack/obj.pack': 'obj1', 'bunfig.toml': 'h1' } },
      ],
    }),
    depCacheVersion: depVer,
    saveFingerprintVersion: fpVer,
  });

  // 1. Cross-branch PR -> master zero-diff reuse (never re-run master per PR!).
  const crossBranch = pickContentAddressedRun({
    runs: [{ id: 100, status: 'completed', conclusion: 'success', display_title: title, head_sha: shaPr, head_branch: 'agy/feature' }],
    route: 'strict', seeds: '7,8,9', targetSha: shaMaster, segmentSignatures: segSigs,
    harnessFiles, sdkPatchFiles, conservativeClosure,
    jobsOf: () => jobs, artifactsOf: () => arts(shaPr), manifestsOf: () => null,
    diffBetween: () => ['docs/plans/joined-plan.md'],
    treeEntryAt: () => '160000 commit deadbeef\tvendor/rs-sdk',
    digestAt,
  });
  expect(crossBranch).toEqual({ id: '100', sha: shaPr, branch: 'agy/feature', mode: 'zero-diff' });

  // 2. In-progress run reuse on unrelated master push (eliminates concurrent stampede).
  const inFlight = pickContentAddressedRun({
    runs: [{ id: 101, status: 'in_progress', conclusion: null, display_title: title, head_sha: shaBase, head_branch: 'master' }],
    route: 'strict', seeds: '7,8,9', targetSha: shaMaster, segmentSignatures: segSigs,
    harnessFiles, sdkPatchFiles, conservativeClosure,
    jobsOf: () => jobs, artifactsOf: () => [], manifestsOf: () => null,
    diffBetween: () => ['README.md'],
    treeEntryAt: () => '160000 commit deadbeef\tvendor/rs-sdk',
    digestAt,
  });
  expect(inFlight).toEqual({ id: '101', sha: shaBase, branch: 'master', mode: 'zero-diff' });

  // 3. Manifest-based reuse when an unused static-closure file changed but every loaded dep + Worker + pack + harness matches.
  const manifestHit = pickContentAddressedRun({
    runs: [{ id: 102, status: 'completed', conclusion: 'success', display_title: title, head_sha: shaBase, head_branch: 'master' }],
    route: 'strict', seeds: '7,8,9', targetSha: shaMaster, segmentSignatures: segSigs,
    harnessFiles, sdkPatchFiles, conservativeClosure,
    jobsOf: () => jobs, artifactsOf: () => arts(shaBase),
    manifestsOf: () => new Map([7, 8, 9].map(s => [s, makeManifest(s)])),
    diffBetween: () => ['unused-branch.ts'],
    treeEntryAt: () => '160000 commit deadbeef\tvendor/rs-sdk',
    digestAt,
  });
  expect(manifestHit).toEqual({ id: '102', sha: shaBase, branch: 'master', mode: 'manifest' });

  // 4. Adversarial MUST-MISS cases:
  // (a) vendor/rs-sdk submodule bump
  expect(pickContentAddressedRun({
    runs: [{ id: 102, status: 'completed', conclusion: 'success', display_title: title, head_sha: shaBase, head_branch: 'master' }],
    route: 'strict', seeds: '7,8,9', targetSha: shaMaster, segmentSignatures: segSigs,
    harnessFiles, sdkPatchFiles, conservativeClosure,
    jobsOf: () => jobs, artifactsOf: () => arts(shaBase),
    manifestsOf: () => new Map([7, 8, 9].map(s => [s, makeManifest(s)])),
    diffBetween: () => [],
    treeEntryAt: sha => sha === shaBase ? '160000 commit aaaa\tvendor/rs-sdk' : '160000 commit bbbb\tvendor/rs-sdk',
    digestAt,
  })).toBeUndefined();

  // (b) 1-byte mutation in route-worker.ts or obj.pack or bunfig.toml or patches/*.patch
  for (const mutated of ['packages/core/src/route-worker.ts', 'vendor/rs-sdk/server/content/pack/obj.pack', 'bunfig.toml', 'patches/rs-sdk-working.patch']) {
    expect(pickContentAddressedRun({
      runs: [{ id: 102, status: 'completed', conclusion: 'success', display_title: title, head_sha: shaBase, head_branch: 'master' }],
      route: 'strict', seeds: '7,8,9', targetSha: shaMaster, segmentSignatures: segSigs,
      harnessFiles, sdkPatchFiles, conservativeClosure,
      jobsOf: () => jobs, artifactsOf: () => arts(shaBase),
      manifestsOf: () => new Map([7, 8, 9].map(s => [s, makeManifest(s)])),
      diffBetween: () => [mutated],
      treeEntryAt: () => '160000 commit deadbeef\tvendor/rs-sdk',
      digestAt: (sha, rel) => sha === shaMaster && rel === mutated ? 'MUTATED' : digestAt(sha, rel),
    })).toBeUndefined();
  }

  // (c) Pre-B-1 manifest version (depCacheVersion=1) refuses manifest reuse when diff touches closure.
  expect(pickContentAddressedRun({
    runs: [{ id: 102, status: 'completed', conclusion: 'success', display_title: title, head_sha: shaBase, head_branch: 'master' }],
    route: 'strict', seeds: '7,8,9', targetSha: shaMaster, segmentSignatures: segSigs,
    harnessFiles, sdkPatchFiles, conservativeClosure,
    jobsOf: () => jobs, artifactsOf: () => arts(shaBase),
    manifestsOf: () => new Map([7, 8, 9].map(s => [s, makeManifest(s, DEP_CACHE_VERSION - 1)])),
    diffBetween: () => ['unused-branch.ts'],
    treeEntryAt: () => '160000 commit deadbeef\tvendor/rs-sdk',
    digestAt,
  })).toBeUndefined();

  // (d) Finding #1: baseSha lookup (allowCodeZeroDiff: false) must NOT zero-diff hit when HEAD removed an import
  // (`packages/core/src/helper.ts` is absent from HEAD's conservativeClosure, but M1->M2 modified it); falls through
  // to manifest check which catches the digest mismatch and refuses reuse.
  expect(pickContentAddressedRun({
    runs: [{ id: 103, status: 'completed', conclusion: 'success', display_title: title, head_sha: shaBase, head_branch: 'master' }],
    route: 'strict', seeds: '7,8,9', targetSha: shaMaster, segmentSignatures: segSigs,
    harnessFiles, sdkPatchFiles, conservativeClosure,
    allowCodeZeroDiff: false,
    jobsOf: () => jobs, artifactsOf: () => arts(shaBase),
    manifestsOf: () => new Map([7, 8, 9].map(s => {
      const m = makeManifest(s);
      m.allDeps['packages/core/src/helper.ts'] = 'helper-v1';
      return [s, m];
    })),
    diffBetween: () => ['packages/core/src/helper.ts'],
    treeEntryAt: () => '160000 commit deadbeef\tvendor/rs-sdk',
    digestAt: (sha, rel) => rel === 'packages/core/src/helper.ts' ? (sha === shaBase ? 'helper-v1' : 'helper-v2') : digestAt(sha, rel),
  })).toBeUndefined();
  // Pure doc/test diff on baseSha (allowCodeZeroDiff: false) still gets instant zero-diff reuse.
  expect(pickContentAddressedRun({
    runs: [{ id: 103, status: 'completed', conclusion: 'success', display_title: title, head_sha: shaBase, head_branch: 'master' }],
    route: 'strict', seeds: '7,8,9', targetSha: shaMaster, segmentSignatures: segSigs,
    harnessFiles, sdkPatchFiles, conservativeClosure,
    allowCodeZeroDiff: false,
    jobsOf: () => jobs, artifactsOf: () => arts(shaBase), manifestsOf: () => null,
    diffBetween: () => ['docs/plans/joined-plan.md', 'packages/core/test/foo.test.ts'],
    treeEntryAt: () => '160000 commit deadbeef\tvendor/rs-sdk',
    digestAt,
  })).toEqual({ id: '103', sha: shaBase, branch: 'master', mode: 'zero-diff' });

  // (e) Finding #2: adding/deleting patches/extra.patch between candSha and targetSha must refuse even manifest reuse
  // (cannot bypass via vendorMatched: true even if HEAD deleted patches/extra.patch from sdkPatchFiles).
  expect(pickContentAddressedRun({
    runs: [{ id: 104, status: 'completed', conclusion: 'success', display_title: title, head_sha: shaBase, head_branch: 'master' }],
    route: 'strict', seeds: '7,8,9', targetSha: shaMaster, segmentSignatures: segSigs,
    harnessFiles, sdkPatchFiles, conservativeClosure,
    jobsOf: () => jobs, artifactsOf: () => arts(shaBase),
    manifestsOf: () => new Map([7, 8, 9].map(s => [s, makeManifest(s)])),
    diffBetween: () => ['patches/extra.patch'],
    treeEntryAt: () => '160000 commit deadbeef\tvendor/rs-sdk',
    digestAt,
  })).toBeUndefined();
});

test('gitBlobDigestAt, changedFilesBetween, gitSdkPatchFilesAt, and gitTreeEntry resolve real commits cleanly', () => {
  const dir = mkdtempSync(join(tmpdir(), 'route-impact-git-'));
  const g = (args: string[]) => {
    const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  try {
    g(['init', '-q']);
    g(['config', 'user.email', 'test@example.com']);
    g(['config', 'user.name', 'Test']);
    mkdirSync(join(dir, 'src'), { recursive: true });
    mkdirSync(join(dir, 'patches'), { recursive: true });
    writeFileSync(join(dir, 'src/a.ts'), 'export const x = 1;\n');
    mkdirSync(join(dir, 'src/sub'));
    mkdirSync(join(dir, 'knowledge'));
    writeFileSync(join(dir, 'knowledge/gear.json'), '[]');
    writeFileSync(join(dir, 'src/table.ts'), "import './sub'; import './absent'; const path = './data.json'; join(ROOT, 'knowledge', 'gear.json');");
    writeFileSync(join(dir, 'src/sub/index.ts'), "import '../a'; import '../table'; // café");
    writeFileSync(join(dir, 'src/data.json'), '{"price":7}');
    writeFileSync(join(dir, 'rs-sdk.pin'), 'abc123\n');
    writeFileSync(join(dir, 'patches/a.patch'), 'diff1\n');
    writeFileSync(join(dir, 'README.md'), 'v1\n');
    g(['add', '.']);
    g(['commit', '-q', '-m', 'c1']);
    const c1 = g(['rev-parse', 'HEAD']);

    writeFileSync(join(dir, 'README.md'), 'v2\n');
    writeFileSync(join(dir, 'patches/b.patch'), 'diff2\n');
    g(['add', '.']);
    g(['commit', '-q', '-m', 'c2']);
    const c2 = g(['rev-parse', 'HEAD']);

    expect(changedFilesBetween(c1, c2, dir)).toEqual(['README.md', 'patches/b.patch']);
    expect(gitSdkPatchFilesAt(c1, dir)).toEqual(['patches/a.patch', 'rs-sdk.pin']);
    expect(gitSdkPatchFilesAt(c2, dir)).toEqual(['patches/a.patch', 'patches/b.patch', 'rs-sdk.pin']);
    prefetchGitBlobDigestsAt(c1, ['src/a.ts', 'README.md', 'missing.ts'], dir);
    prefetchGitBlobDigestsAt(c2, ['src/a.ts', 'README.md'], dir);
    expect(gitBlobDigestAt(c1, 'src/a.ts', dir)).toBe(gitBlobDigestAt(c2, 'src/a.ts', dir));
    expect(gitBlobDigestAt(c1, 'README.md', dir)).not.toBe(gitBlobDigestAt(c2, 'README.md', dir));
    expect(gitBlobDigestAt(c1, 'missing.ts', dir)).toBe('-');
    expect(gitTreeEntry(c1, 'src/a.ts', dir)).toBe(gitTreeEntry(c2, 'src/a.ts', dir));
    writeFileSync(join(dir, 'src/a.ts'), 'uncommitted');
    const table = materializeAt(c1, 'src/table.ts', dir);
    expect(readFileSync(join(table, '../sub/index.ts'), 'utf8')).toContain('café');
    expect(readFileSync(join(table, '../a.ts'), 'utf8')).toContain('export const x = 1;');
    expect(readFileSync(join(table, '../data.json'), 'utf8')).toBe('{"price":7}');
    expect(readFileSync(join(table, '../../knowledge/gear.json'), 'utf8')).toBe('[]');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('orderRoutesLongestFirst schedules long-pole routes before short routes', () => {
  const ordered = orderRoutesLongestFirst([
    'ironman-duke-start', 'ironman-strict', 'ironman-plan-stages', 'ironman-board-order', 'ironman-qp-free-early',
  ]);
  expect(ordered).toEqual([
    'ironman-board-order', 'ironman-plan-stages', 'ironman-qp-free-early', 'ironman-strict', 'ironman-duke-start',
  ]);
  const withCustom = orderRoutesLongestFirst(['custom-short', 'custom-long'], new Map([['custom-short', 2], ['custom-long', 15]]));
  expect(withCustom).toEqual(['custom-long', 'custom-short']);
});

test('dispatchBatch launches in parallel, parses inline run URLs without polling, and resolves fallback IDs in one batch poll', async () => {
  expect(parseDispatchedRunId('https://github.com/Giftedx/rs-sdk-bot/actions/runs/47649999999\n')).toBe('47649999999');

  let inFlight = 0, maxInFlight = 0, listCalls = 0;
  const reqs = [
    { route: 'ironman-board-order', ref: 'master', seeds: '7,8,9' },
    { route: 'ironman-board-order', ref: 'feat/a', seeds: '7,8,9' },
    { route: 'ironman-plan-stages', ref: 'feat/a', seeds: '7,8,9' },
  ];
  const ids = await dispatchBatch(reqs, {
    slug: 'o/r',
    concurrency: 3,
    excludeIds: new Set(['4999']),
    now: () => 1_700_000_000_000,
    sleep: async () => {},
    runGh: async args => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await Bun.sleep(20);
      inFlight--;
      const route = args.find(a => a.startsWith('route_chain='))!.split('=')[1]!;
      const ref = args[args.indexOf('--ref') + 1]!;
      // Return inline URL for board-order@master, empty stdout (older gh fallback) for the other two.
      if (route === 'ironman-board-order' && ref === 'master') return 'https://github.com/o/r/actions/runs/5001\n';
      return '';
    },
    listRuns: async () => {
      listCalls++;
      return [
        // Pre-existing run from 2 s earlier inside now - 10s must be ignored because it is in excludeIds.
        { id: 4999, display_title: routeRunTitle('ironman-board-order', '7,8,9'), head_branch: 'feat/a', created_at: new Date(1_699_999_998_000).toISOString() },
        { id: 5003, display_title: routeRunTitle('ironman-plan-stages', '7,8,9'), head_branch: 'feat/a', created_at: new Date(1_700_000_001_000).toISOString() },
        { id: 5002, display_title: routeRunTitle('ironman-board-order', '7,8,9'), head_branch: 'feat/a', created_at: new Date(1_700_000_001_000).toISOString() },
        { id: 5001, display_title: routeRunTitle('ironman-board-order', '7,8,9'), head_branch: 'master', created_at: new Date(1_700_000_001_000).toISOString() },
      ];
    },
  });
  expect(ids).toEqual(['5001', '5002', '5003']);
  expect(maxInFlight).toBeGreaterThanOrEqual(2);
  expect(listCalls).toBe(1);
});

test('dispatchBatch forwards route_args and matches title including args', async () => {
  const sentArgs: string[][] = [];
  const ids = await dispatchBatch(
    [{ route: 'ironman-plan-stages', ref: 'feat/b', seeds: '7,8,9', args: '--hydrate-run 48024350164' }],
    {
      slug: 'o/r',
      concurrency: 1,
      now: () => 1_700_000_000_000,
      sleep: async () => {},
      runGh: async args => {
        sentArgs.push(args);
        return '';
      },
      listRuns: async () => [
        {
          id: 9012,
          display_title: routeRunTitle('ironman-plan-stages', '7,8,9', '--hydrate-run 48024350164'),
          head_branch: 'feat/b',
          created_at: new Date(1_700_000_001_000).toISOString(),
        },
      ],
    },
  );
  expect(ids).toEqual(['9012']);
  expect(sentArgs[0]).toContain('route_args=--hydrate-run 48024350164');
});

test('findModuleRunsAsync uses per_page=1 cache hit when latest run and total_count match and refreshes on out-of-order completions', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mod-runs-idx-'));
  try {
    const runsDir = join(dir, 'runs');
    const indexFile = join(dir, 'module-runs-index.json');
    const sha1 = 'c'.repeat(40), sha2 = 'd'.repeat(40), sha3 = 'e'.repeat(40);
    let latestWorkflowRuns = [
      { id: 7001, head_sha: sha1, display_title: routeRunTitle('strict', '7,8,9') },
      { id: 6900, head_sha: sha1, display_title: routeRunTitle('ghost', '7,8,9') },
    ];
    let apiCalls: string[] = [];
    const runGh = async (args: string[]): Promise<string> => {
      if (args[0] === 'api') {
        apiCalls.push(args[1]!);
        if (args[1]!.includes('workflow_dispatch')) {
          const perPage = /per_page=(\d+)/.exec(args[1]!)?.[1];
          return JSON.stringify({
            total_count: latestWorkflowRuns.length,
            workflow_runs: perPage === '1' ? latestWorkflowRuns.slice(0, 1) : latestWorkflowRuns,
          });
        }
        if (args[1]!.includes('/runs/7001/artifacts')) return JSON.stringify({ artifacts: [{ name: `route-chain-strict-s7-${sha1}`, expired: false }] });
        if (args[1]!.includes('/runs/6900/artifacts')) return JSON.stringify({ artifacts: [{ name: `route-chain-ghost-s7-${sha1}`, expired: false }] });
        if (args[1]!.includes('/runs/7002/artifacts')) return JSON.stringify({ artifacts: [{ name: `route-chain-strict-s7-${sha2}`, expired: false }] });
        if (args[1]!.includes('/runs/7000/artifacts')) return JSON.stringify({ artifacts: [{ name: `route-chain-ghost-s7-${sha3}`, expired: false }] });
      }
      if (args[0] === 'run' && args[1] === 'download') {
        const dest = args[args.indexOf('--dir') + 1]!;
        const seedDir = join(dest, 'seed-7');
        mkdirSync(seedDir, { recursive: true });
        writeFileSync(join(seedDir, 'report.json'), JSON.stringify({ ok: true, ticks: 10, rows: [{ i: 0, id: 'start' }] }));
        writeFileSync(join(seedDir, '00-start.modules.json'), JSON.stringify(['start.ts']));
        return '';
      }
      throw new Error(`unexpected gh: ${args.join(' ')}`);
    };

    const segs = new Map([['strict', 1], ['ghost', 1]]);
    const first = await findModuleRunsAsync('master', ['strict', 'ghost'], 100, segs, { slug: 'o/r', indexFile, runsDir, runGh });
    expect(first.get('strict')).toBe('7001');
    expect(first.get('ghost')).toBe('6900');

    // Warm call with unchanged latest run ID and total_count makes ONLY 1 lightweight per_page=1 call (0 /artifacts calls).
    apiCalls = [];
    const second = await findModuleRunsAsync('master', ['strict', 'ghost'], 100, segs, { slug: 'o/r', indexFile, runsDir, runGh });
    expect(second.get('strict')).toBe('7001');
    expect(second.get('ghost')).toBe('6900');
    expect(apiCalls.length).toBe(1);
    expect(apiCalls[0]).toContain('per_page=1');

    // Adversarial (a): newer master run (7002) lands -> per_page=1 detects it immediately and updates strict to 7002.
    latestWorkflowRuns = [
      { id: 7002, head_sha: sha2, display_title: routeRunTitle('strict', '7,8,9') },
      ...latestWorkflowRuns,
    ];
    apiCalls = [];
    const third = await findModuleRunsAsync('master', ['strict', 'ghost'], 100, segs, { slug: 'o/r', indexFile, runsDir, runGh });
    expect(third.get('strict')).toBe('7002');
    expect(third.get('ghost')).toBe('6900');
    expect(apiCalls.some(c => c.includes('/runs/7002/artifacts'))).toBe(true);

    // Adversarial (b): slower run 7000 (created BEFORE 7002!) completes later -> workflow_runs[0].id stays 7002,
    // but total_count increases 3 -> 4; per_page=1 catches total_count change and updates ghost from 6900 -> 7000!
    latestWorkflowRuns = [
      latestWorkflowRuns[0]!, // 7002 still first (newest created_at)
      latestWorkflowRuns[1]!, // 7001
      { id: 7000, head_sha: sha3, display_title: routeRunTitle('ghost', '7,8,9') },
      latestWorkflowRuns[2]!, // 6900
    ];
    apiCalls = [];
    const fourth = await findModuleRunsAsync('master', ['strict', 'ghost'], 100, segs, { slug: 'o/r', indexFile, runsDir, runGh });
    expect(fourth.get('strict')).toBe('7002');
    expect(fourth.get('ghost')).toBe('7000');
    expect(apiCalls.some(c => c.includes('/runs/7000/artifacts'))).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('planClosureReuse and classifyGitStatus hit cleanly and fail closed on every adversarial mutation', () => {
  expect(classifyGitStatus(' M packages/core/src/a.ts\nM  scripts/b.ts\n?? scripts/new.ts\n D packages/core/src/old.ts\n')).toEqual({
    modified: ['packages/core/src/a.ts', 'scripts/b.ts'],
    structural: ['packages/core/src/old.ts', 'scripts/new.ts'],
  });

  const snapshot: ClosureCacheSnapshot = {
    version: 1,
    headSha: 'a'.repeat(40),
    vendorGitlink: '160000 commit deadbeef\tvendor/rs-sdk',
    closures: {
      'case:cook': ['scripts/cook.ts', 'packages/core/src/shared.ts'],
      'case:mine': ['scripts/mine.ts', 'packages/core/src/shared.ts'],
    },
    entries: {
      'scripts/solo.ts': ['scripts/solo.ts'],
    },
    caseEntries: ['scripts/cook.ts', 'scripts/mine.ts'],
    harness: ['bunfig.toml', 'scripts/measure/bench-exec.ts'],
    harnessFiles: ['bunfig.toml', 'scripts/measure/bench-exec.ts'],
    sdkPatchFiles: ['rs-sdk.pin', 'patches/rs-sdk-working.patch'],
    routeTableDeps: ['scripts/measure/route-cases.ts', 'scripts/ironman-live-run/plan-stages.ts'],
    benchCaseLoaderDeps: ['scripts/measure/aio-bench-cases.ts'],
    serviceClosure: ['packages/core/src/route-service.ts', 'packages/core/src/route-worker.ts'],
  };
  const clean = { headSha: snapshot.headSha, vendorGitlink: snapshot.vendorGitlink, vendorDirty: '', modified: [] as string[], structural: [] as string[] };

  // Clean tree -> full-hit.
  expect(planClosureReuse(snapshot, clean)).toEqual({ mode: 'full-hit' });

  // Pure in-place modification of scripts/cook.ts -> partial hit recomputing ONLY case:cook (not case:mine).
  const partial = planClosureReuse(snapshot, { ...clean, modified: ['scripts/cook.ts'] });
  expect(partial.mode).toBe('partial');
  if (partial.mode === 'partial') {
    expect([...partial.staleCases]).toEqual(['case:cook']);
    expect([...partial.staleEntries]).toEqual([]);
    expect(partial.recomputeService).toBe(false);
  }

  // Adversarial MUST-MISS cases:
  expect(planClosureReuse(snapshot, { ...clean, headSha: 'b'.repeat(40) }).mode).toBe('miss');
  expect(planClosureReuse(snapshot, { ...clean, vendorGitlink: '160000 commit bbbb\tvendor/rs-sdk' }).mode).toBe('miss');
  expect(planClosureReuse(snapshot, { ...clean, vendorDirty: ' M server/src/World.ts' }).mode).toBe('miss');
  expect(planClosureReuse(snapshot, { ...clean, structural: ['packages/core/src/shadow.ts'] }).mode).toBe('miss');
  for (const structuralMod of [
    'bunfig.toml',
    'scripts/measure/route-cases.ts',
    'scripts/ironman-live-run/plan-stages.ts',
    'scripts/measure/aio-bench-cases.ts',
    'patches/rs-sdk-working.patch',
    'packages/core/src/worker-release/closure.ts',
    'scripts/helper-lib.ts', // top-level script not in caseEntries or cached.entries could gain import.meta.main
  ]) {
    expect(planClosureReuse(snapshot, { ...clean, modified: [structuralMod] }).mode).toBe('miss');
  }
});

test('staticFullChainRefusal blocks accidental 71-stage static runs without --full-chain while allowing explicit override', () => {
  const staticBroadImpact = {
    changed: ['packages/core/src/sustain.ts'],
    harness: [],
    routes: [{
      name: 'ironman-plan-stages',
      first: 0,
      segments: [
        { i: 0, id: 'start', key: 'r:00', files: ['packages/core/src/sustain.ts'], definition: false, downstream: false, source: 'static' as const },
        { i: 1, id: 'cook', key: 'r:01', files: [], definition: false, downstream: true, source: 'static' as const },
      ],
    }],
    cases: [],
    uncovered: [],
  };
  const refused = staticFullChainRefusal(staticBroadImpact, false);
  expect(refused).toContain('--full-chain');
  expect(refused).toContain('hosted-bench.ts');
  expect(staticFullChainRefusal(staticBroadImpact, true)).toBeNull();
  expect(formatImpact(staticBroadImpact)).toContain('skipping slow full-chain run');

  const runtimeMidImpact = {
    ...staticBroadImpact,
    routes: [{
      name: 'ironman-plan-stages',
      first: 1,
      segments: [
        { i: 0, id: 'start', key: 'r:00', files: [], definition: false, downstream: false, source: 'runtime' as const },
        { i: 1, id: 'cook', key: 'r:01', files: ['scripts/cook.ts'], definition: false, downstream: false, source: 'runtime' as const },
      ],
    }],
  };
  expect(staticFullChainRefusal(runtimeMidImpact, false)).toBeNull();
  expect(formatImpact(runtimeMidImpact)).toContain('next: push the branch, then `bun tools/route-impact.ts --run`');
});
