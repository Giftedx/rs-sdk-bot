// Continuous fresh-clock Ranged 1->99 specialist route from Tutorial Island through Prayer 43, Dwarf Cannon, and Poison Spiders.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { countWhere } from '../packages/core/src/inventory-count';
import { accountOf, closeWithin, finish, getWorld, logoutSession, openBot, serverFromEnv } from '../packages/core/src/bot';
import type { Session } from '../packages/core/src/inprocess';
import { isLocalServer } from '../packages/core/src/localserver';
import { componentId } from '../packages/core/src/logout';
import { messageTally } from '../packages/core/src/message-tally';
import { simBotsDir } from '../packages/core/src/practice-paths';
import { RESERVED_ACCOUNTS } from '../packages/core/src/specialist-boards';
import { waitTicks, waitUntil } from '../packages/core/src/ticks';
import { goTo, sessionWalker, walkPath } from '../packages/core/src/walk';
import {
    bandTicks,
    CANNON_REFRESH,
    CANNON_SPOTS,
    COOKED_KARAMBWAN_ID,
    createCombatSwingTracker,
    createPvmPrayerFlicker,
    findAttackOp,
    hasComboKarambwan,
    MSB,
    pickupCannon,
    pickTarget,
    reloadDue,
    setupCannon,
    specialDue,
    sustainCombatTick,
    TickInputBudget,
    weaveCooldownTick,
    type PlacedCannon,
    type TargetNpc,
} from '../packages/workers/src/combat';
import { runDwarfCannon } from './generated/dwarfcannon';
import {
    duelStage,
    formatSwingReport,
    goToDuelLobby,
    inDuelPit,
    KEEP_SPECIALIST_POST,
    pullArdougneLeverToWildy,
    runMeleeSpecialistMain,
    runWildyPvpRelogLoop,
    runWildyPvpSwings,
    setAutoRetaliate,
    walkWaypoints as walkKeepWaypoints,
    type DuelPlay,
} from './combat-quest-specialists';
import { leaveRuneStarter, onStarterIsland } from './rune-starter';

import {
    EDGEVILLE_SUPPLIER_STAND,
    LUMBRIDGE_HANDOFF,
    RANGED_DUEL_KIT,
    RANGED_SPECIALIST_KIT,
    RANGED_SPECIALIST_LIVE_KIT,
    RANGED_SPECIALIST_LIVE_TRADE1,
    RANGED_SPECIALIST_LIVE_TRADE2,
    RANGED_SPECIALIST_MSB_KIT,
    RANGED_SPECIALIST_MSB_TRADE1,
    RANGED_SPECIALIST_MSB_TRADE2,
    RANGED_SPECIALIST_TRADE1,
    RANGED_SPECIALIST_TRADE2,
    type KitSpecItem,
} from '../packages/workers/src/logistics';

export {
    EDGEVILLE_SUPPLIER_STAND,
    LUMBRIDGE_HANDOFF,
    RANGED_SPECIALIST_KIT,
    RANGED_SPECIALIST_LIVE_KIT,
    RANGED_SPECIALIST_LIVE_TRADE1,
    RANGED_SPECIALIST_LIVE_TRADE2,
    RANGED_SPECIALIST_MSB_KIT,
    RANGED_SPECIALIST_MSB_TRADE1,
    RANGED_SPECIALIST_MSB_TRADE2,
    RANGED_SPECIALIST_TRADE1,
    RANGED_SPECIALIST_TRADE2,
    type KitSpecItem,
};

export type RangedKitVariant = 'knives' | 'msb' | 'live' | 'pvp' | 'pvp-glory' | 'duel';

// 25 slots exact: single-trade Keep 1-tick PvP relog kit (Crossbow + Barbed bolts 1->49, MSB + Rune arrows 50->99, Def-1 BiS; infinite run enabled).
export const RANGED_PVP_SPECIALIST_KIT: readonly KitSpecItem[] = [
    { id: 837, name: 'Crossbow', count: 1, stackable: false },
    { id: 881, name: 'Barbed bolts', count: 1500, stackable: true },
    { id: 861, name: 'Magic shortbow', count: 1, stackable: false },
    { id: 892, name: 'Rune arrow', count: 1500, stackable: true },
    { id: 1478, name: 'Amulet of accuracy', count: 1, stackable: false },
    { id: 2581, name: 'Robin hood hat', count: 1, stackable: false },
    { id: 2577, name: 'Ranger boots', count: 1, stackable: false },
    { id: 1129, name: 'Leather body', count: 1, stackable: false },
    { id: 1099, name: 'Dragonhide chaps', count: 1, stackable: false },
    { id: 1065, name: 'Dragon vambraces', count: 1, stackable: false },
    { id: 2497, name: 'Dragonhide chaps', count: 1, stackable: false },
    { id: 2491, name: 'Dragon vambraces', count: 1, stackable: false },
    { id: 2552, name: 'Ring of dueling(8)', count: 1, stackable: false },
    { id: 385, name: 'Shark', count: 1, stackable: false },
    { id: 536, name: 'Dragon bones', count: 11, stackable: false },
] as const;

// 17 slots exact: Amulet of glory(4) (+10 Ranged atk), Yew shortbow bridge (40->49), 2x Ranging potion(4), and Shark walk sustain (no 11 Dragon bones).
export const RANGED_PVP_GLORY_KIT: readonly KitSpecItem[] = [
    ...RANGED_PVP_SPECIALIST_KIT.filter(item => item.id !== 1478 && item.id !== 536),
    { id: 1712, name: 'Amulet of glory(4)', count: 1, stackable: false },
    { id: 857, name: 'Yew shortbow', count: 1, stackable: false },
    { id: 2444, name: 'Ranging potion(4)', count: 2, stackable: false },
] as const;

export function variantTrades(variant: RangedKitVariant = 'knives'): { trade1: readonly KitSpecItem[]; trade2: readonly KitSpecItem[] } {
    if (variant === 'duel') return { trade1: RANGED_DUEL_KIT, trade2: [] };
    if (variant === 'pvp-glory') return { trade1: RANGED_PVP_GLORY_KIT, trade2: [] };
    if (variant === 'pvp') return { trade1: RANGED_PVP_SPECIALIST_KIT, trade2: [] };
    if (variant === 'msb') return { trade1: RANGED_SPECIALIST_MSB_TRADE1, trade2: RANGED_SPECIALIST_MSB_TRADE2 };
    if (variant === 'live') return { trade1: RANGED_SPECIALIST_LIVE_TRADE1, trade2: RANGED_SPECIALIST_LIVE_TRADE2 };
    return { trade1: RANGED_SPECIALIST_TRADE1, trade2: RANGED_SPECIALIST_TRADE2 };
}

export function variantKit(variant: RangedKitVariant = 'knives'): readonly KitSpecItem[] {
    if (variant === 'duel') return RANGED_DUEL_KIT;
    if (variant === 'pvp-glory') return RANGED_PVP_GLORY_KIT;
    if (variant === 'pvp') return RANGED_PVP_SPECIALIST_KIT;
    if (variant === 'msb') return RANGED_SPECIALIST_MSB_KIT;
    if (variant === 'live') return RANGED_SPECIALIST_LIVE_KIT;
    return RANGED_SPECIALIST_KIT;
}

export const EDGEVILLE_HANDOFF = { x: 3088, z: 3496, level: 0 } as const;
export const CASTLE_WARS = { x: 2440, z: 3089, level: 0 } as const;
export const AL_KHARID = { x: 3315, z: 3235, level: 0 } as const;
export const EDGEVILLE = { x: 3087, z: 3496, level: 0 } as const;
export const LAWGOF = { x: 2571, z: 3463, level: 0 } as const;
export const NULODION_DOOR = { x: 3015, z: 3453, level: 0 } as const;
// Optimal cannon centre matching CANNON_SPOTS.spiders (7.8/8 rays covered, clear 3x3 at 3287,3810).
export const SPIDERS_CENTRE = { x: 3287, z: 3810, level: 0 } as const;
export const SPIDERS_CLEAR = { x: 3287, z: 3755, level: 0 } as const;

export const ITEM_IDS = {
    cannonball: 2,
    cannonParts: [6, 8, 10, 12] as readonly number[],
    cannonLocIds: [7, 8, 9, 6] as readonly number[],
    bones: 536,
    toolkit: 1,
    shortbow: 841,
    ironArrow: 884,
    ironKnife: 863,
    runeKnife: 868,
    yewShortbow: 857,
    msb: MSB,
    runeArrow: 892,
    leatherBody: 1129,
    blackChaps: 2497,
    blackVambs: 2491,
    rangerBoots: 2577,
    robinHood: 2581,
    duelRings: [2552, 2554, 2556, 2558, 2560, 2562, 2564, 2566] as readonly number[],
    glories: [1712, 1710, 1708, 1706] as readonly number[],
    gloriesAll: [1712, 1710, 1708, 1706, 1704] as readonly number[],
    superAntipoison: [2448, 181, 183, 185] as readonly number[],
    antipoison: [2448, 181, 183, 185, 2446, 175, 177, 179] as readonly number[],
    rangingPot: [2444, 169, 171, 173] as readonly number[],
    superRestore: [3024, 3026, 3028, 3030, 2434, 139, 141, 143] as readonly number[],
    superEnergy: [3016, 3018, 3020, 3022] as readonly number[],
    cake: [1897, 1899, 1901, 379, 373, 385, 361, 329] as readonly number[],
    vial: 229,
} as const;

const PROTECT_MELEE = 14;
const RETALIATE_ON = 150;
const RETALIATE_OFF = 151;
const RUN_ON = 153;
const HEAD_SLOT = 0;
const NECK_SLOT = 2;
const WEAPON_SLOT = 3;
const LEGS_SLOT = 7;
const HANDS_SLOT = 9;
const FEET_SLOT = 10;
const AMMO_SLOT = 13;
const ACCOUNT_RE = /^[A-Za-z0-9_ -]{1,12}$/;

type StopFn = () => boolean;
type Point = { x: number; z: number; tol?: number };
type InvItem = { id: number; baseId?: number; slot?: number; count: number; name?: string; optionsWithIndex?: { text: string; opIndex: number }[] };
type WornItem = { id: number; slot?: number; count?: number };

export const escapeRe = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const exactNameRe = (name: string): RegExp => new RegExp('^' + escapeRe(name) + '$', 'i');

export function kitRequirements(kit: readonly KitSpecItem[] = RANGED_SPECIALIST_KIT) {
    return [...kit]
        .sort((a, b) => a.id - b.id)
        .map(item => ({ item: item.name, count: item.count, itemId: item.id }));
}

export function kitSlotTotal(kit: readonly KitSpecItem[] = RANGED_SPECIALIST_KIT): number {
    return kit.reduce((sum, item) => sum + (item.stackable ? 1 : item.count), 0);
}

export function countById(items: readonly { id: number; baseId?: number; count?: number }[], id: number): number {
    let total = 0;
    for (const item of items) {
        if ((item.baseId ?? item.id) === id) total += item.count ?? 0;
    }
    return total;
}

export function countAnyId(items: readonly { id: number; baseId?: number; count?: number }[], ids: readonly number[]): number {
    return ids.reduce((sum, id) => sum + countById(items, id), 0);
}

export function totalDoses(items: readonly { id: number; baseId?: number; count?: number }[], chain: readonly number[]): number {
    // chain is ordered [4-dose, 3-dose, 2-dose, 1-dose].
    return chain.reduce((sum, id, idx) => sum + countById(items, id) * (chain.length - idx), 0);
}

export function hasExactKit(items: readonly { id: number; baseId?: number; count?: number }[], kit: readonly KitSpecItem[] = RANGED_SPECIALIST_KIT): boolean {
    const allowed = new Set(kit.map(k => k.id));
    if (items.some(i => !allowed.has(i.baseId ?? i.id))) return false;
    return kit.every(spec => countById(items, spec.id) === spec.count);
}

export function hasAtLeastKit(items: readonly { id: number; baseId?: number; count?: number }[], kit: readonly KitSpecItem[] = RANGED_SPECIALIST_KIT): boolean {
    return kit.every(spec => countById(items, spec.id) >= spec.count);
}

export function assertSupplierAccount(name: string, label = 'account'): string {
    if (!name || !ACCOUNT_RE.test(name)) throw Error(`ranged-specialist: invalid ${label}: ${name}`);
    if (RESERVED_ACCOUNTS.includes(name.toLowerCase())) throw Error(`ranged-specialist: refuses reserved ${label}: ${name}`);
    return name;
}

export function chooseDesiredWeapon(
    rangedLevel: number,
    inv: readonly InvItem[],
    worn: readonly WornItem[],
    variant: RangedKitVariant = 'knives',
): InvItem | undefined {
    const wornWeaponId = worn.find(w => w.slot === WEAPON_SLOT)?.id;
    const hasMsbAndArrows = inv.some(i => i.id === ITEM_IDS.msb)
        && (inv.some(i => i.id === ITEM_IDS.runeArrow) || worn.some(w => w.slot === AMMO_SLOT && w.id === ITEM_IDS.runeArrow));
    if ((variant === 'msb' || variant === 'live' || (variant === 'knives' && hasMsbAndArrows)) && rangedLevel >= 50) {
        if (wornWeaponId === ITEM_IDS.msb) return undefined;
        return inv.find(i => i.id === ITEM_IDS.msb);
    }
    if (variant === 'knives' && rangedLevel >= 40) {
        if (wornWeaponId === ITEM_IDS.runeKnife) return undefined;
        return inv.find(i => i.id === ITEM_IDS.runeKnife);
    }
    if (variant === 'live') {
        if (wornWeaponId === ITEM_IDS.shortbow || wornWeaponId === ITEM_IDS.msb) return undefined;
        return inv.find(i => i.id === ITEM_IDS.shortbow);
    }
    if (wornWeaponId === ITEM_IDS.ironKnife || wornWeaponId === ITEM_IDS.runeKnife || wornWeaponId === ITEM_IDS.msb) return undefined;
    return inv.find(i => i.id === ITEM_IDS.ironKnife);
}

export function chooseDesiredAmmo(
    rangedLevel: number,
    inv: readonly InvItem[],
    worn: readonly WornItem[],
    variant: RangedKitVariant = 'knives',
): InvItem | undefined {
    const wornWeaponId = worn.find(w => w.slot === WEAPON_SLOT)?.id;
    if (variant === 'knives' && wornWeaponId !== ITEM_IDS.msb && !inv.some(i => i.id === ITEM_IDS.msb)) return undefined;
    const ammoId = worn.find(w => w.slot === AMMO_SLOT)?.id;
    if (rangedLevel >= 50) {
        if (ammoId === ITEM_IDS.runeArrow) return undefined;
        return inv.find(i => i.id === ITEM_IDS.runeArrow);
    }
    if (variant === 'live') {
        if (ammoId === ITEM_IDS.ironArrow) return undefined;
        return inv.find(i => i.id === ITEM_IDS.ironArrow);
    }
    return undefined;
}

export function chooseDesiredChaps(rangedLevel: number, inv: readonly InvItem[], worn: readonly WornItem[]): InvItem | undefined {
    if (rangedLevel < 70) return undefined;
    if (worn.some(w => w.slot === LEGS_SLOT && w.id === ITEM_IDS.blackChaps)) return undefined;
    return inv.find(i => i.id === ITEM_IDS.blackChaps);
}

const RANGED_ARMOR_TIERS: readonly { level: number; slot: number; id: number }[] = [
    { level: 70, slot: LEGS_SLOT, id: ITEM_IDS.blackChaps },
    { level: 70, slot: HANDS_SLOT, id: ITEM_IDS.blackVambs },
    { level: 40, slot: HEAD_SLOT, id: ITEM_IDS.robinHood },
    { level: 40, slot: FEET_SLOT, id: ITEM_IDS.rangerBoots },
];

export function chooseDesiredArmor(rangedLevel: number, inv: readonly InvItem[], worn: readonly WornItem[]): InvItem | undefined {
    for (const tier of RANGED_ARMOR_TIERS) {
        if (rangedLevel < tier.level) continue;
        if (worn.some(w => w.slot === tier.slot && w.id === tier.id)) continue;
        const found = inv.find(i => i.id === tier.id);
        if (found) return found;
    }
    return undefined;
}

export function isAdjacentToCannon(me: { x: number; z: number }, cannon: { x: number; z: number }): boolean {
    return (
        ((me.z === cannon.z - 1 || me.z === cannon.z + 3) && me.x >= cannon.x && me.x <= cannon.x + 2)
        || ((me.x === cannon.x - 1 || me.x === cannon.x + 3) && me.z >= cannon.z && me.z <= cannon.z + 2)
    );
}

export function weaponReach(worn: readonly WornItem[]): number {
    const w = worn.find(e => e.slot === WEAPON_SLOT)?.id;
    return w === ITEM_IDS.msb || w === ITEM_IDS.shortbow ? 7 : 4;
}

// Schedule up to 8 Ranging potion doses across 1->99 so ranged level stays boosted continuously.
export function shouldDrinkRanging(baseLevel: number, curLevel: number, dosesLeft: number): boolean {
    if (dosesLeft <= 0) return false;
    if (dosesLeft >= 8) return curLevel <= baseLevel;
    if (dosesLeft === 7) return baseLevel >= 22 && curLevel <= baseLevel + 1;
    if (dosesLeft === 6) return baseLevel >= 40 && curLevel <= baseLevel + 2;
    if (dosesLeft === 5) return baseLevel >= 54 && curLevel <= baseLevel + 3;
    if (dosesLeft === 4) return baseLevel >= 68 && curLevel <= baseLevel + 4;
    if (dosesLeft === 3) return baseLevel >= 77 && curLevel <= baseLevel + 5;
    if (dosesLeft === 2) return baseLevel >= 86 && curLevel <= baseLevel + 6;
    return baseLevel >= 93 && curLevel <= baseLevel + 7;
}

export function shouldDrinkSuperRestore(prayerPoints: number, basePrayer: number): boolean {
    const gain = 8 + Math.floor(basePrayer * 0.25);
    return prayerPoints <= Math.max(12, basePrayer - gain - 6);
}

export function shouldDrinkAntipoison(poisoned: boolean, ticksSinceDrink: number, superImmune = true): boolean {
    return poisoned || ticksSinceDrink >= (superImmune ? 540 : 140);
}

function readServerHost(root: string, bot: string): string {
    for (const p of [join(simBotsDir(root), bot, 'bot.env'), join(root, 'vendor', 'rs-sdk', 'bots', bot, 'bot.env')]) {
        if (existsSync(p)) return serverFromEnv(readFileSync(p, 'utf8'));
    }
    return '';
}

function posOf(s: Session) {
    return s.sdk.getState()?.player as { worldX: number; worldZ: number; level: number; hp?: number; runEnergy?: number; combat?: { inCombat?: boolean; targetIndex?: number } } | undefined;
}

function d8(a: { x: number; z: number }, b: { x: number; z: number }): number {
    return Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
}

function skillInfo(s: Session, name: string): { level: number; baseLevel: number; experience: number } {
    const sk = s.sdk.getSkill(name) as { level?: number; baseLevel?: number; experience?: number } | undefined;
    return { level: sk?.level ?? 1, baseLevel: sk?.baseLevel ?? sk?.level ?? 1, experience: sk?.experience ?? 0 };
}

function activeContinueDialog(s: Session): boolean {
    const d: any = s.sdk.getDialog();
    if (!d?.isOpen || d.isWaiting) return false;
    const opts: any[] = d.options ?? [];
    return opts.length === 0 || opts.every(o => /click here to continue/i.test(o.text ?? ''));
}

async function dismissContinueDialogs(s: Session, stop: StopFn, maxTicks = 6): Promise<void> {
    for (let i = 0; i < maxTicks && !stop(); i++) {
        const d: any = s.sdk.getDialog();
        if (!d?.isOpen) return;
        if (!d.isWaiting && activeContinueDialog(s)) await s.sdk.sendClickDialog(0);
        await waitTicks(s, 1);
    }
}

async function topUpEnergy(s: Session, targetEnergy: number, stop: StopFn): Promise<void> {
    for (let i = 0; i < 6 && !stop(); i++) {
        const energy = posOf(s)?.runEnergy ?? 100;
        if (energy >= targetEnergy) break;
        const pot = (s.sdk.getInventory() as InvItem[]).find(it => ITEM_IDS.superEnergy.includes(it.id));
        if (!pot || pot.slot === undefined) break;
        const doses0 = totalDoses(s.sdk.getInventory(), ITEM_IDS.superEnergy);
        await s.direct({ type: 'useInventoryItem', slot: pot.slot, optionIndex: 1, reason: 'SDK' });
        await waitUntil(s, () => stop() || totalDoses(s.sdk.getInventory(), ITEM_IDS.superEnergy) < doses0, { timeoutTicks: 3 });
    }
    if ((posOf(s)?.runEnergy ?? 100) >= 5) {
        await s.direct({ type: 'clickComponent', componentId: RUN_ON, reason: 'SDK' });
    }
}

async function walkWaypoints(s: Session, pts: Point[], maxTicks: number, stop: StopFn, label: string): Promise<void> {
    const walker = await sessionWalker(s);
    const offDialog = s.onTick(() => {
        if (activeContinueDialog(s)) void s.sdk.sendClickDialog(0);
    });
    try {
        const r = await walkPath(walker, pts, { maxTicks, stop, look: 12 });
        if (r.ok) return;
        const target = pts[pts.length - 1]!;
        const tol = target.tol ?? 2;
        const p = posOf(s);
        if (p && d8({ x: p.worldX, z: p.worldZ }, target) <= tol + 1) return;
        // Retry locally before invoking global pathfinding so ground-walk slips avoid costly full-world searches.
        if (p && p.level === 0 && d8({ x: p.worldX, z: p.worldZ }, target) <= 80) {
            const retry = await walkPath(walker, [target], { maxTicks: Math.max(60, Math.floor(maxTicks / 2)), stop, look: 6 });
            if (retry.ok) return;
            const p2 = posOf(s);
            if (p2 && d8({ x: p2.worldX, z: p2.worldZ }, target) <= tol + 1) return;
            await s.bot.walkTo(target.x, target.z, Math.max(1, tol));
            const p3 = posOf(s);
            if (p3 && d8({ x: p3.worldX, z: p3.worldZ }, target) <= tol + 2) return;
        }
        const world = await getWorld();
        const g = await goTo(s, world, { x: target.x, z: target.z, level: 0 }, accountOf(s), { legTimeoutTicks: Math.max(120, maxTicks) });
        if (!g.ok) throw Error(`walk failed (${label}): ${r.detail ?? g.detail ?? JSON.stringify(r)}`);
    } finally {
        offDialog();
    }
}

async function dropItemsMatching(s: Session, pred: (i: InvItem) => boolean, stop: StopFn, label: string, maxRemain = 0): Promise<void> {
    const deadline = s.tick() + 45;
    while (!stop()) {
        const inv = s.sdk.getInventory() as InvItem[];
        const drop = inv.filter(pred);
        if (drop.length === 0 || (maxRemain > 0 && inv.length <= maxRemain)) return;
        if (s.tick() >= deadline) throw Error(`failed to drop ${label}: ${drop.map(i => i.id).join(',')}`);
        await dismissContinueDialogs(s, stop, 2);
        const batch = (maxRemain > 0 ? drop.slice(0, Math.min(5, Math.max(1, inv.length - maxRemain))) : drop.slice(0, 5))
            .filter((i): i is InvItem & { slot: number } => i.slot !== undefined);
        await Promise.all(batch.map(i => s.direct({ type: 'dropItem', slot: i.slot, reason: 'SDK' })));
        await waitTicks(s, 1);
    }
}

async function equipItemFast(s: Session, item: InvItem): Promise<void> {
    if (item.slot === undefined) return;
    const op = item.optionsWithIndex?.find(o => /^(wield|wear|equip)$/i.test(o.text))?.opIndex;
    if (op) await s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: op, reason: 'SDK' });
    else await s.bot.equipItem(item as any);
}

async function rubJewellery(
    s: Session,
    ids: readonly number[],
    optionRe: RegExp,
    dest: { x: number; z: number; level: number },
    tol: number,
    stop: StopFn,
    label: string,
): Promise<void> {
    const arrived = () => {
        const p = posOf(s);
        return !!p && p.level === dest.level && d8({ x: p.worldX, z: p.worldZ }, dest) <= tol;
    };
    if (arrived()) return;
    for (let attempt = 0; attempt < 4 && !stop(); attempt++) {
        await dismissContinueDialogs(s, stop, 2);
        const item = (s.sdk.getInventory() as InvItem[]).find(i => ids.includes(i.id));
        if (!item || item.slot === undefined) throw Error(`missing jewellery for ${label} (${ids.join(',')})`);
        const rubOp = item.optionsWithIndex?.find(o => /rub/i.test(o.text))?.opIndex ?? 4;
        await s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: rubOp, reason: 'SDK' });
        const opened = await waitUntil(s, () => {
            const d: any = s.sdk.getDialog();
            return stop() || arrived() || (!!d?.isOpen && !d.isWaiting && (d.options ?? []).some((o: any) => optionRe.test(o.text)));
        }, { timeoutTicks: 8 });
        if (arrived()) return;
        if (!opened) continue;
        const opts: any[] = s.sdk.getDialog()?.options ?? [];
        const opt = opts.find(o => optionRe.test(o.text));
        if (!opt) continue;
        await s.sdk.sendClickDialog(opt.index);
        if (await waitUntil(s, () => stop() || arrived(), { timeoutTicks: 10 })) return;
    }
    throw Error(`jewellery teleport failed (${label})`);
}

async function setProtectMelee(s: Session, on: boolean, stop: StopFn): Promise<void> {
    const isOn = () => !!s.sdk.getState()?.prayers?.activePrayers?.[PROTECT_MELEE];
    const pts = () => s.sdk.getState()?.prayers?.prayerPoints ?? 0;
    if (on && pts() <= 0) return;
    if (isOn() === on) return;
    for (let i = 0; i < 3 && isOn() !== on && !stop(); i++) {
        if (on && pts() <= 0) return;
        await s.direct({ type: 'togglePrayer', prayerIndex: PROTECT_MELEE, reason: 'SDK' });
        await waitUntil(s, () => stop() || isOn() === on || (on && pts() <= 0), { timeoutTicks: 2 });
    }
}

async function receiveSupplyKit(
    s: Session,
    supplierName: string,
    kit: readonly KitSpecItem[],
    stop: StopFn,
    handoff: { x: number; z: number; level: number } = LUMBRIDGE_HANDOFF,
): Promise<void> {
    const p0 = posOf(s);
    if (!p0 || d8({ x: p0.worldX, z: p0.worldZ }, handoff) > 2) {
        await walkWaypoints(s, [{ ...handoff, tol: 1 }], 80, stop, 'supply handoff');
    }
    const before = new Map(kit.map(k => [k.id, countById(s.sdk.getInventory(), k.id)]));
    const receivedAll = () => kit.every(spec => countById(s.sdk.getInventory(), spec.id) >= (before.get(spec.id) ?? 0) + spec.count);
    const allowed = new Set(kit.map(k => k.id));
    const peerRe = exactNameRe(supplierName);
    const deadline = s.tick() + 250;
    while (!stop() && !receivedAll()) {
        if (s.tick() >= deadline) throw Error(`did not receive ranged kit from ${supplierName}`);
        await dismissContinueDialogs(s, stop, 2);
        await s.bot.dismissBlockingUI();
        const near = (s.sdk.getState()?.nearbyPlayers ?? []).find((n: any) => peerRe.test(n.name));
        if (!near) {
            await waitTicks(s, 1);
            continue;
        }
        const tr = await s.bot.trade(peerRe, {
            accept: offer => offer.every(o => allowed.has(o.id)) && kit.every(k => countById(offer, k.id) === k.count),
            requestTimeout: 10_000,
            timeout: 45_000,
            retryOnBusy: true,
        });
        if (tr.success) {
            await waitUntil(s, () => receivedAll() || stop(), { timeoutTicks: 10 });
            if (receivedAll()) return;
        }
        await waitTicks(s, 1);
    }
    if (!receivedAll()) {
        throw Error('stopped waiting for ranged supply kit');
    }
}

async function serveBenchCompanion(
    sup: Session,
    specialistName: string,
    kit: readonly KitSpecItem[],
    stop: StopFn,
    waitTicksCap = 300,
): Promise<void> {
    try {
        await waitUntil(sup, st => (st?.inGame ?? false) && !!st?.player, { timeoutTicks: 20 });
        const giveList = kit.map(k => ({ item: exactNameRe(k.name), amount: k.count }));
        const peerRe = exactNameRe(specialistName);
        const deadline = sup.tick() + waitTicksCap;
        let done = false;
        while (!stop() && !done && sup.tick() < deadline) {
            const served = await sup.bot.serveTrades({
                from: peerRe,
                give: giveList,
                accept: offer => offer.length === 0,
                maxTrades: 1,
                tradeTimeout: 60_000,
                timeout: 30_000,
                until: () => stop() || sup.tick() >= deadline,
            });
            done = served.trades.some(t => t.success && kit.every(k => countById(t.gave, k.id) === k.count));
            if (!done) await waitTicks(sup, 1);
        }
        if (!done) throw Error(`bench supplier did not finish trade for ${specialistName}`);
    } finally {
        await logoutSession(sup).catch(() => {});
        await closeWithin([sup], 3000).catch(() => {});
    }
}

const AL_KHARID_TO_EDGEVILLE_PATH: Point[] = [
    { x: 3293, z: 3296, tol: 5 },
    { x: 3240, z: 3355, tol: 5 },
    { x: 3212, z: 3424, tol: 6 },
    { x: 3150, z: 3455, tol: 5 },
    { x: EDGEVILLE_HANDOFF.x, z: EDGEVILLE_HANDOFF.z, tol: 2 },
];

const AL_KHARID_TO_NULODION_PATH: Point[] = [
    { x: 3293, z: 3296, tol: 5 },
    { x: 3240, z: 3355, tol: 5 },
    { x: 3212, z: 3424, tol: 6 },
    { x: 3150, z: 3450, tol: 5 },
    { x: 3085, z: 3453, tol: 5 },
    { x: NULODION_DOOR.x, z: NULODION_DOOR.z, tol: 1 },
];

async function equipEarlyGearAndBuryBones(s: Session, variant: RangedKitVariant, stop: StopFn): Promise<void> {
    const inv = s.sdk.getInventory() as InvItem[];
    if (variant === 'live') {
        const bow = inv.find(i => i.id === ITEM_IDS.shortbow);
        if (bow) {
            await equipItemFast(s, bow);
            await s.direct({ type: 'setCombatStyle', style: 1, reason: 'SDK' });
        }
        const arrows = inv.find(i => i.id === ITEM_IDS.ironArrow);
        if (arrows) await equipItemFast(s, arrows);
    } else {
        const knife = inv.find(i => i.id === ITEM_IDS.ironKnife);
        if (knife) {
            await equipItemFast(s, knife);
            await s.direct({ type: 'setCombatStyle', style: 1, reason: 'SDK' });
        }
        if (variant === 'msb') {
            const arrows = inv.find(i => i.id === ITEM_IDS.runeArrow);
            if (arrows) await equipItemFast(s, arrows);
        }
    }
    const body = inv.find(i => i.id === ITEM_IDS.leatherBody);
    if (body) await equipItemFast(s, body);
    await waitTicks(s, 1);

    const deadline = s.tick() + 60;
    while (!stop()) {
        const before = countById(s.sdk.getInventory(), ITEM_IDS.bones);
        if (before === 0) break;
        if (s.tick() >= deadline) throw Error(`stalled burying Dragon bones (${before} left)`);
        const bone = s.sdk.getInventory().find(i => i.id === ITEM_IDS.bones);
        if (!bone) break;
        await s.sdk.sendUseItem(bone.slot, 1);
        await waitUntil(s, () => countById(s.sdk.getInventory(), ITEM_IDS.bones) < before || stop(), { timeoutTicks: 4 });
    }
    const prayer = skillInfo(s, 'Prayer');
    if (prayer.baseLevel < 43) {
        throw Error(`Prayer ${prayer.baseLevel} < 43 after burying Dragon bones (xp=${prayer.experience})`);
    }
}

async function walkCwarsToLawgof(s: Session, stop: StopFn, label: string): Promise<void> {
    const segments: Point[][] = [
        [
            { x: 2451, z: 3151, tol: 3 },
            { x: 2463, z: 3178, tol: 3 },
            { x: 2478, z: 3190, tol: 2 },
        ],
        [
            { x: 2476, z: 3197, tol: 2 },
            { x: 2486, z: 3214, tol: 3 },
            { x: 2506, z: 3233, tol: 4 },
        ],
        [{ x: 2576, z: 3328, tol: 4 }],
        [{ x: 2574, z: 3396, tol: 4 }],
        [{ x: LAWGOF.x, z: LAWGOF.z + 1, tol: 3 }],
    ];
    for (let i = 0; i < segments.length && !stop(); i++) {
        await topUpEnergy(s, 85, stop);
        await walkWaypoints(s, segments[i]!, 140, stop, `${label}-${i}`);
    }
}

export async function walkEdgevilleToSpiders(s: Session, spot: { x: number; z: number; level: number }, stop: StopFn): Promise<void> {
    const walker = await sessionWalker(s);
    const legs: Point[] = [
        { x: 3100, z: 3559, tol: 4 },
        { x: 3161, z: 3631, tol: 4 },
        { x: 3188, z: 3686, tol: 4 },
        { x: 3217, z: 3740, tol: 4 },
        { x: spot.x, z: spot.z, tol: 0 },
    ];
    let lastSip = -10;
    let lastPrayToggle = -10;
    let wantPray = false;
    const offWalk = s.onTick(() => {
        if (stop()) return;
        const p = posOf(s);
        const now = s.tick();
        const st = s.sdk.getState();
        const pts = st?.prayers?.prayerPoints ?? 0;
        const basePray = skillInfo(s, 'Prayer').baseLevel;
        if ((p?.worldZ ?? 0) >= 3765 || p?.combat?.inCombat || (p?.hp ?? 10) < 10) wantPray = true;
        if (shouldDrinkSuperRestore(pts, basePray) && now - lastSip >= 3) {
            const pot = (s.sdk.getInventory() as InvItem[]).find(it => ITEM_IDS.superRestore.includes(it.id));
            if (pot && pot.slot !== undefined) {
                lastSip = now;
                void s.direct({ type: 'useInventoryItem', slot: pot.slot, optionIndex: 1, reason: 'SDK' });
            }
        }
        if (wantPray && pts > 0 && !st?.prayers?.activePrayers?.[PROTECT_MELEE] && now - lastPrayToggle >= 2) {
            lastPrayToggle = now;
            void s.direct({ type: 'togglePrayer', prayerIndex: PROTECT_MELEE, reason: 'SDK' });
        }
    });
    try {
        for (let i = 0; i < legs.length && !stop(); i++) {
            const leg = legs[i]!;
            if (leg.z >= 3765) wantPray = true;
            if (wantPray) await setProtectMelee(s, true, stop);
            await topUpEnergy(s, 90, stop);
            await walkPath(walker, [leg], { maxTicks: 150, stop, look: 20 });
        }
        const p = posOf(s);
        if (!p || d8({ x: p.worldX, z: p.worldZ }, spot) > 1) {
            await walkWaypoints(s, [{ x: spot.x, z: spot.z, tol: 0 }], 80, stop, 'to spiders center');
        }
        await setProtectMelee(s, true, stop);
    } finally {
        offWalk();
    }
}

const CANNON_BUILD_STAGES: readonly { locId: number; partId: number; nextLocId: number }[] = [
    { locId: 7, partId: 8, nextLocId: 8 },
    { locId: 8, partId: 10, nextLocId: 9 },
    { locId: 9, partId: 12, nextLocId: 6 },
];

async function ensureCannonSetup(
    s: Session,
    spotCentre: { x: number; z: number; level: number },
    stop: StopFn,
): Promise<PlacedCannon> {
    const t0 = s.tick();
    const origin = { x: spotCentre.x - 1, z: spotCentre.z - 1 };
    const st = (): any => s.sdk.getState();
    const inv = (): InvItem[] => st()?.inventory ?? [];
    const hasPart = (id: number) => inv().some(i => i.id === id);
    const findCannonLoc = (): any => (st()?.nearbyLocs ?? [])
        .filter((l: any) => (/cannon/i.test(l.name ?? '') || ITEM_IDS.cannonLocIds.includes(l.id)) && d8(l, origin) <= 6)
        .sort((a: any, b: any) => d8(a, origin) - d8(b, origin) || (a.distance ?? 0) - (b.distance ?? 0))[0];
    const summarizeLocs = () => (st()?.nearbyLocs ?? [])
        .filter((l: any) => d8(l, spotCentre) <= 5)
        .slice(0, 12)
        .map((l: any) => `${l.id}:${l.name}@${l.x},${l.z}`)
        .join('|');

    const tally = messageTally(() => st()?.gameMessages);
    tally.pull();
    for (let attempt = 0; attempt < 3 && !stop(); attempt++) {
        if (!findCannonLoc() && hasPart(ITEM_IDS.cannonParts[0]!)) {
            if (attempt < 2) {
                const p0 = posOf(s);
                if (!p0 || d8({ x: p0.worldX, z: p0.worldZ }, spotCentre) > 0) {
                    await s.bot.walkTo(spotCentre.x, spotCentre.z, 0);
                    await waitTicks(s, 1);
                }
                const base = inv().find(i => i.id === ITEM_IDS.cannonParts[0]);
                if (base && base.slot !== undefined) {
                    tally.pull();
                    const placed0 = tally.count(/place the cannon base/i);
                    const space0 = tally.count(/isn't enough space/i);
                    const op = base.optionsWithIndex?.find(o => /set-?up/i.test(o.text ?? ''))?.opIndex ?? 1;
                    await s.direct({ type: 'useInventoryItem', slot: base.slot, optionIndex: op, reason: 'SDK' });
                    await waitUntil(
                        s,
                        () => {
                            tally.pull();
                            return stop()
                                || !!findCannonLoc()
                                || !hasPart(ITEM_IDS.cannonParts[0]!)
                                || tally.count(/place the cannon base/i) > placed0
                                || tally.count(/isn't enough space/i) > space0;
                        },
                        { timeoutTicks: 8 },
                    );
                }
            } else {
                try {
                    await waitTicks(s, 1);
                    return await setupCannon(s, { centre: { x: spotCentre.x, z: spotCentre.z }, avoidOld: false });
                } catch (err) {
                    const p = posOf(s);
                    console.log(`WARN cannon_setup attempt=${attempt} err=${String(err)} at=${p?.worldX},${p?.worldZ} inv=${inv().map(i => `${i.id}x${i.count}`).join(',')} nearby=${summarizeLocs()}`);
                }
            }
        }

        if (hasPart(ITEM_IDS.cannonParts[0]!) && !findCannonLoc()) {
            await waitTicks(s, 2);
            continue;
        }

        await waitUntil(s, () => stop() || !!findCannonLoc(), { timeoutTicks: 6 });
        let loc = findCannonLoc();
        const originCoord = loc ? { x: loc.x, z: loc.z } : origin;
        if (!loc) {
            console.log(`WARN cannon_loc_missing at_origin=${origin.x},${origin.z} nearby=${summarizeLocs()}`);
        }

        // Complete any remaining stand/barrels/furnace stages cleanly on the placed cannon.
        for (const stage of CANNON_BUILD_STAGES) {
            if (stop()) break;
            loc = findCannonLoc();
            if (loc && loc.id === 6) break;
            const item = inv().find(i => i.id === stage.partId);
            if (!item || item.slot === undefined) continue;
            const useId = loc?.id ?? stage.locId;
            const beforeCount = countById(inv(), stage.partId);
            await s.direct({ type: 'useItemOnLoc', itemSlot: item.slot, x: originCoord.x, z: originCoord.z, locId: useId, reason: 'SDK' });
            await waitUntil(s, () => {
                const n = findCannonLoc();
                return stop() || countById(inv(), stage.partId) < beforeCount || (!!n && n.id !== useId);
            }, { timeoutTicks: 8 });
        }

        await waitUntil(s, () => stop() || findCannonLoc()?.id === 6, { timeoutTicks: 4 });
        loc = findCannonLoc() ?? { x: originCoord.x, z: originCoord.z, id: 6, optionsWithIndex: [{ text: 'Fire', opIndex: 1 }] };

        const balls = inv().find(i => i.id === ITEM_IDS.cannonball);
        if (!balls || balls.slot === undefined) throw Error('no cannonballs in pack');
        tally.pull();
        const loadBefore = tally.count(/load the cannon|already full/i);
        const ballsBefore = countInvOrZero(inv(), ITEM_IDS.cannonball);
        await s.direct({ type: 'useItemOnLoc', itemSlot: balls.slot, x: loc.x, z: loc.z, locId: loc.id, reason: 'SDK' });
        await waitUntil(s, () => {
            tally.pull();
            return stop() || tally.count(/load the cannon|already full/i) > loadBefore || countInvOrZero(inv(), ITEM_IDS.cannonball) < ballsBefore;
        }, { timeoutTicks: 8 });
        const fireOp = (loc.optionsWithIndex ?? []).find((o: any) => /^fire$/i.test(o.text ?? ''))?.opIndex ?? 1;
        await s.direct({ type: 'interactLoc', x: loc.x, z: loc.z, locId: loc.id, optionIndex: fireOp, reason: 'SDK' });
        await waitTicks(s, 2);
        // Probe Fire once more; an already-spinning cannon replies "already firing" with zero delay.
        await s.direct({ type: 'interactLoc', x: loc.x, z: loc.z, locId: loc.id, optionIndex: fireOp, reason: 'SDK' });
        await waitTicks(s, 1);
        return { x: loc.x, z: loc.z, id: loc.id, centre: { x: loc.x + 1, z: loc.z + 1 }, setupTicks: s.tick() - t0 };
    }
    throw Error('failed to setup cannon at spiders');
}

function countInvOrZero(items: readonly InvItem[], id: number): number {
    return countById(items, id);
}

export async function runSpiderGrind(
    s: Session,
    variant: RangedKitVariant,
    spotCentre: { x: number; z: number; level: number },
    stop: StopFn,
): Promise<{ setupTicks: number; combatTicks: number; reloads: number; specials: number; refills: number; rangePots: number; restores: number; antis: number; cannon: PlacedCannon }> {
    const spot = CANNON_SPOTS.spiders!;
    const st = (): any => s.sdk.getState();
    const inv = (): InvItem[] => st()?.inventory ?? [];
    const worn = (): WornItem[] => st()?.equipment ?? [];
    const cvar = (id: number): number | undefined => (s.client as { var?: Int32Array | number[] } | undefined)?.var?.[id];
    const findLoc = (pred: (l: any) => boolean) => (st()?.nearbyLocs ?? []).filter(pred).sort((a: any, b: any) => a.distance - b.distance)[0];
    const cannonAt = (c: { x: number; z: number }) => findLoc(l => l.x === c.x && l.z === c.z && (/cannon/i.test(l.name ?? '') || ITEM_IDS.cannonLocIds.includes(l.id)));
    const countInv = (ids: readonly number[]) => countAnyId(inv(), ids);

    // Ensure protection, prayer headroom, and poison immunity before setting up cannon.
    const pray0 = st()?.prayers?.prayerPoints ?? 0;
    const basePray0 = skillInfo(s, 'Prayer').baseLevel;
    let restores = 0;
    if (shouldDrinkSuperRestore(pray0, basePray0)) {
        const rest0 = inv().find(i => ITEM_IDS.superRestore.includes(i.id));
        if (rest0 && rest0.slot !== undefined) {
            await s.direct({ type: 'useInventoryItem', slot: rest0.slot, optionIndex: 1, reason: 'SDK' });
            restores++;
            await waitTicks(s, 2);
        }
    }
    await setProtectMelee(s, true, stop);
    const glory = inv().find(i => ITEM_IDS.gloriesAll.includes(i.id));
    if (glory && !worn().some(w => w.slot === NECK_SLOT)) await equipItemFast(s, glory);

    const tally = messageTally(() => st()?.gameMessages);
    const loadSeen = (): number => tally.count(/you load the cannon with|already full of ammo/i);
    const fullSeen = (): number => tally.count(/already full of ammo/i);
    const emptySeen = (): number => tally.count(/out of ammo/i);
    const goneSeen = (): number => tally.count(/your cannon has been destroyed/i);
    const poisonSeen = (): number => tally.count(/you have been poisoned/i);

    const drinkVerifiedAnti = async (): Promise<boolean> => {
        const pot = inv().find(i => ITEM_IDS.antipoison.includes(i.id));
        if (!pot || pot.slot === undefined) return false;
        const before = totalDoses(inv(), ITEM_IDS.antipoison);
        const res = ((await s.direct({ type: 'useInventoryItem', slot: pot.slot, optionIndex: 1, reason: 'SDK' })) as { success?: boolean } | undefined) ?? {};
        if (!res.success) return false;
        return await waitUntil(s, () => stop() || totalDoses(inv(), ITEM_IDS.antipoison) < before, { timeoutTicks: 3 });
    };

    let lastAnti = -999;
    let antis = 0;
    for (let attempt = 0; attempt < 2 && !stop(); attempt++) {
        if (await drinkVerifiedAnti()) {
            lastAnti = s.tick();
            antis++;
            break;
        }
        await waitTicks(s, 1);
    }

    // Turn Auto-Retaliate OFF (151) while setting up cannon so spider hits do not interrupt cannon_setup p_delay(0).
    if (st()?.autoRetaliateEnabled !== false) {
        await s.direct({ type: 'clickComponent', componentId: RETALIATE_OFF, reason: 'SDK' });
    }

    const cannon = await ensureCannonSetup(s, spotCentre, stop);

    // Re-enable Auto-Retaliate (150) and Rapid style (1) after cannon assembly.
    if (st()?.autoRetaliateEnabled === false) {
        await s.direct({ type: 'clickComponent', componentId: RETALIATE_ON, reason: 'SDK' });
    }
    if (st()?.combatStyle?.currentStyle !== 1) {
        await s.direct({ type: 'setCombatStyle', style: 1, reason: 'SDK' });
    }

    // Sip first Ranging potion dose after cannon setup clears any p_delay(1).
    const rPot0 = inv().find(i => ITEM_IDS.rangingPot.includes(i.id));
    let lastRPot = -999;
    let rangePots = 0;
    if (rPot0 && rPot0.slot !== undefined && shouldDrinkRanging(skillInfo(s, 'Ranged').baseLevel, skillInfo(s, 'Ranged').level, totalDoses(inv(), ITEM_IDS.rangingPot))) {
        await s.direct({ type: 'useInventoryItem', slot: rPot0.slot, optionIndex: 1, reason: 'SDK' });
        lastRPot = s.tick();
        rangePots++;
        await waitTicks(s, 2);
    }

    // Stand cardinal-adjacent SW of cannon so reloads take zero walk ticks.
    const stand = { x: cannon.x, z: cannon.z - 1 };
    const pStart = posOf(s);
    if (pStart && !isAdjacentToCannon({ x: pStart.worldX, z: pStart.worldZ }, cannon)) {
        const w = await sessionWalker(s);
        await walkPath(w, [{ x: stand.x, z: stand.z, tol: 0 }], { maxTicks: 8, stop });
    }

    const combatT0 = s.tick();
    let placedAt = s.tick();
    let lastLoad = s.tick();
    let lastBallDrop = s.tick();
    let lastFireAttempt = -99;
    let refills = 0;
    let reloads = 0;
    let specials = 0;
    let lastAttack = -99;
    let lastGain = -99;
    let lastHpXp = skillInfo(s, 'Hitpoints').experience;
    let lastSpec = -99;
    let loadPending = -1;
    let loadMark = 0;
    let needFire = false;
    let firePending = -1;
    let missingLocStreak = 0;
    let currentWeapon = worn().find(w => w.slot === WEAPON_SLOT)?.id;
    const bandAt = new Map<number, number>([[skillInfo(s, 'Ranged').baseLevel, 0]]);
    const bad = new Map<number, number>();
    let targetIdx: number | undefined;
    let seenBalls = countInv([ITEM_IDS.cannonball]);

    tally.pull();
    let empty0 = emptySeen();
    let full0 = fullSeen();
    let gone0 = goneSeen();
    let poison0 = poisonSeen();
    let empty = false;
    let maxSaw = skillInfo(s, 'Ranged').baseLevel;

    const sendDirect = async (action: any): Promise<{ success?: boolean }> =>
        ((await s.direct(action)) as { success?: boolean } | undefined) ?? {};

    const reloadOnce = async (): Promise<boolean> => {
        const balls = inv().find(i => i.id === ITEM_IDS.cannonball);
        const loc = cannonAt(cannon) ?? { x: cannon.x, z: cannon.z, id: cannon.id };
        if (!balls || balls.slot === undefined) return false;
        const r = await sendDirect({ type: 'useItemOnLoc', itemSlot: balls.slot, x: loc.x, z: loc.z, locId: loc.id, reason: 'SDK' });
        return !!r.success;
    };

    const off = s.onTick(() => {
        tally.pull();
        if (emptySeen() > empty0) {
            empty0 = emptySeen();
            empty = true;
        }
        const nowBalls = countInv([ITEM_IDS.cannonball]);
        if (nowBalls < seenBalls) {
            lastLoad = s.tick();
            lastBallDrop = s.tick();
            empty = false;
            loadPending = -1;
        }
        seenBalls = nowBalls;
    });

    const spiderSwing = createCombatSwingTracker(s);
    const spiderFlicker = createPvmPrayerFlicker(s, {
        protectIndex: PROTECT_MELEE,
        style: 'ranged',
        mode: '1t',
        // Each prayer drains on every tick (prayer.rs2 prayer_drain): Protect from Melee costs 1 point in 5 ticks, with Steel Skin 2.
        includeDefence: false,
        holdExternalGuard: true,
        tracker: spiderSwing,
        allowWhenGuardDisabled: true,
    });
    const spiderCooldown = { lastPotTick: -10, lastBuryTick: -10 };

    try {
        while (!stop() && skillInfo(s, 'Ranged').baseLevel < 99) {
            const now = s.tick();
            const spiderBudget = new TickInputBudget(() => s.tick());
            spiderSwing.observe(now);
            const r = skillInfo(s, 'Ranged');
            if (r.baseLevel > maxSaw) {
                for (let lv = maxSaw + 1; lv <= r.baseLevel; lv++) bandAt.set(lv, now - combatT0);
                maxSaw = r.baseLevel;
            }
            if (r.baseLevel >= 99) break;

            let locInteractedThisTick = false;

            // 1. Level-up modal pauses cannon_rotate and attacks: clear and co-dispatch in the same tick.
            if (st()?.dialog?.isOpen || st()?.modalOpen) {
                if (spiderBudget.consume(1)) void sendDirect({ type: 'closeModal', reason: 'SDK' });
            }

            const prayPts = st()?.prayers?.prayerPoints ?? 0;
            const liveTarget = targetIdx !== undefined ? ((st()?.nearbyNpcs ?? []) as TargetNpc[]).find(n => n.index === targetIdx && (n.hp ?? 1) > 0) : undefined;
            const liveOp = liveTarget ? findAttackOp(liveTarget) : undefined;
            const liveRef = liveTarget && liveOp !== undefined ? { npcIndex: liveTarget.index, optionIndex: liveOp } : undefined;

            // 2. Sustain first so critical eats/pots win budget priority while remaining budget co-dispatches prayers/reload/MSB spec.
            const hpStat = skillInfo(s, 'Hitpoints');
            const spiderEatAt = Math.max(10, Math.floor(hpStat.baseLevel * 0.30));
            if (hpStat.level > 0 && hpStat.level <= spiderEatAt && spiderBudget.remaining() > 0) {
                if (hasComboKarambwan(inv())) {
                    const ate = await sustainCombatTick(s as any, {
                        foodIds: [...ITEM_IDS.cake, COOKED_KARAMBWAN_ID],
                        eatAt: spiderEatAt,
                        reAttack: liveRef,
                        tracker: spiderSwing,
                        budget: spiderBudget,
                    });
                    if (ate.ate && !liveRef) targetIdx = undefined;
                } else {
                    const food = inv().find(i => ITEM_IDS.cake.includes(i.id));
                    if (food && food.slot !== undefined && spiderBudget.consume(1)) {
                        void sendDirect({ type: 'useInventoryItem', slot: food.slot, optionIndex: 1, reason: 'SDK' });
                        if (liveRef && spiderBudget.consume(1)) {
                            void sendDirect({ type: 'interactNpc', npcIndex: liveRef.npcIndex, optionIndex: liveRef.optionIndex, reason: 'SDK' });
                            locInteractedThisTick = true;
                        } else if (!liveRef) {
                            targetIdx = undefined;
                        }
                    }
                }
            }

            const basePray = skillInfo(s, 'Prayer').baseLevel;
            if (shouldDrinkSuperRestore(prayPts, basePray) && spiderBudget.remaining() > 0) {
                const pot = inv().find(i => ITEM_IDS.superRestore.includes(i.id));
                if (pot && pot.slot !== undefined && spiderBudget.consume(1)) {
                    void sendDirect({ type: 'useInventoryItem', slot: pot.slot, optionIndex: 1, reason: 'SDK' });
                    restores++;
                }
            }

            const poisonedNow = poisonSeen() > poison0;
            const antiPot = inv().find(i => ITEM_IDS.antipoison.includes(i.id));
            const hasSuperAnti = !!antiPot && ITEM_IDS.superAntipoison.includes(antiPot.id);
            if (antiPot && antiPot.slot !== undefined && spiderBudget.remaining() > 0 && shouldDrinkAntipoison(poisonedNow, now - lastAnti, hasSuperAnti)) {
                if (spiderBudget.consume(1) && (await drinkVerifiedAnti())) {
                    poison0 = poisonSeen();
                    lastAnti = s.tick();
                    antis++;
                }
            }

            if (now - lastRPot >= 12 && spiderBudget.remaining() > 0 && shouldDrinkRanging(r.baseLevel, r.level, totalDoses(inv(), ITEM_IDS.rangingPot))) {
                const pot = inv().find(i => ITEM_IDS.rangingPot.includes(i.id));
                if (pot && pot.slot !== undefined && spiderBudget.consume(1)) {
                    void sendDirect({ type: 'useInventoryItem', slot: pot.slot, optionIndex: 1, reason: 'SDK' });
                    lastRPot = now;
                    rangePots++;
                }
            }

            // Keep Auto-Retaliate, Rapid style, and Protect from Melee active within the remaining tick budget.
            if (st()?.autoRetaliateEnabled === false && spiderBudget.consume(1)) {
                void sendDirect({ type: 'clickComponent', componentId: RETALIATE_ON, reason: 'SDK' });
            }
            if (st()?.combatStyle?.currentStyle !== 1 && spiderBudget.consume(1)) {
                void sendDirect({ type: 'setCombatStyle', style: 1, reason: 'SDK' });
            }
            if (!spiderFlicker.isManagedExternally() && prayPts > 0) {
                await spiderFlicker.tick(true, liveRef, spiderBudget);
            } else if (!st()?.prayers?.activePrayers?.[PROTECT_MELEE] && prayPts > 0 && spiderBudget.consume(1)) {
                void sendDirect({ type: 'togglePrayer', prayerIndex: PROTECT_MELEE, reason: 'SDK' });
            }

            // 3. Tier weapon, ammo, and armor upgrades (co-dispatched inside tick budget without waitTicks stalls).
            const curWorn = worn();
            const wantWeapon = chooseDesiredWeapon(r.baseLevel, inv(), curWorn, variant);
            if (wantWeapon && spiderBudget.consume(1)) {
                await equipItemFast(s, wantWeapon);
                currentWeapon = wantWeapon.id;
                if (spiderBudget.consume(1)) void sendDirect({ type: 'setCombatStyle', style: 1, reason: 'SDK' });
            }
            const wantAmmo = chooseDesiredAmmo(r.baseLevel, inv(), worn(), variant);
            if (wantAmmo && spiderBudget.consume(1)) {
                await equipItemFast(s, wantAmmo);
            }
            const actualWep = worn().find(w => w.slot === WEAPON_SLOT)?.id;
            if (actualWep && actualWep !== currentWeapon) {
                if (spiderBudget.consume(1)) void sendDirect({ type: 'setCombatStyle', style: 1, reason: 'SDK' });
                currentWeapon = actualWep;
            }
            const wantArmor = chooseDesiredArmor(r.baseLevel, inv(), worn());
            if (wantArmor && spiderBudget.consume(1)) {
                await equipItemFast(s, wantArmor);
            }

            // 4. Refresh decaying cannon or re-setup if destroyed.
            missingLocStreak = cannonAt(cannon) ? 0 : missingLocStreak + 1;
            if (goneSeen() > gone0 || missingLocStreak >= 3) {
                gone0 = goneSeen();
                missingLocStreak = 0;
                if (ITEM_IDS.cannonParts.some(id => countInv([id]) === 0)) {
                    throw Error('cannon missing and parts not in pack');
                }
                const nextCannon = await ensureCannonSetup(s, spotCentre, stop);
                cannon.x = nextCannon.x; cannon.z = nextCannon.z; cannon.id = nextCannon.id;
                placedAt = s.tick(); lastLoad = s.tick(); loadPending = -1; needFire = false; refills++; targetIdx = undefined;
                await waitTicks(s, 1);
                continue;
            } else if (now - placedAt >= CANNON_REFRESH) {
                if (await pickupCannon(s, cannon)) {
                    const nextCannon = await ensureCannonSetup(s, spotCentre, stop);
                    cannon.x = nextCannon.x; cannon.z = nextCannon.z; cannon.id = nextCannon.id;
                    placedAt = s.tick(); lastLoad = s.tick(); loadPending = -1; needFire = false; refills++; targetIdx = undefined;
                    await waitTicks(s, 1);
                    continue;
                }
            }

            // 5. Cannon load and fire state machine (non-blocking at 24 balls on swing cooldown).
            if (fullSeen() > full0) {
                full0 = fullSeen();
                needFire = true;
            } else if (now - lastBallDrop >= 35 && now - lastFireAttempt >= 15 && countInv([ITEM_IDS.cannonball]) > 0) {
                needFire = true;
            }
            if (loadPending >= 0) {
                if (loadSeen() > loadMark || now - loadPending >= 5) loadPending = -1;
            }
            if (needFire && !locInteractedThisTick && spiderBudget.consume(1)) {
                needFire = false;
                lastFireAttempt = now;
                const loc = cannonAt(cannon) ?? { x: cannon.x, z: cannon.z, id: cannon.id };
                const fireOp = (loc.optionsWithIndex ?? []).find((o: any) => /^fire$/i.test(o.text ?? ''))?.opIndex ?? 1;
                void sendDirect({ type: 'interactLoc', x: loc.x, z: loc.z, locId: loc.id, optionIndex: fireOp, reason: 'SDK' });
                firePending = now;
                locInteractedThisTick = true;
            }
            if (firePending >= 0) {
                if (now - firePending < 2) locInteractedThisTick = true;
                else firePending = -1;
            }

            const dueReload = empty || (
                reloadDue({ now, lastLoad, interval: 24, empty })
                && (spiderSwing.lastSwingTick() < 0 || spiderSwing.cooldownRemaining() >= 1 || now - lastLoad >= 26)
            );
            if (!locInteractedThisTick && loadPending < 0 && dueReload && countInv([ITEM_IDS.cannonball]) > 0 && spiderBudget.consume(1)) {
                if (empty) { needFire = true; empty = false; }
                loadMark = loadSeen();
                if (await reloadOnce()) {
                    loadPending = now;
                    lastLoad = now;
                    reloads++;
                    locInteractedThisTick = true;
                }
            }

            // 6. Special attack (Magic shortbow) and target engagement.
            const p = posOf(s);
            const me = { x: p?.worldX ?? cannon.centre.x, z: p?.worldZ ?? cannon.centre.z };
            const hx = skillInfo(s, 'Hitpoints').experience;
            if (hx > lastHpXp) { lastHpXp = hx; lastGain = now; }

            const reach = weaponReach(worn());
            const npcs: TargetNpc[] = (st()?.nearbyNpcs ?? []) as TargetNpc[];
            const alive = targetIdx !== undefined ? npcs.find(n => n.index === targetIdx && (n.hp ?? 1) > 0 && d8(me, n) <= reach) : undefined;
            const fighting = !!alive && (now - lastGain < 10 || now - lastAttack < 10);

            if (
                fighting
                && now - lastSpec >= 3
                && specialDue({
                    special: variant === 'msb' || variant === 'live' || currentWeapon === ITEM_IDS.msb,
                    weapon: currentWeapon,
                    energy: cvar(300),
                    enabled: cvar(301),
                    fighting,
                })
                && spiderBudget.consume(1)
            ) {
                void s.sdk.sendClickComponent(componentId('combat_bow:specbar'));
                specials++;
                lastSpec = now;
            }

            if (!fighting) {
                if (targetIdx !== undefined && now - lastAttack >= 10) bad.set(targetIdx, now + 20);
                if (!locInteractedThisTick) {
                    if (!isAdjacentToCannon(me, cannon)) {
                        const w = await sessionWalker(s);
                        await walkPath(w, [{ x: stand.x, z: stand.z, tol: 0 }], { maxTicks: 8, stop });
                    }
                    for (const [k, until] of bad) if (now >= until) bad.delete(k);
                    const pick = pickTarget(npcs, {
                        target: new RegExp(spot.target, 'i'),
                        centre: cannon.centre,
                        me,
                        near: 12,
                        reach,
                        skip: idx => (bad.get(idx) ?? 0) > now,
                    });
                    if (pick && now - lastAttack >= 2 && spiderBudget.consume(1)) {
                        const op = pick.optionsWithIndex?.find(o => /attack/i.test(o.text))?.opIndex ?? 2;
                        const atk = await sendDirect({ type: 'interactNpc', npcIndex: pick.index, optionIndex: op, reason: 'SDK' });
                        if (atk.success) { targetIdx = pick.index; lastAttack = now; }
                        else bad.set(pick.index, now + 4);
                    }
                }
            } else if (alive) {
                targetIdx = alive.index;
                await weaveCooldownTick(s as any, {
                    target: liveRef,
                    tracker: spiderSwing,
                    budget: spiderBudget,
                    allowBoostPotions: false,
                    allowBury: true,
                    allowLoot: false,
                    cooldownState: spiderCooldown,
                });
            }

            await waitTicks(s, 1);
        }
    } finally {
        await spiderFlicker.stop().catch(() => undefined);
        spiderSwing.dispose();
        off();
    }

    const combatTicks = s.tick() - combatT0;
    console.log('BAND_TICKS ' + JSON.stringify(bandTicks(bandAt, [1, 20, 40, 50, 70, 85, 95, 99])));
    console.log(`SPIDER_SUMMARY variant=${variant} setupTicks=${cannon.setupTicks} combatTicks=${combatTicks} reloads=${reloads} specials=${specials} refills=${refills} rangePots=${rangePots} restores=${restores} antis=${antis} prayLeft=${st()?.prayers?.prayerPoints ?? 0} ballsLeft=${countInv([ITEM_IDS.cannonball])}`);
    return { setupTicks: cannon.setupTicks, combatTicks, reloads, specials, refills, rangePots, restores, antis, cannon };
}

export interface RangedSpecialistOptions {
    bot: string;
    cap?: number;
    variant?: RangedKitVariant;
    supplier?: string;
    tanks?: readonly string[];
    benchSupplier?: string;
    benchSupplier2?: string;
    spotCentre?: { x: number; z: number; level: number };
}

export function selectRangedPvpUpgradeIds(
    rangedLevel: number,
    inv: readonly InvItem[],
    worn: readonly WornItem[],
): number[] {
    const held = new Set(inv.map(i => i.id));
    const want = rangedLevel >= 50
        ? [ITEM_IDS.msb, ITEM_IDS.runeArrow]
        : rangedLevel >= 40 && held.has(ITEM_IDS.yewShortbow)
          ? [ITEM_IDS.yewShortbow, ITEM_IDS.runeArrow]
          : [837, 881];
    if (rangedLevel >= 40) want.push(ITEM_IDS.robinHood, ITEM_IDS.rangerBoots);
    if (rangedLevel >= 70) want.push(ITEM_IDS.blackChaps, ITEM_IDS.blackVambs);
    else if (rangedLevel >= 40) want.push(1099, 1065);
    const equipped = new Set(worn.map(w => w.id));
    return want.filter(id => held.has(id) && !equipped.has(id));
}

export async function ensureRangedPvpGear(sess: Session): Promise<void> {
    const rStat = skillInfo(sess, 'Ranged');
    const ranged = rStat.baseLevel;
    const inv = sess.sdk.getInventory() as InvItem[];
    const worn = sess.sdk.getEquipment() as WornItem[];
    const potItem = shouldDrinkRanging(rStat.baseLevel, rStat.level, totalDoses(inv, ITEM_IDS.rangingPot))
        ? [...ITEM_IDS.rangingPot].reverse().map(id => inv.find(i => i.id === id)).find((x): x is InvItem => !!x && x.slot !== undefined)
        : undefined;
    // Cap total pre-swing actions at 3 per login tick so USER_EVENT.limit=5 still fits interactPlayer + logoutCom.
    const batch = selectRangedPvpUpgradeIds(ranged, inv, worn).slice(0, potItem ? 2 : 3);
    const acts: Promise<unknown>[] = [];
    if (potItem && potItem.slot !== undefined) {
        const drinkOp = (potItem.optionsWithIndex ?? []).find(o => /drink/i.test(o.text ?? ''))?.opIndex ?? 1;
        acts.push(sess.direct({ type: 'useInventoryItem', slot: potItem.slot, optionIndex: drinkOp, reason: 'SDK' }));
    }
    for (const id of batch) {
        const item = inv.find(i => i.id === id);
        if (!item || item.slot === undefined) continue;
        const op = (item.optionsWithIndex ?? []).find(o => /wield|wear|equip/i.test(o.text ?? ''))?.opIndex ?? 2;
        acts.push(sess.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: op, reason: 'SDK' }));
    }
    if (acts.length > 0) await Promise.all(acts);
}

/** The bow and the arrows of a Ranged level for the duels, best first. A magic shortbow takes the same arrows as a yew one. */
export function duelBowGear(rangedLevel: number): readonly number[] {
    return rangedLevel >= 50 ? [ITEM_IDS.msb, ITEM_IDS.runeArrow] : rangedLevel >= 40 ? [ITEM_IDS.yewShortbow, ITEM_IDS.runeArrow] : [841, 884];
}

/** One dose for each duel: the end of a duel restores the levels. */
export function duelDoseDue(baseLevel: number, level: number): boolean {
    return level - baseLevel <= Math.floor((4 + Math.floor(baseLevel / 10)) / 2);
}

function prepareDuelShot(s: Session, quiet: boolean): boolean {
    if (!quiet) return false;
    const inv = s.sdk.getInventory() as InvItem[];
    const worn = new Set((s.sdk.getEquipment() as WornItem[]).map(w => w.id));
    const stat = skillInfo(s, 'Ranged');
    let sent = false;
    for (const id of duelBowGear(stat.baseLevel)) {
        const item = worn.has(id) ? undefined : inv.find(i => i.id === id);
        if (item?.slot === undefined) continue;
        const op = (item.optionsWithIndex ?? []).find(o => /wield|wear|equip/i.test(o.text ?? ''))?.opIndex ?? 2;
        void s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: op, reason: 'SDK' });
        sent = true;
    }
    const dose = duelDoseDue(stat.baseLevel, stat.level)
        ? [...ITEM_IDS.rangingPot].reverse().map(id => inv.find(i => i.id === id)).find((x): x is InvItem => x?.slot !== undefined)
        : undefined;
    if (dose) {
        const op = (dose.optionsWithIndex ?? []).find(o => /drink/i.test(o.text ?? ''))?.opIndex ?? 1;
        void s.direct({ type: 'useInventoryItem', slot: dose.slot!, optionIndex: op, reason: 'SDK' });
        sent = true;
    }
    return sent;
}

/** Ranged from level 1 to 99 in duels with normal shots. A session that comes back after a lost connection still has its bow. */
const playRangedDuels: DuelPlay = async (s, o) => {
    const elapsed = () => s.tick() - o.t0;
    const milestone = (step: string, extra = '') => console.log(`MILESTONE ${step} tick=${elapsed()}${extra ? ' ' + extra : ''}`);
    const bows: readonly number[] = [ITEM_IDS.msb, ITEM_IDS.yewShortbow, 841];
    if ([...s.sdk.getInventory(), ...s.sdk.getEquipment()].some(i => bows.includes(i.id))) {
        milestone('return', `at=${posOf(s)?.worldX},${posOf(s)?.worldZ} pit=${inDuelPit(posOf(s))}`);
    } else {
        milestone('start', 'variant=duel');
        await leaveRuneStarter(s, o.stop);
        if (onStarterIsland(posOf(s)) || posOf(s)?.level !== 0) throw Error('still on Tutorial Island after leaveRuneStarter');
        const keep = new Set<number>(RANGED_DUEL_KIT.map(k => k.id));
        await dropItemsMatching(s, i => !keep.has(i.id), o.stop, 'tutorial junk', 28 - kitSlotTotal(RANGED_DUEL_KIT));
        milestone('tutorial');
        await receiveSupplyKit(s, o.supplierName, RANGED_DUEL_KIT, o.stop, LUMBRIDGE_HANDOFF);
        milestone('kit', `slots=${s.sdk.getInventory().length}`);
    }
    if (!inDuelPit(posOf(s))) {
        prepareDuelShot(s, true);
        const amulet = (s.sdk.getInventory() as InvItem[]).find(i => i.id === 1731);
        if (amulet?.slot !== undefined) void s.direct({ type: 'useInventoryItem', slot: amulet.slot, optionIndex: 2, reason: 'SDK' });
        await waitTicks(s, 1);
        await goToDuelLobby(s, o.stop);
    }
    const setup = elapsed();
    milestone('duel_arena', `at=${posOf(s)?.worldX},${posOf(s)?.worldZ}`);
    const stage = {
        board: 'ranged', attackRate: 3, styleIndex: 1, prepare: prepareDuelShot, tankNames: o.tankNames, supplierName: o.supplierName,
        place: 'duel', shouldStop: duelStage(s, o.stop),
    } as const;
    const r = await runWildyPvpSwings(s, { ...stage, targetLevel: 99 });
    const done = elapsed(), stat = skillInfo(s, 'Ranged');
    const arrows = countWhere([...s.sdk.getInventory(), ...s.sdk.getEquipment()], i => i.id === ITEM_IDS.runeArrow);
    const detail = `ranged=${stat.baseLevel}@${done} rangedXp=${stat.experience} variant=duel ticks=${done} setup=${setup} dosesLeft=${totalDoses(s.sdk.getInventory() as InvItem[], ITEM_IDS.rangingPot)} runeArrowsLeft=${arrows} ${formatSwingReport(r)}`;
    milestone('board_ranged', detail);
    if (stat.baseLevel < 99) throw Error(`Ranged stopped at ${detail}`);
    await runWildyPvpSwings(s, { ...stage, targetLevel: 100, until: () => !inDuelPit(posOf(s)) });
    return { session: s, message: detail };
};

async function runRangedPvpSpecialist(opts: RangedSpecialistOptions, root: string, CAP: number): Promise<void> {
    const serverHost = readServerHost(root, opts.bot);
    const retired = new WeakSet<Session>();
    let ended = false;
    let stopRequested = false;
    const s = await openBot(opts.bot, {
        onStop: async (sess, detail) => {
            if (retired.has(sess)) return;
            stopRequested = true;
            await finish([sess], false, detail);
        },
        onSessionEnd: async (sess, detail) => {
            if (retired.has(sess)) return;
            ended = true;
            await finish([sess], false, detail);
        },
    });
    if (!serverHost) {
        await finish([s], false, `missing SERVER in bot.env for ${opts.bot}`);
        return;
    }

    const t0 = s.tick();
    const elapsed = () => s.tick() - t0;
    const stop: StopFn = () =>
        stopRequested
        || ended
        || (!retired.has(s) && elapsed() >= CAP)
        || existsSync(join(root, '.practice', `stop-${opts.bot}`))
        || (!isLocalServer(serverHost) && existsSync(join(root, '.practice', 'stop-swarm')));
    const milestone = (step: string, extra = '') => {
        console.log(`MILESTONE ${step} tick=${elapsed()}${extra ? ' ' + extra : ''}`);
    };

    try {
        const rawSuppliers = (opts.supplier || process.env.PRACTICE_SUPPLIER || process.env.SUPPLIER || '').trim();
        const suppliers = rawSuppliers.split(',').map(x => x.trim()).filter(Boolean);
        const supplierName = suppliers[0] ?? '';
        if (!supplierName) throw Error('missing SUPPLIER / PRACTICE_SUPPLIER for Ranged PvP mode');
        const tankNames = opts.tanks && opts.tanks.length > 0
            ? [...opts.tanks]
            : [...new Set((process.env.PRACTICE_TANKS ?? process.env.TANKS ?? rawSuppliers).split(',').map(x => x.trim()).filter(Boolean))];
        if (tankNames.length === 0) throw Error('missing TANKS / PRACTICE_TANKS for Ranged PvP mode');

        const useGlory = opts.variant === 'pvp-glory' || process.env.RANGED_GLORY === '1';
        const kit = useGlory ? RANGED_PVP_GLORY_KIT : RANGED_PVP_SPECIALIST_KIT;
        const neckId = useGlory ? 1712 : 1478;

        milestone('start', `variant=pvp${useGlory ? ' glory=1' : ''}`);
        await leaveRuneStarter(s, stop);
        if (onStarterIsland(posOf(s)) || posOf(s)?.level !== 0) {
            throw Error('still on Tutorial Island after leaveRuneStarter');
        }
        const allowed = new Set<number>([...kit.map(k => k.id), ...ITEM_IDS.duelRings, ...ITEM_IDS.gloriesAll, ...ITEM_IDS.rangingPot]);
        await dropItemsMatching(s, i => !allowed.has(i.id), stop, 'tutorial junk', 28 - kitSlotTotal(kit));
        milestone('tutorial');

        await receiveSupplyKit(s, supplierName, kit, stop, LUMBRIDGE_HANDOFF);
        milestone('kit', `slots=${s.sdk.getInventory().length}`);

        const startGearIds = [837, 881, neckId, ITEM_IDS.leatherBody] as const;
        const startGearItems = startGearIds
            .map(id => (s.sdk.getInventory() as InvItem[]).find(i => i.id === id))
            .filter((x): x is InvItem => !!x && x.slot !== undefined);
        const hasBones = countById(s.sdk.getInventory(), ITEM_IDS.bones) > 0;
        if (startGearItems.length > 0) {
            await Promise.all(
                startGearItems.map(item => {
                    const op = (item.optionsWithIndex ?? []).find(o => /wield|wear|equip/i.test(o.text ?? ''))?.opIndex ?? 2;
                    return s.direct({ type: 'useInventoryItem', slot: item.slot!, optionIndex: op, reason: 'SDK' });
                }),
            );
            if (hasBones) {
                await waitUntil(
                    s,
                    () => startGearIds.every(id => (s.sdk.getEquipment() as WornItem[]).some(e => e.id === id)) || stop(),
                    { timeoutTicks: 5 },
                );
            }
        }
        if (hasBones) {
            const boneDeadline = s.tick() + 60;
            while (!stop() && (s.sdk.getInventory() as InvItem[]).some(i => i.id === ITEM_IDS.bones)) {
                if (s.tick() >= boneDeadline) throw Error('stalled burying Dragon bones');
                const before = countById(s.sdk.getInventory(), ITEM_IDS.bones);
                const bone = (s.sdk.getInventory() as InvItem[]).find(i => i.id === ITEM_IDS.bones);
                if (!bone || bone.slot === undefined) break;
                await s.direct({ type: 'useInventoryItem', slot: bone.slot, optionIndex: 1, reason: 'SDK' });
                await waitUntil(s, () => countById(s.sdk.getInventory(), ITEM_IDS.bones) < before || stop(), { timeoutTicks: 5 });
            }
            milestone('prayer43', `prayer=${skillInfo(s, 'Prayer').baseLevel}`);
        }

        await rubJewellery(s, ITEM_IDS.duelRings, /castle wars/i, CASTLE_WARS, 10, stop, 'castle wars pvp');
        const useProtect = skillInfo(s, 'Prayer').baseLevel >= 37;
        if (useProtect) await setProtectMelee(s, true, stop);
        let lastWalkEat = -10;
        await walkKeepWaypoints(s, [{ x: 2561, z: 3311, tol: 1 }], 220, stop, 'cw to ardougne lever', {
            ignoreMeleeHunters: true,
            ignoreLiveHunters: true,
            skipGuardWalk: true,
            onTickExtra: () => {
                if (!useProtect) {
                    const hp = skillInfo(s, 'Hitpoints').level;
                    if (hp > 0 && hp <= 7 && s.tick() - lastWalkEat >= 3) {
                        const shark = (s.sdk.getInventory() as InvItem[]).find(i => i.id === 385);
                        if (shark?.slot !== undefined) {
                            lastWalkEat = s.tick();
                            void s.direct({ type: 'useInventoryItem', slot: shark.slot, optionIndex: 1, reason: 'SDK' });
                            return;
                        }
                    }
                }
                const junk = (s.sdk.getInventory() as InvItem[]).filter(i => !allowed.has(i.id)).slice(0, 4);
                for (const item of junk) {
                    if (item.slot !== undefined) void s.direct({ type: 'dropItem', slot: item.slot, reason: 'SDK' });
                }
            },
        });
        if (useProtect) await setProtectMelee(s, false, stop);
        await pullArdougneLeverToWildy(s, stop);
        await walkWaypoints(s, [{ ...KEEP_SPECIALIST_POST, tol: 0 }], 30, stop, 'step to keep post');
        await setAutoRetaliate(s, false);
        milestone('wildy_keep', `at=${posOf(s)?.worldX},${posOf(s)?.worldZ}`);

        const setupTicks = elapsed();
        const {
            session: finalSess,
            totalTicks,
            swings,
            nonZeroDtSwings,
            timeoutSwings,
            recenterSwings,
        } = await runWildyPvpRelogLoop(s, {
            botName: opts.bot,
            board: 'ranged',
            skill: 'Ranged',
            targetLevel: 99,
            tankNames,
            setupTicks,
            cap: CAP,
            shouldStop: stop,
            onRetireSession: sess => retired.add(sess),
            useMeleePrayers: false,
            styleForState: () => null,
            onPrepareSwing: sess => ensureRangedPvpGear(sess),
        });

        await finalSess.bot.dismissBlockingUI();
        const rStat = skillInfo(finalSess, 'Ranged');
        const detail = `ranged=${rStat.baseLevel} rangedXp=${rStat.experience} variant=pvp ticks=${totalTicks} setup=${setupTicks} pvp=${totalTicks - setupTicks} swings=${swings} nzDt=${nonZeroDtSwings} to=${timeoutSwings} rec=${recenterSwings}`;
        milestone('complete', detail);
        await finish([finalSess], rStat.baseLevel >= 99, detail);
    } catch (e) {
        console.log(`RANGED_PVP_ERROR ${String(e instanceof Error ? e.stack ?? e.message : e)}`);
        if (!retired.has(s)) {
            await finish([s], false, String(e));
        } else {
            const errSess = await openBot(opts.bot).catch(() => null);
            await finish(errSess ? [errSess] : [], false, String(e));
        }
    }
}

export async function runRangedSpecialist(opts: RangedSpecialistOptions): Promise<void> {
    process.env.LOOT_WATCH ??= '0';
    process.env.PRAYER_GUARD ??= '0';
    process.env.EAT_GUARD ??= '0';
    process.env.FLEE_GUARD ??= '0';

    const CAP = opts.cap ?? Number(process.env.CAP ?? 4800);
    const variantRaw = opts.variant ?? process.env.VARIANT;
    const variant: RangedKitVariant = variantRaw === 'duel' ? 'duel' : variantRaw === 'pvp-glory' || (variantRaw === 'pvp' && process.env.RANGED_GLORY === '1')
        ? 'pvp-glory'
        : variantRaw === 'pvp'
          ? 'pvp'
          : variantRaw === 'msb'
            ? 'msb'
            : variantRaw === 'live'
              ? 'live'
              : 'knives';
    const root = resolve(import.meta.dir, '..');
    if (variant === 'duel') {
        await runMeleeSpecialistMain({ board: 'ranged', defaultCap: CAP, play: playRangedDuels });
        return;
    }
    if (variant === 'pvp' || variant === 'pvp-glory') {
        await runRangedPvpSpecialist(opts, root, CAP);
        return;
    }
    const kit = variantKit(variant);
    const { trade1, trade2 } = variantTrades(variant);
    const spotCentre = opts.spotCentre ?? SPIDERS_CENTRE;
    const serverHost = readServerHost(root, opts.bot);
    const benchSupName = (opts.benchSupplier || process.env.BENCH_SUPPLIER || '').trim();
    const benchSup2Name = (opts.benchSupplier2 || process.env.BENCH_SUPPLIER2 || '').trim();
    const [s, benchSup, benchSup2] = await Promise.all([
        openBot(opts.bot),
        benchSupName ? openBot(benchSupName, { onSessionEnd: async () => {}, onStop: async () => {} }) : Promise.resolve(undefined),
        benchSup2Name ? openBot(benchSup2Name, { onSessionEnd: async () => {}, onStop: async () => {} }) : Promise.resolve(undefined),
    ]);
    if (!serverHost) {
        if (benchSup) { await logoutSession(benchSup).catch(() => {}); await closeWithin([benchSup], 3000).catch(() => {}); }
        if (benchSup2) { await logoutSession(benchSup2).catch(() => {}); await closeWithin([benchSup2], 3000).catch(() => {}); }
        await finish([s], false, `missing SERVER in bot.env for ${opts.bot}`);
        return;
    }

    let ended = false;
    let finished = false;
    void s.ended?.then(() => { ended = true; });
    const t0 = s.tick();
    const elapsed = () => s.tick() - t0;
    const stop: StopFn = () =>
        ended
        || finished
        || elapsed() >= CAP
        || existsSync(join(root, '.practice', `stop-${opts.bot}`))
        || (!isLocalServer(serverHost) && existsSync(join(root, '.practice', 'stop-swarm')));
    const milestone = (step: string, extra = '') => {
        console.log(`MILESTONE ${step} tick=${elapsed()}${extra ? ' ' + extra : ''}`);
    };

    const companionTask1 = benchSup ? serveBenchCompanion(benchSup, opts.bot, trade1, stop, 300) : undefined;
    const companionTask2 = benchSup2 ? serveBenchCompanion(benchSup2, opts.bot, trade2, stop, Math.max(2500, CAP)) : undefined;
    try {
        const supplierName = (benchSupName || opts.supplier || process.env.PRACTICE_SUPPLIER || process.env.SUPPLIER || '').trim();
        const supplierName2 = (benchSup2Name || supplierName).trim();
        if (!supplierName) throw Error('missing SUPPLIER / PRACTICE_SUPPLIER / BENCH_SUPPLIER');

        milestone('start', `variant=${variant}`);
        await leaveRuneStarter(s, stop);
        if (onStarterIsland(posOf(s)) || posOf(s)?.level !== 0) {
            throw Error('still on Tutorial Island after leaveRuneStarter');
        }
        const allowed = new Set(kit.map(k => k.id));
        await dropItemsMatching(s, i => !allowed.has(i.id), stop, 'tutorial junk');
        milestone('tutorial');

        await receiveSupplyKit(s, supplierName, trade1, stop, LUMBRIDGE_HANDOFF);
        if (companionTask1) await companionTask1;
        milestone('kit', `slots=${s.sdk.getInventory().length}`);

        await equipEarlyGearAndBuryBones(s, variant, stop);
        milestone('prayer43', `prayer=${skillInfo(s, 'Prayer').baseLevel}`);

        await rubJewellery(s, ITEM_IDS.duelRings, /castle wars/i, CASTLE_WARS, 10, stop, 'castle wars 1');
        milestone('cwars1');
        await walkCwarsToLawgof(s, stop, 'cwars1');
        milestone('lawgof_arrive');

        await topUpEnergy(s, 95, stop);
        const dc = await runDwarfCannon({
            session: s,
            cap: Math.max(300, CAP - elapsed()),
            eatAt: 5,
            protectCaveMelee: true,
            stop,
            travelToNulodion: async ({ s: qs }) => {
                await topUpEnergy(qs, 85, stop);
                if (variant === 'live') {
                    await rubJewellery(qs, ITEM_IDS.duelRings, /al kharid/i, AL_KHARID, 20, stop, 'al kharid nulodion');
                    await walkWaypoints(qs, AL_KHARID_TO_NULODION_PATH, 360, stop, 'ak to nulodion');
                } else {
                    await rubJewellery(qs, ITEM_IDS.glories, /edgeville/i, EDGEVILLE, 10, stop, 'edgeville nulodion');
                }
            },
            travelBackFromNulodion: async ({ s: qs }) => {
                await rubJewellery(qs, ITEM_IDS.duelRings, /castle wars/i, CASTLE_WARS, 10, stop, 'castle wars 2');
                await walkCwarsToLawgof(qs, stop, 'cwars2');
            },
        });
        if (!dc.ok) throw Error(`Dwarf Cannon incomplete: ${dc.detail}`);
        milestone('dwarfcannon', `crafting=${dc.craftingXp}`);

        if (variant === 'live') {
            await rubJewellery(s, ITEM_IDS.duelRings, /al kharid/i, AL_KHARID, 20, stop, 'al kharid edgeville');
            await walkWaypoints(s, AL_KHARID_TO_EDGEVILLE_PATH, 320, stop, 'ak to edgeville');
        } else {
            await rubJewellery(s, ITEM_IDS.glories, /edgeville/i, EDGEVILLE, 10, stop, 'edgeville spiders');
            const gloryEarly = (s.sdk.getInventory() as InvItem[]).find(i => ITEM_IDS.gloriesAll.includes(i.id));
            if (gloryEarly) await equipItemFast(s, gloryEarly);
        }

        await topUpEnergy(s, 95, stop);

        // Consume spare quest food to top up HP before dropping remaining Edgeville leftovers.
        while (!stop()) {
            const hpNow = skillInfo(s, 'Hitpoints');
            if (hpNow.level >= hpNow.baseLevel - 8) break;
            const food = (s.sdk.getInventory() as InvItem[]).find(i => ITEM_IDS.cake.includes(i.id));
            if (!food || food.slot === undefined) break;
            const res = (await s.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: 1, reason: 'SDK' })) as { success?: boolean } | undefined;
            if (!res?.success) break;
            await waitTicks(s, 2);
        }

        // Drop toolkit, duel ring, empty vials, Super energy leftovers, and partial cakes before Edgeville Trade 2.
        await dropItemsMatching(
            s,
            i => i.id === ITEM_IDS.toolkit
                || i.id === ITEM_IDS.vial
                || ITEM_IDS.duelRings.includes(i.id)
                || ITEM_IDS.superEnergy.includes(i.id)
                || ITEM_IDS.cake.includes(i.id),
            stop,
            'quest leftovers',
        );

        await receiveSupplyKit(s, supplierName2, trade2, stop, EDGEVILLE_HANDOFF);
        if (companionTask2) await companionTask2;
        if (variant === 'msb') {
            const arrows = (s.sdk.getInventory() as InvItem[]).find(i => i.id === ITEM_IDS.runeArrow);
            if (arrows) await equipItemFast(s, arrows);
        }
        milestone('edgeville', `slots=${s.sdk.getInventory().length}`);

        await walkEdgevilleToSpiders(s, spotCentre, stop);
        milestone('spiders_arrive', `at=${posOf(s)?.worldX},${posOf(s)?.worldZ}`);

        const grind = await runSpiderGrind(s, variant, spotCentre, stop);
        milestone('ranged99', `ranged=${skillInfo(s, 'Ranged').baseLevel} xp=${skillInfo(s, 'Ranged').experience} combatTicks=${grind.combatTicks}`);

        const picked = await pickupCannon(s, grind.cannon);
        await walkWaypoints(s, [{ x: SPIDERS_CLEAR.x, z: SPIDERS_CLEAR.z, tol: 3 }], 120, stop, 'clear spiders');
        await setProtectMelee(s, false, stop);
        await dismissContinueDialogs(s, stop, 4);
        await s.bot.dismissBlockingUI();

        const rStat = skillInfo(s, 'Ranged');
        const hpStat = skillInfo(s, 'Hitpoints');
        const prayStat = skillInfo(s, 'Prayer');
        const ok = rStat.baseLevel >= 99 && !stop();
        const detail = `ranged=${rStat.baseLevel} rangedXp=${rStat.experience} hp=${hpStat.baseLevel} prayer=${prayStat.baseLevel} picked=${picked} reloads=${grind.reloads} rangePots=${grind.rangePots} restores=${grind.restores} antis=${grind.antis} ticks=${elapsed()}`;
        milestone('complete', detail);
        await finish([s], ok, detail);
    } catch (e) {
        await finish([s], false, String(e));
    } finally {
        finished = true;
        await Promise.allSettled([companionTask1, companionTask2].filter(Boolean));
    }
}

export function parseSpecialistArgs(argv: readonly string[]): RangedSpecialistOptions {
    const bot = argv[0] ?? '';
    if (!bot) throw Error('usage: ranged-specialist.ts <bot> [cap] [VARIANT=knives|msb|live] [BENCH_SUPPLIER=name] [SPOT_X=3287] [SPOT_Z=3810]');
    const kv = new Map<string, string>();
    let cap: number | undefined;
    for (const a of argv.slice(1)) {
        if (/^\d+$/.test(a)) cap = Number(a);
        else {
            const m = a.match(/^([A-Z0-9_]+)=(.*)$/);
            if (m) kv.set(m[1]!, m[2]!);
        }
    }
    const variantRaw = kv.get('VARIANT') ?? process.env.VARIANT;
    const variant: RangedKitVariant = variantRaw === 'duel' ? 'duel' : variantRaw === 'pvp-glory' ? 'pvp-glory' : variantRaw === 'pvp' ? 'pvp' : variantRaw === 'msb' ? 'msb' : variantRaw === 'live' ? 'live' : 'knives';
    const tanksRaw = (kv.get('TANKS') ?? process.env.PRACTICE_TANKS ?? process.env.TANKS ?? '').trim();
    const tanks = tanksRaw ? tanksRaw.split(',').map(x => x.trim()).filter(Boolean) : undefined;
    const sx = Number(kv.get('SPOT_X') ?? process.env.SPOT_X ?? SPIDERS_CENTRE.x);
    const sz = Number(kv.get('SPOT_Z') ?? process.env.SPOT_Z ?? SPIDERS_CENTRE.z);
    return {
        bot,
        cap: cap ?? (kv.has('CAP') ? Number(kv.get('CAP')) : undefined),
        variant,
        supplier: kv.get('SUPPLIER'),
        ...(tanks ? { tanks } : {}),
        benchSupplier: kv.get('BENCH_SUPPLIER'),
        benchSupplier2: kv.get('BENCH_SUPPLIER2'),
        spotCentre: { x: sx, z: sz, level: 0 },
    };
}

if (import.meta.main) {
    const opts = parseSpecialistArgs(process.argv.slice(2));
    await runRangedSpecialist(opts);
}
