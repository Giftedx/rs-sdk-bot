// The Fremennik Trials from preset quest_viking (beside Brundt in the Rellekka longhall; every skill 99; nothing worn;
// helper items below). Reward: 3 QP, 28,124 XP in 10 skills before 25x (quest_viking.rs2:117-133).
// %viking (varp 347) is 1 + the votes; Brundt completes the quest at 7 votes (viking_brundt.rs2:16-31). The 7 trials
// set ranges of %viking_bits (varp 348, quest_viking.constant): Swensen 10-11, Manni 12-13, Sigli 14-15, Thorvald
// 16-17, Peer 18-19, Olaf 20-22, Sigmund 23-26 (the trade chain, 13 merchants out and back).
// All quest items are untradeable (viking.obj). Helper items (tradeable): 5,300 coins (Askeladden's promise 5,000,
// viking_askelapen.rs2:105-125; the low-alcohol keg 250, poison_salesman.rs2:92-115), a beer for the council workman's
// firecracker (vt_council_workman.rs2:22-30), a tinderbox, a rune axe and a knife for the lyre (viking_olaf.rs2:146-170),
// a cabbage, a potato and an onion for Lalli's stew (viking_troll.rs2:96-125), a raw shark for Fossegrimen
// (viking_olaf.rs2:172-208), 4 sharks.
// Peer banks everything worn and carried (viking_peer.rs2:160-215), so his trial is near the end and Thorvald's fight
// (no weapons or armour, viking_thorvald.rs2:435-481) follows it. Koschei's fourth form hits 0-1 every tick; at 0 hp the
// bot passes (viking_honour_death, viking_thorvald.rs2:386-423).
// VK_FROM=<stage> starts at a debug preset (packages/practice/src/presets-long.ts).
import { openQuest } from './quest-lib';
import { OWN_NPCS } from '../../packages/workers/src/quest/helpers';
import { mealIds } from '../../packages/core/src/meals';
import { componentId } from '../../packages/core/src/logout';
import { holdSessionPrayer } from '../../packages/core/src/prayer-guard';
import { clientBlocked, clientReach } from '../../packages/core/src/reach';
import { journalText, readQuestJournalStage } from '../../packages/core/src/quest-journal';
import { questFlags } from '../../packages/core/src/quest-status';
import { demonOffencePrayers } from '../../packages/workers/src/quest/mm-helpers';
import { vikingSeerHouse } from '../../packages/workers/src/quest/resume';
import { vikingDrinksNext, vikingLost } from '../../packages/workers/src/quest/resume';
import { vikingNeedsBeer } from '../../packages/workers/src/quest/sweep-needs';
import { SEERS_ALTAR } from '../../packages/workers/src/quest/sweep-plan';

const ITEM = {
    coins: 995, beer: 1917, tinderbox: 590, axe: 1359, knife: 946, cabbage: 1965, potato: 1942, onion: 1957, rawShark: 383,
    lyreUnstrung: 3688, lyreStrung: 3689, lyreEnchanted: 3690, branch: 3692, fleece: 3693, wool: 3694, rock: 3695,
    talisman: 3696, talismanUn: 3697, flower: 3698, song: 3699, boots: 3700, huntMap: 3701, bowstring: 3702, fish: 3703,
    fishMap: 3704, forecast: 3705, token: 3706, cocktail: 3707, note1: 3708, note2: 3709, note3: 3710, keg: 3711,
    kegLow: 3712, cracker: 3713, crackerLit: 3714,
    bucket5: 3722, bucket4: 3723, bucket2: 3725, bucket0: 3727, jug3: 3729, jug2: 3730, jug0: 3732, vase: 3734,
    vaseWater: 3735, lid: 3737, vaseLidWater: 3740, keyIce: 3741, herring: 3742, redCoin: 3743, plainCoin: 3744,
    key: 3745, splat: 3746,
};
const NPC = {
    brundt: { re: /^brundt the chieftain$/i, at: { x: 2659, z: 3669 } },
    manni: { re: /^manni the reveller$/i, at: { x: 2660, z: 3673 } },
    thora: { re: /^thora the barkeep$/i, at: { x: 2662, z: 3673 } },
    askel: { re: /^askeladden$/i, at: { x: 2658, z: 3660 } },
    sigli: { re: /^sigli the huntsman$/i, at: { x: 2660, z: 3653 } },
    swensen: { re: /^swensen the navigator$/i, at: { x: 2646, z: 3660 }, door: { out: { x: 2645, z: 3664 }, x: 2645, z: 3663, in: { x: 2645, z: 3661 } } },
    peer: { re: /^peer the seer$/i, at: { x: 2634, z: 3668 } },
    yrsa: { re: /^yrsa$/i, at: { x: 2625, z: 3675 }, door: { via: { x: 2636, z: 3672 }, out: { x: 2628, z: 3675 }, x: 2627, z: 3675, in: { x: 2625, z: 3675 } } },
    sigmund: { re: /^sigmund the merchant$/i, at: { x: 2641, z: 3680 } },
    sailor: { re: /^sailor$/i, at: { x: 2629, z: 3693 } },
    fisherman: { re: /^fisherman$/i, at: { x: 2641, z: 3699 } },
    skul: { re: /^skulgrimen$/i, at: { x: 2663, z: 3694 } },
    thorvald: { re: /^thorvald the warrior$/i, at: { x: 2666, z: 3693 } },
    olaf: { re: /^olaf the bard$/i, at: { x: 2673, z: 3683 } },
    lalli: { re: /^lalli$/i, at: { x: 2770, z: 3622 } },
    workman: { re: /^council workman$/i, at: { x: 2655, z: 3592 } },
    salesman: { re: /^poison salesman$/i, at: { x: 2737, z: 3491 } },
    foresters: { re: /^bartender$/i, at: { x: 2690, z: 3493 } },
};
type Who = keyof typeof NPC;
type Door = { via?: { x: number; z: number }; out: { x: number; z: number }; x: number; z: number; in: { x: number; z: number } };
const LOC = {
    mazeTop: { id: 4158, x: 2644, z: 3657 },
    mazeExit: { id: 4160, x: 2665, z: 10037 },
    tree: { id: 4142, x: 2738, z: 3638 },
    cauldron: { id: 4149, x: 2772, z: 3623 },
    wheel: { id: 2644, x: 2710, z: 3471 },               // level 1
    altar: { id: 4141, x: 2626, z: 3598 },
    pipe: { id: 4162, x: 2663, z: 3674 },
    backstage: { id: 4148, x: 2667, z: 3683 },
    warriorLadder: { id: 4187, x: 2667, z: 3694 },
    warriorDown: { id: 4189, x: 2667, z: 3694 },          // level 1
    door1: { id: 4165, x: 2631, z: 3667 },
    door2: { id: 4166, x: 2636, z: 3667 },
    upLadder: { id: 4163, x: 2631, z: 3663 },
    downLadder: { id: 4164, x: 2636, z: 3663 },           // level 0, east room; climbs to level 2
    mural: { id: 4179, x: 2634, z: 3663 },
    cupboard: { id: 4177, x: 2629, z: 3660 },             // level 2
    tap: { id: 4176, x: 2629, z: 3661 },
    drain: { id: 4175, x: 2629, z: 3662 },
    range: { id: 4172, x: 2629, z: 3663 },
    unicorn: { id: 4181, x: 2632, z: 3660 },
    bull: { id: 4182, x: 2634, z: 3660 },
    scales: { id: 4170, x: 2632, z: 3665 },
    bookcase: { id: 4171, x: 2634, z: 3665 },
    chest: { id: 4167, x: 2635, z: 3660 },
    frozen: { id: 4169, x: 2638, z: 3665 },
    trapdoor: { id: 4174, x: 2636, z: 3663 },
    trapdoorWest: { id: 4173, x: 2631, z: 3663 },         // level 2, always open
};
// Swensen's maze (viking_hallifred.rs2:117-287, level 0 at 2624-2687,9984-10047): portal N moves the bot to the tile
// beside portal N+1; every other portal sends it to a random spot.
const PORTALS = [
    { id: 4150, x: 2631, z: 10002 }, { id: 4151, x: 2639, z: 10015 }, { id: 4152, x: 2656, z: 10004 },
    { id: 4153, x: 2665, z: 10018 }, { id: 4154, x: 2630, z: 10023 }, { id: 4155, x: 2656, z: 10037 },
    { id: 4156, x: 2666, z: 10029 },
];
// The tile each portal sends the bot to (its p_telejump plus the p_walk).
const LANDS = [
    { x: 2642, z: 10017 }, { x: 2651, z: 10004 }, { x: 2667, z: 10015 }, { x: 2630, z: 10028 }, { x: 2653, z: 10035 },
    { x: 2668, z: 10026 }, { x: 2665, z: 10038 },
];
// The combination lock (viking_peer.rs2:338-405): riddle id (the first riddle line) -> letters, A = 0.
const RIDDLES: Array<[RegExp, number[]]> = [
    [/first is in mage/i, [12, 8, 13, 3]],     // MIND
    [/first is in tar/i, [19, 17, 4, 4]],      // TREE
    [/first is in the well/i, [11, 8, 5, 4]],  // LIFE
    [/first is in fish/i, [5, 8, 17, 4]],      // FIRE
    [/first is in water/i, [19, 8, 12, 4]],    // TIME
    [/first is in wizard/i, [22, 8, 13, 3]],   // WIND
];
// The heads of the Seer's house whose disk is in the mural (viking_peer.rs2:487-505).
export const SEER_HEAD_HOLES = { unicorn: /hole in this unicorn head/i, bull: /hole in this bull head/i } as const;
/** The tracked butterfly (viking_sigil.rs2 spawn_draugen_butterfly is its only spawn). */
const BUTTERFLY = 1280;
// The longest Koschei trial the bot waits for, with its new starts. An account with Attack 7 and the Kick style (a build before the
// quest's Attack reward) lands about 9 damage in 100 ticks, and the three forms before the last have 171 Hitpoints.
const KOSCHEI_TICKS = 18000;
// Koschei gone for KOSCHEI_GONE ticks in a fight that had started: he left. The bot starts the trial again, at most
// KOSCHEI_TRIES times.
const KOSCHEI_GONE = 30, KOSCHEI_TRIES = 8;
const DIRS: Record<string, [number, number]> = {
    'north-west': [-1, 1], 'north-east': [1, 1], 'south-west': [-1, -1], 'south-east': [1, -1],
    north: [0, 1], south: [0, -1], east: [1, 0], west: [-1, 0],
};

const STAGES = ['start', 'olaf1', 'chain', 'east2', 'draugen', 'manni', 'olaf', 'peer', 'thorvald', 'end'];

/**
 * The trials of a started journal before the Draugen (viking_journal.rs2): 0 not started, 1 started, 2 the vote won.
 * `sigmund` is the trade chain step (quest_viking.constant sigmund_*): 15 the vote, 3-13 the "is looking for" line of
 * the merchant that is next, 1 the trial started with no such line (1, 2 and 14 print the same lines).
 */
export type VikingTrials = { swensen: number; reveller: number; sigli: number; thorvald: number; olaf: number; sigmund: number };
const VIKING_LOOKING: readonly [RegExp, number][] = [
    [/bard is looking for some new boots/i, 3], [/shopkeeper is looking for a tax reduction/i, 4],
    [/chieftan wants a map of new hunting grounds/i, 5], [/hunter is looking for a custom bowstring/i, 6],
    [/armourer is looking for a rare inedible fish/i, 7], [/fisherman is looking for a map of fishing spots/i, 8],
    [/navigator is looking for a weather forecast/i, 9], [/seer is looking for a warrior to be his bodyguard/i, 10],
    [/warrior is looking for a champions token/i, 11], [/reveller is looking for a legendary cocktail/i, 12],
    [/Askeladden wants is some money/i, 13],
];
export function vikingTrials(body: string): VikingTrials | undefined {
    const t = journalText(body);
    if (!/I spoke to Brundt the Fremennik chieftan/i.test(t)) return undefined;
    const trial = (title: RegExp) => new RegExp(`I now have the ${title.source}'s vote at the council`, 'i').test(t) ? 2
        : new RegExp(`The ${title.source} will vote for me if I can pass his trial`, 'i').test(t) ? 1 : 0;
    const merchant = trial(/Merchant/);
    const sigmund = merchant === 2 ? 15 : merchant === 1 ? (VIKING_LOOKING.find(([re]) => re.test(t))?.[1] ?? 1) : 0;
    return { swensen: trial(/Navigator/), reveller: trial(/Reveller/), sigli: trial(/Hunter/), thorvald: trial(/Warrior/), olaf: trial(/Bard/), sigmund };
}

export const VIKING_CHAIN_BACK: readonly number[] = [3709, 3707, 3706, 3710, 3705, 3704, 3703, 3702, 3701, 3708, 3700, 3699, 3698];
/** The first swap back that is not done: the newest chain item held is the one the next swap takes. */
export function vikingChainBackFrom(has: (id: number) => boolean): number {
    for (let i = VIKING_CHAIN_BACK.length - 1; i >= 0; i--) if (has(VIKING_CHAIN_BACK[i]!)) return i;
    return 0;
}

// Ordinary meals acceptable in live quest sweeps without touching edible quest ingredients.
export const VIKING_RESERVED_FOOD: Readonly<Record<number, number>> = {
    [ITEM.beer]: 1,
    [ITEM.cabbage]: 1,
    [ITEM.potato]: 1,
    [ITEM.onion]: 1,
    [ITEM.rawShark]: 1,
    [ITEM.herring]: 1,
};
export const VIKING_LOCATE_STEPS = 300;
export const VIKING_DRAUGEN_SPAWNS = 16;
export const VIKING_DRAUGEN_FIGHT_TICKS = 1050;
export const VIKING_DRAUGEN_PHASE_TICKS = 16000;
export const VIKING_SPOTS = [
    ...Object.values(NPC).map(n => n.at),
    LOC.mazeTop, LOC.tree, LOC.cauldron, LOC.wheel, LOC.altar, LOC.pipe, LOC.backstage, LOC.warriorLadder, LOC.door1, LOC.door2,
];

/** Return whether the Draugen combat loop should re-issue an attack click to keep combat and prayer offence active. */
export function shouldAttackDraugen(targetIndex: number, nowTick: number, lastIndex: number, lastAttackTick: number, inCombat?: boolean): boolean {
    return targetIndex !== lastIndex || nowTick - lastAttackTick >= 5 || !inCombat;
}

/** True for Koschei Forms 1-3 (1290-1292); false for Form 4 (1293), which drains prayer to 0 and must defeat the player. */
export function isKoscheiProtectForm(npcId: number): boolean {
    return npcId === 1290 || npcId === 1291 || npcId === 1292;
}

export type KoscheiAttackAction = 'attack' | 'transition' | 'wait';

/** `viking_drop_to_knee` (`seq.pack:1332`) played during Koschei Form 4 `@viking_honour_death` (`viking_thorvald.rs2:415`). */
export const KOSCHEI_HONOUR_DEATH_ANIM = 1331;

/**
 * Decide whether to send `OpNpc(Attack)` on Koschei on this tick.
 * - `hp <= 0 || animId === 1331`: Form 4 ends via `@viking_honour_death` (`viking_thorvald.rs2:400-420`, which jumps BEFORE
 *   `~damage_self`, leaving `hp > 0` during `p_delay(1)` + `anim(viking_drop_to_knee)` + `p_delay(3)` + `p_teleport`); never attack into it.
 * - `lastId !== 0 && npcId !== lastId`: `ai_queue3,viking_enemy{1,2,3}` (`viking_thorvald.rs2:238,258,268`) runs `npc_changetype` +
 *   `p_delay(0)` on the same tick; skipping that 1 transition tick avoids guaranteed `delayed=true` refused `OpNpc`/`MoveClick`
 *   while attacking immediately on the next tick (the earliest `delayed=false` tick, 0 ticks lost).
 * - Form 4 (`!isKoscheiProtectForm`): no prayer flicking occurs, so once engaged (`npcId === lastId`), avoid blind 6-tick resends
 *   that collide with the 2-tick `p_delay(1)` before `anim(1331)` starts; re-attack only on `dialogOpen`, `blind && live`, or an
 *   8-tick post-combat stall (`>= 8t > 6t` honour-death cutscene duration).
 */
export function decideKoscheiAttack(i: {
    hp: number;
    npcId: number;
    lastId: number;
    tick: number;
    lastHit: number;
    toggled: boolean;
    blind: boolean;
    live: boolean;
    animId?: number;
    dialogOpen?: boolean;
    engaged?: boolean;
    lastCombatTick?: number;
}): KoscheiAttackAction {
    if (i.hp <= 0 || i.animId === KOSCHEI_HONOUR_DEATH_ANIM) return 'wait';
    if (i.lastId !== 0 && i.npcId !== i.lastId) return 'transition';
    if (i.toggled || i.npcId !== i.lastId || (i.blind && i.live)) return 'attack';
    if (!isKoscheiProtectForm(i.npcId)) {
        if (i.engaged === false) return 'attack';
        if (i.engaged === undefined && i.lastCombatTick === undefined && i.tick - i.lastHit >= 7) return 'attack';
        if (i.dialogOpen) return 'attack';
        if (i.lastCombatTick !== undefined && i.tick - i.lastCombatTick >= 8 && i.tick - i.lastHit >= 8) return 'attack';
        return 'wait';
    }
    if (i.tick - i.lastHit >= 6) return 'attack';
    return 'wait';
}

/**
 * The Hitpoints at which Koschei's forms 1 to 3 meet Protect from Melee. Form 4 ends the trial only when the player
 * reaches 0 Hitpoints, and its hits are 0 or 1 a tick (viking.npc viking_enemy4: strength 5, attackrate 1), so each
 * Hitpoint left at its start costs about 2.5 ticks. Form 3 hits at most 7 (strength 60, no strength bonus), so the
 * floor leaves room for three hits. An account with a low Attack or Strength fights longer than its prayer points last,
 * and keeps room for five.
 */
export const KOSCHEI_PROTECT_HP = 25, KOSCHEI_PROTECT_HP_SLOW = 40;
export function koscheiProtectHp(attack: number, strength: number): number {
    return attack >= 80 && strength >= 80 ? KOSCHEI_PROTECT_HP : KOSCHEI_PROTECT_HP_SLOW;
}
/**
 * The prayer points that Koschei's first three forms leave to Protect from Melee. It takes one point in 5 ticks
 * (prayer.rs2), so they last about 100 ticks. The offence prayers take from the same points.
 */
export const KOSCHEI_PROTECT_POINTS = 20;
/** The Hitpoints below which the bot eats before Peer banks the food. The first three forms cost up to 45. */
export function koscheiEatBelow(prayerPoints: number, protectHp = KOSCHEI_PROTECT_HP_SLOW): number {
    return prayerPoints >= 43 ? protectHp + 10 : 80;
}
/** The Hitpoints from which the Draugen (at most 7 a hit) meets no Protect from Melee: what it takes, form 4 need not. */
export const DRAUGEN_PROTECT_HP = 50;
/** The prayer points that the Draugen fight leaves for Koschei: his first three forms use about 80. */
export const VIKING_KOSCHEI_POINTS = 80;
/** The prayer points short of full that are worth the 16 ticks to the church of Seers' Village. */
export const VIKING_PRAY_SHORT = 25;

/**
 * The NPCs of which one is the last that `npc_huntall(coord, 15, 0)` gives (ScriptIterators.ts ZoneNpcScanIterator):
 * those with an attack option within 15 tiles, in the zone farthest west, then farthest south.
 * viking_sigil.rs2 draugen_locate scans them before it tests `distance(coord, npc_coord) < 4`, so the active NPC of that
 * test is the last one scanned, not the butterfly. The Draugen comes at once to a Locate within 3 tiles of it, anywhere.
 * With no such NPC in range the butterfly stays the active NPC. Live hunts show the same: 13 Locates within 3 tiles of
 * the butterfly gave a direction (logs of WeeHaggis, HaggisNew, MoreHaggis and DeadHaggis).
 */
export function lastHunted<T extends { x: number; z: number }>(at: { x: number; z: number }, attackable: readonly T[]): T[] {
    const near = attackable.filter(n => Math.abs(n.x - at.x) <= 15 && Math.abs(n.z - at.z) <= 15);
    const west = Math.min(...near.map(n => n.x >> 3)), column = near.filter(n => n.x >> 3 === west);
    const south = Math.min(...column.map(n => n.z >> 3));
    return column.filter(n => n.z >> 3 === south);
}

/**
 * The butterfly in sight that the talisman can point to: an earlier one stays up to 1,000 ticks after the Draugen moved,
 * and other players have their own, so a butterfly on another side than the last Locate is not the one.
 */
export function trackedButterfly<T extends { x: number; z: number }>(at: { x: number; z: number }, dir: readonly [number, number], seen: readonly T[]): T | undefined {
    const far = (b: T) => Math.max(Math.abs(b.x - at.x), Math.abs(b.z - at.z));
    return seen.filter(b => Math.sign(b.x - at.x) === dir[0] && Math.sign(b.z - at.z) === dir[1]).sort((a, b) => far(a) - far(b))[0];
}

/** The nearest tile to `goal`, ring by ring up to `rings`, that `open` accepts; in a ring, the one nearest to `from`. */
export function openTileNear(goal: { x: number; z: number }, from: { x: number; z: number }, rings: number, open: (t: { x: number; z: number }) => boolean): { x: number; z: number } | undefined {
    for (let r = 0; r <= rings; r++) {
        const ring: { x: number; z: number }[] = [];
        for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) if (Math.max(Math.abs(dx), Math.abs(dz)) === r) ring.push({ x: goal.x + dx, z: goal.z + dz });
        const near = (t: { x: number; z: number }) => Math.hypot(t.x - from.x, t.z - from.z);
        const hit = ring.sort((a, b) => near(a) - near(b)).find(open);
        if (hit) return hit;
    }
    return undefined;
}

export interface VikingMeleePrayerInput {
    /** false: the offence prayers only (Koschei forms 1 to 3 above KOSCHEI_PROTECT_HP). */
    protect?: boolean;
    protectOn: boolean;
    activeOffence: readonly number[];
    offence: readonly number[];
    points: number;
    /** The points that Protect from Melee keeps: at or under them the offence prayers stay off. */
    reserve?: number;
    needFlick: boolean;
}

/** Tick-exact zero-drain 3-prayer melee toggles for Draugen and Koschei Forms 1-3 (<= 4 toggles/tick, PFM 14 always on at tick end). */
export function vikingMeleePrayerOps(i: VikingMeleePrayerInput): { toggles: number[]; flicked: boolean } {
    const PFM = 14, reserve = i.reserve ?? 4;
    if (i.points <= 0) return { toggles: [], flicked: false };
    if (i.protect === false) {
        const off = i.protectOn ? [PFM] : [];
        if (i.points <= reserve || i.offence.length === 0) return { toggles: [...off, ...i.activeOffence], flicked: false };
        const missing = i.offence.filter(p => !i.activeOffence.includes(p));
        // Every prayer goes off, then on again, in one tick: the same zero-drain flick as Protect from Melee's pair.
        if (i.needFlick && !i.protectOn) return { toggles: [...i.activeOffence, ...i.offence], flicked: true };
        return { toggles: [...off, ...missing], flicked: false };
    }
    if (!i.protectOn) return { toggles: [PFM], flicked: false };
    const canOffence = i.points > reserve && i.offence.length > 0;
    if (i.needFlick) {
        if (i.activeOffence.length === 0) {
            const add = canOffence ? i.offence : [];
            return { toggles: [PFM, PFM, ...add], flicked: true };
        }
        return { toggles: [...i.activeOffence, PFM, PFM], flicked: true };
    }
    if (!canOffence) {
        return i.activeOffence.length > 0 ? { toggles: [...i.activeOffence], flicked: false } : { toggles: [], flicked: false };
    }
    return { toggles: i.offence.filter(p => !i.activeOffence.includes(p)), flicked: false };
}

export const VIKING_CAMELOT_DEST = { x: 2757, z: 3478 } as const;
const VIKING_LAW_RUNE = 563;
const VIKING_AIR_RUNE = 556;
const VIKING_CAMELOT_MAGIC = 45;

/**
 * True when Camelot Teleport after Lalli's cauldron (2772,3623 -> 2757,3478, 20 tiles from Seers' Village
 * Poison Salesman at 2737,3491) beats the ~286t walk around the mountain. Peer banks any unused runes before
 * Thorvald's arena, and `{ noWalkFallback: true }` falls back cleanly to walking if runes are absent.
 */
export function shouldVikingCamelotTele(o: {
    pos: { worldX: number; worldZ: number } | undefined | null;
    magicLevel: number;
    laws: number;
    airs: number;
    hasKegLow: boolean;
}): boolean {
    if (o.hasKegLow || !o.pos || o.magicLevel < VIKING_CAMELOT_MAGIC || o.laws < 1 || o.airs < 5) return false;
    return Math.max(Math.abs(o.pos.worldX - NPC.salesman.at.x), Math.abs(o.pos.worldZ - NPC.salesman.at.z)) > 60;
}

export async function runQuestViking(): Promise<void> {
const q = await openQuest({ cap: 24000, eatAt: 40, food: [...mealIds()], reservedFood: VIKING_RESERVED_FOOD, burst: true });
const FROM = q.stageName('VK_FROM', STAGES);
const from = (s: string) => STAGES.indexOf(FROM) <= STAGES.indexOf(s);
try {
    // A started journal before the Draugen: the trials already done are skipped (the sweep's resume of stages 0-3,
    // packages/workers/src/quest/resume.ts viking; benches extra:sweep-viking-resume-start,
    // extra:sweep-viking-resume-chain and extra:sweep-viking-resume-east2).
    const started = questFlags((q.s as any).client)?.find(f => f.name === 'The Fremennik Trials')?.state === 'started';
    const trials: VikingTrials = started && STAGES.indexOf(FROM) < STAGES.indexOf('draugen')
        ? await readQuestJournalStage(q as never, 'viking', /The Fremennik Trials/i, vikingTrials)
        : { swensen: 0, reveller: 0, sigli: 0, thorvald: 0, olaf: 0, sigmund: 0 };
    if (started) console.log(`VIKING_RESUME ${JSON.stringify({ from: FROM, ...trials })}`);
    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete|completed the\s+trials/i) > 0) questDone = true; });
    const x = () => q.pos()?.worldX ?? 0;
    const z = () => q.pos()?.worldZ ?? 0;
    const lv = () => q.lvl();
    const skill = (name: string): number => q.st()?.skills?.find((k: any) => k.name === name)?.baseLevel ?? 1;
    const msgs = (re: RegExp) => q.msgCount(re);
    const loc = (l: { id: number; x: number; z: number }) => q.findLoc((k: any) => k.id === l.id && Math.abs(k.x - l.x) <= 1 && Math.abs(k.z - l.z) <= 1) ?? q.locAt(l.x, l.z) ?? l;
    const opNo = (l: any, re: RegExp, def = 1) => (l?.optionsWithIndex ?? []).find((o: any) => re.test(o.text))?.opIndex ?? def;
    const closeDlg = async () => { if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 20); };
    const createVikingFlick = (reserve = 4) => {
        const PFM = 14;
        const prayLevel = q.st()?.skills?.find((k: any) => k.name === 'Prayer')?.baseLevel ?? 1;
        const offence = prayLevel >= 43 ? demonOffencePrayers(prayLevel) : [];
        const pts = () => q.st()?.prayers?.prayerPoints ?? 0;
        const meleeXp = () => (q.st()?.skills ?? [])
            .filter((k: any) => k.name === 'Attack' || k.name === 'Strength' || k.name === 'Defence')
            .reduce((sum: number, k: any) => sum + (k.experience ?? 0), 0);
        let hold: { release(): void } | undefined;
        let lastFlick = q.T() - 3;
        let lastHitTick: number | undefined;
        let prevXp = meleeXp();
        return {
            tick(dialogOpen: boolean, protect = true): boolean {
                if (offence.length === 0) return false;
                const curXp = meleeXp();
                if (curXp > prevXp) { prevXp = curXp; lastHitTick = q.T(); }
                if (!hold) {
                    if (pts() <= 4) return false;
                    hold = holdSessionPrayer(q.s.sdk);
                    lastFlick = q.T() - 3;
                }
                const active = q.st()?.prayers?.activePrayers;
                const activeOffence = offence.filter(p => !!active?.[p]);
                const sinceFlick = q.T() - lastFlick;
                const onSwing = lastHitTick !== undefined && (q.T() - lastHitTick) % 4 === 0;
                const ops = vikingMeleePrayerOps({
                    protect,
                    protectOn: !!active?.[PFM],
                    activeOffence,
                    offence,
                    points: pts(),
                    reserve,
                    needFlick: !dialogOpen && (sinceFlick >= 4 || (sinceFlick >= 3 && !onSwing)),
                });
                if (ops.toggles.length > 0 && (!dialogOpen || (protect && !active?.[PFM]))) {
                    for (const idx of ops.toggles) void q.s.direct({ type: 'togglePrayer', prayerIndex: idx, reason: 'SDK' });
                    if (ops.flicked) lastFlick = q.T();
                    return true;
                }
                return false;
            },
            release(): void {
                if (!hold) return;
                const active = q.st()?.prayers?.activePrayers;
                for (const idx of offence) {
                    if (active?.[idx]) void q.s.direct({ type: 'togglePrayer', prayerIndex: idx, reason: 'SDK' });
                }
                // The guard flicks a prayer that a holder left on until the session ends, and each flick clears a Make X craft.
                if (active?.[PFM]) {
                    void q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' });
                }
                hold.release();
                hold = undefined;
            },
        };
    };
    const op = async (label: string, l: { id: number; x: number; z: number }, re: RegExp, done: () => boolean, ticks = 15, tries = 4) => {
        await q.step(label, async () => { if (q.dialogOpen()) await closeDlg(); const k = loc(l); return q.opLoc(k, opNo(k, re)); }, done, ticks, tries);
    };
    const useItem = async (label: string, a: number, b: number, done: () => boolean, ticks = 6) => {
        await q.step(label, async () => { if (q.dialogOpen()) await closeDlg(); return q.useOnItem(a, b); }, done, ticks, 4);
        await closeDlg();
    };
    const useLoc = async (label: string, item: number, l: { id: number; x: number; z: number }, done: () => boolean, ticks = 15) => {
        await q.step(label, async () => { if (q.dialogOpen()) await closeDlg(); return q.useOnLoc(item, loc(l)); }, done, ticks, 4);
        await closeDlg();
    };
    // An inventory op by its text (iop1 Play / Locate); the SDK optionIndex comes from optionsWithIndex.
    const invOp = (id: number, re: RegExp) => {
        const it: any = q.inv().find((i: any) => i.id === id);
        const n = (it?.optionsWithIndex ?? []).find((o: any) => re.test(o.text))?.opIndex ?? 1;
        if (!it) console.log(`WARN invOp: no ${id}`);
        return q.s.direct({ type: 'useInventoryItem', slot: it?.slot ?? 0, optionIndex: n, reason: 'SDK' });
    };
    // One talk: the dialog options matching `pats`, until ok() and the dialog shut.
    // A house door the walker does not open (Swensen's, 2645,3663): the outside tile, the door by tile, the inside tile.
    const enter = async (label: string, d: Door) => {
        if (q.near(d.in.x, d.in.z, 2)) return;
        await q.walk(`${label} door`, [...(d.via ? [{ x: d.via.x, z: d.via.z, tol: 2 }] : []), { x: d.out.x, z: d.out.z, tol: 0 }]);
        await q.openDoor(`${label} door`, d.x, d.z);
        await q.walk(`${label} in`, [{ x: d.in.x, z: d.in.z, tol: 1 }]);
    };
    const talk = async (label: string, who: Who, pats: RegExp[], ok: () => boolean, maxTicks = 120) => {
        await closeDlg();
        const d = (NPC[who] as any).door as Door | undefined;
        if (d) await enter(label, d);
        await q.talk(label, NPC[who].re, pats, ok, NPC[who].at, maxTicks);
        await closeDlg();
        console.log(`STEP ${label} ${q.T()}`);
    };
    const MERCHANT = /merchant's trial/i;
    const BECOME = /becoming a fremennik/i;
    const YES = /^yes\.?$/i;
    // The merchant's step: the "Merchant's trial" option; `ok` is the NPC's line for the step or the new item.
    const merchant = (label: string, who: Who, ok: () => boolean) => talk(`m ${label}`, who, [MERCHANT, YES], ok);
    const got = (id: number) => () => q.has(id);
    // Peer's doors are locked until his trial: the walker plans through them and stalls (trial 3: 82 ticks at 2636,3667).
    q.blockDoor(0, LOC.door1.x, LOC.door1.z);
    q.blockDoor(0, LOC.door2.x, LOC.door2.z);

    // The Draugen (level 69) comes to a Locate within 3 tiles of the NPC that lastHunted names; dead, it charges the
    // talisman (viking_sigil.rs2:192-237). Sigli takes it.
    const draugenTrial = async (reserve: number) => {
        if (q.has(ITEM.talisman)) return;
        // Sigli gives another uncharged talisman when the pack and the bank hold none (viking_sigil.rs2, sigli_started).
        if (!q.has(ITEM.talismanUn)) await talk('sigli talisman again', 'sigli', [BECOME], got(ITEM.talismanUn));
        // The Draugen fight gives its XP to the style the account has set. The style that trains only Strength keeps
        // the Attack and Defence of a build account, and it stays set for Koschei.
        await closeDlg();
        await q.strengthStyle('draugen');
        const nearby = () => (q.st()?.nearbyNpcs ?? []) as any[];
        const tile = (n: any) => ({ x: (n.tileX ?? n.x) as number, z: (n.tileZ ?? n.z) as number });
        const dr = q.ownNpc(OWN_NPCS.draugen).find;
        const here = () => ({ x: x(), z: z() });
        const last = () => lastHunted(here(), nearby().filter(n => (n.optionsWithIndex ?? []).some((o: any) => /^attack/i.test(o.text))).map(tile));
        const beside = (ts: readonly { x: number; z: number }[]) => ts.some(t => q.near(t.x, t.z, 3));
        const reach = clientReach((q.s as any).client, () => ({ ...here(), level: lv() }));
        const open = (t: { x: number; z: number }) => clientBlocked((q.s as any).client, { ...t, level: 0 }) !== true
            && (reach?.({ ...t, level: 0 }, { maxTiles: 8000 }) ?? true);
        const go = async (goal: { x: number; z: number }, rings: number, until: () => boolean, ticks: number) => {
            const from = here(), to = openTileNear(goal, from, rings, t => (t.x !== from.x || t.z !== from.z) && open(t)) ?? { x: 2650, z: 3655 };
            await q.s.direct({ type: 'walkTo', x: to.x, z: to.z, running: true, reason: 'SDK' });
            await q.waitUntil(() => !!dr() || until(), ticks);
        };
        const t0 = q.T();
        let locates = 0, spawns = 0, misses = 0;
        while (!q.has(ITEM.talisman) && locates < VIKING_LOCATE_STEPS && spawns < VIKING_DRAUGEN_SPAWNS && q.T() - t0 < VIKING_DRAUGEN_PHASE_TICKS) {
            await q.guard('draugen');
            if (dr()) {
                spawns++;
                console.log(`DRAUGEN spawn ${spawns} at ${q.T()} ${x()},${z()} locates ${locates}`);
                let fightTicks = 0, lastDrIdx = -1, lastAtk = -99;
                const draugenFlick = createVikingFlick(reserve);
                try {
                    while (!q.has(ITEM.talisman) && fightTicks < VIKING_DRAUGEN_FIGHT_TICKS) {
                        await q.guard('draugen fight');
                        const cur = dr();
                        if (!cur) break;
                        const toggled = draugenFlick.tick(q.dialogOpen(), q.hp() <= DRAUGEN_PROTECT_HP);
                        const inCombat = q.fighting(cur);
                        if (toggled || shouldAttackDraugen(cur.index, q.T(), lastDrIdx, lastAtk, inCombat)) {
                            lastDrIdx = cur.index;
                            lastAtk = q.T();
                            await q.attack(cur);
                        }
                        await q.waitTicks(1);
                        fightTicks++;
                    }
                } finally {
                    draugenFlick.release();
                }
                if (!q.has(ITEM.talisman)) await q.waitUntil(() => q.has(ITEM.talisman) || !!dr(), 4);
                continue;
            }
            // A server that tests the butterfly itself answers each Locate beside the NPC with a direction: then the bot
            // follows the directions.
            const scan = last(), byNpc = scan.length > 0 && misses < 12;
            if (byNpc && !beside(scan)) { await go(scan[0]!, 3, () => beside(last()), 3); locates++; continue; }
            locates++;
            const m0 = msgs(/talisman guides you|draugen is here/i);
            await invOp(ITEM.talismanUn, /locate/i);
            await q.waitUntil(() => msgs(/talisman guides you|draugen is here/i) > m0 || !!dr(), 2);
            const m = (q.st()?.gameMessages ?? []).filter((g: any) => g.type === 0).map((g: any) => g.text).reverse().find((t: string) => /talisman guides you|draugen is here/i.test(t)) ?? '';
            if (/draugen is here/i.test(m) || dr()) { await q.waitUntil(() => !!dr(), 5); continue; }
            const v = DIRS[m.match(/guides you ([a-z-]+)/i)?.[1]?.toLowerCase() ?? ''];
            if (!v) { await q.waitTicks(1); continue; }
            misses++;
            const me = here(), fly = trackedButterfly(me, v, nearby().filter(n => n.id === BUTTERFLY).map(tile));
            console.log(`DRAUGEN ${q.T()} ${me.x},${me.z} scan ${scan.map(t => `${t.x},${t.z}`).join(' ')} points ${v.join()} butterfly ${fly ? `${fly.x},${fly.z}` : 'none'}`);
            if (!byNpc) await go(fly ?? { x: me.x + v[0] * 12, z: me.z + v[1] * 12 }, 8, () => !!fly && q.near(fly.x, fly.z, 1), 4);
        }
        if (!q.has(ITEM.talisman)) await q.fail(`draugen spawns=${spawns} locates=${locates}`);
        q.milestone('draugen');
    };
    let hunterVote = trials.sigli > 1;
    // The trials that start on the way out of the trade chain, at the merchant's own talk (the order of the route of
    // rs-stun-toolkit, MIT, q-fremennik.ts). While the chain is open, the menu has "Ask about becoming a Fremennik" for them.
    // Its clicks differ from a start without that menu, so each has its own recorded plan (talk-plans.json).
    const inChain = (label: string) => trials.sigmund < 15 ? `${label} in chain` : label;
    const startTrial: Partial<Record<Who, () => Promise<void>>> = {
        // Sigli's trial: "What's a Draugen?", "Yes": the uncharged talisman (viking_sigil.rs2:66-90).
        sigli: async () => { if (trials.sigli < 1) await talk(inChain('sigli start'), 'sigli', [BECOME, /what's a draugen/i, YES], got(ITEM.talismanUn)); },
        // Swensen's trial: "Yes" (viking_hallifred.rs2:25-48).
        swensen: async () => { if (trials.swensen < 1) await talk(inChain('swensen start'), 'swensen', [BECOME, YES], () => q.sawText(/sure, it sounds simple enough/i)); },
        // Thorvald's trial: "Yes" (viking_thorvald.rs2:56-66).
        thorvald: async () => { if (trials.thorvald < 1) await talk(inChain('thorvald start'), 'thorvald', [BECOME, YES], () => q.sawText(/what combat's all about/i)); },
        // Manni's trial: "Yes" (viking_reveller.rs2:77-89).
        manni: async () => { if (trials.reveller < 1) await talk(inChain('manni start'), 'manni', [BECOME, YES], () => q.sawText(/set them up, and i'll knock them back/i)); },
    };
    // Swensen's maze below his house: seven portals and the ladder out.
    const maze = async () => {
        await enter('swensen', (NPC.swensen as any).door);
        await op('maze ladder', LOC.mazeTop, /climb/i, () => z() > 9000, 15);
        for (let i = 0; i < PORTALS.length; i++) {
            const p = PORTALS[i]!;
            const land = LANDS[i]!;
            const arrived = () => q.near(land.x, land.z, 2);
            for (let k = 0; k < 4 && !arrived(); k++) {
                await q.guard(`portal ${i + 1}`);
                if (k > 0) console.log(`WARN portal ${i + 1} retry at ${x()},${z()}`);
                await q.opLoc(loc(p), 1);
                await q.waitUntil(arrived, 20);
            }
            await q.waitTicks(2);   // a click in the landing walk is dropped
            if (!arrived()) await q.fail(`portal ${i + 1}`);
        }
        let mazeDone = false;
        for (let k = 0; k < 4 && !mazeDone; k++) {
            await q.opLoc(loc(LOC.mazeExit), 1);
            await q.waitUntil(() => z() < 4000, 15);
            mazeDone = z() < 4000;
        }
        if (!mazeDone) await q.fail('maze exit');
        await q.waitUntil(() => q.sawText(/finished my maze/i), 6);
        await closeDlg();
        q.milestone('swensen');
    };

    const lyre = () => q.has(ITEM.lyreUnstrung) || q.has(ITEM.lyreStrung) || q.has(ITEM.lyreEnchanted);
    const cutBranch = async () => {
        if (q.has(ITEM.branch)) return;
        await q.walk('to tree', [{ x: LOC.tree.x, z: LOC.tree.z - 1, tol: 2 }]);
        await op('tree', LOC.tree, /cut/i, got(ITEM.branch), 12);
    };

    if (from('start')) {
        // 1. Brundt: "Do you have any quests?", "Yes, I am interested.", "I want to become a Fremennik!" (%viking 1).
        if (!started) {
            await talk('brundt start', 'brundt', [/do you have any quests/i, /yes, i am interested/i, /i want to become a fremennik/i], () => q.sawText(/where and how do i start/i));
            q.milestone('started');
        }
    }
    if (from('olaf1')) {
        // 5. Olaf's trial: "Yes" (viking_olaf.rs2:52-61). The tree and Lalli need it.
        if (trials.olaf < 1) await talk('olaf start', 'olaf', [YES], () => q.sawText(/i'll have your vote in no time/i));
        // 6. The musical tree (axe, Woodcutting 40): a branch; carve into unstrung lyre while walking to Lalli.
        if (!lyre()) await cutBranch();
        // `craft_unstrung_lyre` runs `p_delay(0)` (viking_olaf.rs2:181): wait for the carved lyre before walking to Lalli
        // so `q.walk` does not send a same-tick `MoveClick` while `delayed=true`.
        if (!lyre()) {
            await q.useOnItem(ITEM.knife, ITEM.branch);
            await q.waitUntil(lyre, 3);
        }
        // The rock is Askeladden's (olaf 3); Lalli at olaf 1 or 2 answers "Other human?" the same (viking_troll.rs2:47-70).
        if (!q.has(ITEM.rock)) {
            await q.walk('to lalli', [{ x: NPC.lalli.at.x, z: NPC.lalli.at.z, tol: 4 }]);
            if (!lyre()) await useItem('lyre', ITEM.knife, ITEM.branch, got(ITEM.lyreUnstrung));
            // 7. Lalli: "Other human?" (olaf 2, viking_troll.rs2:62-70).
            await talk('lalli 1', 'lalli', [/other human/i], () => q.sawText(/human call itself askeladden/i));
            // 8. Askeladden: the pet rock (olaf 3, viking_askelapen.rs2:31-58).
            await talk('askeladden rock', 'askel', [BECOME], got(ITEM.rock));
        } else if (!lyre()) await useItem('lyre', ITEM.knife, ITEM.branch, got(ITEM.lyreUnstrung));
        q.milestone('olaf1');
    }
    if (from('chain')) {
        // 9. The merchant's trade chain out (viking_sigmund.rs2:45-61 and each NPC's merchant label).
        if (trials.sigmund < 1) await talk('sigmund start', 'sigmund', [YES], () => q.sawText(/where to start looking for this flower/i));
        // Step 1 and 2 print the same journal lines: a sailor already asked points to Olaf (viking_sailor.rs2:49-51).
        // A chain item held is step 14: the way out is done.
        const back = VIKING_CHAIN_BACK.some(id => q.has(id));
        const out: [string, Who, () => boolean][] = [
            ['sailor', 'sailor', () => q.sawText(/musical bone in my entire body|the only musician i know of/i)],
            ['olaf', 'olaf', () => q.sawText(/sturdy boots to replace/i)],
            ['yrsa', 'yrsa', () => q.sawText(/sturdy boots for olaf/i)],
            ['brundt', 'brundt', () => q.sawText(/let the entire tribe know/i)],
            ['sigli', 'sigli', () => q.sawText(/custom bowstring, balanced/i)],
            ['skulgrimen', 'skul', () => q.sawText(/this fish is unique/i)],
            ['fisherman', 'fisherman', () => q.sawText(/secret map of the/i)],
            ['swensen', 'swensen', () => q.sawText(/no less than a weather forecast/i)],
            ['peer', 'peer', () => q.sawText(/require a bodyguard/i)],
            ['thorvald', 'thorvald', () => q.sawText(/give up their champions/i)],
            ['manni', 'manni', () => q.sawText(/she might change her mind/i)],
            ['thora', 'thora', () => q.sawText(/nothing but a pest/i)],
            ['askeladden', 'askel', got(ITEM.note2)],
        ];
        // The merchant at index i sets sigmund step i + 2.
        for (const [i, [label, who, ok]] of out.entries()) {
            await startTrial[who]?.();
            if (!back && trials.sigmund < i + 2) await merchant(label, who, ok);
            if (who === 'swensen' && trials.swensen < 2) await maze();
        }
        q.milestone('promise');
        // 10. And back: each NPC swaps the item (the item checks come first in each merchant label).
        const swaps: [string, Who][] = [
            ['thora cocktail', 'thora'], ['manni token', 'manni'], ['thorvald note', 'thorvald'], ['peer forecast', 'peer'],
            ['swensen map', 'swensen'], ['fisherman fish', 'fisherman'], ['skulgrimen string', 'skul'], ['sigli map', 'sigli'],
            ['brundt note', 'brundt'], ['yrsa boots', 'yrsa'], ['olaf song', 'olaf'], ['sailor flower', 'sailor'],
        ];
        for (let i = vikingChainBackFrom(id => q.has(id)); i < swaps.length; i++) {
            const [label, who] = swaps[i]!;
            // The west side of the village, between Peer and Swensen, has the guards that lastHunted names. The prayer
            // points come back in Seers' Village.
            if (who === 'swensen' && !hunterVote && q.has(ITEM.talismanUn)) await draugenTrial(4);
            if (who === 'sigli' && q.has(ITEM.talisman)) {
                await talk('sigli vote in chain', 'sigli', [BECOME], () => !q.has(ITEM.talisman));
                hunterVote = true;
                q.milestone('sigli');
            }
            await merchant(label, who, got(VIKING_CHAIN_BACK[i + 1]!));
        }
        await talk('sigmund vote', 'sigmund', [], () => !q.has(ITEM.flower));
        q.milestone('sigmund');
    }
    // A death can take the goods of this block from a run that is past it: they are made again before their trial
    // (bench '^extra:sweep-viking-lost-').
    const lost = vikingLost(STAGES.indexOf(FROM), id => q.cnt(id));
    // The Reveller's keg of beer from the longhall, the low-alcohol beer into it, and the contest. False when the Reveller
    // hears the swap, because no strange object is in the pipe, or wins the contest, because the beer is not swapped.
    // With first set, a refusal or a lost contest ends the step. The pages of it stay readable, so a second contest does not look for them.
    const contest = async (first: boolean): Promise<boolean> => {
        const caught = () => q.sawText(/thinking of cheating my test/i), won = () => q.sawText(/mighty fine drinking legs|you can probably outdrink me/i);
        await q.walk('to keg', [{ x: 2660, z: 3675, tol: 1 }]);
        await q.step('take keg', () => {
            const g = (q.st()?.groundItems ?? []).find((o: any) => o.id === ITEM.keg);
            return q.s.direct({ type: 'pickupItem', x: g?.x ?? 2660, z: g?.z ?? 3676, itemId: ITEM.keg, reason: 'SDK' });
        }, got(ITEM.keg), 8, 4);
        if (q.has(ITEM.kegLow)) await q.step('swap keg', async () => { if (q.dialogOpen()) await closeDlg(); return q.useOnItem(ITEM.keg, ITEM.kegLow); }, () => !q.has(ITEM.kegLow) || (first && caught()), 8, 4);
        if (q.has(ITEM.kegLow)) { await closeDlg(); return false; }
        await closeDlg();
        await talk('manni contest', 'manni', [YES], () => won() || (first && q.sawText(/i guessh i win then/i)), 160);
        return won();
    };
    let drunk = false;
    if (vikingDrinksNext(STAGES.indexOf(FROM), id => q.cnt(id))) {
        drunk = await contest(true);
        console.log(`VIKING_CONTEST_FIRST ${JSON.stringify({ won: drunk, keg: q.has(ITEM.kegLow) })}`);
        // A lost contest takes the keg of beer with what was in it. A won one needs neither again.
        Object.assign(lost, { keg: !drunk && !q.has(ITEM.kegLow), cracker: !drunk });
    }
    if (drunk) q.milestone('manni');
    if (from('east2') || lost.lyre || lost.keg || lost.cracker) {
        const drink = from('manni') && !drunk;
        if (!from('east2')) console.log(`VIKING_EAST_AGAIN ${JSON.stringify({ from: FROM, ...lost })}`);
        // 11. Lalli's cauldron: the rock, cabbage, potato and onion (olaf 5, viking_troll.rs2:96-125); Lalli: the fleece.
        // A resumed run skips each step whose item it holds: fleece, then wool, then the strung lyre.
        const strung = () => q.has(ITEM.lyreStrung) || q.has(ITEM.lyreEnchanted);
        const wool = () => q.has(ITEM.wool) || strung();
        const fleece = () => q.has(ITEM.fleece) || wool();
        // Askeladden gives another rock when the account holds none (viking_askelapen.rs2). The stew keeps what is in it.
        if (!fleece() && !q.has(ITEM.rock)) await talk('askeladden rock again', 'askel', [BECOME], got(ITEM.rock));
        if (!lyre()) {
            await cutBranch();
            await useItem('lyre again', ITEM.knife, ITEM.branch, got(ITEM.lyreUnstrung));
        }
        if (!fleece()) {
            await q.walk('to cauldron', [{ x: LOC.cauldron.x - 1, z: LOC.cauldron.z, tol: 2 }]);
            // The cauldron takes each held ingredient again (viking_troll.rs2:110-136); the rock is gone once it is in.
            for (const id of [ITEM.rock, ITEM.cabbage, ITEM.potato, ITEM.onion]) if (q.has(id)) await useLoc(`stew ${id}`, id, LOC.cauldron, () => !q.has(id));
            await talk('lalli fleece', 'lalli', [], got(ITEM.fleece));
        }
        // 12. Seers' Village: Camelot Teleport from Lalli's cauldron (2772,3623 -> 2757,3478, 20 tiles from
        // Poison Salesman 2737,3491) skips the ~286t walk around the mountain when 1 Law + 5 Air are staged.
        if (shouldVikingCamelotTele({
            pos: q.pos(),
            magicLevel: q.st()?.skills?.find((k: any) => k.name === 'Magic')?.baseLevel ?? 1,
            laws: q.cnt(VIKING_LAW_RUNE),
            airs: q.cnt(VIKING_AIR_RUNE),
            hasKegLow: !drink || q.has(ITEM.kegLow),
        })) {
            await q.teleport('camelot teleport', 'magic:camelot_teleport', VIKING_CAMELOT_DEST.x, VIKING_CAMELOT_DEST.z, { noWalkFallback: true });
        }
        // The poison salesman's low-alcohol keg ("Talk about the Fremennik Trials", "Yes").
        if (drink && !q.has(ITEM.kegLow)) await talk('salesman keg', 'salesman', [/fremennik trials/i, YES], got(ITEM.kegLow), 200);
        // 13. The spinning wheel: golden wool; on the lyre: the strung lyre (Fletching 25).
        // The wheel is upstairs (level 1) in the house east of the bank: door 2716,3472, ladder 2715,3470.
        if (!wool()) {
            await enter('wheel house', { out: { x: 2717, z: 3472 }, x: 2716, z: 3472, in: { x: 2715, z: 3471 } });
            await op('wheel ladder', { id: 1747, x: 2715, z: 3470 }, /climb-up/i, () => lv() === 1, 10);
            await useLoc('spin', ITEM.fleece, LOC.wheel, got(ITEM.wool), 12);
            // 14. Down and north: weave stringing the lyre into the walk north to the council workman.
            await op('wheel ladder down', { id: 1746, x: 2715, z: 3470 }, /climb-down/i, () => lv() === 0, 10);
            await q.openDoor('wheel house door', 2716, 3472);
        }
        // The church of Seers' Village is 8 tiles off this way. The offence prayers of the Draugen and of Koschei's first
        // three forms take about 100 points.
        const prayer = () => ({ base: skill('Prayer'), points: q.st()?.prayers?.prayerPoints ?? 0 });
        const seers = () => lv() === 0 && q.near(SEERS_ALTAR.x, SEERS_ALTAR.z, 60);
        if (seers() && prayer().base >= 43 && prayer().base - prayer().points >= VIKING_PRAY_SHORT) {
            await q.s.direct({ type: 'walkTo', x: SEERS_ALTAR.stand.x, z: SEERS_ALTAR.stand.z, running: true, reason: 'SDK' });
            if (!strung()) await q.useOnItem(ITEM.wool, ITEM.lyreUnstrung);
            await q.walk('to seers altar', [{ x: SEERS_ALTAR.stand.x, z: SEERS_ALTAR.stand.z, tol: 2 }]);
            await op('seers altar', SEERS_ALTAR, /pray/i, () => prayer().points >= prayer().base, 6);
            q.milestone('prayed');
        }
        // 14a. Buy 1 Beer (2 gp, unlimited stock, area_seers/scripts/bartender.rs2:4-44) from the Forester's Arms
        // bartender (2690,3493), directly along the walk from Seers' wheel house (2716,3472) to Council Workman (2655,3592).
        const cracker = () => !drink || q.has(ITEM.cracker) || q.has(ITEM.crackerLit);
        if (!cracker() && vikingNeedsBeer(id => q.has(id))) {
            if (!strung()) {
                await q.s.direct({ type: 'walkTo', x: NPC.foresters.at.x, z: NPC.foresters.at.z, running: true, reason: 'SDK' });
                await q.useOnItem(ITEM.wool, ITEM.lyreUnstrung);
            }
            await talk('foresters beer', 'foresters', [/beer please/i], got(ITEM.beer), 30);
        }
        if (!cracker() || !strung()) {
            await q.s.direct({ type: 'walkTo', x: NPC.workman.at.x, z: NPC.workman.at.z + 1, running: true, reason: 'SDK' });
            if (!strung()) await q.useOnItem(ITEM.wool, ITEM.lyreUnstrung);
            await q.walk('to workman', [{ x: NPC.workman.at.x, z: NPC.workman.at.z + 1, tol: 3 }]);
            if (!strung()) await useItem('string lyre', ITEM.wool, ITEM.lyreUnstrung, got(ITEM.lyreStrung));
        }
        if (!cracker()) {
            await q.step('workman', async () => {
                const n = q.npc(NPC.workman.re);
                if (!n) return q.walk('to workman', [{ x: NPC.workman.at.x, z: NPC.workman.at.z + 1, tol: 3 }]);
                return q.useOnNpc(ITEM.beer, n);
            }, got(ITEM.cracker), 20, 4);
            await closeDlg();
        }
        if (!q.has(ITEM.lyreEnchanted)) {
            await q.walk('to altar', [{ x: LOC.altar.x, z: LOC.altar.z + 1, tol: 1 }]);
            await useLoc('altar', ITEM.rawShark, LOC.altar, got(ITEM.lyreEnchanted));
        }
        q.milestone('east2');
    }
    if (from('draugen')) {
        if (!hunterVote) {
            await draugenTrial(VIKING_KOSCHEI_POINTS);
            await talk('sigli vote', 'sigli', [], () => !q.has(ITEM.talisman));
            q.milestone('sigli');
        }
    }
    if (from('manni') && !drunk) {
        // 17. Light firecracker while walking to the longhall pipe (viking_reveller.rs2:240-290).
        await q.s.direct({ type: 'walkTo', x: LOC.pipe.x + 1, z: LOC.pipe.z, running: true, reason: 'SDK' });
        if (!q.has(ITEM.crackerLit)) await q.useOnItem(ITEM.tinderbox, ITEM.cracker);
        await q.walk('to pipe', [{ x: LOC.pipe.x + 1, z: LOC.pipe.z, tol: 1 }]);
        if (!q.has(ITEM.crackerLit)) await useItem('light cracker', ITEM.tinderbox, ITEM.cracker, got(ITEM.crackerLit));
        await op('pipe', LOC.pipe, /put/i, () => !q.has(ITEM.crackerLit), 12);
        await closeDlg();
        if (!await contest(false)) await q.fail('the contest of the Reveller is lost');
        q.milestone('manni');
    }
    if (from('olaf')) {
        // 18. The backstage door (with the enchanted lyre, viking_olaf.rs2:488-500); the lyre played on the stage
        // (2655-2662,3682-3685, :226-232,385-425).
        // `q.walk` can trigger the backstage door opener itself (`open_and_close_door2` teleports onto 2667,3683 + `p_delay(1)`
        // before stepping through to 2666,3683, open_and_close_doors.rs2:53-59); wait out that 2-tick step before fallback `op`.
        await q.walk('to backstage', [{ x: LOC.backstage.x, z: LOC.backstage.z, tol: 0 }]);
        if (x() === LOC.backstage.x && z() === LOC.backstage.z) {
            await q.waitUntil(() => x() < LOC.backstage.x, 2);
        }
        if (x() >= LOC.backstage.x) {
            await op('backstage door', LOC.backstage, /open/i, () => x() < LOC.backstage.x, 10);
        }
        await closeDlg();
        await q.walk('to stage', [{ x: 2660, z: 3683, tol: 1 }]);
        // `[opheld1,viking_enchanted_strung_lyre]` runs `p_stopaction` + `mes("You withdraw your lyre.")` + 17t `@play_lyre_longhall`
        // (viking_olaf.rs2:271-273,397-424). Exiting `q.step` on `withdraw your lyre` prevents `sendUntil` from resending into the `p_delay`.
        const withdraw0 = msgs(/withdraw your lyre/i);
        await q.step('play', () => invOp(ITEM.lyreEnchanted, /play/i), () => msgs(/completed the bard's trial/i) > 0 || msgs(/withdraw your lyre/i) > withdraw0, 10, 3);
        await q.waitUntil(() => msgs(/completed the bard's trial/i) > 0, 40);
        await closeDlg();
        q.milestone('olaf');
        // The stage (2655-2662,3682-3685) has no way down to the hall: its only exit is the backstage door, free from inside
        // (viking_olaf.rs2:492-497). The planner treats that door as open, so the bot leaves by name before it walks on.
        await q.walk('to backstage out', [{ x: LOC.backstage.x - 1, z: LOC.backstage.z, tol: 0 }]);
        await op('backstage door out', LOC.backstage, /open/i, () => x() >= LOC.backstage.x, 10);
        await closeDlg();
    }
    if (from('peer')) {
        // 19. Peer: "Ask about becoming a Fremennik", "Yes", "Yes": the riddle set and everything banked
        // (viking_peer.rs2:18-45,160-215).
        // Peer banks the food and Koschei's first 3 forms cost up to 45 hp; only form 4 ends in the trial's safe death.
        // With Protect from Melee held from KOSCHEI_PROTECT_HP down, a lower start makes form 4 shorter.
        const eatBelow = koscheiEatBelow(skill('Prayer') >= 43 ? q.st()?.prayers?.prayerPoints ?? 0 : 0, koscheiProtectHp(skill('Attack'), skill('Strength')));
        const room = () => vikingSeerHouse({ x: x(), z: z(), level: lv() });
        const inside = room() !== undefined;
        // A stop in the house keeps the trial's items. The first door takes them all (viking_peer.rs2:283-286), and the
        // riddle stays solved: the bot goes out by it and starts the puzzle again.
        if (inside && q.inv().length > 0) {
            if (room() === 'east') await op('seer ladder back', LOC.downLadder, /climb/i, () => lv() === 2, 10);
            if (room() === 'up') await op('seer trapdoor back', LOC.trapdoorWest, /climb/i, () => lv() === 0, 10);
            await op('seer door back', LOC.door1, /open/i, () => room() === undefined, 10);
            await closeDlg();
            // The herring that the range cooked is no trial item: the door leaves it, and the lock lets nobody in with one.
            for (const i of q.inv()) await q.step('drop trial rest', () => q.s.direct({ type: 'dropItem', slot: i.slot, reason: 'SDK' }), () => !q.has(i.id), 3, 3);
        }
        for (let i = 0; i < 4 && !inside && q.hp() < eatBelow; i++) {
            const f = q.meal();
            if (!f) break;
            await q.s.direct({ type: 'useInventoryItem', slot: f.item.slot, optionIndex: f.opIndex, reason: 'SDK' });
            await q.waitTicks(3);
        }
        const bare = () => q.inv().length === 0 && !(q.st()?.equipment ?? []).some((e: any) => e?.id > 0);
        // An empty pack does not tell whether Peer set the riddle: without it his door sends the bot away.
        const cameBare = bare();
        if (!inside) await talk('peer start', 'peer', [BECOME, YES], () => bare() && (!cameBare || q.sawText(/the task is done/i)));
        q.milestone('banked');
        // 20. The door: "Read the riddle"; the lock set from A A A A; "You have solved the riddle!". Once solved, the door
        // opens at once.
        if (!room()) await q.walk('to seer door', [{ x: LOC.door1.x, z: LOC.door1.z, tol: 0 }]);
        const solved = () => msgs(/solved the riddle/i) > 0 || room() !== undefined;
        const btn = (n: number) => q.s.direct({ type: 'clickComponent', componentId: componentId(`combolockdoor:com_${n}`), reason: 'SDK' });
        for (let k = 0; k < 3 && !solved(); k++) {
            await q.guard('riddle');
            await q.opLoc(loc(LOC.door1), 1);
            await q.waitUntil(() => q.dialogOpen() || solved(), 10);
            if (solved()) break;
            await q.converse([/read the riddle/i], () => !q.dialogOpen() && q.sawText(/what am i/i), 30);
            await q.waitTicks(2);
            const r = RIDDLES.find(([re]) => q.sawText(re));
            if (!r) { console.log('WARN riddle text not seen'); continue; }
            let clicks = 0;
            for (let lock = 0; lock < 4; lock++) {
                const t = r[1][lock]!;
                const up = t <= 13;
                for (let i = 0; i < (up ? t : 26 - t); i++) {
                    await btn(47 + lock * 2 + (up ? 1 : 0));
                    if (++clicks % 4 === 0) await q.waitTicks(1);
                }
            }
            if (clicks % 4 !== 0) await q.waitTicks(1);
            await btn(57);
            await q.waitUntil(() => msgs(/solved the riddle|failed to solve/i) > 0, 4);
        }
        if (!solved()) await q.fail('riddle');
        q.milestone('riddle');
        await op('seer door in', LOC.door1, /open/i, () => z() <= 3666, 10);
        // 21. Up the ladder (level 2): the coins, the red herring cooked to the red goop, the jug and bucket.
        await op('seer ladder up', LOC.upLadder, /climb/i, () => lv() === 2, 10);
        // A disk that an earlier visit put in the mural stays there and is gone from its head (viking_peer.rs2:487-505).
        const disk1In = () => q.sawText(SEER_HEAD_HOLES.unicorn), disk2In = () => q.sawText(SEER_HEAD_HOLES.bull);
        await op('unicorn', LOC.unicorn, /study/i, () => q.has(ITEM.redCoin) || disk1In(), 10);
        await op('bull', LOC.bull, /study/i, () => q.has(ITEM.plainCoin) || disk2In(), 10);
        if (!disk2In()) {
            const red = q.cnt(ITEM.redCoin) + 1;
            await op('bookcase', LOC.bookcase, /search/i, got(ITEM.herring), 10);
            await useLoc('herring', ITEM.herring, LOC.range, got(ITEM.splat));
            await useItem('red coin', ITEM.splat, ITEM.plainCoin, () => q.cnt(ITEM.redCoin) >= red);
        }
        await op('chest open', LOC.chest, /open/i, () => !!q.findLoc((l: any) => l.x === LOC.chest.x && l.z === LOC.chest.z && /search/i.test((l.options ?? []).join(' '))), 10);
        await op('chest search', LOC.chest, /search/i, got(ITEM.jug0), 10);
        await op('cupboard open', LOC.cupboard, /open/i, () => !!q.findLoc((l: any) => l.x === LOC.cupboard.x && l.z === LOC.cupboard.z && /search/i.test((l.options ?? []).join(' '))), 10);
        await op('cupboard search', LOC.cupboard, /search/i, got(ITEM.bucket0), 10);
        // 22. 4 gallons: bucket 5 -> jug (bucket 2), jug emptied, bucket 2 -> jug (jug 2), bucket 5 -> jug (bucket 4);
        // bucket 4 on the chest with scales: the vase (viking_peer.rs2:559-575). The vase filled at the tap.
        await useLoc('fill bucket', ITEM.bucket0, LOC.tap, got(ITEM.bucket5));
        await useItem('bucket to jug', ITEM.bucket5, ITEM.jug0, got(ITEM.bucket2));
        await useLoc('empty jug', ITEM.jug3, LOC.drain, got(ITEM.jug0));
        await useItem('bucket to jug 2', ITEM.bucket2, ITEM.jug0, got(ITEM.jug2));
        await useLoc('fill bucket 2', ITEM.bucket0, LOC.tap, got(ITEM.bucket5));
        await useItem('bucket to jug 3', ITEM.bucket5, ITEM.jug2, got(ITEM.bucket4));
        await useLoc('scales', ITEM.bucket4, LOC.scales, got(ITEM.vase));
        await useLoc('fill vase', ITEM.vase, LOC.tap, got(ITEM.vaseWater));
        // 23. Down the trapdoor to the east room: the 2 red coins in the mural give the lid (:1000-1022).
        await op('trapdoor open', LOC.trapdoor, /open/i, () => !!q.findLoc((l: any) => l.x === LOC.trapdoor.x && l.z === LOC.trapdoor.z && /climb/i.test((l.options ?? []).join(' '))), 10);
        await op('trapdoor down', LOC.trapdoor, /climb/i, () => lv() === 0, 10);
        if (!disk1In()) await useLoc('mural 1', ITEM.redCoin, LOC.mural, () => q.cnt(ITEM.redCoin) <= 1);
        if (!disk2In()) await useLoc('mural 2', ITEM.redCoin, LOC.mural, got(ITEM.lid));
        else await op('mural lid', LOC.mural, /study/i, got(ITEM.lid), 10);
        // 24. Up again: the lid on the vase, the frozen table (the key in ice), the range (the key).
        await op('seer ladder up 2', LOC.downLadder, /climb/i, () => lv() === 2, 10);
        await useItem('lid', ITEM.lid, ITEM.vaseWater, got(ITEM.vaseLidWater));
        await useLoc('freeze', ITEM.vaseLidWater, LOC.frozen, got(ITEM.keyIce));
        await useLoc('thaw', ITEM.keyIce, LOC.range, got(ITEM.key));
        // 25. Down and out of the east door with the key (%viking + 1, :1035-1057).
        await op('trapdoor open 2', LOC.trapdoor, /open|climb/i, () => lv() === 0 || !!q.findLoc((l: any) => l.x === LOC.trapdoor.x && l.z === LOC.trapdoor.z && /climb/i.test((l.options ?? []).join(' '))), 10);
        if (lv() !== 0) await op('trapdoor down 2', LOC.trapdoor, /climb/i, () => lv() === 0, 10);
        await q.walk('to seer door 2', [{ x: LOC.door2.x, z: LOC.door2.z - 1, tol: 0 }]);
        await useLoc('seer door out', ITEM.key, LOC.door2, () => z() >= LOC.door2.z, 10);
        await closeDlg();
        q.milestone('peer');
    }
    if (from('thorvald')) {
        // 26. Thorvald's ladder (level 2 arena); Koschei after 20-70 ticks; 4 forms; the bot fights until its own
        // "death", which passes the trial and puts it on the balcony (2667,3692 level 1).
        // Unarmed, the fight gives its XP to the style the account has set: Kick trains only Strength, so a build
        // account keeps its Attack and Defence (research/pvp-fight-loop.md, "Quest routes of the builds").
        await closeDlg();
        await q.strengthStyle('koschei');
        if (z() > 9000) {
            const up = () => q.findLoc((l: any) => (l.id === 4188 || /ladder/i.test(l.name ?? '')) && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text)));
            if (!up()) await q.walk('to arena ladder out', [{ x: 2671, z: 10098, tol: 3 }]);
            await q.step('arena ladder up', () => { const l = up(); return l ? q.opLoc(l, q.opIndex(l, /climb-up/i)) : q.waitTicks(1); }, () => z() < 9000, 15, 4);
        }
        await q.walk('to warrior ladder', [{ x: LOC.warriorLadder.x, z: LOC.warriorLadder.z - 1, tol: 1 }]);
        await op('warrior ladder', LOC.warriorLadder, /climb-down/i, () => z() > 9000, 12);
        const ko = q.ownNpc(OWN_NPCS.koschei).find;
        const t1 = q.T();
        let lastId = 0, engagedId = 0, lastHit = -99, lastCombatTick = q.T(), prevHp = q.hp(), blind = false, gone = 0, tries = 0;
        // A planned stop waits for the end of the trial: no way leads out of the fight, and a login after a cut one has few
        // hitpoints and no food. The server ends a loss here without a death (viking_thorvald.rs2
        // combat_viking_damage_player), so the hold needs no hitpoints.
        const trial = await q.holdStop({ calm: true });
        // Peer banked the food, and the fight ends at 0 hp by design: no retreat here.
        q.planLowHp(true);
        const koscheiFlick = createVikingFlick(KOSCHEI_PROTECT_POINTS), protectHp = koscheiProtectHp(skill('Attack'), skill('Strength'));
        try {
            while (z() > 9000 && q.T() - t1 < KOSCHEI_TICKS) {
                await q.guard('koschei');
                // A level-up window opens in the fight of an account under Strength 99. The bot does not stop to close it:
                // the wait cost about 300 ticks in which the form healed and the prayer guard, which does not flick with a
                // window open, held Protect from Melee until the points ran out (practice: a build with Defence 7 died to
                // the third form). The next attack closes the window.
                const n = ko();
                if (!n) {
                    koscheiFlick.release();
                    // Each form leaves after 1,000 ticks (viking_thorvald.rs2 npc_add and npc_changetype). An account with a
                    // low Attack level can lose a form to that limit. The ladder up ends the trial, and the ladder down
                    // starts it again with the first form (viking_warrior_ladder_up, spawn_viking_enemy).
                    if (lastId !== 0 && ++gone > KOSCHEI_GONE && tries < KOSCHEI_TRIES) {
                        tries++; gone = 0; lastId = 0; engagedId = 0; blind = false; lastHit = -99;
                        console.log(`KOSCHEI left at ${q.T()}, try ${tries + 1}`);
                        const up = () => q.findLoc((l: any) => /ladder/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text)));
                        if (!up()) await q.walk('to arena ladder', [{ x: 2671, z: 10098, tol: 3 }]);
                        await q.step('arena ladder up', () => { const l = up(); return l ? q.opLoc(l, q.opIndex(l, /climb-up/i)) : q.waitTicks(1); }, () => z() < 9000, 15, 4);
                        await q.walk('to warrior ladder again', [{ x: LOC.warriorLadder.x, z: LOC.warriorLadder.z - 1, tol: 1 }]);
                        await op('warrior ladder again', LOC.warriorLadder, /climb-down/i, () => z() > 9000, 12);
                    }
                    await q.waitTicks(1);
                    continue;
                }
                gone = 0;
                const toggled = isKoscheiProtectForm(n.id) ? koscheiFlick.tick(q.dialogOpen(), q.hp() <= protectHp) : (koscheiFlick.release(), false);
                // A new form shows the empty health bar of the form before it until the first hit. The prayer guard reads an
                // attack on such a target as an input that is not an attack, and then holds Protect from Melee until the
                // points run out (packages/core/src/prayer-guard.ts attackTarget). So the bot sends the attack again in
                // the tick the bar is live.
                const curHp = q.hp();
                if (curHp !== prevHp || q.pos()?.combat?.inCombat) {
                    lastCombatTick = q.T();
                    prevHp = curHp;
                }
                const live = (n as any).hp !== 0;
                const koscheiAct = decideKoscheiAttack({
                    hp: curHp,
                    npcId: n.id,
                    lastId,
                    tick: q.T(),
                    lastHit,
                    toggled,
                    blind,
                    live,
                    animId: q.pos()?.animId,
                    dialogOpen: q.dialogOpen(),
                    engaged: engagedId === n.id,
                    lastCombatTick,
                });
                if (koscheiAct === 'transition') {
                    console.log(`KOSCHEI ${n.id} at ${q.T()} hp=${curHp}`);
                    lastId = n.id;
                    lastHit = q.T() - 6;
                    lastCombatTick = q.T();
                    blind = !live;
                } else if (koscheiAct === 'attack') {
                    blind = !live;
                    if (n.id !== lastId) console.log(`KOSCHEI ${n.id} at ${q.T()} hp=${curHp}`);
                    lastId = n.id; engagedId = n.id; lastHit = q.T(); lastCombatTick = q.T();
                    await q.attack(n);
                }
                await q.waitTicks(1);
            }
        } finally {
            koscheiFlick.release();
            trial.release();
        }
        if (z() > 9000) await q.fail('koschei');
        q.milestone('koschei');
        await q.waitTicks(4);
        q.planLowHp(false);
        await closeDlg();
        await op('balcony down', LOC.warriorDown, /climb-down/i, () => lv() === 0, 10);
        q.milestone('thorvald');
    }
    // 27. Brundt: 7 votes; he queues the completion (viking_brundt.rs2:26-31).
    await talk('brundt end', 'brundt', [], () => questDone, 60);
    await q.waitUntil(() => questDone, 10);
    off();
    if (!questDone) await q.fail('no quest complete message');
    q.milestone('done');
    await q.end(true, 'qp=3');
} catch (e) {
    await q.fail(`error ${(e as Error).message}`);
}
}

if (import.meta.main || !!(globalThis as { QUEST_SESSION?: unknown }).QUEST_SESSION) {
    await runQuestViking();
}
