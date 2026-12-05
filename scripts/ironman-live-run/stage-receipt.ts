// Stage receipts for the strict Ironman run (#1704). A receipt binds one stage to the account, the partner account,
// the full source revision and the stage's saved game output. A stage passes only when its outputs are met: quest
// points for a sweep, Runecraft and the other loop skills at 99 for a loop, and for a planner row (plan-stages.ts) its
// quests, levels and items as well. The exit code alone never passes a stage.
// This module makes no game calls, so the resume and pass rules are testable without a login.
import { existsSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { xpForLevel } from '../../packages/core/src/xp-curve';

export const XP_99 = 998_458;

export interface StageOutputs {
    /** Quest points the account holds when the stage ends. */
    qpAtLeast?: number;
    /** Skills at 99 (998,458 XP) when the stage ends. */
    skillsAt99?: readonly string[];
    /** Quests (journal names) complete when the stage ends. */
    questsComplete?: readonly string[];
    /** Skills at or above these levels (this server's XP curve) when the stage ends. */
    levelsAtLeast?: Readonly<Record<string, number>>;
    /** Items (names, any case) in the pack, worn or in the last observed bank when the stage ends. */
    itemsHeld?: readonly string[];
}

export interface StageDef {
    id: string;
    kind: 'standalone' | 'module';
    script: string;
    /** Arguments after the script (standalone) or after run-module.ts's own flags (module). */
    args?: readonly string[];
    needsAlt?: boolean;
    isLoop?: boolean;
    extraEnv?: Record<string, string>;
    outputs: StageOutputs;
}

const RUN = 'scripts/ironman-live-run';
// Sweep quest points are the CHECKPOINT_S<n> values of the live run and .practice chain-verify. Loop skills are the
// skills each loop checks against XP_99 (loop-a-live.ts, loop-b-live.ts, loop-c-live.ts parts 1 and 2, loop-d-live.ts).
export const STAGES: readonly StageDef[] = [
    { id: 'sweep1', kind: 'standalone', script: `${RUN}/sweep1-live.ts`, outputs: { qpAtLeast: 3 } },
    { id: 'sweep2', kind: 'standalone', script: `${RUN}/sweep2-live.ts`, needsAlt: true, outputs: { qpAtLeast: 14 } },
    { id: 'sweep3', kind: 'standalone', script: `${RUN}/sweep3-live.ts`, outputs: { qpAtLeast: 21 } },
    { id: 'sweep4', kind: 'standalone', script: `${RUN}/sweep4-live.ts`, outputs: { qpAtLeast: 34 } },
    { id: 'sweep5', kind: 'standalone', script: `${RUN}/sweep5-live.ts`, outputs: { qpAtLeast: 57 } },
    { id: 'sweep6', kind: 'module', script: `${RUN}/sweep6-live.ts`, outputs: { qpAtLeast: 73 } },
    { id: 'sweep7', kind: 'module', script: `${RUN}/sweep7-live.ts`, outputs: { qpAtLeast: 85 } },
    { id: 'sweep8', kind: 'module', script: `${RUN}/sweep8-live.ts`, needsAlt: true, outputs: { qpAtLeast: 106 } },
    { id: 'sweep9', kind: 'module', script: `${RUN}/sweep9-live.ts`, outputs: { qpAtLeast: 114 } },
    { id: 'sweep10', kind: 'module', script: `${RUN}/sweep10-live.ts`, outputs: { qpAtLeast: 124 } },
    { id: 'sweep11', kind: 'module', script: `${RUN}/sweep11-live.ts`, outputs: { qpAtLeast: 128 } },
    { id: 'sweep12', kind: 'module', script: `${RUN}/sweep12-live.ts`, outputs: { qpAtLeast: 135 } },
    { id: 'sweep13', kind: 'module', script: `${RUN}/sweep13-live.ts`, outputs: { qpAtLeast: 138 } },
    { id: 'sweep14', kind: 'module', script: `${RUN}/sweep14-live.ts`, outputs: { qpAtLeast: 141 } },
    { id: 'sweep15', kind: 'module', script: `${RUN}/sweep15-live.ts`, outputs: { qpAtLeast: 145 } },
    { id: 'loop-a', kind: 'module', script: `${RUN}/loop-a-live.ts`, isLoop: true, outputs: { skillsAt99: ['Mining', 'Smithing', 'Magic'] } },
    {
        id: 'loop-c1', kind: 'module', script: `${RUN}/loop-c-live.ts`, isLoop: true, extraEnv: { LOOP_C_PART: '1' },
        outputs: { skillsAt99: ['Woodcutting', 'Firemaking'] },
    },
    // Shortest-finish first: each board's clock stops at its 99, so the quick boards go first.
    // loop-c2 finishes Prayer (~145t), Crafting tail, Cooking (~700t), Fletching (~10k t); loop-b Herblore (~17k t); loop-d Runecraft (~52k t).
    {
        id: 'loop-c2', kind: 'module', script: `${RUN}/loop-c-live.ts`, isLoop: true, extraEnv: { LOOP_C_PART: '2' },
        outputs: { skillsAt99: ['Prayer', 'Crafting', 'Cooking', 'Fletching', 'Fishing', 'Thieving'] },
    },
    { id: 'loop-b', kind: 'module', script: `${RUN}/loop-b-live.ts`, isLoop: true, outputs: { skillsAt99: ['Ranged', 'Herblore', 'Crafting'] } },
    { id: 'loop-d', kind: 'module', script: `${RUN}/loop-d-live.ts`, isLoop: true, outputs: { skillsAt99: ['Runecraft'] } },
];

/** True when `args` holds `want` as one run of consecutive tokens. */
const holdsRun = (args: readonly string[], want: readonly string[]) =>
    want.length === 0 || args.some((_, i) => want.every((w, k) => args[i + k] === w));

/**
 * The stage a module script runs. loop-c-live.ts is two stages, split by LOOP_C_PART; plan-row-live.ts is one stage for
 * each planner row (plan-stages.ts), split by its `--row <id>` arguments. With several stages for one script, the
 * stage is the one whose extraEnv entries are all in `env` and whose args are in `argv`.
 */
export function stageForScript(
    root: string, script: string, env: Readonly<Record<string, string | undefined>>, argv: readonly string[] = [],
    tables: readonly (readonly StageDef[])[] = [STAGES],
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
}

/** A stage passes when its state is known and every declared output is met. */
export function evaluateStage(stage: StageDef, state: StageState | undefined): StageEvaluation {
    if (!state) return { pass: false, missing: ['no STAGE_STATE or CHECKPOINT line'] };
    const missing: string[] = [];
    const { qpAtLeast, skillsAt99, questsComplete, levelsAtLeast, itemsHeld } = stage.outputs;
    if (qpAtLeast !== undefined && state.qp < qpAtLeast) missing.push(`qp ${state.qp} < ${qpAtLeast}`);
    for (const skill of skillsAt99 ?? []) {
        const xp = state.skills[skill] ?? 0;
        if (xp < XP_99) missing.push(`${skill} ${xp} < ${XP_99}`);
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
    if (itemsHeld?.length) {
        const held = new Set(Object.entries(state.items ?? {}).filter(([, n]) => n > 0).map(([name]) => name.toLowerCase()));
        for (const item of itemsHeld) if (!held.has(item.toLowerCase())) missing.push(`item ${item} not held`);
    }
    return { pass: missing.length === 0, missing };
}

export interface SourceRevision {
    sha: string;
    /** Tracked files that differ from the commit, under the folders a stage loads. */
    dirty: string[];
}

const SOURCE_DIRS = ['scripts', 'packages', 'knowledge', 'vendor'];

/** The full git commit and the tracked files that differ from it. */
export function sourceRevision(root: string, run = (args: string[]) => Bun.spawnSync(['git', '-C', root, ...args], { windowsHide: true })): SourceRevision {
    const head = run(['rev-parse', 'HEAD']);
    const sha = head.exitCode === 0 ? head.stdout.toString().trim() : 'unknown';
    const status = run(['status', '--porcelain', '--untracked-files=no', '--', ...SOURCE_DIRS]);
    const dirty = status.exitCode === 0
        ? status.stdout.toString().split(/\r?\n/).map(l => l.slice(3).trim()).filter(Boolean)
        : ['unknown'];
    return { sha, dirty };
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

/** One state file for each account and partner pair, so one account never resumes from another's passes. */
export function stateFileFor(liveDir: string, account: string, alt: string): string {
    const safe = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, '_');
    return join(liveDir, `state-${safe(account)}-${safe(alt || 'none')}.json`);
}

/** A record counts as passed only with a passing receipt for this account (and this partner where the stage needs one). */
export function passedFor(record: StageRecordLike | undefined, stage: StageDef, account: string, alt: string): boolean {
    const r = record?.receipt;
    if (record?.status !== 'passed' || !r || !r.pass) return false;
    if (r.account !== account || r.stage !== stage.id) return false;
    return !stage.needsAlt || r.alt === alt;
}

/** The first stage to run on --resume, or -1 when every stage has a passing receipt. */
export function resumeIndex(stages: readonly StageDef[], state: KeyedState, account: string, alt: string): number {
    return stages.findIndex(s => !passedFor(state.stages[s.id], s, account, alt));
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
function legacyReceipt(stageId: string, account: string, alt: string): StageReceipt {
    const stage = STAGES.find(s => s.id === stageId);
    return {
        stage: stageId,
        account,
        alt: stage?.needsAlt ? alt : null,
        source: { sha: 'legacy', dirty: [] },
        exitCode: 0,
        finishedAt: new Date(0).toISOString(),
        state: null,
        outputs: stage?.outputs ?? {},
        evaluation: { pass: true, missing: ['legacy state.json flag accepted with --accept-legacy-state; no saved output'] },
        pass: true,
    };
}

/** Exit code of live-runner.ts for a stage that failed before play started (claim or network error). chain.ts retries only this code. */
export const EXIT_TRANSIENT = 75;

/**
 * A failure is transient only when the stage never reached play: the child printed a claim or network error and no
 * checkpoint, stage state or anomaly abort. Any other failure needs a trace and a practice repair before a retry.
 */
export function isTransientStageFailure(exitCode: number, text: string): boolean {
    if (exitCode === 0) return false;
    if (/LIVE_ANOMALY|CHECKPOINT_S|STAGE_STATE|LOOP_[A-Z]/.test(text)) return false;
    return /fleet swarm claim authority unavailable|ETIMEDOUT|ECONNREFUSED|ECONNRESET|GitCredentialManager/i.test(text);
}
