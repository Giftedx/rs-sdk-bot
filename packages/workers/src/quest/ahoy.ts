// Ghosts Ahoy (quests/quest_ghostsahoy at the pinned rs-sdk): what the state of the quest says about the work that is left.
// The server transmits %ahoy_varbits_1 (varp 408), %ahoy_varbits_2 (409) and the two words of the Rune-Draw board (412, 413),
// so the numbers come from the client and a new login goes on from them.

import { journalText } from '../../../core/src/quest-journal';

export const AHOY_VARP = 408;
export const AHOY_FLAG_VARP = 409;
export const RUNEDRAW_VARPS = [412, 413] as const;

/** %ahoy_questvar (quest_ghostsahoy.constant). */
export const AHOY = {
    notStarted: 0, started: 1, refused: 2, findCrone: 3, gather: 4, itemsGiven: 5, enchanted: 6, commanded: 7, complete: 8,
} as const;
export const TEA = { asked: 1, cup: 2, drunk: 3 } as const;
export const BOAT = { given: 1, swapped: 2, chestOpened: 3 } as const;
/** One more for each game won after the first was played. */
export const BOW = { asked: 1, firstGame: 2, owes100: 6, signed: 7, traded: 8 } as const;
/** %ahoy_signaturecounter: one more for each signature. */
export const PETITION = { given: 1, full: 11, burnt: 31 } as const;

export const AHOY_ITEM = {
    coins: 995, amulet: 552, amuletEnchanted: 4250, tokens: 4278,
    bowlWater: 1921, nettles: 4241, nettleWater: 4237, tea: 4239, teaMilky: 4240, milk: 1927, cup: 4244, cupTea: 4245, cupMilky: 4246,
    gloves: 1059, logs: 1511, tinderbox: 590,
    silk: 950, needle: 1733, thread: 1734, knife: 946, boat: 4253, boatFlag: 4254,
    red: 1763, yellow: 1765, blue: 1767, orange: 1769, green: 1771, purple: 1773,
    chestKey: 4273, scrap1: 4274, scrap2: 4275, scrap3: 4276, map: 4277, spade: 952, book: 4248,
    bow: 845, bowSigned: 4236, manual: 4249,
    sheet: 4284, sheetGreen: 4285, slime: 4286, bucket: 1925, petition: 4283, boneKey: 4272, robes: 4247,
    ectophial: 4251,
} as const;
const I = AHOY_ITEM;
/** The items that the quest gives. A bank stop keeps them, and takes out one that lies in the bank. */
export const AHOY_FINDS: readonly number[] = [
    I.nettles, I.nettleWater, I.tea, I.teaMilky, I.cup, I.cupTea, I.cupMilky, I.boat, I.boatFlag, I.chestKey, I.scrap1, I.scrap2, I.scrap3,
    I.map, I.book, I.bowSigned, I.manual, I.sheetGreen, I.petition, I.boneKey, I.robes, I.amuletEnchanted,
];

export type Counts = (id: number) => number;
type Flag = readonly [top: number, bottom: number, skull: number];
export const FLAG_PARTS = [/^top half$/i, /^bottom half$/i, /^skull emblem$/i] as const;

export interface AhoyState {
    stage: number; signatures: number; tea: number; bow: number; boat: number;
    tokensWaiting: number; doorUnlocked: boolean; lobsterKilled: boolean;
    given: { manual: boolean; robes: boolean; book: boolean };
    wreck: Flag; own: Flag;
}

const bits = (word: number, from: number, size: number): number => (word >>> from) & ((1 << size) - 1);

/** quest_ghostsahoy.varbit. */
export function ahoyState(one: number, two: number): AhoyState {
    const flag = (from: number): Flag => [bits(two, from, 3), bits(two, from + 3, 3), bits(two, from + 6, 3)];
    return {
        tokensWaiting: bits(one, 0, 6), given: { manual: bits(one, 7, 1) === 1, robes: bits(one, 8, 1) === 1, book: bits(one, 9, 1) === 1 },
        signatures: bits(one, 10, 5), tea: bits(one, 17, 2), bow: bits(one, 19, 4), doorUnlocked: bits(one, 23, 1) === 1,
        boat: bits(one, 24, 2), lobsterKilled: bits(one, 26, 1) === 1, stage: bits(one, 28, 4),
        wreck: flag(10), own: flag(19),
    };
}

/** in_port_phasmatys: inside the two barriers. Velorina's house stands north of the north barrier's line. */
export function inPhasmatys(p: { x: number; z: number }): boolean {
    if (p.x < 3653 || p.x > 3722 || p.z < 3452) return false;
    return p.z <= 3507 || (p.x >= 3669 && p.x <= 3680 && p.z <= 3514);
}
export const onDragontooth = (p: { x: number; z: number }): boolean => p.x >= 3776 && p.x <= 3839 && p.z >= 3520 && p.z <= 3583;

const MIXED = [I.orange, I.green, I.purple] as const;
/** The dye of each flag colour, and the two dyes that make a mixed one (dye_cape.rs2). White is the flag without dye. */
export const FLAG_DYE: Readonly<Record<number, { dye: number; mix?: readonly [number, number] }>> = {
    1: { dye: I.red }, 2: { dye: I.yellow }, 3: { dye: I.blue },
    4: { dye: I.orange, mix: [I.red, I.yellow] }, 5: { dye: I.purple, mix: [I.red, I.blue] }, 6: { dye: I.green, mix: [I.yellow, I.blue] },
};
/** The parts of the flag that still want a dye. A flag that is sewn on is white; `sewn` says that the boat has its own flag. */
export function dyesLeft(s: AhoyState, sewn: boolean): { part: number; colour: number }[] {
    return s.wreck.map((colour, part) => ({ part, colour })).filter(p => p.colour !== 0 && !(sewn && s.own[p.part] === p.colour));
}
/** The primary dyes for the rest of the flag. Nobody knows the colours before the quest starts, so then the kit covers each flag. */
export function dyeKit(s: AhoyState, held: Counts): Map<number, number> {
    const out = new Map<number, number>();
    const add = (id: number) => out.set(id, (out.get(id) ?? 0) + 1);
    if (s.stage === AHOY.notStarted) return new Map([[I.red, 3], [I.yellow, 3], [I.blue, 3]]);
    if (s.boat >= BOAT.swapped) return out;
    const mixed = new Map<number, number>();
    for (const { colour } of dyesLeft(s, held(I.boatFlag) > 0)) {
        const { dye, mix } = FLAG_DYE[colour]!;
        const used = mixed.get(dye) ?? 0;
        if (mix && held(dye) > used) mixed.set(dye, used + 1);
        else for (const id of mix ?? [dye]) add(id);
    }
    return out;
}

/** The mixed dyes of the account that the rest of the flag takes. A bank stop keeps them: dyeKit asks for no primary dyes in their place. */
export function mixedDyes(s: AhoyState, owned: Counts): { id: number; amount: number }[] {
    if (s.stage === AHOY.notStarted || s.boat >= BOAT.swapped) return [];
    const colours = dyesLeft(s, owned(I.boatFlag) > 0).map(p => FLAG_DYE[p.colour]!.dye);
    return MIXED.map(id => ({ id, amount: Math.min(owned(id), colours.filter(dye => dye === id).length) })).filter(r => r.amount > 0);
}

const scraps = [I.scrap1, I.scrap2, I.scrap3] as const;
export const bookDone = (s: AhoyState, held: Counts): boolean => s.stage > AHOY.gather || s.given.book || held(I.book) > 0;
export const manualDone = (s: AhoyState, held: Counts): boolean => s.stage > AHOY.gather || s.given.manual || held(I.manual) > 0;
export const robesDone = (s: AhoyState, held: Counts): boolean => s.stage > AHOY.gather || s.given.robes || held(I.robes) > 0;
export const signaturesLeft = (s: AhoyState): number => s.signatures === PETITION.burnt ? 0 : PETITION.full - Math.max(PETITION.given, s.signatures);

export const TOLL = 2, FARE = 25;
/** Tokens for the tolls that are left and for the boat. The signatures may not touch them. */
export function tokensReserved(s: AhoyState, held: Counts, inTown: boolean): number {
    if (s.stage >= AHOY.itemsGiven) return 0;
    const boat = bookDone(s, held) ? 0 : FARE;
    // Each talk with Velorina before the crone, and one more visit for the errands of the town.
    const visits = s.stage === AHOY.notStarted ? 3 : s.stage <= AHOY.refused ? 2 : 1;
    const errands = s.stage < AHOY.gather || !manualDone(s, held) || boat > 0 || (!robesDone(s, held) && signaturesLeft(s) > 0);
    return TOLL * Math.max(0, (errands ? visits : 0) - (inTown ? 1 : 0)) + boat;
}
/** Three of ten ghosts ask 1 to 3 tokens for a signature and four sign for nothing, so a signature costs 0.86 on average. */
export function tokensWanted(s: AhoyState, held: Counts, inTown: boolean): number {
    const signatures = s.stage > AHOY.gather || robesDone(s, held) ? 0 : signaturesLeft(s);
    return tokensReserved(s, held, inTown) + Math.ceil(signatures * 0.9);
}
export const TOKENS_PER_WORSHIP = 5;
export const worshipsWanted = (s: AhoyState, held: Counts, inTown: boolean): number =>
    Math.ceil(Math.max(0, tokensWanted(s, held, inTown) - held(I.tokens) - s.tokensWaiting) / TOKENS_PER_WORSHIP);

type Tile = { x: number; z: number };
/** The nearest tile within three steps that holds none of `taken`. */
export function freeTile(from: Tile, taken: readonly Tile[]): Tile | undefined {
    const out: Tile[] = [];
    for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) out.push({ x: from.x + dx, z: from.z + dz });
    const steps = (t: Tile) => Math.max(Math.abs(t.x - from.x), Math.abs(t.z - from.z));
    return out.filter(t => !taken.some(l => l.x === t.x && l.z === t.z)).sort((a, b) => steps(a) - steps(b))[0];
}

/** The worships of one way down to the pool. A second way costs about 110 ticks, more than the asks that the tokens of the last
 *  worships save, so the buckets limit them while the tolls and the boat are paid. `spare`: one bucket of slime is for the
 *  bedsheet. `shop`: the two buckets of the general store in Canifis make one way enough. */
export function tokenLoad(s: AhoyState, held: Counts, buckets: number, spare: boolean, shopBuckets = 0): { worships: number; shop: boolean } {
    const want = worshipsWanted(s, held, false);
    const least = Math.min(want, Math.ceil(Math.max(0, tokensReserved(s, held, false) - held(I.tokens) - s.tokensWaiting) / TOKENS_PER_WORSHIP));
    const room = buckets - (spare ? 1 : 0);
    if (room >= least) return { worships: Math.min(want, room), shop: false };
    return room + shopBuckets >= least ? { worships: Math.min(want, room + shopBuckets), shop: true } : { worships: want, shop: false };
}

/** Four wins at 25 coins a game. Half of the games are won (runeDrawPlan), so 24 games give four wins all but once in 7,000 times. */
export const GAME_COINS = 25, KIT_GAMES = 6;
/** The part of the coins that pays 16 of the 24 games. */
const SURE_PART = 2 / 3;
/** The coins for the games that the bow still needs. */
export const gameCoins = (s: AhoyState): number => Math.max(0, BOW.owes100 - Math.max(BOW.firstGame, s.bow)) * KIT_GAMES * GAME_COINS;

export interface KitNeed { key: string; id: number; count: number }
/** The items from outside the quest that the rest of it uses and that the pack does not hold. */
export function ahoyKit(s: AhoyState, held: Counts): KitNeed[] {
    const out: KitNeed[] = [];
    const add = (key: string, id: number, count = 1) => { if (count > held(id)) out.push({ key, id, count }); };
    if (s.stage >= AHOY.complete) return out;
    if (!held(I.amuletEnchanted)) add('amulet', I.amulet);
    if (s.stage < AHOY.gather && !held(I.cupMilky)) {
        const tea = held(I.tea) + held(I.teaMilky) + held(I.cupTea) > 0;
        if (!tea) {
            if (!held(I.nettleWater)) {
                add('bowl', I.bowlWater);
                if (!held(I.nettles)) add('gloves', I.gloves);
            }
            add('logs', I.logs);
            add('tinderbox', I.tinderbox);
        }
        if (!held(I.teaMilky)) add('milk', I.milk);
    }
    if (s.stage >= AHOY.itemsGiven) return out;
    const needsMap = !bookDone(s, held) && !held(I.map);
    if (needsMap && s.boat < BOAT.swapped) {
        if (!held(I.boatFlag)) for (const id of [I.silk, I.needle, I.thread, I.knife]) add('flag', id);
        for (const [id, count] of dyeKit(s, held)) add('dye', id, count);
    }
    if (!bookDone(s, held)) add('spade', I.spade);
    if (!manualDone(s, held) && !held(I.bowSigned)) {
        add('bow', I.bow);
        // Coins for 16 games are enough 99 times of 100, so they start no trip to a bank. A bank stop takes the full purse.
        const full = gameCoins(s);
        if (held(I.coins) < full * SURE_PART) add('coins', I.coins, full);
    }
    // The bedsheet wants a bucket of slime. The empty bucket of the milk fetches it from the pool below the temple.
    if (!robesDone(s, held) && signaturesLeft(s) > 0 && !held(I.sheetGreen) && !held(I.slime) && !held(I.milk) && !out.some(n => n.key === 'milk')) add('bucket', I.bucket);
    return out;
}

/** Every id that a kit can hold. The sweep starts from the kit of a quest that is not started, and ahoyNeeds cuts it. */
const KIT_IDS: ReadonlySet<number> = new Set(ahoyKit(ahoyState(0, 0), () => 0).map(n => n.id).concat(I.bucket));
/** The need of the sweep: `base` without the kit of a new quest, with the kit for the state of the quest and the finds that the account owns.
 *  `vars`: the varps that the client has. `owned`: the pack, the worn items and, when the sweep has read it, the bank. */
export function ahoyNeeds(base: ReadonlyMap<number, number>, vars: ArrayLike<number> | undefined, owned: readonly { id: number; count: number }[]): Map<number, number> {
    const need = new Map([...base].filter(([id]) => !KIT_IDS.has(id)));
    const count: Counts = id => owned.reduce((n, i) => n + (i.id === id ? i.count : 0), 0);
    const finds = [...AHOY_FINDS, ...MIXED, I.slime];
    const held: Counts = id => finds.includes(id) ? count(id) : 0;
    const s = ahoyState(vars?.[AHOY_VARP] ?? 0, vars?.[AHOY_FLAG_VARP] ?? 0);
    // The worn kit of the sweep puts an owned amulet on.
    for (const n of ahoyKit(s, held)) if (n.key !== 'amulet' || !count(I.amulet)) need.set(n.id, n.key === 'coins' ? Math.min(n.count, Math.max(n.count * SURE_PART, count(I.coins))) : n.count);
    if (s.stage < AHOY.complete) for (const id of finds) if (count(id) > 0) need.set(id, 1);
    return need;
}

const JOURNAL: readonly (readonly [stage: number, line: RegExp])[] = [
    [8, /I have told Velorina that Necrovarus has been/i], [7, /I have commanded Necrovarus to remove his ban/i],
    [6, /used the items I brought her to perform the enchantment/i], [5, /I brought the old woman the Book of Haricanto/i],
    [4, /I found the old woman, who told me of an enchantment/i], [3, /Velorina was crestfallen/i],
    [2, /I pleaded with Necrovarus, to no avail/i], [1, /I have spoken with Velorina, who has told me/i], [0, /To start this quest I need to speak to Velorina/i],
];
/** The stage that the last finished line of the journal names (ahoy_journal.rs2). */
export const ahoyJournalStage = (body: string): number | undefined => {
    const text = journalText(body);
    return JOURNAL.find(([, line]) => line.test(text))?.[0];
};
/** East of the Haunted Woods and on Dragontooth Island the script goes on where the account stands: a bank stop there is its own choice.
 *  Before the crone has her tea the kit comes first: without the silk of the flag the sweep has not fetched it. */
export const ahoyResumeInPlace = (stage: number, here: { x: number; z: number; level: number }, held: Counts): number | undefined =>
    stage <= AHOY.findCrone && !held(I.silk) ? undefined : onDragontooth(here) || inPhasmatys(here) || (here.x >= 3590 && here.x <= 3722 && here.z >= 3452 && here.z <= 3568) ? stage : undefined;

export type AhoyMove =
    | 'velorina' | 'necrovarus' | 'tea' | 'crone' | 'crone-boat' | 'flag' | 'lobster' | 'old-man' | 'captain' | 'rocks' | 'join'
    | 'slime' | 'petition' | 'ak-haranu' | 'sheet' | 'dip' | 'robin' | 'island' | 'dig' | 'sail-back' | 'signatures' | 'key' | 'door' | 'coffin' | 'done';

/** The next errand. Each group stands in walking order: the wreck, the rocks behind it, the town from the inn to the harbour, the temple. */
export function ahoyMove(s: AhoyState, held: Counts, at: { x: number; z: number }): AhoyMove {
    if (s.stage >= AHOY.complete) return 'done';
    if (s.stage === AHOY.notStarted || s.stage === AHOY.refused || s.stage === AHOY.commanded) return 'velorina';
    if (s.stage === AHOY.started) return 'necrovarus';
    if (s.stage === AHOY.findCrone) return held(I.cupMilky) + held(I.tea) + held(I.teaMilky) + held(I.cupTea) > 0 ? 'crone' : 'tea';
    if (s.stage === AHOY.itemsGiven) return 'crone';
    if (s.stage === AHOY.enchanted) return held(I.amuletEnchanted) > 0 ? 'necrovarus' : 'crone';
    if (!bookDone(s, held)) {
        if (onDragontooth(at) && held(I.map)) return 'dig';
        if (!held(I.map)) {
            if (scraps.every(id => held(id) > 0)) return 'join';
            if (!held(I.scrap1) && s.boat < BOAT.swapped) {
                if (!held(I.boat) && !held(I.boatFlag)) return 'crone-boat';
                if (!held(I.boatFlag) || dyesLeft(s, true).length) return 'flag';
            }
            if (!held(I.scrap2)) return 'lobster';
            if (!held(I.scrap1)) return s.boat < BOAT.swapped || (s.boat === BOAT.swapped && !held(I.chestKey)) ? 'old-man' : 'captain';
            return 'rocks';
        }
    }
    if (onDragontooth(at)) return 'sail-back';
    const robes = robesDone(s, held);
    const signing = !robes && signaturesLeft(s) > 0;
    // The pool lies outside the town, so the slime comes before the toll.
    const slimeless = signing && !held(I.sheetGreen) && !held(I.slime);
    if (slimeless && !inPhasmatys(at)) return 'slime';
    if (signing && (s.signatures < PETITION.given || !held(I.petition))) return 'petition';
    if (!manualDone(s, held) && (s.bow < BOW.asked || held(I.bowSigned) > 0 || s.bow >= BOW.traded)) return 'ak-haranu';
    if (signing && !held(I.sheetGreen)) return !held(I.sheet) ? 'sheet' : slimeless ? 'slime' : 'dip';
    if (!manualDone(s, held)) return 'robin';
    if (!bookDone(s, held)) return 'island';
    if (signing) return 'signatures';
    if (!robes) return s.doorUnlocked ? 'coffin' : s.signatures === PETITION.burnt && held(I.boneKey) ? 'door' : 'key';
    return 'crone';
}

// Rune-Draw with Robin (ahoy_runedraw.rs2). The bag holds the runes 1 to 9 and the Death rune, which loses the game for the
// one that draws it. He draws after each draw of the player, but not when only the Death rune is left and he is not ahead.
// After a hold he draws until he is ahead and wins, or draws the Death rune. A hold with only the Death rune left never ends.
export interface RuneDraw { picked: number; mine: number; his: number; myDraws: number; hisDraws: number; over: boolean }
export function runeDraw(one: number, two: number): RuneDraw {
    return { picked: bits(one, 0, 10), hisDraws: bits(one, 14, 4), myDraws: bits(one, 18, 4), mine: bits(two, 0, 6), his: bits(two, 6, 6), over: bits(two, 27, 1) === 1 };
}
export type RuneDrawMove = 'draw' | 'hold' | 'close';
const DEATH = 9;
/** Ticks: a round of two draws, one draw of Robin after a hold, and the talk between two games. */
export const RUNEDRAW_TICKS = { round: 5, held: 3, between: 9 } as const;

export interface RuneDrawPlan { winChance: number; ticksPerWin: number; move(picked: number, mine: number, his: number): RuneDrawMove }
let plan: RuneDrawPlan | undefined;
/** The play with the fewest ticks for each win. A lost game costs only its ticks and 25 coins, so a bad board is closed. */
export function runeDrawPlan(): RuneDrawPlan {
    if (plan) return plan;
    const T = RUNEDRAW_TICKS;
    type Value = { ticks: number; win: number; move: RuneDrawMove };
    const left = (picked: number): number[] => Array.from({ length: 10 }, (_, i) => i).filter(i => !((picked >> i) & 1));
    const solve = (perWin: number) => {
        const lost = perWin, turns = new Map<number, Value>(), holds = new Map<number, { ticks: number; win: number }>();
        const key = (picked: number, mine: number, his: number) => picked | (mine << 10) | (his << 16);
        const hold = (picked: number, mine: number, his: number): { ticks: number; win: number } => {
            if (his > mine) return { ticks: lost, win: 0 };
            const bag = left(picked);
            if (bag.length === 1) return { ticks: lost, win: 0 };
            const k = key(picked, mine, his), known = holds.get(k);
            if (known) return known;
            let ticks = T.held, win = 0;
            for (const r of bag) {
                const next = r === DEATH ? { ticks: 0, win: 1 } : hold(picked | (1 << r), mine, his + r + 1);
                ticks += next.ticks / bag.length;
                win += next.win / bag.length;
            }
            const out = { ticks, win };
            holds.set(k, out);
            return out;
        };
        const turn = (picked: number, mine: number, his: number): Value => {
            const k = key(picked, mine, his), known = turns.get(k);
            if (known) return known;
            let best: Value = { ticks: lost, win: 0, move: 'close' };
            const bag = left(picked);
            if (bag.length > 1) {
                let ticks = T.round, win = 0;
                for (const r of bag) {
                    if (r === DEATH) { ticks += lost / bag.length; continue; }
                    const after = picked | (1 << r), me = mine + r + 1, his2 = left(after);
                    if (his2.length === 1 && his <= me) { ticks += lost / bag.length; continue; }
                    for (const h of his2) {
                        const next = h === DEATH ? { ticks: 0, win: 1 } : turn(after | (1 << h), me, his + h + 1);
                        ticks += next.ticks / bag.length / his2.length;
                        win += next.win / bag.length / his2.length;
                    }
                }
                if (ticks < best.ticks) best = { ticks, win, move: 'draw' };
                if (mine >= his) {
                    const held = hold(picked, mine, his);
                    if (held.ticks < best.ticks) best = { ...held, move: 'hold' };
                }
            }
            turns.set(k, best);
            return best;
        };
        return turn;
    };
    let perWin = 60, turn = solve(perWin);
    for (let i = 0; i < 40; i++) {
        const next = T.between + turn(0, 0, 0).ticks;
        if (Math.abs(next - perWin) < 0.01) break;
        perWin = next;
        turn = solve(perWin);
    }
    plan = { winChance: turn(0, 0, 0).win, ticksPerWin: perWin, move: (picked, mine, his) => turn(picked, mine, his).move };
    return plan;
}
