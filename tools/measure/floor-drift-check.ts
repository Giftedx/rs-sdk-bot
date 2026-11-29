// Compare measured FLOOR_JSON outputs against packages/planner/src/haggis-boards.json rates and check
// measured board script paths.
// Usage: bun tools/measure/floor-drift-check.ts [--input <log-or-jsonl>] [--boards <haggis-boards.json>] [--tolerance 0.03] [--json]
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseFloorJson, type FloorReport } from '../../packages/practice/src/floor-lib';

const REPO_ROOT = resolve(import.meta.dir, '..', '..');

export interface HaggisBoardActivity {
    id: string;
    evidence?: string;
    source?: string;
    train?: {
        skill: string;
        toLevel?: number;
        xpPerTick?: { floor?: number; realistic?: number; evidence?: string; source?: string };
    };
}

export interface HaggisBoardsDoc {
    activities?: HaggisBoardActivity[];
}

export interface DriftFinding {
    kind: 'rate_drift' | 'missing_script' | 'stale_path';
    activityId: string;
    skill: string;
    detail: string;
    measuredXpPerTick?: number;
    boardFloor?: number;
    boardRealistic?: number;
}

export function checkFloorDrift(
    reports: readonly (FloorReport & { boardId?: string })[],
    boards: HaggisBoardsDoc,
    opts: { tolerance?: number; rootDir?: string } = {},
): { ok: boolean; checkedReports: number; stalePaths: DriftFinding[]; rateDrifts: DriftFinding[]; missingScripts: DriftFinding[] } {
    const tol = opts.tolerance ?? 0.03;
    const rootDir = opts.rootDir ?? REPO_ROOT;
    const activities = boards.activities ?? [];
    const rateDrifts: DriftFinding[] = [];
    const stalePaths: DriftFinding[] = [];
    const missingScripts: DriftFinding[] = [];

    for (const act of activities) {
        const text = [act.source ?? '', act.train?.xpPerTick?.source ?? ''].join('\n');
        for (const m of text.matchAll(/\bscripts\/measure\/(floor-[\w-]+\.ts|fm-line-[\w-]+\.ts)\b/g)) {
            const moved = `tools/measure/${m[1]}`;
            stalePaths.push({
                kind: 'stale_path',
                activityId: act.id,
                skill: act.train?.skill ?? '',
                detail: `${m[0]} moved to ${moved}`,
            });
        }
        for (const m of text.matchAll(/\b((?:scripts|tools)\/measure\/[\w-]+\.ts)\b/g)) {
            const candidate = m[1]!;
            const resolved = candidate.startsWith('scripts/measure/floor-') || candidate.startsWith('scripts/measure/fm-line-')
                ? candidate.replace(/^scripts\/measure\//, 'tools/measure/')
                : candidate;
            if (!existsSync(join(rootDir, resolved))) {
                missingScripts.push({
                    kind: 'missing_script',
                    activityId: act.id,
                    skill: act.train?.skill ?? '',
                    detail: `referenced script not found: ${resolved}`,
                });
            }
        }
    }

    for (const rep of reports) {
        const skill = rep.skill.toLowerCase();
        const matches = rep.boardId
            ? activities.filter(a => a.id === rep.boardId)
            : activities.filter(a => a.train?.skill?.toLowerCase() === skill && a.train?.toLevel === 99 && a.train?.xpPerTick?.evidence === 'MEASURED');
        for (const act of matches) {
            const xpRate = act.train?.xpPerTick;
            if (!xpRate || typeof xpRate.floor !== 'number') continue;
            const ref = xpRate.floor;
            const delta = Math.abs(rep.xpPerTick - ref) / Math.max(1, ref);
            if (delta > tol) {
                rateDrifts.push({
                    kind: 'rate_drift',
                    activityId: act.id,
                    skill: rep.skill,
                    measuredXpPerTick: rep.xpPerTick,
                    boardFloor: xpRate.floor,
                    boardRealistic: xpRate.realistic,
                    detail: `measured xpPerTick=${rep.xpPerTick} differs from board floor=${ref} (${(delta * 100).toFixed(1)}% > ${(tol * 100).toFixed(1)}%)`,
                });
            }
        }
    }

    return {
        ok: rateDrifts.length === 0 && missingScripts.length === 0,
        checkedReports: reports.length,
        stalePaths,
        rateDrifts,
        missingScripts,
    };
}

if (import.meta.main) {
    const argv = process.argv.slice(2);
    const flag = (name: string) => {
        const i = argv.indexOf(name);
        return i >= 0 ? argv[i + 1] : undefined;
    };
    const input = flag('--input');
    const boardsPath = resolve(REPO_ROOT, flag('--boards') ?? 'packages/planner/src/haggis-boards.json');
    const tolerance = Number(flag('--tolerance') ?? 0.03);
    const jsonOut = argv.includes('--json');

    const boards = JSON.parse(readFileSync(boardsPath, 'utf8')) as HaggisBoardsDoc;
    const reports = input ? parseFloorJson(readFileSync(resolve(REPO_ROOT, input), 'utf8')) : [];
    const result = checkFloorDrift(reports, boards, { tolerance, rootDir: REPO_ROOT });
    if (jsonOut) {
        console.log(JSON.stringify(result, null, 2));
    } else {
        console.log(`FLOOR_DRIFT ok=${result.ok} reports=${result.checkedReports} rateDrifts=${result.rateDrifts.length} missingScripts=${result.missingScripts.length} stalePaths=${result.stalePaths.length}`);
        for (const d of [...result.rateDrifts, ...result.missingScripts]) console.log(`DRIFT ${d.activityId}: ${d.detail}`);
    }
    process.exitCode = result.ok ? 0 : 1;
}
