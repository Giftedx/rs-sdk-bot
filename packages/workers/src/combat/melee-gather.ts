import { applyOpenBoardKitStyle, asksForBow, huntAmmoMin, openBoardLoadoutOptions, openBoardLoadoutStyle, openRangedKit, rangedAmmoLeft, stylePolicy } from './open-board-kit';
import { existsSync } from 'node:fs';
import { isStopFilePresent } from '../stop';
import { resolve } from 'node:path';
import { passingAltarPrayOp, PRAYER_ALTARS } from '../../../core/src/altar-catalog';
import { attackMessageCursor, attackRefusalSince, attackRefusalStep, type AttackRefusalStep } from '../../../core/src/attack-refusal';
import { hasFastBankDirect, withdrawBatchFast } from '../../../core/src/bank-trip';
import { BOARD_PLANK_IDS, DISEMBARK_PLANK_IDS, disembark, type BoatSession } from '../../../core/src/boat';
import { accountOf, countItems, finish, getWorld, openBot, sessionDied } from '../../../core/src/bot';
import { finishCombat, RETALIATE_OFF, RETALIATE_ON } from '../../../core/src/combat-end';
import { npcId, objId } from '../../../core/src/content-facts';
import { depositObserved, depositPack } from '../../../core/src/deposit';
import { PLAIN_FOOD } from '../../../core/src/eat-guard';
import { sessionFeeds } from '../../../core/src/hp-floor';
import { canSessionLootGroundItem } from '../../../core/src/loot';
import type { Session } from '../../../core/src/inprocess';
import { componentId } from '../../../core/src/logout';
import { protectSessionPrayer } from '../../../core/src/prayer-guard';
import { questFlags } from '../../../core/src/quest-status';
import { defaultEatAt, startQuestSustain } from '../../../core/src/sustain';
import { locWhenShown, waitTicks, waitUntil } from '../../../core/src/ticks';
import { knownBanks } from '../../../core/src/trip';
import { goTo, sessionWalker, walkPath, type PathDeps, type PathPoint, type PathTile } from '../../../core/src/walk';
import { COW_BEAR_BOXES, guardCowWalker } from '../logistics/walk-helpers';
import {
    COOKED_KARAMBWAN_ID,
    GLOBAL_COMBAT_LOOT_IDS,
    TickInputBudget,
    attackNpcNonBlocking,
    canUseFastBankDirect,
    clearPendingPostDelayAction,
    combatLootPriority,
    createCombatSwingTracker,
    createPvmPrayerFlicker,
    depositFastOrBot,
    equipBatchFastOrBot,
    findAttackOp,
    hasComboKarambwan,
    isInputDelayed,
    isNpcTargetingMe,
    isNpcTargetingOtherPlayer,
    pickupFastOrBot,
    pollPotionsWithinBudget,
    rechargeCombatAltarIfLow,
    resolveSelfSlot,
    safeSharedLootTables,
    sustainCombatTick,
    weaveCooldownTick,
    withdrawFastOrBot,
} from './tick-combat';
import { awaitRespawn, meleeStand, watchNpcRespawns } from './npc-spot';
import { isLevelUpDialog } from '../../../core/src/tick-burst';
import { watchFightTicks } from './swing-gaps';
import {
    ELEMENTAL_STAFF_RUNES,
    gearLevelWatch,
    GIANT_AMMO_RUN,
    GIANT_ARROWS,
    readSkillLevels,
    reconcileCombatLoadout,
    selectedGiantRangedKit,
    type GearSkillLevels,
    type QuestInput,
} from './gear';
import {
    combatApproach,
    combatAlchPolicy,
    combatPotionPolicy,
    combatPotionRecovery,
    combatPotionSession,
    COW_FOOD_BITES,
    COW_FOOD_HP,
    cowFoodBites,
    cowFoodHeal,
    cowFoodPick,
    createCombatLoot,
    createCombatPotions,
    createEdgevilleTravel,
    combatFerryWalk,
    questFoodDefinitions,
    telegrabPolicy,
    combatWalkTargetPersist,
    type CombatPotionPolicy,
} from './survivability';
import { altarTripSkipped, createCombatAdmissionGuard } from './admission';
import type { CombatSession } from './types';
import { countById } from '../../../core/src/inventory-count';

const COW_BITE_HEAL: Readonly<Record<number, number>> = Object.fromEntries(
    Object.keys(COW_FOOD_BITES).map(id => [Number(id), questFoodDefinitions().get(Number(id))!.heal]),
);

export { COW_BEAR_BOXES, guardCowWalker };

const cowBearTile = (p: PathTile) =>
    COW_BEAR_BOXES.some(([x1, z1, x2, z2]) => Math.max(Math.max(x1 - p.x, 0, p.x - x2), Math.max(z1 - p.z, 0, p.z - z2)) <= 7);

/**
 * Whether a fight runs its loadout step (reconcileCombatLoadout): a config or RECONCILE_LOADOUT asks for it, or the account
 * wears no weapon. Live IronKilt (Attack and Strength 99, a mithril scimitar banked) fought the Ardougne guards in a gas
 * mask only: 24 ticks a kill. A cow or a Telegrab run keeps its own kit.
 */
export function combatLoadoutWanted(o: { asked: boolean; target: string; telegrab: boolean; equipment: readonly { slot?: number }[] }): boolean {
    if (o.target === 'cow' || o.telegrab) return false;
    return o.asked || !o.equipment.some(i => i?.slot === 3);
}

/** The worn weapon at a fight's start and after each bank, so a log shows whether the fight is armed. */
export function combatKitLine(at: 'start' | 'bank', equipment: readonly { slot?: number; name?: string }[]): string {
    return `COMBAT_KIT ${JSON.stringify({ at, weapon: equipment.find(i => i?.slot === 3)?.name ?? null })}`;
}

export function cowProfile(bankProfile = 'south', foodMode = 'held', maximum = 5) {
    if (!['south', 'north'].includes(bankProfile) || !['held', 'banked'].includes(foodMode) || (foodMode === 'banked' && bankProfile !== 'north')) {
        throw Error('cow prerequisite: unsupported bank/food profile');
    }
    const limit = bankProfile === 'north' ? (foodMode === 'banked' ? 9 : 8) : 5;
    if (!Number.isSafeInteger(maximum) || maximum < 1 || maximum > limit) {
        throw Error(bankProfile === 'south' ? 'cow needs positive CAP and MAX_KILLS1..5' : `cow prerequisite: north profile MAX_KILLS1..${limit}`);
    }
    return {
        north: bankProfile === 'north',
        foodBanked: foodMode === 'banked',
        limit,
        bank: { x: bankProfile === 'north' ? 2619 : 2654, z: bankProfile === 'north' ? 3332 : 3283 },
    };
}

export function cowRoutePoints(from: PathTile, x: number, z: number, tol: number, north = false): PathPoint[] {
    const final = { x, z, tol };
    if (north) {
        const corridor = [
            { x: 2635, z: 3360, tol: 0 },
            { x: 2647, z: 3391, tol: 0 },
            { x: 2676, z: 3350, tol: 0 },
        ];
        if (x === 2619 && z === 3332) {
            return Math.max(Math.abs(from.x - x), Math.abs(from.z - z)) <= 3 ? [final] : [...corridor].reverse().concat(final);
        }
        if (from.x >= 2654 && from.x <= 2676 && from.z >= 3338 && from.z <= 3357) return [final];
        return [...corridor, final];
    }
    const nw = { x: 2648, z: 3358, tol: 1 };
    const ne = { x: 2677, z: 3358, tol: 1 };
    const bank = z < 3300;
    if (bank) return from.z < 3300 || from.x <= 2653 ? [final] : [ne, nw, final];
    return from.x >= 2654 && from.x <= 2674 && from.z >= 3338 && from.z <= 3357 ? [final] : [nw, ne, final];
}

export function cowStopControl(target: string, stopFile: () => boolean, ownedRecovery = false) {
    let reason: string | undefined;
    const options =
        target === 'cow' || ownedRecovery
            ? {
                  onStop: async (_s: unknown, why: string) => {
                      if (reason === undefined) {
                          reason = why;
                          console.log(`${target === 'cow' ? 'COW' : 'COMBAT'}_STOP_OWNER ${why}`);
                      }
                  },
              }
            : {};
    return { options, stop: () => reason !== undefined || stopFile(), reason: () => reason };
}

// The session stop reasons that end a generic combat run without its owned bank return. After a death the potion
// session refuses every input of the new life. After a flee-guard stop the guard holds every walk ("random event in
// progress"). A bank walk in either case cannot arrive.
export function combatStopEnd(reason: string | undefined): 'died' | 'fled' | undefined {
    if (reason === 'died') return 'died';
    if (reason?.startsWith('fled')) return 'fled';
    return undefined;
}

// True from the first tick of a death of the account in a generic combat run. The loop ends there: the session stop
// for the death comes only after the death recovery, and until then the loop would walk the new life back to the spot.
// The potion session has its own life check (lifeEnded); without it the life fields of the first state are the baseline.
export function combatLifeWatch(s: Pick<CombatSession, 'sdk'>, scope?: { lifeEnded(): boolean }): () => boolean {
    // A copy: the state can keep one player object and change its fields.
    const p = s.sdk.getState()?.player;
    const born = p ? { lifeId: p.lifeId, respawnCount: p.respawnCount } : undefined;
    return () => {
        if (scope?.lifeEnded()) return true;
        const now = s.sdk.getState()?.player;
        return born ? sessionDied(born, now) : now?.isDead === true;
    };
}

// The words that a failed generic combat run adds for the openBot stall stop (`no progress: <n> ticks without ...`).
// The supervisor blocks a RESULT fail line with these words (packages/practice/src/supervise.ts isNoProgressFailure),
// so a stalled job does not log in again to stall the same way.
export function combatStallWords(reason: string | undefined): string {
    return reason?.startsWith('no progress') ? ` stalled=true ${reason}` : '';
}

// The walk to the bank of a generic combat run. When the tick cap stops it (`capped`), the loot stays in the pack and
// the run ends as capped. Any other failed walk is a fault. A travel that throws on its stop (createEdgevilleTravel)
// counts as capped too when the cap is the cause.
export async function combatBankWalk(walk: () => Promise<boolean>, capped: () => boolean): Promise<boolean> {
    const arrived = await walk().catch(error => {
        if (capped()) return false;
        throw error;
    });
    if (arrived) return true;
    if (capped()) return false;
    throw Error('combat bank return unavailable');
}

// The refusal of a generic combat run when a bank trip leaves at most one free slot. The bank trip deposits only the
// target's loot and the run's own outputs (bankCombatLoot). Items from an earlier job (a runecrafter's essence) stay,
// so without this end the run banks again each tick until the stall stop. The run keeps items that it does not own,
// as the prayer and cow jobs keep their kit, and names them for the planner. Undefined when a slot is free.
export function combatPackFull(inventory: readonly { name: string; count: number }[]): string | undefined {
    if (28 - inventory.length > 1) return undefined;
    const counts = new Map<string, number>();
    for (const i of inventory) counts.set(i.name, (counts.get(i.name) ?? 0) + i.count);
    const items = [...counts].sort((a, b) => b[1] - a[1]).map(([name, n]) => `${n} ${name}`);
    return `no combat progress: pack full of non-loot items after a bank trip: ${items.join(', ')}`;
}

// The pack items that a generic combat run keeps on a BANK_PACK=1 bank trip: what the loop, its guards and its
// walker read. Food the loop and the eat guard eat (PLAIN_FOOD), coins for the walker's fares and tolls
// (door-policy.ts accountFromState), the Dusty key of the Taverley gate, the Anti-dragon shield before the loop wears
// it, the lockpick of the Yanille druids' door, the law and air runes of Telekinetic Grab, the nature and fire runes
// of high alchemy, and the air and fire staves that pay those runes (ELEMENTAL_STAFF_RUNES).
const LOCKPICK_ID = 1523;
const COMBAT_KIT_IDS: ReadonlySet<number> = new Set([
    ...PLAIN_FOOD,
    995,
    1590, // TAVERLEY_ROUTE.DUSTY_KEY_ID
    1540, // TAVERLEY_ROUTE.ANTI_DRAGON_SHIELD_ID
    LOCKPICK_ID,
    563,
    556,
    561,
    554,
    ...Object.entries(ELEMENTAL_STAFF_RUNES).filter(([, runes]) => runes.some(r => r === 556 || r === 554)).map(([id]) => Number(id)),
]);

export const combatKit = (item: { id: number }): boolean => COMBAT_KIT_IDS.has(item.id);
const COMBAT_GLOBAL_DEPOSIT_IDS: readonly number[] = [...GLOBAL_COMBAT_LOOT_IDS].filter(id => !COMBAT_KIT_IDS.has(id));

// The food of a generic combat run is PLAIN_FOOD, because the eat guard (eat-guard.ts) eats only those items. The guard
// eats in the fight at its eat level (sustain.ts defaultEatAt) and sends the attack again. The run sends no eat of its
// own: after one script eat the guard sends nothing more in that session. The run carries `food` pieces (default
// COMBAT_FOOD) from the bank. A Telekinetic Grab run stays out of melee range and carries no food.
export const COMBAT_FOOD = 5;

export function combatFoodWanted(conf: { requireTelegrab?: boolean; food?: number }): number {
    return conf.requireTelegrab ? 0 : (conf.food ?? COMBAT_FOOD);
}

export const combatFoodHeld = (inventory: readonly { id: number; count: number }[]): number =>
    inventory.reduce((n, i) => n + (PLAIN_FOOD.includes(i.id) ? i.count : 0), 0);

// The food that keeps the run in the fight. With none of PLAIN_FOOD it is 1 while a guard of the session eats from the pack
// (hp-floor.ts sessionFeeds): the Hitpoints floor eats bread and cakes too. A bank trip counts PLAIN_FOOD alone.
export const combatFoodFor = (s: { sdk: { getInventory(): readonly { id: number; count: number }[] } }): number => {
    const pack = s.sdk.getInventory();
    return combatFoodHeld(pack) || Number(sessionFeeds(s, pack));
};

// PLAIN_FOOD ids, the highest heal first: the order in which a bank trip withdraws them.
let combatFoodOrder: number[] | undefined;
export function combatFoodByHeal(): readonly number[] {
    const defs = questFoodDefinitions();
    return (combatFoodOrder ??= [...PLAIN_FOOD].sort((a, b) => (defs.get(b)?.heal ?? 0) - (defs.get(a)?.heal ?? 0)));
}

// True when the account holds no food and its Hitpoints are at the eat level or below. The run then leaves the fight
// for the bank: one more fight can kill it.
export function combatOutOfFood(hp: number, maxHp: number, held: number): boolean {
    return held === 0 && hp > 0 && hp <= defaultEatAt(maxHp);
}

// The refusal when a bank trip leaves the pack with no food. The supervisor ends the job on `RESULT fail no food`
// (packages/practice/src/supervise.ts), so a restart does not walk the account back into the fight with no food.
export const combatNoFood = (target: string, want: number): string => `no food: ${target} needs ${want} pieces of PLAIN_FOOD and the bank and pack hold none`;

// The refusal at the start of a fight run, before any walk, bank trip or attack, when the account is at its eat level
// or below and holds no food. The `no food` words make the supervisor end the job, so a later planner pass does not
// send a low-Hitpoints account with no food back to the same fight. A run that carries no food (Telekinetic Grab) has
// no such refusal. An account at full Hitpoints (a 10-Hitpoints account, whose eat level is its maximum) goes on to the
// bank for food: waiting does not raise its Hitpoints.
export function combatEntryNoFood(target: string, hp: number, maxHp: number, held: number, want: number): string | undefined {
    if (want === 0 || hp >= maxHp || !combatOutOfFood(hp, maxHp, held)) return undefined;
    return `no food: ${target} start at ${hp}/${maxHp} Hitpoints (eat level ${defaultEatAt(maxHp)}) with no PLAIN_FOOD in the pack ticks=0`;
}

// The RESULT detail of a thrown error. A `no food` refusal keeps its words at the start of the detail.
export const combatFailDetail = (e: unknown): string => (e instanceof Error && e.message.startsWith('no food:') ? e.message : String(e));

// A run whose survival depends on Protect from Melee (prayer-guard.ts) enters the fight only with `enter` Prayer
// points, and leaves the fight for the bank below `leave` points. The worker cannot restore Prayer points, so the next
// walk to the spot refuses with a named no-progress failure: the supervisor blocks the job.
export type CombatPrayerFloor = { enter: number; leave: number };

export function combatPrayerShort(target: string, points: number, floor: CombatPrayerFloor | undefined, at: 'enter' | 'leave'): string | undefined {
    if (!floor) return undefined;
    const need = at === 'enter' ? floor.enter : floor.leave;
    return points < need ? `no combat progress: ${target} Prayer points ${points} below ${need} for Protect from Melee` : undefined;
}

// A bank trip withdraws PLAIN_FOOD, the highest heal first, until the pack holds `want` pieces. It keeps two slots free
// for loot. It returns the food that the pack then holds.
export async function withdrawCombatFood(s: CombatSession, want: number): Promise<number> {
    const held = () => combatFoodHeld(s.sdk.getInventory());
    // The SDK bank rows carry the slot. An observation row has no slot: the SDK then finds the row by its id.
    const rows = (): readonly { id: number; name: string; count: number; slot: number }[] => {
        const state: { id: number; name: string; count: number; slot: number }[] = s.sdk.getState()?.bank?.items ?? [];
        return state.length ? state : (s.bankObservation?.()?.items ?? []).map(i => ({ ...i, slot: -1 }));
    };
    if (canUseFastBankDirect(s) && s.sdk.getState()?.bank?.isOpen) {
        const requests: { id: number; amount: number }[] = [];
        let planned = held();
        let freeSlots = Math.max(0, 28 - s.sdk.getInventory().length - 2);
        for (const id of combatFoodByHeal()) {
            const need = Math.min(want - planned, freeSlots);
            if (need <= 0) break;
            const row = rows().find(i => i.id === id && i.count > 0);
            if (!row) continue;
            const take = Math.min(need, row.count);
            requests.push({ id, amount: take >= row.count ? -1 : take });
            planned += take;
            freeSlots -= take;
        }
        if (requests.length) {
            await withdrawFastOrBot(s, requests, { timeoutTicks: 6 });
        }
        return combatFoodFor(s);
    }
    for (const id of combatFoodByHeal()) {
        const before = held();
        const need = Math.min(want - before, 28 - s.sdk.getInventory().length - 2);
        if (need <= 0) break;
        const row = rows().find(i => i.id === id && i.count > 0);
        if (!row) continue;
        if (!(await s.bot.withdrawItem(row, Math.min(need, row.count), { asNote: false })).success) continue;
        await waitUntil(s, () => held() > before, { timeoutTicks: 6 });
    }
    return combatFoodFor(s);
}

export async function bankCombatLoot(s: CombatSession, drops: RegExp, extraIds: readonly number[] = []) {
    // openBank on an open interface answers "Bank already open" with no new observation
    // (vendor/rs-sdk/sdk/actions.ts _openBankOnce), so the generation never advances. Close a bank that an earlier
    // step left open, then open it again (the same step as trip-kit.ts open()).
    const open = () => !!s.sdk.getState()?.bank.isOpen || !!s.sdk.getState()?.interface?.isOpen;
    if (open()) {
        console.log('COMBAT_BANK stale-close');
        await s.sdk.sendCloseModal();
        if (!(await waitUntil(s, () => !open(), { timeoutTicks: 8 }))) throw Error('combat stale bank close unobserved');
    }
    const generation = s.bankObservation?.()?.generation ?? -1;
    if (
        !(await s.bot.openBank()).success
        || !(await waitUntil(s, () => !!s.sdk.getState()?.bank.isOpen && (s.bankObservation?.()?.generation ?? -1) > generation, {
            timeoutTicks: 12,
        }))
    ) {
        throw Error('combat fresh bank unavailable');
    }
    const matches = new RegExp(drops.source, drops.flags.replace(/[gy]/g, ''));
    const ids = new Set([...s.sdk.getInventory().filter(i => matches.test(i.name)).map(i => i.id), ...extraIds]);
    if (canUseFastBankDirect(s)) {
        const reqs = [...ids]
            .filter(id => s.sdk.getInventory().some(i => i.id === id))
            .map(id => ({ id, amount: -1 }));
        if (reqs.length) await depositFastOrBot(s, reqs, { timeoutTicks: 8 });
    } else {
        for (const id of ids) {
            const row = s.sdk.getInventory().find(i => i.id === id);
            if (row) await depositObserved(s as Session, row);
        }
    }
    if (s.sdk.getInventory().some(i => matches.test(i.name) || extraIds.includes(i.id))) throw Error('combat outputs not banked');
}

export function untilItemNames(raw: string): string[] {
    return raw.split(',').map(s => s.trim()).filter(Boolean);
}

export function untilItemPattern(name: string): RegExp {
    const names = untilItemNames(name);
    const alts = names.map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    return new RegExp(`^(?:${alts.join('|')})$`, 'i');
}

function validateUntilDrops(raw: string | undefined, targetKey: string, drops: RegExp): void {
    if (!raw) return;
    for (const n of untilItemNames(raw)) {
        if (!drops.test(n)) {
            throw Error(`no combat progress: UNTIL_ITEM ${n} is no drop that target ${targetKey} picks up`);
        }
    }
}

function parseUntilTargets(raw: string | undefined): { names: string[]; ids: number[]; pattern: RegExp } | undefined {
    if (!raw) return undefined;
    const names = untilItemNames(raw);
    if (!names.length) return undefined;
    return {
        names,
        ids: names.map(n => objId(n.toLowerCase())),
        pattern: untilItemPattern(raw),
    };
}

function createUntilTracker(s: CombatSession, targets: { ids: number[] } | undefined) {
    const depositedIds = new Set<number>();
    const observedBankIds = new Set<number>();
    const inPack = (id: number) => s.sdk.getInventory().some(i => i.id === id);
    const syncBank = () => {
        const items = s.bankObservation?.()?.items;
        if (!items) return;
        observedBankIds.clear();
        for (const item of items) {
            if (item.count > 0) observedBankIds.add(item.id);
        }
    };
    const inBank = (id: number) => {
        syncBank();
        return observedBankIds.has(id);
    };
    return {
        anyInPack: () => !!targets?.ids.some(inPack),
        allSatisfied: () => !!targets?.ids.every(id => depositedIds.has(id) || inPack(id) || inBank(id)),
        allHeldInBank: () => !!targets?.ids.every(id => depositedIds.has(id) || inBank(id)),
        packIds: () => (targets ? targets.ids.filter(inPack) : []),
        syncBank,
        markDeposited: (ids: readonly number[]) => {
            for (const id of ids) depositedIds.add(id);
        },
        markDepositedIfMissingFromPack: (ids: readonly number[]) => {
            for (const id of ids) if (!inPack(id)) depositedIds.add(id);
        },
    };
}

function nearestUntilBankSpot(pos: { worldX: number; worldZ: number } | null | undefined, fallback: { x: number; z: number }): { x: number; z: number } {
    if (!pos) return fallback;
    let best = fallback;
    let bestDist = Math.max(Math.abs(pos.worldX - fallback.x), Math.abs(pos.worldZ - fallback.z));
    for (const b of knownBanks()) {
        if (b.level !== 0) continue;
        const d = Math.max(Math.abs(pos.worldX - b.x), Math.abs(pos.worldZ - b.z));
        if (d < bestDist) {
            bestDist = d;
            best = { x: b.x, z: b.z };
        }
    }
    return best;
}

const COMBAT_BANK_TELEPORTS = [
    { spell: 'magic:falador_teleport', minMagic: 37, land: { x: 2965, z: 3379 }, runes: [{ id: 563, amount: 1 }, { id: 555, amount: 1 }, { id: 556, amount: 3 }] },
    { spell: 'magic:camelot_teleport', minMagic: 45, land: { x: 2757, z: 3478 }, runes: [{ id: 563, amount: 1 }, { id: 556, amount: 5 }] },
    { spell: 'magic:lumbridge_teleport', minMagic: 31, land: { x: 3222, z: 3218 }, runes: [{ id: 563, amount: 1 }, { id: 557, amount: 1 }, { id: 556, amount: 3 }] },
    { spell: 'magic:varrock_teleport', minMagic: 25, land: { x: 3213, z: 3424 }, runes: [{ id: 563, amount: 1 }, { id: 554, amount: 1 }, { id: 556, amount: 3 }] },
] as const;

// Observe banked stock before walking to a fight spot so UNTIL_ITEM finishes in 0 kills when already banked.
export async function checkUntilBankedBeforeFight(
    s: CombatSession,
    bankSpot: { x: number; z: number },
    walk: (x: number, z: number, tol: number) => Promise<boolean>,
    until: ReturnType<typeof createUntilTracker>,
    onCapped: () => void,
    teleportToBank?: { bankSpot: { x: number; z: number }; stop: () => boolean },
): Promise<boolean> {
    if (!(await walk(bankSpot.x, bankSpot.z, 4))) {
        onCapped();
        return false;
    }
    const isOpen = () => !!s.sdk.getState()?.bank?.isOpen || !!s.sdk.getState()?.interface?.isOpen;
    if (isOpen()) {
        await s.sdk.sendCloseModal();
        if (!(await waitUntil(s, () => !isOpen(), { timeoutTicks: 8 }))) return false;
    }
    const gen = s.bankObservation?.()?.generation ?? -1;
    if (
        !(await s.bot.openBank()).success
        || !(await waitUntil(s, () => !!s.sdk.getState()?.bank?.isOpen && (s.bankObservation?.()?.generation ?? -1) > gen, { timeoutTicks: 12 }))
    ) {
        return false;
    }
    until.syncBank();
    if (!until.allHeldInBank() && teleportToBank) {
        const cheb = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
        const curDist = cheb(bankSpot, teleportToBank.bankSpot);
        const directFn = (s as { direct?: (cmd: unknown) => Promise<{ success?: boolean } | undefined> }).direct;
        const clickSpellFn = (s.sdk as { sendClickComponent?: (comp: number) => Promise<{ success?: boolean }> }).sendClickComponent;
        const withdrawFn = (s.bot as { withdrawItem?: (row: { id: number; name: string; count: number; slot?: number }, n: number) => Promise<{ success?: boolean }> }).withdrawItem;
        if (curDist > 80 && (typeof directFn === 'function' || typeof clickSpellFn === 'function')) {
            const magicLvl = s.sdk.getSkill('Magic')?.baseLevel ?? 1;
            const invItems = s.sdk.getInventory();
            const bankItems = s.sdk.getState()?.bank?.items ?? s.bankObservation?.()?.items ?? [];
            const bankAmt = (id: number) => countById(bankItems, id);
            const invAmt = (id: number) => countById(invItems, id);
            const chosenTele = [...COMBAT_BANK_TELEPORTS]
                .filter(t => magicLvl >= t.minMagic && cheb(t.land, teleportToBank.bankSpot) + 60 < curDist)
                .filter(t => {
                    const needed = t.runes.map(r => ({ id: r.id, amount: Math.max(0, r.amount - invAmt(r.id)) })).filter(r => r.amount > 0);
                    return 28 - invItems.length >= needed.length && needed.every(r => bankAmt(r.id) >= r.amount);
                })
                .sort((a, b) => cheb(a.land, teleportToBank.bankSpot) - cheb(b.land, teleportToBank.bankSpot))[0];
            if (chosenTele) {
                const needed = chosenTele.runes
                    .map(r => ({ id: r.id, amount: Math.max(0, r.amount - invAmt(r.id)) }))
                    .filter(r => r.amount > 0);
                let withdrew = needed.length === 0;
                if (!withdrew && hasFastBankDirect(s as Session)) {
                    const res = await withdrawBatchFast(
                        s as Session,
                        needed,
                        (pred, timeout) => waitUntil(s, () => teleportToBank.stop() || pred(), { timeoutTicks: timeout }),
                        { timeoutTicks: 12 },
                    );
                    withdrew = res.ok;
                } else if (!withdrew && typeof withdrawFn === 'function') {
                    withdrew = true;
                    for (const r of needed) {
                        const row = bankItems.find((i: { id: number; count: number }) => i.id === r.id && i.count >= r.amount);
                        const before = invAmt(r.id);
                        if (!row || !(await withdrawFn(row, r.amount))?.success
                            || !(await waitUntil(s, () => teleportToBank.stop() || invAmt(r.id) >= before + r.amount, { timeoutTicks: 8 }))) {
                            withdrew = false;
                            break;
                        }
                    }
                }
                await s.bot.closeInterface();
                await waitUntil(s, () => teleportToBank.stop() || !isOpen(), { timeoutTicks: 6 });
                if (withdrew && !teleportToBank.stop()) {
                    const comp = componentId(chosenTele.spell);
                    const cast = typeof directFn === 'function'
                        ? (await directFn({ type: 'clickComponent', componentId: comp, reason: 'SDK' }))?.success !== false
                        : (await clickSpellFn!(comp))?.success !== false;
                    if (cast) {
                        await waitUntil(
                            s,
                            () => {
                                if (teleportToBank.stop()) return true;
                                const p = s.sdk.getState()?.player;
                                return !!p && p.level === 0 && Math.max(Math.abs(p.worldX - chosenTele.land.x), Math.abs(p.worldZ - chosenTele.land.z)) <= 12;
                            },
                            { timeoutTicks: 10 },
                        );
                    }
                }
                return until.allHeldInBank();
            }
        }
    }
    await s.bot.closeInterface();
    if (s.sdk.getState()?.bank?.isOpen) await waitTicks(s, 1);
    return until.allHeldInBank();
}

// The Edgeville dungeon giants of a finite giant job. giant.rs2's body talisman is no rare-table drop, so it drops here too.
export const DUNGEON_GIANT_DROPS = /(big bones|limpwurt root|iron arrow|nature rune|body talisman)/i;

export function conf0Drops(target: string): RegExp {
    return CONFIGS[target]?.drops ?? /$^/;
}

// The NPC ids of a generic combat target.
export function genericCombatNpcIds(target: string): ReadonlySet<number> {
    const baseId=target==='giant'?GIANT.npc:(target==='druid'||target==='edgeville_druid'||target==='yanille_druid')?npcId('chaos druid'):target==='unicorn'?npcId('unicorn'):target==='wizard'?npcId('wizard'):target==='ardougne_guard'?32:target==='falador_guard'?9:undefined;
    return target === 'taverley_black_knight'
        ? new Set([178, 179])
        : target === 'dark_wizard'
          ? new Set([172, 174])
          : new Set(
              [
                  baseId
                      ?? (target === 'taverley_druid'
                          ? npcId('chaos druid')
                          : target === 'taverley_giant'
                              ? GIANT.npc
                              : target === 'taverley_black_dragon'
                                  ? npcId('black dragon')
                                  : target === 'taverley_blue_dragon'
                                      ? npcId('blue dragon')
                                      : undefined),
              ].filter((id): id is number => id !== undefined),
          );
}

export function genericCombatNpc<T extends { id: number; distance: number; reachable?: boolean; inCombat?: boolean; targetIndex?: number; hp?: number | null; maxHp?: number | null }>(
    target: string,
    npcs: readonly T[],
    selfSlot?: number,
    st?: unknown,
): T | undefined {
    const ids = genericCombatNpcIds(target);
    const owned = (n: T) => isNpcTargetingMe(st, n, selfSlot);
    const woundedUnclaimed = (n: T) =>
        typeof n.hp === 'number' && typeof n.maxHp === 'number' && n.hp > 0 && n.hp < n.maxHp && n.targetIndex === -1;
    return npcs
        .filter(
            n =>
                ids.has(n.id)
                && n.reachable === true
                // A dead NPC stays in the list at hp 0 until it despawns; combatTargetFinished counts it dead at once.
                && n.hp !== 0
                && !isNpcTargetingOtherPlayer(st, n, selfSlot)
                && (owned(n) || woundedUnclaimed(n) || (n.inCombat === false && n.targetIndex === -1))
                && Number.isFinite(n.distance)
                && n.distance >= 0
                && n.distance <= 15,
        )
        .sort(
            (a, b) =>
                Number(owned(b)) - Number(owned(a))
                || Number(woundedUnclaimed(b)) - Number(woundedUnclaimed(a))
                || (target === 'dark_wizard' ? Number(b.id === 172) - Number(a.id === 172) : 0)
                || a.distance - b.distance,
        )[0];
}

// The reachability flag can outlive the route to a moving NPC. Do not keep clicking it while other
// targets are free. Both the regular loop and its tick callback must respect the same retry window.
export function combatTargetPicker(s: CombatSession, target: string) {
    const retry = new Map<number, number>();
    return {
        /** The step after the game refused the attack on `index` since `cursor`, or null. A refused target rests here. */
        refused(index: number, cursor: number): AttackRefusalStep | { kind: 'recover' } | null {
            const st = s.sdk.getState();
            if (!st) return null;
            const refusal = attackRefusalSince(st.gameMessages ?? [], cursor);
            if (!refusal) return null;
            if (refusal === 'unreachable') return { kind: 'recover' };
            const self = resolveSelfSlot(st, s.client);
            const attacker = refusal === 'under-attack'
                ? genericCombatNpc(target, st.nearbyNpcs.filter(n => n.index !== index && isNpcTargetingMe(st, n, self)), self, st) : undefined;
            const step = attackRefusalStep(refusal, {
                attackerIndex: attacker?.index,
                stateTick: st.tick,
                lastDamageTick: st.player?.combat?.lastDamageTick ?? -1,
            });
            if (step?.kind === 'block') retry.set(index, s.tick() + step.ticks);
            return step;
        },
        async recover(index: number, site: { x: number; z: number }, failed: Set<string>,
            walk: (x: number, z: number, tol: number) => Promise<boolean>) {
            retry.set(index, s.tick() + 12);
            const st = s.sdk.getState(), p = st?.player;
            const npc = st?.nearbyNpcs.find(n => n.index === index);
            if (!p || p.combat?.inCombat || !npc || npc.hp === 0 || npc.inCombat !== false || npc.targetIndex !== -1
                || !genericCombatNpcIds(target).has(npc.id) || isNpcTargetingOtherPlayer(st, npc, resolveSelfSlot(st, s.client))) return;
            // A second click from the same side cannot cross a wall or table. Try a different side once.
            const spawn = { x: npc.tileX ?? npc.x, z: npc.tileZ ?? npc.z };
            const skip = new Set(failed).add(`${p.worldX},${p.worldZ}`);
            const stand = meleeStand(s, { index, spawn, size: npc.size ?? 1, dueTicks: 0 }, skip);
            if (!stand || Math.max(Math.abs(site.x - stand.x), Math.abs(site.z - stand.z)) > 14) return;
            const arrived = await walk(stand.x, stand.z, 0);
            const after = s.sdk.getState()?.player;
            if (arrived && after?.worldX === stand.x && after.worldZ === stand.z) retry.delete(index);
            else failed.add(`${stand.x},${stand.z}`);
        },
        pick(st: ReturnType<CombatSession['sdk']['getState']>) {
            const self = resolveSelfSlot(st, s.client);
            const npcs = st?.nearbyNpcs ?? [];
            const now = s.tick();
            for (const [index, until] of retry) if (until <= now) retry.delete(index);
            const ready = retry.size ? npcs.filter(n => !retry.has(n.index) || isNpcTargetingMe(st, n, self)) : npcs;
            return genericCombatNpc(target, ready, self, st);
        },
    };
}

// A free target behind a closed door. The client routefinder marks it `reachable: false`, so genericCombatNpc skips it
// and the loop waits out a respawn in its own room (the Wizards' Tower wizards: 72 ticks a kill outside, 37 inside).
// The walker opens the door on its way to the target's tile. Only targets within 15 tiles of the site spot count.
export function doorBlockedCombatNpc<
    T extends { id: number; index: number; x: number; z: number; tileX?: number; tileZ?: number; distance: number; reachable?: boolean; inCombat?: boolean; targetIndex?: number; hp?: number | null },
>(
    target: string,
    npcs: readonly T[],
    spot: { x: number; z: number },
    retryUntil: ReadonlyMap<number, number>,
    tick: number,
    selfSlot?: number,
    st?: unknown,
): T | undefined {
    const ids = genericCombatNpcIds(target);
    return npcs
        .filter(
            n =>
                ids.has(n.id)
                && n.reachable === false
                && n.hp !== 0
                && n.inCombat === false
                && n.targetIndex === -1
                && !isNpcTargetingOtherPlayer(st, n, selfSlot)
                && Number.isFinite(n.distance)
                && n.distance >= 0
                && n.distance <= 15
                && Math.max(Math.abs((n.tileX ?? n.x) - spot.x), Math.abs((n.tileZ ?? n.z) - spot.z)) <= 15
                && (retryUntil.get(n.index) ?? 0) <= tick,
        )
        .sort((a, b) => a.distance - b.distance)[0];
}

export const cowCredit =(gone: boolean, selectedXp: number, newDrops: readonly number[]) =>
    gone && selectedXp > 0 && newDrops.length === 3 && newDrops.every(n => n >= 1);

export function cowGroundCounts(items: readonly { id: number; x: number; z: number; count: number }[]) {
    const counts = new Map<string, number>();
    for (const i of items) {
        const key = `${i.id}:${i.x}:${i.z}`;
        counts.set(key, (counts.get(key) ?? 0) + i.count);
    }
    return counts;
}

// PRAYER_TARGET ends a kill-and-bury run (BURY_BONES=1) at a Prayer level, before MAX_KILLS: the Ironman row pray-finish
// buries big bones from Edgeville dungeon giants to Prayer 99 and stops there.
export function prayerGoalFromEnv(env: Record<string, string | undefined>): number | undefined {
    if (env.PRAYER_TARGET === undefined) return undefined;
    const goal = Number(env.PRAYER_TARGET);
    if (!Number.isSafeInteger(goal) || goal < 2 || goal > 99) throw Error('PRAYER_TARGET must be 2..99');
    return goal;
}

export function prayerGoalMet(s: { sdk: { getSkill(name: string): { baseLevel?: number } | null | undefined } }, goal: number | undefined): boolean {
    return goal !== undefined && (s.sdk.getSkill('Prayer')?.baseLevel ?? 0) >= goal;
}

// A single giant is safe at full HP, but the Prayer finish can take over a hundred kills.
// Restore on departure from the bone bank only. Edgeville bank returns keep the normal food and gear policy.
export async function rechargeGiantDeparture(
    s: CombatSession,
    stop: () => boolean,
    approach = async (to: PathPoint): Promise<{ ok: boolean; detail?: string }> => walkPath(await localSurfaceWalker(s), [to],
        { stop, noPassingAltar: true, maxTicks: 32 }),
): Promise<number> {
    const player = () => s.sdk.getState()?.player;
    const p = player();
    const base = s.sdk.getSkill('Prayer')?.baseLevel ?? 0;
    const points = () => s.sdk.getState()?.prayers?.prayerPoints ?? -1;
    const before = points();
    if (!p || p.level !== 0 || p.isDead || p.combat?.inCombat || stop() || base < 43 || base >= 99 ||
        before < 0 || before >= Math.floor(base * 0.7) || Math.max(Math.abs(p.worldX - 2615), Math.abs(p.worldZ - 3332)) > 6) return 0;
    const altar = PRAYER_ALTARS.find(a => a.name === 'East Ardougne Church Altar')!;
    const start = s.tick();
    // The entrance is south of the altar. Hand the last steps inside the aisle to Pray-at.
    const arrived = await approach({ x: altar.stand.x, z: altar.stand.z, tol: 3 });
    const here = player();
    if (stop() || !here || here.isDead) return s.tick() - start;
    const loc = s.sdk.getState()?.nearbyLocs?.find(l => l.id === altar.id && l.level === altar.level && l.x === altar.x && l.z === altar.z);
    const op = loc && passingAltarPrayOp(loc, here.level);
    if (!arrived.ok) throw Error(`giant departure: altar walk ${arrived.detail} at ${here.worldX},${here.worldZ}`);
    if (here.level !== altar.level || here.combat?.inCombat || !op) {
        throw Error(`giant departure: no safe Ardougne altar at ${here.worldX},${here.worldZ} combat=${here.combat?.inCombat} loc=${loc?.id} op=${op}`);
    }
    if (points() < base) {
        await s.direct({ type: 'interactLoc', x: altar.x, z: altar.z, locId: altar.id, optionIndex: op, reason: 'giant departure' });
        await waitUntil(s, () => stop() || points() >= base, { timeoutTicks: 6 });
    }
    const ticks = s.tick() - start;
    if (!stop() && points() < base) throw Error(`giant departure: unconfirmed altar recharge ${points()}/${base}`);
    console.log(`GIANT_PRAYER_DEPARTURE ${JSON.stringify({ before, after: points(), base, ticks })}`);
    return ticks;
}

export function cowTraining(skill = 'Attack', targetLevel?: number) {
    const styles: Record<string, number> = { Attack: 0, Strength: 1, Defence: 3 };
    if (!Object.hasOwn(styles, skill)) throw Error('TRAIN_SKILL must be Attack, Strength or Defence');
    if (targetLevel !== undefined && (!Number.isSafeInteger(targetLevel) || targetLevel < 1 || targetLevel > 99)) {
        throw Error('TARGET_LEVEL must be1..99');
    }
    return { skill, style: styles[skill]!, targetLevel };
}

type StyleTab = { known: boolean; weaponName: string; currentStyle: number; styles: readonly { index: number; name?: string; trainsSkills: readonly string[] }[] };
function matchCombatStyle(tab: StyleTab | undefined, skill: string) {
    if (!tab?.known) return undefined;
    const only = tab.styles.filter(s => s.trainsSkills.length === 1 && s.trainsSkills[0] === skill);
    const style = skill === 'Hitpoints' ? (tab.styles.find(s => s.index === tab.currentStyle) ?? tab.styles[0]) : only.find(s => s.name && /rapid/i.test(s.name)) ?? only[0];
    if (!style) return undefined;
    return { index: style.index, name: style.name ?? skill, weapon: tab.weaponName };
}

export async function equipCowKit(
    s: CombatSession,
    stop: () => boolean = () => false,
    options: { kit?: readonly number[]; trainSkill?: string; levels?: GearSkillLevels; quests?: QuestInput } = {},
) {
    if (options.kit) {
        for (const id of options.kit) {
            const equipped = () => s.sdk.getEquipment().some(item => item.id === id);
            if (equipped()) continue;
            const item = s.sdk.getInventory().find(i => i.id === id);
            if (!item) throw Error(`cow kit equip failed ${id}: no held item and not equipped`);
            const result = await s.bot.equipItem(item);
            if (!(await waitUntil(s, () => equipped() || stop(), { timeoutTicks: 10 })) || !equipped()) {
                throw Error(`cow kit equip failed ${id}: ${result.message ?? 'no SDK message'}; equipped item not observed`);
            }
        }
        return [...options.kit];
    }
    const r = await reconcileCombatLoadout(s, {
        style: 'melee',
        trainSkill: options.trainSkill ?? 'all-melee',
        levels: options.levels,
        quests: options.quests,
        stop,
        strict: true,
        label: 'cow kit',
    });
    if (!r.loadout.worn.weapon) throw Error('cow prerequisite: missing owned wearable melee weapon');
    return r.targets.map(t => t.id);
}

export const COW_RELEASE = 12;
export const COW_IDLE_RELEASE = 40;
export const cowReleased = (ticksTakenOver: number, ticksIdle = 0) => ticksTakenOver >= COW_RELEASE || ticksIdle >= COW_IDLE_RELEASE;

export async function runCows(
    s: CombatSession,
    o: {
        cap: number;
        maximum: number;
        trainSkill?: string;
        targetLevel?: number;
        bankProfile?: string;
        foodMode?: string;
        diagnostics?: boolean;
        noProgress?: number;
        potions?: CombatPotionPolicy;
        stop?: () => boolean;
        walk?: (x: number, z: number, tol: number) => Promise<boolean>;
    },
) {
    const potionScope = o.potions ? combatPotionSession(s, () => !!o.stop?.(), o.cap) : undefined;
    if (potionScope) s = potionScope;
    const profile = cowProfile(o.bankProfile, o.foodMode, o.maximum);
    if (!Number.isSafeInteger(o.cap) || o.cap < 1) throw Error('cow needs positive CAP and MAX_KILLS1..5');
    const training = cowTraining(o.trainSkill, o.targetLevel);
    const ids = [1739, 526, 2132];
    const inv = () => s.sdk.getInventory();
    const state = () => s.sdk.getState();
    const count = (items: readonly { id: number; count: number }[], id: number) => countById(items, id);
    const held = (id: number) => count(inv(), id);
    const bites = () => cowFoodBites(inv());
    const heal = () => cowFoodHeal(inv());
    const xp = () => s.sdk.getSkillXp('Attack') ?? 0;
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const selectedXp = () => s.sdk.getSkillXp(training.skill) ?? 0;
    const level = () => s.sdk.getSkill(training.skill)?.baseLevel ?? 0;
    // The food may wait in the bank: the start at the bank withdraws it (restockFood) before the fight.
    if (!(await waitUntil(s, () => hp() > 0 && level() > 0, { timeoutTicks: 15 }))) {
        throw Error('cow prerequisite: stage2unnoted Trout (or 14HP of cake) and syncedHP/skill');
    }
    const start = s.tick();
    const initialXp = xp();
    const initialSelectedXp = selectedXp();
    const startLevel = level();
    const p0 = state()?.player;
    const goalReached = () => training.targetLevel !== undefined && level() >= training.targetLevel;
    if (!p0 || p0.level !== 0 || Math.max(Math.abs(p0.worldX - profile.bank.x), Math.abs(p0.worldZ - profile.bank.z)) > (profile.north ? 3 : 10)) {
        throw Error(profile.north ? 'cow prerequisite: stage at Ardougne north bank' : 'cow prerequisite: stage at Ardougne south bank');
    }
    if (profile.foodBanked && (hp() < 60 || (s.sdk.getSkill('Hitpoints')?.baseLevel ?? 0) < 60 || (s.sdk.getSkill('Defence')?.level ?? 0) < 70)) {
        throw Error('cow prerequisite: banked-food profile requires HPbase/current60 and Defence70');
    }
    if (ids.some(id => held(id) > 0)) throw Error('cow prerequisite: empty carried cow outputs');
    const allKit = () => [...inv(), ...(state()?.equipment ?? [])];
    const kit = new Map<number, number>();
    for (const i of allKit()) if (!ids.includes(i.id) && !COW_FOOD_BITES[i.id]) kit.set(i.id, (kit.get(i.id) ?? 0) + i.count);
    let lastKnownBank: { id: number; count: number }[] = [];
    let lastBankKnown = false;
    const gearWatch = gearLevelWatch(s, 'melee');
    let ended = false;
    let died = false;
    let healthCutoff = false;
    let retreating = false;
    let hpMin = hp();
    let creditedKills = 0;
    let damageXp = 0;
    let eaten = 0;
    let bankTrips = 0;
    let failure = '';
    let stop = 'cap';
    let lastProgress = start;
    let crowded = false;
    const diagnostics: Record<string, unknown>[] = [];
    let diagnosticKey = '';
    let diagnosticTick = -Infinity;
    let activeIndex: number | undefined;
    let attackStarted: number | undefined;
    const capture = (phase: string, x?: number, z?: number, gone = false) => {
        const st = state();
        const n = st?.nearbyNpcs.find(row => row.index === activeIndex);
        const evidence = {
            phase,
            index: activeIndex,
            gone,
            anchor: x === undefined ? null : [x, z],
            selectedXp: selectedXp() - initialSelectedXp,
            npc: n ? { id: n.id, x: n.x, z: n.z, tileX: n.tileX, tileZ: n.tileZ, hp: n.hp, maxHp: n.maxHp, anim: n.animId, inCombat: n.inCombat, target: n.targetIndex } : null,
            player: st?.player ? { x: st.player.worldX, z: st.player.worldZ, hp: hp(), life: st.player.lifeId, combat: st.player.combat } : null,
            others: (st?.nearbyPlayers ?? []).slice(0, 8).map(p => ({ index: p.index, x: p.x, z: p.z, inCombat: p.inCombat, targetType: p.combatTargetType, target: p.combatTargetIndex })),
            ground: (st?.groundItems ?? []).filter(i => ids.includes(i.id)).slice(0, 24).map(i => ({ id: i.id, count: i.count, x: i.x, z: i.z })),
        };
        const key = JSON.stringify(evidence);
        if (key === diagnosticKey && s.tick() - diagnosticTick < 20) return;
        diagnosticKey = key;
        diagnosticTick = s.tick();
        if (diagnostics.length >= 16) diagnostics.splice(2, 1);
        diagnostics.push({
            tick: s.tick(),
            elapsed: s.tick() - start,
            sinceProgress: s.tick() - lastProgress,
            sinceAttack: attackStarted === undefined ? null : s.tick() - attackStarted,
            ...evidence,
        });
    };
    void s.ended.then(() => {
        ended = true;
    });
    let walkTicks = 0;
    let walkedTiles = 0;
    let doorInteractions = 0;
    let houseInteractions = 0;
    let maxPackSlots = inv().length;
    let detourTiles = 0;
    let prevX = p0.worldX;
    let prevZ = p0.worldZ;
    const observeLife = () => {
        const p = state()?.player;
        hpMin = Math.min(hpMin, hp());
        if (profile.foodBanked && p && hp() <= 40) healthCutoff = true;
        if (sessionDied(p0, p)) died = true;
        return p;
    };
    const off = s.onTick(() => {
        const p = observeLife();
        const curInv = inv();
        if (curInv.length > maxPackSlots) maxPackSlots = curInv.length;
        if (p) {
            const distance = Math.max(Math.abs(p.worldX - prevX), Math.abs(p.worldZ - prevZ));
            if (distance) {
                walkTicks++;
                walkedTiles += distance;
                prevX = p.worldX;
                prevZ = p.worldZ;
            }
        }
    });
    const offMetrics = () => {};
    const bankDistances: number[] = [];
    const walkLegs: Record<string, unknown>[] = [];
    const over = () => {
        observeLife();
        return ended || died || !!o.stop?.() || s.tick() - start >= o.cap;
    };
    const potions = o.potions ? createCombatPotions(s, o.potions, [training.skill, 'Hitpoints'], over) : undefined;
    const swingTracker = createCombatSwingTracker(s);
    const prayerFlicker = createPvmPrayerFlicker(s, { style: 'melee', mode: '1t', holdExternalGuard: true, tracker: swingTracker, paused: () => !!potions });
    const eat = async (reAttack?: { npcIndex: number; optionIndex: number }, budget?: TickInputBudget) => {
        if (hasComboKarambwan(inv()) && typeof s.direct === 'function') {
            const beforeKaram = held(COOKED_KARAMBWAN_ID);
            const beforeBites = bites();
            const res = await sustainCombatTick(s, {
                foodIds: Object.keys(COW_FOOD_BITES).map(Number),
                eatAt: 6,
                urgentAt: 4,
                reAttack,
                tracker: swingTracker,
                budget,
            });
            if (res.ate) {
                await waitUntil(s, () => bites() < beforeBites || held(COOKED_KARAMBWAN_ID) < beforeKaram || over(), { timeoutTicks: 6 });
                eaten += Math.max(0, beforeBites - bites()) + Math.max(0, beforeKaram - held(COOKED_KARAMBWAN_ID));
                if (hp() > 6 || over()) return;
            }
        }
        const food = cowFoodPick(inv());
        if (!food) {
            stop = 'low-hp';
            throw Error('no cow progress: low HP retreat, no working food');
        }
        const before = bites();
        const beforeHp = hp();
        await s.bot.eatFood(food);
        const healed = await waitUntil(s, () => (bites() < before && hp() > beforeHp) || over(), { timeoutTicks: 6 });
        eaten += Math.max(0, before - bites());
        if (!healed || bites() >= before || hp() <= 6 || over()) {
            stop = 'low-hp';
            throw Error('no cow progress: food did not heal before retreat');
        }
    };
    const walk =
        o.walk
        ?? (async (x, z, tol) => {
            const p = state()?.player;
            if (!p) return false;
            const threat = () => {
                observeLife();
                if (ended || died) return 'cow route session ended/dead';
                if (healthCutoff && !retreating) return 'cow route banked-food HP40 cutoff';
                if (!retreating && o.stop?.()) return 'cow route stop requested';
                if (hp() <= 6) return 'cow route low HP';
                const current = state()?.player;
                if (current && (current.level !== 0 || cowBearTile({ x: current.worldX, z: current.worldZ }))) {
                    return 'cow route entered bear bounds or unexpected floor';
                }
                if (
                    current
                    && (state()?.nearbyNpcs ?? []).some(
                        n => /bear/i.test(n.name) && Math.max(Math.abs((n.tileX ?? n.x) - current.worldX), Math.abs((n.tileZ ?? n.z) - current.worldZ)) <= 6,
                    )
                ) {
                    return 'cow route observed bear within6';
                }
                return null;
            };
            const base = await sessionWalker(s as Session);
            const beforeTiles = walkedTiles;
            const beforeTicks = walkTicks;
            const beforeDoors = doorInteractions;
            const measured = {
                ...base,
                interactLoc: (loc: any, op: number) => {
                    if (op === 1) {
                        doorInteractions++;
                        if (
                            [
                                [2640, 3362],
                                [2643, 3360],
                                [2632, 3381],
                            ].some(([hx, hz]) => loc.x === hx && loc.z === hz)
                        ) {
                            houseInteractions++;
                        }
                    }
                    return base.interactLoc(loc, op);
                },
            };
            const guarded = guardCowWalker(measured, threat);
            const points = cowRoutePoints({ x: p.worldX, z: p.worldZ }, x, z, tol, profile.north);
            const r = await walkPath(guarded.deps, points, { look: 6, stop: () => !!guarded.reason() });
            const end = state()?.player;
            const straight = end ? Math.max(Math.abs(end.worldX - p.worldX), Math.abs(end.worldZ - p.worldZ)) : 0;
            const observed = walkedTiles - beforeTiles;
            detourTiles += Math.max(0, observed - straight);
            if (walkLegs.length < 20) {
                walkLegs.push({
                    from: [p.worldX, p.worldZ],
                    to: [x, z],
                    points,
                    observedTiles: observed,
                    walkTicks: walkTicks - beforeTicks,
                    doorInteractions: doorInteractions - beforeDoors,
                    ok: r.ok,
                });
            }
            const reason = guarded.reason();
            if (reason) {
                const current = state()?.player;
                if (current && !died && !ended) await s.direct({ type: 'walkTo', x: current.worldX, z: current.worldZ, running: false, reason: 'cow route halt' });
                if (hp() <= 6 && !died && !ended) await eat();
                throw Error(`no cow progress: ${reason}; movement halted`);
            }
            return r.ok;
        });
    const syncBankObs = () => {
        const obs = s.bankObservation?.()?.items;
        if (obs) {
            lastKnownBank = obs.map(i => ({ id: i.id, count: i.count }));
            lastBankKnown = true;
        }
    };
    const open = async () => {
        if (!(state()?.bank?.isOpen && s.bankObservation?.())) {
            const gen = s.bankObservation?.()?.generation ?? 0;
            if (!(await s.bot.openBank()).success || !(await waitUntil(s, () => !!state()?.bank?.isOpen && (s.bankObservation?.()?.generation ?? 0) > gen, { timeoutTicks: 20 }))) {
                throw Error('no cow progress: bank readiness unknown');
            }
            bankTrips++;
        }
        syncBankObs();
    };
    const bankCount = (id: number) => count(s.bankObservation?.()?.items ?? [], id);
    const baseline: Record<number, number> = {};
    const assetTotals = () => {
        const m = new Map<number, number>();
        for (const i of [...(s.bankObservation?.()?.items ?? []), ...allKit()]) m.set(i.id, (m.get(i.id) ?? 0) + i.count);
        return m;
    };
    let initialAssets: Map<number, number> | undefined;
    let initialFood: number | undefined;
    const ownedFood = () => (s.bankObservation?.() ? bites() + cowFoodBites(s.bankObservation?.()?.items ?? []) : undefined);
    const cowGear = (bankOpen: boolean) =>
        reconcileCombatLoadout(s, {
            style: 'melee',
            trainSkill: training.skill,
            bankOpen,
            stop: over,
            strict: true,
            label: 'cow kit',
            openBank: () => open(),
            closeBank: () => s.bot.closeBank(),
            ...(!bankOpen && lastBankKnown ? { bankItems: lastKnownBank } : {}),
        });
    const selectCowStyle = async () => {
        const wornName = () => state()?.equipment?.find(i => i.slot === 3)?.name;
        const ready = await waitUntil(
            s,
            () => {
                const c = state()?.combatStyle;
                const name = wornName();
                return !!c?.known && (!name || c.weaponName === name);
            },
            { timeoutTicks: 10 },
        );
        const tab = state()?.combatStyle;
        const matched = ready ? matchCombatStyle(tab, training.skill) : undefined;
        if (!matched) {
            throw Error(tab?.known ? `no cow progress: selected combat style unobserved (${tab.weaponName || 'weapon'} lacks ${training.skill})` : 'no cow progress: selected combat style unobserved');
        }
        if (
            !(await s.sdk.sendSetCombatStyle(matched.index)).success
            || !(await waitUntil(
                s,
                () => {
                    const c = state()?.combatStyle;
                    const name = wornName();
                    return (
                        !!c?.known
                        && c.currentStyle === matched.index
                        && (!name || c.weaponName === name)
                        && c.styles.some(st => st.index === matched.index && st.trainsSkills.length === 1 && st.trainsSkills[0] === training.skill)
                    );
                },
                { timeoutTicks: 10 },
            ))
        ) {
            throw Error('no cow progress: selected combat style unobserved');
        }
    };
    const prepareCowKitFromOpenBank = async () => {
        const r = await cowGear(true);
        if (over()) return;
        if (!r.loadout.worn.weapon) throw Error('cow prerequisite: missing owned wearable melee weapon');
        if (profile.foodBanked) {
            const food = inv().find(i => i.id === 333);
            if (food) {
                await open();
                const before = bankCount(333);
                const amount = held(333);
                if (!(await s.bot.depositItem(food, -1)).success || !(await waitUntil(s, () => held(333) === 0 && bankCount(333) === before + amount, { timeoutTicks: 10 }))) {
                    throw Error('no cow progress: working food secure bank failed');
                }
                await s.bot.closeBank();
            }
        }
    };
    // At an open bank: withdraw trout (or cake) until the pack holds COW_FOOD_HP of food.
    const restockFood = async () => {
        if (profile.foodBanked) return;
        for (let tries = 0; heal() < COW_FOOD_HP && tries < 6; tries++) {
            const items = state()?.bank.items ?? [];
            const trout = items.find(i => i.id === 333);
            const item = trout ?? cowFoodPick(items);
            const want = heal() + (trout ? COW_BITE_HEAL[333]! : 0);
            if (!item || !(await s.bot.withdrawItem(item, trout ? Math.min(trout.count, Math.ceil((COW_FOOD_HP - heal()) / COW_BITE_HEAL[333]!)) : 1, { asNote: false })).success) {
                break;
            }
            await waitUntil(s, () => heal() >= Math.min(COW_FOOD_HP, want), { timeoutTicks: 5 });
        }
    };
    const bank = async (reEquip = false) => {
        await prayerFlicker.tick(false);
        retreating = true;
        const p = state()?.player;
        if (p) bankDistances.push(Math.max(Math.abs(p.worldX - profile.bank.x), Math.abs(p.worldZ - profile.bank.z)));
        if (!(await walk(profile.bank.x, profile.bank.z, profile.north ? 1 : 2))) throw Error('no cow progress: bank retreat failed');
        await open();
        const depositIds = [...ids, ...(potions?.depositIds ?? [])];
        if (canUseFastBankDirect(s)) {
            const beforeCounts = new Map(depositIds.map(id => [id, bankCount(id)]));
            const expectedCounts = new Map(depositIds.map(id => [id, held(id)]));
            const reqs = depositIds.filter(id => held(id) > 0).map(id => ({ id, amount: -1 }));
            if (reqs.length) {
                const dep = await depositFastOrBot(s, reqs, { timeoutTicks: 20 });
                if (
                    !dep.ok
                    || depositIds.some(id => held(id) > 0)
                    || !(await waitUntil(s, () => depositIds.every(id => bankCount(id) === (beforeCounts.get(id) ?? 0) + (expectedCounts.get(id) ?? 0)), { timeoutTicks: 10 }))
                ) {
                    throw Error('no cow progress: deposit failed');
                }
            }
        } else {
            for (const id of depositIds) {
                const item = inv().find(i => i.id === id);
                if (item) {
                    const before = bankCount(id);
                    const amount = held(id);
                    if (!(await s.bot.depositItem(item, -1)).success || held(id) > 0 || !(await waitUntil(s, () => bankCount(id) === before + amount, { timeoutTicks: 20 }))) {
                        throw Error('no cow progress: deposit failed');
                    }
                }
            }
        }
        await restockFood();
        if (!profile.foodBanked && heal() < COW_FOOD_HP) throw Error('no cow progress: working food restock failed');
        syncBankObs();
        if (reEquip && !goalReached() && creditedKills < o.maximum && !over()) {
            await prepareCowKitFromOpenBank();
            if (!over()) await selectCowStyle();
        }
    };
    // Food that the brain staged in the bank (catalog cow floor) comes to the pack at the start bank. With no food
    // anywhere the run refuses before the fight, as a refusal with nothing moved.
    if (!profile.foodBanked && heal() < COW_FOOD_HP) {
        await open();
        await restockFood();
        if (heal() < COW_FOOD_HP) {
            await s.bot.closeBank();
            throw Error('cow prerequisite: stage2unnoted Trout (or 14HP of cake) and syncedHP/skill');
        }
    }
    try {
        await open();
        for (const id of ids) baseline[id] = bankCount(id);
        initialAssets = assetTotals();
        initialFood = ownedFood();
        if (!goalReached() && !over()) {
            await prepareCowKitFromOpenBank();
            if (profile.foodBanked && inv().some(i => !potions?.depositIds.includes(i.id))) {
                throw Error('cow prerequisite: banked-food fullpack requires empty inventory after worn kit prep');
            }
            if (!over()) {
                await selectCowStyle();
                if (!(await walk(2664, 3344, 4))) throw Error('no cow progress: pen route failed');
            }
        } else {
            await s.bot.closeBank();
        }
        lastProgress = s.tick();
        while (creditedKills < o.maximum && !goalReached() && !over()) {
            if (healthCutoff) throw Error('no cow progress: banked-food HP40 cutoff; retreat');
            if (profile.north && 28 - inv().length < 3) throw Error('no cow progress: insufficient slots for three cow drops');
            if (hp() <= 6) await eat();
            if (potions) await potions.poll();
            const players = state()?.nearbyPlayers ?? [];
            const pen = (state()?.nearbyNpcs ?? []).filter(n => n.id === 81 && n.x >= 2655 && n.x <= 2676 && n.z >= 3338 && n.z <= 3357);
            const beside = (n: { x: number; z: number }) => players.some(p => Math.max(Math.abs(p.x - n.x), Math.abs(p.z - n.z)) <= 2);
            const stCow = state();
            const cowSelfSlot = resolveSelfSlot(stCow, s.client);
            const woundedCow = (n: (typeof pen)[number]) =>
                typeof n.hp === 'number' && typeof n.maxHp === 'number' && n.hp > 0 && n.hp < n.maxHp && (n.targetIndex === -1 || n.targetIndex === undefined);
            const target = pen
                .filter(
                    n =>
                        !isNpcTargetingOtherPlayer(stCow, n, cowSelfSlot)
                        && (isNpcTargetingMe(stCow, n, cowSelfSlot)
                            || woundedCow(n)
                            || (!n.inCombat && (n.hp == null || n.maxHp == null || n.hp >= n.maxHp) && !beside(n))),
                )
                .sort(
                    (a, b) =>
                        Number(isNpcTargetingMe(stCow, b, cowSelfSlot)) - Number(isNpcTargetingMe(stCow, a, cowSelfSlot))
                        || Number(woundedCow(b)) - Number(woundedCow(a))
                        || a.distance - b.distance,
                )[0];
            if (s.tick() - lastProgress >= (o.noProgress ?? 200)) {
                if (creditedKills > 0) {
                    crowded = true;
                    break;
                }
                throw Error(
                    `no cow progress: target/loot timeout cows=${pen.length} inCombat=${pen.filter(n => n.inCombat).length} besidePlayer=${pen.filter(n => !n.inCombat && beside(n)).length} players=${players.length}`,
                );
            }
            if (!target) {
                await waitTicks(s, 1);
                continue;
            }
            const beforeXp = selectedXp();
            const groundBefore = cowGroundCounts(state()?.groundItems ?? []);
            let x = target.tileX ?? target.x;
            let z = target.tileZ ?? target.z;
            if (target.distance > 2 && !(await walk(x, z, 2))) throw Error('no cow progress: guarded cow approach failed');
            const attackTarget = state()?.nearbyNpcs.find(n => n.index === target.index && n.id === 81);
            if (!attackTarget || attackTarget.distance > 2 || attackTarget.inCombat) {
                await waitTicks(s, 1);
                continue;
            }
            activeIndex = target.index;
            attackStarted = s.tick();
            capture('before-attack', x, z);
            if (!(await attackNpcNonBlocking(s, attackTarget, { xp: selectedXp, stop: over })).success) {
                await waitTicks(s, 1);
                continue;
            }
            const attackOp = findAttackOp(attackTarget);
            const attackRef = attackOp !== undefined ? { npcIndex: target.index, optionIndex: attackOp } : undefined;
            const cowBudget = new TickInputBudget(() => s.tick());
            let observedXp = beforeXp;
            lastProgress = s.tick();
            let gone = false;
            let goneAt = 0;
            let released = false;
            let lastEngaged = s.tick();
            let lastActive = s.tick();
            while (!over()) {
                if (healthCutoff) throw Error('no cow progress: banked-food HP40 cutoff; retreat');
                swingTracker.observe();
                if (hp() <= 6) await eat(attackRef, cowBudget);
                if (
                    potions
                    && state()?.player?.combat.targetType === 'npc'
                    && state()?.player?.combat.targetIndex === target.index
                    && (swingTracker.lastSwingTick() < 0 || swingTracker.cooldownRemaining() >= 2)
                ) {
                    await pollPotionsWithinBudget(potions, cowBudget, target);
                }
                const current = gone ? undefined : state()?.nearbyNpcs.find(n => n.index === target.index);
                if (current) {
                    x = current.tileX ?? current.x;
                    z = current.tileZ ?? current.z;
                } else if (!gone) {
                    gone = true;
                    goneAt = s.tick();
                }
                if (selectedXp() > observedXp) {
                    observedXp = selectedXp();
                    lastProgress = s.tick();
                    lastActive = s.tick();
                }
                const combat = state()?.player?.combat;
                const ours = combat?.targetType === 'npc' && combat.targetIndex === target.index;
                if (!current?.inCombat || ours) lastEngaged = s.tick();
                if (ours) lastActive = s.tick();
                if (current && !gone) {
                    await prayerFlicker.tick(true, ours ? attackRef : undefined, cowBudget);
                }
                capture('await-credit', x, z, gone);
                const drops = ids.map(id => count((state()?.groundItems ?? []).filter(i => i.x === x && i.z === z), id) - (groundBefore.get(`${id}:${x}:${z}`) ?? 0));
                if (cowCredit(gone, selectedXp() - beforeXp, drops)) break;
                if (!gone && cowReleased(s.tick() - lastEngaged, s.tick() - lastActive)) {
                    released = true;
                    break;
                }
                if (gone && (selectedXp() === beforeXp || s.tick() - goneAt >= 10)) {
                    released = true;
                    break;
                }
                if (s.tick() - lastProgress >= (o.noProgress ?? 200)) throw Error('no cow progress: target/loot timeout');
                await waitTicks(s, 1);
            }
            if (over()) break;
            if (released) {
                capture('released', x, z);
                continue;
            }
            for (const id of ids) {
                const item = state()?.groundItems.find(i => i.id === id && i.x === x && i.z === z);
                const before = held(id);
                if (!item || !(await pickupFastOrBot(s, item, { timeoutTicks: 8, stop: over })).success || held(id) !== before + 1) {
                    throw Error('no cow progress: credited loot pickup mismatch');
                }
            }
            creditedKills++;
            damageXp += selectedXp() - beforeXp;
            lastProgress = s.tick();
            console.log(
                `MILESTONE cow credited=${creditedKills} trainSkill=${training.skill} selectedXp=${selectedXp() - initialSelectedXp} level=${level()} attackXp=${xp() - initialXp} HP=${hp()} heldHide=${held(1739)}`,
            );
            if (gearWatch.crossed() && creditedKills < o.maximum && !goalReached() && !over()) {
                const r = await cowGear(false);
                if (!over() && r.weaponChanged) await selectCowStyle();
                if (r.bankBetter && !over() && !healthCutoff) {
                    await bank(true);
                    retreating = false;
                    if (!over() && !(await walk(2664, 3344, 4))) throw Error('no cow progress: pen route failed');
                    lastProgress = s.tick();
                }
            }
        }
        stop = goalReached() ? 'target-level' : creditedKills === o.maximum ? 'max-kills' : died ? 'died' : o.stop?.() ? 'stop-file' : crowded ? 'crowded' : 'cap';
    } catch (e) {
        failure = String(e);
        if (stop === 'cap' && o.stop?.()) stop = 'stop-file';
        capture('failure');
        console.log(`COW_DIAGNOSTIC ${JSON.stringify(diagnostics)}`);
    } finally {
        await prayerFlicker.stop().catch(() => undefined);
        swingTracker.dispose();
        if (!died && !ended) {
            try {
                if (potionScope) await potionScope.withCombatPotionCleanup(() => bank(false));
                else await bank(false);
            } catch (e) {
                failure = [failure, String(e)].filter(Boolean).join('; ');
            }
        }
        off();
        offMetrics();
    }
    const banked = {
        hide: bankCount(1739) - (baseline[1739] ?? bankCount(1739)),
        bones: bankCount(526) - (baseline[526] ?? bankCount(526)),
        beef: bankCount(2132) - (baseline[2132] ?? bankCount(2132)),
    };
    const finalAssets = profile.foodBanked || potions || (initialAssets && s.bankObservation?.()) ? assetTotals() : undefined;
    const preserved = potions
        ? !!initialAssets
          && !!finalAssets
          && [...new Set([...initialAssets.keys(), ...finalAssets.keys()])].every(
              id => ids.includes(id) || (finalAssets.get(id) ?? 0) === (initialAssets!.get(id) ?? 0) + (potions.delta[id] ?? 0) - (id === 333 ? eaten : 0),
          )
        : profile.foodBanked
            ? !!initialAssets
              && !!finalAssets
              && [...new Set([...initialAssets.keys(), ...finalAssets.keys()])].every(
                  id => ids.includes(id) || (finalAssets.get(id) ?? 0) === (initialAssets!.get(id) ?? 0),
              )
            : (initialAssets && finalAssets
                  ? [...new Set([...initialAssets.keys(), ...finalAssets.keys()])].every(
                        id => ids.includes(id) || COW_FOOD_BITES[id] !== undefined || (finalAssets.get(id) ?? 0) === (initialAssets!.get(id) ?? 0),
                    )
                  : [...kit].every(([id, n]) => count(allKit(), id) === n)) && heal() >= COW_FOOD_HP;
    const finalFood = ownedFood();
    const foodAccounted = initialFood !== undefined && finalFood === initialFood - eaten;
    const targetMet = (training.targetLevel !== undefined ? goalReached() : creditedKills === o.maximum) && Object.values(banked).every(n => n === creditedKills);
    const partial =
        ((training.targetLevel !== undefined && ['max-kills', 'cap'].includes(stop)) || stop === 'crowded')
        && !targetMet
        && creditedKills > 0
        && Object.values(banked).every(n => n === creditedKills)
        && !failure
        && !died
        && !ended
        && preserved
        && foodAccounted;
    if (o.diagnostics && !failure) console.log(`COW_DIAGNOSTIC ${JSON.stringify(diagnostics)}`);
    return {
        ...(potions ? { potions: { doses: potions.doses, delta: potions.delta, receipts: potions.receipts, blocked: potions.blocked, resumes: potions.resumes } } : {}),
        ok: !failure && !died && !ended && (targetMet || partial) && preserved && foodAccounted,
        creditedKills,
        banked,
        trainSkill: training.skill,
        targetLevel: training.targetLevel ?? null,
        startLevel,
        finalLevel: level(),
        selectedXp: selectedXp() - initialSelectedXp,
        attackXp: xp() - initialXp,
        damageXp,
        eaten,
        initialFood: initialFood ?? null,
        finalFood: finalFood ?? null,
        foodAccounted,
        bankTrips,
        hpMin,
        died,
        lifeId: state()?.player?.lifeId,
        respawns: state()?.player?.respawnCount,
        ticks: s.tick() - start,
        preserved,
        targetMet,
        partial,
        stop,
        failure: failure || (!targetMet && !partial ? 'no cow progress: bounded target unmet' : '-'),
        diagnostics: failure || o.diagnostics ? diagnostics : [],
        bankProfile: profile.north ? 'north' : 'south',
        foodMode: profile.foodBanked ? 'banked' : 'held',
        healthCutoff,
        walkTicks,
        walkedTiles,
        detourTiles,
        doorInteractions,
        houseInteractions,
        maxPackSlots,
        bankDistances,
        walkLegs,
    };
}

export const GIANT = {
    npc: npcId('giant'),
    food: objId('shark'),
    bigBones: objId('big bones'),
    limpwurt: objId('limpwurt root'),
    bank: { x: 2655, z: 3283 },
    spot: { x: 2545, z: 3144 },
    room: [2537, 3136, 2556, 3155],
} as const;
export const GIANT_HERBS: readonly number[] = ['guam', 'marentill', 'tarromin', 'harralander', 'ranarr', 'irit', 'avantoe', 'kwuarm', 'cadantine', 'dwarf weed', 'torstol'].map(
    herb => objId(`unidentified ${herb}`),
);
const GIANT_DROPS: readonly number[] = [GIANT.bigBones, GIANT.limpwurt, ...GIANT_HERBS];

export type CombatSite = {
    label: string;
    npcs: readonly number[];
    foods: readonly number[];
    bank: { x: number; z: number };
    spot: { x: number; z: number };
    room: readonly number[];
    drops: readonly number[];
    creditDrop?: number;
};
export const GIANT_SITE: CombatSite = { label: 'giant', npcs: [GIANT.npc], foods: [GIANT.food], bank: GIANT.bank, spot: GIANT.spot, room: GIANT.room, drops: GIANT_DROPS, creditDrop: GIANT.bigBones };
export const TROOPER_FOODS: readonly number[] = ['shark', 'swordfish', 'lobster', 'trout', 'cooked meat', 'bread', 'chocolate slice', 'cake slice', 'partial cake', 'cake'].map(objId);
export const TROOPER_SITE: CombatSite = {
    label: 'trooper',
    npcs: [npcId('khazard troop'), npcId('khazard troop spearmen')],
    foods: TROOPER_FOODS,
    bank: { x: 2619, z: 3332 },
    spot: { x: 2525, z: 3242 },
    room: [2493, 3223, 2553, 3264],
    drops: [],
};

export const EAT_DELAY = 2;
export const AMMO_REACH = 3;
export const AMMO_PICKS = 2;
export const AMMO_WORTH = 3;
export const AMMO_LOW = 50;

export function ammoPiles<T extends { id: number; x: number; z: number; count: number }>(
    ground: readonly T[],
    id: number,
    at: { x: number; z: number },
    least = 1,
    missed: ReadonlySet<string> = new Set(),
): T[] {
    const far = (i: { x: number; z: number }) => Math.max(Math.abs(i.x - at.x), Math.abs(i.z - at.z));
    return ground
        .filter(i => i.id === id && i.count >= least && far(i) <= AMMO_REACH && !missed.has(`${i.x},${i.z}`))
        .sort((a, b) => b.count - a.count || far(a) - far(b));
}

const inBox = (b: readonly number[], x: number, z: number) => x >= b[0]! && x <= b[2]! && z >= b[1]! && z <= b[3]!;

export function giantTraining(skill?: string, targetLevel?: number) {
    if (!skill || !['Attack', 'Strength', 'Defence', 'Hitpoints', 'Ranged'].includes(skill)) {
        throw Error('giant TRAIN_SKILL must be Attack, Strength, Defence, Hitpoints or Ranged');
    }
    if (targetLevel === undefined || !Number.isSafeInteger(targetLevel) || targetLevel < 2 || targetLevel > 99) {
        throw Error('giant TARGET_LEVEL must be2..99');
    }
    return { skill, targetLevel };
}

// A whip has no Strength-only style. Quest fights may use its accurate attack once all melee boards are closed.
export function questStrengthStyle(tab: StyleTab | undefined, baseLevel: (skill: string) => number) {
    if (tab?.known && !matchCombatStyle(tab, 'Strength') &&
        ['Attack', 'Strength', 'Defence'].every(skill => baseLevel(skill) === 99)) {
        const accurate = matchCombatStyle(tab, 'Attack');
        if (accurate) return accurate;
    }
    return giantStyle(tab, 'Strength');
}

export function giantStyle(tab: StyleTab | undefined, skill: string) {
    if (!tab?.known) throw Error('giant prerequisite: wielded weapon combat styles unknown');
    const style = matchCombatStyle(tab, skill);
    if (!style) throw Error(`giant prerequisite: ${tab.weaponName} has no style that trains only ${skill}`);
    return style;
}

export const giantCredit = (gone: boolean, selectedXp: number, newBigBones: number) => gone && selectedXp > 0 && newBigBones >= 1;

export function giantKillLimit(value?: string | number) {
    if (value === undefined) return undefined;
    const maximum = Number(value);
    if (!Number.isSafeInteger(maximum) || maximum < 1) throw Error('giant GIANT_KILLS must be a positive safe integer');
    return maximum;
}

const COINS = 995;
const BONES = 526;

export function roamTarget<T extends { index: number; distance: number }>(account: string, free: readonly T[], company: boolean): T | undefined {
    if (!company) return [...free].sort((a, b) => a.distance - b.distance)[0];
    const offset = (index: number) => {
        let h = 2166136261;
        for (const c of `${account}:${index}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
        return (h >>> 0) % 8;
    };
    return [...free].sort((a, b) => a.distance + offset(a.index) - (b.distance + offset(b.index)))[0];
}

export const retreatBudget = (distance: number) => (Number.isFinite(distance) ? Math.max(0, distance) * 3 + 120 : 600);
export const TRAIL_STEP = 12;
const cheb = (a: PathTile, b: PathTile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

export function retreatWaypoints(trail: readonly PathTile[], at: PathTile, bank: PathTile): PathPoint[] {
    const back = [...trail].reverse().filter(p => cheb(p, bank) > 3);
    if (!back.length) return [];
    let i = 0;
    for (let k = 1; k < back.length; k++) if (cheb(back[k]!, at) < cheb(back[i]!, at)) i = k;
    if (cheb(back[i]!, at) <= 3) i++;
    return back.slice(i).map(p => ({ x: p.x, z: p.z, tol: 2 }));
}

export const anothersFight = (npc: { inCombat?: boolean; targetIndex?: number } | undefined, selfSlot: number | undefined) =>
    !!npc?.inCombat && selfSlot !== undefined && (npc.targetIndex ?? -1) >= 32768 && npc.targetIndex !== 32768 + selfSlot;

export function needsLongSurfaceWalk(from: { x: number; z: number; level: number }, to: { x: number; z: number }, maxLocal = 40): boolean {
    return from.level === 0 && from.z < 6400 && to.z < 6400 && Math.max(Math.abs(from.x - to.x), Math.abs(from.z - to.z)) > maxLocal;
}

// A start underground (z >= 6400) with a goal on the surface needs the world router: only its transport legs climb the
// stairs or ladders. A local walk plans on the underground plane and the client rejects its clicks (live: IronHaggis at
// 2604,9476 in the Yanille dungeon, "walk rejected 3 times ... target=2610,9470").
export function needsRoutedClimb(from: { x: number; z: number; level: number }, to: { x: number; z: number }): boolean {
    return from.level === 0 && from.z >= 6400 && to.z < 6400;
}

export type CombatWaitState =
    | {
          player?: { combat?: { inCombat?: boolean; targetType?: string; targetIndex?: number } } | null;
          nearbyNpcs?: readonly { index: number; distance?: number; inCombat?: boolean; targetIndex?: number; hp?: number | null }[];
      }
    | null
    | undefined;

export function combatTargetFinished(
    state: CombatWaitState,
    monsterIndex: number,
    selfSlot: number | undefined,
    idleTicks: number,
    idleLimit = 4,
): { done: boolean; dead: boolean } {
    const npc = state?.nearbyNpcs?.find(n => n.index === monsterIndex);
    if (!npc) return { done: true, dead: true };
    if (anothersFight(npc, selfSlot)) return { done: true, dead: false };
    if (npc.hp === 0) return { done: true, dead: true };
    if (!state?.player?.combat?.inCombat && !npc.inCombat && idleTicks >= idleLimit) return { done: true, dead: false };
    return { done: false, dead: false };
}

export async function runGiants(
    s: CombatSession,
    o: {
        cap: number;
        trainSkill?: string;
        targetLevel?: number;
        maximum?: number;
        food?: number;
        ammo?: number;
        ammoPickup?: boolean;
        rangedKit?: { bow: number; arrow: number };
        bury?: boolean;
        eatAt?: number;
        noProgress?: number;
        stop?: () => boolean;
        walk?: (x: number, z: number, tol: number, signal?: AbortSignal) => Promise<boolean>;
        site?: CombatSite;
    },
) {
    const site = o.site ?? GIANT_SITE;
    const label = site.label;
    const maximum = giantKillLimit(o.maximum);
    const training = giantTraining(o.trainSkill, o.targetLevel);
    if (!Number.isSafeInteger(o.cap) || o.cap < 1) throw Error('giant needs positive CAP');
    const carry = o.food ?? 5;
    if (!Number.isSafeInteger(carry) || carry < 1 || carry > 20) throw Error('giant GIANT_FOOD must be1..20');
    const ranged = training.skill === 'Ranged';
    const ammoCarry = o.ammo ?? 500;
    const roam = site.creditDrop === undefined;
    const bury = roam && !!o.bury && (s.sdk.getSkill('Prayer')?.baseLevel ?? 1) < 99;
    const prayerXp = () => s.sdk.getSkillXp('Prayer') ?? 0;
    const prayerStart = prayerXp();
    let buried = 0;
    if (ranged && (!Number.isSafeInteger(ammoCarry) || ammoCarry < 1 || ammoCarry > 100000)) throw Error('giant GIANT_AMMO must be1..100000');
    const inv = () => s.sdk.getInventory();
    const state = () => s.sdk.getState();
    const count = (items: readonly { id: number; count: number }[], id: number) => countById(items, id);
    const held = (id: number) => count(inv(), id);
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const bitesOf = (id: number) => COW_FOOD_BITES[id] ?? 1;
    const heldFood = () => site.foods.reduce((n, id) => n + held(id) * bitesOf(id), 0);
    const heldPieces = () => site.foods.reduce((n, id) => n + held(id), 0);
    const selectedXp = () => s.sdk.getSkillXp(training.skill) ?? 0;
    const level = () => s.sdk.getSkill(training.skill)?.baseLevel ?? 0;
    if (!(await waitUntil(s, () => hp() > 0 && level() > 0 && !!state()?.player && !!state()?.combatStyle?.known, { timeoutTicks: 15 }))) {
        throw Error('giant prerequisite: synced HP, skill and combat styles');
    }
    const eatAt = o.eatAt ?? Math.max(10, Math.ceil((s.sdk.getSkill('Hitpoints')?.baseLevel ?? 0) / 2));
    const start = s.tick();
    const p0 = state()!.player!;
    const initialSelectedXp = selectedXp();
    const startLevel = level();
    const goalReached = () => (maximum === undefined ? level() >= training.targetLevel : creditedKills >= maximum);
    const near = (x: number, z: number, tol: number) => {
        const p = state()?.player;
        return !!p && p.level === 0 && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= tol;
    };
    let style: ReturnType<typeof giantStyle> | undefined;
    const allKit = () => [...inv(), ...(state()?.equipment ?? [])];
    let ammoId: number | undefined;
    let ammoSlot = 13;
    let ammoBank = 0;
    const ammoIds = new Set<number>();
    const quiver = () => count((state()?.equipment ?? []).filter(i => i.slot === ammoSlot), ammoId ?? -1);
    let ended = false;
    let died = false;
    let hpMin = hp();
    let creditedKills = 0;
    let limpwurt = 0;
    let eaten = 0;
    let bankTrips = 0;
    let failure = '';
    let stop = 'cap';
    let lastProgress = start;
    let bankFood = 0;
    void s.ended.then(() => {
        ended = true;
    });
    const observeLife = () => {
        const p = state()?.player;
        hpMin = Math.min(hpMin, hp());
        if (sessionDied(p0, p)) died = true;
    };
    const off = s.onTick(observeLife);
    const over = () => {
        observeLife();
        return ended || died || !!o.stop?.() || s.tick() - start >= o.cap;
    };
    const swingTracker = createCombatSwingTracker(s);
    const prayerFlicker = createPvmPrayerFlicker(s, { style: ranged ? 'ranged' : 'melee', mode: '1t', includeDefence: !ranged, holdExternalGuard: true, tracker: swingTracker });
    const giantCooldownState = { lastPotTick: -10, lastBuryTick: -10 };
    let lastEat = -Infinity;
    const eatGap = async () => {
        const wait = EAT_DELAY + 1 - (s.tick() - lastEat);
        if (wait > 0) await waitTicks(s, wait);
    };
    const eat = async (reAttack?: { npcIndex: number; optionIndex: number }, budget?: TickInputBudget) => {
        if (hasComboKarambwan(inv()) && typeof s.direct === 'function') {
            const beforeFood = heldFood();
            const beforeKaram = held(COOKED_KARAMBWAN_ID);
            const res = await sustainCombatTick(s, {
                foodIds: site.foods,
                eatAt,
                urgentAt: Math.max(8, Math.floor(eatAt * 0.6)),
                reAttack,
                tracker: swingTracker,
                budget,
            });
            if (res.deferred) return true;
            if (res.ate) {
                await waitUntil(s, () => heldFood() < beforeFood || held(COOKED_KARAMBWAN_ID) < beforeKaram || over(), { timeoutTicks: 6 });
                eaten += Math.max(0, beforeFood - heldFood()) + Math.max(0, beforeKaram - held(COOKED_KARAMBWAN_ID));
                lastEat = s.tick();
                return true;
            }
        }
        for (let attempt = 0; attempt < 3; attempt++) {
            const food = site.foods.map(id => inv().find(i => i.id === id)).find(i => !!i);
            if (!food) return false;
            await eatGap();
            const before = heldFood();
            const beforeHp = hp();
            await s.bot.eatFood(food);
            await waitUntil(s, () => heldFood() < before || over(), { timeoutTicks: 6 });
            eaten += Math.max(0, before - heldFood());
            if (heldFood() < before) {
                lastEat = s.tick();
                if (hp() <= beforeHp) await waitUntil(s, () => hp() > beforeHp || over(), { timeoutTicks: 3 });
                return true;
            }
            if (over()) return true;
        }
        throw Error(`no ${label} progress: shark did not heal`);
    };
    const walk = async (x: number, z: number, tol: number, outbound = false, deadline = Infinity, via?: readonly PathPoint[]) => {
        await eatGap();
        const sustain = startQuestSustain(
            { ...s, direct: async a => (await s.direct(a)) as { success: boolean; message?: string } },
            {
                food: [...site.foods],
                eatAt,
                onConsumed: () => {
                    eaten++;
                    lastEat = s.tick();
                },
            },
        );
        const cancel = new AbortController();
        const offTick = s.onTick(() => {
            if (outbound && over()) cancel.abort('stop requested');
            else if (s.tick() >= deadline) cancel.abort('retreat deadline');
        });
        const signal = AbortSignal.any([sustain.aborted, cancel.signal]);
        try {
            let why = '-';
            const ok = via
                ? await (async () => {
                      if (o.walk) {
                          for (const p of via) {
                              if (signal.aborted || !(await o.walk(p.x, p.z, p.tol ?? 2, signal))) {
                                  why = `via ${p.x},${p.z} not reached`;
                                  return false;
                              }
                          }
                          return await o.walk(x, z, tol, signal);
                      }
                      const left = deadline - s.tick();
                      const r = await walkPath(await sessionWalker(s as Session), [...via, { x, z, tol }], {
                          signal,
                          ...(Number.isFinite(left) ? { maxTicks: Math.max(1, left) } : {}),
                      });
                      if (!r.ok) why = `walkPath: ${r.detail ?? 'not arrived'} next=${r.next} still=${r.still}`;
                      return r.ok;
                  })()
                : o.walk
                    ? await o.walk(x, z, tol, signal)
                    : await (async () => {
                          const r = await combatFerryWalk(s, { x, z, level: 0 }, async (tile, planBudgetMs) =>
                              goTo(s as Session, await getWorld(), tile, accountOf(s as Session), {
                                  maxRetriesPerLeg: 2,
                                  legTimeoutTicks: 150,
                                  signal,
                                  planBudgetMs,
                              }),
                          );
                          if (!r.ok) why = `${r.reason}: ${r.detail}`;
                          return r.ok;
                      })();
            await sustain.settle();
            if (sustain.failure()) throw Error(sustain.failure()!);
            const arrived = ok && near(x, z, tol);
            if (!arrived) {
                const p = state()?.player;
                console.log(
                    `WALK_FAIL ${label} to=${x},${z} at=${p ? `${p.worldX},${p.worldZ},${p.level}` : '-'} ok=${ok} aborted=${signal.aborted ? String(signal.reason) : '-'} ${why}`,
                );
            }
            return arrived;
        } finally {
            offTick();
            await sustain.settle();
        }
    };
    let trail: PathTile[] = [];
    const enter = async () => {
        const rec: PathTile[] = [];
        const mark = () => {
            const p = state()?.player;
            if (!p || p.level !== 0) return;
            const at = { x: p.worldX, z: p.worldZ };
            const last = rec[rec.length - 1];
            if (!last || cheb(last, at) >= TRAIL_STEP) rec.push(at);
        };
        const giant = site === GIANT_SITE;
        if (giant) mark();
        const offTrail = giant ? s.onTick(mark) : () => {};
        let arrived: boolean;
        try {
            arrived = await walk(site.spot.x, site.spot.z, 3, true);
        } finally {
            offTrail();
        }
        if (giant && arrived && near(site.spot.x, site.spot.z, 3)) {
            const p = state()!.player!;
            const at = { x: p.worldX, z: p.worldZ };
            const last = rec[rec.length - 1];
            if (!last || cheb(last, at) > 0) rec.push(at);
            trail = rec;
        }
        if (over()) return;
        if (!arrived || !near(site.spot.x, site.spot.z, 3)) throw Error(`no ${label} progress: surface camp arrival unobserved`);
    };
    const retaliate = async (on: boolean) => {
        if (state()?.autoRetaliateEnabled === on || state()?.autoRetaliateEnabled === undefined) return false;
        await s.direct({ type: 'clickComponent', componentId: on ? RETALIATE_ON : RETALIATE_OFF, reason: `${label} retreat auto-retaliate ${on ? 'ON' : 'OFF'}` });
        return await waitUntil(s, () => state()?.autoRetaliateEnabled === on, { timeoutTicks: 5 });
    };
    const bankDistance = () => {
        const p = state()?.player;
        return p ? Math.max(Math.abs(p.worldX - site.bank.x), Math.abs(p.worldZ - site.bank.z)) : Infinity;
    };
    const giantRetreat = (): PathPoint[] | undefined => {
        const p = state()?.player;
        if (site !== GIANT_SITE || !p || p.level !== 0) return undefined;
        const at = { x: p.worldX, z: p.worldZ };
        const r = site.room;
        const close = trail.some(t => cheb(t, at) <= 20) || inBox([r[0]! - 10, r[1]! - 10, r[2]! + 10, r[3]! + 10], at.x, at.z);
        return close ? retreatWaypoints(trail, at, site.bank) : undefined;
    };
    const leave = async () => {
        const offRetal = await retaliate(false);
        const budget = retreatBudget(bankDistance());
        const begin = s.tick();
        const deadline = begin + budget;
        console.log(`RETREAT ${label} autoRetaliateOff=${offRetal} distance=${bankDistance()} budget=${budget}`);
        try {
            let best = Infinity;
            for (let n = 0; n < 3 && s.tick() < deadline; n++) {
                const via = giantRetreat();
                if (via) console.log(`RETREAT ${label} via=${JSON.stringify(via.map(p => [p.x, p.z]))} trail=${trail.length}`);
                if ((await walk(site.bank.x, site.bank.z, 3, false, deadline, via)) && near(site.bank.x, site.bank.z, 3)) return;
                const d = bankDistance();
                console.log(`WALK_RETRY ${label} retreat try=${n + 1} distance=${d} ticks=${s.tick() - begin}`);
                if (d >= best) break;
                best = d;
            }
            throw Error(`no ${label} progress: bank retreat failed at distance=${bankDistance()} after ${s.tick() - begin} of ${budget} ticks`);
        } finally {
            if (offRetal) console.log(`RETREAT ${label} autoRetaliateRestored=${await retaliate(true)}`);
        }
    };
    const open = async () => {
        if (state()?.bank?.isOpen && s.bankObservation?.()) return;
        const gen = s.bankObservation?.()?.generation ?? 0;
        if (!(await s.bot.openBank()).success || !(await waitUntil(s, () => !!state()?.bank?.isOpen && (s.bankObservation?.()?.generation ?? 0) > gen, { timeoutTicks: 20 }))) {
            throw Error(`no ${label} progress: bank readiness unknown`);
        }
        bankTrips++;
    };
    const bankCount = (id: number) => count(s.bankObservation?.()?.items ?? [], id);
    const deposit = async () => {
        const depIds = [...site.drops, COINS, ...(bury ? [BONES] : [])];
        if (canUseFastBankDirect(s)) {
            const beforeCounts = new Map(depIds.map(id => [id, bankCount(id)]));
            const expectedCounts = new Map(depIds.map(id => [id, held(id)]));
            const reqs = depIds.filter(id => held(id) > 0).map(id => ({ id, amount: -1 }));
            if (reqs.length) {
                const dep = await depositFastOrBot(s, reqs, { timeoutTicks: 20 });
                if (
                    !dep.ok
                    || depIds.some(id => held(id) > 0)
                    || !(await waitUntil(s, () => depIds.every(id => bankCount(id) === (beforeCounts.get(id) ?? 0) + (expectedCounts.get(id) ?? 0)), { timeoutTicks: 10 }))
                ) {
                    throw Error(`no ${label} progress: deposit failed`);
                }
            }
            return;
        }
        for (const id of depIds) {
            const item = inv().find(i => i.id === id);
            if (!item) continue;
            const before = bankCount(id);
            const amount = held(id);
            if (!(await s.bot.depositItem(item, -1)).success || !(await waitUntil(s, () => held(id) === 0 && bankCount(id) === before + amount, { timeoutTicks: 20 }))) {
                throw Error(`no ${label} progress: deposit failed`);
            }
        }
    };
    const restock = async () => {
        if (canUseFastBankDirect(s)) {
            const reqs: { id: number; amount: number }[] = [];
            let planned = heldPieces();
            let freeSlots = Math.max(0, 28 - inv().length);
            for (const id of site.foods) {
                const take = Math.min(carry - planned, bankCount(id), freeSlots);
                if (take < 1) continue;
                reqs.push({ id, amount: take >= bankCount(id) ? -1 : take });
                planned += take;
                freeSlots -= take;
            }
            if (reqs.length) {
                const w = await withdrawFastOrBot(s, reqs, { timeoutTicks: 20 });
                if (!w.ok) throw Error(`no ${label} progress: shark withdraw failed`);
            }
            bankFood = site.foods.reduce((n, id) => n + bankCount(id) * bitesOf(id), 0);
            return;
        }
        for (const id of site.foods) {
            const take = Math.min(carry - heldPieces(), bankCount(id), 28 - inv().length);
            if (take < 1) continue;
            const row = state()?.bank?.items.find(i => i.id === id);
            const before = held(id);
            if (!row || !(await s.bot.withdrawItem(row, take, { asNote: false })).success || !(await waitUntil(s, () => held(id) === before + take, { timeoutTicks: 20 }))) {
                throw Error(`no ${label} progress: shark withdraw failed`);
            }
        }
        bankFood = site.foods.reduce((n, id) => n + bankCount(id) * bitesOf(id), 0);
    };
    const ownedFood = () => (s.bankObservation?.() ? heldFood() + site.foods.reduce((n, id) => n + bankCount(id) * bitesOf(id), 0) : undefined);
    const baseline: Record<number, number> = {};
    const picked: Record<number, number> = {};
    let initialFood: number | undefined;
    let initialAssets: Map<number, number> | undefined;
    const assetTotals = () => {
        const m = new Map<number, number>();
        for (const i of [...(s.bankObservation?.()?.items ?? []), ...allKit()]) m.set(i.id, (m.get(i.id) ?? 0) + i.count);
        return m;
    };
    let ammoPicked = 0;
    const gatherAmmo = async (leaving = false) => {
        if (ammoId === undefined || o.ammoPickup === false) return;
        const id = ammoId;
        const missed = new Set<string>();
        const empty = quiver() < 1;
        for (let n = 0; n < AMMO_PICKS && (leaving || !over()) && hp() > eatAt; n++) {
            const p = state()?.player;
            if (!p || (inv().length >= 28 && held(id) < 1)) break;
            const pile = ammoPiles(state()?.groundItems ?? [], id, { x: p.worldX, z: p.worldZ }, empty ? 1 : AMMO_WORTH, missed)[0];
            if (!pile) break;
            const before = held(id);
            if (!(await s.bot.pickupItem(pile)).success || !(await waitUntil(s, () => held(id) > before, { timeoutTicks: 6 }))) {
                missed.add(`${pile.x},${pile.z}`);
                continue;
            }
            ammoPicked += held(id) - before;
        }
        const item = quiver() < AMMO_LOW ? inv().find(i => i.id === id) : undefined;
        const before = quiver();
        if (item && (await s.bot.equipItem(item)).success) await waitUntil(s, () => quiver() > before, { timeoutTicks: 5 });
    };
    const gearStyle = ranged ? ('ranged' as const) : ('melee' as const);
    const gearWatch = gearLevelWatch(s, gearStyle);
    let bankKnown: { id: number; count: number }[] | undefined;
    const gear = async (bankOpen: boolean) => {
        const before = bankOpen ? (s.bankObservation?.()?.items ?? []).map(i => ({ id: i.id, count: i.count })) : undefined;
        const ownedBefore = new Map<number, number>();
        if (before) for (const i of [...before, ...allKit()]) ownedBefore.set(i.id, (ownedBefore.get(i.id) ?? 0) + i.count);
        let pin: { weapon: number; ammo?: number } | undefined;
        let pinnedThrown = false;
        if (ranged && o.rangedKit) {
            if (before) selectedGiantRangedKit([...before, ...allKit()], s.sdk.getSkill('Ranged')?.baseLevel ?? 1, o.rangedKit);
            pinnedThrown = o.rangedKit.arrow === 0;
            pin = pinnedThrown ? { weapon: o.rangedKit.bow } : { weapon: o.rangedKit.bow, ammo: o.rangedKit.arrow };
        }
        const r = await reconcileCombatLoadout(s, {
            style: gearStyle,
            trainSkill: training.skill,
            bankOpen,
            stop: () => ended || died,
            label,
            pin,
            ...(ranged ? { ammo: ammoCarry, ammoMin: GIANT_AMMO_RUN } : {}),
            openBank: () => open(),
            closeBank: () => s.bot.closeBank(),
            ...(!bankOpen && bankKnown ? { bankItems: bankKnown } : {}),
        });
        if (before) bankKnown = before;
        if (ranged && (r.ammo || pinnedThrown)) {
            ammoId = pinnedThrown ? o.rangedKit!.bow : r.ammo!.id;
            ammoSlot = pinnedThrown ? 3 : r.ammo!.wearpos;
            ammoIds.add(ammoId);
            if (before) ammoBank = Math.max(0, (ownedBefore.get(ammoId) ?? 0) - count(allKit(), ammoId));
        }
        return r;
    };
    const spareAmmo = () => !o.rangedKit && GIANT_ARROWS.some(a => a.id !== ammoId && a.level <= (s.sdk.getSkill('Ranged')?.baseLevel ?? 1) && count(bankKnown ?? [], a.id) > 0);
    const restyle = async () => {
        const weaponName = state()?.equipment?.find(i => i.slot === 3)?.name;
        await waitUntil(s, () => !!state()?.combatStyle?.known && (!weaponName || state()?.combatStyle?.weaponName === weaponName), { timeoutTicks: 8 });
        if (state()?.combatStyle?.known) {
            const nextStyle = giantStyle(state()?.combatStyle, training.skill);
            style = nextStyle;
            if (state()?.combatStyle?.currentStyle !== nextStyle.index) await s.sdk.sendSetCombatStyle(nextStyle.index);
        }
    };
    const trip = async () => {
        if (ranged) await gatherAmmo(true);
        await leave();
        await open();
        await deposit();
        await restock();
        const r = await gear(true);
        if (r.weaponChanged) await restyle();
        if (over()) return;
        if (!o.walk && (s.sdk.getState()?.prayers?.prayerLevel ?? 0) >= 10) {
            await rechargeCombatAltarIfLow(s, { threshold: 0.7, stop: over, label });
            if (over()) return;
        }
        await enter();
        lastProgress = s.tick();
    };
    try {
        if (!near(site.bank.x, site.bank.z, 6)) await leave();
        await open();
        initialAssets = assetTotals();
        for (const id of site.drops) {
            baseline[id] = bankCount(id) + held(id);
            picked[id] = 0;
        }
        initialFood = ownedFood();
        if (initialFood !== undefined) initialFood += eaten;
        await deposit();
        if (!goalReached() && !over()) {
            await restock();
            const kitted = await gear(true);
            const weapon = kitted.targets.find(t => t.slot === 'weapon')?.id;
            if (!weapon) throw Error(ranged ? 'giant prerequisite: no owned bow for the Ranged level' : 'giant prerequisite: no owned equippable melee weapon');
            if (ranged && ammoId === undefined) throw Error('giant prerequisite: no owned arrows the bow fires');
            if (!state()?.equipment?.some(i => i.slot === 3 && i.id === weapon)) throw Error('giant prerequisite: melee weapon equip unobserved');
            if (ranged && quiver() < 1) throw Error('giant prerequisite: no arrows in the quiver');
            if (
                !(await waitUntil(s, () => !!state()?.combatStyle?.known && state()?.combatStyle?.weaponName === state()?.equipment?.find(i => i.slot === 3)?.name, {
                    timeoutTicks: 10,
                }))
            ) {
                throw Error('giant prerequisite: equipped combat styles unknown');
            }
            const selectedStyle = giantStyle(state()?.combatStyle, training.skill);
            style = selectedStyle;
            if (heldFood() < 1) throw Error(`${label} prerequisite: no owned shark`);
            if (
                !(await s.sdk.sendSetCombatStyle(selectedStyle.index)).success
                || !(await waitUntil(
                    s,
                    () => {
                        const c = state()?.combatStyle;
                        return !!c?.known && c.currentStyle === selectedStyle.index && c.weaponName === selectedStyle.weapon;
                    },
                    { timeoutTicks: 10 },
                ))
            ) {
                throw Error(`no ${label} progress: selected combat style unobserved`);
            }
            while (hp() <= eatAt && !over()) if (!(await eat())) throw Error('giant prerequisite: no carried shark before transit');
            await enter();
        }
        lastProgress = s.tick();
        const retry = new Map<number, number>();
        const selfSlot = (s as { client?: { selfSlot?: number } }).client?.selfSlot;
        const buryOwn = async (x: number, z: number, freshCount: number) => {
            const item = freshCount > 0 ? state()?.groundItems.find(i => i.id === BONES && i.x === x && i.z === z) : undefined;
            if (!item || inv().length >= 28) return;
            const before = held(BONES);
            if (!(await s.bot.pickupItem(item)).success || !(await waitUntil(s, () => held(BONES) > before, { timeoutTicks: 8 }))) return;
            const bone = inv().find(i => i.id === BONES);
            const option = bone?.optionsWithIndex?.find(op => /^bury$/i.test(op.text));
            if (!bone || !option) return;
            const xp = prayerXp();
            if ((await s.sdk.sendUseItem(bone.slot, option.opIndex)).success && (await waitUntil(s, () => prayerXp() > xp, { timeoutTicks: 6 }))) buried++;
            if (state()?.dialog?.isOpen) await s.bot.dismissBlockingUI();
        };
        while (!goalReached() && !over()) {
            if (hp() <= eatAt && !(await eat())) {
                if (bankFood < 1) {
                    if (roam) {
                        stop = 'food';
                        break;
                    }
                    stop = 'low-hp';
                    throw Error(`no ${label} progress: low HP and no owned shark`);
                }
                await trip();
                continue;
            }
            if (ranged && quiver() < 1) await gatherAmmo();
            if (ranged && quiver() < 1) {
                if (ammoBank < 1 && !spareAmmo()) {
                    stop = 'ammo';
                    break;
                }
                await trip();
                if (quiver() < 1 && !over()) {
                    stop = 'ammo';
                    break;
                }
                continue;
            }
            if (28 - inv().length < 2) {
                await trip();
                continue;
            }
            if (s.tick() - lastProgress >= (o.noProgress ?? 200)) throw Error(`no ${label} progress: target/loot timeout`);
            const stGiant = state();
            const giantSelfSlot = resolveSelfSlot(stGiant, s.client);
            const woundedGiant = (n: NonNullable<ReturnType<typeof state>>['nearbyNpcs'][number]) =>
                typeof n.hp === 'number' && typeof n.maxHp === 'number' && n.hp > 0 && n.hp < n.maxHp && (n.targetIndex === -1 || n.targetIndex === undefined);
            const free = (stGiant?.nearbyNpcs ?? []).filter(
                n =>
                    site.npcs.includes(n.id)
                    && inBox(site.room, n.tileX ?? n.x, n.tileZ ?? n.z)
                    && !isNpcTargetingOtherPlayer(stGiant, n, giantSelfSlot)
                    && (isNpcTargetingMe(stGiant, n, giantSelfSlot)
                        || woundedGiant(n)
                        || (!n.inCombat && (n.hp == null || n.maxHp == null || n.hp >= n.maxHp)))
                    && n.reachable !== false
                    && (retry.get(n.index) ?? 0) <= s.tick(),
            );
            const preferredGiants = free.some(n => isNpcTargetingMe(stGiant, n, giantSelfSlot))
                ? free.filter(n => isNpcTargetingMe(stGiant, n, giantSelfSlot))
                : free.some(woundedGiant)
                  ? free.filter(woundedGiant)
                  : free;
            const target = roamTarget(s.name, preferredGiants, roam && (state()?.nearbyPlayers ?? []).some(p => p.distance <= 20));
            if (!target) {
                if (roam && s.tick() - lastProgress >= 10 && !near(site.spot.x, site.spot.z, 3)) await walk(site.spot.x, site.spot.z, 3, true);
                else await waitTicks(s, 1);
                continue;
            }
            const beforeXp = selectedXp();
            const groundBefore = cowGroundCounts(state()?.groundItems ?? []);
            if (!(await attackNpcNonBlocking(s, target, { xp: selectedXp, stop: over })).success) {
                retry.set(target.index, s.tick() + 20);
                await waitTicks(s, 1);
                continue;
            }
            const targetOp = findAttackOp(target);
            const targetRef = targetOp !== undefined ? { npcIndex: target.index, optionIndex: targetOp } : undefined;
            const giantBudget = new TickInputBudget(() => s.tick());
            let x = target.tileX ?? target.x;
            let z = target.tileZ ?? target.z;
            let observedXp = beforeXp;
            let gone = false;
            let goneAt = 0;
            let dry = false;
            let released = false;
            let hungry = false;
            let lastXp = s.tick();
            lastProgress = s.tick();
            const fresh = (id: number) => count((state()?.groundItems ?? []).filter(i => i.x === x && i.z === z), id) - (groundBefore.get(`${id}:${x}:${z}`) ?? 0);
            while (!over()) {
                swingTracker.observe();
                if (hp() <= eatAt && !(await eat(targetRef, giantBudget))) {
                    if (roam) {
                        hungry = true;
                        break;
                    }
                    stop = 'low-hp';
                    throw Error(`no ${label} progress: low HP in combat and no carried shark`);
                }
                const current = state()?.nearbyNpcs.find(n => n.index === target.index);
                if (current) {
                    x = current.tileX ?? current.x;
                    z = current.tileZ ?? current.z;
                } else if (!gone) {
                    gone = true;
                    goneAt = s.tick();
                }
                if (selectedXp() > observedXp) {
                    observedXp = selectedXp();
                    lastProgress = s.tick();
                    lastXp = s.tick();
                }
                if (site.creditDrop === undefined ? (gone || current?.hp === 0) && selectedXp() > beforeXp : giantCredit(gone, selectedXp() - beforeXp, fresh(site.creditDrop))) break;
                if (ranged && quiver() < 1) {
                    dry = true;
                    break;
                }
                // Release stolen, stalled, or drop-missed targets across all sites (including GIANT_SITE) rather than idling to noProgress.
                if (selectedXp() === beforeXp && anothersFight(current, selfSlot)) {
                    retry.set(target.index, s.tick() + 15);
                    released = true;
                    break;
                }
                if (!gone && s.tick() - lastXp >= (roam ? 40 : 25)) {
                    retry.set(target.index, s.tick() + (roam ? 50 : 30));
                    released = true;
                    break;
                }
                if (gone && (roam || selectedXp() === beforeXp || s.tick() - goneAt >= 4)) {
                    released = true;
                    break;
                }
                if (state()?.dialog?.isOpen) {
                    await s.bot.dismissBlockingUI();
                    const again = state()?.nearbyNpcs.find(n => n.index === target.index);
                    if (again) await attackNpcNonBlocking(s, again, { xp: selectedXp, stop: over });
                } else if (current && !gone) {
                    const ours = state()?.player?.combat?.targetType === 'npc' && state()?.player?.combat?.targetIndex === target.index;
                    await prayerFlicker.tick(true, ours ? targetRef : undefined, giantBudget);
                    await weaveCooldownTick(s, {
                        target: targetRef,
                        canReAttack: () => !over() && !gone && !dry && !released && !hungry,
                        tracker: swingTracker,
                        budget: giantBudget,
                        allowBury: bury,
                        buryBoneIds: [BONES],
                        allowBoostPotions: true,
                        allowLoot: false,
                        cooldownState: giantCooldownState,
                        onBuried: () => {
                            buried++;
                        },
                    });
                }
                if (s.tick() - lastProgress >= (o.noProgress ?? 200)) throw Error(`no ${label} progress: target/loot timeout`);
                await waitTicks(s, 1);
            }
            clearPendingPostDelayAction(s);
            if (over()) break;
            if (dry || released || hungry) continue;
            if (bury) await buryOwn(x, z, fresh(BONES));
            const roots = fresh(GIANT.limpwurt) > 0;
            for (const id of site.drops.filter(dropId => fresh(dropId) > 0)) {
                const amount = fresh(id);
                const item = state()?.groundItems.find(i => i.id === id && i.x === x && i.z === z);
                const before = held(id);
                if (!item || !(await s.bot.pickupItem(item)).success || (held(id) < before + amount && !(await waitUntil(s, () => held(id) === before + amount, { timeoutTicks: 10 })))) {
                    throw Error(`no ${label} progress: credited loot pickup mismatch`);
                }
                picked[id] = (picked[id] ?? 0) + amount;
            }
            if (ranged) await gatherAmmo();
            creditedKills++;
            if (roots) limpwurt++;
            lastProgress = s.tick();
            console.log(
                `MILESTONE ${label} credited=${creditedKills} trainSkill=${training.skill} selectedXp=${selectedXp() - initialSelectedXp} level=${level()} HP=${hp()} sharks=${heldFood()} limpwurt=${limpwurt}`,
            );
            if (gearWatch.crossed() && !goalReached() && !over()) {
                const r = await gear(false);
                if (r.weaponChanged) await restyle();
                if (r.bankBetter && !over()) await trip();
            }
        }
        if (ranged && !died && !ended && !o.stop?.()) await gatherAmmo(true);
        stop = goalReached() ? (maximum === undefined ? 'target-level' : 'max-kills') : died ? 'died' : o.stop?.() ? 'stop-file' : stop === 'ammo' || stop === 'food' ? stop : 'cap';
    } catch (e) {
        failure = String(e);
        if (stop === 'cap' && o.stop?.()) stop = 'stop-file';
    } finally {
        await prayerFlicker.stop().catch(() => undefined);
        swingTracker.dispose();
        if (!died && !ended) {
            try {
                if (!near(site.bank.x, site.bank.z, 6)) await leave();
                await open();
                await deposit();
            } catch (e) {
                failure = [failure, String(e)].filter(Boolean).join('; ');
            }
        }
        off();
    }
    const banked = {
        bigBones: bankCount(GIANT.bigBones) - (baseline[GIANT.bigBones] ?? bankCount(GIANT.bigBones)),
        limpwurt: bankCount(GIANT.limpwurt) - (baseline[GIANT.limpwurt] ?? bankCount(GIANT.limpwurt)),
    };
    const bankedHerbs = Object.fromEntries(GIANT_HERBS.map(id => [id, bankCount(id) - (baseline[id] ?? bankCount(id))]));
    const bankedOf = (id: number) => bankCount(id) - (baseline[id] ?? bankCount(id));
    const bankedAll =
        (site.creditDrop === undefined || bankedOf(site.creditDrop) === creditedKills)
        && (site !== GIANT_SITE || banked.limpwurt === limpwurt)
        && site.drops.every(id => bankedOf(id) === (picked[id] ?? 0));
    const finalAssets = assetTotals();
    const preserved =
        initialAssets !== undefined
        && [...new Set([...initialAssets.keys(), ...finalAssets.keys()])].every(
            id =>
                site.drops.includes(id)
                || site.foods.includes(id)
                || ammoIds.has(id)
                || (bury && id === BONES)
                || (finalAssets.get(id) ?? 0) === (initialAssets!.get(id) ?? 0),
        )
        && site.drops.every(id => held(id) === 0);
    const finalFood = ownedFood();
    const foodAccounted = initialFood !== undefined && finalFood === initialFood - eaten;
    const targetMet = goalReached() && bankedAll;
    const partial =
        !targetMet
        && creditedKills > 0
        && (stop === 'cap' || stop === 'ammo' || stop === 'food')
        && bankedAll
        && !failure
        && !died
        && !ended
        && preserved
        && foodAccounted;
    return {
        ok: !failure && !died && !ended && (targetMet || partial) && preserved && foodAccounted,
        creditedKills,
        banked,
        bankedHerbs,
        limpwurt,
        trainSkill: training.skill,
        targetLevel: training.targetLevel,
        ...(ammoId === undefined
            ? {}
            : {
                  ammoId,
                  ammoIds: [...ammoIds],
                  ammoUsed: [...ammoIds].reduce((n, id) => n + (initialAssets?.get(id) ?? 0) - bankCount(id) - count(allKit(), id), 0),
                  ammoPicked,
              }),
        ...(bury ? { buried, prayerXp: prayerXp() - prayerStart } : {}),
        worn: (state()?.equipment ?? []).map(i => i.id),
        style,
        startLevel,
        finalLevel: level(),
        selectedXp: selectedXp() - initialSelectedXp,
        eatAt,
        eaten,
        initialFood: initialFood ?? null,
        finalFood: finalFood ?? null,
        foodAccounted,
        bankTrips,
        hpMin,
        died,
        lifeId: state()?.player?.lifeId,
        respawns: state()?.player?.respawnCount,
        ticks: s.tick() - start,
        preserved,
        targetMet,
        partial,
        stop,
        failure: failure || (!targetMet && !partial ? `no ${label} progress: bounded target unmet` : '-'),
    };
}

export const LOOT_FAIL_COOLDOWN_TICKS = 30;
const LOOT_MAX_MELEE_DIST = 18;

export function lootItemKey(item: { x: number; z: number; id: number }): string {
    return `${item.x},${item.z},${item.id}`;
}

export function selectCombatLootCandidate<T extends { id: number; name: string; count?: number; x: number; z: number; distance: number; reachable?: boolean }>(
    groundItems: readonly T[] | undefined,
    drops: RegExp,
    cooldowns: ReadonlyMap<string, number>,
    tick: number,
    telegrab = false,
    opts: { inventory?: readonly { id: number; count: number }[]; includeGlobalLoot?: boolean; ignoreIds?: ReadonlySet<number>; onlyLoot?: (id: number) => boolean; canLoot?: (item: T) => boolean } = {},
): T | undefined {
    if (!groundItems?.length) return undefined;
    const includeGlobalLoot = opts.includeGlobalLoot ?? drops.source !== '$^';
    const inv = opts.inventory ?? [];
    const tables = includeGlobalLoot ? safeSharedLootTables() : undefined;
    let best: T | undefined;
    let bestPriority = 0;
    for (let i = 0; i < groundItems.length; i++) {
        const item = groundItems[i]!;
        if (opts.ignoreIds?.has(item.id)) continue;
        if (opts.onlyLoot && !opts.onlyLoot(item.id)) continue;
        if (opts.canLoot && !opts.canLoot(item)) continue;
        if (!telegrab && (item.reachable === false || item.distance > LOOT_MAX_MELEE_DIST)) continue;
        if ((cooldowns.get(lootItemKey(item)) ?? 0) > tick) continue;
        const matchesTarget = drops.test(item.name);
        const globalPrio = includeGlobalLoot ? combatLootPriority(item, inv, tables) : 0;
        const prio = matchesTarget ? Math.max(2, globalPrio) : globalPrio;
        if (prio <= 0) continue;
        if (!best || prio > bestPriority || (prio === bestPriority && item.distance < best.distance)) {
            best = item;
            bestPriority = prio;
        }
    }
    return best;
}

export const TAVERLEY_ROUTE = {
    SURFACE_BANK: { x: 2946, z: 3368 },
    LADDER_DOWN: { x: 2884, z: 3397, id: 1759 },
    LADDER_UP: { x: 2884, z: 9797, id: 1755 },
    DUSTY_GATE: { x: 2924, z: 9803, id: 2623 },
    DUSTY_KEY_ID: 1590,
    ANTI_DRAGON_SHIELD_ID: 1540,
    GATE_CORRIDOR: [
        { x: 2886, z: 9817 },
        { x: 2889, z: 9831 },
        { x: 2910, z: 9830 },
    ],
    BLACK_CORRIDOR: [
        { x: 2895, z: 9792 },
        { x: 2893, z: 9777 },
        { x: 2885, z: 9769 },
        { x: 2877, z: 9788 },
        { x: 2860, z: 9799 },
        { x: 2839, z: 9814 },
    ],
} as const;

export function isNonWildernessGatherGoal(x: number, z: number): boolean {
    if (x >= 2944 && x <= 3391 && z >= 3520 && z < 6400) return false;
    if (x >= 2944 && x <= 3391 && z >= 9918) return false;
    return true;
}

// The Yanille town dungeon: stairs_cellar (1733) at 2603,3078 down to 2601,9478, loc 1734 at 2603,9478 back up
// (ladders+stairs/scripts/stairs.rs2:133,146; maps/m40_48.jm2, m40_148.jm2). The druids' room is behind the door
// loc_2559 on the south edge of 2601,9482: from the stairs side (2601,9481) it needs Pick Lock with Thieving 82 and a
// lockpick, which can fail (locked_door.dbrow door_successchance 40-82); from the room side it opens
// (lock_inversed, locked_door.rs2 attempt_open_locked_door).
export const inYanilleDungeon = (x: number, z: number) => x >= 2560 && x <= 2623 && z >= 9472 && z <= 9535;
export function createYanilleTravel() {
    const DOWN = { id: 1733, x: 2603, z: 3078 };
    const UP = { id: 1734, x: 2603, z: 9478 };
    const DOOR = { id: 2559, x: 2601, z: 9482 };
    const inDungeon = inYanilleDungeon;
    // The stairs side is the cell south of the door, walled at 2604-2606,9480-9483 (oldwall_blackback, m40_148.jm2);
    // the room runs east of it at z 9481 too.
    const inRoom = (x: number, z: number) => inDungeon(x, z) && !(x <= 2606 && z < DOOR.z);
    const door = async (s: CombatSession, op: RegExp, stop: () => boolean, through: () => boolean) => {
        for (let i = 0; i < 25 && !stop() && !through(); i++) {
            const loc = (s.sdk.getState()?.nearbyLocs ?? []).find(l => l.id === DOOR.id && l.x === DOOR.x && l.z === DOOR.z);
            if (!loc) {
                await waitTicks(s, 1);
                continue;
            }
            // Already at the door. A failed roll sends only a message, so waiting for
            // a generic location change would burn the whole interaction timeout.
            const option = loc.optionsWithIndex?.find(o => op.test(o.text));
            if (!option) return false;
            const failureTick = () => (s.sdk.getState()?.gameMessages ?? []).reduce(
                (last, m) => m.text === 'You fail to pick the lock.' ? Math.max(last, m.tick) : last, -1,
            );
            const before = failureTick();
            await s.direct({ type: 'interactLoc', x: DOOR.x, z: DOOR.z, locId: DOOR.id, optionIndex: option.opIndex, reason: 'Yanille druid door' });
            await waitUntil(s, () => stop() || through() || failureTick() > before, { timeoutTicks: 4 });
        }
        return through();
    };
    const here = (s: CombatSession) => s.sdk.getState()?.player;
    const cross = async (s: CombatSession, stair: { id: number; x: number; z: number }, op: RegExp, stop: () => boolean, landed: () => boolean) => {
        for (let i = 0; i < 3 && !stop() && !landed(); i++) {
            const loc = (s.sdk.getState()?.nearbyLocs ?? []).find(l => l.id === stair.id && Math.abs(l.x - stair.x) <= 1 && Math.abs(l.z - stair.z) <= 1);
            if (!loc) {
                await waitTicks(s, 1);
                continue;
            }
            await s.bot.interactLoc(loc, op);
            await waitUntil(s, () => stop() || landed(), { timeoutTicks: 15 });
        }
        return landed();
    };
    return {
        async walk(
            s: CombatSession,
            _targetKey: string,
            goal: { x: number; z: number; level?: number },
            ground: (x: number, z: number, tol?: number) => Promise<boolean>,
            stop: () => boolean,
            tol = 2,
        ): Promise<boolean> {
            const cur = here(s);
            if (!cur) return false;
            const below = () => inDungeon(here(s)?.worldX ?? 0, here(s)?.worldZ ?? 0);
            const room = () => inRoom(here(s)?.worldX ?? 0, here(s)?.worldZ ?? 0);
            if (inDungeon(goal.x, goal.z) && !inDungeon(cur.worldX, cur.worldZ)) {
                if (!(await ground(DOWN.x, DOWN.z, 2))) return false;
                if (!(await cross(s, DOWN, /climb-down|walk-down|^climb$/i, stop, below))) return false;
            }
            if (inRoom(goal.x, goal.z) && below() && !room()) {
                if (!(await ground(DOOR.x, DOOR.z - 1, 0))) return false;
                if (!(await door(s, /pick lock/i, stop, room))) return false;
            }
            if (!inRoom(goal.x, goal.z) && room()) {
                if (!(await ground(DOOR.x, DOOR.z, 0))) return false;
                if (!(await door(s, /^open$/i, stop, () => !room()))) return false;
            }
            if (!inDungeon(goal.x, goal.z) && below()) {
                if (!(await ground(UP.x - 1, UP.z, 2))) return false;
                if (!(await cross(s, UP, /climb-up|walk-up|^climb$/i, stop, () => !below()))) return false;
            }
            return ground(goal.x, goal.z, tol);
        },
    };
}

export function createTaverleyTravel() {
    const inDungeon = (x: number, z: number) => x >= 2816 && x <= 2960 && z >= 9664 && z <= 9860;
    const behindDustyGate = (x: number, z: number) =>
        (x >= 2895 && x < TAVERLEY_ROUTE.DUSTY_GATE.x && z >= 9792 && z <= 9818) || (x < 2880 && z >= 9792 && z <= 9850);
    const findNearLoc = (s: CombatSession, id: number, pattern: RegExp, x: number, z: number) =>
        (s.sdk.getState()?.nearbyLocs ?? [])
            .filter(l => l.id === id || (pattern.test(l.name) && Math.max(Math.abs(l.x - x), Math.abs(l.z - z)) <= 6))
            .sort((a, b) => Math.abs(a.x - x) + Math.abs(a.z - z) - (Math.abs(b.x - x) + Math.abs(b.z - z)))[0];
    return {
        async walk(
            s: CombatSession,
            _targetKey: string,
            goal: { x: number; z: number; level?: number },
            ground: (x: number, z: number, tol?: number) => Promise<boolean>,
            stop: () => boolean,
            tol = 2,
        ): Promise<boolean> {
            if (!isNonWildernessGatherGoal(goal.x, goal.z)) throw Error(`Wilderness goal forbidden in Taverley travel: ${goal.x},${goal.z}`);
            const pos = () => s.sdk.getState()?.player;
            let cur = pos();
            if (!cur) return false;
            if (cur.worldZ >= 6400 && !inDungeon(cur.worldX, cur.worldZ)) {
                if (typeof s.sdk.findNearbyLoc !== 'function') return false;
                const routed = await combatWalkTargetPersist(s, { x: TAVERLEY_ROUTE.LADDER_DOWN.x, z: TAVERLEY_ROUTE.LADDER_DOWN.z, level: 0 });
                cur = pos();
                if (!routed.ok || !cur || (cur.worldZ >= 6400 && !inDungeon(cur.worldX, cur.worldZ))) return false;
            }
            if (inDungeon(goal.x, goal.z)) {
                if (!inDungeon(cur.worldX, cur.worldZ)) {
                    if (!(await ground(TAVERLEY_ROUTE.LADDER_DOWN.x, TAVERLEY_ROUTE.LADDER_DOWN.z, 2))) return false;
                    for (let i = 0; i < 3 && !stop() && !inDungeon(pos()?.worldX ?? 0, pos()?.worldZ ?? 0); i++) {
                        const ladder = findNearLoc(s, TAVERLEY_ROUTE.LADDER_DOWN.id, /ladder/i, TAVERLEY_ROUTE.LADDER_DOWN.x, TAVERLEY_ROUTE.LADDER_DOWN.z);
                        if (!ladder) {
                            await waitTicks(s, 1);
                            continue;
                        }
                        await s.bot.interactLoc(ladder, /climb-down/i);
                        await waitUntil(s, () => stop() || inDungeon(pos()?.worldX ?? 0, pos()?.worldZ ?? 0), { timeoutTicks: 10 });
                    }
                    cur = pos();
                    if (!cur || !inDungeon(cur.worldX, cur.worldZ)) return false;
                }
                if (behindDustyGate(goal.x, goal.z) && !behindDustyGate(cur.worldX, cur.worldZ)) {
                    if (cur.worldX < TAVERLEY_ROUTE.DUSTY_GATE.x) {
                        for (const wp of TAVERLEY_ROUTE.GATE_CORRIDOR) {
                            if (!(await ground(wp.x, wp.z, 4))) return false;
                        }
                    }
                    if (!(await ground(TAVERLEY_ROUTE.DUSTY_GATE.x, TAVERLEY_ROUTE.DUSTY_GATE.z, 1))) return false;
                    const key = s.sdk.getInventory().find(i => i.id === TAVERLEY_ROUTE.DUSTY_KEY_ID);
                    if (!key) throw Error('Dusty key (1590) required to unlock Taverley dragon gate');
                    for (let i = 0; i < 3 && !stop() && !behindDustyGate(pos()?.worldX ?? 9999, pos()?.worldZ ?? 0); i++) {
                        const gate = await locWhenShown(s, () => findNearLoc(s, TAVERLEY_ROUTE.DUSTY_GATE.id, /gate/i, TAVERLEY_ROUTE.DUSTY_GATE.x, TAVERLEY_ROUTE.DUSTY_GATE.z) ?? undefined);
                        if (!gate) {
                            await waitTicks(s, 1);
                            continue;
                        }
                        await s.bot.useItemOnLoc(key, gate);
                        await waitUntil(s, () => stop() || behindDustyGate(pos()?.worldX ?? 9999, pos()?.worldZ ?? 0), { timeoutTicks: 12 });
                    }
                    cur = pos();
                    if (!cur || !behindDustyGate(cur.worldX, cur.worldZ)) return false;
                    if (goal.x < 2880) {
                        for (const wp of TAVERLEY_ROUTE.BLACK_CORRIDOR) {
                            if (!(await ground(wp.x, wp.z, 4))) return false;
                        }
                    }
                }
                return ground(goal.x, goal.z, tol);
            }
            if (inDungeon(cur.worldX, cur.worldZ)) {
                if (behindDustyGate(cur.worldX, cur.worldZ)) {
                    if (cur.worldX < 2880) {
                        for (const wp of [...TAVERLEY_ROUTE.BLACK_CORRIDOR].reverse()) {
                            if (!(await ground(wp.x, wp.z, 4))) return false;
                        }
                    }
                    if (!(await ground(TAVERLEY_ROUTE.DUSTY_GATE.x - 1, TAVERLEY_ROUTE.DUSTY_GATE.z, 2))) return false;
                    for (let i = 0; i < 3 && !stop() && behindDustyGate(pos()?.worldX ?? 0, pos()?.worldZ ?? 0); i++) {
                        const gate = await locWhenShown(s, () => findNearLoc(s, TAVERLEY_ROUTE.DUSTY_GATE.id, /gate/i, TAVERLEY_ROUTE.DUSTY_GATE.x, TAVERLEY_ROUTE.DUSTY_GATE.z) ?? undefined);
                        if (!gate) {
                            await waitTicks(s, 1);
                            continue;
                        }
                        await s.bot.interactLoc(gate, /open/i);
                        await waitUntil(s, () => stop() || !behindDustyGate(pos()?.worldX ?? 0, pos()?.worldZ ?? 0), { timeoutTicks: 12 });
                    }
                    cur = pos();
                    if (!cur || behindDustyGate(cur.worldX, cur.worldZ)) return false;
                }
                if (cur.worldX >= 2905) {
                    for (const wp of [...TAVERLEY_ROUTE.GATE_CORRIDOR].reverse()) {
                        if (!(await ground(wp.x, wp.z, 4))) return false;
                    }
                }
                if (!(await ground(TAVERLEY_ROUTE.LADDER_UP.x, TAVERLEY_ROUTE.LADDER_UP.z, 2))) return false;
                for (let i = 0; i < 3 && !stop() && inDungeon(pos()?.worldX ?? 0, pos()?.worldZ ?? 9999); i++) {
                    const ladder = findNearLoc(s, TAVERLEY_ROUTE.LADDER_UP.id, /ladder/i, TAVERLEY_ROUTE.LADDER_UP.x, TAVERLEY_ROUTE.LADDER_UP.z);
                    if (!ladder) {
                        await waitTicks(s, 1);
                        continue;
                    }
                    await s.bot.interactLoc(ladder, /climb-up/i);
                    await waitUntil(s, () => stop() || !inDungeon(pos()?.worldX ?? 0, pos()?.worldZ ?? 9999), { timeoutTicks: 10 });
                }
                cur = pos();
                if (!cur || inDungeon(cur.worldX, cur.worldZ)) return false;
            }
            return ground(goal.x, goal.z, tol);
        },
    };
}

export const CONFIGS: Record<
    string,
    {
        npc: RegExp;
        spot: { x: number; z: number };
        bankSpot: { x: number; z: number };
        drops: RegExp;
        gatherOnly?: boolean;
        requireTelegrab?: boolean;
        taverley?: boolean;
        // The Edgeville dungeon route (survivability.ts edgevilleRoute) or the Yanille town dungeon stairs.
        edgeville?: boolean;
        yanille?: boolean;
        dustyKey?: boolean;
        dragonShield?: boolean;
        // PLAIN_FOOD pieces that the run carries from the bank (combatFoodWanted).
        food?: number;
        // Proactive food floor between kills so multi-attacker spots re-bank before crowdDanger trips.
        resupplyFood?: number;
        prayer?: CombatPrayerFloor;
        reconcileLoadout?: boolean;
    }
> = {
    druid: {
        npc: /^chaos druid$/i,
        spot: { x: 2933, z: 9849 },
        bankSpot: { x: 2946, z: 3368 },
        drops: /(herb|snape grass|nature rune|law rune|air rune|vial of water|uncut |half of a key)/i,
        taverley: true,
    },
    // 11 chaos druids at 3104-3115,9925-9943, past the Edgeville dungeon's Wilderness gate (maps/m48_155.jm2); needs
    // ALLOW_WILDERNESS=1.
    edgeville_druid: {
        npc: /^chaos druid$/i,
        spot: { x: 3110, z: 9936 },
        bankSpot: { x: 3094, z: 3491 },
        drops: /(herb|snape grass|nature rune|law rune|air rune|^vial$|vial of water|limpwurt root|uncut |half of a key)/i,
        edgeville: true,
    },
    // 7 chaos druids at 2611-2616,9482-9488 under the Yanille town stairs (maps/m40_148.jm2), with no agility
    // obstacle between; the other 4 druids and the 9 chaos druid warriors stand behind the agility dungeon.
    yanille_druid: {
        npc: /^chaos druid$/i,
        spot: { x: 2613, z: 9485 },
        bankSpot: { x: 2613, z: 3092 },
        drops: /(herb|snape grass|nature rune|law rune|air rune|^vial$|vial of water|limpwurt root|uncut |half of a key)/i,
        yanille: true,
    },
    trooper: {
        npc: /^khazard trooper$/i,
        spot: { x: 2525, z: 3242 },
        bankSpot: { x: 2619, z: 3332 },
        drops: /$^/,
    },
    unicorn: {
        npc: /^unicorn$/i,
        spot: { x: 3087, z: 3452 },
        bankSpot: { x: 3092, z: 3496 },
        drops: /^unicorn horn$/i,
    },
    wizard: {
        npc: /^wizard$/i,
        spot: { x: 3110, z: 3162 },
        bankSpot: { x: 3092, z: 3243 },
        drops: /^water talisman$/i,
        // A Draynor bank trip costs about 100 ticks; the 6 tower wizards eat 13 lobsters in 107 kills at Attack,
        // Strength, Defence and Hitpoints 60. 20 food holds about 160 kills, beyond the 43-kill mean wait.
        food: 20,
    },
    // The 5 bearded (172; 2/128 fire & 2/128 water) and 2 young (174; 1/128) Dark Wizards at the Dark Wizards' Tower ground floor.
    dark_wizard: {
        npc: /^dark wizard$/i,
        spot: { x: 2908, z: 3334 },
        bankSpot: { x: 2946, z: 3368 },
        drops: /(fire talisman|water talisman)/i,
        food: 16,
        resupplyFood: 8,
        reconcileLoadout: true,
    },
    // The 7 East Ardougne market guards (ardougne_guard, id 32; 22 HP, respawnrate 100) by the Ardougne south bank.
    // guard.rs2 drops a body talisman on 3 of 128 kills: a strict account's own body runes.
    ardougne_guard: {
        npc: /^guard$/i,
        spot: { x: 2660, z: 3306 },
        bankSpot: { x: 2655, z: 3283 },
        drops: /^body talisman$/i,
        reconcileLoadout: true,
    },
    // The 8 guards (guard1, id 9) inside and outside the north gate of Falador, 20 tiles from the west bank. The category
    // guard gives them the drop table and the 22 HP of ardougne_guard.
    falador_guard: {
        npc: /^guard$/i,
        spot: { x: 2961, z: 3386 },
        bankSpot: { x: 2946, z: 3368 },
        drops: /^body talisman$/i,
        reconcileLoadout: true,
    },
    giant: {
        npc: /^(?:hill )?giant$/i,
        spot: { x: 2545, z: 3144 },
        bankSpot: { x: 2655, z: 3283 },
        // body talisman: a strict account's own body runes (giant.rs2 1 in 64).
        drops: /(big bones|limpwurt root|iron arrow|nature rune|cosmic rune|law rune|death rune|chaos rune|body talisman|uncut |herb|half of a key)/i,
        // The brain's giant row asks for 8 food (packages/brain/src/catalog.ts combatSurvivability).
        food: 8,
    },
    taverley_druid: {
        npc: /^chaos druid$/i,
        spot: { x: 2933, z: 9849 },
        bankSpot: { x: 2946, z: 3368 },
        drops: /(herb|snape grass|nature rune|law rune|air rune|vial of water|uncut |half of a key)/i,
        taverley: true,
    },
    taverley_black_knight: {
        npc: /^black knight$/i,
        spot: { x: 2939, z: 9812 },
        bankSpot: { x: 2946, z: 3368 },
        drops: /(cosmic rune|death rune|chaos rune|law rune|steel bar|mithril arrow|herb|half of a key)/i,
        taverley: true,
        // preflight.ts taverley_black_knight minFood.
        food: 10,
        // Black Knights kill an account of 74-84 Hitpoints when Protect from Melee is off. The prayer guard spends about
        // 40 points in 3000 ticks of fighting here.
        prayer: { enter: 25, leave: 10 },
    },
    taverley_scales: {
        npc: /$^/,
        spot: { x: 2906, z: 9802 },
        bankSpot: { x: 2946, z: 3368 },
        drops: /^blue dragon scale$/i,
        gatherOnly: true,
        taverley: true,
        dustyKey: true,
        dragonShield: true,
    },
    taverley_blue_dragon: {
        npc: /^blue dragon$/i,
        spot: { x: 2908, z: 9803 },
        bankSpot: { x: 2946, z: 3368 },
        drops: /(blue dragon scale|blue dragonhide|dragonhide|dragon bones|nature rune|water rune|rune dagger|adamant full helm|herb|half of a key|shield left half)/i,
        taverley: true,
        dustyKey: true,
        dragonShield: true,
    },
    taverley_black_dragon: {
        npc: /^black dragon$/i,
        spot: { x: 2832, z: 9825 },
        bankSpot: { x: 2946, z: 3368 },
        drops: /(black dragonhide|dragonhide|dragon bones|rune knife|blood rune|law rune|adamant platebody|rune longsword|adamant javelin|fire rune|half of a key|shield left half)/i,
        taverley: true,
        dustyKey: true,
        dragonShield: true,
    },
    taverley_giant: {
        npc: /^(?:hill |moss |ice )?giant$/i,
        spot: { x: 2906, z: 9792 },
        bankSpot: { x: 2946, z: 3368 },
        drops: /(big bones|limpwurt root|herb|nature rune|law rune|cosmic rune|uncut |half of a key)/i,
        taverley: true,
    },
    chaos_wine: {
        npc: /$^/,
        spot: { x: 2932, z: 3515 },
        bankSpot: { x: 2946, z: 3368 },
        drops: /^wine of zamorak$/i,
        gatherOnly: true,
        requireTelegrab: true,
    },
};

export async function ensureSurfaceGroundEntry(
    s: Pick<Session, 'sdk' | 'bot' | 'onTick' | 'tick'>,
    stop: () => boolean = () => false,
    timeoutTicks = 20,
): Promise<void> {
    const level = () => s.sdk.getState()?.player?.level ?? 0;
    if (level() === 0) return;
    const isShipHoldLadder = (l: any) => l.id === 273 || l.id === 287 || /ship'?s?\s*ladder/i.test(l.name ?? '');
    const locs = s.sdk.getState()?.nearbyLocs ?? [];
    const bs = s as unknown as BoatSession;
    const hasDeckPlank = locs.some((l: any) => /(gang)?plank/i.test(l.name ?? '') && (l.distance ?? 0) <= 20 && !BOARD_PLANK_IDS.has(l.id ?? -1));
    if (level() === 1 && hasDeckPlank && typeof bs.sdk.findNearbyLoc === 'function' && typeof bs.sdk.getDialog === 'function') {
        await disembark(bs, { stop, crossTicks: timeoutTicks });
    } else {
        const entry = (rank: number, l: any, opt: any) => ({ loc: l, opt, rank, distance: l.distance ?? 0 });
        const descent = locs
            .map((l: any) => {
                const opts = l.optionsWithIndex ?? [];
                if (/(gang)?plank/i.test(l.name ?? '') && !BOARD_PLANK_IDS.has(l.id ?? -1)) {
                    const cross = opts.find((o: any) => /^cross$/i.test(o.text));
                    if (cross) return entry(DISEMBARK_PLANK_IDS.has(l.id ?? -1) ? 0 : 1, l, cross);
                }
                if (isShipHoldLadder(l)) return null;
                const down = opts.find((o: any) => /^(?:climb|walk)-?down$/i.test(o.text));
                return down ? entry(2, l, down) : null;
            })
            .filter((cand): cand is NonNullable<typeof cand> => !!cand && cand.distance <= 20)
            .sort((a, b) => a.rank - b.rank || a.distance - b.distance)[0];
        if (descent) {
            await s.bot.interactLoc(descent.loc, descent.opt.opIndex);
            await waitUntil(s as Session, () => stop() || level() === 0, { timeoutTicks });
        }
    }
    const p = s.sdk.getState()?.player;
    // No stairs or ladder down within 20 tiles (the Camelot Castle chapel floor): the world router knows the way down.
    if (level() !== 0 && !stop() && p && p.worldZ < 6400) {
        await combatWalkTargetPersist(s as unknown as CombatSession, { x: p.worldX, z: p.worldZ, level: 0 }, 2, to => combatApproach(s as unknown as CombatSession, to, stop));
    }
    const remaining = level();
    if (remaining !== 0) {
        throw Error(`combat prerequisite: surface entry requires level 0 (level !== 0: at level ${remaining})`);
    }
}

/**
 * Compute shortfall runes to withdraw from bank for a single return Falador Teleport cast from an underground
 * gather spot (e.g. Taverley Blue dragon scales), or `null` if Magic < 37, pack lacks room, or bank lacks runes.
 */
export function planCombatReturnTeleportRunes(
    worn: readonly { id: number }[],
    bank: readonly { id: number; count: number }[],
    inv: readonly { id: number; count: number }[],
    magicLevel: number,
    spell: 'falador',
): { id: number; amount: number }[] | null {
    if (spell !== 'falador' || magicLevel < 37) return null;
    const hasAirStaff = worn.some(i => i.id === 1381 || i.id === 1397 || i.id === 1405);
    const hasWaterStaff = worn.some(i => i.id === 1383 || i.id === 1395 || i.id === 1403);
    const reqs: { id: number; amount: number }[] = [{ id: 563, amount: 1 }];
    if (!hasAirStaff) reqs.push({ id: 556, amount: 3 });
    if (!hasWaterStaff) reqs.push({ id: 555, amount: 1 });
    const needed: { id: number; amount: number }[] = [];
    let newSlots = 0;
    for (const r of reqs) {
        const haveInv = countById(inv, r.id);
        const short = Math.max(0, r.amount - haveInv);
        if (short <= 0) continue;
        if (countById(bank, r.id) < short) return null;
        if (haveInv === 0) newSlots++;
        needed.push({ id: r.id, amount: short });
    }
    if (28 - inv.length < newSlots) return null;
    return needed;
}

async function prepareGenericCombatBankExtras(
    s: CombatSession,
    targetConf: { dragonShield?: boolean; dustyKey?: boolean; requireTelegrab?: boolean; yanille?: boolean },
    returnTeleport?: 'falador',
): Promise<{ equipShield: boolean }> {
    const worn = s.sdk.getState()?.equipment ?? [];
    const needShield = !!targetConf.dragonShield && !worn.some(i => i.id === TAVERLEY_ROUTE.ANTI_DRAGON_SHIELD_ID);
    const batchReqs: { id: number; amount: number }[] = [];
    if (targetConf.yanille && !s.sdk.getInventory().some(i => i.id === LOCKPICK_ID)) {
        batchReqs.push({ id: LOCKPICK_ID, amount: 1 });
    }
    if (needShield && !s.sdk.getInventory().some(i => i.id === TAVERLEY_ROUTE.ANTI_DRAGON_SHIELD_ID)) {
        batchReqs.push({ id: TAVERLEY_ROUTE.ANTI_DRAGON_SHIELD_ID, amount: 1 });
    }
    if (targetConf.dustyKey && !s.sdk.getInventory().some(i => i.id === TAVERLEY_ROUTE.DUSTY_KEY_ID)) {
        batchReqs.push({ id: TAVERLEY_ROUTE.DUSTY_KEY_ID, amount: 1 });
    }
    const hasAirStaff = worn.some(i => i.id === 1381 || i.id === 1397 || i.id === 1405);
    if (targetConf.requireTelegrab) {
        if (countItems(s as Session, /^law rune$/i) < 10) batchReqs.push({ id: 563, amount: 25 });
        if (!hasAirStaff && countItems(s as Session, /^air rune$/i) < 10) batchReqs.push({ id: 556, amount: 25 });
    }
    if (returnTeleport === 'falador') {
        const bankItems = s.sdk.getState()?.bank?.items ?? s.bankObservation?.()?.items ?? [];
        const teleReqs = planCombatReturnTeleportRunes(
            worn,
            bankItems,
            s.sdk.getInventory(),
            s.sdk.getSkill('Magic')?.baseLevel ?? 1,
            'falador',
        );
        if (teleReqs) {
            for (const r of teleReqs) {
                const existing = batchReqs.find(b => b.id === r.id);
                if (existing) existing.amount += r.amount;
                else batchReqs.push(r);
            }
        }
    }
    if (batchReqs.length) {
        await withdrawFastOrBot(s, batchReqs, { timeoutTicks: 6 });
    }
    if (needShield && !s.sdk.getInventory().some(i => i.id === TAVERLEY_ROUTE.ANTI_DRAGON_SHIELD_ID)) {
        await waitTicks(s, 1);
        if (!s.sdk.getInventory().some(i => i.id === TAVERLEY_ROUTE.ANTI_DRAGON_SHIELD_ID)) {
            throw Error('Anti-dragon shield (1540) required');
        }
    }
    if (targetConf.dustyKey && !s.sdk.getInventory().some(i => i.id === TAVERLEY_ROUTE.DUSTY_KEY_ID)) {
        throw Error('Dusty key (1590) required');
    }
    if (targetConf.yanille && !s.sdk.getInventory().some(i => i.id === LOCKPICK_ID)) {
        throw Error('Lockpick (1523) required for the Yanille druid room door');
    }
    if (targetConf.requireTelegrab) {
        const hasLaw = s.sdk.getInventory().some(i => i.id === 563);
        const hasAir = hasAirStaff || s.sdk.getInventory().some(i => i.id === 556);
        if (!hasLaw || !hasAir) throw Error('Law and Air runes required for Telekinetic Grab');
    }
    return { equipShield: needShield };
}

const COMBAT_SURFACE_WAYPOINTS: readonly { readonly a: { x: number; z: number }; readonly b: { x: number; z: number }; readonly via: readonly PathPoint[] }[] = [
    // Taverley (Falador West Bank <-> Taverley Dungeon ladder)
    { a: { x: 2946, z: 3368 }, b: { x: 2884, z: 3397 }, via: [{ x: 2918, z: 3380, tol: 4 }] },
    // Edgeville Bank <-> Unicorns
    { a: { x: 3092, z: 3496 }, b: { x: 3087, z: 3452 }, via: [{ x: 3089, z: 3474, tol: 4 }] },
    // Draynor Bank <-> Wizards' Tower
    { a: { x: 3092, z: 3243 }, b: { x: 3110, z: 3162 }, via: [{ x: 3104, z: 3214, tol: 4 }, { x: 3106, z: 3186, tol: 4 }] },
    // Ardougne North Bank <-> Khazard Battlefield
    { a: { x: 2619, z: 3332 }, b: { x: 2525, z: 3242 }, via: [{ x: 2588, z: 3305, tol: 5 }, { x: 2556, z: 3272, tol: 5 }] },
    // Ardougne South Bank <-> West Hill Giants
    { a: { x: 2655, z: 3283 }, b: { x: 2545, z: 3144 }, via: [{ x: 2624, z: 3255, tol: 5 }, { x: 2592, z: 3220, tol: 5 }, { x: 2566, z: 3180, tol: 5 }] },
];

async function localSurfaceWalker(s: CombatSession): Promise<PathDeps> {
    const walker = await sessionWalker(s as Session);
    // Keep short <=48t segments strictly local so route-service RPC stalls do not stall camp/bank loops.
    return { ...walker, planAsync: undefined };
}

function surfaceWaypointsFor(from: { x: number; z: number }, to: { x: number; z: number }, tol: number): PathPoint[] | undefined {
    const near = (p: { x: number; z: number }, q: { x: number; z: number }) => Math.max(Math.abs(p.x - q.x), Math.abs(p.z - q.z)) <= 18;
    for (const entry of COMBAT_SURFACE_WAYPOINTS) {
        if (near(from, entry.a) && near(to, entry.b)) return [...entry.via, { x: to.x, z: to.z, tol }];
        if (near(from, entry.b) && near(to, entry.a)) return [...[...entry.via].reverse(), { x: to.x, z: to.z, tol }];
    }
    return undefined;
}

// A combat run that starts upstairs (a floor-1 altar such as the Camelot Castle chapel, or a logout in a castle) walks
// down with the world router first: the combat walkers and the Edgeville crossing walk only on the ground floor.
export async function combatDescend(s: CombatSession, stop: () => boolean = () => false): Promise<void> {
    const p = s.sdk.getState()?.player;
    if (!p || p.level === 0 || p.worldZ >= 6400 || stop()) return;
    const down = await combatWalkTargetPersist(s, { x: p.worldX, z: p.worldZ, level: 0 }, 2, to => combatApproach(s, to, stop));
    if (stop()) return;
    const after = s.sdk.getState()?.player;
    if (after && after.level !== 0) {
        throw Error(`combat travel aborted: level !== 0 (${after.level}) after the walk down from ${p.worldX},${p.worldZ}: ${down.ok ? 'floor unchanged' : down.detail ?? down.reason ?? 'no route'}`);
    }
    console.log(`COMBAT_DESCEND ${JSON.stringify({ from: { x: p.worldX, z: p.worldZ, level: p.level }, at: after && { x: after.worldX, z: after.worldZ, level: after.level } })}`);
}

/**
 * The tick budget of one walk inside a fight site (a respawn stand, a target behind a door): a 15-tile walk around a
 * wall in about 3 ticks a tile. A stand tile that the walker cannot reach otherwise held the fight for the walker's
 * 500-tick budget (fighter:wizard seed 9: 934 ticks at 3107,3160 with free wizards in reach).
 */
export function fightSiteWalkTicks(from: { x: number; z: number } | undefined, to: { x: number; z: number }): number {
    const d = from ? Math.max(Math.abs(from.x - to.x), Math.abs(from.z - to.z)) : 15;
    return 10 + 3 * Math.min(d, 20);
}

// Bound a motionless attempt, not the path length. After a rejected click there must still be
// time for the picker to try another side or opponent before the 25-tick session stand guard.
export function stalledApproach(tick: () => number, player: () => { worldX: number; worldZ: number; level: number } | null | undefined) {
    let from = tick();
    const last = player();
    let x = last?.worldX, z = last?.worldZ, level = last?.level;
    return () => {
        const p = player();
        if (!p || p.worldX !== x || p.worldZ !== z || p.level !== level) {
            from = tick();
            x = p?.worldX;
            z = p?.worldZ;
            level = p?.level;
        }
        return tick() - from >= 6;
    };
}

async function combatGroundWalk(
    s: CombatSession,
    x: number,
    z: number,
    tol: number,
    travelStop: () => boolean,
    addWalkTicks: (dt: number) => void,
    logWalkFail = false,
    // A walk inside the fight site: one try with this budget (fightSiteWalkTicks).
    siteTicks?: number,
): Promise<boolean> {
    const pos = () => s.sdk.getState()?.player;
    const a = s.tick();
    const stalled = siteTicks !== undefined && stalledApproach(() => s.tick(), pos);
    const stop = () => travelStop() || (stalled && stalled());
    for (let i = 0; i < (siteTicks !== undefined ? 1 : 3) && !stop(); i++) {
        if (pos()?.level !== 0) await combatDescend(s, travelStop);
        const p = pos();
        if (p && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= tol) break;
        const via = p && p.level === 0 ? surfaceWaypointsFor({ x: p.worldX, z: p.worldZ }, { x, z }, tol) : undefined;
        if (via) {
            const localRes = await walkPath(await localSurfaceWalker(s), via, { stop, maxTicks: siteTicks ?? 300 });
            if (stop()) break;
            if (localRes.ok) {
                const afterLocal = pos();
                if (afterLocal && Math.max(Math.abs(afterLocal.worldX - x), Math.abs(afterLocal.worldZ - z)) <= tol) break;
            }
        }
        if (p && (needsLongSurfaceWalk({ x: p.worldX, z: p.worldZ, level: p.level }, { x, z }) || needsRoutedClimb({ x: p.worldX, z: p.worldZ, level: p.level }, { x, z }))) {
            const longWalk = await combatWalkTargetPersist(s, { x, z, level: 0 }, 3, to => combatApproach(s, to, travelStop));
            if (travelStop()) break;
            const after = pos();
            if (after && Math.max(Math.abs(after.worldX - x), Math.abs(after.worldZ - z)) <= tol) break;
            if (!longWalk.ok) console.log(`LONG_WALK fail ${longWalk.detail ?? longWalk.reason ?? 'unknown'}`);
        }
        const cur = pos();
        const dist = cur ? Math.max(Math.abs(cur.worldX - x), Math.abs(cur.worldZ - z)) : Infinity;
        const walker = dist <= 48 ? await localSurfaceWalker(s) : await sessionWalker(s as Session);
        const r = await walkPath(walker, [{ x, z, tol }], { stop, maxTicks: siteTicks ?? 500 });
        if (!r.ok) {
            if (logWalkFail) console.log(`WALK fail ${r.detail} ticks=${r.ticks}`);
            await waitTicks(s, 1);
        }
    }
    addWalkTicks(s.tick() - a);
    const p = pos();
    return !!p && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= tol;
}

function combatTotalXp(s: CombatSession): number {
    let total = 0;
    for (const name of ['Hitpoints', 'Attack', 'Strength', 'Defence', 'Ranged', 'Magic']) {
        total += s.sdk.getSkill(name)?.experience ?? 0;
    }
    return total;
}

/**
 * True when an open level-up message holds the fight: a chat modal stops the player's interaction
 * (Player.canAccess, processInteraction) until it closes, so no swing lands while it shows. The prayer flicker and the
 * cooldown weave skip a tick with an open dialog. The input must be free (no p_delay) for the attack to go through.
 */
export function levelUpHoldsFight(s: { tick: () => number; direct?: unknown }, st: unknown): boolean {
    return typeof s.direct === 'function' && isLevelUpDialog(st) && !isInputDelayed(s);
}

async function engageGenericCombatTarget(
    s: CombatSession,
    monster: NonNullable<ReturnType<CombatSession['sdk']['getState']>>['nearbyNpcs'][number],
    ctx: {
        targetKey: string;
        selfSlot: number | undefined;
        foodWant: number;
        prayerFloor: CombatPrayerFloor | undefined;
        hp: () => number;
        maxHp: () => number;
        prayer: () => number;
        over: () => boolean;
        stopCheck: () => boolean;
        lifeDied: () => boolean;
        potions: ReturnType<typeof createCombatPotions> | undefined;
        admissionGuard: ReturnType<typeof createCombatAdmissionGuard> | undefined;
        swingTracker: ReturnType<typeof createCombatSwingTracker>;
        prayerFlicker: ReturnType<typeof createPvmPrayerFlicker>;
        cooldownState: { lastPotTick: number; lastBuryTick: number };
        allowBury: boolean;
        drops: RegExp;
        includeGlobalLoot: boolean;
        ignoreLootIds?: ReadonlySet<number>;
        onlyLoot?: (id: number) => boolean;
        /** strikeOnSight sent the attack already, in the tick callback that showed the target. */
        sent?: boolean;
        refused: ReturnType<typeof combatTargetPicker>['refused'];
    },
): Promise<{ dead: boolean; leaveFight: boolean; missed?: boolean }> {
    const startXp = combatTotalXp(s);
    const refusalCursor = attackMessageCursor(s.sdk.getState()?.gameMessages ?? []);
    const a = ctx.sent ? { success: true, engaged: false } : await attackNpcNonBlocking(s, monster, {
        xp: () => combatTotalXp(s),
        stop: () => ctx.over() || ctx.stopCheck() || ctx.lifeDied(),
    });
    if (!a.success) {
        await waitTicks(s, 1);
        return { dead: false, leaveFight: false, missed: true };
    }
    const attackOp = findAttackOp(monster);
    const attackRef = attackOp !== undefined ? { npcIndex: monster.index, optionIndex: attackOp } : undefined;
    const budget = new TickInputBudget(() => s.tick());
    const began = s.tick();
    const stalled = stalledApproach(() => s.tick(), () => s.sdk.getState()?.player);
    let engaged = a.engaged;
    let idleTicks = 0;
    let dead = false;
    let leaveFight = false;
    while (!ctx.over() && !ctx.stopCheck() && !ctx.lifeDied() && s.tick() - began < 100) {
        ctx.swingTracker.observe();
        const st = s.sdk.getState();
        const npc = st?.nearbyNpcs.find(n => n.index === monster.index);
        if (npc && ((st?.player?.combat?.targetType === 'npc' && st.player.combat.targetIndex === monster.index) || npc.inCombat)) engaged = true;
        const outcome = combatTargetFinished(st, monster.index, ctx.selfSlot, idleTicks, 2);
        if (outcome.done) {
            dead = outcome.dead;
            break;
        }
        const xpGain = combatTotalXp(s) > startXp;
        if (xpGain && npc && npc.hp === 0) {
            dead = true;
            break;
        }
        const refusal = xpGain ? null : ctx.refused(monster.index, refusalCursor);
        if (refusal) {
            // The fight of another player keeps the target `inCombat`, so the idle count below never ends this wait.
            clearPendingPostDelayAction(s);
            if (refusal.kind === 'recover') return { dead: false, leaveFight: false, missed: true };
            // Recheck the stop and safety limits on each tick if the combat window is still open.
            const ticks = refusal.kind === 'wait' ? refusal.ticks : 1;
            for (let i = 0; i < ticks && !ctx.over() && !ctx.stopCheck() && !ctx.lifeDied(); i++) {
                await waitTicks(s, 1);
                const danger = ctx.admissionGuard?.tick(s.tick());
                if (danger) {
                    const end = ctx.admissionGuard!.left(danger);
                    if (end) throw Error(end);
                    return { dead: false, leaveFight: true };
                }
                if (s.sdk.getState()?.player?.combat?.inCombat) break;
            }
            return { dead: false, leaveFight: false };
        }
        if (
            (ctx.foodWant > 0 && combatOutOfFood(ctx.hp(), ctx.maxHp(), combatFoodFor(s)))
            || combatPrayerShort(ctx.targetKey, ctx.prayer(), ctx.prayerFloor, 'leave')
        ) {
            break;
        }
        const active = !!st?.player?.combat?.inCombat || !!npc?.inCombat;
        if (!active && !engaged && !xpGain && stalled()) {
            idleTicks = 2;
            break;
        }
        if (active) idleTicks = 0;
        else if (engaged || ((npc?.distance ?? 99) <= 2 && s.tick() - began >= 2) || s.tick() - began >= 15) idleTicks++;

        const canReAttackMonster = () => !ctx.over() && !ctx.stopCheck() && !dead && !leaveFight;
        if (hasComboKarambwan(s.sdk.getInventory())) {
            await sustainCombatTick(s, {
                foodIds: PLAIN_FOOD,
                eatAt: defaultEatAt(ctx.maxHp() || 10),
                reAttack: attackRef,
                canReAttack: canReAttackMonster,
                tracker: ctx.swingTracker,
                budget,
                allowNormalFood: false,
            });
        }
        if (
            ctx.potions
            && st?.player?.combat.targetType === 'npc'
            && st.player.combat.targetIndex === monster.index
            && (ctx.swingTracker.lastSwingTick() < 0 || ctx.swingTracker.cooldownRemaining() >= 2)
        ) {
            await pollPotionsWithinBudget(ctx.potions, budget, monster);
        }
        if (!ctx.over() && !ctx.stopCheck() && npc && attackRef && levelUpHoldsFight(s, st) && budget.consume(1)) {
            // The attack closes the message (OpNpcHandler clearPendingAction) and keeps the fight on this target.
            await s.direct({ type: 'interactNpc', ...attackRef, reason: 'SDK' });
        }
        if (!ctx.over() && !ctx.stopCheck() && npc) {
            await ctx.prayerFlicker.tick(true, attackRef, budget);
            await weaveCooldownTick(s, {
                target: attackRef,
                canReAttack: canReAttackMonster,
                tracker: ctx.swingTracker,
                budget,
                allowBury: ctx.allowBury,
                allowBoostPotions: !ctx.potions,
                allowLoot: s.sdk.getInventory().length < 27,
                lootFilter: g =>
                    !ctx.ignoreLootIds?.has(g.id)
                    && (!ctx.onlyLoot || ctx.onlyLoot(g.id))
                    && (ctx.drops.test(g.name) || (ctx.includeGlobalLoot && GLOBAL_COMBAT_LOOT_IDS.has(g.id))),
                maxLootDistance: 0,
                cooldownState: ctx.cooldownState,
            });
        }
        const danger = ctx.admissionGuard?.tick(s.tick());
        if (danger) {
            const end = ctx.admissionGuard!.left(danger);
            if (end) {
                clearPendingPostDelayAction(s);
                throw Error(end);
            }
            leaveFight = true;
            break;
        }
        await waitTicks(s, 1);
    }
    clearPendingPostDelayAction(s);
    return { dead, leaveFight, missed: !dead && !leaveFight && idleTicks >= 2 && combatTotalXp(s) === startXp };
}

export async function runGenericCombatSession(
    ownedSession: CombatSession,
    opts: {
        target: string;
        cap: number;
        maximum?: number;
        untilItemName?: string;
        env?: Record<string, string | undefined>;
        stop?: () => boolean;
        // End the hunt on a confirmed pickup, keeping the normal bank return
        // and kill-count receipt. The caller verifies the resulting supplies.
        returnAfterLoot?: () => boolean;
        // The reason of the session stop (openBot onStop): `died`, or `fled at low hitpoints: ...` from the flee guard.
        stopReason?: () => string | undefined;
        // Replaces the travel to a tile (tests).
        walk?: (x: number, z: number, tol: number, stop: () => boolean) => Promise<boolean>;
        // Overrides prayer-guard protection only while standing at the combat spot.
        protectIndex?: number;
        includeGlobalLoot?: boolean;
        ignoreLootIds?: readonly number[];
        /** The only drops of the target's list that the run takes. */
        onlyLoot?: (id: number) => boolean;
        /** Optional standard spell cast when returning to bank from underground (e.g. 'falador' for Taverley scales). */
        returnTeleport?: 'falador';
        /** False: a run with a `maximum` or potions ends where the hunt ends, and the caller travels on. */
        finalBank?: boolean;
    },
): Promise<{ ok: boolean; kills: number; itemsLooted: number; bankTrips: number; walkTicks: number; detail: string; untilHeld?: boolean }> {
    const TARGET_KEY = opts.target.toLowerCase();
    const CAP = opts.cap;
    const maximum = opts.maximum;
    const env = opts.env ?? {};
    const prayerGoal = prayerGoalFromEnv(env);
    try {
        validateUntilDrops(opts.untilItemName, TARGET_KEY, conf0Drops(TARGET_KEY));
    } catch (e) {
        return { ok: false, kills: 0, itemsLooted: 0, bankTrips: 0, walkTicks: 0, detail: combatFailDetail(e) };
    }
    const potionPolicy = combatPotionPolicy(env);
    if ((potionPolicy || maximum !== undefined) && CAP <= 200) throw Error('finite combat job reserves200ticks for owned bank return');
    const alch = combatAlchPolicy(env);
    const telegrab = telegrabPolicy(env);
    const bankPack = env.BANK_PACK === '1';
    const dungeonGiant = TARGET_KEY === 'giant' && (maximum !== undefined || !!potionPolicy || !!alch || !!telegrab);
    const targetConf = CONFIGS[TARGET_KEY] ?? CONFIGS.druid!;
    const effectiveTelegrab = telegrab ?? (targetConf.requireTelegrab ? { maximum: maximum ?? 50, cap: CAP } : undefined);
    const baseConf = dungeonGiant
        ? { ...targetConf, spot: { x: 3117, z: 9850 }, bankSpot: { x: 3092, z: 3496 }, drops: DUNGEON_GIANT_DROPS }
        : targetConf;
    const conf = alch?.route ? { ...baseConf, spot: alch.route.site, bankSpot: alch.route.bank } : baseConf;
    const wantLoadout = !effectiveTelegrab && (!!targetConf.reconcileLoadout || env.RECONCILE_LOADOUT === '1');
    let untilTargets: ReturnType<typeof parseUntilTargets>;
    try {
        validateUntilDrops(opts.untilItemName, TARGET_KEY, conf.drops);
        untilTargets = parseUntilTargets(opts.untilItemName);
    } catch (e) {
        return { ok: false, kills: 0, itemsLooted: 0, bankTrips: 0, walkTicks: 0, detail: combatFailDetail(e) };
    }
    const untilItem = untilTargets?.pattern;
    const allowWild = env.ALLOW_WILDERNESS === '1';
    if (!allowWild && !dungeonGiant && !isNonWildernessGatherGoal(conf.spot.x, conf.spot.z)) {
        throw Error(`Wilderness destination forbidden for ${TARGET_KEY}`);
    }
    const stopCheck = () => !!opts.stop?.();
    const dungeonTravel =
        dungeonGiant && !alch?.route
            ? createEdgevilleTravel(ownedSession)
            : targetConf.edgeville && !alch?.route
                ? createEdgevilleTravel(ownedSession, allowWild)
                : targetConf.yanille && !alch?.route
                    ? createYanilleTravel()
                    : targetConf.taverley && !alch?.route
                        ? createTaverleyTravel()
                        : undefined;
    const cleanupScope = potionPolicy || maximum !== undefined ? combatPotionSession(ownedSession, stopCheck, CAP) : undefined;
    const s = cleanupScope ?? ownedSession;
    const stopEnd = () => combatStopEnd(opts.stopReason?.());
    const stallWords = () => combatStallWords(opts.stopReason?.());
    const lifeDied = combatLifeWatch(ownedSession, cleanupScope);
    const runEnd = () => (lifeDied() ? 'died' : undefined) ?? stopEnd();
    const foodWant = combatFoodWanted(targetConf);
    let foodless = false;
    // The survival check of each fight (admission.ts). A run that only picks up items, or takes them by Telekinetic
    // Grab, does not fight.
    const includeGlobalLoot = opts.includeGlobalLoot ?? (!targetConf.gatherOnly && !untilTargets);
    const lootDrops = untilTargets ? untilTargets.pattern : conf.drops;
    const ignoreLootIds = opts.ignoreLootIds?.length ? new Set(opts.ignoreLootIds) : undefined;
    const admissionGuard = targetConf.gatherOnly || effectiveTelegrab ? undefined : createCombatAdmissionGuard(s, TARGET_KEY, genericCombatNpcIds(TARGET_KEY));
    let justBanked = false;
    let combatRecovery: (() => Promise<string | undefined>) | undefined;
    let kills = 0;
    let itemsLooted = 0;
    let bankTrips = 0;
    let walkTicks = 0;
    let capped = false;
    try {
        const pos = () => s.sdk.getState()?.player;
        await combatDescend(s, stopCheck);
        const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
        const maxHp = () => s.sdk.getSkill('Hitpoints')?.baseLevel ?? 0;
        const prayer = () => s.sdk.getSkill('Prayer')?.level ?? 0;
        const t0 = s.tick();
        const used = () => s.tick() - t0;
        let recoveringPotions = false;
        const over = () => used() >= (cleanupScope && !recoveringPotions ? CAP - 200 : CAP);
        const potions = potionPolicy ? createCombatPotions(s, potionPolicy, ['Attack', 'Strength', 'Defence', 'Hitpoints'], () => over() || stopCheck()) : undefined;
        const loot = createCombatLoot(
            s,
            effectiveTelegrab ? { ...effectiveTelegrab, stop: () => over() || stopCheck() } : undefined,
            alch ? { ...alch, stop: () => over() || stopCheck() } : undefined,
        );
        const counters = () => `kills=${kills} looted=${itemsLooted} bankTrips=${bankTrips} walkTicks=${walkTicks} hp=${hp()}`;
        const travelStop = () => over() || (!recoveringPotions && stopCheck());
        const ground = (x: number, z: number, tol = 2): Promise<boolean> =>
            combatGroundWalk(s, x, z, tol, travelStop, dt => {
                walkTicks += dt;
            });
        const siteWalk = (x: number, z: number, tol: number): Promise<boolean> => {
            if (opts.walk) return opts.walk(x, z, tol, travelStop);
            const p = pos();
            return combatGroundWalk(s, x, z, tol, travelStop, dt => {
                walkTicks += dt;
            }, false, fightSiteWalkTicks(p ? { x: p.worldX, z: p.worldZ } : undefined, { x, z }));
        };
        const walk = async (x: number, z: number, tol = 2) =>
            opts.walk
                ? opts.walk(x, z, tol, travelStop)
                : dungeonTravel
                  ? dungeonTravel.walk(s, TARGET_KEY as 'druid' | 'giant', { x, z, level: 0 }, ground, travelStop, tol)
                  : ground(x, z, tol);
        const needsBankPrep = () => {
            const inv = s.sdk.getInventory();
            const worn = s.sdk.getState()?.equipment ?? [];
            if (targetConf.dragonShield && !worn.some(i => i.id === TAVERLEY_ROUTE.ANTI_DRAGON_SHIELD_ID)) return true;
            if (targetConf.dustyKey && !inv.some(i => i.id === TAVERLEY_ROUTE.DUSTY_KEY_ID)) return true;
            if (targetConf.yanille && !inv.some(i => i.id === LOCKPICK_ID)) return true;
            if (targetConf.requireTelegrab) {
                const hasLaw = inv.some(i => i.id === 563);
                const hasAir = inv.some(i => i.id === 556) || worn.some(i => i.id === 1381 || i.id === 1397 || i.id === 1405);
                if (!hasLaw || !hasAir) return true;
            }
            return false;
        };
        const swingTracker = createCombatSwingTracker(s);
        // Each tick's NPCs, for the respawn wait of a loop with no target (npc-spot.ts).
        const respawns = watchNpcRespawns(s, genericCombatNpcIds(TARGET_KEY));
        // The fight ticks by cause (swing-gaps.ts): the FIGHT_TICKS line splits the ledger's `combat` idle. A bank trip is
        // no fight tick (`away`), also the part of it inside the fight site.
        let banking = 0;
        const fightTicks = watchFightTicks(s, {
            ids: genericCombatNpcIds(TARGET_KEY),
            speed: () => swingTracker.weaponSpeed(),
            sender: ownedSession,
            away: () => {
                if (banking > 0) return true;
                const p = pos();
                return !p || Math.max(Math.abs(p.worldX - conf.spot.x), Math.abs(p.worldZ - conf.spot.z)) > 15;
            },
        });
        const failedStands = new Set<string>();
        const prayerFlicker = createPvmPrayerFlicker(s, {
            protectIndex: targetConf.prayer ? 14 : undefined,
            style: 'melee',
            mode: '1t',
            includeDefence: !!targetConf.prayer,
            holdExternalGuard: !!targetConf.prayer,
            tracker: swingTracker,
            paused: () => !!potions,
        });
        const cooldownState = { lastPotTick: -10, lastBuryTick: -10 };
        const allowBury = env.BURY_BONES === '1' || !conf.drops.test('Big bones');
        const until = createUntilTracker(s, untilTargets);
        // The open-board weapon (open-board-kit.ts): a bow once every melee board is complete and Ranged is open. A bow
        // run reconciles its loadout at each bank even for a target with no loadout of its own, so the bank refills the
        // quiver; with no arrows left anywhere the run goes back to melee.
        const gearStock = (bankItems?: readonly { id: number; count: number }[]) =>
            [...(bankItems ?? []), ...s.sdk.getInventory(), ...(s.sdk.getState()?.equipment ?? [])].map(i => ({ id: i.id, count: i.count }));
        const pickLoadoutStyle = (bankItems?: readonly { id: number; count: number }[]) =>
            effectiveTelegrab ? ('melee' as const)
                : asksForBow(env) && openRangedKit(gearStock(bankItems), readSkillLevels(n => s.sdk.getSkill(n))) ? ('ranged' as const)
                : openBoardLoadoutStyle(gearStock(bankItems), readSkillLevels(n => s.sdk.getSkill(n)), undefined, n => s.sdk.getSkill(n)?.experience);
        const ammoMin = (bankItems?: readonly { id: number; count: number }[]) =>
            asksForBow(env) ? huntAmmoMin(gearStock(bankItems), readSkillLevels(n => s.sdk.getSkill(n))) : undefined;
        let loadoutStyle = pickLoadoutStyle(s.bankObservation?.()?.items);
        if (loadoutStyle === 'ranged') console.log(`OPEN_BOARD_KIT ${JSON.stringify({ style: loadoutStyle, target: TARGET_KEY, at: 'start' })}`);
        const loadoutOn = () => loadoutStyle === 'ranged'
            || combatLoadoutWanted({ asked: wantLoadout, target: TARGET_KEY, telegrab: !!effectiveTelegrab, equipment: s.sdk.getState()?.equipment ?? [] });
        // False when the tick cap stopped the walk to the bank (combatBankWalk): the loot stays in the pack.
        const bank = async (): Promise<boolean> => {
            banking++;
            try {
                return await bankTrip();
            } finally {
                banking--;
            }
        };
        const bankTrip = async (): Promise<boolean> => {
            await prayerFlicker.tick(false);
            if (opts.returnTeleport === 'falador' && (pos()?.worldZ ?? 0) >= 6400 && (s.sdk.getSkill('Magic')?.baseLevel ?? 1) >= 37) {
                const wornNow = s.sdk.getState()?.equipment ?? [];
                const invNow = s.sdk.getInventory();
                const hasAir = wornNow.some(i => i.id === 1381 || i.id === 1397 || i.id === 1405) || countById(invNow, 556) >= 3;
                const hasWater = wornNow.some(i => i.id === 1383 || i.id === 1395 || i.id === 1403) || countById(invNow, 555) >= 1;
                if (countById(invNow, 563) >= 1 && hasAir && hasWater) {
                    const comp = componentId('magic:falador_teleport');
                    const directFn = (s as { direct?: (cmd: unknown) => Promise<{ success?: boolean } | undefined> }).direct;
                    const clickFn = (s.sdk as { sendClickComponent?: (c: number) => Promise<{ success?: boolean }> }).sendClickComponent;
                    if (typeof directFn === 'function') await directFn({ type: 'clickComponent', componentId: comp, reason: 'SDK' }).catch(() => undefined);
                    else if (typeof clickFn === 'function') await clickFn(comp).catch(() => undefined);
                    await waitUntil(s, () => (pos()?.worldZ ?? 9999) < 6400 || over() || stopCheck() || lifeDied(), { timeoutTicks: 8 });
                }
            }
            if (!(await combatBankWalk(() => walk(conf.bankSpot.x, conf.bankSpot.z, 4), () => !recoveringPotions && over()))) {
                capped = true;
                return false;
            }
            const globalDeposit = targetConf.gatherOnly ? [] : COMBAT_GLOBAL_DEPOSIT_IDS;
            await bankCombatLoot(s, conf.drops, [...(alch ? [995] : []), ...(potions?.depositIds ?? []), ...globalDeposit]);
            // An earlier job's items (a runecrafter's essence) otherwise fill the pack: combatPackFull.
            if (bankPack) await depositPack(s as Session, combatKit);
            // Each bank picks the weapon again from the bank's stock. A bow run that ends its arrows reconciles once more,
            // back to the melee weapon.
            const wasRanged = loadoutStyle === 'ranged';
            {
                const bankItems = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank?.items;
                if (bankItems) loadoutStyle = pickLoadoutStyle(bankItems);
                if (loadoutStyle === 'ranged' || wasRanged) console.log(`OPEN_BOARD_KIT ${JSON.stringify({ style: loadoutStyle, target: TARGET_KEY, at: 'bank' })}`);
            }
            let kitChanged = false;
            if (loadoutOn() || wasRanged) {
                kitChanged = (await reconcileCombatLoadout(s as Session, {
                    ...openBoardLoadoutOptions(loadoutStyle, 'all-melee', ammoMin(s.sdk.getState()?.bank?.items ?? s.bankObservation?.()?.items)),
                    bankOpen: true,
                    leaveBankOpen: true,
                    stop: travelStop,
                    strict: false,
                    label: `${TARGET_KEY} loadout`,
                })).weaponChanged;
                console.log(combatKitLine('bank', s.sdk.getState()?.equipment ?? []));
            }
            const wantReturnTele = opts.returnTeleport === 'falador'
                && !recoveringPotions
                && !(targetConf.gatherOnly && maximum !== undefined && itemsLooted >= maximum)
                ? 'falador'
                : undefined;
            const extras = await prepareGenericCombatBankExtras(s, targetConf, wantReturnTele);
            // A trip that leaves no food in the pack ends the run, unless the Hitpoints alone cover the fight. The final bank
            // return of the potion cleanup takes no food, because the run ends there.
            const fed = foodWant === 0 || recoveringPotions || (await withdrawCombatFood(s, admissionGuard ? admissionGuard.foodWant(foodWant) : foodWant)) > 0;
            bankTrips++;
            justBanked = true;
            until.syncBank();
            await s.bot.closeInterface();
            if (s.sdk.getState()?.bank?.isOpen) await waitTicks(s, 1);
            if (extras.equipShield) {
                await equipBatchFastOrBot(s, [TAVERLEY_ROUTE.ANTI_DRAGON_SHIELD_ID], { timeoutTicks: 6, stop: travelStop });
            }
            foodless = !fed;
            if (!fed && !(untilTargets && until.allHeldInBank()) && !admissionGuard?.foodOptional()) throw Error(combatPackFull(s.sdk.getInventory()) ?? combatNoFood(TARGET_KEY, foodWant));
            if (!recoveringPotions && !opts.walk && (!targetConf.gatherOnly || targetConf.prayer || opts.protectIndex !== undefined) && (targetConf.prayer || (s.sdk.getState()?.prayers?.prayerLevel ?? 0) >= 10)) {
                const skip = altarTripSkipped({ targetPrayer: !!targetConf.prayer, protect: opts.protectIndex !== undefined, guard: admissionGuard });
                await rechargeCombatAltarIfLow(s, { threshold: 0.7, stop: travelStop, label: TARGET_KEY, skip });
            }
            if (recoveringPotions && !(await walk(conf.bankSpot.x, conf.bankSpot.z, 2))) throw Error('combat final bank position unavailable');
            if (kitChanged) await applyOpenBoardKitStyle(s, `combat ${TARGET_KEY} bank`);
            return true;
        };
        // A run at its eat level with no food, or one that cannot enter for its Prayer points, refuses before the
        // potion cleanup owns a bank return.
        const noFood0 = combatEntryNoFood(TARGET_KEY, hp(), maxHp(), combatFoodFor(s), foodWant);
        if (noFood0) throw Error(noFood0);
        let needInitLoadoutBank = false;
        if (!opts.walk && dungeonGiant && bankPack && allowBury && prayerGoal === 99 && !untilTargets) {
            walkTicks += await rechargeGiantDeparture(s, () => travelStop() || lifeDied());
        }
        if (loadoutOn() && !stopCheck() && !lifeDied()) {
            const initGear = await reconcileCombatLoadout(s as Session, {
                ...openBoardLoadoutOptions(loadoutStyle, 'all-melee', ammoMin(s.bankObservation?.()?.items)),
                stop: travelStop,
                strict: false,
                bankItems: s.bankObservation?.()?.items,
                label: `${TARGET_KEY} loadout`,
            });
            needInitLoadoutBank = initGear.bankBetter || !initGear.loadout.worn.weapon || (loadoutStyle === 'ranged' && rangedAmmoLeft((s.sdk.getState()?.equipment ?? [])) < 1);
        }
        console.log(combatKitLine('start', s.sdk.getState()?.equipment ?? []));
        const needInitialBank = needsBankPrep() || needInitLoadoutBank || (foodWant > 0 && combatFoodHeld(s.sdk.getInventory()) < foodWant);
        const nearestBank = nearestUntilBankSpot(pos(), conf.bankSpot);
        const startPos = pos();
        const muchCloserBank = !!startPos
            && Math.max(Math.abs(startPos.worldX - nearestBank.x), Math.abs(startPos.worldZ - nearestBank.z)) + 25
                < Math.max(Math.abs(startPos.worldX - conf.bankSpot.x), Math.abs(startPos.worldZ - conf.bankSpot.z));
        if (untilTargets && !until.allSatisfied() && bankTrips === 0 && (!needInitialBank || muchCloserBank) && !stopCheck() && !lifeDied()) {
            await checkUntilBankedBeforeFight(
                s,
                nearestBank,
                walk,
                until,
                () => {
                    capped = true;
                },
            );
        }
        let alreadyUntilHeld = !!untilTargets && until.allHeldInBank();
        if (!alreadyUntilHeld && needInitialBank && !stopCheck() && !lifeDied()) {
            await bank();
            alreadyUntilHeld = !!untilTargets && until.allHeldInBank();
        }
        // A target that the account cannot survive at any food: refuse before the first walk.
        const unsafe0 = alreadyUntilHeld ? undefined : admissionGuard?.entry();
        if (unsafe0) throw Error(`${unsafe0} ticks=0`);
        const far0 = !alreadyUntilHeld && pos() && Math.max(Math.abs(pos()!.worldX - conf.spot.x), Math.abs(pos()!.worldZ - conf.spot.z)) > 15;
        const noPrayer0 = far0 ? combatPrayerShort(TARGET_KEY, prayer(), targetConf.prayer, 'enter') : undefined;
        if (noPrayer0) throw Error(noPrayer0);
        if (cleanupScope && opts.finalBank !== false) {
            combatRecovery = combatPotionRecovery(
                cleanupScope,
                () => !!potions?.blocked || loot.blocked,
                bank,
                active => {
                    recoveringPotions = active;
                },
                stopEnd,
            );
        }
        const bankUntil = async () => {
            const heldIds = until.packIds();
            if (await bank()) until.markDeposited(heldIds);
        };
        let stuckWalks = 0;
        const failedLootUntil = new Map<string, number>();
        const approachUntil = new Map<number, number>();
        const targets = combatTargetPicker(s, TARGET_KEY);
        await applyOpenBoardKitStyle(s, `combat ${TARGET_KEY}`);
        try {
            while (!alreadyUntilHeld && !over() && !lifeDied() && (!cleanupScope || !stopCheck())) {
            if (until.allSatisfied()) break;
            if (potions) await potions.poll();
            const invSpace = 28 - s.sdk.getInventory().length;
            const quiverOut = loadoutStyle === 'ranged' && rangedAmmoLeft((s.sdk.getState()?.equipment ?? [])) < 1;
            if (invSpace <= 1 || quiverOut) {
                await bankUntil();
                // The bank refilled no arrows: fight on in melee rather than bank again.
                if (quiverOut && loadoutStyle === 'ranged' && rangedAmmoLeft((s.sdk.getState()?.equipment ?? [])) < 1) loadoutStyle = 'melee';
                const full = capped || until.allHeldInBank() ? undefined : combatPackFull(s.sdk.getInventory());
                if (full) throw Error(full);
                continue;
            }
            if (targetConf.requireTelegrab && needsBankPrep()) {
                const hadLoot = s.sdk.getInventory().some(i => conf.drops.test(i.name));
                try {
                    await bankUntil();
                } catch (e) {
                    if (hadLoot || itemsLooted > 0) break;
                    throw e;
                }
                continue;
            }
            // No food left (or below target resupply floor after a fight): bank before crowdDanger trips. When the bank has
            // none either, the run fights on while its Hitpoints alone cover the fight.
            const heldFood = combatFoodFor(s);
            if (foodWant > 0 && !(foodless && admissionGuard?.foodOptional()) && (heldFood === 0 || (!justBanked && targetConf.resupplyFood !== undefined && heldFood <= targetConf.resupplyFood))) {
                await bankUntil();
                continue;
            }
            const p = pos();
            if (!p) {
                await waitTicks(s, 1);
                continue;
            }
            if (Math.max(Math.abs(p.worldX - conf.spot.x), Math.abs(p.worldZ - conf.spot.z)) > 15) {
                const noPrayer = combatPrayerShort(TARGET_KEY, prayer(), targetConf.prayer, 'enter');
                if (noPrayer) throw Error(noPrayer);
                if (await walk(conf.spot.x, conf.spot.z, 4)) stuckWalks = 0;
                else {
                    stuckWalks++;
                    if (stuckWalks >= 3) throw Error(`combat travel blocked at ${p.worldX},${p.worldZ},${p.level}`);
                }
                continue;
            }
            stuckWalks = 0;
            if (combatPrayerShort(TARGET_KEY, prayer(), targetConf.prayer, 'leave')) {
                await bankUntil();
                continue;
            }
            if (invSpace > 0) {
                const candidate = selectCombatLootCandidate(s.sdk.getState()?.groundItems, lootDrops, failedLootUntil, s.tick(), Boolean(effectiveTelegrab), {
                    inventory: s.sdk.getInventory(),
                    includeGlobalLoot,
                    ignoreIds: ignoreLootIds,
                    onlyLoot: opts.onlyLoot,
                    canLoot: item => canSessionLootGroundItem(s, item),
                });
                const beforePickupTick = s.tick();
                const r = candidate ? (effectiveTelegrab || alch ? await loot.pickup(candidate) : await s.bot.pickupItem(candidate)) : { success: false };
                if (r.success) {
                    itemsLooted++;
                    if (opts.returnAfterLoot?.()) break;
                    if (alch && itemsLooted >= alch.maximum) break;
                    if (targetConf.gatherOnly && maximum !== undefined && itemsLooted >= maximum) {
                        await bankUntil();
                        break;
                    }
                    if (until.allSatisfied()) break;
                    continue;
                } else if (candidate) {
                    const nowTick = s.tick();
                    failedLootUntil.set(lootItemKey(candidate), nowTick + LOOT_FAIL_COOLDOWN_TICKS);
                    if (failedLootUntil.size > 32) {
                        for (const [k, until] of failedLootUntil) if (until <= nowTick) failedLootUntil.delete(k);
                    }
                    if (s.tick() === beforePickupTick) {
                        await waitTicks(s, 1);
                        continue;
                    }
                }
            }
            if (targetConf.gatherOnly) {
                if (maximum !== undefined && itemsLooted >= maximum) {
                    if (s.sdk.getInventory().some(i => conf.drops.test(i.name))) await bankUntil();
                    break;
                }
                await waitTicks(s, 1);
                continue;
            }
            if (maximum !== undefined && kills >= maximum) break;
            if (prayerGoalMet(s, prayerGoal)) break;
            const selfSlot = resolveSelfSlot(s.sdk.getState(), s.client);
            let monster = targets.pick(s.sdk.getState());
            let sent = false;
            if (!monster) {
                const behind = doorBlockedCombatNpc(TARGET_KEY, s.sdk.getState()?.nearbyNpcs ?? [], conf.spot, approachUntil, s.tick(), selfSlot, s.sdk.getState());
                if (behind) {
                    approachUntil.set(behind.index, s.tick() + 30);
                    await siteWalk(behind.tileX ?? behind.x, behind.tileZ ?? behind.z, 1);
                    continue;
                }
                const idle = admissionGuard?.check(1);
                const struck = await awaitRespawn(s, {
                    spotter: respawns.spotter,
                    failedStands,
                    site: conf.spot,
                    step: (x, z) => siteWalk(x, z, 0),
                    pick: targets.pick,
                    strike: !idle || idle.verdict === 'admit',
                    stop: () => over() || stopCheck() || lifeDied(),
                });
                if (!struck) continue;
                monster = struck;
                sent = true;
            }
            const admit = admissionGuard?.beforeAttack(justBanked, monster);
            if (admit?.kind === 'refuse') throw Error(admit.detail);
            if (admit?.kind === 'bank') {
                await bankUntil();
                continue;
            }
            justBanked = false;
            const res = await engageGenericCombatTarget(s, monster, {
                targetKey: TARGET_KEY,
                selfSlot,
                foodWant,
                prayerFloor: targetConf.prayer,
                hp,
                maxHp,
                prayer,
                over,
                stopCheck,
                lifeDied,
                potions,
                admissionGuard,
                swingTracker,
                prayerFlicker,
                cooldownState,
                allowBury,
                drops: lootDrops,
                includeGlobalLoot,
                ignoreLootIds,
                onlyLoot: opts.onlyLoot,
                sent,
                refused: targets.refused,
            });
            if (res.dead) kills++;
            if (res.missed && !travelStop() && !lifeDied()) await targets.recover(monster.index, conf.spot, failedStands, siteWalk);
            if (res.leaveFight) await bankUntil();
        }
        } finally {
            await prayerFlicker.stop().catch(() => undefined);
            swingTracker.dispose();
            respawns.dispose();
            fightTicks.dispose();
            console.log(fightTicks.line());
        }
        const preRecoveryIds = until.packIds();
        if (!alreadyUntilHeld && combatRecovery && (!targetConf.gatherOnly || potions || alch || s.sdk.getInventory().some(i => conf.drops.test(i.name)))) await combatRecovery();
        until.markDepositedIfMissingFromPack(preRecoveryIds);
        const end = runEnd();
        if (end) {
            return { ok: false, kills, itemsLooted, bankTrips, walkTicks, detail: `ticks=${used()} ${counters()} maximum=${maximum ?? '-'} ${end}=true${stallWords()}` };
        }
        let untilHeld: boolean | undefined;
        if (untilItem) {
            if (until.anyInPack()) await bankUntil();
            if (until.anyInPack()) throw Error('UNTIL_ITEM bank return unconfirmed');
            untilHeld = until.allHeldInBank();
        }
        const total = kills + itemsLooted;
        const perK = ((total * 1000) / Math.max(1, used())).toFixed(2);
        const targetMet = untilItem ? !!untilHeld : maximum === undefined || prayerGoalMet(s, prayerGoal) || ((targetConf.gatherOnly ? itemsLooted === maximum : kills === maximum) && !stopCheck());
        const ok = (total > 0 || !!untilHeld) && targetMet;
        return {
            ok,
            kills,
            itemsLooted,
            bankTrips,
            walkTicks,
            untilHeld,
            detail: `ticks=${used()} ${counters()} actionsPer1kTicks=${perK} targetMet=${targetMet} maximum=${maximum ?? '-'}${untilItem ? ` until=${opts.untilItemName} held=${untilHeld}` : ''}${capped ? ' capped=true' : ''}${ok ? '' : stallWords()}`,
        };
    } catch (e) {
        let detail = combatFailDetail(e);
        if (combatRecovery) {
            try {
                await combatRecovery();
            } catch (recovery) {
                detail += '; cleanup ' + String(recovery);
            }
        }
        const end = runEnd();
        return { ok: false, kills, itemsLooted, bankTrips, walkTicks, detail: `${end ? `${detail} ${end}=true` : detail}${stallWords()}` };
    }
}

export type MeleeGatherStageHooks = {
    stageTrooperFood?: (s: CombatSession, opts: { stop: () => boolean; walk: (x: number, z: number) => Promise<boolean> }) => Promise<unknown>;
    stageCows?: (s: CombatSession, opts: { stop: () => boolean; walk: (x: number, z: number) => Promise<boolean> }) => Promise<unknown>;
};

export async function runMeleeGatherCli(
    botName: string,
    args: readonly string[] = [],
    envInput: Record<string, string | undefined> = process.env,
    hooks?: MeleeGatherStageHooks,
) {
    const env: Record<string, string | undefined> = { ...envInput };
    for (const raw of args.slice(2)) {
        const eq = raw.indexOf('=');
        if (eq > 0 && /^[A-Z0-9_]+$/.test(raw.slice(0, eq))) env[raw.slice(0, eq)] ??= raw.slice(eq + 1);
    }
    const TARGET_KEY = (args[1] ?? env.TARGET ?? 'druid').toLowerCase();
    const CAP = Number(args[0] ?? env.CAP ?? 15000);
    if (TARGET_KEY !== 'cow' && !Object.prototype.hasOwnProperty.call(CONFIGS, TARGET_KEY)) {
        await finish([], false, `no combat progress: unsupported target ${TARGET_KEY}`);
        return;
    }
    if (!Number.isSafeInteger(CAP) || CAP < 1) {
        await finish([], false, 'no combat progress: finite positive CAP required');
        return;
    }
    const maximum = TARGET_KEY !== 'cow' && env.MAX_KILLS !== undefined ? Number(env.MAX_KILLS) : undefined;
    const prayerGoal = prayerGoalFromEnv(env);
    if (maximum !== undefined && (!Number.isSafeInteger(maximum) || maximum < 1)) {
        await finish([], false, 'no combat progress: finite positive MAX_KILLS required');
        return;
    }
    if (TARGET_KEY !== 'cow' && env.UNTIL_ITEM) {
        try {
            validateUntilDrops(env.UNTIL_ITEM, TARGET_KEY, conf0Drops(TARGET_KEY));
        } catch (e) {
            await finish([], false, combatFailDetail(e));
            return;
        }
    }
    const potionPolicy = combatPotionPolicy(env);
    if ((potionPolicy || maximum !== undefined) && CAP <= 200) throw Error('finite combat job reserves200ticks for owned bank return');
    const alch = combatAlchPolicy(env);
    if (alch && TARGET_KEY === 'cow') throw Error('owned alchemy hook requires generic combat loot path');
    const telegrab = telegrabPolicy(env);
    if (telegrab && TARGET_KEY === 'cow') throw Error('Telegrab loot option applies to generic druid/giant or Ranged; cow ownership receipt remains unchanged');
    const bankPack = env.BANK_PACK === '1';
    const dungeonGiant = TARGET_KEY === 'giant' && (maximum !== undefined || !!potionPolicy || !!alch || !!telegrab);
    const targetConf = CONFIGS[TARGET_KEY] ?? CONFIGS.druid!;
    const effectiveTelegrab = telegrab ?? (TARGET_KEY !== 'cow' && targetConf.requireTelegrab ? { maximum: maximum ?? 50, cap: CAP } : undefined);
    const baseConf = dungeonGiant
        ? { ...targetConf, spot: { x: 3117, z: 9850 }, bankSpot: { x: 3092, z: 3496 }, drops: DUNGEON_GIANT_DROPS }
        : targetConf;
    const conf = alch?.route ? { ...baseConf, spot: alch.route.site, bankSpot: alch.route.bank } : baseConf;
    const wantLoadout = TARGET_KEY !== 'cow' && !effectiveTelegrab && (!!targetConf.reconcileLoadout || env.RECONCILE_LOADOUT === '1');
    let untilTargets: ReturnType<typeof parseUntilTargets>;
    if (TARGET_KEY !== 'cow' && env.UNTIL_ITEM) {
        try {
            validateUntilDrops(env.UNTIL_ITEM, TARGET_KEY, conf.drops);
            untilTargets = parseUntilTargets(env.UNTIL_ITEM);
        } catch (e) {
            await finish([], false, combatFailDetail(e));
            return;
        }
    }
    const untilItem = untilTargets?.pattern;
    const allowWild = env.ALLOW_WILDERNESS === '1';
    if (!allowWild && TARGET_KEY !== 'cow' && !dungeonGiant && !isNonWildernessGatherGoal(conf.spot.x, conf.spot.z)) {
        throw Error(`Wilderness destination forbidden for ${TARGET_KEY}`);
    }
    if (!botName) throw Error('Usage: aio-fighter <account> <target> [CAP] [KEY=value...]');

    const giantTrained =
        (TARGET_KEY === 'giant' || TARGET_KEY === 'trooper')
        && (env.TRAIN_SKILL !== undefined || env.TARGET_LEVEL !== undefined || env.GIANT_KILLS !== undefined);
    if (TARGET_KEY === 'trooper' && !giantTrained) {
        await finish([], false, 'no combat progress: TARGET=trooper trains only, with TRAIN_SKILL and TARGET_LEVEL');
        return;
    }
    let giantMaximum: number | undefined;
    if (giantTrained) {
        try {
            giantMaximum = giantKillLimit(env.GIANT_KILLS);
        } catch (e) {
            await finish([], false, String(e));
            return;
        }
    }
    const giantSkill = env.TRAIN_SKILL ?? (giantMaximum === undefined ? undefined : 'Hitpoints');
    const giantLevel = env.TARGET_LEVEL === undefined ? (giantMaximum === undefined ? undefined : 99) : Number(env.TARGET_LEVEL);
    if (giantTrained) {
        try {
            giantTraining(giantSkill, giantLevel);
        } catch (e) {
            await finish([], false, String(e));
            return;
        }
    }
    if (giantTrained && (potionPolicy || maximum !== undefined || alch || telegrab)) {
        await finish([], false, 'surface giant training cannot use the generic combat loot options');
        return;
    }
    const cowStop = cowStopControl(
        TARGET_KEY,
        () => isStopFilePresent(botName),
        giantTrained || !!potionPolicy || maximum !== undefined,
    );
    const ownedSession = await openBot(botName, cowStop.options).catch(e => finish([], false, `login: ${String(e)}`));
    try {
        await ensureSurfaceGroundEntry(ownedSession, cowStop.stop);
    } catch (e) {
        await finishCombat(ownedSession, false, String(e));
        return;
    }
    if (giantTrained) {
        if (TARGET_KEY === 'trooper' && env.TROOPER_COOK === '1' && hooks?.stageTrooperFood) {
            try {
                const r = await hooks.stageTrooperFood(ownedSession, {
                    stop: cowStop.stop,
                    walk: async (x, z) => (await combatWalkTargetPersist(ownedSession, { x, z, level: 0 })).ok,
                });
                console.log(`TROOPER_FOOD ${JSON.stringify(r)}`);
            } catch (e) {
                await finishCombat(ownedSession, false, String(e));
                return;
            }
        }
        try {
            const r = await runGiants(ownedSession, {
                cap: CAP,
                site: TARGET_KEY === 'trooper' ? TROOPER_SITE : undefined,
                trainSkill: giantSkill,
                targetLevel: giantLevel,
                maximum: giantMaximum,
                food: env.GIANT_FOOD === undefined ? undefined : Number(env.GIANT_FOOD),
                ammo: env.GIANT_AMMO === undefined ? undefined : Number(env.GIANT_AMMO),
                ammoPickup: env.GIANT_AMMO_PICKUP !== '0',
                bury: env.GIANT_BURY === '1',
                stop: cowStop.stop,
            });
            console.log(`GIANT_RESULT ${JSON.stringify(r)}`);
            await finishCombat(
                ownedSession,
                r.ok && cowStop.reason() !== 'died',
                `mode=giant ${Object.entries(r)
                    .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`)
                    .join(' ')}`,
            );
            return;
        } catch (e) {
            await finishCombat(ownedSession, false, String(e));
            return;
        }
    }
    const dungeonTravel = dungeonGiant && !alch?.route
        ? createEdgevilleTravel(ownedSession)
        : targetConf.edgeville && !alch?.route
            ? createEdgevilleTravel(ownedSession, allowWild)
            : targetConf.yanille && !alch?.route
                ? createYanilleTravel()
                : targetConf.taverley && !alch?.route ? createTaverleyTravel() : undefined;
    const cleanupScope = (potionPolicy || maximum !== undefined) && TARGET_KEY !== 'cow' ? combatPotionSession(ownedSession, cowStop.stop, CAP) : undefined;
    const s = cleanupScope ?? ownedSession;
    if (TARGET_KEY === 'cow') {
        if (env.COW_STAGE === '1' && hooks?.stageCows) {
            try {
                const r = await hooks.stageCows(s, {
                    stop: cowStop.stop,
                    walk: async (x, z) => (await combatWalkTargetPersist(s, { x, z, level: 0 })).ok,
                });
                console.log(`COW_STAGE ${JSON.stringify(r)}`);
            } catch (e) {
                await finishCombat(s as Session, false, String(e));
                return;
            }
        }
        try {
            const r = await runCows(s, {
                cap: CAP,
                maximum: Number(env.MAX_KILLS ?? 5),
                trainSkill: env.TRAIN_SKILL,
                targetLevel: env.TARGET_LEVEL === undefined ? undefined : Number(env.TARGET_LEVEL),
                bankProfile: env.COW_BANK_PROFILE,
                foodMode: env.COW_FOOD_MODE,
                potions: potionPolicy,
                diagnostics: env.COW_DIAGNOSTICS === '1',
                stop: cowStop.stop,
            });
            console.log(`COW_RESULT ${JSON.stringify(r)}`);
            await finishCombat(
                s as Session,
                r.ok && cowStop.reason() !== 'died',
                `mode=cow ${Object.entries(r)
                    .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`)
                    .join(' ')}`,
            );
            return;
        } catch (e) {
            await finishCombat(s as Session, false, String(e));
            return;
        }
    }

    const stopEnd = () => combatStopEnd(cowStop.reason());
    const stallWords = () => combatStallWords(cowStop.reason());
    const lifeDied = combatLifeWatch(ownedSession, cleanupScope);
    const runEnd = () => (lifeDied() ? 'died' : undefined) ?? stopEnd();
    // COMBAT_FOOD=<pieces>: a weak account takes more, because the admission counts the plain food of the pack as cover.
    const foodWant = combatFoodWanted(env.COMBAT_FOOD ? { ...targetConf, food: Number(env.COMBAT_FOOD) } : targetConf);
    let foodless = false;
    // The survival check of each fight (admission.ts). A run that only picks up items, or takes them by Telekinetic
    // Grab, does not fight.
    const includeGlobalLoot = !targetConf.gatherOnly && (!untilTargets || Boolean(alch) || Boolean(effectiveTelegrab));
    const lootDrops = untilTargets && !alch && !effectiveTelegrab ? untilTargets.pattern : conf.drops;
    const ignoreLootIds: ReadonlySet<number> | undefined = undefined;
    const admissionGuard = targetConf.gatherOnly || effectiveTelegrab ? undefined : createCombatAdmissionGuard(s, TARGET_KEY, genericCombatNpcIds(TARGET_KEY));
    let justBanked = false;
    let combatRecovery: (() => Promise<string | undefined>) | undefined;
    try {
        const pos = () => s.sdk.getState()?.player;
        await combatDescend(s, () => !!cowStop.reason());
        const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
        const maxHp = () => s.sdk.getSkill('Hitpoints')?.baseLevel ?? 0;
        const prayer = () => s.sdk.getSkill('Prayer')?.level ?? 0;
        const t0 = s.tick();
        const used = () => s.tick() - t0;
        let recoveringPotions = false;
        const over = () => used() >= (cleanupScope && !recoveringPotions ? CAP - 200 : CAP);
        const potions = potionPolicy ? createCombatPotions(s, potionPolicy, ['Attack', 'Strength', 'Defence', 'Hitpoints'], () => over() || cowStop.stop()) : undefined;
        const loot = createCombatLoot(
            s,
            effectiveTelegrab ? { ...effectiveTelegrab, stop: () => over() || cowStop.stop() } : undefined,
            alch ? { ...alch, stop: () => over() || cowStop.stop() } : undefined,
        );

        let kills = 0;
        let itemsLooted = 0;
        let bankTrips = 0;
        let walkTicks = 0;
        let capped = false;

        const counters = () => `kills=${kills} looted=${itemsLooted} bankTrips=${bankTrips} walkTicks=${walkTicks} hp=${hp()}`;
        const travelStop = () => over() || (!recoveringPotions && cowStop.stop());
        const ground = (x: number, z: number, tol = 2): Promise<boolean> =>
            combatGroundWalk(
                s,
                x,
                z,
                tol,
                travelStop,
                dt => {
                    walkTicks += dt;
                },
                true,
            );
        const siteWalk = (x: number, z: number, tol: number): Promise<boolean> => {
            const p = pos();
            return combatGroundWalk(s, x, z, tol, travelStop, dt => {
                walkTicks += dt;
            }, true, fightSiteWalkTicks(p ? { x: p.worldX, z: p.worldZ } : undefined, { x, z }));
        };

        const walk = async (x: number, z: number, tol = 2) =>
            dungeonTravel ? dungeonTravel.walk(s, TARGET_KEY as 'druid' | 'giant', { x, z, level: 0 }, ground, travelStop, tol) : ground(x, z, tol);

        const needsBankPrep = () => {
            const inv = s.sdk.getInventory();
            const worn = s.sdk.getState()?.equipment ?? [];
            if (targetConf.dragonShield && !worn.some(i => i.id === TAVERLEY_ROUTE.ANTI_DRAGON_SHIELD_ID)) return true;
            if (targetConf.dustyKey && !inv.some(i => i.id === TAVERLEY_ROUTE.DUSTY_KEY_ID)) return true;
            if (targetConf.yanille && !inv.some(i => i.id === LOCKPICK_ID)) return true;
            if (targetConf.requireTelegrab) {
                const hasLaw = inv.some(i => i.id === 563);
                const hasAir = inv.some(i => i.id === 556) || worn.some(i => i.id === 1381 || i.id === 1397 || i.id === 1405);
                if (!hasLaw || !hasAir) return true;
            }
            return false;
        };

        const swingTracker = createCombatSwingTracker(s);
        // Each tick's NPCs, for the respawn wait of a loop with no target (npc-spot.ts).
        const respawns = watchNpcRespawns(s, genericCombatNpcIds(TARGET_KEY));
        // The fight ticks by cause (swing-gaps.ts): the FIGHT_TICKS line splits the ledger's `combat` idle. A bank trip is
        // no fight tick (`away`), also the part of it inside the fight site.
        let banking = 0;
        const fightTicks = watchFightTicks(s, {
            ids: genericCombatNpcIds(TARGET_KEY),
            speed: () => swingTracker.weaponSpeed(),
            sender: ownedSession,
            away: () => {
                if (banking > 0) return true;
                const p = pos();
                return !p || Math.max(Math.abs(p.worldX - conf.spot.x), Math.abs(p.worldZ - conf.spot.z)) > 15;
            },
        });
        const failedStands = new Set<string>();
        const prayerFlicker = createPvmPrayerFlicker(s, {
            protectIndex: targetConf.prayer ? 14 : undefined,
            style: 'melee',
            mode: '1t',
            includeDefence: !!targetConf.prayer,
            holdExternalGuard: !!targetConf.prayer,
            tracker: swingTracker,
            paused: () => !!potions,
        });
        const cooldownState = { lastPotTick: -10, lastBuryTick: -10 };
        const allowBury = env.BURY_BONES === '1' || !conf.drops.test('Big bones');
        const until = createUntilTracker(s, untilTargets);
        // The open-board weapon, as in runGenericCombatSession.
        const gearStock = (bankItems?: readonly { id: number; count: number }[]) =>
            [...(bankItems ?? []), ...s.sdk.getInventory(), ...(s.sdk.getState()?.equipment ?? [])].map(i => ({ id: i.id, count: i.count }));
        const pickLoadoutStyle = (bankItems?: readonly { id: number; count: number }[]) =>
            effectiveTelegrab || TARGET_KEY === 'cow' ? ('melee' as const)
                : asksForBow(env) && openRangedKit(gearStock(bankItems), readSkillLevels(n => s.sdk.getSkill(n))) ? ('ranged' as const)
                : openBoardLoadoutStyle(gearStock(bankItems), readSkillLevels(n => s.sdk.getSkill(n)), undefined, n => s.sdk.getSkill(n)?.experience);
        const ammoMin = (bankItems?: readonly { id: number; count: number }[]) =>
            asksForBow(env) ? huntAmmoMin(gearStock(bankItems), readSkillLevels(n => s.sdk.getSkill(n))) : undefined;
        let loadoutStyle = pickLoadoutStyle(s.bankObservation?.()?.items);
        if (loadoutStyle === 'ranged') console.log(`OPEN_BOARD_KIT ${JSON.stringify({ style: loadoutStyle, target: TARGET_KEY, at: 'start' })}`);
        const loadoutOn = () => loadoutStyle === 'ranged'
            || combatLoadoutWanted({ asked: wantLoadout, target: TARGET_KEY, telegrab: !!effectiveTelegrab, equipment: s.sdk.getState()?.equipment ?? [] });

        // False when the tick cap stopped the walk to the bank (combatBankWalk): the loot stays in the pack.
        const bank = async (): Promise<boolean> => {
            banking++;
            try {
                return await bankTrip();
            } finally {
                banking--;
            }
        };
        const bankTrip = async (): Promise<boolean> => {
            await prayerFlicker.tick(false);
            if (!(await combatBankWalk(() => walk(conf.bankSpot.x, conf.bankSpot.z, 4), () => !recoveringPotions && over()))) {
                capped = true;
                return false;
            }
            const globalDeposit = targetConf.gatherOnly ? [] : COMBAT_GLOBAL_DEPOSIT_IDS;
            await bankCombatLoot(s, conf.drops, [...(alch ? [995] : []), ...(potions?.depositIds ?? []), ...globalDeposit]);
            // An earlier job's items (a runecrafter's essence) otherwise fill the pack: combatPackFull.
            if (bankPack) await depositPack(s as Session, combatKit);
            // Each bank picks the weapon again from the bank's stock. A bow run that ends its arrows reconciles once more,
            // back to the melee weapon.
            const wasRanged = loadoutStyle === 'ranged';
            {
                const bankItems = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank?.items;
                if (bankItems) loadoutStyle = pickLoadoutStyle(bankItems);
                if (loadoutStyle === 'ranged' || wasRanged) console.log(`OPEN_BOARD_KIT ${JSON.stringify({ style: loadoutStyle, target: TARGET_KEY, at: 'bank' })}`);
            }
            let kitChanged = false;
            if (loadoutOn() || wasRanged) {
                kitChanged = (await reconcileCombatLoadout(s as Session, {
                    ...openBoardLoadoutOptions(loadoutStyle, 'all-melee', ammoMin(s.sdk.getState()?.bank?.items ?? s.bankObservation?.()?.items)),
                    bankOpen: true,
                    leaveBankOpen: true,
                    stop: travelStop,
                    strict: false,
                    label: `${TARGET_KEY} loadout`,
                })).weaponChanged;
                console.log(combatKitLine('bank', s.sdk.getState()?.equipment ?? []));
            }
            await prepareGenericCombatBankExtras(s, targetConf);

            // A trip that leaves no food in the pack ends the run, unless the Hitpoints alone cover the fight. The final bank
            // return of the potion cleanup takes no food, because the run ends there.
            const fed = foodWant === 0 || recoveringPotions || (await withdrawCombatFood(s, admissionGuard ? admissionGuard.foodWant(foodWant) : foodWant)) > 0;

            bankTrips++;
            justBanked = true;
            until.syncBank();
            await s.bot.closeInterface();
            if (s.sdk.getState()?.bank?.isOpen) await waitTicks(s, 1);
            foodless = !fed;
            if (!fed && !(untilTargets && until.allHeldInBank()) && !admissionGuard?.foodOptional()) throw Error(combatPackFull(s.sdk.getInventory()) ?? combatNoFood(TARGET_KEY, foodWant));
            if (!recoveringPotions && (!targetConf.gatherOnly || targetConf.prayer) && (targetConf.prayer || (s.sdk.getState()?.prayers?.prayerLevel ?? 0) >= 10)) {
                const skip = altarTripSkipped({ targetPrayer: !!targetConf.prayer, protect: false, guard: admissionGuard });
                await rechargeCombatAltarIfLow(s, { threshold: 0.7, stop: travelStop, label: TARGET_KEY, skip });
            }
            if (recoveringPotions && !(await walk(conf.bankSpot.x, conf.bankSpot.z, 2))) throw Error('combat final bank position unavailable');
            if (kitChanged) await applyOpenBoardKitStyle(s, `combat ${TARGET_KEY} bank`, stylePolicy(env));
            return true;
        };

        // A run at its eat level with no food, or one that cannot enter for its Prayer points, refuses before the
        // potion cleanup owns a bank return.
        const noFood0 = combatEntryNoFood(TARGET_KEY, hp(), maxHp(), combatFoodFor(s), foodWant);
        if (noFood0) throw Error(noFood0);
        let needInitLoadoutBank = false;
        if (loadoutOn() && !cowStop.stop() && !lifeDied()) {
            const initGear = await reconcileCombatLoadout(s as Session, {
                ...openBoardLoadoutOptions(loadoutStyle, 'all-melee', ammoMin(s.bankObservation?.()?.items)),
                stop: travelStop,
                strict: false,
                bankItems: s.bankObservation?.()?.items,
                label: `${TARGET_KEY} loadout`,
            });
            needInitLoadoutBank = initGear.bankBetter || !initGear.loadout.worn.weapon || (loadoutStyle === 'ranged' && rangedAmmoLeft((s.sdk.getState()?.equipment ?? [])) < 1);
        }
        console.log(combatKitLine('start', s.sdk.getState()?.equipment ?? []));
        console.log(`START combat gatherer ${botName} target=${TARGET_KEY} at=${pos()?.worldX},${pos()?.worldZ}`);
        if (dungeonGiant && bankPack && allowBury && prayerGoal === 99 && !untilTargets) {
            walkTicks += await rechargeGiantDeparture(s, () => travelStop() || lifeDied());
        }
        const needInitialBank = needsBankPrep() || needInitLoadoutBank || (foodWant > 0 && combatFoodHeld(s.sdk.getInventory()) < foodWant);
        const nearestBank = nearestUntilBankSpot(pos(), conf.bankSpot);
        const startPos = pos();
        const muchCloserBank = !!startPos
            && Math.max(Math.abs(startPos.worldX - nearestBank.x), Math.abs(startPos.worldZ - nearestBank.z)) <= 64
            && Math.max(Math.abs(startPos.worldX - nearestBank.x), Math.abs(startPos.worldZ - nearestBank.z)) + 25
                < Math.max(Math.abs(startPos.worldX - conf.bankSpot.x), Math.abs(startPos.worldZ - conf.bankSpot.z));
        if (untilTargets && !until.allSatisfied() && bankTrips === 0 && (!needInitialBank || muchCloserBank) && !cowStop.stop() && !lifeDied()) {
            await checkUntilBankedBeforeFight(
                s,
                nearestBank,
                walk,
                until,
                () => {
                    capped = true;
                },
                { bankSpot: conf.bankSpot, stop: travelStop },
            );
        }
        let alreadyUntilHeld = !!untilTargets && until.allHeldInBank();
        if (!alreadyUntilHeld && needInitialBank && !cowStop.stop() && !lifeDied()) {
            await bank();
            alreadyUntilHeld = !!untilTargets && until.allHeldInBank();
        }
        // A target that the account cannot survive at any food: refuse before the first walk.
        const unsafe0 = alreadyUntilHeld ? undefined : admissionGuard?.entry();
        if (unsafe0) throw Error(`${unsafe0} ticks=0`);
        const far0 = !alreadyUntilHeld && pos() && Math.max(Math.abs(pos()!.worldX - conf.spot.x), Math.abs(pos()!.worldZ - conf.spot.z)) > 15;
        const noPrayer0 = far0 ? combatPrayerShort(TARGET_KEY, prayer(), targetConf.prayer, 'enter') : undefined;
        if (noPrayer0) throw Error(noPrayer0);
        if (cleanupScope) {
            combatRecovery = combatPotionRecovery(
                cleanupScope,
                () => !!potions?.blocked || loot.blocked,
                bank,
                active => {
                    recoveringPotions = active;
                },
                stopEnd,
            );
        }

        const bankUntil = async () => {
            const heldIds = until.packIds();
            if (await bank()) until.markDeposited(heldIds);
        };

        let stuckWalks = 0;
        const failedLootUntil = new Map<string, number>();
        const approachUntil = new Map<number, number>();
        const targets = combatTargetPicker(s, TARGET_KEY);
        if (TARGET_KEY !== 'cow') await applyOpenBoardKitStyle(s, `combat ${TARGET_KEY}`, stylePolicy(env));
        try {
            while (!alreadyUntilHeld && !over() && !lifeDied() && (!cleanupScope || !cowStop.stop())) {
            if (until.allSatisfied()) break;
            if (potions) await potions.poll();
            const invSpace = 28 - s.sdk.getInventory().length;
            const quiverOut = loadoutStyle === 'ranged' && rangedAmmoLeft((s.sdk.getState()?.equipment ?? [])) < 1;
            if (invSpace <= 1 || quiverOut) {
                await bankUntil();
                // The bank refilled no arrows: fight on in melee rather than bank again.
                if (quiverOut && loadoutStyle === 'ranged' && rangedAmmoLeft((s.sdk.getState()?.equipment ?? [])) < 1) loadoutStyle = 'melee';
                const full = capped || until.allHeldInBank() ? undefined : combatPackFull(s.sdk.getInventory());
                if (full) throw Error(full);
                continue;
            }
            if (targetConf.requireTelegrab && needsBankPrep()) {
                const hadLoot = s.sdk.getInventory().some(i => conf.drops.test(i.name));
                try {
                    await bankUntil();
                } catch (e) {
                    if (hadLoot || itemsLooted > 0) break;
                    throw e;
                }
                continue;
            }
            // No food left (or below target resupply floor after a fight): bank before crowdDanger trips. When the bank has
            // none either, the run fights on while its Hitpoints alone cover the fight.
            const heldFood = combatFoodFor(s);
            if (foodWant > 0 && !(foodless && admissionGuard?.foodOptional()) && (heldFood === 0 || (!justBanked && targetConf.resupplyFood !== undefined && heldFood <= targetConf.resupplyFood))) {
                await bankUntil();
                continue;
            }
            const p = pos();
            if (!p) {
                await waitTicks(s, 1);
                continue;
            }
            if (Math.max(Math.abs(p.worldX - conf.spot.x), Math.abs(p.worldZ - conf.spot.z)) > 15) {
                const noPrayer = combatPrayerShort(TARGET_KEY, prayer(), targetConf.prayer, 'enter');
                if (noPrayer) throw Error(noPrayer);
                if (await walk(conf.spot.x, conf.spot.z, 4)) stuckWalks = 0;
                else {
                    stuckWalks++;
                    if (stuckWalks >= 3) throw Error(`combat travel blocked at ${p.worldX},${p.worldZ},${p.level}`);
                }
                continue;
            }
            stuckWalks = 0;
            if (combatPrayerShort(TARGET_KEY, prayer(), targetConf.prayer, 'leave')) {
                await bankUntil();
                continue;
            }
            if (invSpace > 0) {
                const candidate = selectCombatLootCandidate(s.sdk.getState()?.groundItems, lootDrops, failedLootUntil, s.tick(), Boolean(effectiveTelegrab), {
                    inventory: s.sdk.getInventory(),
                    includeGlobalLoot,
                    ignoreIds: ignoreLootIds,
                    canLoot: item => canSessionLootGroundItem(s, item),
                });
                const beforePickupTick = s.tick();
                const r = candidate ? (effectiveTelegrab || alch ? await loot.pickup(candidate) : await s.bot.pickupItem(candidate)) : { success: false };
                if (r.success) {
                    itemsLooted++;
                    if (alch && itemsLooted >= alch.maximum) break;
                    if (targetConf.gatherOnly && maximum !== undefined && itemsLooted >= maximum) {
                        await bankUntil();
                        break;
                    }
                    if (until.allSatisfied()) break;
                    continue;
                } else if (candidate) {
                    const nowTick = s.tick();
                    failedLootUntil.set(lootItemKey(candidate), nowTick + LOOT_FAIL_COOLDOWN_TICKS);
                    if (failedLootUntil.size > 32) {
                        for (const [k, until] of failedLootUntil) if (until <= nowTick) failedLootUntil.delete(k);
                    }
                    if (s.tick() === beforePickupTick) {
                        await waitTicks(s, 1);
                        continue;
                    }
                }
            }
            if (targetConf.gatherOnly) {
                if (maximum !== undefined && itemsLooted >= maximum) {
                    if (s.sdk.getInventory().some(i => conf.drops.test(i.name))) await bankUntil();
                    break;
                }
                await waitTicks(s, 1);
                continue;
            }
            if (maximum !== undefined && kills >= maximum) break;
            if (prayerGoalMet(s, prayerGoal)) break;

            const selfSlot = resolveSelfSlot(s.sdk.getState(), s.client);
            let monster = targets.pick(s.sdk.getState());
            let sent = false;
            if (!monster) {
                const behind = doorBlockedCombatNpc(TARGET_KEY, s.sdk.getState()?.nearbyNpcs ?? [], conf.spot, approachUntil, s.tick(), selfSlot, s.sdk.getState());
                if (behind) {
                    approachUntil.set(behind.index, s.tick() + 30);
                    await siteWalk(behind.tileX ?? behind.x, behind.tileZ ?? behind.z, 1);
                    continue;
                }
                const idle = admissionGuard?.check(1);
                const struck = await awaitRespawn(s, {
                    spotter: respawns.spotter,
                    failedStands,
                    site: conf.spot,
                    step: (x, z) => siteWalk(x, z, 0),
                    pick: targets.pick,
                    strike: !idle || idle.verdict === 'admit',
                    stop: () => over() || cowStop.stop() || lifeDied(),
                });
                if (!struck) continue;
                monster = struck;
                sent = true;
            }
            const admit = admissionGuard?.beforeAttack(justBanked, monster);
            if (admit?.kind === 'refuse') throw Error(admit.detail);
            if (admit?.kind === 'bank') {
                await bankUntil();
                continue;
            }
            justBanked = false;
            const res = await engageGenericCombatTarget(s, monster, {
                targetKey: TARGET_KEY,
                selfSlot,
                foodWant,
                prayerFloor: targetConf.prayer,
                hp,
                maxHp,
                prayer,
                over,
                stopCheck: cowStop.stop,
                lifeDied,
                potions,
                admissionGuard,
                swingTracker,
                prayerFlicker,
                cooldownState,
                allowBury,
                drops: lootDrops,
                includeGlobalLoot,
                ignoreLootIds,
                sent,
                refused: targets.refused,
            });
            if (res.dead) kills++;
            if (res.missed && !travelStop() && !lifeDied()) await targets.recover(monster.index, conf.spot, failedStands, siteWalk);
            if (res.leaveFight) await bankUntil();
        }
        } finally {
            await prayerFlicker.stop().catch(() => undefined);
            swingTracker.dispose();
            respawns.dispose();
            fightTicks.dispose();
            console.log(fightTicks.line());
        }
        const preRecoveryIds = until.packIds();
        if (!alreadyUntilHeld && combatRecovery && (!targetConf.gatherOnly || potions || alch || s.sdk.getInventory().some(i => conf.drops.test(i.name)))) await combatRecovery();
        until.markDepositedIfMissingFromPack(preRecoveryIds);
        if (potions) {
            console.log('COMBAT_POTIONS_RESULT ' + JSON.stringify({ doses: potions.doses, delta: potions.delta, receipts: potions.receipts, blocked: potions.blocked, resumes: potions.resumes }));
        }
        const end = runEnd();
        if (end) {
            await finishCombat(ownedSession, false, `ticks=${used()} ${counters()} maximum=${maximum ?? '-'} ${end}=true${stallWords()}`);
            return;
        }
        if (alch) {
            if (!cleanupScope) await bank();
            if (s.sdk.getInventory().some(i => i.id === 995 || conf.drops.test(i.name))) throw Error('owned alchemy bank return unconfirmed');
            console.log(
                'COMBAT_ALCH_RESULT '
                    + JSON.stringify({
                        casts: loot.alch!.casts,
                        coins: loot.alch!.coins,
                        consumed: loot.alch!.consumed,
                        runes: loot.alch!.runes,
                        receipts: loot.alch!.receipts,
                        blocked: loot.alch!.blocked,
                        itemsLooted,
                        bankTrips,
                        scope: 'exact owned pickup and native alchemy; generic loot does not assert kill attribution',
                    }),
            );
        }
        let untilHeld: boolean | undefined;
        if (untilItem) {
            if (until.anyInPack()) await bankUntil();
            if (until.anyInPack()) throw Error('UNTIL_ITEM bank return unconfirmed');
            untilHeld = until.allHeldInBank();
        }
        const total = kills + itemsLooted;
        const perK = ((total * 1000) / Math.max(1, used())).toFixed(2);
        const targetMet = untilItem
            ? !!untilHeld
            : maximum === undefined || prayerGoalMet(s, prayerGoal) || ((targetConf.gatherOnly ? itemsLooted === maximum : kills === maximum) && !cowStop.stop());
        const ok = (total > 0 || !!untilHeld) && targetMet;
        await finishCombat(
            ownedSession,
            ok,
            `ticks=${used()} ${counters()} actionsPer1kTicks=${perK} targetMet=${targetMet} maximum=${maximum ?? '-'}${untilItem ? ` until=${env.UNTIL_ITEM} held=${untilHeld}` : ''}${capped ? ' capped=true' : ''}${ok ? '' : stallWords()}`,
        );
    } catch (e) {
        let detail = combatFailDetail(e);
        if (combatRecovery) {
            try {
                await combatRecovery();
            } catch (recovery) {
                detail += '; cleanup ' + String(recovery);
            }
        }
        const end = runEnd();
        await finishCombat(ownedSession, false, `${end ? `${detail} ${end}=true` : detail}${stallWords()}`);
    }
}
