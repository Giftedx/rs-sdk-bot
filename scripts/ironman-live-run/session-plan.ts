import { PLAN_ROW_SCRIPT, planRowInfo } from './plan-stages';
import type { StageDef } from './stage-receipt';

export function stageUsesQuest(stage: StageDef): boolean {
    if (stage.script !== PLAN_ROW_SCRIPT) return false;
    const info = planRowInfo(stage.id);
    if (!info || !('steps' in info.spec)) return false;
    return info.spec.steps.some(s =>
        s.quest !== undefined || s.text.includes('aio-quester.ts') || /quest-|dwarfcannon\.ts|waterfall\.ts/.test(s.text));
}

function stageSpawnsChild(stage: StageDef): boolean {
    if (stage.script !== PLAN_ROW_SCRIPT) return false;
    const info = planRowInfo(stage.id);
    if (!info || !('steps' in info.spec)) return false;
    return info.spec.steps.some(s => s.text.includes('scripts/route/retry-safe-stop.ts'));
}

/**
 * True when consecutive stages can safely reuse one continuous in-process session without logging out between them.
 * Quest-to-non-quest boundaries and child-spawning stages break the session so `openQuest`'s `holdSessionEater`
 * never disables `eatGuard` and subprocess steps never collide with an open parent login.
 */
export function canShareLiveSession(
    prevStage: StageDef,
    nextStage: StageDef,
    opts: { releaseMatches: boolean; sessionUsedQuest: boolean; nextHasGap?: boolean; nextHasStopFile?: boolean },
): boolean {
    if (!opts.releaseMatches || opts.nextHasGap || opts.nextHasStopFile) return false;
    if (prevStage.kind !== 'module' || nextStage.kind !== 'module') return false;
    if (prevStage.script !== PLAN_ROW_SCRIPT || nextStage.script !== PLAN_ROW_SCRIPT) return false;
    if (prevStage.needsAlt || nextStage.needsAlt) return false;
    if (stageSpawnsChild(nextStage)) return false;
    if (JSON.stringify(prevStage.extraEnv ?? {}) !== JSON.stringify(nextStage.extraEnv ?? {})) return false;
    if (opts.sessionUsedQuest && !stageUsesQuest(nextStage)) return false;
    return true;
}

// Group the optimized plan by the same handoff decisions the live loop makes for an unchanged release.
export function sessionGroups(stages: readonly StageDef[]): StageDef[][] {
    const groups: StageDef[][] = [];
    let group: StageDef[] = [], quest = false;
    for (const [i, stage] of stages.entries()) {
        group.push(stage);
        quest ||= stageUsesQuest(stage);
        const next = stages[i + 1];
        if (!next || !canShareLiveSession(stage, next, { releaseMatches: true, sessionUsedQuest: quest })) {
            groups.push(group);
            group = [];
            quest = false;
        }
    }
    return groups;
}
