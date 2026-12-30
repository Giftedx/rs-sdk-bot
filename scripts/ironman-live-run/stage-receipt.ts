// Stage receipts for the strict Ironman run (#1704). A receipt binds one stage to the account, the partner account,
// the full source revision and the stage's saved game output. A stage passes only when its outputs are met: quest
// points for a sweep, Runecraft and the other loop skills at 99 for a loop, and for a planner row (plan-stages.ts) its
// quests, levels and items as well. The exit code alone never passes a stage.
// This module makes no game calls, so the resume and pass rules are testable without a login.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { xpForLevel } from '../../packages/core/src/xp-curve';

export const XP_99 = 998_458;

export interface StageOutputs {
    /** Quest points the account holds when the stage ends. */
    qpAtLeast?: number;
    /** Skills at 99 (998,458 XP) when the stage ends. */
    skillsAt99?: readonly string[];
    /**
     * The skills of skillsAt99 that no row trained to 99: the plan reaches 99 through quest rewards and other side XP. A
     * shortage here warns and does not fail the stage, because a repeat of the stage cannot give the XP. A row that
     * trains the skill to 99 and the last stage of the plan do need them.
     */
    side99?: readonly string[];
    /** Quests (journal names) complete when the stage ends. */
    questsComplete?: readonly string[];
    /** Skills at or above these levels (this server's XP curve) when the stage ends. */
    levelsAtLeast?: Readonly<Record<string, number>>;
    /** Items (names, any case) in the pack, worn or in the last observed bank when the stage ends. */
    itemsHeld?: readonly string[];
    /**
     * The skill level at which itemsHeld are not needed: every step of the row skips there (RowStep skipAtLevel), so a
     * row that comes after that level holds none of them.
     */
    itemsUnlessLevel?: { skill: string; level: number };
}

export interface StageDef {
    id: string;
    kind: 'standalone' | 'module';
    script: string;
    /** Arguments after the script (standalone) or after run-module.ts's own flags (module). */
    args?: readonly string[];
    needsAlt?: boolean;
    /** With needsAlt: the partner role. An 'arrav' stage uses the run's --arrav-alt when one is given. */
    altRole?: 'arrav';
    /** With needsAlt: the partner's pre-stage, a script and its flags. The runner runs it with the partner's name first. */
    altPrep?: string;
    /** With altPrep: the env the stage gets when its pre-stage passed (owner-hold.ts prestageStageEnv). */
    altPrepEnv?: Readonly<Record<string, string>>;
    isLoop?: boolean;
    extraEnv?: Record<string, string>;
    outputs: StageOutputs;
}

/** True when `args` holds `want` as one run of consecutive tokens. */
const holdsRun = (args: readonly string[], want: readonly string[]) =>
    want.length === 0 || args.some((_, i) => want.every((w, k) => args[i + k] === w));

/**
 * The stage a module script runs. plan-row-live.ts is one stage for each planner row (plan-stages.ts), split by its
 * `--row <id>` arguments. With several stages for one script, the stage is the one whose extraEnv entries are all in
 * `env` and whose args are in `argv`.
 */
export function stageForScript(
    root: string, script: string, env: Readonly<Record<string, string | undefined>>, argv: readonly string[] = [],
    tables: readonly (readonly StageDef[])[] = [],
): StageDef | undefined {
    const rel = relative(root, resolve(root, script)).replace(/\\/g, '/');
    const matches = tables.flat().filter(s => s.script === rel);
    if (matches.length <= 1 && !matches[0]?.args?.length) return matches[0];
    return matches.find(s => Object.entries(s.extraEnv ?? {}).every(([k, v]) => env[k] === v) && holdsRun(argv, s.args ?? []));
}

export interface StageState {
    qp: number;
    completedQuests: number;
    skills: Record<string, number>;
    source: 'STAGE_STATE' | 'CHECKPOINT';
    /** Journal names of the complete quests (STAGE_STATE of run-module.ts). */
    quests?: string[];
    /** Item name to count over the pack, the worn items and the last observed bank (STAGE_STATE of run-module.ts). */
    items?: Record<string, number>;
}

/**
 * The account state at the end of a stage, from the last STAGE_STATE line (run-module.ts) or, for the standalone
 * sweeps, the last CHECKPOINT_S<n> line. Checkpoint skills are { name: { level, xp } }.
 */
export function parseStageState(logText: string): StageState | undefined {
    let found: StageState | undefined;
    for (const raw of logText.split(/\r?\n/)) {
        const line = raw.trim();
        const st = /^STAGE_STATE\s+(\{.*\})$/.exec(line);
        if (st) {
            try {
                const j = JSON.parse(st[1]!) as {
                    qp?: number; completedQuests?: number; skills?: Record<string, number>; quests?: string[]; items?: Record<string, number>;
                };
                found = {
                    qp: j.qp ?? 0, completedQuests: j.completedQuests ?? 0, skills: j.skills ?? {}, source: 'STAGE_STATE',
                    ...(Array.isArray(j.quests) ? { quests: j.quests } : {}), ...(j.items ? { items: j.items } : {}),
                };
            } catch { /* a truncated line is not evidence */ }
            continue;
        }
        const cp = /^CHECKPOINT_S\d+\s+(\{.*\})$/.exec(line);
        if (cp) {
            try {
                const j = JSON.parse(cp[1]!) as { qp?: number; completedCount?: number; skills?: Record<string, { xp?: number } | number> };
                const skills: Record<string, number> = {};
                for (const [name, v] of Object.entries(j.skills ?? {})) skills[name] = typeof v === 'number' ? v : (v?.xp ?? 0);
                found = { qp: j.qp ?? 0, completedQuests: j.completedCount ?? 0, skills, source: 'CHECKPOINT' };
            } catch { /* a truncated line is not evidence */ }
        }
    }
    return found;
}

export interface StageEvaluation {
    pass: boolean;
    missing: string[];
    /** Side skills (StageOutputs side99) still below 99. */
    short?: string[];
}

/** A stage passes when its state is known and every declared output is met. */
export function evaluateStage(stage: StageDef, state: StageState | undefined): StageEvaluation {
    if (!state) return { pass: false, missing: ['no STAGE_STATE or CHECKPOINT line'] };
    const missing: string[] = [], short: string[] = [];
    const { qpAtLeast, skillsAt99, side99, questsComplete, levelsAtLeast, itemsHeld } = stage.outputs;
    if (qpAtLeast !== undefined && state.qp < qpAtLeast) missing.push(`qp ${state.qp} < ${qpAtLeast}`);
    for (const skill of skillsAt99 ?? []) {
        const xp = state.skills[skill] ?? 0;
        if (xp < XP_99) (side99?.includes(skill) ? short : missing).push(`${skill} ${xp} < ${XP_99}`);
    }
    for (const [skill, level] of Object.entries(levelsAtLeast ?? {})) {
        const xp = state.skills[skill] ?? 0;
        if (xp < xpForLevel(level)) missing.push(`${skill} ${xp} < ${xpForLevel(level)} (level ${level})`);
    }
    if (questsComplete?.length) {
        // Only STAGE_STATE names the quests; a state without them cannot show the quests done.
        const done = new Set((state.quests ?? []).map(q => q.toLowerCase()));
        for (const quest of questsComplete) if (!done.has(quest.toLowerCase())) missing.push(`quest ${quest} not complete`);
    }
    const itemsWaived = !!stage.outputs.itemsUnlessLevel
        && (state.skills[stage.outputs.itemsUnlessLevel.skill] ?? 0) >= Math.min(xpForLevel(stage.outputs.itemsUnlessLevel.level), XP_99);
    if (itemsHeld?.length && !itemsWaived) {
        const held = new Set(Object.entries(state.items ?? {}).filter(([, n]) => n > 0).map(([name]) => name.toLowerCase()));
        for (const item of itemsHeld) if (!held.has(item.toLowerCase())) missing.push(`item ${item} not held`);
    }
    return { pass: missing.length === 0, missing, ...(short.length ? { short } : {}) };
}

export interface SourceRevision {
    sha: string;
    /** Tracked files that differ from the commit, under the folders a stage loads. */
    dirty: string[];
}

const SOURCE_DIRS = ['scripts', 'packages', 'knowledge', 'vendor'];
const STATUS_ARGS = ['status', '--porcelain', '--untracked-files=no', '--', ...SOURCE_DIRS];
type GitOut = { exitCode: number | null; stdout: { toString(): string } };

function parseSourceRevision(head: GitOut, status: GitOut): SourceRevision {
    const sha = head.exitCode === 0 ? head.stdout.toString().trim() : 'unknown';
    const dirty = status.exitCode === 0
        ? status.stdout.toString().split(/\r?\n/).map(l => l.slice(3).trim()).filter(Boolean)
        : ['unknown'];
    return { sha, dirty };
}

/** The full git commit and the tracked files that differ from it. */
export function sourceRevision(root: string, run = (args: string[]) => Bun.spawnSync(['git', '-C', root, ...args], { windowsHide: true })): SourceRevision {
    return parseSourceRevision(run(['rev-parse', 'HEAD']), run(STATUS_ARGS));
}

async function gitAsync(root: string, args: string[]): Promise<GitOut> {
    try {
        const p = Bun.spawn(['git', '-C', root, ...args], { stdout: 'pipe', stderr: 'ignore', windowsHide: true });
        const [stdout, exitCode] = await Promise.all([new Response(p.stdout).text(), p.exited]);
        return { exitCode, stdout };
    } catch {
        return { exitCode: null, stdout: '' };
    }
}

/**
 * sourceRevision without blocking the event loop: both git reads run at once in child processes. A synchronous read
 * blocked a logged-in session for 270 to 363 ms per stage receipt on Windows (local probe, 5 stages of
 * 01-restless-ghost: 1,659 ms of 12,619 ms held ticks). Never rejects: a failed read gives 'unknown'.
 */
export async function sourceRevisionAsync(root: string, run: (args: string[]) => Promise<GitOut> = args => gitAsync(root, args)): Promise<SourceRevision> {
    const [head, status] = await Promise.all([
        run(['rev-parse', 'HEAD']).catch((): GitOut => ({ exitCode: null, stdout: '' })),
        run(STATUS_ARGS).catch((): GitOut => ({ exitCode: null, stdout: '' })),
    ]);
    return parseSourceRevision(head, status);
}

export interface StageReceipt {
    stage: string;
    account: string;
    alt: string | null;
    source: SourceRevision;
    release?: string;
    exitCode: number | null;
    startedAt?: string;
    finishedAt: string;
    state: StageState | null;
    outputs: StageOutputs;
    evaluation: StageEvaluation;
    pass: boolean;
}

export function buildReceipt(o: {
    stage: StageDef; account: string; alt?: string | null; source: SourceRevision; release?: string;
    exitCode: number | null; startedAt?: string; finishedAt?: string; state: StageState | undefined;
}): StageReceipt {
    const evaluation = evaluateStage(o.stage, o.state);
    return {
        stage: o.stage.id,
        account: o.account,
        alt: o.stage.needsAlt ? (o.alt ?? null) : null,
        source: o.source,
        ...(o.release ? { release: o.release } : {}),
        exitCode: o.exitCode,
        ...(o.startedAt ? { startedAt: o.startedAt } : {}),
        finishedAt: o.finishedAt ?? new Date().toISOString(),
        state: o.state ?? null,
        outputs: o.stage.outputs,
        evaluation,
        pass: o.exitCode === 0 && evaluation.pass,
    };
}

export interface StageRecordLike {
    status: 'pending' | 'running' | 'passed' | 'failed';
    receipt?: StageReceipt;
}

export interface KeyedState {
    account: string;
    alt: string;
    stages: Record<string, StageRecordLike>;
}

export type CurrentStage = { stage: string; status: string; startedAt: number | null };

/** The stage that runs, or else the stage that started last, of a runner state file. */
export function currentStage(state: unknown): CurrentStage | null {
    const stages = (state as { stages?: Record<string, { status?: unknown; startedAt?: unknown }> } | null)?.stages;
    if (!stages || typeof stages !== 'object') return null;
    let best: CurrentStage | null = null;
    for (const [stage, rec] of Object.entries(stages)) {
        const status = typeof rec?.status === 'string' ? rec.status : 'unknown';
        const parsed = typeof rec?.startedAt === 'string' ? Date.parse(rec.startedAt) : NaN;
        const cand = { stage, status, startedAt: Number.isFinite(parsed) ? parsed : null };
        if (status === 'running') return cand;
        if (!best || (cand.startedAt ?? -1) > (best.startedAt ?? -1)) best = cand;
    }
    return best;
}

/**
 * The plan row that `account` runs now, or ran last: the current stage of its newest runner state file
 * (`state-<account>-<partner>.json` in `liveDir`). Null with no readable state file.
 */
export function currentRowOf(liveDir: string, account: string): string | null {
    const safe = account.replace(/[^A-Za-z0-9_-]/g, '_');
    let best: { mtime: number; file: string } | null = null;
    try {
        for (const name of readdirSync(liveDir)) {
            if (!name.startsWith(`state-${safe}-`) || !name.endsWith('.json')) continue;
            const file = join(liveDir, name);
            const mtime = statSync(file).mtimeMs;
            if (!best || mtime > best.mtime) best = { mtime, file };
        }
        if (!best) return null;
        const stage = currentStage(JSON.parse(readFileSync(best.file, 'utf8')));
        return stage ? stageRow(stage.stage) : null;
    } catch {
        return null;
    }
}

/** One state file for each account and partner pair, so one account never resumes from another's passes. */
export function stateFileFor(liveDir: string, account: string, alt: string): string {
    const safe = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, '_');
    return join(liveDir, `state-${safe(account)}-${safe(alt || 'none')}.json`);
}

/** A record counts as passed only with a passing receipt for this account (and this partner where the stage needs one). */
export function passedFor(record: StageRecordLike | undefined, stage: StageDef, account: string, alt: string, arravAlt?: string): boolean {
    const r = record?.receipt;
    if (record?.status !== 'passed' || !r || !r.pass) return false;
    if (r.account !== account || stageRow(r.stage) !== stageRow(stage.id)) return false;
    if (!stage.needsAlt) return true;
    // The Shield of Arrav stage runs with its own partner (live-runner --arrav-alt): its receipt names that partner.
    return r.alt === alt || (stage.altRole === 'arrav' && arravAlt !== undefined && r.alt === arravAlt);
}

/** The row of a plan stage id (plan-31-flax-bowstrings: flax-bowstrings). Any other stage id is its own row. */
export const stageRow = (id: string): string => id.replace(/^plan-\d+-/, '');

/**
 * The record of a stage: the record under its own id, else a passed record of the same row under another stage number.
 * A plan that inserts or moves a row renumbers the rows after it, and a row that an account passed under its old number
 * must not run again (an order change while HaggisIron was live: plan-31-flax-bowstrings became plan-32-flax-bowstrings).
 */
export function stageRecord(state: KeyedState, stage: StageDef): StageRecordLike | undefined {
    const own = state.stages[stage.id];
    if (own?.status === 'passed' || !stage.id.startsWith('plan-')) return own;
    const row = stageRow(stage.id);
    const moved = Object.entries(state.stages).find(([id, r]) => id !== stage.id && id.startsWith('plan-') && stageRow(id) === row && r?.status === 'passed');
    return moved?.[1] ?? own;
}

/** Whether the account passed this stage's row, under this stage number or another. */
export function passedStage(state: KeyedState, stage: StageDef, account: string, alt: string, arravAlt?: string): boolean {
    return passedFor(stageRecord(state, stage), stage, account, alt, arravAlt);
}

/** The first stage to run on --resume, or -1 when every stage has a passing receipt. */
export function resumeIndex(stages: readonly StageDef[], state: KeyedState, account: string, alt: string, arravAlt?: string): number {
    return stages.findIndex(s => !passedStage(state, s, account, alt, arravAlt));
}

/** The stages that --resume runs: from the first stage without a pass, less the later stages whose rows passed. */
export function resumeStages(stages: readonly StageDef[], state: KeyedState, account: string, alt: string, arravAlt?: string): StageDef[] {
    const first = resumeIndex(stages, state, account, alt, arravAlt);
    return first < 0 ? [] : stages.slice(first).filter(s => !passedStage(state, s, account, alt, arravAlt));
}

/**
 * The state for an account. A keyed file wins. The shared legacy state.json is read only when the caller accepts it
 * (live-runner --accept-legacy-state) and only when it names the same account and partner. Its passed stages get a
 * legacy receipt that says the evidence is the old flag, not a saved output; `legacy` lists them for the log.
 */
export function loadKeyedState(liveDir: string, account: string, alt: string, acceptLegacy: boolean): { state: KeyedState; legacy: string[] } {
    const keyed = stateFileFor(liveDir, account, alt);
    if (existsSync(keyed)) {
        try {
            return { state: JSON.parse(readFileSync(keyed, 'utf8')) as KeyedState, legacy: [] };
        } catch { /* recreate below */ }
    }
    const fresh: KeyedState = { account, alt, stages: {} };
    const legacyPath = join(liveDir, 'state.json');
    if (!acceptLegacy || !existsSync(legacyPath)) return { state: fresh, legacy: [] };
    let legacy: { account?: string; alt?: string; stages?: Record<string, { status?: string }> };
    try {
        legacy = JSON.parse(readFileSync(legacyPath, 'utf8'));
    } catch {
        return { state: fresh, legacy: [] };
    }
    if (legacy.account !== account || (legacy.alt ?? '') !== alt) return { state: fresh, legacy: [] };
    const passed: string[] = [];
    for (const [id, rec] of Object.entries(legacy.stages ?? {})) {
        if (rec?.status === 'passed') {
            passed.push(id);
            fresh.stages[id] = { status: 'passed', receipt: legacyReceipt(id, account, alt) };
        }
    }
    return { state: fresh, legacy: passed };
}

/**
 * A receipt for a stage that a legacy state file marked passed. It records that the evidence is the legacy flag, not
 * the stage's saved output, and it passes only because the operator accepted the legacy state explicitly.
 */
function legacyReceipt(stageId: string, account: string, _alt: string): StageReceipt {
    return {
        stage: stageId,
        account,
        alt: null,
        source: { sha: 'legacy', dirty: [] },
        exitCode: 0,
        finishedAt: new Date(0).toISOString(),
        state: null,
        outputs: {},
        evaluation: { pass: true, missing: ['legacy state.json flag accepted with --accept-legacy-state; no saved output'] },
        pass: true,
    };
}

/** Exit code of live-runner.ts for a stage that failed before play started (claim or network error). chain.ts retries only this code. */
export const EXIT_TRANSIENT = 75;

/**
 * A failure is transient when a step held for a moved release (isReleaseHoldStageEnd), or when the stage never reached
 * play: the child printed a claim or network error and no checkpoint, stage state or anomaly abort. Any other failure
 * needs a trace and a practice repair before a retry.
 */
/**
 * A failure in play from the server: a tick stall (tick-stream.ts TickStallError). No repair applies, so the stage runs
 * again.
 */
export const STALL_RERUNS = 2;
export function isServerStall(exitCode: number, text: string): boolean {
    return exitCode !== 0 && /\bTickStallError\b|tick stream stalled/.test(text);
}

/**
 * A session that the server dropped in play (`RESULT fail session ended: disconnected`). The server keeps the player in
 * the world for up to 500 ticks, and each tick counts on every open board. The stage runs again at once: its login takes
 * the player over (fleet-trade-claim.ts droppedOwnSession), which is not a relog, and its finished steps are skipped.
 */
export function isDroppedSession(exitCode: number, text: string): boolean {
    return exitCode !== 0 && /^RESULT fail session ended: disconnected\b/m.test(text);
}

/**
 * A session that the stand watch ended (packages/core/src/session-stand.ts): the bot's commands got no answer for
 * STAND_TICKS ticks. Each live stand that the watch did not end ended in a disconnect 28-48 ticks in, so the stage runs
 * again at once like a dropped session, and its finished steps are skipped. A grind step goes on from its level.
 */
export function isSessionStand(exitCode: number, text: string): boolean {
    return exitCode !== 0 && /^RESULT fail stand: \d+ ticks at /m.test(text);
}

/**
 * A stand of the script: the session made no progress for its stall limit (core bot/rules.ts stopReasonOf), or the live
 * watch saw one (live-watch.ts) and nothing worse. The step ended logged out. A stand can come from a page that no part
 * of the script answers, and a new login of the step plays past it: live Haggisnt stood 700 ticks before the boss of
 * Haunted Mine, and the next login finished the quest.
 */
export function isNoProgress(exitCode: number, text: string): boolean {
    if (exitCode === 0) return false;
    const abort = /LIVE_ANOMALY_ABORT: (.*)/.exec(text)?.[1];
    if (abort !== undefined) {
        const codes = /^\[LIVE_ANOMALY\] (.*?) :: /.exec(abort)?.[1]?.split(' | ').map(a => a.replace(/\(.*$/, ''));
        return !!codes?.length && codes.every(c => c === 'STALL_HIGH_IDLE' || c === 'ZERO_PROGRESS_LOOP');
    }
    return /\bno progress: \d+ ticks without xp\b/.test(lastResultLine(text));
}

/**
 * How often the runner plays a failed stage again at once in one process: the finished steps are skipped, and the
 * account is logged out between the two. Faults of the server have no repair (STALL_RERUNS). A stand of the script gets
 * one more play: a second stand is a fault of the script. Every other failure gets none.
 */
export function stallRerunsOf(exitCode: number, text: string): number {
    // The end of a row for its deaths (row-death.ts endStepDeath) quotes the step, which can name a silence too.
    if (/^\[run-module\] Stage failed: died in /m.test(text)) return 0;
    if (isServerStall(exitCode, text) || isDroppedSession(exitCode, text) || isSessionStand(exitCode, text)) return STALL_RERUNS;
    return isNoProgress(exitCode, text) ? 1 : 0;
}

/**
 * True when a plan-row step stopped the stage because a pull moved the release (plan-row-live.ts holdIfReleaseMoved,
 * session-plan.ts STEP_RELEASE_HOLD). The step logged out before it threw and loaded no new script, so the stage is
 * safe to run again in a new runner process, which loads the new release. Live IronKilt plan-60 ended this way after a
 * deploy, and the swarm held the run as a stage failure.
 */
export function isReleaseHoldStageEnd(exitCode: number, text: string): boolean {
    return exitCode !== 0 && /PLAN_ROW_RELEASE_MOVED [\s\S]*no worker progress: release source changed; live starts paused/.test(text);
}

/** The failure that ended a stage, when it is a refusal before the login: at its first login or at a later one of a row step. */
const REFUSED_LOGIN = new RegExp(String.raw`^\[run-module\] Stage failed: (?:PLAN_ROW_STEP_FAILED .*: RESULT fail script threw: Error: )?(?:`
    + String.raw`no worker progress: release (?:peer state unknown|build in progress)|fleet controller lease unavailable`
    + String.raw`|fleet swarm claim authority (?:unavailable|timed out)|LIVE_ACCOUNT_CAP:)`, 'm');
/**
 * True when a check refused a login of the stage before it reached the server: the release check could not read the state
 * of its peers, as with no internet, or a release build ran (worker-release/peers.ts); the lease or the claim authority of
 * the fleet did not answer; or as many accounts were online as the cap allows (live-account-cap.ts). A row logs in again
 * after each logged-out wait, so this can come after play. The refused login cost no tick and took nothing. The swarm asks
 * again after its backoff, and only with a confirmed logout (fleet live-repair.ts liveRepairStep).
 */
export function isRefusedLogin(exitCode: number, text: string): boolean {
    return exitCode !== 0 && !/LIVE_ANOMALY_ABORT/.test(text) && REFUSED_LOGIN.test(text);
}

/**
 * True when the server logged the account out in play and the step ended on that: a restart of the live server logs out
 * every player in one tick. The bot's own logouts (a stop file, an anomaly abort, a death) end with another result. The
 * logout is confirmed, so no board clock runs, and the swarm starts the run again in a new process after its backoff
 * (fleet live-repair.ts transient-stage, at most LIVE_REPAIR_MAX_ATTEMPTS in a row with no progress).
 */
export function isServerLogout(exitCode: number, text: string): boolean {
    if (exitCode === 0 || /LIVE_ANOMALY_ABORT/.test(text)) return false;
    return /^RESULT fail session ended: logged-out\b/.test(lastResultLine(text));
}

/**
 * True when the lease of the fleet controller ended and the step logged out on that (core bot/rules.ts stopReasonOf). A
 * lost lease is a fault of the controller's Git, not of the stage, so it does not count toward a repeated failure.
 */
export function isLeaseEnd(exitCode: number, text: string): boolean {
    return exitCode !== 0 && /^RESULT fail fleet controller lease unavailable\b/.test(lastResultLine(text));
}

const lastResultLine = (text: string): string => text.match(/^RESULT .*$/gm)?.at(-1) ?? '';

export function isTransientStageFailure(exitCode: number, text: string): boolean {
    // A stop that did not end (packages/core/src/bot/settle.ts) can do so again, whatever the log names besides it.
    if (exitCode === 0 || /\bstop overdue\b/.test(text)) return false;
    // The death that ended a row (row-death.ts endStepDeath), also when its step ended on a logout by the server.
    if (/^\[run-module\] Stage failed: died in /m.test(text)) return false;
    // Each can come after play, so the play markers below do not make it a gameplay failure.
    if (isReleaseHoldStageEnd(exitCode, text) || isRefusedLogin(exitCode, text) || isServerLogout(exitCode, text) || isLeaseEnd(exitCode, text)) return true;
    if (/LIVE_ANOMALY|CHECKPOINT_S|STAGE_STATE|LOOP_[A-Z]/.test(text)) return false;
    return /fleet swarm claim authority unavailable|ETIMEDOUT|ECONNREFUSED|ECONNRESET|GitCredentialManager|game socket failed before the session opened/i.test(text);
}

/** The state of the newest receipt of `account` in receipts.jsonl (live-runner.ts writeReceipt) that holds one. */
export function lastReceiptState(receiptsFile: string, account: string): { stage: string; finishedAt: string; state: StageState } | undefined {
    if (!existsSync(receiptsFile)) return undefined;
    const lines = readFileSync(receiptsFile, 'utf8').split(/\r?\n/);
    const want = account.toLowerCase();
    for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i]!.trim();
        if (!line) continue;
        try {
            const r = JSON.parse(line) as Partial<StageReceipt>;
            if (r.account?.toLowerCase() === want && r.state && r.stage && r.finishedAt) return { stage: r.stage, finishedAt: r.finishedAt, state: r.state };
        } catch { /* a truncated line is not evidence */ }
    }
    return undefined;
}

export interface StageDrift {
    /** The stage whose receipt holds the state compared against. */
    since: string;
    /** XP gained per skill since that receipt. */
    skills: Record<string, number>;
}

/**
 * The skill XP the account gained between the last stage receipt and the first login of this stage: play that no
 * stage of this run made (another process logged the account in). Its logged-in ticks are in no stage ledger, though
 * they count on the boards. Undefined when no skill gained XP.
 */
export function stageDrift(
    prev: { stage: string; state: Pick<StageState, 'skills'> } | undefined,
    now: Readonly<Record<string, number>>,
): StageDrift | undefined {
    if (!prev) return undefined;
    const skills: Record<string, number> = {};
    for (const [name, xp] of Object.entries(now)) {
        const before = prev.state.skills[name];
        if (typeof before === 'number' && xp > before) skills[name] = xp - before;
    }
    return Object.keys(skills).length ? { since: prev.stage, skills } : undefined;
}
