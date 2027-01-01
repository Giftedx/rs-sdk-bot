// The Iron Man run accounts and the one process that may log them in. This module imports nothing, so the brain, the
// swarm and the login path all read the same names without an import cycle.

/**
 * The Iron Man run accounts: the official run and the unofficial runs that rehearse it. The protection follows the
 * account, not the tool that logs it in.
 */
export const PROTECTED_IRONMAN_ACCOUNTS: ReadonlySet<string> = new Set(['morehaggis', 'haggisiron', 'ironkilt', 'deadhaggis', 'nothaggis', 'fasthaggis', 'haggisagain', 'haggisbtw', 'haggisnew', 'weehaggis', 'haggisnt', 'haggisluck', 'haggisunluck', 'haggisironsm', 'haggisironpr', 'haggisironsl', 'haggisfeslay', 'haggisironrc', 'haggisironck', 'haggisironfi', 'haggisironat', 'haggissneak', 'haggisirondf', 'haggisironst', 'haggisfewood', 'haggisfemine', 'haggisironma', 'haggisironra', 'haggisironhe', 'haggisironfm', 'haggisironag', 'haggisironfl', 'haggisfletch', 'haggisironcr', 'haggisfegem']);

/** True for a protected Iron Man account by its name alone, whatever the environment of the process. */
export function isProtectedIronmanName(account: string | undefined): boolean {
    return !!account && PROTECTED_IRONMAN_ACCOUNTS.has(account.trim().toLowerCase());
}

/**
 * The only entry script that may log a protected Iron Man account in to the live server: the Iron Man live-runner.
 * A pattern, not a path string: the release of a worker follows each path literal in its imports
 * (worker-release/closure.ts literalPaths), and every worker imports this module through its login.
 */
export const IRONMAN_LIVE_RUNNER_PATTERN = /(^|\/)scripts\/ironman-live-run\/live-runner\.ts$/;

/**
 * The account of the live-runner that started this process. live-runner.ts sets it before its first stage, and its
 * stage processes (run-module.ts, standalone route scripts, retry-safe-stop.ts) inherit it.
 */
export const IRONMAN_RUN_ACCOUNT_ENV = 'IRONMAN_RUN_ACCOUNT';

const normalPath = (path: string) => path.trim().replace(/\\/g, '/').toLowerCase();

/** True when the path (relative or absolute, either slash) names the Iron Man live-runner. */
export const isIronmanLiveRunner = (path: string | undefined): boolean => !!path && IRONMAN_LIVE_RUNNER_PATTERN.test(normalPath(path));

/** The entry script of this process: Bun.main. live-runner.ts replaces process.argv for its in-process steps. */
export function processEntry(): string {
    const main = (globalThis as { Bun?: { main?: string } }).Bun?.main;
    return main ?? process.argv[1] ?? '';
}

/**
 * The partners of the enabled Iron Man live-runner jobs of a swarm.json plan: each name after `--alt` or `--arrav-alt`,
 * lower case, with the Iron Man accounts whose job names it. A partner logs in only from the live-runner of such a job:
 * Fleet Brain gave live partner mmtha0205 a flax job one second after MoreHaggis named it, and the job's session held
 * the partner claim, so MoreHaggis stopped with "partner mmtha0205 needs a session recovery".
 */
export function ironmanPartners(plan: unknown): Map<string, string[]> {
    const out = new Map<string, string[]>();
    const jobs = (plan as { jobs?: unknown } | null | undefined)?.jobs;
    if (!Array.isArray(jobs)) return out;
    for (const job of jobs as { script?: unknown; enabled?: unknown; account?: unknown; args?: unknown }[]) {
        if (!job || job.enabled !== true || typeof job.script !== 'string' || !isIronmanLiveRunner(job.script) || !Array.isArray(job.args)) continue;
        const owner = typeof job.account === 'string' && job.account.trim() ? job.account.trim() : 'an Iron Man run';
        const args = job.args as unknown[];
        for (let i = 0; i < args.length - 1; i++) {
            const name = args[i + 1];
            if ((args[i] !== '--alt' && args[i] !== '--arrav-alt') || typeof name !== 'string' || !name.trim()) continue;
            const lower = name.trim().toLowerCase();
            if (PROTECTED_IRONMAN_ACCOUNTS.has(lower)) continue;
            const owners = out.get(lower) ?? [];
            if (!owners.includes(owner)) owners.push(owner);
            out.set(lower, owners);
        }
    }
    return out;
}

/**
 * Why this process must not log the account in to the live server, or null. A protected Iron Man account logs in only
 * from live-runner.ts or from a stage process of a live-runner of that same account. Every other path (a Fleet Brain
 * job, a fleet order, a session recovery, a pool host, a manual tool) is refused.
 */
export function ironmanLoginRefusal(
    account: string,
    opts: { entry?: string; env?: Readonly<Record<string, string | undefined>> } = {},
): string | null {
    if (!isProtectedIronmanName(account)) return null;
    if (isIronmanLiveRunner(opts.entry)) return null;
    const runAccount = opts.env?.[IRONMAN_RUN_ACCOUNT_ENV];
    if (runAccount && runAccount.trim().toLowerCase() === account.trim().toLowerCase()) return null;
    return `Iron Man account ${account.trim()} logs in only through the Iron Man live-runner, not ${opts.entry || 'an unknown entry'}`;
}

/**
 * The repair mark of a failed Iron Man stage: `--retry-repeat <stage>` in the live-runner job's args. A person adds it
 * after the fix passes on practice. A release change alone is not a repair: a deploy changes files that every stage
 * loads, so live HaggisIron plan-61-legends-quest logged in 3 times on 3 deploys with no repair. Each mark starts one
 * retry. After that retry, the mark is spent, and a new repair needs a new mark such as `<stage>:2`.
 */
export const RETRY_REPEAT_FLAG = '--retry-repeat';

/** The mark in `args` that names `stage` (`<stage>` or `<stage>:<suffix>`), or undefined. */
export function retryRepeatMark(args: readonly string[] | undefined, stage: string): string | undefined {
    if (!args) return undefined;
    for (let i = 0; i < args.length - 1; i++) {
        if (args[i] !== RETRY_REPEAT_FLAG) continue;
        const mark = args[i + 1]!;
        if (mark === stage || mark.startsWith(`${stage}:`)) return mark;
    }
    return undefined;
}

/** The mark to ask for after `spent`: `<stage>` first, then `<stage>:2`, `<stage>:3` and so on. */
export function nextRetryRepeatMark(stage: string, spent?: string): string {
    if (!spent) return stage;
    const n = /:(\d+)$/.exec(spent);
    return `${stage}:${n ? Number(n[1]) + 1 : 2}`;
}

/**
 * The live repair kinds (packages/fleet/src/live-repair.ts) of an end that a failed stage gives. Only a repair mark
 * starts such a stage again, never a release change. A run that failed after a death (`died`) names no stage, so any new
 * mark is its repair.
 */
export const FAILED_STAGE_KINDS: ReadonlySet<string> = new Set(['stage-failure', 'repeat-failure', 'died']);

/** The stage that a runner line names as failed: `PLAN_ROW_STEP_FAILED <stage>:`, `REPEAT_FAILURE <stage>:`, `Stage <stage> failed`, `Stopped before <stage>:`. */
export function failedStageOf(text: string | undefined): string | undefined {
    if (!text) return undefined;
    return /\b(?:PLAN_ROW_STEP_FAILED|REPEAT_FAILURE)\s+([\w.-]+):/.exec(text)?.[1]
        ?? /\bStage ([\w.-]+) failed\b/.exec(text)?.[1]
        ?? /\bStopped before ([\w.-]+):/.exec(text)?.[1];
}

/** The marks that `args` holds, in any stage. */
const allMarks = (args: readonly string[]): string[] =>
    args.flatMap((arg, i) => arg === RETRY_REPEAT_FLAG && i + 1 < args.length ? [args[i + 1]!] : []);

export type FailedStageVerdict = { act: 'hold'; why: string } | { act: 'resume'; mark: string };

/**
 * Whether the job of a failed-stage end starts again. The job resumes only when its args (`args`) hold a repair mark
 * for the failed stage (`--retry-repeat <stage>`) that the args of the ended run (`endArgs`) did not hold: the ended
 * run spent each mark it ran with. A release change is not a repair: live HaggisIron plan-61-legends-quest logged in on
 * 3 deploys in a row and failed each time (2 relogs). Undefined when the end is not a failed stage.
 */
export function failedStageVerdict(
    repair: { kind: string; why: string; stage?: string } | undefined,
    args: readonly string[],
    endArgs: readonly string[],
): FailedStageVerdict | undefined {
    const legacyStage = repair?.kind === 'unknown' ? failedStageOf(repair.why) : undefined;
    if (!repair || (!FAILED_STAGE_KINDS.has(repair.kind) && !legacyStage)) return undefined;
    const stage = repair.stage ?? legacyStage ?? failedStageOf(repair.why);
    if (!stage) {
        // An end with no stage name (LIVE_ANOMALY_ABORT, IRONMAN_LOST): any new mark is the repair.
        const spent = new Set(allMarks(endArgs)), mark = allMarks(args).find(m => !spent.has(m));
        return mark ? { act: 'resume', mark } : { act: 'hold', why: `${repair.kind} at an unnamed stage: a release change is not a repair; the job resumes when its args hold a new ${RETRY_REPEAT_FLAG} <stage> mark` };
    }
    const mark = retryRepeatMark(args, stage);
    if (!mark) {
        return { act: 'hold', why: `${repair.kind} at ${stage}: a release change is not a repair; the job resumes when its args hold ${RETRY_REPEAT_FLAG} ${stage} after the fix passes on practice` };
    }
    if (retryRepeatMark(endArgs, stage) === mark) {
        return { act: 'hold', why: `${repair.kind} at ${stage}: ${RETRY_REPEAT_FLAG} ${mark} is spent, because the run that failed ran with it; a new repair needs ${RETRY_REPEAT_FLAG} ${nextRetryRepeatMark(stage, mark)}` };
    }
    return { act: 'resume', mark };
}
