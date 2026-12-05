// The practice route of the next strict Ironman run's stage plan (scripts/ironman-live-run/plan-stages.ts): one segment
// for each planner row, in the planner's optimized order, from a new account. Each segment runs the row's live stage
// module through run-module.ts on the practice bench engine and passes only on the row's stage receipt, so the chain
// proves the live stages themselves, not a copy of their workers. The route ends before the first gap row: no worker
// plays that row yet, and a later segment would start from a state the plan never reaches.
// route-cases.ts makes the route from these segments; this file imports nothing from it (package-dag.test.ts forbids
// the cycle), so a segment here has the fields of its RouteSegment type that the route uses.
import { PLAN_ROW_SCRIPT, planGaps, planRowInfo, planStages } from '../ironman-live-run/plan-stages';

export interface PlanRouteSegment {
    id: string;
    script: string;
    args: string[];
    pass: (stdout: string) => boolean;
    timeoutMs: number;
    goal: string;
}

/** The STAGE_RECEIPT line run-module.ts printed for `stage` passed. Each child login logs out on its own line. */
export function planReceiptPassed(stdout: string, stage: string): boolean {
    const lines = stdout.match(/^STAGE_RECEIPT (\{.+\})\r?$/gm) ?? [];
    const last = lines.at(-1)?.slice('STAGE_RECEIPT '.length);
    if (!last) return false;
    try {
        const r = JSON.parse(last) as { stage?: string; pass?: boolean; evaluation?: { pass?: boolean } };
        return r.stage === stage && r.pass === true && r.evaluation?.pass === true;
    } catch {
        return false;
    }
}

// Rows that train a skill to 99 run longest; the rest are quests of a few hundred to a few thousand ticks.
const timeoutFor = (row: string) => (planRowInfo(row)?.train?.level === 99 ? 2_400_000 : 1_200_000);

export function planRouteSegments(): PlanRouteSegment[] {
    const firstGap = planGaps()[0]?.stage;
    const segments: PlanRouteSegment[] = [];
    for (const stage of planStages()) {
        if (stage.id === firstGap) break;
        const row = stage.args![1]!;
        segments.push({
            id: row,
            script: 'scripts/ironman-live-run/run-module.ts',
            args: ['--script', PLAN_ROW_SCRIPT, '--row', row],
            pass: s => planReceiptPassed(s, stage.id),
            timeoutMs: timeoutFor(stage.id),
            goal: `planner row ${row}: its stage receipt passes (${JSON.stringify(stage.outputs)})`,
        });
    }
    return segments;
}
