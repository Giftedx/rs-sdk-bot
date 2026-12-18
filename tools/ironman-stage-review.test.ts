import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import {
    hostedPracticeRows, ledgerView, localBenchRows, logAttempts, packetCommand, packetSum, readRecordLines, recordsIn, recordView,
} from './ironman-stage-review';

const head = (stage: string, account: string, at: string) => `=== [${at}] START ${stage} account=${account} release=aaaaaaaaaaaa freeGB=9 ===`;
const ledger = (ticks: number, idle: number, bot: string, longest: string) =>
    `LEDGER ticks=${ticks} xp=0 inventory=0 move=${ticks - idle} anim=0 dialog=0 stun=0 idle=${idle} idlePct=0 xpGain=0 longestIdle=${longest} idleBy=walkTo:${idle} standStill=${idle} bot=${bot}`;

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

    test('the ledger of an attempt counts only sessions that logged in there, and reads tiles in longestIdle', () => {
        const text = [
            ledger(1805, 226, 'HaggisIron', '12@t549(3248,3193)'),
            'START 3195 3515 0',
            ledger(100, 20, 'HaggisIron', '16@t2(3222,3222),1@t1(3094,3106)'),
            'START 3195 3515 0',
            ledger(50, 5, 'IronKilt', '40@t9(1,1)'),
        ].join('\n');
        const v = ledgerView(text, 'HaggisIron')!;
        expect(v).toMatchObject({ ticks: 100, idle: 20, carriedTicks: 1805 });
        expect(v.longestIdles).toEqual([{ ticks: 16, at: 't2(3222,3222)' }, { ticks: 1, at: 't1(3094,3106)' }]);
        expect(ledgerView('no ledger', 'HaggisIron')).toBeNull();
    });

    test('a tick record gives commands per tick, refusals, repeats and the longest waits; an open record reads its whole lines', () => {
        const lines = [
            { k: 'meta', v: 1, account: 'HaggisIron', server: 's', script: 'scripts/route/x.ts', argv: [], startedAt: 1 },
            { k: 'a', t: 1, i: 0, a: { type: 'walkTo', x: 1, z: 1, reason: 'SDK' } }, { k: 'r', t: 1, i: 0, r: { success: true } },
            { k: 'a', t: 2, i: 1, a: { type: 'walkTo', x: 1, z: 1, reason: 'again' } }, { k: 'r', t: 2, i: 1, r: { success: false, message: 'Failed to walk', phase: 'validation' } },
            { k: 's', t: 20, d: {} },
            { k: 'a', t: 30, i: 2, a: { type: 'interactLoc', id: 5 } },
            { k: 'end', t: 40, reason: 'logout', ticks: 40, rawBytes: 1, cpuMs: 1 },
        ];
        const text = lines.map(l => JSON.stringify(l)).join('\n') + '\n';
        const whole = readRecordLines(gzipSync(text));
        expect(whole.complete).toBe(true);
        const v = recordView('r.gz', whole.lines, whole.complete);
        expect(v).toMatchObject({ script: 'scripts/route/x.ts', ticks: 40, commands: 3, perTick: 3 / 40, noResult: 1, cut: false });
        expect(v.refused).toEqual({ count: 1, top: [['walkTo: Failed to walk [validation]', 1]] });
        expect(v.repeats).toEqual({ count: 1, top: [['walkTo', 1]] });
        expect(v.waits).toEqual([{ ticks: 28, from: 2, to: 30, next: 'interactLoc' }, { ticks: 10, from: 30, to: 40, next: 'end (logout)' }]);
        // A record still being written: the gzip stream has no end and the last line may be cut.
        const full = gzipSync(text.slice(0, text.indexOf('"k":"end"') + 4));
        const open = readRecordLines(full.subarray(0, full.length - 8));
        expect(open.complete).toBe(false);
        expect(open.lines.length).toBeGreaterThan(3);
    });

    test('records are found by account and start time in any script folder', () => {
        const dir = mkdtempSync(join(tmpdir(), 'stage-review-ticks-'));
        try {
            mkdirSync(join(dir, 'aio-skiller'));
            mkdirSync(join(dir, 'lundail-laws'));
            for (const f of ['aio-skiller/ironkilt-1000.ticks.ndjson.gz', 'lundail-laws/ironkilt-2000.ticks.ndjson.gz', 'lundail-laws/haggisiron-1500.ticks.ndjson.gz', 'aio-skiller/ironkilt-9000.ticks.ndjson.gz']) writeFileSync(join(dir, f), '');
            expect(recordsIn(dir, 'IronKilt', 1000, 5000).map(f => f.replace(dir, '').replace(/\\/g, '/'))).toEqual(['/aio-skiller/ironkilt-1000.ticks.ndjson.gz', '/lundail-laws/ironkilt-2000.ticks.ndjson.gz']);
            expect(recordsIn(join(dir, 'none'), 'IronKilt', 0, 1)).toEqual([]);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('practice rows come from hosted route reports, newest run first, and from the local bench file', () => {
        const dir = mkdtempSync(join(tmpdir(), 'stage-review-runs-'));
        try {
            const sha = 'a'.repeat(40);
            for (const run of ['100', '200']) {
                const seed = join(dir, run, `route-chain-ironman-plan-stages-s7-${sha}`, 'seed-7');
                mkdirSync(seed, { recursive: true });
                writeFileSync(join(seed, 'report.json'), JSON.stringify({ rows: [
                    { id: 'start', ok: true, ticks: 20 },
                    { id: 'waterfall', ok: run === '200', ticks: Number(run), ledger: { ticks: 99, idle: 9 }, cached: run === '100' },
                ] }));
            }
            expect(hostedPracticeRows(dir, 'waterfall')).toEqual([
                { source: 'hosted run 200 seed-7 aaaaaaaaaa', ok: true, ticks: 200, idle: 9, ledgerTicks: 99 },
                { source: 'hosted run 100 seed-7 aaaaaaaaaa', ok: false, ticks: 100, idle: 9, ledgerTicks: 99, cached: true },
            ]);
            const last = join(dir, 'last.json');
            writeFileSync(last, JSON.stringify({ rows: [
                { case: 'extra:route:ironman-plan-stages:04-waterfall', ok: true, savedTicks: 2063, ledgerTicks: [2000, 62] },
                { case: 'extra:route:ironman-plan-stages:05-fight-arena', ok: false, savedTicks: 35, ledgerTicks: [35] },
                { ok: true },
            ] }));
            expect(localBenchRows(last, 'waterfall')).toMatchObject([{ ok: true, ticks: 2063, ledgerTicks: 2062 }]);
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
