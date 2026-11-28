// Event-loop stall reporter for loop-watchdog.ts. Runs either as a Worker thread (non-Windows / fallback)
// or as a one-shot `--report <dumpFile>` subprocess invoked only if the native watchdog thread detects a stall.
import { readFileSync, rmSync, writeSync } from 'node:fs';
import { basename } from 'node:path';
import { writeAtomicFile } from './atomic-file';

type Start = { kind: 'start'; beat: Float64Array; phaseLength: Int32Array; phase: Uint8Array; stallMs: number; beatMs: number; exit: boolean; pid: number };
type Files = { kind: 'files'; files: string[] };
declare const self: { onmessage?: ((e: MessageEvent<Start | Files>) => void) | null };

const BREADCRUMB_SEPARATOR = '\x1e';

export function parseStallPhase(rawPhase: string): { phase: string; breadcrumbs: string[] } {
    const sep = rawPhase.indexOf(BREADCRUMB_SEPARATOR);
    if (sep < 0) return { phase: rawPhase.replace(/\s+/g, ' ').trim(), breadcrumbs: [] };
    const phase = rawPhase.slice(0, sep).replace(/\s+/g, ' ').trim();
    let breadcrumbs: string[] = [];
    try {
        const parsed = JSON.parse(rawPhase.slice(sep + 1));
        if (Array.isArray(parsed)) breadcrumbs = parsed.filter((x): x is string => typeof x === 'string' && x.length > 0);
    } catch { /* truncated trailing payload keeps phase intact */ }
    return { phase, breadcrumbs };
}

export function reportStall(pid: number, blockedMs: number, rawPhase: string, files: readonly string[]): void {
    const { phase, breadcrumbs } = parseStallPhase(rawPhase);
    const result = `fail stalled: event loop blocked for ${Math.round(blockedMs / 1000)} s; last log line: ${phase || '-'}`;
    // supervise.ts reads the bare RESULT line; supervise-host.ts reads one `[account] RESULT` line for each hosted
    // account (keptHostLine), named here by the account's status file.
    const hosted = files.map(f => `[${basename(f, '.json')}] RESULT ${result}\n`).join('');
    const payload = {
        pid,
        blockedMs: Math.round(blockedMs),
        phase,
        ...(breadcrumbs.length > 0 ? { breadcrumbs } : {}),
    };
    try { writeSync(1, `LOOP_STALL ${JSON.stringify(payload)}\nRESULT ${result}\n${hosted}`); } catch { /* stdout closed */ }
    for (const file of files) {
        try {
            const doc = JSON.parse(readFileSync(file, 'utf8'));
            doc.result = result.slice(0, 300);
            doc.stalled = {
                at: Date.now(),
                blockedMs: Math.round(blockedMs),
                phase,
                ...(breadcrumbs.length > 0 ? { breadcrumbs } : {}),
            };
            doc.at = Date.now();
            writeAtomicFile(file, JSON.stringify(doc));
        } catch { /* a missing or busy status file must not stop the exit */ }
    }
}

const reportIdx = typeof process !== 'undefined' && Array.isArray(process.argv) ? process.argv.indexOf('--report') : -1;
if (reportIdx >= 0 && process.argv[reportIdx + 1]) {
    const dumpPath = process.argv[reportIdx + 1]!;
    try {
        const raw = readFileSync(dumpPath);
        const firstNl = raw.indexOf(10);
        if (firstNl > 0) {
            const [pidStr, blockedStr, phaseLenStr] = raw.subarray(0, firstNl).toString('utf8').trim().split(' ');
            const pid = Number(pidStr) || process.ppid;
            const blockedMs = Number(blockedStr) || 0;
            const phaseLen = Math.max(0, Math.min(1024, Number(phaseLenStr) || 0));
            const phaseStart = firstNl + 1;
            const phaseEnd = Math.min(raw.length, phaseStart + phaseLen);
            const phase = raw.subarray(phaseStart, phaseEnd).toString('utf8');
            const filesStart = Math.min(raw.length, phaseEnd + 1);
            const filesText = raw.subarray(filesStart).toString('utf8');
            const files = filesText ? filesText.split('\n').map(s => s.trim()).filter(Boolean) : [];
            reportStall(pid, blockedMs, phase, files);
        }
    } finally {
        try { rmSync(dumpPath, { force: true }); } catch { /* ignore */ }
    }
    process.exit(0);
} else if (typeof self !== 'undefined') {
    let files: string[] = [];
    const decoder = new TextDecoder();
    self.onmessage = e => {
        const m = e.data;
        if (m.kind === 'files') { files = m.files; return; }
        let reported = false;
        setInterval(() => {
            const blocked = Date.now() - m.beat[0]!;
            if (reported || blocked < m.stallMs) return;
            reported = true;
            const n = Atomics.load(m.phaseLength, 0);
            const phase = decoder.decode(m.phase.slice(0, n));
            reportStall(m.pid, blocked, phase, files);
            // A blocked main loop cannot run an exit handler: the process is ended from here.
            if (m.exit) process.kill(m.pid, 'SIGKILL');
        }, Math.max(50, Math.min(m.beatMs, 1000)));
    };
}
