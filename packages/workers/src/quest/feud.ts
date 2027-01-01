// The Feud (vendor/rs-sdk quest_feud): what the state of the quest says about the next step and the goods it still uses.
// The server transmits %main_feud_var (varp 435) and %feud_var_multi (436), so a new login resumes from them.

import type { FightState } from './favour';

export const FEUD_VARP = 435;
export const FEUD_MULTI_VARP = 436;
export const FEUD_COMPLETE = 28;
export const FEUD_THIEVING = 30;
export const CAMEL_PRICE = 500;
export const BEERS = 3;

export const FEUD_ITEM = {
    coins: 995, beer: 1917, bucket: 1925, pass: 1854, keys: 4589, jewels: 4590, headpiece: 4591, beard: 4593, oakBlackjack: 4599, willowBlackjack: 4600,
    dung: 4601, receipt: 4603, poison: 4604, flute: 4605, basket: 4606, snake: 4607, sauce: 4610, disguise: 4611,
} as const;
const I = FEUD_ITEM;

/** feud.varbit, both words. `asked` and `paid` are the gangs that talked and that have a camel: bit 1 the bandits, bit 2 the Menaphites. */
export interface FeudState {
    stage: number; asked: number; paid: number; drinks: number; doorOpen: boolean; leaderMet: boolean; banditMet: boolean; hagList: number;
    look: number; traitorKnown: boolean; jewelsGiven: boolean; villager: number;
}
export function feudState(main: number, multi: number): FeudState {
    const bits = (word: number, from: number, size: number) => (word >>> from) & ((1 << size) - 1);
    return {
        stage: bits(main, 0, 6), jewelsGiven: bits(main, 10, 1) === 1, traitorKnown: bits(main, 15, 1) === 1, villager: bits(main, 16, 2),
        asked: bits(multi, 0, 2), paid: bits(multi, 2, 2), drinks: bits(multi, 7, 2), doorOpen: bits(multi, 12, 1) === 1,
        leaderMet: bits(multi, 14, 1) === 1, banditMet: bits(multi, 15, 1) === 1, hagList: bits(multi, 23, 2), look: bits(multi, 25, 2),
    };
}
/** The two words of a state, for a bench case that starts in the middle: the bits that show the leaders and the options of the villagers follow the stage. */
export function feudWords(s: Partial<FeudState> & { stage: number }): [number, number] {
    const shown = (s.stage === 23 || s.stage === 24 ? 1 << 6 : 0) | (s.stage === 25 && s.villager ? 1 << 9 : 0) | (s.stage === 26 && (s.villager ?? 0) < 2 ? 1 << 18 : 0);
    const main = s.stage | shown | (s.stage >= 9 ? 2 << 11 : s.stage >= 7 ? 1 << 11 : 0) | (s.jewelsGiven ? 1 << 10 : 0) | (s.traitorKnown ? 1 << 15 : 0) | ((s.villager ?? 0) << 16);
    const multi = (s.asked ?? 0) | ((s.paid ?? 0) << 2) | ((s.drinks ?? 0) << 7) | (s.doorOpen ? 1 << 12 : 0) | (s.leaderMet ? 1 << 14 : 0) | (s.banditMet ? 1 << 15 : 0)
        | ((s.hagList ?? 0) << 23) | ((s.look ?? 0) << 25);
    return [main, multi];
}
/** The cactus of the stake-out pricks a hand without gloves. */
export const LEATHER_GLOVES = 1059;
export const BANDITS = 1, MENAPHITES = 2;

export type Counts = (id: number) => number;
export type FeudStep = 'start' | 'drinks' | 'ask menaphite' | 'ask bandit' | 'camels' | 'receipt bandit' | 'receipt menaphite' | 'lost receipt' | 'join'
    | 'first pocket' | 'urchin' | 'second pocket' | 'knock out' | 'keys' | 'stake out' | 'safe' | 'jewels' | 'thug' | 'traitor'
    | 'hag snake' | 'hag dung' | 'hag again' | 'poison' | 'report' | 'leader' | 'villager' | 'champion' | 'villager thanks' | 'mayor' | 'finish' | 'done';

export function feudStep(s: FeudState, held: Counts): FeudStep {
    switch (s.stage) {
        case 0: return 'start';
        case 1: return 'drinks';
        case 2: return s.asked & MENAPHITES ? 'ask bandit' : 'ask menaphite';
        case 3: return 'camels';
        case 4: return !held(I.receipt) ? 'lost receipt' : s.paid & BANDITS ? 'receipt menaphite' : 'receipt bandit';
        case 5: return 'join';
        case 6: return 'first pocket';
        case 7: return 'urchin';
        case 8: return 'second pocket';
        case 9: case 10: case 11: return 'knock out';
        case 12: return 'keys';
        case 13: return held(I.keys) ? 'stake out' : 'keys';
        case 14: return s.doorOpen || held(I.keys) ? 'safe' : 'keys';
        case 15: return held(I.jewels) || s.jewelsGiven ? 'jewels' : 'safe';
        case 16: return s.traitorKnown ? 'traitor' : 'thug';
        case 17: return 'hag snake';
        case 18: return 'hag dung';
        case 22: return held(I.poison) ? 'poison' : 'hag again';
        case 23: return 'report';
        case 24: return 'leader';
        case 25: return s.villager === 0 ? 'villager' : 'champion';
        case 26: return s.villager < 2 ? 'villager thanks' : 'mayor';
        case 27: return 'finish';
        default: return s.stage >= FEUD_COMPLETE ? 'done' : 'report';
    }
}

/** The stage after the second pocket: from here on the bandits and the Menaphites show Lure and Knock-Out (feud_npc_multi is 2). */
export const FEUD_BLACKJACK = 9;
/** True for an account that can knock out all three kinds of the town: the stage is there and a blackjack is in its hand. */
export const feudArmed = (s: FeudState, wears: (id: number) => boolean): boolean => s.stage >= FEUD_BLACKJACK && (wears(I.oakBlackjack) || wears(I.willowBlackjack));

/** What the town gives before the hag asks for it, so one trip to her house ends her part. */
export const wantsSnake = (s: FeudState, held: Counts): boolean => s.stage < 18 && !held(I.snake);
export const wantsDung = (s: FeudState, held: Counts): boolean => s.stage < 22 && !held(I.dung);

/** The goods of Ali Morrisane (4) and the junk that each talk with him sells for 10 (ali_morrisane.rs2). */
export const ALI_COINS = 35;
/** The goods and coins that the shops of the way still have to give, and one pass for an account north of the desert. */
export interface FeudNeeds { coins: number; disguise: boolean; bucket: boolean; pass: boolean }
export function feudNeeds(s: FeudState, held: Counts, wearsDisguise: boolean, inDesert: boolean): FeudNeeds {
    const disguise = s.stage < 14 && !wearsDisguise && !held(I.disguise) && !(held(I.beard) && held(I.headpiece));
    const bucket = wantsDung(s, held) && !held(I.bucket);
    // The camels, the drinks, the small coins of the way (pass, charmer, sauce, urchin), and Ali Morrisane until he is paid.
    const coins = (s.stage < 4 ? CAMEL_PRICE : 0) + (s.stage < 2 ? 30 : 0) + (s.stage < 14 ? 35 : 20) + (disguise ? ALI_COINS : 0);
    return { coins: s.stage >= 27 ? 0 : coins, disguise, bucket, pass: s.stage < 27 && !inDesert && !held(I.pass) };
}

/** ~feud_villager_look: 1, 2 or 3 for a villager npc id, as %feud_closest_villager has it. */
export const villagerLook = (id: number): number => (id >= 1887 && id <= 1898 ? Math.floor((id - 1887) / 4) + 1 : 0);

export interface Seen { index: number; x: number; z: number; name: string }
/** npc_findallany(npc_coord, 5) of blackjack.rs2: npcs that do not count as a witness. */
const NO_WITNESS = /camel|snake$|leader$/i;
/**
 * The villagers with the fewest npcs that see the blow, then the nearest: `crowd` counts those within five tiles of him with
 * a line of sight (`sees`).
 */
export function quietVillagers<T extends Seen>(villagers: readonly T[], all: readonly Seen[], me: { x: number; z: number }, sees: (from: Seen, to: Seen) => boolean = () => true): { npc: T; crowd: number }[] {
    const far = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
    return villagers.map(npc => ({ npc, crowd: all.filter(o => o.index !== npc.index && !NO_WITNESS.test(o.name) && far(o, npc) <= 5 && sees(npc, o)).length }))
        .sort((a, b) => a.crowd - b.crowd || far(a.npc, me) - far(b.npc, me));
}

/** A closed house in the north of the town, where two bandits stand. A click on one of them finds no route. */
const SHUT_HOUSE = { x: 3357, z: 2984, reach: 7 };
/** The street of the bandits, for an account that sees none of them yet. */
export const BANDIT_STREET = { x: 3357, z: 2996, tol: 2 };
/** Where to talk with a bandit: beside the first one of `bandits` (nearest first) with a route to him who is not near the shut house, else in their street. */
export function openBandit(bandits: readonly { x: number; z: number; tileX?: number; tileZ?: number; reachable?: boolean }[]): { x: number; z: number; tol: number } {
    const n = bandits.find(b => b.reachable !== false && Math.max(Math.abs((b.tileX ?? b.x) - SHUT_HOUSE.x), Math.abs((b.tileZ ?? b.z) - SHUT_HOUSE.z)) > SHUT_HOUSE.reach);
    return n ? { x: n.tileX ?? n.x, z: n.tileZ ?? n.z, tol: 1 } : BANDIT_STREET;
}

/** Where to talk with a Menaphite Thug: beside the nearest one with a route to him, else in the house of `street`. */
export function openThug(thugs: readonly { x: number; z: number; tileX?: number; tileZ?: number; reachable?: boolean }[], street: { x: number; z: number }): { x: number; z: number; tol?: number } {
    const n = thugs.find(b => b.reachable !== false);
    return n ? { x: n.tileX ?? n.x, z: n.tileZ ?? n.z, tol: 1 } : street;
}

/** He looks for the villager at the end of the talk, so one who stands further off than this can be gone by then. The ticks are those of a talk for nothing. */
const SURE_SIGHT = 6, LOST_TALK = 12;
/** The best urchin with a villager in his sight (10 tiles, street_urchin.rs2) and a way to him: a near one, with a villager near him. `refused` names those who saw none. */
export function urchinToHire<T extends Seen & { distance: number; reachable?: boolean }>(urchins: readonly T[], villagers: readonly Seen[], refused: ReadonlySet<number>, inSight: (from: Seen, to: Seen) => boolean = () => true): T | undefined {
    // One tile less than his sight, because both walk about.
    const gap = (u: T) => Math.min(...villagers.filter(v => inSight(u, v)).map(v => Math.max(Math.abs(v.x - u.x), Math.abs(v.z - u.z))));
    const cost = (u: T) => u.distance / 2 + (gap(u) > SURE_SIGHT ? LOST_TALK : 0);
    return urchins.filter(u => u.reachable !== false && !refused.has(u.index) && gap(u) <= 9).sort((a, b) => cost(a) - cost(b))[0];
}

/** The points for one fight under a flicked Protect from Melee: the two fights use 32 to 44 together. */
const FIGHT_POINTS = 20;
/** Without prayer the two fights took up to 70 hitpoints, and quest-lib retreats at a quarter of the level. With prayer a fight took under 20. */
const BARE_HP = 95, GUARDED_HP = 50;
/** True when an account must not start one of the two fights as it is. The check of the sweep at the start of the quest is in sweep-travel.ts. */
export const feudWeak = (o: Pick<FightState, 'points' | 'hp' | 'heal'>): boolean => o.hp + o.heal < (o.points < FIGHT_POINTS ? BARE_HP : GUARDED_HP);
