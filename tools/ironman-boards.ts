// The `ironman-boards` lines of tools/now.ts: the Iron Man hiscore ranks of each live Ironman account and the boards
// where an account that is not ours is projected to finish first. It reads only the snapshot that the swarm hiscore
// refresh writes (packages/planner/src/scout-cli.ts --ironman-out) and the planner's board finishes; it makes no request.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { liveRoot } from '../packages/core/src/practice-paths';
import { boardIdOf, ironmanBoardLines, ironmanBoards, IRONMAN_HISCORES_FILE, type IronSnapshot } from '../packages/planner/src/ironman-hiscores';
import { planSchedule } from '../scripts/ironman-live-run/plan-stages';

export const RUNNER_SCRIPT = 'scripts/ironman-live-run/live-runner.ts';

/** The accounts of the enabled swarm.json jobs that run the Ironman live runner, in job order. */
export function ironmanAccounts(swarm: unknown): string[] {
    const jobs = (swarm as { jobs?: unknown })?.jobs;
    if (!Array.isArray(jobs)) return [];
    const out: string[] = [];
    for (const j of jobs as { account?: unknown; script?: unknown; enabled?: unknown; args?: unknown }[]) {
        if (j?.script !== RUNNER_SCRIPT || j.enabled !== true) continue;
        const args = Array.isArray(j.args) ? j.args.map(String) : [];
        const at = args.indexOf('--account');
        const account = at >= 0 && args[at + 1] && !args[at + 1]!.startsWith('--') ? args[at + 1]! : typeof j.account === 'string' ? j.account : null;
        if (account && !out.includes(account)) out.push(account);
    }
    return out;
}

/** The planner's finish (logged-in ticks) of each hiscore category; null for a board the plan does not finish. */
export function plannedFinishes(boards: readonly { id: string; finish: number | null }[]): Map<number, number | null> {
    return new Map(ironmanBoards().map(b => [b.category, boards.find(p => p.id === boardIdOf(b.category))?.finish ?? null]));
}

export function ironmanHiscoresPath(main: string): string {
    return join(liveRoot(main), 'specialist-launch', IRONMAN_HISCORES_FILE);
}

/** The lines and alerts from the main checkout `main`; null when its swarm.json or the snapshot cannot be read. */
export function readIronmanBoards(main: string, now: number): { lines: string[]; alerts: string[] } | null {
    try {
        const accounts = ironmanAccounts(JSON.parse(readFileSync(join(main, 'swarm.json'), 'utf8')));
        if (!accounts.length) return { lines: [], alerts: [] };
        const file = ironmanHiscoresPath(main);
        const snapshot = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as IronSnapshot : null;
        const at = snapshot ? Date.parse(snapshot.takenAt) : NaN;
        return ironmanBoardLines(snapshot, accounts, plannedFinishes(planSchedule().boards), Number.isFinite(at) ? now - at : null);
    } catch {
        return null;
    }
}
