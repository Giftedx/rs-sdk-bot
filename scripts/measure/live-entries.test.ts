import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { liveStops } from './live-entries';

const start = (row: string, stage: string) => `PLAN_ROW_START {"stage":"${stage}","row":"${row}","steps":3}`;
const done = (stage: string) => `PLAN_ROW_DONE {"stage":"${stage}","ran":2}`;
const early = (...lines: string[]) => lines.map(l => `CUT1| ${l}`);

// Lines of hosted route 52741093154, seed 8.
const HERO_FAIL = 'RESULT fail hero-prep finished with equipped gear  xp=magic=1200 at=2965,3378,0 ticks=305 hpMin=84 eats=0';
const heroes = (stop: string[], drop: string) => [
    ...early(start('heroes-quest', 'plan-38-heroes-quest'), ...stop), drop,
    start('heroes-quest', 'plan-38-heroes-quest'), done('plan-38-heroes-quest'),
].join('\n');
const FAILED = 'ROUTE_DROP {"how":"failed","row":"heroes-quest","at":53346,"rowTick":659}';

test('a failed row that practice enters again is a stop of the live run', () => {
    const log = heroes([
        HERO_FAIL,
        `RESULT fail Error: PLAN_ROW_STEP_FAILED plan-38-heroes-quest: scripts/route/hero-prep.ts: ${HERO_FAIL}`,
        '[run-module] Stage failed: 2758 |             // After a flee, the quest guard would retreat again at its first check.',
    ], FAILED);
    expect(liveStops(log)).toEqual([{
        row: 'heroes-quest', entry: 1,
        result: expect.stringContaining('hero-prep finished with equipped gear'),
    }]);
});

test('an entry that a planned drop ended is no failure', () => {
    expect(liveStops(heroes(['MILESTONE 2 120', 'LOGOUT logged-out'], 'ROUTE_DROP {"how":"drop","row":"heroes-quest"}'))).toEqual([]);
});

// plan-row-live.ts catches the failure of these steps, writes it into its own line and goes on with the row.
test.each(['PLAN_ROW_PICKAXE_SALE_FAILED', 'PLAN_ROW_ERRAND_FAILED', 'PLAN_ROW_TOOL_FAILED', 'PLAN_ROW_IRON_BAR_FAILED', 'PLAN_ROW_BOARD_GAP_FAILED', 'PLAN_ROW_SPARE_ALCH_FAILED'])(
    'a planned drop after %s is no stop', tag => {
        const handled = `${tag} ${JSON.stringify({ stage: 'plan-38-heroes-quest', error: `PLAN_ROW_STEP_FAILED plan-38-heroes-quest: x: RESULT fail no route, [run-module] Stage failed: x` })}`;
        expect(liveStops(heroes(['RESULT fail no route', handled, 'LOGOUT logged-out'], 'ROUTE_DROP {"how":"drop","row":"heroes-quest"}'))).toEqual([]);
    });

// The chain reads its cache folder when it loads and sets bench variables, so it runs in a process of its own.
test('a route from the cache names its stops again', () => {
    const out = mkdtempSync(join(tmpdir(), 'cached-stops-'));
    try {
        const log = heroes([HERO_FAIL, '[run-module] Stage failed: x'], FAILED);
        const code = `
            const { writeFileSync, mkdirSync } = await import('node:fs');
            const { runChain, chainTools, cacheKey } = await import('./scripts/measure/route-chain');
            const { ROUTES, segmentKey } = await import('./scripts/measure/route-cases');
            const { storeVariant } = await import('./scripts/measure/dep-cache');
            const { createSaveData } = await import('./vendor/rs-sdk/sdk/test/utils/save-generator');
            const route = ROUTES['ironman-plan-stages'], tools = await chainTools(7, []), c = tools.cases.get(segmentKey(route, 0));
            storeVariant(process.env.ROUTE_CHAIN_OUT + '/cache/loaded/' + cacheKey(tools.caseHashOf(c), 'new-account', []), {}, 'loaded', dir => {
                writeFileSync(dir + '/row.json', JSON.stringify({ i: 0, id: 'start', ok: true, ticks: 5, rows: [], wallMs: 0, result: null }));
                writeFileSync(dir + '/end.sav', createSaveData({}));
                writeFileSync(dir + '/worker.log', ${JSON.stringify(log)});
            });
            const { summary } = await runChain(route, 7, { to: 'start', cache: true, verify: false, trace: false, sets: [] });
            console.log('SUMMARY ' + JSON.stringify({ cached: summary.cached, liveStops: summary.liveStops }));
            process.exit(0);`;
        const run = Bun.spawnSync([process.execPath, '-e', code], { cwd: resolve(import.meta.dir, '../..'), env: { ...process.env, ROUTE_CHAIN_OUT: out }, windowsHide: true });
        const text = run.stdout.toString();
        expect(JSON.parse(/^SUMMARY (.*)$/m.exec(text)?.[1] ?? JSON.stringify(run.stderr.toString().slice(-600)))).toEqual({
            cached: 1, liveStops: [{ row: 'heroes-quest', entry: 1, result: HERO_FAIL }],
        });
        expect(text).toMatch(/^ROUTE_LIVE_STOP \{"seed":7,"row":"heroes-quest"/m);
    } finally { rmSync(out, { recursive: true, force: true }); }
}, 12_000);

test('the rows of one clean entry give no stop', () => {
    expect(liveStops([start('a', 'plan-01-a'), done('plan-01-a'), start('b', 'plan-02-b'), done('plan-02-b')].join('\n'))).toEqual([]);
});

const dropped = ['RESULT fail session ended: disconnected', 'RESULT fail Error: PLAN_ROW_STEP_FAILED plan-38-heroes-quest: x: RESULT fail session ended: disconnected',
    '[run-module] Stage failed: PLAN_ROW_STEP_FAILED plan-38-heroes-quest: x: RESULT fail session ended: disconnected'];
test('a dropped session is played again live, but only as often as the live rule allows', () => {
    const again = (n: number) => [
        ...Array.from({ length: n }, () => early(start('heroes-quest', 'plan-38-heroes-quest'), ...dropped)).flat(),
        start('heroes-quest', 'plan-38-heroes-quest'), done('plan-38-heroes-quest'),
    ].join('\n');
    expect(liveStops(again(2))).toEqual([]);
    expect(liveStops(again(3)).map(s => s.entry)).toEqual([3]);
});

test('a lost respawn race defers the row live and is no stop', () => {
    expect(liveStops(heroes(['[run-module] Stage failed: PLAN_ROW_CONTESTED plan-38-heroes-quest site=heroes-runite'], FAILED))).toEqual([]);
});
