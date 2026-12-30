import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cutFailure, cutPlan, cutResults, cutWords, deathLosses, deathMark, deathText, dropResult, dropTable, leftOutLines, leftOutOf, liveCuts, liveScore, LIVE_SETS, parseSweepArgs, rowsAfter, readCut, sweepFailed, uncutGoods, recut, rescaled, shardCuts, SHARDS, sweepRouteArgs, sweepTable, twice, uncutTicks, type Cut, randomCuts, troubleOf, nextText } from './cut-sweep';

const ticks: Record<string, number> = { 'rune-axe': 600, 'legends-quest': 4_000, 'slayer-99': 60_000, 'herb-34-unlock': 6 };
const plan = (...rows: string[]) => cutPlan(rows, row => ticks[row], [25, 50, 75]);

describe('cutPlan', () => {
    test('names each row that it leaves out, once', () => {
        const words = ['herb-34-unlock@35', 'herb-34-unlock@70', 'rune-axe@35'], lines = leftOutLines(words, plan(...words), row => ticks[row], 8);
        expect(lines).toEqual(['CUT_LEFT_OUT herb-34-unlock s8: 6 ticks uncut, below 40']);
        expect(leftOutOf(`route-cuts s8 0\tstep\t2026-01-01T00:00:00Z ${lines[0]}\r\nCUT_SHARD {}`)).toEqual(lines);
        expect(leftOutLines(['rune-axe'], [], () => undefined, null, 'Someone')).toEqual(['CUT_LEFT_OUT rune-axe: no live stage of Someone']);
    });
    test('cuts a row at each percentage of its uncut ticks', () => {
        expect(plan('rune-axe').map(c => c.tick)).toEqual([150, 300, 450]);
    });
    test('cuts slayer-99 early and caps each second entry at two tasks', () => {
        expect(plan('slayer-99').map(c => [c.at, c.tick, c.tasks])).toEqual([[10, 6_000, 2], [30, 18_000, 2], [60, 36_000, 2]]);
    });
    test('a row with a percentage has that one cut', () => {
        expect(plan('rune-axe@30', 'rune-axe@60', 'slayer-99@30').map(c => [c.row, c.at, c.tick, c.tasks])).toEqual([['rune-axe', 30, 180, 0], ['rune-axe', 60, 360, 0], ['slayer-99', 30, 18_000, 2]]);
    });
    test('a number after a comma is one more place of the same row', () => {
        expect(cutWords(['rune-axe@30,53', 'slayer-99@10', 'legends-quest,rune-axe@75'])).toEqual(['rune-axe@30', 'rune-axe@53', 'slayer-99@10', 'legends-quest', 'rune-axe@75']);
        expect(plan(...cutWords(['rune-axe@30,60'])).map(c => c.tick)).toEqual([180, 360]);
        for (const bad of ['53', '30,53', 'rune-axe,53', 'rune-axe@', 'rune-axe@x']) expect(() => cutWords([bad])).toThrow('<row>@<percent>');
    });
    test('has no cut for a row that only logs in, and names a row the rehearsal did not reach', () => {
        expect(plan('herb-34-unlock')).toEqual([]);
        expect(plan('qp-fenkenstrain')).toEqual([{ row: 'qp-fenkenstrain', at: 0, tick: null, tasks: 0, uncut: null }]);
    });
});

test('the shards hold each cut once and share the work', () => {
    const cuts = plan('rune-axe', 'legends-quest', 'slayer-99');
    for (const count of SHARDS) {
        const shards = Array.from({ length: count }, (_, i) => shardCuts(cuts, i, count));
        expect(shards.flat().length).toBe(cuts.length);
        expect(new Set(shards.flat()).size).toBe(cuts.length);
    }
    const [a, b] = [shardCuts(cuts, 0, 2), shardCuts(cuts, 1, 2)].map(s => s.length);
    expect(Math.min(a!, b!)).toBeGreaterThan(0);
});

test('the dispatch input round-trips, and other text is refused', () => {
    const args = { rows: ['rune-axe', 'qp-troll-chain@60'], at: [25, 50, 75], run: '51694684025', shards: 8, crash: false, sets: ['IRONMAN_ELIGIBLE=1'] };
    expect(parseSweepArgs(sweepRouteArgs(args))).toEqual(args);
    expect(parseSweepArgs(sweepRouteArgs({ ...args, sets: [] })).sets).toEqual([]);
    expect(parseSweepArgs(sweepRouteArgs({ ...args, crash: true }))).toEqual({ ...args, crash: true });
    for (const bad of ['--probe-cuts a;b --at 25 --hydrate-run 1 --shards 8', '--probe-cuts a --at 25 --hydrate-run 1 --shards 3', '--probe-cuts a --at 25 --hydrate-run 1 --shards 8 --set PATH=x', '--probe-cuts a@30,53 --at 25 --hydrate-run 1 --shards 8'])
        expect(() => parseSweepArgs(bad)).toThrow('--probe-cuts');
});

test('--random plays each cut once for each random seed, and names the trouble of a passed row', () => {
    const args = { rows: ['qp-fenkenstrain'], at: [0], run: '51694684025', shards: 4, crash: false, sets: ['IRONMAN_ELIGIBLE=1', 'SIM_LIVE_SHELVES=1'], random: [100, 103] as [number, number] };
    expect(parseSweepArgs(sweepRouteArgs(args))).toEqual(args);
    expect(() => parseSweepArgs(sweepRouteArgs({ ...args, random: [103, 100] }))).toThrow('--random');
    const cuts = cutPlan(['rune-axe'], () => 500, [0]);
    expect(cuts.map(c => c.tick)).toEqual([0]);
    expect(randomCuts(cuts, args.random).map(c => c.rng)).toEqual([100, 101, 102, 103]);
    expect(randomCuts(cuts)).toEqual(cuts);
    // A long row plays to its end too, with no early cuts and no limit of tasks.
    expect(cutPlan(['slayer-99'], row => ticks[row], [0])).toEqual([{ row: 'slayer-99', at: 0, tick: 0, tasks: 0, uncut: 60_000 }]);
    // A step that failed and then passed is no clean pass, whichever way the row tried it again.
    expect(troubleOf(['PLAN_ROW_STEP {"stage":"a","step":"sweep x","result":"RESULT fail quest-sweep x walk failed"}', 'PLAN_ROW_FIGHT_AGAIN {}',
        'PLAN_ROW_STEP {"stage":"a","step":"sweep x","result":"RESULT ok qp=1"}'].join('\n'))).toBe('failed steps 1');
    expect(troubleOf('DEATH at=2531,9844,0 wild=0 hp=10/10 by=Moss_giant#1681 taken=10\nPLAN_ROW_STEP_AGAIN {}\nRESULT ok ticks=3 hpMin=9 eats=0\nRESULT ok hpMin=40'))
        .toBe('death 2531,9844,0 Moss_giant#1681, again 1, hpMin 9');
});

test('ci.yml plays each shard count of the sweep and keeps the one-row probe apart', () => {
    const yml = readFileSync(join(import.meta.dir, '..', '.github', 'workflows', 'ci.yml'), 'utf8');
    const job = yml.split('\n  route-cuts:')[1]!.split(/\n  [a-z-]+:\n/)[0]!;
    for (const count of SHARDS.filter(n => n > 1))
        expect(job).toContain(`'--shards ${count}') && '[${Array.from({ length: count }, (_, i) => i).join(',')}]'`);
    expect(job).toContain("contains(inputs.route_args, '--probe-cuts')");
    expect(yml.split('\n  route-probe:')[1]!.split('runs-on:')[0]).toContain("!contains(inputs.route_args, '--probe-cuts')");
});

test('a row in which the rehearsal stopped is cut by the practice ticks of its own account', () => {
    const report = { account: 'NextSafe', rows: [{ ok: true, rows: [{ row: 'start', ticks: 4 }] }, { ok: false, rows: [{ row: 'slayer-99', ticks: 900 }] }] };
    const ticks = uncutTicks(report, { NextSafe: { ticks: { start: 3, 'slayer-99': 62_000 } }, Other: { ticks: { 'slayer-99': 70_000 } } });
    expect([...ticks]).toEqual([['start', 4], ['slayer-99', 62_000]]);
    expect(uncutTicks({ rows: [] }, { Other: { ticks: { start: 3 } } }).size).toBe(0);
});

test('a download that ends without its files gets one more try', () => {
    let tries = 0;
    expect(twice(() => { if (++tries === 1) throw Error('gh run download: no end in 180000 ms'); return 'files'; })).toBe('files');
    expect(tries).toBe(2);
    tries = 0;
    expect(() => twice(() => { tries++; throw Error('gone'); })).toThrow('gone');
    expect(tries).toBe(2);
});

describe('a finished cut', () => {
    const cut: Cut = { row: 'legends-quest', at: 50, tick: 2_000, tasks: 0, uncut: 4_000 };
    const mark = 'ROW_CUT {"at":2000,"ticks":2015,"position":[2776,9341,0],"gap":120}\n';

    test('passes with the ticks of both entries', () => {
        const r = readCut(cut, 7, 'AUDIT_STAGE {"seed":7,"i":59,"id":"legends-quest","ok":true,"ticks":4300,"result":null}', mark, 9_000);
        expect(r).toMatchObject({ ok: true, ticks: 4_300, first: 2_015, position: [2776, 9341, 0], step: null, line: null });
        expect(sweepTable([r])).toContain('+300');
    });

    test('a crash shows the time alone, and a failed one shows the planned stop at the same tick', () => {
        const crash = { stood: 501, from: [2776, 9341, 0], hp: [61, 12] as [number, number], low: 3 };
        const died = `ROW_CUT ${JSON.stringify({ at: 2_000, ticks: 2_516, position: [3222, 3218, 0], gap: 120, crash })}\n`;
        const r = readCut(cut, 7, 'AUDIT_STAGE {"seed":7,"i":59,"id":"legends-quest","ok":false,"ticks":null}', died, 9_000);
        expect(r).toMatchObject({ ok: false, first: 2_516, crash });
        expect(sweepTable([r])).toContain('501 hp 61>12 (3) from 2776,9341,0');
        expect(sweepTable([{ ...r, planned: { ok: true, ticks: 4_100, step: null, line: null } }])).toContain('CRASH FAILED');
        expect(sweepTable([{ ...r, planned: { ok: false, ticks: null, step: 'x', line: 'y' } }])).toContain('BOTH FAILED');
    });

    test('names the failing step of the second entry, not a line of the first', () => {
        const log = `CUT1| [run-module] Stage failed: Error: PLAN_ROW_STEP_FAILED plan-59-legends-quest: first entry: aborted\n${mark}PLAN_ROW_START {"stage":"plan-59-legends-quest"}\n` +
            '[run-module] Stage failed: Error: PLAN_ROW_STEP_FAILED plan-59-legends-quest: scripts/aio-quester.ts legends solo: RESULT fail no machete in the pack\nRESULT fail Error: PLAN_ROW_STEP_FAILED\n';
        expect(cutFailure(log).line).toContain('no machete in the pack');
        const r = readCut(cut, 7, 'AUDIT_STAGE {"seed":7,"i":59,"id":"legends-quest","ok":false,"ticks":null,"result":null}', log, 9_000);
        expect(r).toMatchObject({ ok: false, ticks: null, first: 2_015 });
        expect(r.step).toContain('scripts/aio-quester.ts legends solo');
    });

    test('a row that ended ok but failed a check of its saves names that check, not its last step', () => {
        const log = 'PLAN_ROW_STEP {"stage":"plan-13-smith-15-unlock","step":"scripts/route/smith-unlock.ts","result":"RESULT ok"}\nRESULT ok live scripts/ironman-live-run/plan-row-live.ts complete\n[lite] x: session ended (logged-out)\n';
        const r = readCut(cut, 7, 'AUDIT_STAGE {"seed":7,"i":13,"id":"smith-15-unlock","ok":false,"ticks":null,"result":"preset not loaded: START 3244 3244 0, preset 3247 3245 0"}', log, 9_000);
        expect(r).toMatchObject({ ok: false, step: 'the check of the saves', line: 'preset not loaded: START 3244 3244 0, preset 3247 3245 0' });
    });

    test('a row that ended ok after a death names the death: the bench fails each row with one', () => {
        const log = 'DEATH at=2723,9119,0 wild=0 hp=6/75 by=Skeleton#1471\nRESULT ok live scripts/ironman-live-run/plan-row-live.ts complete\n';
        const audit = 'AUDIT_STAGE {"seed":7,"i":18,"id":"monkey-madness","ok":false,"ticks":null,"result":"RESULT ok live scripts/ironman-live-run/plan-row-live.ts complete"}';
        expect(readCut(cut, 7, audit, log, 9_000)).toMatchObject({ ok: false, step: 'a death, after which the row finished', line: 'DEATH at=2723,9119,0 wild=0 hp=6/75 by=Skeleton#1471' });
        expect(readCut(cut, 7, audit, log.replace(/^DEATH.*\n/, ''), 9_000).step).toBe('a check of the bench');
    });

    test('a row that ends before its cut is cut again at the same share of its real length', () => {
        const drop: Cut = { row: 'fire-talisman', at: 50, tick: 1_105, tasks: 0, uncut: 2_210 };
        expect(recut(drop, 'x\nRESULT fail row cut: the first entry ended with code 0 at tick 292, before its cut at 1105\n')).toEqual({ ...drop, tick: 146, uncut: 292 });
        expect(recut(drop, 'RESULT fail row cut: the first entry ended with code 1 at tick 292, before its cut at 1105\n')).toBeNull();
        expect(recut(drop, mark)).toBeNull();
    });

    test('a row that practice ends before its first live stop plays again with each stop at the same share', () => {
        const cut: Cut = { row: 'qp-mid-late', at: 0, tick: 0, tasks: 0, uncut: 12_210, live: 'WeeHaggis' }, out = 'AUDIT_STAGE {"seed":7,"i":63,"id":"qp-mid-late","ok":true,"ticks":11400}';
        const none = readCut(cut, 7, out, 'ROW_TRIES {"stops":[],"of":1,"attacks":[],"armed":0}\n', 10);
        expect(rescaled(cut, none)?.live).toBe('WeeHaggis@93');
        const one = readCut(cut, 7, out, 'ROW_TRIES {"stops":[{"at":311,"how":"attack"},{"at":10913,"how":"drop","stood":88}],"of":1,"attacks":[{"at":248,"hits":7,"end":"killed"}],"armed":1}\n', 10);
        expect(rescaled(cut, one)).toBeNull();
        expect(one.ticks).toBe(11_312);
        expect(sweepTable([one])).toContain('drop 10913+88 killed 248 2/2');
        expect(liveCuts(['a', 'b'], { a: { ticks: 5, tries: {} }, b: { ticks: 6 } }, 'WeeHaggis').map(c => c.live)).toEqual(['WeeHaggis', undefined]);
    });

    test('a row with no work left passes with 0 ticks, and one that stopped does not', () => {
        const cut: Cut = { row: 'wc-36-unlock', at: 0, tick: 0, tasks: 0, uncut: 1 }, out = 'AUDIT_STAGE {"seed":7,"i":32,"id":"wc-36-unlock","ok":false,"ticks":null}';
        const idle = 'PLAN_ROW_IDLE {"stage":"plan-32-wc-36-unlock"}\n', done = readCut(cut, 7, out, idle + 'RESULT ok live scripts/x.ts complete offline\n', 10);
        expect(done).toMatchObject({ ok: true, ticks: 0, line: null });
        expect(liveScore([done])).toBe('LIVE_SCORE {"rows":1,"near":1,"live":1,"practice":0,"failed":0}');
        expect(readCut(cut, 7, out, idle + 'RESULT fail Error: outputs not met: qp 0 < 43\n', 10).ok).toBe(false);
        // A row that logged in before is no idle row: its second entry found nothing to do, and the bench refused the row.
        expect(readCut(cut, 7, out, 'START {"tick":1}\n' + idle + 'RESULT ok live scripts/x.ts complete offline\n', 10).ok).toBe(false);
    });

    test('a probe that printed no stage is a failed cut with its last error line', () => {
        expect(readCut(cut, 7, 'Error: Probe needs a matching traced session\n', null, 10)).toMatchObject({ ok: false, line: 'Error: Probe needs a matching traced session' });
    });

    test('reads the results of a hosted job log', () => {
        const r = readCut(cut, 7, 'AUDIT_STAGE {"seed":7,"i":59,"id":"legends-quest","ok":true,"ticks":4300}', mark, 9_000);
        expect(cutResults(`route-cuts s7 0\tStop each row\t2026-01-01T00:00:00Z CUT_RESULT ${JSON.stringify(r)}\n`)).toEqual([r]);
    });
});

describe('a live row', () => {
    const args = { rows: ['rune-axe', 'dig-site'], at: [50], run: '12', shards: 8, crash: false, sets: LIVE_SETS, live: 'WeeHaggis' };
    test('the hosted job reads the account and the settings back', () => {
        expect(parseSweepArgs(sweepRouteArgs(args))).toEqual(args);
        const world = { ...args, sets: [...LIVE_SETS, 'SIM_LIVE_DOORS=hard', 'SIM_LATE_CLICKS=0.04'] };
        expect(parseSweepArgs(sweepRouteArgs(world))).toEqual(world);
        expect(() => parseSweepArgs(sweepRouteArgs({ ...args, sets: ['SIM_LIVE_DOORS=2'] }))).toThrow('--probe-cuts');
        expect(parseSweepArgs(sweepRouteArgs({ ...args, alone: 25 }))).toEqual({ ...args, alone: 25 });
        expect(parseSweepArgs(sweepRouteArgs({ ...args, alone: 25, next: 14 }))).toEqual({ ...args, alone: 25, next: 14 });
        const { live: _, ...own } = args;
        expect(parseSweepArgs(sweepRouteArgs({ ...own, alone: 150, next: 1 }))).toEqual({ ...own, alone: 150, next: 1 });
        expect(() => parseSweepArgs(sweepRouteArgs({ ...own, next: 1 }))).toThrow('--probe-cuts');
        expect(() => parseSweepArgs(sweepRouteArgs({ ...args, crash: true }))).toThrow('--probe-cuts');
    });
    test('has no cut, and its ticks stand beside the live ticks', () => {
        expect(liveCuts(['a'], { a: { ticks: 58_239, open: true } })[0]!.uncut).toBeNull();
        const [cut, ...rest] = liveCuts(['dig-site', 'not-played'], { 'dig-site': { ticks: 1_000 } });
        expect([cut, rest]).toEqual([{ row: 'dig-site', at: 0, tick: 0, tasks: 0, uncut: 1_000 }, []]);
        const played = (ticks: number, ok = true) => ({ ...readCut(cut!, 7, `AUDIT_STAGE ${JSON.stringify({ ok, ticks })}`, null, 1) });
        expect(liveScore([played(1_090), played(700), played(0, false)])).toBe('LIVE_SCORE {"rows":2,"near":1,"live":2000,"practice":1790,"failed":1}');
    });
});

test('a lost connection at a dangerous tick reads its own drop, and a death comes first in the table', () => {
    const tries = (low: number) => `ROW_TRIES {"stops":[{"at":100,"how":"drop","stood":23,"hp":30,"low":28},{"at":412,"how":"drop","stood":25,"hp":10,"low":${low},"from":[2604,3167,0]}],"of":2,"attacks":[],"armed":0}`;
    const cut = { row: 'fight-arena', at: 0, tick: 0, tasks: 0, uncut: 722 };
    const drop = (low: number) => dropResult({ at: 387, hp: 11, loss: 9 }, readCut(cut, 7, 'AUDIT_STAGE {"i":5,"ok":true,"ticks":800}', tries(low), 1), tries(low) + '\nROW_AGAIN {"at":420,"ticks":8,"position":[1,2,0],"hp":9,"line":"RESULT fail x"}');
    expect(drop(0)).toMatchObject({ at: 387, again: [{ ticks: 8, line: 'RESULT fail x' }], hp: 10, low: 0, stood: 25, position: [2604, 3167, 0], ok: true });
    const row = { ...readCut(cut, 7, 'AUDIT_STAGE {"i":5,"ok":true,"ticks":700}', '', 1), drops: [drop(4), drop(0)] };
    expect(dropTable([row]).split('\n').filter(l => !l.startsWith(' ')).map(l => l.slice(0, 5))).toEqual(['DEATH', 'lives']);
    const next = [{ row: 'b', ok: true, ticks: 90, uncut: 100, line: null }, { row: 'c', ok: false, ticks: 5, uncut: 50, line: 'RESULT fail no staff' }];
    expect(dropTable([{ ...row, drops: [{ ...drop(4), next }] }]).split('\n').slice(-2)).toEqual(['         then b fine 90 (100)', '         then c STUCK 5 (50) RESULT fail no staff']);
    expect([rowsAfter(['a', 'b', 'c', 'd'], 'b', 1), rowsAfter(['a', 'b', 'c', 'd'], 'b', 14)]).toEqual([['c'], ['c', 'd']]);
});

describe('a death at a cut', () => {
    test('a row that passed with no death is no proof', () => {
        const death = { at: 1, tile: [1, 2, 0], entries: 1, lost: [] };
        expect([deathMark({ ok: true, death }), deathMark({ ok: true, death: null }), deathMark({ ok: false, death })]).toEqual(['ok    ', 'NO DEATH', 'FAILED']);
    });
    const args = { rows: ['waterfall', 'qp-fenkenstrain@40'], at: [30, 70], run: '123', shards: 8, crash: false, sets: ['IRONMAN_ELIGIBLE=1'] };
    test('both ends of the dispatch read the same mode', () => {
        expect(parseSweepArgs(sweepRouteArgs({ ...args, die: true }))).toEqual({ ...args, die: true });
        for (const how of ['again:60', 'player', 'stuck']) expect(parseSweepArgs(sweepRouteArgs({ ...args, die: true, how }))).toEqual({ ...args, die: true, how });
        expect(parseSweepArgs(sweepRouteArgs({ ...args, die: true, next: 3 }))).toEqual({ ...args, die: true, next: 3 });
        expect(parseSweepArgs(sweepRouteArgs({ ...args, rows: ['slayer-99@45620'], die: true, how: 'hit:1' }))).toEqual({ ...args, rows: ['slayer-99@45620'], die: true, how: 'hit:1' });
        expect(parseSweepArgs(sweepRouteArgs({ ...args, rows: ['grand-tree@2396'], die: true, how: 'gone', next: 1 }))).toEqual({ ...args, rows: ['grand-tree@2396'], die: true, how: 'gone', next: 1 });
        expect(() => parseSweepArgs(sweepRouteArgs({ ...args, how: 'player' }))).toThrow('--probe-cuts');
        expect(parseSweepArgs(sweepRouteArgs({ ...args, at: [0], without: [2963, 1458] }))).toEqual({ ...args, at: [0], without: [2963, 1458] });
        expect(() => parseSweepArgs(sweepRouteArgs({ ...args, crash: true, die: true }))).toThrow('--probe-cuts');
    });

    test('a number from 100 on is a tick of the row, and a lower one is a percentage', () => {
        const [tick, share] = cutPlan(['grand-tree@2396', 'grand-tree@50'], () => 2_450, [25]);
        expect([tick, share]).toEqual([{ row: 'grand-tree', at: 97.8, tick: 2_396, tasks: 0, uncut: 2_450 }, { row: 'grand-tree', at: 50, tick: 1_225, tasks: 0, uncut: 2_450 }]);
    });

    test('the rows after a death stand under its line', () => {
        const next = [{ row: 'b', ok: true, ticks: 90, uncut: 100, line: null }, { row: 'c', ok: false, ticks: 5, uncut: 50, line: 'RESULT fail no wool' }];
        expect(nextText(next)).toBe('\n         then b fine 90 (100)\n         then c STUCK 5 (50) RESULT fail no wool');
        expect(nextText(undefined)).toBe('');
    });

    test('a row of --next that fails makes the play fail', () => {
        const good = { next: [{ ok: true }] }, bad = { next: [{ ok: true }, { ok: false }] };
        expect([{ ok: true }, { ok: false }, { ok: true, drops: [good, {}] }, { ok: true, drops: [{}, bad] }].map(sweepFailed)).toEqual([false, true, false, true]);
        expect([{ ok: true, ...good }, { ok: true, ...bad }].map(sweepFailed)).toEqual([false, true]);
    });

    test('a rehearsal that stopped in the row gives a death its own goods and no error', () => {
        const uncut = uncutGoods('slayer-99', () => { throw Error('Probe needs a matching traced session'); });
        expect(uncut).toBe(null);
        expect(deathLosses(uncut, { at: 90, tile: [1, 2, 0], had: [[2963, 1], [379, 10]], now: [[995, 400], [379, 6]] })).toEqual([[2963, 1, 0, true]]);
    });

    test('a loss is an item of the uncut end that is gone or under half its count', () => {
        const uncut = new Map([[2963, 1], [995, 1000], [379, 10], [1458, 1]]);
        const lost = deathLosses(uncut, { at: 90, tile: [1, 2, 0], had: [[2963, 1], [379, 10]], now: [[995, 400], [379, 6], [1458, 1]] });
        expect(lost).toEqual([[2963, 1, 0, true], [995, 1000, 400, false]]);
        expect(deathText({ at: 90, tile: [1, 2, 0], entries: 2, lost })).toBe('died 90 at 1,2,0, entries 2, lost 2963; 995 400/1000 (not held)');
    });
});
