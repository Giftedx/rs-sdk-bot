// Silences of the live game line, from the tick records (packages/core/src/tick-record.ts). Read-only.
//   bun tools/measure/tick-gaps.ts [record root, default the main checkout's .practice/ticks]
// Late: the line was quiet, then the ticks came at once. The client publishes them in one pass, so all but the first
// hold only the counters. A run of n such ticks is a silence of about n ticks. Three in a row also occur in quiet play.
// Lost: the session lasted longer than its ticks. The file name holds the start and the file time the end.
import { createReadStream, readdirSync, statSync } from 'node:fs';
import { constants, setPriority } from 'node:os';
import { join } from 'node:path';
import { createGunzip } from 'node:zlib';
import { LIVE_TICK_MS } from '../../packages/core/src/websocket-proxy';
import { recordRoot } from '../../packages/core/src/tick-record';

export const LATE_RUN_MIN = 4;
const LOST_MIN_MS = 2_000;
const COUNTERS_ONLY = /^\{"k":"s","t":\d+,"d":\{"tick":\d+,"revision":\d+\}\}$/;

/** Counts one record's lines: the published ticks and the runs of ticks that hold only the counters. */
export function lateRuns() {
    let ticks = 0, run = 0;
    const runs: number[] = [];
    const flush = () => { if (run >= LATE_RUN_MIN) runs.push(run); run = 0; };
    return {
        line(l: string) {
            if (l.startsWith('{"k":"s"')) { ticks++; if (l.length < 110 && COUNTERS_ONLY.test(l)) run++; else flush(); }
            else if (l.startsWith('{"k":"a"') || l.startsWith('{"k":"n"')) flush();
        },
        done() { flush(); return { ticks, runs }; },
    };
}

if (import.meta.main) {
    setPriority(0, constants.priority.PRIORITY_LOW);
    const root = process.argv[2] ?? recordRoot(), late: number[] = [], lost: string[] = [];
    let ticks = 0, sessions = 0;
    for (const dir of readdirSync(root)) for (const name of readdirSync(join(root, dir))) {
        const startedAt = Number(/-(\d+)\.ticks\.ndjson\.gz$/.exec(name)?.[1]);
        if (!startedAt) continue;
        const file = join(root, dir, name), count = lateRuns();
        let rest = '', live = false, end: { reason?: string; ticks: number } | undefined;
        try {
            for await (const chunk of createReadStream(file).pipe(createGunzip()).setEncoding('latin1')) {
                const lines = (rest + chunk).split('\n');
                rest = lines.pop()!;
                for (const l of lines) {
                    if (l.startsWith('{"k":"meta"')) live = /"server":"rs-sdk\./.test(l);
                    else if (l.startsWith('{"k":"end"')) end = JSON.parse(l);
                    count.line(l);
                }
                if (!live) break;
            }
        } catch { /* an open record has no end */ }
        if (!live) continue;
        // A record cut at its size limit holds fewer tick lines than the session had: its end line has the full count.
        const r = count.done(), over = end ? statSync(file).mtimeMs - startedAt - end.ticks * LIVE_TICK_MS : 0;
        sessions++; ticks += r.ticks; late.push(...r.runs);
        if (over > LOST_MIN_MS) lost.push(`${dir}/${name}: ${(over / 1000).toFixed(1)} s lost in ${end!.ticks} ticks (${end!.reason})`);
    }
    console.log(`${ticks} ticks in ${sessions} live sessions`);
    console.log(`late, in seconds: ${late.sort((a, b) => b - a).map(n => (n * LIVE_TICK_MS / 1000).toFixed(1)).join(' ') || 'none'}`);
    console.log(`lost: ${lost.length}\n${lost.join('\n')}`);
}
