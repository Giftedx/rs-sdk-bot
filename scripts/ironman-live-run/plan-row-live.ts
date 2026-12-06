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
// The live watcher's graceful-abort flag stops a running step too: the module writes the account's stop file, which
// every openBot login reads each 25 ticks and then settles and logs out (packages/core/src/bot/open.ts), and removes
// that stop file once the child exits. A stop file that was there before the step is the owner's and stays.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseStep } from '../../packages/core/src/chain-step';
import type { Session } from '../../packages/core/src/inprocess';
import { serverFromEnv } from '../../packages/core/src/bot';
import { isLocalServer } from '../../packages/core/src/localserver';
import { liveStopFile, resolveBotEnvPath, simStopFile, statusDirForServer } from '../../packages/core/src/practice-paths';
import { questFlags } from '../../packages/core/src/quest-status';
import { runDirectChild } from '../../packages/core/src/run-child';
import { WORLD_TICK_MS, shouldWaitOffline } from '../../packages/core/src/wait-offline';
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

/**
 * Whether a step's result passes. A step that trains a skill also passes when its worker refuses with the skill
 * already at the target: with no status row the step runs, and an earlier row can reach its level (wc-3t-draynor's burn
 * reaches Firemaking 99, and fm-willows then answered "refused: already at target" on all seeds, route run 47674117973).
 */
export const stepResultOk = (step: Pick<RowStep, 'trains'> | null, result: string): boolean =>
    /^RESULT ok(?: |$)/.test(result) || (!!step?.trains && /^RESULT fail .*refused:? already at target/.test(result));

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
 * With no status view the balance is unknown, so no farm runs and the row's own steps check their coins: an account
 * with no status file yet (a route chain segment logs in under a new bench name) is not an account with no coins.
 */
export function coinFarmStep(cost: number, view: AccountView | null): { text: string; short: number } | { error: string } | null {
    if (cost <= 0 || !view) return null;
    const short = cost - view.coins;
    if (short <= 0) return null;
    if ((view.skills.Thieving ?? 0) < XP_99) return { error: `row needs ${short} more coins and Thieving is below 99` };
    return { text: `scripts/aio-skiller.ts thieving knights TICKS=${Math.ceil(short / KNIGHT_COINS_PER_TICK)}`, short };
}

/** The account's status file: the practice or the live folder, by the SERVER line of its bot.env (as openBot picks). */
const serverOf = (account: string): string | undefined => {
    try { return serverFromEnv(readFileSync(resolveBotEnvPath(account), 'utf8')); } catch { return undefined; }
};

export function statusFileFor(account: string): string {
    return resolve(statusDirForServer(serverOf(account) ?? ''), `${account}.json`);
}

/** The stop files openBot reads for `account`: the practice or the live one, and both when no bot.env names a server. */
export function stopFilesFor(account: string): string[] {
    const server = serverOf(account);
    if (server === undefined) return [simStopFile(account), liveStopFile(account)];
    return [isLocalServer(server) ? simStopFile(account) : liveStopFile(account)];
}

/** Waits `ms` with no login; an abort ends the wait early (checked each second). */
export async function sleepOffline(ms: number, aborted: () => boolean, stepMs = 1000): Promise<void> {
    const end = Date.now() + ms;
    while (Date.now() < end && !aborted()) await Bun.sleep(Math.min(stepMs, end - Date.now()));
}

/**
 * Watches `flag` while a child step runs. When the flag appears, writes each stop file that is not there yet, so the
 * child's openBot login settles and logs out. `poll()` runs one check; `end()` stops the watch, removes only the stop
 * files the watch wrote, and says whether it wrote any.
 */
export function abortWatch(flag: string, stopFiles: readonly string[], reason: string, everyMs = 2000) {
    const wrote: string[] = [];
    const poll = () => {
        if (wrote.length || !existsSync(flag)) return;
        for (const f of stopFiles) {
            if (existsSync(f)) continue;
            mkdirSync(dirname(f), { recursive: true });
            writeFileSync(f, `${reason}\n`);
            wrote.push(f);
        }
        if (!wrote.length) wrote.push('');
    };
    const timer = everyMs > 0 ? setInterval(poll, everyMs) : undefined;
    return {
        poll,
        end(): boolean {
            if (timer) clearInterval(timer);
            for (const f of wrote) if (f) rmSync(f, { force: true });
            return wrote.length > 0;
        },
    };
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
    const abortIfFlagged = () => {
        if (existsSync(ABORT_FLAG)) throw new Error(`LIVE_ANOMALY_ABORT: ${readFileSync(ABORT_FLAG, 'utf8').trim() || 'graceful abort flag present'}`);
    };
    const runOnce = async (text: string): Promise<string> => {
        abortIfFlagged();
        const st = parseStep(text);
        const watch = abortWatch(ABORT_FLAG, stopFilesFor(ctx.account), `plan-row-live: graceful abort during ${stage.id}`);
        try {
            return await runDirectChild([st.script, ctx.account, ...st.args], { ...process.env, ...st.env });
        } finally {
            if (watch.end()) console.log(`PLAN_ROW_ABORT ${JSON.stringify({ stage: stage.id, step: text })}`);
        }
    };
    const runStep = async (text: string, step: RowStep | null = null) => {
        let result = await runOnce(text);
        // A worker that must wait for a restock or a respawn asks for the wait logged out (core/src/wait-offline.ts).
        for (let reruns = 0, wait = shouldWaitOffline(result, 0); wait !== null; wait = shouldWaitOffline(result, ++reruns)) {
            abortIfFlagged();
            console.log(`PLAN_ROW_WAIT_OFFLINE ${JSON.stringify({ stage: stage.id, step: text, ticks: wait, rerun: reruns + 1 })}`);
            await sleepOffline(wait * WORLD_TICK_MS, () => existsSync(ABORT_FLAG));
            result = await runOnce(text);
        }
        abortIfFlagged();
        console.log(`PLAN_ROW_STEP ${JSON.stringify({ stage: stage.id, step: text, result: result.slice(0, 200) })}`);
        if (!stepResultOk(step, result)) throw new Error(`PLAN_ROW_STEP_FAILED ${stage.id}: ${text}: ${result.slice(0, 200)}`);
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
        await runStep(step.text, step);
    }
    console.log(`PLAN_ROW_DONE ${JSON.stringify({ stage: stage.id, ran, skipped })}`);
    // One login reads the state for the receipt; run-module.ts settles it.
    const s = await ctx.openBot(ctx.account);
    await waitForJournal(s, 25);
}

export default run;
