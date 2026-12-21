// The `ironman-boards` lines of tools/now.ts: the Iron Man hiscore ranks of each live Ironman account and the boards
// where an account that is not ours is projected to finish first. It reads only the snapshot that the swarm hiscore
// refresh writes (packages/planner/src/scout-cli.ts --ironman-out) and the planner's board finishes; it makes no request.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { liveRoot } from '../packages/core/src/practice-paths';
import { boardIdOf, LIVE_MAX_QP, OVERALL_CATEGORY, QP_CATEGORY, ironmanAccounts, ironmanBoardLines, ironmanBoards, IRONMAN_HISCORES_FILE, type IronSnapshot } from '../packages/planner/src/ironman-hiscores';
import { accountPlanSchedule } from '../scripts/ironman-live-run/plan-stages';
import { MAX_QP } from '../packages/planner/src/haggis/model';

export { ironmanAccounts, RUNNER_SCRIPT } from '../packages/planner/src/ironman-hiscores';

/** The planner's finish (logged-in ticks) of each hiscore category; null for a board the plan does not finish. */
export function plannedFinishes(boards: readonly { id: string; finish: number | null }[], questPoints = MAX_QP): Map<number, number | null> {
    const finishes = new Map(ironmanBoards().map(b => [b.category, boards.find(p => p.id === boardIdOf(b.category))?.finish ?? null] as const));
    // A schedule for an earlier pack can still give individual skill times.
    const skills = [...finishes].filter(([id]) => id !== OVERALL_CATEGORY && id !== QP_CATEGORY);
    if (skills.some(([, time]) => time === null)) finishes.set(OVERALL_CATEGORY, null);
    if (questPoints < LIVE_MAX_QP) finishes.set(QP_CATEGORY, null);
    return finishes;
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
        return ironmanBoardLines(snapshot, accounts, account => {
            const schedule = accountPlanSchedule(account);
            return plannedFinishes(schedule.boards, schedule.qp);
        }, Number.isFinite(at) ? now - at : null);
    } catch {
        return null;
    }
}
