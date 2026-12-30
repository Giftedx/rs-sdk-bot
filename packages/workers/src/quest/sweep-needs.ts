// Pure quest preset item-need and edible-reserve helpers without gather/travel/sweep dependencies.
import { questFoodDefinitions } from '../../../core/src/sustain';
import type { SaveConfig } from './types';

export const FOOD = new Set([329, 333, 361, 365, 373, 379, 385, 1891, 1893, 1895, 2309, 554, 555, 556, 557, 563]);
export const COINS = 995;
// herogloves-owned: the fire and air runes are the Fire Blasts at the Ice Queen, and the law rune with 5 air is the Camelot
// Teleport out of the lair. death: Tenzing requires 10 bread and 10 trout. crest: Caleb requires the cooked fish and Chronozon
// plus teleports require the blast and teleport runes. magearena/tbwt/hero: combat and teleport runes required by the scripts.
// waterfall: one air, earth and water rune on each of the six pillars (waterfall_pillars.rs2). ikov: Varrock Teleport runes
// out of the Armadyl dungeon (quest-ikov.ts).
export const QUEST_ITEMS_AMONG_FOOD: Record<string, number[]> = {
    merlin: [2309],
    waterfall: [555, 556, 557],
    'herogloves-owned': [554, 556, 563],
    death: [2309, 333],
    crest: [373, 365, 361, 329, 554, 555, 556, 557, 563],
    magearena: [554, 556],
    tbwt: [554, 556],
    hero: [554, 555, 556, 563],
    horror: [554, 555, 556, 557],
    ikov: [554, 556, 563],
    hauntedmine: [556],
};
export const OPTIONAL = new Set([2446]);
// Family Crest buys its ring and necklace moulds from Dommik on its own Al Kharid visit (quest-crest.ts),
// Biohazard buys its priest gown + robe from the Fancy dress shop owner (3281,3398) 10 tiles from the Dancing Donkey
// Inn (quest-biohazard.ts), Vampire Slayer buys its 2-gp beer from the Jolly Boar Inn bartender 4 tiles from
// Dr. Harlow (quest-vampire.ts), Prince Ali Rescue buys its 2-gp beers from the Rusty Anchor Inn bartender
// (3045,3257) 34 tiles west of Aggie (quest-prince.ts), Black Knights' Fortress buys its 24-gp bronze med helm
// from Peksa (3076,3429) on the way north from Falador to the fortress (quest-blackknight.ts), and The Fremennik Trials
// buys its 2-gp beer from the Forester's Arms bartender (2690,3493) on the way from Seers' spinning wheel to the
// council workman (quest-viking.ts), avoiding pre-quest Varrock/Barbarian Village detours.
export const QUEST_OPTIONAL: Record<string, number[]> = {
    druidspirit: [2952],
    crest: [1592, 1597],
    biohazard: [426, 428],
    vampire: [1917],
    prince: [1917],
    blackknight: [1139],
    viking: [1917],
};
// Extra coins staged by sweep when optional shop items are bought in-quest instead of pre-quest:
// biohazard: 2x 6 gp priest gown/robe (+8 gp shelf-delta margin), and two crossings of the Al Kharid toll gate, because the way
// to Ardougne can lead to the glider there; vampire: 2 gp Jolly Boar Inn beer;
// prince: up to 5x 2 gp Rusty Anchor Inn beers (3 at safe Attack/combat, 5 for low-combat guard interruption buffer);
// blackknight: 24 gp Peksa bronze med helm (+11 gp shelf-delta margin); viking: 2 gp Forester's Arms beer.
export const QUEST_EXTRA_COINS: Record<string, number> = { biohazard: 40, vampire: 2, prince: 10, blackknight: 35, viking: 2 };
// Quests whose preset holds coins that no step of the script pays. Merlin's Crystal: the Lady of the Lake wants 500 for a second
// Excalibur only after the crystal (lady_of_the_lake.rs2:20-35), and by then the script needs none. The fares and the bread
// have their own price (questSweepCoins). With them in the floor, a smaller purse starts a knight farm.
const QUEST_UNPAID_COINS: ReadonlySet<string> = new Set(['merlin']);
// Items of OPTIONAL that a quest's script cannot do without: Family Crest uses an antipoison on Johnathon
// (crest_johnathon.rs2:21; hosted bench extra:sweep-crest-resume-s2 failed "step antipoison" with none staged).
export const QUEST_REQUIRED: Record<string, number[]> = { crest: [2446] };

export const PRINCE_BEER_MIN = 3;
export const PRINCE_BEER_LOW_COMBAT = 5;
export const PRINCE_BEER_SAFE_ATTACK = 60;
export const PRINCE_BEER_SAFE_COMBAT = 53;

/**
 * The jail visit goes on with an NPC outside the jail: Lady Keli can stand on the tile in front of the open door, and
 * the bot in the doorway blocks her way in. An account that clears the guards fast goes on at once. Another one waits
 * for her one time first, because a guard's hit closes the talk.
 */
export function princeGoesOnOutside(need: readonly { inside: boolean; reachable: boolean }[], clearsFast: boolean, waited: number): boolean {
    return need.some(n => !n.inside) && need.every(n => n.reachable) && (clearsFast || waited > 0);
}
/** Target beers for Joe in Prince Ali Rescue (joe_guard.rs2 drinks 3; low-combat accounts carry +2 interruption buffer). */
export function princeBeerTarget(attackLevel: number, combatLevel: number): number {
    return attackLevel >= PRINCE_BEER_SAFE_ATTACK || combatLevel >= PRINCE_BEER_SAFE_COMBAT
        ? PRINCE_BEER_MIN
        : PRINCE_BEER_LOW_COMBAT;
}

export function withOwnedCrestMoulds(base: ReadonlyMap<number, number>, owned: readonly { id: number; count: number }[]): Map<number, number> {
    const out = new Map(base);
    for (const id of QUEST_OPTIONAL.crest!) if (owned.some(i => i.id === id && i.count > 0)) out.set(id, Math.max(1, out.get(id) ?? 0));
    return out;
}

/** Priest gown/robe IDs (426, 428) still missing from pack and worn equipment before Guidor's door in Biohazard. */
export function biohazardMissingGowns(has: (id: number) => boolean, isWorn: (id: number) => boolean): number[] {
    return QUEST_OPTIONAL.biohazard!.filter(id => !has(id) && !isWorn(id));
}

/** Guidor's room in Varrock (maps/m51_52.jm2). The fancy dress shop (3283,3396) is as far east, so x alone does not tell them apart. */
export const inGuidorsRoom = (at: { x: number; z: number }): boolean => at.x >= 3283 && at.x <= 3286 && at.z >= 3380 && at.z <= 3384;

/** Whether Black Knights' Fortress still needs to buy Bronze med helm (1139) from Peksa on the way north. */
export function blackknightNeedsHelm(has: (id: number) => boolean, isWorn: (id: number) => boolean): boolean {
    return !has(1139) && !isWorn(1139);
}

/** Whether The Fremennik Trials still needs to buy 1 Beer (1917) at Forester's Arms for the council workman's firecracker (3713). */
export function vikingNeedsBeer(has: (id: number) => boolean): boolean {
    return !has(1917) && !has(3713);
}

export function needs(preset: SaveConfig, food = false, quest = ''): Map<number, number> {
    const m = new Map<number, number>();
    const own = new Set(QUEST_ITEMS_AMONG_FOOD[quest] ?? []);
    const optional = new Set(QUEST_OPTIONAL[quest] ?? []);
    const required = new Set(QUEST_REQUIRED[quest] ?? []);
    for (const i of preset.inventory ?? []) {
        if ((!OPTIONAL.has(i.id) || required.has(i.id)) && !optional.has(i.id) && (FOOD.has(i.id) && !own.has(i.id)) === food) {
            m.set(i.id, (m.get(i.id) ?? 0) + i.count);
        }
    }
    const coins = food ? 0 : (QUEST_UNPAID_COINS.has(quest) ? 0 : preset.coins ?? 0) + (QUEST_EXTRA_COINS[quest] ?? 0);
    if (coins) m.set(COINS, (m.get(COINS) ?? 0) + coins);
    return m;
}

let edible: Set<number> | undefined;
export const isEdible = (id: number) => FOOD.has(id) || (edible ??= new Set(questFoodDefinitions().keys())).has(id);
/**
 * Edible items that a quest picks or makes after its start, so no preset names them. Without a reserve the eater takes
 * them at low hitpoints between two steps, and the step that needs the item fails.
 */
const QUEST_MADE_EDIBLE: Readonly<Record<string, Readonly<Record<number, number>>>> = {
    tbwt: { 1963: 1, 3162: 1 }, // the banana from the tree and its slices, for Tinsay's rum
    elena: { 1977: 1 }, // the chocolatey milk of the hangover cure
    hero: { 2149: 1 }, // the cooked lava eel
    hunt: { 1963: 10 }, // Luthas' crate
};
export const reservedEdible = (need: ReadonlyMap<number, number>, quest = ''): Record<number, number> =>
    ({ ...QUEST_MADE_EDIBLE[quest], ...Object.fromEntries([...need].filter(([id]) => isEdible(id))) });
