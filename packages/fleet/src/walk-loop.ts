// Walk-loop detector: a live run that keeps walking back to places it already went, with no XP and no pack change.
// RearEntry walked Catherby -> Ardougne North -> Seers -> Ardougne North -> Seers in one bank-all run: every walk
// "succeeded" or timed out, so no error text named the loop. A job that walks bank <-> resource also returns to its
// places, but it gains XP or items, so progress separates the two.
// scripts/fleet-health.ts reads walkLoopsFromRoot and pauses a looping run (pause_looping).
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { atomicJson } from '../../core/src/plan-lock';

export type Place = { x: number; z: number; level: number };
export type WalkLoop = { returns: number; places: number; sequence: string; detail: string };
export type RunProgress = { started: number; xp: number; pack: string; at: number };

// Within this many tiles two walk destinations are the same place.
export const PLACE_RADIUS = 20;
// Returns to an earlier place before a run with no progress counts as looping.
export const LOOP_RETURNS = 3;
// A status row older than this is not a live run.
export const LIVE_ROW_MS = 5 * 60_000;

const TILE = String.raw`(\d+),(\d+),(\d+)`;
const START = new RegExp(`^WALK_START from=\\S+ to=${TILE}`);
const JSON_LINE = /^(WALK_PLAN_SLOW|WALK_NO_ROUTE|WALK_FALLBACK|WALK_ROUTE_INFRA|BANK_ALL_LEG) (\{.*\})\s*$/;

// The destinations a run walked to, in log order.
export function walkTargets(lines: readonly string[]): Place[] {
    const out: Place[] = [];
    for (const line of lines) {
        const s = START.exec(line);
        if (s) { out.push({ x: Number(s[1]), z: Number(s[2]), level: Number(s[3]) }); continue; }
        const j = JSON_LINE.exec(line);
        if (!j) continue;
        let o: any;
        try { o = JSON.parse(j[2]!); } catch { continue; }
        const t = j[1] === 'BANK_ALL_LEG' ? o?.hub : o?.to;
        if (t && Number.isFinite(t.x) && Number.isFinite(t.z)) out.push({ x: t.x, z: t.z, level: Number.isFinite(t.level) ? t.level : 0 });
    }
    return out;
}

// Groups destinations into places and counts the returns: a visit to a place the run already left once.
export function placeSequence(targets: readonly Place[], radius = PLACE_RADIUS): { seq: number[]; places: Place[]; returns: number } {
    const places: Place[] = [], seq: number[] = [];
    for (const t of targets) {
        let i = places.findIndex(p => p.level === t.level && Math.max(Math.abs(p.x - t.x), Math.abs(p.z - t.z)) <= radius);
        if (i < 0) { places.push(t); i = places.length - 1; }
        if (seq.at(-1) !== i) seq.push(i);
    }
    let returns = 0;
    const seen = new Set<number>();
    for (const i of seq) { if (seen.has(i)) returns++; seen.add(i); }
    return { seq, places, returns };
}

// A loop: LOOP_RETURNS or more returns between at least two places, and no XP and no pack change since the run
// began. Without a known start (first sight of the run) there is no progress evidence, so nothing is flagged.
export function detectWalkLoop(lines: readonly string[], progress: { xpStart?: number; xpNow: number; packStart?: string; packNow: string }): WalkLoop | null {
    if (progress.xpStart === undefined || progress.packStart === undefined) return null;
    if (progress.xpNow !== progress.xpStart || progress.packNow !== progress.packStart) return null;
    const { seq, places, returns } = placeSequence(walkTargets(lines));
    if (places.length < 2 || returns < LOOP_RETURNS) return null;
    const name = (i: number) => `${places[i]!.x},${places[i]!.z}`;
    const sequence = seq.slice(-8).map(name).join('>');
    return { returns, places: places.length, sequence, detail: `walk loop: ${returns} returns over ${places.length} places with no XP or item change (${sequence})` };
}

// The lines of the run a log is on now: everything after its last RELEASE line (one per worker start).
export function currentRunLines(text: string): string[] {
    const lines = text.split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i--) if (lines[i]!.startsWith('RELEASE ')) return lines.slice(i + 1);
    return lines;
}

export const xpTotal = (row: any) => Array.isArray(row?.skills) ? row.skills.reduce((s: number, k: any) => s + (Number(k?.xp ?? k?.experience) || 0), 0) : 0;
export const packKey = (row: any) => JSON.stringify((Array.isArray(row?.inventory) ? row.inventory : []).map((i: any) => [i.id, i.count]).sort());

// The log of an account's live run, written since `started`: its swarm log, else its hosted output. A swarm host job
// writes one log under its first account with "[name] " prefixes; each hosted bot writes its own unprefixed
// .practice/logs/host-<name>.log (packages/core/src/host.ts).
export function liveRunLogs(root: string): (name: string, started: number) => string | null {
    const logs = join(root, '.practice', 'swarm-logs');
    const files = new Map<string, string>();
    if (existsSync(logs)) for (const f of readdirSync(logs)) if (f.endsWith('.log')) files.set(f.slice(0, -4).toLowerCase(), join(logs, f));
    return (name, started) => {
        for (const file of [files.get(name.toLowerCase()), join(root, '.practice', 'logs', `host-${name}.log`)]) {
            try { if (file && statSync(file).mtimeMs >= started) return file; } catch { /* no such log */ }
        }
        return null;
    };
}

// Walk loops of the live runs. `state` keeps each run's XP and pack at first sight across passes (watchdog cadence).
export function walkLoopsFromRoot(root: string, rows: readonly any[], now = Date.now(), stateFile = join(root, '.practice', 'fleet', 'walk-loop-state.json')): Map<string, WalkLoop> {
    let state: Record<string, RunProgress> = {};
    try { state = JSON.parse(readFileSync(stateFile, 'utf8')); } catch { /* first pass */ }
    const logFor = liveRunLogs(root);
    const out = new Map<string, WalkLoop>(), next: Record<string, RunProgress> = {};
    for (const row of rows) {
        if (typeof row?.name !== 'string' || row.result || !Number.isFinite(row.at) || now - row.at > LIVE_ROW_MS) continue;
        const key = row.name.toLowerCase(), started = Number(row.started) || 0;
        const prev = state[key]?.started === started ? state[key] : undefined;
        const xpNow = xpTotal(row), packNow = packKey(row);
        next[key] = prev ?? { started, xp: xpNow, pack: packNow, at: now };
        const file = logFor(row.name, started);
        if (!file) continue;
        const loop = detectWalkLoop(currentRunLines(readFileSync(file, 'utf8').slice(-400_000)), { xpStart: prev?.xp, xpNow, packStart: prev?.pack, packNow });
        if (loop) out.set(key, loop);
    }
    try { atomicJson(stateFile, next); } catch { /* the next pass starts over */ }
    return out;
}
