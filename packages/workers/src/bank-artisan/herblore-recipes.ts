// Herblore potion recipes and the choice of recipe from owned stock. No imports: the brain preflight
// (packages/brain/src/preflight.ts) and the worker preflight (./preflight.ts) read the same rule that the brew worker
// (./herblore.ts brew) runs, so a job that the worker would refuse for a missing herb or secondary is refused before login.

export type Stock = Record<number, number>;
export type BrewRecipe = { key: string; level: number; dirty: number; clean: number; unf: number; sec: number; pot: number };

// The secondary that the brew worker buys from a shop when the bank has none (herblore.ts buy): eye of newt.
export const BOUGHT_SECONDARY = 221;
export const PESTLE_AND_MORTAR = 233;

// Grindable secondaries (verified against vendor/rs-sdk/server/content/pack/obj.pack & grindables.obj):
// unicorn_horn (237) -> unicorn_horn_dust (235), chocolate_bar (1973) -> chocolate_dust (1975),
// blue_dragon_scale (243) -> dragon_scale_dust (241).
export const GRINDABLE_SECONDARIES: Readonly<Record<number, { raw: number; tool: number }>> = {
    235: { raw: 237, tool: PESTLE_AND_MORTAR },
    1975: { raw: 1973, tool: PESTLE_AND_MORTAR },
    241: { raw: 243, tool: PESTLE_AND_MORTAR },
};

export type HerbCleanSpec = { key: string; level: number; dirty: number; clean: number; xp25: number };

// Identified herb clean XP on the 25x server (herbs.obj identified_herb_exp * 2.5).
export const HERB_CLEAN_SPECS: readonly HerbCleanSpec[] = [
    { key: 'guam', level: 3, dirty: 199, clean: 249, xp25: 62.5 },
    { key: 'marrentill', level: 5, dirty: 201, clean: 251, xp25: 95 },
    { key: 'tarromin', level: 11, dirty: 203, clean: 253, xp25: 125 },
    { key: 'harralander', level: 20, dirty: 205, clean: 255, xp25: 157.5 },
    { key: 'ranarr', level: 25, dirty: 207, clean: 257, xp25: 187.5 },
    { key: 'toadflax', level: 30, dirty: 3049, clean: 2998, xp25: 200 },
    { key: 'irit', level: 40, dirty: 209, clean: 259, xp25: 220 },
    { key: 'avantoe', level: 48, dirty: 211, clean: 261, xp25: 250 },
    { key: 'kwuarm', level: 54, dirty: 213, clean: 263, xp25: 282.5 },
    { key: 'cadantine', level: 65, dirty: 215, clean: 265, xp25: 312.5 },
    { key: 'lantadyme', level: 67, dirty: 2485, clean: 2481, xp25: 327.5 },
    { key: 'dwarfweed', level: 70, dirty: 217, clean: 267, xp25: 345 },
    { key: 'torstol', level: 75, dirty: 219, clean: 269, xp25: 375 },
];

/**
 * The unidentified herbs that a fight for another drop also takes, while Herblore is below 99 and more than `reservedSlots`
 * pack slots are free. The bot stands beside its kill, so a herb costs one pickup, and herb-druids pays 45 ticks for each
 * herb it farms (live FastHaggis: 575 herbs in 25,781 ticks).
 */
export function spareHerbLoot(o: { herblore: number; freeSlots: number; reservedSlots: number }): number[] {
    return o.herblore < 99 && o.freeSlots > o.reservedSlots ? HERB_CLEAN_SPECS.map(h => h.dirty) : [];
}

/** Herbs that a later quest takes, by clean id. HERB_RESERVE=<clean id>:<count>,... keeps them: herb-druids beside
 * its Tarromin, and the hunts of the earlier rows pick them up where they fall. */
export function parseHerbReserve(value: string | undefined): ReadonlyMap<number, number> {
    const out = new Map<number, number>();
    for (const part of value ? value.split(',') : []) {
        const m = /^(\d+):(\d+)$/.exec(part);
        if (!m || !HERB_CLEAN_SPECS.some(h => h.clean === Number(m[1]))) throw Error(`invalid HERB_RESERVE ${value}`);
        out.set(Number(m[1]), Number(m[2]));
    }
    return out;
}
// Read at each use: a host gives each bot its own process.env, but loads this module once for all of them.
export const herbReserve = () => parseHerbReserve(process.env.HERB_RESERVE);
/** The reserved herbs, clean or not, that `counts` does not hold yet. */
export function herbReserveShort(counts: (id: number) => number, reserve = herbReserve()): Map<number, number> {
    return new Map([...reserve].map(([clean, want]) => [clean, Math.max(0, want - counts(clean) - (counts(HERB_CLEAN_SPECS.find(h => h.clean === clean)!.dirty)))]));
}

/** The unidentified herbs that a hunt for another drop picks up for the later quests of HERB_RESERVE: each one that `counts` still lacks. */
export const reservedHerbLoot = (counts: (id: number) => number, reserve = herbReserve()): number[] =>
    [...herbReserveShort(counts, reserve)].filter(([, short]) => short > 0).map(([clean]) => HERB_CLEAN_SPECS.find(h => h.clean === clean)!.dirty);

// Potion mixing XP on the 25x server (brew_potion.struct brew_potion_exp * 2.5).
export const BREW_XP_25X: Readonly<Record<string, number>> = {
    attack: 625,
    antipoison: 937.5,
    strength: 1250,
    restore: 1562.5,
    energy: 1687.5,
    agility: 2000,
    prayer: 2187.5,
    super_attack: 2500,
    super_antipoison: 2657.5,
    fishing: 2812.5,
    super_str: 3125,
    weapon_poison: 3437.5,
    super_def: 3750,
    antifire: 3937.5,
    ranging: 4062.5,
    magic: 4312.5,
};

export const RECIPES: Record<string, BrewRecipe> = Object.fromEntries(
    [
        ['attack', 3, 199, 249, 91, 221, 121],
        ['antipoison', 5, 201, 251, 93, 235, 175],
        ['strength', 12, 203, 253, 95, 225, 115],
        ['restore', 22, 205, 255, 97, 223, 127],
        ['energy', 26, 205, 255, 97, 1975, 3010],
        ['agility', 34, 3049, 2998, 3002, 2152, 3034],
        ['prayer', 38, 207, 257, 99, 231, 139],
        ['super_attack', 45, 209, 259, 101, 221, 145],
        ['super_antipoison', 48, 209, 259, 101, 235, 181],
        ['fishing', 50, 211, 261, 103, 231, 151],
        ['super_str', 55, 213, 263, 105, 225, 157],
        ['weapon_poison', 60, 213, 263, 105, 241, 187],
        ['super_def', 66, 215, 265, 107, 239, 163],
        ['antifire', 69, 2485, 2481, 2483, 241, 2454],
        ['ranging', 72, 217, 267, 109, 245, 169],
        ['magic', 76, 2485, 2481, 2483, 3138, 3042],
    ].map(([key, level, dirty, clean, unf, sec, pot]) => [key, { key, level, dirty, clean, unf, sec, pot }]),
) as Record<string, BrewRecipe>;

export const PVP_POTION_KEYS = [
    'antipoison',
    'super_antipoison',
    'prayer',
    'super_attack',
    'super_str',
    'weapon_poison',
    'super_def',
    'ranging',
] as const;

export type DecantFamily = { key: string; dose4: number; dose3: number; dose2: number; dose1: number };

// Pinned 4/3/2/1-dose IDs for core PvP potions (vendor/rs-sdk/server/content/pack/obj.pack).
export const PVP_DECANT_FAMILIES: readonly DecantFamily[] = [
    { key: 'prayer', dose4: 2434, dose3: 139, dose2: 141, dose1: 143 },
    { key: 'super_attack', dose4: 2436, dose3: 145, dose2: 147, dose1: 149 },
    { key: 'super_str', dose4: 2440, dose3: 157, dose2: 159, dose1: 161 },
    { key: 'super_def', dose4: 2442, dose3: 163, dose2: 165, dose1: 167 },
    { key: 'ranging', dose4: 2444, dose3: 169, dose2: 171, dose1: 173 },
    { key: 'antipoison', dose4: 2446, dose3: 175, dose2: 177, dose1: 179 },
    { key: 'super_antipoison', dose4: 2448, dose3: 181, dose2: 183, dose1: 185 },
];

const RECIPES_BY_LEVEL_DESC: readonly BrewRecipe[] = Object.values(RECIPES).sort((a, b) => b.level - a.level);

export function effectiveSecondaryCount(secId: number, stock: Stock): number {
    const direct = stock[secId] ?? 0;
    const grind = GRINDABLE_SECONDARIES[secId];
    if (!grind || (stock[grind.tool] ?? 0) < 1) return direct;
    return direct + (stock[grind.raw] ?? 0);
}

const ownsHerbs = (r: BrewRecipe, stock: Stock) => (stock[r.dirty] ?? 0) > 0 || (stock[r.clean] ?? 0) > 0 || (stock[r.unf] ?? 0) > 0;
const hasSecondary = (r: BrewRecipe, stock: Stock) => r.sec === BOUGHT_SECONDARY || effectiveSecondaryCount(r.sec, stock) > 0;

// The recipe that a brew run makes next. `auto` takes the highest-level recipe whose herbs and secondary the stock
// holds (the worker buys eyes of newt); `unf` takes the highest-level recipe whose herbs the stock holds, as it needs
// no secondary; a named recipe needs its herbs only, and the brew loop names its missing secondary.
// Throws `secondary missing <id>` when owned herbs at the level have no secondary, and `herbs missing` without herbs.
export function selectRecipe(level: number, stock: Stock, key = 'auto'): BrewRecipe {
    if (key !== 'auto' && key !== 'unf') {
        const r = RECIPES[key];
        if (r && r.level <= level && ownsHerbs(r, stock)) return r;
        throw Error(`herbs missing: no usable owned herbs or unfinished potions for ${key} at level ${level}`);
    }
    let secondaryShort: BrewRecipe | undefined;
    for (const r of RECIPES_BY_LEVEL_DESC) {
        if (r.level > level || !ownsHerbs(r, stock)) continue;
        if (key === 'unf' || hasSecondary(r, stock)) return r;
        secondaryShort ??= r;
    }
    if (secondaryShort) throw Error(`secondary missing ${secondaryShort.sec}`);
    throw Error(`herbs missing: no usable owned herbs or unfinished potions for ${key} at level ${level}`);
}

// The item that a brew run at this level and stock lacks before it can make one potion, or undefined when it can.
// A missing secondary names that secondary; missing herbs name the grimy herb of the named recipe, or of the
// lowest-level recipe for `auto` and `unf`.
export function brewShortfall(level: number, stock: Stock, key = 'auto'): { itemId: number; reason: string } | undefined {
    try {
        const r = selectRecipe(level, stock, key);
        if (key === 'auto' || key === 'unf' || hasSecondary(r, stock)) return undefined;
        return { itemId: r.sec, reason: `secondary missing ${r.sec}` };
    } catch (e) {
        const reason = e instanceof Error ? e.message : String(e);
        const secondary = /^secondary missing (\d+)$/.exec(reason);
        if (secondary) return { itemId: Number(secondary[1]), reason };
        const named = key !== 'auto' && key !== 'unf' ? RECIPES[key] : undefined;
        return { itemId: (named ?? RECIPES.attack!).dirty, reason };
    }
}

// The item ids whose stock decides brewShortfall: every herb, unfinished potion, secondary, pestle and grindable raw secondary.
export function selectStrictBrewCandidate(
    level: number,
    stock: Stock,
    opts: { excludeKeys?: ReadonlySet<string> } = {},
): BrewRecipe | undefined {
    const vials = stock[227] ?? 0;
    const eligible = Object.values(RECIPES)
        .filter(r => r.level <= level && !opts.excludeKeys?.has(r.key))
        .sort((a, b) => (BREW_XP_25X[b.key] ?? 0) - (BREW_XP_25X[a.key] ?? 0) || b.level - a.level);
    for (const r of eligible) {
        const herbs = (stock[r.clean] ?? 0) + (stock[r.dirty] ?? 0);
        const readyBase = (stock[r.unf] ?? 0) > 0 || (herbs > 0 && vials > 0);
        if (readyBase && effectiveSecondaryCount(r.sec, stock) > 0) return r;
    }
    return undefined;
}

export const BREW_STOCK_IDS: readonly number[] = [
    ...new Set([
        ...Object.values(RECIPES).flatMap(r => [r.dirty, r.clean, r.unf, r.sec]),
        PESTLE_AND_MORTAR,
        ...Object.values(GRINDABLE_SECONDARIES).map(g => g.raw),
    ]),
];
