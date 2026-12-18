// The `ironman-boards` lines of tools/now.ts: the Iron Man hiscore ranks of each live Ironman account and the boards
// where an account that is not ours is projected to finish first. It reads only the snapshot that the swarm hiscore
// refresh writes (packages/planner/src/scout-cli.ts --ironman-out) and the planner's board finishes; it makes no request.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { liveRoot } from '../packages/core/src/practice-paths';
import { boardIdOf, ironmanAccounts, ironmanBoardLines, ironmanBoards, IRONMAN_HISCORES_FILE, type IronSnapshot } from '../packages/planner/src/ironman-hiscores';
import { accountPlanSchedule } from '../scripts/ironman-live-run/plan-stages';

export { ironmanAccounts, RUNNER_SCRIPT } from '../packages/planner/src/ironman-hiscores';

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
        // Each account against its own order (ironman-seeds.json accounts), the plan its live run plays.
        return ironmanBoardLines(snapshot, accounts, account => plannedFinishes(accountPlanSchedule(account).boards), Number.isFinite(at) ? now - at : null);
    } catch {
        return null;
    }
}
