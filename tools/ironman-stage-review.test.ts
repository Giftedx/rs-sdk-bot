import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import {
    costText, forEachRecordLine, hostedPracticeRows, localBenchRows, logAttempts, logCauses, logLineCauses, longestIdles, measureMemoryRefusal, packetCommand, packetReport, packetSum, recordRowSpans,
    reviewNames, rowRecordViews, segmentRowPieces, recordsIn, recordView, recordSpansByRow, splitText,
} from './ironman-stage-review';
import type { TickSplit } from '../scripts/ironman-live-run/stage-clock';
import { measureSpan, rowSpans } from './ironman-row-measure';

const head = (stage: string, account: string, at: string) => `=== [${at}] START ${stage} account=${account} release=aaaaaaaaaaaa freeGB=9 ===`;
const ledger = (ticks: number, idle: number, bot: string, longest: string) =>
    `LEDGER ticks=${ticks} xp=0 inventory=0 move=${ticks - idle} anim=0 dialog=0 stun=0 idle=${idle} idlePct=0 xpGain=0 longestIdle=${longest} idleBy=walkTo:${idle} standStill=${idle} bot=${bot}`;

/** The lines of a tick record file, and whether the record is whole. */
async function linesOf(file: string) {
    const lines: any[] = [], { complete } = await forEachRecordLine(file, l => lines.push(l));
    return { lines, complete };
}

describe('ironman stage review', () => {
    test('attempts are the sections of the account at the row, under any stage number', () => {
        const text = [
            head('plan-04-waterfall', 'IronKilt', '2026-12-16T00:00:00.000Z'), 'START 1 1 0', 'A',
            head('plan-04-waterfall', 'HaggisIron', '2026-12-16T01:00:00.000Z'), 'B',
            head('plan-07-waterfall', 'ironkilt', '2026-12-16T02:00:00.000Z'), 'C',
            head('plan-05-fight-arena', 'IronKilt', '2026-12-16T03:00:00.000Z'), 'D',
        ].join('\n');
        const a = logAttempts(text, 'waterfall', 'IronKilt');
        expect(a.map(x => [x.stage, x.startedAt])).toEqual([['plan-04-waterfall', '2026-12-16T00:00:00.000Z'], ['plan-07-waterfall', '2026-12-16T02:00:00.000Z']]);
        expect(a[0]!.text.split('\n').slice(1)).toEqual(['START 1 1 0', 'A']);
    });

    test('the longest idles are of the sessions that the account opened in the attempt', () => {
        const text = [
            ledger(1805, 226, 'HaggisIron', '12@t549(3248,3193)'),
            'START 3195 3515 0',
            ledger(100, 20, 'HaggisIron', '16@t2(3222,3222),1@t1(3094,3106)'),
            'START 3195 3515 0',
            ledger(50, 5, 'IronKilt', '40@t9(1,1)'),
            ledger(60, 5, 'HaggisIron', '20@t9'),
        ].join('\n');
        expect(longestIdles(text, 'haggisiron')).toEqual(['20@t9', '16@t2(3222,3222)', '1@t1(3094,3106)']);
        expect(longestIdles('no ledger', 'HaggisIron')).toEqual([]);
    });

    test('the cost of a row is its ticks on the clock of the race times the open boards, with what the ledger covers', () => {
        const split = (ticks: number, idle: number, standStill?: number): TickSplit => ({ ticks, idle, move: 20, ...standStill === undefined ? {} : { standStill }, idleBy: { combat: idle - 4, 'after:walkTo': 4 } });
        const part = (ticks: number, relogs: number, s: TickSplit | null) => ({ stage: 'plan-34-qp-early-xp', at: 1, ticks, logins: relogs, relogs, split: s });
        expect(costText([part(2_301, 1, split(2_301, 459, 100))], 12, true)).toBe(
            '2,301 ticks + 6 x 1 relog, 12 boards open = 27,684 board ticks; idle 459 (20%), move 20 (1%), standing still 100 (4%); idle by combat 455, after:walkTo 4');
        // A session with no end line gives an estimate, and the ledger covers a part of the ticks.
        expect(costText([part(400, 0, null), part(100, 0, split(100, 10))], 20, false)).toBe(
            'about 500 ticks, 20 boards open = 10,000 board ticks; of the 100 ticks that the ledger covers: idle 10 (10%), move 20 (20%); idle by combat 6, after:walkTo 4');
        expect(splitText(null, 300)).toBe('no ledger line tells what they went to');
    });

    test('a row and accounts in any case and order; a name that nobody knows is refused with the nearest', () => {
        const accounts = ['HaggisNew', 'NotHaggis'], rows = ['qp-early-xp', 'waterfall', 'fletch-willow', 'fletch-banked-willows'];
        expect(reviewNames(['haggisnew', 'plan-34-qp-early-xp', 'NotHaggis'], accounts, rows)).toEqual({ row: 'qp-early-xp', accounts: ['HaggisNew', 'NotHaggis'] });
        expect(reviewNames(['waterfall'], accounts, rows)).toEqual({ row: 'waterfall', accounts: [] });
        expect(() => reviewNames(['willows'], accounts, rows)).toThrow('No row or account has the name willows. Known: fletch-banked-willows, fletch-willow, ');
        expect(() => reviewNames(['waterfall', 'HagisNew'], accounts, rows)).toThrow('No row or account has the name HagisNew. Known: HaggisNew, ');
        expect(() => reviewNames(['waterfall', 'qp-early-xp'], accounts, rows)).toThrow('Give one row, not 2: waterfall, qp-early-xp');
    });

    test('a tick record gives commands per tick, refusals, repeats and the longest waits; an open record reads its whole lines', async () => {
        const lines = [
            { k: 'meta', v: 1, account: 'HaggisIron', server: 's', script: 'scripts/route/x.ts', argv: [], startedAt: 1 },
            { k: 'a', t: 1, i: 0, a: { type: 'walkTo', x: 1, z: 1, reason: 'SDK' } }, { k: 'r', t: 1, i: 0, r: { success: true } },
            { k: 'a', t: 2, i: 1, a: { type: 'walkTo', x: 1, z: 1, reason: 'again' } }, { k: 'r', t: 2, i: 1, r: { success: false, message: 'Failed to walk', phase: 'validation' } },
            { k: 's', t: 20, d: {} },
            { k: 'a', t: 30, i: 2, a: { type: 'interactLoc', id: 5 } },
            { k: 'end', t: 40, reason: 'logout', ticks: 40, rawBytes: 1, cpuMs: 1 },
        ];
        const text = lines.map(l => JSON.stringify(l)).join('\n') + '\n';
        const dir = mkdtempSync(join(tmpdir(), 'stage-review-record-')), file = join(dir, 'r.gz');
        writeFileSync(file, gzipSync(text));
        const whole = await linesOf(file);
        expect(whole.complete).toBe(true);
        const v = recordView('r.gz', whole.lines, whole.complete);
        expect(v).toMatchObject({ script: 'scripts/route/x.ts', ticks: 40, commands: 3, perTick: 3 / 40, noResult: 1, cut: false });
        expect(v.refused).toEqual({ count: 1, top: [['walkTo: Failed to walk [validation]', 1]] });
        expect(v.repeats).toEqual({ count: 1, top: [['walkTo', 1]] });
        expect(v.waits).toEqual([{ ticks: 28, from: 2, to: 30, next: 'interactLoc' }, { ticks: 10, from: 30, to: 40, next: 'end (logout)' }]);
        // A record still being written: the gzip stream has no end and the last line may be cut.
        const full = gzipSync(text.slice(0, text.indexOf('"k":"end"') + 4));
        writeFileSync(file, full.subarray(0, full.length - 8));
        const open = await linesOf(file);
        rmSync(dir, { recursive: true, force: true });
        expect(open.complete).toBe(false);
        expect(open.lines.length).toBeGreaterThan(3);
    });

    test('a record that goes on over the end of a stage counts for a row between its marks only', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'stage-review-marks-')), file = join(dir, 'r.gz');
        type Line = { k: string; t: number; [key: string]: unknown };
        const walk = (t: number): Line[] => [{ k: 'a', t, i: t, a: { type: 'walkTo', x: t, z: 1 } }, { k: 'r', t, i: t, r: { success: t !== 90, message: 'no path' } }];
        const record = (marks: Line[]) => {
            const lines: Line[] = [{ k: 's', t: 1, d: {} }, ...marks, ...[5, 90, 100, 104, 130, 300].flatMap(walk), { k: 'end', t: 400, reason: 'logout', ticks: 400 }];
            const meta = { k: 'meta', v: 1, account: 'HaggisNew', script: 'scripts/route/x.ts', startedAt: 1 };
            writeFileSync(file, gzipSync([meta, ...lines.sort((a, b) => a.t - b.t)].map(l => JSON.stringify(l)).join('\n') + '\n'));
        };
        try {
            record([{ k: 'm', t: 1, row: 'waterfall' }, { k: 'm', t: 98, row: 'fight-arena' }, { k: 'm', t: 150, row: 'waterfall' }]);
            const views = await rowRecordViews(file, 'r.gz', 'fight-arena', true);
            expect(views.map(v => [v.from, v.to])).toEqual([[98, 150]]);
            expect(views[0]!.view).toMatchObject({ script: 'scripts/route/x.ts', ticks: 52, commands: 3, refused: { count: 0 } });
            // The wait of 170 ticks before the walk at t300 is of the other row.
            expect(views[0]!.view.waits[0]).toEqual({ ticks: 26, from: 104, to: 130, next: 'walkTo' });
            expect((await rowRecordViews(file, 'r.gz', 'waterfall', false)).map(v => [v.from, v.to, v.view.commands, v.view.refused.count])).toEqual([[1, 98, 2, 1], [150, 400, 1, 0]]);
            expect(await rowRecordViews(file, 'r.gz', 'holy-grail', true)).toEqual([]);
            // A record with no mark is all of one row, or of a row that nobody can name.
            record([]);
            expect((await rowRecordViews(file, 'r.gz', 'waterfall', true)).map(v => v.view.commands)).toEqual([6]);
            expect(await rowRecordViews(file, 'r.gz', 'waterfall', false)).toEqual([]);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('the records of an attempt are those of the account with ticks in it, in any script folder', () => {
        const dir = mkdtempSync(join(tmpdir(), 'stage-review-ticks-'));
        try {
            mkdirSync(join(dir, 'aio-skiller'));
            mkdirSync(join(dir, 'lundail-laws'));
            for (const f of ['aio-skiller/ironkilt-1000.ticks.ndjson.gz', 'lundail-laws/ironkilt-2000.ticks.ndjson.gz', 'lundail-laws/haggisiron-1500.ticks.ndjson.gz', 'aio-skiller/ironkilt-9000.ticks.ndjson.gz']) writeFileSync(join(dir, f), '');
            // The first record starts before the attempt and goes on into it. The second one ends before it.
            for (const [f, end] of [['aio-skiller/ironkilt-1000.ticks.ndjson.gz', 3], ['lundail-laws/ironkilt-2000.ticks.ndjson.gz', 2.1]] as const) utimesSync(join(dir, f), end, end);
            const found = (from: number, to: number) => recordsIn(dir, 'IronKilt', from, to).map(f => f.replace(dir, '').replace(/\\/g, '/'));
            expect(found(2500, 5000)).toEqual(['/aio-skiller/ironkilt-1000.ticks.ndjson.gz']);
            expect(found(1000, 5000)).toEqual(['/aio-skiller/ironkilt-1000.ticks.ndjson.gz', '/lundail-laws/ironkilt-2000.ticks.ndjson.gz']);
            expect(recordsIn(join(dir, 'none'), 'IronKilt', 0, 1)).toEqual([]);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('practice rows come from hosted route reports, newest run first, and from the local bench file, with the time that they were played', () => {
        const dir = mkdtempSync(join(tmpdir(), 'stage-review-runs-'));
        try {
            const sha = 'a'.repeat(40);
            for (const run of ['100', '200']) {
                const seed = join(dir, run, `route-chain-ironman-plan-stages-s7-${sha}`, 'seed-7');
                mkdirSync(seed, { recursive: true });
                writeFileSync(join(seed, 'report.json'), JSON.stringify({ rows: [
                    { id: 'start', ok: true, ticks: 20 },
                    { id: 'waterfall', key: 'extra:route:ironman-plan-stages:04-waterfall', ok: run === '200', ticks: Number(run), ledger: { ticks: 99, idle: 9 }, cached: run === '100' },
                ] }));
                // The log of a cached row is that of the run which played it.
                if (run === '100') writeFileSync(join(seed, '04-waterfall.log'), 'LEDGER ticks=9 bot=x at=1798000000000\nLEDGER ticks=99 bot=x at=1798000600000\n');
            }
            expect(hostedPracticeRows(dir, 'waterfall')).toEqual([
                { source: 'hosted run 200 seed-7 aaaaaaaaaa', at: null, ok: true, ticks: 200, idle: 9, ledgerTicks: 99 },
                { source: 'hosted run 100 seed-7 aaaaaaaaaa', at: 1_798_000_600_000, ok: false, ticks: 100, idle: 9, ledgerTicks: 99, cached: true },
            ]);
            expect(hostedPracticeRows(dir, 'waterfall', 1).map(r => r.ticks)).toEqual([200]);
            const last = join(dir, 'last.json');
            writeFileSync(last, JSON.stringify({ rows: [
                { case: 'extra:route:ironman-plan-stages:04-waterfall', ok: true, savedTicks: 2063, ledgerTicks: [2000, 62] },
                { case: 'extra:route:ironman-plan-stages:05-fight-arena', ok: false, savedTicks: 35, ledgerTicks: [35] },
                { ok: true },
            ] }));
            utimesSync(last, 1_798_000_000, 1_798_000_000);
            expect(localBenchRows(last, 'waterfall')).toMatchObject([{ at: 1_798_000_000_000, ok: true, ticks: 2063, ledgerTicks: 2062 }]);
            expect(localBenchRows(join(dir, 'none.json'), 'waterfall')).toEqual([]);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('packet counts: the bench command and the sum of a profile folder', () => {
        expect(packetCommand('extra:route:ironman-plan-stages:00-start', '.practice/stage-review/packets/cooks-assistant')).toBe(
            "bun scripts/measure/aio-practice-bench.ts '^extra:route:ironman-plan-stages:00-start$' --seed 7 --parallel 1 --profile --set BENCH_PACKET_COUNTS=1 --set BENCH_CACHE=0 --set BENCH_PROFILE_DIR=.practice/stage-review/packets/cooks-assistant");
        const dir = mkdtempSync(join(tmpdir(), 'stage-review-packets-'));
        try {
            writeFileSync(join(dir, 'packets-a.jsonl'), [
                { kind: 'start', version: 1, actor: 'main' },
                { kind: 'drain', outputTick: 1, encoded: 3, keepalives: 1, opcodes: [5, 5, 9], ambiguous: false },
                { kind: 'end', outputTick: 2, encoded: 1, keepalives: 0, opcodes: [9], ambiguous: true },
            ].map(r => JSON.stringify(r)).join('\n') + '\n');
            writeFileSync(join(dir, 'partner-1-packets-b.jsonl'), JSON.stringify({ kind: 'drain', encoded: 50 }) + '\n');
            expect(packetSum(dir)).toEqual({ files: 1, drains: 2, encoded: 4, keepalives: 1, ambiguous: 1, opcodes: [[5, 2], [9, 2]] });
            expect(packetSum(dir, 'partner-1').encoded).toBe(50);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

test('log lines name the causes of the shared sum once per event', () => {
    const shop = 'RESULT fail Error: Shop /^aubury$/i short on Air rune (want 240, stock 0)  xp= at=1,1,0 ticks=9 retries=2 died=false';
    expect(logLineCauses('WALK_ROUTE_INFRA {"reason":"timeout","ms":2001}')).toEqual([{ cause: 'route-service timeout', n: 1 }]);
    expect(logLineCauses('ALTAR_PICK_NONE {"tries":[{"altar":"A","status":"timeout","ms":2001},{"altar":"B","status":"timeout"}]}')).toEqual([{ cause: 'route-service timeout', n: 2 }]);
    expect(logLineCauses('QUEST_SWEEP_WALK_FAIL {"reason":"timeout","detail":"route-service timeout (2001 ms)"}')).toEqual([]);
    expect(logLineCauses(`PLAN_ROW_STEP {"result":"${shop}"}`)).toEqual([]);
    expect(logLineCauses(shop).map(c => `${c.cause}:${c.n}`)).toEqual(['shop at stock 0:1', 'quest step retries:2']);
    expect(logLineCauses('RESULT fail Error: runite: depleted after 0t wait_offline=2402 contested').map(c => c.cause)).toEqual(['contested spot']);
    expect(logLineCauses('RESULT ok qp=1 retries=0 died=false')).toEqual([]);

    const text = [
        head('plan-17-mine-zoo-iron', 'IronKilt', '2026-12-16T04:00:00.000Z'), 'WALK_ROUTE_INFRA {"reason":"timeout"}', shop, `error: Error: ${shop.slice(17)}`,
        head('plan-17-mine-zoo-iron', 'HaggisIron', '2026-12-16T05:00:00.000Z'), 'WALK_ROUTE_INFRA {"reason":"timeout"}',
        head('plan-18-fm-30-unlock', 'IronKilt', '2026-12-16T06:00:00.000Z'), 'PLAN_ROW_WAIT_OFFLINE {"ticks":102}', shop,
    ].join('\n');
    const rowOf = (line: string) => { const m = /START (\S+) account=(\S+)/.exec(line); return m ? (m[2] === 'IronKilt' ? m[1]!.replace(/^plan-\d+-/, '') : null) : undefined; };
    const got = logCauses(text, 'live IronKilt', rowOf).map(c => `${c.row} ${c.cause} ${c.count}`).sort();
    expect(got).toEqual([
        'fm-30-unlock quest step retries 2', 'fm-30-unlock shop at stock 0 1', 'fm-30-unlock wait offline (a relog) 1',
        'mine-zoo-iron quest step retries 2', 'mine-zoo-iron route-service timeout 1', 'mine-zoo-iron shop at stock 0 1',
    ]);
});

test('packets of a route-chain segment are cut to the ticks of each row, over its sessions', () => {
    // Segment 01 of route chain 50221659778 in short: 3 rows in 2 sessions, the second row across the wait offline.
    const log = [
        'PLAN_ROW_START {"stage":"plan-02-a","row":"a","steps":1}', 'RESULT ok', 'SESSION_CHECKPOINT {"stage":"plan-02-a","tick":3,"playtime":9}',
        'PLAN_ROW_START {"stage":"plan-03-b","row":"b","steps":1}', 'LEDGER ticks=5 xp=0', 'RESULT ok wait-offline logout',
        'SESSION_CHECKPOINT {"stage":"plan-03-b","tick":2,"playtime":20}',
        'PLAN_ROW_START {"stage":"plan-04-c","row":"c","steps":1}', 'LEDGER ticks=4 xp=0',
    ].join('\n');
    const seg = segmentRowPieces(log);
    expect(seg.sessions).toBe(2);
    expect([...seg.rows]).toEqual([
        ['a', [{ session: 0, from: 0, to: 3 }]],
        ['b', [{ session: 0, from: 3, to: 5 }, { session: 1, from: 0, to: 2 }]],
        ['c', [{ session: 1, from: 2, to: 4 }]],
    ]);

    const root = mkdtempSync(join(tmpdir(), 'segment-packets-'));
    try {
        const dir = join(root, 'seed-7', 'trace', '01-a');
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(root, 'seed-7', '01-a.log'), log);
        // One file a session; each drain sends one packet plus a keepalive (opcode 181) on even ticks.
        const session = (at: number, last: number) => [JSON.stringify({ kind: 'start', actor: 'main', at }),
            ...Array.from({ length: last + 1 }, (_, t) => JSON.stringify({ kind: 'drain', outputTick: t, encoded: t % 2 ? 1 : 2, keepalives: t % 2 ? 0 : 1, opcodes: t % 2 ? [86] : [86, 181] }))].join('\n');
        // The file names sort against the start order: the start time sets the session.
        writeFileSync(join(dir, 'packets-b.jsonl'), session(1000, 5));
        writeFileSync(join(dir, 'packets-a.jsonl'), session(2000, 4));
        expect(packetSum(dir).drains).toBe(11);
        const b = packetSum(dir, 'main', seg.rows.get('b'));
        expect([b.files, b.drains, b.encoded, b.keepalives]).toEqual([2, 4, 6, 2]);
        const lines = packetReport(dir, 'b');
        expect(lines[0]).toContain('rows a, b, c in 2 session(s)');
        expect(lines[2]).toStartWith('PACKETS b (session 1 t3-5, session 2 t0-2): 2 file(s), 4 tick drains, 6 client packets (2 keepalives), 1.50 a tick');
        expect(lines[2]).toContain('IF_BUTTON(86) 4 NO_TIMEOUT(181) 2');
        expect(packetReport(join(root, 'elsewhere'), 'b')[0]).toContain('the whole folder: no segment log, so not cut to b');
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

/** A tick record of `n` ticks: row `big` from the start and row `small` over the last `small` ticks; a walk every 5 ticks. */
function bigRecord(n: number, small: number): string {
    const lines: string[] = [JSON.stringify({ k: 'meta', v: 1, account: 'Mem', startedAt: 1 }), JSON.stringify({ k: 'm', t: 0, row: 'big' })];
    const npcs = Array.from({ length: 12 }, (_, i) => ({ index: i, id: 100 + i, name: 'Guard', x: 3200 + i, z: 3200, distance: i }));
    for (let t = 1; t <= n; t++) {
        if (t === n - small) lines.push(JSON.stringify({ k: 'm', t, row: 'small' }));
        lines.push(JSON.stringify({ k: 's', t, d: {
            player: { worldX: 3200 + (t % 7), worldZ: 3200, level: 0, animId: -1, runEnergy: 100, combat: { inCombat: false } },
            nearbyNpcs: npcs.map(x => ({ ...x, x: x.x + (t % 3) })), skills: [{ name: 'Mining', experience: t }],
        } }));
        if (t % 5 === 0) lines.push(JSON.stringify({ k: 'a', t, i: t, a: { type: 'walkTo', x: 3201, z: 3200 } }), JSON.stringify({ k: 'r', t, i: t, r: { success: true } }));
    }
    lines.push(JSON.stringify({ k: 'end', t: n, reason: 'done', ticks: n }));
    return lines.join('\n') + '\n';
}

describe('streamed record spans', () => {
    test('give the same span as the whole record, also for a record still being written', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'stream-spans-'));
        try {
            const text = bigRecord(400, 60);
            const file = join(dir, 'a.ticks.ndjson.gz');
            writeFileSync(file, gzipSync(text));
            const { lines } = await linesOf(file);
            const info = { source: 'a', account: 'Mem', row: 'small', file, login: false, startedAt: 1, endedAt: 0 };
            const whole = rowSpans(lines).filter(s => s.row === 'small').map(s => measureSpan(lines, s.from, s.to, info));
            const streamed = (await recordRowSpans(file, 'small', 'a', 'Mem', false)).map(s => ({ ...s, endedAt: 0 }));
            const rows = await recordSpansByRow(file, 'a', 'Mem', null);
            expect(rows.get('small')?.map(s => ({ ...s, endedAt: 0 }))).toEqual(streamed);
            expect(streamed.map(s => [s.from, s.to, s.ticks.length, s.commands.length])).toEqual([[340, 400, 60, 12]]);
            expect(streamed.map(s => ({ ticks: s.ticks, commands: s.commands }))).toEqual(whole.map(s => ({ ticks: s.ticks, commands: s.commands })));
            // No gzip end: the whole lines are read.
            const full = gzipSync(text);
            writeFileSync(file, full.subarray(0, full.length - 8));
            expect((await recordRowSpans(file, 'small', 'a', 'Mem', false))[0]?.ticks.length).toBe(60);
            const cut = gzipSync('{"k":"meta","row":"small"}\n{"k":"s","t":1,"d":{}}\n{"k":"cut","t":2}\n{"k":"end","t":400}\n');
            writeFileSync(file, cut);
            expect((await linesOf(file)).complete).toBe(false);
            await expect(recordSpansByRow(file, 'a', 'Mem', null)).rejects.toThrow('cut at tick 2');
            await expect(recordRowSpans(file, 'small', 'a', 'Mem', false)).rejects.toThrow('cut at tick 2');
            expect(await recordRowSpans(file, 'unrelated', 'a', 'Mem', false)).toEqual([]);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('hold a small heap while they read a large record: one state and the wanted span, not its text or lines', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'stream-heap-'));
        try {
            const text = bigRecord(30_000, 200);
            expect(text.length).toBeGreaterThan(25 * 2 ** 20);
            const file = join(dir, 'big.ticks.ndjson.gz');
            writeFileSync(file, gzipSync(text));
            Bun.gc(true);
            const base = process.memoryUsage().heapUsed;
            let peak = base;
            const timer = setInterval(() => { peak = Math.max(peak, process.memoryUsage().heapUsed); }, 1);
            const spans = await recordRowSpans(file, 'small', 'big', 'Mem', false);
            peak = Math.max(peak, process.memoryUsage().heapUsed);
            clearInterval(timer);
            expect(spans[0]?.ticks.length).toBe(200);
            // The whole-file read of this record grows the heap by about 89 MB; the stream by about 1 MB.
            expect((peak - base) / 2 ** 20).toBeLessThan(16);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    }, 20_000);
});

test('a measure refuses to start under 8 GB of free memory', () => {
    expect(measureMemoryRefusal(7.9)).toStartWith('MEASURE refused: 7.9 GB of memory is free');
    expect(measureMemoryRefusal(8.2)).toBeNull();
});
