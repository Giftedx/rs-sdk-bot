// Writes review-summary.md for one account of the strict Ironman live run from its keyed state, telemetry and stage
// logs.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadKeyedState } from './stage-receipt';
import { formatQuestFinishes, formatStageTable, questFinishes, readStageFiles, stageTable } from './stage-table';
import { listStageLogFiles, stageLogsRoot } from './stage-logs';

// Runtime output of the live run (state, logs, telemetry) stays under the ignored .practice tree.
const LIVE_DIR = resolve(import.meta.dir, '..', '..', '.practice', 'ironman-live-run');
// The account's stage logs (logs/<account>/) and the shared logs of earlier runs (stage-logs.ts).
const LOGS_DIR = stageLogsRoot(LIVE_DIR);
const TELEMETRY_PATH = join(LIVE_DIR, 'telemetry.jsonl');
const DISCREPANCIES_PATH = join(LIVE_DIR, 'discrepancies-live.jsonl');
const SUMMARY_PATH = join(LIVE_DIR, 'review-summary.md');
const argValue = (flag: string): string | undefined => {
    const i = process.argv.indexOf(flag);
    return i >= 0 ? process.argv[i + 1] : undefined;
};
// The state file is keyed by account and partner (stage-receipt.ts stateFileFor).
const ACCOUNT = argValue('--account') ?? 'IrnBru';
const ALT = argValue('--alt') ?? 'Mightyrod';

interface LedgerEntry {
    ticks?: number;
    idle?: number;
    idlePct?: number;
    xpGain?: number;
    standStill?: number;
    standStillPct?: number;
    longestIdle?: string;
    idleBy?: string;
    script?: string;
    bot?: string;
}

interface ResultEntry {
    outcome: 'ok' | 'fail';
    summary?: string;
    ticks?: number;
    hpMin?: number;
    eats?: number;
    walkTicks?: number;
    retries?: number;
    died?: boolean;
    at?: string;
}

interface TelemetryRow {
    stage: string;
    startedAt?: string;
    timestamp?: string;
    status: string;
    exitCode?: number | null;
    wallSec?: number;
    release?: string;
    source: 'telemetry' | 'log';
    telemetry: {
        ledgers: LedgerEntry[];
        results: ResultEntry[];
        warnCount: number;
        warnSample: string[];
        discrepancyCount: number;
    };
}

interface DiscrepancyEntry {
    sweep: number;
    step: string;
    severity: 'bug' | 'detail';
    guideClaim: string;
    observed: string;
    tick: number;
}

function parseKv(rest: string, allow: ReadonlySet<string>): Record<string, string | number | boolean> {
    const out: Record<string, string | number | boolean> = {};
    for (const tok of rest.trim().split(/\s+/)) {
        const eq = tok.indexOf('=');
        if (eq <= 0) continue;
        const k = tok.slice(0, eq);
        if (!allow.has(k)) continue;
        const v = tok.slice(eq + 1);
        if (v === 'true' || v === 'false') out[k] = v === 'true';
        else if (/^-?\d+(\.\d+)?$/.test(v)) out[k] = Number(v);
        else out[k] = v;
    }
    return out;
}

function parseBlockText(text: string): TelemetryRow['telemetry'] {
    const ledgerKeys = new Set(['ticks', 'idle', 'idlePct', 'xpGain', 'standStill', 'standStillPct', 'longestIdle', 'idleBy', 'script', 'bot']);
    const resultKeys = new Set(['ticks', 'hpMin', 'eats', 'walkTicks', 'retries', 'died', 'at']);
    const ledgers: LedgerEntry[] = [];
    const results: ResultEntry[] = [];
    const warnSample: string[] = [];
    let warnCount = 0;
    let discrepancyCount = 0;

    for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();
        if (!line) continue;
        if (line.startsWith('LEDGER ')) {
            ledgers.push(parseKv(line.slice(7), ledgerKeys) as LedgerEntry);
        } else if (/^RESULT\s+(ok|fail)\b/.test(line)) {
            const m = /^RESULT\s+(ok|fail)\s+(.*)$/.exec(line)!;
            const tail = m[2]!;
            const tailIdx = tail.search(/\b(ticks|hpMin|eats|walkTicks|retries|died|at)=/);
            const msgEnd = tail.search(/\s+xp=/);
            const summaryEnd = msgEnd >= 0 ? msgEnd : (tailIdx >= 0 ? tailIdx : tail.length);
            const summary = tail.slice(0, summaryEnd).trim().slice(0, 200);
            const kvPart = tailIdx >= 0 ? tail.slice(tailIdx) : '';
            results.push({ outcome: m[1] as 'ok' | 'fail', summary, ...(parseKv(kvPart, resultKeys) as Omit<ResultEntry, 'outcome'>) });
        } else if (line.startsWith('WARN ')) {
            warnCount++;
            if (warnSample.length < 5) warnSample.push(line.slice(0, 160));
        } else if (line.startsWith('[DISCREPANCY]')) {
            discrepancyCount++;
        }
    }
    return { ledgers, results, warnCount, warnSample, discrepancyCount };
}

function readJsonLines<T>(path: string): T[] {
    if (!existsSync(path)) return [];
    const out: T[] = [];
    for (const raw of readFileSync(path, 'utf8').split(/\r?\n/)) {
        const line = raw.trim();
        if (!line) continue;
        try {
            out.push(JSON.parse(line) as T);
        } catch {
            // Skip partial line if writer is mid-flush
        }
    }
    return out;
}

function scanLogSessions(): TelemetryRow[] {
    const rows: TelemetryRow[] = [];
    const files = listStageLogFiles(LOGS_DIR, { accounts: [ACCOUNT] });
    const headerRe = /^=== \[([^\]]+)\] START (\S+)\s+(.*?)\s*===$/;

    for (const file of files) {
        const lines = readFileSync(file.path, 'utf8').split(/\r?\n/);
        let cur: { startedAt: string; stage: string; release?: string; buf: string[] } | null = null;
        const flush = () => {
            if (!cur) return;
            const telemetry = parseBlockText(cur.buf.join('\n'));
            const lastRes = telemetry.results.at(-1);
            const status = lastRes ? (lastRes.outcome === 'ok' ? 'passed' : 'failed') : 'running';
            rows.push({
                stage: cur.stage,
                startedAt: cur.startedAt,
                status,
                release: cur.release,
                source: 'log',
                telemetry,
            });
        };

        for (const line of lines) {
            const m = headerRe.exec(line.trim());
            if (m) {
                flush();
                // The shared logs of earlier runs hold every account's attempts: keep this account's only.
                const owner = /(?:^|\s)account=(\S+)/.exec(m[3] ?? '')?.[1];
                if (owner && owner !== ACCOUNT) { cur = null; continue; }
                const kv = parseKv(m[3] ?? '', new Set(['release']));
                cur = {
                    startedAt: m[1]!,
                    stage: m[2]!,
                    release: typeof kv.release === 'string' ? kv.release : undefined,
                    buf: [],
                };
            } else if (cur) {
                cur.buf.push(line);
            }
        }
        flush();
    }
    return rows;
}

function buildReport(): string {
    const { state } = loadKeyedState(LIVE_DIR, ACCOUNT, ALT, process.argv.includes('--accept-legacy-state'));
    const stateStages: Record<string, any> = state.stages ?? {};

    const telemetryRows = readJsonLines<any>(TELEMETRY_PATH).map((r): TelemetryRow => ({
        stage: r.stage,
        timestamp: r.timestamp,
        status: r.status,
        exitCode: r.exitCode,
        wallSec: r.wallSec,
        release: r.release,
        source: 'telemetry',
        telemetry: r.telemetry ?? { ledgers: [], results: [], warnCount: 0, warnSample: [], discrepancyCount: 0 },
    }));

    const logRows = scanLogSessions();
    // Match telemetry rows to latest matching log row when log rows cover earlier attempts + in-progress runs.
    const telemetryByStageCount = new Map<string, TelemetryRow[]>();
    for (const r of telemetryRows) {
        const list = telemetryByStageCount.get(r.stage) ?? [];
        list.push(r);
        telemetryByStageCount.set(r.stage, list);
    }

    const logByStage = new Map<string, TelemetryRow[]>();
    for (const r of logRows) {
        const list = logByStage.get(r.stage) ?? [];
        list.push(r);
        logByStage.set(r.stage, list);
    }

    const allSessions: TelemetryRow[] = [];
    const seenStages = new Set([...telemetryByStageCount.keys(), ...logByStage.keys(), ...Object.keys(stateStages)]);
    for (const stage of seenStages) {
        const logs = logByStage.get(stage) ?? [];
        const tels = telemetryByStageCount.get(stage) ?? [];
        if (logs.length >= tels.length && logs.length > 0) {
            // Pair completed telemetry metadata onto trailing completed log attempts when timestamps align closely.
            let ti = tels.length - 1;
            const merged = [...logs];
            for (let li = merged.length - 1; li >= 0 && ti >= 0; li--) {
                if (merged[li]!.status === 'running') continue;
                const tel = tels[ti]!;
                merged[li] = { ...merged[li]!, wallSec: tel.wallSec, exitCode: tel.exitCode, source: 'telemetry' };
                ti--;
            }
            allSessions.push(...merged);
        } else if (tels.length > 0) {
            allSessions.push(...tels);
        } else {
            allSessions.push(...logs);
        }
    }

    // Aggregate per stage
    const stageOrder = Object.keys(stateStages);
    for (const s of allSessions) {
        if (!stageOrder.includes(s.stage)) stageOrder.push(s.stage);
    }

    const idleBuckets = new Map<string, number>();
    const hotspots: Array<{ duration: number; stage: string; tick: number; coord: string }> = [];
    const failures: Array<{ stage: string; startedAt: string; summary: string; ticks: number }> = [];

    const stageRows: string[] = [];
    for (const stage of stageOrder) {
        const sessions = allSessions.filter(r => r.stage === stage);
        const stateInfo = stateStages[stage];
        const status = stateInfo?.status ?? sessions.at(-1)?.status ?? 'unknown';
        let ticks = 0;
        let walkTicks = 0;
        let idle = 0;
        let retries = 0;
        let warns = 0;
        let discs = 0;
        let wallSec = 0;

        for (const sess of sessions) {
            warns += sess.telemetry.warnCount;
            discs += sess.telemetry.discrepancyCount;
            if (typeof sess.wallSec === 'number') wallSec += sess.wallSec;
            else if (stateInfo?.wallSec && sess === sessions.at(-1)) wallSec += stateInfo.wallSec;

            for (const l of sess.telemetry.ledgers) {
                ticks += Number(l.ticks ?? 0);
                idle += Number(l.idle ?? 0);
                if (typeof l.idleBy === 'string') {
                    for (const part of l.idleBy.split(',')) {
                        const idx = part.lastIndexOf(':');
                        if (idx <= 0) continue;
                        const k = part.slice(0, idx);
                        const v = Number(part.slice(idx + 1));
                        if (Number.isFinite(v)) idleBuckets.set(k, (idleBuckets.get(k) ?? 0) + v);
                    }
                }
                if (typeof l.longestIdle === 'string') {
                    for (const m of l.longestIdle.matchAll(/(\d+)@t(\d+)\(([^)]+)\)/g)) {
                        hotspots.push({
                            duration: Number(m[1]),
                            stage,
                            tick: Number(m[2]),
                            coord: `(${m[3]})`,
                        });
                    }
                }
            }
            for (const res of sess.telemetry.results) {
                walkTicks += Number(res.walkTicks ?? 0);
                retries += Number(res.retries ?? 0);
                if (res.outcome === 'fail') {
                    failures.push({
                        stage,
                        startedAt: sess.startedAt ?? sess.timestamp ?? '',
                        summary: res.summary ?? 'failed',
                        ticks: Number(res.ticks ?? 0),
                    });
                }
            }
        }
        const idlePct = ticks > 0 ? ((idle * 100) / ticks).toFixed(1) : '0.0';
        stageRows.push(
            `| ${stage} | ${status} | ${sessions.length} | ${ticks} | ${walkTicks} | ${idle} | ${idlePct}% | ${retries} | ${warns} | ${discs} | ${wallSec > 0 ? wallSec.toFixed(1) : '-'} |`,
        );
    }

    const sortedBuckets = [...idleBuckets.entries()].sort((a, b) => b[1] - a[1]);
    const sortedHotspots = hotspots.sort((a, b) => b.duration - a.duration).slice(0, 15);

    const discrepancies = readJsonLines<DiscrepancyEntry>(DISCREPANCIES_PATH);
    const dedupBugs = new Map<string, DiscrepancyEntry>();
    const dedupDetails = new Map<string, DiscrepancyEntry>();
    for (const d of discrepancies) {
        const key = `${d.sweep}|${d.step}`;
        if (d.severity === 'bug') dedupBugs.set(key, d);
        else dedupDetails.set(key, d);
    }

    const out: string[] = [];
    out.push(`# Live Run Telemetry & Optimization Report (${state.account ?? 'IrnBru'})`);
    out.push(`Updated: ${new Date().toISOString()} | Alt: ${state.alt ?? 'Mightyrod'}`);
    out.push('');
    out.push('## 1. Stage Summary');
    out.push('| stage | status | attempts | ticks | walkTicks | idle | idlePct | retries | warns | discrepancies | wallSec |');
    out.push('|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
    out.push(...stageRows);
    out.push('');
    out.push('## 2. Top Idle Buckets (`idleBy`)');
    if (sortedBuckets.length === 0) {
        out.push('- None recorded yet.');
    } else {
        for (const [bucket, val] of sortedBuckets.slice(0, 15)) {
            out.push(`- \`${bucket}\`: ${val} ticks`);
        }
    }
    out.push('');
    out.push('## 3. Top 15 Stall Hotspots (`longestIdle`)');
    if (sortedHotspots.length === 0) {
        out.push('- None recorded yet.');
    } else {
        for (const h of sortedHotspots) {
            out.push(`- **${h.duration}t** in \`${h.stage}\` @ t=${h.tick} ${h.coord}`);
        }
    }
    out.push('');
    out.push('## 4. Failed Stage Attempts');
    if (failures.length === 0) {
        out.push('- None.');
    } else {
        for (const f of failures) {
            out.push(`- \`${f.stage}\` (${f.startedAt || 'unknown'}, t=${f.ticks}): ${f.summary}`);
        }
    }
    out.push('');
    out.push(`## 5. Guide Discrepancies (${dedupBugs.size} bugs, ${dedupDetails.size} details)`);
    for (const d of dedupBugs.values()) {
        out.push(`- **[S${d.sweep} bug]** \`${d.step}\`: ${d.observed}`);
    }
    for (const d of dedupDetails.values()) {
        out.push(`- **[S${d.sweep} detail]** \`${d.step}\`: ${d.observed}`);
    }
    out.push('');
    // Section 1 reads the runner's stage logs only; this table also reads the manual and resume outputs (*.out).
    out.push('## 6. Ticks, XP and Board-Ticks per Stage (stage logs and manual or resume outputs)');
    const logs = readStageFiles(LOGS_DIR, [state.account ?? ACCOUNT]);
    out.push(formatStageTable(stageTable(logs, { account: state.account ?? ACCOUNT })), '', formatQuestFinishes(questFinishes(logs, state.account ?? ACCOUNT)));

    return out.join('\n') + '\n';
}

const report = buildReport();
process.stdout.write(report);
if (process.argv.includes('--write')) {
    writeFileSync(SUMMARY_PATH, report);
    console.log(`\nWrote ${SUMMARY_PATH}`);
}
