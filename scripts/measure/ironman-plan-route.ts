// The practice route of the next strict Ironman run's stage plan (scripts/ironman-live-run/plan-stages.ts): the planner
// rows in the planner's optimized order, from a new account, with one segment for each login of the live runner. Each
// segment runs the rows' live stage modules through run-module.ts on the practice bench engine in one session, as the
// live runner carries a session across rows, and passes only on the stage receipt of each row. So the chain proves the
// live stages and their session edges, not a copy of their workers. The route ends before the first gap row: no worker
// plays that row yet, and a later segment would start from a state the plan never reaches.
// route-cases.ts makes the route from these segments; this file imports nothing from it (package-dag.test.ts forbids
// the cycle), so a segment here has the fields of its RouteSegment type that the route uses.
import type { PracticeSave } from '../../packages/core/src/player-save';
import { sessionGroups } from '../ironman-live-run/session-plan';
import type { StageDef } from '../ironman-live-run/stage-receipt';
import { cutPassed, dropsPassed } from './cut-row';
import { PLAN_ROW_SCRIPT, STAGED_HELPER, assertStageGuards, assertStageProfile, planGaps, planRowInfo, planStages, stageProfile } from '../ironman-live-run/plan-stages';

export interface PlanRouteSegment {
    id: string;
    // The plan rows the segment plays in one login, in order: its id is the first.
    rows: string[];
    script: string;
    args: string[];
    pass: (stdout: string) => boolean;
    finished?: (stdout: string) => boolean;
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

// The partner names of a session's partner rows, in order: <account>p, then <account>q.
export const PARTNER_SUFFIXES = ['p', 'q'] as const;
const flagValue = (args: readonly string[], flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };

/** The lines of an account that left a fight for its life. A route that holds one is not green. */
const ESCAPE = /^(?:HP_FLOOR (?:escape|dead|stop) |EVENT flee_guard flee )/m;
/** The own account died. The rows can recover from it, but the route is not green. */
const DEATH = /^DEATH at=/m;

/**
 * The STAGE_RECEIPT line run-module.ts printed for `stage` passed. Each child login logs out on its own line.
 * With `escapes` an escape or a death that the rows recovered from is no fault: the chain can go on from the end save.
 */
export function planReceiptPassed(stdout: string, stage: string, expected: readonly string[] = [stage], opts: { staged?: boolean; eligible?: boolean; escapes?: boolean } = {}): boolean {
    const headers = stdout.match(/^IRONMAN_STAGE_GUARDS .*$/gm) ?? [];
    const logouts = stdout.match(/^LOGOUT .+$/gm) ?? [];
    if (headers.length !== 1 || !logouts.length || logouts.some(line => !/^LOGOUT( logged-out)+$/.test(line.trim()))) return false;
    if (/^WARN logout did not complete/m.test(stdout) || (!opts.escapes && ESCAPE.test(stdout))) return false;
    const lines = stdout.match(/^(?:PLAN_ROW_DONE|STAGE_RECEIPT) .*$/gm) ?? [];
    if (!expected.length || lines.length !== expected.length * 2) return false;
    try {
        assertStageGuards(JSON.parse(headers[0]!.slice('IRONMAN_STAGE_GUARDS '.length)));
        const stages = new Map(planStages().map(s => [s.id, s]));
        return expected.every((id, i) => {
            const def = stages.get(id);
            const done = lines[2 * i]!, receipt = lines[2 * i + 1]!;
            if (!def || !done.startsWith('PLAN_ROW_DONE ') || !receipt.startsWith('STAGE_RECEIPT ')) return false;
            const row = JSON.parse(done.slice('PLAN_ROW_DONE '.length));
            if (row.stage !== id || !Number.isSafeInteger(row.ran) || row.ran < 0 ||
                !Number.isSafeInteger(row.workers) || row.workers < row.ran) return false;
            // A probe may opt into status protection independently of the full public route.
            const profile = stageProfile(def, {
                IRONMAN_ELIGIBLE: opts.eligible ? '1' : row.profile.IRONMAN_ELIGIBLE,
                ARRAV_HELPER_READY: opts.staged ? '1' : undefined,
                HERO_HELPER_ASSIST: opts.staged ? '1' : undefined,
            });
            assertStageProfile(profile, row.profile, id);
            const r = JSON.parse(receipt.slice('STAGE_RECEIPT '.length));
            return r.stage === id && r.pass === true && r.evaluation?.pass === true;
        });
    } catch {
        return false;
    }
}

// Rows that train a skill to 99 run longest; the rest are quests of a few hundred to a few thousand ticks.
const timeoutFor = (row: string) => (planRowInfo(row)?.train?.level === 99 ? 2_400_000 : 1_200_000);

/**
 * How a chain plays the plan rows. By default each segment is one login of the live runner (session-plan.ts
 * sessionGroups): one runner invocation from `from` (or the start) to `to` (or the first gap row), so a chain proof
 * plays the session edges of the live run. `perRow` gives one segment and one login for each row: the independent
 * stage audit and the stage probe of route-chain.ts replay single rows. `staged` gives the partner rows the staged
 * partner presets of the session rehearsal. `cut` plays each row in two entries with a logout or a crash at `tick` between
 * them (cut-row.ts), for the stage probe. `drops` plays each login of a chain with lost connections at random ticks
 * (cut-row.ts --drops, PRACTICE_DROPS): a row that failed and passed in its second entry leaves the chain not green.
 */
export type PlanRouteOptions = { perRow?: boolean; staged?: boolean; from?: string; to?: string; cut?: RowCut; drops?: string };
/** `live`: the failed tries of this live account in place of one cut (cut-row.ts --cut-live). */
export type RowCut = { tick: number; tasks: number; crash?: true; live?: string; /** The account dies at `tick` (cut-row.ts --cut-die). */ die?: true; /** cut-row.ts --die-how */ how?: string };

/** The cut of route-chain.ts --cut-tick, --cut-crash and --cut-tasks, which its bench child reads from the environment. */
export function rowCutOf(env: Readonly<Record<string, string | undefined>>): RowCut | undefined {
    if (env.PRACTICE_CUT_LIVE) return { tick: 0, tasks: 0, live: env.PRACTICE_CUT_LIVE };
    if (!env.PRACTICE_CUT_TICK) return undefined;
    const cut: RowCut = { tick: Number(env.PRACTICE_CUT_TICK), tasks: Number(env.PRACTICE_CUT_TASKS || 0), ...(env.PRACTICE_CUT_CRASH === '1' ? { crash: true } : {}), ...(env.PRACTICE_CUT_DIE ? { die: true } : {}), ...(env.PRACTICE_CUT_DIE && env.PRACTICE_CUT_DIE !== '1' ? { how: env.PRACTICE_CUT_DIE } : {}) };
    if (!Number.isSafeInteger(cut.tick) || cut.tick < 1 || !Number.isSafeInteger(cut.tasks) || cut.tasks < 0) throw new Error('Invalid practice cut');
    return cut;
}

function cutSegment(seg: PlanRouteSegment, cut: RowCut): PlanRouteSegment {
    const { checkSaves, ...rest } = seg;
    return {
        ...rest,
        script: 'scripts/measure/cut-row.ts',
        args: cut.live ? ['--cut-live', cut.live, ...seg.args] : ['--cut-tick', String(cut.tick), ...(cut.crash ? ['--cut-crash'] : []), ...(cut.die ? ['--cut-die'] : []), ...(cut.how ? ['--die-how', cut.how] : []), ...(cut.tasks ? ['--cut-tasks', String(cut.tasks)] : []), ...seg.args],
        // The death is the cut itself, so its line is no fault of the row.
        pass: s => cutPassed(s, cut.tasks, cut.die ? seg.finished ?? seg.pass : seg.pass, !!cut.live || !!cut.die),
        // A second entry that ends after its Slayer tasks leaves the row open.
        ...(checkSaves && !cut.tasks ? { checkSaves } : {}),
    };
}

function dropSegment(seg: PlanRouteSegment, drops: string): PlanRouteSegment {
    return { ...seg, script: 'scripts/measure/cut-row.ts', args: ['--drops', drops, ...seg.args], pass: s => dropsPassed(s, seg.pass) };
}

export function planRouteSegments(opts: PlanRouteOptions = {}): PlanRouteSegment[] {
    const { perRow = false, staged = false } = opts;
    const proof = { staged, eligible: staged && !perRow && !!(process.env.IRONMAN_PUBLIC_PLAN || process.env.IRONMAN_PLAN_ACCOUNT) };
    const firstGap = planGaps()[0]?.stage;
    const segments: PlanRouteSegment[] = [];
    const stages: StageDef[] = [];
    for (const stage of planStages()) {
        if (stage.id === firstGap) break;
        stages.push(stage);
        const row = stage.args![1]!;
        const spec = planRowInfo(stage.id)?.spec;
        const checkSaves = spec && 'steps' in spec ? spec.checkSaves : undefined;
        const partner = STAGED_HELPER[row];
        const companions = staged && partner ? [{suffix:'p',preset:partner}] : stage.needsAlt ? PLAN_ROW_COMPANIONS[row] : undefined;
        if (stage.needsAlt && !companions) throw new Error(`plan row ${row} needs a partner account and PLAN_ROW_COMPANIONS has none`);
        segments.push({
            id: row,
            rows: [row],
            script: 'scripts/ironman-live-run/run-module.ts',
            args: ['--script', PLAN_ROW_SCRIPT, '--row', row, ...(staged && partner ? ['--staged-helper', partner] : [])],
            pass: s => !DEATH.test(s) && planReceiptPassed(s, stage.id, [stage.id], proof),
            finished: s => planReceiptPassed(s, stage.id, [stage.id], { ...proof, escapes: true }),
            ...(checkSaves ? { checkSaves } : {}),
            timeoutMs: timeoutFor(stage.id),
            goal: `planner row ${row}: its stage receipt passes (${JSON.stringify(stage.outputs)})`,
            ...(companions ? { companions } : {}),
        });
        if (row === opts.to) break;
    }
    const rowIndex = (row: string | undefined, flag: string) => {
        if (row === undefined) return -1;
        const i = segments.findIndex(s => s.id === row);
        if (i < 0) throw new Error(`${flag} ${row} is no plan row of the span before the first gap row`);
        return i;
    };
    if (opts.to !== undefined) rowIndex(opts.to, '--to');
    const from = rowIndex(opts.from, '--from');
    if (perRow) return opts.cut ? segments.map(s => cutSegment(s, opts.cut!)) : segments;
    const byRow = new Map(segments.map(s => [s.id, s]));
    const logins: PlanRouteSegment[] = sessionGroups(stages, from > 0 ? [stages[from]!.id] : []).map((group): PlanRouteSegment => {
        const rows = group.map(s => byRow.get(s.args![1]!)!);
        const first = rows[0]!;
        if (rows.length === 1) return first;
        const ids = group.map(s => s.id);
        // A session that carries the main through partner rows (session-plan.ts canShareLiveSession) brings a partner
        // for each, with its own name: run-module.ts practiceSession passes it as the row's --alt, as the live runner does.
        const partners = rows.filter(r => r.companions?.length);
        if (partners.length > PARTNER_SUFFIXES.length) throw new Error(`session ${first.id} has more partner rows than names`);
        const companions = partners.flatMap((r, i) => {
            if (r.companions!.length !== 1) throw new Error(`plan row ${r.id} needs one partner`);
            return [{ ...r.companions![0]!, suffix: PARTNER_SUFFIXES[i]! }];
        });
        const helpers = partners.map(r => flagValue(r.args, '--staged-helper')).filter((h): h is string => !!h);
        // Intermediate save checks run against the engine's /save snapshot at each receipt.
        return {
            id: first.id, rows: rows.map(r => r.id), script: first.script,
            args: [...first.args.slice(0, 4), '--session-end', rows.at(-1)!.id,
                ...(partners.length ? ['--partners', partners.map((r, i) => `${r.id}=${PARTNER_SUFFIXES[i]}`).join(',')] : []),
                ...(helpers.length ? ['--staged-helper', helpers.join(',')] : [])],
            ...(companions.length ? { companions } : {}),
            pass: stdout => !DEATH.test(stdout) && planReceiptPassed(stdout, ids.at(-1)!, ids, proof),
            finished: stdout => planReceiptPassed(stdout, ids.at(-1)!, ids, { ...proof, escapes: true }),
            goal: rows.map(r => r.goal).join(' / '),
            timeoutMs: rows.reduce((n, r) => n + r.timeoutMs, 0),
        };
    });
    return opts.drops ? logins.map(l => dropSegment(l, opts.drops!)) : logins;
}
