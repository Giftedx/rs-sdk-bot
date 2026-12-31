// Shared specialist combat-quest kits, navigation, supplier/tank companion helpers, and PvP training loops.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { accountOf, awaitBotReady, botWork, closeWithin, finish, gameHostAnswers, getWorld, logoutSession, openBot, relogSession, serverFromEnv } from '../packages/core/src/bot';
import { openBankOrChest } from '../packages/core/src/bank-trip';
import { protectedFromMelee } from '../packages/core/src/danger';
import { withDoorPolicy } from '../packages/core/src/door-policy';
import { gameTextWatch } from '../packages/core/src/game-messages';
import { hpFloorOf } from '../packages/core/src/hp-floor';
import { connectInProcess, type Session } from '../packages/core/src/inprocess';
import { formatLedger, ledgerScriptId, startLedger } from '../packages/core/src/ledger';
import { isProtectedIronmanName } from '../packages/core/src/ironman-accounts';
import { isLocalServer } from '../packages/core/src/localserver';
import { componentId } from '../packages/core/src/logout';
import { simBotsDir, statusDirForServer } from '../packages/core/src/practice-paths';
import { hasSessionPrayerGuard } from '../packages/core/src/prayer-guard';
import { RESERVED_ACCOUNTS } from '../packages/core/src/specialist-boards';
import { startStatus } from '../packages/core/src/status';
import { holdSessionStop, stopAsked, STOP_HOLD_TICKS } from '../packages/core/src/stop-hold';
import { createTickRecorder } from '../packages/core/src/tick-record';
import { waitTicks, waitUntil } from '../packages/core/src/ticks';
import { tradePartners } from '../packages/core/src/tradeguard';
import { WATERFALL_ISLAND_TRAVEL } from '../packages/core/src/travel';
import { applyKnownDoorBlocks, goTo, sessionWalker, walkPath } from '../packages/core/src/walk';
import { escortGate } from '../packages/workers/src/pvp/escort';
import { weaveCooldownTick } from '../packages/workers/src/combat';
import { SLAYER_MELEE_KIT } from '../packages/workers/src/logistics/specialist-supply';
import { leaveRuneStarter, onStarterIsland } from './rune-starter';

export interface SpecialistBoardTarget {
    readonly board: 'attack' | 'hitpoints' | 'strength' | 'defence';
    readonly liveChampion: string;
    readonly liveTicks: number;
    readonly targetTicks: number;
}

// Live #1 records from research/hiscores-live.json; targetTicks = floor(liveTicks * 0.98) for the 2% launch margin.
export const SPECIALIST_TARGETS: Readonly<Record<'attack' | 'hitpoints' | 'strength' | 'defence', SpecialistBoardTarget>> = {
    attack: { board: 'attack', liveChampion: 'nickhaymaker', liveTicks: 2056, targetTicks: 2014 },
    hitpoints: { board: 'hitpoints', liveChampion: 'nicktough', liveTicks: 4205, targetTicks: 4120 },
    strength: { board: 'strength', liveChampion: 'nicktough', liveTicks: 1928, targetTicks: 1889 },
    defence: { board: 'defence', liveChampion: 'nickbastion', liveTicks: 2179, targetTicks: 2135 },
};

export interface KitSpecItem {
    readonly id: number;
    readonly name: string;
    readonly count: number;
    readonly stackable: boolean;
}

export const DUELING_RING_IDS = [2552, 2554, 2556, 2558, 2560, 2562, 2564, 2566] as const;

/** Prefer lowest remaining charges first so partially-used dueling rings are consumed before fresh ones. */
export function pickBankDuelingRingId(bankItems: readonly { id: number; count: number }[]): number | null {
    for (let i = DUELING_RING_IDS.length - 1; i >= 0; i--) {
        const ringId = DUELING_RING_IDS[i]!;
        if (bankItems.some(item => item.id === ringId && item.count > 0)) return ringId;
    }
    return null;
}
export const PRAYER_POT_IDS = [2434, 139, 141, 143] as const;
export const SUPER_ENERGY_IDS = [3016, 3018, 3020, 3022] as const;

export const LUMBRIDGE_HANDOFF = { x: 3222, z: 3222, level: 0 } as const;
export const LUMBRIDGE_STAIRS = { x: 3205, z: 3209, level: 0 } as const;
export const LUMBRIDGE_BANK = { x: 3208, z: 3220, level: 2 } as const;
export const CASTLE_WARS_LAND = { x: 2440, z: 3090, level: 0 } as const;
export const CASTLE_WARS_BANK = { x: 2444, z: 3083, level: 0 } as const;
export const GRAND_TREE_BANK = { x: 2449, z: 3482, level: 1 } as const;
export const ARDY_NORTH_BANK = { x: 2619, z: 3332, level: 0 } as const;
export const ARDY_LEVER = { x: 2561, z: 3311, level: 0 } as const;
export const DESERTED_KEEP = { x: 3154, z: 3924, level: 0 } as const;
export const KEEP_SPECIALIST_POST = { x: 3155, z: 3924, level: 0 } as const;
export const KEEP_LEVER_TILE = { x: 3153, z: 3923, level: 0 } as const;

/**
 * Default guard overrides for timed PvP/Waterfall specialist loops when not explicitly overridden:
 * - FLEE_GUARD: specialists fight tanks/relog at low HP with minimal food instead of fleeing.
 * - EAT_GUARD / PRAYER_GUARD: specialists manage exact prayer flicks/toggles and low-HP food slots themselves.
 * - VALUE_GUARD / LOOT_WATCH / RANDOM_EVENTS: avoid off-route pickups/events during timed runs.
 * DEATH_RECOVERY is left enabled by default (`openBot` already disables it for `recordRun` and bench harnesses set it).
 */
export function configureSpecialistGuardEnv(): void {
    process.env.FLEE_GUARD ??= '0';
    process.env.EAT_GUARD ??= '0';
    process.env.PRAYER_GUARD ??= '0';
    process.env.VALUE_GUARD ??= '0';
    process.env.LOOT_WATCH ??= '0';
    process.env.RANDOM_EVENTS ??= '0';
}

export const PROTECT_MELEE_INDEX = 14;
export const INCREDIBLE_REFLEXES_INDEX = 11;
export const ULTIMATE_STRENGTH_INDEX = 10;
export const AUTO_RETALIATE_COMPONENT = 151;

export const BURY_KEEP_IDS_HP = new Set([556, 558]);
export const BURY_KEEP_IDS_MELEE = new Set([556, 557, 555]);

// 28 slots exact: 7 stackables + 4 unnoted immediate quest items + 11 Dragon bones + 6 noted bank supplies.
export const HP_SPECIALIST_KIT: readonly KitSpecItem[] = [
    { id: 556, name: 'Air rune', count: 2500, stackable: true },
    { id: 558, name: 'Mind rune', count: 140, stackable: true },
    { id: 562, name: 'Chaos rune', count: 220, stackable: true },
    { id: 560, name: 'Death rune', count: 220, stackable: true },
    { id: 563, name: 'Law rune', count: 60, stackable: true },
    { id: 555, name: 'Water rune', count: 35, stackable: true },
    { id: 995, name: 'Coins', count: 5000, stackable: true },
    { id: 1387, name: 'Staff of fire', count: 1, stackable: false },
    { id: 1059, name: 'Leather gloves', count: 1, stackable: false },
    { id: 1985, name: 'Cheese', count: 1, stackable: false },
    { id: 2552, name: 'Ring of dueling(8)', count: 1, stackable: false },
    { id: 536, name: 'Dragon bones', count: 11, stackable: false },
    { id: 1512, name: 'Logs', count: 6, stackable: true },
    { id: 2435, name: 'Prayer potion(4)', count: 18, stackable: true },
    { id: 386, name: 'Shark', count: 20, stackable: true },
    { id: 2358, name: 'Gold bar', count: 1, stackable: true },
    { id: 1760, name: 'Ball of wool', count: 1, stackable: true },
    { id: 2449, name: 'Superantipoison(4)', count: 2, stackable: true },
] as const;

export const HP_ANTIPOISON_ACCEPT_IDS = [176, 175, 2447, 2446, 2449, 2448] as const;

export function countAntipoisonDoses(items: readonly { id: number; baseId?: number; count?: number }[]): number {
    const doseByBase: Readonly<Record<number, number>> = { 2448: 4, 2446: 4, 175: 3, 181: 3, 177: 2, 183: 2, 179: 1, 185: 1 };
    let doses = 0;
    for (const item of items) {
        const base = item.baseId ?? (item.id === 176 ? 175 : item.id === 2447 ? 2446 : item.id === 2449 ? 2448 : item.id);
        doses += (doseByBase[base] ?? 0) * (item.count ?? 0);
    }
    return doses;
}

export const DEFAULT_MELEE_WEAPON_ID = 1319;
export const SCIMITAR_MELEE_WEAPON_ID = 1333;
/** Attack 70, no quest. It has an Attack and a Defence style, and no Strength style (weapon_whip_table). */
export const WHIP_MELEE_WEAPON_ID = 4151;
export type MeleeWeaponId = typeof DEFAULT_MELEE_WEAPON_ID | typeof SCIMITAR_MELEE_WEAPON_ID | typeof WHIP_MELEE_WEAPON_ID;

export function resolveMeleeWeaponId(raw = process.env.WEAPON_ID): MeleeWeaponId {
    const trimmed = raw?.trim();
    if (!trimmed) return DEFAULT_MELEE_WEAPON_ID;
    const n = Number(trimmed);
    if (n === DEFAULT_MELEE_WEAPON_ID || n === SCIMITAR_MELEE_WEAPON_ID || n === WHIP_MELEE_WEAPON_ID) return n;
    throw Error(`invalid WEAPON_ID=${raw} (expected 1319|1333|4151)`);
}

/** The weapon of the boards after Strength, from NEXT_WEAPON_ID. The whip has no Strength style, and it hits harder than the scimitar. */
/** The level at which the swings of a board end (SWING_TARGET). A run for a hiscore board leaves it at 99. */
export function resolveSwingTarget(raw = process.env.SWING_TARGET): number {
    if (raw === undefined || raw === '') return 99;
    const level = Number(raw);
    if (!Number.isInteger(level) || level < 2 || level > 99) throw Error(`SWING_TARGET must be a level from 2 to 99, got ${raw}`);
    return level;
}

export function resolveNextWeaponId(raw = process.env.NEXT_WEAPON_ID): MeleeWeaponId | null {
    return raw?.trim() ? resolveMeleeWeaponId(raw) : null;
}

/** The weapon that trains a board: Strength keeps the first one. */
export const boardWeapon = (board: MeleeBoard, first: MeleeWeaponId, next: MeleeWeaponId | null): MeleeWeaponId =>
    next === null || board === 'strength' ? first : next;

export function meleeWeaponName(weaponId: MeleeWeaponId): string {
    return weaponId === WHIP_MELEE_WEAPON_ID ? 'Abyssal whip' : weaponId === SCIMITAR_MELEE_WEAPON_ID ? 'Rune scimitar' : 'Rune 2h sword';
}

export function meleePvpCoreKit(weaponId: MeleeWeaponId = DEFAULT_MELEE_WEAPON_ID): readonly KitSpecItem[] {
    return [
        { id: 556, name: 'Air rune', count: 6, stackable: true },
        { id: 557, name: 'Earth rune', count: 6, stackable: true },
        { id: 555, name: 'Water rune', count: 6, stackable: true },
        { id: weaponId, name: meleeWeaponName(weaponId), count: 1, stackable: false },
        { id: 1725, name: 'Amulet of strength', count: 1, stackable: false },
        { id: 2552, name: 'Ring of dueling(8)', count: 1, stackable: false },
        { id: 954, name: 'Rope', count: 1, stackable: false },
        { id: 2434, name: 'Prayer potion(4)', count: 2, stackable: false },
        { id: 385, name: 'Shark', count: weaponId === DEFAULT_MELEE_WEAPON_ID ? 1 : 3, stackable: false },
        { id: 536, name: 'Dragon bones', count: 11, stackable: false },
        // One dose for each duel. Strength stays at 83 in a run with the whip, so the dose raises the highest hit from 25 to 30.
        ...(weaponId === WHIP_MELEE_WEAPON_ID ? [{ id: 2440, name: 'Super strength(4)', count: 4, stackable: false }] : []),
    ] as const;
}

// 21 slots: Waterfall (83 Atk/Str) + 1-tick melee relog Keep PvP (infinite run enabled -> no Super energy(4)).
export const MELEE_PVP_CORE_KIT: readonly KitSpecItem[] = meleePvpCoreKit(DEFAULT_MELEE_WEAPON_ID);
export const MELEE_PVP_SCIM_KIT: readonly KitSpecItem[] = meleePvpCoreKit(SCIMITAR_MELEE_WEAPON_ID);
export const MELEE_PVP_WHIP_KIT: readonly KitSpecItem[] = meleePvpCoreKit(WHIP_MELEE_WEAPON_ID);
/** Strength with the scimitar, then the other boards with the whip. 28 slots, so a shark gives its slot to a potion:
 *  two live duel runs ended with all three sharks. */
export const MELEE_PVP_SCIM_WHIP_KIT: readonly KitSpecItem[] = [
    ...MELEE_PVP_SCIM_KIT.map(k => (k.id === 385 ? { ...k, count: 2 } : k)),
    { id: WHIP_MELEE_WEAPON_ID, name: meleeWeaponName(WHIP_MELEE_WEAPON_ID), count: 1, stackable: false },
    { id: 2440, name: 'Super strength(4)', count: 5, stackable: false },
];
/** The kit of a melee run: the two-weapon kit when NEXT_WEAPON_ID names the whip. */
export function meleeRunKit(first: MeleeWeaponId, next: MeleeWeaponId | null): readonly KitSpecItem[] {
    if (next === null || next === first) return meleePvpCoreKit(first);
    if (first === SCIMITAR_MELEE_WEAPON_ID && next === WHIP_MELEE_WEAPON_ID) return MELEE_PVP_SCIM_WHIP_KIT;
    throw Error(`no kit holds the weapons ${first} and ${next}`);
}

export const MELEE_PVP_SPECIALIST_KIT: readonly KitSpecItem[] = MELEE_PVP_CORE_KIT;

export const STRENGTH_SPECIALIST_KIT: readonly KitSpecItem[] = MELEE_PVP_SPECIALIST_KIT;
export const DEFENCE_SPECIALIST_KIT: readonly KitSpecItem[] = MELEE_PVP_SPECIALIST_KIT;
export const HITPOINTS_PVP_SPECIALIST_KIT: readonly KitSpecItem[] = MELEE_PVP_CORE_KIT;

export const KIT_BY_BOARD: Readonly<Record<'hitpoints' | 'strength' | 'defence', readonly KitSpecItem[]>> = {
    hitpoints: HP_SPECIALIST_KIT,
    strength: STRENGTH_SPECIALIST_KIT,
    defence: DEFENCE_SPECIALIST_KIT,
};

export const SPELLS = {
    windStrike: componentId('magic:wind_strike'),
    waterStrike: componentId('magic:water_strike'),
    earthStrike: componentId('magic:earth_strike'),
    fireStrike: componentId('magic:fire_strike'),
    enchantLvl1: componentId('magic:enchant_lvl1'),
    enchantLvl2: componentId('magic:enchant_lvl2'),
    enchantLvl4: componentId('magic:enchant_lvl4'),
    enchantLvl5: componentId('magic:enchant_lvl5'),
    varrockTeleport: componentId('magic:varrock_teleport'),
    faladorTeleport: componentId('magic:falador_teleport'),
    camelotTeleport: componentId('magic:camelot_teleport'),
    charge: componentId('magic:charge'),
    flamesOfZamorak: componentId('magic:flames_of_zamorak'),
} as const;

export type StopFn = () => boolean;
export type Point = { x: number; z: number; tol?: number };

export const escapeRe = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const exactNameRe = (name: string): RegExp => new RegExp('^' + escapeRe(name) + '$', 'i');

export function kitSlotTotal(kit: readonly KitSpecItem[]): number {
    return kit.reduce((sum, item) => sum + (item.stackable ? 1 : item.count), 0);
}

export function kitRequirements(kit: readonly KitSpecItem[]) {
    return [...kit].sort((a, b) => a.id - b.id).map(item => ({ item: item.name, count: item.count, itemId: item.id }));
}

export function countById(items: readonly { id: number; baseId?: number; count?: number }[], id: number): number {
    let total = 0;
    for (const item of items) {
        if ((item.baseId ?? item.id) === id || item.id === id) total += item.count ?? 0;
    }
    return total;
}

export function hasAtLeastKit(items: readonly { id: number; baseId?: number; count?: number }[], kit: readonly KitSpecItem[]): boolean {
    return kit.every(spec => countById(items, spec.id) >= spec.count);
}

export function hasExactKit(items: readonly { id: number; baseId?: number; count?: number }[], kit: readonly KitSpecItem[]): boolean {
    const allowed = new Set(kit.map(k => k.id));
    if (items.some(i => !allowed.has(i.id) && !allowed.has(i.baseId ?? i.id))) return false;
    return kit.every(spec => countById(items, spec.id) === spec.count);
}

export function assertNonReservedAccount(name: string, label = 'account'): string {
    if (!name || !/^[A-Za-z0-9_ -]{1,12}$/.test(name)) throw Error(`combat-specialists: invalid ${label}: ${name}`);
    if (RESERVED_ACCOUNTS.includes(name.toLowerCase())) throw Error(`combat-specialists: refuses reserved ${label}: ${name}`);
    return name;
}

/** Tanks take player hits and hand over goods. Both end Iron Man status, so no Iron Man account joins the Keep crew. */
export function assertNoIronmanAtKeep(names: readonly string[]): void {
    const iron = names.find(isProtectedIronmanName);
    if (iron) throw Error(`combat-specialists: Iron Man account ${iron} never joins a combat specialist or its tanks`);
}

export function readServerHost(root: string, bot: string): string {
    for (const p of [join(simBotsDir(root), bot, 'bot.env'), join(root, 'vendor', 'rs-sdk', 'bots', bot, 'bot.env')]) {
        if (existsSync(p)) return serverFromEnv(readFileSync(p, 'utf8'));
    }
    return '';
}

/** A holder walks about 240 ticks from a Varrock bank. The first-login window of the launch ticket is 10 minutes. */
export const HOLDER_WAIT_MS = 8 * 60_000;
const HOLDER_ROW_FRESH_MS = 20_000;

/** True when the status row shows the holder in the game at the hand-over place with a pack. */
export function holderReady(row: unknown, now: number): boolean {
    const r = row as { at?: unknown; result?: unknown; pos?: { x: number; z: number; level: number } | null; inventory?: unknown[] } | null;
    return !!r && typeof r.at === 'number' && now - r.at <= HOLDER_ROW_FRESH_MS && !r.result && !!r.pos && r.pos.level === 0
        && d8(r.pos, LUMBRIDGE_HANDOFF) <= 3 && (r.inventory?.length ?? 0) > 0;
}

/**
 * Waits before the first login until the holder stands at the hand-over place, because the board clock runs from that
 * login. An account with a status row had its first login, so it does not wait. Throws when the holder does not come.
 */
export async function awaitHolderBeforeLogin(o: {
    root: string; bot: string; supplierName: string; stop: () => boolean; waitMs?: number; pollMs?: number; server?: string;
}): Promise<void> {
    // The practice coordinators start the specialist after the holder is ready.
    if (process.env.PRACTICE_SUPPLIER) return;
    const dir = statusDirForServer(o.server ?? readServerHost(o.root, o.bot), o.root);
    if (existsSync(join(dir, `${o.bot}.json`))) return;
    const file = join(dir, `${o.supplierName}.json`);
    const read = (): unknown => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };
    const from = Date.now();
    while (!holderReady(read(), Date.now())) {
        if (o.stop()) throw Error('stopped before the first login');
        if (Date.now() - from >= (o.waitMs ?? HOLDER_WAIT_MS)) throw Error(`holder ${o.supplierName} is not at the hand-over place, so the specialist did not log in`);
        await Bun.sleep(o.pollMs ?? 200);
    }
    console.log(`HOLDER_SEEN name=${o.supplierName} waitMs=${Date.now() - from}`);
}

export function posOf(s: Session) {
    return s.sdk.getState()?.player as { worldX: number; worldZ: number; level: number; hp?: number; isDead?: boolean } | undefined;
}

export function d8(a: { x: number; z: number }, b: { x: number; z: number }): number {
    return Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
}

export function skillInfo(s: Session, name: string): { level: number; baseLevel: number; experience: number } {
    const sk = s.sdk.getSkill(name) as { level?: number; baseLevel?: number; experience?: number } | undefined;
    return {
        level: sk?.level ?? 1,
        baseLevel: sk?.baseLevel ?? sk?.level ?? 1,
        experience: sk?.experience ?? 0,
    };
}

export function activeContinueDialog(s: Session): boolean {
    const d: any = s.sdk.getDialog();
    if (!d?.isOpen || d.isWaiting) return false;
    const opts: any[] = d.options ?? [];
    return opts.length === 0 || opts.every(o => /click here to continue/i.test(o.text ?? ''));
}

export async function dismissContinueDialogs(s: Session, stop: StopFn, maxTicks = 8): Promise<void> {
    for (let i = 0; i < maxTicks && !stop(); i++) {
        const d: any = s.sdk.getDialog();
        if (!d?.isOpen) return;
        if (!d.isWaiting && activeContinueDialog(s)) await s.sdk.sendClickDialog(0);
        await waitTicks(s, 1);
    }
}

export async function walkWaypoints(
    s: Session,
    pts: Point[],
    maxTicks: number,
    stop: StopFn,
    label: string,
    opts: { ignoreMeleeHunters?: boolean; ignoreLiveHunters?: boolean; skipGuardWalk?: boolean; onTickExtra?: () => void; look?: number; log?: (msg: string) => void } = {},
): Promise<void> {
    const walker = await sessionWalker(s);
    if (opts.ignoreMeleeHunters || opts.ignoreLiveHunters || opts.skipGuardWalk) {
        const pf: any = await import('../vendor/rs-sdk/sdk/pathfinding');
        const grid = await import('../vendor/rs-sdk/server/vendor/rsmod-pathfinder');
        const { withDanger } = await import('../packages/core/src/danger');
        const basePlan = walker.plan;
        const baseHunters = walker.hunters;
        walker.hunters = () => (opts.ignoreLiveHunters || protectedFromMelee(s.sdk.getState()) ? [] : (baseHunters?.() ?? []));
        if (opts.skipGuardWalk) walker.danger = undefined;
        walker.plan = (level, from, to, avoid) => {
            const pfm = opts.skipGuardWalk || protectedFromMelee(s.sdk.getState());
            if (!pfm) return basePlan(level, from, to, avoid);
            pf.initPathfinding();
            const blocks = applyKnownDoorBlocks(s.sdk, level, from, to).map(b =>
                b.whenAxis === undefined ? { ...b, ...pf.getDoorAt(b.level, b.x, b.z) } : b,
            );
            const find = () =>
                withDoorPolicy(grid, blocks, () =>
                    pf.findLongPath(level, from.x, from.z, to.x, to.z, 500, (s.sdk as any).temporaryDoorBlocks?.active?.() ?? []),
                );
            return avoid?.length ? withDanger(grid, avoid.map(t => ({ ...t, level })), [{ ...from, level }, { ...to, level }], find, 'live') : find();
        };
    }
    const offDialog = s.onTick(() => {
        if (activeContinueDialog(s)) void s.direct({ type: 'clickDialogOption', optionIndex: 0, reason: 'SDK' });
        opts.onTickExtra?.();
    });
    try {
        const r = await walkPath(walker, pts, { maxTicks, stop, look: opts.look ?? 20, log: opts.log });
        if (!r.ok) throw Error(`walk failed (${label}): ${r.detail ?? JSON.stringify(r)}`);
    } finally {
        offDialog();
    }
}

// m38_48: the double doors at 2445,3089/3090 lead to a two-tile bridge.
// walkPath clicks ahead across intermediate points. End the first click sequence
// on the east bank so a re-plan cannot cut north inside the castle.
export async function walkCastleWarsNorth(
    s: Session, goal: Point, maxTicks: number, stop: StopFn, label: string,
    onTickExtra: () => void, walk = walkWaypoints,
): Promise<void> {
    const deadline = s.tick() + maxTicks;
    const opts = { ignoreMeleeHunters: true, ignoreLiveHunters: true, skipGuardWalk: true };
    // Inventory actions (especially burying bones) interrupt the door interaction.
    // Give walkPath exclusive control until the crossing, then overlap on the long leg.
    // A session that comes back north of the castle has the bridge behind it.
    if ((posOf(s)?.worldZ ?? 0) >= 3110) return walk(s, [goal], maxTicks, stop, label, { ...opts, onTickExtra });
    const trace: string[] = [];
    try {
        await walk(s, [{ x: 2453, z: 3090, tol: 0 }], maxTicks, stop, label + ' bridge', {
            ...opts, log: msg => { if (trace.length < 18) trace.push(msg); },
        });
    } catch (error) {
        if (trace.length) console.log('CASTLE_WARS_BRIDGE', trace.join(' | '));
        throw error;
    }
    const remaining = deadline - s.tick();
    if (stop()) throw Error(`walk failed (${label}): stopped`);
    if (remaining <= 0) throw Error(`walk failed (${label}): budget exhausted`);
    await walk(s, [{ x: 2454, z: 3110, tol: 1 }, goal], remaining, stop, label, { ...opts, onTickExtra });
}

export async function mazeWalkWaypoints(
    s: Session,
    pts: Point[],
    maxTicks: number,
    stop: StopFn,
    label: string,
): Promise<void> {
    const walker = await sessionWalker(s);
    const pf: any = await import('../vendor/rs-sdk/sdk/pathfinding');
    const grid = await import('../vendor/rs-sdk/server/vendor/rsmod-pathfinder');
    const mazeWalker: typeof walker = {
        ...walker,
        hunters: () => [],
        plan: (level, from, to) => {
            pf.initPathfinding();
            const blocks = applyKnownDoorBlocks(s.sdk, level, from, to).map((b: any) =>
                b.whenAxis === undefined ? { ...b, ...pf.getDoorAt(b.level, b.x, b.z) } : b,
            );
            return withDoorPolicy(grid, blocks, () =>
                pf.findLongPath(level, from.x, from.z, to.x, to.z, 500, (s.sdk as any).temporaryDoorBlocks?.active?.() ?? []),
            );
        },
    };
    const offDialog = s.onTick(() => {
        if (activeContinueDialog(s)) void s.sdk.sendClickDialog(0);
    });
    try {
        const r = await walkPath(mazeWalker, pts, { maxTicks, stop, look: 4, reclickAt: 2 });
        if (!r.ok) throw Error(`walk failed (${label}): ${r.detail ?? JSON.stringify(r)}`);
    } finally {
        offDialog();
    }
}

export async function moveToTile(
    s: Session,
    to: { x: number; z: number; level: number },
    tol: number,
    stop: StopFn,
    label = `${to.x},${to.z},${to.level}`,
): Promise<void> {
    const near = () => {
        const p = posOf(s);
        return !!p && p.level === to.level && Math.max(Math.abs(p.worldX - to.x), Math.abs(p.worldZ - to.z)) <= tol;
    };
    if (near()) return;
    const p = posOf(s);
    if (p && p.level === to.level && Math.max(Math.abs(p.worldX - to.x), Math.abs(p.worldZ - to.z)) <= 32) {
        const w = await sessionWalker(s);
        const r = await walkPath(w, [{ x: to.x, z: to.z, tol }], { maxTicks: 120, stop });
        if (r.ok && near()) return;
    }
    const world = await getWorld();
    const r = await goTo(s, world, to, accountOf(s), { legTimeoutTicks: 240 });
    if (!r.ok || !near()) throw Error(`moveToTile(${label}) failed: ${r.ok ? 'not at destination' : r.detail}`);
}

export async function setAutoRetaliate(s: Session, want: boolean): Promise<void> {
    if (s.sdk.getState()?.autoRetaliateEnabled === want) return;
    await s.direct({ type: 'clickComponent', componentId: AUTO_RETALIATE_COMPONENT, reason: 'SDK' });
    await waitUntil(s, () => s.sdk.getState()?.autoRetaliateEnabled === want, { timeoutTicks: 5 });
}

export async function setPrayerState(s: Session, prayerIndex: number, on: boolean, stop: StopFn): Promise<void> {
    const isOn = () => !!s.sdk.getState()?.prayers?.activePrayers?.[prayerIndex];
    if (isOn() === on) return;
    if (on && (s.sdk.getState()?.prayers?.prayerPoints ?? 0) <= 0) return;
    for (let i = 0; i < 4 && !stop() && isOn() !== on; i++) {
        await s.direct({ type: 'togglePrayer', prayerIndex, reason: 'SDK' });
        if (await waitUntil(s, () => isOn() === on || stop(), { timeoutTicks: 3 })) return;
    }
}

export async function startAndExitTutorial(s: Session, keepIds: ReadonlySet<number>, stop: StopFn, maxRemain = 0): Promise<void> {
    await leaveRuneStarter(s, stop);
    if (onStarterIsland(posOf(s)) || posOf(s)?.level !== 0) {
        throw Error('still on Tutorial Island after leaveRuneStarter');
    }
    const deadline = s.tick() + 45;
    while (!stop()) {
        const inv = s.sdk.getInventory();
        const junk = inv.filter(i => !keepIds.has(i.id));
        if (junk.length === 0 || (maxRemain > 0 && inv.length <= maxRemain)) return;
        if (s.tick() >= deadline) throw Error(`failed to drop starter items: ${junk.map(i => i.id).join(',')}`);
        await dismissContinueDialogs(s, stop, 2);
        const batch = maxRemain > 0
            ? junk.slice(-Math.min(5, Math.max(1, inv.length - maxRemain)))
            : junk.slice(0, 5);
        await Promise.all(batch.map(i => s.direct({ type: 'dropItem', slot: i.slot, reason: 'SDK' })));
        await waitTicks(s, 1);
    }
}

export interface ReceiveSupplyKitOpts {
    altSlots?: ReadonlyMap<number, { allowedIds: readonly number[]; satisfied: (items: readonly { id: number; baseId?: number; count?: number }[]) => boolean }>;
    skipWalk?: boolean;
    timeoutTicks?: number;
}

export async function receiveSupplyKit(
    s: Session,
    supplierName: string,
    kit: readonly KitSpecItem[],
    stop: StopFn,
    opts: ReceiveSupplyKitOpts = {},
): Promise<void> {
    if (!opts.skipWalk) {
        const p0 = posOf(s);
        if (!p0 || d8({ x: p0.worldX, z: p0.worldZ }, LUMBRIDGE_HANDOFF) > 2) {
            await walkWaypoints(s, [{ ...LUMBRIDGE_HANDOFF, tol: 2 }], 80, stop, 'lumbridge handoff');
        }
    }
    const peerRe = exactNameRe(supplierName);
    const allowed = new Set(kit.map(k => k.id));
    for (const alt of opts.altSlots?.values() ?? []) {
        for (const id of alt.allowedIds) allowed.add(id);
    }
    const satisfied = (items: readonly { id: number; baseId?: number; count?: number }[]) =>
        kit.every(k => {
            const alt = opts.altSlots?.get(k.id);
            return alt ? alt.satisfied(items) : countById(items, k.id) >= k.count;
        });
    const offerSatisfied = (offer: readonly { id: number; baseId?: number; count?: number }[]) =>
        offer.every(o => allowed.has(o.id)) &&
        kit.every(k => {
            const alt = opts.altSlots?.get(k.id);
            return alt ? alt.satisfied(offer) : countById(offer, k.id) === k.count;
        });
    const deadline = s.tick() + (opts.timeoutTicks ?? 180);
    while (!stop() && !satisfied(s.sdk.getInventory())) {
        if (s.tick() >= deadline) throw Error(`did not receive supply kit from ${supplierName}`);
        await dismissContinueDialogs(s, stop, 2);
        await s.bot.dismissBlockingUI();
        const near = (s.sdk.getState()?.nearbyPlayers ?? []).find((n: any) => peerRe.test(n.name));
        if (!near) {
            await waitTicks(s, 1);
            continue;
        }
        // trade() repeats a lost request after 8 s, which is 20 ticks on the live server but 900 ticks on a fast practice server.
        const asked = s.tick();
        const off = s.onTick(() => {
            const waited = s.tick() - asked;
            if (waited > 0 && waited % 20 === 0 && !s.sdk.getTradeState().isOpen) void s.sdk.sendTradeRequest(near.index).catch(() => {});
        });
        const tr = await s.bot.trade(peerRe, {
            accept: offerSatisfied,
            requestTimeout: opts.timeoutTicks ? 4_000 : 10_000,
            timeout: opts.timeoutTicks ? 6_000 : 45_000,
            retryOnBusy: true,
        }).finally(off);
        if (tr.success) {
            await waitUntil(s, () => satisfied(s.sdk.getInventory()) || stop(), { timeoutTicks: 10 });
            if (satisfied(s.sdk.getInventory())) return;
        }
        await waitTicks(s, 1);
    }
    if (!satisfied(s.sdk.getInventory())) {
        throw Error('stopped waiting for specialist supply kit');
    }
}

export async function equipFirstAvailableId(s: Session, itemIds: readonly number[], stop: StopFn, label?: string): Promise<void> {
    if (s.sdk.getEquipment().some(e => itemIds.includes(e.id))) return;
    const item = itemIds.map(id => s.sdk.getInventory().find(i => i.id === id)).find(Boolean);
    if (!item) throw Error(`missing ${label ?? `item ${itemIds.join('/')}`} to equip`);
    const eq = await s.bot.equipItem(item);
    if (!eq.success && !s.sdk.getEquipment().some(e => e.id === item.id)) {
        throw Error(`failed to equip ${label ?? item.name}: ${eq.message}`);
    }
    if (!await waitUntil(s, () => s.sdk.getEquipment().some(e => e.id === item.id) || stop(), { timeoutTicks: 6 })) {
        throw Error(`equip not observed for ${label ?? item.name}`);
    }
}

export async function equipItemById(s: Session, itemId: number, stop: StopFn, label?: string): Promise<void> {
    return equipFirstAvailableId(s, [itemId], stop, label);
}

export async function buryBonesTo43(s: Session, stop: StopFn): Promise<void> {
    const deadline = s.tick() + 60;
    while (!stop()) {
        const before = countById(s.sdk.getInventory(), 536);
        if (before === 0) break;
        if (s.tick() >= deadline) throw Error(`stalled burying Dragon bones (${before} remaining)`);
        const bone = s.sdk.getInventory().find(i => i.id === 536);
        if (!bone) break;
        await s.sdk.sendUseItem(bone.slot, 1);
        await waitUntil(s, () => countById(s.sdk.getInventory(), 536) < before || stop(), { timeoutTicks: 5 });
    }
    const prayer = skillInfo(s, 'Prayer');
    if (prayer.baseLevel < 43) {
        throw Error(`Prayer ${prayer.baseLevel} < 43 after burying Dragon bones (xp=${prayer.experience})`);
    }
}

export interface CourtyardNpc {
    index: number;
    name?: string;
    x?: number;
    z?: number;
    tileX?: number;
    tileZ?: number;
    distance?: number;
    hp?: number | null;
    inCombat?: boolean;
    targetIndex?: number;
    reachable?: boolean;
    optionsWithIndex?: readonly { text?: string }[];
}

export function pickCourtyardMagicTarget(
    npcs: readonly CourtyardNpc[],
    opts: {
        selfSlot?: number;
        engagedTargetIndex?: number | null;
        activeTargetIndex?: number | null;
        avoid: ReadonlySet<number>;
        zoneOk: (x: number, z: number) => boolean;
    },
): CourtyardNpc | undefined {
    const attackable = (n: CourtyardNpc) =>
        (n.hp === undefined || n.hp === null || n.hp > 0) &&
        n.reachable !== false &&
        (n.optionsWithIndex ?? []).some(o => /^attack$/i.test(o.text ?? ''));
    const selfTarget = Number.isSafeInteger(opts.selfSlot) ? 32768 + opts.selfSlot! : -1;

    if (opts.engagedTargetIndex !== null && opts.engagedTargetIndex !== undefined && opts.engagedTargetIndex >= 0) {
        const engaged = npcs.find(n => n.index === opts.engagedTargetIndex && attackable(n));
        if (engaged) return engaged;
    }
    if (selfTarget >= 32768) {
        const attacker = npcs
            .filter(n => n.inCombat && n.targetIndex === selfTarget && attackable(n))
            .sort((a, b) => (a.distance ?? 99) - (b.distance ?? 99))[0];
        if (attacker) return attacker;
    }
    const inZoneMob = (n: CourtyardNpc) => {
        const nx = n.tileX ?? n.x ?? 0;
        const nz = n.tileZ ?? n.z ?? 0;
        return /^(man|woman|rat|goblin)$/i.test(n.name ?? '') && attackable(n) && opts.zoneOk(nx, nz);
    };
    const free = npcs.filter(n => inZoneMob(n) && !n.inCombat && !opts.avoid.has(n.index));
    const preferred = free.find(n => n.index === opts.activeTargetIndex);
    if (preferred) return preferred;
    return free.sort((a, b) => (/^(man|woman)$/i.test(a.name ?? '') ? 0 : 1) - (/^(man|woman)$/i.test(b.name ?? '') ? 0 : 1) || (a.distance ?? 99) - (b.distance ?? 99))[0];
}

export async function trainCourtyardMagicTo25(s: Session, stop: StopFn): Promise<void> {
    await setAutoRetaliate(s, false);
    const inCourtyard = (x: number, z: number) => x >= 3217 && x <= 3225 && z >= 3210 && z <= 3229;
    const inPlaza = (x: number, z: number) => x >= 3228 && x <= 3246 && z >= 3212 && z <= 3232;
    const deadline = s.tick() + 450;
    const avoid = new Map<number, number>();
    let movedEast = false;
    let emptyTicks = 0;
    let activeTarget: number | null = null;
    let lastCastTick = -10;

    while (!stop() && skillInfo(s, 'Magic').baseLevel < 25) {
        if (s.tick() >= deadline) throw Error(`Magic 1->25 timed out at ${skillInfo(s, 'Magic').baseLevel}`);
        for (const [idx, exp] of avoid) if (s.tick() >= exp) avoid.delete(idx);

        const st = s.sdk.getState();
        const zoneOk = movedEast ? inPlaza : inCourtyard;
        const engaged = st?.player?.combat?.inCombat && st.player.combat.targetType === 'npc' ? st.player.combat.targetIndex : null;
        const selfSlot = (s.client as any)?.selfSlot;
        const target = pickCourtyardMagicTarget(st?.nearbyNpcs ?? [], {
            selfSlot,
            engagedTargetIndex: engaged,
            activeTargetIndex: activeTarget,
            avoid: new Set(avoid.keys()),
            zoneOk,
        });
        if (!target) {
            emptyTicks++;
            if (!movedEast && emptyTicks >= 8) {
                movedEast = true;
                emptyTicks = 0;
                activeTarget = null;
                await walkWaypoints(s, [{ x: 3234, z: 3221, tol: 2 }], 40, stop, 'lumbridge east plaza');
            } else {
                await waitTicks(s, 1);
            }
            continue;
        }
        emptyTicks = 0;
        if (s.tick() - lastCastTick < 5) {
            await waitTicks(s, 1);
            continue;
        }
        await dismissContinueDialogs(s, stop, 2);
        if (stop() || skillInfo(s, 'Magic').baseLevel >= 25) break;

        const spell = skillInfo(s, 'Magic').baseLevel < 13 ? SPELLS.windStrike : SPELLS.fireStrike;
        const xp0 = skillInfo(s, 'Magic').experience;
        const castAt = s.tick();
        activeTarget = target.index;
        lastCastTick = castAt;
        await s.direct({ type: 'spellOnNpc', npcIndex: target.index, spellComponent: spell, reason: 'SDK' });
        const gotXp = await waitUntil(
            s,
            () => stop() || skillInfo(s, 'Magic').baseLevel >= 25 || skillInfo(s, 'Magic').experience > xp0,
            { timeoutTicks: 6 },
        );
        if (skillInfo(s, 'Magic').baseLevel >= 25) break;
        if (!gotXp || skillInfo(s, 'Magic').experience <= xp0) {
            avoid.set(target.index, s.tick() + 25);
            activeTarget = null;
            lastCastTick = -10;
            continue;
        }
        const courtyardCooldown = { lastPotTick: -10, lastBuryTick: -10 };
        while (!stop() && skillInfo(s, 'Magic').baseLevel < 25 && s.tick() - castAt < 5) {
            if (activeContinueDialog(s)) await s.sdk.sendClickDialog(0);
            else {
                await weaveCooldownTick(s as any, {
                    allowBury: true,
                    allowBoostPotions: true,
                    allowLoot: false,
                    cooldownState: courtyardCooldown,
                });
            }
            await waitTicks(s, 1);
        }
    }
}

export async function teleportTo45Falador(s: Session, stop: StopFn): Promise<void> {
    const deadline = s.tick() + 220;
    while (!stop() && skillInfo(s, 'Magic').baseLevel < 37) {
        if (s.tick() >= deadline) throw Error(`Varrock teleport Magic 25->37 timed out at ${skillInfo(s, 'Magic').baseLevel}`);
        if (countById(s.sdk.getInventory(), 563) < 1) throw Error('out of Law runes during Varrock teleport');
        const xp0 = skillInfo(s, 'Magic').experience;
        await s.direct({ type: 'clickComponent', componentId: SPELLS.varrockTeleport, reason: 'SDK' });
        if (await waitUntil(s, () => skillInfo(s, 'Magic').experience > xp0 || stop(), { timeoutTicks: 5 }) && !stop()) {
            await waitTicks(s, 3);
        }
    }
    while (!stop() && (skillInfo(s, 'Magic').baseLevel < 45 || (posOf(s)?.worldX ?? 9999) > 3010)) {
        if (s.tick() >= deadline) throw Error(`Falador teleport Magic 37->45 timed out at ${skillInfo(s, 'Magic').baseLevel}`);
        if (countById(s.sdk.getInventory(), 563) < 1 || countById(s.sdk.getInventory(), 555) < 1) {
            throw Error('out of Law or Water runes during Falador teleport');
        }
        const xp0 = skillInfo(s, 'Magic').experience;
        await s.direct({ type: 'clickComponent', componentId: SPELLS.faladorTeleport, reason: 'SDK' });
        if (await waitUntil(s, () => skillInfo(s, 'Magic').experience > xp0 || stop(), { timeoutTicks: 5 }) && !stop()) {
            await waitTicks(s, 3);
        }
    }
}

export async function rubRingOfDueling(
    s: Session,
    optionRe: RegExp,
    destTile: { x: number; z: number },
    stop: StopFn,
    radius = 8,
): Promise<void> {
    const deadline = s.tick() + 40;
    const arrived = () => {
        const p = posOf(s);
        return !!p && p.level === 0 && d8({ x: p.worldX, z: p.worldZ }, destTile) <= radius;
    };
    // A hit closes the menu. The wait changes with each try, so that the tries leave the rhythm of an attacker.
    let tries = 0;
    let rubs = 0;
    while (!stop() && s.tick() < deadline) {
        if (arrived()) return;
        const loopTick = s.tick();
        const d: any = s.sdk.getDialog();
        const pick = d?.isOpen && !d.isWaiting
            ? (d.options ?? []).find((o: any) => optionRe.test(o.text ?? ''))
            : undefined;
        if (pick) {
            await s.sdk.sendClickDialog(pick.index);
            await waitUntil(s, () => arrived() || stop(), { timeoutTicks: 8 - (tries++ % 3) });
        } else {
            if (d?.isOpen && !d.isWaiting) {
                void s.direct({ type: 'closeModal', reason: 'SDK' });
            }
            const ring = s.sdk.getInventory().find(i => (DUELING_RING_IDS as readonly number[]).includes(i.id));
            if (!ring) throw Error('missing Ring of dueling in inventory');
            const rubOp = (ring.optionsWithIndex ?? []).find((o: any) => /rub/i.test(o.text ?? ''))?.opIndex ?? 4;
            await s.direct({ type: 'useInventoryItem', slot: ring.slot, optionIndex: rubOp, reason: 'SDK' });
            await waitUntil(s, () => {
                if (arrived() || stop()) return true;
                if (s.tick() <= loopTick) return false;
                const curD: any = s.sdk.getDialog();
                return !!curD?.isOpen && !curD.isWaiting && (curD.options ?? []).some((o: any) => optionRe.test(o.text ?? ''));
            }, { timeoutTicks: 4 + (rubs++ % 3) });
        }
        if (!arrived() && !stop() && s.tick() === loopTick) {
            await waitTicks(s, 1);
        }
    }
    const p = posOf(s);
    if (!p || d8({ x: p.worldX, z: p.worldZ }, destTile) > radius) {
        throw Error(`Ring of dueling teleport to ${destTile.x},${destTile.z} failed at ${p ? `${p.worldX},${p.worldZ}` : 'unknown'}`);
    }
}

export async function openFreshBank(s: Session, stop: StopFn): Promise<void> {
    let lastMsg = 'unknown';
    for (let attempt = 0; attempt < 5 && !stop(); attempt++) {
        if (s.sdk.getState()?.bank?.isOpen) return;
        await dismissContinueDialogs(s, stop, 3);
        await s.bot.dismissBlockingUI();
        const r = await (s.bot as any).openBank(1500);
        if (r.success || s.sdk.getState()?.bank?.isOpen) {
            if (await waitUntil(s, () => !!s.sdk.getState()?.bank?.isOpen || stop(), { timeoutTicks: 10 })) {
                return;
            }
        }
        lastMsg = r.message ?? r.reason ?? lastMsg;
        await waitTicks(s, 1);
    }
    if (!s.sdk.getState()?.bank?.isOpen) {
        throw Error(`openBank failed: ${lastMsg}`);
    }
}

export async function depositIds(s: Session, ids: readonly number[], stop: StopFn): Promise<void> {
    const idSet = new Set(ids);
    for (let guard = 0; guard < 30 && !stop(); guard++) {
        const item = s.sdk.getInventory().find(i => idSet.has(i.id));
        if (!item) return;
        const before = s.sdk.getInventory().length;
        const r = await s.bot.depositItem(item, -1);
        if (!r.success) throw Error(`deposit ${item.name} failed: ${r.message ?? r.reason}`);
        await waitUntil(s, () => s.sdk.getInventory().length < before || !s.sdk.getInventory().some(i => i.slot === item.slot && i.id === item.id) || stop(), { timeoutTicks: 8 });
    }
}

export async function withdrawExactCount(s: Session, id: number, count: number, stop: StopFn, label?: string): Promise<void> {
    const row = s.sdk.getState()?.bank?.items.find(i => i.id === id);
    if (!row || row.count < count) {
        throw Error(`missing bank stock for ${label ?? id}: need ${count}, have ${row?.count ?? 0}`);
    }
    const before = countById(s.sdk.getInventory(), id);
    const w = await s.bot.withdrawItem(row, count, { asNote: false });
    if (!w.success || !await waitUntil(s, () => countById(s.sdk.getInventory(), id) >= before + count || stop(), { timeoutTicks: 12 })) {
        throw Error(`withdraw ${label ?? row.name} failed: ${w.message ?? w.reason ?? 'count mismatch'}`);
    }
}

export async function closeBankClean(s: Session, stop: StopFn): Promise<void> {
    if (!s.sdk.getState()?.bank?.isOpen) return;
    await s.bot.closeBank();
    await waitUntil(s, () => !s.sdk.getState()?.bank?.isOpen || stop(), { timeoutTicks: 8 });
}

export async function pullArdougneLeverToWildy(s: Session, stop: StopFn): Promise<void> {
    const p0 = posOf(s);
    if (!p0 || d8({ x: p0.worldX, z: p0.worldZ }, ARDY_LEVER) > 140) {
        await walkWaypoints(s, [{ x: 2660, z: 3405, tol: 3 }], 160, stop, 'walk camelot mid');
        await walkWaypoints(s, [{ x: ARDY_LEVER.x, z: ARDY_LEVER.z, tol: 1 }], 160, stop, 'walk mid to ardougne lever');
    } else if (d8({ x: p0.worldX, z: p0.worldZ }, ARDY_LEVER) > 1) {
        await walkWaypoints(s, [{ x: ARDY_LEVER.x, z: ARDY_LEVER.z, tol: 1 }], 200, stop, 'walk to ardougne lever');
    }
    // ESCORT_STATE set: wait at the lever until the squad's escort state says the gang is suppressed (escort.ts).
    await escortGate(s, stop);
    const deadline = s.tick() + 50;
    while (!stop() && s.tick() < deadline) {
        const p = posOf(s);
        if (p && p.worldZ >= 3900) return;
        const d: any = s.sdk.getDialog();
        if (d?.isOpen) {
            if (!d.isWaiting) {
                const opts: any[] = d.options ?? [];
                const pick = opts.find(o => /yes please/i.test(o.text ?? '')) ?? opts.find(o => /brave/i.test(o.text ?? ''));
                await s.sdk.sendClickDialog(pick ? pick.index : 0);
                if (pick) {
                    await waitUntil(s, () => (posOf(s)?.worldZ ?? 0) >= 3900 || stop(), { timeoutTicks: 8 });
                    continue;
                }
            }
            await waitTicks(s, 1);
            continue;
        }
        const lever = (s.sdk.getState()?.nearbyLocs ?? [])
            .filter((l: any) => l.id === 1814 || (/lever/i.test(l.name ?? '') && d8(l, ARDY_LEVER) <= 2))
            .sort((a: any, b: any) => d8(a, ARDY_LEVER) - d8(b, ARDY_LEVER))[0];
        if (!lever) {
            await waitTicks(s, 1);
            continue;
        }
        const op = (lever.optionsWithIndex ?? [])[0];
        await s.sdk.sendInteractLoc(lever.x, lever.z, lever.id, op?.opIndex ?? 1);
        await waitUntil(s, () => (posOf(s)?.worldZ ?? 0) >= 3900 || !!s.sdk.getDialog()?.isOpen || stop(), { timeoutTicks: 8 });
    }
    if ((posOf(s)?.worldZ ?? 0) < 3900) {
        throw Error('failed to teleport via Ardougne wilderness lever');
    }
}

export function rankKeepRelogTanks<T extends { index: number; name?: string; combatLevel?: number; x?: number; z?: number; worldX?: number; worldZ?: number; hp?: number | null }>(
    players: readonly T[],
    tankNames: readonly string[],
    lastHitSeq?: ReadonlyMap<string, number>,
    myCombatLevel?: number,
): T[] {
    const tankRes = tankNames.map(exactNameRe);
    const manhattan = (p: T) =>
        Math.abs((p.x ?? p.worldX ?? 0) - KEEP_SPECIALIST_POST.x) +
        Math.abs((p.z ?? p.worldZ ?? 0) - KEEP_SPECIALIST_POST.z);
    const xpTier = (p: T) =>
        p.combatLevel !== undefined ? Math.min(1125, 1000 + Math.floor(p.combatLevel / 20) * 25) : 0;
    return players
        .filter(p => {
            if (!tankRes.some(re => re.test(p.name ?? ''))) return false;
            const z = p.z ?? p.worldZ ?? 0;
            if (z < 3900) return false;
            if (p.hp !== undefined && p.hp !== null && p.hp <= 0) return false;
            if (myCombatLevel !== undefined && p.combatLevel !== undefined && Math.abs(p.combatLevel - myCombatLevel) > 51) {
                return false;
            }
            return d8({ x: p.x ?? p.worldX ?? 0, z }, KEEP_SPECIALIST_POST) <= 1;
        })
        .sort((a, b) => {
            // Cardinal adjacent tanks (d1=1) allow zero-step 1-tick melee swings; diagonal/same-tile tanks step first.
            const ca = manhattan(a) === 1 ? 0 : 1;
            const cb = manhattan(b) === 1 ? 0 : 1;
            if (ca !== cb) return ca - cb;
            const tb = xpTier(b);
            const ta = xpTier(a);
            if (tb !== ta) return tb - ta;
            const sa = lastHitSeq?.get((a.name ?? '').toLowerCase()) ?? 0;
            const sb = lastHitSeq?.get((b.name ?? '').toLowerCase()) ?? 0;
            if (sa !== sb) return sa - sb;
            const da = d8({ x: a.x ?? a.worldX ?? 0, z: a.z ?? a.worldZ ?? 0 }, KEEP_SPECIALIST_POST);
            const db = d8({ x: b.x ?? b.worldX ?? 0, z: b.z ?? b.worldZ ?? 0 }, KEEP_SPECIALIST_POST);
            return da - db;
        });
}

function readRelogCredentials(root: string, bot: string): { password: string; server: string } {
    for (const p of [join(simBotsDir(root), bot, 'bot.env'), join(root, 'vendor', 'rs-sdk', 'bots', bot, 'bot.env')]) {
        if (!existsSync(p)) continue;
        const raw = readFileSync(p, 'utf8');
        const password = raw.match(/^PASSWORD=(.*)$/m)?.[1]?.trim() ?? '';
        const server = serverFromEnv(raw);
        if (!password || !server) throw Error(`missing credentials in ${p}`);
        return { password, server };
    }
    throw Error(`missing bot.env for ${bot}`);
}

export async function connectWithTransientRetry<T>(
    connect: () => Promise<T>,
    isStopped: () => boolean,
    maxAttempts = 8,
    waitRetry: (attempt: number) => Promise<void> = () => Bun.sleep(600),
): Promise<T> {
    for (let attempt = 0; ; attempt++) {
        try {
            return await connect();
        } catch (err) {
            const msg = String(err instanceof Error ? err.message : err);
            const retryable = /already logged in|too many incorrect|try again/i.test(msg);
            if (!retryable || attempt + 1 >= maxAttempts || isStopped()) throw err;
            await waitRetry(attempt);
            if (isStopped()) throw err;
        }
    }
}

export function meleeStyleComponent(
    board: 'attack' | 'strength' | 'defence' | 'hitpoints',
    weaponId: MeleeWeaponId,
    strengthBaseLevel: number,
): number | null {
    const style: 'aggressive' | 'defensive' | null =
        board === 'strength'
            ? 'aggressive'
            : board === 'defence'
              ? 'defensive'
              : board === 'hitpoints' && strengthBaseLevel < 99
                ? 'aggressive'
                : null;
    if (!style) return null;
    if (weaponId === WHIP_MELEE_WEAPON_ID) {
        if (board === 'strength') throw Error('the abyssal whip has no Strength style');
        return componentId(style === 'aggressive' ? 'combat_whip:whip1' : 'combat_whip:whip2');
    }
    if (weaponId === SCIMITAR_MELEE_WEAPON_ID) {
        return componentId(style === 'aggressive' ? 'combat_hacksword:hack1' : 'combat_hacksword:hack3');
    }
    return componentId(style === 'aggressive' ? 'combat_heavysword:heavy1' : 'combat_heavysword:heavy3');
}

export async function runWildyPvpRelogLoop(
    initSess: Session,
    opts: {
        botName: string;
        board: 'attack' | 'strength' | 'defence' | 'hitpoints' | 'ranged';
        skill: 'Attack' | 'Strength' | 'Defence' | 'Hitpoints' | 'Ranged';
        targetLevel: number;
        tankNames: readonly string[];
        setupTicks: number;
        cap: number;
        shouldStop: () => boolean;
        onRetireSession?: (s: Session) => void;
        useMeleePrayers?: boolean;
        requiredWeaponId?: number;
        styleForState?: (s: Session) => number | null;
        onPrepareSwing?: (s: Session) => Promise<void>;
    },
): Promise<{
    session: Session;
    totalTicks: number;
    swings: number;
    nonZeroDtSwings: number;
    nzLvlCount: number;
    nzWaitCount: number;
    nzSamples: string[];
    timeoutSwings: number;
    recenterSwings: number;
}> {
    const root = resolve(import.meta.dir, '..');
    const creds = readRelogCredentials(root, opts.botName);
    const members = isLocalServer(creds.server) || process.env.NODE_MEMBERS === 'true' ? true : undefined;
    const work = botWork(opts.botName);
    const logoutCom = componentId('logout:try_logout');
    const ultStrCom = componentId('prayer:prayer_ultimatestrength');
    const incRefCom = componentId('prayer:prayer_incrediblereflexes');
    const useMeleePrayers = opts.useMeleePrayers ?? opts.board !== 'ranged';
    const requiredWeaponId = opts.requiredWeaponId ?? (opts.board === 'ranged' ? undefined : DEFAULT_MELEE_WEAPON_ID);
    const meleeWeaponId: MeleeWeaponId =
        requiredWeaponId === SCIMITAR_MELEE_WEAPON_ID ? SCIMITAR_MELEE_WEAPON_ID : DEFAULT_MELEE_WEAPON_ID;

    let totalTicks = opts.setupTicks;
    let swings = 0;
    let nonZeroDtSwings = 0;
    let nzLvlCount = 0;
    let nzWaitCount = 0;
    const nzSamples: string[] = [];
    let timeoutSwings = 0;
    let recenterSwings = 0;
    const lastHitSeq = new Map<string, number>();

    opts.onRetireSession?.(initSess);
    await logoutSession(initSess);
    await closeWithin([initSess], 5000);
    await Bun.sleep(40);
    totalTicks += 1;

    while (!opts.shouldStop() && totalTicks < opts.cap) {
        let sess: Session | undefined;
        let rec: ReturnType<typeof createTickRecorder> = null;
        let led: ReturnType<typeof startLedger> | undefined;
        let status: ReturnType<typeof startStatus> | undefined;
        const stopMonitors = (emitLedger: boolean) => {
            if (status) { status.stop(); status = undefined; }
            if (led) {
                const sum = led.stop();
                led = undefined;
                if (emitLedger && sum.ticks > 0) console.log(`${formatLedger(sum)} bot=${opts.botName}`);
            }
        };
        try {
            sess = await connectWithTransientRetry(
                () => connectInProcess({ name: opts.botName, password: creds.password, server: creds.server, ...(members ? { members } : {}) }),
                () => opts.shouldStop() || totalTicks >= opts.cap,
            );
            await awaitBotReady(sess, () => {});
            const p0 = posOf(sess);
            if (p0?.isDead) throw Error(`${opts.skill} relog PvP died on entry`);
            sess.lifecycle?.record('ready', `${p0?.worldX ?? 0} ${p0?.worldZ ?? 0} ${p0?.level ?? 0}`);
            rec = createTickRecorder({ account: opts.botName, server: creds.server, script: work.script, argv: work.args, startedAt: Date.now() });
            if (rec && sess.record) sess.record(rec);
            const relogScript = ledgerScriptId(work.script, work.args, opts.botName) ?? 'combat-quest-specialists';
            const curLed = startLedger(sess as any, () => null, 300, { script: relogScript });
            led = curLed;
            status = startStatus(
                sess as any,
                creds.server,
                curLed.counts,
                () => curLed.rows.slice(-300).map(r => r.kind === 'inventory' ? 'v' : r.kind[0]).join(''),
                { tickStats: () => curLed.snapshot() },
            );

            const tick0 = sess.tick();
            const curStat = skillInfo(sess, opts.skill);
            const curHp = skillInfo(sess, 'Hitpoints');
            if (curStat.baseLevel >= opts.targetLevel) {
                stopMonitors(true);
                await logoutSession(sess);
                const doneTick = sess.tick();
                await closeWithin([sess], 5000);
                if (rec) await Promise.race([rec.flushed, Bun.sleep(3000)]);
                totalTicks += Math.max(0, doneTick - tick0) + 1;

                const finalSess = await openBot(opts.botName);
                await dismissContinueDialogs(finalSess, () => true, 4);
                return { session: finalSess, totalTicks, swings, nonZeroDtSwings, nzLvlCount, nzWaitCount, nzSamples, timeoutSwings, recenterSwings };
            }

            if (!p0 || p0.worldZ < 3900) {
                recenterSwings++;
                if (!p0 || p0.worldZ < 3800) await pullArdougneLeverToWildy(sess, opts.shouldStop);
                await walkWaypoints(sess, [{ ...KEEP_SPECIALIST_POST, tol: 0 }], 30, opts.shouldStop, 'walk keep relog');
            } else if (d8({ x: p0.worldX, z: p0.worldZ }, KEEP_SPECIALIST_POST) > 0) {
                recenterSwings++;
                await walkWaypoints(sess, [{ ...KEEP_SPECIALIST_POST, tol: 0 }], 15, opts.shouldStop, 'recenter keep relog');
            }

            if (requiredWeaponId !== undefined && !sess.sdk.getEquipment().some(e => e.id === requiredWeaponId)) {
                await equipItemById(sess, requiredWeaponId, opts.shouldStop, `weapon ${requiredWeaponId}`);
            }
            if (opts.onPrepareSwing) {
                await opts.onPrepareSwing(sess);
            }

            const myCb = (sess.sdk.getState()?.player as { combatLevel?: number } | undefined)?.combatLevel;
            let target = rankKeepRelogTanks(sess.sdk.getState()?.nearbyPlayers ?? [], opts.tankNames, lastHitSeq, myCb)[0];
            if (!target) {
                await waitUntil(
                    sess,
                    st => rankKeepRelogTanks(st?.nearbyPlayers ?? [], opts.tankNames, lastHitSeq, (st?.player as { combatLevel?: number } | undefined)?.combatLevel).length > 0 || opts.shouldStop(),
                    { timeoutTicks: 40, idleMs: 60_000 },
                );
                const latest = sess.sdk.getState();
                target = rankKeepRelogTanks(latest?.nearbyPlayers ?? [], opts.tankNames, lastHitSeq, (latest?.player as { combatLevel?: number } | undefined)?.combatLevel)[0];
            }
            if (!target) {
                stopMonitors(true);
                await logoutSession(sess);
                const tOut = sess.tick();
                await closeWithin([sess], 5000);
                if (rec) await Promise.race([rec.flushed, Bun.sleep(3000)]);
                totalTicks += Math.max(0, tOut - tick0) + 1;
                continue;
            }

            const tWait = sess.tick() - tick0;
            const prayPts = sess.sdk.getState()?.prayers?.prayerPoints ?? 0;
            const prayBase = skillInfo(sess, 'Prayer').baseLevel;
            const styleCom = opts.styleForState
                ? opts.styleForState(sess)
                : opts.board === 'ranged'
                  ? null
                  : meleeStyleComponent(opts.board, meleeWeaponId, skillInfo(sess, 'Strength').baseLevel);
            lastHitSeq.set((target.name ?? '').toLowerCase(), swings + 1);
            const lowPrayerPot =
                useMeleePrayers && prayPts <= 2
                    ? sess.sdk.getInventory().find(i => (PRAYER_POT_IDS as readonly number[]).includes(i.id))
                    : undefined;
            if (lowPrayerPot) {
                const drinkOp = (lowPrayerPot.optionsWithIndex ?? []).find((o: any) => /drink/i.test(o.text ?? ''))?.opIndex ?? 1;
                void sess.direct({ type: 'useInventoryItem', slot: lowPrayerPot.slot, optionIndex: drinkOp, reason: 'SDK' });
            }
            if (useMeleePrayers && (prayPts > 0 || lowPrayerPot) && prayBase >= 31) {
                void sess.direct({ type: 'clickComponent', componentId: ultStrCom, reason: 'SDK' });
            }
            if (!lowPrayerPot && useMeleePrayers && prayPts > 0 && prayBase >= 34) {
                void sess.direct({ type: 'clickComponent', componentId: incRefCom, reason: 'SDK' });
            }
            if (styleCom !== null) void sess.direct({ type: 'clickComponent', componentId: styleCom, reason: 'SDK' });
            void sess.direct({ type: 'interactPlayer', playerIndex: target.index, optionIndex: 2, reason: 'SDK' });
            void sess.direct({ type: 'clickComponent', componentId: logoutCom, reason: 'SDK' });

            const endReason = await Promise.race([
                sess.ended.then(e => e.reason),
                waitTicks(sess, 4, { idleMs: 60_000 }).then(() => 'timeout'),
            ]);
            if (endReason === 'timeout') {
                timeoutSwings++;
                await logoutSession(sess);
            }
            const endTick = sess.tick();
            const postStat = skillInfo(sess, opts.skill);
            const postHp = skillInfo(sess, 'Hitpoints');
            const endDlg = sess.sdk.getDialog()?.isOpen ? 1 : 0;
            const deadAfter = posOf(sess)?.isDead === true;
            stopMonitors(swings < 3 || (swings + 1) % 100 === 0 || deadAfter || endReason === 'timeout');
            await closeWithin([sess], 5000);
            if (rec) await Promise.race([rec.flushed, Bun.sleep(3000)]);
            if (deadAfter) throw Error(`${opts.skill} relog PvP died during combat at swing ${swings}`);
            if (endReason !== 'timeout' && endReason !== 'logged-out') {
                throw Error(`${opts.skill} relog PvP unexpected session end: ${endReason}`);
            }
            swings++;
            const dt = Math.max(0, endTick - tick0);
            if (dt > 0) {
                nonZeroDtSwings++;
                if (postStat.baseLevel > curStat.baseLevel || postHp.baseLevel > curHp.baseLevel) nzLvlCount++;
                if (tWait > 0) nzWaitCount++;
                if (nzSamples.length < 8) {
                    const tx = target.x ?? target.worldX ?? 0;
                    const tz = target.z ?? target.worldZ ?? 0;
                    nzSamples.push(`${swings}:dt=${dt}:w=${tWait}:r=${endReason[0]}:dl=${endDlg}:lvl=${curStat.baseLevel}-${postStat.baseLevel}:hp=${curHp.baseLevel}-${postHp.baseLevel}:xp=${postStat.experience - curStat.experience}:t=${target.name}@${tx},${tz}`);
                }
            }
            const swingTicks = dt + 1;
            totalTicks += swingTicks;
            if (swings <= 3) {
                console.log(`PVP_RELOG_SAMPLE swing=${swings} dt=${endTick - tick0} swingTicks=${swingTicks} totalTicks=${totalTicks} xp=${curStat.experience} pray=${prayPts}`);
            }

            if (swings % 100 === 0) {
                console.log(`PVP_RELOG_PROGRESS tick=${totalTicks} ${opts.skill}=${curStat.baseLevel} xp=${curStat.experience} swings=${swings}`);
            }
        } catch (err) {
            stopMonitors(true);
            if (sess) {
                await logoutSession(sess).catch(() => {});
                await closeWithin([sess], 3000).catch(() => {});
            }
            if (rec) await Promise.race([rec.flushed, Bun.sleep(1000)]).catch(() => {});
            throw err;
        }
    }

    throw Error(`${opts.skill} relog PvP stopped/capped at totalTicks=${totalTicks} swings=${swings}`);
}

export type MeleeBoard = 'attack' | 'strength' | 'defence' | 'hitpoints';
export type MeleeSkill = 'Attack' | 'Strength' | 'Defence' | 'Hitpoints';
export const MELEE_BOARD_SKILL: Readonly<Record<MeleeBoard, MeleeSkill>> = {
    attack: 'Attack',
    strength: 'Strength',
    defence: 'Defence',
    hitpoints: 'Hitpoints',
};

/**
 * 'relog' logs out after each swing; 'normal' stays logged in and swings at the speed of the weapon.
 * A relog adds RELOG_PENALTY_TICKS (6) to each open board, so a relog swing costs 7 ticks: the speed of the Rune 2h
 * sword, and 3 ticks more than a scimitar swing.
 */
export type SwingMode = 'normal' | 'relog';
export function resolveSwingMode(weaponId: MeleeWeaponId, raw = process.env.SWING_MODE): SwingMode {
    const mode = raw?.trim();
    if (!mode) return weaponId === DEFAULT_MELEE_WEAPON_ID ? 'relog' : 'normal';
    if (mode === 'normal' || mode === 'relog') return mode;
    throw Error(`invalid SWING_MODE=${raw} (expected normal|relog)`);
}

/** The boards that the same account trains after its first one, from NEXT_BOARDS (for example `defence,hitpoints`). */
export function resolveNextBoards(first: MeleeBoard, raw = process.env.NEXT_BOARDS): MeleeBoard[] {
    const boards = (raw ?? '').split(',').map(b => b.trim()).filter(Boolean);
    for (const [i, b] of boards.entries()) {
        if (!(b in MELEE_BOARD_SKILL)) throw Error(`invalid NEXT_BOARDS=${raw}: unknown board ${b}`);
        if (b === first || boards.indexOf(b) !== i) throw Error(`invalid NEXT_BOARDS=${raw}: ${b} is there twice`);
    }
    return boards as MeleeBoard[];
}

/**
 * All boards of one account in the order that it trains them: FIRST_BOARDS, its own board, then NEXT_BOARDS. The own
 * board is the one that the launch gate checks. Its rehearsal ends with the run, so a run of several boards has its last
 * board as its own one.
 */
export function resolveBoardOrder(own: MeleeBoard, env: Readonly<Record<string, string | undefined>> = process.env): MeleeBoard[] {
    const first = resolveNextBoards(own, env.FIRST_BOARDS ?? '');
    const next = resolveNextBoards(own, env.NEXT_BOARDS ?? '');
    const twice = next.find(b => first.includes(b));
    if (twice) throw Error(`${twice} is in FIRST_BOARDS and in NEXT_BOARDS`);
    return [...first, own, ...next];
}

/** False for a run with SWING_POTIONS=0: no tank brings potions. The end of each duel still refills the prayer points. */
export function resolveSwingPotions(raw = process.env.SWING_POTIONS): boolean {
    if (raw === undefined || raw === '' || raw === '1') return true;
    if (raw === '0') return false;
    throw Error(`SWING_POTIONS must be 0 or 1, got ${raw}`);
}

export const SUPER_ATTACK_IDS = [2436, 145, 147, 149] as const;
export const SUPER_STRENGTH_IDS = [2440, 157, 159, 161] as const;
const VIAL_ID = 229;

/** Potions that a tank trades to the specialist at the Keep: 1,088 prayer points and 12 doses of each super potion. */
export const KEEP_POTION_KIT: readonly KitSpecItem[] = [
    { id: 2434, name: 'Prayer potion(4)', count: 16, stackable: false },
    { id: 2440, name: 'Super strength(4)', count: 3, stackable: false },
    { id: 2436, name: 'Super attack(4)', count: 3, stackable: false },
] as const;
/** Two 15% prayers use 0.4 points a tick, so one kit lasts about 2,700 ticks. The tank brings the next one before. */
export const KEEP_REFILL_TICKS = 2_000;

/** The levels that a super potion adds (consume_effects: 5 + 15% of the base level). */
export const superBoost = (base: number): number => 5 + Math.floor((base * 15) / 100);

export interface SwingUpkeepInput {
    readonly prayerPoints: number;
    readonly prayerBase: number;
    readonly strength: { readonly level: number; readonly baseLevel: number };
    readonly attack: { readonly level: number; readonly baseLevel: number };
    readonly active: ReadonlySet<number>;
    readonly inventory: readonly { id: number; slot: number }[];
    /** The end of a duel takes the boost away, so a dose in the middle of one pays for less than its price. */
    readonly oneDosePerDuel?: boolean;
    /** The tank has Defence 1 (SWING_TANKS.duel): 97.2% of the swings hit with no attack prayer and 97.5% with it, so the points go to strength. */
    readonly noAttackPrayer?: boolean;
}

/** What to drink, drop and switch on in this tick. A potion has no delay, but it ends the attack: click again after it. */
export function planSwingUpkeep(i: SwingUpkeepInput): { drinkSlot: number | null; prayers: number[]; dropSlot: number | null } {
    // The lowest dose first empties a slot sooner.
    const lowest = (ids: readonly number[]) => {
        for (let n = ids.length - 1; n >= 0; n--) {
            const item = i.inventory.find(it => it.id === ids[n]);
            if (item) return item.slot;
        }
        return null;
    };
    const faded = (s: { level: number; baseLevel: number }) => s.level - s.baseLevel <= (i.oneDosePerDuel ? Math.floor(superBoost(s.baseLevel) / 2) : superBoost(s.baseLevel) - 2);
    let drinkSlot: number | null = null;
    if (i.prayerBase >= 31 && i.prayerPoints <= 12) drinkSlot = lowest(PRAYER_POT_IDS);
    if (drinkSlot === null && faded(i.strength)) drinkSlot = lowest(SUPER_STRENGTH_IDS);
    if (drinkSlot === null && faded(i.attack)) drinkSlot = lowest(SUPER_ATTACK_IDS);
    const prayers: number[] = [];
    if (i.prayerPoints > 0) {
        if (i.prayerBase >= 31 && !i.active.has(ULTIMATE_STRENGTH_INDEX)) prayers.push(ULTIMATE_STRENGTH_INDEX);
        if (!i.noAttackPrayer && i.prayerBase >= 34 && !i.active.has(INCREDIBLE_REFLEXES_INDEX)) prayers.push(INCREDIBLE_REFLEXES_INDEX);
    }
    return { drinkSlot, prayers, dropSlot: drinkSlot === null ? lowest([VIAL_ID]) : null };
}

/** The attack style for normal swings. The style stays on between boards, so each board needs its own click. */
export function normalSwingStyle(board: MeleeBoard, weaponId: MeleeWeaponId, strengthBaseLevel: number): number {
    // Each style gives the same Hitpoints XP for one point of damage, and the aggressive one has the highest hit.
    if (weaponId === WHIP_MELEE_WEAPON_ID) return meleeStyleComponent(board, weaponId, strengthBaseLevel) ?? componentId('combat_whip:whip0');
    return meleeStyleComponent(board === 'hitpoints' ? 'strength' : board, weaponId, strengthBaseLevel) ??
        componentId(weaponId === SCIMITAR_MELEE_WEAPON_ID ? 'combat_hacksword:hack0' : 'combat_heavysword:heavy0');
}

/** Keeps the present tank while it can take swings: a change to a tank that is not adjacent costs steps. */
export function stickyTank<T extends { name?: string }>(ranked: readonly T[], current: string | null): T | undefined {
    return ranked.find(t => (t.name ?? '').toLowerCase() === current) ?? ranked[0];
}

/** Players near the Keep post that are not ours and can attack this account there. */
export function keepStrangers<T extends { name?: string; combatLevel?: number; x?: number; z?: number; worldX?: number; worldZ?: number }>(
    players: readonly T[],
    ownedNames: readonly string[],
    myCombatLevel: number | undefined,
    radius = 12,
): T[] {
    const owned = new Set(ownedNames.map(n => n.toLowerCase()));
    return players.filter(p => {
        if (owned.has((p.name ?? '').toLowerCase()) || isProtectedIronmanName(p.name)) return false;
        const at = { x: p.x ?? p.worldX ?? 0, z: p.z ?? p.worldZ ?? 0 };
        if (at.z < 3900 || d8(at, KEEP_SPECIALIST_POST) > radius) return false;
        return myCombatLevel === undefined || p.combatLevel === undefined || Math.abs(p.combatLevel - myCombatLevel) <= 51;
    });
}

/** The strangers that have the specialist as their target: a player faces the one that it attacks from its first click. */
export function facing<T extends { index: number }>(strangers: readonly T[], client: unknown, targetIndex: number): T[] {
    const players = (client as { players?: ({ faceEntity?: number } | null | undefined)[] } | undefined)?.players;
    return strangers.filter(p => (players?.[p.index]?.faceEntity ?? -1) === 32768 + targetIndex);
}

/**
 * When the specialist leaves through the lever while a stranger attacks it. The session floor (hp-floor.ts) eats while
 * there is food. Without food it blocks the lever and walks, and the walk leaves the Keep and its tanks.
 */
export const leavesForStranger = (i: { hp: number; food: number }): boolean => i.food <= 1 || i.hp <= 30;

/** Ticks that swings lost: a tank is hit on multiples of the weapon speed, so the rest of a gap is a delay. */
export const lostSwingTicks = (gap: number, attackRate: number): number => (gap > 0 ? gap % attackRate : 0);

/**
 * The slots to drop so that a potion kit of `need` slots fits: first what is no potion, then the open super potions, then
 * the open prayer potions, then the full ones, and food last. Without the room the tank keeps the kit, and the prayers run out.
 */
export function handoverDrops(inventory: readonly { id: number; slot: number }[], need: number): number[] {
    const excess = inventory.length + need - 28;
    if (excess <= 0) return [];
    const supers: readonly number[] = [...SUPER_ATTACK_IDS, ...SUPER_STRENGTH_IDS];
    const prayer: readonly number[] = PRAYER_POT_IDS;
    const rank = (id: number) =>
        supers.includes(id) ? (id === SUPER_ATTACK_IDS[0] || id === SUPER_STRENGTH_IDS[0] ? 3 : 1)
            : prayer.includes(id) ? (id === PRAYER_POT_IDS[0] ? 4 : 2)
                : TANK_FOOD_ITEMS.some(f => f.id === id) ? 5
                    : 0;
    return [...inventory].sort((a, b) => rank(a.id) - rank(b.id)).slice(0, excess).map(i => i.slot);
}

/** A drink shows in the state one tick later, so the same kind is not taken twice in a row. */
export const DRINK_GAP_TICKS = 3;

/** True when `name` asked for a trade in the last `within` ticks. */
export function tradeAsked(s: Session, name: string, within = 4): boolean {
    const re = exactNameRe(name);
    const now = s.tick();
    return ((s.sdk.getState()?.gameMessages ?? []) as { text?: string; sender?: string; tick?: number }[]).some(
        m => /wishes to trade/i.test(m.text ?? '') && re.test(m.sender ?? '') && now - (m.tick ?? -99) <= within,
    );
}

/**
 * Where the swings happen. The Keep is Wilderness: other players can attack there, and the level gap limits the tanks.
 * In a duel at the Duel Arena only the opponent can attack, at each combat level. A duel gives the same XP
 * (pvp_combat.rs2), a death in it costs no item (duel_arena_finish.rs2), and its end restores all stats and prayer points.
 */
export type SwingPlace = 'keep' | 'duel';

export function resolveSwingPlace(raw = process.env.SWING_PLACE): SwingPlace {
    if (raw === undefined || raw === '' || raw === 'keep') return 'keep';
    if (raw === 'duel') return 'duel';
    throw Error(`SWING_PLACE must be keep or duel, got ${raw}`);
}

/** Landing tile of the ring of dueling, and the tile between the bank chest and the place where a duel ends. */
export const DUEL_RING_LAND = { x: 3315, z: 3235, level: 0 } as const;
export const DUEL_MEET = { x: 3376, z: 3269, level: 0 } as const;
/** The walk from the landing of the ring to DUEL_MEET has no door, so it needs no planner: a first plan holds the tick for about 0.7 s. */
export const DUEL_RING_WALK = [
    { x: 3324, z: 3250, tol: 2 }, { x: 3328, z: 3265, tol: 2 }, { x: 3350, z: 3265, tol: 2 }, { x: DUEL_MEET.x, z: DUEL_MEET.z, tol: 0 },
] as const;
/**
 * The tanks wait in the middle of the zone where a duel ends (x 3355..3379, z 3267..3279 in duel_arena_finish.rs2). Each
 * tile of the zone is in view from here, so the specialist can challenge the next tank in the tick that it lands.
 */
export const DUEL_TANK_SPOT = { x: 3367, z: 3270, level: 0 } as const;

// duelarena.dbrow: the six pits, then the zone in which players can challenge.
const DUEL_PITS: readonly (readonly [number, number, number, number])[] = [
    [3333, 3244, 3357, 3258], [3364, 3225, 3388, 3239], [3333, 3206, 3357, 3220],
    [3364, 3244, 3388, 3258], [3333, 3225, 3357, 3239], [3364, 3206, 3388, 3220],
];
type WorldPos = { readonly worldX: number; readonly worldZ: number; readonly level?: number } | null | undefined;
export const inDuelPit = (p: WorldPos): boolean =>
    !!p && (p.level ?? 0) === 0 && DUEL_PITS.some(([x0, z0, x1, z1]) => p.worldX >= x0 && p.worldX <= x1 && p.worldZ >= z0 && p.worldZ <= z1);
export const inDuelLobby = (p: WorldPos): boolean =>
    !!p && (p.level ?? 0) === 0 && p.worldX >= 3328 && p.worldX <= 3393 && p.worldZ >= 3203 && p.worldZ <= 3325 && !inDuelPit(p);

const duelUi = () => ({
    options: componentId('duel_select_type'),
    rule: componentId('duel_select_type:no_movement'),
    accept: componentId('duel_select_type:accept'),
    confirm: componentId('duel_confirm'),
    confirmAccept: componentId('duel_confirm:accept'),
    // The potions and the food come through these windows, so they stay open.
    keepOpen: [componentId('trademain'), componentId('tradeconfirm'), componentId('bank_main')] as readonly number[],
});

/**
 * One tick of the duel windows. The stake stays empty. The specialist (`lead`) sets No Movement once, because a second
 * click clears it: the server then puts the two players side by side. A change of the rules clears both accepts, so
 * each side accepts again in each tick.
 */
export function duelWindowClicks(modal: number, lead: boolean, ruleSet: boolean, ui = duelUi()): { clicks: number[]; close: boolean; ruleSet: boolean } {
    if (modal === ui.options) return { clicks: [...(lead && !ruleSet ? [ui.rule] : []), ui.accept], close: false, ruleSet: lead };
    if (modal === ui.confirm) return { clicks: [ui.confirmAccept], close: false, ruleSet };
    return { clicks: [], close: modal > 0 && !ui.keepOpen.includes(modal), ruleSet: false };
}

/** The tank to challenge: one that asked for a duel, before one that is only in view, and the last loser at the end. */
export function pickDuelTank<T extends { name?: string }>(inView: readonly T[], tankNames: readonly string[], asked: ReadonlySet<string>, last: string | null): T | undefined {
    const key = (q: T) => (q.name ?? '').toLowerCase();
    const names = new Set(tankNames.map(n => n.toLowerCase()));
    const rank = (q: T) => (asked.has(key(q)) ? 0 : 2) + (key(q) === last ? 1 : 0);
    return inView.filter(q => names.has(key(q))).sort((a, b) => rank(a) - rank(b))[0];
}

/** Names of the players that asked for a duel in the last `within` ticks, in lower case. */
function duelAsked(s: Session, within = 6): Set<string> {
    const now = s.tick();
    const out = new Set<string>();
    for (const m of (s.sdk.getState()?.gameMessages ?? []) as { text?: string; sender?: string; tick?: number }[]) {
        if (/duel/i.test(m.text ?? '') && m.sender && now - (m.tick ?? -99) <= within) out.add(m.sender.replace(/_/g, ' ').toLowerCase());
    }
    return out;
}

/** Sends the clicks for an open duel window. False when no window is open. */
function stepDuelWindow(s: Session, w: { ruleSet: boolean }, lead: boolean): boolean {
    const modal = (s.sdk.getState() as { modalInterface?: number } | null | undefined)?.modalInterface ?? -1;
    const plan = duelWindowClicks(modal, lead, w.ruleSet);
    w.ruleSet = plan.ruleSet;
    for (const id of plan.clicks) void s.direct({ type: 'clickComponent', componentId: id, reason: 'SDK' });
    if (plan.close) void s.direct({ type: 'closeModal', reason: 'SDK' });
    return plan.clicks.length > 0;
}

/** Goes to the meeting tile, with the ring of dueling (worn or in the pack) when the account is far away. */
export async function goToDuelLobby(s: Session, stop: StopFn): Promise<void> {
    if (inDuelLobby(posOf(s))) return;
    const p = posOf(s);
    const isRing = (i: { id: number }) => (DUELING_RING_IDS as readonly number[]).includes(i.id);
    if (p && d8({ x: p.worldX, z: p.worldZ }, DUEL_RING_LAND) > 80) {
        const worn = s.sdk.getEquipment().find(isRing);
        if (!s.sdk.getInventory().some(isRing) && worn) {
            await s.bot.unequipItem(worn);
            await waitUntil(s, () => s.sdk.getInventory().some(isRing) || stop(), { timeoutTicks: 6 });
        }
        if (s.sdk.getInventory().some(isRing)) await rubRingOfDueling(s, /duel arena/i, DUEL_RING_LAND, stop);
    }
    const landed = posOf(s);
    if (landed && landed.level === 0 && d8({ x: landed.worldX, z: landed.worldZ }, DUEL_RING_LAND) <= 2) {
        const walked = await walkPath(await sessionWalker(s), DUEL_RING_WALK.map(q => ({ ...q })), { maxTicks: 120, stop });
        if (walked.ok && inDuelLobby(posOf(s))) return;
    }
    const r = await goTo(s, await getWorld(), { ...DUEL_MEET }, accountOf(s), { planBudgetMs: 60_000, legTimeoutTicks: 240 });
    if (!r.ok && !inDuelLobby(posOf(s))) throw Error(`walk to the Duel Arena failed: ${r.detail}`);
}

export const DUEL_ENTRY_LIMIT = 300;
/** How long the specialist waits in the lobby for new potions when it has at most one dose of super strength. */
export const DUEL_KIT_WAIT = 40;

/** True while the specialist holds back a duel for the potions of the tank. A run without potions never waits. */
export const waitsForDuelKit = (i: { potions: boolean; waited: number; doses: number }): boolean =>
    i.potions && i.waited < DUEL_KIT_WAIT && i.doses <= 1;

export const strengthDoses = (inventory: readonly { id: number }[]): number =>
    inventory.reduce((n, i) => { const at = (SUPER_STRENGTH_IDS as readonly number[]).indexOf(i.id); return at < 0 ? n : n + 4 - at; }, 0);

/** A duel ends on a random tile, up to 26 tiles from the chest, and a player is in view only at 15 tiles or less. */
function walkToDuelMeet(s: Session, to: { x: number; z: number }): void {
    const p = posOf(s);
    if (p && d8({ x: p.worldX, z: p.worldZ }, to) > 0) void s.direct({ type: 'walkTo', x: to.x, z: to.z, running: true, reason: 'SDK' });
}

/** Starts a duel without a stake against one of the tanks. Gives the name of the tank when both stand in the pit. */
async function enterDuel(s: Session, o: { tankNames: readonly string[]; last: string | null; potions: boolean; takeKit: () => Promise<boolean>; stop: StopFn }): Promise<string | null> {
    const began = s.tick();
    const w = { ruleSet: false };
    let opponent: string | null = null;
    let lastAsk = -9;
    while (!o.stop()) {
        const p = posOf(s);
        if (p && !p.isDead && inDuelPit(p)) return opponent;
        if (s.tick() - began > DUEL_ENTRY_LIMIT) throw Error(`no duel with ${o.tankNames.join(', ')} in ${DUEL_ENTRY_LIMIT} ticks`);
        if (p && !p.isDead) {
            if (!inDuelLobby(p)) { await goToDuelLobby(s, o.stop); continue; }
            if (!stepDuelWindow(s, w, true)) {
                if (activeContinueDialog(s)) void s.sdk.sendClickDialog(0);
                if (await o.takeKit()) continue;
                const waitsForKit = waitsForDuelKit({ potions: o.potions, waited: s.tick() - began, doses: strengthDoses(s.sdk.getInventory()) });
                const tank = waitsForKit ? undefined : pickDuelTank(s.sdk.getState()?.nearbyPlayers ?? [], o.tankNames, duelAsked(s), o.last);
                if (tank && tank.x === p.worldX && tank.z === p.worldZ && s.tick() - lastAsk >= 2) {
                    lastAsk = s.tick();
                    void s.direct({ type: 'walkTo', x: p.worldX - 1, z: p.worldZ, running: false, reason: 'SDK' });
                } else if (tank && s.tick() - lastAsk >= 2) {
                    lastAsk = s.tick();
                    opponent = (tank.name ?? '').toLowerCase();
                    void s.direct({ type: 'interactPlayer', playerIndex: tank.index, optionIndex: 1, reason: 'SDK' });
                } else if (!tank && s.tick() - lastAsk >= 3) {
                    lastAsk = s.tick();
                    walkToDuelMeet(s, DUEL_MEET);
                }
            }
        }
        await waitTicks(s, 1);
    }
    return null;
}

/** Potions for the duels: each end of a duel refills the prayer points, and each start needs one dose of both super potions. */
export const DUEL_POTION_KIT: readonly KitSpecItem[] = [
    { id: 2434, name: 'Prayer potion(4)', count: 12, stackable: false },
    { id: 2440, name: 'Super strength(4)', count: 6, stackable: false },
    { id: 2436, name: 'Super attack(4)', count: 6, stackable: false },
] as const;
export const DUEL_REFILL_TICKS = 4_000;

/** The most swing ticks that one board took in the matched runs of each place. */
const BOARD_SWING_TICKS: Readonly<Record<SwingPlace, Readonly<Record<MeleeBoard, number>>>> = {
    keep: { attack: 2_150, strength: 2_150, defence: 3_250, hitpoints: 4_300 },
    duel: { attack: 2_300, strength: 2_300, defence: 3_500, hitpoints: 4_600 },
};
/** Potion kits that the potion tank must own for the boards. */
export const swingKitsNeeded = (boards: readonly MeleeBoard[], place: SwingPlace): number =>
    Math.ceil(boards.reduce((sum, b) => sum + BOARD_SWING_TICKS[place][b], 0) / (place === 'duel' ? DUEL_REFILL_TICKS : KEEP_REFILL_TICKS));

/** The tanks that the matched runs proved for each place. `food` is the number of sharks for each tank. */
/** Defence with the whip ends in 4,198 to 4,470 ticks against two tanks with 79 Hitpoints (limit 6,855). Ranged needs the
 *  83 of SWING_TANKS: with 79 it ends in 4,395 to 4,458 ticks (limit 4,391). */
export const DEFENCE_DUEL_TANK_HITPOINTS = 79;
export const SWING_TANKS: Readonly<Record<SwingPlace, { count: number; minHitpoints: number; maxDefence: number; food: number }>> = {
    keep: { count: 3, minHitpoints: 99, maxDefence: 40, food: 450 },
    duel: { count: 2, minHitpoints: 83, maxDefence: 1, food: 800 },
};

/** The place in the list of tanks of the one that trades the potions, when the supplier is no tank. */
export const POTION_TANK = 1;
/** The account that trades the potions: the supplier when it is a tank too, else the second tank. */
export function potionCarrier(supplierName: string, tankNames: readonly string[]): string {
    const supplierIsTank = tankNames.some(t => t.toLowerCase() === supplierName.toLowerCase());
    return supplierIsTank ? supplierName : tankNames[POTION_TANK] ?? tankNames[0] ?? supplierName;
}

/**
 * The stop of a session that duels. The server refuses a logout in the pit, for up to 6,000 ticks when nobody hits. So a
 * stop first waits for the end of the duel, at most STOP_HOLD_TICKS, and the logout comes from the lobby.
 */
export function stopAfterDuel(now: () => number, inPit: () => boolean, stop: () => boolean): StopFn {
    let asked = -1;
    let over = false;
    return () => {
        if (over) return true;
        if (!stop()) { asked = -1; return false; }
        if (!inPit()) {
            if (asked >= 0) console.log(`DUEL_STOP_WAIT ticks=${now() - asked}`);
            return over = true;
        }
        if (asked < 0) asked = now();
        return over = now() - asked >= STOP_HOLD_TICKS;
    };
}

/** A tank leaves when the specialist is out of view for this long after its first duel. A duel lasts about 200 ticks. */
export const DUEL_ABSENT_LIMIT = 1_000;

export const potionKitOf = (place: SwingPlace): readonly KitSpecItem[] => (place === 'duel' ? DUEL_POTION_KIT : KEEP_POTION_KIT);

/** The tank at the Duel Arena: fills its pack at the chest, takes the challenge, eats in the pit, and loses when the food is gone. */
/** What a tank knows after a new login: the ticks since it traded the potions. */
export interface TankMemo { sinceHandover?: number }

async function runDuelTankLoop(s: Session, o: { specialistName: string; keepKit: readonly KitSpecItem[]; stop: StopFn; t0: number; memo?: TankMemo }): Promise<void> {
    // The death in the pit is planned: it costs no item and ends the duel.
    hpFloorOf(s)?.configure({ plannedLowHp: () => inDuelPit(posOf(s)) });
    const peer = exactNameRe(o.specialistName);
    const w = { ruleSet: false };
    const foods = TANK_FOOD_ITEMS.map(f => f.id) as readonly number[];
    const food = () => foods.reduce((n, id) => n + countById(s.sdk.getInventory(), id), 0);
    const kitSlots = kitSlotTotal(o.keepKit);
    const holdsKit = () => kitSlots > 0 && o.keepKit.every(k => countById(s.sdk.getInventory(), k.id) >= k.count);
    let lastHandover = s.tick() - (o.memo?.sinceHandover ?? DUEL_REFILL_TICKS);
    let lastEat = -9;
    let lastAsk = -9;
    let duels = 0;
    let inPit = false;
    let lastSeen = -1;
    const stop = stopAfterDuel(() => s.tick(), () => inDuelPit(posOf(s)), o.stop);
    while (!stop()) {
        if (o.memo) o.memo.sinceHandover = s.tick() - lastHandover;
        const p = posOf(s);
        if (!p || p.isDead) { await waitTicks(s, 1); continue; }
        if (inDuelPit(p)) {
            if (!inPit) duels++;
            inPit = true;
            lastSeen = s.tick();
            const hp = skillInfo(s, 'Hitpoints').level;
            // After a stop the tank eats no more, so the duel ends soon.
            const bite = !o.stop() && hp > 0 && hp <= 77 && s.tick() - lastEat >= 3 ? s.sdk.getInventory().find(i => foods.includes(i.id)) : undefined;
            if (bite) {
                lastEat = s.tick();
                void s.direct({ type: 'useInventoryItem', slot: bite.slot, optionIndex: 1, reason: 'SDK' });
            }
            await waitTicks(s, 1);
            continue;
        }
        inPit = false;
        if (lastSeen >= 0 && s.tick() - lastSeen > DUEL_ABSENT_LIMIT) {
            console.log(`TANK_ALONE name=${s.name} ticks=${s.tick() - lastSeen}`);
            return;
        }
        if (!inDuelLobby(p)) {
            await goToDuelLobby(s, o.stop);
            await setAutoRetaliate(s, false);
            continue;
        }
        if (stepDuelWindow(s, w, false)) { await waitTicks(s, 1); continue; }
        if (activeContinueDialog(s)) void s.sdk.sendClickDialog(0);
        const wantKit = kitSlots > 0 && s.tick() - lastHandover >= DUEL_REFILL_TICKS;
        if (wantKit ? !holdsKit() : food() < 24) {
            const out = s.tick();
            // A loser can land out of reach of the chest.
            await moveToTile(s, DUEL_MEET, 5, o.stop, 'duel arena chest');
            const opened = await openBankOrChest(s as unknown as Parameters<typeof openBankOrChest>[0], 20);
            if (!opened.success) { console.log(`DUEL_BANK ${opened.message ?? 'not open'}`); await waitTicks(s, 1); continue; }
            await depositIds(s, [...new Set(s.sdk.getInventory().map(i => i.id).filter(id => !foods.includes(id)))], o.stop);
            const banked = s.sdk.getState()?.bank?.items ?? [];
            const kit = wantKit && o.keepKit.every(k => countById(banked, k.id) + countById(s.sdk.getInventory(), k.id) >= k.count);
            if (wantKit && !kit) {
                // All potions are traded: this tank only fights now.
                lastHandover = s.tick();
                console.log(`TANK_NO_POTIONS name=${s.name}`);
            }
            await withdrawTankPack(s, kit ? o.keepKit : [], o.stop);
            await closeBankClean(s, o.stop);
            console.log(`TANK_TRIP name=${s.name} ticks=${s.tick() - out} potions=${kit ? 1 : 0} food=${food()} duels=${duels}`);
            continue;
        }
        const specialist = (s.sdk.getState()?.nearbyPlayers ?? []).find(q => peer.test(q.name ?? '') && inDuelLobby({ worldX: q.x, worldZ: q.z }));
        if (wantKit && s.sdk.getTradeState().isOpen) {
            const served = await s.bot.serveTrades({
                from: peer, give: o.keepKit.map(k => ({ item: exactNameRe(k.name), amount: k.count })), accept: offer => offer.length === 0,
                maxTrades: 1, tradeTimeout: 15_000, timeout: 15_000, until: o.stop,
            });
            if (served.trades.some(t => t.success)) {
                lastHandover = s.tick();
                console.log(`TANK_HANDOVER name=${s.name} tick=${s.tick() - o.t0}`);
            }
            continue;
        }
        if (specialist && lastSeen >= 0) lastSeen = s.tick();
        if (specialist && s.tick() - lastAsk >= 2) {
            lastAsk = s.tick();
            void s.direct({ type: 'interactPlayer', playerIndex: specialist.index, optionIndex: wantKit ? 4 : 1, reason: 'SDK' });
        } else if (!specialist && s.tick() - lastAsk >= 3) {
            lastAsk = s.tick();
            walkToDuelMeet(s, DUEL_TANK_SPOT);
        }
        await waitTicks(s, 1);
    }
}

export interface SwingReport {
    readonly skill: MeleeSkill | 'Ranged';
    ticks: number;
    xp: number;
    /** Ticks with no tank at the post. */
    noTank: number;
    tankChanges: number;
    handovers: number;
    handoverTicks: number;
    /** Trips out through the lever because a stranger hit this account. */
    escapes: number;
    escapeTicks: number;
    /** Duels at the Duel Arena, and the ticks from the end of one to the first tick in the next pit. */
    duels: number;
    entryTicks: number;
    doses: number;
    /** Ticks by which the hits came later than the weapon speed allows. */
    lostTicks: number;
    /** Lowest Hitpoints in the stage. */
    lowHp: number;
}

/** The stop of a duel stage, and the swings after its last level until the last duel ends: nobody can log out in a pit. */
export function duelStage(s: Session, stop: StopFn): StopFn {
    return stopAfterDuel(() => s.tick(), () => inDuelPit(posOf(s)), () => stop() || stopAsked(s));
}

/** Trains one skill on the owned tanks, at the Keep or in duels, with normal swings, in the session that it gets. No relog. */
export async function runWildyPvpSwings(
    s: Session,
    opts: ({ board: MeleeBoard; weaponId: MeleeWeaponId } | {
        board: 'ranged';
        /** Ticks between two shots. */
        attackRate: number;
        /** The rapid style of the bows. */
        styleIndex: number;
        /** Puts on the bow of the level or drinks. True when it sent an action, which ends the attack. `quiet` is false right before a shot. */
        prepare: (s: Session, quiet: boolean) => boolean;
    }) & {
        targetLevel: number;
        tankNames: readonly string[];
        /** The tank that brings the potion kit of the place. */
        supplierName: string;
        place?: SwingPlace;
        shouldStop: () => boolean;
        /** Our other accounts: they are not strangers. */
        ownedNames?: readonly string[];
        /** Ends the stage earlier, for a measurement. */
        until?: (r: SwingReport) => boolean;
    },
): Promise<SwingReport> {
    const bow = opts.board === 'ranged' ? opts : null, melee = opts.board === 'ranged' ? null : opts;
    const skill = melee ? MELEE_BOARD_SKILL[melee.board] : 'Ranged' as const;
    const start = s.tick();
    const xp0 = skillInfo(s, skill).experience;
    const r: SwingReport = { skill, ticks: 0, xp: 0, noTank: 0, tankChanges: 0, handovers: 0, handoverTicks: 0, escapes: 0, escapeTicks: 0, duels: 0, entryTicks: 0, doses: 0, lostTicks: 0, lowHp: 99 };
    const attackRate = bow ? bow.attackRate : melee!.weaponId === DEFAULT_MELEE_WEAPON_ID ? 7 : 4;
    const owned = [...opts.tankNames, opts.supplierName, s.name, ...(opts.ownedNames ?? [])];
    let lastDrink = -99;
    let lastXp = xp0;
    let lastXpTick: number | null = null;
    let current: string | null = null;
    let lastClick = -99;
    let lastHp = skillInfo(s, 'Hitpoints').level;
    let lastLog = start;
    let xpAtLog = xp0;
    const duel = opts.place === 'duel';
    const potionKit = potionKitOf(opts.place ?? 'keep');
    let lastTank: string | null = null;
    let entry = 0;
    let pitAt = 0;
    // Takes the potions when the supplier asks for the trade. True when it used ticks.
    const takeKit = async (): Promise<boolean> => {
        if (!tradeAsked(s, opts.supplierName)) return false;
        const at = s.tick();
        console.log(`SWING_HANDOVER_ASKED tick=${at - start}`);
        try {
            const drops = handoverDrops(s.sdk.getInventory(), kitSlotTotal(potionKit));
            for (const slot of drops) void s.direct({ type: 'dropItem', slot, reason: 'SDK' });
            if (drops.length > 0) await waitTicks(s, 1);
            await receiveSupplyKit(s, opts.supplierName, potionKit, opts.shouldStop, { skipWalk: true, timeoutTicks: 40 });
            r.handovers++;
        } catch (e) {
            console.log(`SWING_HANDOVER_FAILED ${String(e)}`);
        }
        r.handoverTicks += s.tick() - at;
        lastXpTick = null;
        lastClick = -99;
        return true;
    };

    await setAutoRetaliate(s, false);
    let style = -1;
    if (melee) {
        await equipItemById(s, melee.weaponId, opts.shouldStop, meleeWeaponName(melee.weaponId));
        style = normalSwingStyle(melee.board, melee.weaponId, skillInfo(s, 'Strength').baseLevel);
        await s.direct({ type: 'clickComponent', componentId: style, reason: 'SDK' });
    }

    while (!opts.shouldStop()) {
        const now = s.tick();
        const stat = skillInfo(s, skill);
        r.ticks = now - start;
        r.xp = stat.experience - xp0;
        if (stat.baseLevel >= opts.targetLevel || opts.until?.(r)) return r;
        const p = posOf(s);
        if (!p) { await waitTicks(s, 1); continue; }
        if (p.isDead) throw Error(`${skill} swings: died at the Keep after ${r.ticks} ticks`);
        if (now - lastLog >= 200) {
            console.log(`SWING_PROGRESS tick=${r.ticks} ${skill}=${stat.baseLevel} xp=${stat.experience} rate=${Math.round((stat.experience - xpAtLog) / (now - lastLog))} pray=${s.sdk.getState()?.prayers?.prayerPoints ?? 0} noTank=${r.noTank}`);
            lastLog = now;
            xpAtLog = stat.experience;
        }

        const players = s.sdk.getState()?.nearbyPlayers ?? [];
        // The next board can start in the middle of a duel.
        if (duel && current === null && inDuelPit(p)) current = pickDuelTank(players.filter(q => inDuelPit({ worldX: q.x, worldZ: q.z })), opts.tankNames, new Set(), null)?.name?.toLowerCase() ?? null;
        const myCb = (s.sdk.getState()?.player as { combatLevel?: number } | undefined)?.combatLevel;
        const hp = skillInfo(s, 'Hitpoints').level;
        // An idle tank attacks a stranger who attacks this account, and the single-way zone stops his next hits
        // (runCompanionRole). It does not always come in time.
        const strangers = duel ? [] : keepStrangers(players, owned, myCb);
        const underAttack = strangers.length > 0
            && (hp < lastHp || facing(strangers, s.client, (s.client as { selfSlot?: number } | undefined)?.selfSlot ?? -99999).length > 0);
        const food = countById(s.sdk.getInventory(), 385) + countById(s.sdk.getInventory(), 391);
        lastHp = hp;
        r.lowHp = Math.min(r.lowHp, hp);
        if (stat.experience > lastXp) {
            if (duel && lastXpTick === null) console.log(`DUEL_START n=${r.duels} tank=${current} entry=${entry} firstHit=${now - pitAt} hpXp=${skillInfo(s, 'Hitpoints').experience}`);
            if (lastXpTick !== null && current !== null) r.lostTicks += lostSwingTicks(now - lastXpTick, attackRate);
            lastXpTick = now;
            lastXp = stat.experience;
        }
        if (underAttack && leavesForStranger({ hp, food }) && p.worldZ >= 3900) {
            r.escapes++;
            console.log(`SWING_ESCAPE tick=${r.ticks} hp=${hp}`);
            if (await leaveKeepByLever(s, opts.shouldStop)) await waitTicks(s, 15 * 2 ** Math.min(r.escapes - 1, 3));
            lastXpTick = null;
            r.escapeTicks += s.tick() - now;
            current = null;
            continue;
        }
        if (duel) {
            if (!inDuelPit(p)) {
                current = null;
                const tank = await enterDuel(s, { tankNames: opts.tankNames, last: lastTank, potions: !bow && resolveSwingPotions(), takeKit, stop: opts.shouldStop });
                entry = s.tick() - now;
                pitAt = s.tick();
                r.entryTicks += entry;
                r.duels++;
                lastTank = current = tank;
                lastXpTick = null;
                lastClick = -99;
                continue;
            }
        } else if (p.worldZ < 3800) {
            await pullArdougneLeverToWildy(s, opts.shouldStop);
            if (r.escapes > 0) r.escapeTicks += s.tick() - now;
            continue;
        }
        if (!duel && d8({ x: p.worldX, z: p.worldZ }, KEEP_SPECIALIST_POST) > 0) {
            await walkWaypoints(s, [{ ...KEEP_SPECIALIST_POST, tol: 0 }], 30, opts.shouldStop, 'walk to keep post');
            continue;
        }

        if (!duel && await takeKit()) continue;

        // Strength 99 changes the best style of the Hitpoints board.
        const wanted = melee ? normalSwingStyle(melee.board, melee.weaponId, skillInfo(s, 'Strength').baseLevel) : -1;
        if (wanted !== style) {
            style = wanted;
            void s.direct({ type: 'clickComponent', componentId: style, reason: 'SDK' });
        }
        const activePrayers = (s.sdk.getState()?.prayers?.activePrayers ?? []) as readonly boolean[];
        const upkeep = bow ? { drinkSlot: null, prayers: [], dropSlot: null } : planSwingUpkeep({
            prayerPoints: s.sdk.getState()?.prayers?.prayerPoints ?? 0,
            prayerBase: skillInfo(s, 'Prayer').baseLevel,
            strength: skillInfo(s, 'Strength'),
            attack: skillInfo(s, 'Attack'),
            active: new Set(activePrayers.flatMap((on, i) => (on ? [i] : []))),
            inventory: s.sdk.getInventory(),
            oneDosePerDuel: duel,
            noAttackPrayer: duel,
        });
        // A run with the prayer guard on leaves the swing prayers to the guard.
        if (!hasSessionPrayerGuard(s.sdk)) for (const prayerIndex of upkeep.prayers) void s.direct({ type: 'togglePrayer', prayerIndex, reason: 'SDK' });
        // An inventory action ends the attack. Right after a swing the next one is still 3 ticks away, so it costs nothing.
        const phase = lastXpTick === null ? 0 : (now - lastXpTick) % attackRate;
        const drinks = upkeep.drinkSlot !== null && phase <= 1 && now - lastDrink >= DRINK_GAP_TICKS;
        // The server refuses each drop in a pit.
        const drops = !duel && upkeep.dropSlot !== null && phase <= 1;
        if (drinks) {
            r.doses++;
            lastDrink = now;
            void s.direct({ type: 'useInventoryItem', slot: upkeep.drinkSlot!, optionIndex: 1, reason: 'SDK' });
        }
        if (drops) void s.direct({ type: 'dropItem', slot: upkeep.dropSlot!, reason: 'SDK' });
        const prepared = bow?.prepare(s, phase <= 1) ?? false;
        if (bow && s.sdk.getState()?.combatStyle?.currentStyle !== bow.styleIndex) void s.direct({ type: 'setCombatStyle', style: bow.styleIndex, reason: 'SDK' });

        const target = duel
            ? players.find(q => (q.name ?? '').toLowerCase() === current)
            : stickyTank(rankKeepRelogTanks(players, opts.tankNames, undefined, myCb), current);
        if (!target) {
            r.noTank++;
            current = null;
        } else {
            const name: string = (target.name ?? '').toLowerCase();
            const changed = name !== current;
            if (changed && current !== null) r.tankChanges++;
            current = name;
            // An inventory action, a dialog (a level up) or a new tank ends the attack: click again in the same tick.
            const interrupted = drinks || drops || prepared || !!s.sdk.getDialog()?.isOpen;
            // The server refuses a click before the countdown of a duel ends, so click in each tick until the first hit.
            const waitsForStart = duel && lastXpTick === null;
            if (changed || interrupted || waitsForStart || now - lastClick >= attackRate) {
                lastClick = now;
                void s.direct({ type: 'interactPlayer', playerIndex: target.index, optionIndex: 2, reason: 'SDK' });
            }
        }
        await waitTicks(s, 1);
    }
    throw Error(`${skill} swings stopped after ${r.ticks} ticks at ${skillInfo(s, skill).experience} xp`);
}

export const formatSwingReport = (r: SwingReport): string =>
    `${r.skill.toLowerCase()}Swings=${r.ticks} rate=${r.ticks > 0 ? Math.round(r.xp / r.ticks) : 0} noTank=${r.noTank} changes=${r.tankChanges} handovers=${r.handovers}/${r.handoverTicks}t duels=${r.duels}/${r.entryTicks}t escapes=${r.escapes}/${r.escapeTicks}t doses=${r.doses} lost=${r.lostTicks} lowHp=${r.lowHp}`;

export const TANK_FOOD_ITEMS = [
    { id: 391, name: 'Manta ray' },
    { id: 385, name: 'Shark' },
] as const;

export function planTankFoodWithdrawals(
    bankItems: readonly { id: number; count: number }[],
    needed: number,
): { id: number; name: string; count: number }[] {
    if (needed <= 0) return [];
    const out: { id: number; name: string; count: number }[] = [];
    let rem = needed;
    for (const food of TANK_FOOD_ITEMS) {
        if (rem <= 0) break;
        const avail = bankItems.find(i => i.id === food.id)?.count ?? 0;
        if (avail <= 0) continue;
        const take = Math.min(rem, avail);
        out.push({ id: food.id, name: food.name, count: take });
        rem -= take;
    }
    if (rem > 0) {
        const have = TANK_FOOD_ITEMS.map(f => `${f.name}:${bankItems.find(i => i.id === f.id)?.count ?? 0}`).join(', ');
        throw Error(`missing bank tank food stock: need ${needed} (${have})`);
    }
    return out;
}

async function withdrawTankFood(s: Session, needed: number, stop: StopFn): Promise<void> {
    if (needed <= 0) return;
    const plan = planTankFoodWithdrawals(s.sdk.getState()?.bank?.items ?? [], needed);
    for (const step of plan) {
        await withdrawExactCount(s, step.id, step.count, stop, step.name);
    }
}

/** Fills the pack of a tank at an open bank: first `extra`, then food in the slots that are left. */
async function withdrawTankPack(s: Session, extra: readonly KitSpecItem[], stop: StopFn): Promise<void> {
    if (extra.length > 0) await depositIds(s, TANK_FOOD_ITEMS.map(f => f.id), stop);
    for (const item of extra) await withdrawExactCount(s, item.id, item.count, stop, item.name);
    await withdrawTankFood(s, Math.max(0, 28 - s.sdk.getInventory().length), stop);
}

/** Fast Castle Wars + Camelot Keep return requires Magic 45 and a charged Ring of dueling. */
export function canUseFastKeepRebank(magicLevel: number, hasDuelingRing: boolean): boolean {
    return magicLevel >= 45 && hasDuelingRing;
}

async function bankAndReturnToKeep(s: Session, stop: StopFn, extra: readonly KitSpecItem[] = []): Promise<void> {
    // Fast path: teleport via Ring of dueling -> Castle Wars Chest, stock 1 Law + food, Camelot -> Lever.
    // Overland fallback: walk to Ardougne North Bank -> stock food -> Lever (works at Magic 1 with 0 rings).
    const hasInvRing = () => s.sdk.getInventory().some(i => (DUELING_RING_IDS as readonly number[]).includes(i.id));
    const hasWornRing = () => s.sdk.getEquipment().some(e => (DUELING_RING_IDS as readonly number[]).includes(e.id));
    if (!canUseFastKeepRebank(skillInfo(s, 'Magic').baseLevel, hasInvRing() || hasWornRing())) {
        const p0 = posOf(s);
        if (!p0 || p0.level !== 0 || d8({ x: p0.worldX, z: p0.worldZ }, ARDY_NORTH_BANK) > 32) {
            const world = await getWorld();
            const r = await goTo(s, world, { ...ARDY_NORTH_BANK, level: 0 }, accountOf(s), {
                planBudgetMs: 90_000,
                legTimeoutTicks: 240,
            });
            if (!r.ok) throw Error(`walk to ardougne north bank failed: ${r.detail}`);
        } else {
            await walkWaypoints(s, [{ x: ARDY_NORTH_BANK.x, z: ARDY_NORTH_BANK.z, tol: 1 }], 120, stop, 'ardougne north bank');
        }
        await openFreshBank(s, stop);
        await withdrawTankPack(s, extra, stop);
        await closeBankClean(s, stop);
        await pullArdougneLeverToWildy(s, stop);
        return;
    }
    if (!hasInvRing()) {
        const wornRing = s.sdk.getEquipment().find(e => (DUELING_RING_IDS as readonly number[]).includes(e.id));
        if (wornRing) {
            await s.bot.unequipItem(wornRing);
            await waitUntil(s, () => hasInvRing() || stop(), { timeoutTicks: 6 });
        }
    }
    await rubRingOfDueling(s, /castle wars/i, CASTLE_WARS_LAND, stop);
    await walkWaypoints(s, [{ x: CASTLE_WARS_BANK.x, z: CASTLE_WARS_BANK.z, tol: 1 }], 40, stop, 'castle wars bank');
    await openFreshBank(s, stop);
    await depositIds(s, [...DUELING_RING_IDS], stop);
    let withdrawnRingId: number | null = null;
    if (!s.sdk.getEquipment().some(e => (DUELING_RING_IDS as readonly number[]).includes(e.id))) {
        withdrawnRingId = pickBankDuelingRingId(s.sdk.getState()?.bank?.items ?? []);
        if (!withdrawnRingId) throw Error('missing banked Ring of dueling');
        await withdrawExactCount(s, withdrawnRingId, 1, stop, 'Ring of dueling');
    }
    if (countById(s.sdk.getInventory(), 563) < 1) {
        await withdrawExactCount(s, 563, 1, stop, 'Law rune');
    }
    await withdrawTankPack(s, extra, stop);
    await closeBankClean(s, stop);
    if (withdrawnRingId && s.sdk.getInventory().some(i => i.id === withdrawnRingId)) {
        await equipItemById(s, withdrawnRingId, stop, 'Ring of dueling');
    }

    for (let attempt = 0; attempt < 5 && !stop(); attempt++) {
        const p = posOf(s);
        if (p && p.level === 0 && p.worldX <= 2800 && p.worldZ >= 3440) break;
        await s.direct({ type: 'clickComponent', componentId: SPELLS.camelotTeleport, reason: 'SDK' });
        await waitUntil(s, () => {
            const cur = posOf(s);
            return (!!cur && cur.level === 0 && cur.worldX <= 2800 && cur.worldZ >= 3440) || stop();
        }, { timeoutTicks: 8 });
    }
    await pullArdougneLeverToWildy(s, stop);
}

async function leaveKeepByLever(s: Session, stop: StopFn): Promise<boolean> {
    const outLever = (s.sdk.getState()?.nearbyLocs ?? [])
        .filter((l: any) => l.id === 1815 || (/lever/i.test(l.name ?? '') && d8(l, DESERTED_KEEP) <= 3))
        .sort((a: any, b: any) => d8(a, DESERTED_KEEP) - d8(b, DESERTED_KEEP))[0];
    if (!outLever) return false;
    const op = (outLever.optionsWithIndex ?? [])[0];
    await s.sdk.sendInteractLoc(outLever.x, outLever.z, outLever.id, op?.opIndex ?? 1);
    const leftWildy = await waitUntil(s, () => {
        const cur = posOf(s);
        return (!!cur && cur.worldZ < 3800) || stop();
    }, { timeoutTicks: 10 });
    return leftWildy && !stop() && (posOf(s)?.worldZ ?? 9999) < 3800;
}

async function pullKeepLeverOutAndRebank(s: Session, stop: StopFn, extra: readonly KitSpecItem[] = []): Promise<boolean> {
    if (!await leaveKeepByLever(s, stop)) return false;
    await walkWaypoints(s, [{ x: ARDY_NORTH_BANK.x, z: ARDY_NORTH_BANK.z, tol: 1 }], 120, stop, 'ardougne north bank');
    await openFreshBank(s, stop);
    await withdrawTankPack(s, extra, stop);
    await closeBankClean(s, stop);
    await pullArdougneLeverToWildy(s, stop);
    return true;
}

/** True when a tank or a supplier ends its role: the cap, a stop that its session asked for, or a stop file. */
export const companionStops = (o: { ticks: number; cap: number; requested: boolean; stopFiles: readonly string[] }): boolean =>
    o.ticks >= o.cap || o.requested || o.stopFiles.some(f => existsSync(f));

export async function runCompanionRole(
    s: Session,
    opts: {
        role: 'supplier' | 'supplier-tank' | 'tank';
        specialistName: string;
        board?: 'attack' | 'hitpoints' | 'strength' | 'defence' | 'ranged';
        kit?: readonly KitSpecItem[];
        postTileOffsetX?: number;
        stopFile?: string;
        cap: number;
        /** How the specialist swings; 'normal' keeps a tank at its post until its food is gone. */
        swingMode?: SwingMode;
        /** Where the tank takes the swings. Default: the Keep. */
        place?: SwingPlace;
        /** Potions that this tank trades to the specialist at the place (potionKitOf). */
        keepKit?: readonly KitSpecItem[];
        /** Kept by the caller over a new login of a duel tank. */
        memo?: TankMemo;
        /** A stop that the session asked for, such as a lost lease. It ends the role like a stop file. */
        stopRequested?: () => boolean;
        /** Our accounts. An idle tank attacks any other player who attacks the specialist. Default: our trade partners. */
        ownedNames?: readonly string[];
    },
): Promise<{ ok: boolean; detail: string }> {
    assertNoIronmanAtKeep([s.name, opts.specialistName]);
    const root = resolve(import.meta.dir, '..');
    const serverHost = readServerHost(root, s.name);
    const t0 = s.tick();
    const stopFiles = [
        ...(opts.stopFile ? [resolve(root, opts.stopFile)] : []),
        join(root, '.practice', `stop-${s.name}`),
        ...(isLocalServer(serverHost) ? [] : [join(root, '.practice', 'stop-swarm')]),
    ];
    const stop: StopFn = () => companionStops({ ticks: s.tick() - t0, cap: opts.cap, requested: opts.stopRequested?.() ?? false, stopFiles });

    await waitUntil(s, st => (st?.inGame ?? false) && !!st?.player, { timeoutTicks: 20 });
    await setAutoRetaliate(s, false);

    if (opts.role === 'supplier' || opts.role === 'supplier-tank') {
        const kit = opts.kit!;
        await moveToTile(s, LUMBRIDGE_HANDOFF, 2, stop, 'lumbridge handoff');
        const p = posOf(s)!;
        console.log('COMPANION_READY ' + JSON.stringify({ role: opts.role, name: s.name, at: { x: p.worldX, z: p.worldZ, level: p.level } }));

        const giveList = kit.map(k => ({ item: exactNameRe(k.name), amount: k.count }));
        const peerRe = exactNameRe(opts.specialistName);
        let handoffDone = false;
        while (!stop() && !handoffDone) {
            const served = await s.bot.serveTrades({
                from: peerRe,
                give: giveList,
                accept: offer => offer.length === 0,
                maxTrades: 1,
                tradeTimeout: 60_000,
                timeout: 30_000,
                until: stop,
            });
            handoffDone = served.trades.some(t => t.success && kit.every(k => countById(t.gave, k.id) === k.count) && t.received.length === 0);
            if (!handoffDone) await waitTicks(s, 1);
        }
        if (!handoffDone) return { ok: false, detail: `supplier failed handoff to ${opts.specialistName}` };
        console.log('COMPANION_HANDOFF ' + JSON.stringify({ name: s.name, specialist: opts.specialistName, tick: s.tick() - t0 }));
        if (opts.role === 'supplier') {
            return { ok: true, detail: `supplied ${opts.specialistName} in ${s.tick() - t0} ticks` };
        }
        if (opts.place !== 'duel') await bankAndReturnToKeep(s, stop, opts.keepKit);
    } else {
        const p = posOf(s)!;
        console.log('COMPANION_READY ' + JSON.stringify({ role: opts.role, name: s.name, at: { x: p.worldX, z: p.worldZ, level: p.level } }));
    }

    if (opts.place === 'duel') {
        try {
            await runDuelTankLoop(s, { specialistName: opts.specialistName, keepKit: opts.keepKit ?? [], stop, t0, memo: opts.memo });
        } catch (e) {
            if (!stop()) throw e;
        }
        return { ok: true, detail: `duel tank ${s.name} finished in ${s.tick() - t0} ticks` };
    }

    // Specialist stands at (3155,3924); tanks occupy cardinal tiles (3154,3924), (3155,3923), and (3155,3925).
    const postTile = opts.postTileOffsetX === 0
        ? { x: 3154, z: 3924, level: 0 }
        : opts.postTileOffsetX === 1
            ? { x: 3155, z: 3923, level: 0 }
            : { x: 3155, z: 3925, level: 0 };
    const specialistRe = exactNameRe(opts.specialistName);
    let lastEatTick = -10;
    const normal = opts.swingMode === 'normal';
    const ownedNames = opts.ownedNames ?? [...tradePartners(serverHost)];
    const keepKit = opts.keepKit ?? [];
    const holdsKit = () => keepKit.length > 0 && keepKit.every(k => countById(s.sdk.getInventory(), k.id) >= k.count);
    let lastHandover = -KEEP_REFILL_TICKS;
    let lastKnock = -10;
    let lastShield = -10;
    let lastHp = skillInfo(s, 'Hitpoints').level;
    let lastHit = -99;
    const rebank = async () => {
        const out = s.tick();
        const extra = keepKit.length > 0 && !holdsKit() && out - lastHandover >= KEEP_REFILL_TICKS ? keepKit : [];
        if (!await pullKeepLeverOutAndRebank(s, stop, extra)) return false;
        console.log(`TANK_TRIP name=${s.name} ticks=${s.tick() - out} potions=${extra.length > 0 ? 1 : 0} food=${countById(s.sdk.getInventory(), 391) + countById(s.sdk.getInventory(), 385)}`);
        return true;
    };
    try {
        while (!stop()) {
            if (activeContinueDialog(s)) void s.sdk.sendClickDialog(0);
            const p = posOf(s);
            if (!p || p.isDead) {
                await waitTicks(s, 2);
                continue;
            }
            if (p.worldZ < 3800) {
                await setAutoRetaliate(s, false);
                await bankAndReturnToKeep(s, stop, s.tick() - lastHandover >= KEEP_REFILL_TICKS && !holdsKit() ? keepKit : []);
                continue;
            }
            if (d8({ x: p.worldX, z: p.worldZ }, postTile) > 0) {
                await walkWaypoints(s, [{ x: postTile.x, z: postTile.z, tol: 0 }], 20, stop, 'tank step to post');
            }
            const foodCount = countById(s.sdk.getInventory(), 391) + countById(s.sdk.getInventory(), 385);
            const hp = skillInfo(s, 'Hitpoints').level;
            const otherTanksAtPost = (s.sdk.getState()?.nearbyPlayers ?? []).filter((np: any) =>
                !specialistRe.test(np.name ?? '') &&
                d8({ x: np.x ?? np.worldX ?? 0, z: np.z ?? np.worldZ ?? 0 }, KEEP_SPECIALIST_POST) <= 1 &&
                (np.hp === undefined || np.hp === null || np.hp > 0),
            ).length;
            if (hp > 0 && hp <= 77 && foodCount > 0 && s.tick() - lastEatTick >= 3) {
                const food = s.sdk.getInventory().find(i => i.id === 391) ?? s.sdk.getInventory().find(i => i.id === 385);
                if (food) {
                    lastEatTick = s.tick();
                    await s.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: 1, reason: 'SDK' });
                }
            }
            if (hp < lastHp) lastHit = s.tick();
            lastHp = hp;
            const nearby = s.sdk.getState()?.nearbyPlayers ?? [];
            const specialist = nearby.find((np: any) => specialistRe.test(np.name ?? '') && d8({ x: np.x ?? np.worldX ?? 0, z: np.z ?? np.worldZ ?? 0 }, KEEP_SPECIALIST_POST) <= 1) as any;
            if (specialist && holdsKit()) {
                if (s.sdk.getTradeState().isOpen) {
                    const served = await s.bot.serveTrades({
                        from: specialistRe,
                        give: keepKit.map(k => ({ item: exactNameRe(k.name), amount: k.count })),
                        accept: offer => offer.length === 0,
                        maxTrades: 1,
                        tradeTimeout: 15_000,
                        timeout: 15_000,
                        until: stop,
                    });
                    if (served.trades.some(t => t.success)) {
                        lastHandover = s.tick();
                        console.log(`TANK_HANDOVER name=${s.name} tick=${s.tick() - t0}`);
                    }
                    continue;
                }
                if (s.tick() - lastKnock >= 3) {
                    lastKnock = s.tick();
                    void s.direct({ type: 'interactPlayer', playerIndex: specialist.index, optionIndex: 4, reason: 'SDK' });
                }
            } else if (normal && specialist && s.tick() - lastHit >= 8 && s.tick() - lastShield >= 5) {
                // The Keep is single-way: a player who was attacked in the last 8 ticks can attack only his attacker
                // (pvp_combat.rs2 pvp_in_combat_check). So one Wind Strike each 5 ticks stops his hits on the specialist.
                const mine = (s.sdk.getState()?.player as { combatLevel?: number } | undefined)?.combatLevel;
                const strangers = keepStrangers(nearby as any[], [...ownedNames, opts.specialistName, s.name], mine);
                const attacker = facing(strangers, s.client, specialist.index)[0];
                if (attacker) {
                    lastShield = s.tick();
                    void s.direct({ type: 'spellOnPlayer', playerIndex: attacker.index, spellComponent: SPELLS.windStrike, reason: 'SDK' });
                }
            }
            const wantsRebank = normal
                ? tankWantsRebank({ food: foodCount, otherTanks: otherTanksAtPost, idleTicks: s.tick() - lastHit, holdsKit: holdsKit() })
                : (foodCount <= 10 && otherTanksAtPost >= 2) || (foodCount <= 5 && otherTanksAtPost >= 1) || foodCount <= 1;
            if (wantsRebank && await rebank()) continue;
            await waitTicks(s, 1);
        }
    } catch (e) {
        if (!stop()) throw e;
    }
    return { ok: true, detail: `tank ${s.name} finished in ${s.tick() - t0} ticks` };
}

/**
 * When a tank for normal swings leaves for food. The tank that takes the swings stays until its food is nearly gone,
 * because a trip takes the same time for any amount. A tank that is not hit fills up while another one is there.
 */
export function tankWantsRebank(t: { food: number; otherTanks: number; idleTicks: number; holdsKit: boolean }): boolean {
    if (t.food <= 1) return true;
    if (t.holdsKit) return false;
    if (t.otherTanks === 0) return false;
    return t.food <= 3 || (t.food <= 18 && t.idleTicks >= 10);
}

export function createPfmSustainer(s: Session): (want: boolean) => void {
    let lastPrayDrink = -10;
    let sentTick = -10;
    let sentWant: boolean | null = null;
    return (want: boolean) => {
        const st = s.sdk.getState();
        const pts = st?.prayers?.prayerPoints ?? 0;
        if (want && pts <= 15 && s.tick() - lastPrayDrink >= 3) {
            const pp = s.sdk.getInventory().find(i => (PRAYER_POT_IDS as readonly number[]).includes(i.id));
            if (pp) {
                lastPrayDrink = s.tick();
                void s.direct({ type: 'useInventoryItem', slot: pp.slot, optionIndex: 1, reason: 'SDK' });
            }
        }
        const on = !!st?.prayers?.activePrayers?.[PROTECT_MELEE_INDEX];
        // The state shows a toggle one tick later. A second toggle before that switches the prayer back.
        if (want !== on && (!want || pts > 0) && !(want === sentWant && s.tick() - sentTick < 3)) {
            sentTick = s.tick();
            sentWant = want;
            void s.direct({ type: 'togglePrayer', prayerIndex: PROTECT_MELEE_INDEX, reason: 'SDK' });
        }
    };
}

/** What a run knows about its route when its session ends: the steps behind it and the values that later steps compare with. */
export interface RouteMemo { readonly done: Set<string>; readonly kept: Map<string, unknown> }
export const newRouteMemo = (): RouteMemo => ({ done: new Set(), kept: new Map() });

/**
 * The steps of one pass over a route. A pass in a new session skips the steps that `memo` holds and starts at the step that
 * the lost connection interrupted: the server finished or dropped that step, and each step checks its own result first.
 * `alive` is false after the end of the session, so a step that fails open on a dead session is not recorded.
 */
export function routeSteps(memo: RouteMemo, alive: () => boolean = () => true, onStep?: (label: string) => void) {
    let seen = 0;
    let resumed: (() => Promise<void>) | null = null;
    /** True while the next step is one that the memo holds. */
    const behind = () => seen < memo.done.size;
    return {
        behind,
        /** Runs `act` now, or before the first step that is not behind the account. */
        beforeNext: async (act: () => Promise<void>): Promise<void> => {
            resumed = behind() ? act : null;
            if (!resumed) await act();
        },
        once: async (label: string, act: () => Promise<unknown>): Promise<void> => {
            if (memo.done.has(label)) { seen++; return; }
            const first = resumed;
            resumed = null;
            await first?.();
            onStep?.(label);
            await act();
            if (!alive()) throw Error(`session ended in route step ${label}`);
            memo.done.add(label);
            seen++;
        },
        keep: <T>(label: string, read: () => T): T => {
            if (!memo.kept.has(label)) memo.kept.set(label, read());
            return memo.kept.get(label) as T;
        },
    };
}

/** How long a run waits for the server after a lost connection. The tanks leave DUEL_ABSENT_LIMIT ticks (400 s) after the specialist. */
export const SERVER_ANSWER_MS = 5 * 60_000;
/**
 * Waits until the game server answers. A login that dials a server that is down leaves a failed attempt, and after one
 * the fleet claim and the specialist gate refuse every further login. So this wait comes before the login.
 */
export async function awaitServerAnswer(server: string, o: {
    stopped?: () => boolean; limitMs?: number; pauseMs?: number;
    ask?: (url: string) => Promise<boolean>;
} = {}): Promise<void> {
    const from = Date.now();
    while (!await gameHostAnswers(server, o.ask)) {
        if (o.stopped?.()) throw Error('stopped while the server gave no answer');
        if (Date.now() - from >= (o.limitMs ?? SERVER_ANSWER_MS)) throw Error('the server gave no answer after the connection was lost');
        await Bun.sleep(o.pauseMs ?? 2_000);
    }
}

/** The new logins of one run after a lost connection. The specialist gate has the same limit (MAX_SPECIALIST_RETURNS). */
export const CUT_RETURNS = 5;

/** Plays until the work ends. A lost connection starts `play` again in a new session, at most `limit` times. */
export async function playAcrossLostConnections<S>(o: {
    session: S;
    /** Resolves when the connection of the current session is lost. */
    lost: () => Promise<void>;
    /** `lost` tells an old pass that its session is gone, so that it ends. */
    play: (s: S, lost: () => boolean) => Promise<{ ok: boolean; detail: string }>;
    relog: (s: S) => Promise<S>;
    stopped: () => boolean;
    onReturn?: (n: number) => void;
    limit?: number;
}): Promise<{ session: S; ok: boolean; detail: string }> {
    let session = o.session;
    for (let returns = 0; ; returns++) {
        let gone = false;
        const lost = o.lost().then(() => { gone = true; });
        const res = await Promise.race([
            o.play(session, () => gone).catch(e => ({ ok: false, detail: String(e) })),
            lost.then(() => null),
        ]);
        // The work can fail a moment before the end of its session is known.
        if (res && !res.ok && !gone) await Promise.race([lost, Bun.sleep(1_000)]);
        if (!gone && res) return { session, ...res };
        if (o.stopped() || returns >= (o.limit ?? CUT_RETURNS)) return { session, ok: false, detail: `connection lost after ${returns} new logins` };
        try {
            session = await o.relog(session);
        } catch (e) {
            return { session, ok: false, detail: `connection lost, no new login: ${String(e)}` };
        }
        o.onReturn?.(returns + 1);
    }
}

/** The new login after a lost connection. It waits for the server before the fleet claim and again before the dial. */
export async function returnAfterCut(s: Session, server: string, stopped: () => boolean): Promise<Session> {
    const answer = () => awaitServerAnswer(server, { stopped });
    await answer();
    return relogSession(s, { beforeLogin: answer });
}

export interface SpecialistWaterfallOptions {
    /** The route steps of the run. The default starts at the first step and remembers nothing. */
    steps?: ReturnType<typeof routeSteps>;
    onEnergy?: () => void;
    /** Optional hook run right after obtaining Glarial's pebble and climbing out of Golrie's cellar. */
    afterGolrie?: () => Promise<void>;
    /** Skip Castle Wars teleport and walk directly from current Khazard position to Glarial's tomb. */
    skipCwTeleportToTomb?: boolean;
    /** Extra item IDs to drop alongside Waterfall runes before entering Glarial's tomb (e.g., Staff of fire, Law/Chaos runes). */
    extraTombDropIds?: readonly number[];
    /** False ends the route in the chalice room, for a caller that teleports from there. Default: ride the barrel out. */
    exitFalls?: boolean;
}

export interface WaterfallPhases {
    alm: number;
    had: number;
    gol: number;
    cw: number;
    tomb: number;
    pick: number;
    falls: number;
    exit: number;
}

export function specialistWaterfallSteps(s: Session, stop: StopFn, opts: SpecialistWaterfallOptions = {}) {
    const stepAct = async (label: string, act: () => Promise<unknown>, donePred: () => boolean, maxTries = 12, period = 4) => {
        for (let i = 0; i < maxTries && !stop(); i++) {
            if (donePred()) return;
            await act();
            if (await waitUntil(s, () => { opts.onEnergy?.(); return donePred() || stop(); }, { timeoutTicks: period })) return;
        }
        if (!donePred()) throw Error(`fast waterfall stalled at ${label}`);
    };
    const rideBarrel = async (label: string) => {
        const edge = WATERFALL_ISLAND_TRAVEL.find(t => t.run.how === 'loc' && t.run.loc === 'barrel_waterfall_quest');
        if (!edge || edge.run.how !== 'loc' || !edge.run.at || edge.run.id === undefined) throw Error('missing Waterfall barrel passage');
        const { at, id, op } = edge.run;
        const landed = () => {
            const p = posOf(s);
            return p?.level === edge.to.level && p.worldX === edge.to.x && p.worldZ === edge.to.z;
        };
        // quest_waterfall.rs2: two p_delay(1) calls before the teleport.
        // Await the landing, not the SDK action queue. A three-tick retry interrupts the ride.
        await stepAct(label, () => s.direct({
            type: 'interactLoc', x: at.x, z: at.z, locId: id, optionIndex: op, reason: 'SDK',
        }), landed, 10, 6);
    };
    return { stepAct, rideBarrel };
}

const opIndex = (loc: any, re: RegExp): number => loc?.optionsWithIndex?.find((o: any) => re.test(o.text ?? ''))?.opIndex ?? 1;

const TOMB = { stone: { id: 1992, x: 2558, z: 3444 }, coffin: { id: 1993, x: 2542, z: 9811 }, chestClosed: 1994, chestOpen: 1995, chest: { x: 2530, z: 9844 }, pebble: 294, amulet: 295, urn: 296 } as const;

/**
 * Takes the amulet and the urn out of Glarial's tomb. Starts and ends at the tombstone. Three guardians (npc 1681) stand in
 * the only corridor and in the coffin room, so no path avoids them. Their second attack roll ignores each prayer and hits up
 * to 14 (roving_tomb.rs2), so one hit can kill below 15 Hitpoints. A search from z 9812, out of the reach of the guardian
 * there, only moves its attacks to the way out (research/quest-strict.md).
 */
export async function visitGlarialTomb(s: Session, stop: StopFn, h: {
    stepAct: ReturnType<typeof specialistWaterfallSteps>['stepAct'];
    walkFast: (pts: Point[], maxTicks: number, label: string, extra?: () => void) => Promise<void>;
    climb: (label: string, x: number, z: number, dir: RegExp, donePred: () => boolean) => Promise<void>;
    pfm: () => void;
    /** The tile beside the coffin, and an action at the open chest after the first amulet. */
    coffinStand?: Point;
    atChest?: (search: () => Promise<unknown>) => Promise<unknown>;
    /** Goes most of the way to the chest, the coffin or the ladder before the plain walk. */
    before?: (to: 'chest' | 'coffin' | 'ladder') => Promise<unknown>;
}): Promise<void> {
    const { stepAct, walkFast, climb, pfm } = h;
    const has = (id: number) => countById(s.sdk.getInventory(), id) > 0;
    const locs = () => s.sdk.getState()?.nearbyLocs ?? [];
    const chest = (id: number) => locs().find(l => l.id === id && l.x === TOMB.chest.x && l.z === TOMB.chest.z);
    const inTomb = () => { const p = posOf(s); return !!p && p.worldX >= 2520 && p.worldX <= 2560 && p.worldZ >= 9795 && p.worldZ <= 9850; };
    const click = (l: any, re: RegExp) => s.sdk.sendInteractLoc(l.x, l.z, l.id, opIndex(l, re));
    await stepAct('enter tomb', async () => {
        pfm();
        const pebble = s.sdk.getInventory().find(i => i.id === TOMB.pebble);
        if (pebble) await s.sdk.sendUseItemOnLoc(pebble.slot, TOMB.stone.x, TOMB.stone.z, TOMB.stone.id);
    }, inTomb, 10, 11);
    await h.before?.('chest');
    await walkFast([{ x: 2532, z: 9844, tol: 2 }], 30, 'to tomb chest', pfm);
    await stepAct('tomb chest', async () => {
        pfm();
        const shut = chest(TOMB.chestClosed);
        if (shut) {
            await click(shut, /open/i);
            await waitUntil(s, () => { pfm(); return !!chest(TOMB.chestOpen) || stop(); }, { timeoutTicks: 20 });
        }
        const open = chest(TOMB.chestOpen);
        if (open) await click(open, /search/i);
    }, () => has(TOMB.amulet), 8, 5);
    await h.atChest?.(async () => { const open = chest(TOMB.chestOpen); if (open) await click(open, /search/i); });
    await h.before?.('coffin');
    await walkFast([h.coffinStand ?? { x: 2542, z: 9813, tol: 2 }], 45, 'to tomb coffin', pfm);
    await stepAct('tomb coffin', async () => {
        pfm();
        const coffin = locs().find(l => l.id === TOMB.coffin.id);
        if (coffin) await click(coffin, /search/i);
        else await s.sdk.sendInteractLoc(TOMB.coffin.x, TOMB.coffin.z, TOMB.coffin.id, 1);
    }, () => has(TOMB.urn), 12, 4);
    await h.before?.('ladder');
    await walkFast([{ x: 2555, z: 9844, tol: 1 }], 45, 'to tomb ladder', pfm);
    await climb('tomb up', 2556, 9844, /climb-up/i, () => (posOf(s)?.worldZ ?? 0) < 4000);
}

export async function runSpecialistWaterfall(
    s: Session,
    stop: StopFn,
    opts: SpecialistWaterfallOptions = {},
): Promise<{ attackXp: number; strengthXp: number; phases: WaterfallPhases }> {
    const LOC = {
        raft: { id: 1987, x: 2509, z: 3493 },
        bookcase: { id: 1989, x: 2520, z: 3426 },
        golrieCrate: { id: 1990, x: 2548, z: 9565 },
        golrieGate: { id: 1991, x: 2515, z: 9575 },
        rock: { id: 1996, x: 2512, z: 3468 },
        ledgeDoor: { id: 2010, x: 2511, z: 3464 },
        tree: { id: 2020, x: 2512, z: 3465 },
        baxCrate: { id: 1999, x: 2589, z: 9888 },
        giantDoor: { id: 2002, x: 2568, z: 9893 },
        puzzleDoor: { id: 2002, x: 2566, z: 9901 },
        pillar: 2004,
        statue: { id: 2006, x: 2565, z: 9916 },
        chalice: { id: 2014, x: 2603, z: 9910 },
    } as const;
    const ITEM = { book: 292, golrieKey: 293, pebble: 294, amulet: 295, urn: 296, baxKey: 298, rope: 954, scim: 1319, air: 556, earth: 557, water: 555 } as const;
    const RUNES = [ITEM.air, ITEM.earth, ITEM.water] as const;
    const PILLARS: readonly [number, number][] = [[2569, 9910], [2569, 9912], [2569, 9914], [2562, 9910], [2562, 9912], [2562, 9914]];

    await setAutoRetaliate(s, false);
    const inv = () => s.sdk.getInventory();
    const has = (id: number) => countById(inv(), id) > 0;
    const cnt = (id: number) => countById(inv(), id);
    const inBox = (x0: number, z0: number, x1: number, z1: number) => {
        const p = posOf(s);
        return !!p && p.worldX >= x0 && p.worldX <= x1 && p.worldZ >= z0 && p.worldZ <= z1;
    };
    const near = (x: number, z: number, tol: number) => {
        const p = posOf(s);
        return !!p && d8({ x: p.worldX, z: p.worldZ }, { x, z }) <= tol;
    };
    const findLoc = (pred: (l: any) => boolean) =>
        (s.sdk.getState()?.nearbyLocs ?? []).filter(pred).sort((a: any, b: any) => (a.distance ?? 99) - (b.distance ?? 99))[0];
    const sawMsg = (re: RegExp) => (s.sdk.getState()?.gameMessages ?? []).some((m: any) => re.test(m.text ?? ''));
    const dialogPages: string[] = [];
    const sawDialog = (re: RegExp) => {
        const d: any = s.sdk.getDialog();
        if (d?.isOpen && d.text && dialogPages[dialogPages.length - 1] !== d.text) {
            dialogPages.push(d.text);
            if (dialogPages.length > 200) dialogPages.shift();
        }
        if (dialogPages.some(t => re.test(t))) return true;
        return (s.sdk.getState()?.recentDialogs ?? []).some((e: any) => re.test((e.text ?? []).join(' ')));
    };
    const converse = async (choices: RegExp[], donePred: () => boolean, maxTicks = 45): Promise<boolean> => {
        let lastClick = -10;
        const end = s.tick() + maxTicks;
        while (!stop() && s.tick() < end) {
            opts.onEnergy?.();
            if (donePred()) return true;
            const d: any = s.sdk.getDialog();
            if (d?.isOpen && !d.isWaiting && s.tick() - lastClick >= 1) {
                const optsList: any[] = d.options ?? [];
                const pick = optsList.find(o => choices.some(re => re.test(o.text ?? '')));
                lastClick = s.tick();
                await s.sdk.sendClickDialog(pick ? pick.index : 0);
            }
            await waitTicks(s, 1);
        }
        return donePred();
    };
    const { behind, beforeNext, once, keep } = opts.steps ?? routeSteps(newRouteMemo());
    const raw = specialistWaterfallSteps(s, stop, opts);
    const stepAct: typeof raw.stepAct = (label, ...step) => once(label, () => raw.stepAct(label, ...step));
    const rideBarrel = (label: string) => once(label, () => raw.rideBarrel(label));
    const pray = (on: boolean) => beforeNext(() => setPrayerState(s, PROTECT_MELEE_INDEX, on, stop));
    const opLoc = async (loc: { id: number; x: number; z: number }, re?: RegExp) => {
        const live = findLoc(l => l.id === loc.id && l.x === loc.x && l.z === loc.z) ?? findLoc(l => l.id === loc.id);
        const target = live ?? loc;
        return s.sdk.sendInteractLoc(target.x, target.z, target.id, re ? opIndex(target, re) : 1);
    };
    const useOnLoc = async (itemId: number, loc: { id: number; x: number; z: number }) => {
        const item = inv().find(i => i.id === itemId);
        if (!item) return;
        const live = findLoc(l => l.id === loc.id && l.x === loc.x && l.z === loc.z) ?? loc;
        return s.sdk.sendUseItemOnLoc(item.slot, live.x, live.z, live.id);
    };
    const walkTo = (pts: Point[], maxTicks: number, label: string, extra?: () => void) =>
        walkWaypoints(s, pts, maxTicks, stop, label, {
            ignoreMeleeHunters: true,
            ignoreLiveHunters: true,
            skipGuardWalk: true,
            onTickExtra: () => {
                opts.onEnergy?.();
                extra?.();
            },
        });
    const walkFast: typeof walkTo = (pts, maxTicks, label, extra) => once(`walk ${label}`, () => walkTo(pts, maxTicks, label, extra));
    const climb = (label: string, x: number, z: number, dir: RegExp, donePred: () => boolean) =>
        stepAct(label, async () => {
            const l = findLoc(k => Math.max(Math.abs(k.x - x), Math.abs(k.z - z)) <= 3 && (k.optionsWithIndex ?? []).some((o: any) => dir.test(o.text ?? '')));
            if (l) await s.sdk.sendInteractLoc(l.x, l.z, l.id, opIndex(l, dir));
        }, donePred, 10, 4);

    const atk0 = skillInfo(s, 'Attack').experience;
    const str0 = skillInfo(s, 'Strength').experience;
    let phaseTick = s.tick();
    const markPhase = () => {
        const now = s.tick();
        const dt = now - phaseTick;
        phaseTick = now;
        return dt;
    };

    // 1. Almera -> Raft -> Hudon -> Rock -> Tree -> Barrel -> Hadley bookcase.
    await once('almera', async () => {
        let almeraErr = 'Dialog did not open';
        for (let attempt = 0; attempt < 5 && !s.sdk.getDialog()?.isOpen && !stop(); attempt++) {
            opts.onEnergy?.();
            if (attempt > 0 || !inBox(2520, 3493, 2524, 3497)) {
                await walkTo([{ x: 2522, z: 3494, tol: 1 }], 25, 'to almera');
            }
            const a = s.sdk.findNearbyNpc(/^almera$/i);
            if (a) {
                await s.direct({ type: 'interactNpc', npcIndex: a.index, optionIndex: 1, reason: 'SDK' });
                if (await waitUntil(s, () => !!s.sdk.getDialog()?.isOpen || stop(), { timeoutTicks: 8 })) break;
            }
            const talkAlmera = await s.bot.talkTo(/^almera$/i);
            if (talkAlmera.success || s.sdk.getDialog()?.isOpen) break;
            almeraErr = talkAlmera.message ?? almeraErr;
            await waitTicks(s, 1);
        }
        if (!s.sdk.getDialog()?.isOpen) throw Error(`talk Almera failed: ${almeraErr}`);
        const almeraDone = await converse([/how can i help/i], () => sawDialog(/small raft out back|you are kind|have you seen my boy/i) && !s.sdk.getDialog()?.isOpen, 40);
        if (!almeraDone) throw Error('Almera dialogue incomplete');
    });
    const phAlm = markPhase();

    const onIsland = () => inBox(2510, 3476, 2514, 3481);
    const crossToLedge = async (withHudon: boolean) => {
        const trip = withHudon ? '' : ' again';
        await walkFast([{ x: 2511, z: 3494, tol: 1 }], withHudon ? 40 : 120, `to raft${trip}`);
        await stepAct(`board raft${trip}`, () => opLoc(LOC.raft), onIsland, 10, 14);
        if (withHudon) await once('hudon', async () => {
            const hudonProof = /fine alone|so you're still here|find that treasure soon/i;
            let ok = await converse([], () => sawDialog(hudonProof) && !s.sdk.getDialog()?.isOpen, 24);
            for (let i = 0; i < 2 && !ok && !stop(); i++) {
                await walkTo([{ x: 2512, z: 3481, tol: 0 }], 15, 'to hudon');
                const h = s.sdk.findNearbyNpc(/^hudon$/i);
                if (h) await s.direct({ type: 'interactNpc', npcIndex: h.index, optionIndex: 1, reason: 'SDK' });
                await waitUntil(s, () => !!s.sdk.getDialog()?.isOpen || stop(), { timeoutTicks: 6 });
                ok = await converse([], () => sawDialog(hudonProof) && !s.sdk.getDialog()?.isOpen, 24);
            }
            if (!ok) throw Error('Hudon dialogue incomplete');
        });
        await walkFast([{ x: 2512, z: 3477, tol: 0 }], 20, `to rock bank${trip}`);
        await stepAct(`rope rock${trip}`, async () => {
            const roped = findLoc(l => l.id === 1997 && l.x === LOC.rock.x && l.z === LOC.rock.z);
            if (!roped) await useOnLoc(ITEM.rope, LOC.rock);
        }, () => near(LOC.rock.x + 1, LOC.rock.z, 0), 12, 3);
        await stepAct(`rope tree${trip}`, () => useOnLoc(ITEM.rope, LOC.tree), () => inBox(2510, 3462, 2513, 3464), 10, 3);
    };

    await crossToLedge(true);
    await rideBarrel('barrel');

    await walkFast([{ x: 2517, z: 3427, tol: 2 }], 40, 'to hadley');
    await climb('hadley up', 2517, 3428, /climb-up/i, () => posOf(s)?.level === 1);
    await stepAct('bookcase', () => opLoc(LOC.bookcase), () => has(ITEM.book), 10, 3);
    const readDone = await stepAct('read book', async () => {
        const b = inv().find(x => x.id === ITEM.book);
        if (b) await s.direct({ type: 'useInventoryItem', slot: b.slot, optionIndex: 1, reason: 'SDK' });
    }, () => !!s.sdk.getState()?.modalOpen || sawMsg(/book is old/i), 4, 3).then(() => true).catch(() => false);
    if (!readDone) throw Error('failed reading Book on Baxtorian');
    if (s.sdk.getState()?.modalOpen) void s.direct({ type: 'closeModal', reason: 'SDK' });
    await climb('hadley down', 2518, 3429, /climb-down/i, () => posOf(s)?.level === 0);
    const phHad = markPhase();

    // 2. Hadley -> Golrie cellar -> Pebble -> Ring of dueling directly to CW -> Tomb.
    const syncWaterfallPfm = createPfmSustainer(s);
    const khazardPfm = (maxZ: number) => () => {
        const p = posOf(s);
        syncWaterfallPfm(!!p && p.worldZ <= maxZ);
    };
    const tombPfm = () => {
        const p = posOf(s);
        syncWaterfallPfm(!!p && (p.worldZ <= 3270 || p.worldZ >= 3380));
    };
    await walkFast([{ x: 2533, z: 3156, tol: 2 }], 260, 'hadley to golrie cellar', khazardPfm(3285));

    const inCellar = () => (posOf(s)?.worldZ ?? 0) > 9500 && (posOf(s)?.worldZ ?? 0) < 9600;
    await climb('cellar down', 2533, 3155, /climb-down/i, inCellar);
    await stepAct('golrie crate', () => { syncWaterfallPfm(true); return opLoc(LOC.golrieCrate); }, () => has(ITEM.golrieKey), 25, 4);
    await walkFast([{ x: 2515, z: 9574, tol: 0 }], 90, 'to golrie gate', () => syncWaterfallPfm(true));
    await stepAct('golrie gate', () => { syncWaterfallPfm(true); return useOnLoc(ITEM.golrieKey, LOC.golrieGate); }, () => inBox(2502, 9576, 2523, 9593), 10, 6);
    await pray(false);

    let golrieShut = 0;
    const gotPebble = () => {
        golrieShut = s.sdk.getDialog()?.isOpen ? 0 : golrieShut + 1;
        if (!has(ITEM.pebble) || has(ITEM.golrieKey)) return false;
        if (!opts.afterGolrie) return true;
        return (sawDialog(/take care golrie/i) && !s.sdk.getDialog()?.isOpen) || golrieShut >= 5;
    };
    await stepAct('talk golrie', async () => {
        const g = s.sdk.findNearbyNpc(/^golrie$/i);
        if (g) await s.direct({ type: 'interactNpc', npcIndex: g.index, optionIndex: 1, reason: 'SDK' });
        await converse([], gotPebble, 30);
    }, gotPebble, 3, 2);
    if (!opts.afterGolrie && s.sdk.getDialog()?.isOpen) {
        await s.direct({ type: 'closeModal', reason: 'SDK' });
    }

    if (opts.afterGolrie) {
        await stepAct('golrie gate exit', () => opLoc(LOC.golrieGate), () => !inBox(2502, 9576, 2523, 9593), 10, 6);
        await pray(true);
        await walkFast([{ x: 2533, z: 9556, tol: 1 }], 40, 'to golrie cellar ladder', () => syncWaterfallPfm(true));
        await climb('cellar up', 2533, 9555, /climb-up/i, () => (posOf(s)?.worldZ ?? 0) < 4000);
        await pray(false);
        await opts.afterGolrie();
    }
    const phGol = markPhase();

    if (opts.skipCwTeleportToTomb) {
        await walkFast([{ x: 2557, z: 3444, tol: 2 }], 300, 'to glarial tomb', tombPfm);
        await pray(false);
    } else {
        // Teleport out of Golrie's room straight to Castle Wars, toggling PFM during walk via skipGuardWalk.
        await once('ring to castle wars again', () => rubRingOfDueling(s, /castle wars/i, CASTLE_WARS_LAND, stop));
        await once('castle wars to tomb', () => walkCastleWarsNorth(s, { x: 2557, z: 3444, tol: 2 }, 300, stop, 'cw to tomb', () => {
            opts.onEnergy?.();
            tombPfm();
        }));
        await pray(false);
    }
    const phCw = markPhase();

    // 3. Tomb: drop only banned weapons/runes (keep Ring, Amulet, and all potions).
    const tombDropIds = Array.from(new Set([...RUNES, ITEM.scim, ...(opts.extraTombDropIds ?? [])]));
    await once('take off banned items', async () => {
        for (const eq of s.sdk.getEquipment()) {
            if (tombDropIds.includes(eq.id)) {
                await s.bot.unequipItem(eq);
                await waitUntil(s, () => !s.sdk.getEquipment().some(e => e.id === eq.id) || stop(), { timeoutTicks: 5 });
            }
        }
    });
    const targetDropCount = keep('tomb drops', () => new Map(tombDropIds.map(id => [id, cnt(id)] as const).filter(([, have]) => have > 0)));
    const activeDropIds = [...targetDropCount.keys()];
    await once('drop banned items', async () => {
        for (let i = 0; i < 8 && activeDropIds.some(has) && !stop(); i++) {
            const batch = inv().filter(x => activeDropIds.includes(x.id)).slice(0, 4);
            await Promise.all(batch.map(r => s.direct({ type: 'dropItem', slot: r.slot, reason: 'SDK' })));
            await waitUntil(s, () => batch.every(b => inv().every(x => x.slot !== b.slot || x.id !== b.id)) || stop(), { timeoutTicks: 2 });
        }
        if (activeDropIds.some(has)) throw Error(`failed dropping banned Tomb items: ${activeDropIds.filter(has).join(',')}`);
    });

    await pray(true);
    await visitGlarialTomb(s, stop, { stepAct, walkFast, climb, pfm: () => syncWaterfallPfm(true) });
    await pray(false);
    const phTomb = markPhase();

    await once('pick up tomb drops', async () => {
        let lastPickupSentAt = -10;
        let lastPickupId = -1;
        for (let i = 0; i < 24 && activeDropIds.some(id => cnt(id) < (targetDropCount.get(id) ?? 1)) && !stop(); i++) {
            opts.onEnergy?.();
            const missing = activeDropIds.filter(r => cnt(r) < (targetDropCount.get(r) ?? 1));
            const nextId = missing.find(r => r !== lastPickupId || s.tick() - lastPickupSentAt >= 2) ?? missing[0]!;
            const g = (s.sdk.getState()?.groundItems ?? []).filter((x: any) => x.id === nextId).sort((a: any, b: any) => (a.distance ?? 99) - (b.distance ?? 99))[0];
            if (g) {
                lastPickupSentAt = s.tick();
                lastPickupId = nextId;
                await s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: nextId, reason: 'SDK' });
            }
            await waitTicks(s, 1);
        }
        if (activeDropIds.some(id => cnt(id) < (targetDropCount.get(id) ?? 1))) {
            throw Error(`failed recovering Tomb drops: ${activeDropIds.map(id => `${id}:${cnt(id)}/${targetDropCount.get(id)}`).join(' ')}`);
        }
    });

    // 4. Waterfall Dungeon -> Baxtorian key -> Puzzle room -> Pillars -> Statue -> Chalice -> Exit.
    await crossToLedge(false);
    const inFalls = () => inBox(2555, 9860, 2615, 9925);
    await pray(true);
    await stepAct('ledge door', () => opLoc(LOC.ledgeDoor), inFalls, 10, 4);
    const phPick = markPhase();

    await walkFast([{ x: 2574, z: 9873, tol: 2 }, { x: 2584, z: 9876, tol: 2 }, { x: 2589, z: 9887, tol: 1 }], 60, 'falls crate', () => syncWaterfallPfm(true));
    await stepAct('falls crate', () => { syncWaterfallPfm(true); return opLoc(LOC.baxCrate); }, () => has(ITEM.baxKey), 10, 4);
    await walkFast([{ x: 2584, z: 9876, tol: 2 }, { x: 2569, z: 9876, tol: 2 }, { x: 2564, z: 9880, tol: 0 }], 50, 'double door', () => syncWaterfallPfm(true));

    const doorShut = () => !!findLoc(l => (l.id === 1516 || l.id === 1519) && l.z === 9881 && Math.abs(l.x - 2564.5) <= 1);
    const openDoubleDoor = async () => {
        const d = findLoc(l => (l.id === 1516 || l.id === 1519) && l.z === 9881 && Math.abs(l.x - 2564.5) <= 1);
        if (d) await opLoc({ id: d.id, x: d.x, z: d.z }, /^open$/i);
    };
    await stepAct('open double door', openDoubleDoor, () => !doorShut(), 6, 4);

    await pray(true);
    const pastGiantDoor = () => inBox(2562, 9894, 2572, 9901);
    await once('giant room', async () => {
        let keySent = -99;
        for (let i = 0; i < 45 && !pastGiantDoor() && !stop(); i++) {
            opts.onEnergy?.();
            syncWaterfallPfm(true);
            if (doorShut()) {
                await openDoubleDoor();
            } else if (s.tick() - keySent >= 3) {
                keySent = s.tick();
                await useOnLoc(ITEM.baxKey, LOC.giantDoor);
            }
            await waitTicks(s, 1);
        }
        if (!pastGiantDoor()) throw Error('failed crossing giant room');
    });

    await stepAct('puzzle door', () => useOnLoc(ITEM.baxKey, LOC.puzzleDoor), () => inBox(2561, 9902, 2570, 9917), 10, 4);
    await pray(false);

    // Apply all 18 runes on the exact 2-tick p_delay(0) rhythm without extra waitTicks waste.
    const runesBeforePillars = keep('runes before pillars', () => new Map(RUNES.map(id => [id, cnt(id)])));
    for (const [px, pz] of PILLARS) {
        for (const id of RUNES) {
            const before = cnt(id);
            const sentAt = behind() ? -99 : s.tick();
            await stepAct(`pillar ${px},${pz} ${id}`, () => useOnLoc(id, { id: LOC.pillar, x: px, z: pz }),
                () => cnt(id) < before || sawMsg(/remember putting that type/i), 5, 3);
            while (s.tick() < sentAt + 2 && !stop()) await waitTicks(s, 1);
        }
    }
    if (!behind() && RUNES.some(id => cnt(id) > (runesBeforePillars.get(id) ?? 0) - 6)) {
        throw Error(`pillar runes not consumed as expected: ${RUNES.map(id => `${id}:${cnt(id)}/${runesBeforePillars.get(id)}`).join(' ')}`);
    }

    await stepAct('statue', () => useOnLoc(ITEM.amulet, LOC.statue), () => inBox(2598, 9895, 2610, 9920), 10, 9);

    // Ensure 5 free slots before claiming reward from chalice.
    const freeDropIds = [229, ITEM.book, ITEM.pebble];
    for (let i = 0; i < 4 && !behind() && inv().length > 23 && !stop(); i++) {
        const dropBatch = inv().filter(x => freeDropIds.includes(x.id)).slice(0, 5);
        if (dropBatch.length === 0) break;
        await Promise.all(dropBatch.map(x => s.direct({ type: 'dropItem', slot: x.slot, reason: 'SDK' })));
        await waitTicks(s, 1);
    }
    if (!behind() && inv().length > 23) throw Error(`needs 5 free slots for Chalice reward, has ${28 - inv().length}`);

    const atkBeforeChalice = keep('attack before chalice', () => skillInfo(s, 'Attack').experience);
    await stepAct('chalice', () => useOnLoc(ITEM.urn, LOC.chalice), () => skillInfo(s, 'Attack').experience - atkBeforeChalice >= 300_000, 10, 6);
    const phFalls = markPhase();

    if (opts.exitFalls !== false) {
        // Exit raised room & falls to 2527,3413 with PFM back on across the giant rooms.
        await pray(true);
        await walkFast([{ x: 2604, z: 9901, tol: 1 }], 25, 'raised room exit', () => syncWaterfallPfm(true));
        await stepAct('raised door', () => { syncWaterfallPfm(true); return useOnLoc(ITEM.baxKey, { id: 2002, x: 2604, z: 9900 }); }, () => inBox(2562, 9894, 2572, 9901), 10, 6);
        await stepAct('south giant door', () => { syncWaterfallPfm(true); return useOnLoc(ITEM.baxKey, LOC.giantDoor); }, () => !findLoc(l => l.id === 2002 && l.x === LOC.giantDoor.x && l.z === LOC.giantDoor.z), 10, 4);
        await walkFast([{ x: 2568, z: 9891, tol: 1 }, { x: 2565, z: 9883, tol: 1 }], 45, 'return giant room', () => syncWaterfallPfm(true));
        await stepAct('return double door', openDoubleDoor, () => !doorShut(), 6, 3);
        await walkFast([{ x: 2564, z: 9880, tol: 1 }, { x: 2584, z: 9876, tol: 2 }, { x: 2575, z: 9863, tol: 1 }], 60, 'return ledge exit', () => syncWaterfallPfm(true));
        await stepAct('falls exit', () => opLoc({ id: 2000, x: 2575, z: 9861 }), () => near(2511, 3463, 3), 10, 4);
        await pray(false);
        await rideBarrel('return barrel');
    }
    const phExit = markPhase();

    return {
        attackXp: skillInfo(s, 'Attack').experience - atk0,
        strengthXp: skillInfo(s, 'Strength').experience - str0,
        phases: { alm: phAlm, had: phHad, gol: phGol, cw: phCw, tomb: phTomb, pick: phPick, falls: phFalls, exit: phExit },
    };
}

/** True when the Waterfall route is done and the weapon is there, so that only the swings are left. */
export const resumesAtSwings = (o: { attack: number; prayer: number; items: readonly { id: number }[] }, weaponId: MeleeWeaponId): boolean =>
    o.attack >= 80 && o.prayer >= 43 && o.items.some(i => i.id === weaponId);

export async function runMeleePvpSpecialist(
    s: Session,
    opts: {
        botName?: string;
        board: 'attack' | 'strength' | 'defence' | 'hitpoints';
        supplierName: string;
        tankNames: readonly string[];
        cap: number;
        t0: number;
        stop: StopFn;
        weaponId?: MeleeWeaponId;
        /** Default: normal swings with a scimitar, a relog for each swing with the Rune 2h sword (SWING_MODE). */
        swingMode?: SwingMode;
        /** Where the swings happen (SWING_PLACE). The Duel Arena needs normal swings. */
        place?: SwingPlace;
        /** All boards of the account in their order (resolveBoardOrder). More than one needs normal swings. */
        boards?: readonly MeleeBoard[];
        /** Ends at the Keep post, before the first swing, to measure the setup alone (SETUP_ONLY=1). */
        setupOnly?: boolean;
        onRetireSession?: (sess: Session) => void;
        /** The steps that an earlier session of this run has done, for the return after a lost connection. */
        memo?: RouteMemo;
        /** Another kit than meleePvpCoreKit, for a run that takes no duels. */
        kit?: readonly KitSpecItem[];
        /** Beside Golrie's cellar, inside the gnome maze, with the ring of dueling still in the pack. */
        afterGolrie?: () => Promise<void>;
        /** In the chalice room with the Waterfall reward. It takes the place of the swings and gives the last message. */
        afterWaterfall?: (setupDetail: string) => Promise<string>;
        runWaterfallFn?: (o: { session: Session; stop: StopFn; cap: number; food: { id: number; heal: number; count: number; eatAt: number; crossAt: number }; mighty: boolean; exitFalls: boolean; keepAlive: boolean; protectMelee?: boolean; tombHoldIds?: readonly number[]; looseRailing?: boolean; superEnergy?: boolean }) => Promise<unknown>;
    },
): Promise<{ session: Session; message: string }> {
    assertNoIronmanAtKeep([s.name, opts.supplierName, ...opts.tankNames]);
    const skill = opts.board === 'attack' ? 'Attack' : opts.board === 'strength' ? 'Strength' : opts.board === 'defence' ? 'Defence' : 'Hitpoints';
    const weaponId = opts.weaponId ?? resolveMeleeWeaponId();
    const nextWeaponId = resolveNextWeaponId();
    const swingMode = opts.swingMode ?? resolveSwingMode(weaponId);
    const boards = opts.boards ?? resolveBoardOrder(opts.board);
    const setupOnly = opts.setupOnly ?? process.env.SETUP_ONLY === '1';
    const place = opts.place ?? resolveSwingPlace();
    if (place === 'duel' && swingMode !== 'normal') throw Error('SWING_PLACE=duel needs normal swings (SWING_MODE=normal)');
    if (boards.length > 1 && swingMode !== 'normal') throw Error('FIRST_BOARDS and NEXT_BOARDS need normal swings (SWING_MODE=normal)');
    if (nextWeaponId !== null && swingMode !== 'normal') throw Error('NEXT_WEAPON_ID needs normal swings (SWING_MODE=normal)');
    const kit = opts.kit ?? (process.env.MELEE_KIT === 'slayer' ? SLAYER_MELEE_KIT : meleeRunKit(weaponId, nextWeaponId));
    const targetTicks = SPECIALIST_TARGETS[opts.board].targetTicks;
    const elapsed = () => s.tick() - opts.t0;
    const milestone = (step: string, extra = '') => {
        console.log(`MILESTONE ${step} tick=${elapsed()}${extra ? ' ' + extra : ''}`);
    };

    const syncCwPfm = createPfmSustainer(s);
    const starterJunkIds = new Set<number>([1351, 590, 303, 315, 1925, 1931, 2309, 1265, 1205, 1277, 1171, 841, 882, 558, 559]);
    const ensureRunAndEnergy = () => {
        const drops = s.sdk.getInventory().filter(i => i.id === 229 || starterJunkIds.has(i.id)).slice(0, 4);
        for (const drop of drops) void s.direct({ type: 'dropItem', slot: drop.slot, reason: 'SDK' });
    };

    /** Trains the boards one after the other from the place of the swings. A board at 99 ends at once. */
    const runBoards = async (setupDetail: string): Promise<{ session: Session; message: string }> => {
        const ownedNames = [...tradePartners(readServerHost(resolve(import.meta.dir, '..'), opts.botName ?? s.name))];
        // The stop of openBot waits too, until this function ends (stop-hold.ts).
        const hold = place === 'duel' ? holdSessionStop(s.sdk, { calm: true }) : null;
        const stop = place === 'duel' ? duelStage(s, opts.stop) : opts.stop;
        try {
            const done: string[] = [];
            const reports: string[] = [];
            for (const board of boards) {
                const report = await runWildyPvpSwings(s, {
                    board,
                    weaponId: boardWeapon(board, weaponId, nextWeaponId),
                    targetLevel: resolveSwingTarget(),
                    tankNames: opts.tankNames,
                    supplierName: potionCarrier(opts.supplierName, opts.tankNames),
                    place,
                    shouldStop: stop,
                    ownedNames,
                });
                const at = elapsed();
                done.push(`${board}=${skillInfo(s, MELEE_BOARD_SKILL[board]).baseLevel}@${at}`);
                reports.push(formatSwingReport(report));
                milestone(`board_${board}`, `${done.at(-1)} ${reports.at(-1)}`);
            }
            const boardTicks = elapsed();
            // The server refuses a logout during a duel (logout.rs2), so fight the last one out. All boards are complete.
            if (place === 'duel') {
                await runWildyPvpSwings(s, {
                    board: boards.at(-1)!, weaponId: boardWeapon(boards.at(-1)!, weaponId, nextWeaponId), targetLevel: 100, tankNames: opts.tankNames, supplierName: potionCarrier(opts.supplierName, opts.tankNames),
                    place, shouldStop: stop, ownedNames, until: () => !inDuelPit(posOf(s)),
                });
            }
            return { session: s, message: `${done.join(' ')} ticks=${boardTicks} ${setupDetail} ${reports.join(' ')}` };
        } finally {
            hold?.release({ stay: true });
        }
    };

    // A session that comes back after a lost connection has the route behind it: go on with the boards.
    if (place === 'duel' && resumesAtSwings({ attack: skillInfo(s, 'Attack').baseLevel, prayer: skillInfo(s, 'Prayer').baseLevel, items: [...s.sdk.getInventory(), ...s.sdk.getEquipment()] }, weaponId)) {
        milestone('resume', `at=${posOf(s)?.worldX},${posOf(s)?.worldZ} pit=${inDuelPit(posOf(s))}`);
        if (!inDuelPit(posOf(s))) {
            await setPrayerState(s, PROTECT_MELEE_INDEX, false, opts.stop);
            await goToDuelLobby(s, opts.stop);
        }
        await setAutoRetaliate(s, false);
        await equipItemById(s, weaponId, opts.stop, meleeWeaponName(weaponId));
        return runBoards(`resumed=${elapsed()}`);
    }

    let gone = false;
    void s.ended?.then(() => { gone = true; });
    const steps = routeSteps(opts.memo ?? newRouteMemo(), () => !gone,
        process.env.ROUTE_STEP_LOG === '1' ? label => console.log(`ROUTE_STEP tick=${elapsed()} ${label}`) : undefined);
    milestone(steps.behind() ? 'return' : 'start', steps.behind() ? `after=${[...opts.memo!.done].at(-1)?.replaceAll(' ', '_')} at=${posOf(s)?.worldX},${posOf(s)?.worldZ}` : '');
    // Drop tutorial runes & tail items first, leaving 7 unstackable tools dropped mid-walk.
    await steps.once('tutorial', () => startAndExitTutorial(s, new Set(), opts.stop, 28 - kitSlotTotal(kit)));
    const tTut = elapsed();
    milestone('tutorial');

    await steps.once('kit', () => receiveSupplyKit(s, opts.supplierName, kit, opts.stop, {
        altSlots: new Map([[3016, { allowedIds: SUPER_ENERGY_IDS, satisfied: () => true }]]),
    }));
    const tKit = elapsed();
    milestone('kit', `slots=${s.sdk.getInventory().length}`);

    // Magic 7 opens the ring spells. The runes are in the kit of the Slayer opening only.
    if (kit.some(k => k.id === 558)) await steps.once('wind strikes', async () => {
        const at = elapsed();
        await trainMagicToLevel(s, 7, opts.stop, TOMB_SAFE_HITPOINTS);
        milestone('strikes', `magic=${skillInfo(s, 'Magic').baseLevel} hitpoints=${skillInfo(s, 'Hitpoints').baseLevel} ticks=${elapsed() - at}`);
    });
    if (kit.some(k => k.id === 1725)) await steps.once('amulet', () => equipFirstAvailableId(s, [1725, 1731], opts.stop, 'Amulet of strength/power'));
    await steps.once('ring to castle wars', () => rubRingOfDueling(s, /castle wars/i, { x: 2440, z: 3090 }, opts.stop));
    let lastBoneBuryTick = -10;
    await steps.once('castle wars to almera', () => walkCastleWarsNorth(
        s,
        { x: 2522, z: 3494, tol: 1 },
        340,
        opts.stop,
        'castle wars to almera',
        () => {
            ensureRunAndEnergy();
            const p = posOf(s);
            if (p && p.worldZ <= 3265) {
                if (s.tick() - lastBoneBuryTick < 2) return;
                const bone = s.sdk.getInventory().find(i => i.id === 536);
                if (bone) {
                    lastBoneBuryTick = s.tick();
                    void s.direct({ type: 'useInventoryItem', slot: bone.slot, optionIndex: 1, reason: 'SDK' });
                }
            } else {
                syncCwPfm(true);
            }
        },
    ));
    if (countById(s.sdk.getInventory(), 536) > 0 || skillInfo(s, 'Prayer').baseLevel < 43) {
        await buryBonesTo43(s, opts.stop);
    }
    const tPray = elapsed();
    milestone('prayer43', `prayer=${skillInfo(s, 'Prayer').baseLevel}`);
    await steps.beforeNext(() => setPrayerState(s, PROTECT_MELEE_INDEX, false, opts.stop));
    const tAlmera = elapsed();
    milestone('almera');

    let wfPhases: WaterfallPhases | undefined;
    if (opts.runWaterfallFn) {
        await opts.runWaterfallFn({
            session: s,
            stop: opts.stop,
            cap: Math.max(300, opts.cap - elapsed()),
            food: { id: 385, heal: 20, count: 6, eatAt: 8, crossAt: 9 },
            mighty: false,
            exitFalls: true,
            keepAlive: true,
            protectMelee: true,
            tombHoldIds: [weaponId, ...(nextWeaponId === null ? [] : [nextWeaponId])],
            looseRailing: true,
            superEnergy: true,
        });
    } else {
        wfPhases = (await runSpecialistWaterfall(s, opts.stop, {
            steps,
            onEnergy: ensureRunAndEnergy,
            // goToDuelLobby rubs the ring of dueling, and the server lets it work in the chalice room.
            exitFalls: place !== 'duel',
            ...(weaponId === DEFAULT_MELEE_WEAPON_ID ? {} : { extraTombDropIds: [weaponId, ...(nextWeaponId === null ? [] : [nextWeaponId])] }),
            ...(opts.afterGolrie ? { afterGolrie: opts.afterGolrie } : {}),
        })).phases;
    }
    const tWaterfall = elapsed();
    milestone('waterfall', `atk=${skillInfo(s, 'Attack').baseLevel} str=${skillInfo(s, 'Strength').baseLevel} at=${posOf(s)?.worldX},${posOf(s)?.worldZ}`);

    if (opts.afterWaterfall) {
        return { session: s, message: await opts.afterWaterfall(`weapon=${weaponId} alm=${tAlmera} wf=${tWaterfall - tAlmera}`) };
    }

    // Drop Waterfall rewards and equip Keep melee gear while running straight from barrel (2527,3413) to Ardougne lever under Protect from Melee.
    const postWaterfallJunk = new Set<number>([1601, 2357, 299, 297, 298, 292, 293, 294, 295, 296, 229, 954]);
    // The amulet opens the fire giants to the Slayer run.
    if (process.env.MELEE_KIT === 'slayer') postWaterfallJunk.delete(295);
    if (place === 'duel') {
        for (const i of s.sdk.getInventory().filter(i => postWaterfallJunk.has(i.id))) void s.direct({ type: 'dropItem', slot: i.slot, reason: 'SDK' });
        await setPrayerState(s, PROTECT_MELEE_INDEX, false, opts.stop);
        await goToDuelLobby(s, opts.stop);
        milestone('duel_arena', `at=${posOf(s)?.worldX},${posOf(s)?.worldZ}`);
    } else {
        let preEquippedWait = -10;
        await walkWaypoints(s, [{ x: ARDY_LEVER.x, z: ARDY_LEVER.z, tol: 1 }], 120, opts.stop, 'waterfall exit to ardougne lever', {
            ignoreMeleeHunters: true,
            ignoreLiveHunters: true,
            skipGuardWalk: true,
            onTickExtra: () => {
                ensureRunAndEnergy();
                syncCwPfm(true);
                if (s.tick() - preEquippedWait >= 2) {
                    const gear = s.sdk.getInventory().find(i => i.id === weaponId);
                    if (gear) {
                        const wieldOp = (gear.optionsWithIndex ?? []).find((o: any) => /wield|wear|equip/i.test(o.text ?? ''))?.opIndex ?? 2;
                        preEquippedWait = s.tick();
                        void s.direct({ type: 'useInventoryItem', slot: gear.slot, optionIndex: wieldOp, reason: 'SDK' });
                    }
                }
                const junk = s.sdk.getInventory().find(i => postWaterfallJunk.has(i.id));
                if (junk) void s.direct({ type: 'dropItem', slot: junk.slot, reason: 'SDK' });
            },
        });
        await setPrayerState(s, PROTECT_MELEE_INDEX, false, opts.stop);
        await pullArdougneLeverToWildy(s, opts.stop);
        milestone('wildy_keep', `at=${posOf(s)?.worldX},${posOf(s)?.worldZ}`);

        await walkWaypoints(s, [{ ...KEEP_SPECIALIST_POST, tol: 0 }], 30, opts.stop, 'step to keep post');
    }
    await setAutoRetaliate(s, false);
    await equipItemById(s, weaponId, opts.stop, meleeWeaponName(weaponId));
    await equipFirstAvailableId(s, [1725, 1731], opts.stop, 'Amulet of strength/power');

    const setupTicks = elapsed();
    const almStep = `tut${tTut}/kit${tKit - tTut}/pry${tPray - tKit}/cwa${tAlmera - tPray}`;
    const wfStep = wfPhases
        ? ` wfStep=a${wfPhases.alm}/h${wfPhases.had}/g${wfPhases.gol}/c${wfPhases.cw}/t${wfPhases.tomb}/p${wfPhases.pick}/f${wfPhases.falls}/e${wfPhases.exit}`
        : '';
    const setupDetail = `weapon=${weaponId} setup=${setupTicks} alm=${tAlmera} almStep=${almStep} wf=${tWaterfall - tAlmera}${wfStep} lev=${setupTicks - tWaterfall}`;
    milestone('setup', setupDetail);
    if (setupOnly) return { session: s, message: `setupOnly ticks=${setupTicks} ${setupDetail}` };
    if (swingMode === 'normal') return runBoards(setupDetail);
    const {
        session: finalSess,
        totalTicks,
        swings,
        nonZeroDtSwings,
        nzLvlCount,
        nzWaitCount,
        nzSamples,
        timeoutSwings,
        recenterSwings,
    } = await runWildyPvpRelogLoop(s, {
        botName: opts.botName ?? s.name,
        board: opts.board,
        skill,
        targetLevel: 99,
        tankNames: opts.tankNames,
        setupTicks,
        cap: opts.cap,
        shouldStop: opts.stop,
        requiredWeaponId: weaponId,
        onRetireSession: opts.onRetireSession,
    });

    try {
        await finalSess.bot.dismissBlockingUI();
        const sk = skillInfo(finalSess, skill);
        console.log(`MILESTONE complete tick=${totalTicks} ${opts.board}=${sk.baseLevel} xp=${sk.experience} targetTicks=${targetTicks}`);
        if (sk.baseLevel < 99) throw Error(`${skill} finished at ${sk.baseLevel} (< 99), xp=${sk.experience}`);
        return {
            session: finalSess,
            message: `${opts.board}=${sk.baseLevel} xp=${sk.experience} ticks=${totalTicks} liveTarget=${targetTicks} ${setupDetail} pvp=${totalTicks - setupTicks} swings=${swings} nzDt=${nonZeroDtSwings}(lvl=${nzLvlCount},w=${nzWaitCount}) nz=[${nzSamples.join(';')}] to=${timeoutSwings} rec=${recenterSwings}`,
        };
    } catch (err) {
        await logoutSession(finalSess).catch(() => {});
        await closeWithin([finalSess], 3000).catch(() => {});
        throw err;
    }
}

/** One hit of a guardian of Glarial's tomb takes up to 14 (visitGlarialTomb). */
const TOMB_SAFE_HITPOINTS = 15;
/** The runes that the pillars of the Waterfall take stay in the pack. */
const PILLAR_RUNES = 6;

/** `hitpoints`: goes on with the strongest strike of the pack until this level. */
async function trainMagicToLevel(s: Session, targetLevel: number, stop: StopFn, hitpoints = 0): Promise<void> {
    const done = () => skillInfo(s, 'Magic').baseLevel >= targetLevel && skillInfo(s, 'Hitpoints').baseLevel >= hitpoints;
    const strike = () => {
        const magic = skillInfo(s, 'Magic').baseLevel, held = (id: number) => countById(s.sdk.getInventory(), id);
        if (hitpoints > 0 && magic >= 9 && held(557) >= PILLAR_RUNES + 2) return SPELLS.earthStrike;
        return hitpoints > 0 && magic >= 5 && held(555) > PILLAR_RUNES ? SPELLS.waterStrike : SPELLS.windStrike;
    };
    await setAutoRetaliate(s, false);
    const inCourtyard = (x: number, z: number) => x >= 3217 && x <= 3225 && z >= 3210 && z <= 3229;
    const deadline = s.tick() + (hitpoints > 0 ? 400 : 180);
    const avoid = new Map<number, number>();
    let activeTarget: number | null = null;
    let lastCastTick = -10;
    while (!stop() && !done()) {
        if (s.tick() >= deadline) throw Error(`Magic 1->${targetLevel} timed out at ${skillInfo(s, 'Magic').baseLevel}, Hitpoints ${skillInfo(s, 'Hitpoints').baseLevel}`);
        for (const [idx, exp] of avoid) if (s.tick() >= exp) avoid.delete(idx);
        const st = s.sdk.getState();
        const engaged = st?.player?.combat?.inCombat && st.player.combat.targetType === 'npc' ? st.player.combat.targetIndex : null;
        const selfSlot = (s.client as any)?.selfSlot;
        const target = pickCourtyardMagicTarget(st?.nearbyNpcs ?? [], {
            selfSlot,
            engagedTargetIndex: engaged,
            activeTargetIndex: activeTarget,
            avoid: new Set(avoid.keys()),
            zoneOk: inCourtyard,
        });
        if (!target || s.tick() - lastCastTick < 5) {
            await waitTicks(s, 1);
            continue;
        }
        await dismissContinueDialogs(s, stop, 2);
        if (stop() || done()) break;
        const xp0 = skillInfo(s, 'Magic').experience;
        const castAt = s.tick();
        activeTarget = target.index;
        lastCastTick = castAt;
        await s.direct({ type: 'spellOnNpc', npcIndex: target.index, spellComponent: strike(), reason: 'SDK' });
        const gotXp = await waitUntil(s, () => stop() || done() || skillInfo(s, 'Magic').experience > xp0, { timeoutTicks: 6 });
        if (done()) break;
        if (!gotXp || skillInfo(s, 'Magic').experience <= xp0) {
            avoid.set(target.index, s.tick() + 25);
            activeTarget = null;
            lastCastTick = -10;
            continue;
        }
        while (!stop() && !done() && s.tick() - castAt < 5) {
            if (activeContinueDialog(s)) await s.sdk.sendClickDialog(0);
            await waitTicks(s, 1);
        }
    }
}

async function enchantRingsTo80AtBank(s: Session, stop: StopFn): Promise<void> {
    const ALL_RING_IDS = [1637, 1638, 1639, 1640, 1643, 1644, 1645, 1646, 2550, 2552, 2554, 2556, 2558, 2560, 2562, 2564, 2566, 2570, 2572];
    const pickRingSpec = (lvl: number) => {
        if (lvl < 27) return { ringId: 1637, spell: SPELLS.enchantLvl1, label: 'Sapphire ring', untilLevel: 27 };
        if (lvl < 57) return { ringId: 1639, spell: SPELLS.enchantLvl2, label: 'Emerald ring', untilLevel: 57 };
        if (lvl < 68) return { ringId: 1643, spell: SPELLS.enchantLvl4, label: 'Diamond ring', untilLevel: 68 };
        return { ringId: 1645, spell: SPELLS.enchantLvl5, label: 'Dragonstone ring', untilLevel: 80 };
    };

    const deadline = s.tick() + 900;
    while (!stop() && skillInfo(s, 'Magic').baseLevel < 80) {
        if (s.tick() >= deadline) throw Error(`Enchant Magic -> 80 timed out at ${skillInfo(s, 'Magic').baseLevel}`);
        await openFreshBank(s, stop);
        await depositIds(s, [...ALL_RING_IDS, 558, 2435, 386], stop);
        const lvl = skillInfo(s, 'Magic').baseLevel;
        if (lvl >= 80) break;
        const spec = pickRingSpec(lvl);
        const freeSlots = Math.max(0, 28 - s.sdk.getInventory().length);
        const row = s.sdk.getState()?.bank?.items.find(i => i.id === spec.ringId);
        const take = Math.min(freeSlots, row?.count ?? 0);
        if (!row || take <= 0) throw Error(`out of ${spec.label} in bank at Magic ${lvl}`);
        await withdrawExactCount(s, spec.ringId, take, stop, spec.label);
        await closeBankClean(s, stop);

        let lastCast = -10;
        let dryCasts = 0;
        while (!stop() && skillInfo(s, 'Magic').baseLevel < spec.untilLevel) {
            if (activeContinueDialog(s)) await s.sdk.sendClickDialog(0);
            const ring = s.sdk.getInventory().find(i => i.id === spec.ringId);
            if (!ring) break;
            if (s.tick() - lastCast < 3) {
                await waitTicks(s, 1);
                continue;
            }
            const xp0 = skillInfo(s, 'Magic').experience;
            lastCast = s.tick();
            await s.direct({ type: 'spellOnItem', slot: ring.slot, spellComponent: spec.spell, reason: 'SDK' });
            await waitUntil(s, () => skillInfo(s, 'Magic').experience > xp0 || stop(), { timeoutTicks: 4 });
            if (skillInfo(s, 'Magic').experience <= xp0) {
                dryCasts++;
                if (dryCasts >= 4) throw Error(`enchant ${spec.label} gave no Magic XP at Magic ${skillInfo(s, 'Magic').baseLevel}`);
            } else {
                dryCasts = 0;
            }
        }
        await waitTicks(s, 2);
        await dismissContinueDialogs(s, stop, 3);
    }

    await openFreshBank(s, stop);
    await depositIds(s, [...ALL_RING_IDS, 558, 555, 557, 564, 2435, 386], stop);
    await withdrawExactCount(s, 2434, 5, stop, 'Prayer potion(4)');
    await withdrawExactCount(s, 385, 3, stop, 'Shark');
    await closeBankClean(s, stop);
}

async function slashWebAt(s: Session, wx: number, wz: number, stop: StopFn): Promise<void> {
    const deadline = s.tick() + 45;
    while (!stop() && s.tick() < deadline) {
        const web = (s.sdk.getState()?.nearbyLocs ?? []).find(
            (l: any) => l.id === 733 && l.x === wx && l.z === wz && (l.optionsWithIndex ?? []).some((o: any) => /slash/i.test(o.text ?? '')),
        );
        if (!web) return;
        const knife = s.sdk.getInventory().find(i => i.id === 946);
        if (!knife) throw Error(`missing Knife to slash web at ${wx},${wz}`);
        await s.direct({ type: 'useItemOnLoc', itemSlot: knife.slot, x: wx, z: wz, locId: web.id, reason: 'SDK' });
        await waitTicks(s, 3);
    }
    if ((s.sdk.getState()?.nearbyLocs ?? []).some((l: any) => l.id === 733 && l.x === wx && l.z === wz)) {
        throw Error(`failed to slash web at ${wx},${wz}`);
    }
}

async function walkKeepToMageArenaHut(s: Session, stop: StopFn): Promise<void> {
    await walkWaypoints(s, [{ x: 3158, z: 3950, tol: 0 }], 60, stop, 'keep to north web');
    await slashWebAt(s, 3158, 3951, stop);
    await walkWaypoints(s, [{ x: 3158, z: 3952, tol: 0 }], 15, stop, 'step north past keep web');
    await walkWaypoints(s, [{ x: 3096, z: 3957, tol: 1 }], 120, stop, 'keep web to mage arena webs');
    await slashWebAt(s, 3095, 3957, stop);
    await slashWebAt(s, 3093, 3957, stop);
    await walkWaypoints(s, [{ x: 3091, z: 3957, tol: 1 }], 30, stop, 'webs to mage arena lever');
}

async function runWildyMagicDefenceLoop(
    s: Session,
    opts: {
        targetLevel: number;
        tankNames: readonly string[];
        stop: StopFn;
    },
): Promise<void> {
    await setAutoRetaliate(s, false);
    await equipItemById(s, 2414, opts.stop, 'Zamorak cape');
    await equipItemById(s, 2417, opts.stop, 'Zamorak staff');

    await waitUntil(s, () => {
        const c = s.sdk.getState()?.combatStyle;
        return (!!c?.known && /zamorak/i.test(c.weaponName ?? '')) || opts.stop();
    }, { timeoutTicks: 10 });
    if (s.sdk.getState()?.combatStyle?.currentStyle !== 2) {
        await s.sdk.sendSetCombatStyle(2);
        if (!await waitUntil(s, () => s.sdk.getState()?.combatStyle?.currentStyle === 2 || opts.stop(), { timeoutTicks: 10 })) {
            throw Error('failed to set Zamorak staff to Defensive style (2)');
        }
    }

    const tankRes = opts.tankNames.map(exactNameRe);
    let lastCastTick = -10;
    let lastStatusTick = -100;
    let chargeExpiresTick = s.tick() + 650;
    let lastChargeCheckTick = s.tick();

    const sawFade = (sinceTick: number) =>
        (s.sdk.getState()?.gameMessages ?? []).some(
            (m: any) => m.type === 0 && (m.tick ?? 0) >= sinceTick && /magical charge fades away/i.test(m.text ?? ''),
        );
    const ensureCharge = async () => {
        if (s.tick() < chargeExpiresTick && !sawFade(lastChargeCheckTick)) return;
        lastChargeCheckTick = s.tick();
        const charged = gameTextWatch(() => s.sdk.getState()?.gameMessages, /feel charged with magic power/i);
        await s.direct({ type: 'clickComponent', componentId: SPELLS.charge, reason: 'SDK' });
        await waitUntil(
            s,
            () => charged() || opts.stop(),
            { timeoutTicks: 4 },
        );
        chargeExpiresTick = s.tick() + 680;
    };

    const wildCooldown = { lastPotTick: -10, lastBuryTick: -10 };
    while (!opts.stop() && skillInfo(s, 'Defence').baseLevel < opts.targetLevel) {
        if (activeContinueDialog(s)) void s.sdk.sendClickDialog(0);
        if (countById(s.sdk.getInventory(), 565) < 2 || countById(s.sdk.getInventory(), 554) < 4 || countById(s.sdk.getInventory(), 556) < 1) {
            throw Error('out of runes for Flames of Zamorak');
        }
        await ensureCharge();

        const st = s.sdk.getState();
        const players: any[] = st?.nearbyPlayers ?? [];
        const tanks = players
            .filter(p => tankRes.some(re => re.test(p.name ?? '')) && (p.z ?? p.worldZ ?? 0) >= 3900 && (p.hp === undefined || p.hp === null || p.hp > 0))
            .sort((a, b) => d8({ x: a.x ?? a.worldX ?? 0, z: a.z ?? a.worldZ ?? 0 }, DESERTED_KEEP) - d8({ x: b.x ?? b.worldX ?? 0, z: b.z ?? b.worldZ ?? 0 }, DESERTED_KEEP));

        if (s.tick() - lastStatusTick >= 100) {
            lastStatusTick = s.tick();
            const def = skillInfo(s, 'Defence');
            const mag = skillInfo(s, 'Magic');
            console.log(`PVP_STATUS tick=${s.tick()} Defence=${def.baseLevel} xp=${def.experience} Magic=${mag.baseLevel} tanks=${tanks.length} at=${posOf(s)?.worldX},${posOf(s)?.worldZ}`);
        }

        if (tanks.length > 0 && s.tick() - lastCastTick >= 5) {
            const target = tanks[0]!;
            lastCastTick = s.tick();
            await s.direct({ type: 'spellOnPlayer', playerIndex: target.index, spellComponent: SPELLS.flamesOfZamorak, reason: 'SDK' });
        } else if (tanks.length > 0) {
            await weaveCooldownTick(s as any, {
                allowBoostPotions: true,
                allowBury: true,
                allowLoot: false,
                cooldownState: wildCooldown,
            });
        } else if (tanks.length === 0 && d8({ x: posOf(s)?.worldX ?? 0, z: posOf(s)?.worldZ ?? 0 }, DESERTED_KEEP) > 3) {
            await walkWaypoints(s, [{ ...DESERTED_KEEP, tol: 1 }], 40, opts.stop, 'recenter deserted keep');
        }

        await waitTicks(s, 1);
    }
}

export async function runMagicDefenceSpecialist(
    s: Session,
    opts: {
        supplierName: string;
        tankNames: readonly string[];
        cap: number;
        t0: number;
        stop: StopFn;
        runMageArenaFn: (o: { session?: Session; cap?: number; stop?: () => boolean; god?: 'zamorak'; mode?: 'pray'; charge?: boolean; earlyCharge?: boolean; defensive?: boolean; stopOutside?: boolean; keepAlive?: boolean }) => Promise<void>;
    },
): Promise<string> {
    const target = SPECIALIST_TARGETS.defence;
    const elapsed = () => s.tick() - opts.t0;
    const milestone = (step: string, extra = '') => {
        console.log(`MILESTONE ${step} tick=${elapsed()}${extra ? ' ' + extra : ''}`);
    };

    milestone('start');
    await startAndExitTutorial(s, BURY_KEEP_IDS_HP, opts.stop);
    milestone('tutorial');

    await receiveSupplyKit(s, opts.supplierName, DEFENCE_SPECIALIST_KIT, opts.stop);
    milestone('kit', `slots=${s.sdk.getInventory().length}`);

    await equipItemById(s, 1387, opts.stop, 'Staff of fire');
    await buryBonesTo43(s, opts.stop);
    milestone('prayer43', `prayer=${skillInfo(s, 'Prayer').baseLevel}`);

    await trainMagicToLevel(s, 7, opts.stop);
    milestone('magic7', `magic=${skillInfo(s, 'Magic').baseLevel}`);

    await rubRingOfDueling(s, /castle wars/i, CASTLE_WARS_LAND, opts.stop);
    await walkWaypoints(s, [{ x: CASTLE_WARS_BANK.x, z: CASTLE_WARS_BANK.z, tol: 1 }], 40, opts.stop, 'cw to bank');
    await enchantRingsTo80AtBank(s, opts.stop);
    milestone('magic80', `magic=${skillInfo(s, 'Magic').baseLevel} xp=${skillInfo(s, 'Magic').experience}`);

    for (let attempt = 0; attempt < 5 && !opts.stop(); attempt++) {
        const p = posOf(s);
        if (p && p.level === 0 && p.worldX <= 2800 && p.worldZ >= 3440) break;
        await s.direct({ type: 'clickComponent', componentId: SPELLS.camelotTeleport, reason: 'SDK' });
        await waitUntil(s, () => {
            const cur = posOf(s);
            return (!!cur && cur.level === 0 && cur.worldX <= 2800 && cur.worldZ >= 3440) || opts.stop();
        }, { timeoutTicks: 8 });
    }
    await pullArdougneLeverToWildy(s, opts.stop);
    await walkKeepToMageArenaHut(s, opts.stop);
    milestone('mage_arena_hut');

    await opts.runMageArenaFn({
        session: s,
        cap: Math.max(300, opts.cap - elapsed()),
        stop: opts.stop,
        god: 'zamorak',
        mode: 'pray',
        charge: true,
        earlyCharge: true,
        defensive: true,
        stopOutside: true,
        keepAlive: true,
    });
    milestone('mage_arena', `def=${skillInfo(s, 'Defence').baseLevel} defXp=${skillInfo(s, 'Defence').experience}`);

    await walkWaypoints(s, [{ x: 3158, z: 3952, tol: 0 }], 80, opts.stop, 'mage arena to keep north web');
    await slashWebAt(s, 3158, 3951, opts.stop);
    await walkWaypoints(s, [{ ...DESERTED_KEEP, tol: 1 }], 40, opts.stop, 'north web to keep');
    milestone('wildy_keep', `at=${posOf(s)?.worldX},${posOf(s)?.worldZ}`);

    await runWildyMagicDefenceLoop(s, { targetLevel: 99, tankNames: opts.tankNames, stop: opts.stop });

    await dismissContinueDialogs(s, opts.stop, 4);
    await s.bot.dismissBlockingUI();

    const def = skillInfo(s, 'Defence');
    milestone('complete', `defence=${def.baseLevel} xp=${def.experience} targetTicks=${target.targetTicks}`);
    if (def.baseLevel < 99) throw Error(`Defence finished at ${def.baseLevel} (< 99), xp=${def.experience}`);
    return `defence=${def.baseLevel} xp=${def.experience} ticks=${elapsed()} liveTarget=${target.targetTicks}`;
}

/**
 * The run of a melee specialist: the Waterfall Quest, then the swings of each board (resolveBoardOrder).
 * At the Duel Arena (SWING_PLACE=duel) a lost connection does not end the run: the same process logs in again, and the
 * gate of the launch decides (packages/core/src/specialist-launch.ts).
 */
/** Plays the route of one session: the first one, or one that came back after a lost connection. */
export type DuelPlay = (s: Session, o: { supplierName: string; tankNames: readonly string[]; t0: number; stop: StopFn }) => Promise<{ session: Session; message: string }>;

export async function runMeleeSpecialistMain(o: { defaultCap: number } & ({ board: 'strength' | 'defence' | 'hitpoints' } | { board: 'ranged'; play: DuelPlay })): Promise<void> {
    const bot = process.argv[2] ?? '';
    const capArg = process.argv.slice(3).find(a => /^\d+$/.test(a));
    const CAP = Number(capArg ?? process.env.CAP ?? o.defaultCap);
    if (!bot) throw Error(`usage: ${o.board}-specialist.ts <bot> [cap]`);
    if (!Number.isSafeInteger(CAP) || CAP < 500 || CAP > 20000) throw Error(`invalid CAP: ${CAP}`);
    const suppliersRaw = (process.env.PRACTICE_SUPPLIER ?? process.env.SUPPLIER ?? '').trim();
    const supplierName = suppliersRaw.split(',').map(x => x.trim()).filter(Boolean)[0] ?? '';
    if (!supplierName) throw Error('missing SUPPLIER (or PRACTICE_SUPPLIER) environment variable');
    const tanksRaw = (process.env.PRACTICE_TANKS ?? process.env.TANKS ?? suppliersRaw).trim();
    const tankNames = [...new Set(tanksRaw.split(',').map(x => x.trim()).filter(Boolean))];

    const root = resolve(import.meta.dir, '..');
    const serverHost = readServerHost(root, bot);
    const stopFile = () => existsSync(join(root, '.practice', `stop-${bot}`)) || (!isLocalServer(serverHost) && existsSync(join(root, '.practice', 'stop-swarm')));
    configureSpecialistGuardEnv();
    const returns = resolveSwingPlace() === 'duel';
    const retired = new WeakSet<Session>();
    let ended = false;
    let stopRequested = false;
    let onLost = (): void => {};
    try {
        await awaitHolderBeforeLogin({ root, bot, supplierName, stop: () => existsSync(join(root, '.practice', `stop-${bot}`)) });
    } catch (e) {
        await finish([], false, String(e));
        return;
    }
    const s = await openBot(bot, {
        onStop: async (sess, detail) => {
            if (retired.has(sess)) return;
            stopRequested = true;
            await finish([sess], false, detail);
        },
        onSessionEnd: async (sess, detail) => {
            if (retired.has(sess)) return;
            if (returns && detail !== 'died') { onLost(); return; }
            ended = true;
            await finish([sess], false, detail);
        },
    });
    if (!serverHost) {
        await finish([s], false, `missing SERVER in bot.env for ${bot}`);
        return;
    }

    const memo = newRouteMemo();
    // The ticks of the sessions before the current one. A new session counts its ticks from its login.
    let spent = 0;
    let current = s;
    let t0 = s.tick();
    const res = await playAcrossLostConnections({
        session: s,
        lost: () => new Promise<void>(r => { onLost = r; }),
        stopped: () => stopRequested || stopFile(),
        onReturn: n => console.log(`SPECIALIST_RELOG n=${n} route=${memo.done.size} ticks=${spent}`),
        relog: async old => {
            spent += old.tick() - t0;
            current = await returnAfterCut(old, serverHost, () => stopRequested || stopFile());
            t0 = current.tick();
            return current;
        },
        play: async (sess, lost) => {
            const from = t0 - spent;
            try {
                const stop = () => stopRequested || ended || lost() || (!retired.has(sess) && sess.tick() - from >= CAP) || stopFile();
                const done = o.board === 'ranged' ? await o.play(sess, { supplierName, tankNames, t0: from, stop }) : await runMeleePvpSpecialist(sess, {
                    botName: bot,
                    board: o.board,
                    supplierName,
                    tankNames,
                    cap: CAP,
                    t0: from,
                    stop,
                    memo,
                    onRetireSession: x => retired.add(x),
                });
                current = done.session;
                return { ok: true, detail: done.message };
            } catch (e) {
                // The relog loop closed its session: log the account out through a new one.
                if (retired.has(sess)) current = await openBot(bot, { log: () => {} }).catch(() => sess);
                return { ok: false, detail: String(e) };
            }
        },
    });
    await finish(retired.has(current) ? [] : [current], res.ok, res.detail);
}
