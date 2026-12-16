// Chooses Ironman session handoffs and scopes the current worker arguments in live and practice.
import { PLAN_ROW_SCRIPT, planRowInfo } from './plan-stages';
import type { StageDef } from './stage-receipt';

let rawLiveArgv = process.argv;

/** Scopes process.argv to the active plan-row-live step host so unrewritten helpers see the step argv. */
export function installLiveStepArgvGetter(): void {
    const sym = Symbol.for('rsbot.liveStepArgvGetter');
    if ((globalThis as Record<symbol, unknown>)[sym]) return;
    (globalThis as Record<symbol, unknown>)[sym] = true;
    rawLiveArgv = process.argv;
    Object.defineProperty(process, 'argv', {
        get() {
            const cur = (globalThis as { __rsBotHostCurrent?: () => { argv?: string[] } | undefined }).__rsBotHostCurrent?.();
            return cur?.argv && cur.argv.length > 0 ? cur.argv : rawLiveArgv;
        },
        set(v: string[]) {
            rawLiveArgv = v;
        },
        configurable: true,
        enumerable: true,
    });
}

export function stageUsesQuest(stage: StageDef): boolean {
    if (stage.script !== PLAN_ROW_SCRIPT) return false;
    const info = planRowInfo(stage.id);
    if (!info || !('steps' in info.spec)) return false;
    return info.spec.steps.some(s =>
        s.quest !== undefined || s.text.includes('aio-quester.ts') || /quest-|dwarfcannon\.ts|waterfall\.ts/.test(s.text));
}

/**
 * True when a stage runs inside the runner process. A runner process keeps every module it loaded from its start.
 * After a pull moves the release, an in-process stage mixes the old modules with new files from disk (live IronKilt
 * plan-16: "Export named 'requeueAlts' not found in module ...sweep-plan.ts"). A stage after a release change runs in
 * a child process, which loads every file of the new release.
 */
export function runsInProcess(stage: StageDef, release: string, initialRelease: string | null): boolean {
    return stage.kind === 'module' && stage.script === PLAN_ROW_SCRIPT && (initialRelease === null || release === initialRelease);
}

/**
 * True when the release moved after the runner process started. The runner then logs out at the stage edge and stops,
 * so that a new process (--resume) loads the whole new release with one relog. A child process for each later stage
 * would log in once for each stage.
 */
export function releaseMovedSinceStart(release: string, startRelease: string | null): boolean {
    return startRelease !== null && release !== startRelease;
}

export const stepSpawnsChild = (text: string) => text.trimStart().split(/\s+/, 1)[0] === 'scripts/route/retry-safe-stop.ts';

function stageSpawnsChild(stage: StageDef): boolean {
    if (stage.script !== PLAN_ROW_SCRIPT) return false;
    const info = planRowInfo(stage.id);
    if (!info || !('steps' in info.spec)) return false;
    return info.spec.steps.some(s => stepSpawnsChild(s.text));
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
        // The bounded opening pilot logs out at Cook's Assistant.
        if (!next || stage.id === 'plan-01-cooks-assistant' || !canShareLiveSession(stage, next, { releaseMatches: true, sessionUsedQuest: quest })) {
            groups.push(group);
            group = [];
            quest = false;
        }
    }
    return groups;
}
