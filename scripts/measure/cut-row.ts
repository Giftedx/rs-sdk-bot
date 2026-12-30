// Plays one plan row in two entries, as a live stop does. The first entry logs out at logged-in tick n of the row. A new
// process then enters the row again. The practice bench runs this script in place of run-module.ts
// (route-chain.ts --probe <row> --cut-tick <n>), so both entries have one world, one account, its save, its status row,
// its provision file and its shop marks, as two live entries have.
//
// Usage: bun scripts/measure/cut-row.ts <bench account> --cut-tick <n> [--cut-crash] [--cut-tasks <k>] [--cut-gap <ticks>] <run-module arguments>
//   --cut-tick   the first entry raises the abort flag at this logged-in tick (live-flags.ts abortFlagPath): the flag
//                of the live anomaly watch, with the words of a planned stop. It settles and logs out as a stop file does
//   --cut-crash  the first entry kills its own process at the cut tick, as a power cut does: no settle and no logout. The
//                character stands alone in the world until the engine takes it out, and those ticks count on the clock
//   --cut-tasks  the second entry ends after k Slayer tasks: slayer-99 has no task cap of its own
//   --cut-gap    world ticks with nobody logged in between the entries (default CUT_GAP_TICKS)
//        bun scripts/measure/cut-row.ts <bench account> --cut-live <live account>[@<percent>] <run-module arguments>
//   --cut-live   the failed tries of the live account in this row (live-goods.ts LiveTries): each stop at its live tick,
//                with its live gap, and each attack of another player (live-attack.ts). An entry that ends after an attack
//                is entered again, as live. <percent> moves the ticks for a row that practice ends before its first stop
//        bun scripts/measure/cut-row.ts <bench account> --drops <seed>[:<ticks>]|<tick>+<ticks alone>,... <run-module arguments>
//   --drops      lost connections at random ticks of the logged-in clock, one per <ticks> on average (default: the rate of
//                the live runs), each with the gap of a live one. The arguments can name several rows in one login
//                (--session-end), as in a whole route: route-chain.ts --set PRACTICE_DROPS=<seed>[:<ticks>]. The next entry
//                starts with the row that the drop stopped. A row that fails is entered once more. ROUTE_DROP names each.
//                <row>@<tick> in that list is a death of --cut-die at this logged-in tick of the row, one in a route. The rows
//                after it play with what the death left. ROUTE_DIED has the place and the goods held there
//        bun scripts/measure/cut-row.ts <bench account> --cut-tick <n> --cut-die <run-module arguments>
//   --cut-die    the account dies at the cut tick: one lethal hit, and the server's own death script takes the goods
//                (POST /die/<account> of save-endpoint.ts). The row goes on as it does live, and an entry that fails is
//                entered again, up to DIE_AGAIN times, but not one that a death ended. ROW_DIED has the place, the goods held there and the goods owned at the end
//   --die-how    again:<n>: a second death n ticks after the first one, which ends the entry. player: another player kills the
//                account, at its first tick in the Wilderness from the cut tick on (SIM_LIVE_CROWD=1). stuck: the item recovery of
//                the first entry never ends, so the stop limit logs the account out. hit:<n>: no death, one hit that leaves n Hitpoints
// ROW_TRIES names the stops that were played and how each attack ended.
// The lines of the first entry have the prefix `CUT1| `, so the stage receipt check reads the second entry alone. Two
// kinds keep their form for the bench: START, which it compares with the tile of the start save, and LEDGER, which it
// adds up over both entries.
// It runs in lockstep practice only.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { Session } from '../../packages/core/src/inprocess';
import type { PracticeShops } from '../../packages/core/src/shop-memory';
import { PLANNED_STOP } from '../../packages/core/src/stop-hold';
import type { AttackRun } from '../../packages/practice/src/live-attack';
import { shelfRandom } from '../../packages/practice/src/live-shelves';
import { abortFlagPath } from '../ironman-live-run/live-flags';
import { isTransientStageFailure } from '../ironman-live-run/stage-receipt';
import { ownedOfSave, type LiveStages, type LiveStop, type LiveTries } from './live-goods';

const root = resolve(import.meta.dir, '..', '..');
const RUN_MODULE = 'scripts/ironman-live-run/run-module.ts';
const FIRST = '--first-entry';
/** The controller enters a failed row again. */
const DIE_AGAIN = 2;

/**
 * True when a death ended the entry of a row (row-death.ts endStepDeath), or when a step of a row with a death failed for good.
 * Live enters such a row again only with a repair mark (fleet live-repair.ts, `died` and `stage-failure`), so the play stops there too.
 * A planned hit gives no death line, so there each failed step ends the play. A planned second death and a planned killer end the entry by design, and those plays show what the row does after the mark.
 */
export const endedByDeath = (lines: readonly string[], how?: DieHow): boolean =>
    how?.kind !== 'again' && how?.kind !== 'player' && (how?.kind === 'hit' && lines.some(l => /^RESULT fail Error: PLAN_ROW_STEP_FAILED /.test(l)) && !isTransientStageFailure(1, lines.join('\n'))
        || lines.some(l => /^DEATH row \{.*"end":"died"/.test(l))
        || lines.some(l => /^DEATH row \{.*"end":"failed","why":"PLAN_ROW_STEP_FAILED /.test(l)) && !isTransientStageFailure(1, lines.join('\n')));

/** The median live gap between a stop and the next entry is 0.8 minutes: 120 ticks of 400 ms. */
export const CUT_GAP_TICKS = 120;

/**
 * The engine takes out an account with a dead client 500 ticks after its last packet, or 1,000 ticks after it when a fight
 * holds the logout (World.ts TIMEOUT_NO_CONNECTION, TIMEOUT_NO_RESPONSE). A death or a teleport in progress adds a few.
 */
export const CRASH_STAND_MAX_TICKS = 1_200;

/**
 * The status row that a crash leaves behind is at most 12 ticks old live. In lockstep a row is written each 1,000 ticks and
 * on this wall-clock heartbeat (status.ts statusHeartbeatMs), and a lockstep tick takes 2 to 4 ms.
 */
const CRASH_STATUS_MS = 25;

export interface CutArgs { account: string; tick: number; crash: boolean; die: boolean; how?: DieHow; tasks: number; gap: number; first: boolean; live?: { account: string; percent: number }; drops?: DropRule; module: string[] }

export type DieHow = { kind: 'again'; ticks: number } | { kind: 'player' } | { kind: 'stuck' } | { kind: 'gone' } | { kind: 'hit'; leave: number };
export function dieHow(text: string): DieHow {
    const m = /^(?:(player|stuck|gone)|again:([1-9]\d{0,5})|hit:([1-9]\d?))$/.exec(text);
    if (!m) throw Error('--die-how takes again:<ticks>, hit:<hitpoints>, player, gone or stuck');
    if (m[3]) return { kind: 'hit', leave: Number(m[3]) };
    return m[2] ? { kind: 'again', ticks: Number(m[2]) } : { kind: m[1] as 'player' | 'stuck' | 'gone' };
}

/** Reads the arguments, and refuses every run that is not a lockstep bench of one bench account. */
export function parseCutArgs(argv: readonly string[], env: Readonly<Record<string, string | undefined>> = process.env): CutArgs {
    const args = [...argv];
    const account = args.shift() ?? '';
    const take = (flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
    const has = (flag: string) => { const i = args.indexOf(flag); if (i >= 0) args.splice(i, 1); return i >= 0; };
    const first = has(FIRST), crash = has('--cut-crash'), die = has('--cut-die'), how = take('--die-how');
    const tick = Number(take('--cut-tick')), tasks = Number(take('--cut-tasks') ?? 0), gap = Number(take('--cut-gap') ?? CUT_GAP_TICKS);
    const live = /^(\w{1,12})(?:@(\d{1,3}))?$/.exec(take('--cut-live') ?? '');
    const text = take('--drops'), drops = text === undefined ? undefined : dropRule(text);
    const port = Number(env.BENCH_SNAPSHOT_PORT);
    if (env.SIM_LOCKSTEP !== '1' || !/^aiob[a-z0-9_]+$/.test(account) || !env.BENCH_START_SAVE ||
        !Number.isInteger(port) || port < 1 || port > 65535) throw Error('A row cut requires a local lockstep bench account');
    if (!live && (!drops || first) && (!Number.isSafeInteger(tick) || tick < 1)) throw Error('A row cut needs --cut-tick <logged-in tick of the row>');
    if (!Number.isSafeInteger(tasks) || tasks < 0 || !Number.isSafeInteger(gap) || gap < 1 || gap > 3000) throw Error('Invalid --cut-tasks or --cut-gap');
    if (!args.includes('--row')) throw Error('A row cut needs the --row argument of run-module.ts');
    if (die && (live || crash || tasks)) throw Error('--cut-die takes --cut-tick alone');
    if (how !== undefined && !die && !first) throw Error('--die-how needs --cut-die');
    return { account, tick, crash, die, ...(how === undefined ? {} : { how: dieHow(how) }), tasks, gap, first, ...(live ? { live: { account: live[1]!, percent: Number(live[2] ?? 100) } } : {}), ...(drops ? { drops } : {}), module: args };
}

/** Lost connections of a practice route: the seed of their ticks and the mean logged-in ticks between two of them, or the drops by name. */
export interface DropRule { seed: number; every?: number; named?: { at: number; gap: number }[]; /** The account dies once, at this logged-in tick of the row. */ die?: { row: string; tick: number } }
/** Reads `<seed>[:<ticks>]`, or `<tick>+<ticks alone>` for each drop and `<row>@<tick>` for one death: `3364+31,slayer-99@4000,90000+655`. */
export function dropRule(text: string): DropRule {
    const parts = text.split(','), deaths = parts.map(t => /^([a-z][a-z0-9-]*)@(\d{1,6})$/.exec(t)).filter(d => d !== null);
    const named = parts.filter(t => !t.includes('@')).map(t => /^(\d{1,6})\+(\d{1,4})$/.exec(t)).map(d => ({ at: Number(d?.[1]), gap: Number(d?.[2]) }));
    const die = deaths[0] && { row: deaths[0][1]!, tick: Number(deaths[0][2]) };
    if (deaths.length < 2 && deaths.length + named.length === parts.length && die?.tick !== 0 && named.every((d, i) => d.gap > 0 && d.at > (named[i - 1]?.at ?? 0))) return { seed: 0, named, ...(die ? { die } : {}) };
    const m = /^(\d{1,6})(?::(\d{3,7}))?$/.exec(text);
    if (!m) throw Error(`Expected <seed>[:<mean ticks between two drops, 100 or more>] or <tick>+<ticks alone>,... in order and at most one <row>@<tick>, not ${text}`);
    return { seed: Number(m[1]), ...(m[2] ? { every: Number(m[2]) } : {}) };
}

/** The lost connections of the recorded live runs: the logged-in ticks for each one, and the ticks that nobody was logged in after it. */
export function liveDropRate(runs: LiveStages): { every: number; gaps: number[] } {
    const stages = Object.values(runs).flatMap(r => Object.values(r));
    const gaps = stages.flatMap(s => s.tries?.stops ?? []).filter(s => s.how === 'drop').map(s => s.gap).sort((a, b) => a - b);
    return { every: Math.round(stages.reduce((n, s) => n + s.ticks, 0) / gaps.length), gaps };
}

/** A route ends long before this logged-in tick. */
const ROUTE_MAX_TICKS = 600_000;
/** The lost connections of one route on the logged-in clock of the account. The same rule and route seed give the same list. */
export function dropPlan(rule: DropRule, routeSeed: string, live: { every: number; gaps: readonly number[] }): { at: number; gap: number }[] {
    if (rule.named) return rule.named;
    const random = shelfRandom(`route drops ${rule.seed} ${routeSeed}`), every = rule.every ?? live.every, plan: { at: number; gap: number }[] = [];
    for (let at = 0; ;) {
        at += Math.max(1, Math.round(-Math.log(1 - random()) * every));
        if (at > ROUTE_MAX_TICKS) return plan;
        plan.push({ at, gap: live.gaps[Math.floor(random() * live.gaps.length)]! });
    }
}

/** The next lost connection after `clock`. With none left it is one that no entry reaches, so the entry plays to its end. */
export const dropAfter = (plan: readonly { at: number; gap: number }[], clock: number): { at: number; gap: number } =>
    plan.find(d => d.at > clock) ?? { at: clock + 10 * ROUTE_MAX_TICKS, gap: CUT_GAP_TICKS };

const flagOf = (args: readonly string[], flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
/** The run-module arguments that play the rows of `module` from `row` on. `helpers` names the staged partner of a row. */
export function argsFrom(module: readonly string[], rows: readonly string[], row: string, helpers: Readonly<Record<string, string>>): string[] {
    const left = rows.slice(rows.indexOf(row)), out = [...module];
    out[out.indexOf('--row') + 1] = row;
    const keep = (flag: string, wanted: (item: string) => boolean) => {
        const text = flagOf(out, flag);
        if (text === undefined) return;
        const items = text.split(',').filter(wanted);
        out.splice(out.indexOf(flag), 2, ...(items.length ? [flag, items.join(',')] : []));
    };
    keep('--partners', pair => left.includes(pair.split('=')[0]!));
    keep('--staged-helper', helper => left.some(r => helpers[r] === helper));
    return out;
}

const ROW_LINE = /^(PLAN_ROW_START|PLAN_ROW_DONE|STAGE_RECEIPT|SESSION_CHECKPOINT) (\{.*\})\r?$/;
/** The stage row and the data of a row line of run-module.ts. */
function rowLine(line: string): { kind: string; row: string; data: { pass?: boolean; playtime?: number } } | null {
    const m = ROW_LINE.exec(line);
    if (!m) return null;
    try {
        const data = JSON.parse(m[2]!) as { stage?: string; pass?: boolean; playtime?: number };
        return data.stage ? { kind: m[1]!, row: data.stage.replace(/^plan-\d+-/, ''), data } : null;
    } catch { return null; }
}
/** The row that a next entry starts with: the first one with no passed receipt. A drop in the logout of the last row plays that row again. */
export function rowAfter(lines: readonly string[], rows: readonly string[], from: string): string {
    const done = new Set(lines.map(rowLine).filter(l => l?.kind === 'STAGE_RECEIPT' && l.data.pass === true).map(l => l!.row));
    return rows.slice(rows.indexOf(from)).find(r => !done.has(r)) ?? rows.at(-1)!;
}
/**
 * A line of an entry that is not the last one. The lines of the rows that it completed keep their form for the receipt
 * check, and so do a death and an escape: the route check has to see them.
 */
export function earlierEntryLine(line: string, rows: readonly string[], next: string): string {
    const l = rowLine(line);
    if (l ? rows.indexOf(l.row) < rows.indexOf(next) : /^(?:DEATH at=|HP_FLOOR (?:escape|dead|stop) |EVENT flee_guard flee )/.test(line)) return line;
    return firstEntryLine(line);
}
/** A route with lost connections is green when its receipts pass, no row failed on its own and the character did not die alone. */
export const dropsPassed = (stdout: string, receipt: (stdout: string) => boolean): boolean =>
    !/^ROUTE_DROP \{(?:"how":"failed"|.*"low":0[,}])/m.test(stdout) && receipt(stdout);

const TASK_DONE = /^MILESTONE slayer task=/;

/** A line of the first entry in the log of the cut. */
export const firstEntryLine = (line: string): string => (/^(?:START|LEDGER) /.test(line) ? line : `CUT1| ${line}`);

/**
 * True when the first entry logged out at its cut and the second entry passed. With `tasks` the second entry passes when
 * it made that many Slayer tasks; else `receipt` (the stage receipt check of the row) decides.
 */
export function cutPassed(stdout: string, tasks: number, receipt: (stdout: string) => boolean, live = false): boolean {
    if (live ? !/^ROW_TRIES \{/m.test(stdout) : (stdout.match(/^ROW_CUT \{.*\}\r?$/gm) ?? []).length !== 1) return false;
    if (tasks > 0) return new RegExp(`^ROW_CUT_TASKS ${tasks}\\r?$`, 'm').test(stdout);
    // A second entry that finds the row complete closes it without a login: the logout of the first entry is the last one.
    return receipt(/^PLAN_ROW_OFFLINE \{/m.test(stdout) && !/^LOGOUT /m.test(stdout) ? `${stdout}\nLOGOUT logged-out\n` : stdout);
}

/** Splits a stream into lines and hands each one on. */
async function eachLine(stream: ReadableStream<Uint8Array>, take: (line: string) => void): Promise<void> {
    const decoder = new TextDecoder();
    let rest = '';
    for await (const chunk of stream) {
        const lines = (rest + decoder.decode(chunk, { stream: true })).split('\n');
        rest = lines.pop()!;
        for (const line of lines) take(line);
    }
    rest += decoder.decode();
    if (rest) take(rest);
}

type Handoff = { ticks: number; raised: boolean; shops: PracticeShops; /** The Hitpoints at each tick of the entry, and the combat levels beside the character. */ hp: number[]; near: number[]; tile: number[] | null };

/** The time a crashed character stood alone: its logged-in ticks, its tile at the crash, its Hitpoints then and at the end, and the lowest. */
export interface CutCrash { stood: number; from: number[]; hp: [number, number]; low: number | null }
const HITPOINTS = 3;

export interface CrashStand { ticks: number; left: boolean; low: number | null }

/** Runs the parked world while the character of the dead first entry stands in it, until the engine takes it out or `most` ticks passed. */
export async function standAlone(port: number, account: string, fetchFn: typeof fetch = fetch, most = CRASH_STAND_MAX_TICKS): Promise<CrashStand> {
    let ticks = 0, low: number | null = null;
    while (ticks < most) {
        const out = await fetchFn(`http://127.0.0.1:${port}/alone/${Math.min(100, most - ticks)}`, { method: 'POST', signal: AbortSignal.timeout(60_000) });
        if (!out.ok) throw Error(`the world did not run after the crash: ${out.status} ${await out.text()}`);
        const part = await out.json() as { start: number; tick: number; standing: string[]; low: Record<string, number> };
        ticks += part.tick - part.start;
        if (part.low[account] !== undefined) low = Math.min(low ?? Infinity, part.low[account]);
        // A partner of the row leaves the world too before the next login.
        if (!part.standing.length) return { ticks, left: true, low };
    }
    return { ticks, left: false, low };
}

/**
 * The ticks between two entries. The character of a dead client stands alone in the world, and so does one that could not
 * log out under attack. The next login takes it over when it still stands at the end of the gap, as live.
 */
export async function passGap(gap: number, online: boolean, stand: (most: number) => Promise<CrashStand>, wait: (ticks: number) => Promise<unknown>): Promise<{ stood: number; standing: boolean; low: number | null }> {
    const alone = online ? await stand(gap) : null, stood = alone?.ticks ?? 0, standing = alone ? !alone.left : false;
    if (!standing) await wait(Math.max(1, gap - stood));
    return { stood, standing, low: alone?.low ?? null };
}

/** A tick of a row, its Hitpoints, the Hitpoints lost in the ticks that follow, and for a tick of threatTicks the combat levels beside the character. */
export interface Danger { at: number; hp: number; loss: number; near?: number }
/** A longer row plays fewer cuts, so that its job ends in time. */
const LONG_ROW_TICKS = 20_000;
/** A monster so near reaches a character that stands still. */
const THREAT_TILES = 5;
/** Two dangers of one row are at least so far apart, so that they are two fights. */
const DANGER_APART_TICKS = 100;
/**
 * The `most` ticks where `alone` ticks without a client are the most dangerous: the fewest Hitpoints left after the hits
 * that the row took in those ticks. A meal in between does not count, because nobody eats for a character alone.
 */
export function dangerTicks(hp: readonly number[], alone: number, most: number): Danger[] {
    const lost = (i: number) => Math.max(0, (hp[i - 1] ?? 0) - (hp[i] ?? 0)), all: Danger[] = [];
    let loss = 0;
    for (let i = 1; i <= alone && i < hp.length; i++) loss += lost(i);
    for (let i = 0; i < hp.length; i++) {
        if (loss > 0) all.push({ at: i + 1, hp: hp[i]!, loss });
        loss += (i + alone + 1 < hp.length ? lost(i + alone + 1) : 0) - (i + 1 < hp.length ? lost(i + 1) : 0);
    }
    all.sort((a, b) => a.hp - a.loss - (b.hp - b.loss) || a.hp - b.hp || a.at - b.at);
    const found: Danger[] = [];
    for (const d of all) if (found.length < most && found.every(f => Math.abs(f.at - d.at) >= DANGER_APART_TICKS)) found.push(d);
    return found;
}

/**
 * The `most` ticks with the most combat levels beside the character for each Hitpoint, apart from the ticks of `known`.
 * A bot that runs past strong monsters takes no hit, but a character that stands there does.
 */
export function threatTicks(hp: readonly number[], near: readonly number[], known: readonly Danger[], most: number): Danger[] {
    const all = near.flatMap((n, i): Danger[] => (n > 0 && hp[i]! > 0 ? [{ at: i + 1, hp: hp[i]!, loss: 0, near: n }] : [])).sort((a, b) => b.near! / b.hp - a.near! / a.hp || a.at - b.at);
    const found: Danger[] = [];
    for (const d of all) if (found.length < most && [...known, ...found].every(f => Math.abs(f.at - d.at) >= DANGER_APART_TICKS / 2)) found.push(d);
    return found;
}

/** The live tries before tick `at`, and then a lost connection there of `gap` ticks. */
export const withDrop = (tries: LiveTries | undefined, at: number, gap: number): LiveTries => ({
    stops: [...(tries?.stops ?? []).filter(s => s.at < at), { at, how: 'drop', gap }], attacks: (tries?.attacks ?? []).filter(a => a.at < at),
});

/** Raises the abort flag with the words of a planned stop. A fresh runner has no folder for the flag. */
export function raiseStop(flag: string, why: string): void {
    mkdirSync(dirname(flag), { recursive: true });
    writeFileSync(flag, `${PLANNED_STOP} ${why}\n`);
}

/**
 * The ledger line of the killed session, which printed none. The bench adds the ledgers of the account up to find the end
 * save (bench-exec.ts minEndPlaytime), so this line leaves out the earlier sessions of the first entry: each printed its own.
 */
export function crashLedger(ticks: number, printed: readonly string[], account: string): string {
    const own = printed.map(l => /^LEDGER ticks=(\d+) .*\bbot=(\S+)/.exec(l)).filter(m => m?.[2]!.toLowerCase() === account.toLowerCase());
    return `LEDGER ticks=${ticks - own.reduce((n, m) => n + Number(m![1]), 0)} crash bot=${account}`;
}

/** The first entry: run-module.ts with the same settings as its own main block, and the abort flag at the cut tick. */
async function firstEntry(cut: CutArgs, handoff: string): Promise<never> {
    // openBot and the guards read the script name from argv.
    process.argv = [process.argv[0]!, resolve(root, RUN_MODULE), cut.account, ...cut.module];
    const { offlineResultLine, runStageModule } = await import('../ironman-live-run/run-module');
    const { planStages, stagedHelperEnv, stageProfile, STAGE_GUARDS, assertStageGuards } = await import('../ironman-live-run/plan-stages');
    const { advancePracticeShops, practiceShopSnapshot, restorePracticeShops } = await import('../../packages/core/src/shop-memory');
    const { LIVE_TICK_MS } = await import('../../packages/core/src/websocket-proxy');
    const { randomEventsOf } = await import('../../packages/core/src/bot');
    const value = (flag: string) => { const i = cut.module.indexOf(flag); return i >= 0 ? cut.module[i + 1] : undefined; };
    const stage = planStages().find(s => s.args?.[1] === value('--row'));
    if (!stage) throw Error('Unknown practice plan row');
    const helpers = value('--staged-helper')?.split(',') ?? [];
    const profile = stageProfile(stage, { ...process.env, ARRAV_HELPER_READY: undefined, HERO_HELPER_ASSIST: undefined, ...(helpers.length ? stagedHelperEnv(helpers) : {}) });
    for (const [k, v] of Object.entries({ ...profile, ...STAGE_GUARDS })) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    }
    assertStageGuards(process.env);
    // The receipt check reads one such line, from the entry that ends the row (run-module.ts prints it too).
    console.log('IRONMAN_STAGE_GUARDS ' + JSON.stringify(STAGE_GUARDS));
    restorePracticeShops(process.env.BENCH_START_SAVE!, true);
    const flag = abortFlagPath(cut.account);
    let ticks = 0, raised = false;
    const hp: number[] = [], near: number[] = [];
    let tile: number[] | null = null;
    const handOver = () => writeFileSync(handoff, JSON.stringify({ ticks, raised, shops: practiceShopSnapshot(), hp, near, tile } satisfies Handoff));
    // An abort ends the process as soon as the logout is confirmed, so the hand-over is written at the exit.
    process.on('exit', handOver);
    const res = await runStageModule({
        args: [cut.account, ...cut.module], profile, abortPollMs: 5,
        onSession: (s: Session) => {
            if (s.name !== cut.account) return;
            // The recovery runs in this section (packages/core/src/bot/open.ts).
            if (cut.how?.kind === 'stuck') randomEventsOf(s)!.exclusive = () => new Promise(() => {});
            s.onTick(() => {
                advancePracticeShops(LIVE_TICK_MS);
                const state = s.sdk.getState();
                hp.push(state?.player?.hp ?? hp.at(-1) ?? 0);
                if (state?.player) tile = [state.player.worldX, state.player.worldZ, state.player.level];
                near.push((state?.nearbyNpcs ?? []).reduce((n, k) => n + (k.distance <= THREAT_TILES && k.optionsWithIndex.some(o => /^attack$/i.test(o.text)) ? k.combatLevel : 0), 0));
                if (++ticks < cut.tick || raised) return;
                raised = true;
                if (cut.crash) {
                    // SIGKILL runs no exit handler and sends no packet.
                    handOver();
                    process.kill(process.pid, 'SIGKILL');
                }
                raiseStop(flag, `practice cut at tick ${ticks}`);
            });
        },
    });
    // An entry that completes the row is the last one: the bench keeps its shop marks beside the end save.
    // A row with no work left logs nobody in: this line is its only result (run-module.ts prints it too).
    const idle = offlineResultLine(res, value('--script'));
    if (idle) console.log(idle);
    if (res.ok && !raised) console.log('IRONMAN_SHOPS ' + JSON.stringify(practiceShopSnapshot()));
    process.exit(res.ok ? 0 : 1);
}

/** An entry of a route with lost connections: run-module.ts itself, and the end of the process at the cut tick. */
async function dropEntry(cut: CutArgs, handoff: string): Promise<never> {
    process.argv = [process.argv[0]!, resolve(root, RUN_MODULE), cut.account, ...cut.module];
    const { playEntry } = await import('../ironman-live-run/run-module');
    const { practiceShopSnapshot } = await import('../../packages/core/src/shop-memory');
    let ticks = 0, raised = false, hp = 0, tile: number[] | null = null;
    const handOver = () => writeFileSync(handoff, JSON.stringify({ ticks, raised, shops: practiceShopSnapshot(), hp: [hp], near: [], tile } satisfies Handoff));
    process.on('exit', handOver);
    // A carried session comes once for each of its rows. The short logins of the knight worker do not come here, so the
    // drop falls later by their ticks, and never in them.
    const seen = new Set<Session>();
    process.exit(await playEntry([cut.account, ...cut.module], s => {
        if (s.name !== cut.account || seen.has(s)) return;
        seen.add(s);
        s.onTick(() => {
            const player = s.sdk.getState()?.player;
            if (player) { hp = player.hp; tile = [player.worldX, player.worldZ, player.level]; }
            if (++ticks < cut.tick || raised) return;
            raised = true;
            handOver();
            process.kill(process.pid, 'SIGKILL');
        });
    }));
}

type RunEntry = (args: string[], env: Record<string, string>, take: (line: string) => void) => Promise<number>;
/** No stop: the entry plays to its end. */
const NO_STOP = 1_000_000_000;

export interface NextStop { tick: number; crash: boolean; gap: number }
/** The next live stop after `played` ticks of the row, at `percent` of its live tick. Stops that lie behind are gone. */
export function nextStop(stops: readonly LiveStop[], played: number, percent: number): { stop: NextStop | null; index: number } {
    const index = stops.findIndex(s => Math.round(s.at * percent / 100) > played);
    if (index < 0) return { stop: null, index: stops.length };
    const s = stops[index]!;
    return { stop: { tick: Math.round(s.at * percent / 100) - played, crash: s.how === 'drop', gap: s.gap }, index: index + 1 };
}

/** The death of --cut-die. `had`: the goods in the pack and worn at that tick. `now`: all goods at the end of the last entry. */
export interface RowDeath { at: number; tile: number[]; had: [id: number, count: number][]; now: [id: number, count: number][]; /** --die-how again */ second?: { at: number; tile: number[] }; /** --die-how hit: the Hitpoints that it left, and no death */ leave?: number }

/** Plays the row with the failed tries of the live account, or with one death (--cut-die). */
async function liveEntries(cut: CutArgs, at: { flag: string; handoff: string; save: string; startPlaytime: number; run: RunEntry }): Promise<number> {
    const { parsePracticeSave, saveClock } = await import('../../packages/core/src/player-save');
    const { practiceOfflineWait } = await import('../../packages/core/src/wait-offline');
    const { advancePracticeShops, practiceShopSnapshot, startPracticeShops, writePracticeShops } = await import('../../packages/core/src/shop-memory');
    const { LIVE_TICK_MS } = await import('../../packages/core/src/websocket-proxy');
    const { captureSave, onlineState, playerSavePath } = await import('../../packages/practice/src/save-library');
    const { liveStagesOf } = await import('./live-goods');
    const port = Number(process.env.BENCH_SNAPSHOT_PORT), { account, percent } = cut.live ?? { account: '', percent: 100 };
    const row = cut.module[cut.module.indexOf('--row') + 1]!, live = cut.live && account !== 'none' ? liveStagesOf(account)[row]?.tries : undefined;
    // CUT_ALONE=<ticks> looks for the most dangerous ticks of the row. CUT_DROP=<tick>+<ticks> cuts the connection at one.
    const alone = Number(process.env.CUT_ALONE ?? 0), drop = /^(\d+)\+(\d+)$/.exec(process.env.CUT_DROP ?? '');
    const tries = drop ? withDrop(live, Math.round(Number(drop[1]) * 100 / percent), Number(drop[2])) : live ?? (alone || cut.die ? { stops: [], attacks: [] } : undefined);
    if (!tries) throw Error(`${account} has no failed try in ${row}`);
    const hp: number[] = [], near: number[] = [];
    const attack = async (body?: unknown) => {
        const out = await fetch(`http://127.0.0.1:${port}/attack/${cut.account}`, { ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(10_000) });
        if (!out.ok) throw Error(`the practice world took no attack: ${out.status} ${await out.text()}`);
        return await out.json() as AttackRun[];
    };
    if (tries.attacks.length) await attack({ clock: at.startPlaytime, attacks: tries.attacks.map(a => ({ ...a, at: Math.round(a.at * percent / 100) })) });
    const dying = async (clock?: number) => {
        const out = await fetch(`http://127.0.0.1:${port}/die/${cut.account}`, { ...(clock === undefined ? {} : { method: 'POST', body: JSON.stringify({ clock, ...(cut.how?.kind === 'again' ? { again: cut.how.ticks } : cut.how?.kind === 'player' ? { player: true } : cut.how?.kind === 'gone' ? { gone: true } : cut.how?.kind === 'hit' ? { leave: cut.how.leave } : {}) }) }), signal: AbortSignal.timeout(10_000) });
        if (!out.ok) throw Error(`the practice world took no death: ${out.status} ${await out.text()}`);
        return await out.json() as { at: number; tile: number[]; save: string; second?: RowDeath['second'] } | { at?: undefined; escapes: number };
    };
    if (cut.die) await dying(at.startPlaytime + cut.tick);
    const ledgers: string[] = [], stops: { at: number; ticks: number; how: string; stood?: number; hp?: number | null; low?: number | null; from?: number[] | null }[] = [];
    // `away`: the ticks that the character stood with no client. The live records do not have them, and no attack comes in them.
    let start = process.env.BENCH_START_SAVE!, played = 0, answered = 0, away = 0;
    const tell = (runs: AttackRun[]) => console.log('ROW_TRIES ' + JSON.stringify({ stops, of: tries.stops.length, attacks: runs, armed: tries.attacks.length }));
    // Live enters a failed row again. CUT_AGAIN=<n> does it up to n times, each from the end state of the entry before.
    let fell: Pick<RowDeath, 'at' | 'tile' | 'had'> | null = null;
    let left = cut.die ? DIE_AGAIN : Number(process.env.CUT_AGAIN ?? 0);
    // Each stop and each attack ends at most one entry.
    for (let entry = 0, most = tries.stops.length + tries.attacks.length + left; entry <= most; entry++) {
        const { stop } = nextStop(tries.stops, played - away, percent), lines: string[] = [], done = ledgers.length;
        rmSync(at.flag, { force: true });
        rmSync(at.handoff, { force: true });
        const code = await at.run([import.meta.path, cut.account, FIRST, '--cut-tick', String(stop?.tick ?? NO_STOP), ...(stop?.crash ? ['--cut-crash'] : []), ...(cut.how?.kind === 'stuck' && !entry ? ['--die-how', 'stuck'] : []), ...cut.module],
            { BENCH_START_SAVE: start, ...(stop?.crash ? { STATUS_HEARTBEAT_MS: String(CRASH_STATUS_MS) } : {}) },
            line => { if (line.startsWith('LEDGER ')) ledgers.push(line); lines.push(line); });
        rmSync(at.flag, { force: true });
        const first = existsSync(at.handoff) ? JSON.parse(readFileSync(at.handoff, 'utf8')) as Handoff : null;
        // The entry begins at `played - away`, on the clock of the live ticks.
        for (const [i, h] of (first?.hp ?? []).entries()) { hp[played - away + i] = h; near[played - away + i] = first!.near[i] ?? 0; }
        const runs = tries.attacks.length ? await attack() : [], struck = runs.filter(r => r.end).length > answered;
        const retry = !!first && !first.raised && !struck && code !== 0 && !stop && left > 0 && !endedByDeath(lines, cut.how), again = retry || !!first && (first.raised || code !== 0 && struck);
        if (retry) left--;
        // Only the entry that ends the row speaks to the receipt check.
        for (const line of lines) console.log(again ? firstEntryLine(line) : line);
        if (!again) {
            tell(runs);
            const death = cut.die ? await dying() : null;
            if (death && death.at === undefined) console.log('ROW_ESCAPED ' + JSON.stringify({ escapes: death.escapes }));
            else if (death) {
                // The logout of the last entry writes the save.
                if ((await onlineState(cut.account, port)).online) console.log('ROW_DIED_ONLINE');
                const now = [...ownedOfSave(readFileSync(playerSavePath(cut.account)))];
                console.log('ROW_DIED ' + JSON.stringify({ at: death.at - at.startPlaytime, tile: death.tile, had: [...ownedOfSave(Buffer.from(death.save, 'base64'), true)], now, ...(death.second ? { second: { ...death.second, at: death.second.at - at.startPlaytime } } : {}), ...(cut.how?.kind === 'hit' ? { leave: cut.how.leave } : {}) } satisfies RowDeath));
            }
            if (fell) console.log('ROW_DIED ' + JSON.stringify({ ...fell, now: [...ownedOfSave(readFileSync(playerSavePath(cut.account)))] } satisfies RowDeath));
            if (alone) {
                const full = Array.from(hp, (h, i) => h ?? hp[i - 1] ?? 0), most = full.length > LONG_ROW_TICKS ? 2 : 3, hits = dangerTicks(full, alone, most);
                console.log('ROW_DANGER ' + JSON.stringify([...hits, ...threatTicks(full, Array.from(near, n => n ?? 0), hits, most)]));
            }
            return code;
        }
        answered = runs.length;
        startPracticeShops(first.shops);
        const how = first.raised ? stop!.crash ? 'drop' : 'stop' : retry ? 'failed' : 'attack', gap = first.raised ? stop!.gap : CUT_GAP_TICKS;
        const left0 = first.raised && (await onlineState(cut.account, port)).online, had = left0 ? [...ownedOfSave((await captureSave(cut.account, port)).bytes, true)] : [];
        const { stood, standing, low } = await passGap(gap, left0,
            most => standAlone(port, cut.account, fetch, most), ticks => practiceOfflineWait(port, ticks));
        if (low === 0) fell = { at: played + first.ticks, tile: first.tile ?? [], had };
        advancePracticeShops(stood * LIVE_TICK_MS);
        away += stood;
        const bytes = standing ? (await captureSave(cut.account, port)).bytes : readFileSync(playerSavePath(cut.account));
        writeFileSync(at.save, bytes);
        writePracticeShops(at.save, practiceShopSnapshot());
        start = at.save;
        const before = played;
        played = saveClock(bytes).playtime - at.startPlaytime;
        if (first.raised && (stop!.crash || stood)) {
            const line = crashLedger(played - before, ledgers.slice(done), cut.account);
            ledgers.push(line);
            console.log(line);
        }
        const { x, z, level } = parsePracticeSave(bytes).position;
        if (retry) {
            console.log('ROW_AGAIN ' + JSON.stringify({ at: played, ticks: first.ticks, position: [x, z, level], hp: first.hp.at(-1) ?? null, line: lines.find(l => /^RESULT fail/.test(l))?.slice(0, 260) ?? lines.at(-1)?.slice(0, 260) ?? null }));
            continue;
        }
        const from = stood ? { stood, hp: first.hp.at(-1) ?? null, low, from: first.tile } : {};
        stops.push({ at: played, ticks: first.ticks, how, ...from });
        console.log('ROW_TRY ' + JSON.stringify({ at: played, how, position: [x, z, level], ...from }));
    }
    console.log('RESULT fail row cut: the row did not end after its live tries');
    return 1;
}

/** Plays the rows of one login with the lost connections of the route plan. */
async function dropEntries(cut: CutArgs, at: { handoff: string; save: string; startPlaytime: number; run: RunEntry }): Promise<number> {
    const { parsePracticeSave, saveClock } = await import('../../packages/core/src/player-save');
    const { practiceOfflineWait } = await import('../../packages/core/src/wait-offline');
    const { advancePracticeShops, practiceShopSnapshot, startPracticeShops, writePracticeShops } = await import('../../packages/core/src/shop-memory');
    const { LIVE_TICK_MS } = await import('../../packages/core/src/websocket-proxy');
    const { captureSave, onlineState, playerSavePath } = await import('../../packages/practice/src/save-library');
    const { sessionSpan } = await import('../ironman-live-run/run-module');
    const { planStages, STAGED_HELPER } = await import('../ironman-live-run/plan-stages');
    const { readLiveStages } = await import('./live-goods');
    const port = Number(process.env.BENCH_SNAPSHOT_PORT), plan = dropPlan(cut.drops!, process.env.BENCH_SEED ?? '', liveDropRate(readLiveStages()));
    let row = flagOf(cut.module, '--row')!, start = process.env.BENCH_START_SAVE!, clock = at.startPlaytime, rowStart = clock;
    const rows = sessionSpan(planStages(), row, flagOf(cut.module, '--session-end')).map(s => s.args![1]!), failed = new Set<string>(), ledgers: string[] = [];
    if (!rows.length) throw Error('Unknown practice plan row');
    const death = cut.drops!.die, at0 = death ? rows.indexOf(death.row) : -1;
    if (death && !planStages().some(s => s.args![1] === death.row)) throw Error(`No row ${death.row} for the death`);
    const die = async (body?: { clock: number }) => {
        const out = await fetch(`http://127.0.0.1:${port}/die/${cut.account}`, { ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(10_000) });
        if (!out.ok) throw Error(`the practice world took no death: ${out.status} ${await out.text()}`);
        return await out.json() as { at: number; tile: number[]; save: string } | null;
    };
    // The death counts from the start of its row: the start of the login, or the receipt of the row before it.
    let armed = false, arming: Promise<unknown> = Promise.resolve();
    const arm = (from: number) => { if (!armed) { armed = true; arming = die({ clock: from + death!.tick }); } };
    if (at0 === 0) arm(clock);
    const told = async () => {
        await arming;
        const died = armed ? await die() : null;
        if (died) console.log('ROUTE_DIED ' + JSON.stringify({ row: death!.row, rowTick: death!.tick, at: died.at, tile: died.tile, had: [...ownedOfSave(Buffer.from(died.save, 'base64'), true)] }));
    };
    for (;;) {
        const drop = dropAfter(plan, clock), lines: string[] = [], done = ledgers.length;
        rmSync(at.handoff, { force: true });
        const code = await at.run([import.meta.path, cut.account, FIRST, '--drops', String(cut.drops!.seed), '--cut-tick', String(drop.at - clock), ...argsFrom(cut.module, rows, row, STAGED_HELPER)],
            { BENCH_START_SAVE: start, STATUS_HEARTBEAT_MS: String(CRASH_STATUS_MS) },
            line => {
                if (line.startsWith('LEDGER ')) ledgers.push(line);
                lines.push(line);
                const mark = at0 > 0 && !armed ? rowLine(line) : null;
                if (mark?.kind === 'SESSION_CHECKPOINT' && mark.row === rows[at0 - 1] && mark.data.playtime !== undefined) arm(mark.data.playtime);
            });
        const entry = existsSync(at.handoff) ? JSON.parse(readFileSync(at.handoff, 'utf8')) as Handoff : null;
        const next = rowAfter(lines, rows, row);
        // Live enters a failed row again after a repair. Here it gets one more entry, so that the rows after it play too.
        const goOn = !!entry && (entry.raised || code !== 0 && entry.ticks > 0 && !failed.has(next));
        for (const line of lines) console.log(goOn ? earlierEntryLine(line, rows, next) : line);
        if (!goOn) { await told(); return code; }
        if (!entry.raised) failed.add(next);
        startPracticeShops(entry.shops);
        const gap = entry.raised ? drop.gap : CUT_GAP_TICKS;
        const { stood, standing, low } = await passGap(gap, (await onlineState(cut.account, port)).online,
            most => standAlone(port, cut.account, fetch, most), ticks => practiceOfflineWait(port, ticks));
        advancePracticeShops(stood * LIVE_TICK_MS);
        // A partner can stand longer than the character of the row.
        const online = standing && (await onlineState(cut.account, port)).online;
        const bytes = online ? (await captureSave(cut.account, port)).bytes : readFileSync(playerSavePath(cut.account));
        writeFileSync(at.save, bytes);
        writePracticeShops(at.save, practiceShopSnapshot());
        start = at.save;
        const before = clock;
        clock = saveClock(bytes).playtime;
        if (entry.raised || stood) {
            const line = crashLedger(clock - before, ledgers.slice(done), cut.account);
            ledgers.push(line);
            console.log(line);
        }
        rowStart = lines.map(rowLine).filter(l => l?.kind === 'SESSION_CHECKPOINT').at(-1)?.data.playtime ?? rowStart;
        const { x, z, level } = parsePracticeSave(bytes).position;
        console.log('ROUTE_DROP ' + JSON.stringify({
            how: entry.raised ? 'drop' : 'failed', row: next, at: clock - stood, planned: entry.raised ? drop.at : undefined, rowTick: clock - stood - rowStart, clock, gap, stood, online,
            hp: entry.hp.at(-1) ?? null, low, from: entry.tile, to: [x, z, level],
            ...(entry.raised ? {} : { line: (lines.find(l => /^RESULT fail/.test(l)) ?? lines.at(-1) ?? '').slice(0, 260) }),
        }));
        row = next;
    }
}

async function main(): Promise<number> {
    const cut = parseCutArgs(process.argv.slice(2));
    const flag = abortFlagPath(cut.account);
    const folder = process.env.BENCH_TRACE ? resolve(root, process.env.BENCH_TRACE) : join(root, '.practice', 'sim', 'cuts');
    const handoff = join(folder, `${cut.account}-first.json`), save = join(folder, `${cut.account}-cut.sav`);
    mkdirSync(folder, { recursive: true });
    if (cut.first) {
        try { return await (cut.drops ? dropEntry : firstEntry)(cut, handoff); } catch (err) { console.error('[cut-row] First entry failed:', err); return 1; }
    }
    rmSync(flag, { force: true });
    rmSync(handoff, { force: true });
    const { parsePracticeSave, saveClock } = await import('../../packages/core/src/player-save');
    const { practiceOfflineWait } = await import('../../packages/core/src/wait-offline');
    const { advancePracticeShops, practiceShopSnapshot, startPracticeShops, writePracticeShops } = await import('../../packages/core/src/shop-memory');
    const { LIVE_TICK_MS } = await import('../../packages/core/src/websocket-proxy');
    const { captureSave, onlineState, playerSavePath } = await import('../../packages/practice/src/save-library');
    const before = readFileSync(process.env.BENCH_START_SAVE!);
    const startPlaytime = before.length >= 2 ? saveClock(before).playtime : 0;

    const run = (args: string[], env: Record<string, string>, take: (line: string) => void) => {
        const proc = Bun.spawn(['bun', ...args], { cwd: root, stdout: 'pipe', stderr: 'pipe', windowsHide: true, env: { ...process.env, ...env } });
        return Promise.all([proc.exited, eachLine(proc.stdout, take), eachLine(proc.stderr, take)]).then(([code]) => code);
    };
    if (cut.drops) return dropEntries(cut, { handoff, save, startPlaytime, run });
    if (cut.live || cut.die) return liveEntries(cut, { flag, handoff, save, startPlaytime, run });
    const ledgers: string[] = [];
    const firstCode = await run([import.meta.path, cut.account, FIRST, '--cut-tick', String(cut.tick), ...(cut.crash ? ['--cut-crash'] : []), ...cut.module],
        cut.crash ? { STATUS_HEARTBEAT_MS: String(CRASH_STATUS_MS) } : {},
        line => { if (line.startsWith('LEDGER ')) ledgers.push(line); console.log(firstEntryLine(line)); });
    rmSync(flag, { force: true });
    const first = existsSync(handoff) ? JSON.parse(readFileSync(handoff, 'utf8')) as Handoff : null;
    if (!first?.raised) {
        console.log(`RESULT fail row cut: the first entry ended with code ${firstCode} at tick ${first?.ticks ?? '?'}, before its cut at ${cut.tick}`);
        return 1;
    }
    startPracticeShops(first.shops);
    const port = Number(process.env.BENCH_SNAPSHOT_PORT);
    const tileOf = (save: ReturnType<typeof parsePracticeSave>) => [save.position.x, save.position.z, save.position.level];
    const hitpoints = (save: ReturnType<typeof parsePracticeSave>) => save.skills[HITPOINTS]!.level;
    let stand: CrashStand | null = null, alive: Uint8Array | null = null;
    if (cut.crash) {
        try {
            alive = (await captureSave(cut.account, port)).bytes;
            stand = await standAlone(port, cut.account);
        } catch (err) {
            console.log(`RESULT fail row cut: ${String(err)}`);
            return 1;
        }
        if (!stand.left) {
            console.log(`RESULT fail row cut: the server kept the account of the dead process in the world for ${stand.ticks} ticks`);
            return 1;
        }
        advancePracticeShops(stand.ticks * LIVE_TICK_MS);
    }
    // The wait refuses a world that still has the account, so a logout that did not complete ends here.
    try { await practiceOfflineWait(port, cut.gap); } catch (err) {
        console.log(`RESULT fail row cut: the first entry did not log out: ${String(err)} ${JSON.stringify(await onlineState(cut.account, port).catch(String))}`);
        return 1;
    }
    const bytes = readFileSync(playerSavePath(cut.account));
    writeFileSync(save, bytes);
    writePracticeShops(save, practiceShopSnapshot());
    const left = parsePracticeSave(bytes), ticks = saveClock(bytes).playtime - startPlaytime;
    let crash: CutCrash | undefined;
    if (stand && alive) {
        const was = parsePracticeSave(alive);
        crash = { stood: saveClock(bytes).playtime - saveClock(alive).playtime, from: tileOf(was), hp: [hitpoints(was), hitpoints(left)], low: stand.low };
        console.log(crashLedger(ticks, ledgers, cut.account));
    }
    console.log('ROW_CUT ' + JSON.stringify({ at: cut.tick, ticks, position: tileOf(left), gap: cut.gap, ...(crash ? { crash } : {}) }));

    let tasks = 0;
    const code = await run([RUN_MODULE, cut.account, ...cut.module], { BENCH_START_SAVE: save }, line => {
        console.log(line);
        if (cut.tasks && TASK_DONE.test(line) && ++tasks === cut.tasks) raiseStop(flag, `practice cut, ${tasks} Slayer tasks are done`);
    });
    rmSync(flag, { force: true });
    if (!cut.tasks || tasks < cut.tasks) return code;
    console.log(`ROW_CUT_TASKS ${cut.tasks}`);
    // The bench keeps the shop marks of a passed row beside its end save.
    console.log('IRONMAN_SHOPS {}');
    return 0;
}

if (import.meta.main) process.exit(await main());
