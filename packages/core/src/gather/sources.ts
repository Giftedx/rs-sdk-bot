// Static item, loc, NPC, mining, firemaking, use, combine and kill source tables for gathering.
import { loadNpcs } from '../../../knowledge/src/catalog-npcs';
import { wildernessLevel } from '../prayer-guard';
import { onEntrana } from '../danger';
import { countById } from '../inventory-count';
import { CROWD_TILES, type Crowd } from './crowd';

// `spare`: how many of `count` cover a use that can fail (USE_SOURCES `spare`, gatherPlan). The account takes a spare
// only when it is on hand: a shelf in stock, a spawn in view, inputs in the pack. A spare never waits for a restock or
// a respawn, and never costs a relog (gatherItems, sweep-plan.ts spareBuys).
export type Item = { id: number; count: number; spare?: number };
export type Tile = { x: number; z: number; level: number };
// `weapon`: the melee weapon that a melee kill (no `kit`) wields from the pack before its fights.
export type Gather = { id: number; count: number; how: 'spawn' | 'milk' | 'loc' | 'kill' | 'pick' | 'npc' | 'combine' | 'identify' | 'use' | 'mine' | 'chop' | 'burn'; kit?: 'ranged' | 'magic'; spare?: number; weapon?: number };
export type NpcSource = { npc: number; name: string; tile: Tile; needs: Item[]; coins: number; yields: number; choices: RegExp[]; /** The button of the panel that the last choice opens. */ button?: string };

export const count = (rows: readonly Item[], id: number) => countById(rows, id);

// The bucket is a pack item like any other: bank or shop.
export const MILK = 1927, BUCKET = 1925;
/** Each NPC id of an animal that has more than one model on the map (cow_milking.rs2, shear_sheep.rs2). */
export const COWS: readonly number[] = [81, 397, 1767], WOOLLY_SHEEP: readonly number[] = [43, 1763, 1765], SHORN_SHEEP: readonly number[] = [42, 1762, 1764];
/** The Lumbridge goblins of combat level 2 (goblin_unarmed_melee_1 to 8) share the drop table of the goblin 100. */
export const GOBLINS: readonly number[] = [100, 1769, 1770, 1771, 1772, 1773, 1774, 1775, 1776];
// Garlic: the cupboard upstairs in Morgan's house, Draynor (general_use/scripts/cupboards.rs2:34, loc 2612 shut,
// 2613 open: Open, then Search). The only shops are the Greengrocers on Miscellania (2516,3864) and Etceteria
// (2602,3876), both across the sea from Rellekka (knowledge/npcs.json misc_veg_monger, etc_veg_monger).
export const LOC_SOURCES: Record<number, { tile: Tile; open: RegExp; take: RegExp }> = { 1550: { tile: { x: 3096, z: 3268, level: 1 }, open: /^open$/i, take: /^search$/i } };
// A plant picked for its item: onions are loc 3366 with the Pick option (general_use/scripts/pickables.rs2:31-39; the
// plant stands again 50 ticks after a pick).
// The five pickable plants (general_use/scripts/pickables.rs2; tiles in knowledge/pickables.json): a cabbage from the
// fields beside Falador or Draynor is nearer than any cabbage shop.
export const PICK_SOURCES: Record<number, { loc: number; option: RegExp }> = {
    1957: { loc: 3366, option: /^pick$/i },
    1965: { loc: 1161, option: /^pick$/i },
    1942: { loc: 312, option: /^pick$/i },
    1947: { loc: 313, option: /^pick$/i },
    1779: { loc: 2646, option: /^pick$/i },
};

// An item an NPC hands over in dialogue for ingredients and coins: Aggie in Draynor makes red dye from 3 redberries,
// yellow from 2 onions and blue from 2 woad leaves, 5 coins each (area_draynor/scripts/aggie.rs2:71-115); Wyson the
// gardener in Falador park sells 2 woad leaves for 20 coins (area_falador/scripts/wyson_the_gardener.rs2:26-35).
// `choices` are the dialogue options taken in order; a page with no matching option is continued.
const AGGIE = { npc: 922, name: 'Aggie', tile: { x: 3086, z: 3259, level: 0 } };
const WYSON = { npc: 36, name: 'Wyson the gardener', tile: { x: 3027, z: 3379, level: 0 } };
// Ned in Draynor sells a rope for 15 coins (area_draynor/scripts/ned.rs2:53-71); the nearest rope shop is in Ardougne.
const NED = { npc: 918, name: 'Ned', tile: { x: 3100, z: 3258, level: 0 } };
// Tenzing sells climbing boots for 12 coins once Death Plateau is complete (quests/quest_death/scripts/death_sherpa.rs2:1-25).
const TENZING = { npc: 1071, name: 'Tenzing', tile: { x: 2820, z: 3556, level: 0 } };
// Miscellania Flower Girl sells assorted flowers for 15 coins (area_miscellania/scripts/flower_girl.rs2:1-30).
const FLOWER_GIRL = { npc: 1378, name: 'Flower Girl', tile: { x: 2514, z: 3866, level: 0 } };
// Miscellania Gardener Gunnhild sells an iron sickle for 15 coins (area_miscellania/scripts/gardener_gunnhild.rs2:50-58).
const GUNNHILD = { npc: 1398, name: 'Gardener Gunnhild', tile: { x: 2526, z: 3852, level: 0 } };
// Falador Rising Sun Inn Barmaid sells Wizard's mind bomb for 2 coins (area_falador/scripts/barmaid.rs2:49-72, m46_52 0 13 42: 736).
const RISING_SUN_BARMAID = { npc: 736, name: 'Barmaid', tile: { x: 2957, z: 3370, level: 0 } };
// Father Urhney in the Lumbridge swamp hands an account that got the ghostspeak amulet in The Restless Ghost a new one when
// its pack, bank and worn items hold none (area_lumbridge/scripts/father_urhney.rs2:5-6, m50_49 0 35 17: 458). A death
// loses the worn amulet, and Nature Spirit, Creature of Fenkenstrain and Ghosts Ahoy need it.
// Benches: extra:sweep-druidspirit-no-amulet-fresh and extra:sweep-druidspirit-no-amulet-resume.
const URHNEY = { npc: 458, name: 'Father Urhney', tile: { x: 3235, z: 3153, level: 0 } };
// The Lady of the Lake gives Excalibur back for 500 coins after Merlin's Crystal, when the account holds none
// (area_taverly/scripts/lady_of_the_lake.rs2:4-35, m45_53 0 44 13: 250). Holy Grail starts with it
// (extra:sweep-grail-no-excalibur).
const LADY_OF_THE_LAKE = { npc: 250, name: 'The Lady of the Lake', tile: { x: 2924, z: 3405, level: 0 } };
// Dunstan in Burthorpe gives another law talisman after Death Plateau and Troll Stronghold, when the account holds none
// (quests/quest_death/scripts/death_smithy.rs2:80-91,108-112, m45_55 0 39 54: 1082). Bench: extra:rc-row-no-talisman.
const DUNSTAN = { npc: 1082, name: 'Dunstan', tile: { x: 2919, z: 3574, level: 0 } };
// The tanner of Al Kharid makes soft leather of a cowhide for one coin (area_alkharid/scripts/tanner.rs2; no shop sells
// leather). With a hide in the pack he asks, and "Yes please." opens his panel. Case extra:sweep-elemental-lost-leather.
const TANNER = { npc: 804, name: 'the tanner', tile: { x: 3274, z: 3191, level: 0 } };
export const NPC_SOURCES: Record<number, NpcSource> = {
    1741: { ...TANNER, needs: [{ id: 1739, count: 1 }], coins: 1, yields: 1, choices: [/^yes please/i], button: 'tanner:com_96' },
    1458: { ...DUNSTAN, needs: [], coins: 0, yields: 1, choices: [/another law talisman/i] },
    35: { ...LADY_OF_THE_LAKE, needs: [], coins: 500, yields: 1, choices: [/seek the sword excalibur/i] },
    552: { ...URHNEY, needs: [], coins: 0, yields: 1, choices: [/lost the amulet/i] },
    954: { ...NED, needs: [], coins: 15, yields: 1, choices: [/yes, i would like some rope/i, /okay, please sell me some rope/i] },
    1793: { ...WYSON, needs: [], coins: 20, yields: 2, choices: [/looking for woad leaves/i, /how about 20 coins/i] },
    1763: { ...AGGIE, needs: [{ id: 1951, count: 3 }], coins: 5, yields: 1, choices: [/make dyes for me/i, /make red dye/i, /^okay, make me some red dye/i] },
    1765: { ...AGGIE, needs: [{ id: 1957, count: 2 }], coins: 5, yields: 1, choices: [/make dyes for me/i, /make yellow dye/i, /^okay, make me some yellow dye/i] },
    1767: { ...AGGIE, needs: [{ id: 1793, count: 2 }], coins: 5, yields: 1, choices: [/make dyes for me/i, /make blue dye/i, /^okay, make me some blue dye/i] },
    1907: { ...RISING_SUN_BARMAID, needs: [], coins: 2, yields: 1, choices: [/mind bomb/i] },
    2472: { ...FLOWER_GIRL, needs: [], coins: 15, yields: 1, choices: [/yes, please/i] },
    3105: { ...TENZING, needs: [], coins: 12, yields: 1, choices: [/can i buy some climbing boots/i, /ok, sounds good/i] },
    3899: { ...GUNNHILD, needs: [], coins: 15, yields: 1, choices: [/what do you have for sale/i, /i'd like an iron sickle, please/i] },
};

// Identifying an herb (opheld1 -> clean herb, skill_herblore/scripts/identifying/identify.rs2): Eadgar's Ruse needs clean ranarr weed (257).
export const IDENTIFY_SOURCES: Record<number, { from: number; level: number }> = {
    257: { from: 207, level: 25 },
};
// on a bucket of water, which comes back empty (skill_crafting/scripts/pottery/pottery.rs2 make_softclay); a seasoned
// sardine is doogle leaves on a raw sardine (quests/quest_fluffs/scripts/quest_fluffs.rs2 opheldu). The leaves grow as
// a ground spawn beside Gertrude's house; Gerrant in Port Sarim sells the sardine.
// A redberry pie for Thurgo (quest_squire.rs2) is three recipes and a range: pastry dough is a pot of flour on a bucket
// of water (skill_cooking/scripts/cooking_inv/scripts/dough/dough.rs2, a four-dough menu), a pie shell is the dough on a
// pie dish, and the uncooked pie is redberries in the shell at Cooking 10 (pies/pies.rs2 make_uncooked_pie).
// Ranarr potion (unf) is clean ranarr weed on a vial of water (skill_herblore/configs/brewing/brew_potion.struct:28-33,
// Herblore 30); pineapple chunks are diced from a pineapple with a knife (skill_cooking/scripts/gnome_cooking/cutting_fruit.rs2).
export const COMBINE_SOURCES: Record<number, [number, number]> = {
    1769: [1763, 1765], 1761: [434, 1929], 1552: [327, 1573],
    1953: [1933, 1929], 2315: [1953, 2313], 2321: [2315, 1951],
    99: [257, 227], 2116: [946, 2114],
};
// The menu option a recipe asks for when the use opens one, and the multiobj component for object-selection dialogs.
export const COMBINE_CHOICE: Record<number, RegExp> = { 1953: /^pastry dough/i };
export const COMBINE_COMPONENT: Record<number, string> = { 2116: 'multiobj2:objtext2' };

// An ore mined from a rock with any pickaxe in the pack or wielded (skill_mining/scripts/pickaxe_checker.rs2). The
// rocks are the locs of skill_mining/configs/rocks.loc at the tiles the map files (maps/*.jm2) place them; `level` is the
// Mining level the rock asks (mine.dbrow rock_level). The six clay rocks inside the Crafting Guild (2937-2943,
// 3282-3285; Crafting 40 and a brown apron at its door) are left out. A bronze pickaxe (1 coin in general stores) is
// the plan's tool; the fight takes whichever pickaxe the pack holds.
export const PICKAXES = [1265, 1267, 1269, 1273, 1271, 1275];
export const BRONZE_PICKAXE = 1265;
export const MINE_SOURCES: Record<number, { name: string; locs: number[]; level: number; tiles: Tile[] }> = {
    434: { name: 'clay rock', locs: [2108, 2109], level: 1, tiles: [{ x: 2447, z: 9902, level: 0 }, { x: 2449, z: 9907, level: 0 }, { x: 2451, z: 9906, level: 0 }, { x: 2451, z: 9908, level: 0 }, { x: 2453, z: 9905, level: 0 }, { x: 2487, z: 9915, level: 0 }, { x: 2490, z: 9916, level: 0 }, { x: 2490, z: 9917, level: 0 }, { x: 2491, z: 9912, level: 0 }, { x: 2629, z: 3143, level: 0 }, { x: 2629, z: 3145, level: 0 }, { x: 2630, z: 3143, level: 0 }, { x: 2632, z: 3139, level: 0 }, { x: 2986, z: 3239, level: 0 }, { x: 2987, z: 3240, level: 0 }, { x: 3028, z: 9808, level: 0 }, { x: 3030, z: 9809, level: 0 }, { x: 3030, z: 9810, level: 0 }, { x: 3053, z: 9818, level: 0 }, { x: 3054, z: 9819, level: 0 }, { x: 3179, z: 3371, level: 0 }, { x: 3180, z: 3372, level: 0 }, { x: 3183, z: 3377, level: 0 }] },
    436: { name: 'copper rock', locs: [2090, 2091], level: 1, tiles: [{ x: 2470, z: 3255, level: 0 }, { x: 2472, z: 3256, level: 0 }, { x: 2475, z: 3256, level: 0 }, { x: 2630, z: 3137, level: 0 }, { x: 2630, z: 3145, level: 0 }, { x: 2640, z: 3151, level: 0 }, { x: 2640, z: 3153, level: 0 }, { x: 2907, z: 3361, level: 0 }, { x: 2909, z: 3364, level: 0 }, { x: 2976, z: 3247, level: 0 }, { x: 2977, z: 3245, level: 0 }, { x: 2977, z: 3247, level: 0 }, { x: 2978, z: 3248, level: 0 }, { x: 2979, z: 3248, level: 0 }, { x: 3021, z: 9801, level: 0 }, { x: 3024, z: 9798, level: 0 }, { x: 3026, z: 9801, level: 0 }, { x: 3027, z: 9802, level: 0 }, { x: 3030, z: 9825, level: 0 }, { x: 3030, z: 9826, level: 0 }, { x: 3033, z: 9828, level: 0 }, { x: 3038, z: 9780, level: 0 }, { x: 3039, z: 9781, level: 0 }, { x: 3039, z: 9783, level: 0 }, { x: 3040, z: 9784, level: 0 }, { x: 3141, z: 9880, level: 0 }, { x: 3143, z: 9877, level: 0 }, { x: 3282, z: 3367, level: 0 }, { x: 3282, z: 3368, level: 0 }, { x: 3286, z: 3361, level: 0 }, { x: 3286, z: 3364, level: 0 }, { x: 3287, z: 3365, level: 0 }, { x: 3288, z: 3361, level: 0 }, { x: 3288, z: 9469, level: 0 }, { x: 3289, z: 3361, level: 0 }, { x: 3289, z: 3363, level: 0 }, { x: 3289, z: 9469, level: 0 }, { x: 3290, z: 3362, level: 0 }, { x: 3290, z: 9468, level: 0 }, { x: 3294, z: 9468, level: 0 }, { x: 3295, z: 9469, level: 0 }, { x: 3296, z: 3314, level: 0 }, { x: 3296, z: 9426, level: 0 }, { x: 3296, z: 9469, level: 0 }, { x: 3297, z: 3315, level: 0 }, { x: 3299, z: 3015, level: 0 }, { x: 3300, z: 3017, level: 0 }, { x: 3300, z: 9425, level: 0 }, { x: 3301, z: 3016, level: 0 }, { x: 3301, z: 3318, level: 0 }, { x: 3302, z: 3015, level: 0 }, { x: 3304, z: 9425, level: 0 }, { x: 3306, z: 9424, level: 0 }] },
    438: { name: 'tin rock', locs: [2094, 2095], level: 1, tiles: [{ x: 2479, z: 3233, level: 0 }, { x: 2630, z: 3140, level: 0 }, { x: 2630, z: 3148, level: 0 }, { x: 2630, z: 3150, level: 0 }, { x: 2631, z: 3147, level: 0 }, { x: 2632, z: 3141, level: 0 }, { x: 2632, z: 3142, level: 0 }, { x: 2637, z: 3140, level: 0 }, { x: 2655, z: 3168, level: 0 }, { x: 2656, z: 3168, level: 0 }, { x: 2904, z: 3357, level: 0 }, { x: 2905, z: 3358, level: 0 }, { x: 2905, z: 3359, level: 0 }, { x: 2906, z: 3360, level: 0 }, { x: 2908, z: 3360, level: 0 }, { x: 2908, z: 3362, level: 0 }, { x: 2984, z: 3237, level: 0 }, { x: 2986, z: 3235, level: 0 }, { x: 3032, z: 9822, level: 0 }, { x: 3033, z: 9824, level: 0 }, { x: 3052, z: 9782, level: 0 }, { x: 3052, z: 9811, level: 0 }, { x: 3052, z: 9813, level: 0 }, { x: 3053, z: 9780, level: 0 }, { x: 3054, z: 9781, level: 0 }, { x: 3054, z: 9824, level: 0 }, { x: 3055, z: 9781, level: 0 }, { x: 3056, z: 9780, level: 0 }, { x: 3086, z: 3416, level: 0 }, { x: 3086, z: 3417, level: 0 }, { x: 3086, z: 3425, level: 0 }, { x: 3087, z: 3418, level: 0 }, { x: 3088, z: 3417, level: 0 }, { x: 3134, z: 9879, level: 0 }, { x: 3141, z: 9868, level: 0 }, { x: 3172, z: 3366, level: 0 }, { x: 3173, z: 3365, level: 0 }, { x: 3173, z: 3366, level: 0 }, { x: 3176, z: 3369, level: 0 }, { x: 3181, z: 3375, level: 0 }, { x: 3181, z: 3376, level: 0 }, { x: 3181, z: 3377, level: 0 }, { x: 3183, z: 3376, level: 0 }, { x: 3283, z: 3365, level: 0 }, { x: 3283, z: 3366, level: 0 }, { x: 3284, z: 3363, level: 0 }, { x: 3284, z: 3364, level: 0 }, { x: 3288, z: 3366, level: 0 }, { x: 3289, z: 3368, level: 0 }, { x: 3291, z: 9413, level: 0 }, { x: 3294, z: 9412, level: 0 }, { x: 3297, z: 9413, level: 0 }, { x: 3300, z: 9413, level: 0 }, { x: 3302, z: 3025, level: 0 }, { x: 3302, z: 3316, level: 0 }, { x: 3303, z: 3021, level: 0 }, { x: 3303, z: 9464, level: 0 }, { x: 3304, z: 3023, level: 0 }, { x: 3304, z: 3025, level: 0 }, { x: 3305, z: 9464, level: 0 }, { x: 3305, z: 9467, level: 0 }, { x: 3306, z: 9466, level: 0 }] },
    440: { name: 'iron rock', locs: [2092, 2093], level: 15, tiles: [{ x: 2435, z: 9904, level: 0 }, { x: 2435, z: 9906, level: 0 }, { x: 2436, z: 9902, level: 0 }, { x: 2436, z: 9903, level: 0 }, { x: 2437, z: 9900, level: 0 }, { x: 2439, z: 9898, level: 0 }, { x: 2440, z: 9903, level: 0 }, { x: 2488, z: 9908, level: 0 }, { x: 2581, z: 3231, level: 0 }, { x: 2583, z: 3235, level: 0 }, { x: 2589, z: 3229, level: 0 }, { x: 2589, z: 3238, level: 0 }, { x: 2590, z: 3230, level: 0 }, { x: 2591, z: 3232, level: 0 }, { x: 2592, z: 3234, level: 0 }, { x: 2602, z: 3233, level: 0 }, { x: 2602, z: 3234, level: 0 }, { x: 2602, z: 3236, level: 0 }, { x: 2605, z: 3233, level: 0 }, { x: 2605, z: 3235, level: 0 }, { x: 2605, z: 3237, level: 0 }, { x: 2625, z: 3150, level: 0 }, { x: 2625, z: 3151, level: 0 }, { x: 2626, z: 3149, level: 0 }, { x: 2626, z: 3150, level: 0 }, { x: 2627, z: 3142, level: 0 }, { x: 2628, z: 3140, level: 0 }, { x: 2628, z: 3141, level: 0 }, { x: 2634, z: 3136, level: 0 }, { x: 2638, z: 3138, level: 0 }, { x: 2667, z: 9680, level: 0 }, { x: 2667, z: 9681, level: 0 }, { x: 2669, z: 9684, level: 0 }, { x: 2672, z: 9685, level: 0 }, { x: 2673, z: 9680, level: 0 }, { x: 2691, z: 3329, level: 0 }, { x: 2692, z: 3328, level: 0 }, { x: 2693, z: 3329, level: 0 }, { x: 2696, z: 3333, level: 0 }, { x: 2697, z: 3334, level: 0 }, { x: 2710, z: 3328, level: 0 }, { x: 2711, z: 3329, level: 0 }, { x: 2712, z: 3329, level: 0 }, { x: 2713, z: 3332, level: 0 }, { x: 2714, z: 3330, level: 0 }, { x: 2715, z: 3331, level: 0 }, { x: 2722, z: 3695, level: 0 }, { x: 2723, z: 3692, level: 0 }, { x: 2723, z: 3695, level: 0 }, { x: 2723, z: 3696, level: 0 }, { x: 2724, z: 3688, level: 0 }, { x: 2725, z: 3691, level: 0 }, { x: 2725, z: 3694, level: 0 }, { x: 2727, z: 3692, level: 0 }, { x: 2728, z: 3695, level: 0 }, { x: 2848, z: 3037, level: 0 }, { x: 2903, z: 3353, level: 0 }, { x: 2904, z: 3354, level: 0 }, { x: 2904, z: 3356, level: 0 }, { x: 2968, z: 3239, level: 0 }, { x: 2969, z: 3240, level: 0 }, { x: 2969, z: 3242, level: 0 }, { x: 2971, z: 3237, level: 0 }, { x: 2981, z: 3233, level: 0 }, { x: 2982, z: 3234, level: 0 }, { x: 3032, z: 9826, level: 0 }, { x: 3033, z: 9825, level: 0 }, { x: 3036, z: 9775, level: 0 }, { x: 3037, z: 9776, level: 0 }, { x: 3039, z: 9777, level: 0 }, { x: 3044, z: 9769, level: 0 }, { x: 3045, z: 9771, level: 0 }, { x: 3053, z: 9822, level: 0 }, { x: 3054, z: 9828, level: 0 }, { x: 3057, z: 3941, level: 0 }, { x: 3075, z: 3771, level: 0 }, { x: 3076, z: 3770, level: 0 }, { x: 3076, z: 3771, level: 0 }, { x: 3088, z: 3769, level: 0 }, { x: 3089, z: 3768, level: 0 }, { x: 3090, z: 3767, level: 0 }, { x: 3090, z: 3768, level: 0 }, { x: 3091, z: 3768, level: 0 }, { x: 3099, z: 3765, level: 0 }, { x: 3099, z: 3766, level: 0 }, { x: 3099, z: 3767, level: 0 }, { x: 3099, z: 3768, level: 0 }, { x: 3100, z: 3765, level: 0 }, { x: 3100, z: 3766, level: 0 }, { x: 3101, z: 3765, level: 0 }, { x: 3101, z: 3768, level: 0 }, { x: 3104, z: 3570, level: 0 }, { x: 3105, z: 3569, level: 0 }, { x: 3139, z: 9875, level: 0 }, { x: 3141, z: 9872, level: 0 }, { x: 3143, z: 9876, level: 0 }, { x: 3175, z: 3366, level: 0 }, { x: 3175, z: 3368, level: 0 }, { x: 3181, z: 3373, level: 0 }, { x: 3284, z: 3015, level: 0 }, { x: 3285, z: 3017, level: 0 }, { x: 3285, z: 3368, level: 0 }, { x: 3285, z: 3369, level: 0 }, { x: 3286, z: 3369, level: 0 }, { x: 3287, z: 3015, level: 0 }, { x: 3288, z: 3370, level: 0 }, { x: 3294, z: 3310, level: 0 }, { x: 3295, z: 3309, level: 0 }, { x: 3295, z: 3311, level: 0 }, { x: 3302, z: 3285, level: 0 }, { x: 3303, z: 3284, level: 0 }, { x: 3303, z: 3309, level: 0 }, { x: 3303, z: 3310, level: 0 }, { x: 3304, z: 3301, level: 0 }, { x: 3305, z: 3302, level: 0 }] },
    453: { name: 'coal rock', locs: [2096, 2097], level: 30, tiles: [{ x: 2472, z: 9905, level: 0 }, { x: 2482, z: 9916, level: 0 }, { x: 2484, z: 9916, level: 0 }, { x: 2485, z: 9914, level: 0 }, { x: 2486, z: 9910, level: 0 }, { x: 2486, z: 9917, level: 0 }, { x: 2487, z: 9913, level: 0 }, { x: 2488, z: 9916, level: 0 }, { x: 2489, z: 9914, level: 0 }, { x: 2490, z: 9911, level: 0 }, { x: 2492, z: 9914, level: 0 }, { x: 2526, z: 3895, level: 0 }, { x: 2527, z: 3894, level: 0 }, { x: 2528, z: 3892, level: 0 }, { x: 2528, z: 3895, level: 0 }, { x: 2529, z: 3890, level: 0 }, { x: 2529, z: 3892, level: 0 }, { x: 2529, z: 3894, level: 0 }, { x: 2574, z: 3480, level: 0 }, { x: 2575, z: 3479, level: 0 }, { x: 2575, z: 3481, level: 0 }, { x: 2576, z: 3478, level: 0 }, { x: 2576, z: 3482, level: 0 }, { x: 2578, z: 3484, level: 0 }, { x: 2579, z: 3484, level: 0 }, { x: 2579, z: 3485, level: 0 }, { x: 2580, z: 3484, level: 0 }, { x: 2581, z: 3474, level: 0 }, { x: 2582, z: 3479, level: 0 }, { x: 2583, z: 3485, level: 0 }, { x: 2585, z: 3475, level: 0 }, { x: 2585, z: 3483, level: 0 }, { x: 2586, z: 3483, level: 0 }, { x: 2588, z: 3481, level: 0 }, { x: 2588, z: 3482, level: 0 }, { x: 2590, z: 3476, level: 0 }, { x: 2603, z: 3224, level: 0 }, { x: 2604, z: 3223, level: 0 }, { x: 2607, z: 3224, level: 0 }, { x: 2608, z: 3223, level: 0 }, { x: 2626, z: 3131, level: 0 }, { x: 2667, z: 9682, level: 0 }, { x: 2668, z: 9683, level: 0 }, { x: 2673, z: 9681, level: 0 }, { x: 2675, z: 9677, level: 0 }, { x: 2676, z: 9678, level: 0 }, { x: 2680, z: 3706, level: 0 }, { x: 2681, z: 3708, level: 0 }, { x: 2682, z: 3704, level: 0 }, { x: 2683, z: 3702, level: 0 }, { x: 2684, z: 3704, level: 0 }, { x: 2685, z: 3706, level: 0 }, { x: 2686, z: 3707, level: 0 }, { x: 2689, z: 3335, level: 0 }, { x: 2691, z: 3336, level: 0 }, { x: 2694, z: 3331, level: 0 }, { x: 2694, z: 3332, level: 0 }, { x: 2694, z: 3336, level: 0 }, { x: 2704, z: 3328, level: 0 }, { x: 2705, z: 3328, level: 0 }, { x: 2705, z: 3329, level: 0 }, { x: 2705, z: 3331, level: 0 }, { x: 2708, z: 3329, level: 0 }, { x: 2708, z: 3333, level: 0 }, { x: 2709, z: 3331, level: 0 }, { x: 2710, z: 3332, level: 0 }, { x: 2832, z: 3294, level: 0 }, { x: 2833, z: 3291, level: 0 }, { x: 2833, z: 3295, level: 0 }, { x: 2834, z: 3292, level: 0 }, { x: 2835, z: 3245, level: 0 }, { x: 2835, z: 3291, level: 0 }, { x: 2836, z: 3246, level: 0 }, { x: 2836, z: 3290, level: 0 }, { x: 2837, z: 3291, level: 0 }, { x: 2838, z: 3245, level: 0 }, { x: 2847, z: 3032, level: 0 }, { x: 2909, z: 3363, level: 0 }, { x: 2910, z: 3366, level: 0 }, { x: 2922, z: 9904, level: 0 }, { x: 2923, z: 9903, level: 0 }, { x: 2925, z: 9909, level: 0 }, { x: 2929, z: 9888, level: 0 }, { x: 2930, z: 9901, level: 0 }, { x: 2931, z: 9902, level: 0 }, { x: 2940, z: 9898, level: 0 }, { x: 2941, z: 9891, level: 0 }, { x: 2941, z: 9897, level: 0 }, { x: 2941, z: 9900, level: 0 }, { x: 2942, z: 9890, level: 0 }, { x: 3009, z: 3590, level: 0 }, { x: 3010, z: 3589, level: 0 }, { x: 3010, z: 3590, level: 0 }, { x: 3010, z: 3591, level: 0 }, { x: 3011, z: 3593, level: 0 }, { x: 3011, z: 3595, level: 0 }, { x: 3012, z: 3586, level: 0 }, { x: 3012, z: 3588, level: 0 }, { x: 3013, z: 3596, level: 0 }, { x: 3014, z: 3594, level: 0 }, { x: 3015, z: 3586, level: 0 }, { x: 3015, z: 3591, level: 0 }, { x: 3015, z: 3596, level: 0 }, { x: 3016, z: 3587, level: 0 }, { x: 3016, z: 3591, level: 0 }, { x: 3016, z: 3592, level: 0 }, { x: 3016, z: 3598, level: 0 }, { x: 3017, z: 3587, level: 0 }, { x: 3017, z: 3596, level: 0 }, { x: 3017, z: 3597, level: 0 }, { x: 3017, z: 3598, level: 0 }, { x: 3018, z: 3586, level: 0 }, { x: 3018, z: 3597, level: 0 }, { x: 3020, z: 3588, level: 0 }, { x: 3021, z: 3587, level: 0 }, { x: 3021, z: 3589, level: 0 }, { x: 3021, z: 3590, level: 0 }, { x: 3021, z: 3598, level: 0 }, { x: 3022, z: 3587, level: 0 }, { x: 3022, z: 3588, level: 0 }, { x: 3022, z: 3597, level: 0 }, { x: 3023, z: 3588, level: 0 }, { x: 3023, z: 3589, level: 0 }, { x: 3023, z: 3594, level: 0 }, { x: 3028, z: 9737, level: 0 }, { x: 3028, z: 9739, level: 0 }, { x: 3029, z: 9734, level: 0 }, { x: 3031, z: 9739, level: 0 }, { x: 3032, z: 9735, level: 0 }, { x: 3032, z: 9737, level: 0 }, { x: 3032, z: 9741, level: 0 }, { x: 3034, z: 9739, level: 0 }, { x: 3035, z: 9734, level: 0 }, { x: 3035, z: 9742, level: 0 }, { x: 3037, z: 9733, level: 0 }, { x: 3037, z: 9735, level: 0 }, { x: 3037, z: 9739, level: 0 }, { x: 3037, z: 9763, level: 0 }, { x: 3037, z: 9799, level: 0 }, { x: 3037, z: 9800, level: 0 }, { x: 3038, z: 9748, level: 0 }, { x: 3039, z: 9733, level: 0 }, { x: 3039, z: 9738, level: 0 }, { x: 3039, z: 9741, level: 0 }, { x: 3039, z: 9761, level: 0 }, { x: 3039, z: 9762, level: 0 }, { x: 3039, z: 9798, level: 0 }, { x: 3040, z: 9732, level: 0 }, { x: 3041, z: 9760, level: 0 }, { x: 3042, z: 9734, level: 0 }, { x: 3042, z: 9739, level: 0 }, { x: 3043, z: 9742, level: 0 }, { x: 3044, z: 9737, level: 0 }, { x: 3044, z: 9753, level: 0 }, { x: 3045, z: 9740, level: 0 }, { x: 3045, z: 9744, level: 0 }, { x: 3046, z: 9735, level: 0 }, { x: 3046, z: 9762, level: 0 }, { x: 3047, z: 9737, level: 0 }, { x: 3048, z: 9743, level: 0 }, { x: 3048, z: 9747, level: 0 }, { x: 3048, z: 9754, level: 0 }, { x: 3048, z: 9775, level: 0 }, { x: 3049, z: 9734, level: 0 }, { x: 3049, z: 9735, level: 0 }, { x: 3049, z: 9740, level: 0 }, { x: 3051, z: 9735, level: 0 }, { x: 3051, z: 9776, level: 0 }, { x: 3052, z: 3946, level: 0 }, { x: 3052, z: 9777, level: 0 }, { x: 3053, z: 9742, level: 0 }, { x: 3054, z: 9739, level: 0 }, { x: 3054, z: 9746, level: 0 }, { x: 3056, z: 3950, level: 0 }, { x: 3057, z: 3946, level: 0 }, { x: 3059, z: 3948, level: 0 }, { x: 3077, z: 3763, level: 0 }, { x: 3078, z: 3756, level: 0 }, { x: 3078, z: 3767, level: 0 }, { x: 3079, z: 3766, level: 0 }, { x: 3079, z: 3767, level: 0 }, { x: 3080, z: 3765, level: 0 }, { x: 3080, z: 3766, level: 0 }, { x: 3080, z: 3773, level: 0 }, { x: 3080, z: 3774, level: 0 }, { x: 3081, z: 3765, level: 0 }, { x: 3081, z: 3773, level: 0 }, { x: 3081, z: 3774, level: 0 }, { x: 3082, z: 3774, level: 0 }, { x: 3083, z: 3749, level: 0 }, { x: 3084, z: 3748, level: 0 }, { x: 3084, z: 3749, level: 0 }, { x: 3085, z: 3748, level: 0 }, { x: 3086, z: 3748, level: 0 }, { x: 3087, z: 3431, level: 0 }, { x: 3087, z: 3432, level: 0 }, { x: 3087, z: 3749, level: 0 }, { x: 3088, z: 3763, level: 0 }, { x: 3089, z: 3433, level: 0 }, { x: 3089, z: 3434, level: 0 }, { x: 3089, z: 3764, level: 0 }, { x: 3090, z: 3759, level: 0 }, { x: 3091, z: 3760, level: 0 }, { x: 3091, z: 3774, level: 0 }, { x: 3092, z: 3760, level: 0 }, { x: 3092, z: 3761, level: 0 }, { x: 3093, z: 3761, level: 0 }, { x: 3093, z: 3773, level: 0 }, { x: 3096, z: 3754, level: 0 }, { x: 3097, z: 3754, level: 0 }, { x: 3097, z: 3755, level: 0 }, { x: 3098, z: 3755, level: 0 }, { x: 3103, z: 3565, level: 0 }, { x: 3103, z: 3566, level: 0 }, { x: 3104, z: 3567, level: 0 }, { x: 3134, z: 9872, level: 0 }, { x: 3134, z: 9878, level: 0 }, { x: 3135, z: 9869, level: 0 }, { x: 3136, z: 9868, level: 0 }, { x: 3138, z: 9868, level: 0 }, { x: 3139, z: 9868, level: 0 }, { x: 3233, z: 3167, level: 0 }, { x: 3234, z: 3166, level: 0 }, { x: 3235, z: 3165, level: 0 }, { x: 3236, z: 3166, level: 0 }, { x: 3238, z: 3165, level: 0 }, { x: 3239, z: 3165, level: 0 }, { x: 3240, z: 3166, level: 0 }, { x: 3291, z: 3016, level: 0 }, { x: 3292, z: 3015, level: 0 }, { x: 3293, z: 3017, level: 0 }, { x: 3294, z: 3015, level: 0 }, { x: 3302, z: 3317, level: 0 }, { x: 3303, z: 3299, level: 0 }, { x: 3304, z: 3300, level: 0 }] },
    // The five mithril rocks inside the Mining Guild (3046-3053, 9733-9739; Mining 60 at its door) are left out.
    447: { name: 'mithril rock', locs: [2102, 2103], level: 55, tiles: [
        [2435, 9908], [2436, 9909], [2492, 9916], [2493, 9916], [2628, 3147], [2629, 3147], [2641, 3152], [2652, 3170], [2726, 3687],
        [2727, 3694], [2819, 3246], [2820, 3246], [2820, 3247], [2821, 3244], [2821, 3247], [2822, 3242], [2822, 3244], [2832, 3297],
        [2851, 3030], [2851, 3031], [2918, 9917], [2919, 9917], [3035, 9771], [3037, 9773], [3053, 3942], [3055, 3947], [3057, 3944],
        [3059, 3943], [3083, 3760], [3084, 3761], [3084, 3764], [3084, 3765], [3084, 3770], [3085, 3761], [3085, 3765], [3085, 3766],
        [3085, 3770], [3086, 3755], [3086, 3764], [3087, 3756], [3087, 3757], [3087, 3758], [3088, 3756], [3100, 3762], [3101, 3761],
        [3101, 3762], [3102, 3759], [3134, 9871], [3242, 3160], [3243, 3157], [3243, 3158], [3243, 3166], [3243, 3167], [3304, 3305],
        [3305, 3304], [3317, 9463], [3318, 9462], [3318, 9463], [3318, 9468], [3319, 9467], [3320, 9468],
    ].map(([x, z]) => ({ x: x!, z: z!, level: 0 })) },
    // Every adamantite rock of the maps outside the Wilderness (knowledge/item-sources.json adamantite_ore).
    449: { name: 'adamantite rock', locs: [2104, 2105], level: 70, tiles: [
        [2278, 3156], [2279, 3159], [2279, 3161], [2280, 3157], [2493, 9908], [2493, 9910], [2494, 9916], [2836, 3244], [2837, 3243],
        [2837, 3244], [2846, 3035], [2847, 3035], [2915, 9916], [2916, 9917], [3035, 9764], [3042, 9772], [3042, 9774], [3138, 9873],
        [3140, 9874], [3242, 3165], [3243, 3164], [3298, 3317], [3300, 3318], [3312, 9467], [3313, 9466], [3313, 9467], [3324, 9464],
        [3324, 9465], [3324, 9466],
    ].map(([x, z]) => ({ x: x!, z: z!, level: 0 })) },
};

export const AXES = [1351, 1349, 1353, 1361, 1355, 1357, 1359];
export const BRONZE_AXE = 1351;
export const CHOP_SOURCES: Record<number, { name: string; locs: number[]; level: number; tiles: Tile[] }> = {
    1517: {
        name: 'maple tree',
        locs: [1307],
        level: 45,
        tiles: [
            { x: 2721, z: 3501, level: 0 },
            { x: 2727, z: 3501, level: 0 },
            { x: 2730, z: 3501, level: 0 },
            { x: 2733, z: 3499, level: 0 },
        ],
    },
};

// An item a fire gives: a tinderbox on logs lights a fire that burns 100 to 199 ticks, then ashes lie on its tile for
// 100 ticks (skill_firemaking/scripts/firemaking.rs2 firemaking_success); cooked meat used on the fire burns every time
// (skill_cooking/configs/cooking_source/cooking_generic.dbrow cooking_burn_meat, successchance 1,1). The logs and the
// item `uses` are gathered first; the tinderbox is the plan's tool.
export const TINDERBOX = 590, LOGS = 1511, FIRE_TICKS = 200;
export const BURN_SOURCES: Record<number, { name: string; logs: number; uses?: number }> = { 592: { name: 'ashes', logs: LOGS }, 2146: { name: 'burnt meat', logs: LOGS, uses: 2142 } };

// An item taken from a loc by using items on it in turn, each use consumed: a bucket of wax from a Catherby beehive
// (area_seers/scripts/bees.rs2: insect repellent clears the bees, then an empty bucket takes the wax; a bucket on a
// hive with bees stings). The uses are gathered first, as a recipe's ingredients are.
// A bucket of water is an empty bucket on a sink, fountain or well (general_use/scripts/water_sources.rs2 oplocu
// _watersource/_well); the sinks and fountains of East Ardougne stand by its banks. Any option text names the loc.
// Others (water_sources.loc sink, fountain and well on the maps): the Varrock palace kitchen sink, the fountains of
// Varrock square, Falador and Lumbridge castle, and the Rimmington well. The sink at 2675,3310 is no source: its house
// has only locked doors (2550 and 2551), and a live run lost 70 ticks at them.
const WATER_SOURCES: Tile[] = [
    { x: 2658, z: 3273, level: 0 }, { x: 2629, z: 3311, level: 0 }, { x: 2640, z: 3311, level: 0 }, { x: 2639, z: 3369, level: 0 },
    { x: 3224, z: 3494, level: 0 }, { x: 3238, z: 3434, level: 0 }, { x: 2949, z: 3381, level: 0 }, { x: 3038, z: 3353, level: 0 },
    { x: 3221, z: 3210, level: 0 }, { x: 3221, z: 3226, level: 0 }, { x: 2956, z: 3212, level: 0 },
    // Open fountains beside a road: the Camelot teleport, the way from there to Ardougne, and Taverley.
    { x: 2761, z: 3479, level: 0 }, { x: 2677, z: 3397, level: 0 }, { x: 2732, z: 3369, level: 0 }, { x: 2891, z: 3438, level: 0 }, { x: 2891, z: 3443, level: 0 },
];
// The wells north of East Ardougne (2639,3369) and in Rimmington (2956,3212) are category well (water_sources.loc [well]).
const VIAL_WATER_SOURCES: Tile[] = WATER_SOURCES.filter(t => !(t.x === 2956 && t.z === 3212) && !(t.x === 2639 && t.z === 3369));
// A cooking range (loc range, 2728, on the maps): Varrock palace kitchen (beside its pie dish spawn and sink), south of
// Varrock square, Port Sarim, Rimmington, Falador, plus open Kandarin ranges (East Ardougne market, Yanille, Catherby,
// Seers' Village; all verified door-free or behind regular open doors in knowledge/doors.json).
const RANGES: Tile[] = [
    { x: 3221, z: 3497, level: 0 }, { x: 3223, z: 3497, level: 0 }, { x: 3237, z: 3409, level: 0 },
    { x: 3019, z: 3237, level: 0 }, { x: 2970, z: 3209, level: 0 }, { x: 2988, z: 3365, level: 0 },
    { x: 2648, z: 3297, level: 0 }, { x: 2566, z: 3104, level: 0 }, { x: 2817, z: 3444, level: 0 }, { x: 2715, z: 3476, level: 0 },
];
// An unfired bowl is soft clay used on a potter's wheel, then the "Bowl" button of the pot / pie dish / bowl menu
// (skill_crafting/scripts/pottery/pottery.rs2 craft_pottery_interface; Crafting 8, configs/pottery/pottery.struct). The
// wheels are loc potterywheel (2642) on maps m40_51, m48_53 (Barbarian Village) and m52_52. The four Crafting Guild
// wheels (m45_51) need Crafting 40 and a brown apron at the door, so they are left out.
const POTTERS_WHEELS: Tile[] = [{ x: 3087, z: 3409, level: 0 }, { x: 3087, z: 3410, level: 0 }, { x: 2586, z: 3327, level: 0 }, { x: 2588, z: 3327, level: 0 }, { x: 3358, z: 3332, level: 0 }];
// Soda ash is seaweed cooked on a range: the cooked and the burnt row both give soda ash (cooking_generic.dbrow
// cooking_generic_seaweed). Seaweed lies on the Karamja coast, on Entrana and by Rellekka (obj spawns); no shop sells
// soda ash or molten glass. The Brimhaven range (2787,3191) has no route from the Karamja coast (route segment
// 15-qp-early-xp: "no route (search over 15000 ms)"); the Rimmington range served.
// Molten glass is a bucket of sand or soda ash used on a furnace (smelting.rs2 use_furnace -> glass.rs2 smelt_glass:
// Crafting 1, members): one use takes both. The furnaces (loc furnace1 2781, op2 Smelt): East Ardougne, Falador,
// Lumbridge and Al Kharid. Shilo Village's (2856,2966) is behind its quest, Entrana's behind the monks' search and the
// one at 3143,3735 in the Wilderness. The Rellekka furnace requires The Fremennik Trials (smelting.rs2).
const GLASS_FURNACES: Tile[] = [
    { x: 2601, z: 3310, level: 0 }, { x: 2975, z: 3368, level: 0 }, { x: 3226, z: 3255, level: 0 }, { x: 3272, z: 3185, level: 0 },
];
// `choice`: the product button to press when the use opens a skill menu, in place of the first option.
// `spare`: uses gathered beyond the count, for a use that can fail. A redberry pie burns at the range: the roll passes
// below (98 * (99 - L) / 98) + (452 * (L - 1) / 98) + 1 of 256 at Cooking L (cooking_generic.dbrow
// cooking_generic_redberry_pie, engine STAT_RANDOM): 203 of 256 (79%) at Cooking 30, and never burns from Cooking 45.
// Two spares: two burns in a row at Cooking 30 (4.4%) used up one spare (route run 47658414519 seed 7, knights-sword
// QUEST_SWEEP_REMAKE ok then "remaking 2315 needs 1953 and 2313"); three burns are 0.9%. The spares are taken only
// when on hand (Item `spare`): Wydin keeps 1 redberry and restocks 1 each 100 ticks (port_sarim.inv), and waiting for
// two spare units logged the account out twice, plus once for a third bucket (route run 50062386793, all seeds, and
// live IronKilt and HaggisIron plan-12). A burn with no spare left takes the sweep's one replan instead.
// `refill`: a failed use that hands its container back. A burnt pie empties to a pie dish (pies.rs2 opheld1 burnt_pie),
// so the spare is only the raw inputs (pastry dough and redberries), and a burn is remade from the returned dish:
// empty `burnt`, then combine each of `remake` in turn. A second pie dish waited 98 ticks for the one palace spawn
// at 3222,3494 (hosted run 47501291522, knights-sword, seeds 7-9).
// `skill`: the level the use needs; a redberry pie needs Cooking 10 (pies.rs2), and below it the plan looks elsewhere.
export type UseRefill = { burnt: number; back: number; remake: number[] };
export const USE_SOURCES: Record<number, { name: string; tiles: Tile[]; uses: number[]; option: RegExp; choice?: string; spare?: number; refill?: UseRefill; skill?: { name: string; level: number } }> = {
    1929: { name: 'water source', option: /.*/, uses: [1925], tiles: WATER_SOURCES },
    // A vial of water is an empty vial on a sink or fountain; a well fills only a bucket (water_sources.rs2 oplocu _well).
    227: { name: 'water source', option: /.*/, uses: [229], tiles: VIAL_WATER_SOURCES },
    2325: { name: 'range', option: /.*/, uses: [2321], tiles: RANGES, spare: 2, refill: { burnt: 2329, back: 2313, remake: [2315, 2321] }, skill: { name: 'Cooking', level: 10 } },
    1791: { name: "potter's wheel", option: /.*/, uses: [1761], tiles: POTTERS_WHEELS, choice: 'bowl' },
    1781: { name: 'range', option: /.*/, uses: [401], tiles: RANGES },
    // Yanille and Rellekka. Both pits take a bucket without a menu option (glass.rs2 sand_fill).
    1783: { name: 'sand pit', option: /.*/, uses: [BUCKET], tiles: [{ x: 2542, z: 3103, level: 0 }, { x: 2667, z: 3707, level: 0 }] },
    1775: { name: 'furnace', option: /smelt/i, uses: [1783, 1781], tiles: GLASS_FURNACES },
    30: { name: 'beehive', option: /take-from/i, uses: [28, 1925], tiles: [{ x: 2755, z: 3440, level: 0 }, { x: 2755, z: 3443, level: 0 }, { x: 2755, z: 3447, level: 0 }, { x: 2758, z: 3440, level: 0 }, { x: 2758, z: 3447, level: 0 }, { x: 2759, z: 3444, level: 0 }, { x: 2762, z: 3440, level: 0 }, { x: 2762, z: 3443, level: 0 }] },
};

export { BOWS, ARROWS, ARROWS_PER_KILL } from '../ranged-tiers';
// The strike spells (skill_combat/configs/magic/magic_combat_spells.dbrow): level, runes per cast and max hit. A worn
// elemental staff stands in for its rune (skill_magic/configs/magic_staff.dbrow). Fire Strike's 8 kills a goblin in one
// cast and a bear in four.
export { CASTS_MIN, SPELLS, STAFF_RUNE } from '../magic-kit';

export const CLUSTER = 20;
// Spawn tiles with at least `min` of their list within CLUSTER tiles. A series of kills for a drop by chance wants a dense
// cluster (Lumbridge's 20 goblin tiles, Port Sarim's 12, the Goblin Village's 21), not a lone pair east of Varrock, where
// a series waited out its budget on one goblin at a time.
const SERIES_CLUSTER = 4;
export const denseSpawns = (tiles: readonly Tile[], min = SERIES_CLUSTER): Tile[] => {
    const out: Tile[] = [];
    for (let i = 0; i < tiles.length; i++) {
        const t = tiles[i]!;
        let count = 0;
        for (let j = 0; j < tiles.length; j++) {
            const u = tiles[j]!;
            if (u.level === t.level && Math.abs(u.x - t.x) <= CLUSTER && Math.abs(u.z - t.z) <= CLUSTER) {
                if (++count >= min) { out.push(t); break; }
            }
        }
    }
    return out;
};

// Meats no shop sells drop from animals on death, every kill (drop tables/scripts/cow.rs2, chicken.rs2, giant_rat.rs2,
// bear.rs2 `always` rows); goblin mail drops from a goblin on 5 of 128 rolls (goblin.rs2:19,53; 10 of 128 for the Goblin
// Village ones, :75,119). The account kills the nearest one and takes the drop; a series of kills for a drop by chance
// weighs the walk against the kills it expects at each place (seriesSpawns). NPC ids and spawns come from
// knowledge/npcs.json. `combat` is the strongest of the animal's forms. An account fights one only below its Attack level,
// or at combat 6 or less (a chicken, cow or giant rat dies to anyone): a dark bear (19) killed an 81-hitpoint, Attack 6
// account on practice. `chance` is the drop's share of kills; the attempt budget follows it.
// `arrows`: the arrows a kill of this animal takes when ARROWS_PER_KILL is too few (a giant bat has 32 hitpoints and
// flees when hurt, so many shots miss or fall short).
// `each`: the mean count of one drop, for a drop that lands as a stack (default 1).
// `chanceBy`: a higher chance for some of the NPC ids (their own drop table); `chance` stays the lowest, for the budget.
// `series`: the ticks of one kill with its walk (`killTicksBy` for some of the NPC ids) and the NPC's respawn, for a place
// priced by its spawns and by the players there (seriesTicks). Without it a kill of a series takes SERIES_KILL_TICKS.
// `magic`, `magicDefence`: the first NPC's magic level (default 1) and magicdefence param (default 0) in all.npc, for the
// strike's hit chance (castsPerKill).
export const KILL_SOURCES: Record<number, { npcs: number[]; name: string; combat: number; hp: number; chance: number; chanceBy?: Readonly<Record<number, number>>; each?: number; arrows?: number; minAttempts?: number; magic?: number; magicDefence?: number; series?: { killTicks: number; killTicksBy?: Readonly<Record<number, number>>; respawnTicks: number } }> = {
    2132: { npcs: [...COWS], name: 'cow', combat: 2, hp: 8, chance: 1, magicDefence: -21 },
    1739: { npcs: [...COWS], name: 'cow', combat: 2, hp: 8, chance: 1, magicDefence: -21 },
    2138: { npcs: [41, 1017], name: 'chicken', combat: 1, hp: 3, chance: 1, magicDefence: -42 },
    // Bones: every chicken drops its death_drop (npc_combat.param default bones; chicken.rs2 obj_add death_drop). Demon
    // Slayer's 25 for Traiborn; the one bone spawn east of Varrock would take 25 respawns.
    526: { npcs: [41, 1017], name: 'chicken', combat: 1, hp: 3, chance: 1, magicDefence: -42 },
    // Feathers: 15 on 32 of 128 rolls and 5 on 32 (chicken.rs2), a drop on half the kills, 10 a drop. The strict quest
    // sweeps do not count on the shelves (STRICT_SWEEP_EMPTY_IDS), and The Tourist Trap needs 40. Gerrant's shelf fills by
    // one feather each tick up to 1,000 (port_sarim.inv fishingshop), so a drained one is a wait and not a missing supply.
    314: { npcs: [41, 1017], name: 'chicken', combat: 1, hp: 3, chance: 1 / 2, each: 10, magicDefence: -42 },
    2134: { npcs: [86, 87, 446, 950], name: 'giant rat', combat: 6, hp: 5, chance: 1 },
    2136: { npcs: [105, 106], name: 'bear', combat: 21, hp: 27, chance: 1 },
    // The Goblin Village goblins (298, 299: goblin_greenarmour, goblin_redarmour) roll goblin_village_drop_table, where
    // goblin mail is 96 to 105 of 128 (goblin.rs2:61-62, 119-120).
    288: { npcs: [...GOBLINS, 101, 444, 445, 298, 299], name: 'goblin', combat: 5, hp: 5, chance: 5 / 128, chanceBy: { 298: 10 / 128, 299: 10 / 128 }, magicDefence: -15 },
    // Air talisman: 1 of 128 (goblin.rs2 goblin_drop_table; the Goblin Village table has none). The Duke gives another one only
    // during Rune Mysteries. A place is priced by its spawns, because the kills are many and a goblin comes back after 140 ticks.
    1438: { npcs: [...GOBLINS, 101, 444, 445], name: 'goblin', combat: 5, hp: 5, chance: 1 / 128, minAttempts: 560, magicDefence: -15, series: { killTicks: 8, respawnTicks: 140 } },
    // Imp Catcher's beads (imp.rs2:10-19): one roll of 128 a kill, five faces each for black, red, white and yellow.
    1470: { npcs: [708], name: 'imp', combat: 2, hp: 8, chance: 5 / 128, magicDefence: -42 },
    1472: { npcs: [708], name: 'imp', combat: 2, hp: 8, chance: 5 / 128, magicDefence: -42 },
    1474: { npcs: [708], name: 'imp', combat: 2, hp: 8, chance: 5 / 128, magicDefence: -42 },
    1476: { npcs: [708], name: 'imp', combat: 2, hp: 8, chance: 5 / 128, magicDefence: -42 },
    // Bat bones from a giant bat every kill (all.npc [bat] death_drop); they roost around Keep Le Faye and Hemenster.
    530: { npcs: [78], name: 'giant bat', combat: 27, hp: 32, chance: 1, arrows: 15, magicDefence: 10 },
    // Unidentified ranarr weed (11 of 128 herbs): 57 of 128 herbs from a Chaos druid (chaos_druid.rs2: 35/128 1x + 11/128
    // 2x randomherb), 23 of 128 from a man or a woman (man.rs2 man_drop_table; npcs 1 to 6 and the Al Kharid men, 16). A
    // man takes 2.4 times the kills and has 7 hitpoints, and few other players want him, where the druids are crowded.
    207: { npcs: [181, 1, 2, 3, 4, 5, 6, 16], name: 'chaos druid or man', combat: 13, hp: 20, chance: (23 / 128) * (11 / 128),
        chanceBy: { 181: (57 / 128) * (11 / 128) }, minAttempts: 280, magic: 10, series: { killTicks: 9, killTicksBy: { 181: 16 }, respawnTicks: 50 } },
};
export const EASY_KILL = 6;

let npcSpawnsById: Map<number, Tile[]> | undefined;
const npcSpawnIndex = (): Map<number, Tile[]> => {
    if (!npcSpawnsById) {
        npcSpawnsById = new Map();
        const rows = loadNpcs();
        for (let i = 0; i < rows.length; i++) {
            const n = rows[i]!;
            if (n.id === undefined || !n.spawns?.length) continue;
            const prev = npcSpawnsById.get(n.id);
            if (prev) prev.push(...n.spawns);
            else npcSpawnsById.set(n.id, [...n.spawns]);
        }
    }
    return npcSpawnsById;
};
const npcSpawns = (ids: readonly number[]): Tile[] => {
    const idx = npcSpawnIndex();
    if (ids.length === 1) return idx.get(ids[0]!) ?? [];
    const out: Tile[] = [];
    for (let i = 0; i < ids.length; i++) {
        const list = idx.get(ids[i]!);
        if (list) out.push(...list);
    }
    return out;
};

const killSpawnsCache = new Map<number, Tile[]>();
export const killSpawns = (id: number): Tile[] => {
    let cached = killSpawnsCache.get(id);
    if (!cached) {
        cached = KILL_SOURCES[id] ? npcSpawns(KILL_SOURCES[id]!.npcs) : [];
        killSpawnsCache.set(id, cached);
    }
    return cached;
};

// A value that some NPC ids of a source have by themselves, at one spawn tile: the NPC that spawns there, else undefined.
const npcTiles = new Map<number, Map<string, number>>();
const npcAt = (id: number, t: Tile): number | undefined => {
    let byTile = npcTiles.get(id);
    if (!byTile) {
        byTile = new Map();
        for (const npc of KILL_SOURCES[id]!.npcs) for (const s of npcSpawns([npc])) byTile.set(`${s.x},${s.z},${s.level}`, npc);
        npcTiles.set(id, byTile);
    }
    return byTile.get(`${t.x},${t.z},${t.level}`);
};
// The drop chance of a kill at one spawn tile: the chanceBy rate of the NPC that spawns there, else the source's chance.
export const killChanceAt = (id: number, t: Tile): number => {
    const src = KILL_SOURCES[id];
    if (!src) return 0;
    return src.chanceBy?.[npcAt(id, t) ?? -1] ?? src.chance;
};

// Ticks one kill of a series takes, the wait for a free animal included: 100 Lumbridge goblin kills took 1,957 ticks
// (IronHaggis plan-29 QUEST_SWEEP_KILLS, idle 370).
export const SERIES_KILL_TICKS = 20;
/** The spawns of one place: each other player there takes this share of our own part of its respawns (slayer-crowd.ts CROWD_SHARE). */
export const SERIES_CROWD_SHARE = 0.8;
/**
 * The expected ticks of the kills of a series at one spawn tile. A source with `series` is priced by its place: a kill
 * takes its own ticks, and no less than one respawn over the spawns within CROWD_TILES, longer with other players there.
 * Live FastHaggis in the Ardougne tower: 12 druid kills in 800 ticks beside 4 other players, 67 each (the price gives 53).
 */
export const seriesTicks = (id: number, count: number, t: Tile, crowd?: Crowd): number => {
    const src = KILL_SOURCES[id]!, kills = count / (killChanceAt(id, t) * (src.each ?? 1));
    if (!src.series) return SERIES_KILL_TICKS * kills;
    const near = killSpawns(id).filter(u => u.level === t.level && Math.abs(u.x - t.x) <= CROWD_TILES && Math.abs(u.z - t.z) <= CROWD_TILES).length;
    const share = src.series.respawnTicks / Math.max(1, near) * (1 + SERIES_CROWD_SHARE * (crowd?.(t) ?? 0));
    return kills * Math.max(src.series.killTicksBy?.[npcAt(id, t) ?? -1] ?? src.series.killTicks, share);
};
// The spawn tiles of a series of kills for a drop by chance, best first: the walk (a tile a tick) plus the kills the
// drops expect there. Three goblin mail take 38 Goblin Village kills against 77 at Lumbridge, about 780 ticks less, so
// the village wins from anywhere within about 780 tiles; one mail saves about 260 ticks, so a goblin cluster nearer by
// more than that wins. Only dense clusters count (denseSpawns).
export const seriesCosts = (id: number, count: number, at: Tile, dest?: Tile, crowd?: Crowd): { t: Tile; c: number }[] => {
    const scored: { t: Tile; c: number }[] = [];
    for (const t of denseSpawns(killSpawns(id))) {
        if (t.level !== at.level || !(killChanceAt(id, t) > 0)) continue;
        const toDest = dest && dest.level === t.level ? Math.max(Math.abs(t.x - dest.x), Math.abs(t.z - dest.z)) : 0;
        scored.push({ t, c: Math.max(Math.abs(t.x - at.x), Math.abs(t.z - at.z)) + toDest + seriesTicks(id, count, t, crowd) });
    }
    return scored.sort((a, b) => a.c - b.c);
};
export const seriesSpawns = (id: number, count: number, at: Tile, dest?: Tile, crowd?: Crowd): Tile[] =>
    seriesCosts(id, count, at, dest, crowd).map(x => x.t);

let cowTiles: Tile[] | undefined;
export const cows = () => cowTiles ??= npcSpawns([...COWS]);

// Gathering never picks a Wilderness tile: players can attack the gatherer there. The nearest plank spawns to Varrock
// West, for example, lie at 3148,3671 (Wilderness 19).
export const outsideWilderness = (tiles: readonly Tile[]): Tile[] => tiles.filter(t => wildernessLevel(t.x, t.z) === 0);

// Guilds whose door refuses a player below a skill level. The Fishing Guild door (2611,3394) asks Fishing 68; the
// lobster pot, harpoon and big net spawns (2605-2608, 3395-3397) lie behind it. The Mining Guild door (loc 2112 at
// 3046,9756, areas/area_falador/scripts/mining_guild.rs2) and its ladder ask Mining 60; 37 coal rocks lie south of the
// door. A gather below the level skips these tiles: hosted run 47513251647 walked to the guild lobster pot at Fishing 1
// and stopped at "Door at (2611, 3394) cant_reach". The Cooks' Guild door (loc 2712 chefdoor at 3143,3444,
// skill_cooking/scripts/cooking_guild.rs2) asks Cooking 32 and a worn chef's hat; its walls (map m49_53) enclose
// 3138-3146, 3444-3453 on every floor, with a pie dish spawn at 3142,3447,1. Below Cooking 32 the walk to that dish
// searched 15 s and found no route (hosted run 47501291522, knights-sword). The Crafting Guild door (loc 2647
// crafting_guild_door at 2933,3289, skill_crafting/scripts/crafting_guild/crafting_guild.rs2) asks Crafting 40 and a
// worn brown apron. With the door shut, its walls (maps m45_51) enclose 217 tiles in 2927-2943, 3275-3292, and every
// spawn in that box lies inside: a hammer, a chisel, shears, jugs and moulds. Live IronKilt plan-65 (Vampire Slayer)
// ranked the guild hammer at 2934,3286 first from Draynor and searched 7.4 s for no route. `worn` is the item the door
// asks to be worn; an area that asks one stays shut unless `wearing` says it is worn.
export const SKILL_GATED_AREAS = [
    { name: 'Fishing Guild', skill: 'Fishing', level: 68, x0: 2584, x1: 2624, z0: 3395, z1: 3446 },
    { name: 'Mining Guild', skill: 'Mining', level: 60, x0: 3010, x1: 3060, z0: 9720, z1: 9755 },
    { name: "Cooks' Guild", skill: 'Cooking', level: 32, worn: 1949, x0: 3138, x1: 3146, z0: 3444, z1: 3453 },
    { name: 'Crafting Guild', skill: 'Crafting', level: 40, worn: 1757, x0: 2927, x1: 2943, z0: 3275, z1: 3292 },
] as const;
const noneWorn = (_id: number): boolean => false;
export const gateOpen = (skill: (name: string) => number, wearing: (id: number) => boolean = noneWorn) => (t: Tile) =>
    !SKILL_GATED_AREAS.some(a => t.x >= a.x0 && t.x <= a.x1 && t.z >= a.z0 && t.z <= a.z1 &&
        (skill(a.skill) < a.level || ('worn' in a && !wearing(a.worn))));
// The tiles a gatherer at these skill levels can stand on: outside the Wilderness, outside a guild it cannot enter, and
// off Entrana, whose monks turn back anyone with a weapon or armour (monk_of_entrana.rs2 has_entrana_restricted_items),
// which a sweep's kit holds.
// A room behind one locked door that Pick Lock opens (locked_door.dbrow: loc_2554 asks Thieving 46 and no lockpick). A
// gather picks the lock to get in and opens the door from inside to leave (gather/execute.ts enterPickedRoom).
// `x0` to `z1` are the tiles inside. A player with `x` above `x1` stands outside.
export interface PickedRoom { name: string; level: number; x0: number; x1: number; z0: number; z1: number; door: { id: number; x: number; z: number }; outside: Tile; inside: Tile }
export const PICKED_ROOMS: readonly PickedRoom[] = [
    { name: 'Ardougne Chaos Druid Tower', level: 46, x0: 2560, x1: 2564, z0: 3354, z1: 3359, door: { id: 2554, x: 2565, z: 3356 },
        outside: { x: 2566, z: 3356, level: 0 }, inside: { x: 2563, z: 3356, level: 0 } },
];
export const pickedRoomAt = (t: Tile): PickedRoom | undefined =>
    PICKED_ROOMS.find(a => t.level === 0 && t.x >= a.x0 && t.x <= a.x1 && t.z >= a.z0 && t.z <= a.z1);
const BLOCKED_GATHER_AREAS = [
    { name: 'West Ardougne', x0: 2498, x1: 2553, z0: 3260, z1: 3336 },
    { name: 'Yanille Agility Dungeon', x0: 2568, x1: 2622, z0: 9475, z1: 9540 },
    { name: 'Crandor', x0: 2816, x1: 2879, z0: 3215, z1: 3319 },
    // No walk reaches the island. Its plank spawns ranked first from Morytania, and the rune plan of the trip found no route.
    { name: 'Ape Atoll', x0: 2688, x1: 2815, z0: 2688, z1: 2815 },
    // No route passes the gate of the camp. Its bowl of water is the only one on the ground, and Shantay sells one.
    { name: 'Desert Mining Camp', x0: 3276, x1: 3306, z0: 3014, z1: 3040 },
] as const;
const gatherBlocked = (t: Tile) => BLOCKED_GATHER_AREAS.some(a => t.x >= a.x0 && t.x <= a.x1 && t.z >= a.z0 && t.z <= a.z1);
export const openTiles = (tiles: readonly Tile[], skill: (name: string) => number = () => 99, wearing: (id: number) => boolean = noneWorn): Tile[] =>
    outsideWilderness(tiles).filter(gateOpen(skill, wearing)).filter(t => !onEntrana(t) && !gatherBlocked(t) && skill('Thieving') >= (pickedRoomAt(t)?.level ?? 0));

export const nearest = (tiles: readonly Tile[], at: Tile) => {
    const scored: { t: Tile; d: number }[] = [];
    for (let i = 0; i < tiles.length; i++) {
        const t = tiles[i]!;
        if (t.level === at.level) scored.push({ t, d: Math.max(Math.abs(t.x - at.x), Math.abs(t.z - at.z)) });
    }
    scored.sort((a, b) => a.d - b.d);
    const out: Tile[] = new Array(scored.length);
    for (let i = 0; i < scored.length; i++) out[i] = scored[i]!.t;
    return out;
};
