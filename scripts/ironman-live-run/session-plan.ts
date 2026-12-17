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

/** The error a step throws when the release moved: the supervisor ends the run as release-paused (isWorkerReleaseHold). */
export const STEP_RELEASE_HOLD = 'no worker progress: release source changed; live starts paused';

/**
 * The hold before a step (or a rerun after an offline wait) loads its script, or null. A stage runs in the runner's
 * process, which keeps every module it loaded. A step that loads a module of a newer release beside the old ones it
 * holds can fail on a missing export: live HaggisIron plan-12 threw "Export named 'sellerShelf' not found" when a
 * deploy landed during its offline wait and the rerun loaded the new sweep-travel.ts beside the old shop-index.ts.
 */
export function stepReleaseHold(stageRelease: string, release: string): string | null {
    return releaseMovedSinceStart(release, stageRelease) ? STEP_RELEASE_HOLD : null;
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
 * Child-spawning stages break the session so subprocess steps never collide with an open parent login. A quest worker
 * holds the session's eat guard with no release (`holdSessionEater`), so a session that used a quest goes on into a
 * stage with no quest only when its guard can be restored (`eatGuardRestorable`: plan-row-live.ts restores it at the
 * stage start, sustain.ts restoreSessionEater); else that edge logs out, and the next login starts a new guard. Each
 * such logout cost every open board a relog (6 ticks plus the login): 15 of the 20 group edges of the optimized plan.
 */
export function canShareLiveSession(
    prevStage: StageDef,
    nextStage: StageDef,
    opts: { releaseMatches: boolean; sessionUsedQuest: boolean; eatGuardRestorable?: boolean; nextHasGap?: boolean; nextHasStopFile?: boolean },
): boolean {
    if (!opts.releaseMatches || opts.nextHasGap || opts.nextHasStopFile) return false;
    if (prevStage.kind !== 'module' || nextStage.kind !== 'module') return false;
    if (prevStage.script !== PLAN_ROW_SCRIPT || nextStage.script !== PLAN_ROW_SCRIPT) return false;
    if (prevStage.needsAlt || nextStage.needsAlt) return false;
    if (stageSpawnsChild(nextStage)) return false;
    if (JSON.stringify(prevStage.extraEnv ?? {}) !== JSON.stringify(nextStage.extraEnv ?? {})) return false;
    if (opts.sessionUsedQuest && !stageUsesQuest(nextStage) && !opts.eatGuardRestorable) return false;
    return true;
}

/**
 * Gives a carried session its eat guard back when it enters a stage with no quest: a quest worker holds the guard with
 * no release, and canShareLiveSession keeps such a login only on this promise. True when it restored the guard.
 */
export function restoreGuardForStage(stage: StageDef, sdk: object | undefined, restore: (sdk: object) => boolean): boolean {
    return !!sdk && !stageUsesQuest(stage) && restore(sdk);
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
        // A live session has the eat guard of openBot, which the next stage restores.
        if (!next || stage.id === 'plan-01-cooks-assistant'
            || !canShareLiveSession(stage, next, { releaseMatches: true, sessionUsedQuest: quest, eatGuardRestorable: true })) {
            groups.push(group);
            group = [];
            quest = false;
        }
    }
    return groups;
}
