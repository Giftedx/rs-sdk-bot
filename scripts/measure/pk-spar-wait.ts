// The spar tools take only the memory that the live fleet does not need. One run holds about 1.7 GB for a minute.
// Uses packages/core/src/heavy-admission.ts + scripts/measure/bench-start-check.ts for floor/fleet accounting
// and respects .practice/pk-climb-pause in the main checkout.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fleet, floorGB, freeGB as readFreeGB } from '../../packages/core/src/heavy-admission';
import { WAIT_STEP_MS } from './bench-start-check';

export const RUN_GB = 1.7;
// May a run start now? `queued` is the number of live jobs that wait for memory, or null when the dashboard gives none.
// `runs` is the number of runs that start at the same time (the cases of a matrix in parallel).
export function mayRun(freeGB: number, queued: number | null, paused: boolean, runs = 1, floor = 4.5, reserveGB = 0): boolean {
    if (paused) return false;
    return freeGB >= Math.max(9, floor + reserveGB) + RUN_GB * (runs - 1)
        || (freeGB - RUN_GB * runs >= floor + reserveGB && (queued ?? 0) === 0);
}
export async function waitForMemory(root: string, log: (line: string) => void = l => console.log(l), runs = 1): Promise<void> {
    // The main checkout holds the pause file: a worktree under .claude/worktrees is three levels down.
    const main = /[\\/]\.claude[\\/]worktrees[\\/]/.test(root) ? resolve(root, '..', '..', '..') : root;
    for (;;) {
        let queued: number | null = null;
        try { queued = (await (await fetch('http://127.0.0.1:3100/api/state', { signal: AbortSignal.timeout(4000) })).json() as { capacity?: { queued?: number } }).capacity?.queued ?? null; } catch { /* no dashboard */ }
        const live = fleet(main);
        const floor = Math.max(4.5, floorGB(main));
        const reserveGB = live?.reserveGB ?? 0;
        const free = readFreeGB(), paused = existsSync(resolve(main, '.practice/pk-climb-pause'));
        if (mayRun(free, queued, paused, runs, floor, reserveGB)) return;
        log(`SPAR_WAIT free ${free.toFixed(1)} GB, need >= ${(floor + reserveGB + RUN_GB * runs).toFixed(1)} GB, live jobs waiting ${queued ?? 'unknown'}${paused ? ', pause file' : ''}`);
        await Bun.sleep(WAIT_STEP_MS);
    }
}
