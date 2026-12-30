import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ironmanOfSave, withIronmanBlock, withSavePlaytime } from '../../packages/core/src/player-save';
import { createSaveData } from '../../vendor/rs-sdk/sdk/test/utils/save-generator';
import { readSeenGoods } from './live-goods';
import { keepEndSave, minEndPlaytime } from './bench-exec';
import { parseHostedProbe } from './route-probe';
import { assertProbeSpan, auditStart, cacheKey, checkSegmentIronman, failedSessionProgress, ironmanStart, guessSlices, joinProbeHash, orderSpeculationPlan, parseLedgers, parseSlice, pinIronmanClock, pinProbeSettings, PROBE_SETS, probeDeadline, probeSetsOk, probeStart, routeVerdict, secondStartOf, seenStart, sessionRowTicks, stoppedRow, spanStart, speculationPlan, verifyLine, withinProbeDeadline, benchLines } from './route-chain';

test('single and span probes record client packets with live clocks and random events off', () => {
  for (const span of [false, true]) {
    const defaults: string[] = [];
    pinProbeSettings(defaults, span);
    expect(defaults.includes('IRONMAN_ELIGIBLE=1')).toBe(span);
    expect(defaults).toContain('BENCH_PACKET_COUNTS=1');
    expect(defaults).toContain('RANDOM_EVENTS=0');
    const sets = ['IRONMAN_ELIGIBLE=1', 'ROUTE_PLAN_DELAY_MS=15'];
    pinProbeSettings(sets, span);
    expect(sets).toContain('BENCH_PACKET_COUNTS=1');
    expect(sets).toContain('RANDOM_EVENTS=0');
    expect(sets).toContain('ROUTE_SERVICE=1');
    expect(sets).toContain('ROUTE_PLAN_DELAY_MS=15');
    expect(sets.filter(s => s === 'IRONMAN_ELIGIBLE=1')).toHaveLength(1);
    expect(sets.includes('IRONMAN_SESSION_CHAIN=1')).toBe(span);
    expect(sets.includes('IRONMAN_AUDIT_SAVES=1')).toBe(!span);
    for (const key of ['BENCH_TICK_MS', 'SIM_TICK_MS', 'SIM_WAIT_TICK_MS']) expect(sets).toContain(key + '=400');
  }
});

test('a checkpoint probe can carry adjacent rows but cannot reset at another login', () => {
  const base = ROUTES['ironman-plan-stages']!;
  const span = { from: 'tourist-trap', to: 'dig-site' };
  const r = chainRoute(base, span, { IRONMAN_SESSION_CHAIN: '1' });
  expect(() => assertProbeSpan(r, span.from, span.to)).not.toThrow();
  expect(() => assertProbeSpan(r, 'missing', span.to)).toThrow();
  expect(() => assertProbeSpan(r, 'start', span.to)).toThrow();
  expect(() => assertProbeSpan(r, span.from, span.from)).toThrow();
  expect(() => assertProbeSpan(chainRoute(base, span, { IRONMAN_AUDIT_SAVES: '1' }), span.from, span.to)).toThrow();
});

test('a failed session exposes only its ordered receipt and clock prefix, never a route score', () => {
  const rows = ['cook-catherby', 'slayer-99'];
  const stage = 'plan-26-cook-catherby';
  const log = [
    'PLAN_ROW_START ' + JSON.stringify({ stage }),
    'STAGE_RECEIPT ' + JSON.stringify({ stage, pass: true, account: 'redacted' }),
    'SESSION_CHECKPOINT ' + JSON.stringify({ stage, playtime: 42926 }),
    'PLAN_ROW_START ' + JSON.stringify({ stage: 'plan-27-slayer-99' }),
    'MILESTONE slayer task=cave crawlers credited=24 xp=900',
    'MILESTONE slayer task=dwarves credited=19 xp=3040',
    'SESSION_CHECKPOINT {"stage":',
  ].join('\r\n');
  expect(failedSessionProgress(log, rows, 40916)).toEqual({
    complete: false, checkpoints: 1, last: rows[0], checkpointPlaytime: 42926, active: rows[1],
    slayerMilestones: { tasks: 2, kills: 43, xp: 3940 },
  });
  expect(failedSessionProgress(log, rows.slice(1), 40916)).toBeNull();
  for (const bad of [log.replace('true', 'false'), log.replace('42926', '1'), log.replace('STAGE_RECEIPT', 'OTHER')]) {
    expect(failedSessionProgress(bad, rows, 40916)?.checkpointPlaytime).toBeNull();
  }
});

test('probe deadline covers setup and drains a timed out replay before returning', async () => {
  expect(probeDeadline(100, '89000')).toBe(89100);
  expect(probeDeadline(100, '1200000')).toBe(90100);
  // A whole row with another random seed runs as long as a cut one, and a plain probe keeps the short limit.
  expect(probeDeadline(100, undefined, true)).toBe(12 * 60_000 + 100);
  for (const invalid of ['0', '-1', 'NaN']) expect(() => probeDeadline(0, invalid)).toThrow('BENCH_TIMEOUT_MS');
  const log: string[] = [];
  let end!: () => void;
  const run = () => new Promise<void>(resolve => { log.push('start'); end = resolve; });
  const stop = async () => { end(); await Bun.sleep(1); log.push('drained'); };
  await expect(withinProbeDeadline(0, run, stop)).rejects.toThrow('setup');
  expect(log).toEqual([]);
  await expect(withinProbeDeadline(Date.now() + 25, run, stop)).rejects.toThrow('replay');
  expect(log).toEqual(['start', 'drained']);
  expect(await withinProbeDeadline(Date.now() + 1000, async () => 71, stop)).toBe(71);
  expect(log).toEqual(['start', 'drained']);
});

test('an uncached probe hashes during the run and drains the child even when hashing fails', async () => {
  const order: string[] = [];
  let finish!: () => void;
  const child = new Promise<void>(resolve => { finish = resolve; }).then(() => { order.push('stopped'); });
  const failed = joinProbeHash(child, () => { order.push('hash'); throw Error('missing SDK'); })
    .catch((error: Error) => { order.push(error.message); });
  await Promise.resolve();
  expect(order).toEqual(['hash']);
  finish();
  await failed;
  expect(order).toEqual(['hash', 'stopped', 'missing SDK']);
  expect(await joinProbeHash(Promise.resolve(256), () => 'digest')).toEqual({ run: 256, caseHash: 'digest' });
  await expect(joinProbeHash(Promise.reject(Error('bench failed')), () => 'digest')).rejects.toThrow('bench failed');
});

test('Ironman sessions pin every simulated clock before creating engines or hashing cases', () => {
  const trial = ['IRONMAN_SESSION_CHAIN=1'];
  pinIronmanClock(trial, 'trial');
  pinIronmanClock(trial, 'trial');
  expect(trial.filter(key => key === 'IRONMAN_ELIGIBLE=1')).toHaveLength(1);
  expect(() => pinIronmanClock(['IRONMAN_SESSION_CHAIN=1', 'IRONMAN_ELIGIBLE=0'], 'trial')).toThrow('IRONMAN_ELIGIBLE');
  for (const bad of ['RANDOM_EVENTS=1', 'IRONMAN_SESSION_CHAIN=0', 'ROUTE_SERVICE=0', 'BENCH_PACKET_COUNTS=0']) {
    const good = ['IRONMAN_SESSION_CHAIN=1', 'RANDOM_EVENTS=0', 'ROUTE_SERVICE=1', 'BENCH_PACKET_COUNTS=1'];
    expect(() => pinIronmanClock([bad, ...good], 'trial')).toThrow(bad.split('=')[0]);
    expect(() => pinIronmanClock([...good, bad], 'trial')).toThrow(bad.split('=')[0]);
  }
  const acct = ['IRONMAN_SESSION_CHAIN=1'];
  pinIronmanClock(acct, undefined, 'MoreHaggis');
  pinIronmanClock(acct, undefined, 'MoreHaggis');
  expect(acct.filter(key => key === 'IRONMAN_ELIGIBLE=1')).toHaveLength(1);
  expect(() => pinIronmanClock(['IRONMAN_SESSION_CHAIN=1', 'IRONMAN_ELIGIBLE=0'], undefined, 'MoreHaggis')).toThrow('IRONMAN_ELIGIBLE');
  expect(() => pinIronmanClock(['IRONMAN_SESSION_CHAIN=1', 'RANDOM_EVENTS=1'], undefined, 'MoreHaggis')).toThrow('RANDOM_EVENTS');
  expect(() => pinIronmanClock(['IRONMAN_SESSION_CHAIN=1'], 'trial', 'MoreHaggis')).toThrow('Cannot combine');
  const sets = ['IRONMAN_SESSION_CHAIN=1', 'SIM_TICK_MS=400'];
  pinIronmanClock(sets);
  pinIronmanClock(sets);
  expect(sets).toEqual(['IRONMAN_SESSION_CHAIN=1', 'SIM_TICK_MS=400', 'BENCH_TICK_MS=400', 'SIM_WAIT_TICK_MS=400']);
  for (const key of ['BENCH_TICK_MS', 'SIM_TICK_MS', 'SIM_WAIT_TICK_MS']) {
    expect(() => pinIronmanClock([...sets, key + '=300'])).toThrow(key);
    const other = [key + '=300'];
    pinIronmanClock(other);
    expect(other).toEqual([key + '=300']);
  }
});
import { PLAN_ROWS } from '../ironman-live-run/plan-stages';
import { chainRoute, ROUTES, routeCases, segmentKey, type Route } from './route-cases';
import { firstDifference, normalizeNames } from './trace-diff';
import { runAttempts, safeStop } from '../route/retry-safe-stop';

describe('route chain', () => {
  test('stage probes validate the completed predecessor inside an interrupted session', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stage-probe-'));
    try {
      const route = chainRoute(ROUTES['ironman-plan-stages']!, {}, { IRONMAN_SESSION_CHAIN: '1' });
      const rows = [{ id: 'start', i: 0, cached: false, ok: false, startPlaytime: 0, startFingerprint: 'new-account' }];
      writeFileSync(join(dir, 'report.json'), JSON.stringify({ route: route.name, seed: 7, of: route.segments.length, ok: false, rows }));
      writeFileSync(join(dir, 'start.sav'), '');
      expect(probeStart(dir, 7, 'start')).toBe(join(dir, 'start.sav'));
      expect(() => probeStart(dir, 8, 'start')).toThrow('matching traced session');
      expect(() => probeStart(dir, 7, 'not-a-stage')).toThrow('Unknown practice stage');
      const trace = join(dir, 'trace', '00-start');
      mkdirSync(trace, { recursive: true });
      const stage = 'plan-00-start', path = join(trace, stage + '.sav');
      const bytes = withSavePlaytime(createSaveData({ position: { x: 3222, z: 3222, level: 0 } }), 2);
      writeFileSync(path, bytes);
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const log = (pass: boolean, playtime: number) => writeFileSync(join(dir, '00-start.log'),
        'STAGE_RECEIPT ' + JSON.stringify({ stage, pass }) + '\nSESSION_CHECKPOINT ' + JSON.stringify({ stage, playtime, sha256 }));
      log(false, 2);
      expect(() => probeStart(dir, 7, 'cooks-assistant')).toThrow('Missing verified');
      log(true, 3);
      expect(() => probeStart(dir, 7, 'cooks-assistant')).toThrow('checkpoint mismatch');
      log(true, 2);
      expect(probeStart(dir, 7, 'cooks-assistant')).toBe(path);
      writeFileSync(path, withSavePlaytime(bytes, 4));
      expect(() => probeStart(dir, 7, 'cooks-assistant')).toThrow('checkpoint mismatch');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test('a span probe from the row save of a whole route starts with full shops, and leaves that save as it is', () => {
    const dir = mkdtempSync(join(tmpdir(), 'span-start-'));
    try {
      const save = join(dir, 'plan-60-herb-druids.sav');
      writeFileSync(save, 'a save');
      const copy = spanStart(save, 7, join(dir, 'out'));
      expect(copy).toBe(join(dir, 'out', 'plan-60-herb-druids.sav'));
      expect(readFileSync(copy, 'utf8')).toBe('a save');
      expect(JSON.parse(readFileSync(copy + '.shops.json', 'utf8'))).toEqual({ sha256: createHash('sha256').update('a save').digest('hex'), remaining: {} });
      expect(existsSync(save + '.shops.json')).toBe(false);
      // A save with its own empty shops starts as it is.
      expect(spanStart(copy, 7)).toBe(copy);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test('a probe knows the bank of its start save, and leaves that save as it is', () => {
    const dir = mkdtempSync(join(tmpdir(), 'seen-start-'));
    try {
      const save = join(dir, '30-merlins-crystal.sav'), out = join(dir, 'out');
      writeFileSync(save, createSaveData({ bank: [{ id: 995, count: 176 }] }));
      writeFileSync(save + '.shops.json', '{"remaining":{}}');
      const copy = seenStart(save, 7, out);
      expect(readFileSync(copy)).toEqual(readFileSync(save));
      expect(readSeenGoods(copy)?.bank).toEqual([[0, 995, 176]]);
      expect(readFileSync(copy + '.shops.json', 'utf8')).toBe('{"remaining":{}}');
      expect(readSeenGoods(save)).toBeNull();
      // Before its first bank visit an account knows no bank.
      writeFileSync(save, createSaveData({ inventory: [{ id: 995, count: 25 }] }));
      expect(seenStart(save, 7, out)).toBe(save);
      // The start save of a new account is empty.
      writeFileSync(save, '');
      expect(seenStart(save, 7, out)).toBe(save);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test('independent audit only uses matching saves from the same successful seed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'audit-start-'));
    try {
      const route = ROUTES['ironman-plan-stages']!;
      const rows = route.segments.map(s => ({id:s.id, startFingerprint:'new-account', startPlaytime:0}));
      const report = {route:route.name, seed:7, ok:true, rows};
      writeFileSync(join(dir, 'start.sav'), '');
      writeFileSync(join(dir, 'report.json'), JSON.stringify(report));
      expect(auditStart(dir,route,7,0)).toBe(join(dir,'start.sav'));
      expect(() => auditStart(dir,route,8,0)).toThrow('Invalid audit baseline');
      rows[0]!.startPlaytime = 1;
      writeFileSync(join(dir, 'report.json'), JSON.stringify(report));
      expect(() => auditStart(dir,route,7,0)).toThrow('Audit input mismatch');
    } finally { rmSync(dir, { recursive:true, force:true }); }
  });
  test('--verify compares the cached row, read before the rerun replaces that variant', () => {
    expect(verifyLine(7, '01-x', { ticks: 10, endFingerprint: 'a' }, { ticks: 11, endFingerprint: 'a' }).same).toBe(false);
    expect(verifyLine(7, '01-x', { ticks: 10, endFingerprint: 'a' }, { ticks: 10, endFingerprint: 'a' }).same).toBe(true);
    const src = readFileSync(new URL('./route-chain.ts', import.meta.url), 'utf8');
    expect(src.indexOf('const before = opts.verify')).toBeGreaterThan(0);
    expect(src.indexOf('const before = opts.verify')).toBeLessThan(src.indexOf('tools.store(entryDir'));
  });

  test('speculation runs each missed segment it has a start for, and stops after a miss with no stale entry', () => {
    const hit = { valid: 'v', stale: undefined }, guess = { valid: undefined, stale: 's' }, none = { valid: undefined, stale: undefined };
    expect(speculationPlan([hit, guess, hit, guess, guess])).toEqual([1, 3, 4]);
    // Segment 2 has no entry: it runs (its start is known), but segment 3 has no start state to try.
    expect(speculationPlan([guess, hit, none, guess])).toEqual([0, 2]);
    expect(speculationPlan([hit, hit])).toEqual([]);
  });

  test('--seeds passes --no-speculate on to each seed\'s child, so a matched comparison stays one engine', () => {
    const src = readFileSync(new URL('./route-chain.ts', import.meta.url), 'utf8');
    const at = src.indexOf("const child = Bun.spawn(['bun', import.meta.path");
    expect(at).toBeGreaterThan(0);
    expect(src.slice(at, src.indexOf('cwd: root', at))).toContain("...(noSpeculate ? ['--no-speculate'] : [])");
  });

  test('guess slices put the longest segment first into the slice with the least time, each slice in chain order', () => {
    expect(guessSlices([100, 10, 60, 50], 2)).toEqual([[0, 1], [2, 3]]);
    expect(guessSlices([5, 5, 5], 4)).toEqual([[0], [1], [2], []]);
    expect(guessSlices([], 3)).toEqual([[], [], []]);
    // Equal times go by chain order, so every slice job computes the same split.
    expect(guessSlices([7, 7, 7, 7], 2)).toEqual([[0, 2], [1, 3]]);
    expect(parseSlice('2/4')).toEqual({ index: 2, count: 4 });
    expect(() => parseSlice('5/4')).toThrow();
    expect(() => parseSlice('0/4')).toThrow();
  });

  test('orderSpeculationPlan orders multi-job runners longest-first while preserving chain order on single-job runners', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'rc-lpt-'));
    try {
      const makeEntry = (name: string, wallMs: number) => {
        const dir = join(tmp, name);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, 'row.json'), JSON.stringify({ wallMs }));
        return dir;
      };
      const items = [
        { i: 0, stale: makeEntry('s0', 20_000) },
        { i: 1, stale: makeEntry('s1', 120_000) },
        { i: 2, stale: makeEntry('s2', 80_000) },
        { i: 3, stale: undefined },
      ];
      expect(orderSpeculationPlan(items, 1).map(x => x.i)).toEqual([0, 1, 2, 3]);
      expect(orderSpeculationPlan(items, 2, 60_000).map(x => x.i)).toEqual([1, 2, 3, 0]);
      const src = readFileSync(new URL('./route-chain.ts', import.meta.url), 'utf8');
      expect(src).toContain('orderSpeculationPlan(rawPlan, jobs, DEFAULT_WALL_MS)');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('sums the LEDGER lines of every session of a worker log', () => {
    const log = [
      'START 3092 3243 0',
      'LEDGER ticks=10 xp=1 inventory=2 move=5 anim=1 dialog=1 stun=0 idle=1 idlePct=10.0 xpGain=5 longestIdle=1@t3(1,1) idleBy=bank:1 standStill=2 standStillPct=20.0 maxStandStill=0',
      'LEDGER ticks=4 xp=0 inventory=0 move=3 anim=0 dialog=0 stun=0 idle=1 idlePct=25.0 xpGain=0 longestIdle=1@t1(1,1) idleBy=bank:1,walkTo:2 standStill=1 standStillPct=25.0 maxStandStill=0',
    ].join('\n');
    expect(parseLedgers(log)).toEqual({ ticks: 14, xp: 1, inventory: 2, move: 8, anim: 1, dialog: 1, stun: 0, idle: 2, standStill: 3, idleBy: { bank: 2, walkTo: 2 } });
    expect(parseLedgers('RESULT ok')).toBeNull();
  });
  test('a cache entry changes with the code and with the start state', () => {
    expect(cacheKey('a', 'x')).toBe(cacheKey('a', 'x'));
    expect(cacheKey('a', 'x')).not.toBe(cacheKey('b', 'x'));
    expect(cacheKey('a', 'x')).not.toBe(cacheKey('a', 'y'));
    expect(cacheKey('a', 'x', ['SIM_EAGER_READ=0'])).not.toBe(cacheKey('a', 'x'));
    expect(cacheKey('a', 'x', ['B=1', 'A=2'])).toBe(cacheKey('a', 'x', ['A=2', 'B=1']));
    expect(cacheKey('a', 'x', ['A=1', 'A=2'])).not.toBe(cacheKey('a', 'x', ['A=2', 'A=1']));
    expect(cacheKey('a', 'x', ['A=1', 'A=2'])).toBe(cacheKey('a', 'x', ['A=2']));
  });
  test('each segment of each route is a known bench case with a unique key', () => {
    const cases = routeCases();
    const route = ROUTES['ironman-plan-stages']!;
    expect(cases.map(c => c.key)).toContain(segmentKey(route, 0));
    expect(new Set(cases.map(c => c.key)).size).toBe(cases.length);
    expect(cases.every(c => !!c.known)).toBe(true);
    expect(route.segments[0]!.id).toBe('start');
  });
});

describe('trace diff', () => {
  test('names are replaced by their order of appearance', () => {
    expect(normalizeNames(['t=1 aiobfxab1 in X', 't=2 aiobfxcd2 act', 't=3 aiobfxab1 out'])).toEqual(['t=1 P0 in X', 't=2 P1 act', 't=3 P0 out']);
    expect(normalizeNames(['aiobf_123a1 aiobf_123a1p aiobf_123a1'])).toEqual(['P0 P1 P0']);
  });
  test('the first differing line and its ticks', () => {
    expect(firstDifference(['t=1 a', 't=2 b'], ['t=1 a', 't=2 b'])).toBeNull();
    expect(firstDifference(['t=1 a', 't=10 b'], ['t=1 a', 't=11 b'])).toEqual({ index: 1, tickA: 10, tickB: 11 });
    expect(firstDifference(['n=0 t=0 x'], ['n=0 t=0 x', 'n=1 t=1 y'])).toEqual({ index: 1, tickA: NaN, tickB: 1 });
  });

  test('the knight segment of ironman-plan-stages passes only a save at Thieving 99', () => {
    const seg = chainRoute(ROUTES['ironman-plan-stages']!, {}, { IRONMAN_AUDIT_SAVES: '1' }).segments.find(s => s.id === 'thieve-knights')!;
    const save = (thieving: number) => ({ version: 1, position: { x: 0, z: 0, level: 0 }, vars: {}, inventories: {},
      skills: Array.from({ length: 21 }, (_, index) => ({ index, rawExperience: 0, xp: 0, level: index === 17 ? thieving : 1 })) });
    expect(() => seg.checkSaves!(save(57), save(99), '')).not.toThrow();
    expect(() => seg.checkSaves!(save(57), save(84), '')).toThrow(/Thieving 84, not 99/);
    const spec = PLAN_ROWS['thieve-knights'];
    expect('steps' in spec && spec.steps[0]!.text).toContain('scripts/route/retry-safe-stop.ts');
  });

  test('the smith segment passes only a save at Smithing 15 with two iron bars banked', () => {
    const seg = chainRoute(ROUTES['ironman-plan-stages']!, {}, { IRONMAN_AUDIT_SAVES: '1' }).segments.find(s => s.id === 'smith-15-unlock')!;
    const save = (smithing: number, bars: number) => ({ version: 1, position: { x: 0, z: 0, level: 0 }, vars: {},
      inventories: { 95: bars ? [{ slot: 0, id: 2351, count: bars }] : [] },
      skills: Array.from({ length: 21 }, (_, index) => ({ index, rawExperience: 0, xp: 0, level: index === 13 ? smithing : 1 })) });
    expect(() => seg.checkSaves!(save(1, 0), save(15, 2), '')).not.toThrow();
    expect(() => seg.checkSaves!(save(1, 0), save(14, 2), '')).toThrow(/Smithing 14 with 2 iron bars/);
    expect(() => seg.checkSaves!(save(1, 0), save(15, 1), '')).toThrow(/Smithing 15 with 1 iron bars/);
    const spec = PLAN_ROWS['smith-15-unlock'];
    expect('steps' in spec && spec.steps[0]!.text).toBe('scripts/route/smith-unlock.ts');
  });

  test('retry-safe-stop runs a worker again only after a stop it lived through', () => {
    // hosted run 47478796769, seed 8: the HP floor's stop with no food left
    expect(safeStop('RESULT fail stopped ticks=2677 picks=542 fails=104 hpMin=17 died=false banked=700')).toBe(true);
    expect(safeStop('RESULT fail stopped ticks=2677 died=true banked=700')).toBe(false);
    expect(safeStop('RESULT fail no food (frail: 10 Hitpoints) died=false x')).toBe(false);
    expect(safeStop('RESULT ok ticks=2204')).toBe(false);
  });

  test('retry-safe-stop keeps each attempt\'s LEDGER line where parseLedgers reads it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'retry-safe-stop-'));
    const worker = join(dir, 'worker.ts'), marker = join(dir, 'ran');
    writeFileSync(worker, [
      "import { existsSync, writeFileSync } from 'node:fs';",
      'const again = existsSync(process.argv[3]!);',
      "writeFileSync(process.argv[3]!, 'x');",
      "console.log('LEDGER ticks=100 xp=10 idle=4');",
      "console.log(again ? 'RESULT ok ticks=100' : 'RESULT fail stopped ticks=100 died=false');",
    ].join('\n'));
    let out = '';
    const write = process.stdout.write, log = console.log;
    process.stdout.write = ((chunk: string | Uint8Array) => { out += String(chunk); return true; }) as typeof process.stdout.write;
    console.log = (...a: unknown[]) => { out += `${a.join(' ')}\n`; };
    try {
      expect(await runAttempts('Tester', { script: worker, args: [marker], env: {} }, 3)).toBe('RESULT ok ticks=100');
    } finally {
      process.stdout.write = write;
      console.log = log;
      rmSync(dir, { recursive: true, force: true });
    }
    expect(parseLedgers(out)).toMatchObject({ ticks: 200, xp: 20, idle: 8 });
  });

  test('minEndPlaytime sums anchored LEDGER ticks, filters companions, and keeps a +1 floor', () => {
    const start = 19347;
    const out = 'noise LEDGER ticks=999\nLEDGER ticks=1742 xp=47\nRESULT ok\n';
    expect(minEndPlaytime(start, out)).toBe(start + 1742);
    expect(minEndPlaytime(start, 'LEDGER ticks=100\nLEDGER ticks=50\n')).toBe(start + 150);
    expect(minEndPlaytime(start, 'no ledger here')).toBe(start + 1);
    expect(start + 1499 < minEndPlaytime(start, out)).toBe(true);
    expect(start + 1744 >= minEndPlaytime(start, out)).toBe(true);
    const multiBot = [
      'LEDGER ticks=226 xp=0 script=quest-arrav at=1796550405981 bot=aiobfx9rds1',
      'LEDGER ticks=523 xp=3 script=quest-arrav at=1796550405982 bot=aiobfx9rds1p',
    ].join('\n');
    expect(minEndPlaytime(1401, multiBot, 'aiobfx9rds1')).toBe(1401 + 226);
    expect(minEndPlaytime(1401, multiBot, 'AIOBFX9RDS1')).toBe(1401 + 226);
  });

  test('keepEndSave rejects a stale periodic autosave until playtime covers worker LEDGER ticks', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'keep-end-save-'));
    try {
      const src = join(dir, 'src.sav');
      const target = join(dir, 'end.sav');
      const startPlaytime = 19347;
      const base = createSaveData({ position: { x: 3222, z: 3222, level: 0 } });
      writeFileSync(src, withSavePlaytime(base, startPlaytime + 1499));
      const minPlaytime = minEndPlaytime(startPlaytime, 'LEDGER ticks=1742 xp=1\n');
      setTimeout(() => {
        writeFileSync(src, withSavePlaytime(base, startPlaytime + 1744));
      }, 60);
      const saved = await keepEndSave('testbot', target, startPlaytime, minPlaytime, {
        path: src,
        intervalMs: 15,
        timeoutMs: 2000,
      });
      expect(saved.settled).toBe(true);
      expect(saved.playtime).toBe(startPlaytime + 1744);
      expect(readFileSync(target).equals(withSavePlaytime(base, startPlaytime + 1744))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('cross-branch artifact hydration', () => {
  test('hydrates matching versioned manifest segments into dep-cache and refuses version or dep mismatches', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'route-hydrate-'));
    try {
      const { hydrateCacheFromManifestDir } = await import('./route-chain');
      const { segmentKey } = await import('./route-cases');
      const { DEP_CACHE_VERSION, digestFiles, findVariant } = await import('./dep-cache');
      const { buildRouteManifest, ROUTE_MANIFEST_FILE, segmentSignature } = await import('./route-manifest');

      const route: Route = {
        name: 'fixture-two-step',
        start: 'new-account',
        rules: 'fixture',
        segments: [
          { id: 'start', script: 'scripts/route/strict-start.ts', args: [], pass: () => true, goal: 'start' },
          { id: 'step2', script: 'scripts/route/strict-wool.ts', args: ['1'], pass: () => true, goal: 'step2' },
        ],
      };
      const repoRoot = join(dir, 'repo');
      const artDir = join(dir, 'artifact');
      const cacheDir = join(dir, 'cache');
      mkdirSync(repoRoot, { recursive: true });
      mkdirSync(artDir, { recursive: true });
      writeFileSync(join(repoRoot, 'seg0.ts'), 'export const a = 1;');
      writeFileSync(join(repoRoot, 'seg1.ts'), 'export const b = 1;');
      writeFileSync(join(artDir, '00-start.sav'), Buffer.from([1, 2, 3, 4]));
      writeFileSync(join(artDir, '01-step2.sav'), Buffer.from([5, 6, 7, 8]));
      writeFileSync(join(artDir, '00-start.log'), 'RESULT ok start\n');
      writeFileSync(join(artDir, '01-step2.log'), 'RESULT ok step2\n');

      const k0 = segmentKey(route, 0), k1 = segmentKey(route, 1);
      const manifest = buildRouteManifest({
        route: route.name,
        seed: 7,
        harness: digestFiles(repoRoot, ['seg0.ts']),
        vendorTreeDigest: 'v1',
        segments: [
          {
            i: 0, id: route.segments[0]!.id, key: k0, signature: segmentSignature(route.segments[0]!),
            caseHash: 'ch0', startFingerprint: 'new-account', endFingerprint: 'fp0', ticks: 3, ok: true,
            depSource: 'loaded', deps: digestFiles(repoRoot, ['seg0.ts']),
          },
          {
            i: 1, id: route.segments[1]!.id, key: k1, signature: segmentSignature(route.segments[1]!),
            caseHash: 'ch1', startFingerprint: 'fp0', endFingerprint: 'fp1', ticks: 40, ok: true,
            depSource: 'loaded', deps: digestFiles(repoRoot, ['seg1.ts']),
          },
        ],
      });
      writeFileSync(join(artDir, ROUTE_MANIFEST_FILE), JSON.stringify(manifest));

      const hashOf = (k: string) => (k === k0 ? 'ch0' : k === k1 ? 'ch1' : undefined);
      expect(hydrateCacheFromManifestDir(artDir, route, { cacheDir, caseHashOf: hashOf, rootDir: repoRoot })).toBe(2);
      const v0 = findVariant(repoRoot, join(cacheDir, cacheKey('ch0', 'new-account')), ['row.json', 'end.sav']);
      const v1 = findVariant(repoRoot, join(cacheDir, cacheKey('ch1', 'fp0')), ['row.json', 'end.sav']);
      expect(v0).toBeDefined();
      expect(v1).toBeDefined();
      const { readStoredVariantDeps } = await import('./route-chain');
      expect(readStoredVariantDeps(v0!)).toEqual({ deps: digestFiles(repoRoot, ['seg0.ts']), depSource: 'loaded' });
      expect(readStoredVariantDeps(v1!)).toEqual({ deps: digestFiles(repoRoot, ['seg1.ts']), depSource: 'loaded' });

      // Mutating seg1.ts stops hydration at segment 1 while segment 0 still hydrates cleanly.
      const cacheDir2 = join(dir, 'cache2');
      writeFileSync(join(repoRoot, 'seg1.ts'), 'export const b = 2; // modified');
      expect(hydrateCacheFromManifestDir(artDir, route, { cacheDir: cacheDir2, caseHashOf: hashOf, rootDir: repoRoot })).toBe(1);
      expect(findVariant(repoRoot, join(cacheDir2, cacheKey('ch0', 'new-account')), ['row.json', 'end.sav'])).toBeDefined();
      expect(findVariant(repoRoot, join(cacheDir2, cacheKey('ch1', 'fp0')), ['row.json', 'end.sav'])).toBeUndefined();

      // A manifest written without --set overrides must not hydrate a run with --set overrides, and vice versa.
      expect(hydrateCacheFromManifestDir(artDir, route, { cacheDir: join(dir, 'cache-sets'), sets: ['FOO=1'], caseHashOf: hashOf, rootDir: repoRoot })).toBe(0);
      writeFileSync(join(repoRoot, 'seg1.ts'), 'export const b = 1;');
      writeFileSync(join(artDir, ROUTE_MANIFEST_FILE), JSON.stringify({ ...manifest, sets: ['FOO=1'] }));
      expect(hydrateCacheFromManifestDir(artDir, route, { cacheDir: join(dir, 'cache-sets2'), caseHashOf: hashOf, rootDir: repoRoot })).toBe(0);
      expect(hydrateCacheFromManifestDir(artDir, route, { cacheDir: join(dir, 'cache-sets3'), sets: ['FOO=0', 'FOO=1'], caseHashOf: hashOf, rootDir: repoRoot })).toBe(2);

      // Pre-B-1 manifest (depCacheVersion mismatch) must fail closed and hydrate 0 segments.
      const cacheDir3 = join(dir, 'cache3');
      writeFileSync(join(artDir, ROUTE_MANIFEST_FILE), JSON.stringify({ ...manifest, depCacheVersion: DEP_CACHE_VERSION - 1 }));
      expect(hydrateCacheFromManifestDir(artDir, route, { cacheDir: cacheDir3, caseHashOf: hashOf, rootDir: repoRoot })).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('warm multi-segment engine reuse', () => {
  test('shouldUseWarmSegments enables warm reuse by default and disables on --trace or ROUTE_CHAIN_WARM_REUSE=0', async () => {
    const { shouldUseWarmSegments } = await import('./route-chain');
    expect(shouldUseWarmSegments(null, {})).toBe(true);
    expect(shouldUseWarmSegments(null, { ROUTE_CHAIN_WARM_REUSE: '1' })).toBe(true);
    expect(shouldUseWarmSegments(null, { ROUTE_CHAIN_WARM_REUSE: '0' })).toBe(false);
    expect(shouldUseWarmSegments('.practice/route-chain/x/trace/00-start', {})).toBe(false);
  });

  test('resetWarmEngine retries HTTP 409 (world busy) and fails closed on non-409 or network errors', async () => {
    const { resetWarmEngine } = await import('./route-chain');
    let calls = 0;
    const recovered = await resetWarmEngine(21004, {
      maxAttempts: 5,
      retryMs: 1,
      sleep: async () => {},
      fetchFn: async () => {
        calls++;
        if (calls < 3) return { ok: false, status: 409 };
        return { ok: true, status: 200, json: async () => ({ ok: true, resetMs: 185 }) };
      },
    });
    expect(recovered).toEqual({ ok: true, resetMs: 185, attempts: 3 });

    // Non-409 error stops immediately without retrying (fail-closed -> cold restart).
    let errCalls = 0;
    const hardFail = await resetWarmEngine(21004, {
      maxAttempts: 5,
      retryMs: 1,
      sleep: async () => {},
      fetchFn: async () => { errCalls++; return { ok: false, status: 500 }; },
    });
    expect(hardFail).toEqual({ ok: false, attempts: 1 });
    expect(errCalls).toBe(1);

    // Exhausted 409 retries fail closed so caller drops back to cold restart.
    const exhausted = await resetWarmEngine(21004, {
      maxAttempts: 3,
      retryMs: 1,
      sleep: async () => {},
      fetchFn: async () => ({ ok: false, status: 409 }),
    });
    expect(exhausted).toEqual({ ok: false, attempts: 3 });
  });

  test('fast-sim SIM_NPC_NEAR=96 separates cache keys from exact default runs', async () => {
    const { cacheKey } = await import('./route-chain');
    expect(cacheKey('hash-a', 'fp-1', [])).not.toBe(cacheKey('hash-a', 'fp-1', ['SIM_NPC_NEAR=96']));
  });
});

describe('ROUTE_IRONMAN: a route segment must keep Iron Man status', () => {
    const save = () => createSaveData({ position: { x: 3222, z: 3218, level: 0 }, inventory: [], bank: [] });
    const on = { ROUTE_IRONMAN: '1' };
    const lost = (reason: number) => {
        const b = Buffer.from(withIronmanBlock(save()));
        b.writeUInt8(0, b.length - 14);
        b.writeUInt8(reason, b.length - 13);
        b.writeUInt32BE(Bun.hash.crc32(b.subarray(0, -4)) >>> 0, b.length - 4);
        return b;
    };

    test('an old checkpoint start runs from a stamped copy, a new account and a tagged save run as they are', () => {
        const dir = mkdtempSync(join(tmpdir(), 'route-iron-'));
        try {
            const old = join(dir, 'old.sav'), copy = join(dir, 'copy.sav'), empty = join(dir, 'empty.sav'), tagged = join(dir, 'tagged.sav');
            writeFileSync(old, save());
            writeFileSync(empty, new Uint8Array());
            writeFileSync(tagged, withIronmanBlock(save()));
            expect(ironmanStart(old, copy, on)).toBe(copy);
            expect(ironmanOfSave(readFileSync(copy))?.eligible).toBe(true);
            expect(ironmanStart(empty, copy, on)).toBe(empty);
            expect(ironmanStart(tagged, copy, on)).toBe(tagged);
            expect(ironmanStart(old, copy, {})).toBe(old);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('a segment that ends without the status fails, with the reason', () => {
        const dir = mkdtempSync(join(tmpdir(), 'route-iron-'));
        try {
            const start = join(dir, 'start.sav'), kept = join(dir, 'kept.sav'), gone = join(dir, 'gone.sav'), none = join(dir, 'none.sav');
            writeFileSync(start, withIronmanBlock(save()));
            writeFileSync(kept, withIronmanBlock(save()));
            writeFileSync(gone, lost(2));
            writeFileSync(none, save());
            expect(checkSegmentIronman('41-arrows-own', start, kept, on)).toBe(true);
            expect(checkSegmentIronman('33-qp-free-early', start, gone, on)).toBe(false);
            expect(checkSegmentIronman('33-qp-free-early', start, none, on)).toBe(false);
            expect(checkSegmentIronman('33-qp-free-early', start, gone, {})).toBe(true);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

test('a probe accepts the Iron Man guards and a live plan latency, and no other case setting', () => {
  for (const ok of ['IRONMAN_ELIGIBLE=1', 'ROUTE_PLAN_DELAY_MS=2500']) expect(PROBE_SETS.test(ok)).toBe(true);
  for (const bad of ['ROUTE_SERVICE=1', 'IRONMAN_ELIGIBLE=0', 'ROUTE_PLAN_DELAY_MS=', 'ROUTE_PLAN_DELAY_MS=123456', 'X=1 ROUTE_PLAN_DELAY_MS=5']) expect(PROBE_SETS.test(bad)).toBe(false);
  expect(probeSetsOk(['IRONMAN_ELIGIBLE=1', 'ROUTE_PLAN_DELAY_MS=2500', 'PRACTICE_HUNTER_AT=330'])).toBe(true);
  expect(probeSetsOk(['IRONMAN_ELIGIBLE=1', 'ROUTE_SERVICE=1'])).toBe(false);
  // A probe can hold one shelf at a count, in the form of live-shelves.ts fixedShelves.
  const held = 'SIM_LIVE_SHELVES=magearena_runeshop:563=12,mm_magic_shop:563=0';
  expect(parseHostedProbe(`--probe lundail-runes --hydrate-run 123 --set IRONMAN_ELIGIBLE=1 --set ${held}`).sets).toEqual(['IRONMAN_ELIGIBLE=1', held]);
  expect(() => parseHostedProbe('--probe lundail-runes --hydrate-run 123 --set SIM_LIVE_SHELVES=magearena_runeshop')).toThrow('accepts only');
});

test('a segment that plays rows in one login splits its ticks at each row checkpoint', () => {
  const cp = (stage: string, playtime: number, carried: boolean) =>
    'SESSION_CHECKPOINT ' + JSON.stringify({ stage, tick: 1, playtime, carried, logins: 1 });
  const log = ['x', cp('plan-02-restless-ghost', 1300, false), cp('plan-03-dorics-quest', 2100, true), cp('plan-04-waterfall', 2900, true)].join('\n');
  expect(sessionRowTicks(log, ['restless-ghost', 'dorics-quest', 'waterfall'], 1000, 2904)).toEqual([
    { row: 'restless-ghost', ticks: 300, carried: false, logins: 1 },
    { row: 'dorics-quest', ticks: 800, carried: true, logins: 1 },
    // The last row runs to the end save, past its logout.
    { row: 'waterfall', ticks: 804, carried: true, logins: 1 },
  ]);
  expect(sessionRowTicks(log, ['restless-ghost', 'fight-arena'], 1000, 2904)).toBeNull();
  expect(sessionRowTicks('', ['start'], 0, 256)).toEqual([{ row: 'start', ticks: 256, carried: false, logins: 1 }]);
});

test('the job log keeps the times and the world events of a bench', () => {
  const out = 'AIO_BENCH_START x\nWORLD_EVENTS {"doors":2}\nWORLD_EVENTS_GAP {"none":["late"]}\nAIO_BENCH_TIMING {}\nAIO_BENCH_RESULT {}\n';
  expect(benchLines(out)).toEqual(['WORLD_EVENTS {"doors":2}', 'WORLD_EVENTS_GAP {"none":["late"]}', 'AIO_BENCH_TIMING {}']);
});

test('a route with an escape is not green, and a missing segment stops it', () => {
  const ok = { ok: true }, escaped = { ok: false, escaped: true }, failed = { ok: false };
  expect(routeVerdict([ok, ok], 2)).toBe('green');
  expect(routeVerdict([ok, escaped], 2)).toBe('escaped');
  expect(routeVerdict([escaped, failed], 2)).toBe('stopped');
  expect(routeVerdict([ok], 2)).toBe('stopped');
  expect(routeVerdict([], 0)).toBe('stopped');
});

test('a stopped session names the row that a second start plays, and the result of that start', () => {
  const at = (word: string, stage: string, more = {}) => `${word} ${JSON.stringify({ stage, ...more })}`;
  const one = [at('PLAN_ROW_START', 'plan-00-first'), at('STAGE_RECEIPT', 'plan-00-first', { pass: true }), at('SESSION_CHECKPOINT', 'plan-00-first', { playtime: 20 })];
  expect(stoppedRow([...one, at('PLAN_ROW_START', 'plan-01-next')].join('\n'), ['first', 'next'], 10)).toBe('next');
  expect(stoppedRow(one.join('\n'), ['first', 'next'], 10)).toBe('next');
  expect(stoppedRow('RESULT fail login', ['first', 'next'], 10)).toBe('first');
  const stage = (r: object) => `AUDIT_STAGE ${JSON.stringify({ seed: 7, result: 'RESULT x', ...r })}\nAUDIT_RESULT {}`;
  expect(secondStartOf('next', stage({ ok: true, ticks: 90 }))).toEqual({ row: 'next', goesOn: true, escaped: false, ticks: 90, result: 'RESULT x' });
  expect(secondStartOf('next', stage({ ok: false, escaped: true, ticks: 95 }))).toMatchObject({ goesOn: true, escaped: true, ticks: 95 });
  expect(secondStartOf('next', stage({ ok: false, ticks: null }))).toMatchObject({ goesOn: false, ticks: null });
  expect(secondStartOf('next', 'error: no engine')).toMatchObject({ goesOn: false, result: 'error: no engine' });
});
