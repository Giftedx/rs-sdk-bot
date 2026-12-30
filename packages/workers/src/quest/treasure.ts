// Desert Treasure (quests/quest_deserttreasure at the pinned rs-sdk): what the state of the quest says about the work that
// is left. The server transmits its three words (varps 440 to 442), so a new login reads the state from the client.

/** %alternate_spells: 1 with the Ancient Magicks (spellbook.varbit). */
export const SPELLBOOK_VARP = 439;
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

/** The quest items in the bank that the stage still needs. A meal trip banks the whole pack (morytania-prep.ts stockSlayerMeals). */
export function banked(s: TreasureState, held: Counts, stock: Counts): number[] {
    const pot = s.blood >= BLOOD.agreed && s.blood < BLOOD.dessousDead && bestPot(held) === undefined ? bestPot(stock) : undefined;
    const need = [
        ...(s.stage < TREASURE.bandits ? [I.etchings, I.translation] : []), ...(s.fareedDead ? [] : [I.fireKey]),
        ...(s.shadow === SHADOW.agreed ? [I.cross] : []), ...(s.shadow === SHADOW.ring || s.shadow === SHADOW.changed ? [I.ring] : []),
    ];
    return [...need.filter(id => held(id) === 0 && stock(id) > 0), ...(pot === undefined ? [] : [pot])];
}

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
export const WATER_BOLT: GuardianSpell = { comp: 'magic:water_bolt', level: 23, maxHit: 10, key: 562, runes: [[555, 2], [556, 2], [562, 1]] };
/** The first spell that the Magic level of now and the runes allow. */
export const spellFor = (spells: readonly GuardianSpell[], magic: number, held: Counts): GuardianSpell | undefined => spells.find(sp => magic >= sp.level && held(sp.key) > 0);
const GUARDIAN_HP = { fareed: 130, kamil: 130, damis: 90, damisBare: 200, iceTroll: 80 } as const;
/** The ice trolls that open the cave to Kamil (drop tables/scripts/ice_troll.rs2). */
export const ICE_TROLLS = 5;
/** The casts for `hp` hitpoints: 0 to maxHit evenly, one in ten splashes, and a third more for bad luck. */
export const blastCasts = (hp: number, maxHit: number): number => Math.ceil((hp / (maxHit / 2 * 0.9)) * 4 / 3);

export type Guardian = 'fareed' | 'kamil' | 'damis' | 'trolls';
/** The blasts for each guardian that is left. */
export function blastsFor(s: TreasureState): Record<Guardian, number> {
    return {
        damis: (s.shadow < SHADOW.changed ? blastCasts(GUARDIAN_HP.damis, FIRE_BLAST.maxHit) : 0) + (s.shadow < SHADOW.complete ? blastCasts(GUARDIAN_HP.damisBare, FIRE_BLAST.maxHit) : 0),
        kamil: s.kamilDead ? 0 : blastCasts(GUARDIAN_HP.kamil, FIRE_BLAST.maxHit),
        fareed: s.fareedDead ? 0 : blastCasts(GUARDIAN_HP.fareed, WATER_BLAST.maxHit),
        trolls: !s.kamilDead && s.trolls < ICE_TROLLS ? blastCasts((ICE_TROLLS - s.trolls) * GUARDIAN_HP.iceTroll, FIRE_BLAST.maxHit) : 0,
    };
}

/** The death and air runes for the guardians that are left, with the staff of the element in the hand. */
export function runesFor(s: TreasureState): { death: number; air: number } {
    const death = Object.values(blastsFor(s)).reduce((a, b) => a + b, 0);
    return { death, air: 4 * death };
}

/** Other players empty the shelf of death runes. A bolt then takes the place of a blast: the longest fight keeps the blasts, and the trolls get what is left. */
const BLAST_ORDER = ['damis', 'kamil', 'fareed', 'trolls'] as const;
/** The chaos runes for the bolts of each guardian that `deaths` death runes leave without blasts. */
export function boltsFor(s: TreasureState, deaths: number): Record<Guardian, number> {
    const blasts = blastsFor(s), out = { fareed: 0, kamil: 0, damis: 0, trolls: 0 };
    for (const g of BLAST_ORDER) {
        const got = Math.min(deaths, blasts[g]), blast = g === 'fareed' ? WATER_BLAST : FIRE_BLAST, bolt = g === 'fareed' ? WATER_BOLT : FIRE_BOLT;
        deaths -= got;
        out[g] = Math.ceil((blasts[g] - got) * blast.maxHit / bolt.maxHit);
    }
    return out;
}
/** The death runes that stay for the guardians in front of `g` in BLAST_ORDER. */
export function deathsKept(s: TreasureState, g: Guardian): number {
    const blasts = blastsFor(s);
    return BLAST_ORDER.slice(0, BLAST_ORDER.indexOf(g)).reduce((n, k) => n + blasts[k], 0);
}
/** Do the runes last for the guardians and the trolls? The casts hold a third for bad luck, so a fifth less still does. */
export function runesLast(s: TreasureState, deaths: number, chaos: number): boolean {
    return chaos >= 0.8 * Object.values(boltsFor(s, deaths)).reduce((a, b) => a + b, 0);
}

/** The hitpoints that these runes take with fire spells, one cast in ten a splash. An account that calls Damis
 *  without them dies among his hounds. */
export function firePower(deaths: number, chaos: number, airs: number): number {
    const blasts = Math.min(deaths, Math.floor(airs / 4)), bolts = Math.min(chaos, Math.floor((airs - 4 * blasts) / 3));
    return 0.9 * (blasts * FIRE_BLAST.maxHit + bolts * FIRE_BOLT.maxHit) / 2;
}
/** The hitpoints that Damis has left in both of his forms. */
export const damisHp = (s: TreasureState): number => s.shadow >= SHADOW.complete ? 0 : GUARDIAN_HP.damisBare + (s.shadow < SHADOW.changed ? GUARDIAN_HP.damis : 0);

interface FireRunes { deaths: number; chaos: number; airs: number }
/** The runes in stock do for both forms of Damis, with a margin for bad luck. */
export const runesForDamis = (hp: number, r: FireRunes): boolean => firePower(r.deaths, r.chaos, r.airs) >= 1.15 * hp;
/**
 * Buys the runes for Damis: the blasts, and bolts only for the death runes that the shelf lacks. Null when they do. Else the reason for
 * the row, which farms the coins that it names or lets the shelf refill, and plays the quest on from here.
 */
export async function buyRunesForDamis(o: {
    hp: number; spareAirs: number; have: () => FireRunes;
    buy: (held: Record<number, number>) => Promise<{ missing?: number }>;
    wait: (deaths: number) => string | null;
}): Promise<string | null> {
    const casts = blastCasts(o.hp, FIRE_BLAST.maxHit), airs = 4 * casts + o.spareAirs;
    const orders: Record<number, number>[] = [{ 556: airs, 560: casts }, { 556: airs, 562: blastCasts(o.hp, FIRE_BOLT.maxHit) }];
    for (const held of orders) {
        if (runesForDamis(o.hp, o.have())) return null;
        const { missing } = await o.buy(held);
        if (runesForDamis(o.hp, o.have())) return null;
        const r = o.have(), why = `the runes do not last for Damis: ${r.deaths} death, ${r.chaos} chaos, ${r.airs} air`;
        if (missing) return `${why}, missing 995:${missing}`;
        if (held !== orders.at(-1)) continue;
        const wait = o.wait(Math.max(1, casts - r.deaths));
        return wait ? `${why}, ${wait}` : why;
    }
    return null;
}

export const DAMIS_SPAWN = { x: 2740, z: 5089 } as const;
/** The open floor of his hall. No tile there hides the player from Damis and still gives a line for a spell, so the fight is a run. */
export const DAMIS_HALL = { x0: 2734, x1: 2747, z0: 5074, z1: 5094 } as const;
type Tile = { x: number; z: number };
const gap = (a: Tile, b: Tile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
const beside = (a: Tile, b: Tile) => Math.abs(a.x - b.x) + Math.abs(a.z - b.z) <= 1;
/** A step of a foe over open floor: straight at the player, and round to his side from a corner. */
const follow = (a: Tile, b: Tile): Tile => gap(a, b) > 1 ? { x: a.x + Math.sign(b.x - a.x), z: a.z + Math.sign(b.z - a.z) } : beside(a, b) ? a : { x: b.x, z: a.z };
const DIRS = [[0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1]] as const;
/** The worth of a cast, a tick beside the foe, a tile of lead at the end and a running tick; the ticks ahead and the lines kept. */
const KITE = { cast: 6, beside: 6, lead: 0.25, run: 0.05, horizon: 12, beam: 40 };
export type KiteStep = { cast: true } | { cast: false; x: number; z: number; running: boolean };
/**
 * The next order of a caster whom a slower melee foe follows over open floor: a spell from where he stands, or a walk. It plays
 * the coming ticks and keeps the lines with the most spells and the fewest ticks beside the foe. `wait` is the ticks to the next spell.
 */
export function kiteStep(me: Tile, foe: Tile, room: { x0: number; x1: number; z0: number; z1: number }, wait: number, energy: number): KiteStep {
    interface Line { me: Tile; foe: Tile; wait: number; score: number; steps: KiteStep[] }
    const speeds = energy >= 3 ? [1, 2] : [1], run = energy < 50 ? 2 * KITE.run : KITE.run;
    let lines: Line[] = [{ me, foe, wait, score: 0, steps: [] }];
    for (let t = 0; t < KITE.horizon; t++) {
        const next = new Map<string, Line>();
        for (const l of lines) {
            const at = follow(l.foe, l.me), far = gap(l.me, at);
            const add = (to: Tile, ready: number, gain: number, step: KiteStep) => {
                const score = l.score + gain - (beside(l.me, at) || beside(to, at) ? KITE.beside : 0), key = `${to.x},${to.z},${at.x},${at.z},${ready}`;
                if (score > (next.get(key)?.score ?? -Infinity)) next.set(key, { me: to, foe: at, wait: ready, score, steps: l.steps.length < 3 ? [...l.steps, step] : l.steps });
            };
            if (l.wait <= 0 && far >= 1 && far <= 9) add(l.me, 4, KITE.cast, { cast: true });
            add(l.me, l.wait - 1, 0, { cast: false, ...l.me, running: false });
            for (const [dx, dz] of DIRS) for (const speed of speeds) {
                const to = { x: l.me.x + dx * speed, z: l.me.z + dz * speed };
                if (to.x < room.x0 || to.x > room.x1 || to.z < room.z0 || to.z > room.z1) continue;
                add(to, l.wait - 1, speed === 2 ? -run : 0, { cast: false, ...to, running: speed === 2 });
            }
        }
        const worth = (l: Line) => l.score + KITE.lead * Math.min(gap(l.me, l.foe), 6);
        lines = [...next.values()].sort((a, b) => worth(b) - worth(a)).slice(0, KITE.beam);
    }
    // The walk goes on in its line, so that a tick without a new order is not a stand.
    const [first, ...rest] = lines[0]!.steps as [KiteStep, ...KiteStep[]];
    if (first.cast) return first;
    const dx = Math.sign(first.x - me.x), dz = Math.sign(first.z - me.z);
    let end = first;
    for (const s of rest) { if (s.cast || Math.sign(s.x - end.x) !== dx || Math.sign(s.z - end.z) !== dz || s.running !== end.running) break; end = s; }
    return end;
}
/** Entering this zone with the ring on calls him (dt_damis.rs2). */
export const inDamisZone = (x: number, z: number): boolean => x >= 2736 && x <= 2743 && z >= 5088 && z <= 5095;
