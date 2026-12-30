import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PLANNED_STOP } from '../../packages/core/src/stop-hold';
import { deathReport, type DeathEnd } from '../ironman-live-run/row-death';
import { minEndPlaytime } from './bench-exec';
import { argsFrom, dropAfter, dropPlan, dropRule, dropsPassed, earlierEntryLine, liveDropRate, rowAfter, CRASH_STAND_MAX_TICKS, CUT_GAP_TICKS, crashLedger, cutPassed, dangerTicks, endedByDeath, firstEntryLine, threatTicks, withDrop, nextStop, parseCutArgs, passGap, raiseStop, standAlone} from './cut-row';
import { planRouteSegments, rowCutOf } from './ironman-plan-route';
import { readLiveStages } from './live-goods';
import { chainRoute, IRONMAN_PLAN_STAGES } from './route-cases';

const repo = resolve(import.meta.dir, '..', '..');
const bench = { SIM_LOCKSTEP: '1', BENCH_START_SAVE: 'start.sav', BENCH_SNAPSHOT_PORT: '8892' };
const row = ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'rune-axe'];

test('a row that ended with a death is not entered again, except after a planned killer or a planned second death', () => {
    const line = (end: DeathEnd, why?: string) => deathReport('plan-55-family-crest', { step: 'x', record: undefined, lost: null, owned: new Map(), logins: [], reported: false }, end, new Map(), why);
    const died = ['RESULT fail script threw: Error: died before this login, seen at login', line('died'), 'LOGOUT logged-out'];
    expect([undefined, { kind: 'gone' }, { kind: 'stuck' }, { kind: 'player' }, { kind: 'again', ticks: 60 }].map(how => endedByDeath(died, how as Parameters<typeof endedByDeath>[1]))).toEqual([true, true, true, false, false]);
    expect([line('passed'), line('failed')].map(l => endedByDeath([l]))).toEqual([false, false]);
    // The next try of the step after a death: live waits for a repair of a failed step, except of a failure that clears by itself.
    const failed = line('failed', 'PLAN_ROW_STEP_FAILED plan-69-witchs-potion: scripts/aio-quester.ts cook-job hetty CAP=6000: RESULT fail Error: quest already complete');
    expect([[failed, 'RESULT fail Error: PLAN_ROW_STEP_FAILED'], [failed, 'connect ETIMEDOUT 1.2.3.4:443']].map(l => endedByDeath(l))).toEqual([true, false]);
});

test('a planned hit has no death line, so each step that failed for good ends the play', () => {
    const failed = 'RESULT fail Error: PLAN_ROW_STEP_FAILED plan-64-slayer-99: scripts/route/slayer-training.ts 99: RESULT fail Slayer Error: Slayer hunt stopped';
    expect([{ kind: 'hit', leave: 1 } as const, undefined].map(how => endedByDeath([failed], how))).toEqual([true, false]);
    expect(endedByDeath([failed, 'connect ETIMEDOUT 1.2.3.4:443'], { kind: 'hit', leave: 1 })).toBe(false);
});

describe('parseCutArgs', () => {
    test('splits the cut from the run-module arguments', () => {
        expect(parseCutArgs(['aiob_7', '--cut-tick', '120', '--cut-tasks', '2', ...row], bench))
            .toEqual({ account: 'aiob_7', tick: 120, crash: false, die: false, tasks: 2, gap: CUT_GAP_TICKS, first: false, module: row });
        expect(parseCutArgs(['aiob_7', '--first-entry', '--cut-tick', '120', '--cut-gap', '500', ...row], bench))
            .toMatchObject({ first: true, gap: 500, module: row });
        expect(parseCutArgs(['aiob_7', '--first-entry', '--cut-tick', '120', '--cut-crash', ...row], bench)).toMatchObject({ first: true, crash: true, module: row });
    });

    test('refuses a run that is not a lockstep bench of a bench account', () => {
        const args = ['--cut-tick', '120', ...row];
        for (const env of [{ ...bench, SIM_LOCKSTEP: undefined }, { ...bench, BENCH_START_SAVE: undefined }, { ...bench, BENCH_SNAPSHOT_PORT: undefined }])
            expect(() => parseCutArgs(['aiob_7', ...args], env)).toThrow('lockstep bench account');
        for (const account of ['HaggisNew', 'haggisnew', '--account'])
            expect(() => parseCutArgs([account, ...args], bench)).toThrow('lockstep bench account');
    });

    test('refuses a cut without a tick or a row', () => {
        expect(() => parseCutArgs(['aiob_7', ...row], bench)).toThrow('--cut-tick');
        expect(() => parseCutArgs(['aiob_7', '--cut-tick', '0', ...row], bench)).toThrow('--cut-tick');
        expect(() => parseCutArgs(['aiob_7', '--cut-tick', '9'], bench)).toThrow('--row');
        expect(() => parseCutArgs(['aiob_7', '--cut-tick', '9', '--cut-gap', '0', ...row], bench)).toThrow('--cut-gap');
    });
});

test('the bench reads START and LEDGER of the first entry, and the receipt check reads none of its lines', () => {
    for (const line of ['START 2756 3479 0', 'LEDGER ticks=998 xp=3 bot=aiob_7']) expect(firstEntryLine(line)).toBe(line);
    for (const line of ['LOGOUT logged-out', 'STAGE_RECEIPT {"pass":true}', 'HP_FLOOR escape ', 'RESULT fail LIVE_ANOMALY_ABORT'])
        expect(firstEntryLine(line)).toBe('CUT1| ' + line);
});

describe('standAlone', () => {
    /** An engine that keeps the account for `keep` ticks after the crash, with the given Hitpoints at each call. */
    const engine = (keep: number, hp: readonly number[]) => {
        let tick = 900, call = 0;
        const end = tick + keep;
        return (async () => {
            const start = tick;
            tick = Math.min(end, tick + 100);
            return Response.json({ start, tick, standing: tick < end ? ['aiob_7'] : [], low: { aiob_7: hp[call++] ?? 9, aiob_7p: 1 } });
        }) as unknown as typeof fetch;
    };

    test('counts the ticks until the engine takes the account out, and the lowest Hitpoints of the account', async () => {
        expect(await standAlone(8892, 'aiob_7', engine(501, [30, 12, 25]))).toEqual({ ticks: 501, left: true, low: 9 });
    });

    test('ends when the engine keeps the account', async () => {
        expect(await standAlone(8892, 'aiob_7', engine(1e9, []))).toEqual({ ticks: CRASH_STAND_MAX_TICKS, left: false, low: 9 });
    });

    test('names a world that does not run', async () => {
        const busy = (async () => Response.json({ error: 'a client is connected' }, { status: 409 })) as unknown as typeof fetch;
        await expect(standAlone(8892, 'aiob_7', busy)).rejects.toThrow('a client is connected');
    });
});

test('a character that could not log out stands alone before the offline wait, and the next login can take it over', async () => {
    const waits: number[] = [], wait = async (ticks: number) => { waits.push(ticks); };
    expect(await passGap(836, true, async () => ({ ticks: 40, left: true, low: 60 }), wait)).toEqual({ stood: 40, standing: false, low: 60 });
    expect(await passGap(23, true, async most => ({ ticks: most, left: false, low: 9 }), wait)).toEqual({ stood: 23, standing: true, low: 9 });
    expect(await passGap(655, false, async () => { throw Error('nobody stands'); }, wait)).toEqual({ stood: 0, standing: false, low: null });
    expect(waits).toEqual([796, 655]);
});

test('the stop after the Slayer tasks makes the folder of its flag', () => {
    const root = mkdtempSync(join(tmpdir(), 'cut-row-'));
    try {
        const flag = join(root, 'ironman-live-run', 'graceful-abort-aiob_7.flag');
        raiseStop(flag, 'practice cut, 2 Slayer tasks are done');
        expect(readFileSync(flag, 'utf8')).toBe(`${PLANNED_STOP} practice cut, 2 Slayer tasks are done\n`);
    } finally { rmSync(root, { recursive: true, force: true }); }
});

test('the ledger of a killed session leaves out the sessions that logged out before it', () => {
    const printed = ['LEDGER ticks=214 xp=89 script=rc-body-loop bot=aiob_7', 'LEDGER ticks=43 xp=19 bot=Aiob_7', 'LEDGER ticks=78 xp=4 bot=aiob_7p'];
    expect(crashLedger(21_090, printed, 'aiob_7')).toBe('LEDGER ticks=20833 crash bot=aiob_7');
    expect(crashLedger(842, [], 'aiob_7')).toBe('LEDGER ticks=842 crash bot=aiob_7');
    expect(minEndPlaytime(1_000, [...printed, crashLedger(21_090, printed, 'aiob_7')].join('\n'), 'aiob_7')).toBe(1_000 + 21_090);
});

describe('cutPassed', () => {
    const cut = 'ROW_CUT {"at":120,"ticks":141,"position":[3200,3200,0],"gap":120}\n';

    test('needs the logout of the first entry and the receipt of the second', () => {
        expect(cutPassed(cut, 0, () => true)).toBe(true);
        expect(cutPassed(cut, 0, () => false)).toBe(false);
        expect(cutPassed('CUT1| ' + cut, 0, () => true)).toBe(false);
        expect(cutPassed(cut + cut, 0, () => true)).toBe(false);
    });

    test('a second entry that closes a complete row offline passes with the logout of the first entry', () => {
        const receipt = (s: string) => /^LOGOUT logged-out$/m.test(s);
        expect(cutPassed(cut + 'PLAN_ROW_OFFLINE {"stage":"plan-75-witchs-potion","skipped":1}\n', 0, receipt)).toBe(true);
        expect(cutPassed(cut, 0, receipt)).toBe(false);
        expect(cutPassed(cut + 'PLAN_ROW_OFFLINE {"skipped":1}\nLOGOUT refused\n', 0, receipt)).toBe(false);
    });

    test('with a task count the Slayer tasks of the second entry decide', () => {
        expect(cutPassed(cut + 'ROW_CUT_TASKS 2\n', 2, () => false)).toBe(true);
        expect(cutPassed(cut + 'ROW_CUT_TASKS 1\n', 2, () => true)).toBe(false);
        expect(cutPassed(cut, 2, () => true)).toBe(false);
    });
});

describe('the cut segments of the plan route', () => {
    test('a cut replaces the runner of each audited row and nothing else', () => {
        const plain = planRouteSegments({ perRow: true, staged: true }), cut = planRouteSegments({ perRow: true, staged: true, cut: { tick: 300, tasks: 0 } });
        expect(cut.map(s => s.id)).toEqual(plain.map(s => s.id));
        for (const [i, seg] of cut.entries()) {
            expect(seg.script).toBe('scripts/measure/cut-row.ts');
            expect(seg.args).toEqual(['--cut-tick', '300', ...plain[i]!.args]);
            expect(!!seg.checkSaves).toBe(!!plain[i]!.checkSaves);
        }
        expect(planRouteSegments({ perRow: true, staged: true, cut: { tick: 300, tasks: 2 } }).some(s => s.checkSaves)).toBe(false);
        expect(planRouteSegments({ perRow: true, staged: true, cut: { tick: 300, tasks: 2, crash: true } })[0]!.args.slice(0, 5)).toEqual(['--cut-tick', '300', '--cut-crash', '--cut-tasks', '2']);
    });

    test('the environment cuts the audit route only', () => {
        const env = { PRACTICE_CUT_TICK: '300' };
        expect(chainRoute(IRONMAN_PLAN_STAGES, {}, env).segments.some(s => s.script.endsWith('cut-row.ts'))).toBe(false);
        expect(chainRoute(IRONMAN_PLAN_STAGES, {}, { ...env, IRONMAN_AUDIT_SAVES: '1' }).segments.every(s => s.script.endsWith('cut-row.ts'))).toBe(true);
        expect(rowCutOf({})).toBeUndefined();
        expect(rowCutOf({ PRACTICE_CUT_TICK: '300', PRACTICE_CUT_TASKS: '2', PRACTICE_CUT_CRASH: '' })).toEqual({ tick: 300, tasks: 2 });
        expect(rowCutOf({ PRACTICE_CUT_TICK: '300', PRACTICE_CUT_CRASH: '1' })).toEqual({ tick: 300, tasks: 0, crash: true });
        expect(() => rowCutOf({ PRACTICE_CUT_TICK: '-1' })).toThrow('Invalid practice cut');
    });
});

describe('a death in a row', () => {
    const env = { SIM_LOCKSTEP: '1', BENCH_START_SAVE: 'x.sav', BENCH_SNAPSHOT_PORT: '8892' };
    test('a death needs a lockstep bench account and a tick', () => {
        expect(parseCutArgs(['aiob_7', '--cut-tick', '90', '--cut-die', '--row', 'waterfall'], env)).toMatchObject({ tick: 90, die: true, crash: false, module: ['--row', 'waterfall'] });
        expect(() => parseCutArgs(['NextSafe', '--cut-tick', '90', '--cut-die', '--row', 'waterfall'], env)).toThrow('local lockstep bench account');
        expect(() => parseCutArgs(['aiob_7', '--cut-tick', '90', '--cut-die', '--row', 'waterfall'], { ...env, SIM_LOCKSTEP: '0' })).toThrow('local lockstep bench account');
        expect(() => parseCutArgs(['aiob_7', '--cut-tick', '90', '--cut-die', '--cut-crash', '--row', 'waterfall'], env)).toThrow('--cut-die');
    });

    test('the environment hands the death to the row player', () => {
        const cut = rowCutOf({ PRACTICE_CUT_TICK: '90', PRACTICE_CUT_DIE: '1' });
        expect(cut).toEqual({ tick: 90, tasks: 0, die: true });
        expect(planRouteSegments({ perRow: true, staged: true, cut })[0]!.args.slice(0, 3)).toEqual(['--cut-tick', '90', '--cut-die']);
        const again = rowCutOf({ PRACTICE_CUT_TICK: '90', PRACTICE_CUT_DIE: 'again:60' });
        expect(planRouteSegments({ perRow: true, staged: true, cut: again })[0]!.args.slice(0, 5)).toEqual(['--cut-tick', '90', '--cut-die', '--die-how', 'again:60']);
    });

    test('--die-how names a second death, a killer or a recovery that never ends', () => {
        const how = (...words: string[]) => parseCutArgs(['aiob_7', '--cut-tick', '90', ...words, '--row', 'waterfall'], env);
        expect(how('--cut-die', '--die-how', 'again:60').how).toEqual({ kind: 'again', ticks: 60 });
        expect(how('--cut-die', '--die-how', 'player').how).toEqual({ kind: 'player' });
        expect(how('--cut-die', '--die-how', 'hit:1').how).toEqual({ kind: 'hit', leave: 1 });
        expect(how('--cut-die').how).toBeUndefined();
        expect(() => how('--cut-die', '--die-how', 'again')).toThrow('--die-how takes');
        expect(() => how('--die-how', 'stuck')).toThrow('needs --cut-die');
    });
});

describe('the failed tries of a live account', () => {
    const stops = [{ at: 3052, how: 'drop', gap: 88 }, { at: 3254, how: 'stop', gap: 107 }] as const;

    test('each entry stops at the live tick of the row, and a stop that lies behind is gone', () => {
        expect(nextStop(stops, 0, 100)).toEqual({ stop: { tick: 3052, crash: true, gap: 88 }, index: 1 });
        expect(nextStop(stops, 3553, 100)).toEqual({ stop: null, index: 2 });
        expect(nextStop(stops, 3100, 100)).toEqual({ stop: { tick: 154, crash: false, gap: 107 }, index: 2 });
        expect(nextStop(stops, 0, 50)).toEqual({ stop: { tick: 1526, crash: true, gap: 88 }, index: 1 });
    });

    test('the arguments name the account and the share of its ticks', () => {
        const env = { SIM_LOCKSTEP: '1', BENCH_START_SAVE: 'x.sav', BENCH_SNAPSHOT_PORT: '8892' };
        expect(parseCutArgs(['aiob_7', '--cut-live', 'WeeHaggis@87', '--row', 'pray-finish'], env)).toMatchObject({ live: { account: 'WeeHaggis', percent: 87 }, module: ['--row', 'pray-finish'] });
        expect(() => parseCutArgs(['aiob_7', '--cut-live', 'no name', '--row', 'x'], env)).toThrow('--cut-tick');
        expect(planRouteSegments({ perRow: true, staged: true, cut: rowCutOf({ PRACTICE_CUT_LIVE: 'WeeHaggis' }) })[0]!.args.slice(0, 2)).toEqual(['--cut-live', 'WeeHaggis']);
    });

    test('a row passes on its receipt and its line of tries', () => {
        expect(cutPassed('ROW_TRIES {"stops":[]}\n', 0, () => true, true)).toBe(true);
        expect(cutPassed('ROW_TRIES {"stops":[]}\n', 0, () => false, true)).toBe(false);
        expect(cutPassed('RESULT ok\n', 0, () => true, true)).toBe(false);
    });
});

test('the most dangerous tick is the one with the fewest Hitpoints left after the hits that follow', () => {
    const hp = Array.from({ length: 400 }, () => 50);
    // Two hits of 10 from 50, and later one hit of 6 at 12 Hitpoints with a meal in between.
    hp.fill(40, 21).fill(30, 25).fill(50, 60).fill(12, 200).fill(20, 205).fill(14, 210).fill(50, 260);
    const found = dangerTicks(hp, 25, 3);
    expect(found[0]).toEqual({ at: 201, hp: 12, loss: 6 });
    expect(found).toHaveLength(2);
    expect(found[1]).toEqual({ at: 22, hp: 40, loss: 10 });
    expect(dangerTicks([10, 10, 10], 25, 3)).toEqual([]);
});

test('a tick beside strong monsters is a danger although the bot took no hit there', () => {
    const hp = Array.from({ length: 300 }, () => 10), near = hp.map(() => 0);
    near.fill(86, 40, 44).fill(172, 42, 43).fill(20, 200, 210);
    expect(threatTicks(hp, near, [], 3)).toEqual([{ at: 43, hp: 10, loss: 0, near: 172 }, { at: 201, hp: 10, loss: 0, near: 20 }]);
    expect(threatTicks(hp, near, [{ at: 60, hp: 9, loss: 3 }], 3).map(d => d.at)).toEqual([201]);
});

test('a lost connection at a tick keeps the live tries before it and drops the later ones', () => {
    const tries = { stops: [{ at: 100, how: 'stop' as const, gap: 9 }, { at: 300, how: 'drop' as const, gap: 31 }], attacks: [] };
    expect(withDrop(tries, 200, 25).stops).toEqual([tries.stops[0]!, { at: 200, how: 'drop', gap: 25 }]);
    expect(withDrop(undefined, 200, 25)).toEqual({ stops: [{ at: 200, how: 'drop', gap: 25 }], attacks: [] });
});

describe('the lost connections of a whole route', () => {
    const live = { every: 100_000, gaps: [23, 88, 655] }, rows = ['waterfall', 'qp-free-early', 'heroes-quest', 'rune-axe'];
    const receipt = (row: string, pass = true) => `STAGE_RECEIPT {"stage":"plan-04-${row}","pass":${pass}}`;

    test('the same rule and route seed give the same ticks, at the asked rate and with live gaps', () => {
        const plan = dropPlan(dropRule('3:5000'), '7', live);
        expect(plan).toEqual(dropPlan(dropRule('3:5000'), '7', live));
        expect(plan).not.toEqual(dropPlan(dropRule('3:5000'), '8', live));
        expect(plan).not.toEqual(dropPlan(dropRule('4:5000'), '7', live));
        expect(plan.length).toBeGreaterThan(90);
        expect(plan.length).toBeLessThan(150);
        expect(new Set(plan.map(d => d.gap))).toEqual(new Set(live.gaps));
        expect(plan.every((d, i) => d.at > (plan[i - 1]?.at ?? 0))).toBe(true);
        expect(dropPlan(dropRule('3'), '7', live).length).toBeLessThan(20);
        for (const text of ['', 'x', '3:', '3:9', '40+0', '40+31,', '90+5,40+5']) expect(() => dropRule(text)).toThrow('Expected <seed>');
    });

    test('named drops come at their ticks', () => {
        expect(dropPlan(dropRule('3364+31,90000+655'), '7', live)).toEqual([{ at: 3364, gap: 31 }, { at: 90000, gap: 655 }]);
    });

    test('one named death stands in the list of drops', () => {
        const die = { row: 'slayer-99', tick: 4000 };
        expect(dropRule('slayer-99@4000')).toEqual({ seed: 0, named: [], die });
        expect(dropRule('3364+31,slayer-99@4000,90000+655')).toEqual({ seed: 0, named: [{ at: 3364, gap: 31 }, { at: 90000, gap: 655 }], die });
        expect(dropPlan(dropRule('slayer-99@4000'), '7', live)).toEqual([]);
        for (const wrong of ['slayer-99@0', 'slayer-99@4000!', '@4000', 'a@1,b@2', '3:20000,a@1']) expect(() => dropRule(wrong)).toThrow('at most one <row>@<tick>');
    });

    test('an entry with no drop left plays to its end', () => {
        const plan = [{ at: 100, gap: 31 }, { at: 300, gap: 88 }];
        expect(dropAfter(plan, 99)).toEqual(plan[0]!);
        expect(dropAfter(plan, 100)).toEqual(plan[1]!);
        for (const [left, clock] of [[plan, 300], [[], 0], [plan, 599_999]] as const) {
            expect(dropAfter(left, clock).at - clock).toBeGreaterThan(600_000);
            expect(Number.isSafeInteger(dropAfter(left, clock).at)).toBe(true);
        }
    });

    test('no drop can reach a live login', () => {
        const drops = ['--drops', '3', ...row];
        for (const live of ['Haggisnt', 'NextSafe']) expect(() => parseCutArgs([live, ...drops], bench)).toThrow('local lockstep bench account');
        for (const name of Object.keys(bench)) expect(() => parseCutArgs(['aiob_7', ...drops], { ...bench, [name]: undefined })).toThrow('local lockstep bench account');
        // With SIM_LOCKSTEP=1, which the lines above ask for, a login to another host ends before the connection.
        expect(readFileSync(resolve(repo, 'packages/core/src/inprocess/connect.ts'), 'utf8')).toContain("if (live && process.env.SIM_LOCKSTEP === '1') throw Error('lockstep requires a local practice server');");
        for (const file of ['live-runner.ts', 'run-module.ts', 'plan-row-live.ts'])
            expect(readFileSync(resolve(repo, 'scripts/ironman-live-run', file), 'utf8')).not.toMatch(/PRACTICE_DROPS|--drops|cut-row'/);
    });

    test('the live records give the rate and the gaps', () => {
        const { every, gaps } = liveDropRate(readLiveStages());
        expect(gaps.length).toBeGreaterThan(5);
        expect(every).toBeGreaterThan(50_000);
        expect(liveDropRate({ A: { x: { ticks: 900, tries: { stops: [{ at: 5, how: 'drop', gap: 40 }, { at: 9, how: 'stop', gap: 7 }], attacks: [] } }, y: { ticks: 100 } } } as never)).toEqual({ every: 1000, gaps: [40] });
    });

    test('the next entry plays from the first row without a receipt, with the partners of the rows that are left', () => {
        expect(rowAfter([receipt('waterfall'), receipt('qp-free-early', false)], rows, 'waterfall')).toBe('qp-free-early');
        expect(rowAfter([], rows, 'heroes-quest')).toBe('heroes-quest');
        expect(rowAfter(rows.map(r => receipt(r)), rows, 'waterfall')).toBe('rune-axe');
        const helpers = { 'qp-free-early': 'arrav', 'heroes-quest': 'hero' };
        const module = ['--script', 'x.ts', '--row', 'waterfall', '--session-end', 'rune-axe', '--partners', 'qp-free-early=p,heroes-quest=q', '--staged-helper', 'arrav,hero'];
        expect(argsFrom(module, rows, 'waterfall', helpers)).toEqual(module);
        expect(argsFrom(module, rows, 'heroes-quest', helpers)).toEqual(['--script', 'x.ts', '--row', 'heroes-quest', '--session-end', 'rune-axe', '--partners', 'heroes-quest=q', '--staged-helper', 'hero']);
        expect(argsFrom(module, rows, 'rune-axe', helpers)).toEqual(['--script', 'x.ts', '--row', 'rune-axe', '--session-end', 'rune-axe']);
    });

    test('the receipt check sees the rows that an earlier entry completed, and every death', () => {
        const line = (text: string) => earlierEntryLine(text, rows, 'heroes-quest');
        for (const kept of [receipt('waterfall'), 'PLAN_ROW_DONE {"stage":"plan-13-qp-free-early","ran":1}', 'DEATH at=2531,9844,0 taken=10', 'LEDGER ticks=9 bot=aiob_7'])
            expect(line(kept)).toBe(kept);
        for (const hidden of ['PLAN_ROW_START {"stage":"plan-20-heroes-quest"}', receipt('heroes-quest'), 'IRONMAN_STAGE_GUARDS {}', 'LOGOUT logged-out'])
            expect(line(hidden)).toBe('CUT1| ' + hidden);
    });

    test('a row that failed and passed in its next entry, or a death alone, leaves the route not green', () => {
        expect(dropsPassed('ROUTE_DROP {"how":"drop","row":"waterfall","low":10}\n', () => true)).toBe(true);
        expect(dropsPassed('ROUTE_DROP {"how":"drop","row":"waterfall","low":0,"from":[1,2,0]}\n', () => true)).toBe(false);
        expect(dropsPassed('ROUTE_DROP {"how":"failed","row":"waterfall"}\n', () => true)).toBe(false);
        expect(dropsPassed('', () => false)).toBe(false);
    });

    test('PRACTICE_DROPS plays each login of the chain with the drops, and the row audit without them', () => {
        const env = { IRONMAN_SESSION_CHAIN: '1' }, plain = chainRoute(IRONMAN_PLAN_STAGES, {}, env).segments;
        const drops = chainRoute(IRONMAN_PLAN_STAGES, {}, { ...env, PRACTICE_DROPS: '3:20000' }).segments;
        expect(drops.map(s => s.args)).toEqual(plain.map(s => ['--drops', '3:20000', ...s.args]));
        expect(new Set(drops.map(s => s.script))).toEqual(new Set(['scripts/measure/cut-row.ts']));
        expect(chainRoute(IRONMAN_PLAN_STAGES, {}, { IRONMAN_AUDIT_SAVES: '1', PRACTICE_DROPS: '3' }).segments.some(s => s.args.includes('--drops'))).toBe(false);
        expect(parseCutArgs(['aiob_7', '--drops', '3:20000', ...row], bench)).toMatchObject({ drops: { seed: 3, every: 20000 }, module: row });
        expect(() => parseCutArgs(['aiob_7', '--first-entry', '--drops', '3', ...row], bench)).toThrow('--cut-tick');
    });
});
