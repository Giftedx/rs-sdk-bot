import { describe, expect, test } from 'bun:test';
import { formatSeeds, isRouteRun, parseRouteLog, readRouteLog, repoSlug } from './hosted-route';

describe('hosted route', () => {
  test('tells a route run from a CI run dispatched in the same seconds', () => {
    expect(isRouteRun(['route-chain ironman-strict s8', 'route-chain ironman-strict s7', 'windows'], 'ironman-strict')).toBe(true);
    expect(isRouteRun(['route-chain ${{ matrix.seed }}', 'linux', 'windows'], 'ironman-strict')).toBe(false);
    expect(isRouteRun(['route-chain other s7'], 'ironman-strict')).toBe(false);
    expect(isRouteRun(['route-chain ironman-strict setup'], 'ironman-strict')).toBe(false);
    // With seeds, only the run with exactly those route-chain seeds is this dispatch's run.
    expect(isRouteRun(['route-chain ironman-strict s8', 'route-chain ironman-strict s7'], 'ironman-strict', [7, 8])).toBe(true);
    expect(isRouteRun(['route-chain ironman-strict s7'], 'ironman-strict', [7, 8, 9])).toBe(false);
    expect(isRouteRun(['route-chain ironman-strict s7', 'route-chain ironman-strict s8', 'route-chain ironman-strict s9'], 'ironman-strict', [7])).toBe(false);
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
      'route-chain ironman-strict s7\tRun the route chain\t2026-12-03T03:42:03.7202541Z ROUTE_CHAIN_SEGMENT {"seed":7,"i":2,"id":"hetty","ok":true,"cached":false,"ticks":401,"ledger":null,"result":"RESULT ok Hetty complete"}',
      'route-chain ironman-strict s7\tRun the route chain\t2026-12-03T03:42:03.7205530Z ROUTE_CHAIN_RESULT {"route":"ironman-strict","seed":7,"ok":true,"segments":3,"of":3,"ticks":868,"partialTicks":868,"cached":0,"wallMs":24498,"failed":null}',
    ].join('\r\n');
    const row = readRouteLog('Giftedx/rs-sdk-bot', '47029537487', 143990691287, args => {
      if (args[0] === 'api') throw new Error('the response contains terminal escape sequences; pass --allow-escape-sequences to output it anyway');
      expect(args).toEqual(['run', 'view', '47029537487', '--repo', 'Giftedx/rs-sdk-bot', '--job', '143990691287', '--log']);
      return log;
    });
    expect(row.segments.map(s => [s.id, s.ticks])).toEqual([['hetty', 401]]);
    expect(row.result?.ticks).toBe(868);
  });
});
