// Plays one row of the planner's optimized order (plan-stages.ts) as a run-module.ts stage module:
//   bun scripts/ironman-live-run/run-module.ts --script scripts/ironman-live-run/plan-row-live.ts --account <name> --row <id>
// The row's chain steps run one after another, each as its own child process with its own login and logout
// (packages/core/src/run-child.ts runDirectChild, the output at column 0 so its LEDGER and RESULT lines reach the
// live-runner telemetry). Then the module logs in once more, so run-module.ts prints STAGE_STATE and the receipt from
// the game state.
//
// Before each step the module reads the account's status file (packages/core/src/status.ts, written by every login).
// A step whose quest is complete, or whose trained skill is already at the step's level, is skipped: no stage trains a
// skill past its planner target or past 99. A row that spends coins first farms only the shortfall, at the planner's
// knight rate, and only once Thieving is at 99 (thieve-knights). A gap row stops the run before any login.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseStep } from '../../packages/core/src/chain-step';
import type { Session } from '../../packages/core/src/inprocess';
import { serverFromEnv } from '../../packages/core/src/bot/rules';
import { resolveBotEnvPath, statusDirForServer } from '../../packages/core/src/practice-paths';
import { questFlags } from '../../packages/core/src/quest-status';
import { runDirectChild } from '../../packages/core/src/run-child';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import type { RunnerContext } from '../ironman-live-test/runner';
import { planRowInfo, planStageForRow, type RowStep } from './plan-stages';
import { XP_99 } from './stage-receipt';

/** The account as its status file last saw it. */
export interface AccountView {
    skills: Record<string, number>;
    completeQuests: Set<string>;
    /** Coins in the pack and in the last observed bank. */
    coins: number;
}

/** Coins a tick at the Ardougne knights (planner thieve-knights coins.perTick, research/goldfarm.md). */
export const KNIGHT_COINS_PER_TICK = 11.95;
const COINS = 'coins';

export function parseStatusView(raw: unknown, account: string): AccountView | null {
    const row = raw as { name?: unknown; skills?: unknown; quests?: unknown; inventory?: unknown; bank?: unknown } | null;
    if (!row || typeof row.name !== 'string' || row.name.toLowerCase() !== account.toLowerCase()) return null;
    const skills: Record<string, number> = {};
    for (const k of Array.isArray(row.skills) ? row.skills : []) {
        const s = k as { name?: unknown; xp?: unknown };
        if (typeof s.name === 'string' && typeof s.xp === 'number') skills[s.name] = s.xp;
    }
    const completeQuests = new Set<string>();
    for (const q of Array.isArray(row.quests) ? row.quests : []) {
        const f = q as { name?: unknown; state?: unknown };
        if (typeof f.name === 'string' && f.state === 'complete') completeQuests.add(f.name.toLowerCase());
    }
    let coins = 0;
    for (const list of [row.inventory, row.bank]) {
        for (const i of Array.isArray(list) ? list : []) {
            const it = i as { name?: unknown; count?: unknown };
            if (typeof it.name === 'string' && it.name.toLowerCase() === COINS && typeof it.count === 'number') coins += it.count;
        }
    }
    return { skills, completeQuests, coins };
}

/** Whether a row step runs, from the account's last status. With no status (a new account) every step runs. */
export function stepDecision(step: RowStep, view: AccountView | null): { run: boolean; why: string } {
    if (!view) return { run: true, why: 'no status row' };
    if (step.quest && view.completeQuests.has(step.quest.toLowerCase())) return { run: false, why: `${step.quest} complete` };
    if (step.trains) {
        const xp = view.skills[step.trains.skill] ?? 0;
        const need = Math.min(xpForLevel(step.trains.level), XP_99);
        if (xp >= need) return { run: false, why: `${step.trains.skill} ${xp} XP >= level ${step.trains.level} (${need})` };
    }
    return { run: true, why: 'outputs not met' };
}

/**
 * The knight-farm step for a row's coin cost, or null when the account holds enough. It runs for the shortfall at the
 * planner's rate, rounded up, and only with Thieving at 99, so the farm trains no Thieving and stops at the need.
 */
export function coinFarmStep(cost: number, view: AccountView | null): { text: string; short: number } | { error: string } | null {
    if (cost <= 0) return null;
    const short = cost - (view?.coins ?? 0);
    if (short <= 0) return null;
    if ((view?.skills.Thieving ?? 0) < XP_99) return { error: `row needs ${short} more coins and Thieving is below 99` };
    return { text: `scripts/aio-skiller.ts thieving knights TICKS=${Math.ceil(short / KNIGHT_COINS_PER_TICK)}`, short };
}

/** The account's status file: the practice or the live folder, by the SERVER line of its bot.env (as openBot picks). */
export function statusFileFor(account: string): string {
    let server = '';
    try { server = serverFromEnv(readFileSync(resolveBotEnvPath(account), 'utf8')); } catch { /* no bot.env: the practice server */ }
    return resolve(statusDirForServer(server), `${account}.json`);
}

const flag = (args: readonly string[], name: string) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
};

const ROOT = resolve(import.meta.dir, '..', '..');
const ABORT_FLAG = resolve(ROOT, '.practice', 'ironman-live-run', 'graceful-abort.flag');

async function waitForJournal(s: Session, maxTicks: number): Promise<void> {
    const ready = () => (questFlags((s as { client?: unknown }).client) ?? []).some(q => q.state !== 'unknown');
    if (ready()) return;
    await new Promise<void>(done => {
        let n = 0;
        const off = s.onTick(() => {
            if (ready() || ++n >= maxTicks) { off(); done(); }
        });
    });
}

export async function run(ctx: RunnerContext): Promise<void> {
    const row = flag(process.argv, '--row');
    if (!row) throw new Error('plan-row-live.ts needs --row <planner row id>');
    const stage = planStageForRow(row);
    const info = stage ? planRowInfo(stage.id) : undefined;
    if (!stage || !info) throw new Error(`PLAN_ROW_UNKNOWN ${row}: not a row of the planner's optimized order`);
    if ('gap' in info.spec) throw new Error(`PLAN_ROW_GAP ${stage.id}: ${info.spec.gap}`);

    const statusPath = statusFileFor(ctx.account);
    const view = (): AccountView | null => {
        if (!existsSync(statusPath)) return null;
        try { return parseStatusView(JSON.parse(readFileSync(statusPath, 'utf8')), ctx.account); } catch { return null; }
    };
    const runStep = async (text: string) => {
        if (existsSync(ABORT_FLAG)) throw new Error(`LIVE_ANOMALY_ABORT: ${readFileSync(ABORT_FLAG, 'utf8').trim() || 'graceful abort flag present'}`);
        const st = parseStep(text);
        const result = await runDirectChild([st.script, ctx.account, ...st.args], { ...process.env, ...st.env });
        console.log(`PLAN_ROW_STEP ${JSON.stringify({ stage: stage.id, step: text, result: result.slice(0, 200) })}`);
        if (!/^RESULT ok(?: |$)/.test(result)) throw new Error(`PLAN_ROW_STEP_FAILED ${stage.id}: ${text}: ${result.slice(0, 200)}`);
    };

    console.log(`PLAN_ROW_START ${JSON.stringify({ stage: stage.id, row, evidence: info.spec.evidence, steps: info.spec.steps.length })}`);
    const farm = coinFarmStep(info.coinCost, view());
    if (farm && 'error' in farm) throw new Error(`PLAN_ROW_COINS ${stage.id}: ${farm.error}`);
    if (farm) {
        console.log(`PLAN_ROW_FARM ${JSON.stringify({ stage: stage.id, cost: info.coinCost, short: farm.short, step: farm.text })}`);
        await runStep(farm.text);
    }
    let ran = 0, skipped = 0;
    for (const step of info.spec.steps) {
        const d = stepDecision(step, view());
        if (!d.run) {
            skipped++;
            console.log(`PLAN_ROW_SKIP ${JSON.stringify({ stage: stage.id, step: step.text, why: d.why })}`);
            continue;
        }
        ran++;
        await runStep(step.text);
    }
    console.log(`PLAN_ROW_DONE ${JSON.stringify({ stage: stage.id, ran, skipped })}`);
    // One login reads the state for the receipt; run-module.ts settles it.
    const s = await ctx.openBot(ctx.account);
    await waitForJournal(s, 25);
}

export default run;
