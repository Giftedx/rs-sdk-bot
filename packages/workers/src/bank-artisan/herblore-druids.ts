// Strict Ironman Herblore loop: Chaos Druids (Ardougne tower / Yanille dungeon / Taverley) + strict secondaries
// (Edgeville red spiders' eggs, Hill Giant limpwurts, Rimmington snape grass, Taverley blue dragon scales, unicorn
// horns) + optional Wizards' Guild Yanille vial spawns + 5/tick identifying and potion brewing.
import { ensureBankOpen } from '../../../core/src/bank-trip';
import { accountOf, finish, getWorld, openBot } from '../../../core/src/bot';
import { depositPack } from '../../../core/src/deposit';
import { PROTECT, protectSessionPrayer } from '../../../core/src/prayer-guard';
import { sessionWalker, walkPath } from '../../../core/src/walk';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { goTo } from '../../../core/src/walk';
import { levelForXp, xpForLevel } from '../../../core/src/xp-curve';
import {
    attackNpcNonBlocking,
    createCombatSwingTracker,
    createPvmPrayerFlicker,
    equipBatchFastOrBot,
    weaveCooldownTick,
} from '../combat/tick-combat';
import { runGenericCombatSession } from '../combat/melee-gather';
import { createEdgevilleTravel } from '../combat/survivability';
import { pickpocketProfiles, runPickpockets } from '../gather/thieving';
import { depositItemsBatchFast, hasDirectChannel, tryDirectBankOpen, trySingleTickBankTurnaround, withdrawItemsBatchFast } from './burst';
import { waypointChain } from './herblore';
import {
    BREW_XP_25X,
    GRINDABLE_SECONDARIES,
    HERB_CLEAN_SPECS,
    PESTLE_AND_MORTAR,
    RECIPES,
    effectiveSecondaryCount,
    selectStrictBrewCandidate,
    type BrewRecipe,
    type Stock,
} from './herblore-recipes';
import type { Session } from './types';

export const VIAL_WATER_ID = 227;
export const VIAL_EMPTY_ID = 229;
export const LOCKPICK_ID = 1523;
export const RED_SPIDERS_EGGS_ID = 223;
export const LIMPWURT_ROOT_ID = 225;
export const SNAPE_GRASS_ID = 231;
export const UNICORN_HORN_ID = 237;
export const BLUE_DRAGON_SCALE_ID = 243;

export const DRUID_HERB_IDS: readonly number[] = HERB_CLEAN_SPECS.map(h => h.dirty);
export const DRUID_LOOT_IDS: ReadonlySet<number> = new Set([
    ...DRUID_HERB_IDS,
    VIAL_WATER_ID,
    SNAPE_GRASS_ID,
    563, // lawrune
    561, // naturerune
    556, // airrune
    557, // earthrune
]);
export const DRUID_STACK_IDS: ReadonlySet<number> = new Set([563, 561, 556, 557]);

export const HIGH_HERB_RESERVE_FOR_34: ReadonlySet<number> = new Set([
    207, 257, // ranarr
    209, 259, // irit
    211, 261, // avantoe
    213, 263, // kwuarm
    215, 265, // cadantine
    217, 267, // dwarfweed
    219, 269, // torstol
    2485, 2481, // lantadyme
]);

export const ARDY_NORTH_BANK = { x: 2616, z: 3332, level: 0 } as const;
export const YANILLE_BANK = { x: 2612, z: 3093, level: 0 } as const;
export const EDGEVILLE_BANK = { x: 3094, z: 3491, level: 0 } as const;
export const FALADOR_WEST_BANK = { x: 2946, z: 3368, level: 0 } as const;

export const WIZARDS_GUILD_VIALS = {
    eastApproach: { x: 2598, z: 3088, level: 0 },
    insideEast: { x: 2594, z: 3088, level: 0 },
    outsideWest: { x: 2583, z: 3088, level: 0 },
    insideWest: { x: 2586, z: 3088, level: 0 },
    doorIds: [1600, 1601] as readonly number[],
    stairsUp0: { id: 1722, x: 2590, z: 3089, level: 0 },
    stairsUp1: { id: 1722, x: 2590, z: 3084, level: 1 },
    stairsDown2: { id: 1723, x: 2590, z: 3085, level: 2 },
    stairsDown1: { id: 1723, x: 2590, z: 3090, level: 1 },
    spawns: [
        { x: 2587, z: 3090, level: 2 },
        { x: 2588, z: 3090, level: 2 },
    ] as const,
    sink: { id: 874, x: 2566, z: 3093, level: 0 },
    sinkStand: { x: 2566, z: 3094, level: 0 },
} as const;

export const EDGEVILLE_EGG_SPAWNS: readonly { x: number; z: number }[] = [
    { x: 3118, z: 9948 },
    { x: 3119, z: 9949 },
    { x: 3117, z: 9951 },
    { x: 3126, z: 9958 },
    { x: 3128, z: 9956 },
    { x: 3129, z: 9954 },
];

export const RIMMINGTON_SNAPE_SPAWNS: readonly { x: number; z: number }[] = [
    { x: 2906, z: 3297 },
    { x: 2907, z: 3295 },
    { x: 2917, z: 3274 },
];

const MELEE_WEAPONS = [4587, 1305, 1333, 1434, 1215, 1289, 1287, 1359, 3097, 35, 2402, 1303, 1329, 1325, 1353, 667, 1323, 1321, 1277];
const SPLASH_OR_NON_WEAPONS = new Set([278, 1381, 1383, 1385, 1387, 1391, 1393, 1395, 1397, 1399, 1401, 1403, 1405, 1407, 1409]);
const HERB_CLEAN_BY_DIRTY = new Map(HERB_CLEAN_SPECS.map(h => [h.dirty, h]));
const HERB_CLEAN_DROP_JUNK = new Set([249, 251, 253]);
const UNLOCK_SPARE_FOODS = [1985, 2309, 1895, 333, 329, 1891, 379];
const UNLOCK_KEEP_IDS = new Set([205, 255, 207, 257, VIAL_WATER_ID, 97, RED_SPIDERS_EGGS_ID]);
const RANARR_KEEP_IDS = new Set([207, 257]);
const FOODS = [385, 373, 379, 329, 333, 1891];

export type DruidSite = 'yanille' | 'ardougne' | 'taverley';
export type SecondarySourceKind = 'eggs' | 'limpwurt' | 'snape' | 'scales' | 'unicorn';

export type StrictHerbloreAction =
    | { kind: 'done' }
    | { kind: 'identify'; dirtyIds: number[] }
    | { kind: 'grind'; rawId: number; secId: number; count: number }
    | { kind: 'brew'; recipe: BrewRecipe }
    | { kind: 'gather_vials'; want: number }
    | { kind: 'gather_secondary'; secId: number; method: SecondarySourceKind; want: number }
    | { kind: 'gather_druids'; site: DruidSite };

export type HerbloreDruidsOptions = {
    targetLevel: number;
    cap: number;
    site?: DruidSite;
    useWizardsVials: boolean;
    reserveHighHerbsFor34: boolean;
    dropGuams: boolean;
    maxDruidTrips: number;
    stop?: () => boolean;
};

export type HerbloreDruidsResult = {
    ok: boolean;
    startLevel: number;
    level: number;
    targetLevel: number;
    xpGain: number;
    identified: number;
    brewed: number;
    druidTrips: number;
    vialsPicked: number;
    vialsFilled: number;
    secondariesGathered: number;
    ticks: number;
    failure: string;
};

export type WizardsVialsResult = {
    ok: boolean;
    vialsEmptyPicked: number;
    vialsWaterBanked: number;
    ticks: number;
    ticksPerVial: number;
    failure: string;
};

export function chooseDruidSite(o: {
    agility: number;
    thieving: number;
    hasLockpick: boolean;
    canFetchLockpick?: boolean;
    preferred?: DruidSite;
}): DruidSite {
    if (o.preferred === 'yanille') return 'yanille';
    if (o.preferred === 'ardougne') return 'ardougne';
    if (o.preferred === 'taverley') return 'taverley';
    if (o.agility >= 57 && o.thieving >= 82 && (o.hasLockpick || o.canFetchLockpick)) return 'yanille';
    if (o.thieving >= 46) return 'ardougne';
    return 'taverley';
}

export function cleanableDirtyIds(level: number, stock: Stock): number[] {
    return HERB_CLEAN_SPECS
        .filter(h => h.level <= level && (stock[h.dirty] ?? 0) > 0)
        .map(h => h.dirty);
}

// Estimated ticks per secondary item from route telemetry: snape/eggs/limpwurt/scales (~25-45t) far outperform Edgeville unicorns (~113t).
const SECONDARY_TICKS_EST: Readonly<Record<SecondarySourceKind, number>> = {
    eggs: 25,
    snape: 28,
    scales: 40,
    limpwurt: 100,
    unicorn: 115,
};
const SECONDARY_GATHER_PREFS: readonly {
    recipeKey: string;
    secId: number;
    method: SecondarySourceKind;
    requiresPestle?: boolean;
}[] = [
    { recipeKey: 'restore', secId: RED_SPIDERS_EGGS_ID, method: 'eggs' },
    { recipeKey: 'strength', secId: LIMPWURT_ROOT_ID, method: 'limpwurt' },
    { recipeKey: 'super_str', secId: LIMPWURT_ROOT_ID, method: 'limpwurt' },
    { recipeKey: 'prayer', secId: SNAPE_GRASS_ID, method: 'snape' },
    { recipeKey: 'fishing', secId: SNAPE_GRASS_ID, method: 'snape' },
    { recipeKey: 'weapon_poison', secId: 241, method: 'scales', requiresPestle: true },
    { recipeKey: 'antifire', secId: 241, method: 'scales', requiresPestle: true },
    { recipeKey: 'super_antipoison', secId: 235, method: 'unicorn', requiresPestle: true },
    { recipeKey: 'antipoison', secId: 235, method: 'unicorn', requiresPestle: true },
];

export function planStrictHerbloreAction(ctx: {
    level: number;
    xp: number;
    targetXp: number;
    stock: Stock;
    magic: number;
    agility: number;
    thieving: number;
    hasLockpick: boolean;
    useWizardsVials: boolean;
    reserveHighHerbsFor34?: boolean;
    preferredSite?: DruidSite;
}): StrictHerbloreAction {
    if (ctx.xp >= ctx.targetXp) return { kind: 'done' };

    const dirtyIds = cleanableDirtyIds(ctx.level, ctx.stock);
    if (dirtyIds.length > 0) return { kind: 'identify', dirtyIds };

    const exclude = ctx.reserveHighHerbsFor34
        ? new Set<string>(['prayer', 'super_attack', 'super_antipoison', 'fishing', 'super_str', 'weapon_poison', 'super_def', 'antifire', 'ranging', 'magic'])
        : undefined;

    const hasPestle = (ctx.stock[PESTLE_AND_MORTAR] ?? 0) > 0;
    if (hasPestle) {
        for (const [secStr, spec] of Object.entries(GRINDABLE_SECONDARIES)) {
            const secId = Number(secStr);
            const rawCount = ctx.stock[spec.raw] ?? 0;
            if (rawCount <= 0) continue;
            const matchingBase = Object.values(RECIPES).some(
                r => r.level <= ctx.level
                    && r.sec === secId
                    && !exclude?.has(r.key)
                    && ((ctx.stock[r.unf] ?? 0) > 0 || ((ctx.stock[r.clean] ?? 0) > 0 && (ctx.stock[VIAL_WATER_ID] ?? 0) > 0)),
            );
            if (matchingBase) return { kind: 'grind', rawId: spec.raw, secId, count: Math.min(27, rawCount) };
        }
    }

    const brew = selectStrictBrewCandidate(ctx.level, ctx.stock, exclude ? { excludeKeys: exclude } : {});
    if (brew) return { kind: 'brew', recipe: brew };

    const vials = ctx.stock[VIAL_WATER_ID] ?? 0;
    if (vials > 0) {
        // Prioritize highest-XP strict recipe waiting only for its secondary while vials + clean herbs exist.
        const candidates = SECONDARY_GATHER_PREFS
            .map(p => ({ pref: p, rec: RECIPES[p.recipeKey]! }))
            .filter(({ pref, rec }) =>
                rec
                && rec.level <= ctx.level
                && !exclude?.has(rec.key)
                && (!ctx.reserveHighHerbsFor34 || pref.method === 'eggs')
                && (ctx.targetXp - ctx.xp < 150_000 || (pref.method !== 'unicorn' && pref.method !== 'limpwurt'))
                && (!pref.requiresPestle || hasPestle),
            )
            .sort((a, b) =>
                ((BREW_XP_25X[b.rec.key] ?? 0) / SECONDARY_TICKS_EST[b.pref.method])
                - ((BREW_XP_25X[a.rec.key] ?? 0) / SECONDARY_TICKS_EST[a.pref.method]),
            );
        for (const { pref, rec } of candidates) {
            const availBase = (ctx.stock[rec.unf] ?? 0) + Math.min(ctx.stock[rec.clean] ?? 0, vials);
            const availSec = effectiveSecondaryCount(rec.sec, ctx.stock);
            const shortfall = availBase - availSec;
            if (shortfall > 0 && availBase > 0) {
                const brewGain = shortfall * (BREW_XP_25X[rec.key] ?? 0);
                if (shortfall >= 3 || ctx.xp + brewGain >= ctx.targetXp) {
                    return {
                        kind: 'gather_secondary',
                        secId: pref.method === 'scales' ? BLUE_DRAGON_SCALE_ID : pref.method === 'unicorn' ? UNICORN_HORN_ID : pref.secId,
                        method: pref.method,
                        want: Math.min(27, shortfall),
                    };
                }
            }
        }
    }

    if (ctx.useWizardsVials && ctx.magic >= 66 && vials === 0) {
        const herbsReadyWithSec = Object.values(RECIPES)
            .filter(r => r.level <= ctx.level && !exclude?.has(r.key))
            .reduce((sum, r) => sum + Math.min(ctx.stock[r.clean] ?? 0, effectiveSecondaryCount(r.sec, ctx.stock)), 0);
        if (herbsReadyWithSec >= 6) {
            return { kind: 'gather_vials', want: Math.min(28, herbsReadyWithSec) };
        }
    }

    if (ctx.useWizardsVials && ctx.magic >= 66 && ctx.targetXp - ctx.xp >= 150_000) {
        const candidates = SECONDARY_GATHER_PREFS
            .map(p => ({ pref: p, rec: RECIPES[p.recipeKey]! }))
            .filter(({ pref, rec }) =>
                rec
                && rec.level <= ctx.level
                && !exclude?.has(rec.key)
                && (BREW_XP_25X[rec.key] ?? 0) >= 1562
                && pref.method !== 'unicorn'
                && pref.method !== 'limpwurt'
                && (!pref.requiresPestle || hasPestle),
            )
            .sort((a, b) =>
                ((BREW_XP_25X[b.rec.key] ?? 0) / SECONDARY_TICKS_EST[b.pref.method])
                - ((BREW_XP_25X[a.rec.key] ?? 0) / SECONDARY_TICKS_EST[a.pref.method]),
            );
        for (const { pref, rec } of candidates) {
            const availClean = (ctx.stock[rec.unf] ?? 0) + (ctx.stock[rec.clean] ?? 0);
            const availSec = effectiveSecondaryCount(rec.sec, ctx.stock);
            const shortfall = availClean - availSec;
            if (shortfall >= 6) {
                return {
                    kind: 'gather_secondary',
                    secId: pref.method === 'scales' ? BLUE_DRAGON_SCALE_ID : pref.method === 'unicorn' ? UNICORN_HORN_ID : pref.secId,
                    method: pref.method,
                    want: Math.min(27, shortfall),
                };
            }
        }
    }

    return {
        kind: 'gather_druids',
        site: chooseDruidSite({
            agility: ctx.agility,
            thieving: ctx.thieving,
            hasLockpick: ctx.hasLockpick,
            canFetchLockpick: ctx.thieving >= 82,
            preferred: ctx.preferredSite,
        }),
    };
}

export function parseHerbloreDruidsOptions(
    args: readonly string[],
    baseEnv: Record<string, string | undefined> = process.env,
): HerbloreDruidsOptions {
    const env = { ...baseEnv };
    const pos: string[] = [];
    for (const a of args) {
        const m = /^([A-Z0-9_]+)=(.*)$/.exec(a);
        if (m) env[m[1]!] = m[2]!;
        else pos.push(a);
    }
    const posTarget = pos[0] && /^\d+$/.test(pos[0]) ? Number(pos[0]) : undefined;
    const targetLevel = Number(posTarget ?? env.TARGET_LEVEL ?? 99);
    const cap = Number(env.CAP ?? 250_000);
    const siteRaw = env.DRUID_SITE?.trim().toLowerCase() as DruidSite | undefined;
    const useWizardsVials = env.WIZARDS_VIALS === '1';
    const reserveHighHerbsFor34 = env.RESERVE_HIGH_HERBS === '1' || targetLevel <= 34;
    const dropGuams = env.DROP_GUAMS === '1';
    const maxDruidTrips = Number(env.MAX_DRUID_TRIPS ?? 400);
    if (
        !Number.isSafeInteger(targetLevel) || targetLevel < 4 || targetLevel > 99
        || !Number.isSafeInteger(cap) || cap < 200
        || (siteRaw && siteRaw !== 'yanille' && siteRaw !== 'ardougne' && siteRaw !== 'taverley')
        || !Number.isSafeInteger(maxDruidTrips) || maxDruidTrips < 1
    ) {
        throw Error('invalid herblore-druids options (target 4..99, cap >= 200, site yanille|ardougne|taverley)');
    }
    return {
        targetLevel,
        cap,
        ...(siteRaw ? { site: siteRaw } : {}),
        useWizardsVials,
        reserveHighHerbsFor34,
        dropGuams,
        maxDruidTrips,
    };
}

const held = (s: Session, id: number) =>
    s.sdk.getInventory().filter(i => i.id === id).reduce((n, i) => n + i.count, 0);

const CACHED_BANK_BY_SESSION = new WeakMap<object, Stock>();
const HERBLORE_BANKS = [ARDY_NORTH_BANK, YANILLE_BANK, EDGEVILLE_BANK, FALADOR_WEST_BANK] as const;

function nearestHerbloreBank(s: Session, fallback: { x: number; z: number; level: number }) {
    const p = s.sdk.getState()?.player;
    if (!p) return fallback;
    return [...HERBLORE_BANKS].sort(
        (a, b) => (Math.abs(a.x - p.worldX) + Math.abs(a.z - p.worldZ)) - (Math.abs(b.x - p.worldX) + Math.abs(b.z - p.worldZ)),
    )[0]!;
}

function captureOpenBank(s: Session): Stock {
    const out: Stock = {};
    const rows = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank.items ?? [];
    for (const row of rows) {
        if (row.count > 0) out[row.id] = (out[row.id] ?? 0) + row.count;
    }
    CACHED_BANK_BY_SESSION.set(s.sdk, out);
    return out;
}

function currentStock(s: Session): Stock {
    const out: Stock = {};
    const bankRows = s.sdk.getState()?.bank.isOpen
        ? Object.entries(captureOpenBank(s)).map(([id, count]) => ({ id: Number(id), count }))
        : Object.entries(CACHED_BANK_BY_SESSION.get(s.sdk) ?? {}).map(([id, count]) => ({ id: Number(id), count }));
    for (const row of [...bankRows, ...s.sdk.getInventory(), ...s.sdk.getEquipment()]) {
        if (row.count > 0) out[row.id] = (out[row.id] ?? 0) + row.count;
    }
    return out;
}

async function refreshBankStock(
    s: Session,
    bankTile: { x: number; z: number; level: number },
    stop: () => boolean,
): Promise<Stock> {
    await openBankAt(s, bankTile, 'refresh bank', stop);
    await depositPack(s);
    captureOpenBank(s);
    await s.bot.closeBank();
    return currentStock(s);
}

export const SURFACE_TRAVEL_HUBS: readonly { x: number; z: number }[] = [
    { x: 2616, z: 3332 }, // Ardougne North Bank
    { x: 2679, z: 3437 }, // Seers/Hemenster road
    { x: 2727, z: 3492 }, // Seers' Village Bank
    { x: 2809, z: 3441 }, // Catherby Bank
    { x: 2895, z: 3445 }, // Taverley
    { x: 2946, z: 3368 }, // Falador West Bank
    { x: 3094, z: 3491 }, // Edgeville Bank
    { x: 2612, z: 3093 }, // Yanille Bank
];

async function walkToTile(s: Session, to: { x: number; z: number; level: number }, label: string, stop: () => boolean, tol = 2) {
    const p = s.sdk.getState()?.player;
    if (p && p.level === to.level && Math.max(Math.abs(p.worldX - to.x), Math.abs(p.worldZ - to.z)) <= tol) return;
    const world = await getWorld();
    const acct = accountOf(s);
    const spansWolfMountain = !!p && ((p.worldX <= 2850 && to.x >= 2870) || (p.worldX >= 2870 && to.x <= 2850));
    const hubs = p && p.level === 0 && to.level === 0 && p.worldZ < 6400 && to.z < 6400
        && !spansWolfMountain
        && Math.max(Math.abs(p.worldX - to.x), Math.abs(p.worldZ - to.z)) > 150
        ? waypointChain({ x: p.worldX, z: p.worldZ }, to, SURFACE_TRAVEL_HUBS, 150)
        : null;
    const legs = hubs && hubs.length > 0
        ? hubs.map((h, i) => ({ x: h.x, z: h.z, level: 0, tol: i === hubs.length - 1 ? tol : 4 }))
        : [{ ...to, tol }];
    const ac = new AbortController();
    const timer = setInterval(() => { if (stop()) ac.abort(); }, 200);
    try {
        for (const leg of legs) {
            if (stop()) break;
            const res = await goTo(s as any, world, { x: leg.x, z: leg.z, level: leg.level }, acct, { legTimeoutTicks: 160, signal: ac.signal });
            if (!res.ok) {
                const cur = s.sdk.getState()?.player;
                if (!cur || cur.level !== leg.level || Math.max(Math.abs(cur.worldX - leg.x), Math.abs(cur.worldZ - leg.z)) > Math.max(leg.tol, 5)) {
                    throw Error(`${label} walk failed: ${res.detail ?? res.reason}`);
                }
            }
        }
    } finally {
        clearInterval(timer);
    }
}

async function openBankAt(s: Session, bankTile: { x: number; z: number; level: number }, label: string, stop: () => boolean) {
    if (await tryDirectBankOpen(s, bankTile, { boundsRadius: 4, rangeRadius: 14, requireObservation: true, stop, timeoutTicks: 15 })) return;
    await walkToTile(s, bankTile, label, stop, 3);
    if (await tryDirectBankOpen(s, bankTile, { boundsRadius: 4, rangeRadius: 14, requireObservation: true, stop, timeoutTicks: 15 })) return;
    const res = await ensureBankOpen(s as any, { targetBank: bankTile, boundsRadius: 4, requireObservation: true });
    if (!res.ok) throw Error(`failed to open bank at ${label}`);
}

async function depositPackFastOrBot(s: Session, stop: () => boolean): Promise<void> {
    const invIds = [...new Set(s.sdk.getInventory().filter(i => i.id !== 995).map(i => i.id))];
    if (invIds.length > 0 && hasDirectChannel(s)) {
        const res = await depositItemsBatchFast(s, invIds.map(id => ({ id, amount: -1 })), { stop, timeoutTicks: 8 });
        if (res.ok && s.sdk.getInventory().every(i => i.id === 995)) return;
    }
    await depositPack(s);
}

async function batchSend5PerTick<T>(
    s: Session,
    items: readonly T[],
    stop: () => boolean,
    fn: (item: T) => Promise<unknown>,
): Promise<void> {
    for (let i = 0; i < items.length && !stop(); i += 5) {
        const chunk = items.slice(i, i + 5);
        await Promise.allSettled(chunk.map(fn));
        await waitTicks(s, 1);
    }
}

async function identifyAtBank5PerTick(
    s: Session,
    dirtyIds: readonly number[],
    bankTile: { x: number; z: number; level: number },
    targetXp: number,
    stop: () => boolean,
): Promise<number> {
    let cleaned = 0;
    const dirtySet = new Set(dirtyIds);
    while (!stop() && (s.sdk.getSkillXp('Herblore') ?? 0) < targetXp) {
        await openBankAt(s, bankTile, 'identify bank', stop);
        const bankRows = s.sdk.getState()?.bank.items ?? [];
        const plan: { id: number; amount: number; name: string }[] = [];
        let remSlots = 28;
        for (const dirtyId of dirtyIds) {
            if (remSlots <= 0) break;
            const row = bankRows.find(i => i.id === dirtyId);
            if (!row || row.count <= 0) continue;
            const take = Math.min(remSlots, row.count);
            plan.push({ id: dirtyId, amount: take, name: row.name });
            remSlots -= take;
        }
        if (plan.length === 0) break;
        const prevInvIds = [...new Set(s.sdk.getInventory().map(i => i.id))];
        const turnOk = hasDirectChannel(s)
            ? await trySingleTickBankTurnaround(s, {
                  depositIds: prevInvIds,
                  withdraws: plan.map((p, idx) => ({
                      id: p.id,
                      amount: p.amount,
                      fillAllIfFreeSlotsMatch: idx === plan.length - 1 && remSlots === 0,
                  })),
                  closeBank: true,
                  stop,
                  timeoutTicks: 8,
              })
            : 'fallback';
        if (turnOk !== 'ok') {
            await depositPackFastOrBot(s, stop);
            if (hasDirectChannel(s)) {
                const res = await withdrawItemsBatchFast(s, plan, { stop, timeoutTicks: 8 });
                if (!res.ok) break;
            } else {
                for (const p of plan) {
                    const row = s.sdk.getState()?.bank.items.find(i => i.id === p.id);
                    if (!row || !(await s.bot.withdrawItem(row, p.amount)).success) break;
                }
                if (!(await waitUntil(s, () => plan.every(p => held(s, p.id) >= p.amount) || stop(), { timeoutTicks: 8 }))) break;
            }
            await s.bot.closeBank();
        }
        const herbs = s.sdk.getInventory().filter(i => dirtySet.has(i.id));
        if (herbs.length === 0) break;
        const before = herbs.length;
        await batchSend5PerTick(s, herbs, stop, item => {
            if ((s.sdk.getSkillXp('Herblore') ?? 0) >= targetXp) return Promise.resolve();
            return s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: 1, reason: 'SDK' });
        });
        await waitTicks(s, 1);
        const after = s.sdk.getInventory().filter(i => dirtySet.has(i.id)).length;
        cleaned += Math.max(0, before - after);
        if (after === before) break;
    }
    await openBankAt(s, bankTile, 'identify deposit', stop);
    await depositPackFastOrBot(s, stop);
    captureOpenBank(s);
    await s.bot.closeBank();
    return cleaned;
}

async function grindAtBank(
    s: Session,
    rawId: number,
    secId: number,
    bankTile: { x: number; z: number; level: number },
    stop: () => boolean,
): Promise<number> {
    let made = 0;
    while (!stop()) {
        await openBankAt(s, bankTile, 'grind bank', stop);
        await depositPack(s);
        const pestleRow = s.sdk.getState()?.bank.items.find(i => i.id === PESTLE_AND_MORTAR);
        const rawRow = s.sdk.getState()?.bank.items.find(i => i.id === rawId);
        if (!pestleRow || !rawRow || rawRow.count <= 0) break;
        const take = Math.min(27, rawRow.count);
        if (!(await s.bot.withdrawItem(pestleRow, 1)).success) break;
        if (!(await s.bot.withdrawItem(rawRow, take)).success) break;
        if (!(await waitUntil(s, () => held(s, PESTLE_AND_MORTAR) > 0 && held(s, rawId) > 0 || stop(), { timeoutTicks: 8 }))) break;
        await s.bot.closeBank();
        const pestle = s.sdk.getInventory().find(i => i.id === PESTLE_AND_MORTAR);
        const raws = s.sdk.getInventory().filter(i => i.id === rawId);
        if (!pestle || !raws.length) break;
        const before = held(s, secId);
        await batchSend5PerTick(s, raws, stop, r =>
            s.direct({ type: 'useItemOnItem', sourceSlot: pestle.slot, targetSlot: r.slot, reason: 'SDK' }),
        );
        await waitTicks(s, 1);
        const delta = Math.max(0, held(s, secId) - before);
        made += delta;
        if (delta === 0) break;
    }
    await openBankAt(s, bankTile, 'grind deposit', stop);
    await depositPack(s);
    captureOpenBank(s);
    await s.bot.closeBank();
    return made;
}

async function brewAtBank5PerTick(
    s: Session,
    recipe: BrewRecipe,
    bankTile: { x: number; z: number; level: number },
    targetXp: number,
    stop: () => boolean,
): Promise<number> {
    let brewed = 0;
    while (!stop() && (s.sdk.getSkillXp('Herblore') ?? 0) < targetXp) {
        await openBankAt(s, bankTile, 'brew bank', stop);
        await depositPack(s);
        const stock = currentStock(s);
        const unfAvail = stock[recipe.unf] ?? 0;
        const cleanAvail = stock[recipe.clean] ?? 0;
        const vialAvail = stock[VIAL_WATER_ID] ?? 0;
        const secAvail = stock[recipe.sec] ?? 0;
        if (secAvail <= 0) break;

        if (unfAvail > 0) {
            const batch = Math.min(14, unfAvail, secAvail);
            const uRow = s.sdk.getState()?.bank.items.find(i => i.id === recipe.unf);
            const sRow = s.sdk.getState()?.bank.items.find(i => i.id === recipe.sec);
            if (!uRow || !sRow) break;
            const depIds = [...new Set(s.sdk.getInventory().map(i => i.id))];
            const turn = hasDirectChannel(s)
                ? await trySingleTickBankTurnaround(s, {
                      depositIds: depIds,
                      withdraws: [
                          { id: recipe.unf, amount: batch },
                          { id: recipe.sec, amount: batch },
                      ],
                      closeBank: true,
                      stop,
                      timeoutTicks: 8,
                  })
                : 'fallback';
            if (turn !== 'ok') {
                await depositPackFastOrBot(s, stop);
                if (hasDirectChannel(s)) {
                    const res = await withdrawItemsBatchFast(s, [
                        { id: recipe.unf, amount: batch, name: uRow.name },
                        { id: recipe.sec, amount: batch, name: sRow.name },
                    ], { stop, timeoutTicks: 8 });
                    if (!res.ok) break;
                } else {
                    if (!(await s.bot.withdrawItem(uRow, batch)).success) break;
                    if (!(await s.bot.withdrawItem(sRow, batch)).success) break;
                    if (!(await waitUntil(s, () => held(s, recipe.unf) >= batch && held(s, recipe.sec) >= batch || stop(), { timeoutTicks: 8 }))) break;
                }
                await s.bot.closeBank();
            }
            const unfs = s.sdk.getInventory().filter(i => i.id === recipe.unf);
            const secs = s.sdk.getInventory().filter(i => i.id === recipe.sec);
            const pairs = unfs.slice(0, Math.min(unfs.length, secs.length)).map((u, idx) => ({ u, s: secs[idx]! }));
            const beforePot = held(s, recipe.pot);
            await batchSend5PerTick(s, pairs, stop, p => {
                if ((s.sdk.getSkillXp('Herblore') ?? 0) >= targetXp) return Promise.resolve();
                return s.direct({ type: 'useItemOnItem', sourceSlot: p.u.slot, targetSlot: p.s.slot, reason: 'SDK' });
            });
            await waitTicks(s, 1);
            const made = Math.max(0, held(s, recipe.pot) - beforePot);
            brewed += made;
            if (made === 0) break;
            continue;
        }

        if (cleanAvail <= 0 || vialAvail <= 0) break;
        const batch = Math.min(9, cleanAvail, vialAvail, secAvail);
        if (batch <= 0) break;
        const cRow = s.sdk.getState()?.bank.items.find(i => i.id === recipe.clean);
        const vRow = s.sdk.getState()?.bank.items.find(i => i.id === VIAL_WATER_ID);
        const sRow = s.sdk.getState()?.bank.items.find(i => i.id === recipe.sec);
        if (!cRow || !vRow || !sRow) break;
        const depIds = [...new Set(s.sdk.getInventory().map(i => i.id))];
        const turn3 = hasDirectChannel(s)
            ? await trySingleTickBankTurnaround(s, {
                  depositIds: depIds,
                  withdraws: [
                      { id: recipe.clean, amount: batch },
                      { id: VIAL_WATER_ID, amount: batch },
                      { id: recipe.sec, amount: batch },
                  ],
                  closeBank: true,
                  stop,
                  timeoutTicks: 8,
              })
            : 'fallback';
        if (turn3 !== 'ok') {
            await depositPackFastOrBot(s, stop);
            if (hasDirectChannel(s)) {
                const res = await withdrawItemsBatchFast(s, [
                    { id: recipe.clean, amount: batch, name: cRow.name },
                    { id: VIAL_WATER_ID, amount: batch, name: vRow.name },
                    { id: recipe.sec, amount: batch, name: sRow.name },
                ], { stop, timeoutTicks: 8 });
                if (!res.ok) break;
            } else {
                if (!(await s.bot.withdrawItem(cRow, batch)).success) break;
                if (!(await s.bot.withdrawItem(vRow, batch)).success) break;
                if (!(await s.bot.withdrawItem(sRow, batch)).success) break;
                if (!(await waitUntil(s, () => held(s, recipe.clean) >= batch && held(s, VIAL_WATER_ID) >= batch && held(s, recipe.sec) >= batch || stop(), { timeoutTicks: 8 }))) break;
            }
            await s.bot.closeBank();
        }

        const cleans = s.sdk.getInventory().filter(i => i.id === recipe.clean);
        const vials = s.sdk.getInventory().filter(i => i.id === VIAL_WATER_ID);
        const unfPairs = cleans.slice(0, Math.min(cleans.length, vials.length)).map((c, idx) => ({ c, v: vials[idx]! }));
        const beforeUnf = held(s, recipe.unf);
        await batchSend5PerTick(s, unfPairs, stop, p =>
            s.direct({ type: 'useItemOnItem', sourceSlot: p.c.slot, targetSlot: p.v.slot, reason: 'SDK' }),
        );
        await waitUntil(s, () => held(s, recipe.unf) - beforeUnf >= unfPairs.length || held(s, recipe.clean) === 0 || stop(), { timeoutTicks: 5 });

        const unfs = s.sdk.getInventory().filter(i => i.id === recipe.unf);
        const secs = s.sdk.getInventory().filter(i => i.id === recipe.sec);
        const finPairs = unfs.slice(0, Math.min(unfs.length, secs.length)).map((u, idx) => ({ u, s: secs[idx]! }));
        const beforePot = held(s, recipe.pot);
        await batchSend5PerTick(s, finPairs, stop, p => {
            if ((s.sdk.getSkillXp('Herblore') ?? 0) >= targetXp) return Promise.resolve();
            return s.direct({ type: 'useItemOnItem', sourceSlot: p.u.slot, targetSlot: p.s.slot, reason: 'SDK' });
        });
        await waitTicks(s, 1);
        const made = Math.max(0, held(s, recipe.pot) - beforePot);
        brewed += made;
        if (made === 0) break;
    }
    await openBankAt(s, bankTile, 'brew deposit', stop);
    await depositPack(s);
    captureOpenBank(s);
    await s.bot.closeBank();
    return brewed;
}

async function openWizardsGuildDoor(s: Session, wantInside: boolean, stop: () => boolean): Promise<void> {
    const inside = () => {
        const p = s.sdk.getState()?.player;
        return !!p && p.level === 0 && p.worldX >= 2585 && p.worldX <= 2596 && p.worldZ >= 3082 && p.worldZ <= 3094;
    };
    for (let i = 0; i < 8 && inside() !== wantInside && !stop(); i++) {
        const cur = s.sdk.getState()?.player;
        const door = (s.sdk.getState()?.nearbyLocs ?? [])
            .filter(l => WIZARDS_GUILD_VIALS.doorIds.includes(l.id) && l.level === 0 && l.optionsWithIndex.some(o => /^open$/i.test(o.text)))
            .sort((a, b) =>
                (Math.abs(a.x - (cur?.worldX ?? a.x)) + Math.abs(a.z - (cur?.worldZ ?? a.z)))
                - (Math.abs(b.x - (cur?.worldX ?? b.x)) + Math.abs(b.z - (cur?.worldZ ?? b.z))),
            )[0];
        if (door) {
            await s.bot.interactLoc(door, /^open$/i);
            if (await waitUntil(s, () => inside() === wantInside || stop(), { timeoutTicks: 8 })) return;
        }
        await waitTicks(s, 1);
    }
    if (inside() !== wantInside) throw Error(`Wizards' Guild door transition failed (wantInside=${wantInside})`);
}

async function climbGuildStairs(
    s: Session,
    locId: number,
    x: number,
    z: number,
    fromLevel: number,
    toLevel: number,
    optionRe: RegExp,
    stop: () => boolean,
): Promise<void> {
    const p = () => s.sdk.getState()?.player;
    if (p()?.level === toLevel) return;
    await walkToTile(s, { x: 2590, z: 3087, level: fromLevel }, `stairs ${locId}@${x},${z},${fromLevel}`, stop, 3);
    for (let i = 0; i < 6 && p()?.level !== toLevel && !stop(); i++) {
        const stairs = s.sdk.getState()?.nearbyLocs.find(l =>
            l.id === locId && l.level === fromLevel && Math.max(Math.abs(l.x - x), Math.abs(l.z - z)) <= 2,
        );
        if (!stairs) throw Error(`Wizards' Guild stairs ${locId} missing on floor ${fromLevel}`);
        await s.bot.interactLoc(stairs, optionRe);
        if (await waitUntil(s, () => p()?.level === toLevel || stop(), { timeoutTicks: 10 })) return;
    }
    if (p()?.level !== toLevel) throw Error(`Wizards' Guild stairs ${locId} did not move ${fromLevel}->${toLevel}`);
}

export async function gatherWizardsGuildVials(
    s: Session,
    o: { targetVials?: number; cap?: number; stop?: () => boolean; bankResult?: boolean } = {},
): Promise<WizardsVialsResult> {
    const start = s.tick();
    const targetVials = Math.min(28, Math.max(1, o.targetVials ?? 10));
    const cap = o.cap ?? 6000;
    const stop = () => !!o.stop?.() || s.tick() - start >= cap;
    const magic = s.sdk.getSkill('Magic')?.baseLevel ?? s.sdk.getSkill('Magic')?.level ?? 1;
    if (magic < 66) {
        return { ok: false, vialsEmptyPicked: 0, vialsWaterBanked: 0, ticks: 0, ticksPerVial: 0, failure: `Magic ${magic} < 66 for Wizards' Guild` };
    }

    let picked = 0;
    let banked = 0;
    try {
        await openBankAt(s, YANILLE_BANK, 'Yanille bank vials start', stop);
        await depositPackFastOrBot(s, stop);
        const emptyRow = s.sdk.getState()?.bank.items.find(i => i.id === VIAL_EMPTY_ID && i.count > 0);
        if (emptyRow) {
            const wantEmpty = Math.min(28, Math.max(targetVials, Math.min(28, emptyRow.count)), emptyRow.count);
            if (hasDirectChannel(s)) {
                await withdrawItemsBatchFast(s, [{ id: VIAL_EMPTY_ID, amount: wantEmpty, name: emptyRow.name, fillAllIfFreeSlotsMatch: wantEmpty === 28 }], { stop, timeoutTicks: 8 });
            } else {
                await s.bot.withdrawItem(emptyRow, wantEmpty);
                await waitUntil(s, () => held(s, VIAL_EMPTY_ID) >= wantEmpty || stop(), { timeoutTicks: 8 });
            }
        }
        await s.bot.closeBank();

        if (held(s, VIAL_EMPTY_ID) < Math.min(targetVials, 6) && held(s, VIAL_EMPTY_ID) + held(s, VIAL_WATER_ID) < targetVials && s.sdk.getInventory().length < 28 && !stop()) {
            while (held(s, VIAL_EMPTY_ID) + held(s, VIAL_WATER_ID) < targetVials && s.sdk.getInventory().length < 28 && !stop()) {
                const cur = s.sdk.getState()?.player;
                if (!cur || cur.level === 0) {
                    await walkToTile(s, WIZARDS_GUILD_VIALS.eastApproach, 'Wizards Guild east door', stop, 2);
                    await openWizardsGuildDoor(s, true, stop);
                    await climbGuildStairs(s, WIZARDS_GUILD_VIALS.stairsUp0.id, WIZARDS_GUILD_VIALS.stairsUp0.x, WIZARDS_GUILD_VIALS.stairsUp0.z, 0, 1, /climb-up/i, stop);
                    await climbGuildStairs(s, WIZARDS_GUILD_VIALS.stairsUp1.id, WIZARDS_GUILD_VIALS.stairsUp1.x, WIZARDS_GUILD_VIALS.stairsUp1.z, 1, 2, /climb-up/i, stop);
                } else if (cur.level === 1) {
                    await climbGuildStairs(s, WIZARDS_GUILD_VIALS.stairsUp1.id, WIZARDS_GUILD_VIALS.stairsUp1.x, WIZARDS_GUILD_VIALS.stairsUp1.z, 1, 2, /climb-up/i, stop);
                }

                const spawn = (s.sdk.getState()?.groundItems ?? []).find(g =>
                    g.id === VIAL_EMPTY_ID && WIZARDS_GUILD_VIALS.spawns.some(sp => Math.max(Math.abs(g.x - sp.x), Math.abs(g.z - sp.z)) <= 1),
                );
                if (spawn) {
                    const before = held(s, VIAL_EMPTY_ID);
                    await s.bot.pickupItem(spawn);
                    if (await waitUntil(s, () => held(s, VIAL_EMPTY_ID) > before || stop(), { timeoutTicks: 8 })) {
                        picked += held(s, VIAL_EMPTY_ID) - before;
                        continue;
                    }
                } else {
                    const spot = WIZARDS_GUILD_VIALS.spawns[0];
                    await walkToTile(s, spot, 'vial spawn wait', stop, 1);
                    await waitUntil(s, () =>
                        stop() || (s.sdk.getState()?.groundItems ?? []).some(g => g.id === VIAL_EMPTY_ID && Math.abs(g.x - 2587) <= 2 && Math.abs(g.z - 3090) <= 2),
                    { timeoutTicks: Math.min(110, Math.max(1, cap - (s.tick() - start))) });
                }
            }

            // Descend from floor 2 -> 0, exit west door directly toward Yanille sink 874, fill vials, bank at Yanille.
            await climbGuildStairs(s, WIZARDS_GUILD_VIALS.stairsDown2.id, WIZARDS_GUILD_VIALS.stairsDown2.x, WIZARDS_GUILD_VIALS.stairsDown2.z, 2, 1, /climb-down/i, stop);
            await climbGuildStairs(s, WIZARDS_GUILD_VIALS.stairsDown1.id, WIZARDS_GUILD_VIALS.stairsDown1.x, WIZARDS_GUILD_VIALS.stairsDown1.z, 1, 0, /climb-down/i, stop);
            await walkToTile(s, WIZARDS_GUILD_VIALS.insideWest, 'Wizards Guild west exit', stop, 1);
            await openWizardsGuildDoor(s, false, stop);
        }

        if (held(s, VIAL_EMPTY_ID) > 0 && !stop()) {
            await walkToTile(s, WIZARDS_GUILD_VIALS.sinkStand, 'Yanille sink', stop, 0);
            while (held(s, VIAL_EMPTY_ID) > 0 && !stop()) {
                const vial = s.sdk.getInventory().find(i => i.id === VIAL_EMPTY_ID);
                const sink = s.sdk.getState()?.nearbyLocs.find(l => l.id === WIZARDS_GUILD_VIALS.sink.id || (/sink/i.test(l.name) && Math.abs(l.x - WIZARDS_GUILD_VIALS.sink.x) <= 2 && Math.abs(l.z - WIZARDS_GUILD_VIALS.sink.z) <= 2));
                if (!vial || !sink) break;
                const before = held(s, VIAL_WATER_ID);
                await s.sdk.sendUseItemOnLoc(vial.slot, sink.x, sink.z, sink.id);
                if (!(await waitUntil(s, () => held(s, VIAL_WATER_ID) > before || stop(), { timeoutTicks: 8 }))) break;
                // water_sources.rs2 ends fill_container_water with p_delay(0); wait 1 tick before next vial.
                await waitTicks(s, 1);
            }
        }

        const waterNow = held(s, VIAL_WATER_ID);
        if (o.bankResult !== false && waterNow > 0 && !stop()) {
            await openBankAt(s, YANILLE_BANK, 'Yanille bank vials deposit', stop);
            await depositPack(s);
            captureOpenBank(s);
            await s.bot.closeBank();
            banked = waterNow;
        } else {
            banked = waterNow;
        }
        const ticks = s.tick() - start;
        const ok = banked >= targetVials;
        return {
            ok,
            vialsEmptyPicked: picked,
            vialsWaterBanked: banked,
            ticks,
            ticksPerVial: banked > 0 ? Number((ticks / banked).toFixed(2)) : 0,
            failure: ok ? '' : `collected ${banked}/${targetVials} vials`,
        };
    } catch (e) {
        const ticks = s.tick() - start;
        return { ok: false, vialsEmptyPicked: picked, vialsWaterBanked: banked, ticks, ticksPerVial: 0, failure: String(e) };
    }
}

async function gatherGroundSpawns(
    s: Session,
    o: {
        itemId: number;
        bankTile: { x: number; z: number; level: number };
        spawns: readonly { x: number; z: number }[];
        want: number;
        cap: number;
        stop: () => boolean;
        travel?: ReturnType<typeof createEdgevilleTravel>;
    },
): Promise<number> {
    const start = s.tick();
    const localStop = () => o.stop() || s.tick() - start >= o.cap;
    const walker = await sessionWalker(s as any);
    const moveGround = async (x: number, z: number, tol = 2) => {
        const r = await walkPath(walker, [{ x, z, tol }], { maxTicks: 120 });
        const p = s.sdk.getState()?.player;
        return r.ok || (!!p && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= Math.max(tol, 3));
    };
    const useMeleeProtect = o.itemId === RED_SPIDERS_EGGS_ID && (s.sdk.getSkill('Prayer')?.baseLevel ?? 1) >= 43;
    const prayerFlicker = useMeleeProtect
        ? createPvmPrayerFlicker(s as any, {
            protectIndex: PROTECT.melee,
            style: 'melee',
            mode: '4t',
            includeDefence: false,
            holdExternalGuard: true,
        })
        : undefined;
    try {
        await openBankAt(s, o.bankTile, 'ground spawn bank start', localStop);
        await depositPack(s);
        captureOpenBank(s);
        await s.bot.closeBank();

        const targetSpot = { x: o.spawns[0]!.x, z: o.spawns[0]!.z, level: 0 };
        if (o.travel) {
            await o.travel.walk(s as any, 'druid', targetSpot, moveGround, localStop, 2);
        } else if (o.itemId === SNAPE_GRASS_ID) {
            await walkPath(walker, [{ x: 3007, z: 3320, tol: 2 }, { x: targetSpot.x, z: targetSpot.z, tol: 2 }], { maxTicks: 180, stop: localStop });
            const p = s.sdk.getState()?.player;
            if (!p || Math.max(Math.abs(p.worldX - targetSpot.x), Math.abs(p.worldZ - targetSpot.z)) > 5) {
                await walkToTile(s, targetSpot, `spawn ${o.itemId}`, localStop, 2);
            }
        } else {
            await walkToTile(s, targetSpot, `spawn ${o.itemId}`, localStop, 2);
        }

        let collected = 0;
        let idx = 0;
        while (collected < o.want && s.sdk.getInventory().length < 28 && !localStop()) {
            if (prayerFlicker) {
                const pos = s.sdk.getState()?.player;
                await prayerFlicker.tick((pos?.worldZ ?? 0) >= 9945);
            }
            const ground = (s.sdk.getState()?.groundItems ?? [])
                .filter(g => g.id === o.itemId)
                .sort((a, b) => a.distance - b.distance)[0];
            if (ground) {
                const before = held(s, o.itemId);
                await s.bot.pickupItem(ground);
                if (await waitUntil(s, () => held(s, o.itemId) > before || localStop(), { timeoutTicks: 8 })) {
                    collected += held(s, o.itemId) - before;
                    continue;
                }
            }
            const next = o.spawns[idx % o.spawns.length]!;
            idx++;
            await moveGround(next.x, next.z, 2);
            await waitTicks(s, 2);
        }
        if (prayerFlicker) await prayerFlicker.tick(false);

        if (o.travel) {
            await moveGround(targetSpot.x, targetSpot.z, 2);
            await o.travel.walk(s as any, 'druid', o.bankTile, moveGround, () => false, 3);
        } else if (o.itemId === SNAPE_GRASS_ID) {
            await walkPath(walker, [{ x: 3007, z: 3320, tol: 2 }, { x: o.bankTile.x, z: o.bankTile.z, tol: 3 }], { maxTicks: 180 });
            const p = s.sdk.getState()?.player;
            if (!p || Math.max(Math.abs(p.worldX - o.bankTile.x), Math.abs(p.worldZ - o.bankTile.z)) > 5) {
                await walkToTile(s, o.bankTile, 'return to bank', () => false, 3);
            }
        } else {
            await walkToTile(s, o.bankTile, 'return to bank', () => false, 3);
        }
        await openBankAt(s, o.bankTile, 'ground spawn bank end', () => false);
        await depositPack(s);
        captureOpenBank(s);
        await s.bot.closeBank();
        return collected;
    } finally {
        if (prayerFlicker) await prayerFlicker.stop().catch(() => undefined);
        o.travel?.close();
    }
}

async function acquireLockpickFromRogues(s: Session, cap: number, stop: () => boolean): Promise<boolean> {
    if ((currentStock(s)[LOCKPICK_ID] ?? 0) > 0) return true;
    const start = s.tick();
    const localStop = () => stop() || s.tick() - start >= cap;
    const rogue = pickpocketProfiles().find(p => p.name === 'rogue');
    if (!rogue) return false;
    await openBankAt(s, EDGEVILLE_BANK, 'rogue lockpick bank', localStop);
    await depositPack(s);
    await s.bot.closeBank();
    const walker = await sessionWalker(s as any);
    const north = [{ x: 3090, z: 3525 }, { x: 3085, z: 3620 }, { x: 3080, z: 3720 }, { x: 3078, z: 3820 }, { x: 3078, z: 3912 }];
    for (const pt of north) {
        if (localStop()) return false;
        await walkPath(walker, [{ x: pt.x, z: pt.z, tol: 3 }], { maxTicks: 250 });
    }
    while (!localStop() && held(s, LOCKPICK_ID) === 0) {
        try {
            await runPickpockets(s as any, rogue, {
                successes: 200,
                attempts: 500,
                cap: Math.max(1, cap - (s.tick() - start)),
                maxNoProgress: 25,
                hpFloor: 20,
                eatAt: 40,
                food: 0,
                foodReserve: 0,
                xpRate: 25,
                members: true,
                stop: () => held(s, LOCKPICK_ID) > 0 || localStop(),
            });
        } catch (e) {
            if (!/combat changed/i.test(String(e))) throw e;
            const foe = (s.sdk.getState()?.nearbyNpcs ?? []).find(n => n.inCombat && n.reachable !== false && n.distance <= 4);
            if (foe) await s.bot.attack(foe);
            await waitTicks(s, 3);
        }
    }
    for (const pt of [...north].reverse().slice(1).concat([EDGEVILLE_BANK])) {
        await walkPath(walker, [{ x: pt.x, z: pt.z, tol: 3 }], { maxTicks: 250 });
    }
    await openBankAt(s, EDGEVILLE_BANK, 'rogue lockpick deposit', () => false);
    await depositPack(s);
    captureOpenBank(s);
    await s.bot.closeBank();
    return (currentStock(s)[LOCKPICK_ID] ?? 0) > 0;
}

async function gatherArdyDruidsTrip(
    s: Session,
    o: { cap: number; dropGuams: boolean; stop: () => boolean },
): Promise<{ herbs: number; vials: number }> {
    const start = s.tick();
    const localStop = () => o.stop() || s.tick() - start >= o.cap;
    await openBankAt(s, ARDY_NORTH_BANK, 'Ardy north bank', localStop);
    await depositPack(s);

    const bankItems = s.sdk.getState()?.bank.items ?? [];
    const wornWeapon = s.sdk.getEquipment().find(e => e.slot === 3)?.id;
    const wep = wornWeapon ? undefined : bankItems.find(i => MELEE_WEAPONS.includes(i.id));
    if (wep) await s.bot.withdrawItem(wep, 1);
    const foodRow = FOODS.map(id => bankItems.find(i => i.id === id)).find(Boolean);
    if (foodRow && (s.sdk.getSkill('Hitpoints')?.level ?? 99) < 40) {
        await s.bot.withdrawItem(foodRow, Math.min(2, foodRow.count));
    }
    await s.bot.closeBank();
    if (wep) {
        const invWep = s.sdk.getInventory().find(i => i.id === wep.id);
        if (invWep) await s.bot.equipItem(invWep);
    }

    await walkToTile(s, { x: 2566, z: 3356, level: 0 }, 'Ardy druid door', localStop, 1);
    for (let i = 0; i < 16 && (s.sdk.getState()?.player?.worldX ?? 9999) > 2564 && !localStop(); i++) {
        const door = s.sdk.getState()?.nearbyLocs.find(l => l.id === 2554 || (/door/i.test(l.name) && l.x === 2565 && l.z === 3356));
        if (door) {
            const pickOpt = door.optionsWithIndex?.find(o => /pick[- ]?lock/i.test(o.text))?.opIndex ?? 2;
            await s.sdk.sendInteractLoc(door.x, door.z, door.id, pickOpt);
        } else {
            await s.direct({ type: 'walkTo', x: 2563, z: 3356, running: true, reason: 'SDK' });
        }
        await waitUntil(s, () => (s.sdk.getState()?.player?.worldX ?? 9999) <= 2564 || localStop(), { timeoutTicks: 5 });
    }
    if ((s.sdk.getState()?.player?.worldX ?? 9999) > 2564) throw Error('Ardy druid tower door stayed shut');

    await s.direct({ type: 'walkTo', x: 2562, z: 3356, running: true, reason: 'SDK' });
    await waitTicks(s, 2);

    const herbsBefore = DRUID_HERB_IDS.reduce((n, id) => n + held(s, id), 0);
    const vialsBefore = held(s, VIAL_WATER_ID);
    let lastProgress = s.tick();
    let lastInvCount = s.sdk.getInventory().length;
    const unreachableNpcUntil = new Map<number, number>();
    const meleeProtect = protectSessionPrayer(s.sdk, PROTECT.melee);
    try {
    while (s.sdk.getInventory().length < 27 && !localStop() && s.tick() - lastProgress < 140) {
        if ((s.sdk.getSkill('Hitpoints')?.level ?? 99) < 20) {
            const food = s.sdk.getInventory().find(i => FOODS.includes(i.id));
            if (food) {
                await s.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: 1, reason: 'SDK' });
                await waitTicks(s, 1);
            } else {
                break;
            }
        }
        if (s.sdk.getInventory().length !== lastInvCount) {
            lastInvCount = s.sdk.getInventory().length;
            lastProgress = s.tick();
        }
        const loot = (s.sdk.getState()?.groundItems ?? [])
            .filter(g => DRUID_LOOT_IDS.has(g.id) && (!o.dropGuams || g.id !== 199) && g.distance <= 6)
            .sort((a, b) => a.distance - b.distance)[0];
        if (loot) {
            await s.bot.pickupItem(loot);
            await waitTicks(s, 2);
            continue;
        }
        const player = s.sdk.getState()?.player;
        if (player?.combat?.inCombat) {
            await waitTicks(s, 2);
            continue;
        }
        const now = s.tick();
        const druid = (s.sdk.getState()?.nearbyNpcs ?? [])
            .filter(n =>
                /^chaos druid$/i.test(n.name)
                && !n.inCombat
                && n.reachable !== false
                && (unreachableNpcUntil.get(n.index) ?? 0) <= now
                && n.x >= 2560 && n.x <= 2564 && n.z >= 3354 && n.z <= 3359,
            )
            .sort((a, b) => a.distance - b.distance)[0];
        if (druid) {
            const atk = await s.bot.attack(druid);
            if (!atk.success) unreachableNpcUntil.set(druid.index, now + 15);
            await waitTicks(s, 2);
        } else {
            await s.direct({ type: 'walkTo', x: 2562, z: 3356, running: true, reason: 'SDK' });
            await waitTicks(s, 2);
        }
    }
    } finally {
        meleeProtect.release();
    }

    const herbs = Math.max(0, DRUID_HERB_IDS.reduce((n, id) => n + held(s, id), 0) - herbsBefore);
    const vials = Math.max(0, held(s, VIAL_WATER_ID) - vialsBefore);

    // Exit tower door using direct loc interaction so pathfinder door-masking cannot trap the return walk.
    if ((s.sdk.getState()?.player?.worldX ?? 9999) <= 2564) {
        await s.direct({ type: 'walkTo', x: 2564, z: 3356, running: true, reason: 'SDK' });
        await waitUntil(s, () => (s.sdk.getState()?.player?.worldX ?? 0) >= 2564 && (s.sdk.getState()?.player?.worldZ ?? 0) === 3356, { timeoutTicks: 6 });
        for (let i = 0; i < 16 && (s.sdk.getState()?.player?.worldX ?? 0) < 2565; i++) {
            const door = s.sdk.getState()?.nearbyLocs.find(l => (l.id === 2554 || l.id === 1532 || /door/i.test(l.name)) && l.x === 2565 && l.z === 3356);
            if (door) {
                const openOpt = door.optionsWithIndex?.find(opt => /^open$/i.test(opt.text))?.opIndex ?? 1;
                await s.sdk.sendInteractLoc(door.x, door.z, door.id, openOpt);
            } else {
                await s.direct({ type: 'walkTo', x: 2566, z: 3356, running: true, reason: 'SDK' });
            }
            await waitUntil(s, () => (s.sdk.getState()?.player?.worldX ?? 0) >= 2565, { timeoutTicks: 5 });
        }
        if ((s.sdk.getState()?.player?.worldX ?? 0) < 2565) throw Error('Ardy druid tower exit door stayed shut');
    }
    await openBankAt(s, ARDY_NORTH_BANK, 'Ardy bank deposit', () => false);
    await depositPack(s);
    captureOpenBank(s);
    await s.bot.closeBank();
    return { herbs, vials };
}

const combatTotalXp = (s: Session) =>
    ['Attack', 'Strength', 'Defence', 'Hitpoints'].reduce((n, k) => n + (s.sdk.getSkillXp(k) ?? 0), 0);

async function withdrawSpareUnlockFood(
    s: Session,
    stock: Record<number, number>,
    stop: () => boolean,
): Promise<void> {
    const reqs: { id: number; amount: number }[] = [];
    let rem = 2;
    for (const id of UNLOCK_SPARE_FOODS) {
        if (rem <= 0) break;
        const have = stock[id] ?? 0;
        if (have <= 0) continue;
        const take = Math.min(rem, have);
        reqs.push({ id, amount: take });
        rem -= take;
    }
    if (reqs.length === 0) return;
    if (hasDirectChannel(s)) {
        await withdrawItemsBatchFast(s, reqs, { stop, timeoutTicks: 8 });
    } else {
        const bankRows = s.sdk.getState()?.bank.items ?? [];
        for (const req of reqs) {
            const row = bankRows.find(i => i.id === req.id);
            if (row) await s.bot.withdrawItem(row, req.amount);
        }
        await waitUntil(s, () => reqs.every(r => held(s, r.id) >= r.amount) || stop(), { timeoutTicks: 8 });
    }
}

async function prepareUnlockCombatGear(
    s: Session,
    bankTile: { x: number; z: number; level: number },
    stop: () => boolean,
): Promise<void> {
    await openBankAt(s, bankTile, 'combat gear bank', stop);
    await depositPackFastOrBot(s, stop);
    let stock = captureOpenBank(s);
    const worn = s.sdk.getEquipment();
    const wornWeapon = worn.find(e => e.slot === 3);
    const bestWep = MELEE_WEAPONS.find(id => (stock[id] ?? 0) > 0 || wornWeapon?.id === id);

    const toUnequip = worn.filter(w =>
        w.slot === 3 && (SPLASH_OR_NON_WEAPONS.has(w.id) || (bestWep !== undefined && w.id !== bestWep)),
    );
    const toWithdraw: { id: number; amount: number }[] = [];
    if (bestWep && wornWeapon?.id !== bestWep && (stock[bestWep] ?? 0) > 0) {
        toWithdraw.push({ id: bestWep, amount: 1 });
    }
    if (toWithdraw.length > 0) {
        if (hasDirectChannel(s)) {
            await withdrawItemsBatchFast(s, toWithdraw, { stop, timeoutTicks: 8 });
        } else {
            const bankRows = s.sdk.getState()?.bank.items ?? [];
            for (const req of toWithdraw) {
                const row = bankRows.find(i => i.id === req.id);
                if (row) await s.bot.withdrawItem(row, 1);
            }
            await waitUntil(s, () => toWithdraw.every(r => held(s, r.id) > 0) || stop(), { timeoutTicks: 8 });
        }
    }
    if (toUnequip.length === 0 && toWithdraw.length === 0) {
        await withdrawSpareUnlockFood(s, stock, stop);
    }
    await s.bot.closeBank();

    if (toUnequip.length > 0 && hasDirectChannel(s)) {
        await batchSend5PerTick(s, toUnequip, stop, w =>
            s.direct({ type: 'useEquipmentItem', slot: w.slot, optionIndex: 1, reason: 'SDK' }),
        );
    }
    const toEquip = toWithdraw.map(r => r.id).filter(id => held(s, id) > 0);
    if (toEquip.length > 0) {
        await equipBatchFastOrBot(s as any, toEquip, { stop, timeoutTicks: 8 });
    }
    const styleTab = s.sdk.getState()?.combatStyle;
    const agg = styleTab?.styles?.find((st: { trainsSkills: readonly string[] }) =>
        st.trainsSkills.length === 1 && st.trainsSkills[0] === 'Strength',
    );
    if (agg && styleTab?.currentStyle !== agg.index) {
        await s.sdk.sendSetCombatStyle(agg.index).catch(() => undefined);
    }
    const reopenedForGear = toUnequip.length > 0 || toWithdraw.length > 0;
    if (s.sdk.getInventory().length > 0 && reopenedForGear) {
        await openBankAt(s, bankTile, 'combat gear deposit', stop);
        await depositPackFastOrBot(s, stop);
        stock = captureOpenBank(s);
        await withdrawSpareUnlockFood(s, stock, stop);
        await s.bot.closeBank();
    } else if (reopenedForGear) {
        await openBankAt(s, bankTile, 'combat gear food', stop);
        stock = captureOpenBank(s);
        await withdrawSpareUnlockFood(s, stock, stop);
        await s.bot.closeBank();
    }
}

async function cleanAndManagePackHerbs(
    s: Session,
    targetXp: number,
    opts: { dropJunk: boolean; stop: () => boolean },
): Promise<number> {
    let cleaned = 0;
    while (!opts.stop() && (s.sdk.getSkillXp('Herblore') ?? 0) < targetXp) {
        const curLvl = levelForXp(s.sdk.getSkillXp('Herblore') ?? 0);
        const dirty = s.sdk.getInventory().filter(i => {
            const spec = HERB_CLEAN_BY_DIRTY.get(i.id);
            return !!spec && spec.level <= curLvl;
        });
        if (dirty.length === 0) break;
        const before = dirty.length;
        if (hasDirectChannel(s)) {
            await batchSend5PerTick(s, dirty, opts.stop, item => {
                if ((s.sdk.getSkillXp('Herblore') ?? 0) >= targetXp) return Promise.resolve();
                return s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: 1, reason: 'SDK' });
            });
        } else {
            await s.sdk.sendUseItem(dirty[0]!.slot, 1);
            await waitTicks(s, 1);
        }
        const after = s.sdk.getInventory().filter(i => {
            const spec = HERB_CLEAN_BY_DIRTY.get(i.id);
            return !!spec && spec.level <= curLvl;
        }).length;
        const delta = Math.max(0, before - after);
        cleaned += delta;
        if (delta === 0) break;
    }
    if (opts.dropJunk && s.sdk.getInventory().length >= 20 && hasDirectChannel(s)) {
        const junk = s.sdk.getInventory().filter(i => HERB_CLEAN_DROP_JUNK.has(i.id));
        if (junk.length > 0) {
            await batchSend5PerTick(s, junk, opts.stop, item =>
                s.direct({ type: 'dropItem', slot: item.slot, reason: 'SDK' }),
            );
        }
    }
    return cleaned;
}

async function gatherEdgevilleUnlock34(
    s: Session,
    targetXp: number,
    cap: number,
    stop: () => boolean,
): Promise<{ identified: number; brewed: number; eggs: number }> {
    const start = s.tick();
    const startLaws = currentStock(s)[563] ?? 0;
    const minLaws = Math.max(12, startLaws + 4);
    const totalLaws = () => (CACHED_BANK_BY_SESSION.get(s.sdk)?.[563] ?? 0) + held(s, 563);
    let xpReachedAt: number | null = null;
    const doneGoal = () => {
        if ((s.sdk.getSkillXp('Herblore') ?? 0) < targetXp) return false;
        if (xpReachedAt === null) xpReachedAt = s.tick();
        return totalLaws() >= minLaws || s.tick() - xpReachedAt >= 2200;
    };
    const localStop = () => stop() || s.tick() - start >= cap || doneGoal();
    const travel = createEdgevilleTravel(s as any, true);
    const walker = await sessionWalker(s as any);
    const moveGround = async (x: number, z: number, tol = 2) => {
        const r = await walkPath(walker, [{ x, z, tol }], { maxTicks: 120 });
        const p = s.sdk.getState()?.player;
        return r.ok || (!!p && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= Math.max(tol, 3));
    };
    const swingTracker = createCombatSwingTracker(s as any);
    const prayerFlicker = createPvmPrayerFlicker(s as any, {
        protectIndex: PROTECT.melee,
        style: 'melee',
        mode: '4t',
        includeDefence: false,
        holdExternalGuard: true,
        tracker: swingTracker,
    });
    const failedLootUntil = new Map<string, number>();
    const unreachableNpcUntil = new Map<number, number>();
    const selfSlot = (s.client as { selfSlot?: number } | undefined)?.selfSlot;
    const myTargetRef = selfSlot !== undefined && Number.isSafeInteger(selfSlot) ? 32768 + selfSlot : -1;
    let brewed = 0;
    let eggs = 0;
    let identified = 0;

    const latestMsgCursor = () => {
        let best = -1;
        for (const m of s.sdk.getState()?.gameMessages ?? []) {
            const c = m.observationId ?? m.tick ?? -1;
            if (c > best) best = c;
        }
        return best;
    };

    try {
        await walkToTile(s, EDGEVILLE_BANK, 'Edgeville bank start', localStop, 3);
        const spot = { x: 3110, z: 9936, level: 0 };
        await travel.walk(s as any, 'druid', spot, moveGround, localStop, 2);
        const unlockLootIds = new Set([...DRUID_HERB_IDS, VIAL_WATER_ID, 563, 561, 556]);
        const lawOnlyLootIds = new Set([563, 207, 257]);

        const eatSpareFoodIfLow = async (): Promise<boolean> => {
            if ((s.sdk.getSkill('Hitpoints')?.level ?? 99) > 35) return false;
            const food = UNLOCK_SPARE_FOODS.map(id => s.sdk.getInventory().find(i => i.id === id)).find(Boolean);
            if (!food) return false;
            const hpBefore = s.sdk.getSkill('Hitpoints')?.level ?? 0;
            if (hasDirectChannel(s)) {
                await s.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: 1, reason: 'SDK' });
            } else {
                await s.sdk.sendUseItem(food.slot, 1);
            }
            await waitUntil(s, () => (s.sdk.getSkill('Hitpoints')?.level ?? 0) > hpBefore || localStop(), { timeoutTicks: 3 });
            return true;
        };

        while (!localStop()) {
            await eatSpareFoodIfLow();
            const curHp = s.sdk.getSkill('Hitpoints')?.level ?? 99;
            const hasFood = UNLOCK_SPARE_FOODS.some(id => held(s, id) > 0);
            const prayerPts = s.sdk.getSkill('Prayer')?.level ?? 0;
            if (curHp < 16 && !hasFood && prayerPts <= 0) break;
            const curPos = s.sdk.getState()?.player;
            await prayerFlicker.tick((curPos?.worldZ ?? 0) >= 9945);
            const curUi = s.sdk.getState();
            if (curUi?.dialog?.isOpen || curUi?.modalOpen) {
                await s.bot.dismissBlockingUI?.().catch(() => undefined);
            }
            const xpDone = (s.sdk.getSkillXp('Herblore') ?? 0) >= targetXp;
            if (!xpDone) {
                identified += await cleanAndManagePackHerbs(s, targetXp, { dropJunk: true, stop: localStop });
                if ((s.sdk.getSkillXp('Herblore') ?? 0) < targetXp) {
                    const curXp = s.sdk.getSkillXp('Herblore') ?? 0;
                    const hDirty = held(s, 205);
                    const hClean = held(s, 255);
                    const vials = held(s, VIAL_WATER_ID);
                    const pairs = Math.min(hDirty + hClean, vials);
                    if (pairs > 0 && curXp + pairs * 1562.5 + hDirty * 157.5 >= targetXp) {
                        const needPots = Math.min(pairs, Math.ceil((targetXp - curXp - hDirty * 157.5) / 1562.5));
                        if (needPots > 0) {
                            if (28 - s.sdk.getInventory().length < needPots && hasDirectChannel(s)) {
                                const dropCands = s.sdk.getInventory().filter(i =>
                                    !UNLOCK_KEEP_IDS.has(i.id) && !DRUID_STACK_IDS.has(i.id) && !UNLOCK_SPARE_FOODS.includes(i.id),
                                );
                                await batchSend5PerTick(s, dropCands.slice(0, needPots), localStop, item =>
                                    s.direct({ type: 'dropItem', slot: item.slot, reason: 'SDK' }),
                                );
                            }
                            await prayerFlicker.tick(true);
                            await moveGround(EDGEVILLE_EGG_SPAWNS[0]!.x, EDGEVILLE_EGG_SPAWNS[0]!.z, 2);
                            let idx = 0;
                            const eggStart = s.tick();
                            const southSpawns = EDGEVILLE_EGG_SPAWNS.slice(0, 3);
                            while (held(s, RED_SPIDERS_EGGS_ID) < needPots && s.sdk.getInventory().length < 28 && !localStop() && s.tick() - eggStart < 90) {
                                await prayerFlicker.tick(true);
                                await eatSpareFoodIfLow();
                                const g = (s.sdk.getState()?.groundItems ?? [])
                                    .filter(it => it.id === RED_SPIDERS_EGGS_ID && (idx >= 6 || it.z <= 9953))
                                    .sort((a, b) => a.distance - b.distance)[0];
                                if (g) {
                                    const before = held(s, RED_SPIDERS_EGGS_ID);
                                    await s.bot.pickupItem(g);
                                    if (await waitUntil(s, () => held(s, RED_SPIDERS_EGGS_ID) > before || localStop(), { timeoutTicks: 8 })) {
                                        eggs += held(s, RED_SPIDERS_EGGS_ID) - before;
                                        continue;
                                    }
                                }
                                const pool = idx < 6 ? southSpawns : EDGEVILLE_EGG_SPAWNS;
                                const next = pool[idx % pool.length]!;
                                idx++;
                                await moveGround(next.x, next.z, 2);
                                await waitTicks(s, 1);
                            }
                            identified += await cleanAndManagePackHerbs(s, targetXp, { dropJunk: false, stop: localStop });
                            const cleans = s.sdk.getInventory().filter(i => i.id === 255);
                            const vList = s.sdk.getInventory().filter(i => i.id === VIAL_WATER_ID);
                            const unfPairs = cleans.slice(0, Math.min(cleans.length, vList.length, needPots)).map((c, k) => ({ c, v: vList[k]! }));
                            if (unfPairs.length > 0 && hasDirectChannel(s)) {
                                const beforeUnf = held(s, 97);
                                await batchSend5PerTick(s, unfPairs, localStop, p =>
                                    s.direct({ type: 'useItemOnItem', sourceSlot: p.c.slot, targetSlot: p.v.slot, reason: 'SDK' }),
                                );
                                await waitUntil(s, () => held(s, 97) > beforeUnf || localStop(), { timeoutTicks: 5 });
                            }
                            const unfs = s.sdk.getInventory().filter(i => i.id === 97);
                            const eggList = s.sdk.getInventory().filter(i => i.id === RED_SPIDERS_EGGS_ID);
                            const finPairs = unfs.slice(0, Math.min(unfs.length, eggList.length)).map((u, k) => ({ u, e: eggList[k]! }));
                            if (finPairs.length > 0 && hasDirectChannel(s)) {
                                const beforePot = held(s, 127);
                                await batchSend5PerTick(s, finPairs, localStop, p =>
                                    s.direct({ type: 'useItemOnItem', sourceSlot: p.u.slot, targetSlot: p.e.slot, reason: 'SDK' }),
                                );
                                await waitUntil(s, () => held(s, 127) > beforePot || localStop(), { timeoutTicks: 5 });
                                brewed += Math.max(0, held(s, 127) - beforePot);
                            }
                            if ((s.sdk.getState()?.player?.worldZ ?? 0) >= 9945) {
                                await moveGround(spot.x, spot.z, 2);
                            }
                        }
                    }
                }
            }
            if (localStop()) break;
            if (s.sdk.getInventory().length >= 27) {
                if (!doneGoal() && hasDirectChannel(s)) {
                    const inv = s.sdk.getInventory();
                    const prefDrop = inv.filter(i =>
                        !DRUID_STACK_IDS.has(i.id) && !RANARR_KEEP_IDS.has(i.id) && !UNLOCK_SPARE_FOODS.includes(i.id) && !(!xpDone && UNLOCK_KEEP_IDS.has(i.id)),
                    );
                    const dropCands = (prefDrop.length > 0 ? prefDrop : inv.filter(i => !DRUID_STACK_IDS.has(i.id) && !RANARR_KEEP_IDS.has(i.id))).slice(0, 6);
                    if (dropCands.length > 0) {
                        await batchSend5PerTick(s, dropCands, localStop, item => s.direct({ type: 'dropItem', slot: item.slot, reason: 'SDK' }));
                    } else break;
                } else break;
            }

            const now = s.tick();
            const wantedIds = (s.sdk.getSkillXp('Herblore') ?? 0) >= targetXp ? lawOnlyLootIds : unlockLootIds;
            const loot = (s.sdk.getState()?.groundItems ?? [])
                .filter(g =>
                    wantedIds.has(g.id)
                    && (g.id !== 556 || g.distance <= 1)
                    && g.reachable !== false
                    && g.distance <= 10
                    && (failedLootUntil.get(`${g.id}:${g.x}:${g.z}`) ?? 0) <= now,
                )
                .sort((a, b) => a.distance - b.distance)[0];
            if (loot) {
                const beforeLen = s.sdk.getInventory().length;
                const beforeCount = held(s, loot.id);
                const r = await s.bot.pickupItem(loot);
                if (!r.success || (s.sdk.getInventory().length === beforeLen && held(s, loot.id) === beforeCount)) {
                    const blockedOwn = /OwnKillLootGuard|own_kill_loot_guard/i.test(`${r.reason ?? ''} ${r.message ?? ''}`);
                    failedLootUntil.set(`${loot.id}:${loot.x}:${loot.z}`, s.tick() + (blockedOwn ? 300 : 12));
                } else if ((s.sdk.getSkillXp('Herblore') ?? 0) < targetXp) {
                    identified += await cleanAndManagePackHerbs(s, targetXp, { dropJunk: true, stop: localStop });
                }
                continue;
            }

            const nearby = s.sdk.getState()?.nearbyNpcs ?? [];
            const attacker = myTargetRef >= 0
                ? nearby
                    .filter(n =>
                        n.targetIndex === myTargetRef
                        && n.reachable !== false
                        && (unreachableNpcUntil.get(n.index) ?? 0) <= now
                        && (n.hp === null || n.hp === undefined || n.hp > 0),
                    )
                    .sort((a, b) => a.distance - b.distance)[0]
                : undefined;
            const druid = attacker ?? nearby
                .filter(n =>
                    /^chaos druid$/i.test(n.name)
                    && !n.inCombat
                    && n.reachable !== false
                    && (unreachableNpcUntil.get(n.index) ?? 0) <= now
                    && n.x >= 3102 && n.x <= 3118 && n.z >= 9926 && n.z <= 9944,
                )
                .sort((a, b) => a.distance - b.distance)[0];
            if (!druid) {
                const curPos = s.sdk.getState()?.player;
                await prayerFlicker.tick((curPos?.worldZ ?? 0) >= 9945);
                if (curPos && Math.max(Math.abs(curPos.worldX - spot.x), Math.abs(curPos.worldZ - spot.z)) > 4) {
                    await s.direct({ type: 'walkTo', x: spot.x, z: spot.z, running: true, reason: 'SDK' });
                }
                await waitTicks(s, 1);
                continue;
            }

            await prayerFlicker.tick(true);
            let msgCursor = latestMsgCursor();
            const startCbtXp = combatTotalXp(s);
            const atk = await attackNpcNonBlocking(s as any, druid, { xp: () => combatTotalXp(s), stop: localStop });
            if (!atk.success) {
                unreachableNpcUntil.set(druid.index, s.tick() + 15);
                await waitTicks(s, 1);
                continue;
            }
            const attackOp = druid.optionsWithIndex?.find(o => /^attack$/i.test(o.text))?.opIndex ?? 2;
            const attackRef = { npcIndex: druid.index, optionIndex: attackOp };
            const began = s.tick();
            let idle = 0;
            while (!localStop() && s.tick() - began < 80) {
                swingTracker.observe();
                const st = s.sdk.getState();
                if (st?.dialog?.isOpen || st?.modalOpen) {
                    await s.bot.dismissBlockingUI?.().catch(() => undefined);
                }
                let refused = false;
                for (const m of st?.gameMessages ?? []) {
                    const c = m.observationId ?? m.tick ?? -1;
                    if (c > msgCursor) {
                        msgCursor = c;
                        if (/already under attack|someone else is fighting|can't reach|cannot reach/i.test(m.text ?? '')) {
                            refused = true;
                        }
                    }
                }
                if (refused) {
                    unreachableNpcUntil.set(druid.index, s.tick() + 8);
                    break;
                }
                const npc = st?.nearbyNpcs.find(n => n.index === druid.index);
                if (!npc || (npc.hp !== null && npc.hp !== undefined && npc.hp <= 0)) break;
                if (combatTotalXp(s) > startCbtXp && npc.hp === 0) break;
                const targetingDruid = st?.player?.combat?.targetType === 'npc' && st.player.combat.targetIndex === druid.index;
                const druidTargetingUs = myTargetRef >= 0 && npc.targetIndex === myTargetRef;
                if (targetingDruid || druidTargetingUs) idle = 0;
                else if (++idle >= 3 && s.tick() - began >= 6) {
                    unreachableNpcUntil.set(druid.index, s.tick() + 5);
                    break;
                }
                await prayerFlicker.tick(true, attackRef);
                await weaveCooldownTick(s as any, {
                    target: attackRef,
                    canReAttack: () => !localStop(),
                    tracker: swingTracker,
                    allowBury: false,
                    allowBoostPotions: false,
                    allowLoot: false,
                });
                await waitTicks(s, 1);
            }
        }
        await prayerFlicker.tick(false);
        await moveGround(spot.x, spot.z, 2);
        await travel.walk(s as any, 'druid', EDGEVILLE_BANK, moveGround, () => false, 3);
        const wornWep = s.sdk.getEquipment().find(e => e.slot === 3);
        if (wornWep && hasDirectChannel(s) && s.sdk.getInventory().length < 28) {
            await s.direct({ type: 'useEquipmentItem', slot: wornWep.slot, optionIndex: 1, reason: 'SDK' });
            await waitTicks(s, 1);
        }
        await openBankAt(s, EDGEVILLE_BANK, 'Edgeville bank deposit', () => false);
        await depositPackFastOrBot(s, () => false);
        captureOpenBank(s);
        await s.bot.closeBank();
    } finally {
        await prayerFlicker.stop().catch(() => undefined);
        swingTracker.dispose();
        travel.close();
    }
    return { identified, brewed, eggs };
}

export async function runHerbloreDruids(
    s: Session,
    opts: HerbloreDruidsOptions,
): Promise<HerbloreDruidsResult> {
    const start = s.tick();
    const startXp = s.sdk.getSkillXp('Herblore') ?? 0;
    const startLevel = levelForXp(startXp);
    const targetXp = xpForLevel(opts.targetLevel);
    const stop = () => !!opts.stop?.() || s.tick() - start >= opts.cap;
    const currentXp = () => s.sdk.getSkillXp('Herblore') ?? 0;
    const currentLevel = () => levelForXp(currentXp());

    let identified = 0;
    let brewed = 0;
    let druidTrips = 0;
    let vialsPicked = 0;
    let vialsFilled = 0;
    let secondariesGathered = 0;
    let failure = '';

    const defaultBank = () => {
        const agility = s.sdk.getSkill('Agility')?.baseLevel ?? 1;
        const thieving = s.sdk.getSkill('Thieving')?.baseLevel ?? 1;
        const site = chooseDruidSite({ agility, thieving, hasLockpick: true, preferred: opts.site });
        return site === 'yanille' ? YANILLE_BANK : site === 'ardougne' ? ARDY_NORTH_BANK : FALADOR_WEST_BANK;
    };

    try {
        const hubBank = defaultBank();
        if (opts.targetLevel <= 34 && !opts.site) {
            await prepareUnlockCombatGear(s, EDGEVILLE_BANK, stop);
            const unlockRes = await gatherEdgevilleUnlock34(s, targetXp, opts.cap, stop);
            identified += unlockRes.identified;
            brewed += unlockRes.brewed;
            secondariesGathered += unlockRes.eggs;
            druidTrips = 1;
        } else {
            await refreshBankStock(s, hubBank, stop);
        }

        while (currentXp() < targetXp && !stop()) {
            const stock = currentStock(s);
            const activeBank = nearestHerbloreBank(s, hubBank);
            const action = planStrictHerbloreAction({
                level: currentLevel(),
                xp: currentXp(),
                targetXp,
                stock,
                magic: s.sdk.getSkill('Magic')?.baseLevel ?? 1,
                agility: s.sdk.getSkill('Agility')?.baseLevel ?? 1,
                thieving: s.sdk.getSkill('Thieving')?.baseLevel ?? 1,
                hasLockpick: (stock[LOCKPICK_ID] ?? 0) > 0,
                useWizardsVials: opts.useWizardsVials,
                reserveHighHerbsFor34: opts.reserveHighHerbsFor34,
                preferredSite: opts.site,
            });
            console.log('HERBLORE_DRUIDS_PLAN ' + JSON.stringify({ kind: action.kind, level: currentLevel(), xp: currentXp(), tick: s.tick() }));

            if (action.kind === 'done') break;
            if (action.kind === 'identify') {
                identified += await identifyAtBank5PerTick(s, action.dirtyIds, activeBank, targetXp, stop);
                continue;
            }
            if (action.kind === 'grind') {
                await grindAtBank(s, action.rawId, action.secId, activeBank, stop);
                continue;
            }
            if (action.kind === 'brew') {
                brewed += await brewAtBank5PerTick(s, action.recipe, activeBank, targetXp, stop);
                continue;
            }
            if (action.kind === 'gather_vials') {
                const vRes = await gatherWizardsGuildVials(s, { targetVials: action.want, cap: Math.min(3500, opts.cap - (s.tick() - start)), stop });
                vialsPicked += vRes.vialsEmptyPicked;
                vialsFilled += vRes.vialsWaterBanked;
                continue;
            }
            if (action.kind === 'gather_secondary') {
                const rem = Math.max(200, opts.cap - (s.tick() - start));
                const wantBatch = Math.min(27, Math.max(action.want, 14));
                if (action.method === 'eggs') {
                    secondariesGathered += await gatherGroundSpawns(s, {
                        itemId: RED_SPIDERS_EGGS_ID,
                        bankTile: EDGEVILLE_BANK,
                        spawns: EDGEVILLE_EGG_SPAWNS,
                        want: wantBatch,
                        cap: Math.min(1800, rem),
                        stop,
                        travel: createEdgevilleTravel(s as any, true),
                    });
                } else if (action.method === 'snape') {
                    secondariesGathered += await gatherGroundSpawns(s, {
                        itemId: SNAPE_GRASS_ID,
                        bankTile: FALADOR_WEST_BANK,
                        spawns: RIMMINGTON_SNAPE_SPAWNS,
                        want: wantBatch,
                        cap: Math.min(1800, rem),
                        stop,
                    });
                } else {
                    const combatTarget = action.method === 'limpwurt' ? 'giant' : action.method === 'scales' ? 'taverley_scales' : 'unicorn';
                    const combatBank = action.method === 'scales' ? FALADOR_WEST_BANK : EDGEVILLE_BANK;
                    await walkToTile(s, combatBank, `secondary ${combatTarget} bank`, stop, 4);
                    const gRes = await runGenericCombatSession(s as any, {
                        target: combatTarget,
                        cap: Math.min(2500, rem),
                        maximum: Math.max(1, wantBatch * 2),
                        includeGlobalLoot: false,
                        stop,
                    });
                    if (!gRes.ok && gRes.kills === 0) throw Error(`secondary gather ${combatTarget} failed: ${gRes.detail}`);
                    await refreshBankStock(s, nearestHerbloreBank(s, hubBank), stop);
                    secondariesGathered += Math.max(1, action.want);
                }
                continue;
            }

            if (druidTrips >= opts.maxDruidTrips) {
                failure = `reached maxDruidTrips (${opts.maxDruidTrips})`;
                break;
            }
            druidTrips++;
            const rem = Math.max(200, opts.cap - (s.tick() - start));
            if (action.site === 'ardougne') {
                await gatherArdyDruidsTrip(s, { cap: Math.min(1500, rem), dropGuams: opts.dropGuams, stop });
            } else {
                if (action.site === 'yanille' && (stock[LOCKPICK_ID] ?? 0) === 0) {
                    const gotKey = await acquireLockpickFromRogues(s, Math.min(2000, rem), stop);
                    if (!gotKey) throw Error('failed to acquire lockpick (1523) for Yanille druids');
                }
                const target = action.site === 'yanille' ? 'yanille_druid' : 'taverley_druid';
                const dRes = await runGenericCombatSession(s as any, {
                    target,
                    cap: Math.min(2200, rem),
                    maximum: 200,
                    protectIndex: PROTECT.melee,
                    includeGlobalLoot: false,
                    ignoreLootIds: (opts.dropGuams || targetXp - currentXp() >= 150_000) ? [199] : undefined,
                    stop,
                });
                if (!dRes.ok && dRes.kills === 0) throw Error(`druid trip ${target} failed: ${dRes.detail}`);
                await refreshBankStock(s, nearestHerbloreBank(s, hubBank), stop);
            }
        }
    } catch (e) {
        failure = String(e);
    }

    const level = currentLevel();
    const xpGain = currentXp() - startXp;
    const ok = !failure && level >= opts.targetLevel && currentXp() >= targetXp;
    return {
        ok,
        startLevel,
        level,
        targetLevel: opts.targetLevel,
        xpGain,
        identified,
        brewed,
        druidTrips,
        vialsPicked,
        vialsFilled,
        secondariesGathered,
        ticks: s.tick() - start,
        failure: failure || (ok ? '' : `stopped at Herblore ${level}/${opts.targetLevel}`),
    };
}

export async function runHerbloreDruidsCli(
    defaultTarget: number,
    argv: readonly string[] = process.argv.slice(2),
    env: Record<string, string | undefined> = process.env,
): Promise<void> {
    const [account, ...rest] = argv;
    if (!account) throw Error(`Usage: bun scripts/route/${defaultTarget <= 34 ? 'herb-34-unlock' : 'herb-druids'}.ts <account> [targetLevel=${defaultTarget}]`);
    const hasPositionalTarget = rest.some(a => /^\d+$/.test(a));
    const opts = parseHerbloreDruidsOptions(hasPositionalTarget ? rest : [String(defaultTarget), ...rest], env);
    let stopped = false;
    const onSig = () => { stopped = true; };
    process.once('SIGINT', onSig);
    process.once('SIGTERM', onSig);
    const s = await openBot(account);
    try {
        const result = await runHerbloreDruids(s, { ...opts, stop: () => stopped });
        console.log('HERBLORE_DRUIDS_RESULT ' + JSON.stringify(result));
        await finish(
            [s],
            result.ok,
            `herblore-${defaultTarget <= 34 ? '34' : 'druids'} herblore=${result.startLevel}->${result.level} target=${result.targetLevel} xpGain=${result.xpGain} identified=${result.identified} brewed=${result.brewed} druidTrips=${result.druidTrips} ticks=${result.ticks}${result.failure ? ` fail=${result.failure}` : ''}`,
        );
    } finally {
        process.off('SIGINT', onSig);
        process.off('SIGTERM', onSig);
    }
}

export async function runWizardsVialsCli(
    argv: readonly string[] = process.argv.slice(2),
    baseEnv: Record<string, string | undefined> = process.env,
): Promise<void> {
    const [account, ...rest] = argv;
    if (!account) throw Error('Usage: bun scripts/route/vials-wizards-guild.ts <account> [targetVials=10]');
    const env = { ...baseEnv };
    const pos: string[] = [];
    for (const a of rest) {
        const m = /^([A-Z0-9_]+)=(.*)$/.exec(a);
        if (m) env[m[1]!] = m[2]!;
        else pos.push(a);
    }
    const targetVials = Number(pos[0] ?? env.TARGET_VIALS ?? 10);
    const cap = Number(env.CAP ?? 3000);
    let stopped = false;
    const onSig = () => { stopped = true; };
    process.once('SIGINT', onSig);
    process.once('SIGTERM', onSig);
    const s = await openBot(account);
    try {
        const result = await gatherWizardsGuildVials(s, { targetVials, cap, stop: () => stopped });
        console.log('WIZARDS_VIALS_RESULT ' + JSON.stringify(result));
        await finish(
            [s],
            result.ok,
            `vials-wizards-guild picked=${result.vialsEmptyPicked} banked=${result.vialsWaterBanked} ticks=${result.ticks} ticksPerVial=${result.ticksPerVial}${result.failure ? ` fail=${result.failure}` : ''}`,
        );
    } finally {
        process.off('SIGINT', onSig);
        process.off('SIGTERM', onSig);
    }
}
