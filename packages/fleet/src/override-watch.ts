// Override watch: a live run doing other work than the operator override names for its account.
// Pocketpython, overridden to logistics:bank-all for the Varrock West muster, was fishing; nothing reported it.
// scripts/fleet-health.ts reads overrideMismatchesFromRoot and pauses such a run (pause_looping): the account then
// waits for its override (brain-runtime applyActivityOverridesToPlan holds it idle while the override is blocked).
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { LIVE_ROW_MS } from './walk-loop';

export type OverrideMismatch = { activityId: string; running: string; detail: string };
type OverrideRow = { activityId?: string | null; expiresAt?: number };

// Runs that may interrupt an override: a fleet trade ends in its order window, a session recovery logs out.
const ALLOWED = /^(?:logistics:fleet-trade|session-recovery)\b/;

// The worker of a run from its RELEASE line ("RELEASE <hash> script=aio-skiller:fishing/catherby"), as an activity id.
export function releaseActivity(lines: readonly string[]): string | null {
    for (let i = lines.length - 1; i >= 0; i--) {
        const m = /^RELEASE \S+ script=(\S+)/.exec(lines[i]!);
        if (m) return m[1]!.replace(/^aio-/, '').replaceAll('/', ':');
    }
    return null;
}

// True when the running worker is the override's work: one id is the other or a prefix of it at a ':' boundary.
export function sameWork(activityId: string, running: string): boolean {
    const a = activityId.toLowerCase(), r = running.toLowerCase();
    return a === r || a.startsWith(`${r}:`) || r.startsWith(`${a}:`);
}

export function detectOverrideMismatch(activityId: string | null | undefined, lines: readonly string[]): OverrideMismatch | null {
    if (!activityId) return null;
    const running = releaseActivity(lines);
    if (!running || ALLOWED.test(running) || sameWork(activityId, running)) return null;
    return { activityId, running, detail: `override ignored: the override is ${activityId} but the run is ${running}` };
}

export function overrideMismatchesFromRoot(root: string, rows: readonly any[], now = Date.now()): Map<string, OverrideMismatch> {
    const out = new Map<string, OverrideMismatch>();
    let overrides: Record<string, OverrideRow> = {};
    try { overrides = JSON.parse(readFileSync(join(root, '.practice', 'live', 'account-overrides.json'), 'utf8')); } catch { return out; }
    const logs = join(root, '.practice', 'swarm-logs');
    const files = new Map<string, string>();
    if (existsSync(logs)) for (const f of readdirSync(logs)) if (f.endsWith('.log')) files.set(f.slice(0, -4).toLowerCase(), join(logs, f));
    for (const row of rows) {
        if (typeof row?.name !== 'string' || row.result || !Number.isFinite(row.at) || now - row.at > LIVE_ROW_MS) continue;
        const key = row.name.toLowerCase(), ov = overrides[key];
        if (!ov?.activityId || !(Number(ov.expiresAt) > now)) continue;
        const file = files.get(key);
        if (!file || statSync(file).mtimeMs < (Number(row.started) || 0)) continue;
        // The newest RELEASE line names the run on now (currentRunLines would cut it off).
        const m = detectOverrideMismatch(ov.activityId, readFileSync(file, 'utf8').slice(-400_000).split(/\r?\n/));
        if (m) out.set(key, m);
    }
    return out;
}
