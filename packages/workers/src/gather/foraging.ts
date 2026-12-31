// Consolidated foraging module: flax, wool, feathers, ground spawns, Cooks' Guild grapes, and Taverley crystal chests.
import { sendTalkPlan } from '../../../core/src/boat';
import { resolve } from 'node:path';
import { loadNpcs } from '../../../knowledge/src/runtime-catalog';
import { accountOf, countItems, finish, getWorld, openBot, randomEventsOf, sessionDied } from '../../../core/src/bot';
import { openBankFast, withdrawManyFast } from '../../../core/src/bank-fast';
import { bankCargo, courierWaiting } from '../../../core/src/cargo';
import { depositObserved, depositPack, UNBANKABLE } from '../../../core/src/deposit';
import { openBankOrChest, walkFromBank } from '../../../core/src/bank-trip';
import { plainMealIds } from '../../../core/src/meals';
import { FIRE_TICKS, gatherItems, KILL_SOURCES, LOC_SOURCES, LOGS, NEAR_BLOCKED, PICK_SOURCES, raceObjTake, SHORN_SHEEP, TINDERBOX, WOOLLY_SHEEP } from '../../../core/src/gather';
import { objSpawns } from '../../../core/src/spawn-index';
import { isAnyWindowOpen } from '../../../core/src/windows';
import type { Session } from '../../../core/src/inprocess';
import { ledgerPhaseOf, setLedgerPhase } from '../../../core/src/ledger';
import { holdSessionPrayer, wildernessLevel } from '../../../core/src/prayer-guard';
import { ironmanGroundRules } from '../../../core/src/ironman-ground';
import { canSessionLootGroundItem, guardGatedSession } from '../../../core/src/loot';
import { opportunisticShopDecision } from '../../../core/src/shop-seen';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { offlineRespawnAsk } from '../../../core/src/wait-offline';
import { levelForXp, xpForLevel } from '../../../core/src/xp-curve';
import { goTo, sessionWalker, walkPath } from '../../../core/src/walk';
import type { Tile } from '../../../core/src/world';
import {
    awayFrom as defaultAwayFrom,
    defaultApproach,
    defaultNearestBanks,
    defaultWalkTargetPersist,
} from './runtime';
import type { GatherExternalDeps, GatherOutcome, NormalizedGatherConfig } from './types';
import { FALADOR_WEST_BANK } from '../logistics/recover';
import { isStopFilePresent } from '../stop';
import { countById, countWhere } from '../../../core/src/inventory-count';

const ROOT = resolve(import.meta.dir, '../../../..');

// ---------------------------------------------------------------------------
// 1. Seers' Village Flax (`foraging:flax`)
// ---------------------------------------------------------------------------
const FLAX_FIELD = { x: 2744, z: 3445 };
const SEERS_BANK = { x: 2727, z: 3492 };
const FLAX_APPROACH_FROM = 80;

export interface FlaxOptions {
    cap: number;
    bankAt: number;
    stop?: () => boolean;
    approach?: (stop: () => boolean) => Promise<boolean>;
    walk?: (x: number, z: number, tol: number, stop: () => boolean, remaining: number) => Promise<boolean>;
    cargo?: (s: Session, stopped: () => boolean) => Promise<void>;
    waiting?: () => boolean;
    deps?: GatherExternalDeps;
}

export async function runFlax(s: Session, o: FlaxOptions) {
    if (!Number.isInteger(o.cap) || o.cap < 1 || !Number.isInteger(o.bankAt) || o.bankAt < 1 || o.bankAt > 28) {
        throw new Error('invalid flax CAP/BANK_AT');
    }
    const CAP = o.cap;
    const BANK_AT = o.bankAt;
    const pos = () => s.sdk.getState()?.player;
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const flaxCount = () => countItems(s, /^flax$/i);
    const freeSpace = () => 28 - s.sdk.getInventory().length;
    const t0 = s.tick();
    const used = () => s.tick() - t0;
    let ended = false;
    let died = false;
    const life = pos()?.lifeId;
    const respawns = pos()?.respawnCount ?? 0;
    void s.ended.then(() => { ended = true; });
    let stopped = false;
    let cleanupDeadline: number | undefined;
    const terminal = () => ended || died || (stopped ||= !!o.stop?.());
    const over = () => used() >= CAP || terminal();
    const cleanupOver = () => terminal() || s.tick() >= (cleanupDeadline ?? s.tick());
    const waiting = o.waiting ?? (() => courierWaiting(s.name));
    let finalBankConfirmed = false;
    let bankObservedAt = 0;
    let failure = '';

    const hp0 = hp();
    let hpMin = hp0;
    const off = s.onTick(() => {
        if (hp0 > 0) hpMin = Math.min(hpMin, hp());
        stopped ||= !!o.stop?.();
        const p = pos();
        if (p?.isDead || (p?.respawnCount ?? 0) > respawns || (life !== undefined && (p?.lifeId ?? life) !== life)) {
            died = true;
        }
    });

    let picks = 0;
    let banked = 0;
    let bankTrips = 0;
    let walkTicks = 0;

    const walk = async (x: number, z: number, tol = 2, stop = over): Promise<boolean> => {
        const a = s.tick();
        for (let i = 0; i < 3 && !stop(); i++) {
            const p = pos();
            if (p && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= tol) break;
            const remaining = Math.max(0, (cleanupDeadline ?? t0 + CAP) - s.tick());
            if (o.walk) {
                if (!(await o.walk(x, z, tol, stop, remaining))) break;
                continue;
            }
            const r = await walkPath(await sessionWalker(s), [{ x, z, tol }], { stop, maxTicks: remaining });
            if (!r.ok) {
                console.log(`WALK fail ${r.detail} ticks=${r.ticks}`);
                if (/walk danger|no path|no route/i.test(r.detail ?? '')) throw Error(r.detail!);
                await waitTicks(s, 1);
            }
        }
        walkTicks += s.tick() - a;
        const p = pos();
        return !!p && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= tol;
    };

    const bank = async (final = false): Promise<boolean> => {
        const stop = final ? cleanupOver : over;
        const n = flaxCount();
        if (!final && n === 0 && !waiting()) return false;
        if (stop() || !(await walk(SEERS_BANK.x, SEERS_BANK.z, 2, stop)) || stop()) return false;
        await s.bot.dismissBlockingUI();
        if (stop()) return false;
        if (!s.sdk.getState()?.bank?.isOpen || !s.bankObservation?.()) {
            const generation = s.bankObservation?.()?.generation ?? 0;
            const b = await s.bot.openBank();
            if (
                !b.success
                || !(await waitUntil(s, () => stop() || (!!s.sdk.getState()?.bank?.isOpen && (s.bankObservation?.()?.generation ?? 0) > generation), {
                    timeoutTicks: 15,
                }))
                || stop()
            ) {
                return false;
            }
        }
        const before = s.bankObservation?.();
        if (!before || !s.sdk.getState()?.bank?.isOpen) return false;
        const bankFlax = () => countWhere((s.bankObservation?.()?.items ?? []), i => /^flax$/i.test(i.name));
        const original = bankFlax();
        if (n > 0) {
            if (!(await s.bot.depositItem(/^flax$/i, -1)).success) return false;
            await waitUntil(s, () => stop() || (flaxCount() === 0 && bankFlax() === original + n && (s.bankObservation?.()?.generation ?? 0) > before.generation), {
                timeoutTicks: 10,
            });
            if (stop() || flaxCount() !== 0 || bankFlax() !== original + n || (s.bankObservation?.()?.generation ?? 0) <= before.generation) {
                return false;
            }
            banked += n;
        }
        bankTrips++;
        if (stop()) return false;
        await (o.cargo ?? ((session, halt) => bankCargo(session, [/^flax$/i], 0, { stopped: halt })))(s, stop);
        const observed = s.bankObservation?.();
        const confirmed = !stop() && !!s.sdk.getState()?.bank?.isOpen && !!observed && flaxCount() === 0;
        if (confirmed) bankObservedAt = observed!.at;
        if (!stop()) await s.bot.closeInterface();
        console.log(`MILESTONE bank t=${used()} banked=${banked} totalPicks=${picks}`);
        return confirmed;
    };

    const awayFn = o.deps?.awayFrom ?? defaultAwayFrom;
    const field = { ...FLAX_FIELD, level: 0 };
    const away = () => awayFn(pos(), field, FLAX_APPROACH_FROM);
    console.log(`START flax gatherer ${s.name} at=${pos()?.worldX},${pos()?.worldZ},${pos()?.level ?? 0}`);
    try {
        if (away() && !over()) {
            const prevPhase = ledgerPhaseOf(s);
            setLedgerPhase(s, 'route-plan');
            let reached = false;
            try {
                reached = o.approach ? await o.approach(over) : (await defaultApproach(s, field, over, o.deps)).ok;
            } finally {
                setLedgerPhase(s, prevPhase);
            }
            if (!reached && away() && !over()) failure = 'no flax progress: no route to the flax field';
            console.log(`MILESTONE approach t=${used()} at=${pos()?.worldX},${pos()?.worldZ},${pos()?.level ?? 0}`);
        }
        while (!over() && !failure) {
            if (flaxCount() >= BANK_AT || waiting() || (flaxCount() > 0 && freeSpace() === 0)) {
                if (!(await bank())) {
                    if (!over()) failure = 'no flax progress: production bank unconfirmed';
                    break;
                }
                continue;
            }
            const p = pos();
            if (!p) {
                await waitTicks(s, 1);
                continue;
            }
            if (Math.max(Math.abs(p.worldX - FLAX_FIELD.x), Math.abs(p.worldZ - FLAX_FIELD.z)) > 15) {
                await walk(FLAX_FIELD.x, FLAX_FIELD.z, 5);
                continue;
            }
            const loc = s.sdk.findNearbyLoc(/^flax$/i);
            if (!loc) {
                await walk(FLAX_FIELD.x, FLAX_FIELD.z, 4);
                await waitTicks(s, 1);
                continue;
            }
            const before = flaxCount();
            await s.bot.interactLoc(loc, 'Pick');
            await waitUntil(
                s,
                st =>
                    over()
                    || flaxCount() > before
                    || !(st?.nearbyLocs ?? []).some((l: any) => l.id === loc.id && l.x === loc.x && l.z === loc.z),
                { timeoutTicks: 6 },
            );
            if (flaxCount() > before) picks++;
        }
    } catch (e) {
        failure = String(e);
    }
    const skipUnreachableFinalBank = !!failure && flaxCount() === 0 && picks === 0 && /no route|walk danger|no path/i.test(failure);
    if (!terminal() && !skipUnreachableFinalBank) {
        cleanupDeadline = s.tick() + 240;
        try {
            finalBankConfirmed = await bank(true);
        } catch (e) {
            failure ||= String(e);
        }
    }
    off();
    const held = flaxCount();
    const ok = picks > 0 && !terminal() && !failure && finalBankConfirmed && held === 0;
    if (!ok) failure ||= stopped ? 'stop-file' : died ? 'died' : ended ? 'session-ended' : 'no flax progress: final bank unconfirmed';
    return {
        ok,
        picks,
        banked,
        held,
        bankTrips,
        walkTicks,
        hpMin,
        died,
        ended,
        stopped,
        finalBankConfirmed,
        bankObservedAt,
        ticks: used(),
        failure,
        flaxPer1kTicks: ((picks * 1000) / Math.max(1, used())).toFixed(2),
    };
}

// ---------------------------------------------------------------------------
// 2. Lumbridge Wool (`foraging:wool`)
// ---------------------------------------------------------------------------
/** Spins the wool of the pack. The buttons of a prayer flick clear the Make X queue (protectfrommelee.rs2
 *  p_clearpendingaction), so the prayer guard sends none meanwhile: a prayer that a fight left on stays unflicked here. */
export async function spinQuestWool(s: Session, stopped: () => boolean): Promise<number> {
    const prayers = holdSessionPrayer(s.sdk);
    try { return await spinHeldWool(s, stopped); } finally { prayers.release(); }
}

async function spinHeldWool(s: Session, stopped: () => boolean): Promise<number> {
    const wool = () => countItems(s, /^wool$/i);
    const balls = () => countItems(s, /^ball of wool$/i);
    const startingBalls = balls();
    const wheel = s.sdk.findNearbyLoc(/^spinning wheel$/i);
    if (!wheel) throw Error('missing spinning wheel');
    const craftXp = (): number | undefined => s.sdk.getSkill?.('Crafting')?.experience;
    const startingXp = craftXp();
    // Whole XP for each ball spun so far in this call; unknown until the first ball.
    const xpPerBall = (): number | undefined => {
        const made = balls() - startingBalls, xp = craftXp();
        return made > 0 && xp !== undefined && startingXp !== undefined && xp > startingXp ? (xp - startingXp) / made : undefined;
    };
    const firstWoolSlot = (): number | undefined => {
        const items = s.sdk.getInventory?.() ?? (s.sdk.getState()?.inventory as { name: string; slot?: number }[] | undefined) ?? [];
        const item = items.find(i => /^wool$/i.test(i.name) && typeof i.slot === 'number');
        return item?.slot;
    };

    const continuePage = () => {
        const dialog = s.sdk.getDialog();
        if (dialog?.isOpen && dialog.options.length === 1 && /continue/i.test(dialog.options[0]!.text)) return dialog;
    };
    const clearLevelUp = async () => {
        if (stopped() || !continuePage()) return;
        const close = await s.sdk.sendCloseModal();
        if (!close.success || !await waitUntil(s, () => stopped() || !s.sdk.getDialog()?.isOpen, { timeoutTicks: 4 })) {
            throw Error('wool spinning level-up did not close');
        }
    };
    const makeX = () => {
        const dialog = s.sdk.getDialog();
        if (!dialog?.isOpen || !dialog.options.some(o => o.componentId === 8874 && /wool$/i.test(o.text))) return;
        return dialog.options.find(o => o.componentId === 8871);
    };

    // Each Crafting level-up clears the Make X queue. The close and the wheel click go out in one tick: the server runs
    // the close first, so the menu opens a tick sooner than after an observed close.
    const spinOp = (wheel as { optionsWithIndex?: { text: string; opIndex: number }[] }).optionsWithIndex?.find(o => /^spin$/i.test(o.text))?.opIndex;
    const canLocU = typeof s.sdk.sendUseItemOnLoc === 'function';
    const wheelTimeout = Math.max(8, ((wheel as { distance?: number }).distance ?? 0) + 6);
    // The server drops a spin when its random event roll is due (spinning.rs2 `afk_event`): the menu closes, no wool turns
    // and no message comes, also with the events off. The next click works. Live HaggisNew lost its whole Make X so.
    let dropped = 0;
    const clickAgain = () => ++dropped <= 3;
    while (wool() > 0 && !stopped()) {
        const raw0 = wool(), product0 = balls();
        const xp0 = craftXp(), perBall = xpPerBall();
        const toLevel = ballsToLevel(xp0, perBall);
        const woolSlot = canLocU ? firstWoolSlot() : undefined;
        // OPLOCU (@craft_spinning) converts on tick T and runs p_delay(2) (delayedUntil = T + 3, next action accepted
        // on T + 4): 4 ticks for 1 ball vs 5 for Make 10 and 6 for Make X. Take it on 1-ball batches (last wool or
        // 1 ball to level-up) and to measure xpPerBall on ball 1 when >10 wool would otherwise open Make X.
        const useLocU = woolSlot !== undefined && (
            raw0 === 1
            || toLevel === 1
            || (perBall === undefined && raw0 > 10 && xp0 !== undefined && levelForXp(xp0) < 99)
        );
        if (useLocU) {
            if (continuePage()) {
                if (!(await s.sdk.sendCloseModal()).success) throw Error('wool spinning level-up close refused');
            } else if (s.sdk.getDialog()?.isOpen) {
                throw Error('unexpected dialogue before wool spinning');
            }
            const used = await s.sdk.sendUseItemOnLoc(woolSlot, wheel.x, wheel.z, wheel.id);
            if (!used.success) throw Error(`wool wheel use refused: ${used.message}`);
            const observed = await waitUntil(s, () => stopped() || wool() !== raw0 || balls() !== product0, { timeoutTicks: wheelTimeout });
            if (stopped()) break;
            const nextRaw = wool(), nextProduct = balls();
            if (!observed && clickAgain()) continue;
            if (!observed || nextRaw > raw0 || raw0 - nextRaw !== nextProduct - product0) throw Error('wool conversion unobserved');
            dropped = 0;
            // p_delay(2) clears in processPlayers of execTick + 3, when any queued advancestat modal also opens; wait
            // until execTick + 3 so the next packet lands in processClientsIn of execTick + 4.
            const readyAt = s.tick() + 3;
            await waitUntil(s, () => stopped() || s.tick() >= readyAt, { timeoutTicks: 4 });
            continue;
        }
        let clicked = false;
        if (spinOp !== undefined && continuePage()) {
            if (!(await s.sdk.sendCloseModal()).success) throw Error('wool spinning level-up close refused');
            clicked = (await s.sdk.sendInteractLoc(wheel.x, wheel.z, wheel.id, spinOp)).success;
        }
        if (!clicked) {
            await clearLevelUp();
            if (stopped()) break;
            if (s.sdk.getDialog()?.isOpen) throw Error('unexpected dialogue before wool spinning');
            const opened = await s.bot.interactLoc(wheel, 'Spin');
            if (!opened.success) throw Error(`wool wheel refused: ${opened.message}`);
        }
        if (!await waitUntil(s, () => stopped() || !!makeX(), { timeoutTicks: wheelTimeout })) {
            throw Error(`wool Make X menu unobserved: ${JSON.stringify(s.sdk.getDialog()?.options ?? [])}`);
        }
        if (stopped()) break;
        const option = makeX();
        if (!option) throw Error('wool Make X menu disappeared');
        let raw = wool(), product = balls();
        // Make 10 (8872) starts the queue on the click itself; Make X waits one more tick for the count prompt. A
        // level-up stops either batch, so Make 10 is taken when the wool or the next level-up ends the batch by ten.
        const make10 = s.sdk.getDialog()?.options.find(o => o.componentId === 8872);
        const tenFits = !!make10 && (raw <= 10 || ballsToLevel(craftXp(), xpPerBall()) <= 9);
        let batch = tenFits ? Math.min(10, raw) : raw;
        if (!(await s.sdk.sendClickDialog(tenFits ? make10!.index : option.index)).success) throw Error('wool Make X refused');
        if (stopped()) break;
        if (!tenFits && !(await s.sdk.sendCountDialog(raw)).success) throw Error('wool count submit refused');

        while (raw > 0 && batch > 0 && !stopped()) {
            const observed = await waitUntil(s, () => stopped() || wool() !== raw || balls() !== product || !!continuePage(), { timeoutTicks: 8 });
            if (stopped()) break;
            const nextRaw = wool(), nextProduct = balls();
            if (!observed && clickAgain()) break;
            if (!observed || nextRaw > raw || raw - nextRaw !== nextProduct - product) throw Error('wool conversion unobserved');
            dropped = 0;
            batch -= raw - nextRaw;
            raw = nextRaw;
            product = nextProduct;
            // Closing a level-up clears the queue. Resume with the wool still in the pack.
            if (continuePage()) break;
        }
    }
    if (!stopped() && continuePage()) {
        if (!(await s.sdk.sendCloseModal()).success) throw Error('wool spinning level-up did not close');
    }
    return balls() - startingBalls;
}

// Balls left until the next level-up at `perBall` XP each; Infinity when either is unknown or at level 99.
export function ballsToLevel(xp: number | undefined, perBall: number | undefined): number {
    if (xp === undefined || perBall === undefined || !(perBall > 0)) return Infinity;
    const level = levelForXp(xp);
    return level >= 99 ? Infinity : Math.ceil((xpForLevel(level + 1) - xp) / perBall);
}

// Inside the fences of Fred's sheep pen, which hold all 16 woolly sheep spawns (maps m49_50, m49_51, m50_50, m50_51).
export const inSheepPen = (p: { worldX: number; worldZ: number; level: number } | null | undefined): boolean =>
    !!p && p.level === 0 && p.worldX >= 3193 && p.worldX <= 3212 && p.worldZ >= 3257 && p.worldZ <= 3275;

// Tile immediately inside Fred's south-east pen gate (gate at 3213,3261-3262) so non-stile approaches start on the SE cluster.
export const SHEEP_PEN_GATE_ENTRY = { x: 3211, z: 3262 } as const;

export type SheepCandidate = { id: number; index: number; distance: number; x?: number; z?: number; reachable?: boolean };

// Prefer reachable woolly sheep inside Fred's pen and penalize recently escaped sheep (playerescape runs ~5 ticks) by +4 distance without idling.
export function pickWoollySheep<T extends SheepCandidate>(
    npcs: readonly T[] | undefined,
    escapedAt: ReadonlyMap<number, number>,
    tick: number,
    opts: { insideOnly?: boolean } = {},
): T | undefined {
    const woolly = (npcs ?? []).filter(
        n => WOOLLY_SHEEP.includes(n.id) && (!opts.insideOnly || n.x === undefined || n.z === undefined || inSheepPen({ worldX: n.x, worldZ: n.z, level: 0 })),
    );
    if (woolly.length === 0) return undefined;
    const reachable = woolly.filter(n => n.reachable !== false);
    const pool = reachable.length > 0 ? reachable : woolly;
    const score = (n: T) => {
        const escaped = escapedAt.get(n.index);
        const outside = n.x !== undefined && n.z !== undefined && !inSheepPen({ worldX: n.x, worldZ: n.z, level: 0 }) ? 6 : 0;
        return n.distance + outside + (escaped !== undefined && tick - escaped <= 5 ? 4 : 0);
    };
    return pool.sort((a, b) => score(a) - score(b) || a.distance - b.distance)[0];
}

// Server-truth talk plan for Duke Horacio's Rune Mysteries start (@multi2: 10 USER_EVENT packets = 2 server ticks).
// duke_horacio.rs2:2-35 sets %runemysteries = 1 at token 8 and adds Air talisman (1438) after token 10.
export const DUKE_TALISMAN_PLAN = ['R', 2461, 'R', 'R', 'R', 'R', 2461, 'R', 'R', 'R'] as const;

export const sendDukeTalkPlan = (client: unknown, plan: readonly ('R' | number)[] = DUKE_TALISMAN_PLAN): number => sendTalkPlan(client, plan);

const AIR_TALISMAN = 1438;
const LUMBRIDGE_SPIN_DOOR = { x: 3207, z: 3214 };
const LUMBRIDGE_DUKE_DOOR = { x: 3207, z: 3222 };
const LUMBRIDGE_NORTH_STAIRS = { x: 3204, z: 3229 };
const LUMBRIDGE_NORTH_GROUND_DOOR = { x: 3215, z: 3225 };

// From Aubury to the shears, the Lumbridge bridge makes the observed walk 307 tiles
// despite a straight distance of 114. Keep goTo's live exposure, door and position checks.
export function woolBridgePlan(player: { worldX: number; worldZ: number; level: number } | null | undefined, to: Tile) {
    if (player?.level !== 0 || player.worldX !== 3252 || player.worldZ !== 3420 ||
        to.level !== 0 || to.x !== 3152 || to.z !== 3306) return undefined;
    return {
        from: { x: player.worldX, z: player.worldZ, level: 0 }, to,
        plan: { cost: 307, legs: [
            { kind: 'walk' as const, to: { x: 3240, z: 3265, level: 0 } },
            { kind: 'walk' as const, to },
        ] },
    };
}

/** The fixed shears west of Fred's farm (maps/m49_51.jm2). No wall or door stands near them. Bench: extra:strict-wool-ground-shears. */
export const GROUND_SHEARS = { x: 3152, z: 3306, id: 1735 } as const;

/** Takes the ground shears. A click that the server drops leaves them on the ground, so the next try clicks again. */
export async function takeGroundShears(s: Session, stop: () => boolean): Promise<void> {
    const { x, z, id } = GROUND_SHEARS;
    const held = (state: { inventory?: { id: number; count: number }[] } | null | undefined) => countById(state?.inventory, id);
    const had = held(s.sdk.getState());
    let last = '';
    for (let tries = 0; tries < 4 && !stop(); tries++) {
        const raced = await raceObjTake(s, {
            items: state => ((state?.groundItems ?? []) as { id: number; x: number; z: number }[]).filter(i => i.id === id && i.x === x && i.z === z),
            held, stop, timeoutTicks: 60, settleTicks: 5,
        });
        if (raced.kind === 'taken' || held(s.sdk.getState()) > had) return;
        if (raced.kind === 'timeout') break;
        last = raced.kind;
        const at = s.sdk.getState()?.player;
        console.log(`GROUND_SHEARS ${JSON.stringify({ tries: tries + 1, result: last, at: [at?.worldX, at?.worldZ, at?.level], tick: s.tick() })}`);
    }
    throw Error(last ? `ground shears pickup unobserved (${last})` : 'ground shears unavailable');
}

const ASHES = 592;
/** The two log spawns north of the Draynor bank (maps/m48_51.jm2), on the way to the shears. */
const DRAYNOR_LOGS = { x: 3089, z: 3266 };

/** The free slots that the fire kit still needs: the tinderbox and two logs. The ashes take the slot of the burned log. */
export function fireKitSlots(items: readonly { id: number; count: number }[]): number {
    return (countById(items, TINDERBOX) ? 0 : 1) + Math.max(0, 2 - countById(items, LOGS));
}

/** Takes a tinderbox from the Draynor bank and two logs of the spawn: one for the fire in the pen, one for Monk's Friend. */
export async function takeFireKit(s: Session, stop: () => boolean): Promise<boolean> {
    const held = (id: number) => countById(s.sdk.getInventory(), id);
    if (!held(TINDERBOX)) {
        if (!(await openBankFast(s)).success) return false;
        await withdrawManyFast(s, [{ id: TINDERBOX, amount: 1 }]);
        await waitUntil(s, () => stop() || held(TINDERBOX) > 0, { timeoutTicks: 4 });
        await s.bot.closeBank();
    }
    if (!held(TINDERBOX)) return false;
    const walk = await walkPath(await sessionWalker(s), [{ ...DRAYNOR_LOGS, tol: 2 }], { stop });
    for (let tries = 0; walk.ok && tries < 3 && held(LOGS) < 2 && !stop(); tries++) {
        const raced = await raceObjTake(s, {
            items: state => ((state?.groundItems ?? []) as { id: number; x: number; z: number }[])
                .filter(i => i.id === LOGS && Math.abs(i.x - DRAYNOR_LOGS.x) <= 2 && Math.abs(i.z - DRAYNOR_LOGS.z) <= 2),
            held: state => countById(state?.inventory, LOGS), stop, timeoutTicks: 8, settleTicks: 5,
        });
        if (raced.kind === 'timeout') break;
    }
    return held(LOGS) > 0;
}

/** Lights the logs on the player's tile. The ashes lie there 100 to 199 ticks later, for 100 ticks (firemaking.rs2). */
export async function lightFire(s: Session, stop: () => boolean): Promise<{ x: number; z: number; tick: number } | undefined> {
    const inv = s.sdk.getInventory(), tinder = inv.find(i => i.id === TINDERBOX), logs = inv.find(i => i.id === LOGS);
    const p = s.sdk.getState()?.player;
    if (!tinder || !logs || !p) return undefined;
    const at = { x: p.worldX, z: p.worldZ };
    await s.direct({ type: 'useItemOnItem', sourceSlot: tinder.slot, targetSlot: logs.slot, reason: 'SDK' });
    // A step before the fire catches ends the attempt and leaves the logs on the ground.
    const lit = await waitUntil(s, st => stop() || (st?.nearbyLocs ?? []).some((l: { name: string; x: number; z: number }) => /^fire$/i.test(l.name) && l.x === at.x && l.z === at.z), { timeoutTicks: 16 });
    return lit && !stop() ? { ...at, tick: s.tick() } : undefined;
}

/** Waits for the ashes of a fire that this account lit, and takes them. */
export async function takeAshes(s: Session, fire: { x: number; z: number; tick: number }, stop: () => boolean): Promise<boolean> {
    const from = s.tick();
    const seen = (state: any) => ((state?.groundItems ?? []) as { id: number; x: number; z: number }[]).filter(i => i.id === ASHES && i.x === fire.x && i.z === fire.z);
    const p = s.sdk.getState()?.player;
    // The last sheep can stand outside the pen, and the state holds the ground items of 15 tiles.
    if (p && Math.max(Math.abs(p.worldX - fire.x), Math.abs(p.worldZ - fire.z)) > 3 && !seen(s.sdk.getState()).length) {
        await walkPath(await sessionWalker(s), [{ x: fire.x, z: fire.z, tol: 2 }], { stop: () => stop() || seen(s.sdk.getState()).length > 0 });
    }
    const raced = await raceObjTake(s, {
        items: seen,
        held: state => countById(state?.inventory, ASHES), stop, timeoutTicks: Math.max(1, fire.tick + FIRE_TICKS + 20 - from), settleTicks: 6,
    });
    console.log(`WOOL_ASHES ${JSON.stringify({ result: raced.kind, waited: s.tick() - from, lit: from - fire.tick })}`);
    return raced.kind === 'taken';
}

export async function runWool(
    s: Session,
    // questBalls: a finite order. Wool and balls in the pack count for it, so a run after a stop makes only the rest.
    // dukeTalisman: collects Duke Horacio's Air talisman on castle L1 after spinning and descends North stairs.
    // ashes: a fire in the pen burns out while the sheep are shorn. Its ashes go into the skin paste of Prince Ali Rescue.
    opts: { ashes?: boolean; cap?: number; maxTrips?: number; stop?: () => boolean; deps?: GatherExternalDeps; questBalls?: number; dukeTalisman?: boolean; returnToFred?: boolean } = {},
) {
    const CAP = opts.cap ?? 15000;
    const MAX_TRIPS = opts.maxTrips ?? Infinity;
    if (opts.deps?.leaveRuneStarter) await opts.deps.leaveRuneStarter(s, () => !!opts.stop?.());
    await waitUntil(s, () => !!s.sdk.getState()?.player, { timeoutTicks: 3 });
    const t0 = s.tick();
    let ended = false;
    let died = false;
    let gathered = 0;
    let spun = 0;
    let shears: 'held' | 'ground' | 'shop' = 'held';
    let trips = 0;
    let rawBanked = 0;
    const initial = s.sdk.getState()?.player;
    void s.ended.then(() => { ended = true; });
    const over = () => !!opts.stop?.() || ended || died || s.tick() - t0 >= CAP;
    const off = s.onTick(() => {
        const p = s.sdk.getState()?.player;
        if (p?.isDead || (p?.respawnCount ?? 0) > (initial?.respawnCount ?? 0) || (initial?.lifeId !== undefined && (p?.lifeId ?? initial.lifeId) !== initial.lifeId)) {
            died = true;
        }
    });
    const inv = () => s.sdk.getInventory();
    const cnt = (re: RegExp) => countItems(s, re);
    const walk = async (x: number, z: number, level = 0, useRouter = false) => {
        if (over()) throw new Error('worker ended or cap');
        const p = s.sdk.getState()?.player;
        const farOrCrossZone = !p || p.level !== level || (p.worldZ >= 6400) !== (z >= 6400) || Math.abs(p.worldX - x) + Math.abs(p.worldZ - z) > 80;
        if (useRouter || farOrCrossZone) {
            const to = { x, z, level };
            const bridge = (opts.questBalls ?? 0) >= 20 && process.env.IRONMAN_LIVE_STAGE === '1' ? woolBridgePlan(p, to) : undefined;
            const r = await goTo(s, await getWorld(), to, accountOf(s),
                bridge ? { precomputedPlan: bridge } : farOrCrossZone ? undefined : { legTimeoutTicks: 100 });
            if (!r.ok) throw new Error(`route ${x},${z},${level}: ${r.detail}`);
        } else {
            const r = await walkPath(await sessionWalker(s), [{ x, z, tol: 2 }], { stop: over });
            if (!r.ok) throw new Error(`walk: ${r.detail}`);
        }
    };
    const bank = async () => {
        if (s.sdk.getState()?.player?.level !== 0) await walk(3218, 3256, 0);
        const px = s.sdk.getState()?.player?.worldX ?? 0;
        if (px > 3150) {
            for (const [x, z] of [[3218, 3256], [3180, 3258], [3140, 3270], [3100, 3270], [3089, 3266], [3092, 3250]]) {
                await walk(x!, z!);
            }
        }
        await walk(3092, 3243);
        const b = await s.bot.openBank();
        if (!b.success) throw new Error(`bank: ${b.message}`);
        for (const id of new Set(inv().filter(i => !/^(shears|bread|shrimps)$/i.test(i.name)).map(i => i.id))) {
            const item = inv().find(i => i.id === id);
            if (item) await s.bot.depositItem(item, -1);
        }
        if (inv().some(i => !/^(shears|bread|shrimps)$/i.test(i.name))) await waitTicks(s, 1);
        rawBanked = s.sdk.getState()?.bank?.items.find(i => /^wool$/i.test(i.name))?.count ?? 0;
        if (!over()) await bankCargo(s, [/^wool$/i, /^ball of wool$/i], 0, { stopped: over });
        await s.bot.closeBank();
        trips++;
        console.log(`MILESTONE wool bank gathered=${gathered} spun=${spun} rawBanked=${rawBanked} trips=${trips}`);
    };
    // Tick of each sheep's last shear and last escape, by NPC index.
    const shornAt = new Map<number, number>();
    const escapedAt = new Map<number, number>();
    const shear = async (target: number) => {
        const ps = s.sdk.getState()?.player;
        const px = ps?.worldX ?? 0;
        const pz = ps?.worldZ ?? 0;
        if (ps && ps.level === 0 && px >= 3070 && px < 3150 && pz >= 3235 && pz <= 3285) {
            for (const [x, z] of [[3092, 3250], [3089, 3266], [3100, 3270], [3140, 3270], [3180, 3258]]) {
                await walk(x!, z!);
            }
        } else if (!ps || ps.level !== 0 || px < 3150 || px > 3220 || pz < 3250 || pz > 3320) {
            await walk(SHEEP_PEN_GATE_ENTRY.x, SHEEP_PEN_GATE_ENTRY.z, 0, true);
        }
        await enterPenOverStile();
        if (!inSheepPen(s.sdk.getState()?.player)) await walk(SHEEP_PEN_GATE_ENTRY.x, SHEEP_PEN_GATE_ENTRY.z, 0);
        let misses = 0;
        let fire: Awaited<ReturnType<typeof lightFire>>;
        let fireTries = opts.ashes && !countById(inv(), ASHES) ? 3 : 0;
        while (gathered < target && inv().length < 28 && !over()) {
            const npcs = s.sdk.getState()?.nearbyNpcs ?? [];
            const stayInside = target - gathered > 1
                && npcs.some(n => SHORN_SHEEP.includes(n.id) && shornAt.has(n.index) && inSheepPen({ worldX: n.x, worldZ: n.z, level: 0 }));
            const sheep = pickWoollySheep(npcs, escapedAt, s.tick(), { insideOnly: stayInside });
            const shears = inv().find(i => /^shears$/i.test(i.name));
            if (!shears) throw new Error('missing shears');
            if (!sheep) {
                if (s.sdk.getState()?.dialog?.isOpen || s.sdk.getState()?.modalOpen) {
                    await s.direct({ type: 'closeModal', reason: 'SDK' });
                }
                // A shorn sheep (42) grows its wool back 100 ticks after the shear (npc_changetype_keepall in
                // shear_sheep.rs2) and wanders meanwhile. Stay inside the pen beside the earliest regrowing in-pen
                // sheep so an open-gate wanderer does not pull the bot outside the fence when multiple wool remain.
                const woolly = () => {
                    const curNpcs = s.sdk.getState()?.nearbyNpcs ?? [];
                    const keepInside = target - gathered > 1
                        && curNpcs.some(n => SHORN_SHEEP.includes(n.id) && shornAt.has(n.index) && inSheepPen({ worldX: n.x, worldZ: n.z, level: 0 }));
                    return curNpcs.some(n => WOOLLY_SHEEP.includes(n.id) && (!keepInside || inSheepPen({ worldX: n.x, worldZ: n.z, level: 0 })));
                };
                const deadline = s.tick() + 120;
                let clickedAt = -Infinity;
                while (!woolly() && !over() && s.tick() < deadline) {
                    const shorn = (s.sdk.getState()?.nearbyNpcs ?? []).filter(n => SHORN_SHEEP.includes(n.id) && shornAt.has(n.index));
                    const inside = shorn.filter(n => inSheepPen({ worldX: n.x, worldZ: n.z, level: 0 }));
                    const next = (inside.length > 0 ? inside : shorn)
                        .sort((a, b) => shornAt.get(a.index)! - shornAt.get(b.index)!)[0];
                    if (next && next.distance > 1 && s.tick() - clickedAt >= 1) {
                        await s.direct({ type: 'walkTo', x: next.x, z: next.z, running: true, reason: 'SDK' });
                        clickedAt = s.tick();
                    }
                    await waitTicks(s, 1);
                }
                if (!woolly()) throw new Error('no woolly sheep within 120 ticks');
                continue;
            }
            const before = cnt(/^wool$/i);
            if (s.sdk.getState()?.dialog?.isOpen || s.sdk.getState()?.modalOpen) {
                await s.direct({ type: 'closeModal', reason: 'SDK' });
            }
            const messageTick = s.sdk.getState()?.gameMessages.at(-1)?.tick ?? -1;
            await s.sdk.sendUseItemOnNpc(shears.slot, sheep.index);
            const startPos = s.sdk.getState()?.player;
            let lastX = startPos?.worldX, lastZ = startPos?.worldZ, lastTick = s.tick(), still = 0;
            await waitUntil(
                s,
                st => {
                    if (over() || cnt(/^wool$/i) > before) return true;
                    if (st.gameMessages.some(
                        (m: { tick: number; text: string }) => m.tick > messageTick && /sheep manages to get away|already been shorn/i.test(m.text),
                    )) return true;
                    const cur = Array.isArray(st.nearbyNpcs)
                        ? st.nearbyNpcs.find((n: { id: number; index: number; distance: number }) => n.index === sheep.index && WOOLLY_SHEEP.includes(n.id))
                        : undefined;
                    if (Array.isArray(st.nearbyNpcs) && !cur) return true;
                    const nowTick = s.tick();
                    if (nowTick !== lastTick) {
                        lastTick = nowTick;
                        const p = st.player;
                        // Break out when server straight-line chasing snags on a pen tree or bush while not adjacent.
                        if (p && cur && cur.distance > 1) {
                            if (p.worldX === lastX && p.worldZ === lastZ) {
                                if (++still >= 2) return true;
                            } else {
                                lastX = p.worldX;
                                lastZ = p.worldZ;
                                still = 0;
                            }
                        } else if (p) {
                            lastX = p.worldX;
                            lastZ = p.worldZ;
                            still = 0;
                        }
                    }
                    return false;
                },
                { timeoutTicks: Math.max(12, sheep.distance * 2 + 4) },
            );
            const got = cnt(/^wool$/i) > before;
            if (got) {
                gathered++;
                misses = 0;
                shornAt.set(sheep.index, s.tick());
                escapedAt.delete(sheep.index);
                // The first shear stands the bot inside the pen, off the tiles of the stile and the gate.
                if (!fire && fireTries-- > 0 && inSheepPen(s.sdk.getState()?.player)) fire = await lightFire(s, over);
            } else {
                const escaped = (s.sdk.getState()?.gameMessages ?? []).some(
                    (m: { tick: number; text: string }) => m.tick > messageTick && /sheep manages to get away/i.test(m.text),
                );
                if (escaped || still >= 2) escapedAt.set(sheep.index, s.tick());
                if (++misses > 20) {
                    throw new Error('shearing made no progress');
                }
            }
        }
        if (fire && !over()) await takeAshes(s, fire, over);
        console.log(`MILESTONE shear t=${s.tick() - t0} gathered=${gathered} held=${cnt(/^wool$/i)}`);
    };
    const spinSingles = async () => {
        let failed = 0;
        while (cnt(/^wool$/i) > 0 && !over()) {
            const wheel = s.sdk.findNearbyLoc(/^spinning wheel$/i);
            const wool = inv().find(i => /^wool$/i.test(i.name));
            if (!wheel || !wool) throw new Error('missing wheel or wool');
            const before = cnt(/^ball of wool$/i);
            if (s.sdk.getState()?.dialog?.isOpen || s.sdk.getState()?.modalOpen) {
                await s.direct({ type: 'closeModal', reason: 'SDK' });
            }
            await s.sdk.sendUseItemOnLoc(wool.slot, wheel.x, wheel.z, wheel.id);
            const made = await waitUntil(s, () => cnt(/^ball of wool$/i) > before, { timeoutTicks: 8 });
            if (made) {
                spun++;
                failed = 0;
            } else if (++failed > 4) {
                throw new Error('spinning made no progress');
            }
        }
    };
    // The stile on the north fence of Fred's pen (loc 993, knowledge/shortcuts.json). A ground walk to the pen
    // from the north takes the longer path through the gate on the south-east corner instead. The stile takes the
    // bot in at 3197,3275.
    const enterPenOverStile = async () => {
        const p = s.sdk.getState()?.player;
        if (!p || p.level !== 0 || p.worldZ < 3277 || p.worldX < 3150 || p.worldX > 3215) return;
        await walk(3197, 3278);
        const stile = s.sdk.getState()?.nearbyLocs.find(l => l.id === 993 && l.x === 3197 && l.z === 3276);
        const op = (stile as { optionsWithIndex?: { text: string; opIndex: number }[] } | undefined)?.optionsWithIndex?.find(o => /^climb-over$/i.test(o.text))?.opIndex;
        if (!stile || op === undefined || over()) return;
        if (!(await s.sdk.sendInteractLoc(stile.x, stile.z, stile.id, op)).success) return;
        await waitUntil(s, () => over() || inSheepPen(s.sdk.getState()?.player), { timeoutTicks: 10 });
    };
    // Cross the north pen stile (loc 993), Fred's yard gate (1551/1553 at 3188-3189,3279), and Fred's front door
    // (1530 at 3189,3275) directly without goTo's post-stile and post-gate idle ticks.
    const returnToFred = async () => {
        await walk(3197, 3275, 0);
        const stile = s.sdk.getState()?.nearbyLocs.find(l => l.id === 993 && l.x === 3197 && l.z === 3276);
        const stileOp = (stile as { optionsWithIndex?: { text: string; opIndex: number }[] } | undefined)?.optionsWithIndex?.find(o => /^climb-over$/i.test(o.text))?.opIndex;
        if (stile && stileOp !== undefined && !over() && (await s.sdk.sendInteractLoc(stile.x, stile.z, stile.id, stileOp)).success) {
            await waitUntil(s, () => over() || (s.sdk.getState()?.player?.worldZ ?? 0) >= 3278, { timeoutTicks: 10 });
        }
        const p = s.sdk.getState()?.player;
        if (!p || p.level !== 0 || p.worldZ < 3278) {
            await walk(3190, 3272, 0, true);
            return;
        }
        const findClosedGate = () => (s.sdk.getState()?.nearbyLocs ?? [])
            .filter(l => (l.id === 1551 || l.id === 1553) && l.x >= 3188 && l.x <= 3189 && l.z === 3279
                && l.optionsWithIndex?.some(o => /^open$/i.test(o.text)))
            .sort((a, b) => b.x - a.x)[0];
        const gate = findClosedGate();
        const gateOp = gate?.optionsWithIndex?.find(o => /^open$/i.test(o.text))?.opIndex;
        if (gate && gateOp !== undefined && !over() && (await s.sdk.sendInteractLoc(gate.x, gate.z, gate.id, gateOp)).success) {
            await waitUntil(s, () => over() || !findClosedGate(), { timeoutTicks: 12 });
        }
        const findClosedDoor = () => (s.sdk.getState()?.nearbyLocs ?? []).find(
            l => l.id === 1530 && l.x === 3189 && l.z === 3275 && l.optionsWithIndex?.some(o => /^open$/i.test(o.text)),
        );
        const door = findClosedDoor();
        const doorOp = door?.optionsWithIndex?.find(o => /^open$/i.test(o.text))?.opIndex;
        if (door && doorOp !== undefined && !over() && (await s.sdk.sendInteractLoc(door.x, door.z, door.id, doorOp)).success) {
            await waitUntil(s, () => over() || !findClosedDoor(), { timeoutTicks: 10 });
        }
        await walk(3190, 3272, 0);
    };
    const openClosedDoor = async (x: number, z: number, timeoutTicks = 12) => {
        const lvl = s.sdk.getState()?.player?.level ?? 0;
        const findClosed = () => (s.sdk.getState()?.nearbyLocs ?? []).find(
            l => l.x === x && l.z === z && (l.level === undefined || l.level === lvl)
                && l.optionsWithIndex?.some(o => /^open$/i.test(o.text)),
        );
        const door = findClosed();
        const op = door?.optionsWithIndex?.find(o => /^open$/i.test(o.text))?.opIndex;
        if (!door || op === undefined || over()) return false;
        if (!(await s.sdk.sendInteractLoc(door.x, door.z, door.id, op)).success) return false;
        return await waitUntil(s, () => over() || !findClosed(), { timeoutTicks });
    };
    const climbLumbridgeSouthStairs = async (targetLevel: 0 | 1) => {
        const fromLevel = targetLevel === 1 ? 0 : 1;
        if (s.sdk.getState()?.player?.level !== fromLevel) return;
        const optionRe = targetLevel === 1 ? /^climb-up$/i : /^climb-down$/i;
        const findStairs = (maxDist: number, requireReachable: boolean) => (s.sdk.getState()?.nearbyLocs ?? [])
            .filter(l => /staircase/i.test(l.name) && l.distance <= maxDist && (!requireReachable || l.reachable === true))
            .sort((a, b) => a.distance - b.distance)[0];
        const climbDirect = async (stairs: NonNullable<ReturnType<typeof findStairs>>) => {
            const op = stairs.optionsWithIndex?.find(o => optionRe.test(o.text))?.opIndex;
            if (op === undefined) return false;
            const climbed = await s.sdk.sendInteractLoc(stairs.x, stairs.z, stairs.id, op);
            return climbed.success && await waitUntil(s, () => over() || s.sdk.getState()?.player?.level === targetLevel, { timeoutTicks: Math.max(8, stairs.distance + 4) });
        };
        const direct = findStairs(8, true);
        if (direct && await climbDirect(direct)) return;
        await walk(3206, 3209, fromLevel);
        const stairs = findStairs(6, false);
        if (stairs && await climbDirect(stairs)) return;
        await walk(3206, 3209, targetLevel);
    };
    // Lumbridge Castle North staircase (1739 at 3204,3229,1 -> p_telejump 3205,3228,0 in stairs.rs2:275): 8 tiles
    // north from Duke Horacio's room against 14 to the South stairs.
    const climbLumbridgeNorthStairs = async () => {
        if (s.sdk.getState()?.player?.level !== 1) return;
        await openClosedDoor(LUMBRIDGE_DUKE_DOOR.x, LUMBRIDGE_DUKE_DOOR.z, 10);
        const findNorthStairs = () => (s.sdk.getState()?.nearbyLocs ?? []).find(
            l => l.x === LUMBRIDGE_NORTH_STAIRS.x && l.z === LUMBRIDGE_NORTH_STAIRS.z
                && (l.level === undefined || l.level === 1) && /staircase/i.test(l.name),
        );
        const climbDirect = async (stairs: NonNullable<ReturnType<typeof findNorthStairs>>) => {
            const op = stairs.optionsWithIndex?.find(o => /^climb-down$/i.test(o.text))?.opIndex;
            if (op === undefined) return false;
            const climbed = await s.sdk.sendInteractLoc(stairs.x, stairs.z, stairs.id, op);
            return climbed.success && await waitUntil(s, () => over() || s.sdk.getState()?.player?.level === 0, { timeoutTicks: Math.max(18, (stairs.distance ?? 8) * 2 + 6) });
        };
        const direct = findNorthStairs();
        if (direct && await climbDirect(direct)) return;
        await walk(3205, 3228, 1);
        const stairs = findNorthStairs();
        if (stairs && await climbDirect(stairs)) return;
        await walk(3205, 3228, 0);
    };
    // Walk north on castle L1 from the spinning wheel room to Duke Horacio, burst DUKE_TALISMAN_PLAN to set
    // %runemysteries = 1 and collect Air talisman (1438) into pack slot 28.
    const collectDukeTalisman = async () => {
        const hasTalisman = () => inv().some(i => i.id === AIR_TALISMAN);
        const liveDialogOpen = () => {
            const c = s.client as { chatModalId?: number } | undefined;
            if (c && typeof c.chatModalId === 'number') return c.chatModalId !== -1;
            return !!s.sdk.getDialog()?.isOpen;
        };
        const p0 = s.sdk.getState()?.player;
        const varps = (s.client as { var?: ArrayLike<number> } | undefined)?.var;
        if ((p0?.runEnergy ?? 100) >= 20 && varps && varps[173] !== 1) {
            await s.direct({ type: 'clickComponent', componentId: 153, reason: 'SDK' });
        }
        await openClosedDoor(LUMBRIDGE_SPIN_DOOR.x, LUMBRIDGE_SPIN_DOOR.z, 12);
        await openClosedDoor(LUMBRIDGE_DUKE_DOOR.x, LUMBRIDGE_DUKE_DOOR.z, 16);
        const findDuke = () => {
            const npcs = (s.sdk.getState()?.nearbyNpcs ?? []).filter(n => /^duke horacio$/i.test(n.name));
            return npcs.find(n => n.reachable !== false) ?? npcs[0];
        };
        if (!findDuke()) {
            await walk(3207, 3221, 1);
            await openClosedDoor(LUMBRIDGE_DUKE_DOOR.x, LUMBRIDGE_DUKE_DOOR.z, 12);
        }
        for (let attempt = 0; attempt < 2 && !hasTalisman() && !over(); attempt++) {
            if (attempt > 0) await openClosedDoor(LUMBRIDGE_DUKE_DOOR.x, LUMBRIDGE_DUKE_DOOR.z, 12);
            if (!liveDialogOpen()) {
                const duke = findDuke();
                if (attempt === 0 && duke && typeof s.sdk.sendTalkToNpc === 'function') {
                    const sent = await s.sdk.sendTalkToNpc(duke.index);
                    if (!sent.success) throw Error('duke talisman: dialogue refused');
                    await waitUntil(s, () => over() || liveDialogOpen() || hasTalisman(), { timeoutTicks: 15 });
                } else {
                    const res = await s.bot.talkTo(/^duke horacio$/i);
                    if (!res.success) throw Error('duke talisman: dialogue refused');
                }
            }
            if (hasTalisman()) break;
            if (attempt === 0 && liveDialogOpen()) {
                const drain = sendDukeTalkPlan(s.client, DUKE_TALISMAN_PLAN);
                if (drain > 0 && await waitUntil(s, () => over() || (hasTalisman() && !liveDialogOpen()), { timeoutTicks: drain + 3 })) break;
            }
            const end = s.tick() + 40;
            while (!over() && s.tick() < end && (!hasTalisman() || liveDialogOpen())) {
                const d = s.sdk.getDialog();
                if (d?.isOpen && !d.isWaiting) {
                    const choice = (d.options ?? []).find(o => /any quests for me|sure, no problem/i.test(o.text));
                    await s.sdk.sendClickDialog(choice ? choice.index : 0);
                }
                const tick = s.tick();
                await waitUntil(s, () => over() || s.tick() > tick || (hasTalisman() && !liveDialogOpen()), { timeoutTicks: 1 });
            }
        }
        if (!hasTalisman()) throw Error('duke air talisman unobserved');
        if (liveDialogOpen()) await s.direct({ type: 'closeModal', reason: 'SDK' });
        console.log(`MILESTONE duke-talisman t=${s.tick() - t0}`);
    };
    const spin = async () => {
        // Walk to the Lumbridge Castle south staircase via walkPath and climb directly instead of letting goTo detour
        // outside the south exterior wall.
        if (s.sdk.getState()?.player?.level === 0) {
            await climbLumbridgeSouthStairs(1);
        }
        const wheel = s.sdk.findNearbyLoc(/^spinning wheel$/i);
        if (wheel?.reachable !== true) await walk(3209, 3213, 1);
        if (opts.questBalls !== undefined) spun += await spinQuestWool(s, over);
        else await spinSingles();
        console.log(`MILESTONE spin t=${s.tick() - t0} spun=${spun}`);
    };
    const stock = () => ({ ticks: s.tick() - t0, gathered, spun, rawBanked, trips, died, shears });
    try {
        const questBalls = opts.questBalls;
        if (questBalls !== undefined) {
            if (!Number.isSafeInteger(questBalls) || questBalls < 1 || questBalls > 27) throw Error('invalid finite wool target');
            if (opts.dukeTalisman && inv().some(i => i.id === AIR_TALISMAN)) throw Error('duke talisman already held');
            spun = cnt(/^ball of wool$/i);
            gathered = spun + cnt(/^wool$/i);
            const toShear = Math.max(0, questBalls - gathered), held = cnt(/^shears$/i);
            const slots = toShear + (toShear && !held ? 1 : 0) + (opts.dukeTalisman ? 1 : 0);
            if (opts.ashes && toShear && !countById(inv(), ASHES)) {
                // The wool comes first: without room for both, the quest sweep fetches the ashes and the log.
                const fits = 28 - inv().length >= slots + fireKitSlots(inv());
                console.log(`WOOL_FIRE_KIT ${JSON.stringify({ fits, ok: fits && await takeFireKit(s, over), ticks: s.tick() - t0 })}`);
            }
            if (!await bankMealsForRoom(s, slots, { stopped: over, deps: opts.deps })) throw Error('finite wool target will not fit');
            if (toShear && !held) {
                // Native m49_51 fixed spawn. Only this source may supplement held shears for a quest order.
                await walk(GROUND_SHEARS.x, GROUND_SHEARS.z);
                await takeGroundShears(s, over);
                shears = 'ground';
            }
            if (toShear) await shear(questBalls);
            if (gathered < questBalls) throw Error(`finite wool gathered ${gathered}/${questBalls}`);
            if (spun < questBalls) await spin();
            if (spun < questBalls) throw Error(`finite wool spun ${spun}/${questBalls}`);
            if (opts.dukeTalisman) {
                await collectDukeTalisman();
                await climbLumbridgeNorthStairs();
                await openClosedDoor(LUMBRIDGE_NORTH_GROUND_DOOR.x, LUMBRIDGE_NORTH_GROUND_DOOR.z, 16);
            } else {
                await climbLumbridgeSouthStairs(0);
            }
            if (opts.returnToFred !== false) await returnToFred();
            return { ok: !over(), ...stock() };
        }
        if (!inv().some(i => /^shears$/i.test(i.name))) {
            if ((s.sdk.getState()?.player?.worldX ?? 0) < 3150) {
                for (const [x, z] of [[3092, 3250], [3089, 3266], [3100, 3270], [3140, 3270], [3180, 3258], [3218, 3256]]) {
                    await walk(x!, z!);
                }
            }
            await walk(3222, 3218);
            for (let i = 0; i < 8 && cnt(/^coins$/i) < 5; i++) {
                if ((s.sdk.getSkill('Hitpoints')?.level ?? 0) < 5) throw new Error('low HP during tool bootstrap');
                await s.bot.pickpocketNpc(/^man$/i);
                await waitTicks(s, 2);
            }
            await walk(3211, 3247);
            const shop = await s.bot.openShop(/^shop keeper$/i);
            if (!shop.success) throw new Error(`tool shop: ${shop.message}`);
            const buy = await s.bot.buyFromShop(/^shears$/i, 1);
            await s.bot.closeShop();
            if (!buy.success) throw new Error(`shears: ${buy.message}`);
            shears = 'shop';
        }
        await bank();
        while (!over() && trips < MAX_TRIPS) {
            await shear(Infinity);
            if (rawBanked >= 25) await spin();
            await bank();
        }
        return {
            ok: gathered > 0 && spun > 0 && !died && !ended,
            ...stock(),
        };
    } finally {
        off();
    }
}

// ---------------------------------------------------------------------------
// 3. Chicken Pen Feathers (`foraging:feathers`)
// ---------------------------------------------------------------------------
export function parsePen(v: string | undefined): { x: number; z: number } {
    const m = (v ?? '').match(/^(\d+),(\d+)$/);
    return m ? { x: Number(m[1]), z: Number(m[2]) } : { x: 3229, z: 3298 };
}

export function penTiles(pen: { x: number; z: number }, spawns: { x: number; z: number; level: number }[]): { x: number; z: number }[] {
    const d = (t: { x: number; z: number }) => Math.max(Math.abs(t.x - pen.x), Math.abs(t.z - pen.z));
    return spawns
        .filter(t => t.level === 0 && d(t) <= 15)
        .sort((a, b) => d(a) - d(b))
        .map(({ x, z }) => ({ x, z }));
}

export async function finishPenEntry(
    s: { sdk: { getState(): any }; bot: { walkTo(x: number, z: number, tolerance?: number): Promise<unknown> } },
    tile: { x: number; z: number },
): Promise<boolean> {
    const inside = () => {
        const p = s.sdk.getState()?.player;
        return p?.level === 0 && p.worldX === tile.x && p.worldZ === tile.z;
    };
    if (inside()) return true;
    await s.bot.walkTo(tile.x, tile.z, 0);
    return inside();
}

export async function enterPen(
    s: Parameters<typeof finishPenEntry>[0],
    pen: { x: number; z: number },
    tiles: { x: number; z: number }[],
    walk: (to: { x: number; z: number; level: number }) => Promise<{ ok: boolean; reason?: string; detail?: string }>,
): Promise<string | null> {
    const far = () => {
        const p = s.sdk.getState()?.player;
        return p ? Math.max(Math.abs(p.worldX - pen.x), Math.abs(p.worldZ - pen.z)) : Infinity;
    };
    let fault = 'exact pen entry unobserved';
    let best = far();
    for (const t of tiles) {
        const there = await walk({ ...t, level: 0 });
        if (there.ok && (await finishPenEntry(s, t))) return null;
        fault = there.ok ? 'exact pen entry unobserved' : `${there.reason} ${there.detail}`;
        const d = far();
        if (!there.ok && d > 15 && d >= best) break;
        best = Math.min(best, d);
    }
    return fault;
}

export const featherRunOk = (gained: number, held: number, target: number): boolean => gained > 0 || held >= target;

const CHICKEN_NAME_RE = /^chicken$/i;

export interface FeatherChickenNpc {
    readonly index?: number;
    readonly name: string;
    readonly x: number;
    readonly z: number;
    readonly distance: number;
    readonly reachable?: boolean;
    readonly inCombat?: boolean;
    readonly hp?: number;
    readonly targetIndex?: number;
    readonly optionsWithIndex?: readonly { readonly text: string; readonly opIndex: number }[];
}

/**
 * True when a chicken fights another player: its target (32768 + player slot) is a player in view. The players in
 * view never include us, so a chicken that fights back at us is not taken.
 */
export const chickenTakenByOther = (n: FeatherChickenNpc, others: ReadonlySet<number>): boolean =>
    (n.targetIndex ?? -1) >= 32768 && others.has(n.targetIndex! - 32768);

/**
 * True when a chicken is actively targeting our own player slot (32768 + selfSlot).
 * In single-way combat (player_combat.rs2:108), attacking any other NPC while it hits us
 * is refused with "I'm already under attack!".
 */
export const chickenTargetingSelf = (n: FeatherChickenNpc, selfSlot: number | undefined): boolean =>
    selfSlot !== undefined && Number.isInteger(selfSlot) && selfSlot >= 0 && n.targetIndex === 32768 + selfSlot;

/**
 * Finish the nearest living chicken attacking us before looking for the nearest free one in the pen.
 * Other players at the pen race for the same chickens, so a chicken that another player stands nearer
 * to is taken only when no other chicken is free.
 */
export function selectFeatherChicken<T extends FeatherChickenNpc>(
    npcs: readonly T[],
    pen: { x: number; z: number },
    rivals: readonly { index?: number; x: number; z: number }[] = [],
    selfSlot?: number,
): T | undefined {
    const others = new Set(rivals.flatMap(r => r.index === undefined ? [] : [r.index]));
    let attacker: T | undefined;
    let best: T | undefined, bestContested = true;
    for (let i = 0; i < npcs.length; i++) {
        const n = npcs[i]!;
        if (
            !CHICKEN_NAME_RE.test(n.name)
            || n.reachable === false
            || chickenTakenByOther(n, others)
            || (n.hp ?? 1) <= 0
        ) continue;
        if (chickenTargetingSelf(n, selfSlot)) {
            if (!attacker || n.distance < attacker.distance) attacker = n;
            continue;
        }
        if (
            n.inCombat
            || Math.abs(n.x - pen.x) > 10
            || Math.abs(n.z - pen.z) > 10
        ) continue;
        const contested = rivals.some(r => Math.max(Math.abs(r.x - n.x), Math.abs(r.z - n.z)) < n.distance);
        if (!best || (bestContested && !contested) || (contested === bestContested && n.distance < best.distance)) {
            best = n;
            bestContested = contested;
        }
    }
    return attacker ?? best;
}

let cachedChickenSpawns: { x: number; z: number; level: number }[] | undefined;
function chickenSpawns(): { x: number; z: number; level: number }[] {
    if (cachedChickenSpawns) return cachedChickenSpawns;
    const rows = loadNpcs();
    const out: { x: number; z: number; level: number }[] = [];
    for (let i = 0; i < rows.length; i++) {
        const n = rows[i]!;
        if (n.name === 'Chicken' && n.spawns) {
            for (let si = 0; si < n.spawns.length; si++) out.push(n.spawns[si]!);
        }
    }
    cachedChickenSpawns = out;
    return out;
}

/**
 * The age of the oldest feather pile that starts a sweep. A kill's drop is private for objRevealTicks (100, engine
 * WorldConfig) and lasts ^lootdrop_duration (200). A sweep that starts at 90 ticks takes each pile before another
 * player can see it. Live IronKilt plan-41 swept at 140 and kept 3.7 feathers per kill of the 5 that a chicken drops.
 */
export const FEATHER_SWEEP_AGE = 90;
/** The own-kill guard of an Iron Man forgets a kill after 90 ticks (own-kill.ts), and each walk of a sweep takes ticks of that. */
export const IRON_FEATHER_SWEEP_AGE = 60;
/** The ticks the Gerrant buyer waits to see a burst of feather buys land before it takes the shelf as done. */
export const FEATHER_BUY_SEEN_TICKS = 4;
/** Gerrant's Fishy Business at Port Sarim: the fly fishing rod, and 1,000 feathers of which one comes back each tick (port_sarim.inv fishingshop). */
export const GERRANT_SHOP = { x: 3014, z: 3224, level: 0 } as const;

/**
 * Buys an item at the open shop until the pack holds `target`: at most 5 buys of 10, 5 or 1 units a tick. It ends when
 * the shelf or the coins are out, or when a burst changes nothing in the time a live server takes to show it. A shelf
 * that gets a unit back each tick never shows 0, so the buyer then stands there for one unit a tick. `leave` ends the
 * buy before a burst: it gets the units that the shelf shows.
 */
export async function burstShopBuy(s: Session, item: RegExp, target: number, over: () => boolean, leave: (shown: number) => boolean = () => false): Promise<void> {
    const st = () => s.sdk.getState() as any;
    while (!over() && st()?.shop?.isOpen) {
        const row = (st()?.shop?.shopItems ?? []).find((i: any) => item.test(i.name) && i.count > 0);
        const coins = countItems(s, /^coins$/i);
        const price = Math.max(1, row?.buyPrice ?? 2);
        const freeSlots = 28 - (s.sdk.getInventory()?.length ?? 28);
        if (!row || coins < price || (freeSlots <= 0 && countItems(s, item) === 0)) break;
        let want = Math.min(target - countItems(s, item), row.count, Math.floor(coins / price));
        if (want <= 0 || leave(row.count)) break;
        if (typeof s.direct === 'function') {
            let sent = 0;
            const before = countItems(s, item);
            for (const chunk of [10, 5, 1]) {
                while (want >= chunk && sent < 5) {
                    await s.direct({ type: 'shopBuy', slot: row.slot, amount: chunk, reason: 'SDK' });
                    want -= chunk;
                    sent++;
                }
            }
            if (sent > 0) {
                // A live server shows the buys a tick or more after the clicks: a one-tick look ended live
                // HaggisIron plan-46 at 50 of Gerrant's 1,000 feathers (FEATHER_SHOP bought 50), and the
                // chickens gave the rest at about 3.3 ticks a feather.
                await waitUntil(s, () => over() || countItems(s, item) > before || countItems(s, /^coins$/i) < coins, { timeoutTicks: FEATHER_BUY_SEEN_TICKS });
                if (countItems(s, item) <= before && countItems(s, /^coins$/i) >= coins) break;
            } else {
                break;
            }
        } else if (typeof s.bot?.buyFromShop === 'function') {
            const res = await s.bot.buyFromShop(row, Math.min(50, want));
            if (!res.success) break;
        } else {
            break;
        }
    }
}

export async function runFeathers(
    s: Session,
    opts: { pen?: string; ticks?: number; target?: number; stop?: () => boolean; guard?: () => Promise<void>; deps?: GatherExternalDeps } = {},
) {
    const PEN = parsePen(opts.pen);
    guardGatedSession(s);
    const TICKS = opts.ticks ?? 3000;
    const TARGET = opts.target ?? 2000;
    const FEATHER = /^feather$/i;
    const st = () => s.sdk.getState() as any;
    const start = s.tick();
    const over = () => !!opts.stop?.() || s.tick() - start >= TICKS || countItems(s, FEATHER) >= TARGET;
    const f0 = countItems(s, FEATHER);
    let kills = 0;
    let lostRaces = 0;
    let idle = 0;
    let dryIdle = 0;

    const gerrantVisit = opportunisticShopDecision({
        account: s.name,
        shop: "Gerrant's Fishy Business.",
        itemId: 314,
        ticksSaved: 150,
        detourTicks: 90,
    });
    if (countItems(s, /^coins$/i) >= 500 && !opts.pen && gerrantVisit.visit) {
        const prevPhase = ledgerPhaseOf(s);
        setLedgerPhase(s, 'route-plan');
        let approachRes: Awaited<ReturnType<typeof defaultApproach>>;
        try {
            approachRes = await defaultApproach(s, GERRANT_SHOP, () => !!opts.stop?.() || s.tick() - start >= TICKS, opts.deps);
        } finally {
            setLedgerPhase(s, prevPhase);
        }
        if (approachRes.ok) {
            const shopRes = await s.bot.openShop(/^gerrant$/i);
            if (shopRes.success) {
                await waitUntil(s, () => over() || !!st()?.shop?.isOpen, { timeoutTicks: 6 });
                await burstShopBuy(s, FEATHER, TARGET, over);
                await s.bot.closeShop().catch(() => undefined);
                const heldAfterShop = countItems(s, FEATHER);
                const gotShop = heldAfterShop - f0;
                if (gotShop > 0 || heldAfterShop >= TARGET) {
                    return {
                        ok: featherRunOk(gotShop, heldAfterShop, TARGET),
                        feathers: heldAfterShop,
                        gained: gotShop,
                        kills: 0,
                        idle: 0,
                        ticks: s.tick() - start,
                    };
                }
            }
        }
    }
    const spawns = chickenSpawns();
    const fault = await enterPen(s, PEN, [...penTiles(PEN, spawns).slice(0, 4), PEN], to =>
        defaultApproach(s, to, () => !!opts.stop?.(), opts.deps),
    );
    if (fault) {
        throw Error(`travel to chickens ${PEN.x},${PEN.z} failed: ${fault}`);
    }
    console.log(`MILESTONE pen t=${s.tick() - start} at=${st()?.player?.worldX},${st()?.player?.worldZ},${st()?.player?.level ?? 0}`);
    const skipLoot = new Map<string, number>();
    const seenAt = new Map<string, number>();
    const deadUntil = new Map<number, number>();
    // An Iron Man stage takes only the piles of its own kills (the session's own-kill loot guard): a pile from another
    // player's kill ends Iron Man status.
    const ownOnly = ironmanGroundRules(), sweepAge = ownOnly ? IRON_FEATHER_SWEEP_AGE : FEATHER_SWEEP_AGE;
    let foreignSkipped = 0;
    let sweepingBatch = false;
    let nextAttackTick = 0;
    const weaponId = s.sdk.getEquipment?.().find((e: any) => e.slot === 3)?.id;
    const atkTicks = !weaponId || weaponId === 1333 || weaponId === 4587 || weaponId === 3097 || weaponId === 2952 ? 4 : 5;
    while (!over()) {
        if (opts.guard) await opts.guard();
        if (randomEventsOf(s)?.busy()) {
            await waitTicks(s, 1);
            continue;
        }
        const groundItems: any[] = st()?.groundItems ?? [];
        const tickNow = s.tick();
        const piles: any[] = [];
        const activeKeys = new Set<string>();
        let groundFeathers = 0;
        let oldestAge = 0;
        for (let i = 0; i < groundItems.length; i++) {
            const g = groundItems[i]!;
            const key = `${g.x},${g.z},${g.id}`;
            if ((skipLoot.get(key) ?? 0) > tickNow) continue;
            if (g.distance <= 8 && g.reachable !== false && FEATHER.test(g.name) && Math.abs(g.x - PEN.x) <= 7 && Math.abs(g.z - PEN.z) <= 7) {
                if (ownOnly && !canSessionLootGroundItem(s, g)) {
                    if (!skipLoot.has(key)) foreignSkipped++;
                    skipLoot.set(key, tickNow + 1);
                    continue;
                }
                activeKeys.add(key);
                let first = seenAt.get(key);
                if (first === undefined) {
                    first = tickNow;
                    seenAt.set(key, tickNow);
                }
                oldestAge = Math.max(oldestAge, tickNow - first);
                piles.push(g);
                groundFeathers += g.count ?? 1;
            }
        }
        for (const key of seenAt.keys()) {
            if (!activeKeys.has(key)) seenAt.delete(key);
        }
        for (const [id, until] of deadUntil) {
            if (tickNow >= until) deadUntil.delete(id);
        }
        piles.sort((a, b) => a.distance - b.distance);
        const readSelfSlot = (): number | undefined => {
            const clientSlot = (s as { client?: { selfSlot?: unknown } }).client?.selfSlot;
            if (typeof clientSlot === 'number' && Number.isInteger(clientSlot) && clientSlot >= 0) return clientSlot;
            const pIdx = st()?.player?.index;
            return typeof pIdx === 'number' && Number.isInteger(pIdx) && pIdx >= 0 ? pIdx : undefined;
        };
        const selfSlot = readSelfSlot();
        const npcs: FeatherChickenNpc[] = (st()?.nearbyNpcs ?? []).filter(
            (n: FeatherChickenNpc) =>
                n.index === undefined
                || (deadUntil.get(n.index) ?? 0) <= tickNow
                || (chickenTargetingSelf(n, selfSlot) && (n.hp ?? 1) > 0),
        );
        const rivals = (st()?.nearbyPlayers ?? []).filter((q: any) => q.distance <= 15).map((q: any) => ({ index: q.index, x: q.x, z: q.z }));
        const c = selectFeatherChicken(npcs, PEN, rivals, selfSlot);
        const op = c?.optionsWithIndex?.find(o => /^attack$/i.test(o.text))?.opIndex;
        const enoughGround = countItems(s, FEATHER) + groundFeathers >= TARGET;
        if (piles.length === 0) sweepingBatch = false;
        else if (enoughGround || piles.length >= 14 || oldestAge >= sweepAge || (!c && piles.length >= 6)) sweepingBatch = true;
        const cooldownLeft = Math.max(0, nextAttackTick - tickNow);
        const adjCooldownLoot = !sweepingBatch && cooldownLeft >= 2 && piles.length > 0 && piles[0]!.distance === 0;
        const idleNearbyLoot = !sweepingBatch && !c && piles.length > 0 && piles[0]!.distance <= 5;
        if (piles.length > 0 && (sweepingBatch || adjCooldownLoot || idleNearbyLoot)) {
            const loot = piles[0]!;
            const n0 = countItems(s, FEATHER);
            await s.direct({ type: 'pickupItem', x: loot.x, z: loot.z, itemId: loot.id, reason: 'SDK' });
            const budget = adjCooldownLoot ? Math.min(3, cooldownLeft + 1) : Math.min(14, loot.distance + 4);
            await waitUntil(s, () => countItems(s, FEATHER) > n0, { timeoutTicks: budget });
            if ((sweepingBatch || idleNearbyLoot) && countItems(s, FEATHER) <= n0) {
                skipLoot.set(`${loot.x},${loot.z},${loot.id}`, s.tick() + 6);
            }
            continue;
        }
        if (!c || c.index === undefined || op === undefined) {
            idle++;
            dryIdle++;
            if (dryIdle >= 15) {
                dryIdle = 0;
                await enterPen(s, PEN, [...penTiles(PEN, spawns).slice(0, 4), PEN], to =>
                    defaultApproach(s, to, () => !!opts.stop?.(), opts.deps),
                );
            } else {
                await waitTicks(s, 1);
            }
            continue;
        }
        const walkTicks = c.distance <= 1 ? 0 : Math.ceil((c.distance - 1) / 2);
        if (tickNow < nextAttackTick && (walkTicks === 0 || nextAttackTick - tickNow > walkTicks)) {
            await waitTicks(s, 1);
            continue;
        }
        dryIdle = 0;
        const attackTick = s.tick();
        let hitTick = attackTick;
        let lastXp = s.sdk.getSkillXp?.('Hitpoints') ?? 0;
        let lost = false;
        let underAttack = false;
        const beforeMsgs: any[] = st()?.gameMessages ?? [];
        const msgRev = Math.max(0, ...beforeMsgs.map((m: any) => m?.observationId ?? 0));
        const msgLen = beforeMsgs.length;
        await s.direct({ type: 'interactNpc', npcIndex: c.index, optionIndex: op, reason: 'SDK' });
        if (
            await waitUntil(
                s,
                x => {
                    // At 25x, a single point of damage gives 33 Hitpoints XP while the 2-HP chicken survives and
                    // retaliates. Wait for actual NPC death (hp <= 0 or despawned) and track hitTick on each hit.
                    const curXp = s.sdk.getSkillXp?.('Hitpoints') ?? lastXp;
                    if (curXp > lastXp) {
                        lastXp = curXp;
                        hitTick = s.tick();
                    }
                    const now = (x?.nearbyNpcs ?? []).find((n: any) => n.index === c.index);
                    if (!now || (now.hp !== null && now.hp !== undefined && now.hp <= 0)) {
                        deadUntil.set(c.index!, s.tick() + 4);
                        return true;
                    }
                    const msgs: any[] = x?.gameMessages ?? [];
                    for (let i = msgs.length - 1; i >= 0; i--) {
                        const m = msgs[i];
                        if (!m) continue;
                        const isNew = m.observationId !== undefined
                            ? m.observationId > msgRev
                            : ((m.tick ?? -1) > attackTick || ((m.tick ?? -1) === attackTick && i >= msgLen));
                        if (!isNew) break;
                        if (/already under attack/i.test(m.text)) {
                            underAttack = true;
                            return true;
                        }
                        if (/someone else is fighting/i.test(m.text)) {
                            lost = true;
                            lostRaces++;
                            deadUntil.set(c.index!, s.tick() + 6);
                            return true;
                        }
                    }
                    // Another player won the race for this chicken: pick the next one now, not after the timeout.
                    if (hitTick === attackTick && x?.nearbyPlayers?.length && chickenTakenByOther(now, new Set(x.nearbyPlayers.map((q: any) => q.index)))) {
                        lost = true;
                        lostRaces++;
                        deadUntil.set(c.index!, s.tick() + 6);
                        return true;
                    }
                    return false;
                },
                { timeoutTicks: 24 },
            )
        ) {
            if (lost) continue;
            if (underAttack) {
                const stillHasChickenAttacker = (st()?.nearbyNpcs ?? []).some(
                    (n: FeatherChickenNpc) => CHICKEN_NAME_RE.test(n.name) && chickenTargetingSelf(n, readSelfSlot()) && (n.hp ?? 1) > 0,
                );
                if (!stillHasChickenAttacker) await waitTicks(s, 2);
                continue;
            }
            nextAttackTick = Math.max(s.tick() + 1, hitTick + atkTicks);
            if (++kills % 25 === 0) {
                console.log(`FEATHERS kills=${kills} feathers=${countItems(s, FEATHER)} idle=${idle} lostRaces=${lostRaces} t=${s.tick() - start}`);
            }
        }
    }
    if (ownOnly) console.log(`FEATHERS_IRONMAN own-only foreignSkipped=${foreignSkipped}`);
    if (!opts.pen) {
        await waitUntil(s, x => x?.player?.combat?.inCombat === false, { timeoutTicks: 30 });
    }
    const held = countItems(s, FEATHER);
    const got = held - f0;
    const ok = featherRunOk(got, held, TARGET);
    return { ok, feathers: held, gained: got, kills, idle, lostRaces, ticks: s.tick() - start };
}

/** The two chicken pens beside Lumbridge: ten spawns east of the river road, and five at the farm to the west of it. */
export const LUMBRIDGE_PENS = ['3229,3298', '3188,3278'] as const;
/** One look at a pen that another player shares. A free pen gave 95 to 145 feathers in its first 400 ticks, at Strength 1. */
const PEN_LOOK_TICKS = 250, PEN_LOOK_FEATHERS = 50;
/** Whether a look at a pen ends with a move to the other one: only another player in the pen makes a low count a reason to go. */
export function penBusy(o: { ticks: number; gained: number; rivalTicks: number }): boolean {
    return o.ticks >= PEN_LOOK_TICKS && o.gained < PEN_LOOK_FEATHERS && o.rivalTicks * 2 >= o.ticks;
}

/** Kills chickens until the pack holds `target` feathers, and goes to the next pen when other players take the chickens of this one. */
export async function runFeathersAtPens(
    s: Session,
    o: { target: number; ticks: number; pens?: readonly string[]; stop?: () => boolean; guard?: () => Promise<void>; deps?: GatherExternalDeps },
): Promise<void> {
    const pens = o.pens ?? LUMBRIDGE_PENS, start = s.tick(), have = () => countItems(s, /^feather$/i);
    const left = () => o.ticks - (s.tick() - start);
    for (let i = 0; !o.stop?.() && left() > 0 && have() < o.target; i++) {
        const pen = pens[i % pens.length]!, at = parsePen(pen);
        let since: number | undefined, had = 0, rivalTicks = 0, seen = -1, busy = false;
        const look = () => {
            const st = s.sdk.getState(), me = st?.player, t = s.tick();
            if (pens.length < 2 || busy || !me || t === seen) return busy;
            seen = t;
            if (since === undefined) {
                if (Math.max(Math.abs(me.worldX - at.x), Math.abs(me.worldZ - at.z)) > 10) return false;
                since = t; had = have();
            }
            if (st.nearbyPlayers.some(q => Math.max(Math.abs(q.x - at.x), Math.abs(q.z - at.z)) <= 8)) rivalTicks++;
            if (t - since < PEN_LOOK_TICKS) return false;
            busy = penBusy({ ticks: t - since, gained: have() - had, rivalTicks });
            if (busy) console.log(`FEATHER_PEN_BUSY pen=${pen} gained=${have() - had} rivalTicks=${rivalTicks} ticks=${t - since}`);
            since = t; had = have(); rivalTicks = 0;
            return busy;
        };
        await runFeathers(s, { pen, target: o.target, ticks: left(), stop: () => !!o.stop?.() || look(), guard: o.guard, deps: o.deps });
    }
}

// ---------------------------------------------------------------------------
// 4. Ground Spawns (`foraging:spawn`)
// ---------------------------------------------------------------------------
// The way foraging:spawn takes an item: a loc that hands it out (Morgan's garlic cupboard) or a plant picked for it when
// the gather tables name one, else a ground spawn. An item with no ground spawn and a kill source (goblin mail: no map
// OBJ line, goblin.rs2 drop tables) is taken by kills.
export function spawnGatherHow(id: number, spawns: ReadonlyMap<number, readonly unknown[]> = objSpawns()): 'loc' | 'pick' | 'spawn' | 'kill' {
    if (LOC_SOURCES[id]) return 'loc';
    if (PICK_SOURCES[id]) return 'pick';
    return KILL_SOURCES[id] && !spawns.get(id)?.length ? 'kill' : 'spawn';
}

export function tripSize(left: number, stackable: boolean, freeSlots: number, hasStack = false): number {
    if (left <= 0) return 0;
    if (stackable) return hasStack || freeSlots > 0 ? left : 0;
    return Math.max(0, Math.min(left, freeSlots));
}

export function safeSpawnWalk(
    s: Parameters<typeof accountOf>[0] & Parameters<typeof goTo>[0],
    world: Parameters<typeof goTo>[1],
    allowWilderness = process.env.ALLOW_WILDERNESS === '1',
    move: (
        session: Parameters<typeof goTo>[0],
        w: Parameters<typeof goTo>[1],
        to: Tile,
        acct: ReturnType<typeof accountOf>,
        opts: { legTimeoutTicks: number },
    ) => Promise<{ ok: boolean; reason?: string; detail?: string }> = goTo,
): (to: Tile) => Promise<{ ok: boolean; reason?: string; detail?: string }> {
    return async (to: Tile) => {
        if (!allowWilderness && wildernessLevel(to.x, to.z) > 0) {
            return { ok: false, reason: 'wilderness', detail: `refused Wilderness spawn ${to.x},${to.z},${to.level}` };
        }
        return move(s, world, to, accountOf(s), { legTimeoutTicks: 100 });
    };
}

export function nonWildernessBanks<T extends { x: number; z: number }>(
    banks: readonly T[],
    allowWilderness = process.env.ALLOW_WILDERNESS === '1',
): T[] {
    return banks.filter(b => allowWilderness || wildernessLevel(b.x, b.z) === 0);
}

/** Walks to the closest bank that opens, runs `action` there and closes the bank. */
export async function atNearestBank(
    s: Session, action: () => Promise<boolean>,
    o: { stopped?: () => boolean; allowWilderness?: boolean; deps?: GatherExternalDeps } = {},
): Promise<{ done: boolean; reachedBank: boolean }> {
    const stopped = () => !!o.stopped?.(), world = await getWorld(), p = s.sdk.getState()!.player!;
    let reachedBank = false;
    for (const bank of nonWildernessBanks(defaultNearestBanks({ x: p.worldX, z: p.worldZ, level: p.level }, o.deps), o.allowWilderness).slice(0, 4)) {
        if (!(await goTo(s, world, bank, accountOf(s), { legTimeoutTicks: 100 })).ok) continue;
        reachedBank = true;
        if (stopped()) break;
        const generation = s.bankObservation?.()?.generation ?? -1;
        if (!(await openBankOrChest(s)).success || !(await waitUntil(s, () => stopped() ||
            (!!s.sdk.getState()?.bank?.isOpen && (s.bankObservation?.()?.generation ?? -1) > generation), { timeoutTicks: 6 }))) continue;
        if (stopped()) break;
        const done = await action();
        await s.bot.closeBank();
        return { done, reachedBank };
    }
    return { done: false, reachedBank };
}

/** Banks the plain meals of a pack that has fewer than `slots` free. A coin farm ends with a pack of food. Every other item
 *  stays, because it can belong to the next quest. */
export async function bankMealsForRoom(s: Session, slots: number, o: { stopped?: () => boolean; deps?: GatherExternalDeps } = {}): Promise<boolean> {
    const inv = () => s.sdk.getInventory(), free = () => 28 - inv().length, meals = plainMealIds(), from = s.tick();
    if (free() >= slots) return true;
    const food = inv().filter(i => meals.includes(i.id)).length;
    if (free() + food < slots) return false;
    const { done } = await atNearestBank(s, async () => {
        await depositPack(s, i => !meals.includes(i.id));
        return waitUntil(s, () => free() >= slots, { timeoutTicks: 4 });
    }, o);
    console.log(`GATHER_ROOM ${JSON.stringify({ slots, food, free: free(), ticks: s.tick() - from })}`);
    return done;
}

/** A tile argument `x,z[,level]` (as NEAR=3152,3401,0), or undefined when the text is not one. */
export function parseTileArg(text: string | undefined): Tile | undefined {
    const m = text?.trim().match(/^(\d+),(\d+)(?:,(\d))?$/);
    return m ? { x: Number(m[1]), z: Number(m[2]), level: Number(m[3] ?? 0) } : undefined;
}

/** Tiles from the planned source within which the gather picks its spawn with no walk to the source first. */
export const SPAWN_NEAR_TILES = 16;
/** Whether a spawn run with a planned source walks there before the gather. */
export function spawnNearWalk(here: Tile, near: Tile): boolean {
    return here.level !== near.level || Math.max(Math.abs(here.x - near.x), Math.abs(here.z - near.z)) > SPAWN_NEAR_TILES;
}

/**
 * Why a spawn trip that holds the item did not bank it. The tick budget is not a cause: the deposit of a held item
 * runs past it (runSpawn).
 */
export function spawnDepositMiss(o: { stopped: boolean; reachedBank: boolean }): string {
    return o.stopped ? 'stopped before the deposit' : o.reachedBank ? 'no bank took the item' : 'no bank in reach';
}

/**
 * Why a spawn run with a full pack could not free inventory space before gathering.
 */
export function spawnPackFullMiss(o: { stopped: boolean; reachedBank: boolean; unbankableOnly?: boolean }): string {
    if (o.unbankableOnly) return 'pack full of unbankable items';
    if (o.stopped) return 'pack full: stopped before banking';
    return o.reachedBank ? 'pack full: bank freed no slots' : 'pack full: no bank in reach';
}

/**
 * Which items to keep in the pack when `runSpawn` banks clutter to make room for `needSlots` target items.
 * Always keeps `targetId` (so target units are only credited through `depositObserved`) and keeps Coins (`995`)
 * when `needSlots < 28` and other bankable clutter exists (saving a single-item coin deposit tick and keeping
 * toll/charter coins ready for travel).
 */
export function spawnClearKeep(
    pack: readonly { id: number }[],
    targetId: number,
    needSlots: number,
): (item: { id: number }) => boolean {
    const unbankableSlots = pack.filter(i => i.id !== targetId && UNBANKABLE.has(i.id)).length;
    const keepCoins =
        targetId !== 995
        && needSlots + unbankableSlots < 28
        && pack.some(i => i.id !== 995 && i.id !== targetId && !UNBANKABLE.has(i.id));
    return item => item.id === targetId || (keepCoins && item.id === 995);
}

/**
 * The logged-out wait that a spawn run that ends short asks for. Only a spawn that was not there needs time to come
 * back. An item that the pack holds needs no respawn: the rerun only banks it, so a wait and a relog cost each open
 * board the relog ticks for nothing (live HaggisIron plan-33: doogle leaves held, `wait_offline=100 no bank in reach`,
 * then a relog to deposit at tick 3). A run blocked before gathering (e.g. Wilderness refusal or full pack that could
 * not clear slots) also needs no respawn wait.
 */
export function spawnWaitOffline(o: { failed: boolean; targetMet: boolean; held: number; gathered?: boolean }): string | null {
    if (o.failed || o.targetMet || o.held > 0 || o.gathered === false) return null;
    return offlineRespawnAsk({ waitTicks: 100, rerunCostTicks: 25, targetMet: false });
}

/**
 * Whether runSpawn should bank clutter before the first pickup pass: always when pack is full (tripCount === 0),
 * and also for small non-stackable targets (left <= 28) when clutter forces an extra round-trip (tripCount < left)
 * that depositing bankable items eliminates in one pass (e.g. 27/28 Trollweiss pack before 3x Snape grass).
 */
export function shouldPreClearSpawnPack(opts: {
    left: number;
    tripCount: number;
    heldCount: number;
    stackable: boolean;
    inv: readonly { id: number }[];
    targetId: number;
}): boolean {
    const { left, tripCount, heldCount, stackable, inv, targetId } = opts;
    if (heldCount > 0 || left <= 0) return false;
    if (tripCount === 0) return true;
    if (stackable || left > 28 || tripCount >= left) return false;
    const free = 28 - inv.length;
    const bankable = inv.filter(i => i.id !== targetId && !UNBANKABLE.has(i.id)).length;
    return bankable >= left - free;
}

export async function runSpawn(
    s: Session,
    opts: {
        id: number; target?: number; ticks?: number; allowWilderness?: boolean; stop?: () => boolean; deps?: GatherExternalDeps;
        /** Where the run goes next (a stacked errand's planned source): the gather takes the source on the way there. */
        near?: Tile;
        /** The items stay in the pack for the next step. The run takes what the route passes, so a miss is no failure: the
         *  quest that needs the item has its own source. */
        hold?: boolean;
    },
) {
    const id = opts.id;
    const target = opts.target ?? 27;
    const TICKS = opts.ticks ?? 6000;
    const allowWilderness = opts.allowWilderness ?? false;
    if (!Number.isSafeInteger(id) || !Number.isSafeInteger(target) || target < 1) {
        throw Error('usage: gather-spawn <item id> [target]');
    }
    guardGatedSession(s);
    let start = s.tick();
    const inv = () => s.sdk.getInventory();
    const held = () => countById(inv(), id);
    const stopped = () => !!opts.stop?.();
    const here = () => {
        const p = s.sdk.getState()!.player!;
        return { x: p.worldX, z: p.worldZ, level: p.level };
    };
    let banked = 0;
    let trips = 0;
    let last = '';
    let failed = '';
    let nearWalked = false;
    let triedGather = false;
    let blockedBeforeGather = false;
    try {
        const world = await getWorld();
        start = s.tick();
        const walkSpawn = safeSpawnWalk(s, world, allowWilderness);
        const openNearestBank = (action: () => Promise<boolean>) => atNearestBank(s, action, { stopped, allowWilderness, deps: opts.deps });
        while (banked < target && s.tick() - start < TICKS && !stopped()) {
            if (!allowWilderness && wildernessLevel(here().x, here().z) > 0) {
                last = `refused Wilderness position ${here().x},${here().z}`;
                blockedBeforeGather = true;
                break;
            }
            const stack = inv().find(i => i.id === id);
            const stackable =
                (stack?.count ?? 0) > 1
                || /rune$/i.test(stack?.name ?? '')
                || [554, 555, 556, 557, 558, 559, 560, 561, 562, 563, 564, 565, 566].includes(id);
            const left = target - banked - held();
            let n = tripSize(left, stackable, 28 - inv().length, Boolean(stack));
            if (shouldPreClearSpawnPack({ left, tripCount: n, heldCount: held(), stackable, inv: inv(), targetId: id })) {
                const preClear = n > 0;
                if (!inv().some(i => i.id !== id && !UNBANKABLE.has(i.id))) {
                    if (!preClear) {
                        last = spawnPackFullMiss({ stopped: false, reachedBank: false, unbankableOnly: true });
                        blockedBeforeGather = true;
                        break;
                    }
                } else {
                    const needSlots = stackable ? 1 : Math.min(left, 28);
                    const freeBefore = 28 - inv().length;
                    const cleared = await openNearestBank(async () => {
                        await depositPack(s, spawnClearKeep(inv(), id, needSlots));
                        return preClear ? 28 - inv().length > freeBefore : 28 - inv().length > 0;
                    });
                    if (!cleared.done && !preClear) {
                        last = spawnPackFullMiss({ stopped: stopped(), reachedBank: cleared.reachedBank });
                        blockedBeforeGather = true;
                        break;
                    }
                    if (stopped() || s.tick() - start >= TICKS) {
                        last = stopped() ? 'pack full: stopped after banking' : 'budget spent clearing pack';
                        blockedBeforeGather = true;
                        break;
                    }
                    const nextStack = inv().find(i => i.id === id);
                    n = tripSize(target - banked - held(), stackable, 28 - inv().length, Boolean(nextStack));
                    if (n <= 0) {
                        last = spawnPackFullMiss({ stopped: false, reachedBank: cleared.reachedBank });
                        blockedBeforeGather = true;
                        break;
                    }
                }
            }
            if (n > 0) {
                // The planned source first: from a far start, the tour rank can still pick another spawn on the way.
                if (opts.near && !nearWalked && spawnNearWalk(here(), opts.near)) {
                    nearWalked = true;
                    const w = await walkSpawn(opts.near);
                    console.log(`GATHER_SPAWN_NEAR ${JSON.stringify({ to: opts.near, ok: w.ok, ...(w.detail ? { detail: w.detail } : {}) })}`);
                }
                const gathers = [{ id, count: n, how: spawnGatherHow(id) }];
                triedGather = true;
                last = (await gatherItems(s, world, gathers, walkSpawn, opts.near ? { destination: opts.near, near: opts.near } : {})) ?? '';
            }
            const got = held();
            if (!got || opts.hold) break;
            // TICKS bounds the gathering. The deposit of a held item runs past it: a stop there left the item in the
            // pack and asked for a relog (live HaggisIron plan-33, ticks=445 of TICKS=400 on the bank walk).
            const deposited = await openNearestBank(async () => {
                const item = inv().find(i => i.id === id);
                const credited = item ? await depositObserved(s, item) : 0;
                if (credited > 0) {
                    banked += credited;
                    trips++;
                }
                const ok = held() === 0 && credited === got;
                // When another trip is still needed and clutter limits the next trip's free slots, clear bankable
                // clutter while this bank is already open instead of taking extra short round trips.
                if (ok && banked < target && !stopped()) {
                    const nextNeed = target - banked;
                    const nextNeedSlots = stackable ? (inv().some(i => i.id === id) ? 0 : 1) : Math.min(nextNeed, 28);
                    if (28 - inv().length < nextNeedSlots && inv().some(i => i.id !== id && !UNBANKABLE.has(i.id))) {
                        await depositPack(s, spawnClearKeep(inv(), id, nextNeedSlots));
                    }
                }
                return ok;
            });
            if (!deposited.done) {
                last = spawnDepositMiss({ stopped: stopped(), reachedBank: deposited.reachedBank });
                break;
            }
            console.log(`GATHER_SPAWN trip=${trips} banked=${banked}/${target} t=${s.tick() - start} ${last}`);
        }
    } catch (e) {
        failed = String(e);
    }
    const targetMet = banked + (opts.hold ? held() : 0) >= target;
    const waitOffline = opts.hold ? null : spawnWaitOffline({
        failed: !!failed,
        targetMet,
        held: failed ? 0 : held(),
        gathered: triedGather && !blockedBeforeGather && !last.startsWith(NEAR_BLOCKED),
    });
    return {
        ok: !failed && (targetMet || !!opts.hold),
        item: id,
        banked,
        target,
        targetMet,
        remaining: Math.max(0, target - banked - (opts.hold ? held() : 0)),
        trips,
        ticks: s.tick() - start,
        waitOffline,
        last: failed || last,
    };
}

// ---------------------------------------------------------------------------
// 5. Cooks' Guild Grapes (`foraging:grapes`)
// ---------------------------------------------------------------------------
const GRAPE_SPAWN = { x: 3144, z: 3450, level: 2 };
const GRAPE_DOOR_OUT = { x: 3143, z: 3443 };
const GRAPE_BANK = { x: 3185, z: 3436 };
export const CHEFS_HAT = 1949;
export const GUILD_COOKING = 32;

// The guild door (`chefdoor`, skill_cooking/scripts/cooking_guild.rs2) opens from outside only when
// stat(cooking) >= 32 and a chef's hat is worn. Without both, the walker routes through the masked door
// and the client refuses every walk past it.
export function grapeEntryProblem(cooking: number, hat: { worn: boolean; held: boolean; banked: boolean }): string | null {
    if (cooking < GUILD_COOKING) return `guild requires Cooking ${GUILD_COOKING}, has ${cooking}`;
    if (!hat.worn && !hat.held && !hat.banked) return `missing item ${CHEFS_HAT} Chef's hat for the guild door`;
    return null;
}

export async function runGrapes(s: Session, opts: { cap?: number; bankAt?: number; stop?: () => boolean } = {}) {
    const CAP = opts.cap ?? 1500;
    const BANK_AT = opts.bankAt ?? 26;
    const pos = () => s.sdk.getState()?.player;
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const grapes = () => countItems(s, /^grapes$/i);
    const t0 = s.tick();
    const used = () => s.tick() - t0;
    const over = () => !!opts.stop?.() || used() >= CAP;
    let hp0 = 0;
    let hpMin = 99;
    const off = s.onTick(() => { if (hp0 > 0) hpMin = Math.min(hpMin, hp()); });
    let picks = 0;
    let banked = 0;
    let bankTrips = 0;
    let walkTicks = 0;
    let waitTicksN = 0;
    let tries = 0;
    let lost = 0;
    const gaps: number[] = [];
    let lastPick = -1;
    const counters = () =>
        `picks=${picks} banked=${banked} held=${grapes()} bankTrips=${bankTrips} tries=${tries} lost=${lost} walkTicks=${walkTicks} waitTicks=${waitTicksN} gaps=${gaps.join(',')} hpMin=${hpMin}`;
    const fail = (why: string): never => {
        const p = pos();
        throw Error(`${why} at=${p?.worldX},${p?.worldZ},${p?.level} ticks=${used()} ${counters()}`);
    };
    const walk = async (x: number, z: number, tol = 1): Promise<boolean> => {
        const a = s.tick();
        for (let i = 0; i < 3 && !over(); i++) {
            const p = pos();
            if (p && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= tol) break;
            const r = await walkPath(await sessionWalker(s), [{ x, z, tol }], { stop: over });
            if (!r.ok) {
                console.log(`WALK fail ${r.detail} ticks=${r.ticks}`);
                await waitTicks(s, 1);
            }
        }
        walkTicks += s.tick() - a;
        const p = pos();
        return !!p && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= tol;
    };
    const climb = async (re: RegExp, op: string, toLevel: number): Promise<boolean> => {
        const a = s.tick();
        for (let i = 0; i < 3 && pos()?.level !== toLevel && !over(); i++) {
            const loc = s.sdk.findNearbyLoc(re);
            if (!loc) {
                await waitTicks(s, 1);
                continue;
            }
            await s.bot.interactLoc(loc, op);
            await waitUntil(s, st => st?.player?.level === toLevel, { timeoutTicks: 10 });
        }
        walkTicks += s.tick() - a;
        return pos()?.level === toLevel;
    };
    const hatWorn = () => s.sdk.getEquipment().some(i => i.id === CHEFS_HAT);
    const hatHeld = () => s.sdk.getInventory().some(i => i.id === CHEFS_HAT);
    const cooking = () => s.sdk.getSkill('Cooking')?.level ?? 0;
    const wearHat = async () => {
        const levelProblem = grapeEntryProblem(cooking(), { worn: true, held: true, banked: true });
        if (levelProblem) fail(levelProblem);
        if (hatWorn()) return;
        if (!hatHeld()) {
            if (!(await walk(GRAPE_BANK.x, GRAPE_BANK.z, 2))) fail('walk to bank for chef hat');
            const o = await s.bot.openBank();
            if (!o.success) fail(`openBank ${o.message}`);
            await waitUntil(s, st => !!st?.bank?.isOpen, { timeoutTicks: 10 });
            const item = s.sdk.getState()?.bank?.items.find(i => i.id === CHEFS_HAT && i.count > 0);
            const problem = grapeEntryProblem(cooking(), { worn: false, held: false, banked: !!item });
            if (problem || !item) {
                await s.bot.closeInterface();
                fail(problem ?? 'chef hat withdraw');
            }
            await s.bot.withdrawItem(item!, 1, { asNote: false });
            await waitUntil(s, () => hatHeld(), { timeoutTicks: 8 });
            await s.bot.closeInterface();
            if (!hatHeld()) fail('chef hat withdraw');
        }
        await s.bot.equipItem(/^chef's hat$/i);
        await waitUntil(s, () => hatWorn(), { timeoutTicks: 4 });
        if (!hatWorn()) fail('wear chef hat');
    };
    const goUp = async () => {
        if ((pos()?.level ?? 0) === 0) {
            await wearHat();
            if (!(await walk(GRAPE_DOOR_OUT.x, GRAPE_DOOR_OUT.z, 0))) fail('walk to guild door');
            if (!(await walk(3143, 3448, 1))) fail('enter guild');
            if (!(await climb(/^staircase$/i, 'Climb-up', 1))) fail('stairs up');
        }
        if (pos()?.level === 1 && !(await climb(/^ladder$/i, 'Climb-up', 2))) fail('ladder up');
    };
    const goDown = async () => {
        if (pos()?.level === 2 && !(await climb(/^ladder$/i, 'Climb-down', 1))) fail('ladder down');
        if (pos()?.level === 1 && !(await climb(/^staircase$/i, 'Climb-down', 0))) fail('stairs down');
    };
    const bank = async () => {
        await goDown();
        if (!(await walk(GRAPE_BANK.x, GRAPE_BANK.z, 2))) fail('walk to bank');
        const o = await s.bot.openBank();
        if (!o.success) fail(`openBank ${o.message}`);
        const n = grapes();
        await s.bot.depositItem(/^grapes$/i, -1);
        if (grapes() > 0) await waitTicks(s, 1);
        banked += n - grapes();
        bankTrips++;
        await s.bot.closeInterface();
        console.log(`MILESTONE bank ${used()} banked=${banked}`);
        await goUp();
    };
    try {
        await waitUntil(s, () => hp() > 0, { timeoutTicks: 2 });
        hp0 = hp();
        hpMin = hp0;
        console.log(`HP start ${hp0}`);
        await goUp();
        console.log(`MILESTONE spawn ${used()}`);
        while (!over()) {
            if (hp() < hp0) fail(`hp loss ${hp0}->${hp()}`);
            if (grapes() >= BANK_AT) {
                await bank();
                continue;
            }
            const p = pos();
            if (!p || p.level !== 2) {
                await goUp();
                continue;
            }
            // The take leaves in the tick callback that shows the grapes (core/src/gather/respawn-race.ts raceObjTake).
            const raced = await raceObjTake(s, {
                items: () => s.sdk.getGroundItems().filter(i => /^grapes$/i.test(i.name) && i.x === GRAPE_SPAWN.x && i.z === GRAPE_SPAWN.z),
                held: st => countWhere(st?.inventory, (i: { name: string; count: number }) => /^grapes$/i.test(i.name)),
                sendable: (_, st) => !isAnyWindowOpen(st),
                timeoutTicks: 1,
                stop: over,
            });
            if (raced.kind === 'timeout') {
                waitTicksN++;
                continue;
            }
            tries++;
            const before = grapes();
            if (raced.kind === 'fallback' || raced.kind === 'stuck') {
                await s.bot.pickupItem(raced.item);
                if (grapes() === before) await waitTicks(s, 1);
            }
            if (raced.kind === 'taken' || grapes() > before) {
                picks++;
                if (lastPick >= 0) gaps.push(used() - lastPick);
                lastPick = used();
            } else {
                lost++;
                await waitTicks(s, 1);
            }
        }
        const perK = ((picks * 1000) / Math.max(1, used())).toFixed(2);
        const offlineAsk = picks === 0 && waitTicksN >= 20
            ? offlineRespawnAsk({ waitTicks: 60, rerunCostTicks: 20, targetMet: picks > 0 })
            : null;
        return {
            ok: picks > 0,
            picks,
            banked,
            bankTrips,
            ticks: used(),
            summaryText: `ticks=${used()} ${counters()} grapesPer1kTicks=${perK}${offlineAsk ? ` ${offlineAsk}` : ''}`,
        };
    } finally {
        off();
    }
}

// ---------------------------------------------------------------------------
// 6. Taverley Crystal Chest (`foraging:crystal-chest`)
// ---------------------------------------------------------------------------
export const KEY_TOOTH = 985;
export const KEY_LOOP = 987;
export const CRYSTAL_KEY = 989;
export const UNCUT_DRAGONSTONE = 1631;
export const CHEST_CLOSED = 172;
export const CHEST_OPEN = 173;
export const MIN_FREE_SLOTS = 12;
export const TAVERLEY_CHEST_STAND: Tile = { x: 2914, z: 3451, level: 0 };
export const TAVERLEY_CHEST_TILE: Tile = { x: 2914, z: 3452, level: 0 };

export function planCrystalChest(
    heldKeys: number,
    heldTooth: number,
    heldLoop: number,
    bankKeys: number,
    bankTooth: number,
    bankLoop: number,
    maxKeys = 0,
): { combinePairs: number; keysToOpen: number } {
    const clean = [heldKeys, heldTooth, heldLoop, bankKeys, bankTooth, bankLoop, maxKeys];
    if (clean.some(n => !Number.isSafeInteger(n) || n < 0)) return { combinePairs: 0, keysToOpen: 0 };
    const totalPairs = Math.min(heldTooth + bankTooth, heldLoop + bankLoop);
    const totalKeys = heldKeys + bankKeys + totalPairs;
    const keysToOpen = maxKeys > 0 ? Math.min(totalKeys, maxKeys) : totalKeys;
    const combinePairs = maxKeys > 0 ? Math.min(totalPairs, Math.max(0, keysToOpen - heldKeys - bankKeys)) : totalPairs;
    return { combinePairs, keysToOpen };
}

export async function runCrystalChest(
    s: Session,
    opts: {
        cap?: number;
        maxKeys?: number;
        stop?: () => boolean;
        walk?: (to: Tile) => Promise<{ ok: boolean; reason?: string; detail?: string }>;
        deps?: GatherExternalDeps;
    } = {},
) {
    const cap = opts.cap ?? 2000;
    const maxKeys = opts.maxKeys ?? 0;
    if (!Number.isSafeInteger(cap) || cap < 1) throw Error('invalid crystal chest tick cap');
    if (!Number.isSafeInteger(maxKeys) || maxKeys < 0) throw Error('invalid crystal chest MAX_KEYS');
    const start = s.tick();
    const st = () => s.sdk.getState();
    const pos = () => st()?.player;
    const initialLife = pos();
    let ended = false;
    void s.ended.then(() => { ended = true; });
    const stopped = () => ended || !!opts.stop?.() || sessionDied(initialLife, pos()) || isStopFilePresent(s.name) || s.tick() - start >= cap;
    const inv = () => s.sdk.getInventory();
    const count = (id: number) => countById(inv(), id);
    const bankCount = (id: number) => countById((s.bankObservation?.()?.items ?? []), id);

    const openBank = async () => {
        const gen = s.bankObservation?.()?.generation ?? 0;
        if (!(await s.bot.openBank()).success || !(await waitUntil(s, () => stopped() || (!!st()?.bank.isOpen && (s.bankObservation?.()?.generation ?? 0) > gen), { timeoutTicks: 15 }))) {
            throw Error('crystal chest bank observation unavailable');
        }
    };
    const closeBank = async () => {
        await s.bot.closeBank();
        await waitUntil(s, () => stopped() || !st()?.bank.isOpen, { timeoutTicks: 10 });
    };
    const depositAll = async () => {
        for (const id of new Set(inv().map(i => i.id))) {
            const item = inv().find(i => i.id === id);
            if (item) await depositObserved(s, item);
        }
    };
    const withdraw = async (id: number, n: number) => {
        if (n < 1) return;
        const row = st()?.bank.items.find(i => i.id === id);
        const before = count(id);
        const stored = bankCount(id);
        const gen = s.bankObservation?.()?.generation ?? 0;
        if (!row || stored < n) throw Error(`crystal chest withdraw short: item ${id} needs ${n}, bank holds ${stored}`);
        await s.bot.withdrawItem(row, n, { asNote: false });
        if (!(await waitUntil(s, () => stopped() || (count(id) === before + n && bankCount(id) === stored - n && (s.bankObservation?.()?.generation ?? 0) > gen), { timeoutTicks: 10 }))) {
            throw Error(`crystal chest withdraw unobserved for item ${id}`);
        }
    };
    const walkTo = async (to: Tile, label: string) => {
        const res = await defaultWalkTargetPersist(s, to, 4, opts.deps, opts.walk);
        if (!res.ok) throw Error(`crystal chest walk to ${label} failed: ${res.reason ?? ''} ${res.detail ?? ''}`);
    };

    if (!(await waitUntil(s, () => stopped() || (!!pos() && Array.isArray(st()?.inventory)), { timeoutTicks: 20 }))) {
        throw Error('crystal chest startup state unavailable');
    }
    await walkTo(FALADOR_WEST_BANK, 'Falador West Bank');
    await openBank();
    await depositAll();

    const plan = planCrystalChest(0, 0, 0, bankCount(CRYSTAL_KEY), bankCount(KEY_TOOTH), bankCount(KEY_LOOP), maxKeys);
    if (plan.keysToOpen < 1) {
        await closeBank();
        throw Error('next acquisition: no crystal_key (989) or keyhalf1+keyhalf2 (985+987) in bank');
    }

    let combined = 0;
    let opened = 0;
    let dragonstones = 0;
    while (combined < plan.combinePairs && !stopped()) {
        const batch = Math.min(14, plan.combinePairs - combined);
        await withdraw(KEY_TOOTH, batch);
        await withdraw(KEY_LOOP, batch);
        await closeBank();
        while (count(KEY_TOOTH) > 0 && count(KEY_LOOP) > 0 && !stopped()) {
            const tooth = inv().find(i => i.id === KEY_TOOTH);
            const loop = inv().find(i => i.id === KEY_LOOP);
            if (!tooth || !loop) break;
            const beforeKeys = count(CRYSTAL_KEY);
            await s.sdk.sendUseItemOnItem(tooth.slot, loop.slot);
            if (!(await waitUntil(s, () => stopped() || count(CRYSTAL_KEY) > beforeKeys, { timeoutTicks: 8 }))) {
                throw Error('crystal key half combination unobserved');
            }
            combined++;
        }
        await openBank();
        await depositAll();
    }

    const totalGoal = Math.min(plan.keysToOpen, bankCount(CRYSTAL_KEY));
    while (opened < totalGoal && !stopped()) {
        const carry = Math.min(2, totalGoal - opened, bankCount(CRYSTAL_KEY));
        if (carry < 1) break;
        await withdraw(CRYSTAL_KEY, carry);
        await walkFromBank(s, () => walkTo(TAVERLEY_CHEST_STAND, 'Taverley Crystal Chest'));
        while (count(CRYSTAL_KEY) > 0 && opened < totalGoal && !stopped()) {
            if (28 - inv().length + 1 < MIN_FREE_SLOTS) break;
            const findClosedChest = () =>
                (st()?.nearbyLocs ?? []).find(l => l.id === CHEST_CLOSED)
                ?? (st()?.nearbyLocs ?? []).find(l => /crystal chest/i.test(l.name) && l.id !== CHEST_OPEN);
            if (!(await waitUntil(s, () => stopped() || !!findClosedChest(), { timeoutTicks: 15 }))) {
                throw Error('crystal chest closed loc unobserved');
            }
            const chest = findClosedChest();
            const keyItem = inv().find(i => i.id === CRYSTAL_KEY);
            if (!chest || !keyItem) break;
            const keysBefore = count(CRYSTAL_KEY);
            const stoneBefore = count(UNCUT_DRAGONSTONE);
            await s.bot.useItemOnLoc(keyItem.name, chest);
            if (!(await waitUntil(s, () => stopped() || (count(CRYSTAL_KEY) < keysBefore && count(UNCUT_DRAGONSTONE) > stoneBefore), { timeoutTicks: 15 }))) {
                throw Error('crystal chest unlock/dragonstone unobserved');
            }
            opened++;
            dragonstones += count(UNCUT_DRAGONSTONE) - stoneBefore;
        }
        await walkTo(FALADOR_WEST_BANK, 'Falador West Bank');
        await openBank();
        await depositAll();
    }
    const bankDragonstones = bankCount(UNCUT_DRAGONSTONE);
    await closeBank();
    return { ok: opened > 0 && !stopped(), opened, combined, dragonstones, bankDragonstones, ticks: s.tick() - start };
}

// ---------------------------------------------------------------------------
// Unified foraging dispatcher (`GatherConfig` & CLI runner)
// ---------------------------------------------------------------------------
export async function runForagingSession(s: Session, cfg: NormalizedGatherConfig, stop: () => boolean): Promise<GatherOutcome> {
    const start = s.tick();
    const env = cfg.env;
    const args = cfg.args;
    const posArgs = args.filter(a => !/^[A-Z0-9_]+=/.test(a));

    switch (cfg.method) {
        case 'flax': {
            const cap = cfg.target?.capTicks ?? Number(posArgs[0] ?? env.CAP ?? 15000);
            const bankAt = Number(posArgs[1] ?? env.BANK_AT ?? 28);
            const r = await runFlax(s, { cap, bankAt, stop, deps: cfg.deps });
            const line = Object.entries(r).map(([k, v]) => `${k}=${v}`).join(' ');
            return {
                ok: r.ok,
                kind: r.ok ? 'completed' : r.died ? 'died' : r.stopped ? 'aborted' : 'failed',
                detail: line,
                delta: { items: { 1779: r.banked }, elapsedTicks: r.ticks },
                recoverable: !r.ok,
                summary: r,
                resultLine: line,
            };
        }
        case 'wool': {
            const cap = cfg.target?.capTicks ?? Number(posArgs[0] ?? env.CAP ?? 15000);
            const maxTrips = cfg.target?.trips ?? (env.MAX_TRIPS ? Number(env.MAX_TRIPS) : Infinity);
            const r = await runWool(s, { cap, maxTrips, stop, deps: cfg.deps });
            const line = `ticks=${r.ticks} gathered=${r.gathered} spun=${r.spun} rawBanked=${r.rawBanked} trips=${r.trips} died=${r.died}`;
            return {
                ok: r.ok,
                kind: r.ok ? 'completed' : r.died ? 'died' : 'failed',
                detail: line,
                delta: { items: { 1759: r.spun }, elapsedTicks: r.ticks },
                recoverable: !r.ok,
                summary: r,
                resultLine: line,
            };
        }
        case 'feathers': {
            const pen = cfg.spot ?? env.PEN;
            const ticks = cfg.target?.capTicks ?? Number(env.TICKS ?? env.CAP ?? 3000);
            const target = cfg.target?.count ?? Number(env.TARGET ?? 2000);
            const r = await runFeathers(s, { pen, ticks, target, stop, deps: cfg.deps });
            const line = `feathers=${r.feathers} gained=${r.gained} kills=${r.kills} idle=${r.idle} ticks=${r.ticks}`;
            return {
                ok: r.ok,
                kind: r.ok ? 'completed' : 'failed',
                detail: line,
                delta: { items: { 314: Math.max(0, r.gained) }, elapsedTicks: r.ticks },
                recoverable: !r.ok,
                summary: r,
                resultLine: line,
            };
        }
        case 'spawn': {
            const id = Number(cfg.spot ?? posArgs[0]);
            const target = cfg.target?.count ?? Number(posArgs[1] ?? env.TARGET ?? 27);
            const ticks = cfg.target?.capTicks ?? Number(env.TICKS ?? env.CAP ?? 6000);
            const allowWilderness = env.ALLOW_WILDERNESS === '1';
            const near = parseTileArg(env.NEAR);
            const r = await runSpawn(s, { id, target, ticks, allowWilderness, stop, deps: cfg.deps, ...(near ? { near } : {}), ...(env.HOLD === '1' ? { hold: true } : {}) });
            const line = `item=${r.item} banked=${r.banked} target=${r.target} targetMet=${r.targetMet} remaining=${r.remaining} trips=${r.trips} ticks=${r.ticks}${r.waitOffline ? ` ${r.waitOffline}` : ''} ${r.last}`;
            return {
                ok: r.ok,
                kind: r.ok ? 'completed' : 'failed',
                detail: line,
                delta: { items: { [id]: r.banked }, elapsedTicks: r.ticks },
                recoverable: !r.ok,
                summary: r,
                resultLine: line,
            };
        }
        case 'grapes': {
            const cap = cfg.target?.capTicks ?? Number(posArgs[0] ?? env.CAP ?? 1500);
            const bankAt = Number(posArgs[1] ?? env.BANK_AT ?? 26);
            const r = await runGrapes(s, { cap, bankAt, stop });
            return {
                ok: r.ok,
                kind: r.ok ? 'completed' : 'failed',
                detail: r.summaryText,
                delta: { items: { 1987: r.banked }, elapsedTicks: r.ticks },
                recoverable: !r.ok,
                summary: r,
                resultLine: r.summaryText,
            };
        }
        case 'crystal-chest': {
            const cap = cfg.target?.capTicks ?? Number(posArgs[0] ?? env.CAP ?? 2000);
            const maxKeys = cfg.target?.count ?? Number(env.MAX_KEYS ?? 0);
            const r = await runCrystalChest(s, { cap, maxKeys, stop, deps: cfg.deps });
            const line = `opened=${r.opened} combined=${r.combined} dragonstones=${r.dragonstones} bankDragonstones=${r.bankDragonstones} ticks=${r.ticks}`;
            return {
                ok: r.ok,
                kind: r.ok ? 'completed' : 'failed',
                detail: line,
                delta: { items: { [UNCUT_DRAGONSTONE]: r.dragonstones }, elapsedTicks: r.ticks },
                recoverable: !r.ok,
                summary: r,
                resultLine: line,
            };
        }
        default:
            return {
                ok: false,
                kind: 'refused',
                detail: `unknown foraging method: ${cfg.method}`,
                delta: { elapsedTicks: s.tick() - start },
                recoverable: false,
            };
    }
}

export async function runForagingCli(account: string, cfg: NormalizedGatherConfig): Promise<number> {
    let stopped = false;
    const onStop =
        cfg.method === 'wool'
            ? (session: Session, reason: string) => {
                  stopped = true;
                  return finish([session], false, reason);
              }
            : async () => {
                  stopped = true;
              };
    let s: Session;
    try {
        s = await openBot(account, {
            onStop,
            onSessionEnd: async () => {
                stopped = true;
            },
        });
    } catch (e) {
        await finish([], false, `login: ${String(e)}`);
        return 1;
    }
    let ended = false;
    void s.ended?.then(() => {
        ended = true;
    });
    try {
        const outcome = await runForagingSession(s, cfg, () => ended || stopped || isStopFilePresent(account));
        await finish([s], outcome.ok, outcome.resultLine ?? outcome.detail ?? '');
        return outcome.ok ? 0 : 1;
    } catch (e) {
        await finish([s], false, String(e));
        return 1;
    }
}
