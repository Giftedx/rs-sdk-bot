// The wait filler: bounded bank-standing work during a declared online planned wait (packages/core/src/status.ts
// declarePlannedWait). A planned wait stands online for a server event (the Regicide King's messenger) and each of its
// ticks costs one tick on every open board. The filler moves an open board of the waiting account in those ticks.
//
// Rules:
// - Only a skill whose board is open (base level below 99).
// - Only the items that the skill's own later plan row spends, less that row's reserve and the caller's reserve. No
//   plan-wide item-needs source exists (the quest sweep needs in packages/workers/src/quest/bank-needs.ts cover quests
//   only), so the task table below names the row items. The test (wait-filler.test.ts) holds the table to the row.
// - Only at a bank within FILLER_BANK_RADIUS of the wait spot: the filler steps to that bank and never leaves the area
//   or teleports.
// - The wait's condition ends the filler. The task gets a stop function that is true when the condition fires or the
//   wait's bound is spent. The bury task reads it before each bone (one bury is 2 ticks: bury_bone.rs2 p_delay(0)), and
//   it holds the bank open for only the withdraw and the deposit, so a NORMAL timer (Player.ts processTimers, canAccess)
//   still fires between buries.
// - A free pack slot stays for the item that the wait brings (the messenger's summons, regicide_kings_messenger.rs2
//   inv_add).
// - When no task fits, the filler does nothing and the wait goes on as before.
import type { Session } from '../../core/src/inprocess';
import { countById } from '../../core/src/inventory-count';
import { sessionWalker, walkPath } from '../../core/src/walk';
import { PRAYER_BANKS, prayerTravelBank, runPrayer } from './bank-artisan/prayer';

/** The board of a skill closes at this level. */
export const BOARD_CLOSED_LEVEL = 99;
/** The filler steps to a bank no farther than this (Chebyshev tiles) from where the wait stands. */
export const FILLER_BANK_RADIUS = 8;

export interface FillerInput {
    readonly id: number;
    /** Count of the item that the skill's own row keeps (its reserve). */
    readonly keep: number;
}

export interface FillerTask {
    readonly task: string;
    readonly skill: string;
    /** The plan row whose own items the task spends (scripts/ironman-live-run/plan-stages.ts PLAN_ROWS). */
    readonly row: string;
    /** In the order of the row's steps. */
    readonly inputs: readonly FillerInput[];
}

/**
 * The bank-standing tasks. prayer-bury: the first two pray-finish steps (aio-skiller prayer bury BURY_HELD=1), the owned
 * dragon bones with BONE_RESERVE=1 (the bone that Watch Tower gives Toban) and then the big bones.
 */
export const WAIT_FILLER_TASKS: readonly FillerTask[] = [
    { task: 'prayer-bury', skill: 'Prayer', row: 'pray-finish', inputs: [{ id: 536, keep: 1 }, { id: 532, keep: 0 }] },
];

export interface FillerChoice {
    readonly task: string;
    readonly skill: string;
    readonly id: number;
    /** Count that the task can spend. */
    readonly count: number;
    /** Count that stays in the bank. */
    readonly keep: number;
}

export interface FillerView {
    /** Base level of a skill; 0 when unknown. */
    level(skill: string): number;
    /** Count owned in the pack and the last observed bank. */
    owned(id: number): number;
    /** Counts that the caller keeps for its own later steps (plan needs). */
    reserve?: Readonly<Record<number, number>>;
}

/** The tasks that fit, in the order to run them. An unknown level (0) or a closed board gives no task. */
export function chooseWaitFillers(v: FillerView, tasks: readonly FillerTask[] = WAIT_FILLER_TASKS): FillerChoice[] {
    const out: FillerChoice[] = [];
    for (const t of tasks) {
        const level = v.level(t.skill);
        if (!(level > 0) || level >= BOARD_CLOSED_LEVEL) continue;
        for (const i of t.inputs) {
            const keep = Math.max(i.keep, v.reserve?.[i.id] ?? 0);
            const count = v.owned(i.id) - keep;
            if (count > 0) out.push({ task: t.task, skill: t.skill, id: i.id, count, keep });
        }
    }
    return out;
}

type Tile = { x: number; z: number };

/** The nearest filler bank within `radius` of `p` on the ground floor; null when there is none. */
export function fillerBank(p: { worldX: number; worldZ: number; level: number }, radius = FILLER_BANK_RADIUS, banks: readonly Tile[] = PRAYER_BANKS): Tile | null {
    if (p.level !== 0) return null;
    const d = (b: Tile) => Math.max(Math.abs(p.worldX - b.x), Math.abs(p.worldZ - b.z));
    const best = banks.filter(b => d(b) <= radius).sort((a, b) => d(a) - d(b))[0];
    return best ?? null;
}

export interface FillerControl {
    /** True when the wait's condition fired or the filler's tick budget is spent. */
    readonly stop: () => boolean;
    /** Ticks left in the budget. */
    readonly cap: number;
    /** Pack slots to keep free. */
    readonly freeSlots: number;
}

export type FillerRunner = (s: Session, c: FillerChoice, ctl: FillerControl) => Promise<{ ok: boolean; detail: string }>;

/**
 * prayer-bury: runPrayer at the bank where the account stands, with no bank travel. The reserve, not MAX_BURY, holds the
 * kept bones: a held run is ok only when the bones above the reserve run out (stop input-insufficient), as in the
 * pray-finish BURY_HELD steps.
 */
export const buryRunner: FillerRunner = async (s, c, ctl) => {
    const r = await runPrayer(s, {
        target: BOARD_CLOSED_LEVEL, cap: Math.max(1, ctl.cap), maximum: 1_000_000, reserve: c.keep,
        bone: c.id, held: true, keepFreeSlots: ctl.freeSlots, stop: ctl.stop,
    }, async () => false);
    return { ok: r.ok, detail: `${r.stop} buried=${r.buried} ${r.failure}` };
};

const RUNNERS: Readonly<Record<string, FillerRunner>> = { 'prayer-bury': buryRunner };

export interface WaitFillerOptions {
    /** The planned wait's reason, for the FILLER lines. */
    reason: string;
    /** The wait's own condition: true ends the filler (the event came, or a dialog opened). */
    until: () => boolean;
    /** Ticks left in the wait's bound. */
    maxTicks: number;
    reserve?: Readonly<Record<number, number>>;
    /** Pack slots to keep free for an item that the wait brings. Default 1. */
    freeSlots?: number;
    log?: (line: string) => void;
    /** Test seams. */
    runners?: Readonly<Record<string, FillerRunner>>;
    tasks?: readonly FillerTask[];
    step?: (s: Session, to: Tile, stop: () => boolean) => Promise<boolean>;
}

export interface WaitFillerResult {
    /** Tasks started. */
    ran: number;
    /** A later call can fill more: the condition or the budget ended this call while a task still fits. */
    more: boolean;
    ticks: number;
    xp: number;
}

const stepToBank = async (s: Session, to: Tile, stop: () => boolean): Promise<boolean> =>
    (await walkPath(await sessionWalker(s), [{ x: to.x, z: to.z, tol: 1 }], { maxTicks: 3 * FILLER_BANK_RADIUS, stop })).ok;

function ownedCounts(s: Session): (id: number) => number {
    const bank = s.bankObservation?.()?.items ?? s.bankView?.() ?? [];
    const pack = s.sdk.getInventory();
    return id => countById(bank, id) + countById(pack, id);
}

/**
 * Runs the filler tasks that fit, one after another, until the wait's condition fires, the budget ends or no task
 * fits. Logs one `FILLER {...}` line per task with its ticks and XP, and `FILLER {"task":"none"}` with the reason when
 * no task starts.
 */
export async function fillPlannedWait(s: Session, o: WaitFillerOptions): Promise<WaitFillerResult> {
    const log = o.log ?? (l => console.log(l));
    const start = s.tick();
    const budget = Math.max(0, Math.floor(o.maxTicks));
    // Latched: a condition that fires and clears again (the task's own level-up dialog, which the task dismisses)
    // still ends this call. The caller handles the dialog and calls again.
    let fired = false;
    const stop = () => (fired ||= o.until() || s.tick() - start >= budget);
    const level = (skill: string) => s.sdk.getSkill(skill)?.baseLevel ?? 0;
    const xpOf = (skill: string) => s.sdk.getSkillXp(skill) ?? 0;
    const none = (why: string, more = false): WaitFillerResult => {
        log(`FILLER ${JSON.stringify({ reason: o.reason, task: 'none', why })}`);
        return { ran: 0, more, ticks: s.tick() - start, xp: 0 };
    };
    if (stop()) return { ran: 0, more: true, ticks: 0, xp: 0 };
    const tasks = o.tasks ?? WAIT_FILLER_TASKS;
    const runners = o.runners ?? RUNNERS;
    let choices = chooseWaitFillers({ level, owned: ownedCounts(s), reserve: o.reserve }, tasks).filter(c => runners[c.task]);
    if (!choices.length) return none('no-task');
    const p = s.sdk.getState()?.player;
    const bank = p ? fillerBank(p) : null;
    if (!p || !bank) return none('no-bank');
    const near = () => {
        const q = s.sdk.getState()?.player;
        return !!q && q.level === 0 && Math.max(Math.abs(q.worldX - bank.x), Math.abs(q.worldZ - bank.z)) <= 1;
    };
    if (!near() && !(await (o.step ?? stepToBank)(s, bank, stop))) return stop() ? { ran: 0, more: true, ticks: s.tick() - start, xp: 0 } : none('bank-step');
    const here = s.sdk.getState()?.player;
    // runPrayer banks where prayerTravelBank points; a filler bank that it does not resolve to would send it walking.
    if (!here || !near()) return stop() ? { ran: 0, more: true, ticks: s.tick() - start, xp: 0 } : none('bank-step');
    const resolved = prayerTravelBank(here);
    if (resolved.x !== bank.x || resolved.z !== bank.z) return none('bank-mismatch');
    let ran = 0, xp = 0;
    while (choices.length && !stop()) {
        const c = choices[0]!;
        const t0 = s.tick(), x0 = xpOf(c.skill);
        let r: { ok: boolean; detail: string };
        try {
            r = await runners[c.task]!(s, c, { stop, cap: budget - (s.tick() - start), freeSlots: o.freeSlots ?? 1 });
        } catch (e) {
            r = { ok: false, detail: String(e) };
        }
        ran++;
        const gained = xpOf(c.skill) - x0;
        xp += gained;
        const stopped = stop();
        log(`FILLER ${JSON.stringify({ reason: o.reason, task: c.task, skill: c.skill, item: c.id, ticks: s.tick() - t0, xp: gained, outcome: stopped ? 'stopped' : r.ok ? 'done' : 'failed', detail: r.detail })}`);
        if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank().catch(() => undefined);
        // A task that fails, or ends with no XP, does not run again in this wait.
        if (!stopped && (!r.ok || gained <= 0)) return { ran, more: false, ticks: s.tick() - start, xp };
        choices = chooseWaitFillers({ level, owned: ownedCounts(s), reserve: o.reserve }, tasks).filter(c => runners[c.task]);
    }
    return { ran, more: choices.length > 0, ticks: s.tick() - start, xp };
}
