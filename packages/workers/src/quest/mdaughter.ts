// Mountain Daughter (quests/quest_mdaughter at the pinned rs-sdk): what the state of the quest says about the work that is left.
// The server transmits %mdaughter_var (varp 423), so the numbers come from the client and a new login goes on from them.
import { journalText } from '../../../core/src/quest-journal';

export const MDAUGHTER_VARP = 423;
/** quest_mdaughter.constant. */
export const MDAUGHTER = { notStarted: 0, searching: 10, twoTasks: 20, convinceHamal: 30, kendalExposed: 40, kendalDead: 50, burial: 60, complete: 70 } as const;
export const PEACE = { findSvidi: 10, needGuarantee: 20, rockWanted: 30, rockSplit: 40, guarantee: 50, svidiSent: 60 } as const;
export const FOOD = { whitePearl: 10, found: 20 } as const;
export const GRAVE = { none: 0, mound: 1, cairn: 2 } as const;
export const CAIRN_ROCKS = 5;

export const MDAUGHTER_ITEM = {
    rope: 954, pole: 4494, plank: 960, mud: 4490, swampPaste: 1941, rock: 4492,
    guarantee: 4484, fruit: 4485, seed: 4486, halfRock: 4487, corpse: 4488, necklace: 4489, helmet: 4502,
} as const;
const I = MDAUGHTER_ITEM;
/** The items that the quest gives and that a later step takes. */
export const MDAUGHTER_FINDS: readonly number[] = [I.guarantee, I.fruit, I.seed, I.halfRock, I.corpse, I.necklace, I.mud, I.pole, I.rock];

export type Counts = (id: number) => number;
export interface MdaughterState {
    stage: number; mud: boolean; peace: number; food: number; peaceTold: boolean;
    kendalUnmasked: boolean; mayAttack: boolean; bearTold: boolean; grave: number;
}
const bits = (word: number, from: number, size: number): number => (word >>> from) & ((1 << size) - 1);
/** quest_mdaughter.varbit. */
export const mdaughterState = (word: number): MdaughterState => ({
    stage: bits(word, 0, 8), mud: bits(word, 8, 1) === 1, peace: bits(word, 9, 6), food: bits(word, 15, 5),
    peaceTold: bits(word, 22, 1) === 1, kendalUnmasked: bits(word, 23, 1) === 1, mayAttack: bits(word, 24, 1) === 1,
    bearTold: bits(word, 26, 1) === 1, grave: bits(word, 29, 2),
});

type Tile = { x: number; z: number };
/** mdaughter_on_island: the island in the middle of the pool. */
export const onIsland = (p: Tile): boolean => p.x >= 2778 && p.x <= 2786 && p.z >= 3690 && p.z <= 3696;
/** The two islets before it, where the tree and the pole land. */
export const onIslet = (p: Tile): boolean => (p.x >= 2772 && p.x <= 2773 && p.z >= 3684 && p.z <= 3687) || (p.x >= 2771 && p.x <= 2774 && p.z >= 3691 && p.z <= 3692);
export const inKendalCave = (p: Tile): boolean => p.x >= 2752 && p.x <= 2815 && p.z >= 10048 && p.z <= 10111;

export type MdaughterMove =
    | 'hamal-start' | 'asleif' | 'hamal-peace' | 'jokul' | 'svidi' | 'brundt' | 'ancient-rock' | 'fruit' | 'eat-fruit' | 'hamal-food'
    | 'kendal' | 'corpse' | 'hamal-corpse' | 'ragnar' | 'rocks' | 'bury' | 'cairn' | 'done';

/** The next errand. The peace with Rellekka and the White Pearl run side by side: the fruit comes when the half rock is in the pack,
 *  because Camelot, White Wolf Mountain, Camelot and Rellekka are then one round of two teleports. */
export function mdaughterMove(s: MdaughterState, held: Counts): MdaughterMove {
    if (s.stage >= MDAUGHTER.complete) return 'done';
    if (s.stage < MDAUGHTER.searching) return 'hamal-start';
    if (s.stage < MDAUGHTER.twoTasks) return 'asleif';
    if (s.stage < MDAUGHTER.convinceHamal) {
        if (s.peace < PEACE.findSvidi) return 'hamal-peace';
        if (s.food < FOOD.whitePearl) return 'jokul';
        if (s.peace < PEACE.needGuarantee) return 'svidi';
        if (s.peace < PEACE.rockWanted) return 'brundt';
        if (s.peace <= PEACE.rockSplit && !held(I.halfRock)) return 'ancient-rock';
        if (s.food < FOOD.found && !held(I.seed)) return held(I.fruit) ? 'eat-fruit' : 'fruit';
        if (s.peace <= PEACE.rockSplit) return 'brundt';
        if (s.peace < PEACE.svidiSent) return held(I.guarantee) ? 'svidi' : 'brundt';
        if (!s.peaceTold) return 'hamal-peace';
        return s.food < FOOD.found ? 'hamal-food' : 'asleif';
    }
    if (s.stage < MDAUGHTER.kendalDead) return 'kendal';
    if (s.grave === GRAVE.none && !held(I.corpse)) return 'corpse';
    if (s.stage < MDAUGHTER.burial) return 'hamal-corpse';
    if (s.grave === GRAVE.none && !held(I.necklace)) return 'ragnar';
    if (s.grave < GRAVE.cairn && held(I.rock) < CAIRN_ROCKS) return 'rocks';
    return s.grave === GRAVE.none ? 'bury' : 'cairn';
}

export interface KitNeed { key: string; id: number; count: number; any?: readonly number[] }
/** The best of the tools that the camp needs come from the account: `any` names the ids that do the job. An account without one
 *  gets the last id: Aemad of East Ardougne sells the iron axe beside the rope. */
export const PICKAXES: readonly number[] = [1275, 1271, 1273, 1269, 1267, 1265];
/** The pickaxe for the Ancient Rock, one of the pack first. The rock takes an item of the pack, so a worn one comes off. */
export function rockPickaxe(pack: Counts, worn: (id: number) => boolean): { id: number; takeOff: boolean } | undefined {
    const held = PICKAXES.find(id => pack(id) > 0), id = held ?? PICKAXES.find(worn);
    return id === undefined ? undefined : { id, takeOff: held === undefined };
}
export const AXES: readonly number[] = [1359, 1357, 1355, 1361, 1353, 1351, 1349];
/** ~mdaughter_can_vault: a weapon_staff in the pack does the work of the pole that lies beside the camp. */
export const STAVES: readonly number[] = [1379, 1391, 1381, 1383, 1385, 1387, 1389, 1393, 1395, 1397, 1399, 1401, 1403, 1405, 1407];
/** mdaughter_thorn_gloves takes gloves, vambraces and gauntlets. */
export const THORN_GLOVES: readonly number[] = [1063, 1065, 2487, 2489, 2491, 775, 776, 777, 778, 1580, 1059];
/** The items from outside the quest that the rest of it uses. */
export function mdaughterKit(s: MdaughterState, held: Counts, inCamp: boolean): KitNeed[] {
    const out: KitNeed[] = [];
    const add = (key: string, ids: readonly number[]) => { if (!ids.some(id => held(id) > 0)) out.push({ key, id: ids.at(-1)!, count: 1, ...(ids.length > 1 ? { any: ids } : {}) }); };
    if (s.stage >= MDAUGHTER.complete) return out;
    // The guard at the rockslide lets nobody in before the quest starts.
    if (s.stage === MDAUGHTER.notStarted && !inCamp) add('rope', [I.rope]);
    if (s.grave < GRAVE.cairn) add('plank', [I.plank]);
    if (s.stage < MDAUGHTER.convinceHamal && s.food < FOOD.found && !held(I.fruit) && !held(I.seed)) add('gloves', THORN_GLOVES);
    if (s.stage < MDAUGHTER.convinceHamal && s.peace <= PEACE.rockSplit && !held(I.halfRock)) add('pickaxe', PICKAXES);
    if (s.stage < MDAUGHTER.kendalDead) add('axe', AXES);
    return out;
}

/** The need of the sweep for the goods in the pack and the bank and the ids that are worn: `base` without the kit of a new quest, with the kit for the state of the quest and the finds that the account owns. */
export function mdaughterNeeds(base: ReadonlyMap<number, number>, vars: ArrayLike<number> | undefined, owned: readonly { id: number; count: number }[], worn: readonly number[] = []): Map<number, number> {
    const kitIds = new Set(mdaughterKit(mdaughterState(0), () => 0, false).flatMap(n => [n.id, ...(n.any ?? [])]));
    const need = new Map([...base].filter(([id]) => !kitIds.has(id)));
    const count: Counts = id => owned.reduce((n, i) => n + (i.id === id ? i.count : 0), 0);
    const s = mdaughterState(vars?.[MDAUGHTER_VARP] ?? 0);
    const held: Counts = id => MDAUGHTER_FINDS.includes(id) ? count(id) : 0;
    // Gloves on the hands need no slot and no purchase.
    for (const n of mdaughterKit(s, held, false)) if (!(n.any ?? []).some(id => worn.includes(id))) need.set((n.any ?? []).find(id => count(id) > 0) ?? n.id, n.count);
    const staff = STAVES.find(id => count(id) > 0);
    if (staff !== undefined && s.grave < GRAVE.cairn && !held(I.pole)) need.set(staff, 1);
    if (s.stage < MDAUGHTER.complete) for (const id of MDAUGHTER_FINDS) if (count(id) > 0) need.set(id, id === I.rock ? Math.min(CAIRN_ROCKS, count(id)) : 1);
    return need;
}

const JOURNAL: readonly (readonly [stage: number, line: RegExp])[] = [
    [70, /QUEST COMPLETE!/i], [60, /I have convinced the chieftain of the mountain camp that/i], [50, /I have killed the man in the bearsuit/i],
    [40, /I found a man in a bearsuit/i], [30, /I have completed the first two tasks that the spirit/i], [20, /I have been asked to help the spirit/i],
    [10, /has allowed me to look for his lost daughter/i], [0, /I can start this quest by talking to the chieftain/i],
];
/** The stage that the last line of the journal names (mdaughter_journal.rs2). */
export const mdaughterJournalStage = (body: string): number | undefined => {
    const text = journalText(body);
    return JOURNAL.find(([, line]) => line.test(text))?.[0];
};
/** In the camp, on the pool, in the cave and between Rellekka and the camp the script goes on where the account stands. */
export const mdaughterResumeInPlace = (stage: number, here: { x: number; z: number; level: number }): number | undefined =>
    stage > 0 && (inKendalCave(here) || (here.x >= 2620 && here.x <= 2830 && here.z >= 3640 && here.z <= 3712)) ? stage : undefined;
