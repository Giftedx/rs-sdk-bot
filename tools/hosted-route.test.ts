import { describe, expect, test } from 'bun:test';
import { accountRunTitle, parseProbeArgs, probeResults, formatGuessSlices, formatProbeRows, probeFailure, readEach, formatParallelSegments, formatSeeds, isRouteRun, parseRouteLog, parseSpeculateLog, pickDispatchedRun, POLL_MS, POLL_SCHEDULE_MS, pollDelayMs, readRouteLog, readRouteLogAsync, readSpeculateLogAsync, refCommit, repoSlug, routeArgsError, routeGuessJobSeed, routeRunTitle, waitForRuns } from './hosted-route';
import { ROUTES } from '../scripts/measure/route-cases';
import { unsavedSeeds, wrongOrder } from '../scripts/measure/route-probe';

test('a hosted probe requires a stage and a prior run, with no chain modifiers', () => {
  const args = '--probe cooks-assistant --hydrate-run 12345678901';
  expect(parseProbeArgs(args)).toEqual({ id: 'cooks-assistant', run: '12345678901', sets: [] });
  const range = args.replace('cooks-assistant', 'tourist-trap..dig-site');
  expect(parseProbeArgs(range).id).toBe('tourist-trap..dig-site');
  const routes = { 'ironman-plan-stages': { segments: [{ id: 'tourist-trap' }, { id: 'dig-site' }] } };
  expect(routeArgsError('ironman-plan-stages', range, routes)).toBeNull();
  for (const id of ['dig-site..tourist-trap', 'dig-site..dig-site', 'tourist-trap..missing'])
    expect(routeArgsError('ironman-plan-stages', range.replace('tourist-trap..dig-site', id), routes)).toBeTruthy();
  for (const bad of ['x..', '..y', 'x...y', 'x..y..z']) expect(() => parseProbeArgs(args.replace('cooks-assistant', bad))).toThrow();
  expect(parseProbeArgs(args + ' --set IRONMAN_ELIGIBLE=1 --set BENCH_TICK_MS=400').sets).toEqual(['IRONMAN_ELIGIBLE=1', 'BENCH_TICK_MS=400']);
  for (const invalid of [args + ' --no-cache', '--probe a', args.replace('cooks-assistant', '../x'), args.replace('12345678901', '0'),
    args + ' --set X=$(id)', args + ' --set X=a;b', args + ' --set lower=1', args + ' --set X=*'])
    expect(() => parseProbeArgs(invalid)).toThrow();
});

test('hosted probes reject unsupported case settings before dispatch', () => {
  const routes = { 'ironman-plan-stages': { segments: [{ id: 'slayer-99' }, { id: 'merlins-crystal' }] } };
  const args = '--probe slayer-99..merlins-crystal --hydrate-run 50665195448 --set IRONMAN_ELIGIBLE=1';
  const check = (extra: string) => routeArgsError('ironman-plan-stages', args + extra, routes);
  expect(check(' --set ROUTE_PLAN_DELAY_MS=2500')).toBeNull();
  for (const extra of ['RANDOM_EVENTS=0 --set BENCH_PACKET_COUNTS=1', 'BENCH_PACKET_COUNTS=1',
    'SIM_NPC_NEAR=96', 'BENCH_TICK_MS=400', 'IRONMAN_ELIGIBLE=0', 'ROUTE_PLAN_DELAY_MS=100000']) {
    expect(() => check(' --set ' + extra)).toThrow(/probe.*IRONMAN_ELIGIBLE=1.*ROUTE_PLAN_DELAY_MS/);
  }
});

test('a hosted probe requires one successful uncached stage for each requested seed', () => {
  const row = { seed: 7, i: 1, ledger: null, result: null, id: 'cooks-assistant', ok: true, cached: false, ticks: 256 };
  const log = 'time AUDIT_STAGE ' + JSON.stringify(row) + '\ntime AUDIT_RESULT {"seed":7,"stages":1,"failed":[]}';
  expect(probeResults(log, 7)).toEqual(row);
  for (const bad of [log + '\n' + log, log.replace('false','true'), log.replace('true','false'), log.split('\n')[0]!, 'ROUTE_CHAIN_RESULT {}'])
    expect(() => probeResults(bad, 7)).toThrow();
  expect(() => probeResults(log, 9)).toThrow();
  const span = { ...row, id: 'tourist-trap..dig-site', rows: [{ row: 'tourist-trap', ticks: 120 }, { row: 'dig-site', ticks: 136 }] };
  const grouped = log.replace(JSON.stringify(row), JSON.stringify(span)).replace('"stages":1', '"stages":2');
  expect(probeResults(grouped, 7)).toEqual(span);
  for (const bad of [grouped.replace('"stages":2', '"stages":1'), grouped.replace('120', '121'), grouped.replace('..dig-site', '..other')])
    expect(() => probeResults(bad, 7)).toThrow();
});

describe('hosted route', () => {
  test('tells a route run from a CI run dispatched in the same seconds', () => {
    expect(isRouteRun(['route-chain ironman-plan-stages s8', 'route-chain ironman-plan-stages s7', 'windows'], 'ironman-plan-stages')).toBe(true);
    expect(isRouteRun(['route-chain ${{ matrix.seed }}', 'linux', 'windows'], 'ironman-plan-stages')).toBe(false);
    expect(isRouteRun(['route-chain other s7'], 'ironman-plan-stages')).toBe(false);
    expect(isRouteRun(['route-chain ironman-plan-stages setup'], 'ironman-plan-stages')).toBe(false);
    // With seeds, only the run with exactly those route-chain seeds is this dispatch's run.
    expect(isRouteRun(['route-chain ironman-plan-stages s8', 'route-chain ironman-plan-stages s7'], 'ironman-plan-stages', [7, 8])).toBe(true);
    expect(isRouteRun(['route-chain ironman-plan-stages s7'], 'ironman-plan-stages', [7, 8, 9])).toBe(false);
    expect(isRouteRun(['route-chain ironman-plan-stages s7', 'route-chain ironman-plan-stages s8', 'route-chain ironman-plan-stages s9'], 'ironman-plan-stages', [7])).toBe(false);
  });
  test('refuses a route name or a --from/--to segment route-chain.ts would refuse, before any dispatch', () => {
    const routes = { 'ironman-plan-stages': { segments: [{ id: 'start' }, { id: 'fm-30-unlock' }, { id: 'druidic-ritual' }] } };
    expect(routeArgsError('ironman-plan-stages', '', routes)).toBeNull();
    expect(routeArgsError('ironman-plan-stages', '--from fm-30-unlock --to druidic-ritual --no-speculate', routes)).toBeNull();
    const typo = routeArgsError('plan-stages', '', routes)!;
    expect(typo).toContain('unknown route plan-stages');
    expect(typo).toContain('did you mean ironman-plan-stages');
    expect(routeArgsError('ironman-plan-stages', '--from 01-fm-30-unlock', routes)).toContain('bare segment id fm-30-unlock');
    expect(routeArgsError('ironman-plan-stages', '--to nope', routes)).toContain('segments: start, fm-30-unlock, druidic-ritual');
    expect(routeArgsError('ironman-plan-stages', '--to', routes)).toContain('--to needs a segment id');
    expect(routeArgsError('ironman-plan-stages', '--from=start', routes)).toContain('with a space');
    // The real route table: every route name passes, and a typo lists the names.
    for (const name of Object.keys(ROUTES)) expect(routeArgsError(name, '', ROUTES)).toBeNull();
    expect(routeArgsError('plan-stages', '', ROUTES)).toContain('ironman-plan-stages');
  });
  test('the route table comes from the commit the runners check out: the pushed branch before a local name', () => {
    const known: Record<string, string> = { 'origin/claude/x': 'pushed', 'claude/x': 'local', 'abc123': 'abc123full' };
    const revParse = (rev: string) => known[rev];
    expect(refCommit('claude/x', revParse)).toBe('pushed');
    expect(refCommit('abc123', revParse)).toBe('abc123full');
    expect(refCommit('nope', revParse)).toBeUndefined();
  });
  test('repository from the remote', () => {
    expect(repoSlug('https://github.com/Giftedx/rs-sdk-bot.git')).toBe('Giftedx/rs-sdk-bot');
    expect(repoSlug('git@github.com:Giftedx/rs-sdk-bot.git')).toBe('Giftedx/rs-sdk-bot');
    expect(repoSlug('http://local_proxy@127.0.0.1:1234/git/Giftedx/rs-sdk-bot')).toBe('Giftedx/rs-sdk-bot');
  });
  test('segment and result lines of a job log, with timestamps and a cut line', () => {
    const log = [
      '2026-12-03T03:00:00.0000000Z ROUTE_CHAIN_SEGMENT {"seed":7,"i":0,"id":"start","ok":true,"cached":false,"ticks":5,"ledger":null,"result":"RESULT ok"}',
      '2026-12-03T03:00:01.0000000Z ROUTE_CHAIN_SEGMENT {"seed":7,"i":1,"id":"cook","ok":true,"cached":true,"ticks":462,"led',
      '2026-12-03T03:00:02.0000000Z ROUTE_CHAIN_RESULT {"seed":7,"ok":true,"ticks":467,"partialTicks":467,"segments":2,"of":2,"cached":1,"failed":null}',
    ].join('\n');
    const r = parseRouteLog(log);
    expect(r.segments.map(s => s.id)).toEqual(['start']);
    expect(r.result?.ticks).toBe(467);
    expect(formatSeeds([{ seed: 7, conclusion: 'success', ...r }])).toContain('total');
  });
  test('collects route records when gh api rejects terminal escapes in the job log', () => {
    const log = [
      'route-chain ironman-plan-stages s7\tRun the route chain\t2026-12-03T03:42:03.7202541Z ROUTE_CHAIN_SEGMENT {"seed":7,"i":2,"id":"restless-ghost","ok":true,"cached":false,"ticks":401,"ledger":null,"result":"RESULT ok Ghost complete"}',
      'route-chain ironman-plan-stages s7\tRun the route chain\t2026-12-03T03:42:03.7205530Z ROUTE_CHAIN_RESULT {"route":"ironman-plan-stages","seed":7,"ok":true,"segments":3,"of":3,"ticks":868,"partialTicks":868,"cached":0,"wallMs":24498,"failed":null}',
    ].join('\r\n');
    const row = readRouteLog('Giftedx/rs-sdk-bot', '47029537487', 143990691287, args => {
      if (args[0] === 'api') throw new Error('the response contains terminal escape sequences; pass --allow-escape-sequences to output it anyway');
      expect(args).toEqual(['run', 'view', '47029537487', '--repo', 'Giftedx/rs-sdk-bot', '--job', '143990691287', '--log']);
      return log;
    });
    expect(row.segments.map(s => [s.id, s.ticks])).toEqual([['restless-ghost', 401]]);
    expect(row.result?.ticks).toBe(868);
  });
});

describe('waitForRuns', () => {
  test('one list call a round for every run; a run off the list page is asked for alone; finished runs are dropped', async () => {
    const rounds = [
      [{ id: 1, status: 'in_progress' }, { id: 2, status: 'completed' }],
      [{ id: 1, status: 'completed' }],
    ];
    let lists = 0, ones: string[] = [], sleeps: number[] = [];
    await waitForRuns(['1', '2', '3'], {
      list: () => rounds[Math.min(lists++, rounds.length - 1)]!,
      one: id => { ones.push(id); return { id: Number(id), status: ones.length > 1 ? 'completed' : 'queued' }; },
      sleep: async ms => { sleeps.push(ms); },
    });
    expect(lists).toBe(2);
    // Run 3 is on no list page: asked for in each round until it ends. Run 2 is never asked for alone.
    expect(ones).toEqual(['3', '3']);
    expect(sleeps).toEqual([POLL_MS]);
  });

  test('an exhausted rate limit waits for the reset; another error stops the wait', async () => {
    let calls = 0; const sleeps: number[] = [];
    await waitForRuns(['1'], {
      list: () => { if (calls++ === 0) throw new Error('gh api repos: API rate limit exceeded for user ID 1 (HTTP 403)'); return [{ id: 1, status: 'completed' }]; },
      one: () => { throw new Error('not asked'); },
      sleep: async ms => { sleeps.push(ms); },
      resetMs: () => 400_000,
    });
    expect(sleeps).toEqual([400_000]);
    await expect(waitForRuns(['1'], { list: () => { throw new Error('HTTP 404'); }, one: () => ({ id: 1, status: 'x' }), sleep: async () => {} })).rejects.toThrow('HTTP 404');
  });

  test('the run title matches the ci.yml run-name for the arguments it starts with', () => {
    const yml = require('node:fs').readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8') as string;
    expect(yml.split('\n').find(l => l.startsWith('run-name:'))).toContain("format('CI route={0} seeds={1} args={2} ref={3}', inputs.route_chain, inputs.bench_seeds, inputs.route_args, inputs.bench_ref)");
    expect(routeRunTitle('strict', '7,8', '--no-speculate')).toBe('CI route=strict seeds=7,8 args=--no-speculate ref=');
    // The order of one account runs under another title, and a probe of a saved run needs that account.
    expect(yml.split('\n').find(l => l.startsWith('run-name:'))).toContain("inputs.plan_account != '') && 'Rehearsal '");
    expect(accountRunTitle('ironman-plan-stages', '7', '--probe rc-fire-yanille --hydrate-run 1')).toBe(
      'Rehearsal CI route=ironman-plan-stages seeds=7 args=--probe rc-fire-yanille --hydrate-run 1 ref=');
  });

  test('waitForRuns steps through the adaptive 10 -> 20 s poll schedule and caps at the last interval', async () => {
    let calls = 0;
    const sleeps: number[] = [];
    await waitForRuns(['1'], {
      list: () => [{ id: 1, status: ++calls >= 7 ? 'completed' : 'in_progress' }],
      one: () => ({ id: 1, status: 'in_progress' }),
      sleep: async ms => { sleeps.push(ms); },
    });
    expect(sleeps).toEqual([10_000, 10_000, 15_000, 15_000, 20_000, 20_000]);
    expect(POLL_MS).toBe(POLL_SCHEDULE_MS[0]);
    expect(pollDelayMs(-1)).toBe(POLL_SCHEDULE_MS[0]);
    expect(pollDelayMs(99)).toBe(POLL_SCHEDULE_MS[POLL_SCHEDULE_MS.length - 1]);
  });

  test('pickDispatchedRun picks the newest matching run inside the window (BUG-R5) and ignores older or mismatched titles', () => {
    const title = routeRunTitle('ironman-plan-stages', '7,8,9');
    const since = Date.parse('2026-12-06T10:00:00Z');
    const runs = [
      { id: 103, created_at: '2026-12-06T10:00:04Z', display_title: 'CI' },
      { id: 102, created_at: '2026-12-06T10:00:03Z', display_title: title },
      { id: 101, created_at: '2026-12-06T10:00:01Z', display_title: title },
      { id: 100, created_at: '2026-12-06T09:59:59Z', display_title: title },
    ];
    expect(pickDispatchedRun(runs, since, title)).toBe('102');
    // Same result even if API returns runs ascending instead of descending.
    expect(pickDispatchedRun([...runs].reverse(), since, title)).toBe('102');
    expect(pickDispatchedRun([runs[0]!, runs[3]!], since, title)).toBeUndefined();
    const long = routeRunTitle('ironman-plan-stages', '7', `--probe-cuts ${'row,'.repeat(200)}`);
    expect(pickDispatchedRun([{ ...runs[1]!, display_title: long.slice(0, 509) + '...' }], since, long)).toBe('102');
  });

  test('readRouteLogAsync parses ROUTE_CHAIN lines asynchronously', async () => {
    const log = 'ROUTE_CHAIN_RESULT {"seed":7,"ok":true,"ticks":42,"partialTicks":42,"segments":1,"of":1,"cached":0,"failed":null}\n';
    const res = await readRouteLogAsync('Giftedx/rs-sdk-bot', '123', 456, async args => {
      expect(args).toEqual(['run', 'view', '123', '--repo', 'Giftedx/rs-sdk-bot', '--job', '456', '--log']);
      return log;
    });
    expect(res.result?.ticks).toBe(42);
  });

  test('routeGuessJobSeed and formatGuessSlices parse and format parallel-checkpoints guess jobs', () => {
    expect(routeGuessJobSeed('route-chain-guess ironman-plan-stages s7 2/6', 'ironman-plan-stages')).toEqual({ seed: 7, slice: '2/6' });
    expect(routeGuessJobSeed('route-chain ironman-plan-stages s7', 'ironman-plan-stages')).toBeUndefined();
    expect(routeGuessJobSeed('route-chain-guess other s7 1/2', 'ironman-plan-stages')).toBeUndefined();
    const table = formatGuessSlices([
      { name: 'a', seed: 8, slice: '2/6', conclusion: 'success' },
      { name: 'b', seed: 7, slice: '1/6', conclusion: 'failure' },
    ]);
    expect(table).toContain('7  1/6    failure');
    expect(table).toContain('8  2/6    success');
  });

  test('parseSpeculateLog, readSpeculateLogAsync, and formatParallelSegments format 3-seed parallel-checkpoints tables cleanly', async () => {
    const log = [
      'route-chain-guess ironman-plan-stages s7 1/2\t2026-12-08T23:00:00Z ROUTE_CHAIN_SPECULATE {"seed":7,"i":37,"id":"qp-frem-ikov-misc","ok":true,"guessed":false,"ticks":16079,"wallMs":48200}',
      'route-chain-guess ironman-plan-stages s8 1/2\t2026-12-08T23:00:01Z ROUTE_CHAIN_SPECULATE {"seed":8,"i":37,"id":"qp-frem-ikov-misc","ok":true,"guessed":true,"ticks":15330,"wallMs":45100}',
      'route-chain-guess ironman-plan-stages s9 1/2\t2026-12-08T23:00:02Z ROUTE_CHAIN_SPECULATE {"seed":9,"i":37,"id":"qp-frem-ikov-misc","ok":false,"guessed":false,"ticks":null,"wallMs":12300}',
      'route-chain-guess ironman-plan-stages s7 1/2\t2026-12-08T23:00:03Z ROUTE_CHAIN_SPECULATE {"cut":true',
    ].join('\n');
    const parsed = parseSpeculateLog(log);
    expect(parsed).toHaveLength(3);
    expect(parsed[0]).toMatchObject({ seed: 7, i: 37, id: 'qp-frem-ikov-misc', ok: true, ticks: 16079, wallMs: 48200 });
    const asyncParsed = await readSpeculateLogAsync('Giftedx/rs-sdk-bot', '123', 456, async () => log);
    expect(asyncParsed).toEqual(parsed);
    const summary = formatParallelSegments(parsed, [7, 8, 9]);
    expect(summary).toContain('37-qp-frem-ikov-misc');
    expect(summary).toContain('16079t (48.2s)');
    expect(summary).toContain('15330t (45.1s)');
    expect(summary).toContain('FAIL (12.3s)');
    expect(summary).toContain('1/1');
    expect(summary).toContain('0/1');
  });
});

test('a probe with the goods of a live account names them in its arguments', () => {
  const args = '--probe slayer-99..qp-fenkenstrain --hydrate-run 51725882558';
  expect(parseProbeArgs(`${args} --goods dcf3a1f4`)).toEqual({ id: 'slayer-99..qp-fenkenstrain', run: '51725882558', sets: [], goods: 'dcf3a1f4' });
  expect(parseProbeArgs(`${args} --set IRONMAN_ELIGIBLE=1 --goods dcf3a1f4`).sets).toEqual(['IRONMAN_ELIGIBLE=1']);
  for (const bad of ['--goods x', '--goods dcf3a1f4 --no-cache', '--goods']) expect(() => parseProbeArgs(`${args} ${bad}`)).toThrow();
});

test('the rows of a probe stand in one table, and a failed probe shows its finished rows and last lines', () => {
  const rows = (ticks: number) => [{ row: 'slayer-99', ticks }, { row: 'curse-kit', ticks: 65 }];
  expect(formatProbeRows([{ seed: 7, id: 'x', ticks: 59_969, rows: rows(59_904) }, { seed: 8, id: 'x', ticks: 60_065, rows: rows(60_000) }]).split('\n'))
    .toEqual(['row        seed 7  seed 8', 'slayer-99   59904   60000', 'curse-kit      65      65', 'total       59969   60065']);
  const line = (text: string) => `route-probe s7\tReplay one stage\t2026-12-25T08:00:00.0000000Z ${text}`;
  const log = ['setup', 'ROUTE_CHAIN_PARTIAL {"seed":7,"rows":1}', 'ROUTE_CHAIN_FAIL 65-slayer-99', 'STAGE_STATE {"qp":119}', 'WORKER_ERROR no coins', 'AUDIT_STAGE {"ok":false}', 'later'].map(line).join('\n');
  expect(probeFailure(log)).toBe('ROUTE_CHAIN_PARTIAL {"seed":7,"rows":1}\nROUTE_CHAIN_FAIL 65-slayer-99\nWORKER_ERROR no coins');
  expect(probeFailure([line('ok'), line('error: Probe input mismatch')].join('\n'))).toBe('error: Probe input mismatch');
});

test('the first log of a run is read alone, because gh stores the logs of the whole run then', async () => {
  let open = 0;
  const seen: number[] = [];
  const read = async (job: number) => { seen.push(open); open++; await Bun.sleep(5); open--; return job * 10; };
  expect(await readEach([1, 2, 3], read)).toEqual([10, 20, 30]);
  expect(seen).toEqual([0, 0, 1]);
  expect(await readEach([], read)).toEqual([]);
});

test('a probe starts only the seeds that the saved run holds', () => {
  const sha = 'd2509050f473f9c2d0f0a8c696b802de286504cb', held = (name: string, expired = false) => ({ name, expired });
  const artifacts = [held(`route-chain-ironman-plan-stages-s7-${sha}`), held(`probe-inputs-ironman-plan-stages-s8-${sha}`), held(`route-chain-ironman-plan-stages-s10-${sha}`, true), held(`route-probe-s9-${sha}`)];
  expect(unsavedSeeds('51725882558', '7,8', artifacts)).toBeUndefined();
  expect(unsavedSeeds('51725882558', '7,9,10', artifacts)).toBe('run 51725882558 holds no save of seed 9, 10. It holds seed 7, 8.');
  expect(unsavedSeeds('51725882558', '7', [])).toBe('run 51725882558 holds no save of seed 7. It holds no save at all.');
});

test('a probe is refused before the start when the saved run has the logins of another order', () => {
  const plan = { stages: ['a', 'b', 'c', 'd'], logins: ['a', 'b', 'c', 'd'] }, saved = { of: 3, rows: [{ id: 'a' }, { id: 'b' }, { id: 'd' }] };
  expect(wrongOrder('52659386551', saved, plan, ['c'], 'NextTrollA')).toBe('run 52659386551 played an order that it does not name with 3 logins (a, b, d), and the order of NextTrollA has 4 (a, b, c, d). Give --account the account of the saved run.');
  expect(wrongOrder('1', { ...saved, account: 'NextSafe' }, plan, ['c'])).toContain('played the order of NextSafe with 3 logins (a, b, d), and the shared order has 4');
  // The same number of logins, but the login of the row starts at another row.
  const three = { stages: plan.stages, logins: ['a', 'b', 'c'] };
  expect(wrongOrder('1', saved, three, ['d'])).toBeTruthy();
  expect(wrongOrder('1', saved, three, ['b'])).toBeUndefined();
  expect(wrongOrder('1', saved, { stages: plan.stages, logins: ['a', 'b', 'd'] }, ['c', 'd'])).toBeUndefined();
});
