const FALL_POS_RE = /slip|lose your footing|lost your balance|fall|bites you|stumble/i;
const FALL_NEG_RE = /carefully|safely|skillfully|skilfully/i;
const fallText = (t: string) => FALL_POS_RE.test(t) && !FALL_NEG_RE.test(t);

const FEATHER_ID = 314;
const ARROW_SHAFT_ID = 52;
const HEADLESS_ARROW_ID = 53;
const NATURE_RUNE_ID = 561;
const FIRE_RUNE_ID = 554;
const FIRE_STAVES = new Set([1387, 1393, 1401, 3053, 3054]);
const ZERO_DELAY_FLETCH_PAIRS: readonly { a: number; b: number; level: number; maxPerTick: number }[] = [
    { a: ARROW_SHAFT_ID, b: FEATHER_ID, level: 1, maxPerTick: 4 },
    { a: 39, b: HEADLESS_ARROW_ID, level: 1, maxPerTick: 4 },
    { a: 40, b: HEADLESS_ARROW_ID, level: 15, maxPerTick: 4 },
    { a: 41, b: HEADLESS_ARROW_ID, level: 30, maxPerTick: 4 },
    { a: 42, b: HEADLESS_ARROW_ID, level: 45, maxPerTick: 4 },
    { a: 43, b: HEADLESS_ARROW_ID, level: 60, maxPerTick: 4 },
    { a: 44, b: HEADLESS_ARROW_ID, level: 75, maxPerTick: 4 },
    { a: 819, b: FEATHER_ID, level: 1, maxPerTick: 4 },
    { a: 820, b: FEATHER_ID, level: 22, maxPerTick: 4 },
    { a: 821, b: FEATHER_ID, level: 37, maxPerTick: 4 },
    { a: 822, b: FEATHER_ID, level: 52, maxPerTick: 4 },
    { a: 823, b: FEATHER_ID, level: 67, maxPerTick: 4 },
    { a: 824, b: FEATHER_ID, level: 81, maxPerTick: 4 },
];

export interface AgilityWeaveState {
    alchReadyAt: number;
    needsReclick: boolean;
    fletches: number;
    alchs: number;
}

// Performs zero-tick-waste alch or zero-delay fletch weaving while running toward an obstacle.
// Fletching has zero p_delay and re-sends interactLoc in the same tick (clearPendingAction clears target but preserves waypoints).
// Alchemy delays 4t (High) / 2t (Low) while waypoints keep running, so it only casts when distance exceeds the delay.
export async function weaveWhileRunning(
    s: Session,
    step: Pick<Step, 'id' | 'x' | 'z'>,
    weaveState: AgilityWeaveState,
    opts: { alchIds?: readonly number[]; fletch?: boolean; opIndex?: number; reassertWalk?: { x: number; z: number } } = {},
): Promise<boolean> {
    const st = s.sdk.getState();
    const p = st?.player;
    if (!p || st?.dialog?.isOpen || (p.animId ?? -1) !== -1) return false;
    const goal = opts.reassertWalk ?? step;
    const dist = Math.max(Math.abs(p.worldX - goal.x), Math.abs(p.worldZ - goal.z));
    if (dist <= 2) return false;

    const inv = s.sdk.getInventory();
    const opIndex = opts.opIndex ?? 1;
    if (opts.fletch !== false) {
        const fletchLvl = s.sdk.getSkill('Fletching')?.level ?? 1;
        for (const pair of ZERO_DELAY_FLETCH_PAIRS) {
            if (fletchLvl < pair.level) continue;
            const itemA = inv.find(i => i.id === pair.a && i.count > 0);
            const itemB = inv.find(i => i.id === pair.b && i.count > 0);
            if (!itemA || !itemB) continue;
            const count = Math.min(pair.maxPerTick, Math.ceil(Math.min(itemA.count, itemB.count) / (pair.a >= 819 ? 10 : 15)));
            if (count <= 0) continue;
            const acts: Promise<unknown>[] = [];
            for (let k = 0; k < count; k++) {
                acts.push(s.direct({ type: 'useItemOnItem', sourceSlot: itemA.slot, targetSlot: itemB.slot, reason: 'SDK' }));
            }
            // Re-assert obstacle or pre-step target in the same tick (<= 5 USER_EVENTs total) after clearPendingAction.
            if (opts.reassertWalk) {
                acts.push(s.direct({ type: 'walkTo', x: opts.reassertWalk.x, z: opts.reassertWalk.z, running: true, reason: 'SDK' }));
            } else {
                acts.push(s.direct({ type: 'interactLoc', x: step.x, z: step.z, locId: step.id, optionIndex: opIndex, reason: 'SDK' }));
            }
            await Promise.all(acts);
            weaveState.fletches += count;
            return true;
        }
    }

    const alchIds = opts.alchIds;
    if (alchIds?.length && s.tick() >= weaveState.alchReadyAt) {
        const magicLvl = s.sdk.getSkill('Magic')?.level ?? 1;
        const natures = countById(inv, NATURE_RUNE_ID);
        const hasFireStaff = (st?.equipment ?? []).some(e => FIRE_STAVES.has(e.id));
        const fires = hasFireStaff ? Infinity : countById(inv, FIRE_RUNE_ID);
        const high = magicLvl >= 55 && natures >= 1 && fires >= 5 && dist >= 9;
        const low = !high && magicLvl >= 21 && natures >= 1 && fires >= 3 && dist >= 5;
        if (high || low) {
            const target = inv.find(i => alchIds.includes(i.id) && i.count > 0);
            if (target) {
                const spell = high ? 'magic:highlvl_alchemy' : 'magic:lowlvl_alchemy';
                const delay = high ? 5 : 3;
                const sent = (await s.direct({ type: 'spellOnItem', slot: target.slot, spellComponent: componentId(spell), reason: 'SDK' })) as { success?: boolean } | null | undefined;
                if (sent?.success) {
                    weaveState.alchReadyAt = s.tick() + delay;
                    weaveState.needsReclick = true;
                    weaveState.alchs++;
                    return true;
                }
            }
        }
    }
    return false;
}

// Core Agility runner covering Gnome, Barbarian, Wilderness, Brimhaven Arena, and progressive courses.
import { accountOf, errorNamesDeath, getWorld } from '../../../core/src/bot';
import { hpFloorOf } from '../../../core/src/hp-floor';
import { sail as sailBoat, disembark as disembarkBoat, type BoatResult } from '../../../core/src/boat';
import type { Session } from '../../../core/src/inprocess';
import { componentId } from '../../../core/src/logout';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { goTo, sessionWalker } from '../../../core/src/walk';
import { executionContext } from '../../../../vendor/rs-sdk/sdk/execution-context';
import {
    AGILITY_FOOD_PATTERN,
    BRIMHAVEN_ARENA,
    COURSES,
    EAT_DELAY_TICKS,
    OBSTACLE_SETTLE,
    agilityOptions,
    agilityPreflight,
    brimhavenPlatformZone,
    courseStarted,
    eatReady,
    freeStepTarget,
    inBrimhavenArena,
    inBrimhavenPit,
    nextWildernessProgress,
    onCourse,
    PIPE_DEPTH,
    progressiveCourseForLevel,
    resolveStepTarget,
    resumeStep,
    stepApproachTile,
    wildernessStarted,
    type Pos,
} from './courses';
import {
    DRAYNOR_ENTRY,
    STRONGHOLD_GATE,
    brimhavenPaid,
    buyEntryFood,
    crossStrongholdGate,
    draynorFunds,
    gnomeApproachRoute,
    gnomeEntry,
    needsCourseApproach,
    payBrimhavenFee,
    travelAgilityEntry,
} from './entry';
import {
    canonicalCourseName,
    normalizeAgilityConfig,
    type AgilityConfig,
    type AgilityCourseId,
    type AgilityEntrySummary,
    type AgilityOptions,
    type AgilityResult,
    type AgilitySessionOutcome,
    type Course,
    type Step,
} from './types';
import { countById, countWhere } from '../../../core/src/inventory-count';

export async function runAgility(s: Session, o: AgilityOptions): Promise<AgilityResult> {
    if (canonicalCourseName(o.course) === 'ape-atoll') {
        throw Error('ape-atoll agility course is unsupported on this rev-289 server');
    }
    const start = s.tick();
    const end = start + o.maxTicks;
    let ended = false;
    void s.ended.then(() => {
        ended = true;
    });

    const pos = () => s.sdk.getState()!.player!;
    const xp = () => s.sdk.getSkillXp('Agility')!;
    const base = () => s.sdk.getSkill('Agility')!.baseLevel;
    const hp = () => s.sdk.getSkill('Hitpoints')!.level;
    const live = () => {
        if (ended || o.stop?.()) throw Error('session interrupted');
        if (s.tick() >= end) throw Error('agility tick budget exhausted');
        if (hp() <= 0) throw Error('died');
    };
    let observeAction = () => {};
    const tick = async () => {
        live();
        await waitTicks(s, 1);
        live();
        observeAction();
    };
    const ready = () => {
        const p = s.sdk.getState()?.player;
        const a = s.sdk.getSkill('Agility');
        const h = s.sdk.getSkill('Hitpoints');
        return !!p && p.worldX > 0 && p.worldZ > 0 && !!a && a.baseLevel > 0 && !!h && h.baseLevel > 0
            && Number.isFinite(s.sdk.getSkillXp('Agility')) && Array.isArray(s.sdk.getState()?.inventory);
    };
    if (!await waitUntil(s, ready, { timeoutTicks: Math.min(20, o.maxTicks) })) {
        throw Error('entry state unobserved');
    }
    live();

    const initial = s.sdk.getState()!;
    const project = (list: { slot: number; id: number; count: number }[]) => (list ?? []).map(({ slot, id, count }) => ({ slot, id, count }));
    console.log('AGILITY_INITIAL ' + JSON.stringify({
        name: s.name,
        course: o.course,
        target: o.target,
        tick: s.tick(),
        state: {
            position: { x: pos().worldX, z: pos().worldZ, level: pos().level },
            skills: (initial.skills ?? []).map(({ experience, level, baseLevel }) => ({ experience, level, baseLevel })),
            inventory: project(initial.inventory),
            equipment: project(initial.equipment),
        },
    }));

    const refusal = agilityPreflight(o, base(), s.sdk.getSkill('Agility')!.level);
    if (refusal) throw Error(refusal);

    const beforeXp = xp();
    const beforeLevel = base();
    let laps = 0;
    let falls = 0;
    let pitExits = 0;
    let eats = 0;

    const tile = () => `${pos().worldX},${pos().worldZ},${pos().level}`;
    const anim = () => s.sdk.getState()?.player?.animId ?? -1;
    const rejectedTotal = () => s.sdk.getState()?.opFeedback?.opRejectedCount ?? 0;
    const low = () => hp() < Math.max(8, s.sdk.getSkill('Hitpoints')!.baseLevel * 0.5);

    type Observation = {
        tick: number;
        at: string;
        anim: number;
        rejected: number;
        mapFlags: number;
        hp: number;
        xp: number;
        ops: number;
        messages: { tick: number; text: string }[];
    };
    let ops = 0;
    let pending: {
        step: string;
        tick: number;
        xp: number;
        at: string;
        rejected: number;
        ops: number;
        observations: Observation[];
    } | null = null;

    const observation = (): Observation => ({
        tick: s.tick(),
        at: tile(),
        anim: s.sdk.getState()?.player?.animId ?? NaN,
        rejected: s.sdk.getState()?.opFeedback?.opRejectedCount ?? NaN,
        mapFlags: s.sdk.getState()?.opFeedback?.mapFlagUnsetCount ?? NaN,
        hp: hp(),
        xp: xp(),
        ops,
        messages: (s.sdk.getState()?.gameMessages ?? []).map(m => ({ tick: m.tick, text: m.text })),
    });
    const actionTrace = (event: string, extra: Record<string, unknown>) =>
        console.log('AGILITY_ACTION ' + JSON.stringify({ event, ...observation(), ...extra }));

    observeAction = () => {
        if (pending?.step !== 'stones') return;
        const v = observation();
        const last = pending.observations.at(-1);
        if (last?.tick === v.tick) return;
        pending.observations.push(v);
        actionTrace('observation', { actionId: pending.ops });
    };

    // The other players in the obstacles that hold one player at a time: the tick of the last entry for the x of each target.
    const entered = new Map<number, number>(), inside = new Map<string, number>();
    const watchLocks = (steps: readonly Step[]) => {
        for (const step of steps) if (step.lock !== undefined) for (const c of [step, ...step.alt ?? []]) {
            for (const o of s.sdk.getState()?.nearbyPlayers ?? []) {
                const north = (o.worldZ ?? -1) - c.z;
                if (o.worldX !== c.x || north < 0 || north > PIPE_DEPTH) continue;
                const key = `${o.name} ${c.x}`;
                if (s.tick() - (inside.get(key) ?? -Infinity) > step.lock) entered.set(c.x, s.tick());
                inside.set(key, s.tick());
            }
        }
    };
    let clickedX: number | undefined, blindStep = '';
    const attempt = (step: Step) => `${step.name} ${stepXp}`;
    /**
     * A refusal with no player seen in the target: the view does not show who is inside, so an empty look of the other
     * target means nothing. The player then waits here, because a blind change costs more than the rest of the lock.
     */
    const refusedLock = (step: Step) => {
        if (step.lock !== undefined && clickedX !== undefined && (entered.get(clickedX) ?? -Infinity) + step.lock < s.tick() - 1) blindStep = attempt(step);
    };
    const targetOf = (step: Step) => {
        if (step.lock === undefined) return resolveStepTarget(step, pos());
        const stay = blindStep === attempt(step) ? [step, ...step.alt ?? []].find(c => c.x === clickedX) : undefined;
        return stay ? { id: stay.id, x: stay.x, z: stay.z } : freeStepTarget(step, pos(), s.tick(), entered);
    };

    const click = async (step: Step, speculative = false) => {
        if (o.mayClick?.(step.name) === false) return;
        if (!speculative && pending?.step === 'stones' && xp() === pending.xp
            && (wildernessStarted('stones', pos()) || (tile() === '3002,3960,0' && anim() === 741))) {
            return;
        }
        live();
        if (s.sdk.getState()?.dialog?.isOpen) {
            ops++;
            actionTrace('modal', {});
            await s.direct({ type: 'closeModal', reason: 'SDK' });
        }
        const target = targetOf(step);
        clickedX = target.x;
        ops++;
        if (!speculative) {
            pending = {
                step: step.name,
                tick: s.tick(),
                xp: xp(),
                at: tile(),
                rejected: rejectedTotal(),
                ops,
                observations: [observation()],
            };
        }
        actionTrace('dispatch', { step: step.name, locId: target.id, x: target.x, z: target.z, speculative, actionId: pending?.ops ?? null });
        await s.direct({ type: 'interactLoc', x: target.x, z: target.z, locId: target.id, optionIndex: 1, reason: 'SDK' });
    };

    let inActivePit = () => false;

    const settleObstacle = async (sequence: number, inPit = false) => {
        const p = pending;
        if (!p) return;
        const settleStart = s.tick();
        const ops0 = ops;
        const marks: Observation[] = [];
        let quiet = 0;
        let last: Observation | undefined;
        let xpTick: number | undefined;
        let fallTick: number | undefined;
        const report = (event: string) => ({
            event,
            sequence,
            step: p.step,
            dispatchTick: p.tick,
            dispatchAt: p.at,
            start: settleStart,
            tick: s.tick(),
            actionId: p.ops,
            observations: p.observations,
            quiet,
            xpTick,
            fallTick,
            rejected: rejectedTotal() - p.rejected,
            opsSinceDispatch: ops - p.ops,
            opsWhileSettling: ops - ops0,
            marks,
        });
        for (;;) {
            const v = observation();
            if (v.xp > p.xp) xpTick ??= v.tick;
            if ((s.sdk.getState()?.gameMessages ?? []).some(m => m.tick >= p.tick && fallText(m.text))) fallTick ??= v.tick;
            quiet = last && v.tick === last.tick + 1 && v.at === last.at && v.anim === -1 && last.anim === -1
                && v.rejected === last.rejected && Number.isFinite(v.rejected) && Number.isFinite(v.mapFlags)
                && v.mapFlags === last.mapFlags && v.ops === last.ops && v.hp === last.hp && v.xp === last.xp
                ? quiet + 1
                : 0;
            marks.push(v);
            last = v;
            // Rev 289 course obstacles award stat_advance with 0 trailing p_delay, and ropeswing pit falls use
            // agility_instant_fail (agility.rs2:142-145) with 0 p_delay.
            const instantPitFail = inPit && p.step === 'ropeswing';
            const xpSettled = v.xp > p.xp && p.step !== 'entry-pipe';
            const requiredQuiet = instantPitFail || xpSettled ? 0 : OBSTACLE_SETTLE.quietTicks;
            if (quiet >= requiredQuiet && (requiredQuiet > 0 || v.anim === -1 || !Number.isFinite(v.anim))) {
                pending = null;
                console.log('AGILITY_FOOD ' + JSON.stringify({ ...report('settle'), settled: true }));
                return;
            }
            if (v.tick - settleStart >= OBSTACLE_SETTLE.maxTicks) {
                const r = { ...report('settle'), settled: false };
                console.log('AGILITY_FOOD ' + JSON.stringify(r));
                throw Error(`obstacle settlement unresolved before food: ${JSON.stringify(r)}`);
            }
            await tick();
        }
    };

    let lastEat = -Infinity;
    /** The server drops an item click in the last tick of an obstacle, so a meal that is still held is clicked again. */
    const FOOD_CLICKS = 3;
    const health = async (clicks = FOOD_CLICKS): Promise<void> => {
        live();
        if (!low()) return;
        await settleObstacle(eats + 1, inActivePit());
        live();
        if (!low()) return;
        const floor = hpFloorOf(s);
        const ready = () => eatReady(lastEat, s.tick()) && !floor?.mealInFlight();
        if (!ready()) {
            console.log('AGILITY_FOOD ' + JSON.stringify({
                event: 'cooldown',
                sequence: eats + 1,
                tick: s.tick(),
                lastEffectTick: lastEat,
                readyAfter: lastEat + EAT_DELAY_TICKS,
            }));
            // A fall can trigger emergency food first. Let it heal and release the input before choosing our item.
            await waitUntil(s, () => !low() || ready(), { timeoutTicks: Math.max(0, Math.min(8, end - s.tick())) });
            live();
            if (!low()) return;
            if (!ready()) throw Error('food effect unobserved: eat delay unexpired at deadline');
        }
        const f = s.sdk.getInventory().find(i => AGILITY_FOOD_PATTERN.test(i.name));
        if (!f) throw Error('low HP: no owned food');
        const oldHp = hp();
        const held = countById(s.sdk.getInventory(), f.id);
        const sentAt = s.tick();
        const seenMsgs = new Set((s.sdk.getState()?.gameMessages ?? []).map(m => `${m.observationId}:${m.tick}:${m.text}`));
        const rejected0 = rejectedTotal();
        const ops0 = ops;
        const observe = () => {
            const st = s.sdk.getState();
            const inventory = s.sdk.getInventory().map(i => ({ slot: i.slot, id: i.id, count: i.count }));
            return {
                tick: s.tick(),
                hp: hp(),
                baseHp: s.sdk.getSkill('Hitpoints')!.baseLevel,
                xp: xp(),
                count: countById(inventory, f.id),
                inventory,
                at: tile(),
                workerOps: ops,
                anim: st?.player?.animId ?? null,
                dialog: st?.dialog ?? null,
                rejected: rejectedTotal() - rejected0,
                ops: ops - ops0,
                messages: (st?.gameMessages ?? []).filter(m => !seenMsgs.has(`${m.observationId}:${m.tick}:${m.text}`)).map(m => ({ tick: m.tick, text: m.text })),
            };
        };
        const trace = (event: string, extra: Record<string, unknown> = {}) =>
            console.log('AGILITY_FOOD ' + JSON.stringify({ event, sequence: eats + 1, slot: f.slot, id: f.id, held, ...observe(), ...extra }));
        trace('dispatch');
        ops++;
        actionTrace('food', { sequence: eats + 1, slot: f.slot, id: f.id });
        const sent = await s.direct({ type: 'useInventoryItem', slot: f.slot, optionIndex: 1, reason: 'SDK' });
        trace('reply', { reply: sent });
        if ((sent as { success?: boolean } | undefined)?.success !== true) {
            throw Error(`food dispatch refused: ${JSON.stringify({ sent, tick: s.tick(), hp: hp(), slot: f.slot, id: f.id, held })}`);
        }
        let hpTick: number | undefined;
        let inventoryTick: number | undefined;
        if (!await waitUntil(s, () => {
            const v = observe();
            trace('observation');
            if (v.hp > oldHp) hpTick ??= v.tick;
            if (v.count === held - 1) inventoryTick ??= v.tick;
            return v.hp > oldHp && v.count === held - 1;
        }, { timeoutTicks: Math.max(0, Math.min(8, end - s.tick())) })) {
            live();
            const st = s.sdk.getState();
            const count = countById(s.sdk.getInventory(), f.id);
            const messages = (st?.gameMessages ?? []).filter(m => !seenMsgs.has(`${m.observationId}:${m.tick}:${m.text}`)).map(m => m.text);
            if (clicks > 1 && count === held && hp() <= oldHp && s.tick() < end) {
                trace('again');
                return health(clicks - 1);
            }
            throw Error(`food effect unobserved: ${JSON.stringify({
                sentAt,
                tick: s.tick(),
                lastEat,
                oldHp,
                hp: hp(),
                slot: f.slot,
                id: f.id,
                held,
                count,
                anim: st?.player?.animId,
                dialog: !!st?.dialog?.isOpen,
                rejected: rejectedTotal() - rejected0,
                ops: ops - ops0,
                messages,
            })}`);
        }
        trace('effect', { hpTick, inventoryTick });
        eats++;
        lastEat = s.tick();
        live();
        if (low()) await health();
    };

    const entry: AgilityEntrySummary = { route: 'none', fares: 0, foodBought: 0, coinsSpent: 0, eats: 0, gate: null };

    if (o.course === 'brimhaven') {
        const res = await runBrimhavenArena(s, o, {
            live,
            tick,
            health,
            low,
            click,
            xp,
            base,
            hp,
            pos,
            end,
            beforeXp,
            beforeLevel,
            start,
            fallText,
            eats: () => eats,
            falls: () => { falls++; },
            pitExit: () => { pitExits++; },
            getCounters: () => ({ laps, falls, pitExits, eats }),
            entry,
        });
        return res;
    }

    let activeCourse: Course = o.course === 'progressive'
        ? progressiveCourseForLevel(base(), { barcrawl: o.barcrawl, potion: o.potion })
        : (o.course as Course);

    const enterPhysicalCourse = async (course: Course) => {
        const C = COURSES[course];
        const pit = () => !!C.pit && pos().level === 0 && Math.abs(pos().worldX - C.pit.x) < 15 && Math.abs(pos().worldZ - C.pit.z) < 20;
        inActivePit = pit;
        const recoverPit = async () => {
            const deadline = Math.min(end, s.tick() + o.progressTicks);
            await health();
            while (pit() && s.tick() < deadline) {
                await click(C.pit!);
                await tick();
            }
            if (pit() || !onCourse(course, pos())) throw Error('pit exit unobserved');
            // ladders.rs2:154-161 ends in p_telejump with 0 trailing delay.
            pending = null;
            pitExits++;
            console.log(`AGILITY_RECOVERY pit tick=${s.tick()} at=${pos().worldX},${pos().worldZ}`);
        };

        if (course === 'wilderness' && s.sdk.getSkill('Agility')!.level < 52) {
            const pot = s.sdk.getInventory().find(i => /^agility potion/i.test(i.name));
            if (!o.potion || !pot) throw Error('missing owned agility potion');
            ops++;
            await s.direct({ type: 'useInventoryItem', slot: pot.slot, optionIndex: 1, reason: 'SDK' });
            if (!await waitUntil(s, () => s.sdk.getSkill('Agility')!.level >= 52, { timeoutTicks: Math.min(8, end - s.tick()) })) {
                throw Error('agility boost unobserved');
            }
            live();
        }
        let exitedPit = false;
        if (pit()) {
            await recoverPit();
            exitedPit = true;
        }

        if (needsCourseApproach(course, pos())) {
            if (pos().level !== 0) throw Error('unsupported entry plane');
            const region = course === 'gnome' ? gnomeEntry(pos()) : 'walk';
            if (!region) throw Error('unsupported gnome entry region: no safe route from here');
            const coins = () => countById(s.sdk.getInventory(), 995);
            const owned = () => countWhere(s.sdk.getInventory(), i => AGILITY_FOOD_PATTERN.test(i.name));
            if (region === 'draynor') {
                const short = draynorFunds(coins(), owned());
                if (short) throw Error(short);
            }
            entry.route = region;
            const coins0 = coins();
            const eats0 = eats;
            const entryEnd = Math.min(end, s.tick() + o.entryTicks);
            const left = (label: string) => {
                live();
                if (s.tick() >= entryEnd) throw Error(`${label}: entry tick budget exhausted`);
            };
            const runGoTo = async (to: { x: number; z: number; level: number }, legTimeoutTicks: number) => {
                const ac = new AbortController();
                const watch = () => {
                    if (ended || hp() <= 0 || o.stop?.() || s.tick() >= entryEnd) ac.abort('agility entry interrupted');
                };
                const off = s.onTick(watch);
                watch();
                try {
                    return await goTo(s, await getWorld(), to, accountOf(s), { legTimeoutTicks, signal: ac.signal });
                } finally {
                    off();
                }
            };
            const travel = async (points: { x: number; z: number; tol?: number }[], label: string) => {
                await travelAgilityEntry(await sessionWalker(s), points, label, entryEnd, {
                    left,
                    live,
                    health,
                    low,
                    heals: () => eats,
                    interrupted: () => ended || hp() <= 0 || Boolean(o.stop?.()) || executionContext.getStore()?.signal.aborted === true,
                });
            };
            const boatStop = () => ended || hp() <= 0 || Boolean(o.stop?.()) || executionContext.getStore()?.signal.aborted === true;
            const boatFailed = (r: BoatResult, label: string) => {
                live();
                if (r.outcome === 'deadline') throw Error(`${label}: entry tick budget exhausted`);
                throw Error(`${label}: ${r.detail}`);
            };
            const sail = async (npc: RegExp, choices: RegExp[], deck: { x: number; z: number }, label: string) => {
                left(label);
                const before = coins();
                const r = await sailBoat(s, { npc, choices, deck, stop: boatStop, deadline: entryEnd, before: health, retryTicks: 1 });
                if (!r.ok) boatFailed(r, `${label} unobserved`);
                live();
                const paid = before - coins();
                if (paid !== DRAYNOR_ENTRY.fare) throw Error(`${label} fare effect unobserved: paid ${paid}`);
                entry.fares++;
                console.log(`AGILITY_ENTRY_FARE ${JSON.stringify({ leg: label, paid, coins: coins(), tick: s.tick() })}`);
                const g = await disembarkBoat(s, { stop: boatStop, deadline: entryEnd, attempts: 6, missTicks: 1 });
                if (!g.ok) boatFailed(g, `${label} gangplank unobserved`);
                live();
            };

            if (region === 'draynor') {
                await travel(DRAYNOR_ENTRY.toSarim, 'walk to Port Sarim');
                if (owned() === 0) {
                    entry.foodBought = (await buyEntryFood(s, { approach: travel, left, live, coins, owned, deadline: entryEnd })).bought;
                    await travel([DRAYNOR_ENTRY.dock], 'walk to Port Sarim dock');
                }
                await sail(/^(seaman|captain tobias)/i, [/^yes please/i], DRAYNOR_ENTRY.musaDeck, 'sail to Karamja');
                await travel(DRAYNOR_ENTRY.toBrimhaven, 'walk to Brimhaven');
                await sail(/^customs officer$/i, [/journey on this ship/i, /search away/i, /^ok\.?$/i], DRAYNOR_ENTRY.ardougneDeck, 'sail to Ardougne');
                await travel(DRAYNOR_ENTRY.toCourse, 'walk to Gnome Stronghold');
            }
            if (course === 'gnome') {
                const w = await sessionWalker(s);
                const p = pos();
                const at = `${p.worldX},${p.worldZ},${p.level}`;
                const route = gnomeApproachRoute((a, b) => w.plan(0, a, b), { x: p.worldX, z: p.worldZ });
                console.log(`AGILITY_ENTRY_ROUTE ${JSON.stringify({ route, at, tick: s.tick() })}`);
                if (!route) {
                    const r = await runGoTo({ ...C.start, level: 0 }, 150);
                    live();
                    console.log(`AGILITY_ENTRY_WORLD ${JSON.stringify({ ok: r.ok, detail: r.ok ? undefined : r.detail, at: `${pos().worldX},${pos().worldZ},${pos().level}`, tick: s.tick() })}`);
                    if (!r.ok) throw Error(`course approach: no supported public route from ${at}: ${r.detail}`);
                }
                if (route === 'gate') {
                    await travel([{ ...STRONGHOLD_GATE.south, tol: 1 }], 'walk to Stronghold gate');
                    entry.gate = await crossStrongholdGate(s, { left, live, health });
                }
            }
            if (course !== 'gnome' && o.course === 'progressive' && Math.max(Math.abs(pos().worldX - C.start.x), Math.abs(pos().worldZ - C.start.z)) > 12) {
                const r = await runGoTo({ ...C.start, level: 0 }, 150);
                live();
                if (!r.ok) throw Error(`progressive course transfer failed: ${r.detail}`);
            }
            await travel([{ ...C.start, tol: 1 }], 'course approach');
            entry.coinsSpent = coins0 - coins();
            entry.eats = eats - eats0;
            console.log(`AGILITY_ENTRY ${JSON.stringify({ ...entry, tick: s.tick(), at: `${pos().worldX},${pos().worldZ},${pos().level}` })}`);
        }
        if (course === 'barbarian' && !onCourse(course, pos())) {
            const deadline = Math.min(end, s.tick() + o.progressTicks);
            while (!onCourse(course, pos()) && s.tick() < deadline) {
                await click({ name: 'entry-pipe', id: 2287, x: 2552, z: 3559 });
                await tick();
            }
        }
        if (course === 'wilderness' && !onCourse(course, pos())) {
            const deadline = Math.min(end, s.tick() + o.progressTicks);
            const gateXp = xp();
            let last = '';
            while ((!onCourse(course, pos()) || xp() <= gateXp) && s.tick() < deadline) {
                await health();
                if (s.sdk.getSkill('Agility')!.level < 52) throw Error('wilderness entry boost expired');
                const p = `${pos().worldX},${pos().worldZ},${pos().level}`;
                if (p === last || !last) await click({ name: 'ridge', id: 2309, x: 2998, z: 3917 });
                last = p;
                await tick();
            }
            if (xp() <= gateXp) throw Error('ridge XP effect unobserved');
        }
        if (!onCourse(course, pos())) throw Error('course entry unobserved');
        return { C, pit, recoverPit, exitedPit };
    };

    const doneGoal = () => (o.stopOnMaxLaps ? laps >= o.maxLaps : base() >= o.target && (!o.endOnGround || pos().level === 0));
    const report = (): AgilityResult => ({
        ok: true,
        at: new Date().toISOString(),
        course: o.course,
        target: o.target,
        beforeLevel,
        level: base(),
        xpGained: xp() - beforeXp,
        laps,
        falls,
        pitExits,
        eats,
        finalHp: hp(),
        entry,
        ticks: s.tick() - start,
    });
    if (o.endOnGround && doneGoal()) return report();
    let { C, pit, recoverPit, exitedPit } = await enterPhysicalCourse(activeCourse);
    // Wilderness pit exit (3005, 3962) walks north to log (i=3), avoiding 0-progress stones and its 15% fall risk.
    let i = exitedPit && activeCourse === 'wilderness' ? 3 : resumeStep(activeCourse, pos());
    let wildernessProgress = 0;
    let stepXp = xp();
    let stepStart = s.tick();
    let previous = tile();
    let still = 0;
    let preBlocked = false;
    let preStepActive = false;
    let preStepStalls = 0;
    const weave: AgilityWeaveState = { alchReadyAt: -Infinity, needsReclick: false, fletches: 0, alchs: 0 };

    const sendWalk = async (to: { x: number; z: number }) => {
        live();
        if (s.sdk.getState()?.dialog?.isOpen) {
            ops++;
            actionTrace('modal', {});
            await s.direct({ type: 'closeModal', reason: 'SDK' });
        }
        return (await s.direct({ type: 'walkTo', x: to.x, z: to.z, running: true, reason: 'SDK' })) as { success?: boolean } | undefined;
    };

    const advance = async (step: Step) => {
        await health();
        if (pit() || xp() > stepXp) return;
        if (weave.needsReclick && s.tick() < weave.alchReadyAt) return;
        weave.needsReclick = false;
        const candidatePre = stepApproachTile(activeCourse, step, pos());
        const preTile = candidatePre && (candidatePre.required || preStepStalls < 2) ? candidatePre : null;
        if (preTile) {
            preStepActive = true;
            const reply = await sendWalk(preTile);
            if (reply?.success === false && !preTile.required) {
                preStepStalls = 2;
                preStepActive = false;
                await click(step);
            }
            return;
        }
        preStepActive = false;
        await click(step);
    };
    const seen = new Set<string>();
    let maxSeenObs = -1;
    for (const m of s.sdk.getState()?.gameMessages ?? []) {
        if (m.observationId !== undefined && m.observationId > maxSeenObs) maxSeenObs = m.observationId;
        seen.add(`${m.observationId}:${m.tick}:${m.text}`);
    }

    watchLocks(C.steps);
    if (!doneGoal()) await advance(C.steps[i]!);
    while (!doneGoal()) {
        await tick();
        watchLocks(C.steps);
        const p = pos();
        let fell = false;
        let nextMaxObs = maxSeenObs;
        for (const m of s.sdk.getState()?.gameMessages ?? []) {
            if (m.observationId !== undefined) {
                if (m.observationId < maxSeenObs) continue;
                if (m.observationId > nextMaxObs) nextMaxObs = m.observationId;
            }
            const key = `${m.observationId}:${m.tick}:${m.text}`;
            if (seen.has(key)) continue;
            seen.add(key);
            if (fallText(m.text)) fell = true;
            if (/is being used/i.test(m.text)) refusedLock(C.steps[i]!);
        }
        maxSeenObs = nextMaxObs;
        if (fell) {
            falls++;
            preBlocked = true;
            console.log(`AGILITY_RECOVERY fall tick=${s.tick()} step=${C.steps[i]!.name} hp=${hp()} at=${p.worldX},${p.worldZ} xp=${xp()}`);
        }
        if (low()) await health();
        if (pit()) {
            await recoverPit();
            i = activeCourse === 'wilderness' ? 3 : 0;
            stepXp = xp();
            stepStart = s.tick();
            previous = tile();
            still = 0;
            preBlocked = false;
            preStepActive = false;
            preStepStalls = 0;
            await advance(C.steps[i]!);
            continue;
        }
        if (!onCourse(activeCourse, p)) throw Error('left course or died');
        const position = tile();
        still = position === previous ? still + 1 : 0;
        previous = position;
        const step = C.steps[i]!;
        const gain = xp() - stepXp;
        // Wilderness rocks end on z <= 3933 while agility_walk's final p_delay(0) is still active (agility.rs2:41):
        // when progress === 4 wait for the 498.9 XP lap bonus; otherwise require still >= 1 or movement east.
        const zeroDone = Boolean(step.zero && (
            step.name === 'ladder'
                ? p.level === 0 && p.worldX <= 2533
                : p.worldZ <= 3933 && (
                    wildernessProgress !== 4
                        ? (still >= 1 || p.worldX >= 2996)
                        : (still >= 3 || p.worldX >= 2996)
                )
        ));
        if (gain > 0 || zeroDone) {
            pending = null;
            if (activeCourse === 'wilderness') {
                wildernessProgress = nextWildernessProgress(wildernessProgress, step.name);
            }
            if (i === C.steps.length - 1) {
                laps++;
                if (o.stopOnMaxLaps && laps >= o.maxLaps) {
                    console.log(`AGILITY_PROGRESS level=${base()} xp=${xp()} tick=${s.tick()} step=${step.name}`);
                    break;
                }
                if (laps >= o.maxLaps && base() < o.target) throw Error('agility lap budget exhausted');
            }
            console.log(`AGILITY_PROGRESS level=${base()} xp=${xp()} tick=${s.tick()} step=${step.name}`);
            if (!o.stopOnMaxLaps && doneGoal()) break;
            if (o.course === 'progressive' && i === C.steps.length - 1) {
                const nextCourse = progressiveCourseForLevel(base(), { barcrawl: o.barcrawl, potion: o.potion });
                if (nextCourse !== activeCourse) {
                    activeCourse = nextCourse;
                    ({ C, pit, recoverPit, exitedPit } = await enterPhysicalCourse(activeCourse));
                    wildernessProgress = 0;
                    i = exitedPit && activeCourse === 'wilderness' ? 3 : resumeStep(activeCourse, pos());
                    stepXp = xp();
                    stepStart = s.tick();
                    previous = tile();
                    still = 0;
                    preBlocked = false;
                    preStepActive = false;
                    preStepStalls = 0;
                    await advance(C.steps[i]!);
                    continue;
                }
            }
            i = (i + 1) % C.steps.length;
            stepXp = xp();
            stepStart = s.tick();
            still = 0;
            preBlocked = false;
            preStepActive = false;
            preStepStalls = 0;
            await advance(C.steps[i]!);
            continue;
        }
        if (activeCourse === 'barbarian' && i === 3 && p.level === 0) {
            i = 2;
            stepXp = xp();
            stepStart = s.tick();
            still = 0;
            preBlocked = false;
            preStepActive = false;
            preStepStalls = 0;
            await advance(C.steps[i]!);
            continue;
        }
        if (s.tick() - stepStart >= o.progressTicks) throw Error(`no observed progress at ${step.name}`);
        // p_arrivedelay holds the player on the approach tile before the log, rope or pipe moves them.
        // Repeating the click during that hold loses the original dispatch and sends a refused packet.
        if (activeCourse === 'gnome' && s.sdk.getState()?.player?.delayed) continue;
        if (preStepActive && !courseStarted(activeCourse, step.name, p)) {
            const preTile = stepApproachTile(activeCourse, step, p);
            if (!preTile) {
                preStepActive = false;
                await advance(step);
                continue;
            }
            if (still >= 1) {
                preStepStalls++;
                await advance(step);
                continue;
            }
        }
        if (!preBlocked && courseStarted(activeCourse, step.name, p)) {
            if (low()) await health();
            else {
                if (activeCourse === 'wilderness' && step.name === 'stones') preBlocked = true;
                const nextStep = C.steps[(i + 1) % C.steps.length]!;
                const nextPre = stepApproachTile(activeCourse, nextStep, p);
                if (nextPre) await sendWalk(nextPre);
                else await click(nextStep, true);
            }
            continue;
        }
        if (weave.needsReclick && s.tick() >= weave.alchReadyAt) {
            await advance(C.steps[i]!);
            continue;
        }
        if (o.weave !== false && still === 0 && anim() === -1 && !low() && !courseStarted(activeCourse, step.name, p)) {
            const reassertWalk = preStepActive ? (stepApproachTile(activeCourse, step, p) ?? undefined) : undefined;
            const target = targetOf(step);
            await weaveWhileRunning(s, target, weave, { alchIds: o.alchIds, reassertWalk });
        }
        if (still >= 1) await advance(C.steps[i]!);
    }

    live();
    // An account that starts on a platform at the target level lands before the XP of that step shows.
    if (!doneGoal() || (xp() <= beforeXp && !o.endOnGround)) throw Error('agility goal or XP effect absent');
    return report();
}

interface BrimhavenCtx {
    live: () => void;
    tick: () => Promise<void>;
    health: () => Promise<void>;
    low: () => boolean;
    click: (step: Step, speculative?: boolean) => Promise<void>;
    xp: () => number;
    base: () => number;
    hp: () => number;
    pos: () => Pos;
    end: number;
    beforeXp: number;
    beforeLevel: number;
    start: number;
    fallText: (t: string) => boolean;
    eats: () => number;
    falls: () => void;
    pitExit: () => void;
    getCounters: () => { laps: number; falls: number; pitExits: number; eats: number };
    entry: AgilityEntrySummary;
}

async function runBrimhavenArena(s: Session, o: AgilityOptions, ctx: BrimhavenCtx): Promise<AgilityResult> {
    const coins = () => countById(s.sdk.getInventory(), 995);
    const ticketCount = () => countById(s.sdk.getInventory(), BRIMHAVEN_ARENA.ticketId);
    const ladderDown = () => (s.sdk.getState()?.nearbyLocs ?? []).find(l => l.id === BRIMHAVEN_ARENA.ladderDown.id);

    if (!inBrimhavenArena(ctx.pos()) && !inBrimhavenPit(ctx.pos())) {
        if (ctx.pos().level !== 0) throw Error('unsupported entry plane');
        if (!brimhavenPaid(s) && coins() < BRIMHAVEN_ARENA.feeCoins) {
            throw Error(`brimhaven entry needs ${BRIMHAVEN_ARENA.feeCoins} carried coins`);
        }
        const entryEnd = Math.min(ctx.end, s.tick() + o.entryTicks);
        ctx.entry.route = 'brimhaven';
        if (Math.max(Math.abs(ctx.pos().worldX - BRIMHAVEN_ARENA.entry.x), Math.abs(ctx.pos().worldZ - BRIMHAVEN_ARENA.entry.z)) > 8) {
            const ac = new AbortController();
            const off = s.onTick(() => {
                if (s.tick() >= entryEnd || ctx.hp() <= 0 || o.stop?.()) ac.abort('brimhaven entry interrupted');
            });
            let move;
            try {
                move = await goTo(s, await getWorld(), { ...BRIMHAVEN_ARENA.entry }, accountOf(s), { legTimeoutTicks: Math.min(200, o.entryTicks), signal: ac.signal });
            } finally {
                off();
            }
            ctx.live();
            if (!move.ok) throw Error(`brimhaven entry travel failed: ${move.detail}`);
        }
        const c0 = coins();
        await payBrimhavenFee(s, entryEnd, ctx.live, ctx.tick);
        ctx.entry.coinsSpent = Math.max(0, c0 - coins());
        while (!inBrimhavenArena(ctx.pos()) && s.tick() < entryEnd) {
            await ctx.health();
            const down = ladderDown();
            await ctx.click({
                name: 'brimhaven-ladder-down',
                id: down?.id ?? BRIMHAVEN_ARENA.ladderDown.id,
                x: down?.x ?? BRIMHAVEN_ARENA.ladderDown.x,
                z: down?.z ?? BRIMHAVEN_ARENA.ladderDown.z,
            });
            await ctx.tick();
        }
        if (!inBrimhavenArena(ctx.pos())) throw Error('brimhaven arena entry unobserved');
    }

    let tags = 0;
    let lastTagXp = ctx.xp();
    let stepStart = s.tick();
    let previousTile = '';
    let still = 0;
    let activeObstacle: { key: string; startZone: string } | null = null;
    let avoidObstacleKey = '';
    let lastHintKey = '';
    const tickets0 = ticketCount();
    let lastTickets = tickets0;

    const targetReached = () => (o.stopOnMaxLaps ? tags >= o.maxLaps : ctx.base() >= o.target);
    const seen = new Set<string>();
    for (const m of s.sdk.getState()?.gameMessages ?? []) seen.add(`${m.observationId}:${m.tick}:${m.text}`);

    while (!targetReached()) {
        ctx.live();
        if (ctx.low()) await ctx.health();
        for (const m of s.sdk.getState()?.gameMessages ?? []) {
            const key = `${m.observationId}:${m.tick}:${m.text}`;
            if (seen.has(key)) continue;
            seen.add(key);
            if (ctx.fallText(m.text)) ctx.falls();
        }
        // A tag is a held-ticket rise: pillars give no XP, and refusal messages also name tickets.
        const heldTickets = ticketCount();
        if (heldTickets > lastTickets) {
            tags += heldTickets - lastTickets;
            stepStart = s.tick();
            if (targetReached()) break;
        }
        lastTickets = heldTickets;

        const p = ctx.pos();
        const tileKey = `${p.worldX},${p.worldZ},${p.level}`;
        still = tileKey === previousTile ? still + 1 : 0;
        previousTile = tileKey;

        // A server p_delay (obstacle forcemove, trap knockback) refuses every click; count it as activity, not a stall,
        // so the active obstacle is kept once the delay ends.
        if (s.sdk.getState()?.player?.delayed) {
            still = 0;
            await ctx.tick();
            continue;
        }
        if (inBrimhavenPit(p)) {
            activeObstacle = null;
            avoidObstacleKey = '';
            const rope = (s.sdk.getState()?.nearbyLocs ?? [])
                .filter(l => l.id === BRIMHAVEN_ARENA.climbRopeId)
                .sort((a, b) => a.distance - b.distance)[0];
            if (!rope) throw Error('brimhaven pit climbing rope unobserved');
            await ctx.click({ name: 'brimhaven-rope-up', id: rope.id, x: rope.x, z: rope.z });
            await ctx.tick();
            if (inBrimhavenArena(ctx.pos())) ctx.pitExit();
            continue;
        }
        if (!inBrimhavenArena(p)) throw Error('left brimhaven arena or died');

        const curXp = ctx.xp();
        if (curXp > lastTagXp) {
            lastTagXp = curXp;
            stepStart = s.tick();
            if (activeObstacle) {
                avoidObstacleKey = activeObstacle.key;
                activeObstacle = null;
            }
            still = 0;
            console.log(`AGILITY_PROGRESS level=${ctx.base()} xp=${curXp} tick=${s.tick()} step=brimhaven`);
            if (targetReached()) break;
        }
        if (s.tick() - stepStart >= o.progressTicks) {
            throw Error('no observed progress at brimhaven');
        }

        const zone = brimhavenPlatformZone(p);
        if (activeObstacle && zone !== activeObstacle.startZone) {
            avoidObstacleKey = activeObstacle.key;
            activeObstacle = null;
        }

        const client = s.client as { hintType?: number; hintTileX?: number; hintTileZ?: number } | undefined;
        const hintTarget = client?.hintType === 2 && Number.isInteger(client.hintTileX) && Number.isInteger(client.hintTileZ)
            ? { x: client.hintTileX!, z: client.hintTileZ! }
            : undefined;
        const hintKey = hintTarget ? `${hintTarget.x},${hintTarget.z}` : '';
        const curAnim = s.sdk.getState()?.player?.animId ?? -1;
        if (hintKey !== lastHintKey) {
            lastHintKey = hintKey;
            if (curAnim === -1) {
                activeObstacle = null;
                avoidObstacleKey = '';
            }
        }

        const locs = s.sdk.getState()?.nearbyLocs ?? [];
        const activePillar = hintTarget
            ? locs.find(l => BRIMHAVEN_ARENA.pillarLocIds.includes(l.id) && l.x === hintTarget.x && l.z === hintTarget.z)
            : locs.filter(l => BRIMHAVEN_ARENA.pillarLocIds.includes(l.id)).sort((a, b) => a.distance - b.distance)[0];

        if (activePillar && activePillar.distance <= 5) {
            activeObstacle = null;
            await ctx.click({ name: 'brimhaven-pillar', id: activePillar.id, x: activePillar.x, z: activePillar.z });
            await ctx.tick();
            continue;
        }

        // Hold the active obstacle while running toward it or animating; only switch once idle or after zone/XP advance.
        if (activeObstacle) {
            if (still === 0 || curAnim !== -1) {
                await ctx.tick();
                continue;
            }
            avoidObstacleKey = activeObstacle.key;
            activeObstacle = null;
        }

        const level = ctx.base();
        const candidates = locs
            .filter(l => {
                if (!BRIMHAVEN_ARENA.obstacleIds.has(l.id)) return false;
                const minLv = BRIMHAVEN_ARENA.obstacleMinLevel.get(l.id) ?? 1;
                return level >= minLv;
            })
            .sort((a, b) => {
                const aScore = hintTarget ? Math.abs(a.x - hintTarget.x) + Math.abs(a.z - hintTarget.z) : a.distance;
                const bScore = hintTarget ? Math.abs(b.x - hintTarget.x) + Math.abs(b.z - hintTarget.z) : b.distance;
                return aScore - bScore;
            });
        const picked = candidates.find(l => `${l.id}:${l.x},${l.z}` !== avoidObstacleKey) ?? candidates[0];
        if (!picked) {
            await ctx.tick();
            continue;
        }
        activeObstacle = { key: `${picked.id}:${picked.x},${picked.z}`, startZone: zone };
        await ctx.click({ name: `brimhaven-${picked.id}`, id: picked.id, x: picked.x, z: picked.z });
        await ctx.tick();
    }

    if (o.tradeTickets && ticketCount() > 0 && inBrimhavenArena(ctx.pos())) {
        ctx.live();
        if (s.sdk.getState()?.player?.delayed) {
            await waitUntil(s, () => !s.sdk.getState()?.player?.delayed, { timeoutTicks: 8 });
        }
        const up = (s.sdk.getState()?.nearbyLocs ?? []).find(l => l.id === BRIMHAVEN_ARENA.ladderUp.id) ?? BRIMHAVEN_ARENA.ladderUp;
        await s.direct({ type: 'interactLoc', x: up.x, z: up.z, locId: up.id, optionIndex: 1, reason: 'SDK' });
        await waitUntil(s, () => !inBrimhavenArena(ctx.pos()), { timeoutTicks: 15 });
        ctx.live();
        const trader = (s.sdk.getState()?.nearbyNpcs ?? []).find(n => /jack/i.test(n.name));
        if (trader) {
            const op = trader.optionsWithIndex.find(x => /trade/i.test(x.text)) ?? trader.optionsWithIndex[0];
            if (op) {
                const reply = await s.sdk.sendInteractNpc(trader.index, op.opIndex);
                if (reply.success && await waitUntil(s, () => !!s.sdk.getState()?.interface?.isOpen, { timeoutTicks: 10 })) {
                    ctx.live();
                    const ticketsBefore = ticketCount();
                    const btn = componentId('agilityarena_trade:com_94');
                    await s.direct({ type: 'clickComponent', componentId: btn, reason: 'SDK' });
                    await waitUntil(s, () => ticketCount() < ticketsBefore, { timeoutTicks: 6 });
                }
            }
        }
    }

    ctx.live();
    if ((!o.stopOnMaxLaps && ctx.base() < o.target) || (o.stopOnMaxLaps && tags < o.maxLaps) || (ctx.xp() <= ctx.beforeXp && ticketCount() <= tickets0)) {
        throw Error('agility goal or XP effect absent');
    }
    const counters = ctx.getCounters();
    return {
        ok: true,
        at: new Date().toISOString(),
        course: 'brimhaven',
        target: o.target,
        beforeLevel: ctx.beforeLevel,
        level: ctx.base(),
        xpGained: ctx.xp() - ctx.beforeXp,
        laps: tags,
        falls: counters.falls,
        pitExits: counters.pitExits,
        eats: counters.eats,
        finalHp: ctx.hp(),
        entry: ctx.entry,
        ticks: s.tick() - ctx.start,
        tickets: ticketCount(),
        ticketsGained: ticketCount() - tickets0,
    };
}

export async function runAgilitySession(
    s: Session,
    rawCfg: AgilityConfig,
): Promise<AgilitySessionOutcome> {
    const cfg = normalizeAgilityConfig(rawCfg);
    if (cfg.course === 'ape-atoll') {
        return {
            ok: false,
            kind: 'refused',
            detail: 'ape-atoll agility course is unsupported on this rev-289 server',
            delta: { elapsedTicks: 0 },
        };
    }
    const startTick = s.tick?.() ?? 0;
    try {
        const opts = agilityOptions(cfg.course, String(cfg.targetLevel), cfg.env);
        if (cfg.maxLaps !== undefined) opts.maxLaps = cfg.maxLaps;
        if (cfg.stopOnMaxLaps !== undefined) opts.stopOnMaxLaps = cfg.stopOnMaxLaps;
        if (cfg.endOnGround !== undefined) opts.endOnGround = cfg.endOnGround;
        if (cfg.maxTicks !== undefined) opts.maxTicks = cfg.maxTicks;
        if (cfg.progressTicks !== undefined) opts.progressTicks = cfg.progressTicks;
        if (cfg.entryTicks !== undefined) opts.entryTicks = cfg.entryTicks;
        if (cfg.usePotion !== undefined) opts.potion = cfg.usePotion;
        if (cfg.barcrawl !== undefined) opts.barcrawl = cfg.barcrawl;
        if (cfg.tradeTickets !== undefined) opts.tradeTickets = cfg.tradeTickets;
        if (cfg.weave !== undefined) opts.weave = cfg.weave;
        if (cfg.alchIds !== undefined) opts.alchIds = cfg.alchIds;
        if (cfg.stop !== undefined) opts.stop = cfg.stop;
        if (cfg.mayClick !== undefined) opts.mayClick = cfg.mayClick;

        const result = await runAgility(s, opts);
        return {
            ok: result.ok,
            kind: result.ok ? 'completed' : 'failed',
            detail: `agility-order ${result.course} level=${result.level} target=${result.target} xp=${result.xpGained}`,
            delta: {
                xp: { Agility: result.xpGained },
                ...(result.entry.coinsSpent > 0 ? { coins: -result.entry.coinsSpent } : {}),
                ...(result.ticketsGained ? { items: { [BRIMHAVEN_ARENA.ticketId]: result.ticketsGained } } : {}),
                elapsedTicks: result.ticks,
            },
            result,
        };
    } catch (error) {
        const detail = String(error);
        const elapsedTicks = Math.max(0, (s.tick?.() ?? startTick) - startTick);
        const lower = detail.toLowerCase();
        const kind = errorNamesDeath(detail)
            ? 'died'
            : lower.includes('interrupted')
                ? 'aborted'
                : /already at target|unsupported|requires|missing owned|no owned food|needs \d+ carried/.test(lower)
                    ? 'refused'
                    : 'failed';
        return { ok: false, kind, detail, delta: { elapsedTicks } };
    }
}
