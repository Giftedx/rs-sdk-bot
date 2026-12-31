const defaultRoute = { food: 379, eatAt: 45, windBolt: null } as const;
const windBoltRoute = {
    food: 385, eatAt: 32, windBolt: { axeCasts: 80, spiritCasts: 40, sharks: 21 },
} as const;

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

export function lostCityRoute(value: string | undefined) {
    if (value === undefined) return defaultRoute;
    if (value === 'wind-bolt') return windBoltRoute;
    throw new Error('Invalid LOST_CITY_ROUTE');
}

/**
 * The Hitpoints at which the quest eats. The 45 of the route is for an account with many Hitpoints: one with 47 ate its six
 * lobsters for 3 to 6 points each and had none left for the tree spirit (hosted run 52957296642). LOST_CITY_EAT_AT sets a
 * lower level. The tree spirit hits up to 9, and the safety floor is 18, so the level stays over 27.
 */
export function lostCityEatAt(route: number, value: string | undefined): number {
    if (value === undefined) return route;
    const at = Number(value);
    if (!Number.isSafeInteger(at) || at < 28 || at > route) throw new Error(`Invalid LOST_CITY_EAT_AT: ${value}`);
    return at;
}

/** Ticks without a tree spirit and without its death message before the tree is chopped again. */
export const SPIRIT_GONE_TICKS = 3;
/**
 * A tree spirit lives 1,000 ticks (quest_zanaris.rs2 npc_add), and the tree calls no new one while one stands there. So a
 * spirit that another player called can leave in the middle of the fight, and only a new chop calls the next one.
 */
export const callSpiritAgain = (goneTicks: number): boolean => goneTicks >= SPIRIT_GONE_TICKS;
