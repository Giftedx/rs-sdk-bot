// Chooses Ironman session handoffs and scopes the current worker arguments in live and practice. The live runner
// (live-runner.ts) and the practice route chain (run-module.ts practiceSession) make the same edge decisions here.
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
    // A skill row with an optional quest (needsQuests) stays a skill row: borrowSession gives each step its eat guard back,
    // and the quest worker takes its own hold.
    return info.spec.steps.some(s => !s.needsQuests && (
        s.quest !== undefined || s.text.includes('aio-quester.ts') || /quest-|dwarfcannon\.ts|waterfall\.ts/.test(s.text)));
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
 * True when the release moved after the runner process started. The runner then stops at the stage edge (at once, or
 * later with a carried session: keepsPinnedRelease), so that a new process (--resume) loads the whole new release with
 * at most one relog. A child process for each later stage would log in once for each stage.
 */
export function releaseMovedSinceStart(release: string, startRelease: string | null): boolean {
    return startRelease !== null && release !== startRelease;
}

// The release of the modules this process loaded, which the runner hashes when it starts (live-runner.ts main). A step
// compares against it, not against a hash at its own stage start: the release peer retries and the partner pre-stage wait
// run between the runner's edge check and the stage, and a pull in that window left the stage hash on the new files.
let processRelease: string | null = null;
export function setLoadedRelease(release: string): void {
    processRelease = release;
}
/** The release this process loaded, or null in a process that the runner did not start (a stage child process). */
export const loadedRelease = (): string | null => processRelease;

/** A step that loaded a module of another release beside the ones the process holds fails on a missing export. */
export const isMixedReleaseError = (text: string): boolean => /Export named '[^']+' not found in module/.test(text);

/** The error a step throws when the release moved: the supervisor ends the run as release-paused (isWorkerReleaseHold). */
export const STEP_RELEASE_HOLD = 'no worker progress: release source changed; live starts paused';

/**
 * The hold before a step (or a rerun after an offline wait) loads its script, or null. A stage runs in the runner's
 * process, which keeps every module it loaded. A step that loads a module of a newer release beside the old ones it
 * holds can fail on a missing export: live HaggisIron plan-12 threw "Export named 'sellerShelf' not found" when a
 * deploy landed during its offline wait and the rerun loaded the new sweep-travel.ts beside the old shop-index.ts.
 * A process pinned to the stage's release (packages/core/src/release-pin-load.ts) imports every module from the pin, so
 * a pull holds none of its steps: `drift` is then the list of release files that stay on disk and changed (data files),
 * and only a change there holds the step. `drift` is null for a process with no pin of the stage's release.
 */
export function stepReleaseHold(stageRelease: string, release: string, drift: readonly string[] | null = null): string | null {
    if (!releaseMovedSinceStart(release, stageRelease)) return null;
    return drift !== null && drift.length === 0 ? null : STEP_RELEASE_HOLD;
}

/** The most stages that a carried session plays on the pinned release after the checkout moved. */
export const PINNED_STAGES_MAX = 4;
const PLAN_STAGES_FILE = 'scripts/ironman-live-run/plan-stages.ts';
const QUEST_CODE = /^(?:packages\/workers\/src\/quest|scripts\/generated)\//;
const WORKER_CODE = /^packages\/(?:workers\/src|core\/src\/gather)\//;

/**
 * Picks the code files that belong to a stage: its step scripts, the row table, the row runner, the quest code for a row
 * with a quest, and every other worker file for a row with none. A change there can be the repair of that row. A row that
 * the table does not name owns every file.
 */
export function ownsCode(stage: StageDef): (file: string) => boolean {
    const info = planRowInfo(stage.id);
    if (!info || !('steps' in info.spec)) return () => true;
    const own = new Set([PLAN_ROW_SCRIPT, PLAN_STAGES_FILE, ...info.spec.steps.map(s => s.text.trimStart().split(/\s+/, 1)[0]!)]);
    const quest = stageUsesQuest(stage);
    return file => own.has(file) || (quest ? QUEST_CODE.test(file) : WORKER_CODE.test(file) && !QUEST_CODE.test(file));
}

/**
 * The stage edge after the checkout moved: true when the carried session goes into `stage` on the pinned release. The
 * runner loads a new release only in a new process, so a reload logs a carried session out: one relog on every open
 * board. A session that waits for the next logout of its own reloads for nothing. It does not wait when a file that
 * stays on disk changed (`hold`, stepReleaseHold), when a file of `stage` itself changed (ownsCode), or after
 * PINNED_STAGES_MAX stages.
 */
export function keepsPinnedRelease(
    stage: StageDef,
    opts: { carried: boolean; stagesKept: number; hold: string | null; changed: (of: (file: string) => boolean) => readonly string[] },
): boolean {
    return opts.carried && opts.hold === null && opts.stagesKept < PINNED_STAGES_MAX && opts.changed(ownsCode(stage)).length === 0;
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
 * A stage with a partner carries the main's session too: the main's login stays pooled through its steps and the partner
 * logs in on its own (plan-row-live.ts pooledOpen). The runner still logs out before a partner stage whose pre-stage
 * has not finished (partnerWaitLogsOut), so that wait costs no logged-in tick.
 */
export function canShareLiveSession(
    prevStage: StageDef,
    nextStage: StageDef,
    opts: { releaseMatches: boolean; sessionUsedQuest: boolean; eatGuardRestorable?: boolean; nextHasGap?: boolean; nextHasStopFile?: boolean },
): boolean {
    if (!opts.releaseMatches || opts.nextHasGap || opts.nextHasStopFile) return false;
    if (prevStage.kind !== 'module' || nextStage.kind !== 'module') return false;
    if (prevStage.script !== PLAN_ROW_SCRIPT || nextStage.script !== PLAN_ROW_SCRIPT) return false;
    if (stageSpawnsChild(nextStage)) return false;
    if (JSON.stringify(prevStage.extraEnv ?? {}) !== JSON.stringify(nextStage.extraEnv ?? {})) return false;
    if (opts.sessionUsedQuest && !stageUsesQuest(nextStage) && !opts.eatGuardRestorable) return false;
    return true;
}

/** True when the main logs out before a partner stage: it carries a session and the partner pre-stage still runs. */
export const partnerWaitLogsOut = (carried: boolean, prestageDone: boolean): boolean => carried && !prestageDone;

/**
 * Gives a carried session its eat guard back when it enters a stage with no quest: a quest worker holds the guard with
 * no release, and canShareLiveSession keeps such a login only on this promise. True when it restored the guard.
 */
export function restoreGuardForStage(stage: StageDef, sdk: object | undefined, restore: (sdk: object) => boolean): boolean {
    return !!sdk && !stageUsesQuest(stage) && restore(sdk);
}

/**
 * The stage-start edge of a runner loop (live-runner.ts, and run-module.ts practiceSession for the practice route chain):
 * true when the session that the stage before kept open goes on into `stage`. Else the loop logs it out before `stage`.
 * `eatGuardRestorable` is the runtime check of the carried session (sustain.ts canRestoreSessionEater).
 */
export function carriesSessionInto(
    prevStage: StageDef | null,
    stage: StageDef,
    opts: { carried: boolean; inProcess: boolean; releaseMatches: boolean; sessionUsedQuest: boolean; eatGuardRestorable: boolean },
): boolean {
    return opts.carried && !!prevStage && opts.inProcess && canShareLiveSession(prevStage, stage, {
        releaseMatches: opts.releaseMatches,
        sessionUsedQuest: opts.sessionUsedQuest,
        eatGuardRestorable: opts.carried && opts.eatGuardRestorable,
    });
}

/**
 * The stage-end edge of a runner loop, decided before `stage` runs: true when the stage keeps its session open for
 * `next`. No next stage (the end of the run's --to span), a gap row or a stop file ends the session at the stage end.
 * The stage-start edge (carriesSessionInto) checks the kept session again once it exists.
 */
export function keepsSessionAfter(
    stage: StageDef,
    next: StageDef | undefined,
    opts: { inProcess: boolean; releaseMatches: boolean; sessionUsedQuest: boolean; nextHasGap?: boolean; nextHasStopFile?: boolean },
): boolean {
    return opts.inProcess && !!next && opts.releaseMatches && canShareLiveSession(stage, next, {
        releaseMatches: true,
        sessionUsedQuest: opts.sessionUsedQuest || stageUsesQuest(stage),
        eatGuardRestorable: true,
        nextHasGap: opts.nextHasGap,
        nextHasStopFile: opts.nextHasStopFile,
    });
}

/** The quest mark of the session after a stage ran: only a session kept open takes its quest use on. */
export const sessionQuestAfter = (used: boolean, keptOpen: boolean, stageUsedQuest: boolean): boolean =>
    keptOpen ? used || stageUsedQuest : false;

/** The line a runner loop prints at the start of an in-process stage. */
export const inProcessStartLine = (stageId: string, carried: boolean, keepOpen: boolean): string =>
    `>>> Starting ${stageId} in-process (${carried ? 'reusing session' : 'fresh session'}${keepOpen ? ', keeping session open' : ''})`;

/**
 * The logins of one runner invocation over `stages` (live-runner.ts --from <first> --to <last>) for an unchanged
 * release with no gap row and no stop file: the edges of keepsSessionAfter and carriesSessionInto. A live session has
 * the eat guard of openBot, which the next stage restores. The runner logs out after the last stage.
 */
export function liveSessionGroups(stages: readonly StageDef[]): StageDef[][] {
    const groups: StageDef[][] = [];
    let group: StageDef[] = [], prev: StageDef | null = null, carried = false, quest = false;
    for (const [i, stage] of stages.entries()) {
        const inProcess = runsInProcess(stage, 'release', 'release');
        if (carried && !carriesSessionInto(prev, stage, { carried, inProcess, releaseMatches: true, sessionUsedQuest: quest, eatGuardRestorable: true })) {
            groups.push(group);
            group = [];
            quest = false;
        }
        const keep = keepsSessionAfter(stage, stages[i + 1], { inProcess, releaseMatches: true, sessionUsedQuest: quest });
        group.push(stage);
        quest = sessionQuestAfter(quest, keep, stageUsesQuest(stage));
        carried = keep;
        prev = stage;
        if (!keep) {
            groups.push(group);
            group = [];
        }
    }
    return groups;
}

/** The bounded opening pilot is its own runner invocation: live-runner.ts --to plan-01-cooks-assistant. */
export const OPENING_PILOT_END = 'plan-01-cooks-assistant';

/**
 * The logins of the plan: one runner invocation for the opening pilot, a new invocation at each stage of `starts`
 * (a --from stage), and liveSessionGroups within each invocation.
 */
export function sessionGroups(stages: readonly StageDef[], starts: readonly string[] = []): StageDef[][] {
    const runs: StageDef[][] = [];
    for (const stage of stages) {
        if (!runs.length || starts.includes(stage.id) || runs.at(-1)!.at(-1)!.id === OPENING_PILOT_END) runs.push([]);
        runs.at(-1)!.push(stage);
    }
    return runs.flatMap(run => liveSessionGroups(run));
}
