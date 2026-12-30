// Solo banked essence crafting across free altars and members Cosmic altar.
import { existsSync } from 'node:fs';
import {
    BANK_BATCH_MAX,
    decomposeBankPresets,
    depositBatchFast,
    directLocRouted,
    hasFastBankDirect,
    ownTileWalk,
    pickDirectBankOption,
    pickNearestDirectBankerNpc,
    pickNearestDirectBankLoc,
    tryOpenBankerNpc,
    withdrawBatchFast,
} from '../../../core/src/bank-trip';
import { disembark, sail, sendTalkPlan } from '../../../core/src/boat';
import { accountOf as defaultAccountOf, getWorld as defaultGetWorld, sessionDied } from '../../../core/src/bot';
import { castUntilLanded } from '../../../core/src/teleport-cast';
import { onEntrana } from '../../../core/src/danger';
import { depositObserved } from '../../../core/src/deposit';
import type { Session } from '../../../core/src/inprocess';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { knownBanks } from '../../../core/src/trip';
import { type PathDeps, goTo, sessionWalker, walkPath } from '../../../core/src/walk';
import { interactionApproach, type Tile } from '../../../core/src/world';
import type { BotWorldState } from '../../../../vendor/rs-sdk/sdk/types';
import { craftAirRunes, enterAirAltar, exitAirAltar } from './air';
import {
    AIR,
    ALL_ALTARS,
    ALL_ALTARS_BY_NAME,
    BANK,
    CASTLE_WARS_BANK,
    COSMIC_ALTAR,
    COSMIC_EXIT_APPROACH,
    DRAMEN_STAFF,
    DRAYNOR_BANK,
    ESSENCE,
    RING_OF_DUELING_IDS,
    RUNE_ALTARS,
    ZANARIS_BANK,
    type RuneAltar,
    chooseRuneAltar,
    entranaContraband,
    inZanarisCosmic,
    insideRuneAltar,
    nearestBankForAltar,
    ruinTarget,
    runeAltarStaging,
} from './altars';
import type { RunecraftExternalDeps } from './types';
import { isStopFilePresent } from '../stop';

const USE_PORTAL_RE = /^use$/i;
const COSMIC_ALTAR_LOC = { x: 2141, z: 4832, id: 2484 };
const COSMIC_PORTAL_LOCS = [{ x: 2163, z: 4833 }, { x: 2142, z: 4812 }] as const;
const LUMBRIDGE_SHED_DOOR = { x: 3202, z: 3169, id: 2406 };

export function runeEntrySnapshot(state: BotWorldState | null, revision: number, tick: number) {
    return {
        tick: state?.tick ?? null,
        revision: state?.revision ?? null,
        player: state?.player ?? null,
        inventory: state?.inventory ?? null,
        dialog: state?.dialog ?? null,
        recentDialogs: state?.recentDialogs ?? null,
        interface: state?.interface ?? null,
        modalOpen: state?.modalOpen ?? null,
        modalInterface: state?.modalInterface ?? null,
        bankOpen: state?.bank.isOpen ?? null,
        shopOpen: state?.shop.isOpen ?? null,
        tradeOpen: state?.trade?.isOpen ?? null,
        opFeedback: state?.opFeedback ?? null,
        messages: state?.gameMessages.filter(m => (m.observationId !== undefined ? m.observationId > revision : m.tick > tick)) ?? [],
    };
}

export async function settleRuneEntryModal(s: Session, stop: () => boolean): Promise<boolean> {
    const closed = () => {
        const st = s.sdk.getState();
        return !!st && st.modalOpen === false && !st.interface.isOpen && !st.dialog.isOpen;
    };
    if (stop()) return false;
    if (closed()) return true;
    if (!(await s.sdk.sendCloseModal()).success || stop()) return false;
    return (await waitUntil(s, () => stop() || closed(), { timeoutTicks: 10 })) && !stop() && closed();
}

export const WILDERNESS_WARNING = 1908;

export const runeEntryWarning = (
    st: Pick<BotWorldState, 'modalOpen' | 'modalInterface' | 'interface'> | null | undefined,
): boolean => !!st && st.modalOpen === true && (st.modalInterface === WILDERNESS_WARNING || st.interface?.interfaceId === WILDERNESS_WARNING);

export type RuneEntryResult = { entered: boolean; dispatches: number; warnings: number; failure?: string };

export async function dispatchRuneEntry(
    s: Session,
    p: {
        dispatch: (attempt: number) => Promise<{ success: boolean }>;
        entered: () => boolean;
        stop: () => boolean;
        attempts?: number;
        timeoutTicks?: number;
    },
): Promise<RuneEntryResult> {
    const attempts = p.attempts ?? 3, timeoutTicks = p.timeoutTicks ?? 20;
    let dispatches = 0, warnings = 0;
    const result = (failure?: string): RuneEntryResult => ({
        entered: !failure && p.entered(),
        dispatches,
        warnings,
        ...(failure ? { failure } : {}),
    });
    while (dispatches < attempts) {
        if (p.stop()) return result('stopped');
        dispatches++;
        if (!(await p.dispatch(dispatches)).success) return result('ruins action refused');
        await waitUntil(s, () => p.stop() || p.entered() || runeEntryWarning(s.sdk.getState()), { timeoutTicks });
        if (p.entered()) return result();
        if (p.stop()) return result('stopped');
        if (!runeEntryWarning(s.sdk.getState())) return result('altar entry unobserved');
        warnings++;
        if (!await settleRuneEntryModal(s, p.stop)) return result('entry warning closure unobserved');
    }
    return result('entry warning retries exhausted');
}

export function runeBankTarget(value = 99): number {
    if (!Number.isSafeInteger(value) || value < 2 || value > 99) throw Error('Runecraft target must be2..99');
    return value;
}

export type RuneBankOptions = {
    /** The final Ironman row needs the skill and accounted runes, with no bank handoff. */
    finishAtAltar?: boolean;
    cap?: number;
    stop?: () => boolean;
    altar?: string;
    essenceTarget?: number;
    /** Optional hook invoked after exiting Fire Altar on a walk return (no active dueling ring); returning true pauses cleanly at Al Kharid Bank after depositing Fire runes so caller can craft restocked Rings of Dueling. */
    onFireWalkReturn?: (ctx: { bankEssence: number; tick: number }) => Promise<boolean> | boolean;
    deps?: Pick<RunecraftExternalDeps, 'getWorld' | 'accountOf'>;
};

export function runeBankOptions(options: RuneBankOptions = {}) {
    const cap = options.cap ?? 20000;
    if (!Number.isSafeInteger(cap) || cap < 1) throw Error('invalid rune bank craft tick cap');
    if (options.altar !== undefined && !ALL_ALTARS.some(a => a.name === options.altar)) throw Error(`unknown rune altar: ${options.altar}`);
    if (options.essenceTarget !== undefined && (!Number.isSafeInteger(options.essenceTarget) || options.essenceTarget < 1)) {
        throw Error('rune essence target must be a positive safe integer');
    }
    return { ...options, cap };
}

export const RUNE_BANK_XP_CAP = 200_000_000;
export const RUNE_BANK_XP_RATE = 25;

export function runeBankXpBalanced(initial: number, current: number, baseGain: number): boolean {
    if (
        !Number.isSafeInteger(initial)
        || initial < 0
        || initial > RUNE_BANK_XP_CAP
        || !Number.isSafeInteger(current)
        || current < initial
        || !Number.isFinite(baseGain)
        || baseGain < 0
    ) {
        return false;
    }
    const gain = baseGain * RUNE_BANK_XP_RATE;
    return current === Math.min(RUNE_BANK_XP_CAP, initial + Math.floor(gain))
        || current === Math.min(RUNE_BANK_XP_CAP, initial + Math.ceil(gain));
}

export type RuneBankLedger = {
    essence0: number;
    essence: number;
    air0: number;
    air: number;
    consumed: number;
    crafted: number;
    /** `spent` counts runes of this kind that the teleports of the run used. */
    runes?: Record<number, { before: number; after: number; crafted: number; spent?: number }>;
};

/** Add to `spent` the runes that left the pack between two ticks with the bank closed: a teleport of a walk used them. */
export function countSpentRunes(spent: Record<number, number>, before: Record<number, number>, after: Record<number, number>, bankOpen: boolean): void {
    if (bankOpen) return;
    for (const k in before) {
        const used = before[k]! - (after[k] ?? 0);
        if (used > 0) spent[k] = (spent[k] ?? 0) + used;
    }
}

export function runeBankBalanced(l: RuneBankLedger): boolean {
    let products: boolean;
    if (l.runes) {
        let totalCrafted = 0;
        products = true;
        for (const k in l.runes) {
            const r = l.runes[k]!;
            if (r.after - r.before !== r.crafted - (r.spent ?? 0)) {
                products = false;
                break;
            }
            totalCrafted += r.crafted;
        }
        if (products && totalCrafted !== l.crafted) products = false;
    } else {
        products = l.air - l.air0 === l.crafted;
    }
    return l.essence0 - l.essence === l.consumed && products && l.crafted >= l.consumed;
}

export const runeBankDone = (level: number, target: number, bankEssence: number, essenceTarget?: number, consumed = 0): boolean =>
    essenceTarget === undefined ? level >= target || bankEssence === 0 : consumed === essenceTarget;

export function runeBankOk(p: {
    ledger: RuneBankLedger | undefined;
    level0: number;
    level: number;
    target: number;
    bankEssence: number;
    held: { essence: number; air: number; runes?: number };
    stopped: boolean;
    essenceTarget?: number;
}): boolean {
    return !p.stopped
        && !!p.ledger
        && runeBankBalanced(p.ledger)
        && p.held.essence === 0
        && p.held.air === 0
        && (p.held.runes ?? 0) === 0
        && runeBankDone(p.level, p.target, p.bankEssence, p.essenceTarget, p.ledger.consumed)
        && (p.ledger.consumed > 0 || (p.essenceTarget === undefined && p.level0 >= p.target));
}

const tile = (x: number, z: number, level = 0): Tile => ({ x, z, level });

const LAW_RUNE = 563;
const WATER_RUNE = 555;
const FALADOR_EAST_BANK = tile(3013, 3355);
const FALADOR_TELE = tile(2965, 3379);
const FALADOR_TELE_MAGIC = 37;
/** Runes of a Falador teleport that the crafter carries. The altar supplies the law rune. */
const FALADOR_TELE_RUNES: readonly { id: number; per: number }[] = [{ id: AIR, per: 3 }, { id: WATER_RUNE, per: 1 }];

type EntranaLeg = { stand: Tile; deck: { x: number; z: number }; plank: { id: number; x: number; z: number }; choice: RegExp; plan: readonly ('R' | number)[] };
/**
 * The monks' boat. `plan` is each dialogue page in order (area_port_sarim and area_entrana monk_of_entrana.rs2):
 * R continues, 2461 and 2462 are options 1 and 2 of a two-option page.
 */
export const ENTRANA_BOAT: Readonly<Record<'out' | 'back', EntranaLeg>> = {
    out: { stand: tile(3047, 3235), deck: { x: 2834, z: 3331 }, plank: { id: 2415, x: 2834, z: 3333 }, choice: /^yes, okay/i, plan: ['R', 2462, 'R', 'R', 'R', 'R'] },
    back: { stand: tile(2835, 3335), deck: { x: 3048, z: 3231 }, plank: { id: 2413, x: 3048, z: 3232 }, choice: /^yes, i'm ready/i, plan: ['R', 2461, 'R', 'R'] },
};

/** The bank of a law trip: Falador east after the teleport, Draynor after the boat. */
export function lawBankFor(p: { worldX: number; worldZ: number } | null | undefined): Tile {
    const d = (b: Tile) => (p ? Math.max(Math.abs(p.worldX - b.x), Math.abs(p.worldZ - b.z)) : 0);
    return d(FALADOR_EAST_BANK) < d(DRAYNOR_BANK) ? FALADOR_EAST_BANK : DRAYNOR_BANK;
}

/**
 * Air and water runes to take for the Falador teleports of the remaining law trips, or undefined when the account
 * cannot cast one. They stay in the pack between trips, so a trip carries two essence less than a boat return.
 */
export function planLawTeleportRunes(p: {
    magic: number;
    essence: number;
    held: (id: number) => number;
    banked: (id: number) => number;
}): { id: number; amount: number }[] | undefined {
    if (p.magic < FALADOR_TELE_MAGIC || FALADOR_TELE_RUNES.some(r => p.held(r.id) + p.banked(r.id) < r.per)) return undefined;
    const trips = Math.max(1, Math.ceil(p.essence / (28 - 1 - FALADOR_TELE_RUNES.length)));
    return FALADOR_TELE_RUNES
        .map(r => ({ id: r.id, amount: Math.min(p.banked(r.id), Math.max(0, r.per * trips - p.held(r.id))) }))
        .filter(r => r.amount > 0);
}
const RING_OF_DUELING_1 = RING_OF_DUELING_IDS[RING_OF_DUELING_IDS.length - 1]!;

/** Pick the lowest-charge held Ring of Dueling so a backup ring stays intact until Ring(1) crumbles. */
export function pickLowestChargeDuelingRing<T extends { id: number }>(items: readonly T[]): T | undefined {
    for (let i = RING_OF_DUELING_IDS.length - 1; i >= 0; i--) {
        const id = RING_OF_DUELING_IDS[i]!;
        const hit = items.find(item => item.id === id);
        if (hit) return hit;
    }
    return undefined;
}

/**
 * Choose a Ring of Dueling to withdraw at the bank:
 * - When holding 0 rings, withdraw the highest-charge banked ring.
 * - When holding only Ring(1), pre-withdraw a fresh backup ring (>= 2 charges) unless doing so would split the
 *   final trip or the run finishes at the altar, so the Duel Arena rub consumes Ring(1) and the return rub goes
 *   straight to Castle Wars instead of walking to Al Kharid.
 */
export function selectDuelingRingWithdraw(params: {
    fireDueling: boolean;
    heldRings: number;
    heldLastCharge: number;
    bankCount: (id: number) => number;
    freePackSlots: number;
    needTalisman: boolean;
    remainingTripEssence: number;
    finishingAtAltar: boolean;
}): number | undefined {
    if (!params.fireDueling) return undefined;
    if (params.heldRings < 1) {
        return RING_OF_DUELING_IDS.find(id => params.bankCount(id) > 0);
    }
    const slotsWithoutBackup = params.freePackSlots - (params.needTalisman ? 1 : 0);
    const fitsWithoutExtraTrip = params.remainingTripEssence > slotsWithoutBackup
        || params.remainingTripEssence <= slotsWithoutBackup - 1;
    if (
        params.heldRings === 1
        && params.heldLastCharge === 1
        && !params.finishingAtAltar
        && slotsWithoutBackup >= 2
        && fitsWithoutExtraTrip
    ) {
        return RING_OF_DUELING_IDS.find(id => id !== RING_OF_DUELING_1 && params.bankCount(id) > 0);
    }
    return undefined;
}

/** Use Withdraw All (-1) whenever an essence request consumes the rest of the bank or fills remaining slots. */
export function selectEssenceWithdrawAmount(requested: number, bankEssence: number, freeSlots: number): number {
    if (requested >= 1 && requested >= Math.min(bankEssence, freeSlots)) return -1;
    return requested;
}

/** Decide whether deposit, withdrawals, and optional modal close fit in one server USER_EVENT tick (<= 5 packets). */
export function planFastBankTurnaround(params: {
    depositIds: readonly number[];
    needTalisman: boolean;
    needRing: boolean;
    essenceRequested: number;
    bankEssence: number;
    freeSlotsAfterDeposit: number;
    noteMode?: boolean;
    allowClose: boolean;
}): { canBurst: boolean; essenceAmount: number; essencePackets: number[]; packetCount: number } {
    const essenceAmount = selectEssenceWithdrawAmount(params.essenceRequested, params.bankEssence, params.freeSlotsAfterDeposit);
    const essencePackets = essenceAmount === -1
        ? [-1]
        : (decomposeBankPresets(essenceAmount, BANK_BATCH_MAX) ?? []);
    const packetCount =
        params.depositIds.length
        + (params.needTalisman ? 1 : 0)
        + (params.needRing ? 1 : 0)
        + (essencePackets.length || 1)
        + (params.allowClose ? 1 : 0);
    const canBurst =
        params.noteMode !== true
        && params.essenceRequested >= 1
        && essencePackets.length > 0
        && packetCount <= BANK_BATCH_MAX;
    return { canBurst, essenceAmount, essencePackets, packetCount };
}

/**
 * True when a Castle Wars Fire bank-turnaround can replace `closeModal` with a same-tick
 * own-tile walk packet + `useInventoryItem(lowestRing, rub)` pair (`<= 5` total USER_EVENT packets). The walk packet
 * comes from `ownTileWalk`: the lite client's `walkTo` sends no packet for a path of no steps, and then the bank stays
 * open and the server drops the rub.
 * `MoveClickHandler.ts:31` calls `clearPendingAction() -> closeModal()` synchronously before
 * `OpHeldHandler` runs in the same `processClientsIn` tick, starting `ring_of_dueling.rs2` `p_delay(1)`
 * one full tick earlier than waiting for `CloseModalHandler` to close the bank at end of tick.
 */
export function shouldBurstDuelingRub(params: {
    needsCloseForTeleport: boolean;
    hasFastBank: boolean;
    hasPreRubRing: boolean;
    playerDelayed: boolean;
    hasPos: boolean;
    bankPacketCount: number;
}): boolean {
    return params.needsCloseForTeleport
        && params.hasFastBank
        && params.hasPreRubRing
        && !params.playerDelayed
        && params.hasPos
        && params.bankPacketCount + 2 <= BANK_BATCH_MAX;
}

/**
 * The walk click that may ride in the bank-turnaround burst, or undefined. The engine handles a player's clicks in
 * arrival order (5 user clicks a tick, ClientGameProtCategory.ts), and a walk click closes the bank after the deposit
 * and withdraw clicks before it (MoveClickHandler clearPendingAction -> closeModal). So the walk starts one tick
 * earlier than a walk sent after the bank receipt. The click goes only where the collision path from the booth
 * reaches the approach tile, and never when the burst closes the bank for a ring teleport.
 */
export function turnaroundDepartureTile(params: {
    hasFastBank: boolean;
    closesForTeleport: boolean;
    packetCount: number;
    approach: Tile;
    fromBank?: { worldX: number; worldZ: number; level?: number } | Tile | null;
    pathReaches: (to: Tile) => boolean;
}): Tile | undefined {
    if (!params.hasFastBank || params.closesForTeleport || params.packetCount + 1 > 5) return undefined;
    if (params.pathReaches(params.approach)) return params.approach;
    const fx = params.fromBank ? ('worldX' in params.fromBank ? params.fromBank.worldX : params.fromBank.x) : undefined;
    const fz = params.fromBank ? ('worldZ' in params.fromBank ? params.fromBank.worldZ : params.fromBank.z) : undefined;
    const fl = params.fromBank?.level ?? params.approach.level;
    if (fx === undefined || fz === undefined || fl !== params.approach.level) return undefined;
    const dx = params.approach.x - fx;
    const dz = params.approach.z - fz;
    const distMax = Math.max(Math.abs(dx), Math.abs(dz));
    if (distMax <= 1) return undefined;
    // Long routes like Al Kharid -> Fire Altar (~88 tiles) exceed the 48-tile client pathfinder: depart toward a reachable midway step.
    for (const stepDist of [36, 28, 20, 12]) {
        if (stepDist >= distMax) continue;
        const scale = stepDist / distMax;
        const cx = Math.round(fx + dx * scale);
        const cz = Math.round(fz + dz * scale);
        for (const ox of [0, -2, 2, -4, 4]) {
            for (const oz of [0, -2, 2, -4, 4]) {
                const cand = { x: cx + ox, z: cz + oz, level: fl };
                if (params.pathReaches(cand)) return cand;
            }
        }
    }
    return undefined;
}

/** Pick the nearest perimeter tile adjacent to a ruin footprint (keeping Air fixed north-east staging). */
export function selectRuinApproachTile(
    a: RuneAltar,
    from: { worldX: number; worldZ: number; level?: number } | null | undefined,
): Tile {
    if (a.name === 'air' || !from || (from.level ?? a.ruins.level) !== a.ruins.level) {
        return runeAltarStaging(a);
    }
    const { at, q } = ruinTarget(a);
    // Approaching Body ruins from Edgeville/north-east routes along the south fence (117 steps vs 122 on the east face).
    if (a.name === 'body' && from.worldX > at.x + q.width && from.worldZ >= at.z) {
        return tile(at.x, at.z - 1, at.level);
    }
    let best: Tile | undefined;
    let bestCheb = Infinity;
    let bestManh = Infinity;
    const consider = (x: number, z: number) => {
        const cheb = Math.max(Math.abs(x - from.worldX), Math.abs(z - from.worldZ));
        const manh = Math.abs(x - from.worldX) + Math.abs(z - from.worldZ);
        if (cheb < bestCheb || (cheb === bestCheb && manh < bestManh)) {
            best = tile(x, z, at.level);
            bestCheb = cheb;
            bestManh = manh;
        }
    };
    for (let x = at.x; x < at.x + q.width; x++) {
        consider(x, at.z - 1);
        consider(x, at.z + q.height);
    }
    for (let z = at.z; z < at.z + q.height; z++) {
        consider(at.x - 1, z);
        consider(at.x + q.width, z);
    }
    return best ?? runeAltarStaging(a);
}

export { pickDirectBankOption, pickNearestDirectBankLoc };

export async function unequipAndDepositEntranaContraband(
    s: Session,
    opts: {
        stop: () => boolean;
        open: () => Promise<void>;
        close: () => Promise<unknown>;
        secure: () => Promise<void>;
    },
): Promise<number> {
    const state = () => s.sdk.getState();
    const wornBanned = () => entranaContraband([], state()?.equipment ?? []);
    const initial = wornBanned();
    if (initial.length === 0) return 0;
    if (state()?.bank?.isOpen) await opts.close();
    let unequipped = 0;
    for (const banned of initial) {
        if (opts.stop()) break;
        const eq = (state()?.equipment ?? []).find(e => e.id === banned.id);
        if (!eq) continue;
        const res = await s.bot.unequipItem(eq);
        if (!res.success) {
            throw Error(`law altar Entrana contraband unequip failed for ${banned.name}: ${res.message ?? 'refused'}`);
        }
        await waitUntil(
            s,
            () => opts.stop() || !(state()?.equipment ?? []).some(e => e.slot === eq.slot && e.id === eq.id),
            { timeoutTicks: 8 },
        );
        unequipped++;
    }
    const remaining = wornBanned();
    if (remaining.length > 0) {
        throw Error(`law altar Entrana contraband still worn after unequip: ${remaining.map(i => i.name).join(', ')}`);
    }
    await opts.open();
    await opts.secure();
    return unequipped;
}

export async function runRuneBankCraft(s: Session, target = 99, options: RuneBankOptions = {}) {
    runeBankTarget(target);
    const { cap, altar: forced, essenceTarget, deps } = runeBankOptions(options);
    const production = essenceTarget !== undefined;
    const getWorldFn = deps?.getWorld ?? defaultGetWorld;
    const accountOfFn = deps?.accountOf ?? defaultAccountOf;
    const start = s.tick(), state = () => s.sdk.getState(), pos = () => state()?.player, initialLife = pos();
    let ended = false, stage = 'entry';
    void s.ended.then(() => { ended = true; });
    let stoppedFor: string | undefined;
    const stopReason = () => stoppedFor ??= sessionDied(initialLife, pos())
        ? 'died'
        : ended
            ? 'session-ended'
            : options.stop?.()
                ? 'operator'
                : isStopFilePresent(s.name)
                    ? 'stop-file'
                    : s.tick() - start >= cap
                        ? 'tick-cap'
                        : undefined;
    const stop = () => stopReason() !== undefined;
    const check = () => { if (stop()) throw Error(`rune bank craft stopped at ${stage}: ${stopReason()}`); };
    const inv = () => s.sdk.getInventory();
    const count = (id: number) => {
        const items = inv();
        let n = 0;
        for (let i = 0; i < items.length; i++) if (items[i]!.id === id) n += items[i]!.count;
        return n;
    };
    const bankCount = (id: number) => {
        const items = s.bankObservation?.()?.items;
        if (!items) return 0;
        let n = 0;
        for (let i = 0; i < items.length; i++) if (items[i]!.id === id) n += items[i]!.count;
        return n;
    };
    const level = () => s.sdk.getSkill('Runecraft')?.baseLevel ?? 0;
    const currentLevel = () => s.sdk.getSkill('Runecraft')?.level ?? NaN;
    const xp = () => s.sdk.getSkillXp('Runecraft') ?? NaN;
    let ledger: RuneBankLedger | undefined, consumed = 0, crafted = 0, trips = 0, level0 = 0, xp0 = 0;
    const tripResults: { altar: string; level: number; consumed: number; crafted: number; xp: number }[] = [];
    let chosen: RuneAltar | undefined;
    let fireDueling = false;
    let lastCraftTick = -1;
    const fireDuelingEnabled = process.env.FIRE_DUELING !== '0';
    const forcedAltar = forced !== undefined ? ALL_ALTARS_BY_NAME.get(forced) : undefined;
    const activeAltars = forcedAltar && !RUNE_ALTARS.includes(forcedAltar) ? [forcedAltar] : RUNE_ALTARS;
    const countAny = (ids: readonly number[]) => ids.reduce((n, id) => n + count(id), 0);
    const DUEL_ARENA_TELE: Tile = { x: 3315, z: 3235, level: 0 };
    const CASTLE_WARS_TELE: Tile = { x: 2440, z: 3090, level: 0 };
    let lawSpent = 0;
    const walkSpent: Record<number, number> = {};
    const isLaw = () => (forced ?? chosen?.name) === 'law';
    const magicLevel = () => s.sdk.getSkill('Magic')?.level ?? 0;
    const keepsForTeleport = (id: number) => isLaw() && magicLevel() >= FALADOR_TELE_MAGIC && FALADOR_TELE_RUNES.some(r => r.id === id);
    const holdsTeleport = () => isLaw() && magicLevel() >= FALADOR_TELE_MAGIC && FALADOR_TELE_RUNES.every(r => count(r.id) >= r.per);
    const bankSpot = () => (isLaw() ? lawBankFor(pos()) : fireDueling ? CASTLE_WARS_BANK : nearestBankForAltar(forced ?? chosen?.name ?? 'air'));
    const hasFastBank = hasFastBankDirect(s);
    const fastBankWait = (pred: () => boolean, timeout: number) => waitUntil(s, () => stop() || pred(), { timeoutTicks: timeout });
    let cachedWalker: Promise<PathDeps> | undefined;
    const getWalker = () => (cachedWalker ??= sessionWalker(s));
    /** A walk that counts its teleport runes, also those that its own bank stop took. */
    const walkCounted = async (to: Tile, opts: { signal?: AbortSignal } = {}) => {
        const held = () => Object.fromEntries(activeAltars.map(a => [a.rune, count(a.rune)]));
        let before = held(), bankOpen = !!state()?.bank?.isOpen;
        const see = () => {
            const now = held(), open = !!state()?.bank?.isOpen;
            countSpentRunes(walkSpent, before, now, open || bankOpen);
            before = now;
            bankOpen = open;
        };
        const off = s.onTick(see);
        try {
            return await action(`walk:${to.x},${to.z}`, async () => goTo(s, await getWorldFn(), to, accountOfFn(s), opts));
        } finally {
            off();
            see();
        }
    };
    const walkAbortUntil = async (to: Tile, ready: () => boolean): Promise<{ ok: boolean; detail?: string }> => {
        check();
        if (ready()) return { ok: true };
        const ac = new AbortController();
        const off = s.onTick(() => {
            if (stop() || ready()) ac.abort();
        });
        try {
            return await walkCounted(to, { signal: ac.signal });
        } finally {
            off();
        }
    };
    const rubDuelingRing = async (choice: 1 | 2, dest: Tile, alreadyRubbed = false) => {
        const ring = pickLowestChargeDuelingRing(inv());
        const p = pos();
        if (!ring || !p) return false;
        if (p.level === dest.level && Math.max(Math.abs(p.worldX - dest.x), Math.abs(p.worldZ - dest.z)) <= 24) return true;
        const destination = choice === 1 ? /^Al Kharid Duel Arena\.?$/i : /^Castle Wars Arena\.?$/i;
        const menuReady = () => {
            const dialog = state()?.dialog;
            return dialog?.isOpen === true && !dialog.isWaiting && dialog.options.some(option => destination.test(option.text));
        };
        const sendRubNow = async (): Promise<boolean> => {
            const stBefore = state();
            // Full interfaces/modals require explicit dismissal; a 1-option chatbox dialog (e.g. level-up) is
            // cleared on the same tick by OpHeldHandler.clearPendingAction(), while multi-option choices abort.
            const needsExplicitDismiss = !hasFastBank
                || !!stBefore?.bank?.isOpen
                || !!stBefore?.interface?.isOpen
                || !!stBefore?.modalOpen;
            if (needsExplicitDismiss) {
                await s.bot.dismissBlockingUI();
                check();
            }
            if ((!hasFastBank && state()?.dialog?.isOpen) || state()?.interface?.isOpen || state()?.modalOpen || (state()?.dialog?.options?.length ?? 0) > 1) return false;
            const liveRing = pickLowestChargeDuelingRing(inv());
            if (!liveRing) return false;
            const op = liveRing.optionsWithIndex?.find(o => /rub/i.test(o.text))?.opIndex ?? 4;
            const res = typeof s.direct === 'function'
                ? await s.direct({ type: 'useInventoryItem', slot: liveRing.slot, optionIndex: op, reason: 'SDK' })
                : await s.sdk.sendUseItem(liveRing.slot, op);
            return (res as { success?: boolean })?.success !== false;
        };
        await action(`dueling-tele-${choice}`, async () => {
            check();
            let ready = false;
            if (alreadyRubbed) {
                ready = await waitUntil(s, () => stop() || menuReady(), { timeoutTicks: 4 });
            }
            if (!ready && !stop()) {
                if (!await sendRubNow()) return;
                ready = await waitUntil(s, () => stop() || menuReady(), { timeoutTicks: 6 });
            }
            if (!ready || stop()) return;
            const clicked = await s.sdk.clickDialogByText(destination);
            if (clicked.success) await waitUntil(
                s,
                () => stop() || (!!pos() && pos()!.level === dest.level && Math.max(Math.abs(pos()!.worldX - dest.x), Math.abs(pos()!.worldZ - dest.z)) <= 12),
                { timeoutTicks: 10 },
            );
            if (!stop() && menuReady()) await s.sdk.sendCloseModal();
        });
        check();
        return !!pos() && pos()!.level === dest.level && Math.max(Math.abs(pos()!.worldX - dest.x), Math.abs(pos()!.worldZ - dest.z)) <= 12;
    };
    const runeCount = () => {
        let n = 0;
        for (let i = 0; i < activeAltars.length; i++) n += count(activeAltars[i]!.rune);
        return n;
    };
    const action = async <T>(name: string, work: () => Promise<T>): Promise<T> => {
        const record = (phase: string) => console.log('RUNE_BANK_ACTION ' + JSON.stringify({
            tick: s.tick(),
            stage,
            action: name,
            phase,
            position: pos() ? { x: pos()!.worldX, z: pos()!.worldZ, level: pos()!.level } : null,
            essence: count(ESSENCE),
            air: count(AIR),
            bankEssence: bankCount(ESSENCE),
            bankAir: bankCount(AIR),
            runecraftXp: xp(),
        }));
        record('start');
        try {
            const r = await work();
            record('end');
            return r;
        } catch (error) {
            record('error');
            throw error;
        }
    };
    const travel = async (to: Tile) => {
        check();
        const r = await walkCounted(to);
        if (!r.ok) throw Error(`route refusal ${stage}: ${JSON.stringify(r)}`);
        check();
    };
    const open = async () => {
        check();
        const generation = s.bankObservation?.()?.generation ?? 0;
        if (!(await action('open-bank', () => s.bot.openBank())).success || !await waitUntil(s, () => !!state()?.bank.isOpen && (s.bankObservation?.()?.generation ?? 0) > generation, { timeoutTicks: 15 })) {
            throw Error(`bank observation unavailable at ${stage}`);
        }
    };
    const tryDirectOpenBank = async (targetBank: Tile): Promise<boolean> => {
        if (!hasFastBank) return false;
        if (state()?.dialog?.isOpen || state()?.interface?.isOpen || state()?.modalOpen) {
            await s.bot.dismissBlockingUI();
            check();
        }
        const picked = typeof s.sdk.sendInteractLoc === 'function'
            ? pickNearestDirectBankLoc(state()?.nearbyLocs, targetBank, pos())
            : undefined;
        if (picked) {
            const generation = s.bankObservation?.()?.generation ?? 0;
            const openedDirect = await action('open-bank', async () => {
                const reply = await s.sdk.sendInteractLoc(picked.loc.x, picked.loc.z, picked.loc.id, picked.op.opIndex);
                if (!reply.success || !directLocRouted(reply)) return false;
                await waitUntil(
                    s,
                    () => stop() || !!state()?.dialog?.isOpen || (!!state()?.bank.isOpen && (s.bankObservation?.()?.generation ?? 0) > generation),
                    { timeoutTicks: 18 },
                );
                return !!state()?.bank.isOpen && (s.bankObservation?.()?.generation ?? 0) > generation;
            });
            check();
            if (openedDirect) return true;
        }
        const bankerOpen = await action('open-bank', () =>
            tryOpenBankerNpc(s as any, { targetBank, boundsRadius: 6, maxDistance: 2, requireObservation: true, timeoutTicks: 3, stop }),
        );
        check();
        return bankerOpen;
    };
    const openBankAt = async (targetBank: Tile) => {
        check();
        if (await tryDirectOpenBank(targetBank)) return;
        const bankerReady = () => !!pickNearestDirectBankerNpc(state()?.nearbyNpcs, targetBank, pos(), { boundsRadius: 6, maxDistance: 2 });
        const boothReady = () => typeof s.sdk.sendInteractLoc === 'function' && !!pickNearestDirectBankLoc(state()?.nearbyLocs, targetBank, pos(), { rangeRadius: 10 });
        const directTargetReady = () => boothReady() || bankerReady();
        if (hasFastBank && typeof s.sdk.sendInteractLoc === 'function') {
            if (!directTargetReady()) {
                const walked = await walkAbortUntil(
                    targetBank,
                    directTargetReady,
                );
                check();
                if (await tryDirectOpenBank(targetBank)) return;
                if (!walked.ok) {
                    await travel(targetBank);
                    if (await tryDirectOpenBank(targetBank)) return;
                }
            } else {
                await travel(targetBank);
                if (await tryDirectOpenBank(targetBank)) return;
            }
        } else {
            await travel(targetBank);
        }
        await open();
    };
    const close = () => action('close-bank', () => s.bot.closeBank());
    const withdrawBatch = async (reqs: readonly { id: number; amount: number }[]) => {
        if (!reqs.length) return;
        const snapshots = reqs.map(r => {
            const item = state()?.bank.items.find(i => i.id === r.id), stored = bankCount(r.id), held = count(r.id);
            if (!item || stored < r.amount) throw Error(`next acquisition: item${r.id} needs${r.amount}, bank has${stored}`);
            return { ...r, item, stored, held };
        });
        if (!hasFastBank) {
            for (const r of snapshots) {
                const generation = s.bankObservation?.()?.generation ?? 0;
                await action(`withdraw:${r.id}:${r.amount}`, () => s.bot.withdrawItem(r.item, r.amount));
                if (!await waitUntil(s, () => count(r.id) === r.held + r.amount && bankCount(r.id) === r.stored - r.amount && (s.bankObservation?.()?.generation ?? 0) > generation, { timeoutTicks: 10 })) {
                    throw Error(`withdraw debit/credit unobserved item${r.id}`);
                }
            }
            return;
        }
        const freeSlots = 28 - inv().length;
        const reqsToSend = snapshots.length === 1 && snapshots[0]!.id === ESSENCE
            ? [{ id: ESSENCE, amount: selectEssenceWithdrawAmount(snapshots[0]!.amount, snapshots[0]!.stored, freeSlots) }]
            : reqs;
        const generation = s.bankObservation?.()?.generation ?? 0;
        const res = await action(
            snapshots.length === 1 ? `withdraw:${snapshots[0]!.id}:${snapshots[0]!.amount}` : `withdraw-batch:${snapshots.length}`,
            () => withdrawBatchFast(s, reqsToSend, fastBankWait, { timeoutTicks: 15 }),
        );
        if (!res.ok) throw Error(`withdraw debit/credit unobserved item${res.missing ?? snapshots[0]!.id}`);
        if (!await waitUntil(
            s,
            () => (s.bankObservation?.()?.generation ?? 0) > generation
                && snapshots.every(r => count(r.id) === r.held + r.amount && bankCount(r.id) === r.stored - r.amount),
            { timeoutTicks: 10 },
        )) {
            const miss = snapshots.find(r => count(r.id) !== r.held + r.amount || bankCount(r.id) !== r.stored - r.amount) ?? snapshots[0]!;
            throw Error(`withdraw debit/credit unobserved item${miss.id}`);
        }
    };
    const withdraw = (id: number, n: number) => withdrawBatch([{ id, amount: n }]);
    const depositIds = async (ids: number[]) => {
        if (!ids.length) return;
        if (!hasFastBank) {
            for (const id of ids) {
                check();
                const item = inv().find(i => i.id === id);
                if (item) await action(`deposit:${id}`, () => depositObserved(s, item));
            }
            return;
        }
        const generation = s.bankObservation?.()?.generation ?? 0;
        const res = await action(`deposit-batch:${ids.length}`, () => depositBatchFast(s, ids.map(id => ({ id })), fastBankWait, { timeoutTicks: 15 }));
        if (!res.ok || !await waitUntil(s, () => (s.bankObservation?.()?.generation ?? 0) > generation && ids.every(id => count(id) === 0), { timeoutTicks: 10 })) {
            throw Error(`deposit unobserved items:${ids.join(',')}`);
        }
    };
    const secure = async () => {
        const ids = [...new Set(inv().map(i => i.id))].filter(id => id !== chosen?.talisman && !keepsForTeleport(id) && !(fireDueling && RING_OF_DUELING_IDS.includes(id)));
        await depositIds(ids);
    };
    const craft = async (a: RuneAltar) => {
        check();
        const before = { essence: count(ESSENCE), runes: count(a.rune), xp: xp(), level: production ? currentLevel() : level() };
        if (!insideRuneAltar(a, pos()) || before.essence < 1) throw Error(`${a.name} craft entry unobserved`);
        if (forced !== undefined && a.name !== forced) throw Error(`requested ${forced} altar, observed ${a.name}`);
        if (production && before.essence > essenceTarget! - consumed) throw Error('carried essence exceeds remaining production target');
        if (a.name === 'air' && !production) await action('craft-air', () => craftAirRunes(s, stop));
        else {
            if (!hasFastBank || state()?.dialog?.isOpen || state()?.interface?.isOpen || state()?.modalOpen) {
                await s.bot.dismissBlockingUI();
                check();
            }
            let altar = s.sdk.findNearbyLoc(/^altar$/i, { withOption: /craft/i });
            let craftedDirect = false;
            const craftSucceeded = () => count(ESSENCE) === 0 && count(a.rune) > before.runes && (production || xp() > before.xp);
            if (!altar && a.name === 'cosmic' && hasFastBank && typeof s.sdk.sendInteractLoc === 'function') {
                const reply = await action(`craft-${a.name}`, () =>
                    s.sdk.sendInteractLoc(COSMIC_ALTAR_LOC.x, COSMIC_ALTAR_LOC.z, COSMIC_ALTAR_LOC.id, 1));
                if (reply.success && directLocRouted(reply)) {
                    craftedDirect = await waitUntil(s, () => stop() || craftSucceeded(), { timeoutTicks: 25 }) && craftSucceeded();
                    check();
                    if (craftedDirect) lastCraftTick = s.tick();
                }
            }
            if (!craftedDirect) {
                if (!altar) {
                    await action(`approach-${a.name}-altar`, async () =>
                        walkPath(await getWalker(), [{ x: a.inside.x, z: a.inside.z, tol: 5 }], {
                            maxTicks: 60,
                            stop: () => stop() || !!s.sdk.findNearbyLoc(/^altar$/i, { withOption: /craft/i }),
                        }));
                    check();
                    altar = s.sdk.findNearbyLoc(/^altar$/i, { withOption: /craft/i });
                }
                if (!altar) throw Error(`${a.name} craft altar unobserved`);
                const targetAltar = altar;
                if (hasFastBank && typeof s.sdk.sendInteractLoc === 'function') {
                    const craftOp = targetAltar.optionsWithIndex?.find(o => /craft/i.test(o.text))?.opIndex ?? 1;
                    const reply = await action(`craft-${a.name}`, () => s.sdk.sendInteractLoc(targetAltar.x, targetAltar.z, targetAltar.id, craftOp));
                    if (!reply.success) throw Error(`${a.name} craft action refused`);
                } else {
                    await action(`craft-${a.name}`, () => s.bot.interactLoc(targetAltar, /craft/i));
                }
                if (!await waitUntil(s, () => stop() || craftSucceeded(), { timeoutTicks: 25 })) {
                    throw Error(`${a.name} craft effects unobserved`);
                }
                lastCraftTick = s.tick();
            }
        }
        check();
        const used = before.essence - count(ESSENCE), made = count(a.rune) - before.runes;
        const receipt = production
            ? made === used * (Math.floor(before.level / a.multiplier) + 1) && runeBankXpBalanced(before.xp, xp(), used * a.xp)
            : made >= used && xp() > before.xp;
        if (count(ESSENCE) !== 0 || used !== before.essence || !receipt) throw Error(`${a.name} craft debit/credit/XP mismatch`);
        consumed += used;
        crafted += made;
        if (ledger?.runes) ledger.runes[a.rune]!.crafted += made;
        tripResults.push({ altar: a.name, level: before.level, consumed: used, crafted: made, xp: xp() - before.xp });
    };
    const enter = async (a: RuneAltar) => {
        check();
        if (a.name === 'air') { await action('enter-air', () => enterAirAltar(s, stop)); return; }
        const { at, q } = ruinTarget(a);
        const observed = () => state()?.nearbyLocs.find(l => l.id === q.id && l.x === at.x && l.z === at.z && l.level === at.level);
        if (!observed() || count(a.talisman) < 1) throw Error(`${a.name} ruins/talisman unobserved`);
        const face = await interactionApproach(s.sdk, at, q);
        check();
        if (!face) throw Error(`${a.name} ruins approach unavailable`);
        const atFace = () => pos()?.worldX === face.x && pos()?.worldZ === face.z && pos()?.level === face.level;
        if (!atFace()) {
            const walked = await action(`approach-${a.name}-ruins`, async () => walkPath(await getWalker(), [{ x: face.x, z: face.z, tol: 0 }], { maxTicks: 60, stop }));
            check();
            if (!walked.ok || !atFace()) throw Error(`${a.name} ruins approach unobserved: ${walked.detail ?? 'off face'}`);
        }
        const settled = await action(`close-${a.name}-entry-modal`, () => settleRuneEntryModal(s, stop));
        check();
        if (!settled) throw Error(`${a.name} entry modal closure unobserved`);
        const baseline = state(), revision = baseline?.revision ?? 0, entryTick = baseline?.tick ?? s.tick();
        let request: object | null = null;
        const observe = (phase: string, extra: object = {}) => console.log('RUNE_ENTRY_OBSERVATION ' + JSON.stringify({
            phase,
            altar: a.name,
            request,
            state: runeEntrySnapshot(state(), revision, entryTick),
            ...extra,
        }));
        observe('before');
        const off = s.onTick(() => observe('tick'));
        let entry: RuneEntryResult;
        try {
            entry = await dispatchRuneEntry(s, {
                stop,
                entered: () => insideRuneAltar(a, pos()),
                dispatch: async attempt => {
                    const fresh = await interactionApproach(s.sdk, at, q), item = inv().find(i => i.id === a.talisman);
                    check();
                    if (!fresh || fresh.x !== face.x || fresh.z !== face.z || !atFace() || !observed() || !item) {
                        throw Error(`${a.name} ruins approach or talisman changed`);
                    }
                    request = { attempt, itemSlot: item.slot, itemId: item.id, itemCount: item.count, x: at.x, z: at.z, level: at.level, locId: q.id, inventoryComponent: 3214 };
                    const reply = await action(`enter-${a.name}`, () => s.sdk.sendUseItemOnLoc(item.slot, at.x, at.z, q.id));
                    observe('reply', { reply });
                    return reply;
                },
            });
        } finally {
            off();
            observe('end');
        }
        check();
        if (!entry.entered || !insideRuneAltar(a, pos())) {
            throw Error(`${a.name} ${entry.failure ?? 'altar entry stopped'} after ${entry.dispatches} dispatches, ${entry.warnings} warnings`);
        }
    };
    const exit = async (a: RuneAltar) => {
        check();
        if (a.name === 'air') { await action('exit-air', () => exitAirAltar(s, stop)); return; }
        const findPortals = () => {
            const nearby = state()?.nearbyLocs ?? [];
            const found: typeof nearby = [];
            for (let i = 0; i < nearby.length; i++) {
                const l = nearby[i]!;
                if (l.id !== a.portal) continue;
                const opts = l.optionsWithIndex;
                for (let j = 0; j < opts.length; j++) {
                    const o = opts[j]!;
                    if (o.opIndex === 1 && USE_PORTAL_RE.test(o.text)) {
                        found.push(l);
                        break;
                    }
                }
            }
            if (found.length > 1) found.sort((x, y) => x.distance - y.distance);
            return found;
        };
        let portals = findPortals();
        const outside = () => !!pos() && pos()!.level === a.outside.level && Math.max(Math.abs(pos()!.worldX - a.outside.x), Math.abs(pos()!.worldZ - a.outside.z)) <= 2;
        if (!portals.length && a.name === 'cosmic' && hasFastBank && typeof s.sdk.sendInteractLoc === 'function') {
            const p = pos();
            const target = [...COSMIC_PORTAL_LOCS].sort((u, v) =>
                p ? Math.max(Math.abs(u.x - p.worldX), Math.abs(u.z - p.worldZ)) - Math.max(Math.abs(v.x - p.worldX), Math.abs(v.z - p.worldZ)) : 0)[0]!;
            const directReply = await action(`exit-${a.name}`, () => s.sdk.sendInteractLoc(target.x, target.z, a.portal, 1));
            if (directReply.success && directLocRouted(directReply) && await waitUntil(s, () => stop() || outside(), { timeoutTicks: 25 })) {
                check();
                if (!outside()) throw Error(`${a.name} exit stopped`);
                return;
            }
            check();
        }
        if (!portals.length && a.name === 'cosmic') {
            await action('approach-cosmic-portal', async () => walkPath(await getWalker(), [{ x: COSMIC_EXIT_APPROACH.x, z: COSMIC_EXIT_APPROACH.z, tol: 4 }], { maxTicks: 40, stop }));
            check();
            portals = findPortals();
        }
        if (!portals.length) throw Error(`${a.name} exit portal unobserved`);
        if (hasFastBank && typeof s.sdk.sendInteractLoc === 'function') {
            const directPortal = portals[0]!;
            const directReply = await action(`exit-${a.name}`, () => s.sdk.sendInteractLoc(directPortal.x, directPortal.z, directPortal.id, 1));
            if (directReply.success && directLocRouted(directReply) && await waitUntil(s, () => stop() || outside(), { timeoutTicks: 25 })) {
                check();
                if (!outside()) throw Error(`${a.name} exit stopped`);
                return;
            }
            check();
        }
        let portal: typeof portals[number] | undefined, edge: Tile | undefined;
        for (const cand of portals) {
            const edges = [tile(cand.x, cand.z + 1, a.inside.level), tile(cand.x + 1, cand.z, a.inside.level), tile(cand.x, cand.z - 1, a.inside.level), tile(cand.x - 1, cand.z, a.inside.level)];
            const found = edges.find(e => { const p = s.sdk.findPath(e.x, e.z); return p.success && p.reachedDestination === true; });
            if (found) { portal = cand; edge = found; break; }
        }
        if (!portal || !edge) throw Error(`${a.name} exit approach unavailable`);
        const walked = await action(`approach-${a.name}-portal`, () => s.bot.walkTo(edge.x, edge.z, 0, { timeout: 10000 }));
        check();
        if (!walked.success || pos()?.worldX !== edge.x || pos()?.worldZ !== edge.z || pos()?.level !== edge.level) throw Error(`${a.name} exit approach unobserved`);
        const reply = await action(`exit-${a.name}`, () => s.sdk.sendInteractLoc(portal.x, portal.z, portal.id, 1));
        if (!reply.success) throw Error(`${a.name} exit action refused`);
        if (!await waitUntil(s, () => stop() || outside(), { timeoutTicks: 20 })) throw Error(`${a.name} exit unobserved`);
        check();
        if (!outside()) throw Error(`${a.name} exit stopped`);
    };
    const crossPlank = async (leg: EntranaLeg) => {
        // The plank click also closes the arrival message of sail.rs2.
        if (typeof s.sdk.sendInteractLoc === 'function') {
            await action('entrana-plank', async () => {
                await s.sdk.sendInteractLoc(leg.plank.x, leg.plank.z, leg.plank.id, 1);
                await waitUntil(s, () => stop() || pos()?.level === 0, { timeoutTicks: 6 });
            });
            check();
        }
        if (pos()?.level !== 0) {
            const off = await action('entrana-disembark', () => disembark(s, { stop }));
            check();
            if (!off.ok) throw Error(`Entrana gangplank ${off.detail}`);
        }
    };
    const sailEntrana = async (which: 'out' | 'back') => {
        const leg = ENTRANA_BOAT[which];
        const monk = () => (state()?.nearbyNpcs ?? [])
            .filter(n => /^monk of entrana$/i.test(n.name) && n.reachable !== false && n.distance <= 12)
            .sort((a, b) => a.distance - b.distance)[0];
        if (!monk()) {
            const walked = await walkAbortUntil(leg.stand, () => !!monk());
            check();
            if (!walked.ok && !monk()) throw Error(`route refusal ${stage}: ${JSON.stringify(walked)}`);
        }
        const boat = await action(`entrana-boat-${which}`, () => sail(s, {
            npc: /^monk of entrana$/i,
            choices: [leg.choice],
            deck: leg.deck,
            stop,
            ...(typeof s.sdk.sendInteractNpc === 'function' ? {
                talk: async () => {
                    const n = monk();
                    if (!n) return { success: false, message: 'monk unobserved' };
                    const op = n.optionsWithIndex.find(o => /^talk-to$/i.test(o.text))?.opIndex ?? 1;
                    const reply = await s.sdk.sendInteractNpc(n.index, op);
                    if (!reply.success) return reply;
                    const opened = await waitUntil(s, () => stop() || !!state()?.dialog?.isOpen, { timeoutTicks: 16 });
                    return { success: opened, message: opened ? undefined : 'monk dialogue unobserved' };
                },
                answerAll: () => sendTalkPlan(s.client, leg.plan),
            } : {}),
        }));
        check();
        if (!boat.ok) throw Error(`Entrana boat ${which} ${boat.detail}`);
        await crossPlank(leg);
    };
    /** Bring a law crafter to the mainland: off a deck, then by boat when it still stands on the island. */
    const leaveEntrana = async () => {
        for (const leg of [ENTRANA_BOAT.out, ENTRANA_BOAT.back]) {
            const p = pos();
            if (p?.level === 1 && Math.max(Math.abs(p.worldX - leg.deck.x), Math.abs(p.worldZ - leg.deck.z)) <= 8) await crossPlank(leg);
        }
        const p = pos();
        if (p && onEntrana({ x: p.worldX, z: p.worldZ, level: p.level })) await sailEntrana('back');
    };
    const teleportFalador = async (): Promise<boolean> => {
        const landed = () => {
            const p = pos();
            return !!p && p.level === 0 && Math.max(Math.abs(p.worldX - FALADOR_TELE.x), Math.abs(p.worldZ - FALADOR_TELE.z)) <= 12;
        };
        await action('falador-teleport', () => castUntilLanded(s, 'magic:falador_teleport', landed, stop));
        check();
        if (!landed()) return false;
        lawSpent++;
        const row = ledger?.runes?.[LAW_RUNE];
        if (row) row.spent = lawSpent;
        return true;
    };
    const travelAndEnter = async (a: RuneAltar) => {
        check();
        if (a.name === 'law') await sailEntrana('out');
        if (!hasFastBank) {
            await travel(runeAltarStaging(a));
            await enter(a);
            return;
        }
        const { at, q } = ruinTarget(a);
        const approachTile = selectRuinApproachTile(a, pos());
        const visibleRuin = () => state()?.nearbyLocs.find(
            l => l.id === q.id && l.x === at.x && l.z === at.z && l.level === at.level && l.distance <= 14 && l.reachable !== false,
        );
        const tryDirectRuinEntry = async (timeoutTicks: number): Promise<boolean> => {
            if (state()?.bank?.isOpen || state()?.dialog?.isOpen || state()?.modalOpen || state()?.interface?.isOpen) return false;
            const talisman = inv().find(i => i.id === a.talisman);
            if (!talisman) return false;
            const reply = await action(`enter-${a.name}`, () => s.sdk.sendUseItemOnLoc(talisman.slot, at.x, at.z, q.id));
            if (!reply.success || !directLocRouted(reply)) return false;
            await waitUntil(s, () => stop() || insideRuneAltar(a, pos()) || runeEntryWarning(state()), { timeoutTicks });
            check();
            return insideRuneAltar(a, pos());
        };
        // Duel Arena landing is ~19 tiles south of Fire ruins (>15-tile nearbyLocs cap, well within 52-tile scene):
        // Client.useItemOnLoc routes and enters directly without starting+aborting walkPath unless the arena gate is shut.
        const p0 = pos();
        const duelGateClosed = a.name === 'fire' && (state()?.nearbyLocs ?? []).some(
            l => (l.id === 3197 || l.id === 3198) && l.optionsWithIndex?.some(o => /^open$/i.test(o.text)),
        );
        const fireCheb = a.name === 'fire' && p0 && p0.level === at.level
            ? Math.max(Math.abs(p0.worldX - at.x), Math.abs(p0.worldZ - at.z))
            : Infinity;
        if (!duelGateClosed && fireCheb <= 28 && await tryDirectRuinEntry(Math.max(22, fireCheb + 10))) return;
        if (!visibleRuin()) {
            const p = pos();
            if (p && p.level === approachTile.level && Math.max(Math.abs(p.worldX - approachTile.x), Math.abs(p.worldZ - approachTile.z)) <= 28) {
                await action(`walk:${approachTile.x},${approachTile.z}`, async () =>
                    walkPath(await getWalker(), [{ x: approachTile.x, z: approachTile.z, tol: 1 }], {
                        maxTicks: 45,
                        stop: () => stop() || !!visibleRuin(),
                    }));
            } else {
                const walked = await walkAbortUntil(approachTile, () => !!visibleRuin());
                check();
                if (!walked?.ok && !visibleRuin()) throw Error(`route refusal ${stage}: ${JSON.stringify(walked)}`);
            }
            check();
        }
        if (visibleRuin() && await tryDirectRuinEntry(22)) return;
        await travel(runeAltarStaging(a));
        await enter(a);
    };
        let bankEssence = NaN;
        let bankDuelingRings = NaN;
        const bankDuelingRingCount = () => RING_OF_DUELING_IDS.reduce((n, id) => n + bankCount(id), 0);
        const returnFromAltar = async (a: RuneAltar, justCrafted: boolean) => {
            const delayLeft = justCrafted ? (lastCraftTick >= 0 ? Math.max(0, lastCraftTick + 4 - s.tick()) : 4) : 0;
            let waitedDelay = false;
            if (a.name === 'fire' && fireDuelingEnabled && (forced === undefined || forced === 'fire')) {
                const lastConsumed = justCrafted ? (tripResults[tripResults.length - 1]?.consumed ?? 0) : 0;
                const availBankEssence = Number.isNaN(bankEssence) ? bankCount(ESSENCE) : Math.max(0, bankEssence - lastConsumed);
                // Client drops bankObservation on closeModal; fall back to the last observed bank ring count.
                const hasBackupRingInBank = bankDuelingRingCount() > 0
                    || (!Number.isNaN(bankDuelingRings) && bankDuelingRings > 0);
                const holdingOnlyLastCharge = countAny(RING_OF_DUELING_IDS) === 1 && count(RING_OF_DUELING_1) === 1;
                const moreTripsRemain = essenceTarget !== undefined
                    ? consumed < essenceTarget
                    : level() < target && availBankEssence > 0;
                if (holdingOnlyLastCharge && !hasBackupRingInBank && moreTripsRemain) {
                    fireDueling = false;
                } else {
                    // The craft receipt precedes the RuneScript p_delay(3). A ring rub inside that delay is ignored.
                    if (delayLeft > 0 && countAny(RING_OF_DUELING_IDS) > 0) {
                        await waitTicks(s, delayLeft);
                        waitedDelay = true;
                        check();
                    }
                    fireDueling = await rubDuelingRing(2, CASTLE_WARS_TELE);
                    if (fireDueling) return;
                    if (state()?.dialog?.isOpen) await s.bot.dismissBlockingUI();
                }
            }
            if (hasFastBank && delayLeft > 0 && !waitedDelay) {
                await waitTicks(s, delayLeft);
                check();
            }
            if (a.name === 'law' && holdsTeleport() && count(LAW_RUNE) > 0 && typeof s.direct === 'function' && await teleportFalador()) return;
            await exit(a);
        };
    const xpBalanced = () => {
        let expected = 0;
        for (let i = 0; i < tripResults.length; i++) {
            const t = tripResults[i]!;
            expected += t.consumed * ALL_ALTARS_BY_NAME.get(t.altar)!.xp;
        }
        return runeBankXpBalanced(xp0, xp(), expected);
    };
    const summary = () => ({
        target,
        essenceTarget,
        stage,
        trips,
        consumed,
        crafted,
        ledger,
        tripResults,
        altar: chosen?.name,
        level0,
        level: level(),
        xp: xp() - xp0,
        ...(production ? { xpBalanced: xpBalanced() } : {}),
        held: { essence: count(ESSENCE), air: count(AIR), runes: runeCount() },
        ticks: s.tick() - start,
        position: pos(),
    });
    try {
        if (!await waitUntil(s, () => !!pos() && level() > 0 && Array.isArray(state()?.inventory), { timeoutTicks: 30 })) {
            throw Error('entry position, skills or pack unobserved');
        }
        level0 = level();
        xp0 = xp();
        if (production && !runeBankXpBalanced(xp0, xp0, 0)) throw Error('entry Runecraft XP unobserved or outside pinned cap');
        if (production && (!Number.isSafeInteger(currentLevel()) || currentLevel() < 1)) throw Error('entry current Runecraft level unobserved');
        const held0 = { essence: count(ESSENCE), air: count(AIR) };
        const initialRunes = Object.fromEntries(activeAltars.map(a => [a.rune, count(a.rune)]));
        const resumed = activeAltars.find(a => insideRuneAltar(a, pos()));
        if (resumed) {
            stage = 'altar-resume';
            chosen = resumed;
            const requested = forced === undefined || resumed.name === forced;
            const bounded = !production || count(ESSENCE) <= essenceTarget!;
            const accessible = forced === undefined || (currentLevel() >= resumed.level && count(resumed.talisman) > 0);
            const craftOnResume = count(ESSENCE) > 0 && requested && bounded && accessible;
            if (craftOnResume) await craft(resumed);
            await returnFromAltar(resumed, craftOnResume);
        }
        if (forced === 'cosmic' && !inZanarisCosmic(pos())) {
            stage = 'zanaris-entry';
            const wornStaff = () => (state()?.equipment ?? []).some(e => e.id === DRAMEN_STAFF);
            if (!wornStaff() && count(DRAMEN_STAFF) < 1) {
                await openBankAt(DRAYNOR_BANK);
                await depositIds([...new Set(inv().map(i => i.id))].filter(id => id !== COSMIC_ALTAR.talisman && id !== DRAMEN_STAFF));
                if (bankCount(DRAMEN_STAFF) < 1) throw Error('next acquisition: dramen staff 772 required for cosmic altar');
                const staffRow = state()?.bank?.items.find(i => i.id === DRAMEN_STAFF && i.count > 0);
                let withdrewAndClosed = false;
                if (hasFastBank && staffRow && state()?.bank?.noteMode !== true) {
                    await Promise.all([
                        s.direct({ type: 'bankWithdraw', slot: staffRow.slot, amount: 1, reason: 'SDK' }),
                        s.direct({ type: 'closeModal', reason: 'SDK' }),
                    ]);
                    withdrewAndClosed = await fastBankWait(() => count(DRAMEN_STAFF) >= 1 && !state()?.bank?.isOpen, 10);
                    check();
                }
                if (!withdrewAndClosed) {
                    if (count(DRAMEN_STAFF) < 1) {
                        if (!state()?.bank?.isOpen) await openBankAt(DRAYNOR_BANK);
                        await withdraw(DRAMEN_STAFF, 1);
                    }
                    if (state()?.bank?.isOpen) await close();
                }
            }
            const staff = inv().find(i => i.id === DRAMEN_STAFF);
            if (!wornStaff() && staff) {
                await s.bot.equipItem(staff);
                if (!await waitUntil(s, () => stop() || wornStaff(), { timeoutTicks: 8 })) throw Error('cosmic zanaris entry: dramen staff equip failed');
            }
            if (!wornStaff()) throw Error('next acquisition: dramen staff 772 required for cosmic altar');
            const shedDoorTarget = { x: 3201, z: 3169, level: 0 };
            const visibleShedDoor = () => (state()?.nearbyLocs ?? []).some(
                l => l.id === LUMBRIDGE_SHED_DOOR.id && l.x === LUMBRIDGE_SHED_DOOR.x && l.z === LUMBRIDGE_SHED_DOOR.z && l.reachable !== false && l.distance <= 14,
            );
            if (hasFastBank && typeof s.sdk.sendInteractLoc === 'function') {
                if (!visibleShedDoor()) await walkAbortUntil(shedDoorTarget, visibleShedDoor);
                check();
                for (let i = 0; i < 2 && !inZanarisCosmic(pos()) && !stop() && visibleShedDoor(); i++) {
                    const reply = await s.sdk.sendInteractLoc(LUMBRIDGE_SHED_DOOR.x, LUMBRIDGE_SHED_DOOR.z, LUMBRIDGE_SHED_DOOR.id, 1);
                    if (!reply.success || !directLocRouted(reply)) break;
                    await waitUntil(s, () => stop() || inZanarisCosmic(pos()), { timeoutTicks: 18 });
                }
            }
            if (!inZanarisCosmic(pos()) && !stop()) {
                await travel(shedDoorTarget);
                for (let i = 0; i < 4 && !inZanarisCosmic(pos()) && !stop(); i++) {
                    await s.direct({ type: 'interactLoc', x: LUMBRIDGE_SHED_DOOR.x, z: LUMBRIDGE_SHED_DOOR.z, locId: LUMBRIDGE_SHED_DOOR.id, optionIndex: 1, reason: 'SDK' });
                    await waitUntil(s, () => stop() || inZanarisCosmic(pos()), { timeoutTicks: 10 });
                }
            }
            check();
            if (!inZanarisCosmic(pos())) throw Error('cosmic zanaris entry: shed door 2406 did not enter Zanaris');
        }
        let finalBankSnapshot: { essence: number; air: number; runes: Record<number, number> } | undefined;
        let bankClosedOnFinal = false;
        let finishedAtAltar = false;
        let pausedForRestock = false;
        let pauseForRestockNextBank = false;
        while (true) {
            check();
            stage = 'bank';
            if (forced === 'law') await leaveEntrana();
            let entryBank: Tile | undefined;
            const here = pos();
            const nearBank = !!here && here.level === 0 && Math.max(Math.abs(here.worldX - CASTLE_WARS_BANK.x), Math.abs(here.worldZ - CASTLE_WARS_BANK.z)) <= 25;
            if (!resumed && trips === 0 && forced === 'fire' && fireDuelingEnabled) {
                if (here?.level === 0) {
                    entryBank = knownBanks().find(bank => bank.level === 0
                        && Math.max(Math.abs(here.worldX - bank.x), Math.abs(here.worldZ - bank.z)) <= 2);
                }
                fireDueling = nearBank || (!entryBank && await rubDuelingRing(2, CASTLE_WARS_TELE));
            }
            const routeBank = fireDueling && countAny(RING_OF_DUELING_IDS) === 0 && !nearBank
                ? nearestBankForAltar(forced ?? chosen?.name ?? 'air')
                : bankSpot();
            try {
                await openBankAt(entryBank ?? routeBank);
            } catch (error) {
                if (!entryBank || stop() || (entryBank.x === routeBank.x && entryBank.z === routeBank.z && entryBank.level === routeBank.level)) throw error;
                if (state()?.bank?.isOpen) await close();
                await openBankAt(routeBank);
            }
            ledger ??= {
                essence0: held0.essence + bankCount(ESSENCE),
                essence: 0,
                air0: held0.air + bankCount(AIR),
                air: 0,
                consumed: 0,
                crafted: 0,
                runes: Object.fromEntries(activeAltars.map(a => [a.rune, {
                    before: initialRunes[a.rune]! + bankCount(a.rune),
                    after: 0,
                    crafted: tripResults.filter(t => t.altar === a.name).reduce((n, t) => n + t.crafted, 0),
                    ...(a.rune === LAW_RUNE && lawSpent > 0 ? { spent: lawSpent } : {}),
                }])),
            };
            const owned = new Set([...inv(), ...(s.bankObservation?.()?.items ?? [])].filter(i => i.count > 0).map(i => i.id));
            const selection = chooseRuneAltar(forced === undefined ? level() : currentLevel(), owned, forced);
            // The client drops bank observations on close. Capture stock before
            // the final load and reconcile its pack debit and credit after craft.
            const lastLoad = options.finishAtAltar && !production && forced === 'fire' && target === 99
                && level() < target && bankCount(ESSENCE) + count(ESSENCE) <= 28
                ? {
                    essence: bankCount(ESSENCE) + count(ESSENCE),
                    air: bankCount(AIR) + count(AIR),
                    runes: Object.fromEntries(activeAltars.map(a => [a.rune, bankCount(a.rune) + count(a.rune)])),
                } : undefined;
            chosen = selection.altar;
            bankDuelingRings = bankDuelingRingCount();
            fireDueling = chosen?.name === 'fire' && fireDuelingEnabled && (countAny(RING_OF_DUELING_IDS) > 0 || bankDuelingRings > 0);
            for (const name of selection.wanted) console.log(`TALISMAN_WANTED ${name}`);
            const computeBankLoad = (a: RuneAltar, availEssence: number, freePackSlots: number) => {
                const needTal = count(a.talisman) < 1 ? 1 : 0;
                const remainingTripEssence = Math.min(availEssence, production ? essenceTarget! - consumed : Infinity);
                const ringToWithdraw = selectDuelingRingWithdraw({
                    fireDueling,
                    heldRings: countAny(RING_OF_DUELING_IDS),
                    heldLastCharge: count(RING_OF_DUELING_1),
                    bankCount,
                    freePackSlots,
                    needTalisman: needTal > 0,
                    remainingTripEssence,
                    finishingAtAltar: !!lastLoad && remainingTripEssence <= freePackSlots - needTal,
                });
                const needRing = ringToWithdraw ? 1 : 0;
                const essenceCount = Math.min(
                    availEssence,
                    freePackSlots - needTal - needRing,
                    production ? essenceTarget! - consumed : Infinity,
                );
                return { needTal, ringToWithdraw, needRing, essenceCount };
            };
            const lawTurnaroundReady = () => chosen?.name !== 'law'
                || (entranaContraband(inv(), state()?.equipment ?? []).length === 0
                    && (holdsTeleport() || planLawTeleportRunes({ magic: magicLevel(), essence: bankCount(ESSENCE), held: count, banked: bankCount }) === undefined));
            let burstCompleted = false;
            let preRubbedForTrip = false;
            if (pauseForRestockNextBank) {
                bankEssence = bankCount(ESSENCE);
                const invNow = inv();
                const depositIdsList = [...new Set(invNow.map(i => i.id))];
                const depSlots = depositIdsList.map(id => invNow.find(i => i.id === id)?.slot);
                if (hasFastBank && depositIdsList.length <= BANK_BATCH_MAX - 1 && depSlots.every((slot): slot is number => slot !== undefined)) {
                    const depCountById = new Map(depositIdsList.map(id => [id, count(id)]));
                    const finalRunes: Record<number, number> = {};
                    for (const a of activeAltars) finalRunes[a.rune] = bankCount(a.rune) + (depCountById.get(a.rune) ?? 0);
                    const finalEss = bankEssence + (depCountById.get(ESSENCE) ?? 0);
                    const finalAir = bankCount(AIR) + (depCountById.get(AIR) ?? 0);
                    await action('bank-restock-pause', async () => {
                        const acts: Promise<unknown>[] = depSlots.map(slot => s.direct({ type: 'bankDeposit', slot, amount: -1, reason: 'SDK' }));
                        acts.push(s.direct({ type: 'closeModal', reason: 'SDK' }));
                        await Promise.all(acts);
                        const settled = await fastBankWait(() => depositIdsList.every(id => count(id) === 0) && !state()?.bank?.isOpen, 12);
                        check();
                        if (!settled) throw Error(`restock pause deposit/close unobserved items:${depositIdsList.join(',')}`);
                    });
                    bankEssence = finalEss;
                    finalBankSnapshot = { essence: finalEss, air: finalAir, runes: finalRunes };
                    bankClosedOnFinal = true;
                } else {
                    await secure();
                    bankEssence = bankCount(ESSENCE);
                }
                pausedForRestock = true;
                break;
            }
            if (hasFastBank && count(ESSENCE) === 0) {
                bankEssence = bankCount(ESSENCE);
                const invNow = inv();
                if (runeBankDone(level(), target, bankEssence, essenceTarget, consumed)) {
                    if (level() < target && consumed === 0) {
                        throw Error('next acquisition: rune essence1436 exhausted before any crafting');
                    }
                    const lawClean = chosen?.name !== 'law' || entranaContraband([], state()?.equipment ?? []).length === 0;
                    const depositIdsList = [...new Set(invNow.map(i => i.id))]
                        .filter(id => id !== chosen?.talisman && !(fireDueling && RING_OF_DUELING_IDS.includes(id)));
                    const depSlots = depositIdsList.map(id => invNow.find(i => i.id === id)?.slot);
                    if (
                        lawClean
                        && depositIdsList.length <= BANK_BATCH_MAX - 1
                        && depSlots.every((slot): slot is number => slot !== undefined)
                    ) {
                        // Snapshot bank stock before closeModal drops bank_main transmission; verify pack debit on settle.
                        const depCountById = new Map(depositIdsList.map(id => [id, count(id)]));
                        const finalRunes: Record<number, number> = {};
                        for (const a of activeAltars) {
                            finalRunes[a.rune] = bankCount(a.rune) + (depCountById.get(a.rune) ?? 0);
                        }
                        const finalEss = bankEssence + (depCountById.get(ESSENCE) ?? 0);
                        const finalAir = bankCount(AIR) + (depCountById.get(AIR) ?? 0);
                        await action('bank-final-deposit-close', async () => {
                            const acts: Promise<unknown>[] = depSlots.map(slot =>
                                s.direct({ type: 'bankDeposit', slot, amount: -1, reason: 'SDK' }));
                            acts.push(s.direct({ type: 'closeModal', reason: 'SDK' }));
                            await Promise.all(acts);
                            const settled = await fastBankWait(
                                () => depositIdsList.every(id => count(id) === 0) && !state()?.bank?.isOpen,
                                12,
                            );
                            check();
                            if (!settled) throw Error(`final deposit/close unobserved items:${depositIdsList.join(',')}`);
                        });
                        bankEssence = finalEss;
                        finalBankSnapshot = { essence: finalEss, air: finalAir, runes: finalRunes };
                        bankClosedOnFinal = true;
                        break;
                    }
                } else if (chosen && lawTurnaroundReady() && !(production && bankEssence < essenceTarget! - consumed)) {
                    const chosenAltar = chosen;
                    const depositIdsList = [...new Set(invNow.map(i => i.id))]
                        .filter(id => id !== chosenAltar.talisman && !(holdsTeleport() && keepsForTeleport(id)) && !(fireDueling && RING_OF_DUELING_IDS.includes(id)));
                    const depositSet = new Set(depositIdsList);
                    const keptSlots = invNow.filter(i => !depositSet.has(i.id)).length;
                    const load = computeBankLoad(chosenAltar, bankEssence, 28 - keptSlots);
                    const freeAfterDeposit = 28 - keptSlots - load.needTal - load.needRing;
                    // MoveClickHandler.ts:31 closes bank synchronously on walking departures; Ring of Dueling
                    // teleports require closeModal because OpHeldHandler.ts:25 rejects while bank_side is open.
                    const needsCloseForTeleport = chosenAltar.name === 'fire' && fireDueling;
                    const turnaround = planFastBankTurnaround({
                        depositIds: depositIdsList,
                        needTalisman: load.needTal > 0,
                        needRing: load.needRing > 0,
                        essenceRequested: load.essenceCount,
                        bankEssence,
                        freeSlotsAfterDeposit: freeAfterDeposit,
                        noteMode: state()?.bank?.noteMode,
                        allowClose: needsCloseForTeleport,
                    });
                    const bankItems = state()?.bank?.items ?? [];
                    const depSlots = depositIdsList.map(id => invNow.find(i => i.id === id)?.slot);
                    const talRow = load.needTal ? bankItems.find(i => i.id === chosenAltar.talisman && i.count > 0) : undefined;
                    const ringRow = load.ringToWithdraw ? bankItems.find(i => i.id === load.ringToWithdraw && i.count > 0) : undefined;
                    const essRow = bankItems.find(i => i.id === ESSENCE && i.count > 0);
                    if (
                        load.essenceCount >= 1
                        && turnaround.canBurst
                        && depSlots.every((slot): slot is number => slot !== undefined)
                        && (!load.needTal || talRow !== undefined)
                        && (!load.ringToWithdraw || ringRow !== undefined)
                        && essRow !== undefined
                    ) {
                        console.log('RUNE_BANK_ALTAR ' + JSON.stringify({ trip: trips + 1, altar: chosenAltar.name, level: level(), xpPerEssence: chosenAltar.xp }));
                        const ringHeldBefore = load.ringToWithdraw ? count(load.ringToWithdraw) : 0;
                        const preRubRing = needsCloseForTeleport ? pickLowestChargeDuelingRing(invNow) : undefined;
                        const bankPacketCount = depSlots.length + (talRow ? 1 : 0) + (ringRow ? 1 : 0) + turnaround.essencePackets.length;
                        const burstRub = shouldBurstDuelingRub({
                            needsCloseForTeleport,
                            hasFastBank,
                            hasPreRubRing: !!preRubRing,
                            playerDelayed: !!state()?.player?.delayed,
                            hasPos: !!pos(),
                            bankPacketCount,
                        });
                        await action('bank-turnaround', async () => {
                            const acts: Promise<unknown>[] = [];
                            for (const slot of depSlots) {
                                acts.push(s.direct({ type: 'bankDeposit', slot, amount: -1, reason: 'SDK' }));
                            }
                            if (talRow) acts.push(s.direct({ type: 'bankWithdraw', slot: talRow.slot, amount: 1, reason: 'SDK' }));
                            if (ringRow) acts.push(s.direct({ type: 'bankWithdraw', slot: ringRow.slot, amount: 1, reason: 'SDK' }));
                            for (const amt of turnaround.essencePackets) {
                                acts.push(s.direct({ type: 'bankWithdraw', slot: essRow.slot, amount: amt, reason: 'SDK' }));
                            }
                            if (burstRub && preRubRing) {
                                const rubOp = preRubRing.optionsWithIndex?.find(o => /rub/i.test(o.text))?.opIndex ?? 4;
                                await Promise.all(acts);
                                await ownTileWalk(s);
                                acts.push(s.direct({ type: 'useInventoryItem', slot: preRubRing.slot, optionIndex: rubOp, reason: 'SDK bank-turnaround dueling rub' }));
                                preRubbedForTrip = true;
                            } else if (needsCloseForTeleport) {
                                acts.push(s.direct({ type: 'closeModal', reason: 'SDK' }));
                            }
                            const departure = turnaroundDepartureTile({
                                hasFastBank,
                                closesForTeleport: needsCloseForTeleport,
                                packetCount: acts.length,
                                approach: chosenAltar.name === 'law' ? ENTRANA_BOAT.out.stand : selectRuinApproachTile(chosenAltar, pos()),
                                fromBank: pos(),
                                pathReaches: to => {
                                    if (typeof s.sdk.findPath !== 'function') return false;
                                    const p = s.sdk.findPath(to.x, to.z);
                                    return !!p?.success && p.reachedDestination === true;
                                },
                            });
                            if (departure) acts.push(s.direct({ type: 'walkTo', x: departure.x, z: departure.z, running: true, reason: 'SDK bank-turnaround departure' }));
                            await Promise.all(acts);
                            if (preRubbedForTrip && !await fastBankWait(() => !state()?.bank?.isOpen, 3)) {
                                // The burst did not close the bank, so the server dropped the rub: close it and rub again.
                                console.log('RUNE_BANK_BURST_OPEN ' + JSON.stringify({ tick: s.tick(), trip: trips + 1 }));
                                preRubbedForTrip = false;
                                await s.direct({ type: 'closeModal', reason: 'SDK' });
                            }
                            const settled = await fastBankWait(
                                () => depositIdsList.every(id => count(id) === 0)
                                    && count(chosenAltar.talisman) >= 1
                                    && (!load.ringToWithdraw || count(load.ringToWithdraw) >= ringHeldBefore + 1)
                                    && count(ESSENCE) === load.essenceCount
                                    && (!needsCloseForTeleport || !state()?.bank?.isOpen),
                                12,
                            );
                            check();
                            if (!settled) throw Error(`bank turnaround unobserved for ${chosenAltar.name}`);
                        });
                        if (load.needRing > 0) bankDuelingRings = Math.max(0, bankDuelingRings - load.needRing);
                        burstCompleted = true;
                    }
                }
            }
            if (!burstCompleted) {
                await secure();
                if (chosen?.name === 'law') {
                    await unequipAndDepositEntranaContraband(s, { stop, open, close, secure });
                }
                bankEssence = bankCount(ESSENCE);
                if (runeBankDone(level(), target, bankEssence, essenceTarget, consumed)) {
                    if (level() < target && consumed === 0) throw Error('next acquisition: rune essence1436 exhausted before any crafting');
                    await depositIds([...new Set(inv().map(i => i.id))].filter(keepsForTeleport));
                    break;
                }
                if (production && bankEssence < essenceTarget! - consumed) {
                    throw Error(`next acquisition: rune essence1436 needs${essenceTarget! - consumed}, bank has${bankEssence}; production target${essenceTarget} incomplete`);
                }
                if (!chosen) throw Error('next acquisition: no accessible altar talisman in pack or bank');
                console.log('RUNE_BANK_ALTAR ' + JSON.stringify({ trip: trips + 1, altar: chosen.name, level: level(), xpPerEssence: chosen.xp }));
                const teleportRunes = chosen.name === 'law'
                    ? planLawTeleportRunes({ magic: magicLevel(), essence: production ? essenceTarget! - consumed : bankEssence, held: count, banked: bankCount }) ?? []
                    : [];
                const load = computeBankLoad(chosen, bankEssence, 28 - inv().length - teleportRunes.filter(r => count(r.id) === 0).length);
                if (load.essenceCount < 1) throw Error('next acquisition: free pack slots for rune essence');
                await withdrawBatch([
                    ...(load.needTal ? [{ id: chosen.talisman, amount: 1 }] : []),
                    ...(load.ringToWithdraw ? [{ id: load.ringToWithdraw, amount: 1 }] : []),
                    ...teleportRunes,
                    { id: ESSENCE, amount: load.essenceCount },
                ]);
                if (load.needRing > 0) bankDuelingRings = Math.max(0, bankDuelingRings - load.needRing);
                const needsCloseForTeleport = chosen.name === 'fire' && fireDueling;
                if (!hasFastBank || needsCloseForTeleport) await close();
            }
            const activeAltar = chosen;
            if (!activeAltar) throw Error('next acquisition: no accessible altar talisman in pack or bank');
            if (activeAltar.name === 'law') {
                const banned = entranaContraband(inv(), state()?.equipment ?? []);
                if (banned.length > 0) throw Error(`law altar Entrana contraband held or worn: ${banned.map(i => i.name).join(', ')}`);
            }
            stage = 'altar';
            if (activeAltar.name === 'fire' && fireDueling && countAny(RING_OF_DUELING_IDS) > 0) {
                await rubDuelingRing(1, DUEL_ARENA_TELE, preRubbedForTrip);
            }
            await travelAndEnter(activeAltar);
            check();
            await craft(activeAltar);
            if (lastLoad && activeAltar.name === 'fire' && level() >= target
                && lastLoad.essence === tripResults.at(-1)?.consumed && count(ESSENCE) === 0
                && count(activeAltar.rune) === tripResults.at(-1)?.crafted && runeCount() === count(activeAltar.rune)) {
                check();
                trips++;
                bankEssence = 0;
                finalBankSnapshot = { ...lastLoad, essence: 0 };
                finishedAtAltar = true;
                break;
            }
            await returnFromAltar(activeAltar, true);
            trips++;
            console.log('RUNE_BANK_PROGRESS ' + JSON.stringify({ at: new Date().toISOString(), target, trips, altar: activeAltar.name, level: level(), consumed, crafted }));
            const availBankEssence = Number.isNaN(bankEssence) ? bankCount(ESSENCE) : Math.max(0, bankEssence - (tripResults[tripResults.length - 1]?.consumed ?? 0));
            if (
                activeAltar.name === 'fire'
                && !fireDueling
                && !stop()
                && level() < target
                && availBankEssence >= 400
                && options.onFireWalkReturn
            ) {
                const wantPause = await options.onFireWalkReturn({ bankEssence: availBankEssence, tick: s.tick() });
                check();
                if (wantPause) pauseForRestockNextBank = true;
            }
        }
        stage = 'final';
        const finalEss = finalBankSnapshot ? finalBankSnapshot.essence : bankCount(ESSENCE);
        const finalAir = finalBankSnapshot ? finalBankSnapshot.air : bankCount(AIR);
        Object.assign(ledger!, { essence: finalEss + count(ESSENCE), air: finalAir + count(AIR), consumed, crafted });
        for (const a of activeAltars) {
            if (ledger?.runes) {
                const row = ledger.runes[a.rune]!, spent = (a.rune === LAW_RUNE ? lawSpent : 0) + (walkSpent[a.rune] ?? 0);
                if (spent > 0) row.spent = spent;
                row.after = (finalBankSnapshot ? finalBankSnapshot.runes[a.rune]! : bankCount(a.rune)) + count(a.rune);
            }
        }
        const result = summary();
        if (finishedAtAltar) {
            const ok = !stop() && result.level >= target && !!ledger && runeBankBalanced(ledger);
            return { ok, ...result, bankEssence, finishedAtAltar };
        }
        if (!bankClosedOnFinal) await close();
        if (pausedForRestock) {
            const ok = !stop() && !!ledger && runeBankBalanced(ledger) && result.held.essence === 0 && (result.held.runes ?? 0) === 0;
            return { ok, ...result, bankEssence, pausedForRestock: true };
        }
        if (production && !xpBalanced()) throw Error('rune bank whole-order XP receipt failed');
        const ok = runeBankOk({ ledger, level0, level: result.level, target, bankEssence, held: result.held, stopped: stop(), essenceTarget });
        return { ok, ...result, bankEssence };
    } catch (error) {
        return { ok: false, ...summary(), stopReason: stopReason(), failure: String(error) };
    }
}
