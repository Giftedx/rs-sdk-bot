// Desert Treasure (quests/quest_deserttreasure at the pinned rs-sdk): what the state of the quest says about the work that
// is left. The server transmits its three words (varps 440 to 442), so a new login reads the state from the client.

export const TREASURE_VARPS = { main: 440, bits: 441, bits2: 442 } as const;

/** quest_deserttreasure.constant, %deserttreasure. */
export const TREASURE = {
    notStarted: 0, etchings: 1, shown: 2, translated: 3, translation: 4, partner: 5, bandits: 6, drink: 7, heard: 8,
    ingredients: 9, mirrors: 10, hunting: 11, allDiamonds: 12, pyramidOpen: 13, azzanadra: 14, complete: 15,
} as const;
export const ICE = { treat: 1, agreed: 2, kamilDead: 3, parentsFree: 4, complete: 5 } as const;
export const BLOOD = { agreed: 1, told: 2, dessousDead: 3, complete: 4 } as const;
export const SHADOW = { heard: 1, agreed: 2, ring: 3, changed: 4, complete: 5 } as const;

export const TREASURE_ITEM = {
    coins: 995, magicLogs: 1513, magicLogsNote: 1514, steel: 2353, steelNote: 2354, glass: 1775, glassNote: 1776, bones: 526, bonesNote: 527,
    ashes: 592, ashesNote: 593, charcoal: 973, charcoalNote: 974, bloodRune: 565, deathRune: 560, airRune: 556, waterRune: 555, fireRune: 554, earthRune: 557, lawRune: 563,
    etchings: 4654, translation: 4655, brew: 4627, tinderbox: 590, gasMask: 1506, faceMask: 4164, staffFire: 1387, staffWater: 1383,
    fireKey: 4656, ring: 4657, cross: 4674, lockpick: 1523, silverBar: 2355, garlic: 1550, garlicPowder: 4668, spice: 2007, pestle: 233,
    spikedBoots: 3107, climbingBoots: 3105, ironBar: 2351, superRestore: 3024, chocolateCake: 1897, applePie: 2323, cake: 1891, shantayPass: 1854,
    bloodDiamond: 4670, iceDiamond: 4671, smokeDiamond: 4672, shadowDiamond: 4673,
} as const;
const I = TREASURE_ITEM;

export type Counts = (id: number) => number;
export type Diamond = 'smoke' | 'shadow' | 'ice' | 'blood';

/** The obelisks round the pyramid (dt_pyramid.rs2). Each takes its own diamond as soon as it is won. */
export const OBELISKS: Readonly<Record<Diamond, { diamond: number; id: number; x: number; z: number }>> = {
    smoke: { diamond: I.smokeDiamond, id: 6485, x: 3244, z: 2909 },
    ice: { diamond: I.iceDiamond, id: 6488, x: 3244, z: 2885 },
    shadow: { diamond: I.shadowDiamond, id: 6491, x: 3220, z: 2885 },
    blood: { diamond: I.bloodDiamond, id: 6482, x: 3220, z: 2909 },
};
const DIAMONDS = Object.keys(OBELISKS) as Diamond[];

const bits = (word: number, from: number, to = from): number => (word >>> from) & (2 ** (to - from + 1) - 1);
const bit = (word: number, n: number): boolean => bits(word, n) === 1;

export interface TreasureState {
    stage: number;
    placed: Record<Diamond, boolean>;
    given: { magicLogs: number; steel: number; glass: number; bones: number; ashes: number; charcoal: number; bloodRune: number };
    torches: boolean[]; chestKey: boolean; gateOpen: boolean; fareedDead: boolean;
    gateTalk: boolean; ice: number; kamilDead: boolean; trolls: number; dadFree: boolean; mumFree: boolean;
    blood: number; shadow: number; crossChestOpen: boolean; strangerDead: boolean; wellWarned: boolean;
}

/** The three words of quest_deserttreasure.varbit. */
export function readTreasure(main: number, a: number, b: number): TreasureState {
    return {
        stage: bits(main, 0, 14),
        placed: { smoke: bit(main, 15), shadow: bit(main, 16), ice: bit(main, 17), blood: bit(main, 18) },
        given: { magicLogs: bits(a, 6, 17), steel: bits(a, 18, 23), glass: bits(a, 24, 29), bones: bits(a, 30), ashes: bits(a, 31), charcoal: bits(b, 0), bloodRune: bits(b, 1) },
        torches: [1, 2, 3, 4].map(n => bit(a, n)), chestKey: bit(a, 5), gateOpen: bit(b, 31), fareedDead: bit(b, 9),
        gateTalk: bit(a, 0), ice: bits(b, 19, 23), kamilDead: bit(b, 10), trolls: bits(b, 11, 15), dadFree: bit(b, 17), mumFree: bit(b, 18),
        blood: bits(b, 3, 6), shadow: bits(b, 24, 28), crossChestOpen: bit(b, 29), strangerDead: bit(b, 8), wellWarned: bit(b, 7),
    };
}

/** What Eblis still wants (dt_eblis.rs2 dt_eblis_needs). He takes notes too. */
export function ingredientsLeft(s: TreasureState): { id: number; cert: number; count: number }[] {
    const g = s.given;
    return [
        { id: I.magicLogs, cert: I.magicLogsNote, count: 12 - g.magicLogs }, { id: I.steel, cert: I.steelNote, count: 6 - g.steel },
        { id: I.glass, cert: I.glassNote, count: 6 - g.glass }, { id: I.bones, cert: I.bonesNote, count: 1 - g.bones },
        { id: I.ashes, cert: I.ashesNote, count: 1 - g.ashes }, { id: I.charcoal, cert: I.charcoalNote, count: 1 - g.charcoal },
        { id: I.bloodRune, cert: I.bloodRune, count: 1 - g.bloodRune },
    ].filter(n => n.count > 0);
}

export const diamondsHeld = (owned: Counts): Diamond[] => DIAMONDS.filter(d => owned(OBELISKS[d].diamond) > 0);

export type Leg = 'start' | 'smoke' | 'rasool' | 'ice' | 'blood' | 'chest' | 'ring' | 'damis' | 'place' | 'pyramid' | 'done';

/**
 * The next part of the quest. `owned` counts the pack and the bank. The well stands beside the Bandit Camp, so smoke comes
 * first. Rasool names the chest of the camp, so he comes before the trip that opens it, and that trip also takes the
 * diamonds of ice and blood to their obelisks. A diamond that is won, not placed and not owned is fetched again: the
 * server gives it back where it was won.
 */
export function nextLeg(s: TreasureState, owned: Counts): Leg {
    if (s.stage >= TREASURE.complete) return 'done';
    if (s.stage >= TREASURE.pyramidOpen) return 'pyramid';
    if (s.stage < TREASURE.hunting) return 'start';
    const open = (d: Diamond) => !s.placed[d];
    const lost = (d: Diamond) => open(d) && owned(OBELISKS[d].diamond) === 0;
    if (lost('smoke')) return 'smoke';
    if (open('smoke') && s.shadow < SHADOW.complete) return 'place';
    if (s.shadow < SHADOW.agreed) return 'rasool';
    if (lost('ice')) return 'ice';
    if (lost('blood')) return 'blood';
    if (s.shadow === SHADOW.agreed && owned(I.cross) === 0) return 'chest';
    if (s.shadow < SHADOW.complete) {
        if (open('ice') || open('blood')) return 'place';
        return s.shadow === SHADOW.agreed || owned(I.ring) === 0 ? 'ring' : 'damis';
    }
    return lost('shadow') ? 'damis' : 'place';
}

/** The silver pots, by what is in them (quest_deserttreasure.obj). */
const POTS: Readonly<Record<number, { blessed: boolean; blood: boolean; garlic: boolean; spice: boolean }>> = Object.fromEntries(
    [[4658, ''], [4660, 'b'], [4662, 'bg'], [4664, 'bgs'], [4666, 'bs']].flatMap(([id, has]) => [false, true].map(blessed =>
        [Number(id) + (blessed ? 1 : 0), { blessed, blood: String(has).includes('b'), garlic: String(has).includes('g'), spice: String(has).includes('s') }])));
export const POT_IDS: readonly number[] = Object.keys(POTS).map(Number);

export type PotStep = 'bar' | 'make' | 'bless' | 'blood' | 'garlic' | 'spice' | 'pour';
/** The pot that is nearest to done. */
export function bestPot(held: Counts): number | undefined {
    const rank = (id: number) => { const p = POTS[id]!; return Number(p.blessed) * 4 + Number(p.blood) * 2 + Number(p.garlic) + Number(p.spice); };
    return POT_IDS.filter(id => held(id) > 0).sort((a, b) => rank(b) - rank(a))[0];
}
/** What the pot for the grave still needs. Any other pot raises a Dessous that nobody can kill (dt_dessous.rs2). */
export function potStep(held: Counts): PotStep {
    const pot = bestPot(held);
    if (pot === undefined) return held(I.silverBar) > 0 ? 'make' : 'bar';
    const p = POTS[pot]!;
    return !p.blessed ? 'bless' : !p.blood ? 'blood' : !p.garlic ? 'garlic' : !p.spice ? 'spice' : 'pour';
}

/** Fareed takes only water spells, Kamil only fire spells (dt_fareed.rs2, dt_kamil.rs2). None of the four has a Magic level. */
/** `key` is the rune that no staff gives: a cast shows in its count. */
export interface GuardianSpell { comp: string; level: number; maxHit: number; key: number; runes: readonly (readonly [number, number])[] }
export const WATER_BLAST: GuardianSpell = { comp: 'magic:water_blast', level: 47, maxHit: 14, key: 560, runes: [[555, 3], [556, 3], [560, 1]] };
export const FIRE_BLAST: GuardianSpell = { comp: 'magic:fire_blast', level: 59, maxHit: 16, key: 560, runes: [[554, 5], [556, 4], [560, 1]] };
/** For the ice, whose cold takes a level of Magic in ten ticks: it goes on where Fire Blast ends. */
export const FIRE_BOLT: GuardianSpell = { comp: 'magic:fire_bolt', level: 35, maxHit: 12, key: 562, runes: [[554, 4], [556, 3], [562, 1]] };
export const FIRE_BOLT_CHAOS = 30;
/** The first spell that the Magic level of now and the runes allow. */
export const spellFor = (spells: readonly GuardianSpell[], magic: number, held: Counts): GuardianSpell | undefined => spells.find(sp => magic >= sp.level && held(sp.key) > 0);
const GUARDIAN_HP = { fareed: 130, kamil: 130, damis: 90, damisBare: 200, iceTroll: 80 } as const;
/** The ice trolls that open the cave to Kamil (drop tables/scripts/ice_troll.rs2). */
export const ICE_TROLLS = 5;
/** The casts for `hp` hitpoints: 0 to maxHit evenly, one in ten splashes, and a third more for bad luck. */
export const blastCasts = (hp: number, maxHit: number): number => Math.ceil((hp / (maxHit / 2 * 0.9)) * 4 / 3);

/** The death and air runes for the guardians that are left, with the staff of the element in the hand. */
export function runesFor(s: TreasureState): { death: number; air: number } {
    let death = 0;
    if (!s.fareedDead) death += blastCasts(GUARDIAN_HP.fareed, WATER_BLAST.maxHit);
    if (!s.kamilDead) death += blastCasts(GUARDIAN_HP.kamil, FIRE_BLAST.maxHit);
    if (!s.kamilDead && s.trolls < ICE_TROLLS) death += blastCasts((ICE_TROLLS - s.trolls) * GUARDIAN_HP.iceTroll, FIRE_BLAST.maxHit);
    if (s.shadow < SHADOW.changed) death += blastCasts(GUARDIAN_HP.damis, FIRE_BLAST.maxHit);
    if (s.shadow < SHADOW.complete) death += blastCasts(GUARDIAN_HP.damisBare, FIRE_BLAST.maxHit);
    return { death, air: 4 * death };
}

export const DAMIS_SPAWN = { x: 2740, z: 5089 } as const;
/** The open floor of his hall. No tile there hides the player from Damis and still gives a line for a spell, so the fight is a run. */
export const DAMIS_HALL = { x0: 2734, x1: 2747, z0: 5074, z1: 5094 } as const;
type Tile = { x: number; z: number };
const gap = (a: Tile, b: Tile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
const step = (a: Tile, b: Tile, n = 1): Tile => {
    let { x, z } = a;
    for (let i = 0; i < n; i++) { x += Math.sign(b.x - x); z += Math.sign(b.z - z); }
    return { x, z };
};
const follow = (a: Tile, b: Tile) => gap(a, b) <= 1 ? a : step(a, b);
/** A walk of `ticks` to `to` with a foe that follows one tile a tick: where both stand then, and the least and the last gap. */
const chased = (me: Tile, foe: Tile, to: Tile, speed: number, ticks: number) => {
    let least = 99;
    for (let i = 0; i < ticks; i++) { foe = follow(foe, me); least = Math.min(least, gap(me, foe)); me = step(me, to, speed); }
    const last = gap(me, foe);
    return { me, foe, lead: Math.min(last, 7) + 3 * Math.min(least, 2) };
};
/**
 * The next tile of a caster whom a slower melee foe follows over open floor. It holds the widest lead for the next spell, `ticks`
 * from now, and for the one after it, and it runs only where a walk loses the lead: a walk gives the energy back.
 */
export function kiteMove(me: Tile, foe: Tile, room: { x0: number; x1: number; z0: number; z1: number }, ticks: number, energy: number): { x: number; z: number; running: boolean } {
    const tiles: Tile[] = [];
    for (let x = room.x0; x <= room.x1; x++) for (let z = room.z0; z <= room.z1; z++) if ((x + z) % 2 === 0) tiles.push({ x, z });
    const cost = energy < 40 ? 1.2 : 0.6, speeds = energy >= 3 ? [1, 2] : [1];
    const first = tiles.flatMap(to => speeds.map(speed => ({ to, speed, r: chased(me, foe, to, speed, Math.max(1, ticks)) })))
        .map(o => ({ ...o, score: o.r.lead - (o.speed === 2 ? cost : 0) })).sort((a, b) => b.score - a.score).slice(0, 16);
    const later = (r: ReturnType<typeof chased>) => {
        const at = follow(follow(r.foe, r.me), r.me);
        return Math.max(...tiles.map(to => chased(r.me, at, to, speeds.at(-1)!, 4).lead));
    };
    const best = first.map(o => ({ ...o, total: o.score + later(o.r) })).sort((a, b) => b.total - a.total)[0]!;
    return { ...best.to, running: best.speed === 2 };
}
/** The server lets no spell pass another body (GameMap.ts isApproached). It walks the caster on, and that is a step to the foe. */
export function bodyBetween(me: Tile, foe: Tile, others: readonly Tile[]): boolean {
    const long = gap(me, foe), dx = foe.x - me.x, dz = foe.z - me.z;
    return others.some(o => {
        const ox = o.x - me.x, oz = o.z - me.z, along = Math.max(Math.abs(ox), Math.abs(oz));
        return along > 0 && along < long && Math.abs(ox - dx * along / long) < 1 && Math.abs(oz - dz * along / long) < 1;
    });
}
/** Entering this zone with the ring on calls him (dt_damis.rs2). */
export const inDamisZone = (x: number, z: number): boolean => x >= 2736 && x <= 2743 && z >= 5088 && z <= 5095;
