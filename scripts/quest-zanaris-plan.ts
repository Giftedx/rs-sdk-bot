const defaultRoute = { food: 379, eatAt: 45, windBolt: null } as const;
const windBoltRoute = {
    food: 385, eatAt: 32, windBolt: { axeCasts: 80, spiritCasts: 40, sharks: 21 },
} as const;

/**
 * Crumble Undead on the tree spirit (LOST_CITY_ROUTE=crumble): 15 damage at most, and the spirit has 85 Hitpoints, defence
 * 80 and no magic defence. The bronze axe needs about 200 ticks, and the 5 prayer points that the cave monk leaves at level
 * 81 last about 75. Betty sells the runes a few tiles from the monks of Port Sarim, and Entrana lets runes in.
 */
export const CRUMBLE = { spell: 'magic:crumble_undead', magic: 39, chaos: 562, air: 556, earth: 557 } as const;
/** The runes to buy for `casts` casts, with the 3 air and 1 earth runes of the Lumbridge Teleport left over. */
export function crumbleBuys(casts: number, held: (id: number) => number): { id: number; name: RegExp; count: number }[] {
    return [
        { id: CRUMBLE.chaos, name: /^chaos rune$/i, count: casts },
        { id: CRUMBLE.air, name: /^air rune$/i, count: 2 * casts + 3 },
        { id: CRUMBLE.earth, name: /^earth rune$/i, count: 2 * casts + 1 },
    ].map(r => ({ ...r, count: Math.max(0, r.count - held(r.id)) })).filter(r => r.count > 0);
}
export const crumbleReady = (held: (id: number) => number): boolean => held(CRUMBLE.chaos) >= 1 && held(CRUMBLE.air) >= 5 && held(CRUMBLE.earth) >= 3;

// Hero's Quest brews a Harralander potion in a vial of water (scripts/route/hero-prep.ts). The vial shops on that path
// share one stock with every account: IronKilt's Hero's Quest row found Jatix and Aemad at 0 vials and failed its Jiminua
// trip after 914 ticks. Lost City lands on Entrana, where an empty vial spawns on the floor of the herb shop
// (maps/m43_52.jm2 OBJ 0 57 14), about 25 tiles from the gangplank, through the open arch at 2813,3344.
export const ENTRANA_VIAL = { x: 2809, z: 3342 } as const;
export const VIAL_IDS = [229, 227] as const;
// Lost City still needs pack room after the vial: the bronze axe from a zombie and the dramen branch.
export const ENTRANA_VIAL_MAX_PACK = 25;

/** Take the Entrana vial only when Hero's Quest is not complete, no vial is held and the pack has room to spare. */
export function wantsEntranaVial(heroState: string | undefined, vialsHeld: number, packUsed: number): boolean {
    return heroState !== 'complete' && vialsHeld === 0 && packUsed <= ENTRANA_VIAL_MAX_PACK;
}

// The altar of the Entrana church (maps/m44_52.jm2 LOC 0 37 20), about 20 tiles from the gangplank.
export const ENTRANA_ALTAR = { id: 409, x: 2853, z: 3348 } as const;
/**
 * The cave monk takes 95% of the Prayer level, not of the points left (cave_monk.rs2 stat_sub(prayer, 0, 95)): 76 at level
 * 81. A flicked Protect from Melee spends no point but needs one, so an account that would keep fewer than two prays first.
 */
export function entranaAltarWanted(points: number, base: number): boolean {
    return points < base && points - Math.trunc((base * 95) / 100) < 2;
}

/** The casts of Crumble Undead that a route buys. */
export const crumbleCasts = (value: string | undefined): number => (value === 'crumble' ? 14 : 0);

export function lostCityRoute(value: string | undefined) {
    if (value === undefined || crumbleCasts(value)) return defaultRoute;
    if (value === 'wind-bolt') return windBoltRoute;
    throw new Error('Invalid LOST_CITY_ROUTE');
}

/** Ticks without a tree spirit and without its death message before the tree is chopped again. */
export const SPIRIT_GONE_TICKS = 3;
/**
 * A tree spirit lives 1,000 ticks (quest_zanaris.rs2 npc_add), and the tree calls no new one while one stands there. So a
 * spirit that another player called can leave in the middle of the fight, and only a new chop calls the next one.
 */
export const callSpiritAgain = (goneTicks: number): boolean => goneTicks >= SPIRIT_GONE_TICKS;
