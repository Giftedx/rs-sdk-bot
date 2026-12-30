// Roving Elves (vendor/rs-sdk/server/content/scripts/quests/quest_roving): what the journal, the pack and the tile say
// about the work that is left. The server does not transmit %roving_elves_quest, so the stage comes from the journal.
import { journalText } from '../../../core/src/quest-journal';
import { tirannwnArea, pitTop } from './regicide-place';

/** roving.constant. */
export const ROVING = { notStarted: 0, toldIslwyn: 1, offeredHelp: 2, fetchSeed: 3, seedEnchanted: 4, seedPlanted: 5, complete: 6 } as const;
export const ROVING_ITEM = {
    pebble: 294, amulet: 295, key: 298, rope: 954, spade: 952, coins: 995, water: 555, air: 556, earth: 557, law: 563,
    oldSeed: 4205, seed: 4206, bow: 4222, shield: 4233, climbingBoots: 3105,
} as const;
const I = ROVING_ITEM;
/** The quests that Islwyn asks for (roving_islwyn.rs2) and the level of the forest crossings on the way to him. */
export const ROVING_QUESTS: readonly string[] = ['Regicide', 'Waterfall Quest'];
export const ROVING_AGILITY = 56;

/** The stage of the journal text (roving_journal.rs2), or undefined while the window does not show it. */
export function rovingStage(body: string): number | undefined {
    const text = journalText(body), has = (part: string) => text.includes(part);
    if (has('QUEST COMPLETE!')) return ROVING.complete;
    if (has('Planting the seed gave')) return ROVING.seedPlanted;
    if (has('I have now been told I must plant')) return ROVING.seedEnchanted;
    if (has('Eluned told me that I must acquire')) return ROVING.fetchSeed;
    if (has('When I offered to help')) return ROVING.offeredHelp;
    if (has('told me that elven tombs need consecration')) return ROVING.toldIslwyn;
    if (has('I can start this quest') || has('recently used fire pit')) return ROVING.notStarted;
    return undefined;
}

type Tile = { readonly x: number; readonly z: number; readonly level: number };
type Box = readonly [x0: number, x1: number, z0: number, z1: number];
const inBox = (t: Tile, [x0, x1, z0, z1]: Box): boolean => t.level === 0 && t.x >= x0 && t.x <= x1 && t.z >= z0 && t.z <= z1;
export type RovingPlace = 'tirannwn' | 'tomb' | 'raft island' | 'tree island' | 'ledge' | 'falls' | 'key room' | 'raised room' | 'outside';
/** Inner boxes come first: the key room and the raised room lie in the box of the falls. */
const PLACES: readonly (readonly [RovingPlace, Box])[] = [
    ['tomb', [2520, 2560, 9795, 9850]], ['raft island', [2510, 2514, 3476, 3481]], ['tree island', [2512, 2513, 3465, 3475]],
    ['ledge', [2510, 2513, 3462, 3464]], ['raised room', [2598, 2612, 9890, 9920]], ['key room', [2562, 2572, 9894, 9901]],
    ['falls', [2550, 2610, 9855, 9925]], ['tirannwn', [2140, 2392, 3100, 3334]],
];
export function rovingPlace(t: Tile): RovingPlace {
    if (tirannwnArea(t) || pitTop(t)) return 'tirannwn';
    return PLACES.find(([, box]) => inBox(t, box))?.[0] ?? 'outside';
}

/**
 * The Hitpoints at which the quest eats. Two dire wolves of Isafdar and one failed tripwire take 28 with no prayer on, and
 * a bite of cake heals 4. So the walk to its gate, where nothing attacks, fills up with the meals that no fight needs.
 */
export function rovingEatLine(maxHp: number, place: RovingPlace, toElves: boolean, spareHeal: number): number {
    if (toElves && place === 'outside' && spareHeal > 0) return Math.floor(maxHp * 0.8);
    return toElves || place === 'tirannwn' ? Math.floor(maxHp * 0.6) : 45;
}

type Count = (id: number) => number;
/**
 * The teleports that the rest of the quest casts, one for each visit to Tirannwn: `legs` that go on to the tomb or to the
 * falls, and the exit after the gift. The falls end with the barrel, which lands nearer to the gate of Arandar.
 */
export function rovingCasts(stage: number, has: Count, place: RovingPlace): { legs: number; exit: number } {
    const here = place === 'tirannwn' ? 1 : 0;
    if (stage >= ROVING.complete) return { legs: 0, exit: here };
    if (stage <= ROVING.offeredHelp) return { legs: 2, exit: 1 };
    if (stage === ROVING.fetchSeed && !has(I.oldSeed)) return { legs: 1 + here, exit: 1 };
    if (stage === ROVING.fetchSeed || (stage === ROVING.seedEnchanted && !has(I.seed))) return { legs: 1, exit: 1 };
    return { legs: stage === ROVING.seedEnchanted ? here : 0, exit: 1 };
}

/** The landing nearest to the tomb and the falls costs two law runes; Camelot Teleport costs one and about 50 tiles more. */
export type RovingSpell = 'ardougne' | 'camelot' | 'lumbridge';
/**
 * The teleport out of Tirannwn. `later` casts follow and each needs a law rune at least. The exit goes to Lumbridge, where
 * the next quest starts, for one law rune. Undefined without the runes of any: about 250 ticks on foot to the gate of Arandar.
 */
export function rovingSpell(exit: boolean, later: number, laws: number, can: (spell: RovingSpell) => boolean): RovingSpell | undefined {
    if (exit) return (['lumbridge', 'camelot', 'ardougne'] as const).find(can);
    if (can('ardougne') && (laws - 2 >= later || !can('camelot'))) return 'ardougne';
    return can('camelot') ? 'camelot' : undefined;
}

export interface RovingNeed { id: number; count: number }
/** What the pack must hold for the rest of the quest. The tomb gives another amulet, and a crate in the falls another key. */
export function rovingKit(stage: number, has: Count): RovingNeed[] {
    const out: RovingNeed[] = [];
    if (stage < ROVING.fetchSeed || (stage === ROVING.fetchSeed && !has(I.oldSeed)) || (stage < ROVING.seedPlanted && !has(I.amulet))) out.push({ id: I.pebble, count: 1 });
    if (stage < ROVING.seedPlanted) out.push({ id: I.rope, count: 1 }, { id: I.spade, count: 1 });
    return out;
}
/** The runes of Lumbridge, Camelot and Ardougne Teleport, the cheapest exit first. */
const EXITS = [{ law: 1, water: 0, air: 3, earth: 1 }, { law: 1, water: 0, air: 5, earth: 0 }, { law: 2, water: 2, air: 0, earth: 0 }] as const;
/**
 * The runes of the teleports that are left. The air runes also cover a Camelot Teleport for each leg. The exit is the
 * cheapest one that `owned`, the pack and the bank together, has the runes for.
 */
export function rovingRunes(stage: number, has: Count, place: RovingPlace, owned: Count = () => Infinity): RovingNeed[] {
    const { legs, exit } = rovingCasts(stage, has, place);
    const out = EXITS.find(e => owned(I.air) >= e.air && owned(I.earth) >= e.earth && owned(I.water) >= 2 * legs + e.water) ?? EXITS[0];
    return ([['law', 2 * legs], ['water', 2 * legs], ['air', 5 * legs], ['earth', 0]] as const)
        .map(([rune, n]) => ({ id: I[rune] as number, count: n + exit * out[rune] })).filter(r => r.count > 0);
}
/** The law runes that the teleports still need. The router of a trip must not spend them on a shorter way. */
export function rovingLaws(stage: number, has: Count, place: RovingPlace): number {
    const { legs, exit } = rovingCasts(stage, has, place);
    return 2 * legs + exit;
}
export const rovingShort = (kit: readonly RovingNeed[], has: Count): RovingNeed[] =>
    kit.filter(n => has(n.id) < n.count).map(n => ({ id: n.id, count: n.count - has(n.id) }));

/** Worn items that Glarial's tomb takes (quest_waterfall.rs2 waterfall_can_enter_glarials_tomb): amulets, rings and light boots. */
const NECK = 2, RING = 12;
export const tombWorn = (i: { id: number; slot: number }): boolean => i.slot === NECK || i.slot === RING || i.id === I.climbingBoots;

/** The first clearing: Islwyn walks round 2291,3147 and Eluned round 2289,3145 (roving.constant). */
export const ELF_CAMP = { x: 2290, z: 3146 };
/** The elves stay this long in a clearing, then as long in the other one (roving_camps.rs2). */
export const CAMP_TICKS = 500;
/** The bot needs the elves for this long after it meets them. */
const TALK_TICKS = 20;
/** A login is some ticks early or late against the wait that the script asked for. */
const DRIFT = 6;
/**
 * Where the elves are in their two stays, from what the bot saw. The map clock of the server is not sent, so each sight at
 * a tick of the run leaves the phases that agree with it. After a sight of an empty clearing with nothing else known, the
 * best wait is a stay less TALK_TICKS: it meets them about 19 times in 20.
 */
export class ElfPhase {
    private open: number[] = Array.from({ length: 2 * CAMP_TICKS }, (_, i) => i);
    private static at(phase: number, tick: number): boolean {
        return (((phase + Math.round(tick)) % (2 * CAMP_TICKS)) + 2 * CAMP_TICKS) % (2 * CAMP_TICKS) < CAMP_TICKS;
    }
    /** They stood in the first clearing at this tick of the run, or they did not. */
    see(tick: number, here: boolean): void {
        const left = this.open.filter(p => ElfPhase.at(p, tick) === here || ElfPhase.at(p, tick - DRIFT) === here || ElfPhase.at(p, tick + DRIFT) === here);
        // No phase agrees after a restart of the server: only the last sight counts.
        this.open = left.length ? left : Array.from({ length: 2 * CAMP_TICKS }, (_, i) => i).filter(p => ElfPhase.at(p, tick) === here);
    }
    /** The least wait from this tick with the best chance to meet them for a whole talk. */
    wait(tick: number): number {
        let best = 0, most = -1;
        for (let w = 0; w <= 2 * CAMP_TICKS; w++) {
            const n = this.open.filter(p => ElfPhase.at(p, tick + w) && ElfPhase.at(p, tick + w + TALK_TICKS)).length;
            if (n > most) { most = n; best = w; }
        }
        return best;
    }
}
