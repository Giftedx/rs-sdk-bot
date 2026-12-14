// The practice route of the next strict Ironman run's stage plan (scripts/ironman-live-run/plan-stages.ts): one segment
// for each planner row, in the planner's optimized order, from a new account. Each segment runs the row's live stage
// module through run-module.ts on the practice bench engine and passes only on the row's stage receipt, so the chain
// proves the live stages themselves, not a copy of their workers. The route ends before the first gap row: no worker
// plays that row yet, and a later segment would start from a state the plan never reaches.
// route-cases.ts makes the route from these segments; this file imports nothing from it (package-dag.test.ts forbids
// the cycle), so a segment here has the fields of its RouteSegment type that the route uses.
import type { PracticeSave } from '../../packages/core/src/player-save';
import { sessionGroups } from '../ironman-live-run/session-plan';
import { PLAN_ROW_SCRIPT, PLAN_ROWS, assertStageGuards, planGaps, planRowInfo, planStages } from '../ironman-live-run/plan-stages';

export interface PlanRouteSegment {
    id: string;
    script: string;
    args: string[];
    pass: (stdout: string) => boolean;
    checkSaves?: (before: PracticeSave, after: PracticeSave, stdout: string) => void;
    timeoutMs: number;
    goal: string;
    companions?: { suffix: string; preset: string }[];
}

// The partner account of each row that needs one (plan-stages.ts needsAlt): the quest scripts name it <account>p
// (quest-arrav.ts, quest-hero.ts), with the helper presets of the ironman-qp-free-early arrav segment and the hero cases.
export const PLAN_ROW_COMPANIONS: Readonly<Record<string, { suffix: string; preset: string }[]>> = {
    'qp-free-early': [{ suffix: 'p', preset: 'quest_arrav_helper' }],
    'heroes-quest': [{ suffix: 'p', preset: 'quest_hero_helper' }],
};

/** The STAGE_RECEIPT line run-module.ts printed for `stage` passed. Each child login logs out on its own line. */
export function planReceiptPassed(stdout: string, stage: string, expected?: readonly string[]): boolean {
    const profile = /^IRONMAN_STAGE_GUARDS (\{.+\})\r?$/m.exec(stdout)?.[1];
    const logouts = stdout.match(/^LOGOUT .+$/gm) ?? [];
    if (!profile || !logouts.length || logouts.some(line => !/^LOGOUT( logged-out)+$/.test(line.trim()))) return false;
    if (/^(?:HP_FLOOR (?:escape|dead|stop) |WARN logout did not complete|EVENT flee_guard flee )/m.test(stdout)) return false;
    const lines = stdout.match(/^STAGE_RECEIPT (\{.+\})\r?$/gm) ?? [];
    const last = lines.at(-1)?.slice('STAGE_RECEIPT '.length);
    if (!last) return false;
    try {
        assertStageGuards(JSON.parse(profile));
        if (expected) {
            if (lines.length !== expected.length) return false;
            return lines.every((line, i) => {
                const r = JSON.parse(line.slice('STAGE_RECEIPT '.length));
                return r.stage === expected[i] && r.pass === true && r.evaluation?.pass === true;
            });
        }
        const r = JSON.parse(last) as { stage?: string; pass?: boolean; evaluation?: { pass?: boolean } };
        return r.stage === stage && r.pass === true && r.evaluation?.pass === true;
    } catch {
        return false;
    }
}

// Rows that train a skill to 99 run longest; the rest are quests of a few hundred to a few thousand ticks.
const timeoutFor = (row: string) => (planRowInfo(row)?.train?.level === 99 ? 2_400_000 : 1_200_000);

export function planRouteSegments(carry = false, staged = carry): PlanRouteSegment[] {
    const firstGap = planGaps()[0]?.stage;
    const segments: PlanRouteSegment[] = [];
    for (const stage of planStages()) {
        if (stage.id === firstGap) break;
        const row = stage.args![1]!;
        const spec = PLAN_ROWS[row];
        const checkSaves = spec && 'steps' in spec ? spec.checkSaves : undefined;
        const partner = row === 'qp-free-early' ? 'quest_arrav_staged' : row === 'heroes-quest' ? 'quest_hero_assist' : undefined;
        const companions = staged && partner ? [{suffix:'p',preset:partner}] : stage.needsAlt ? PLAN_ROW_COMPANIONS[row] : undefined;
        if (stage.needsAlt && !companions) throw new Error(`plan row ${row} needs a partner account and PLAN_ROW_COMPANIONS has none`);
        segments.push({
            id: row,
            script: 'scripts/ironman-live-run/run-module.ts',
            args: ['--script', PLAN_ROW_SCRIPT, '--row', row, ...(staged && partner ? ['--staged-helper', partner] : [])],
            pass: s => planReceiptPassed(s, stage.id),
            ...(checkSaves ? { checkSaves } : {}),
            timeoutMs: timeoutFor(stage.id),
            goal: `planner row ${row}: its stage receipt passes (${JSON.stringify(stage.outputs)})`,
            ...(companions ? { companions } : {}),
        });
    }
    if (!carry) return segments;
    const byRow = new Map(segments.map(s => [s.id, s]));
    return sessionGroups(planStages().slice(0, segments.length)).map(group => {
        const rows = group.map(s => byRow.get(s.args![1]!)!);
        const first = rows[0]!;
        if (rows.length === 1) return first;
        const ids = group.map(s => s.id);
        // Intermediate save checks run against the engine's /save snapshot at each receipt.
        return {
            id: first.id, script: first.script, args: [...first.args, '--session-end', rows.at(-1)!.id],
            pass: stdout => planReceiptPassed(stdout, ids.at(-1)!, ids),
            goal: rows.map(r => r.goal).join(' / '),
            timeoutMs: rows.reduce((n, r) => n + r.timeoutMs, 0),
        };
    });
}
