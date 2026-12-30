// Hero's Quest as a pair. Usage: bun scripts/generated/quest-hero.ts <blackarm> [phoenix=<blackarm>p]
// To stage a started Phoenix helper alone: bun scripts/generated/quest-hero.ts <phoenix> --prepare-helper.
// Presets: <blackarm> quest_hero, <phoenix> quest_hero_helper (both outside the Heroes' Guild door; every skill 99; nothing
// worn: Entrana bans weapons and armour). Reward: 1 QP and the guild (quests/quest_hero/scripts/quest_hero.rs2).
// Route, order, regions and dialogue answers are adapted from rs-stun-toolkit `q-heros-quest.ts` (MIT,
// research/stun-toolkit-LICENSE.txt), which ran both accounts in 1745-1803 ticks in their lockstep sim. Our SDK reads no
// varps, so every step gates on items, position and dialogue text.
//
// Why two accounts: only a Phoenix member at stage >= 4 can attack Grip (npcs/grip.rs2:59-65); only a Black Arm member can
// get the misc key and open the treasure room (grip.rs2:1-17, :48-56, locs/brimhaven_scarface_mansion.rs2:61-72).
//  - Both: Achietties (start), the Ice Queen's ice gloves (White Wolf Mountain ladder maze behind the hero rockslide), the
//    Entrana firebird's feather (ice gloves worn, no weapons or armour in the pack), the lava eel (Gerrant's slime, the
//    harralander potion, a fishing rod, the dusty key gate, the lava, a fire), the armband, Achietties.
//  - The mansion: Black Arm: Grubor "Four leaved clover", Trobert (ID papers), black armour worn, Garv, Grip (papers, then
//    "Anything I can do now?": misc key), the key to the Phoenix member outside Garv's door. Phoenix: Alfonse "gherkins",
//    the kitchen, Charlie, the panel, the garden, the side door with the key. Black Arm opens Grip's drinks cabinet beside
//    a pirate guard, so Grip walks to 2777,3198 (brimhaven_scarface_mansion.rs2:9-35). The Phoenix member hits him through
//    the arrow slit of the side room, Black Arm takes his keys, the treasure door, the chest (2 candlesticks).
//  - Quest doors teleport (doors/scripts/open_and_close_doors.rs2:9-38): on the door tile you go to the far side, from
//    anywhere else you land on the door tile. So every quest door is used from an exact tile, and blocked for the planner.
import { openQuest, readQuestJournalStage } from './quest-lib';
import { castable, isArdougneTeleportUnlocked } from '../../packages/workers/src/quest/teleport-runes';
import { FIRE_SPELLS, FIRE_STAVES } from '../../packages/workers/src/quest/fire-spells';
import {
    HERO_BLACKARM,
    HERO_JOURNAL_TITLE,
    heroArdougneDepositPlan,
    heroBlackArmPlan,
    heroBlackArmStage,
    heroIceWeaponId,
    heroQuestCap,
    HERO_SARIM_KEEP, heroSarimAirs,
    HERO_VIALS,
} from '../../packages/workers/src/quest/hero-resume';
import { bettyAsks } from '../../packages/workers/src/quest/passing-stops';
import { DRUID_FOOD_MIN, DRUID_PLAIN_FOOD, FALADOR_WATERPUMP, brewHarralander, fillVialAtFountain, huntHarralander } from '../../packages/workers/src/quest/hero-herb';
import {
    canUseMeleeProtectFlick,
    holdSessionPrayer,
    MELEE_PROTECT_PRAYER,
    meleeFlickDue,
    meleeProtectPrayerOps,
} from '../../packages/core/src/prayer-guard';
import { PACK_SLOTS } from '../../packages/workers/src/logistics/stage-kit';
import { demonOffencePrayers } from '../../packages/workers/src/quest/mm-helpers';
import { PARTNER_KIT_MISSING } from '../ironman-live-run/owner-hold';
import { componentId } from '../../packages/core/src/logout';
import { questFlags } from '../../packages/core/src/quest-status';
import { journalText } from '../../packages/core/src/quest-journal';
import { canSessionLootGroundItem, otherTargetedNpcIndices } from '../../packages/core/src/loot';
import { settle } from '../../packages/core/src/bot';
import {
    bankCounts,
    buyFromNpcShop,
    closeBankChecked,
    depositAllExcept,
    openBankChecked,
    prepMeleeTier,
    unequipAll,
    withdrawIdsChecked,
    type QuestPrepHandle,
} from '../../packages/workers/src/quest/prep-utils';

export function inIceQueenLair(pos: { worldX: number; worldZ: number } | undefined): boolean {
    return !!pos && pos.worldZ > 6400 && pos.worldX >= 2810 && pos.worldX <= 2885 && pos.worldZ >= 9900 && pos.worldZ <= 9975;
}

/** True when Camelot Teleport beats walking straight to the White Wolf Mountain rockslide (2837,3517). */
export function shouldTeleCamelotForIceQueen(pos: { worldX: number; worldZ: number } | undefined): boolean {
    if (!pos) return true;
    return pos.worldZ > 6400 || Math.max(Math.abs(pos.worldX - 2837), Math.abs(pos.worldZ - 3517)) > 95;
}

const SEERS_BANK = { x: 2725, z: 3493, level: 0 } as const;
const ARDOUGNE_SOUTH_BANK = { x: 2655, z: 3283, level: 0 } as const;
/** Permanent Falador Range (maps/m46_52.jm2:8460, openable door 1512 at 2989,3368): fallback if firemaking fails or logs are absent on resume. */
export const FALADOR_COOK_RANGE = { id: 2728, x: 2988, z: 3365, stand: { x: 2989, z: 3365 } } as const;

/** Picks Seers Bank right after Camelot Teleport (300t to Barnaby vs 326t via Ardougne South Bank), else Ardougne South Bank. */
export function pickPreEntranaBank(pos: { worldX: number; worldZ: number; level?: number } | undefined): { x: number; z: number; level: number } {
    if (pos && (pos.level ?? 0) === 0) {
        const dSeers = Math.max(Math.abs(pos.worldX - SEERS_BANK.x), Math.abs(pos.worldZ - SEERS_BANK.z));
        const dArdy = Math.max(Math.abs(pos.worldX - ARDOUGNE_SOUTH_BANK.x), Math.abs(pos.worldZ - ARDOUGNE_SOUTH_BANK.z));
        if (dSeers < dArdy) return SEERS_BANK;
    }
    return ARDOUGNE_SOUTH_BANK;
}

export { isArdougneTeleportUnlocked };

const FALADOR_WEST_BANK = { x: 2946, z: 3368, level: 0 } as const;
/** The quest items and supplies that the druid stop of the eel trip keeps in the pack; the rest goes to the bank. */
const HERB_STOP_KEEP: ReadonlySet<number> = new Set([
    995, 563, 556, 555, 554, 1579, 1583, 1580, 1581, 1582, 1585, 307, 313, 1511, 590, 1590, 97, 205, 255, ...HERO_VIALS, ...DRUID_PLAIN_FOOD,
]);
/** The food for the druid hunt: with the 15 kept stacks and tools it leaves room for the herbs the hunt picks up. */
const HERB_STOP_FOOD = 7;

/** What the druid stop withdraws: the melee weapon when it is banked, and food up to HERB_STOP_FOOD. */
export function heroHerbStopWithdraw(bank: Readonly<Record<number, number>>, foodHeld: number, weapon: number | undefined): Array<{ id: number; amount: number }> {
    const out: Array<{ id: number; amount: number }> = [];
    if (weapon !== undefined && (bank[weapon] ?? 0) > 0) out.push({ id: weapon, amount: 1 });
    let short = Math.max(0, HERB_STOP_FOOD - foodHeld);
    for (const id of DRUID_PLAIN_FOOD) {
        const amount = Math.min(short, bank[id] ?? 0);
        if (amount > 0) out.push({ id, amount });
        short -= amount;
    }
    return out;
}

/** The first candidate NPC that no other nearby player targets, else the first candidate. */
export function heroCastTarget<T extends { index: number }>(q: { st(): unknown }, candidates: readonly T[]): T | undefined {
    const otherTargeted = otherTargetedNpcIndices(q.st());
    return candidates.find(k => !otherTargeted.has(k.index)) ?? candidates[0];
}

// Heroes' Quest Phoenix journal stage (quests/quest_hero/scripts/hero_journal.rs2), top-down from highest stage.
// Returns -1 when the helper belongs to the Black Arm Gang (cannot assist Grip), or undefined if unrecognized.
export function heroPhoenixStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 14;
    if (/Katrine\s*\(the leader of the Black Arm Gang|I spoke to Katrine about the master thief's armband/i.test(text)) return -1;
    if (/I gave Straven Scarface Pete's candlestick/i.test(text)) return 6;
    if (/As soon as they have given me my candlestick/i.test(text)) return 5;
    if (/Maybe another player can help me get through this door/i.test(text)) return 4;
    if (/speak to Charlie round the back/i.test(text)) return 3;
    if (/stealing Pete's Candlestick/i.test(text)) return 2;
    if (/I worked with the Phoenix Gang/i.test(text)) return 1;
    if (/I can start this quest by speaking to Achietties/i.test(text)) return 0;
    return undefined;
}

export function buildPhoenixAssistWithdraw(
    bank: Record<number, number>,
    magicLevel: number,
): { requests: Array<{ id: number; amount: number }>; spellComp: string } {
    const hasStaffFire = (bank[1387] ?? 0) > 0;
    const useWave = magicLevel >= 75
        && (bank[565] ?? 0) >= 20
        && (bank[556] ?? 0) >= 100
        && (hasStaffFire || (bank[554] ?? 0) >= 140);
    const raw: Array<{ id: number; amount: number }> = [
        { id: 1387, amount: hasStaffFire ? 1 : 0 },
        { id: 1586, amount: Math.min(1, bank[1586] ?? 0) },
        { id: 556, amount: Math.min(200, bank[556] ?? 0) },
        { id: 555, amount: Math.min(20, bank[555] ?? 0) },
        { id: 563, amount: Math.min(8, bank[563] ?? 0) },
        { id: 995, amount: Math.min(300, bank[995] ?? 0) },
    ];
    let foodLeft = 6;
    for (const fid of [385, 373, 379, 329, 361, 333]) {
        if (foodLeft <= 0) break;
        const take = Math.min(foodLeft, bank[fid] ?? 0);
        if (take > 0) {
            raw.push({ id: fid, amount: take });
            foodLeft -= take;
        }
    }
    if (useWave) {
        raw.push({ id: 565, amount: Math.min(40, bank[565] ?? 0) });
        if (!hasStaffFire) raw.push({ id: 554, amount: Math.min(200, bank[554] ?? 0) });
    } else {
        raw.push({ id: 560, amount: Math.min(40, bank[560] ?? 0) });
        if (!hasStaffFire) raw.push({ id: 554, amount: Math.min(200, bank[554] ?? 0) });
    }
    return {
        requests: raw.filter(r => r.amount > 0),
        spellComp: useWave ? 'magic:fire_wave' : 'magic:fire_blast',
    };
}

export const PREPARE_HELPER_FLAG = '--prepare-helper';

/** A Phoenix helper that started or finished the quest only assists Grip (phoenixAssist); a new one plays its side. */
export function heroHelperAssists(forced: boolean, heroState: string | undefined): boolean {
    return forced || heroState === 'started' || heroState === 'complete';
}

/**
 * What the assist does after its login. The main's plan comes first: with Grip dead (a main that goes on after a stop)
 * the helper leaves from where it stands, with any kit. `prepared`: the plan row staged this helper, and one that is not
 * at the arrow slit with its kit stops the row, since the main would wait for its walk.
 */
export function heroAssistStart(o: { gripDead: boolean; stage: number; staged: boolean; prepared: boolean }): 'leave' | 'black arm' | 'not staged' | 'assist' {
    if (o.gripDead) return 'leave';
    if (o.stage === -1) return 'black arm';
    return o.prepared && !o.staged ? 'not staged' : 'assist';
}

/** Where the drinks cabinet sends Grip: npc_walk(0_43_49_25_62) (brimhaven_scarface_mansion.rs2 summon_grip). */
const GRIP_LURE_TILE = { x: 2777, z: 3198 } as const;

function inGripCastLane(grip: { x: number; z: number }): boolean {
    return grip.z === GRIP_LURE_TILE.z && grip.x >= 2774 && grip.x <= 2779;
}

// summon_grip (brimhaven_scarface_mansion.rs2:28-29) runs if_close; p_delay(6) (7t) after summoning Grip.
export const GRIP_SUMMON_DELAY_TICKS = 7;

// summon_grip holds Grip during p_delay(6). Reopen only after he leaves both the lure and the helper's line of fire.
export function gripLureLapsed(reached: boolean, grip: { x: number; z: number; hp?: number } | undefined, delayed = false): boolean {
    return reached && !delayed && !!grip && grip.hp !== 0 && !inGripCastLane(grip);
}

// The side room behind pete_sidedoor: the arrow slit tile 2780,3198 is the one line of fire at Grip.
export function inHeroSideRoom(pos: { worldX: number; worldZ: number; level?: number } | undefined): boolean {
    return !!pos && (pos.level ?? 0) === 0 && pos.worldZ >= 3197 && pos.worldZ <= 3200 && pos.worldX >= 2780 && pos.worldX <= 2782;
}

// The Grip casts a staged kit holds. Live IronKilt's assist cast 2 Fire Waves (plan-38-heroes-quest DEPOSIT_RECEIPT:
// 40 blood runes out, 38 back).
export const HERO_ASSIST_CASTS = 10;
const MISC_KEY = 1586, AIR_RUNE = 556, FIRE_RUNE = 554;
// The air runes of the Varrock Teleport after Grip. Its law rune is optional: tele() walks without one.
const EXIT_TELE_AIR = 3;

/** The Fire Wave or Fire Blast that the held items (pack and worn) cast HERO_ASSIST_CASTS times, else undefined. */
export function heroAssistSpell(held: Readonly<Record<number, number>>, magicLevel: number): string | undefined {
    const n = (id: number) => held[id] ?? 0;
    const staff = FIRE_STAVES.some(id => n(id) > 0);
    return FIRE_SPELLS.find(s => s.rune !== 562 && magicLevel >= s.level && n(s.rune) >= HERO_ASSIST_CASTS
        && n(AIR_RUNE) >= HERO_ASSIST_CASTS * s.air + EXIT_TELE_AIR
        && (staff || n(FIRE_RUNE) >= HERO_ASSIST_CASTS * s.fire + 1))?.comp;
}

/** What the held items lack for the assist from the arrow slit: the Grip spell and, with needKey, the side-door key. */
export function heroAssistKitMissing(held: Readonly<Record<number, number>>, magicLevel: number, needKey: boolean): string[] {
    const missing: string[] = [];
    if (needKey && (held[MISC_KEY] ?? 0) < 1) missing.push('Miscellaneous key');
    if (!heroAssistSpell(held, magicLevel)) missing.push(`Fire Wave or Fire Blast runes for ${HERO_ASSIST_CASTS} casts`);
    return missing;
}

/**
 * How the Phoenix assist leaves after Grip: Varrock Teleport with its runes in the pack (or a staff worn), else a logout
 * at the arrow slit. A helper tick counts on no board, and the kit stays staged for the next assist. Live Mightyrod
 * held 190 air runes and no law rune (its bank had none), and the walk out stopped the main's quest (plan-39-heroes-quest
 * WALK_NO_ROUTE from 2780,3197).
 */
export function heroAssistExit(pack: Readonly<Record<number, number>>, wornIds: readonly number[], magicLevel: number): 'teleport' | 'logout' {
    return castable('magic:varrock_teleport', id => pack[id] ?? 0, wornIds, magicLevel) ? 'teleport' : 'logout';
}

const BRONZE_PICKAXE = 1265;
export function heroPickaxeDeposit(blackArm: boolean, smithing: number | undefined, ids: number[]): Set<number> | undefined {
    if (!blackArm || smithing === undefined || smithing >= 99 || !ids.includes(BRONZE_PICKAXE)) return;
    return new Set(ids.filter(id => id !== BRONZE_PICKAXE));
}

// tele() reads a cast by a jump of more than 20 tiles, and a teleport lands within 2 tiles of its square. A run that goes
// on beside the landing would cast until its runes are gone.
export const teleLandingNear = (land: { x: number; z: number }, at: { x: number; z: number; level: number }): boolean =>
    at.level === 0 && Math.max(Math.abs(at.x - land.x), Math.abs(at.z - land.z)) <= 22;

export async function runQuestHero(): Promise<void> {
const MAIN = process.argv[2]!;
// `<helper> --prepare-helper` stages the Phoenix helper alone (phoenixAssist): its kit in the pack, the helper at the
// arrow slit, logged out. The live runner runs it while the main account is offline or stages away (plan-stages.ts altPrep).
const PREPARE = process.argv[3] === PREPARE_HELPER_FLAG;
const HELPER = PREPARE ? MAIN : process.argv[3] ?? `${MAIN}p`;
const CAP = heroQuestCap(process.env.HERO_CAP);

const ITEM = {
    gloves: 1580, feather: 1583, eel: 2149, rawEel: 2148, armband: 1579, candle: 1577, miscKey: 1586, gripKeys: 1588, papers: 1584,
    slime: 1581, oil: 1582, oilyRod: 1585, rod: 307, bait: 313, harra: 97, logs: 1511, tinderbox: 590, vial: 229, jailKey: 1591, dusty: 1590,
    pickaxe: BRONZE_PICKAXE, helm: 1165, body: 1125, legs: 1077,
};
const BLACK = [ITEM.helm, ITEM.body, ITEM.legs];
const GLORY = [1712, 1710, 1708, 1706];
const PRAYER_POT = [2434, 139, 141, 143];
const PFM = 14;                                              // protect_from_melee (sdk PRAYER_INDICES)
const BLAST = componentId('magic:fire_blast');
const NPC = { queen: 795, firebird: 139, jailer: 201, grip: 792, guard: 799, baby: 52, spot: 800 };
const ICE_ADDS = [145, 125, 111, 64];                        // ice warrior (both), ice giant, ice spider
const AT = {
    achietties: { x: 2903, z: 3510 }, queen: { x: 2866, z: 9952 }, katrine: { x: 3186, z: 3385 }, straven: { x: 3246, z: 9780 },
    barnaby: { x: 2679, z: 3275 }, alfonse: { x: 2793, z: 3188 }, charlie: { x: 2790, z: 3191 }, trobert: { x: 2806, z: 3174 },
    garv: { x: 2776, z: 3186 }, grip: { x: 2774, z: 3192 }, meet: { x: 2774, z: 3185 }, betty: { x: 3013, z: 3258 }, gerrant: { x: 3013, z: 3225 },
    monks: { x: 3046, z: 3235 }, entranaMonk: { x: 2835, z: 3336 }, firebird: { x: 2847, z: 3386 }, lava: { x: 2890, z: 9767 },
    jailer: { x: 2933, z: 9695 }, velrak: { x: 2931, z: 9685 }, varrockMeet: { x: 3212, z: 3426 },
};
const LOC = {
    rockslide: { id: 2634, x: 2838, z: 3517 },               // herorockslide, op2 Mine (white_wolf_mountain.rs2:5-40)
    cellar: { id: 1754, x: 3244, z: 3383 },                  // down to the Phoenix HQ
    kitchen: { id: 2628, x: 2788, z: 3189 },                 // herokitchendoor, north edge (brimhaven_restaurant.rs2:1-6)
    panel: { id: 2629, x: 2787, z: 3190 },                   // herokitchenpanel, west edge (:8-12)
    side: { id: 2622, x: 2781, z: 3197 },                    // pete_sidedoor (brimhaven_scarface_mansion.rs2:37-50)
    grubor: { id: 2626, x: 2811, z: 3170 },                  // grubordoor, west edge (brimhaven_blackarm_hq.rs2:1-6)
    garv: { id: 2627, x: 2774, z: 3187 },                    // garvdoor
    cabinet: { id: 2635, x: 2775, z: 3196 },                 // gripcbshut -> gripcbopen 2636, reached from its north tile
    treasure: { id: 2621, x: 2764, z: 3197 },                // pete_treasuredoor
    chest: { id: 2632, x: 2766, z: 3199 },                   // shutcandlechest -> opencandlechest 2633
    tavLadder: { id: 1759, x: 2884, z: 3397 },
    jail: { id: 2631, x: 2931, z: 9690 },                    // dungeonjail, south wall of the tile
    gate: { id: 2623, x: 2924, z: 9803 },                    // deepdungeondoor, west wall of the tile
    baDoor: { id: 2399, x: 3185, z: 3388 },
};
type Tile = { x: number; z: number };
type Door = { id: number; x: number; z: number };
const exact = (n: string) => new RegExp(`^${n}$`, 'i');

type Q = Awaited<ReturnType<typeof openQuest>>;
let b: Q | undefined;
let pClosed = false;
// The pair waits on each other. A strict account with no law runes walks its teleports, so a partner can stand at a
// meet for more than the 900 ticks of the stall guard (STALL_TICKS, packages/core/src/bot/rules.ts): hosted run
// 47465032875 stopped there at seed 9, and a partner that finished first idled 2,449 ticks at Achietties while the main
// account walked (run 47466296409). The run's own cap (HERO_CAP) bounds it, so the guard defaults to that cap. The pair
// waits below are timeouts, so their size costs no ticks.
process.env.STALL_TICKS ??= String(CAP);
// The main does not wait for the partner's login. The helper logs in while the main plays: the main needs the helper
// only after Grip's misc key. Live IronKilt stood 27 ticks at Achietties for Mightyrod's login (plan-38-heroes-quest,
// LEDGER longestIdle=27@t600).
let p: Q | undefined;
// After Grip, the assist sets keepAlive: a failure of its exit throws to phoenixAssist and ends the helper alone. Without
// it, the helper's fail() logs out both accounts (others) and stops the main's run.
const helperOpts: NonNullable<Parameters<typeof openQuest>[0]> = { name: HELPER, cap: CAP, burst: true, others: () => b ? [b.s] : [] };
const pOpen: Promise<Q> = openQuest(helperOpts).then(q => (p = q));
pOpen.catch(() => {});
if (!PREPARE) b = await openQuest({ name: MAIN, cap: CAP, burst: true, others: () => p && !pClosed ? [p.s] : [] });
const B: Q | undefined = b;

// Shared state: each account's script waits on the other's flags.
const flags = new Set<string>();
const set = (k: string) => { flags.add(k); console.log(`NOTE flag ${k}`); };
const waitFlag = async (q: Q, k: string, ticks: number) => { if (!(await q.waitUntil(() => flags.has(k), ticks))) await q.fail(`partner never reached ${k}`); };

const x = (q: Q) => q.pos()?.worldX ?? 0;
const z = (q: Q) => q.pos()?.worldZ ?? 0;
const under = (q: Q) => z(q) > 6400;
const at = (q: Q, t: Tile) => x(q) === t.x && z(q) === t.z;
const worn = (q: Q, id: number) => (q.st()?.equipment ?? []).some((e: any) => e?.id === id);
const ground = (q: Q, id: number, r = 14): any => (q.st()?.groundItems ?? [])
    .filter((g: any) => g.id === id && g.distance <= r && canSessionLootGroundItem(q.s, g))
    .sort((a: any, c: any) => a.distance - c.distance)[0];
const npcsOf = (q: Q, ids: number[]): any[] => (q.st()?.nearbyNpcs ?? []).filter((n: any) => ids.includes(n.id)).sort((a: any, c: any) => a.distance - c.distance);
const liveLoc = (q: Q, l: Door, ids = [l.id]) => q.findLoc((k: any) => k.x === l.x && k.z === l.z && ids.includes(k.id)) ?? l;
const shut = (q: Q, ticks = 12) => q.converse([], () => !q.dialogOpen(), ticks);
const questDone = (q: Q) => { let d = false; q.s.onTick(() => { if (q.msgCount(/quest complete|completed the hero/i) > 0) d = true; }); return () => d; };
const bDone = B ? questDone(B) : () => false;
let pDone = () => false;
const helperReady = pOpen.then(q => { pDone = questDone(q); return q; });
const assistMode: Promise<boolean> = helperReady.then(q => heroHelperAssists(
    process.env.HERO_HELPER_ASSIST === '1',
    questFlags((q.s as { client?: unknown }).client)?.find(f => /^hero(?:'s|es') quest$/i.test(f.name))?.state,
));
assistMode.catch(() => {});

const pfmOn = (q: Q): boolean => !!q.st()?.prayers?.activePrayers?.[PFM];
const pfm = async (q: Q, on: boolean) => { if (!q.prayerGuardOn() && pfmOn(q) !== on) await q.step(`pfm ${on}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' }), () => pfmOn(q) === on, 3, 3); };
const keepPrayer = async (q: Q) => {
    if ((q.st()?.prayers?.prayerPoints ?? 99) >= 15) return;
    const pot = PRAYER_POT.find(id => q.has(id));
    if (pot) { await q.s.direct({ type: 'useInventoryItem', slot: q.slot(pot)!, optionIndex: 1, reason: 'SDK' }); await q.waitTicks(2); }
};
const wear = async (q: Q, id: number) => { if (!worn(q, id)) await q.step(`wear ${id}`, () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(id)!, optionIndex: 2, reason: 'SDK' }), () => worn(q, id), 3, 3); };
const dropIds = async (q: Q, ids: number[]) => {
    for (let i = 0; i < 12; i++) {
        const it = q.inv().find((e: any) => ids.includes(e.id));
        if (!it) return;
        await q.guard('drop');
        await q.s.direct({ type: 'dropItem', slot: it.slot, reason: 'SDK' });
        await q.waitTicks(1);
    }
};
const pickup = async (q: Q, label: string, id: number) => {
    await q.step(label, () => { const g = ground(q, id); return g ? q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: id, reason: 'SDK' }) : undefined; }, () => q.has(id), 15, 4);
};
// A strict Ironman before its own law runes (and with no shop runes: other bot farms empty those shelves) walks to
// where the teleport lands; every one of these teleports takes a law rune (563). The walker routes long walks itself.
const TELE_LANDING: Readonly<Record<string, Tile>> = {
    'magic:falador_teleport': { x: 2965, z: 3378 }, 'magic:varrock_teleport': { x: 3212, z: 3424 },
    'magic:ardougne_teleport': { x: 2662, z: 3305 }, 'magic:camelot_teleport': { x: 2757, z: 3477 },
};
const canTele = (q: Q, comp: string): boolean => {
    if (comp === 'magic:ardougne_teleport' && !isArdougneTeleportUnlocked(questFlags((q.s as { client?: unknown }).client) ?? undefined)) {
        return false;
    }
    const wornIds = (q.st()?.equipment ?? []).map((i: any) => i.id);
    const magic = q.s.sdk.getSkill('Magic')?.level ?? 1;
    return castable(comp, q.cnt, wornIds, magic);
};
const teleIfCastable = async (q: Q, label: string, comp: string): Promise<boolean> => {
    if (!canTele(q, comp)) return false;
    await tele(q, label, comp);
    return true;
};
const TELE_UNLEARNT = /haven't learnt how to cast|must have completed plague city/i;
const tele = async (q: Q, label: string, comp: string) => {
    if (q.dialogOpen()) await shut(q);
    const land = TELE_LANDING[comp];
    const walkToLand = async (why: string) => {
        if (!land) await q.fail(`${label}: ${why}`);
        console.log(`NOTE ${label}: ${why}, walk to ${land!.x},${land!.z}`);
        if (under(q)) {
            if (inIceQueenLair(q.pos())) await leaveIceQueenLair(q, label);
            else await leaveTaverley(q, label);
        }
        if (onKaramja(q)) await leaveKaramja(q, label);
        await q.walk(`${label} (walk)`, [{ ...land!, tol: 4 }]);
    };
    if (land && teleLandingNear(land, { x: x(q), z: z(q), level: q.pos()?.level ?? 0 })) return;
    if (land && !canTele(q, comp)) {
        await walkToLand(`cannot cast ${comp}`);
        return;
    }
    const x0 = x(q), z0 = z(q), unlearnt0 = q.msgCount(TELE_UNLEARNT);
    await q.step(label, () => q.s.direct({ type: 'clickComponent', componentId: componentId(comp), reason: 'SDK' }),
        () => Math.max(Math.abs(x(q) - x0), Math.abs(z(q) - z0)) > 20 || (!!land && q.msgCount(TELE_UNLEARNT) > unlearnt0), 8, 4);
    if (land && Math.max(Math.abs(x(q) - x0), Math.abs(z(q) - z0)) <= 20 && q.msgCount(TELE_UNLEARNT) > unlearnt0) {
        await walkToLand('teleport unlearnt');
    }
};
// Reverse of iceQueen's 5-ladder White Wolf Mountain maze back to surface (2849, 3513), already east of the rockslide.
async function leaveIceQueenLair(q: Q, label: string): Promise<void> {
    const ladder = async (id: number, lx: number, lz: number, stand: Tile, tag: string) => {
        const was = under(q);
        await q.walk(`${label} ${tag}`, [{ ...stand, tol: 0 }]);
        await q.climb(`${label} ${tag}`, () => q.findLoc((l: any) => l.id === id && l.x === lx && l.z === lz) ?? { id, x: lx, z: lz }, /climb/i, () => under(q) !== was);
    };
    if (under(q) && (x(q) >= 2859 || z(q) >= 9919)) {
        await ladder(1755, 2859, 9919, { x: 2860, z: 9919 }, 'exit ladder 2859,9919');
    }
    if (!under(q) && x(q) >= 2855 && z(q) >= 3515 && z(q) <= 3525) {
        await ladder(1759, 2857, 3517, { x: 2858, z: 3517 }, 'exit ladder 2857,3517');
    }
    if (under(q) && x(q) >= 2826 && x(q) <= 2860 && z(q) >= 9905 && z(q) <= 9925) {
        await ladder(1755, 2827, 9910, { x: 2828, z: 9910 }, 'exit ladder 2827,9910');
    }
    if (!under(q) && x(q) >= 2820 && x(q) <= 2831 && z(q) >= 3504 && z(q) <= 3515) {
        await ladder(1759, 2824, 3507, { x: 2825, z: 3507 }, 'exit ladder 2824,3507');
    }
    if (under(q)) {
        await ladder(1755, 2848, 9913, { x: 2849, z: 9913 }, 'exit ladder 2848,9913');
    }
    if (!under(q) && x(q) >= 2839 && x(q) <= 2855 && z(q) >= 3505 && z(q) <= 3525) {
        await q.walk(`${label} rockslide out`, [{ x: 2840, z: 3517, tol: 1 }]);
        await q.step(`${label} rockslide out`, () => q.opLoc(liveLoc(q, LOC.rockslide), 2), () => x(q) <= 2837, 12, 4);
    }
}
// Out of Taverley dungeon on foot (a teleport did this before): back through the deep gate with the dusty key when west
// of it, then the ladder up (ladder_from_cellar 1755 at 2884,9797, quest-druid.ts). The walker cannot climb out itself:
// hosted run 47464700630 stopped at 2862,9761 on "quest corridor exhausted" at every seed.
const LADDER_UP = { id: 1755, x: 2884, z: 9797 };
async function leaveTaverley(q: Q, label: string): Promise<void> {
    if (x(q) < LOC.gate.x && Math.abs(z(q) - LOC.gate.z) < 40) {
        await q.walk(`${label} deep gate`, [{ x: LOC.gate.x - 1, z: LOC.gate.z, tol: 1 }]);
        await q.step(`${label} deep gate`, () => q.useOnLoc(ITEM.dusty, LOC.gate), () => x(q) >= LOC.gate.x, 15, 4);
    }
    await q.walk(`${label} ladder up`, [{ x: LADDER_UP.x, z: LADDER_UP.z + 1, tol: 1 }]);
    await q.climb(`${label} ladder up`, () => liveLoc(q, LADDER_UP), /climb-up/i, () => !under(q));
}
// Off Karamja by ship (a teleport did this before): the Brimhaven customs officer sails to Ardougne for 30 coins
// (boatardy.ts leg 2; the deck at 2683,3268). The walker does not cross the sea: hosted run 47465386715 stopped at the
// mansion (2772,3197) on "quest corridor exhausted" at every seed.
const onKaramja = (q: Q) => !under(q) && q.lvl() === 0 && x(q) >= 2740 && x(q) <= 2970 && z(q) >= 2870 && z(q) <= 3240;
const inBrimhaven = (q: Q) => onKaramja(q) && x(q) <= 2820 && z(q) >= 3140;
const onEntrana = (q: Q) => !under(q) && q.lvl() === 0 && x(q) >= 2795 && x(q) <= 2880 && z(q) >= 3325 && z(q) <= 3405;
async function leaveKaramja(q: Q, label: string): Promise<void> {
    const onDeck = () => q.lvl() === 1 && q.near(2683, 3268, 8);
    // Out of the side room the Phoenix way, the reverse of its way in: the side door opens from its own row without the
    // key (brimhaven_scarface_mansion.rs2 pete_sidedoor), then the kitchen panel and the kitchen door. The side room is
    // inside the box of the mansion below, and Garv's door is not reachable from it (plan-39-heroes-quest WALK_NO_ROUTE
    // from 2780,3197 to 2774,3188).
    if (inHeroSideRoom(q.pos())) {
        await doorFrom(q, LOC.side, { x: 2781, z: 3197 }, () => z(q) <= 3196, `${label} side door out`);
        await doorFrom(q, LOC.panel, { x: 2786, z: 3190 }, () => x(q) >= 2787, `${label} panel out`);
        await doorFrom(q, LOC.kitchen, { x: 2788, z: 3190 }, () => z(q) <= 3189, `${label} kitchen door out`);
    }
    // Out of Scarface's mansion first: its quest doors are blocked for the walker (blockQuestDoors), so the Black Arm
    // member leaves the treasure room with Grip's keys and the mansion by Garv's door, the reverse of its way in (hosted
    // run 47465677655 stopped at 2768,3199).
    if (x(q) >= 2764 && x(q) <= 2772 && z(q) >= 3196 && z(q) <= 3200) {
        await doorFrom(q, LOC.treasure, { x: 2764, z: 3197 }, () => x(q) <= 2763, `${label} treasure door out`, ITEM.gripKeys);
    }
    if (z(q) >= 3188 && z(q) <= 3200 && x(q) >= 2759 && x(q) <= 2781) {
        await doorFrom(q, LOC.garv, { x: 2774, z: 3188 }, () => z(q) <= 3187, `${label} garv door out`);
    }
    await q.walk(`${label} customs`, [{ x: 2774, z: 3228, tol: 3 }]);
    await q.talk(`${label} customs`, /^customs officer$/i, [/journey on this ship/i, /search away/i, /^ok\.?$/i], onDeck, { x: 2774, z: 3228 }, 60, true);
    await disembark(q, `${label} ardougne gangplank`);
}
const gloryDraynor = async (q: Q, label: string) => {
    const g = () => q.inv().find((i: any) => GLORY.includes(i.id));
    if (!g()) return;
    const op = (g().optionsWithIndex ?? []).find((o: any) => /rub/i.test(o.text))?.opIndex ?? 4;
    const moved = () => q.near(3105, 3251, 8);
    await q.step(label, async () => {
        const h = g();
        if (h) await q.s.direct({ type: 'useInventoryItem', slot: h.slot, optionIndex: op, reason: 'SDK' });
        await q.converse([/^draynor/i], moved, 8);
    }, moved, 10, 3);
};
// Cross a quest door from an exact tile. A dialogue (Grubor, Garv) answers the op: the caller handles it.
const doorFrom = async (q: Q, door: Door, stand: Tile, through: () => boolean, label: string, key?: number) => {
    for (let k = 0; k < 5 && !through(); k++) {
        await q.guard(label);
        if (q.dialogOpen()) await shut(q);
        if (q.cheb(stand.x, stand.z) > 1) await q.walk(`${label} walk`, [{ ...stand, tol: 0 }]);
        if (!at(q, stand)) await q.dash(`${label} stand`, stand.x, stand.z, 0, 25);
        if (key !== undefined) await q.useOnLoc(key, liveLoc(q, door));
        else await q.opLoc(liveLoc(q, door), 1);
        await q.waitUntil(() => through() || q.dialogOpen(), 6);
        if (q.dialogOpen() && !through()) return;
    }
    if (!through()) await q.fail(`${label}: not through`);
};
// One Fire Blast every `every` ticks on the nearest npc of `ids` until done(). `adds`: an npc that holds the bot in
// combat ("I'm already under attack!", single-way) dies first. `away`: no combat XP for 40 ticks with the target in view
// means a stale npc entry (the toolkit's casts were dropped silently there), so walk out of view and back.
// With no Fire Blast runes in the pack (5 fire 554, 4 air 556, 1 death 560; a strict Ironman before its own rune supply,
// whose rune shops can be empty), the account fights in melee: the Attack option, clicked again while it is not on the
// target and at most every `every` ticks.
const COMBAT_SKILLS = ['Magic', 'Attack', 'Strength', 'Defence', 'Hitpoints'] as const;
const combatXp = (q: Q) => COMBAT_SKILLS.reduce((n, k) => n + q.xp(k), 0);
const blastRunes = (q: Q) => q.cnt(554) >= 5 && q.cnt(556) >= 4 && q.cnt(560) >= 1;
const selfSlotOf = (q: Q): number | undefined => {
    const clientSlot = (q.s as { client?: { selfSlot?: unknown } }).client?.selfSlot;
    if (typeof clientSlot === 'number' && Number.isInteger(clientSlot) && clientSlot >= 0) return clientSlot;
    const pIdx = (q.st()?.player as { index?: unknown } | undefined)?.index;
    return typeof pIdx === 'number' && Number.isInteger(pIdx) && pIdx >= 0 ? pIdx : undefined;
};
async function cast(q: Q, label: string, ids: number[], done: () => boolean, o: { ticks: number; anchor?: Tile; adds?: number[]; every?: number; away?: Tile; pick?: (n: any) => boolean; keepPfm?: boolean }): Promise<void> {
    const every = o.every ?? 5;
    const melee = !blastRunes(q);
    if (melee) {
        console.log(`NOTE ${label}: no Fire Blast runes, melee`);
        await q.strengthStyle(label);
    }
    const prayLevel = q.s.sdk.getSkill('Prayer')?.baseLevel ?? 1;
    const offence = melee ? demonOffencePrayers(prayLevel) : [];
    const prayPts = () => q.st()?.prayers?.prayerPoints ?? 0;
    let flickHold: { release(): void } | undefined;
    let pfmWasOn = false;
    let lastFlick = q.T() - 3;
    let lastHitTick: number | undefined;
    let lastTarget = -1;
    const releaseFlick = () => {
        if (!flickHold) return;
        const active = q.st()?.prayers?.activePrayers;
        for (const idx of offence) {
            if (active?.[idx]) void q.s.direct({ type: 'togglePrayer', prayerIndex: idx, reason: 'SDK' });
        }
        if ((!q.prayerGuardOn() || (!o.keepPfm && !pfmWasOn)) && active?.[MELEE_PROTECT_PRAYER]) {
            void q.s.direct({ type: 'togglePrayer', prayerIndex: MELEE_PROTECT_PRAYER, reason: 'SDK' });
        }
        flickHold.release();
        flickHold = undefined;
    };
    let last = -100, busy = q.msgCount(/already under attack/i), add = -1, xp0 = combatXp(q), xpAt = q.T();
    // A melee kill takes longer than a Fire Blast: three baby blue dragons outlasted 120 ticks (hosted run 47464421133).
    const ticks = melee ? o.ticks * 3 : o.ticks;
    try {
        for (let t = 0; t < ticks && !done(); t++) {
            await q.guard(label);
            await keepPrayer(q);
            const c = q.msgCount(/already under attack/i);
            const slot = selfSlotOf(q);
            const selfTarget = slot !== undefined ? 32768 + slot : undefined;
            if (o.adds) {
                const liveAdds = npcsOf(q, o.adds);
                const hittingMe = selfTarget !== undefined
                    ? liveAdds.find(k => k.inCombat && k.targetIndex === selfTarget && k.hp !== 0)
                    : undefined;
                if (hittingMe) {
                    add = hittingMe.index;
                } else if (c !== busy) {
                    busy = c;
                    add = liveAdds.filter(n => n.distance <= 8)[0]?.index ?? -1;
                }
            }
            let n = add >= 0 ? npcsOf(q, o.adds ?? []).find(k => k.index === add) : undefined;
            if (!n) {
                add = -1;
                n = heroCastTarget(q, npcsOf(q, ids).filter(k => !o.pick || o.pick(k)));
            }
            if (combatXp(q) !== xp0) { xp0 = combatXp(q); xpAt = q.T(); lastHitTick = q.T(); }
            if (!n) {
                releaseFlick();
                lastTarget = -1;
                if (o.anchor && !q.near(o.anchor.x, o.anchor.z, 5) && t % 10 === 0) await q.walk(`${label} anchor`, [{ ...o.anchor, tol: 3 }]);
                xpAt = q.T();
                await q.waitTicks(1);
                continue;
            }
            if (o.away && o.anchor && q.T() - xpAt >= 40) {
                releaseFlick();
                lastTarget = -1;
                console.log(`NOTE ${label}: no cast landed in 40 ticks at ${x(q)},${z(q)}, target ${n.index} ${n.x},${n.z}: out of view and back`);
                await q.walk(`${label} away`, [{ ...o.away, tol: 2 }]);
                await q.walk(`${label} back`, [{ ...o.anchor, tol: 3 }]);
                xpAt = q.T(); last = -100;
                continue;
            }
            if (melee) {
                let toggled = false;
                if (flickHold || canUseMeleeProtectFlick(prayLevel, offence, prayPts())) {
                    if (!flickHold) {
                        pfmWasOn = !!q.st()?.prayers?.activePrayers?.[MELEE_PROTECT_PRAYER];
                        flickHold = holdSessionPrayer(q.s.sdk);
                        lastFlick = q.T() - 3;
                    }
                    const active = q.st()?.prayers?.activePrayers;
                    const activeOffence = offence.filter(p => !!active?.[p]);
                    const ops = meleeProtectPrayerOps({
                        protectOn: !!active?.[MELEE_PROTECT_PRAYER],
                        activeOffence,
                        offence,
                        points: prayPts(),
                        needFlick: !q.dialogOpen() && meleeFlickDue(q.T() - lastFlick, lastHitTick, q.T(), 4),
                    });
                    if (ops.toggles.length > 0 && (!q.dialogOpen() || !active?.[MELEE_PROTECT_PRAYER])) {
                        for (const idx of ops.toggles) void q.s.direct({ type: 'togglePrayer', prayerIndex: idx, reason: 'SDK' });
                        if (ops.flicked) lastFlick = q.T();
                        toggled = true;
                    }
                }
                const switched = n.index !== lastTarget;
                lastTarget = n.index;
                if (!q.dialogOpen() && (toggled || switched || (!q.fighting(n) && q.T() - last >= 2))) {
                    last = q.T();
                    const atkOp = (n.optionsWithIndex ?? []).find((op: any) => /attack/i.test(op.text))?.opIndex ?? 2;
                    void q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: atkOp, reason: 'SDK' });
                }
            } else if (q.T() - last >= every) { last = q.T(); await q.s.direct({ type: 'spellOnNpc', npcIndex: n.index, spellComponent: BLAST, reason: 'SDK' }); }
            await q.waitTicks(1);
        }
    } finally {
        releaseFlick();
    }
    if (!done()) await q.fail(`${label}: not done`);
}

// ---- Phases shared by both accounts ----
async function start(q: Q): Promise<void> {
    await q.talk('achietties', /^achietties$/i, [/i'm a hero, may i apply/i, /start looking for all those/i], () => q.sawText(/good luck with that/i) && !q.dialogOpen(), AT.achietties, 60);
    q.milestone('start');
}

// The lair (x2857-2877 z9917-9964) is the end of White Wolf Mountain's ladder maze: the rockslide from its west side,
// ladder down at 2848,3513, underground west to 2824,9907, up, down at 2827,3510, underground east to 2857,9917, up into
// the sealed nook, down at 2859,3519. Each climb keeps the tile (z +- 6400), so the stand tiles are exact.
async function iceQueen(q: Q): Promise<void> {
    const ladder = async (id: number, lx: number, lz: number, stand: Tile, label: string) => {
        const was = under(q);
        await q.walk(label, [{ ...stand, tol: 0 }]);
        await q.climb(label, () => q.findLoc((l: any) => l.id === id && l.x === lx && l.z === lz) ?? { id, x: lx, z: lz }, /climb/i, () => under(q) !== was);
    };
    await q.walk('rockslide', [{ x: 2837, z: 3517, tol: 0 }]);
    await q.step('rockslide', () => q.opLoc(liveLoc(q, LOC.rockslide), 2), () => x(q) >= 2839, 12, 4);
    q.milestone('rockslide');
    await pfm(q, true);
    await ladder(1759, 2848, 3513, { x: 2849, z: 3513 }, 'ladder 2848,3513');
    await ladder(1755, 2824, 9907, { x: 2825, z: 9907 }, 'ladder 2824,9907');
    await ladder(1759, 2827, 3510, { x: 2828, z: 3510 }, 'ladder 2827,3510');
    await ladder(1755, 2857, 9917, { x: 2858, z: 9917 }, 'ladder 2857,9917');
    await ladder(1759, 2859, 3519, { x: 2860, z: 3519 }, 'ladder 2859,3519');
    q.milestone('lair');
    await q.walk('ice queen', [{ ...AT.queen, tol: 3 }]);
    const atkLevel = q.s.sdk.getSkill('Attack')?.baseLevel ?? 1;
    const iceWep = heroIceWeaponId(id => q.cnt(id), atkLevel);
    if (iceWep !== undefined && !worn(q, iceWep)) await wear(q, iceWep);
    const got = () => !!ground(q, ITEM.gloves) || q.has(ITEM.gloves);
    await cast(q, 'ice queen', [NPC.queen], got, { ticks: 1100, anchor: AT.queen, adds: ICE_ADDS, every: 5, away: { x: 2860, z: 9921 }, keepPfm: true });
    if (!q.has(ITEM.gloves)) await pickup(q, 'ice gloves', ITEM.gloves);
    await pfm(q, false);
    await wear(q, ITEM.gloves);
    q.milestone('ice gloves');
}

async function disembark(q: Q, label: string): Promise<void> {
    for (let i = 0; i < 8 && q.lvl() !== 0; i++) {
        await q.guard(label);
        if (q.dialogOpen()) { await shut(q); continue; }
        const plank = q.findLoc((l: any) => /^gangplank$/i.test(l.name));
        if (!plank) { await q.waitTicks(2); continue; }
        await q.opLoc(plank, q.opIndex(plank, /cross/i));
        await q.waitUntil(() => q.lvl() === 0, 10);
    }
    if (q.lvl() !== 0) await q.fail(label);
}

async function entrana(q: Q, skipLeave?: () => boolean): Promise<void> {
    for (const id of BLACK) {
        const e = (q.st()?.equipment ?? []).find((k: any) => k?.id === id);
        if (e) await q.step(`remove ${id}`, () => q.s.direct({ type: 'useEquipmentItem', slot: e.slot, optionIndex: 1, reason: 'SDK' }), () => !worn(q, id), 4, 3);
    }
    await dropIds(q, [...BLACK, ITEM.pickaxe]);
    await gloryDraynor(q, 'glory draynor');
    await q.walk('to monks', [{ ...AT.monks, tol: 3 }]);
    await q.talk('ship monk', /^monk of entrana$/i, [/yes, okay, i'm ready to go/i], () => q.lvl() === 1 && q.near(2834, 3331, 6), AT.monks, 60, true);
    await disembark(q, 'entrana gangplank');
    q.milestone('entrana');
    await q.walk('firebird', [{ ...AT.firebird, tol: 4 }]);
    await cast(q, 'firebird', [NPC.firebird], () => !!ground(q, ITEM.feather) || q.has(ITEM.feather), { ticks: 900, anchor: AT.firebird, away: { x: 2834, z: 3338 } });
    if (!q.has(ITEM.feather)) await pickup(q, 'feather', ITEM.feather);
    q.milestone('feather');
    if (!skipLeave?.()) {
        await q.walk('entrana monk', [{ ...AT.entranaMonk, tol: 3 }]);
        await q.talk('leave entrana', /^monk of entrana$/i, [/yes,? i'm ready to go/i], () => q.lvl() === 1 && q.near(3048, 3231, 6), AT.entranaMonk, 60, true);
        await disembark(q, 'sarim gangplank');
    }
}

/** Buys the air runes of the next teleports on the way to Gerrant (heroSarimAirs). A shop that does not open is left. */
async function bettyAirs(q: Q): Promise<void> {
    const want = heroSarimAirs(id => q.cnt(id), PACK_SLOTS - q.inv().length);
    if (!want) return;
    const from = q.T();
    await q.walk('to betty', [{ ...AT.betty, tol: 2 }]);
    await q.s.bot.openShop(/^betty$/i).catch(() => undefined);
    if (q.st()?.shop?.isOpen) await buyFromNpcShop(prepHandle(q), /^betty$/i, [{ id: 556, pattern: /^air rune$/i, wantTotal: want }],
        { coins: { keep: HERO_SARIM_KEEP, price: bettyAsks } });
    console.log(`HERO_SARIM_AIRS ${JSON.stringify({ want, held: q.cnt(556), coins: q.cnt(995), ticks: q.T() - from })}`);
}

async function gerrant(q: Q): Promise<void> {
    await gloryDraynor(q, 'glory gerrant');
    if (under(q) || q.cheb(AT.gerrant.x, AT.gerrant.z) > 200) {
        await teleIfCastable(q, 'falador teleport (gerrant)', 'magic:falador_teleport');
    }
    await bettyAirs(q);
    await q.walk('to gerrant', [{ x: AT.gerrant.x + 1, z: AT.gerrant.z, tol: 2 }]);
    const needRod = !q.has(ITEM.rod);
    const needBait = q.cnt(ITEM.bait) < 15;
    if (needRod || needBait) {
        await buyFromNpcShop(prepHandle(q), /^gerrant$/i, [
            ...(needRod ? [{ id: ITEM.rod, pattern: /^fishing rod$/i, wantTotal: 1 }] : []),
            ...(needBait ? [{ id: ITEM.bait, pattern: /^fishing bait$/i, wantTotal: 25 }] : []),
        ]);
    }
    await q.talk('gerrant', /^gerrant$/i, [/how to catch a lava eel/i], () => q.has(ITEM.slime) && !q.dialogOpen(), AT.gerrant, 60);
    // Without the harralander potion the slime waits for the druids of the eel trip (eel).
    if (q.has(ITEM.harra) || q.has(ITEM.oil)) await makeOilyRod(q);
}

async function makeOilyRod(q: Q): Promise<void> {
    if (!q.has(ITEM.oil)) await q.step('blamish oil', () => q.useOnItem(ITEM.slime, ITEM.harra), () => q.has(ITEM.oil), 6, 3);
    await q.step('oily rod', () => q.useOnItem(ITEM.oil, ITEM.rod), () => q.has(ITEM.oilyRod), 6, 3);
    await dropIds(q, [ITEM.vial]);
    q.milestone('oily rod');
}

const wantsHerb = (q: Q) => !q.has(ITEM.oilyRod) && !q.has(ITEM.oil) && !q.has(ITEM.harra);

// Falador West bank and the water pump are on the walk from the Falador landing to the Taverley ladder. Entrana allows
// no weapon, so the hunt takes one here: a fight without it takes longer than the stop.
async function herbStop(q: Q): Promise<void> {
    const handle = prepHandle(q);
    if (!q.has(HERO_VIALS[0]) && q.has(ITEM.vial)) await fillVialAtFountain(handle);
    const food = () => q.inv().filter((i: any) => (DRUID_PLAIN_FOOD as readonly number[]).includes(i.id)).length;
    if (food() >= DRUID_FOOD_MIN && (q.st()?.equipment ?? []).some((e: any) => e?.slot === 3)) return;
    await openBankChecked(handle, 'druid hunt bank', FALADOR_WEST_BANK);
    await depositAllExcept(handle, HERB_STOP_KEEP);
    const bank = bankCounts(q.s);
    await withdrawIdsChecked(handle, heroHerbStopWithdraw(bank, food(), prepMeleeTier(handle, bank)[0]));
    await closeBankChecked(handle);
    q.milestone('herb stop');
}

// Taverley dungeon as in quest-scorpion.ts: the Jailer's key, Velrak's cell, the dusty key, the deep gate; then the lava
// spot. Baby blue dragons at the spot restart the fishing roll with every hit (lavafish.rs2:46-67), so they die first.
async function eel(q: Q): Promise<void> {
    if (!q.has(ITEM.rawEel)) {
        if (!wantsHerb(q) && !q.has(ITEM.oilyRod)) await makeOilyRod(q);
        if (onEntrana(q) || (!under(q) && (q.cheb(LOC.tavLadder.x, LOC.tavLadder.z) > 190 || q.cnt(563) >= 2))) {
            await teleIfCastable(q, 'falador teleport', 'magic:falador_teleport');
        }
        if (!under(q)) {
            if (wantsHerb(q)) await herbStop(q);
            await q.walk('taverley ladder', [{ x: LOC.tavLadder.x, z: LOC.tavLadder.z + 1, tol: 1 }]);
            await q.climb('taverley ladder', () => liveLoc(q, LOC.tavLadder), /climb-down/i, () => under(q));
        }
        q.blockDoor(0, LOC.gate.x, LOC.gate.z);
        if (wantsHerb(q)) {
            const handle = prepHandle(q);
            if (!(await huntHarralander(handle))) await q.fail('no harralander from the Taverley druids');
            q.milestone('harralander');
            if (!(await brewHarralander(handle))) {
                // A bank trip of the hunt deposits the vial of water with the druid loot: fetch it and come back.
                await openBankChecked(handle, 'harralander vial', FALADOR_WEST_BANK);
                const vial = HERO_VIALS.find(id => (bankCounts(q.s)[id] ?? 0) > 0);
                if (vial !== undefined) await withdrawIdsChecked(handle, [{ id: vial, amount: 1 }]);
                await closeBankChecked(handle);
                if (!(await brewHarralander(handle, FALADOR_WATERPUMP))) await q.fail('no harralander potion (unf)');
                return eel(q);
            }
            await makeOilyRod(q);
        }
        await pfm(q, true);
        if (!q.has(ITEM.dusty)) {
            await q.walk('to jailer', [{ ...AT.jailer, tol: 3 }]);
            await cast(q, 'jailer', [NPC.jailer], () => !!ground(q, ITEM.jailKey) || q.has(ITEM.jailKey), { ticks: 200, anchor: AT.jailer, keepPfm: true });
            if (!q.has(ITEM.jailKey)) await pickup(q, 'jail key', ITEM.jailKey);
            const inCell = () => z(q) < LOC.jail.z;
            await q.walk('cell door', [{ x: LOC.jail.x, z: LOC.jail.z, tol: 1 }]);
            await q.step('cell door', () => q.useOnLoc(ITEM.jailKey, LOC.jail), inCell, 15, 4);
            await q.talk('velrak', /^velrak/i, [/know anywhere good to explore/i, /yes please/i], () => q.has(ITEM.dusty) && !q.dialogOpen(), AT.velrak, 40);
            await q.step('leave cell', () => q.opLoc(LOC.jail, 1), () => !inCell(), 15, 4);
            q.milestone('dusty key');
        }
        const pastGate = () => x(q) < LOC.gate.x && Math.abs(z(q) - LOC.gate.z) < 40;
        await q.walk('deep gate', [{ x: LOC.gate.x + 1, z: LOC.gate.z, tol: 1 }]);
        await q.step('deep gate', () => q.useOnLoc(ITEM.dusty, LOC.gate), pastGate, 15, 4);
        await q.walk('lava', [{ ...AT.lava, tol: 1 }]);
        await dropIds(q, [ITEM.jailKey]);
        let last = -100;
        const t0 = q.T();
        while (!q.has(ITEM.rawEel)) {
            await q.guard('eel');
            await keepPrayer(q);
            if (q.T() - t0 > 1800) await q.fail('no eel');
            const nearLava = (n: any) => Math.max(Math.abs(n.x - AT.lava.x), Math.abs(n.z - AT.lava.z)) <= 3 && n.reachable !== false && (n.hp === undefined || n.hp > 0);
            const blocker = npcsOf(q, [NPC.baby]).find(n => nearLava(n) && n.distance <= 3);
            if (blocker) {
                const targetIdx = blocker.index;
                await cast(q, 'baby blue dragon', [NPC.baby], () => !npcsOf(q, [NPC.baby]).some(n => n.index === targetIdx && nearLava(n)), { ticks: 120, anchor: AT.lava, pick: n => n.index === targetIdx || nearLava(n), keepPfm: true });
                await q.walk('lava back', [{ ...AT.lava, tol: 1 }]);
                last = -100;
                continue;
            }
            if (q.T() - last >= 8) {
                const f = npcsOf(q, [NPC.spot])[0];
                if (!f) await q.fail('no lava fishing spot');
                last = q.T();
                await q.s.direct({ type: 'interactNpc', npcIndex: f.index, optionIndex: 1, reason: 'SDK' });
            }
            await q.waitTicks(1);
        }
        q.milestone('raw eel');
        await pfm(q, false);
    }
    if (under(q) || q.cheb(FALADOR_COOK_RANGE.stand.x, FALADOR_COOK_RANGE.stand.z) > 150) {
        if (!(await teleIfCastable(q, 'falador teleport (eel)', 'magic:falador_teleport')) && under(q)) {
            await leaveTaverley(q, 'eel exit');
        }
    }
    // Dismiss any level-up modal (e.g. Magic level-up from Falador Teleport) before lighting logs: firemaking.rs2:97
    // drops the log via inv_dropslot then queues p_opobj(4), which stalls while a chat modal stays open.
    if (q.dialogOpen()) await shut(q);
    const fire = () => q.findLoc((l: any) => /^fire$/i.test(l.name) && l.distance <= 2);
    for (let k = 0; k < 4 && !q.has(ITEM.eel); k++) {
        await q.guard('cook eel');
        if (q.dialogOpen()) await shut(q);
        if (!fire()) {
            if (!q.has(ITEM.tinderbox) || !q.has(ITEM.logs)) break;
            const logs0 = q.cnt(ITEM.logs);
            await q.useOnItem(ITEM.tinderbox, ITEM.logs);
            await q.waitUntil(() => q.cnt(ITEM.logs) < logs0 && !!fire(), 20);
        }
        if (!fire()) {
            if (!q.has(ITEM.logs)) break;
            await q.dash('fire tile', x(q) + (k % 2 ? -1 : 1), z(q) + (k > 1 ? 1 : 0), 0, 6);
            continue;
        }
        await q.step('cook eel', () => q.useOnLoc(ITEM.rawEel, fire()), () => q.has(ITEM.eel) || q.dialogOpen(), 10, 3);
        if (q.dialogOpen()) await q.converse([/cook/i], () => q.has(ITEM.eel) && !q.dialogOpen(), 12);
    }
    // Fallback to Falador Range (loc 2728 at 2988,3365; cooking_generic.dbrow:105-112 raw_lava_eel cooks on any range
    // and never burns) when resumed with 0 logs or if lighting a fire failed.
    if (!q.has(ITEM.eel)) {
        await q.walk('falador range', [{ ...FALADOR_COOK_RANGE.stand, tol: 1 }]);
        for (let k = 0; k < 4 && !q.has(ITEM.eel); k++) {
            await q.guard('cook eel range');
            if (q.dialogOpen()) await shut(q);
            await q.step('cook eel range', () => q.useOnLoc(ITEM.rawEel, liveLoc(q, FALADOR_COOK_RANGE)), () => q.has(ITEM.eel) || q.dialogOpen(), 12, 4);
            if (q.dialogOpen()) await q.converse([/cook/i], () => q.has(ITEM.eel) && !q.dialogOpen(), 12);
        }
    }
    if (!q.has(ITEM.eel)) await q.fail('eel not cooked');
    q.milestone('eel');
}

async function toBrimhaven(q: Q, blackArm = false): Promise<void> {
    if (!(await teleIfCastable(q, 'ardougne teleport', 'magic:ardougne_teleport'))) {
        const wantCamelot = under(q) || (q.cnt(563) >= 5 && q.cheb(AT.barnaby.x, AT.barnaby.z) > 300);
        if (!wantCamelot || !(await teleIfCastable(q, 'camelot teleport (brimhaven)', 'magic:camelot_teleport'))) {
            if (under(q) && !(await teleIfCastable(q, 'falador teleport (brimhaven)', 'magic:falador_teleport'))) {
                if (inIceQueenLair(q.pos())) await leaveIceQueenLair(q, 'brimhaven exit');
                else await leaveTaverley(q, 'brimhaven exit');
            }
        }
    }
    // Entrana forbids weapons and the pickaxe. Put the Ice Queen melee weapon (always) and the bronze pickaxe
    // (on the strict furnace route before Smithing 99) away at Ardougne South Bank beside Barnaby's jetty.
    const wornIds = (q.st()?.equipment ?? []).map((e: any) => e?.id).filter((id: unknown): id is number => typeof id === 'number');
    const depositPlan = heroArdougneDepositPlan(
        blackArm,
        q.s.sdk.getSkill('Smithing')?.baseLevel,
        q.inv().map((i: { id: number }) => i.id),
        wornIds,
    );
    if (depositPlan) {
        for (const id of depositPlan.unequipIds) {
            const eq = (q.st()?.equipment ?? []).find((e: any) => e?.id === id);
            if (eq) await q.step(`remove ${id}`, () => q.s.direct({ type: 'useEquipmentItem', slot: eq.slot, optionIndex: 1, reason: 'SDK' }), () => !worn(q, id), 4, 3);
        }
        const handle = prepHandle(q);
        const bankSpot = pickPreEntranaBank(q.pos());
        const bank = await openBankChecked(handle, 'pre-Entrana bank', bankSpot);
        await depositAllExcept(handle, depositPlan.keep);
        const beforeCounts = new Map(depositPlan.depositIds.map(id => [id, bank[id] ?? 0]));
        if (!await q.waitUntil(() => {
            const now = bankCounts(q.s);
            return depositPlan.depositIds.every(id => !q.has(id) && !worn(q, id) && (now[id] ?? 0) > (beforeCounts.get(id) ?? 0));
        }, 6)) {
            await q.fail(`pre-Entrana bank deposit unconfirmed for ${depositPlan.depositIds.join(',')}`);
        }
        await closeBankChecked(handle);
    }
    if (q.has(ITEM.pickaxe)) await dropIds(q, [ITEM.pickaxe]);
    await q.walk('to barnaby', [{ ...AT.barnaby, tol: 3 }]);
    await q.talk('barnaby', /^captain barnaby$/i, [/^yes please/i], () => q.lvl() === 1 && q.near(2775, 3234, 8), AT.barnaby, 40, true);
    await disembark(q, 'brimhaven gangplank');
    q.milestone('brimhaven');
}

async function finish(q: Q, done: () => boolean): Promise<void> {
    if (under(q) || q.cheb(AT.achietties.x, AT.achietties.z) > 150) await teleIfCastable(q, 'falador teleport (finish)', 'magic:falador_teleport');
    await q.walk('to achietties', [{ x: 2904, z: 3510, tol: 2 }]);
    await q.talk('achietties finish', /^achietties$/i, [], done, AT.achietties, 80, true);
    await shut(q);
    q.milestone('done');
}

const downCellar = async (q: Q, label: string) => {
    if (under(q)) return;
    await q.walk(`${label} cellar`, [{ x: 3244, z: 3382, tol: 1 }]);
    await q.climb(`${label} down`, () => liveLoc(q, LOC.cellar), /climb-down/i, () => under(q));
};
const blockQuestDoors = (q: Q) => { for (const d of [LOC.kitchen, LOC.panel, LOC.side, LOC.grubor, LOC.garv, LOC.treasure]) q.blockDoor(0, d.x, d.z); };

// Hands `id` from one account to the other: the giver asks, the receiver serves one trade.
async function hand(from: Q, to: Q, fromName: string, toName: string, item: RegExp, id: number, label: string): Promise<void> {
    const want = to.cnt(id) + 1;
    for (let k = 0; k < 4 && to.cnt(id) < want; k++) {
        await from.guard(label);
        if (k > 0) await to.dash(`${label} step`, x(to) + (k % 2 ? 2 : -2), z(to), 1, 6).catch(() => undefined);
        const serve = to.s.bot.serveTrades({ from: exact(fromName), maxTrades: 1, timeout: 30_000 });
        const give = await from.s.bot.trade(exact(toName), { give: [{ item, amount: 1 }], timeout: 30_000 });
        await serve;
        if (!give.success) console.log(`WARN ${label} try ${k + 1}: ${(give as any).message}`);
    }
    if (to.cnt(id) < want) await from.fail(`${label}: not traded`);
}

// ---- The Phoenix account ----
async function phoenix(q: Q, done: () => boolean): Promise<void> {
    blockQuestDoors(q);
    await start(q);
    await iceQueen(q);
    await tele(q, 'varrock teleport', 'magic:varrock_teleport');
    await downCellar(q, 'straven');
    await q.talk('straven', /^straven$/i, [], () => q.sawText(/secret word 'gherkin'/i) && !q.dialogOpen(), AT.straven, 60);
    q.milestone('straven');
    await entrana(q, () => canTele(q, 'magic:ardougne_teleport'));
    await toBrimhaven(q);
    await q.walk('to alfonse', [{ x: AT.alfonse.x, z: AT.alfonse.z - 1, tol: 2 }]);
    await q.talk('alfonse', /^alfonse/i, [/sell gherkins/i], () => q.sawText(/alfonse winks at you/i) && !q.dialogOpen(), AT.alfonse, 40);
    const inKitchen = () => z(q) >= 3190 && x(q) >= 2787 && x(q) <= 2799;
    await doorFrom(q, LOC.kitchen, { x: 2788, z: 3189 }, inKitchen, 'kitchen door');
    await q.talk('charlie', /^charlie/i, [/looking for a gherkin/i, /steal scarface pete's candlesticks/i], () => q.sawText(/quicker we get that loot/i) && !q.dialogOpen(), AT.charlie, 60);
    q.milestone('charlie');
    await doorFrom(q, LOC.kitchen, { x: 2788, z: 3190 }, () => z(q) <= 3189, 'kitchen door out');
    await q.walk('meet', [{ ...AT.meet, tol: 1 }]);
    set('p-at-meet');
    if (!(await q.waitUntil(() => q.has(ITEM.miscKey), 2400))) await q.fail('no misc key from the partner');
    await q.walk('kitchen', [{ x: 2788, z: 3188, tol: 1 }]);
    await doorFrom(q, LOC.kitchen, { x: 2788, z: 3189 }, inKitchen, 'kitchen door 2');
    await doorFrom(q, LOC.panel, { x: 2787, z: 3190 }, () => x(q) <= 2786 && z(q) >= 3188 && z(q) <= 3199, 'panel');
    await doorFrom(q, LOC.side, { x: 2781, z: 3196 }, () => z(q) >= 3197 && x(q) >= 2780 && x(q) <= 2782, 'side door', ITEM.miscKey);
    await q.dash('arrow slit', 2780, 3198, 0, 10);
    set('p-ready');
    q.milestone('side room');
    await waitFlag(q, 'b-cabinet', 1500);
    // The only line of fire is the arrow slit on the west edge of 2780,3198: cast only while Grip stands in that row. A cast
    // at Grip elsewhere walks the bot off the slit tile and every later cast is dropped silently.
    let last = -100;
    const gripDead = () => flags.has('grip-dead') || (!npcsOf(q, [NPC.grip]).length && !!ground(q, ITEM.gripKeys));
    for (let t = 0; t < 600 && !gripDead(); t++) {
        await q.guard('grip');
        if (!at(q, { x: 2780, z: 3198 })) await q.dash('arrow slit', 2780, 3198, 0, 6);
        const g = npcsOf(q, [NPC.grip])[0];
        if (g && inGripCastLane(g) && q.T() - last >= 3) {
            last = q.T();
            await q.s.direct({ type: 'spellOnNpc', npcIndex: g.index, spellComponent: BLAST, reason: 'SDK' });
        }
        await q.waitTicks(1);
    }
    if (!gripDead()) await q.fail('grip not killed from the side room');
    set('grip-dead');
    q.milestone('grip');
    await tele(q, 'varrock teleport 2', 'magic:varrock_teleport');
    await q.walk('varrock meet', [{ ...AT.varrockMeet, tol: 2 }]);
    set('p-varrock');
    if (!(await q.waitUntil(() => q.has(ITEM.candle), 900))) await q.fail('no candlestick from the partner');
    await downCellar(q, 'armband');
    await q.talk('straven armband', /^straven$/i, [], () => q.has(ITEM.armband) && !q.dialogOpen(), AT.straven, 60);
    q.milestone('armband');
    await gerrant(q);
    await eel(q);
    await finish(q, done);
}

function prepHandle(q: Q): QuestPrepHandle {
    return {
        ...q,
        near: (px, pz, tol = 2) => q.near(px, pz, tol),
        opLoc: (loc, op = 1) => q.opLoc(loc, op),
        waitTicks: (ticks = 1) => q.waitTicks(ticks),
        waitUntil: (pred, ticks = 10) => q.waitUntil(pred, ticks),
    };
}

const heldCounts = (q: Q): Record<number, number> => {
    const out: Record<number, number> = {};
    for (const it of [...q.inv(), ...(q.st()?.equipment ?? [])]) if (it?.id) out[it.id] = (out[it.id] ?? 0) + (it.count ?? 1);
    return out;
};

// ---- Phoenix assist mode (started or complete Phoenix helper; logs out cleanly right after Grip) ----
// A helper staged by --prepare-helper logs in at the arrow slit with its kit: it skips the bank and the walk.
// With prepareOnly it stops at the arrow slit (or at the meet, without the misc key) and the caller logs it out.
async function phoenixAssist(q: Q, prepareOnly = false): Promise<void> {
    blockQuestDoors(q);
    const stage = await readQuestJournalStage(q, 'hero', HERO_JOURNAL_TITLE, heroPhoenixStage);
    const magic = q.s.sdk.getSkill('Magic')?.level ?? 1;
    const staged = stage >= 4 && inHeroSideRoom(q.pos()) && heroAssistKitMissing(heldCounts(q), magic, true).length === 0;
    if (!prepareOnly) await waitFlag(q, 'b-plan', 300);
    const begin = heroAssistStart({ gripDead: flags.has('grip-dead'), stage, staged,
        prepared: !prepareOnly && process.env.IRONMAN_LIVE_STAGE === '1' && process.env.HERO_HELPER_ASSIST === '1' });
    console.log(`NOTE phoenixAssist journal stage=${stage} staged=${staged} start=${begin}`);
    if (begin === 'black arm') await q.fail('helper is Black Arm Gang, cannot assist Grip');
    if (begin === 'not staged') await q.fail('prepared Heroes helper missing the side-room position, quest progress or kit');
    const handle = prepHandle(q);
    const varrockBank = { x: 3185, z: 3436, level: 0 } as const;
    if (begin === 'leave') return assistExit(q, handle, varrockBank);
    let spellComp = heroAssistSpell(heldCounts(q), magic) ?? 'magic:fire_blast';
    if (!staged) {
        if (inHeroSideRoom(q.pos())) await tele(q, 'assist side room exit', 'magic:varrock_teleport');
        if (under(q)) await tele(q, 'assist surface tele', 'magic:varrock_teleport');
        // The stage run banks at Varrock, where it ends. A pre-stage banks at the nearest bank.
        await openBankChecked(handle, 'phoenix assist stage', prepareOnly ? undefined : varrockBank);
        await unequipAll(handle);
        await depositAllExcept(handle, new Set());
        const bank = bankCounts(q.s);
        const withdraw = buildPhoenixAssistWithdraw(bank, magic);
        await withdrawIdsChecked(handle, withdraw.requests);
        await closeBankChecked(handle);
        spellComp = withdraw.spellComp;
        if (prepareOnly) {
            const missing = heroAssistKitMissing(heldCounts(q), magic, false);
            if (missing.length) await q.fail(`${PARTNER_KIT_MISSING} ${JSON.stringify(missing)}`);
        }
    }
    if (q.has(1387)) await wear(q, 1387);
    if (q.has(ITEM.miscKey)) set('p-has-misc-key');
    set('p-bank-checked');

    if (stage < 1) {
        if (q.cheb(AT.achietties.x, AT.achietties.z) > 150) await teleIfCastable(q, 'assist falador', 'magic:falador_teleport');
        await start(q);
    }
    if (stage < 2) {
        await tele(q, 'assist varrock straven', 'magic:varrock_teleport');
        await downCellar(q, 'assist straven');
        await q.talk('assist straven', /^straven$/i, [], () => q.sawText(/secret word 'gherkin'/i) && !q.dialogOpen(), AT.straven, 60);
        q.milestone('straven');
        const hqLadder = { id: 2405, x: 3244, z: 9783 };
        await q.walk('assist hq ladder up', [{ x: 3244, z: 9782, tol: 1 }]);
        await q.climb('assist hq ladder up', () => liveLoc(q, hqLadder), /climb-up/i, () => !under(q));
    }

    if (!staged) {
        // A pre-stage that stopped at the meet logs in on Brimhaven: the boat is behind it.
        if (!inBrimhaven(q)) await toBrimhaven(q);
        const inKitchen = () => z(q) >= 3190 && x(q) >= 2787 && x(q) <= 2799;
        if (stage < 3) {
            await q.walk('assist to alfonse', [{ x: AT.alfonse.x, z: AT.alfonse.z - 1, tol: 2 }]);
            await q.talk('assist alfonse', /^alfonse/i, [/sell gherkins/i], () => q.sawText(/alfonse winks at you/i) && !q.dialogOpen(), AT.alfonse, 40);
        }
        if (stage < 4) {
            await doorFrom(q, LOC.kitchen, { x: 2788, z: 3189 }, inKitchen, 'assist kitchen door');
            await q.talk('assist charlie', /^charlie/i, [/looking for a gherkin/i, /steal scarface pete's candlesticks/i], () => q.sawText(/quicker we get that loot/i) && !q.dialogOpen(), AT.charlie, 60);
            q.milestone('charlie');
            if (!q.has(ITEM.miscKey)) {
                await doorFrom(q, LOC.kitchen, { x: 2788, z: 3190 }, () => z(q) <= 3189, 'assist kitchen door out');
            }
        }
        if (!q.has(ITEM.miscKey)) {
            await q.walk('assist meet', [{ ...AT.meet, tol: 1 }]);
            // Without the key the pre-stage ends at the meet, where the main account hands it over.
            if (prepareOnly) return;
            set('p-at-meet');
            if (!(await q.waitUntil(() => q.has(ITEM.miscKey), 2400))) await q.fail('no misc key from the partner');
        }
        if (!inKitchen()) {
            await q.walk('assist kitchen', [{ x: 2788, z: 3188, tol: 1 }]);
            await doorFrom(q, LOC.kitchen, { x: 2788, z: 3189 }, inKitchen, 'assist kitchen door 2');
        }
        await doorFrom(q, LOC.panel, { x: 2787, z: 3190 }, () => x(q) <= 2786 && z(q) >= 3188 && z(q) <= 3199, 'assist panel');
        await doorFrom(q, LOC.side, { x: 2781, z: 3196 }, () => z(q) >= 3197 && x(q) >= 2780 && x(q) <= 2782, 'assist side door', ITEM.miscKey);
    }
    await q.dash('assist arrow slit', 2780, 3198, 0, 10);
    if (prepareOnly) return;
    set('p-ready');
    q.milestone('side room');
    await waitFlag(q, 'b-cabinet', 2400);
    const spellCompId = componentId(spellComp);
    let last = -100;
    const gripDead = () => flags.has('grip-dead') || (!npcsOf(q, [NPC.grip]).length && !!ground(q, ITEM.gripKeys));
    for (let t = 0; t < 600 && !gripDead(); t++) {
        await q.guard('assist grip');
        if (!at(q, { x: 2780, z: 3198 })) await q.dash('assist arrow slit', 2780, 3198, 0, 6);
        const g = npcsOf(q, [NPC.grip])[0];
        if (g && inGripCastLane(g) && q.T() - last >= 3) {
            last = q.T();
            await q.s.direct({ type: 'spellOnNpc', npcIndex: g.index, spellComponent: spellCompId, reason: 'SDK' });
        }
        await q.waitTicks(1);
    }
    if (!gripDead()) await q.fail('grip not killed from the side room');
    set('grip-dead');
    q.milestone('grip');
    await assistExit(q, handle, varrockBank);
}

// The assist after Grip: nothing that it does from here can stop the main's quest. With the Varrock Teleport runes it
// banks its kit at Varrock; without them, or when a step of that fails, it logs out where it stands.
async function assistExit(q: Q, handle: QuestPrepHandle, bank: { x: number; z: number; level: number }): Promise<void> {
    const pack: Record<number, number> = {};
    for (const it of q.inv()) if (it?.id) pack[it.id] = (pack[it.id] ?? 0) + (it.count ?? 1);
    const exit = heroAssistExit(pack, (q.st()?.equipment ?? []).map((e: any) => e?.id).filter(Boolean), q.s.sdk.getSkill('Magic')?.level ?? 1);
    console.log(`NOTE phoenixAssist exit=${exit} at=${x(q)},${z(q)}`);
    helperOpts.keepAlive = true;
    let detail = exit === 'teleport' ? 'phoenix assist banked' : `phoenix assist logged out at ${x(q)},${z(q)}: no Varrock Teleport runes`;
    try {
        if (exit === 'teleport') {
            await tele(q, 'varrock teleport assist exit', 'magic:varrock_teleport');
            await openBankChecked(handle, 'phoenix assist return', bank);
            await unequipAll(handle);
            await depositAllExcept(handle, new Set());
            await closeBankChecked(handle);
        }
    } catch (e) {
        detail = `phoenix assist exit failed, logged out at ${x(q)},${z(q)}: ${String(e).slice(0, 160)}`;
        console.log(`WARN ${detail}`);
    }
    await q.dispose().catch(() => undefined);
    pClosed = true;
    await settle([q.s], true, detail, { log: l => console.log(`HELPER_SETTLE ${l}`) });
}

// ---- The Black Arm account ----
// The Black Arm stage: the quest list colour for a quest not started, else the journal (heroBlackArmStage).
async function blackArmStage(q: Q): Promise<number> {
    const state = questFlags((q.s as { client?: unknown }).client)?.find(f => /^hero(?:'s|es) quest$/i.test(f.name))?.state;
    if (state === 'not started') return HERO_BLACKARM.notStarted;
    let seen = '';
    try {
        return await readQuestJournalStage(q, 'hero', HERO_JOURNAL_TITLE, body => heroBlackArmStage(seen = body));
    } catch (e) {
        return q.fail(`${String(e)}; journal "${journalText(seen).slice(0, 300)}"`);
    }
}

// A rerun goes on from the journal stage and the items held (heroBlackArmPlan): plan-39-heroes-quest stopped in the
// mansion at %heroquest 11 with Grip's keys, and its rerun opens the treasure room without Grip or the partner.
async function blackarm(q: Q, done: () => boolean, assisted: Promise<boolean>): Promise<void> {
    blockQuestDoors(q);
    const stage = await blackArmStage(q);
    if (stage === -1) await q.fail('main is on the Phoenix side of the Heroes\' Quest');
    if (stage >= HERO_BLACKARM.complete) await q.fail('refused: Hero\'s Quest is complete');
    const plan = heroBlackArmPlan(stage, id => heldCounts(q)[id] ?? 0);
    console.log(`NOTE blackarm journal stage=${stage} plan=${Object.entries(plan).filter(([, v]) => v).map(([k]) => k).join(',')}`);
    // The partner's Grip part is done: the assist logs in, sees this and leaves (heroAssistStart).
    if (!plan.gripKill) set('grip-dead');
    set('b-plan');
    if (plan.start) await start(q);
    q.blockDoor(0, LOC.baDoor.x, LOC.baDoor.z);
    const toKatrine = async (label: string) => {
        await q.walk(`${label} east door`, [{ x: 3197, z: 3384, tol: 0 }]);
        await q.openDoor(`${label} door 1`, 3196, 3384);
        await q.dash(`${label} room`, 3191, 3384, 0, 10);
        await q.openDoor(`${label} door 2`, 3190, 3384);
    };
    // Run Ice Queen before Katrine on a fresh start: Achietties (2903,3510) is 66 tiles east of the White Wolf
    // Mountain rockslide (no Camelot Teleport needed; white_wolf_mountain.rs2 and ice_queen death_drop require no Katrine stage).
    if (plan.iceQueen) {
        if (shouldTeleCamelotForIceQueen(q.pos())) {
            await teleIfCastable(q, 'camelot teleport', 'magic:camelot_teleport');
        }
        await iceQueen(q);
    }
    if (plan.katrine) {
        await tele(q, 'varrock teleport', 'magic:varrock_teleport');
        await toKatrine('katrine');
        await q.talk('katrine', /^katrine$/i, [/rank of master thief/i], () => q.sawText(/four leafed clover/i) && !q.dialogOpen(), { x: 3190, z: 3384 }, 60);
        q.milestone('katrine');
    }
    const inMansion = () => z(q) >= 3188 && x(q) >= 2759 && x(q) <= 2781;
    const inTreasure = () => x(q) >= 2764 && x(q) <= 2772 && z(q) >= 3196 && z(q) <= 3200;
    const mansionLeft = plan.hideout || plan.garv || plan.grip || plan.gripKill || plan.treasure;
    if (mansionLeft && !inBrimhaven(q)) await toBrimhaven(q, true);
    if (plan.hideout) {
        // Grubor's door: the HQ is east of it. Before the password the op talks to Grubor through it.
        const inHq = () => (x(q) >= 2811 && x(q) <= 2815 && z(q) >= 3167 && z(q) <= 3178) || (x(q) >= 2805 && x(q) <= 2810 && z(q) >= 3171 && z(q) <= 3178);
        await q.walk('grubor door', [{ x: 2810, z: 3170, tol: 0 }]);
        for (let k = 0; k < 6 && !inHq(); k++) {
            await q.guard('grubor');
            if (!at(q, { x: 2810, z: 3170 })) await q.dash('grubor stand', 2810, 3170, 0, 15);
            await q.opLoc(liveLoc(q, LOC.grubor), 1);
            await q.waitUntil(() => inHq() || q.dialogOpen(), 8);
            if (q.dialogOpen()) await q.converse([/four leaved clover/i], () => !q.dialogOpen(), 30);
        }
        if (!inHq()) await q.fail('not into the Black Arm hideout');
        q.milestone('grubor');
        await q.talk('trobert', /^trobert$/i, [/help me get scarface pete's candlesticks/i, /i volunteer/i], () => q.has(ITEM.papers) && !q.dialogOpen(), AT.trobert, 60);
        q.milestone('trobert');
        await q.walk('grubor door inside', [{ x: 2811, z: 3170, tol: 0 }]);
        await doorFrom(q, LOC.grubor, { x: 2811, z: 3170 }, () => !inHq(), 'grubor door out');
    }
    if (plan.garv) {
        for (const id of BLACK) await wear(q, id);
        await q.walk('to garv', [{ x: AT.garv.x, z: AT.garv.z - 1, tol: 2 }]);
        await q.talk('garv', /^garv$/i, [], () => q.sawText(/grip will want to talk to you/i) && !q.dialogOpen(), AT.garv, 40);
        await doorFrom(q, LOC.garv, { x: 2774, z: 3187 }, inMansion, 'garv door');
    } else if ((plan.grip || plan.gripKill || plan.treasure) && !inMansion()) {
        // From %heroquest 10 Garv's door opens with no talk (brimhaven_scarface_mansion.rs2 garvdoor).
        await q.walk('to garv door', [{ x: 2774, z: 3187, tol: 1 }]);
        await doorFrom(q, LOC.garv, { x: 2774, z: 3187 }, inMansion, 'garv door');
    }
    if (plan.grip) {
        await q.talk('grip', /^grip$/i, [/anything i can do now/i, /what do my duties involve/i], () => q.has(ITEM.miscKey) && !q.dialogOpen(), AT.grip, 60);
        q.milestone('misc key');
    }
    if (plan.gripKill) {
        if (await assisted) await waitFlag(q, 'p-bank-checked', 300);
        if (!flags.has('p-has-misc-key')) {
            await doorFrom(q, LOC.garv, { x: 2774, z: 3188 }, () => z(q) <= 3187, 'garv door out');
            await waitFlag(q, 'p-at-meet', 2400);
            await hand(q, await helperReady, MAIN, HELPER, /^miscellaneous key$/i, ITEM.miscKey, 'misc key trade');
            await doorFrom(q, LOC.garv, { x: 2774, z: 3187 }, inMansion, 'garv door 2');
        }
        await waitFlag(q, 'p-ready', 1500);
        const stand = { x: 2775, z: 3197 };
        let lureDelayUntil = 0;
        for (let k = 0; k < 8 && !flags.has('grip-dead'); k++) {
            await q.guard('cabinet');
            if (!q.near(stand.x, stand.z, 0)) await q.walk('cabinet', [{ ...stand, tol: 0 }]);
            await q.waitUntil(() => npcsOf(q, [NPC.guard]).some(n => Math.max(Math.abs(n.x - stand.x), Math.abs(n.z - stand.z)) <= 3), 60);
            await q.opLoc(liveLoc(q, LOC.cabinet, [2635, 2636]), 1);
            await q.waitUntil(() => q.dialogOpen(), 12);
            if (q.dialogOpen()) await q.converse([/won't notice me/i], () => !q.dialogOpen(), 20);
            lureDelayUntil = q.T() + GRIP_SUMMON_DELAY_TICKS;
            set('b-cabinet');
            let reached = false;
            await q.waitUntil(() => {
                if (flags.has('grip-dead') || ground(q, ITEM.gripKeys)) return true;
                const grip = npcsOf(q, [NPC.grip])[0];
                if (grip && grip.x === GRIP_LURE_TILE.x && grip.z === GRIP_LURE_TILE.z) reached = true;
                if (!gripLureLapsed(reached, grip, q.st()?.player?.delayed)) return false;
                console.log('NOTE grip lure lapsed at ' + q.T());
                return true;
            }, 40);
            if (ground(q, ITEM.gripKeys)) set('grip-dead');
        }
        if (!flags.has('grip-dead')) await q.fail('grip not killed');
        await q.waitUntil(() => !!ground(q, ITEM.gripKeys) && q.T() >= lureDelayUntil, 15);
        await pickup(q, 'grip keys', ITEM.gripKeys);
        q.milestone('grip keys');
    }
    if (plan.treasure) {
        if (!inTreasure()) {
            await q.walk('treasure door', [{ x: 2763, z: 3197, tol: 0 }]);
            await doorFrom(q, LOC.treasure, { x: 2763, z: 3197 }, inTreasure, 'treasure door', ITEM.gripKeys);
        }
        for (let k = 0; k < 8 && q.cnt(ITEM.candle) < 2; k++) {
            await q.guard('chest');
            const c = liveLoc(q, LOC.chest, [2632, 2633]);
            await q.opLoc(c, 1);
            await q.waitUntil(() => q.cnt(ITEM.candle) >= 2 || q.dialogOpen() || liveLoc(q, LOC.chest, [2632, 2633]).id !== c.id, 14);
            if (q.dialogOpen()) await q.converse([], () => q.cnt(ITEM.candle) >= 2 && !q.dialogOpen(), 8);
        }
        if (q.cnt(ITEM.candle) < 2) await q.fail(`candlesticks ${q.cnt(ITEM.candle)}/2`);
        q.milestone('candlesticks');
    }
    if (plan.armband) {
        await tele(q, 'varrock teleport 2', 'magic:varrock_teleport');
        if (!(await assisted)) {
            await q.walk('varrock meet', [{ ...AT.varrockMeet, tol: 2 }]);
            await waitFlag(q, 'p-varrock', 2400);
            await hand(q, await helperReady, MAIN, HELPER, /^pete's candlestick$/i, ITEM.candle, 'candlestick trade');
        }
        await toKatrine('katrine armband');
        await q.talk('katrine armband', /^katrine$/i, [/i have a candlestick now/i], () => q.has(ITEM.armband) && !q.dialogOpen(), { x: 3190, z: 3384 }, 60);
        q.milestone('armband');
    }
    if (plan.gerrant) await gerrant(q);
    if (plan.entrana) await entrana(q, () => canTele(q, 'magic:falador_teleport'));
    if (plan.eel) await eel(q);
    await finish(q, done);
}

if (PREPARE) {
    const h = await pOpen;
    try {
        await phoenixAssist(h, true);
        const exitTele = canTele(h, 'magic:varrock_teleport') ? 1 : 0;
        await h.end(true, `hero-helper staged at=${x(h)},${z(h)} sideRoom=${inHeroSideRoom(h.pos()) ? 1 : 0} key=${h.has(ITEM.miscKey) ? 1 : 0} exitTele=${exitTele}`);
    } catch (e) { await h.fail(String(e)); }
    return;
}
const main: Q = B!;
try {
    const tick0 = main.T();
    let bTicks = -1, pTicks = -1;
    await Promise.all([
        blackarm(main, bDone, assistMode).then(() => { bTicks = main.T() - tick0; }),
        helperReady.then(async h => {
            await ((await assistMode) ? phoenixAssist(h) : phoenix(h, pDone));
            pTicks = h.T();
        }),
    ]);
    const assist = await assistMode;
    const ok = assist ? bDone() : (bDone() && pDone());
    await main.end(ok, `qp=1 assist=${assist} mainTicks=${bTicks} helperTicks=${pTicks} mainDone=${bDone()} helperDone=${pDone()} helperHpMin=${p?.stats.hpMin} helperEats=${p?.stats.eats}`);
} catch (e) { await main.fail(String(e)); }
}

if (import.meta.main || !!(globalThis as { QUEST_SESSION?: unknown }).QUEST_SESSION) {
    await runQuestHero();
}
