import { isFleetAccountName } from '../../../core/src/account-name';
import { existsSync, readFileSync } from 'node:fs';
import { isStopFilePresent } from '../stop';
import { resolve } from 'node:path';
import type { BotWorldState, GroundItem, NearbyNpc } from '../../../../vendor/rs-sdk/sdk/types';
import { accountOf, finish, getWorld, openBot, serverFromEnv, sessionDied, settle } from '../../../core/src/bot';
import { equipmentObserved } from '../../../core/src/container-observation';
import { XP_RATE } from '../../../core/src/content-facts';
import { depositObserved } from '../../../core/src/deposit';
import type { Session } from '../../../core/src/inprocess';
import { isLocalServer } from '../../../core/src/localserver';
import { componentId } from '../../../core/src/logout';
import { canSessionLootGroundItem, ownKillLootGuardOf } from '../../../core/src/loot';
import { hasSessionPrayerGuard, PROTECT, protectSessionPrayer } from '../../../core/src/prayer-guard';
import { resolveBotEnvPath } from '../../../core/src/practice-paths';
import { questFlags } from '../../../core/src/quest-status';
import { planTripOffThread } from '../../../core/src/route-plan';
import { holdSessionEater, startQuestSustain } from '../../../core/src/sustain';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { expandPath, goTo, sessionWalker, walkPath, walkRoute, type PathPoint } from '../../../core/src/walk';
import { routeFares, type Account } from '../../../core/src/world';
import { buyWithBudget } from '../market/shop-buy';
import { orderPaths } from '../market/ge-common';
import { runOwnedItem } from '../market/ge-buy';
import type { ItemRequest } from '../market/types';
import { ARROWS, BOWS, LOWE_ARROWS, MIN_TRIP_ARROWS, THROWN_WEAPONS, bestBow, chooseArrow, gearById, usableArrows } from './gear';
import { TROOPER_SITE, levelUpHoldsFight, runGiants } from './melee-gather';
import {
    combatAlchPolicy,
    combatPotionPolicy,
    combatPotionSession,
    createCombatLoot,
    createCombatPotions,
    combatFerryWalk,
    makeRangedHealer,
    runVisibleGroundLoot,
    type CombatPotionPolicy,
    type LootQuoteSnapshot,
    type PreparedCombatAlch,
    type TelegrabPolicy,
    telegrabPolicy,
} from './survivability';
import { combatTrip } from './trip-kit';
import {
    COOKED_KARAMBWAN_ID,
    TickInputBudget,
    attackNpcNonBlocking,
    canUseFastEquipDirect,
    canUseFastPickupDirect,
    clearPendingPostDelayAction,
    createCombatSwingTracker,
    createPvmPrayerFlicker,
    equipBatchFastOrBot,
    findAttackOp,
    hasComboKarambwan,
    pickupFastOrBot,
    pollPotionsWithinBudget,
    sustainCombatTick,
    weaveCooldownTick,
} from './tick-combat';
import { depositItemsBatchFast, hasDirectChannel } from '../bank-artisan/burst';
import { stageAtBank } from '../shared/bank-staging';
import type { CombatSession } from './types';
import { countPackItems } from './xp';
import { countWhere } from '../../../core/src/inventory-count';

export {
    ARROWS,
    BOWS,
    LOWE_ARROWS,
    MIN_TRIP_ARROWS,
    bestBow,
    chooseArrow,
    makeRangedHealer,
    usableArrows,
};

type Item = { id: number; count: number };

const BOW = 841;
const AMMO = 884;
const COINS = 995;
const BONES = 526;
const CHICKEN = 2138;
const FEATHER = 314;
const BANK = { x: 3253, z: 3421 };
const FALADOR_BANK = { x: 2946, z: 3368 };
const LOWE = { x: 3232, z: 3423 };
const WYDIN = { x: 3015, z: 3206 };
const PEN = { x: 3233, z: 3297 };
const FALADOR_PEN = { x: 3017, z: 3290 };
const LUMBRIDGE_BOUNDS = { minX: 3220, maxX: 3248, minZ: 3280, maxZ: 3310 };
const FALADOR_BOUNDS = { minX: 3013, maxX: 3022, minZ: 3281, maxZ: 3298 };
const LOOT_WINDOW = 12;

const ARROW_IDS: number[] = ARROWS.map(a => a.id);
const BOW_IDS: number[] = BOWS.map(b => b.id);
const THROWN_IDS: number[] = THROWN_WEAPONS.map(t => t.id);
const ALL_AMMO_IDS: number[] = [...ARROW_IDS, ...THROWN_IDS];
const MIN_SUSTAINABLE_KIT_AMMO = 25;

const OUT: PathPoint[] = [
    { x: 3274, z: 3428, tol: 2 },
    { x: 3268, z: 3365, tol: 2 },
    { x: 3240, z: 3310, tol: 2 },
    { x: 3233, z: 3297, tol: 0 },
];
const BACK: PathPoint[] = [
    { x: 3240, z: 3310, tol: 2 },
    { x: 3268, z: 3365, tol: 2 },
    { x: 3274, z: 3428, tol: 2 },
    { ...BANK, tol: 1 },
];
const FOOD_OUT: PathPoint[] = [
    { x: 3274, z: 3428, tol: 2 },
    { x: 3268, z: 3365, tol: 2 },
    { x: 3240, z: 3310, tol: 2 },
    { x: 3232, z: 3285, tol: 2 },
    { x: 3226, z: 3262, tol: 2 },
    { x: 3089, z: 3266, tol: 2 },
    { x: 3060, z: 3265, tol: 3 },
    { x: 3047, z: 3237, tol: 3 },
    { x: 3029, z: 3217, tol: 3 },
    { ...WYDIN, tol: 1 },
];
const FOOD_BACK: PathPoint[] = [...FOOD_OUT.slice(0, -1).reverse(), { ...BANK, tol: 1 }];

const STARTER_ROUTE = [
    [3226, 3250],
    [3226, 3262],
    [3232, 3285],
    [3239, 3306],
    [3260, 3335],
    [3275, 3380],
    [3280, 3429],
]
    .map(([x, z]) => ({ x: x!, z: z!, tol: 2 }))
    .concat({ ...BANK, tol: 2 });

const sumCounts = (items: readonly Item[], ids: readonly number[]) => ids.reduce((n, id) => n + countPackItems(items, id), 0);

// Self-contained gather-ranged primitives (`BOW=841`)
export function rangedAmmo(pack: readonly Item[] | undefined, equipment: readonly Item[] | undefined): number | null {
    if (!pack || !equipment || [...pack, ...equipment].some(i => !Number.isSafeInteger(i.id) || !Number.isSafeInteger(i.count) || i.count < 0)) {
        return null;
    }
    return countPackItems(pack, AMMO) + countPackItems(equipment, AMMO);
}

export const rangedCredit = (gone: boolean, xp: number, bones: number, chicken: number, elapsed = 0) =>
    gone && Number.isFinite(xp) && xp >= 300 && xp <= 500 && xp % 100 === 0 && elapsed >= 0 && elapsed <= 180 && bones >= 1 && chicken >= 1;

export const RANGED_ARROW_EQUIP_LOW_QUIVER = 5;
export const RANGED_ARROW_WIDE_LOOT_FLOOR = 12;

export function shouldEquipRecoveredArrows(quiverCount: number, packCount: number): boolean {
    return packCount > 0 && quiverCount < RANGED_ARROW_EQUIP_LOW_QUIVER;
}

export function selectRecoveredArrows<T extends { id: number; x: number; z: number; distance?: number }>(
    groundItems: readonly T[],
    arrowId: number,
    killTile: { x: number; z: number },
    totalAmmo: number,
    lootedKillTile: boolean,
    bounds: { minX: number; maxX: number; minZ: number; maxZ: number },
    canLoot: (item: T) => boolean,
): T[] {
    const wide = totalAmmo < RANGED_ARROW_WIDE_LOOT_FLOOR;
    const eligible = groundItems.filter(i => {
        if (i.id !== arrowId || i.x < bounds.minX || i.x > bounds.maxX || i.z < bounds.minZ || i.z > bounds.maxZ || !canLoot(i)) {
            return false;
        }
        const dist = i.distance ?? Math.max(Math.abs(i.x - killTile.x), Math.abs(i.z - killTile.z));
        if (i.x === killTile.x && i.z === killTile.z && (lootedKillTile || dist <= 1)) return true;
        if (!wide && dist <= 1) return true;
        return wide && dist <= 7;
    });
    eligible.sort((a, b) => {
        const da = a.distance ?? Math.max(Math.abs(a.x - killTile.x), Math.abs(a.z - killTile.z));
        const db = b.distance ?? Math.max(Math.abs(b.x - killTile.x), Math.abs(b.z - killTile.z));
        return da - db;
    });
    return eligible.slice(0, wide ? 4 : 2);
}

/** Targets lost in a row. A chicken that another player takes is no reason for a bank trip, so a kill clears the count:
 *  live HaggisAgain left the pen at 15 kills with 51 arrows, and the walk took about 200 ticks. */
export const lostInARow = (lost: number, killed: boolean): number => killed ? 0 : lost + 1;

export function shouldEndRangedTrainTrip(opts: {
    carriedAmmo: number;
    activeKit: boolean;
    bowId: number;
    arrowId: number;
    nextBowId?: number;
    nextArrowId?: number;
}): boolean {
    if (opts.carriedAmmo < 1) return true;
    if (opts.activeKit) return false;
    if (opts.nextBowId !== undefined && opts.nextBowId !== opts.bowId) return true;
    if (opts.nextArrowId !== undefined && opts.nextArrowId !== opts.arrowId) return true;
    return false;
}

export function selectRangedTarget(
    npcs: readonly NearbyNpc[],
    plane: number | undefined,
    bounds: { minX: number; maxX: number; minZ: number; maxZ: number } = LUMBRIDGE_BOUNDS,
) {
    if (plane !== 0) return;
    return npcs
        .filter(
            n =>
                [41, 1017].includes(n.id)
                && n.x >= bounds.minX
                && n.x <= bounds.maxX
                && n.z >= bounds.minZ
                && n.z <= bounds.maxZ
                && n.reachable !== false
                && !n.inCombat
                && (n.hp == null || n.maxHp == null || n.hp >= n.maxHp),
        )
        .sort((a, b) => a.distance - b.distance)[0];
}

export async function pickupRangedLoot(s: CombatSession, loot: Pick<ReturnType<typeof createCombatLoot>, 'pickup'>, item: GroundItem) {
    const held = () => countPackItems(s.sdk.getInventory(), item.id);
    const before = held();
    const reply = await loot.pickup(item);
    if (reply.acquired !== undefined) return reply.acquired;
    if (reply.telegrab && !reply.success) throw Error('ranged loot unavailable ' + item.id);
    if (!(await waitUntil(s, () => held() > before, { timeoutTicks: 8 }))) throw Error('ranged pickup effect missing ' + item.id);
    return held() - before;
}

export async function runRanged(
    s: CombatSession,
    o: {
        cap: number;
        maximum: number;
        ammo: number;
        food: number;
        foodId?: number;
        telegrab?: TelegrabPolicy;
        alch?: PreparedCombatAlch;
        potions?: CombatPotionPolicy;
        stop?: () => boolean;
    },
) {
    const potionScope = o.potions ? combatPotionSession(s, () => !!o.stop?.(), o.cap) : undefined;
    if (potionScope) s = potionScope;
    if (
        !Number.isSafeInteger(o.cap)
        || o.cap < 800
        || !Number.isSafeInteger(o.maximum)
        || o.maximum < 1
        || o.maximum > 5
        || !Number.isSafeInteger(o.ammo)
        || o.ammo < 15
        || o.ammo > 200
        || !Number.isSafeInteger(o.food)
        || o.food < 2
        || o.food > 8
    ) {
        throw Error('ranged prerequisite: bounded cap>=800,kills1..5,ammo15..200,food2..8');
    }
    if (o.alch?.ids.some(id => [BOW, AMMO, o.foodId ?? 333].includes(id))) {
        throw Error('ranged alchemy cannot consume declared combat supplies');
    }
    const FOOD = o.foodId ?? 333;
    if (![329, 333].includes(FOOD)) throw Error('ranged prerequisite: unsupported food ID');
    const sess = s as Session;
    const st = () => s.sdk.getState();
    const inv = () => s.sdk.getInventory();
    const eq = () => s.sdk.getEquipment();
    const held = (id: number) => countPackItems(inv(), id);
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const xp = () => s.sdk.getSkillXp('Ranged') ?? 0;
    if (!(await waitUntil(s, () => hp() > 0 && (s.sdk.getSkill('Ranged')?.baseLevel ?? 0) > 0, { timeoutTicks: 15 }))) {
        throw Error('ranged prerequisite: skill observation unknown');
    }
    const originalRetaliate = st()?.autoRetaliateEnabled;
    if (typeof originalRetaliate !== 'boolean') throw Error('ranged prerequisite: auto-retaliate telemetry unknown');
    let p0 = st()?.player;
    const start = s.tick();
    const initialXp = xp();
    const initialHp = hp();
    const originalEquipment = eq().map(i => i.id);
    if (!p0) {
        throw Error('ranged prerequisite: player position unknown');
    }
    if (p0.level !== 0 || Math.max(Math.abs(p0.worldX - BANK.x), Math.abs(p0.worldZ - BANK.z)) > 4) {
        const moved = await goTo(sess, await getWorld(), { x: BANK.x, z: BANK.z, level: 0 }, accountOf(sess));
        if (!moved.ok) {
            throw Error('ranged prerequisite: Varrock Eastbank start required: ' + (moved.detail ?? moved.reason ?? 'unreachable'));
        }
        p0 = st()?.player;
        if (!p0 || p0.level !== 0 || Math.max(Math.abs(p0.worldX - BANK.x), Math.abs(p0.worldZ - BANK.z)) > 4) {
            throw Error('ranged prerequisite: Varrock Eastbank start required');
        }
    }
    let cleanup = false;
    let armed = false;
    let lastObservedAmmo = 0;
    let ammoUnknown = false;
    let ended = false;
    let died = false;
    let hpMin = hp();
    let kills = 0;
    let eaten = 0;
    let pickedAmmo = 0;
    let shotsObserved = 0;
    let bankTrips = 0;
    let failure = '';
    let stop = 'cap';
    void s.ended.then(() => {
        ended = true;
    });
    const off = s.onTick(() => {
        const p = st()?.player;
        hpMin = Math.min(hpMin, hp());
        if (armed) {
            const amount = rangedAmmo(inv(), eq());
            if (amount === null) ammoUnknown = true;
            else {
                shotsObserved += Math.max(0, lastObservedAmmo - amount);
                lastObservedAmmo = amount;
            }
        }
        if (sessionDied(p0, p)) died = true;
    });
    const over = () => ended || died || (!cleanup && !!o.stop?.()) || s.tick() - start >= o.cap;
    let snapshot: Item[] | undefined;
    let initial: Map<number, number> | undefined;
    const capture = () => {
        const b = s.bankObservation?.();
        if (!b) throw Error('ranged bank observation unknown');
        snapshot = b.items.map(i => ({ id: i.id, count: i.count }));
    };
    const stored = (id: number) => countPackItems(snapshot ?? [], id);
    const totals = () => {
        const m = new Map<number, number>();
        for (const i of [...(snapshot ?? []), ...inv(), ...eq()]) m.set(i.id, (m.get(i.id) ?? 0) + i.count);
        return m;
    };
    const open = async () => {
        const generation = s.bankObservation?.()?.generation ?? 0;
        if (!st()?.bank?.isOpen) {
            if (!(await s.bot.openBank()).success || !(await waitUntil(s, () => !!st()?.bank?.isOpen && (s.bankObservation?.()?.generation ?? 0) > generation, { timeoutTicks: 15 }))) {
                throw Error('ranged fresh bank unavailable');
            }
            bankTrips++;
        }
        capture();
    };
    const withdraw = async (id: number, amount: number) => {
        if (amount <= 0) return;
        const item = st()?.bank?.items.find(i => i.id === id);
        if (!item || item.count < amount) throw Error('ranged prerequisite: owned stock short ' + id);
        const before = held(id);
        const bankBefore = stored(id);
        const generation = s.bankObservation!()!.generation;
        await s.bot.withdrawItem(item, amount, { asNote: false });
        if (
            !(await waitUntil(
                s,
                () => held(id) === before + amount && (s.bankObservation?.()?.generation ?? 0) > generation && countPackItems(s.bankObservation!()!.items, id) === bankBefore - amount,
                { timeoutTicks: 10 },
            ))
        ) {
            throw Error('ranged withdrawal effect unknown ' + id);
        }
        capture();
    };
    const equip = async (id: number) => {
        const item = inv().find(i => i.id === id);
        if (!item) throw Error('ranged equip input absent ' + id);
        const before = rangedAmmo(inv(), eq());
        if (canUseFastEquipDirect(s)) {
            const op = item.optionsWithIndex?.find(opt => /wield|wear|equip/i.test(opt.text))?.opIndex ?? 2;
            await s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: op, reason: 'ranged fast equip' });
        } else {
            await s.bot.equipItem(item);
        }
        if (!(await waitUntil(s, () => countPackItems(eq(), id) > 0 && (id !== AMMO || held(id) === 0), { timeoutTicks: 10 })) || (id === AMMO && rangedAmmo(inv(), eq()) !== before)) {
            throw Error('ranged equip effect unknown ' + id);
        }
    };
    const heal = makeRangedHealer(s, () => {
        eaten++;
    }, FOOD);
    const base = await sessionWalker(sess);
    const guarded = {
        ...base,
        walk: async (x: number, z: number) => {
            await heal();
            const p = base.pos();
            if (!p || p.level !== 0) throw Error('ranged walk plane unknown');
            const path = base.plan(0, p, { x, z });
            const last = path.at(-1);
            if (Math.max(Math.abs(p.x - x), Math.abs(p.z - z)) > 1 && (!last || Math.max(Math.abs(last.x - x), Math.abs(last.z - z)) > 1)) {
                throw Error('ranged incomplete route refused');
            }
            if (expandPath(p, path).some(t => t.x < 3250 && t.z >= 3350 && t.z <= 3390)) throw Error('ranged dark-wizard corridor refused');
            return base.walk(x, z);
        },
    };
    const walk = async (points: PathPoint[]) => {
        const r = await walkPath(guarded, points, { look: 16, maxTicks: 500, stop: over });
        if (!r.ok) throw Error('ranged route failed ' + r.detail);
    };
    const close = async () => {
        await s.bot.closeBank();
        if (!(await waitUntil(s, () => !st()?.bank?.isOpen, { timeoutTicks: 5 }))) throw Error('ranged bank close unobserved');
    };
    const ground = () => st()?.groundItems ?? [];
    const potions = o.potions ? createCombatPotions(s, o.potions, ['Ranged', 'Hitpoints'], over, AMMO) : undefined;
    const loot = createCombatLoot(
        s,
        o.telegrab ? { ...o.telegrab, stop: () => over() || !!o.telegrab?.stop?.() } : undefined,
        o.alch ? { ...o.alch, stop: () => over() || !!o.alch?.stop?.() } : undefined,
    );
    const pickup = async (id: number, x: number, z: number) => {
        const item = ground().find(i => i.id === id && i.x === x && i.z === z);
        if (!item) throw Error('ranged fresh loot missing ' + id);
        if (!o.telegrab && !o.alch && canUseFastPickupDirect(s)) {
            const res = await pickupFastOrBot(s, item, { timeoutTicks: 8, stop: over });
            if (res.gained <= 0) throw Error('ranged pickup effect missing ' + id);
            return res.gained;
        }
        return pickupRangedLoot(s, loot, item);
    };
    try {
        await open();
        initial = totals();
        if ((initial.get(BOW) ?? 0) < 1 || (initial.get(AMMO) ?? 0) < o.ammo || (initial.get(FOOD) ?? 0) < o.food) {
            throw Error('ranged prerequisite: stage owned bow,ammo and selected unnoted food');
        }
        const needBow = Math.max(0, 1 - held(BOW) - countPackItems(eq(), BOW));
        const needAmmo = Math.max(0, o.ammo - held(AMMO) - countPackItems(eq(), AMMO));
        const needFood = Math.max(0, o.food - held(FOOD));
        const extraAmmoSlot = needAmmo > 0 && held(AMMO) === 0 ? 1 : 0;
        if (inv().length + needBow + extraAmmoSlot + needFood > 25) {
            await stageAtBank(sess, { keepIds: new Set([BOW, AMMO, FOOD]), depositUnrelated: true, stop: over, label: 'ranged bank staging' });
            capture();
        }
        if (inv().length + needBow + extraAmmoSlot + needFood > 25) {
            throw Error('ranged prerequisite: pack needs loot and unequipped-kit slots');
        }
        await withdraw(BOW, needBow);
        await withdraw(AMMO, needAmmo);
        await withdraw(FOOD, needFood);
        await close();
        if (st()?.autoRetaliateEnabled) await s.direct({ type: 'clickComponent', componentId: 151, reason: 'Ranged exact target XP: auto-retaliate OFF' });
        if (!(await waitUntil(s, () => st()?.autoRetaliateEnabled === false, { timeoutTicks: 8 }))) throw Error('Ranged auto-retaliate OFF unobserved');
        if (!eq().some(i => i.id === BOW)) await equip(BOW);
        if (!eq().some(i => i.id === AMMO) || held(AMMO) > 0) await equip(AMMO);
        await s.sdk.sendSetCombatStyle(1);
        if (
            !(await waitUntil(
                s,
                () => {
                    const c = st()?.combatStyle;
                    return !!c?.known && c.currentStyle === 1 && c.weaponName === 'Shortbow' && c.styles.some(i => i.index === 1 && i.trainsSkills.length === 1 && i.trainsSkills[0] === 'Ranged');
                },
                { timeoutTicks: 10 },
            ))
        ) {
            throw Error('ranged rapid style unobserved');
        }
        armed = true;
        lastObservedAmmo = rangedAmmo(inv(), eq()) ?? 0;
        await walk(OUT);
        if (st()?.player?.worldX !== 3233 || st()?.player?.worldZ !== 3297) throw Error('ranged coop entry unobserved');
        console.log(
            'RANGED_ENTRY '
                + JSON.stringify({
                    x: st()?.player?.worldX,
                    z: st()?.player?.worldZ,
                    reachable: (st()?.nearbyNpcs ?? []).filter(n => [41, 1017].includes(n.id) && n.reachable).length,
                    tick: s.tick(),
                }),
        );
        let lastProgress = s.tick();
        const swingTracker = createCombatSwingTracker(s);
        const prayerFlicker = createPvmPrayerFlicker(s, { style: 'ranged', mode: '1t', includeDefence: false, paused: () => !!potions });
        const cooldownState = { lastPotTick: -10, lastBuryTick: -10 };
        try {
        while (kills < o.maximum && !over() && s.tick() - start < o.cap - 500) {
            await heal();
            if (potions) await potions.poll();
            if ((rangedAmmo(inv(), eq()) ?? 0) < 3) {
                stop = 'ammo-low';
                break;
            }
            if (held(AMMO) > 0) await equip(AMMO);
            const target = selectRangedTarget(st()?.nearbyNpcs ?? [], st()?.player?.level);
            if (!target) {
                await prayerFlicker.tick(false);
                if (s.tick() - lastProgress > 120) throw Error('ranged no target progress');
                await waitTicks(s, 1);
                continue;
            }
            if (target.distance > 5) await walk([{ x: target.tileX ?? target.x, z: target.tileZ ?? target.z, tol: 3 }]);
            const fresh = st()?.nearbyNpcs.find(n => n.index === target.index && n.id === target.id);
            if (!fresh || fresh.inCombat) continue;
            const beforeXp = xp();
            const beforeGround = new Map<string, number>();
            for (const i of ground()) beforeGround.set(`${i.id}:${i.x}:${i.z}`, (beforeGround.get(`${i.id}:${i.x}:${i.z}`) ?? 0) + i.count);
            const attackStarted = s.tick();
            let x = fresh.tileX ?? fresh.x;
            let z = fresh.tileZ ?? fresh.z;
            let seenXp = xp();
            let gone = false;
            let goneAt: number | undefined;
            const atk = await attackNpcNonBlocking(s, fresh, { xp, stop: over });
            if (!atk.success) {
                await waitTicks(s, 1);
                continue;
            }
            const atkOp = findAttackOp(fresh);
            const atkRef = atkOp !== undefined ? { npcIndex: fresh.index, optionIndex: atkOp } : undefined;
            const rangedBudget = new TickInputBudget(() => s.tick());
            const selfSlot = (s.client as { selfSlot?: number } | undefined)?.selfSlot;
            lastProgress = s.tick();
            let abortedTarget = false;
            const canReAttackTarget = () => !over() && !abortedTarget && !gone;
            try {
                while (!over() && s.tick() - start < o.cap - 500) {
                    swingTracker.observe();
                    if (hasComboKarambwan(inv())) {
                        await sustainCombatTick(s, {
                            foodIds: [FOOD],
                            eatAt: 6,
                            reAttack: atkRef,
                            canReAttack: canReAttackTarget,
                            tracker: swingTracker,
                            budget: rangedBudget,
                            allowNormalFood: false,
                        });
                    }
                    await heal();
                    if (
                        potions
                        && st()?.player?.combat.targetType === 'npc'
                        && st()?.player?.combat.targetIndex === target.index
                        && (swingTracker.lastSwingTick() < 0 || swingTracker.cooldownRemaining() >= 2)
                    ) {
                        await pollPotionsWithinBudget(potions, rangedBudget, target);
                    }
                    const current = st()?.nearbyNpcs.find(n => n.index === target.index && n.id === target.id);
                    if (current) {
                        x = current.tileX ?? current.x;
                        z = current.tileZ ?? current.z;
                    } else {
                        gone = true;
                        goneAt ??= s.tick();
                    }
                    if (xp() > seenXp) {
                        seenXp = xp();
                        lastProgress = s.tick();
                    }
                    const delta = (id: number) => countPackItems(ground().filter(i => i.x === x && i.z === z), id) - (beforeGround.get(`${id}:${x}:${z}`) ?? 0);
                    if (gone && (xp() - beforeXp < 300 || xp() - beforeXp > 500 || (xp() - beforeXp) % 100 !== 0) && s.tick() - (goneAt ?? s.tick()) > 8) {
                        throw Error('Ranged target ownership XP outside admitted range; no kill credit');
                    }
                    if (
                        !gone
                        && seenXp === beforeXp
                        && current
                        && selfSlot !== undefined
                        && current.inCombat
                        && current.targetIndex !== undefined
                        && current.targetIndex >= 0
                        && current.targetIndex !== 32768 + selfSlot
                    ) {
                        abortedTarget = true;
                        break;
                    }
                    if (s.tick() - attackStarted > 180) throw Error('Ranged engagement exceeds admitted regen budget');
                    if (rangedCredit(gone, xp() - beforeXp, delta(BONES), delta(CHICKEN), s.tick() - attackStarted)) break;
                    if (s.tick() - lastProgress > 120) throw Error('ranged combat/credit stalled');
                    if (!over() && current && !gone && atkRef && levelUpHoldsFight(s, st()) && rangedBudget.consume(1)) {
                        // Attacking closes the level-up box via clearPendingAction() and keeps shooting the target.
                        await s.direct({ type: 'interactNpc', ...atkRef, reason: 'SDK' });
                    }
                    if (current && !gone) {
                        await prayerFlicker.tick(true, atkRef, rangedBudget);
                        await weaveCooldownTick(s, {
                            target: atkRef,
                            canReAttack: canReAttackTarget,
                            tracker: swingTracker,
                            budget: rangedBudget,
                            allowBoostPotions: !potions,
                            allowBury: false,
                            allowLoot: inv().length < 27,
                            lootFilter: g => g.id === AMMO && canSessionLootGroundItem(s, g),
                            maxLootDistance: 1,
                            cooldownState,
                        });
                    }
                    await waitTicks(s, 1);
                }
            } finally {
                clearPendingPostDelayAction(s);
            }
            if (over() || s.tick() - start >= o.cap - 500) break;
            if (abortedTarget) continue;
            await pickup(BONES, x, z);
            await pickup(CHICKEN, x, z);
            kills++;
            lastProgress = s.tick();
            if (ground().some(i => i.id === FEATHER && i.x === x && i.z === z)) await pickup(FEATHER, x, z);
            for (const item of ground().filter(i => i.id === AMMO && i.distance <= 7 && i.x >= 3220 && i.x <= 3248 && i.z >= 3280 && i.z <= 3310 && canSessionLootGroundItem(s, i)).slice(0, 4)) {
                pickedAmmo += await pickup(AMMO, item.x, item.z);
            }
            console.log('RANGED_KILL ' + JSON.stringify({ kills, xp: xp() - initialXp, ammo: rangedAmmo(inv(), eq()), pickedAmmo, hp: hp(), tick: s.tick() }));
        }
        } finally {
            await prayerFlicker.stop().catch(() => undefined);
            swingTracker.dispose();
        }
        if (kills === o.maximum) stop = 'max-kills';
        else if (o.stop?.()) stop = 'stop-file';
    } catch (e) {
        failure = String(e);
    } finally {
        cleanup = true;
        const restore = async () => {
            if (!ended && !died) {
                try {
                    if (st()?.bank?.isOpen) await close();
                    if ((st()?.player?.worldZ ?? 0) < 3380) await walk([{ x: 3260, z: 3335, tol: 2 }, { x: 3275, z: 3380, tol: 2 }, { x: 3280, z: 3429, tol: 2 }, BANK]);
                    else await walk([BANK]);
                    armed = false;
                    for (const id of [AMMO, BOW]) {
                        const item = eq().find(i => i.id === id);
                        if (item) {
                            await s.bot.unequipItem(item);
                            if (!(await waitUntil(s, () => !eq().some(i => i.id === id), { timeoutTicks: 10 }))) throw Error('ranged unequip unobserved ' + id);
                        }
                    }
                    for (const id of originalEquipment) if (!eq().some(i => i.id === id)) await equip(id);
                    await open();
                    for (const id of new Set(
                        inv()
                            .filter(i => [BOW, AMMO, FOOD, BONES, CHICKEN, FEATHER, ...(potions?.depositIds ?? []), ...(o.alch ? [995, ...o.alch.ids] : [])].includes(i.id) && i.count > 0)
                            .map(i => i.id),
                    )) {
                        await depositObserved(sess, inv().find(i => i.id === id)!);
                    }
                    capture();
                    await close();
                    if (st()?.autoRetaliateEnabled !== originalRetaliate) {
                        await s.direct({ type: 'clickComponent', componentId: originalRetaliate ? 150 : 151, reason: 'restore original auto-retaliate' });
                        if (!(await waitUntil(s, () => st()?.autoRetaliateEnabled === originalRetaliate, { timeoutTicks: 8 }))) throw Error('Ranged auto-retaliate restore unobserved');
                    }
                } catch (e) {
                    failure = [failure, 'cleanup ' + String(e)].filter(Boolean).join('; ');
                }
            }
        };
        if (potionScope) await potionScope.withCombatPotionCleanup(restore);
        else await restore();
        off();
    }
    const final = totals();
    const consumedAmmo = (initial?.get(AMMO) ?? 0) - (final.get(AMMO) ?? 0);
    const gained = (id: number) => (final.get(id) ?? 0) - (initial?.get(id) ?? 0);
    const preserved =
        !!initial
        && [...new Set([...initial.keys(), ...final.keys()])].every(
            id =>
                [AMMO, FOOD, BONES, CHICKEN, FEATHER].includes(id)
                || (final.get(id) ?? 0)
                    === (initial!.get(id) ?? 0) - (loot.runesUsed[id] ?? 0) - (loot.alch?.runes[id] ?? 0) - (loot.alch?.consumed[id] ?? 0) + (id === 995 ? loot.alch?.coins ?? 0 : 0) + (potions?.delta[id] ?? 0),
        );
    const targetMet = kills === o.maximum && xp() > initialXp && gained(BONES) + (loot.alch?.consumed[BONES] ?? 0) === kills && gained(CHICKEN) + (loot.alch?.consumed[CHICKEN] ?? 0) === kills;
    const accounting = !!initial && !ammoUnknown && gained(FOOD) === -eaten && consumedAmmo >= 0 && consumedAmmo <= shotsObserved && stored(AMMO) === (final.get(AMMO) ?? 0);
    return {
        ...(potions ? { potions: { doses: potions.doses, delta: potions.delta, receipts: potions.receipts, blocked: potions.blocked, resumes: potions.resumes } } : {}),
        ...(o.alch
            ? {
                  alchemy: {
                      casts: loot.alch!.casts,
                      coins: loot.alch!.coins,
                      consumed: loot.alch!.consumed,
                      runes: loot.alch!.runes,
                      receipts: loot.alch!.receipts,
                      blocked: loot.alch!.blocked,
                  },
              }
            : {}),
        telegrabCasts: loot.casts,
        telegrabRunes: loot.runesUsed,
        ok: !failure && !died && !ended && targetMet && preserved && accounting,
        ticks: s.tick() - start,
        kills,
        xpGain: xp() - initialXp,
        startHp: initialHp,
        hpMin,
        hp: hp(),
        eaten,
        pickedAmmo,
        shotsObserved,
        unrecoveredAmmo: consumedAmmo,
        ammoBank: stored(AMMO),
        bowBank: stored(BOW),
        foodBank: stored(FOOD),
        boneGain: gained(BONES),
        chickenGain: gained(CHICKEN),
        featherGain: gained(FEATHER),
        bankTrips,
        preserved,
        accounting,
        targetMet,
        died,
        stop,
        failure: failure || '-',
    };
}

// Progressive ranged trainer

export function rangedEntry(p: { worldX: number; worldZ: number; level: number } | null | undefined) {
    if (!p || p.level !== 0) return null;
    if (p.worldX === 3113 && p.worldZ === 9555) return BANK;
    for (const bank of [BANK, FALADOR_BANK, { x: 2809, z: 3441 }, { x: 2619, z: 3332 }]) {
        if (Math.max(Math.abs(p.worldX - bank.x), Math.abs(p.worldZ - bank.z)) <= 6) return bank;
    }
    return null;
}

/** Arrows a ranged-train shop visit buys: none while the account owns `minArrows`, else the whole `buyArrows`. */
export const arrowRestock = (owned: number, minArrows: number, buyArrows: number): number => owned < minArrows ? Math.max(0, buyArrows) : 0;

export function preparationFunds(total: number, spent: number, maxSpend: number, reserve: number): number {
    return Math.max(0, Math.min(maxSpend - spent, total - reserve));
}

export async function openShopWithDoor(
    bot: { openShop(t: RegExp): Promise<{ success: boolean }>; openDoor(t?: RegExp): Promise<{ success: boolean }> },
    keeper: RegExp,
    opened: () => Promise<boolean>,
) {
    if ((await bot.openShop(keeper)).success && (await opened())) return true;
    if (!(await bot.openDoor(/door/i)).success) return false;
    return (await bot.openShop(keeper)).success && (await opened());
}

export function buyChunk(want: number, stock: number, unitPrice: number, budget: number, wallet: number, reserve: number) {
    if (![want, stock, unitPrice, budget, wallet, reserve].every(Number.isFinite) || unitPrice <= 0) return 0;
    const margin = Math.ceil(unitPrice * 1.5);
    return Math.max(0, Math.min(10, want, stock, Math.floor(Math.min(budget, wallet - reserve) / margin)));
}

export function arrowAccount(initial: number, bought: number, final: number, shots: number) {
    const spent = initial + bought - final;
    return { spent, ok: Number.isSafeInteger(spent) && spent >= 0 && spent <= shots };
}

export type RangedTrainOptions = {
    target: number;
    cap: number;
    minArrows: number;
    buyArrows: number;
    buyArrowId: number;
    maxSpend: number;
    coinReserve: number;
    ammo: number;
    food: number;
    foodId: number;
    killsPerTrip: number;
    maxTrips: number;
    /** false (RANGED_LOOT=0): the chicken method leaves bones and raw chicken on the ground, so a trip needs no loot
     *  slots and can hold up to 500 kills; feathers (one stack) are still picked. */
    loot?: boolean;
    /** With loot off (RANGED_KEEP_BONES=<n>): picks up bones while the pack holds fewer than n and keeps 2 slots free;
     *  the trip's bank visit banks them. A later quest that needs bones then kills nothing for them. */
    keepBones?: number;
    kit?:{ bow: number; arrow: number; thrown?: boolean };
    stop?: () => boolean;
};

/** With loot off, whether a kill's bones are picked up: fewer than `keep` picked so far and 2 pack slots stay free after. */
export const keepBonePickup = (keep: number, picked: number, packSlots: number) => picked < keep && packSlots <= 25;

// Give the final projectile time to register before leaving a live target for supplies.
export const rangedReload = (equipped: number, pack: number, emptyTicks: number) =>
    equipped > 0 ? 'ready' : pack > 0 ? 'equip' : emptyTicks < 4 ? 'settle' : 'restock';

export function rangedTrainOptions(env: Record<string, string | undefined>, argv: string[]): RangedTrainOptions {
    const n = (v: string | undefined, d: number) => (v === undefined || v === '' ? d : Number(v));
    const o = {
        target: n(argv[3] ?? env.TARGET_LEVEL, 10),
        cap: n(argv[4] ?? env.CAP, 3000),
        minArrows: n(env.MIN_ARROWS, 30),
        buyArrows: n(env.BUY_ARROWS, 60),
        buyArrowId: n(env.BUY_ARROW_ID, 882),
        maxSpend: n(env.MAX_SPEND, 500),
        coinReserve: n(env.COIN_RESERVE, 0),
        ammo: n(env.AMMO, 60),
        food: n(env.FOOD, 3),
        foodId: n(env.FOOD_ID, 329),
        killsPerTrip: n(env.KILLS_PER_TRIP, 5),
        maxTrips: n(env.MAX_TRIPS, 10),
        keepBones: n(env.RANGED_KEEP_BONES, 0),
    };
    const loot = env.RANGED_LOOT !== '0';
    const bad = Object.entries(o)
        .filter(([, v]) => !Number.isSafeInteger(v) || v < 0)
        .map(([k]) => k);
    if (
        bad.length
        || o.target < 2
        || o.target > 99
        || o.cap < 800
        || o.ammo < 15
        || o.ammo > 500
        || o.food < 2
        || o.food > 8
        || o.killsPerTrip < 1
        || o.killsPerTrip > (loot ? 8 : 500)
        || o.maxTrips < 1
        || o.maxTrips > 50
        || !LOWE_ARROWS.includes(o.buyArrowId)
        || ![329, 333].includes(o.foodId)
    ) {
        throw Error(
            'ranged-train prerequisite: bounded options '
                + (bad.join(',') || 'target2..99,cap>=800,ammo15..500,food2..8,kills1..8 (1..500 with RANGED_LOOT=0),trips1..50,Lowe arrow,food329/333'),
        );
    }
    return { ...o, loot };
}

export async function runRangedTrain(s: CombatSession, o: RangedTrainOptions) {
    const sess = s as Session;
    const st = () => s.sdk.getState();
    const inv = () => s.sdk.getInventory();
    const eq = () => s.sdk.getEquipment();
    const held = (id: number) => countPackItems(inv(), id);
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const level = () => s.sdk.getSkill('Ranged')?.baseLevel ?? 0;
    const xp = () => s.sdk.getSkillXp('Ranged') ?? 0;
    const coins = () => held(COINS);
    if (!(await waitUntil(s, () => hp() > 0 && level() > 0, { timeoutTicks: 15 }))) throw Error('ranged-train prerequisite: skill observation unknown');
    if (!(await waitUntil(s, () => !!rangedEntry(st()?.player), { timeoutTicks: 5 }))) {
        const cur = st()?.player;
        if (cur) {
            const moved = await goTo(sess, await getWorld(), { x: BANK.x, z: BANK.z, level: 0 }, accountOf(sess));
            if (!moved.ok) {
                throw Error('ranged-train prerequisite: Varrock East, Catherby, Ardougne north bank or observed Wizards Tower cellar entry required: ' + (moved.detail ?? moved.reason ?? 'unreachable'));
            }
        }
        if (!(await waitUntil(s, () => !!rangedEntry(st()?.player), { timeoutTicks: 10 }))) {
            throw Error('ranged-train prerequisite: Varrock East, Catherby, Ardougne north bank or observed Wizards Tower cellar entry required');
        }
    }
    const originalRetaliate = st()?.autoRetaliateEnabled;
    if (typeof originalRetaliate !== 'boolean') throw Error('ranged-train prerequisite: auto-retaliate telemetry unknown');
    const p0 = st()?.player;
    const start = s.tick();
    const startLevel = level();
    const startXp = xp();
    const originalEquipment = eq().map(i => i.id);
    const entry = rangedEntry(p0);
    if (!p0 || !entry) throw Error('ranged-train prerequisite: supported entry observation lost');
    const entryItems = [...inv(), ...eq()].map(i => ({ id: i.id, count: i.count }));
    if (originalEquipment.some(id => BOW_IDS.includes(id) || ARROW_IDS.includes(id))) {
        throw Error('ranged-train prerequisite: bow and arrows must start unequipped');
    }
    let ended = false;
    let died = false;
    let cleanup = false;
    let hpMin = hp();
    let kills = 0;
    let trips = 0;
    let eaten = 0;
    let picked = 0;
    let shots = 0;
    let bought = 0;
    let coinsSpent = 0;
    let coinsWithdrawn = 0;
    let shopVisits = 0;
    let failure = '';
    let stop = 'cap';
    let bowUsed = 0;
    let arrowUsed = 0;
    let foodId = o.foodId;
    let foodBought = 0;
    let foodSpent = 0;
    let travelSpent = 0;
    let bankReady = false;
    let bonesPicked = 0;
    let chickenPicked = 0;
    const foodConsumed: Record<number, number> = {};
    const foodPurchases: Record<number, number> = {};
    void s.ended.then(() => {
        ended = true;
    });
    let stopAmmo = () => {};
    const off = s.onTick(() => {
        const p = st()?.player;
        hpMin = Math.min(hpMin, hp());
        if (sessionDied(p0, p)) died = true;
    });
    const over = () => ended || died || (!cleanup && !!o.stop?.()) || s.tick() - start >= o.cap;
    let snapshot: Item[] = [];
    let initial: Item[] | undefined;
    const capture = () => {
        const b = s.bankObservation?.();
        if (!b) throw Error('ranged-train bank observation unknown');
        snapshot = b.items.map(i => ({ id: i.id, count: i.count }));
    };
    const owned = (): Item[] => [...snapshot, ...inv(), ...eq()].map(i => ({ id: i.id, count: i.count }));
    const stored = (id: number) => countPackItems(snapshot, id);
    const open = async () => {
        if (!st()?.bank?.isOpen) {
            const g = s.bankObservation?.()?.generation ?? 0;
            if (!(await s.bot.openBank()).success || !(await waitUntil(s, () => !!st()?.bank?.isOpen && (s.bankObservation?.()?.generation ?? 0) > g, { timeoutTicks: 15 }))) {
                throw Error('ranged-train fresh bank unavailable');
            }
        }
        capture();
    };
    const close = async () => {
        await s.bot.closeBank();
        if (!(await waitUntil(s, () => !st()?.bank?.isOpen, { timeoutTicks: 5 }))) throw Error('ranged-train bank close unobserved');
    };
    const withdraw = async (id: number, amount: number) => {
        if (amount <= 0) return;
        const item = st()?.bank?.items.find(i => i.id === id);
        if (!item || item.count < amount) throw Error('ranged-train prerequisite: owned stock short ' + id);
        const before = held(id);
        const bankBefore = stored(id);
        const g = s.bankObservation!()!.generation;
        await s.bot.withdrawItem(item, amount, { asNote: false });
        if (
            !(await waitUntil(
                s,
                () => held(id) === before + amount && (s.bankObservation?.()?.generation ?? 0) > g && countPackItems(s.bankObservation!()!.items, id) === bankBefore - amount,
                { timeoutTicks: 10 },
            ))
        ) {
            throw Error('ranged-train withdrawal effect unknown ' + id);
        }
        capture();
    };
    const deposit = async (ids: readonly number[]) => {
        const uniq = [...new Set(inv().filter(i => ids.includes(i.id) && i.count > 0).map(i => i.id))];
        if (!uniq.length) return;
        if (uniq.length > 1 && hasDirectChannel(s)) {
            await depositItemsBatchFast(s, uniq.map(id => ({ id, amount: -1 })), { timeoutTicks: 10, stop: over });
            for (const id of uniq) {
                const item = inv().find(i => i.id === id);
                if (item) await depositObserved(sess, item);
            }
        } else {
            for (const id of uniq) await depositObserved(sess, inv().find(i => i.id === id)!);
        }
        capture();
    };
    const equip = async (id: number) => {
        const item = inv().find(i => i.id === id);
        if (!item) throw Error('ranged-train equip input absent ' + id);
        const before = sumCounts(inv(), ARROW_IDS) + sumCounts(eq(), ARROW_IDS);
        if (canUseFastEquipDirect(s)) {
            const op = item.optionsWithIndex?.find(opt => /wield|wear|equip/i.test(opt.text))?.opIndex ?? 2;
            await s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: op, reason: 'ranged-train fast equip' });
        } else {
            await s.bot.equipItem(item);
        }
        if (!(await waitUntil(s, () => countPackItems(eq(), id) > 0 && (!ARROW_IDS.includes(id) || held(id) === 0), { timeoutTicks: 10 })) || (ARROW_IDS.includes(id) && sumCounts(inv(), ARROW_IDS) + sumCounts(eq(), ARROW_IDS) !== before)) {
            throw Error('ranged-train equip effect unknown ' + id);
        }
    };
    const unequip = async (ids: readonly number[]) => {
        for (const item of eq().filter(i => ids.includes(i.id))) {
            await s.bot.unequipItem(item);
            if (!(await waitUntil(s, () => !eq().some(i => i.id === item.id), { timeoutTicks: 10 }))) throw Error('ranged-train unequip unobserved ' + item.id);
        }
    };
    const sustain = startQuestSustain(
        {
            sdk: s.sdk,
            tick: () => s.tick(),
            onTick: cb => s.onTick(cb),
            ended: s.ended,
            direct: async action => {
                const reply = await s.direct(action);
                return { success: !!reply && typeof reply === 'object' && 'success' in reply && reply.success === true };
            },
        },
        {
            food: [329, 333, 1985],
            eatAt: 12,
            onConsumed: effect => {
                eaten++;
                foodConsumed[effect.id] = (foodConsumed[effect.id] ?? 0) + 1;
            },
        },
    );
    const heal = async () => {
        if (sustain.failure()) throw Error(sustain.failure()!);
        if (hp() <= 6 && !held(foodId)) throw Error('ranged-train food exhausted below retreat floor');
    };
    const base = await sessionWalker(sess);
    const guarded = {
        ...base,
        walk: async (x: number, z: number) => {
            await heal();
            const p = base.pos();
            if (!p || p.level !== 0) throw Error('ranged-train walk plane unknown');
            const path = base.plan(0, p, { x, z });
            const last = path.at(-1);
            if (Math.max(Math.abs(p.x - x), Math.abs(p.z - z)) > 1 && (!last || Math.max(Math.abs(last.x - x), Math.abs(last.z - z)) > 1)) {
                throw Error('ranged-train incomplete route refused');
            }
            if (expandPath(p, path).some(t => t.x < 3250 && t.z >= 3350 && t.z <= 3390)) throw Error('ranged-train dark-wizard corridor refused');
            return base.walk(x, z);
        },
    };
    const walk = async (points: PathPoint[]) => {
        const r = await walkPath(guarded, points, { look: 16, maxTicks: 500, stop: over });
        if (!r.ok) throw Error('ranged-train route failed ' + r.detail);
    };
    const near = (t: { x: number; z: number }, tol: number) => {
        const p = st()?.player;
        return !!p && p.level === 0 && Math.max(Math.abs(p.worldX - t.x), Math.abs(p.worldZ - t.z)) <= tol;
    };
    const ground = () => st()?.groundItems ?? [];
    const pickup = async (id: number, x: number, z: number, required = true) => {
        const item = ground().find(i => i.id === id && i.x === x && i.z === z);
        const before = held(id);
        if (!item) {
            if (required) throw Error('ranged-train fresh loot missing ' + id);
            return 0;
        }
        const res = await pickupFastOrBot(s, item, { timeoutTicks: 8, stop: over });
        if (over()) throw Error('ranged-train pickup stopped');
        if (res.gained <= 0 && held(id) <= before && required) throw Error('ranged-train pickup effect missing ' + id);
        return Math.max(0, held(id) - before);
    };
    type Stop = { x: number; z: number };
    const same = (a: Stop, b: Stop) => a.x === b.x && a.z === b.z;
    const faladorSite = entry.x === FALADOR_BANK.x && entry.z === FALADOR_BANK.z;
    const siteBank = faladorSite ? FALADOR_BANK : BANK;
    const sitePen = faladorSite ? FALADOR_PEN : PEN;
    const penBounds = faladorSite ? FALADOR_BOUNDS : LUMBRIDGE_BOUNDS;
    const mainlandFood = entry.x === BANK.x && entry.z === BANK.z;
    const foodRoute = (from: Stop, to: Stop) => mainlandFood && ((same(from, BANK) && same(to, WYDIN)) || (same(from, WYDIN) && same(to, BANK)));
    const tripAccount = () => {
        const actor = accountOf(sess);
        return { ...actor, skills: { ...actor.skills, magic: 0 }, items: [], counts: {}, worn: [], coins: coins() };
    };
    const queued: { from: Stop; to: Stop; plan: ReturnType<typeof planTripOffThread> }[] = [];
    const queue = (from: Stop, to: Stop) => {
        if (foodRoute(from, to) || queued.some(q => same(q.from, from) && same(q.to, to))) return;
        const plan = planTripOffThread({ ...from, level: 0 }, { ...to, level: 0 }, tripAccount());
        plan.catch(() => {});
        queued.push({ from, to, plan });
    };
    const travel = async (to: Stop, next: readonly (readonly [Stop, Stop])[] = []) => {
        const p = st()?.player;
        if (!p) throw Error('ranged-train travel state unknown');
        const corridor = p.level === 0 ? (near(BANK, 6) && foodRoute(BANK, to) ? FOOD_OUT : near(WYDIN, 2) && foodRoute(WYDIN, to) ? FOOD_BACK : null) : null;
        if (corridor) {
            if (over() || sustain.failure() || hp() <= 6) throw Error('ranged-train travel deadline/health/stop');
            const wallet = coins();
            await walk(corridor);
            const paid = wallet - coins();
            travelSpent += paid;
            coinsSpent += paid;
            if (over() || !near(to, 2) || paid !== 0) throw Error('ranged-train mainland food walk effect/stop/fare unobserved');
            return;
        }
        const i = queued.findIndex(q => same(q.to, to) && p.level === 0 && Math.max(Math.abs(p.worldX - q.from.x), Math.abs(p.worldZ - q.from.z)) <= 2);
        const ready = i < 0 ? undefined : queued.splice(i, 1)[0]!.plan.catch(() => null);
        const fresh = () => planTripOffThread({ x: p.worldX, z: p.worldZ, level: p.level }, { ...to, level: 0 }, tripAccount(),
            undefined, undefined, 0, { recordTimeout: true });
        const first = ready ?? fresh();
        for (const [a, b] of next) queue(a, b);
        const plan = (await first) ?? (ready ? await fresh() : null);
        if (over() || sustain.failure() || hp() <= 6) throw Error('ranged-train travel deadline/health/stop');
        if (!plan || plan.bank || plan.legs.some(l => l.kind === 'travel' && (l.travel.runes.length || l.travel.needs.some(n => 'held' in n)))) {
            throw Error('ranged-train funded travel unavailable');
        }
        const fare = routeFares(plan.legs);
        const wallet = coins();
        if (fare > preparationFunds(sumCounts(owned(), [COINS]), coinsSpent, o.maxSpend, o.coinReserve) || fare > wallet) {
            throw Error('ranged-train travel budget refused');
        }
        const ac = new AbortController();
        const offTravel = s.onTick(() => {
            if (over() || sustain.failure() || hp() <= 6) ac.abort('ranged-train travel deadline/health/stop');
        });
        try {
            const r = await walkRoute(sess, plan.legs, { signal: ac.signal, legTimeoutTicks: 100, maxRetriesPerLeg: 1 });
            const paid = wallet - coins();
            travelSpent += paid;
            coinsSpent += paid;
            if (!r.ok || !near(to, 2) || paid !== fare) throw Error('ranged-train travel effect/fare unobserved ' + JSON.stringify(r));
        } finally {
            offTravel();
        }
    };
    const fund = async () => {
        const amount = preparationFunds(sumCounts(owned(), [COINS]), coinsSpent, o.maxSpend, o.coinReserve);
        await withdraw(COINS, Math.min(stored(COINS), Math.max(0, amount - coins())));
        coinsWithdrawn++;
    };
    const wantFood = () => ([o.foodId, 333, 329, 1985].some(id => countPackItems(owned(), id) >= o.food) || hp() < 25 ? o.food : 0);
    const stageFood = async () => {
        const available = [o.foodId, 333, 329, 1985].find(id => countPackItems(owned(), id) >= o.food);
        if (available) {
            foodId = available;
            return;
        }
        if (hp() >= 25) return;
        foodId = 1985;
        const need = Math.max(0, o.food - countPackItems(owned(), foodId));
        await fund();
        await close();
        await travel(WYDIN, [[WYDIN, BANK]]);
        if (!(await s.bot.openShop(/^wydin$/i)).success || !(await waitUntil(s, () => !!st()?.shop?.isOpen, { timeoutTicks: 10 }))) {
            throw Error('ranged-train food shop unavailable');
        }
        const shelf = st()?.shop?.shopItems.find(i => i.id === foodId);
        console.log('RANGED_TRAIN_FOOD_STOCK ' + JSON.stringify(shelf ?? null));
        if (!shelf || shelf.count < need) throw Error('ranged-train prerequisite: food stock short');
        const r = await buyWithBudget(s.bot, s.sdk, shelf.name, need, 0, preparationFunds(sumCounts(owned(), [COINS]), coinsSpent, o.maxSpend, o.coinReserve));
        foodBought += r.bought;
        foodPurchases[foodId] = (foodPurchases[foodId] ?? 0) + r.bought;
        foodSpent += r.spent;
        coinsSpent += r.spent;
        if (r.bought !== need || r.spent <= 0) throw Error('ranged-train food purchase unobserved');
        await s.bot.closeShop();
        if (!(await waitUntil(s, () => !st()?.shop?.isOpen, { timeoutTicks: 5 }))) throw Error('ranged-train food shop close unobserved');
        await travel(siteBank);
        await open();
        await deposit([foodId, COINS]);
        bankReady = true;
    };
    const restock = async (bowReq: number) => {
        if (o.buyArrows <= 0 || o.maxSpend <= coinsSpent) return;
        // The walk to Lowe costs hundreds of ticks and an arrow about one coin: a visit buys the full BUY_ARROWS.
        const wanted = arrowRestock(sumCounts(owned(), usableArrows(bowReq, level())), o.minArrows, o.buyArrows);
        if (!wanted) return;
        const arrow = ARROWS.find(a => a.id === o.buyArrowId)!;
        if (arrow.req > bowReq || arrow.req > level()) throw Error('ranged-train prerequisite: bought arrow unusable with chosen bow');
        const funds = Math.min(stored(COINS), preparationFunds(sumCounts(owned(), [COINS]), coinsSpent, o.maxSpend, o.coinReserve));
        if (funds <= 0) return;
        const before = coins();
        await withdraw(COINS, funds);
        coinsWithdrawn += coins() - before;
        await close();
        shopVisits++;
        if (faladorSite) await travel(LOWE);
        else await walk([{ ...LOWE, tol: 2 }]);
        if (!(await openShopWithDoor(s.bot, /^lowe$/i, () => waitUntil(s, () => !!st()?.shop?.isOpen, { timeoutTicks: 10 })))) {
            throw Error('ranged-train Lowe shop unavailable');
        }
        let got = 0;
        for (let round = 0; round < 30 && got < wanted && !over(); round++) {
            const shelf = st()?.shop?.shopItems.find(i => i.id === arrow.id);
            if (!shelf) throw Error('ranged-train Lowe stock line missing ' + arrow.id);
            const amount = Math.min(10, wanted - got, shelf.count);
            if (amount <= 0) break;
            const wallet = coins();
            const pack = held(arrow.id);
            await buyWithBudget(s.bot, s.sdk, shelf.name, amount, 0, preparationFunds(sumCounts(owned(), [COINS]), coinsSpent, o.maxSpend, o.coinReserve));
            if (!(await waitUntil(s, () => held(arrow.id) > pack, { timeoutTicks: 10 }))) break;
            const n = held(arrow.id) - pack;
            const paid = wallet - coins();
            if (paid <= 0 || n <= 0) throw Error('ranged-train purchase effect unobserved');
            got += n;
            bought += n;
            coinsSpent += paid;
            if (coinsSpent > o.maxSpend || sumCounts(owned(), [COINS]) < o.coinReserve) throw Error('ranged-train shop budget violated');
        }
        await s.bot.closeShop();
        if (!(await waitUntil(s, () => !st()?.shop?.isOpen, { timeoutTicks: 5 }))) throw Error('ranged-train shop close unobserved');
        console.log('RANGED_TRAIN_BUY ' + JSON.stringify({ id: arrow.id, bought: got, coinsSpent, coins: coins(), tick: s.tick() }));
        if (faladorSite) await travel(siteBank);
        else await walk([{ ...siteBank, tol: 1 }]);
        await open();
        await deposit([arrow.id, ...(coinsWithdrawn > 0 ? [COINS] : [])]);
    };
    try {
        if (!near(entry, 6)) await travel(entry, [[entry, WYDIN], [WYDIN, siteBank]]);
        await open();
        initial = [...snapshot, ...entryItems];
        await deposit(inv().map(i => i.id));
        if (sumCounts(owned(), [COINS]) < o.coinReserve) throw Error('ranged-train prerequisite: coin reserve short');
        await stageFood();
        if (!near(siteBank, 4)) {
            await fund();
            await close();
            await travel(siteBank);
            await open();
            await deposit([COINS]);
        }
        bankReady = true;
        let activeKit: { bow: number; arrow: number; thrown?: boolean } | undefined = o.kit ? { ...o.kit } : undefined;
        let switchCleanup = false;
        const ownedCounts = (): Record<number, number> => {
            const counts: Record<number, number> = {};
            for (const item of owned()) counts[item.id] = (counts[item.id] ?? 0) + item.count;
            return counts;
        };
        const switchToFallbackKit = () => {
            const next = selectRangedKitFromStock(ownedCounts(), eq().map(i => i.id), level());
            if (!next || (activeKit && next.bow === activeKit.bow && next.arrow === activeKit.arrow)) return false;
            activeKit = { bow: next.bow, arrow: next.arrow, thrown: next.thrown };
            switchCleanup = true;
            return true;
        };
        for (trips = 0; trips < o.maxTrips && level() < o.target && !over(); ) {
            const deposWeapons = switchCleanup;
            if (switchCleanup) {
                await unequip([...ALL_AMMO_IDS, ...BOW_IDS]);
                switchCleanup = false;
            }
            const kitThrown = !!activeKit && (!!activeKit.thrown || activeKit.arrow === 0);
            await deposit([BONES, CHICKEN, FEATHER, ...ALL_AMMO_IDS, ...(kitThrown && activeKit ? [activeKit.bow] : []), ...(deposWeapons ? BOW_IDS : [])]);
            let bow: { id: number; req: number };
            let arrow: { id: number; count: number };
            if (kitThrown && activeKit) {
                const thrownDef = THROWN_WEAPONS.find(t => t.id === activeKit!.bow && t.req <= level());
                if (!thrownDef || countPackItems(owned(), thrownDef.id) < MIN_TRIP_ARROWS) {
                    if (switchToFallbackKit()) continue;
                    stop = 'ammo-short';
                    break;
                }
                bow = { id: thrownDef.id, req: thrownDef.req };
                arrow = { id: thrownDef.id, count: countPackItems(owned(), thrownDef.id) };
                const foodTarget = wantFood();
                if (foodTarget > 0 && countPackItems(owned(), foodId) < foodTarget) await stageFood();
                const food = Math.max(0, foodTarget - held(foodId));
                if (stored(foodId) < food) throw Error('ranged-train prerequisite: stage unnoted food ' + foodId);
                if (28 - inv().length < (o.loot === false ? 0 : 2 * o.killsPerTrip) + 5 + food) throw Error('ranged-train prerequisite: pack needs loot and unequipped-kit slots');
                await withdraw(thrownDef.id, Math.min(o.ammo, stored(thrownDef.id)));
                await withdraw(foodId, food);
                await close();
                if (st()?.autoRetaliateEnabled) await s.direct({ type: 'clickComponent', componentId: 151, reason: 'Ranged exact target XP: auto-retaliate OFF' });
                if (!(await waitUntil(s, () => st()?.autoRetaliateEnabled === false, { timeoutTicks: 8 }))) throw Error('ranged-train auto-retaliate OFF unobserved');
                if (held(thrownDef.id) > 0) await equip(thrownDef.id);
                await s.sdk.sendSetCombatStyle(1);
                if (
                    !(await waitUntil(
                        s,
                        () => {
                            const c = st()?.combatStyle;
                            return !!c?.known && c.currentStyle === 1 && c.styles.some(i => i.index === 1 && i.trainsSkills.length === 1 && i.trainsSkills[0] === 'Ranged');
                        },
                        { timeoutTicks: 10 },
                    ))
                ) {
                    throw Error('ranged-train rapid style unobserved');
                }
                bowUsed = thrownDef.id;
                arrowUsed = thrownDef.id;
                trips++;
                stopAmmo();
                let lastAmmo = countPackItems(inv(), thrownDef.id) + countPackItems(eq(), thrownDef.id);
                stopAmmo = s.onTick(() => {
                    const a = countPackItems(inv(), thrownDef.id) + countPackItems(eq(), thrownDef.id);
                    shots += Math.max(0, lastAmmo - a);
                    lastAmmo = a;
                });
                console.log('RANGED_TRAIN_TRIP ' + JSON.stringify({ trip: trips, bow: thrownDef.id, arrow: 0, ammo: lastAmmo, level: level(), tick: s.tick() }));
                await (faladorSite ? travel(sitePen, [[sitePen, siteBank]]) : walk(OUT));
            } else {
                const chosenBow = activeKit ? BOWS.find(b => b.id === activeKit!.bow && b.req <= level() && countPackItems(owned(), b.id) > 0) : bestBow(owned(), level());
                if (!chosenBow) {
                    if (activeKit && switchToFallbackKit()) continue;
                    throw Error('ranged-train prerequisite: no owned bow usable at Ranged ' + level());
                }
                if (sumCounts(owned(), usableArrows(chosenBow.req, level())) < o.minArrows) await restock(chosenBow.req);
                const chosenArrow = activeKit
                    ? usableArrows(chosenBow.req, level()).includes(activeKit.arrow) && countPackItems(owned(), activeKit.arrow) >= MIN_TRIP_ARROWS
                        ? { id: activeKit.arrow, count: countPackItems(owned(), activeKit.arrow) }
                        : undefined
                    : chooseArrow(owned(), chosenBow.req, level());
                if (!chosenArrow) {
                    if (activeKit && switchToFallbackKit()) continue;
                    stop = 'ammo-short';
                    break;
                }
                bow = chosenBow;
                arrow = chosenArrow;
                const foodTarget = wantFood();
                if (foodTarget > 0 && countPackItems(owned(), foodId) < foodTarget) await stageFood();
                const food = Math.max(0, foodTarget - held(foodId));
                if (stored(foodId) < food) throw Error('ranged-train prerequisite: stage unnoted food ' + foodId);
                if (28 - inv().length < (o.loot === false ? 0 : 2 * o.killsPerTrip) + 5 + food) throw Error('ranged-train prerequisite: pack needs loot and unequipped-kit slots');
                if (!countPackItems(eq(), bow.id) && !held(bow.id)) await withdraw(bow.id, 1);
                await withdraw(arrow.id, Math.min(o.ammo, stored(arrow.id)));
                await withdraw(foodId, food);
                await close();
                if (st()?.autoRetaliateEnabled) await s.direct({ type: 'clickComponent', componentId: 151, reason: 'Ranged exact target XP: auto-retaliate OFF' });
                if (!(await waitUntil(s, () => st()?.autoRetaliateEnabled === false, { timeoutTicks: 8 }))) throw Error('ranged-train auto-retaliate OFF unobserved');
                if (!countPackItems(eq(), bow.id)) await equip(bow.id);
                if (held(arrow.id) > 0) await equip(arrow.id);
                await s.sdk.sendSetCombatStyle(1);
                if (
                    !(await waitUntil(
                        s,
                        () => {
                            const c = st()?.combatStyle;
                            return !!c?.known && c.currentStyle === 1 && c.styles.some(i => i.index === 1 && i.trainsSkills.length === 1 && i.trainsSkills[0] === 'Ranged');
                        },
                        { timeoutTicks: 10 },
                    ))
                ) {
                    throw Error('ranged-train rapid style unobserved');
                }
                bowUsed = bow.id;
                arrowUsed = arrow.id;
                trips++;
                stopAmmo();
                let lastAmmo = sumCounts(inv(), ARROW_IDS) + sumCounts(eq(), ARROW_IDS);
                stopAmmo = s.onTick(() => {
                    const a = sumCounts(inv(), ARROW_IDS) + sumCounts(eq(), ARROW_IDS);
                    shots += Math.max(0, lastAmmo - a);
                    lastAmmo = a;
                });
                console.log('RANGED_TRAIN_TRIP ' + JSON.stringify({ trip: trips, bow: bow.id, arrow: arrow.id, ammo: lastAmmo, level: level(), tick: s.tick() }));
                await (faladorSite ? travel(sitePen, [[sitePen, siteBank]]) : walk(OUT));
            }
            if (!near(sitePen, faladorSite ? 2 : 0)) throw Error('ranged-train coop entry unobserved');
            const trainSwingTracker = createCombatSwingTracker(s);
            const trainPrayerFlicker = createPvmPrayerFlicker(s, { style: 'ranged', mode: '1t', includeDefence: false });
            const trainCooldown = { lastPotTick: -10, lastBuryTick: -10 };
            const selfSlot = (s.client as { selfSlot?: number } | undefined)?.selfSlot;
            let tripKills = 0;
            let lostTargets = 0;
            let lastProgress = s.tick();
            let penReturn = false;
            try {
            while (tripKills < o.killsPerTrip && lostTargets < 5 && level() < o.target && !over() && s.tick() - start < o.cap - 500) {
                await heal();
                if (held(arrow.id) + countPackItems(eq(), arrow.id) < (kitThrown ? MIN_TRIP_ARROWS : 1)) break;
                if (shouldEquipRecoveredArrows(countPackItems(eq(), arrow.id), held(arrow.id))) await equip(arrow.id);
                const target = selectRangedTarget(st()?.nearbyNpcs ?? [], st()?.player?.level, penBounds);
                if (!target) {
                    await trainPrayerFlicker.tick(false);
                    if (s.tick() - lastProgress > 120) throw Error('ranged-train no target progress');
                    if (!penReturn && !near(sitePen, faladorSite ? 2 : 0)) {
                        penReturn = true;
                        await walk([{ ...sitePen, tol: faladorSite ? 2 : 0 }]);
                        continue;
                    }
                    await waitTicks(s, 1);
                    continue;
                }
                if (target.distance > 7) await walk([{ x: target.tileX ?? target.x, z: target.tileZ ?? target.z, tol: 3 }]);
                const fresh = st()?.nearbyNpcs.find(n => n.index === target.index && n.id === target.id);
                if (!fresh || fresh.inCombat) continue;
                const stacks = () => {
                    const m = new Map<string, number>();
                    for (const i of ground()) m.set(`${i.id}:${i.x}:${i.z}`, (m.get(`${i.id}:${i.x}:${i.z}`) ?? 0) + i.count);
                    return m;
                };
                const beforeXp = xp();
                const beforeGround = stacks();
                const attackStarted = s.tick();
                let x = fresh.tileX ?? fresh.x;
                let z = fresh.tileZ ?? fresh.z;
                let seenXp = xp();
                let gone = false;
                let goneAt = 0;
                let credited = false;
                let retries = 0;
                let lastAttack = attackStarted;
                const atk = await attackNpcNonBlocking(s, fresh, { xp, stop: over });
                if (!atk.success) {
                    lostTargets = lostInARow(lostTargets, false);
                    await waitTicks(s, 1);
                    continue;
                }
                const atkOp = findAttackOp(fresh);
                const atkRef = atkOp !== undefined ? { npcIndex: fresh.index, optionIndex: atkOp } : undefined;
                const trainBudget = new TickInputBudget(() => s.tick());
                lastProgress = s.tick();
                let emptySince: number | undefined;
                const canReAttackTrain = () => !over() && !gone && !credited && countPackItems(eq(), arrow.id) > 0;
                try {
                    while (!over() && s.tick() - start < o.cap - 500) {
                        trainSwingTracker.observe();
                        if (hasComboKarambwan(inv())) {
                            await sustainCombatTick(s, {
                                foodIds: [foodId],
                                eatAt: 6,
                                reAttack: atkRef,
                                canReAttack: canReAttackTrain,
                                tracker: trainSwingTracker,
                                budget: trainBudget,
                                allowNormalFood: false,
                            });
                        }
                        await heal();
                        const current = gone ? undefined : st()?.nearbyNpcs.find(n => n.index === target.index && n.id === target.id);
                        if (current) {
                            x = current.tileX ?? current.x;
                            z = current.tileZ ?? current.z;
                        } else if (!gone) {
                            gone = true;
                            goneAt = s.tick();
                        }
                        if (xp() > seenXp) {
                            seenXp = xp();
                            lastProgress = s.tick();
                        }
                        const delta = (id: number) => countPackItems(ground().filter(i => i.x === x && i.z === z), id) - (beforeGround.get(`${id}:${x}:${z}`) ?? 0);
                        if (s.tick() - attackStarted > 180) throw Error('ranged-train engagement exceeds admitted regen budget');
                        if (rangedCredit(gone, xp() - beforeXp, delta(BONES), delta(CHICKEN), s.tick() - attackStarted)) {
                            credited = true;
                            break;
                        }
                        if (
                            !gone
                            && seenXp === beforeXp
                            && current
                            && selfSlot !== undefined
                            && current.inCombat
                            && current.targetIndex !== undefined
                            && current.targetIndex >= 0
                            && current.targetIndex !== 32768 + selfSlot
                        ) {
                            break;
                        }
                        if (!over() && current && !gone && atkRef && levelUpHoldsFight(s, st()) && trainBudget.consume(1)) {
                            // Attacking closes the level-up box via clearPendingAction() and keeps shooting the target.
                            await s.direct({ type: 'interactNpc', ...atkRef, reason: 'SDK' });
                        }
                        if (gone && s.tick() - goneAt >= LOOT_WINDOW) {
                            const appeared = [...stacks()]
                                .filter(([k, n]) => [BONES, CHICKEN].some(id => k.startsWith(id + ':')) && n > (beforeGround.get(k) ?? 0))
                                .map(([k, n]) => `${k}+${n - (beforeGround.get(k) ?? 0)}`);
                            console.log(
                                'RANGED_TRAIN_LOST ' +
                                    JSON.stringify({
                                        index: target.index,
                                        id: target.id,
                                        attackTick: attackStarted,
                                        goneAt,
                                        tick: s.tick(),
                                        tile: { x, z },
                                        xp: xp() - beforeXp,
                                        bones: delta(BONES),
                                        chicken: delta(CHICKEN),
                                        appeared,
                                    }),
                            );
                            break;
                        }
                        if (current && !gone) {
                            const equipped = countPackItems(eq(), arrow.id);
                            emptySince = equipped ? undefined : emptySince ?? s.tick();
                            const reload = rangedReload(equipped, held(arrow.id), s.tick() - (emptySince ?? s.tick()));
                            if (reload === 'restock') break;
                            if (reload === 'settle') { await waitTicks(s, 1); continue; }
                            if (reload === 'equip') {
                                await equip(arrow.id);
                                if (canReAttackTrain()) await attackNpcNonBlocking(s, current, { xp, stop: over });
                                lastAttack = s.tick();
                                continue;
                            }
                        }
                        if (current && !gone && s.tick() - lastProgress >= 8 && s.tick() - lastAttack >= 8 && retries < 3) {
                            retries++;
                            lastAttack = s.tick();
                            await attackNpcNonBlocking(s, current, { xp, stop: over });
                        } else if (current && !gone) {
                            await trainPrayerFlicker.tick(true, atkRef, trainBudget);
                            await weaveCooldownTick(s, {
                                target: atkRef,
                                canReAttack: canReAttackTrain,
                                tracker: trainSwingTracker,
                                budget: trainBudget,
                                allowBoostPotions: true,
                                allowBury: false,
                                allowLoot: false,
                                cooldownState: trainCooldown,
                            });
                        }
                        if (s.tick() - lastProgress > 120) throw Error('ranged-train combat/credit stalled');
                        await waitTicks(s, 1);
                    }
                } finally {
                    clearPendingPostDelayAction(s);
                }
                lostTargets = lostInARow(lostTargets, credited);
                if (!credited) continue;
                let lootedKillTile = false;
                if (o.loot === false && keepBonePickup(o.keepBones ?? 0, bonesPicked, inv().length)) {
                    bonesPicked += await pickup(BONES, x, z, false);
                    lootedKillTile = true;
                }
                if (o.loot !== false) {
                    bonesPicked += await pickup(BONES, x, z, false);
                    chickenPicked += await pickup(CHICKEN, x, z, false);
                    lootedKillTile = true;
                }
                kills++;
                tripKills++;
                lastProgress = s.tick();
                penReturn = false;
                if (o.loot !== false && ground().some(i => i.id === FEATHER && i.x === x && i.z === z)) await pickup(FEATHER, x, z, false);
                const totalAmmoNow = sumCounts(inv(), ARROW_IDS) + sumCounts(eq(), ARROW_IDS);
                for (const item of selectRecoveredArrows(ground(), arrow.id, { x, z }, totalAmmoNow, lootedKillTile, penBounds, i => canSessionLootGroundItem(s, i))) {
                    picked += await pickup(item.id, item.x, item.z, false);
                }
                console.log('RANGED_TRAIN_KILL ' + JSON.stringify({ kills, level: level(), xp: xp() - startXp, ammo: sumCounts(inv(), ARROW_IDS) + sumCounts(eq(), ARROW_IDS), picked, hp: hp(), tick: s.tick() }));
                const carriedAmmo = held(arrow.id) + countPackItems(eq(), arrow.id);
                const upgradeBowId = activeKit ? undefined : bestBow(owned(), level())?.id;
                const upgradeArrowId = activeKit ? undefined : chooseArrow(owned(), bow.req, level())?.id;
                if (kitThrown && activeKit
                    ? countPackItems(owned(), activeKit.bow) < MIN_TRIP_ARROWS
                    : shouldEndRangedTrainTrip({ carriedAmmo, activeKit: !!activeKit, bowId: bow.id, arrowId: arrow.id, nextBowId: upgradeBowId, nextArrowId: upgradeArrowId })) {
                    break;
                }
            }
            } finally {
                await trainPrayerFlicker.stop().catch(() => undefined);
                trainSwingTracker.dispose();
            }
            stopAmmo();
            if (over()) break;
            if (faladorSite) await travel(siteBank);
            else await walk(BACK);
            if (!near(siteBank, 4)) throw Error('ranged-train bank return unobserved');
            if (level() < o.target && trips < o.maxTrips && !over()) await open();
        }
        if (level() >= o.target) stop = 'target-level';
        else if (o.stop?.()) stop = 'stop-file';
        else if (trips >= o.maxTrips && stop === 'cap') stop = 'max-trips';
    } catch (e) {
        failure = String(e);
    } finally {
        stopAmmo();
        cleanup = true;
        await sustain.settle();
        if (sustain.failure()) failure = [failure, sustain.failure()].filter(Boolean).join('; ');
        if (!ended && !died && initial) {
            try {
                if (st()?.shop?.isOpen) await s.bot.closeShop();
                if (st()?.bank?.isOpen) await close();
                if (!near(siteBank, 4)) {
                    if (!bankReady) await travel(entry);
                    else if (faladorSite) await travel(siteBank);
                    else if ((st()?.player?.worldZ ?? 0) < 3380) await walk(BACK);
                    else await walk([{ ...siteBank, tol: 1 }]);
                }
                await unequip([...ALL_AMMO_IDS, ...BOW_IDS]);
                for (const id of originalEquipment) if (!eq().some(i => i.id === id)) await equip(id);
                await open();
                await deposit([...BOW_IDS, ...ALL_AMMO_IDS, foodId, BONES, CHICKEN, FEATHER, ...(coinsWithdrawn > 0 ? [COINS] : [])]);
                await close();
                if (st()?.autoRetaliateEnabled !== originalRetaliate) {
                    await s.direct({ type: 'clickComponent', componentId: originalRetaliate ? 150 : 151, reason: 'restore original auto-retaliate' });
                    if (!(await waitUntil(s, () => st()?.autoRetaliateEnabled === originalRetaliate, { timeoutTicks: 8 }))) {
                        throw Error('ranged-train auto-retaliate restore unobserved');
                    }
                }
            } catch (e) {
                failure = [failure, 'cleanup ' + String(e)].filter(Boolean).join('; ');
            }
        }
        off();
    }
    const final = owned();
    const total = (items: readonly Item[] | undefined, id: number) => countPackItems(items ?? [], id);
    const arrows = arrowAccount(sumCounts(initial ?? [], ALL_AMMO_IDS), bought, sumCounts(final, ALL_AMMO_IDS), shots);
    const coinDebit = total(initial, COINS) - total(final, COINS);
    const loot = new Set([BONES, CHICKEN, FEATHER, 329, 333, 1985, COINS, ...ALL_AMMO_IDS]);
    const preserved = !!initial && [...new Set([...initial.map(i => i.id), ...final.map(i => i.id)])].every(id => loot.has(id) || total(initial, id) === total(final, id));
    const equipmentRestored = JSON.stringify(eq().map(i => i.id).sort()) === JSON.stringify([...originalEquipment].sort());
    const accounting =
        !!initial
        && arrows.ok
        && coinDebit === coinsSpent
        && coinsSpent <= o.maxSpend
        && total(final, COINS) >= o.coinReserve
        && [329, 333, 1985].every(id => total(final, id) === total(initial, id) + (foodPurchases[id] ?? 0) - (foodConsumed[id] ?? 0))
        && total(final, BONES) - total(initial, BONES) === bonesPicked
        && total(final, CHICKEN) - total(initial, CHICKEN) === chickenPicked;
    const targetMet = level() >= o.target;
    return {
        ok: !failure && !died && !ended && targetMet && preserved && accounting && equipmentRestored,
        targetMet,
        stop,
        targetLevel: o.target,
        startLevel,
        finalLevel: level(),
        xpGain: xp() - startXp,
        bow: bowUsed,
        arrow: arrowUsed,
        trips,
        kills,
        bonesPicked,
        chickenPicked,
        shots,
        picked,
        arrowsSpent: arrows.spent,
        arrowsBought: bought,
        coinsSpent,
        coinDebit,
        foodId,
        foodBought,
        foodSpent,
        foodPurchases,
        foodConsumed,
        travelSpent,
        shopVisits,
        eaten,
        hpMin,
        hp: hp(),
        died,
        ticks: s.tick() - start,
        preserved,
        accounting,
        equipmentRestored,
        failure: failure || '-',
    };
}

export function recoveryBank(p: { worldX: number; worldZ: number; level: number }) {
    if (p.worldX < 2850) return { x: 2619, z: 3332 };
    if (p.worldX >= 2880 && p.worldX <= 3050 && p.worldZ >= 3250 && p.worldZ <= 3550) return FALADOR_BANK;
    return BANK;
}

export function needsRangedRecovery(p: { worldX: number; worldZ: number; level: number }, worn: readonly number[]) {
    return !rangedEntry(p) || worn.some(id => BOW_IDS.includes(id) || ARROW_IDS.includes(id));
}

export function recoveryWalker(actor: Account): Account {
    return { ...actor, skills: { ...actor.skills, magic: 0 }, items: [], counts: {}, worn: [], coins: 0 };
}

export async function recoverRangedStart(s: CombatSession, stop: () => boolean = () => false) {
    const sess = s as Session;
    const st = () => s.sdk.getState();
    const eq = () => s.sdk.getEquipment();
    if (!(await waitUntil(s, () => !!st()?.player && !!s.client && equipmentObserved(s.client), { timeoutTicks: 20 }))) {
        throw Error('ranged-train prerequisite: position/equipment unobserved');
    }
    const p = st()!.player!;
    if (!needsRangedRecovery(p, eq().map(i => i.id))) return null;
    const from = { x: p.worldX, z: p.worldZ, level: p.level };
    if (stop()) return { from, stopped: true };
    if (!rangedEntry(p)) {
        const abort = new AbortController();
        const off = s.onTick(() => {
            if (stop() && !abort.signal.aborted) abort.abort('stop requested');
        });
        let r: Awaited<ReturnType<typeof goTo>>;
        try {
            r = await goTo(sess, await getWorld(), { ...recoveryBank(p), level: 0 }, recoveryWalker(accountOf(sess)), {
                legTimeoutTicks: 100,
                signal: abort.signal,
            });
        } finally {
            off();
        }
        if (stop()) return { from, stopped: true };
        if (!r.ok) throw Error('ranged-train recovery walk failed ' + JSON.stringify(r));
    }
    for (const item of eq().filter(i => BOW_IDS.includes(i.id) || ARROW_IDS.includes(i.id))) {
        await s.bot.unequipItem(item);
        if (!(await waitUntil(s, () => !eq().some(i => i.id === item.id), { timeoutTicks: 10 }))) {
            throw Error('ranged-train recovery unequip unobserved ' + item.id);
        }
    }
    console.log('RANGED_TRAIN_RECOVERY ' + JSON.stringify({ from, to: st()?.player ? { x: st()!.player!.worldX, z: st()!.player!.worldZ } : null, tick: s.tick() }));
    return { from, stopped: false };
}

export function rangedComparisonMethod(value: string | undefined, server: string): 'chickens' | 'troopers' | undefined {
    if (!value) return;
    if (!isLocalServer(server)) throw Error('Ranged comparison override requires the local practice server');
    if (value !== 'chickens' && value !== 'troopers') throw Error('Unknown Ranged comparison method');
    return value;
}

/** Live-safe explicit site selector for strict route stages (e.g. `RANGED_SITE=chickens`). */
export function rangedSiteOverride(value: string | undefined): 'chickens' | undefined {
    if (!value) return;
    if (value === 'chickens') return value;
    throw Error('Unknown Ranged site override: ' + value);
}

export type RangedObservedAccount = {
    account: string;
    at: number;
    skills: Record<string, { level: number; xp: number }>;
    inventory: { at: number; value: Record<number, number> };
    equipment: { at: number; value: Record<number, number> } | null;
    bank: { at: number; value: Record<number, number>; generation: number } | null;
    quests: { at: number; value: Record<string, boolean | null> } | null;
    position: { at: number; value: { x: number; z: number; level: number } } | null;
    currentHP: number | undefined;
    reservations: Record<number, number>;
};

export type RangedProgressionDecision = {
    state: string;
    selected: string | null;
    step?: { script: string; args: string[]; env: Record<string, string> } | null;
    path: { method: string; step?: { script: string; args: string[]; env: Record<string, string> } | null }[];
};

export type RangedAdaptiveDeps = {
    decision?: RangedProgressionDecision;
    comparison?: 'chickens' | 'troopers';
    progressionMethods?: (account: RangedObservedAccount, targetLevel: number) => unknown[];
    chooseProgression?: (order: { kind: 'train'; skill: 'Ranged'; targetLevel: number }, account: RangedObservedAccount, methods: unknown[], opts: { now: number }) => RangedProgressionDecision;
    rangedKit?: (account: RangedObservedAccount) => { bow: number; arrow: number } | null;
    rangedBandTarget?: (account: RangedObservedAccount, target: number) => number;
};

export function rangedAccountObservation(s: CombatSession, reserve = 0, now = Date.now()): RangedObservedAccount {
    const counts = (rows: readonly { id: number; count: number }[]) => rows.reduce<Record<number, number>>((all, i) => ((all[i.id] = (all[i.id] ?? 0) + i.count), all), {});
    const bank = s.bankObservation?.();
    const p = s.sdk.getState()?.player;
    const quests = questFlags(s.client);
    return {
        account: s.name,
        at: now,
        skills: Object.fromEntries(s.sdk.getSkills().map(skill => [skill.name, { level: skill.baseLevel, xp: s.sdk.getSkillXp(skill.name) ?? 0 }])),
        inventory: { at: now, value: counts(s.sdk.getInventory()) },
        equipment: s.client && equipmentObserved(s.client) ? { at: now, value: counts(s.sdk.getEquipment()) } : null,
        bank: bank ? { at: bank.at, value: counts(bank.items), generation: bank.generation } : null,
        quests: quests ? { at: now, value: Object.fromEntries(quests.map(q => [q.name, q.state === 'unknown' ? null : q.state === 'complete'])) } : null,
        position: p ? { at: now, value: { x: p.worldX, z: p.worldZ, level: p.level } } : null,
        currentHP: s.sdk.getSkill('Hitpoints')?.level,
        reservations: reserve ? { 995: reserve } : {},
    };
}

const RANGED_SHOP_ACQUIRE: Record<string, { itemId: number; name: string; count: number; maxUnitCost: number; minRanged: number }> = {
    'ranged/lowe-buy-shortbow': { itemId: 841, name: 'Shortbow', count: 1, maxUnitCost: 100, minRanged: 1 },
    'ranged/lowe-buy-oak': { itemId: 843, name: 'Oak shortbow', count: 1, maxUnitCost: 200, minRanged: 5 },
    'ranged/lowe-buy-bronze': { itemId: 882, name: 'Bronze arrow', count: 100, maxUnitCost: 3, minRanged: 1 },
    'ranged/lowe-buy-iron': { itemId: 884, name: 'Iron arrow', count: 100, maxUnitCost: 8, minRanged: 1 },
    'ranged/lowe-buy-steel': { itemId: 886, name: 'Steel arrow', count: 100, maxUnitCost: 24, minRanged: 5 },
    'ranged/guild-buy-willow': { itemId: 849, name: 'Willow shortbow', count: 1, maxUnitCost: 1000, minRanged: 40 },
    'ranged/guild-buy-mithril': { itemId: 888, name: 'Mithril arrow', count: 250, maxUnitCost: 192, minRanged: 40 },
};
const RANGED_GE_ACQUIRE = new Set(['ranged/ge-buy-willow', 'ranged/ge-buy-mithril', 'ranged/ge-buy-maple']);
const RANGED_TRAIN_METHODS = new Set([
    'ranged/chickens',
    'ranged/chickens-oak',
    'ranged/troopers',
    'ranged/troopers-oak',
    'ranged/troopers-willow',
    'ranged/troopers-maple',
    'ranged/guild-willow-mithril',
]);
export const isRangedAcquireMethod = (method: string | null | undefined): method is string =>
    !!method && (method in RANGED_SHOP_ACQUIRE || RANGED_GE_ACQUIRE.has(method));

async function walkRangedAcquirePoint(s: CombatSession, to: { x: number; z: number }, stop?: () => boolean) {
    const sess = s as Session;
    const p = s.sdk.getState()?.player;
    if (p && p.level === 0 && Math.max(Math.abs(p.worldX - to.x), Math.abs(p.worldZ - to.z)) <= 4) return true;
    const world = await getWorld();
    const out = await combatFerryWalk(s, { x: to.x, z: to.z, level: 0 }, (tile, budgetMs) =>
        goTo(sess, world, tile, recoveryWalker(accountOf(sess)), { maxRetriesPerLeg: 2, legTimeoutTicks: 150, planBudgetMs: budgetMs }),
    );
    if (stop?.()) return false;
    const cur = s.sdk.getState()?.player;
    return out.ok && !!cur && cur.level === 0 && Math.max(Math.abs(cur.worldX - to.x), Math.abs(cur.worldZ - to.z)) <= 8;
}

async function executeRangedAcquireStep(
    s: CombatSession,
    o: RangedTrainOptions,
    method: string,
    step: RangedProgressionDecision['step'] | undefined,
    decision: RangedProgressionDecision,
    start: number,
    deps: RangedAdaptiveDeps,
) {
    const level = () => s.sdk.getSkill('Ranged')?.baseLevel ?? 0;
    const st = () => s.sdk.getState();
    const inv = () => s.sdk.getInventory();
    const bankItems = () => s.bankObservation?.()?.items ?? [];
    const total = (id: number) => countPackItems(inv(), id) + countPackItems(bankItems(), id) + countPackItems(s.sdk.getEquipment(), id);
    if (!st()?.bank?.isOpen) {
        if (!(await s.bot.openBank()).success || !(await waitUntil(s, () => !!st()?.bank?.isOpen, { timeoutTicks: 15 }))) {
            return {
                ok: false,
                acquired: false,
                targetMet: false,
                stop: 'preparation',
                targetLevel: o.target,
                finalLevel: level(),
                xpGain: 0,
                ticks: s.tick() - start,
                method,
                decision,
                coinsSpent: 0,
                coinDebit: 0,
                arrowsSpent: 0,
                failure: 'ranged acquire bank unavailable',
            };
        }
    }
    const totalCoins = total(COINS);
    const spendEnv = Number(step?.env?.MAX_SPEND ?? o.maxSpend);
    const spendCap = Number.isFinite(spendEnv) && spendEnv >= 0 ? Math.min(o.maxSpend, spendEnv) : o.maxSpend;
    const budget = preparationFunds(totalCoins, 0, spendCap, o.coinReserve);
    if (method in RANGED_SHOP_ACQUIRE) {
        const spec = RANGED_SHOP_ACQUIRE[method]!;
        if (level() < spec.minRanged) {
            return {
                ok: false,
                acquired: false,
                targetMet: false,
                stop: 'preparation',
                targetLevel: o.target,
                finalLevel: level(),
                xpGain: 0,
                ticks: s.tick() - start,
                method,
                decision,
                coinsSpent: 0,
                coinDebit: 0,
                arrowsSpent: 0,
                failure: `progression requires Ranged ${spec.minRanged} for ${method}`,
            };
        }
        const maxEnv = Number(step?.env?.MAX_ITEMS);
        const wanted = Number.isSafeInteger(maxEnv) && maxEnv > 0 ? Math.min(spec.count, maxEnv) : spec.count;
        const minNeed = Math.min(spec.maxUnitCost, totalCoins);
        if (budget < spec.maxUnitCost && budget < 1) {
            await s.bot.closeBank();
            return {
                ok: false,
                acquired: false,
                targetMet: false,
                stop: 'preparation',
                targetLevel: o.target,
                finalLevel: level(),
                xpGain: 0,
                ticks: s.tick() - start,
                method,
                decision,
                coinsSpent: 0,
                coinDebit: 0,
                arrowsSpent: 0,
                failure: `ranged acquire budget short for ${spec.name}: budget=${budget} min=${minNeed}`,
            };
        }
        const p = st()?.player;
        const hicktonItems = [841, 843, 882, 884];
        const useDargaud = method.startsWith('ranged/guild-');
        const useHickton = !useDargaud && !!p && p.worldX < 2850 && hicktonItems.includes(spec.itemId);
        const shop = useDargaud
            ? { npc: /^bow and arrow salesman$/i, spot: { x: 2673, z: 3434 }, bank: { x: 2727, z: 3492 } }
            : useHickton
                ? { npc: /^hickton$/i, spot: { x: 2821, z: 3444 }, bank: { x: 2809, z: 3441 } }
                : { npc: /^lowe$/i, spot: LOWE, bank: BANK };
        const packCoins = countPackItems(inv(), COINS);
        const needWithdraw = Math.max(0, budget - packCoins);
        let withdrawn = 0;
        if (needWithdraw > 0 && countPackItems(bankItems(), COINS) > 0) {
            const amt = Math.min(needWithdraw, countPackItems(bankItems(), COINS));
            if (amt > 0) {
                const beforeW = countPackItems(inv(), COINS);
                await s.bot.withdrawItem({ id: COINS, name: 'Coins', count: amt, slot: 0 } as any, amt);
                await waitUntil(s, () => countPackItems(inv(), COINS) > beforeW, { timeoutTicks: 8 });
                withdrawn = Math.max(0, countPackItems(inv(), COINS) - beforeW);
            }
        }
        await s.bot.closeBank();
        await waitUntil(s, () => !st()?.bank?.isOpen, { timeoutTicks: 5 });
        if (o.stop?.()) {
            return {
                ok: false,
                acquired: false,
                targetMet: false,
                stop: 'stop-file',
                targetLevel: o.target,
                finalLevel: level(),
                xpGain: 0,
                ticks: s.tick() - start,
                method,
                decision,
                coinsSpent: 0,
                coinDebit: 0,
                arrowsSpent: 0,
            };
        }
        const beforeWalkOut = total(COINS);
        const walked = await walkRangedAcquirePoint(s, shop.spot, o.stop);
        const fareOut = Math.max(0, beforeWalkOut - total(COINS));
        let bought = 0;
        let spent = 0;
        if (walked && !o.stop?.()) {
            if (await openShopWithDoor(s.bot, shop.npc, () => waitUntil(s, () => !!st()?.shop?.isOpen, { timeoutTicks: 10 }))) {
                const wallet = countPackItems(inv(), COINS);
                const allowed = Math.min(Math.max(0, budget - fareOut), wallet);
                if (allowed > 0) {
                    const res = await buyWithBudget(s.bot, s.sdk, spec.name, wanted, Math.max(0, wallet - allowed), allowed);
                    bought = res.bought;
                    spent = res.spent;
                }
                await s.bot.closeShop();
                await waitUntil(s, () => !st()?.shop?.isOpen, { timeoutTicks: 5 });
            }
        }
        const beforeWalkBack = total(COINS);
        await walkRangedAcquirePoint(s, shop.bank, o.stop);
        const fareBack = Math.max(0, beforeWalkBack - total(COINS));
        const travelSpent = fareOut + fareBack;
        if ((await s.bot.openBank()).success && (await waitUntil(s, () => !!st()?.bank?.isOpen, { timeoutTicks: 12 }))) {
            for (const id of [spec.itemId, ...(withdrawn > 0 || spent > 0 || travelSpent > 0 ? [COINS] : [])]) {
                for (const slot of inv().filter(i => i.id === id)) await s.bot.depositItem(slot as any, slot.count);
            }
            await waitTicks(s, 1);
            await s.bot.closeBank();
            await waitUntil(s, () => !st()?.bank?.isOpen, { timeoutTicks: 5 });
        }
        const coinsAfter = total(COINS);
        const debit = Math.max(0, totalCoins - coinsAfter);
        const reconciled = coinsAfter >= o.coinReserve && debit <= o.maxSpend && debit === spent + travelSpent;
        const ok = bought > 0 && reconciled && !o.stop?.();
        return {
            ok,
            acquired: ok,
            targetMet: false,
            stop: ok ? 'acquire' : 'preparation',
            targetLevel: o.target,
            finalLevel: level(),
            xpGain: 0,
            ticks: s.tick() - start,
            method,
            decision,
            coinsSpent: debit,
            coinDebit: debit,
            travelSpent,
            arrowsSpent: 0,
            bow: BOW_IDS.includes(spec.itemId) ? spec.itemId : 0,
            arrow: ARROW_IDS.includes(spec.itemId) ? spec.itemId : 0,
            ...(ok ? {} : { failure: bought === 0 ? `ranged acquire unavailable or empty stock for ${spec.name}` : 'ranged acquire coin reconciliation mismatch' }),
        };
    }

    const itemId = Number(step?.env?.ITEM_ID ?? (method === 'ranged/ge-buy-willow' ? 849 : method === 'ranged/ge-buy-maple' ? 853 : 888));
    const limitPrice = Number(step?.env?.LIMIT_PRICE ?? (itemId === 849 ? 2500 : itemId === 853 ? 4000 : 120));
    const reqQty = Number(step?.env?.QUANTITY ?? 1);
    const maxQty = limitPrice > 0 ? Math.min(reqQty, Math.floor(budget / limitPrice)) : 0;
    await s.bot.closeBank();
    await waitUntil(s, () => !st()?.bank?.isOpen, { timeoutTicks: 5 });
    if (!Number.isSafeInteger(itemId) || !Number.isSafeInteger(limitPrice) || limitPrice <= 0 || maxQty <= 0) {
        return {
            ok: false,
            acquired: false,
            targetMet: false,
            stop: 'preparation',
            targetLevel: o.target,
            finalLevel: level(),
            xpGain: 0,
            ticks: s.tick() - start,
            method,
            decision,
            coinsSpent: 0,
            coinDebit: 0,
            arrowsSpent: 0,
            failure: `ranged GE acquire budget short for ${method}`,
        };
    }
    const server = s.lifecycle?.server ?? 'local';
    const now = Date.now();
    const expectedOwned = step?.env?.EXPECTED_OWNED !== undefined ? Number(step.env.EXPECTED_OWNED) : undefined;
    let goal = `ranged-acquire-${itemId}`;
    let journalPath = orderPaths(server, s.name, goal).journal;
    let reused: ItemRequest | undefined;
    for (let seq = 0; seq < 50 && existsSync(journalPath); seq++) {
        try {
            const prev = JSON.parse(readFileSync(journalPath, 'utf8'));
            if (
                prev?.version === 1 &&
                ['placing', 'open', 'cancelling', 'collecting'].includes(prev.phase) &&
                prev.request?.item === itemId &&
                prev.request?.actor?.toLowerCase() === s.name.toLowerCase()
            ) {
                reused = prev.request as ItemRequest;
                break;
            }
        } catch {}
        goal = `ranged-acquire-${itemId}-${seq + 1}`;
        journalPath = orderPaths(server, s.name, goal).journal;
    }
    const req: ItemRequest =
        reused ?? {
            actor: s.name,
            server,
            goal,
            item: itemId,
            quantity: maxQty,
            ...(expectedOwned !== undefined ? { expectedOwned } : {}),
            limit: limitPrice,
            reserve: o.coinReserve,
            createdAt: now,
            reviewAt: now + 60_000,
            deadline: now + 300_000,
        };
    const res = await runOwnedItem(s as Session, req, journalPath, () => !!o.stop?.(), false, 100);
    const coinsAfter = total(COINS);
    const debit = Math.max(0, totalCoins - coinsAfter);
    const ok = res.acquired > 0 && coinsAfter >= o.coinReserve && debit <= o.maxSpend && !o.stop?.();
    return {
        ok,
        acquired: ok,
        targetMet: false,
        stop: ok ? 'acquire' : 'preparation',
        targetLevel: o.target,
        finalLevel: level(),
        xpGain: 0,
        ticks: s.tick() - start,
        method,
        decision,
        coinsSpent: debit,
        coinDebit: debit,
        arrowsSpent: 0,
        bow: BOW_IDS.includes(itemId) ? itemId : 0,
        arrow: ARROW_IDS.includes(itemId) ? itemId : 0,
        ...(ok ? {} : { failure: res.failure && res.failure !== '-' ? res.failure : `ranged GE acquire unfilled for ${method}` }),
    };
}

function ownedStockList(account: RangedObservedAccount): Item[] {
    const counts = new Map<number, number>();
    for (const container of [account.bank?.value, account.inventory.value, account.equipment?.value]) {
        if (!container) continue;
        for (const [idStr, count] of Object.entries(container)) {
            if (count > 0) counts.set(Number(idStr), (counts.get(Number(idStr)) ?? 0) + count);
        }
    }
    return [...counts].map(([id, count]) => ({ id, count }));
}

const RANGED_FOODS = [385, 373, 379, 333, 2142, 2309, 1901, 1895, 1893, 1891] as const;
const TIER_UPGRADES: Record<number, { bow: number; arrow: number; minCoins: number }> = {
    5: { bow: 843, arrow: 886, minCoins: 100 },
    20: { bow: 849, arrow: 888, minCoins: 2500 },
    30: { bow: 853, arrow: 888, minCoins: 5000 },
    40: { bow: 857, arrow: 892, minCoins: 3000 },
};

function rangedStock(a: RangedObservedAccount): Record<number, number> {
    const out: Record<number, number> = {};
    for (const obs of [a.inventory, a.equipment, a.bank]) {
        for (const [id, n] of Object.entries(obs?.value ?? {})) {
            out[Number(id)] = (out[Number(id)] ?? 0) + n;
        }
    }
    for (const [id, n] of Object.entries(a.reservations ?? {})) {
        out[Number(id)] = Math.max(0, (out[Number(id)] ?? 0) - n);
    }
    return out;
}

const rangedLevel = (a: RangedObservedAccount) =>
    Object.entries(a.skills).find(([k]) => k.toLowerCase() === 'ranged')?.[1].level ?? 0;

function rangedModelRate(
    level: number,
    kit: { bow: number; arrow: number; attack: number; strength: number; interval: number },
    hp: number,
    defence: number,
    extraTicks = 8,
) {
    const max = Math.max(1, Math.floor(0.5 + ((level + 8) * (kit.strength + 64)) / 640));
    const attack = (level + 8) * (kit.attack + 64);
    const def = (defence + 9) * 64;
    const chance = attack > def ? 1 - (def + 2) / (2 * (attack + 1)) : attack / (2 * (def + 1));
    const hit = chance / (max + 1);
    const zero = 1 - chance + hit;
    const shots = [0];
    for (let h = 1; h <= hp; h++) {
        shots[h] = (1 + Array.from({ length: max }, (_, i) => hit * shots[Math.max(0, h - i - 1)]!).reduce((n, v) => n + v, 0)) / (1 - zero);
    }
    return (hp * 100) / (shots[hp]! * kit.interval + extraTicks);
}

export function selectRangedKitFromStock(owned: Record<number, number>, equippedIds: readonly number[], level: number) {
    const equippedGear = equippedIds
        .map(id => gearById(id))
        .filter((g): g is NonNullable<ReturnType<typeof gearById>> => !!g);
    const armour = equippedGear.filter(g => !['righthand', 'lefthand', 'quiver'].includes(g.slot));
    const atk = armour.reduce((n, g) => n + g.bonuses.rangeAttack, 0);
    const str = armour.reduce((n, g) => n + g.bonuses.rangeStrength, 0);
    const shieldGear = equippedGear.find(g => g.slot === 'lefthand');
    const shieldAtk = shieldGear?.bonuses.rangeAttack ?? 0;
    const shieldStr = shieldGear?.bonuses.rangeStrength ?? 0;
    const bowOptions = BOWS.filter(b => b.req <= level && (owned[b.id] ?? 0) > 0).flatMap(b =>
        ARROWS.filter(q => q.req <= b.req && q.req <= level && (owned[q.id] ?? 0) >= MIN_TRIP_ARROWS).map(q => ({
            bow: b.id,
            arrow: q.id,
            thrown: false,
            bowLevel: b.req,
            arrows: owned[q.id]!,
            attack: atk + (gearById(b.id)?.bonuses.rangeAttack ?? 0),
            strength: str + (gearById(q.id)?.bonuses.rangeStrength ?? 0),
            interval: Math.max(1, (gearById(b.id)?.attackRate ?? 4) - 1),
        })),
    );
    const thrownOptions = THROWN_WEAPONS.filter(t => t.req <= level && (owned[t.id] ?? 0) >= MIN_TRIP_ARROWS).map(t => ({
        bow: t.id,
        arrow: 0,
        thrown: true,
        bowLevel: t.req,
        arrows: owned[t.id]!,
        attack: atk + shieldAtk + t.rangeAttack,
        strength: str + shieldStr + t.rangeStrength,
        // Rapid drops thrown rate by 1t (2t for knives/darts).
        interval: Math.max(1, t.attackRate - 1),
    }));
    const allOptions = [...bowOptions, ...thrownOptions];
    // Prefer sustainable stacks (>= 25) over tiny quest leftovers (e.g. 6-10 bronze darts from Tourist Trap).
    const sustainable = allOptions.filter(opt => opt.arrows >= MIN_SUSTAINABLE_KIT_AMMO);
    const pool = sustainable.length > 0 ? sustainable : allOptions;
    return (
        pool.sort(
            (x, y) =>
                rangedModelRate(level, y, 22, 12) - rangedModelRate(level, x, 22, 12)
                || y.strength - x.strength
                || x.bow - y.bow
                || x.arrow - y.arrow,
        )[0] ?? null
    );
}

export function rangedKit(a: RangedObservedAccount) {
    if (!a.bank || !a.inventory || !a.equipment) return null;
    return selectRangedKitFromStock(rangedStock(a), Object.keys(a.equipment.value).map(Number), rangedLevel(a));
}

export function rangedBandTarget(a: RangedObservedAccount, target: number) {
    const current = rangedKit(a);
    const level = rangedLevel(a);
    const skill = Object.keys(a.skills).find(k => k.toLowerCase() === 'ranged')!;
    const heldCoins = Math.max(
        0,
        [a.inventory, a.bank, a.equipment].reduce((n, b) => n + (b?.value[COINS] ?? 0), 0) - (a.reservations?.[COINS] ?? 0),
    );
    const owned = rangedStock(a);
    const hasSourced = (id: number, need: number, boundary: number) =>
        (owned[id] ?? 0) >= need
        || (boundary <= 40 && id in TIER_UPGRADES)
        || (id === 843 || id === 886
            ? boundary >= 5
            : id === 849 || id === 888
                ? boundary >= 20
                : id === 853
                    ? boundary >= 30
                    : id === 857 || id === 892
                        ? boundary >= 40
                        : false);
    for (const boundary of [...new Set(BOWS.map(b => b.req))].filter(n => n > level && n < target).sort((x, y) => x - y)) {
        if (current) {
            const next = rangedKit({
                ...a,
                skills: { ...a.skills, [skill]: { ...a.skills[skill]!, level: boundary } },
            });
            if (next && (next.bow !== current.bow || next.arrow !== current.arrow)) return boundary;
        }
        const up = TIER_UPGRADES[boundary];
        if (
            up
            && heldCoins >= up.minCoins
            && hasSourced(up.bow, 1, boundary)
            && hasSourced(up.arrow, 3, boundary)
            && (!current || current.bowLevel < boundary || (boundary === 5 && current.arrow === 882))
        ) {
            return boundary;
        }
    }
    return target;
}

export function chooseRangedDecision(account: RangedObservedAccount, target: number): RangedProgressionDecision {
    const level = rangedLevel(account);
    if (level >= target) {
        return { state: 'complete', selected: null, step: null, path: [] };
    }
    const step = { script: 'scripts/ranged-train.ts', args: [String(target)], env: { TARGET_LEVEL: String(target) } };
    const owned = rangedStock(account);
    const hp = Object.entries(account.skills).find(([k]) => k.toLowerCase() === 'hitpoints')?.[1].level ?? 10;
    const kit = rangedKit(account);
    if (!kit) {
        const hasBow = BOWS.some(b => b.req <= level && (owned[b.id] ?? 0) > 0);
        const hasArrow = ARROWS.some(q => q.req <= level && (owned[q.id] ?? 0) >= 3);
        // An owned bow and owned arrows with no kit from a full observation: the arrows need a better bow, and bronze arrows fit every bow.
        const observed = !!account.bank && !!account.inventory && !!account.equipment;
        const method = !hasArrow ? 'ranged/lowe-buy-bronze' : !hasBow ? 'ranged/lowe-buy-shortbow' : observed ? 'ranged/lowe-buy-bronze' : null;
        if (method) {
            const acqStep = { script: 'scripts/ranged-train.ts', args: [String(Math.min(target, 5)), '1500'], env: { TARGET_LEVEL: String(Math.min(target, 5)) } };
            return {
                state: 'acquire',
                selected: method,
                step: acqStep,
                path: [{ method, step: acqStep }],
            };
        }
        return { state: 'acquire', selected: null, step: null, path: [] };
    }
    const hasFood = RANGED_FOODS.some(id => (owned[id] ?? 0) >= 3);
    const method = hp >= 40 && hasFood ? 'ranged/troopers' : 'ranged/chickens';
    return {
        state: 'execute',
        selected: method,
        step,
        path: [{ method, step }],
    };
}

async function runAdaptiveRangedBand(
    s: CombatSession,
    o: RangedTrainOptions,
    options: RangedAdaptiveDeps = {},
) {
    const sess = s as Session;
    const start = s.tick();
    const generation = s.bankObservation?.()?.generation ?? 0;
    if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank();
    if (!(await s.bot.openBank()).success || !(await waitUntil(s, () => !!s.sdk.getState()?.bank?.isOpen && (s.bankObservation?.()?.generation ?? 0) > generation, { timeoutTicks: 20 }))) {
        throw Error('adaptive Ranged needs a fresh bank observation');
    }
    const account = rangedAccountObservation(s, o.coinReserve);
    const coins = Object.values([account.bank, account.inventory, account.equipment]).reduce((n, b) => n + (b?.value[COINS] ?? 0), 0);
    if (coins < o.coinReserve) throw Error('ranged-train prerequisite: coin reserve short');
    const decision =
        options.decision
        ?? (options.chooseProgression && options.progressionMethods
            ? options.chooseProgression({ kind: 'train', skill: 'Ranged', targetLevel: o.target }, account, options.progressionMethods(account, o.target), { now: Date.now() })
            : chooseRangedDecision(account, o.target));
    console.log('RANGED_PROGRESSION ' + JSON.stringify(decision));
    const method = options.comparison ? 'ranged/' + options.comparison : (decision.path[0]?.method ?? decision.selected);
    const step = decision.path[0]?.step ?? decision.step;
    const pickKit = (acct: RangedObservedAccount) => (options.rangedKit ? options.rangedKit(acct) : rangedKit(acct));
    if (!options.comparison && isRangedAcquireMethod(method) && (decision.state === 'acquire' || decision.state === 'execute')) {
        return executeRangedAcquireStep(s, o, method, step, decision, start, options);
    }
    await s.bot.closeBank();
    if (!(await waitUntil(s, () => !s.sdk.getState()?.bank?.isOpen, { timeoutTicks: 5 }))) throw Error('adaptive Ranged bank close unobserved');
    if (decision.state === 'complete') {
        return {
            ok: true,
            targetMet: true,
            stop: 'target-level',
            targetLevel: o.target,
            finalLevel: account.skills.Ranged!.level,
            xpGain: 0,
            ticks: s.tick() - start,
            method: null,
            decision,
        };
    }
    if (!options.comparison && (decision.state !== 'execute' || !method || !RANGED_TRAIN_METHODS.has(method))) {
        return {
            ok: false,
            targetMet: false,
            stop: 'preparation',
            targetLevel: o.target,
            finalLevel: account.skills.Ranged?.level ?? 0,
            xpGain: 0,
            ticks: s.tick() - start,
            method,
            decision,
            failure: 'progression requires ' + decision.state,
        };
    }
    const remaining = o.cap - (s.tick() - start);
    if (remaining < 800) throw Error('adaptive Ranged preparation exhausted the finite cap');
    const kit = pickKit(account);
    if (!kit) throw Error('adaptive Ranged selected kit unavailable');
    const policyStep = decision.path[0]?.step ?? decision.step;
    const declaredTarget = Number(policyStep?.env.TARGET_LEVEL ?? policyStep?.args[0] ?? o.target);
    if (!Number.isSafeInteger(declaredTarget) || declaredTarget < 1 || declaredTarget > 99) throw Error('adaptive Ranged policy target unknown');
    const bandTarget = Math.min(
        options.comparison === 'chickens'
            ? o.target
            : options.rangedBandTarget
                ? options.rangedBandTarget(account, o.target)
                : rangedBandTarget(account, o.target),
        declaredTarget,
    );
    if (method === 'ranged/chickens' || method === 'ranged/chickens-oak') {
        const r = await runRangedTrain(s, { ...o, target: bandTarget, cap: remaining, kit });
        return { ...r, ticks: s.tick() - start, method, decision, bandTarget };
    }
    let bankSnapshot = Object.entries(account.bank!.value).map(([id, count]) => ({ id: Number(id), count }));
    const observeBank = () => {
        const observed = s.bankObservation?.();
        if (observed) bankSnapshot = observed.items.map(i => ({ id: i.id, count: i.count }));
    };
    const totals = () => {
        observeBank();
        const all = new Map<number, number>();
        for (const i of [...bankSnapshot, ...s.sdk.getInventory(), ...s.sdk.getEquipment()]) all.set(i.id, (all.get(i.id) ?? 0) + i.count);
        return all;
    };
    const offBank = s.onTick(observeBank);
    try {
        const before = totals();
        const coinsBefore = before.get(COINS) ?? 0;
        const entryCoins = s.sdk.getInventory().find(i => i.id === COINS);
        if (entryCoins) {
            const g = s.bankObservation?.()?.generation ?? 0;
            if (!(await s.bot.openBank()).success || !(await waitUntil(s, () => !!s.sdk.getState()?.bank?.isOpen && (s.bankObservation?.()?.generation ?? 0) > g, { timeoutTicks: 20 }))) {
                throw Error('adaptive Ranged entry-coin bank unobserved');
            }
            await depositObserved(sess, entryCoins);
            await s.bot.closeBank();
            if (!(await waitUntil(s, () => !s.sdk.getState()?.bank?.isOpen, { timeoutTicks: 5 }))) throw Error('adaptive Ranged entry-coin bank close unobserved');
        }
        const guarded = {
            ...s,
            bot: new Proxy(s.bot, {
                get(bot, key) {
                    if (key === 'closeBank') {
                        return async () => {
                            observeBank();
                            return bot.closeBank();
                        };
                    }
                    if (key === 'withdrawItem') {
                        return async (item: Parameters<Session['bot']['withdrawItem']>[0], amount: number, ...rest: unknown[]) => {
                            if (typeof item === 'object' && 'id' in item && item.id === COINS) {
                                const held = countPackItems(s.sdk.getInventory(), COINS);
                                const current = totals().get(COINS) ?? 0;
                                const spent = coinsBefore - current;
                                const available = preparationFunds(current, spent, o.maxSpend, o.coinReserve);
                                if (!Number.isSafeInteger(amount) || amount < 0 || held + amount > available) {
                                    throw Error('adaptive Ranged fare budget refused');
                                }
                            }
                            return Reflect.apply(bot.withdrawItem, bot, [item, amount, ...rest]);
                        };
                    }
                    const value = Reflect.get(bot, key);
                    return typeof value === 'function' ? value.bind(bot) : value;
                },
            }),
        } as CombatSession;
        const delegatedCap = o.cap - (s.tick() - start);
        if (delegatedCap < 800) throw Error('adaptive Ranged preparation exhausted the finite cap');
        const r = await runGiants(guarded, {
            cap: delegatedCap,
            trainSkill: 'Ranged',
            targetLevel: bandTarget,
            site: TROOPER_SITE,
            food: o.food,
            ammo: o.ammo,
            ammoPickup: true,
            rangedKit: kit,
            bury: false,
            stop: o.stop,
            walk: async (x, z, tol = 2, signal) => {
                if (o.stop?.()) return false;
                const out = await combatFerryWalk(guarded, { x, z, level: 0 }, async (tile, planBudgetMs) =>
                    goTo(guarded as Session, await getWorld(), tile, recoveryWalker(accountOf(sess)), {
                        maxRetriesPerLeg: 2,
                        legTimeoutTicks: 150,
                        signal,
                        planBudgetMs,
                    }),
                );
                const p = s.sdk.getState()?.player;
                return out.ok && !!p && p.level === 0 && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= tol;
            },
        });
        const after = totals();
        const coinDebit = coinsBefore - (after.get(COINS) ?? 0);
        const coinAccounted =
            Number.isSafeInteger(coinDebit) && coinDebit >= 0 && coinDebit <= o.maxSpend && (after.get(COINS) ?? 0) >= o.coinReserve;
        const variable = new Set([COINS, ...TROOPER_SITE.foods, ...(r.ammoId === undefined ? [] : [r.ammoId])]);
        const preserved = r.preserved && [...new Set([...before.keys(), ...after.keys()])].every(id => variable.has(id) || before.get(id) === after.get(id));
        return {
            ...r,
            ok: r.ok && r.targetMet && preserved && coinAccounted,
            preserved,
            targetMet: r.targetMet,
            targetLevel: bandTarget,
            xpGain: r.selectedXp,
            ticks: s.tick() - start,
            method,
            decision,
            bandTarget,
            bow: s.sdk.getEquipment().find(i => BOW_IDS.includes(i.id))?.id ?? 0,
            arrow: r.ammoId ?? 0,
            arrowsSpent: r.ammoUsed ?? 0,
            accounting: r.foodAccounted && preserved && coinAccounted,
            coinsSpent: coinDebit,
            coinDebit,
            travelSpent: coinDebit,
        };
    } finally {
        offBank();
    }
}

export async function runAdaptiveRanged(s: CombatSession, o: RangedTrainOptions, options: RangedAdaptiveDeps = {}) {
    const start = s.tick();
    const startXp = s.sdk.getSkillXp('Ranged');
    const startLevel = s.sdk.getSkill('Ranged')?.baseLevel;
    if (startXp === null || startXp === undefined || !startLevel) throw Error('adaptive Ranged skill observation unknown');
    const recovery = await recoverRangedStart(s, o.stop);
    if (recovery?.stopped) throw Error('stop file during Ranged entry recovery');
    const segments: Awaited<ReturnType<typeof runAdaptiveRangedBand>>[] = [];
    const spent = () => segments.reduce((n, r) => n + ('coinsSpent' in r ? r.coinsSpent : 0), 0);
    for (let band = 0; band < 12; band++) {
        const before = s.sdk.getSkill('Ranged')!.baseLevel;
        const remaining = o.cap - (s.tick() - start);
        if (remaining < 800 || o.stop?.()) break;
        if (band) {
            if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank();
            const rec = await recoverRangedStart(s, o.stop);
            if (rec?.stopped) break;
        }
        const r = await runAdaptiveRangedBand(s, { ...o, cap: remaining, maxSpend: Math.max(0, o.maxSpend - spent()) }, options);
        segments.push(r);
        if (!r.ok || s.sdk.getSkill('Ranged')!.baseLevel >= o.target || (!('acquired' in r && r.acquired) && s.sdk.getSkill('Ranged')!.baseLevel <= before)) {
            break;
        }
    }
    const last = segments.at(-1);
    if (!last) throw Error('adaptive Ranged stopped before a finite band could start');
    const finalLevel = s.sdk.getSkill('Ranged')!.baseLevel;
    const targetMet = finalLevel >= o.target;
    const ammoDebits: Record<number, number> = {};
    for (const r of segments) if ('arrow' in r && 'arrowsSpent' in r) ammoDebits[r.arrow] = (ammoDebits[r.arrow] ?? 0) + r.arrowsSpent;
    return {
        ...last,
        ok: segments.every(r => r.ok) && targetMet,
        targetMet,
        targetLevel: o.target,
        startLevel,
        finalLevel,
        xpGain: s.sdk.getSkillXp('Ranged')! - startXp,
        ticks: s.tick() - start,
        coinsSpent: spent(),
        coinDebit: spent(),
        arrowsSpent: Object.values(ammoDebits).reduce((n, v) => n + v, 0),
        ammoDebits,
        segments: segments.map(r => ({
            method: r.method,
            target: 'bandTarget' in r ? r.bandTarget : o.target,
            ok: r.ok,
            xpGain: r.xpGain,
            ticks: r.ticks,
        })),
    };
}

// Fresh Ranged starter route
export function freshRangedStart(
    player: { worldX: number; worldZ: number; level: number } | null | undefined,
    ranged: number,
    xp: number,
): boolean {
    return !!player && player.level === 0 && player.worldX >= 3070 && player.worldX < 3160 && player.worldZ >= 3050 && player.worldZ < 3130 && ranged === 1 && xp === 0;
}

export async function runRangedStarter(
    session: CombatSession,
    stopRequested: () => boolean,
    leaveStarter?: (s: CombatSession, stop: () => boolean) => Promise<void>,
): Promise<boolean> {
    const sess = session as Session;
    const check: (value: unknown, message: string) => asserts value = (value, message) => {
        if (!value) throw Error(message);
    };
    const player = () => session.sdk.getState()?.player;
    const hp = () => session.sdk.getSkill('Hitpoints')?.level ?? 0;
    const ranged = () => session.sdk.getSkill('Ranged')?.baseLevel ?? 0;
    const xp = () => session.sdk.getSkillXp('Ranged') ?? -1;
    const start = session.tick();
    const life = player()?.lifeId;
    const stopped = () => stopRequested() || hp() < 6 || player()?.isDead === true || player()?.lifeId !== life;
    let ok = false;
    // A start that is not a fresh Tutorial Island account can never run this route. The result names it as no
    // progress, so the supervisor blocks the job and does not log the account in again for it.
    const tutorial = player();
    if (!freshRangedStart(tutorial, ranged(), xp())) {
        const refused = `no ranged-starter progress: fresh tutorial start required, not ${tutorial?.worldX},${tutorial?.worldZ},${tutorial?.level} ranged=${ranged()} xp=${xp()}`;
        console.error(refused);
        await settle([sess], false, refused);
        return false;
    }
    try {
        if (!leaveStarter) throw Error('ranged-starter requires leaveStarter callback for Tutorial Island');
        await leaveStarter(session, stopped);
        const p = player();
        const mainland = !!p && p.level === 0 && Math.abs(p.worldX - 3222) <= 3 && Math.abs(p.worldZ - 3222) <= 6;
        const starter = session.sdk.getInventory().map(({ id, count }) => ({ id, count }));
        check(
            mainland && p && ranged() === 1 && xp() === 0 && hp() === 10 && starter.some(i => i.id === 841 && i.count === 1) && starter.some(i => i.id === 882 && i.count === 25),
            'fresh Lumbridge and tutorial bow/ammunition required',
        );
        console.log('LUMBRIDGE ' + JSON.stringify({ x: p!.worldX, z: p!.worldZ, hp: hp(), ranged: ranged(), xp: xp(), starter }));
        const coins = () => countPackItems(session.sdk.getInventory(), 995);
        const thieving = () => session.sdk.getSkillXp('Thieving') ?? -1;
        const beforeXp = thieving();
        const earnStart = session.tick();
        while (coins() < 27 && session.tick() - earnStart < 900) {
            check(!stopped(), 'stopped during starter coin earning');
            if (hp() <= 7) {
                check(await waitUntil(session, () => hp() >= 9 || stopped(), { timeoutTicks: 320 }), 'starter HP recovery timed out');
                continue;
            }
            const man = session.sdk
                .getState()
                ?.nearbyNpcs.filter(n => /^man$/i.test(n.name) && n.x >= 3210 && n.x <= 3234 && n.z >= 3205 && n.z <= 3235 && n.reachable !== false)
                .sort((a, b) => a.distance - b.distance)[0];
            check(man, 'Lumbridge man unavailable');
            const hpBefore = hp();
            await session.bot.pickpocketNpc(man!);
            await waitTicks(session, hp() < hpBefore ? 8 : 2);
        }
        const here = player();
        check(here, 'starter coin earning position unavailable');
        await session.sdk.sendWalk(here!.worldX, here!.worldZ);
        await waitTicks(session, 4);
        check(coins() >= 27 && coins() * 200 === (thieving() - beforeXp) * 3 && !stopped(), 'starter coins failed reconciliation');
        console.log('STARTER_COINS ' + JSON.stringify({ coins: coins(), xp: thieving() - beforeXp, ticks: session.tick() - earnStart }));
        const walker = await sessionWalker(sess);
        const guard = {
            ...walker,
            walk: async (x: number, z: number) => {
                const from = walker.pos();
                check(from && from.level === 0, 'ground route required');
                const path = walker.plan(0, from!, { x, z });
                check(path.length > 0 && !expandPath(from!, path).some(t => t.x < 3250 && t.z >= 3350 && t.z <= 3390), 'walk path absent or crosses Varrock dark-wizard corridor');
                return walker.walk(x, z);
            },
        };
        const walked = await walkPath(guard, STARTER_ROUTE, { maxTicks: 430, stop: stopped });
        check(walked.ok && rangedEntry(player()) && !stopped(), 'Varrock East walk: ' + walked.detail);
        console.log('RANGED_ENTRY ' + JSON.stringify({ tick: session.tick() - start, hp: hp(), x: player()?.worldX, z: player()?.worldZ }));
        const result = await runRangedTrain(session, {
            target: 5,
            cap: 1800,
            minArrows: 3,
            buyArrows: 0,
            buyArrowId: 882,
            maxSpend: 52,
            coinReserve: 0,
            ammo: 25,
            food: 2,
            foodId: 329,
            killsPerTrip: 3,
            maxTrips: 3,
            stop: stopped,
        });
        console.log('TRAINING ' + JSON.stringify(result));
        check(
            result.ok && result.kills > 0 && result.xpGain > 0 && result.startLevel === 1 && result.bow === 841 && result.arrow === 882 && !stopped(),
            'starter Ranged job failed: ' + result.failure,
        );
        ok = true;
    } catch (error) {
        console.error(String(error));
    }
    const closed = await settle([sess], ok, 'fresh Ranged starter route');
    return ok && closed;
}

/**
 * Hold Protect from Melee before stepping off a dragon safespot to loot or recover arrows.
 * prayer-guard intentionally pauses toggles during an in-flight pickupItem walk
 * (p_clearpendingaction cancels pickupItem), so Protect from Melee must be active BEFORE
 * sendPickup leaves the safespot and held until the player returns to the safespot.
 */
export function startDragonLootProtect(s: CombatSession): { release(): void } | null {
    if (!hasSessionPrayerGuard(s.sdk)) return null;
    const prayer = s.sdk.getSkill?.('Prayer');
    const prayerLevel = prayer?.baseLevel ?? prayer?.level ?? 0;
    const points = s.sdk.getState()?.prayers?.prayerPoints ?? 0;
    if (prayerLevel < 43 || points < 1) return null;
    return protectSessionPrayer(s.sdk, PROTECT.melee);
}

export async function waitDragonLootProtect(
    s: CombatSession,
    handle: { release(): void } | null,
    stop: () => boolean,
): Promise<void> {
    if (!handle) return;
    await waitUntil(
        s,
        () => stop() || !!s.sdk.getState()?.prayers?.activePrayers?.[PROTECT.melee] || (s.sdk.getState()?.prayers?.prayerPoints ?? 0) < 1,
        { timeoutTicks: 3 },
    );
}

// Safespot Blue Dragon ranged camp
export const BLUE_DRAGON = {
    name: 'blue-dragon',
    npc: 55,
    deathAnim: 92,
    hp: 105,
    safe: { x: 2895, z: 9792 },
    loot: [536, 1751],
    weapon: 837,
    ammo: 877,
    shield: 1540,
    rangeLevel: 40,
    size: 4,
} as const;

export type CampProfile = {
    name: string;
    npc: number;
    deathAnim: number;
    hp: number;
    safe: { x: number; z: number };
    loot: readonly number[];
    weapon: number;
    ammo: number;
    shield: number;
    rangeLevel: number;
    /** The npc's footprint in tiles (blue_dragon size=4). */
    size?: number;
};

// attackrange: magic shortbow 7 (bows.obj), crossbow 10 (crossbows.obj). The engine walks the attacker to a dragon
// whose footprint is farther than that or out of sight (player_combat.rs2:10 npc_range(coord) > $attackrange).
const CAMP_WEAPON_RANGE: Readonly<Record<number, number>> = { 861: 7, 837: 10 };
let campPathfinding: typeof import('../../../../vendor/rs-sdk/sdk/pathfinding') | undefined;
let campRsmod: typeof import('../../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder') | undefined;
/** Matches server LineValidator rayCastLine step check for NPCs (`BLOCK_NPC_AND_PLAYERS`) blocking LoS before target tile. */
export function campNpcBlocksLos(
    from: { x: number; z: number },
    target: Pick<NearbyNpc, 'x' | 'z' | 'tileX' | 'tileZ'> & { index?: number },
    targetSize: number,
    npcs: readonly Pick<NearbyNpc, 'index' | 'id' | 'hp' | 'x' | 'z' | 'tileX' | 'tileZ'>[],
    npcSize: (id: number) => number,
): boolean {
    const swX = target.tileX ?? target.x;
    const swZ = target.tileZ ?? target.z;
    const coord = (a: number, b: number, size: number) => (a >= b ? a : a + size - 1 <= b ? a + size - 1 : b);
    const startX = from.x;
    const startZ = from.z;
    const endX = coord(swX, startX, targetSize);
    const endZ = coord(swZ, startZ, targetSize);
    if (startX === endX && startZ === endZ) return false;
    const boxes: Array<{ x0: number; z0: number; x1: number; z1: number }> = [];
    for (const n of npcs) {
        if ((target.index !== undefined && n.index === target.index) || n.hp === 0) continue;
        const sz = npcSize(n.id);
        const nx = n.tileX ?? n.x;
        const nz = n.tileZ ?? n.z;
        boxes.push({ x0: nx, z0: nz, x1: nx + sz - 1, z1: nz + sz - 1 });
    }
    if (boxes.length === 0) return false;
    const hitsOther = (cx: number, cz: number) =>
        !(cx === endX && cz === endZ) && boxes.some(b => cx >= b.x0 && cx <= b.x1 && cz >= b.z0 && cz <= b.z1);
    const dx = endX - startX;
    const dz = endZ - startZ;
    const adx = Math.abs(dx);
    const adz = Math.abs(dz);
    const HALF = 32768;
    if (adx > adz) {
        const offX = dx >= 0 ? 1 : -1;
        const offZ = dz >= 0 ? 0 : -1;
        let scaledZ = (startZ << 16) + HALF + offZ;
        const tangent = ((dz << 16) / adx) | 0;
        let cx = startX;
        while (cx !== endX) {
            cx += offX;
            const cz = scaledZ >> 16;
            if (hitsOther(cx, cz)) return true;
            scaledZ += tangent;
            const nz = scaledZ >> 16;
            if (nz !== cz && hitsOther(cx, nz)) return true;
        }
    } else {
        const offX = dx >= 0 ? 0 : -1;
        const offZ = dz >= 0 ? 1 : -1;
        let scaledX = (startX << 16) + HALF + offX;
        const tangent = ((dx << 16) / adz) | 0;
        let cz = startZ;
        while (cz !== endZ) {
            cz += offZ;
            const cx = scaledX >> 16;
            if (hitsOther(cx, cz)) return true;
            scaledX += tangent;
            const nx = scaledX >> 16;
            if (nx !== cx && hitsOther(nx, cz)) return true;
        }
    }
    return false;
}

/** A target the worn weapon reaches from the camp's safespot without a step. */
export function campShootable(p: CampProfile, weapon: number | undefined, extraFlag = 0) {
    const range = CAMP_WEAPON_RANGE[weapon ?? -1] ?? 10;
    const size = p.size ?? 1;
    return (n: Pick<NearbyNpc, 'x' | 'z' | 'tileX' | 'tileZ'>): boolean => {
        const sw = { x: n.tileX ?? n.x, z: n.tileZ ?? n.z };
        const dist = Math.max(Math.max(sw.x - p.safe.x, p.safe.x - (sw.x + size - 1), 0), Math.max(sw.z - p.safe.z, p.safe.z - (sw.z + size - 1), 0));
        if (dist > range) return false;
        (campPathfinding ??= require('../../../../vendor/rs-sdk/sdk/pathfinding') as typeof import('../../../../vendor/rs-sdk/sdk/pathfinding')).initPathfinding();
        campRsmod ??= require('../../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder') as typeof import('../../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder');
        return campRsmod.hasLineOfSight(0, p.safe.x, p.safe.z, sw.x, sw.z, 1, 1, size, size, extraFlag);
    };
}

/**
 * The camp's next target. A fresh npc (full or unknown HP) that fights no one else, or one of `claims`: the npcs this
 * account already damaged. A claimed npc that a camp attempt left alive keeps its lost HP for a long time (regen is
 * 1 HP each 100 ticks), and while it lives its spawn gives no fresh npc. Claimed npcs go first, lowest HP first.
 */
export function selectCampTarget(npcs: readonly NearbyNpc[], p: CampProfile, selfSlot?: number, shootable?: (n: NearbyNpc) => boolean, claims?: ReadonlySet<number>) {
    const fightsUs = (n: NearbyNpc) => n.inCombat && Number.isInteger(selfSlot) && n.targetIndex === 32768 + selfSlot!;
    const claimed = (n: NearbyNpc) => !!claims?.has(n.index) && n.maxHp === p.hp && typeof n.hp === 'number' && n.hp > 0;
    return npcs
        .filter(
            n =>
                n.id === p.npc
                && n.reachable !== false
                && (!shootable || shootable(n))
                && (!n.inCombat || fightsUs(n) || (claimed(n) && n.targetIndex === -1))
                && ((n.hp === null && n.maxHp === null) || (n.hp === p.hp && n.maxHp === p.hp) || claimed(n))
                && Math.max(Math.abs(n.x - p.safe.x), Math.abs(n.z - p.safe.z)) <= 10
                && n.optionsWithIndex.some(o => /^attack$/i.test(o.text)),
        )
        .sort(
            (a, b) =>
                Number(fightsUs(b)) - Number(fightsUs(a))
                || Number(claimed(b)) - Number(claimed(a))
                || (claimed(a) && claimed(b) ? a.hp! - b.hp! : 0)
                || a.distance - b.distance,
        )[0];
}

export function campCombatRefusal(messages: BotWorldState['gameMessages'], revision: number, tick: number) {
    return messages.some(
        m =>
            m.type === 0
            && !m.sender
            && !m.fromSelf
            && (m.observationId !== undefined ? m.observationId > revision : m.tick > tick)
            && /^I.m already under attack[!.]?$/i.test(m.text),
    );
}

export function campOwnershipConflict(n: Pick<NearbyNpc, 'hp' | 'inCombat' | 'targetIndex'>, selfSlot: number) {
    return n.hp !== 0 && n.inCombat && n.targetIndex !== 32768 + selfSlot;
}

// Ranged XP is 4 per damage times the server rate (XP_RATE): a target that lost more HP while it was ours than our XP
// pays for took another player's hits. One tick of lag between the hit splat and the XP drop is allowed by requiring
// the excess on two ticks in a row.
export function campForeignDamage(o: { hpAtTarget: number; hpNow: number; xpAtTarget: number; xpNow: number }, xpRate = XP_RATE): boolean {
    return o.hpAtTarget - o.hpNow > Math.floor((o.xpNow - o.xpAtTarget) / (4 * xpRate)) + 1;
}

// The damage baseline of a new camp target, taken when the camp aims at it. Ranged XP is paid when an arrow is fired and
// the HP drops when it lands, so a baseline taken at the first visible HP (after a hit) already holds the XP of the
// arrows still in flight, and their landing reads as damage without XP: the camp then dropped its own kill as foreign
// (bench extra:ranged-dragons-97: RANGED_CAMP_FOREIGN tracked hp 101, then hp 90 at the same XP). The baseline XP is
// the XP of a few ticks before the aim (xpBefore) and the HP is the HP at the aim: full for a fresh target with no
// health bar. A claimed target with no health bar has no known HP: no baseline, so no foreign-damage check.
export function campDamageBaseline(
    n: Pick<NearbyNpc, 'index' | 'hp'>,
    p: Pick<CampProfile, 'hp'>,
    claims: ReadonlySet<number> | undefined,
    xpBefore: number,
): { index: number; hp: number | undefined; xp: number } {
    return { index: n.index, hp: typeof n.hp === 'number' ? n.hp : claims?.has(n.index) ? undefined : p.hp, xp: xpBefore };
}

export function campDeathCredit(o: { witness: boolean; foreign: boolean; xp: number; loot: readonly number[] }, p: CampProfile, expectedLootCount = p.loot.length) {
    return o.witness && !o.foreign && o.xp >= p.hp * 4 && o.loot.length === expectedLootCount && o.loot.every(n => n === 1);
}

/** Prefix of the error runRangedCamp throws when its entry check fails; the suffix names the failed checks. */
export const RANGED_CAMP_STAGING_ERROR = 'stage ranged camp';

export async function runRangedCamp(
    s: CombatSession,
    p: CampProfile,
    o: {
        cap: number; stop?: () => boolean; returnSafe?: boolean; lootOnly?: boolean; recoverAmmo?: boolean; keepRetaliateOff?: boolean; skipLootIds?: readonly number[]; bonusLootIds?: readonly number[]; shootable?: (n: NearbyNpc) => boolean; injuryFloor?: number;
        /** Minimum quiver ammo required to enter this kill (default 100); lowered for the final 1-2 kills before targetXp. */
        minAmmo?: number;
        /** Ordered lower-tier arrow IDs carried in the pack as seamless mid-fight quiver fallbacks for Magic shortbow. */
        fallbackAmmoIds?: readonly number[];
        /** Shoot beside other players: kill credit then rests on the target's own HP and XP (campForeignDamage), not an empty camp. */
        shareCamp?: boolean;
        /** The npcs this account damaged, kept across attempts: the camp adds its targets and may finish them (selectCampTarget). */
        claims?: Set<number>;
    },
) {
    if (!Number.isSafeInteger(o.cap) || o.cap < 1 || o.cap > 10000) throw Error('invalid camp cap');
    const st = () => s.sdk.getState();
    const player = () => st()?.player;
    const inv = () => s.sdk.getInventory();
    const eq = () => s.sdk.getEquipment();
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const xp = () => s.sdk.getSkillXp('Ranged') ?? 0;
    const held = (id: number) => countPackItems(inv(), id);
    const p0 = player();
    const hp0 = hp();
    // Default: any damage ends the camp. A caller whose safespot can take a stray step (sight differs from the
    // client's view by a tick) passes a lower floor so a single chip hit does not abort a kill.
    const injuryFloor = o.injuryFloor === undefined ? hp0 : Math.min(hp0, o.injuryFloor);
    const near = () => {
        const q = player();
        return !!q && q.level === 0 && Math.max(Math.abs(q.worldX - p.safe.x), Math.abs(q.worldZ - p.safe.z)) <= 1;
    };
    const own = (s.client as { selfSlot?: number } | undefined)?.selfSlot;
    const MSB_ID = 861;
    const ARROW_SET = new Set<number>(ARROWS.map(a => a.id));
    const wornWeapon = eq().find(i => i.slot === 3)?.id;
    const isMsb = wornWeapon === MSB_ID;
    const shootable = o.shootable ?? campShootable(p, wornWeapon);
    const tileOf = (n: NearbyNpc) => `${n.tileX ?? n.x},${n.tileZ ?? n.z}`;
    const blocked = new Map<number, string>();
    const reach = (n: NearbyNpc) => shootable(n) && blocked.get(n.index) !== tileOf(n);
    const quiverItem = eq().find(i => i.slot === 13);
    let activeAmmoId = isMsb ? (quiverItem && (ARROW_SET.has(quiverItem.id) || quiverItem.id === p.ammo) ? quiverItem.id : -1) : p.ammo;
    const fallbackAmmoList = isMsb
        ? (o.fallbackAmmoIds ?? []).filter(id => id !== activeAmmoId && (ARROW_SET.has(id) || id === p.ammo))
        : [];
    const fallbackAmmoCount = fallbackAmmoList.reduce((n, id) => n + held(id), 0);
    const minAmmo = Math.max(1, o.minAmmo ?? 100);
    const hasValidKit = isMsb
        ? activeAmmoId > 0
            && (fallbackAmmoCount > 0 ? (quiverItem?.count ?? 0) >= 2 && (quiverItem?.count ?? 0) + fallbackAmmoCount >= minAmmo : (quiverItem?.count ?? 0) >= minAmmo)
            && (eq().some(i => i.slot === 5 && i.id === p.shield) || held(p.shield) >= 1)
        : wornWeapon === p.weapon && eq().some(i => i.slot === 5 && i.id === p.shield) && countPackItems(eq(), p.ammo) >= minAmmo;
    const skipLoot = new Set<number>(o.skipLootIds ?? []);
    const bonusLoot = new Set<number>(o.bonusLootIds ?? []);
    const requiredLoot = p.loot.filter(id => !skipLoot.has(id));
    const stagingMiss = [
        !p0 && 'no player',
        p0 && !near() && `position ${p0.worldX},${p0.worldZ}`,
        hp0 < 30 && `HP ${hp0}`,
        (s.sdk.getSkill('Ranged')?.level ?? 0) < p.rangeLevel && 'level',
        !Number.isInteger(own) && 'self slot',
        !hasValidKit && `kit weapon=${wornWeapon ?? -1} ammo=${activeAmmoId} quiver=${quiverItem?.count ?? 0}`,
        inv().length > 28 - Math.max(1, requiredLoot.length) && `pack ${inv().length}`,
    ].filter(Boolean);
    if (stagingMiss.length || !p0) {
        throw Error(`${RANGED_CAMP_STAGING_ERROR}: ${stagingMiss.join(', ')}`);
    }
    if (typeof st()?.autoRetaliateEnabled !== 'boolean') throw Error('auto-retaliate state unknown');
    const eatHold = holdSessionEater(s.sdk);
    let drops: Record<number, number> = {};
    const ground0 = new Map<string, number>();
    for (const i of st()!.groundItems) {
        const key = `${i.id}:${i.x}:${i.z}`;
        ground0.set(key, (ground0.get(key) ?? 0) + i.count);
    }
    // Lower pre-kill ground baselines when an older pile despawns during the fight or death animation so a
    // fresh drop onto the same tile still registers as a positive count delta instead of matching ground0.
    const lowerGround0 = () => {
        if (ground0.size === 0) return;
        const cur = new Map<string, number>();
        for (const i of st()?.groundItems ?? []) {
            const key = `${i.id}:${i.x}:${i.z}`;
            cur.set(key, (cur.get(key) ?? 0) + i.count);
        }
        for (const [key, prev] of ground0) {
            const now = cur.get(key) ?? 0;
            if (now < prev) ground0.set(key, now);
        }
    };
    let ended = false;
    let foreign = false;
    let witness = false;
    let injured = false;
    let swappedShield = false;
    let attackedAny = false;
    let meleeProtect: { release(): void } | null = null;
    let leftover = false;
    let failure = '';
    let targetIndex: number | undefined;
    const damagedIndices = new Set<number>();
    let death: { x: number; z: number } | undefined;
    void s.ended.then(() => {
        ended = true;
    });
    const initialRetaliate = st()!.autoRetaliateEnabled;
    const start = s.tick();
    const xp0 = xp();
    const loot0 = requiredLoot.map(held);
    const ammo0 = countPackItems(eq(), activeAmmoId) + held(activeAmmoId);
    const trackedAmmoIds = activeAmmoId > 0 ? [...new Set([activeAmmoId, ...fallbackAmmoList])] : [];
    const ammo0ById = new Map<number, number>(trackedAmmoIds.map(id => [id, countPackItems(eq(), id) + held(id)]));
    const usedAmmoIds = new Set<number>(activeAmmoId > 0 ? [activeAmmoId] : []);
    const otherPlayers = () => st()?.nearbyPlayers.some(n => n.name.toLowerCase() !== p0.name.toLowerCase()) ?? true;
    const unsafe = () => {
        const q = player();
        return !q || q.isDead || q.lifeId !== p0.lifeId || q.level !== 0 || hp() < injuryFloor;
    };
    const over = () => ended || unsafe() || foreign || !!o.stop?.() || s.tick() - start >= o.cap;
    let specAt = -99;
    const tryMsbSnapshotSpec = () => {
        if (!isMsb || s.tick() - specAt < 3) return;
        const client = s.client as { var?: Record<number, number>; varServ?: Record<number, number> } | undefined;
        const energy = client?.var?.[300] ?? client?.varServ?.[300] ?? 0;
        const enabled = client?.var?.[301] ?? client?.varServ?.[301] ?? 0;
        if (energy >= 350 && enabled === 0 && typeof s.sdk.sendClickComponent === 'function') {
            specAt = s.tick();
            void s.sdk.sendClickComponent(componentId('combat_bow:specbar'));
        }
    };
    let tracked: { index: number; hp: number | undefined; xp: number } | undefined;
    let excessTicks = 0;
    let claimXp = xp();
    // The Ranged XP of the last ticks: the XP of arrows fired just before an aim is not yet damage on its target.
    const xpHistory: number[] = [xp()];
    const aim = (n: NearbyNpc) => {
        targetIndex = n.index;
        tracked = campDamageBaseline(n, p, o.claims, xpHistory[0] ?? xp());
        excessTicks = 0;
    };
    const off = s.onTick(() => {
        xpHistory.push(xp());
        if (xpHistory.length > 5) xpHistory.shift();
        if (!witness) lowerGround0();
        injured ||= !witness && unsafe();
        if (xp() > claimXp) {
            claimXp = xp();
            if (targetIndex !== undefined) {
                o.claims?.add(targetIndex);
                damagedIndices.add(targetIndex);
            }
        }
        if (!o.shareCamp) foreign ||= otherPlayers();
        const npcs = st()?.nearbyNpcs ?? [];
        if (targetIndex !== undefined) {
            const n = npcs.find(npc => npc.index === targetIndex && npc.id === p.npc);
            if (n && o.shareCamp && typeof n.hp === 'number') {
                if (tracked?.index !== n.index) {
                    tracked = campDamageBaseline(n, p, o.claims, xpHistory[0] ?? xp());
                    excessTicks = 0;
                } else if (tracked.hp !== undefined && campForeignDamage({ hpAtTarget: tracked.hp, hpNow: n.hp, xpAtTarget: tracked.xp, xpNow: xp() })) {
                    if (++excessTicks >= 2) {
                        if (!foreign) console.log('RANGED_CAMP_FOREIGN ' + JSON.stringify({ why: 'damage', tick: s.tick(), index: n.index, tracked, hp: n.hp, xp: xp() }));
                        foreign = true;
                    }
                } else excessTicks = 0;
            }
            if (n) {
                // A dragon that cannot reach the safespot drops its target while still in combat (inCombat,
                // targetIndex -1) and takes it up again: that is no other player's claim. Another player near the
                // camp is caught by otherPlayers(), or with shareCamp by campForeignDamage.
                if (campOwnershipConflict(n, own!) && n.targetIndex !== -1) {
                    if (!foreign) console.log('RANGED_CAMP_FOREIGN ' + JSON.stringify({ why: 'target', tick: s.tick(), index: n.index, hp: n.hp, targetIndex: n.targetIndex, own }));
                    foreign = true;
                }
                if (n.hp === 0 || n.animId === p.deathAnim) {
                    witness = true;
                    death = { x: n.tileX ?? n.x, z: n.tileZ ?? n.z };
                }
            }
        }
        // If we switched targetIndex mid-fight while a previously damaged dragon still held combat and died
        // (e.g. finished by an in-flight arrow or guard re-attack), witness and loot its death instead of orphaning it.
        // Only track NPCs we actually dealt Ranged XP to, and never bypass ownership checks while other players are present.
        if (!witness && damagedIndices.size > 0) {
            const shared = Boolean(o.shareCamp) && otherPlayers();
            for (const n of npcs) {
                if (n.id !== p.npc || !damagedIndices.has(n.index) || n.index === targetIndex) continue;
                if (n.hp !== 0 && n.animId !== p.deathAnim) continue;
                const safeOwnership = shared
                    ? !campOwnershipConflict(n, own!) && n.targetIndex === 32768 + own!
                    : !campOwnershipConflict(n, own!) || n.targetIndex === -1;
                if (safeOwnership) {
                    witness = true;
                    death = { x: n.tileX ?? n.x, z: n.tileZ ?? n.z };
                    break;
                }
            }
        }
    });
    // Another npc that attacks the account (a baby blue dragon met on the loot walk follows it to the safespot) holds
    // the single-combat lock: no dragon can be attacked while it hits (player_combat.rs2:118 %aggressive_npc).
    // Auto-retaliate is off in the camp, so the camp shoots it down first.
    const isAttack = (o: { text: string }) => /^attack$/i.test(o.text);
    const aggressor = () =>
        st()?.nearbyNpcs.find(n => n.id !== p.npc && n.targetIndex === 32768 + own! && n.hp !== 0 && n.optionsWithIndex.some(isAttack)
            && Math.max(Math.abs((n.tileX ?? n.x) - p.safe.x), Math.abs((n.tileZ ?? n.z) - p.safe.z)) <= 3);
    const clearAggressor = async () => {
        const until = s.tick() + 150;
        for (let foe = aggressor(); foe && s.tick() < until && !over(); foe = aggressor()) {
            attackedAny = true;
            await s.sdk.sendInteractNpc(foe.index, foe.optionsWithIndex.find(isAttack)!.opIndex);
            const index = foe.index;
            await waitUntil(s, () => over() || !st()?.nearbyNpcs.some(n => n.index === index && n.hp !== 0 && n.targetIndex === 32768 + own!), { timeoutTicks: 6 });
        }
        if (aggressor()) throw Error('camp aggressor not cleared in 150 ticks');
    };
    try {
        if (!o.shareCamp && otherPlayers()) throw Error('isolated camp required for exclusive kill credit');
        if (initialRetaliate) {
            await s.direct({ type: 'clickComponent', componentId: 151, reason: 'finite camp target ownership' });
            if (!(await waitUntil(s, () => st()?.autoRetaliateEnabled === false, { timeoutTicks: 8 }))) throw Error('auto-retaliate off unobserved');
        }
        // Switch to Rapid (style 1: 5t crossbow / 3t MSB) on entry without blind pre-attack stalls.
        if (st()?.combatStyle?.currentStyle !== 1 && typeof s.sdk.sendSetCombatStyle === 'function') {
            await s.sdk.sendSetCombatStyle(1);
            await waitUntil(s, () => over() || st()?.combatStyle?.currentStyle === 1, { timeoutTicks: 6 });
        }
        if (over()) throw Error('camp stopped before attack');
        const onSafe = () => player()?.worldX === p.safe.x && player()?.worldZ === p.safe.z;
        // A walk back can be swallowed by a hit or a target re-path on the same tick: send it again every 3 ticks.
        const STRAY_LIMIT = 30;
        const returnSafe = async () => {
            const until = s.tick() + STRAY_LIMIT;
            while (!onSafe() && !over() && s.tick() < until) {
                await s.sdk.sendWalk(p.safe.x, p.safe.z);
                await waitUntil(s, () => over() || onSafe(), { timeoutTicks: 3 });
            }
            if (!onSafe() && !over()) throw Error('camp walk back to the safespot missing');
        };
        const resendWalk = (since: number) => {
            const age = s.tick() - since;
            if (age > STRAY_LIMIT) throw Error('camp walk back to the safespot missing');
            if (age > 0 && age % 3 === 0) void s.sdk.sendWalk(p.safe.x, p.safe.z);
        };
        let acknowledged = false;
        let sawTarget = false;
        let attackOp = 2;
        let admissionDeadline = s.tick() + 24;
        for (let attempt = 0; attempt < 16 && s.tick() <= admissionDeadline && !over(); attempt++) {
            if (!onSafe()) {
                await returnSafe();
                if (over()) break;
            }
            if (aggressor()) {
                await clearAggressor();
                admissionDeadline = Math.max(admissionDeadline, s.tick() + 24);
            }
            const before = st()!;
            const revision = Math.max(0, ...before.gameMessages.map(m => m.observationId ?? 0));
            const tick = s.tick();
            const target = selectCampTarget(before.nearbyNpcs, p, own, reach, o.claims);
            if (!target) {
                // A dragon in reach can walk out of it between the caller's check and this tick: wait inside the window.
                await waitTicks(s, 1);
                continue;
            }
            sawTarget = true;
            aim(target);
            const option = target.optionsWithIndex.find(v => /^attack$/i.test(v.text))!;
            attackOp = option.opIndex;
            tryMsbSnapshotSpec();
            attackedAny = true;
            if (!(await s.sdk.sendInteractNpc(target.index, option.opIndex)).success) throw Error('camp attack refused');
            await waitUntil(
                s,
                () => over() || !onSafe() || xp() > xp0 || countPackItems(eq(), activeAmmoId) + held(activeAmmoId) < ammo0 || campCombatRefusal(st()?.gameMessages ?? [], revision, tick),
                { timeoutTicks: 12 },
            );
            if (!onSafe()) {
                blocked.set(target.index, tileOf(target));
                await returnSafe();
            }
            if (xp() > xp0 || countPackItems(eq(), activeAmmoId) + held(activeAmmoId) < ammo0) {
                acknowledged = true;
                break;
            }
            if (campCombatRefusal(st()?.gameMessages ?? [], revision, tick)) {
                // player_combat.rs2:118 locks single-way combat for 8 ticks (add(%lastcombat, 8) > map_clock);
                // retry across the window so admission settles on the earliest legal tick without a blind 8t stall.
                await waitTicks(s, 1);
                continue;
            }
            if (!blocked.has(target.index)) throw Error('camp attack had no observed ammo or damage effect');
        }
        if (!acknowledged) throw Error(sawTarget ? 'camp single-combat admission did not settle' : 'fresh or undamaged native camp target missing');
        let lastProgress = s.tick();
        let lastXp = xp();
        let strayAt: number | undefined;
        let unreachableAt: number | undefined;
        let lastAttack = s.tick();
        let strays = 0;
        let wasOnSafe = player()?.worldX === p.safe.x && player()?.worldZ === p.safe.z;
        while (!over() && !witness) {
            await waitTicks(s, 1);
            tryMsbSnapshotSpec();
            if (xp() > lastXp) {
                lastXp = xp();
                lastProgress = s.tick();
                unreachableAt = undefined;
            }
            if (s.tick() - lastProgress > 180) throw Error('camp no ranged damage for180 ticks');
            // A target that walks past the weapon's reach pulls the account after it (player_combat.rs2:10). A walk to
            // the safespot ends the attack; the camp attacks again from the safespot once the target is back in reach.
            const cur = st()?.nearbyNpcs.find(n => n.index === targetIndex && n.id === p.npc);
            if (cur && cur.hp !== 0 && cur.animId !== p.deathAnim && !reach(cur)) {
                if (strayAt === undefined) {
                    strayAt = s.tick();
                    await s.sdk.sendWalk(p.safe.x, p.safe.z);
                } else if (!onSafe()) {
                    resendWalk(strayAt);
                } else {
                    // A fresh dragon in reach replaces a target that stays out of reach; avoid stalling 180t on a blocked tile.
                    const alt = selectCampTarget(st()?.nearbyNpcs ?? [], p, own, reach, o.claims);
                    if (alt && alt.index !== targetIndex) {
                        aim(alt);
                        attackOp = alt.optionsWithIndex.find(v => /^attack$/i.test(v.text))!.opIndex;
                        attackedAny = true;
                        await s.sdk.sendInteractNpc(alt.index, attackOp);
                        strayAt = undefined;
                        unreachableAt = undefined;
                        lastAttack = s.tick();
                    } else {
                        unreachableAt ??= s.tick();
                        if (s.tick() - unreachableAt >= 12 && blocked.size > 0) {
                            blocked.clear();
                            unreachableAt = undefined;
                            const retry = selectCampTarget(st()?.nearbyNpcs ?? [], p, own, shootable, o.claims);
                            if (retry) {
                                aim(retry);
                                attackOp = retry.optionsWithIndex.find(v => /^attack$/i.test(v.text))!.opIndex;
                                attackedAny = true;
                                await s.sdk.sendInteractNpc(retry.index, attackOp);
                                strayAt = undefined;
                                lastAttack = s.tick();
                            }
                        }
                    }
                }
                continue;
            }
            unreachableAt = undefined;
            if (strayAt !== undefined) {
                if (!onSafe()) {
                    resendWalk(strayAt);
                    continue;
                }
                const next = cur && reach(cur) ? cur : selectCampTarget(st()?.nearbyNpcs ?? [], p, own, reach, o.claims);
                if (next) {
                    aim(next);
                    attackOp = next.optionsWithIndex.find(v => /^attack$/i.test(v.text))!.opIndex;
                    attackedAny = true;
                    await s.sdk.sendInteractNpc(next.index, attackOp);
                }
                strayAt = undefined;
                lastAttack = s.tick();
            }
            if (!onSafe()) {
                // The engine walked the account although the target looked in reach (its range or sight test differs
                // from campShootable on this tile), or the trip left it a tile short: walk back, and leave a target
                // that pulled it off until that target stands on another tile.
                if (wasOnSafe && cur) blocked.set(cur.index, tileOf(cur));
                if (++strays > 12) throw Error('camp attack moved off safespot');
                strayAt = s.tick();
                wasOnSafe = false;
                await s.sdk.sendWalk(p.safe.x, p.safe.z);
                continue;
            }
            wasOnSafe = true;
            // An attack the single-combat lock refused (player_combat.rs2:118, 8 ticks) or that ended goes again
            // after 6 ticks without damage, as the black dragon camp does (REATTACK).
            if (cur && reach(cur) && onSafe() && s.tick() - Math.max(lastProgress, lastAttack) >= 6) {
                attackedAny = true;
                await s.sdk.sendInteractNpc(cur.index, attackOp);
                lastAttack = s.tick();
            }
            if (isMsb && fallbackAmmoList.length > 0 && !over() && !witness) {
                const curQuiver = eq().find(i => i.slot === 13);
                if (!curQuiver || curQuiver.count < 2) {
                    const nextId = fallbackAmmoList.find(id => id !== activeAmmoId && held(id) > 0);
                    if (nextId !== undefined) {
                        await equipBatchFastOrBot(s, [nextId], { timeoutTicks: 4, stop: over, stackIds: new Set([nextId]) }).catch(() => undefined);
                        if (eq().find(i => i.slot === 13)?.id === nextId) {
                            activeAmmoId = nextId;
                            usedAmmoIds.add(nextId);
                            if (cur && reach(cur) && onSafe()) {
                                attackedAny = true;
                                await s.sdk.sendInteractNpc(cur.index, attackOp);
                                lastAttack = s.tick();
                            }
                        }
                    }
                }
            }
            if (countPackItems(eq(), activeAmmoId) + held(activeAmmoId) < 1) throw Error('camp ammo depleted');
        }
        if (over() || !witness || !death) throw Error('camp death not observed inside budget');
        // Pre-activate Protect from Melee and swap Anti-dragon shield during the 5-tick dragon death animation so
        // both finish before the guaranteed bones spawn, cutting 2-3t/kill without leaving the safespot unshielded.
        if (p.shield > 0 && requiredLoot.length > 0 && !over()) {
            meleeProtect = startDragonLootProtect(s);
            if (isMsb && !eq().some(i => i.slot === 5 && i.id === p.shield) && held(p.shield) > 0) {
                const swap = await equipBatchFastOrBot(s, [p.shield], { timeoutTicks: 4, stop: over });
                if (!swap.ok || !eq().some(i => i.slot === 5 && i.id === p.shield)) throw Error('camp anti-dragon shield swap failed');
                swappedShield = true;
            }
        }
        const countAtDeath = (id: number) =>
            countWhere(s.sdk.getGroundItems(), i => i.id === id && i.x === death!.x && i.z === death!.z);
        if (!(await waitUntil(s, () => {
            lowerGround0();
            return requiredLoot.every(id => countAtDeath(id) > (ground0.get(`${id}:${death!.x}:${death!.z}`) ?? 0));
        }, { timeoutTicks: 12 }))) {
            throw Error('camp guaranteed loot missing');
        }
        const allAtDeath = s.sdk.getGroundItems().filter(i => i.x === death!.x && i.z === death!.z && !usedAmmoIds.has(i.id));
        // A pile left by an earlier kill on this tile (a loot walk cut short by a hit, or a full pack) is in ground0
        // and OwnKillLootGuard's pre-kill snapshot, so only loot the new count delta from this kill.
        leftover = allAtDeath.some(i => (ground0.get(`${i.id}:${i.x}:${i.z}`) ?? 0) > 0);
        const targetUnits = new Map<number, number>();
        for (const i of allAtDeath) {
            if (skipLoot.has(i.id)) continue;
            // In a shared camp another player's drop can share the death tile: the own-kill guard refuses its pickup.
            if (!canSessionLootGroundItem(s, i)) continue;
            if (o.lootOnly && !p.loot.includes(i.id) && !bonusLoot.has(i.id)) continue;
            if (targetUnits.has(i.id)) continue;
            const prev = ground0.get(`${i.id}:${death!.x}:${death!.z}`) ?? 0;
            const delta = countAtDeath(i.id) - prev;
            if (delta > 0) targetUnits.set(i.id, delta);
        }
        const invLoot0 = new Map<number, number>(
            [...targetUnits.keys()].map(id => [id, held(id)]),
        );
        const maxUnits = [...targetUnits.values()].reduce((n, c) => n + c, 0);
        const guarded = !!ownKillLootGuardOf(s);
        const canRecoverDeathAmmo = (i: GroundItem) =>
            i.x === death!.x
            && i.z === death!.z
            && usedAmmoIds.has(i.id)
            && i.reachable !== false
            && (guarded ? canSessionLootGroundItem(s, i) : (ground0.get(`${i.id}:${death!.x}:${death!.z}`) ?? 0) === 0);
        const willRecoverAmmo = !!o.recoverAmmo
            && (inv().length < 28 || [...usedAmmoIds].some(id => held(id) > 0))
            && s.sdk.getGroundItems().some(canRecoverDeathAmmo);
        // Hold Protect from Melee before the 1t Anti-dragon shield swap if not already started during death anim.
        if (p.shield > 0 && !meleeProtect && (maxUnits > 0 || willRecoverAmmo)) {
            meleeProtect = startDragonLootProtect(s);
        }
        // When armed with 2H MSB, 1t swap Anti-dragon shield (1540) on before leaving safespot to loot.
        if (isMsb && !eq().some(i => i.slot === 5 && i.id === p.shield) && held(p.shield) > 0) {
            const swap = await equipBatchFastOrBot(s, [p.shield], { timeoutTicks: 4, stop: over });
            if (!swap.ok || !eq().some(i => i.slot === 5 && i.id === p.shield)) throw Error('camp anti-dragon shield swap failed');
            swappedShield = true;
        }
        if (meleeProtect) await waitDragonLootProtect(s, meleeProtect, over);
        const client = s.client as { objType: (id: number) => { cost: number; stackable: boolean } };
        const picked = maxUnits > 0
            ? await runVisibleGroundLoot(
                {
                    state: () => {
                        const v = st();
                        if (!v) return v;
                        const remainingById = new Map<number, number>();
                        for (const [id, want] of targetUnits) {
                            const gained = held(id) - (invLoot0.get(id) ?? 0);
                            if (want - gained > 0) remainingById.set(id, want - gained);
                        }
                        return {
                            ...v,
                            groundItems: v.groundItems.filter(i => {
                                if (i.x !== death!.x || i.z !== death!.z) return false;
                                const rem = remainingById.get(i.id) ?? 0;
                                if (rem <= 0) return false;
                                const def = client.objType(i.id);
                                return !def?.stackable || i.count <= rem;
                            }),
                        };
                    },
                    tick: () => s.tick(),
                    stop: over,
                    definition: id => client.objType(id),
                    pickup: async i => (await s.sdk.sendPickup(i.x, i.z, i.id)).success,
                    wait: (test, ticks) => waitUntil(s, test, { timeoutTicks: ticks }),
                    step: () => waitTicks(s, 1),
                    clearModal: async () => {
                        await s.sdk.sendCloseModal();
                    },
                },
                { mode: 'list', ids: [...targetUnits.keys()], names: [], minimumValue: 0, maximumValue: 2147483647, radius: 12, maximumUnits: maxUnits, cap: 40, idleTicks: 12 },
            )
            : { acquired: {} as Record<number, number> };
        if (
            o.recoverAmmo
            && !over()
            && !unsafe()
            && (inv().length < 28 || [...usedAmmoIds].some(id => held(id) > 0))
        ) {
            for (let pass = 0; pass < 4 && !over() && !unsafe(); pass++) {
                const pile = s.sdk.getGroundItems()
                    .filter(canRecoverDeathAmmo)
                    .sort((a, b) => b.count - a.count)[0];
                if (!pile) break;
                if (inv().length >= 28 && held(pile.id) === 0) break;
                const beforeAmmo = held(pile.id);
                const r = await s.sdk.sendPickup(pile.x, pile.z, pile.id);
                if (!r.success) break;
                await waitUntil(s, () => over() || unsafe() || held(pile.id) > beforeAmmo, { timeoutTicks: 6 });
                if (held(pile.id) <= beforeAmmo) break;
            }
        }
        drops = Object.fromEntries(Object.entries(picked.acquired).filter(([id]) => !usedAmmoIds.has(Number(id))));
    } catch (e) {
        failure = String(e);
    } finally {
        off();
        try {
            if (!ended && player()?.lifeId === p0.lifeId && !player()?.isDead) {
                try {
                    if (o.returnSafe !== false) {
                        const atSafe = () => player()?.worldX === p.safe.x && player()?.worldZ === p.safe.z;
                        const retStop = () => ended || !!player()?.isDead;
                        const needCancelWalk = attackedAny && !witness;
                        if (!atSafe() && isMsb && p.shield > 0 && !eq().some(i => i.slot === 5 && i.id === p.shield) && held(p.shield) > 0 && !retStop()) {
                            const swap = await equipBatchFastOrBot(s, [p.shield], { timeoutTicks: 3, stop: retStop }).catch(() => ({ ok: false }));
                            if (swap.ok || eq().some(i => i.slot === 5 && i.id === p.shield)) swappedShield = true;
                        }
                        if (needCancelWalk && atSafe() && !retStop()) {
                            // Cancel any unacknowledged OpNpc walk left running by a mid-admission abort (e.g. 1-tick foreign claim).
                            await s.sdk.sendWalk(p.safe.x, p.safe.z);
                            await waitTicks(s, 1);
                        }
                        for (let i = 0; i < 4 && !atSafe() && !retStop(); i++) {
                            if (isMsb && p.shield > 0 && !eq().some(i => i.slot === 5 && i.id === p.shield) && held(p.shield) > 0) {
                                const swap = await equipBatchFastOrBot(s, [p.shield], { timeoutTicks: 3, stop: retStop }).catch(() => ({ ok: false }));
                                if (swap.ok || eq().some(i => i.slot === 5 && i.id === p.shield)) swappedShield = true;
                            }
                            await s.sdk.sendWalk(p.safe.x, p.safe.z);
                            if (await waitUntil(s, () => atSafe() || retStop(), { timeoutTicks: 3 })) break;
                        }
                        if (!atSafe() && !retStop()) {
                            const result = await walkPath(await sessionWalker(s as Session), [{ ...p.safe, tol: 0 }], { maxTicks: 60, stop: retStop });
                            if (!result.ok || !near()) throw Error('safespot return failed');
                        }
                        if (swappedShield && atSafe() && !eq().some(i => i.slot === 3 && i.id === MSB_ID) && held(MSB_ID) > 0) {
                            const reEquip = [MSB_ID, ...(o.recoverAmmo && activeAmmoId > 0 && held(activeAmmoId) > 0 ? [activeAmmoId] : [])];
                            await equipBatchFastOrBot(s, reEquip, {
                                timeoutTicks: 4,
                                stop: retStop,
                                ...(activeAmmoId > 0 ? { stackIds: new Set([activeAmmoId]) } : {}),
                            });
                        }
                    } else if (swappedShield && !eq().some(i => i.slot === 3 && i.id === MSB_ID) && held(MSB_ID) > 0) {
                        const reEquip = [MSB_ID, ...(o.recoverAmmo && activeAmmoId > 0 && held(activeAmmoId) > 0 ? [activeAmmoId] : [])];
                        await equipBatchFastOrBot(s, reEquip, {
                            timeoutTicks: 4,
                            stop: () => ended || !!player()?.isDead,
                            ...(activeAmmoId > 0 ? { stackIds: new Set([activeAmmoId]) } : {}),
                        });
                    }
                    if (!o.keepRetaliateOff && st()?.autoRetaliateEnabled !== initialRetaliate) {
                        await s.direct({ type: 'clickComponent', componentId: initialRetaliate ? 150 : 151, reason: 'restore camp auto-retaliate' });
                        if (!(await waitUntil(s, () => st()?.autoRetaliateEnabled === initialRetaliate, { timeoutTicks: 8 }))) throw Error('retaliate restore missing');
                    }
                } catch (e) {
                    failure += '; cleanup ' + String(e);
                }
            }
        } finally {
            meleeProtect?.release();
            eatHold.release();
        }
    }
    const loot = requiredLoot.map((id, n) => held(id) - loot0[n]!);
    const gain = xp() - xp0;
    const credited = campDeathCredit({ witness, foreign, xp: gain, loot }, p, requiredLoot.length);
    const ammoUsedById: Record<number, number> = {};
    let totalAmmoUsed = 0;
    for (const [id, startCount] of ammo0ById) {
        const used = startCount - countPackItems(eq(), id) - held(id);
        if (used !== 0) ammoUsedById[id] = used;
        totalAmmoUsed += used;
    }
    return {
        ok: !failure && !ended && !injured && !o.stop?.() && (o.returnSafe === false || near()) && player()?.lifeId === p0.lifeId && !player()?.isDead && hp() > 0 && credited,
        profile: p.name,
        failure,
        witness,
        foreign,
        injured,
        loot,
        drops,
        credited,
        leftover,
        rangedXp: gain,
        ammoUsed: totalAmmoUsed,
        ammoUsedById,
        ticks: s.tick() - start,
    };
}

// CLI dispatchers
export async function runRangedGatherCli(account: string, env: Record<string, string | undefined> = process.env) {
    const alch = combatAlchPolicy(env);
    const potions = combatPotionPolicy(env);
    let stopped = false;
    const s = await openBot(account, {
        onStop: async () => {
            stopped = true;
        },
    });
    try {
        const r = await runRanged(s, {
            cap: Number(env.CAP ?? 1800),
            maximum: Number(env.MAX_KILLS ?? 2),
            ammo: Number(env.AMMO ?? 90),
            food: Number(env.FOOD ?? 3),
            foodId: Number(env.FOOD_ID ?? 333),
            telegrab: telegrabPolicy(env),
            alch,
            potions,
            stop: () => stopped,
        });
        console.log('RANGED_BANK ' + JSON.stringify(r));
        await finish([s], r.ok, (r.ok ? '' : r.stop === 'stop-file' ? 'stop file ' : 'no Ranged progress: ') + JSON.stringify(r));
        return r;
    } catch (e) {
        await finish([s], false, 'no Ranged progress: ' + String(e));
        throw e;
    }
}

export async function runRangedStarterCli(
    account: string,
    leaveStarter?: (s: CombatSession, stop: () => boolean) => Promise<void>,
) {
    if (!account || !isFleetAccountName(account)) throw Error('starter requires one account name');
    const root = resolve(import.meta.dir, '../../../..');
    const envPath = resolveBotEnvPath(account, root);
    const server = existsSync(envPath) ? serverFromEnv(readFileSync(envPath, 'utf8')) : 'localhost:8888';
    const stopped = () => isStopFilePresent(account);
    if (stopped()) throw Error('starter launch held by stop file');
    const session = await openBot(account);
    const ok = await runRangedStarter(session, stopped, leaveStarter);
    process.exitCode = ok ? 0 : 1;
    return ok;
}

export async function runRangedCampCli(account: string, args: readonly string[] = [], env: Record<string, string | undefined> = process.env) {
    let s: Session | undefined;
    let stopped = false;
    try {
        const cap = Number(args[0] ?? env.CAP ?? 5000);
        s = await openBot(account, {
            onStop: async () => {
                stopped = true;
            },
        });
        const stop = () => stopped || isStopFilePresent(account, ['.practice/stop-microbot-camp']);
        const r =
            env.STAGED === '1'
                ? await runRangedCamp(s, BLUE_DRAGON, { cap: Number(args[0] ?? env.CAP ?? 3000), stop })
                : await combatTrip(s, 'blue', tripStop => runRangedCamp(s!, BLUE_DRAGON, { cap: 2500, stop: tripStop, returnSafe: false }), { cap, stop });
        console.log('RANGED_CAMP_RESULT ' + JSON.stringify(r));
        await finish([s], r.ok, JSON.stringify(r));
        return r;
    } catch (e) {
        await finish(s ? [s] : [], false, String(e));
        throw e;
    }
}
