// The `ironman-boards` lines of tools/now.ts: the Iron Man hiscore ranks of each Ironman account in play and the boards
// where an account that is not ours is projected to finish first. It reads only the snapshot that the swarm hiscore
// refresh writes (packages/planner/src/scout-cli.ts --ironman-out) and the race (tools/race-read.ts); it makes no request.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { liveRoot } from '../packages/core/src/practice-paths';
import { boardIdOf, ironmanAccounts, ironmanBoardLines, ironmanBoards, IRONMAN_HISCORES_FILE, type IronSnapshot } from '../packages/planner/src/ironman-hiscores';
import { finishedAccounts, type Race } from '../packages/planner/src/race-splits';
import { readRace } from './race-read';

export { ironmanAccounts, RUNNER_SCRIPT } from '../packages/planner/src/ironman-hiscores';

export function ironmanHiscoresPath(main: string): string {
    return join(liveRoot(main), 'specialist-launch', IRONMAN_HISCORES_FILE);
}

/**
 * The lines and alerts from the main checkout `main`; null when its swarm.json or the snapshot cannot be read. The
 * finishes are the splits of the race, so a line here never has another Overall than tools/race.ts. A finished run has no
 * line: nothing on its boards can change.
 */
export function readIronmanBoards(main: string, now: number, race: Race = readRace(main, now)): { lines: string[]; alerts: string[] } | null {
    try {
        const accounts = ironmanAccounts(JSON.parse(readFileSync(join(main, 'swarm.json'), 'utf8')));
        if (!accounts.length) return { lines: [], alerts: [] };
        const file = ironmanHiscoresPath(main);
        const snapshot = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as IronSnapshot : null;
        const at = snapshot ? Date.parse(snapshot.takenAt) : NaN;
        // All accounts go in, because none of them is a rival of another.
        const { lines, alerts } = ironmanBoardLines(snapshot, accounts, account => {
            const splits = race.runs.find(r => r.account === account)?.splits;
            return new Map(ironmanBoards().map(b => [b.category, splits?.find(s => s.id === boardIdOf(b.category))?.ticks ?? null]));
        }, Number.isFinite(at) ? now - at : null);
        const over = [...finishedAccounts(race)];
        return { lines: lines.filter(l => !over.some(a => l.startsWith(`ironman-boards ${a} `))), alerts: alerts.filter(l => !over.some(a => l.includes(`(${a}: `))) };
    } catch {
        return null;
    }
}
