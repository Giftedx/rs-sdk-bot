// Holy Grail from preset quest_grail (beside King Arthur in Camelot), at the planner's state for the grail row: every
// skill 99 (after the last 99), Merlin's Crystal done, Excalibur in the pack, nothing worn. Reward: 2 QP, 110,000
// Prayer and 153,000 Defence before 25x (quest_grail.rs2 grail_quest_complete).
// Varp %grail (5, quest_grail.constant): 2 King Arthur (king_arthur.rs2 grailstart), 3 Merlin in his workshop
// (merlin.rs2; the workshop door merlinworkshop spawns him), 4 the crone (high_priest_of_entrana.rs2 spawns her),
// 8 the Fisher King (fisher_king.rs2 fisher_king_well), 9 the whistle given to Sir Percival (sir_percival.rs2),
// then King Arthur queues the completion with the Holy Grail in the pack.
// Route: Camelot (Arthur, Merlin on level 1); Falador teleport, Port Sarim, Excalibur dropped (no weapons on Entrana),
// the ship to Entrana, the High Priest and the crone, back, Excalibur picked up; Camelot teleport, Galahad (the holy
// table napkin); Falador teleport, Draynor Manor level 2, the whistle door (whistles spawn while the napkin is in the
// pack); Camelot teleport, Ardougne docks, the ship to Brimhaven, the whistle at 2740-2743,3234-3237 to the Fisher
// Realm; the fisherman (the bell), the Black Knight Titan (Excalibur worn, black_knight_titan.rs2 defeat_titan), the
// bell into the castle, the Fisher King on level 1; the whistle back; Falador teleport, the Goblin Village sacks,
// Sir Percival; Camelot teleport, Ardougne, Brimhaven, the whistle to the restored realm, the Holy Grail (level 2);
// the whistle back; Camelot teleport, King Arthur.
// Helper items (tradeable): 100 coins, runes. HG_FROM=<milestone> starts later (debug presets); HG_STOP ends early.
// On a started journal the quest sweep reads %grail from the journal (packages/workers/src/quest/resume.ts): %grail 2
// starts at milestone 1, 3 at 2, 4 and 7 at 3, 8 at 7, 9 at 8. The script goes on where the account stands
// (grailInPlace): Entrana, the dock, the manor, Brimhaven and both realms have their own way in, and a teleport is cast
// only when its landing is nearer to the next target than the account. A napkin in the pack skips Galahad, two whistles
// skip the manor, the grail skips the restored realm. %grail stays 4 until the Fisher King, so the tile tells that the
// titan is beaten. Short of whistles at Sir Percival or the restored realm, the account gets them again at the manor
// (the napkin again from Galahad, brother_galahad.rs2:69-76); without Excalibur before the realm, from the Lady of the
// Lake for 500 coins (lady_of_the_lake.rs2:4-35).
import { openQuest } from './quest-lib';
import { ownKillLootGuardOf } from '../../packages/core/src/loot';
import { holdSessionPrayer } from '../../packages/core/src/prayer-guard';
import { clientReach } from '../../packages/core/src/reach';
import type { Session } from '../../packages/core/src/inprocess';
import { grailBellTile, grailTitanProgress, questSail } from '../../packages/workers/src/quest/helpers';
import { demonOffencePrayers } from '../../packages/workers/src/quest/mm-helpers';
import { bartenderStop, entranaGlassStop, outpostPlankStop, passingStopsOn, woadStop } from '../../packages/workers/src/quest/passing-stops';
import { closeBankChecked, openBankChecked, prepHandle, withdrawIdsChecked } from '../../packages/workers/src/quest/prep-utils';
import { grailPlace } from '../../packages/workers/src/quest/resume';
import { STAIRS_DOWN, STAIRS_UP } from '../../packages/workers/src/quest/sweep-plan';

const ARTHUR = { x: 2764, z: 3515 };
const MERLIN_DOOR = { x: 2764, z: 3503 };                 // level 1, merlinworkshop 24 (maps/m43_54.jm2 1 12 47)
const MERLIN = { x: 2767, z: 3500 };                      // level 1 (quest_grail.rs2 npc_add 1_43_54_15_44)
const SARIM_MONK = { x: 3046, z: 3234 };
const PRIEST = { x: 2851, z: 3349 };
const ENTRANA_MONK = { x: 2835, z: 3336 };
const GALAHAD = { x: 2612, z: 3474 };
const MANOR_DOOR = { x: 3108, z: 3353 };                  // haunteddoorl 134 (maps/m48_52.jm2 0 36 25)
const WHISTLE_DOOR = { x: 3106, z: 3361 };                // level 2, whistledoor 22 (maps/m48_52.jm2 2 34 33)
const BARNABY = { x: 2679, z: 3275 };
const CROSSING = { x: 2742, z: 3235 };                    // whistle zone 0_42_50_52_34 .. 0_42_50_55_37
const FISHERMAN = { x: 2802, z: 4706 };                   // maps/m43_73.jm2 0 50 34
const TITAN = { x: 2791, z: 4722 };                       // maps/m43_73.jm2 0 39 50
const BELL = { x: 2762, z: 4694 };                        // grail_fisherman.rs2 obj_add 0_43_73_10_22
const FISHER_KING = { x: 2762, z: 4688 };                 // level 1, maps/m43_73.jm2 1 10 16
const SACKS = { x: 2960, z: 3507 };                       // percy_sacks 23 (maps/m46_54.jm2 0 16 51)
const LADY = { x: 2924, z: 3405 };                        // ladyofthelake 250 (maps/m45_53.jm2 0 44 13)
const FALADOR = { x: 2965, z: 3378 }, CAMELOT = { x: 2757, z: 3478 }; // the landings of the two teleports
const FALADOR_BANK = { x: 2946, z: 3368, level: 0 };
const ITEM = { excalibur: 35, scimitar: 1333, napkin: 15, whistle: 16, bell: 17, grail: 19, coins: 995, food: 379 };
// RS2-verified inline burst plan from [oploc2,percy_sacks] -> @percival_found -> @percival_father -> @percival_told_that
// (quest_grail.rs2:22, sir_percival.rs2:14-48): 11 tokens ending on inv_del(magic_whistle, 1).
export const GRAIL_PERCIVAL_SACKS_PLAN = ['R', 'R', 2473, 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R'] as const;
const NPC = { titan: 221 };
const PFM = 14;

// Speed-4 scimitars dropped on the Port Sarim dock before Entrana and wielded against the Black Knight Titan before
// swapping to Excalibur (35) for the killing blow (black_knight_titan.rs2:30).
export const GRAIL_MELEE_WEAPONS = [1333, 1331, 1329] as const;
// Above Rune scimitar max hit (20 at 99 Strength + Ultimate Strength), guaranteeing Excalibur is worn on kill.
export const GRAIL_EXCALIBUR_SWITCH_HP = 21;
export function grailMainWeapon(has: (id: number) => boolean): number | undefined {
    return GRAIL_MELEE_WEAPONS.find(has);
}

export interface GrailTitanPrayerInput {
    protectOn: boolean;
    activeOffence: readonly number[];
    offence: readonly number[];
    points: number;
    needFlick: boolean;
}

/**
 * Tick-exact zero-drain 3-prayer melee toggles for the Black Knight Titan (<= 4 toggles/tick so +1 attack fits the
 * 5-input cap, never leaves Protect from Melee (14) off at tick end, and clears prayer_drain when all active prayers
 * hit 0 in prayer.rs2:30-44).
 */
export function grailTitanPrayerOps(i: GrailTitanPrayerInput): { toggles: number[]; flicked: boolean } {
    if (i.points <= 0) return { toggles: [], flicked: false };
    if (!i.protectOn) return { toggles: [PFM], flicked: false };
    const canOffence = i.points > 4 && i.offence.length > 0;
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

/** Whether toggles + optional Excalibur wield + Attack stay within the server's 5-input/tick cap. */
export function grailTitanAttackCapOk(toggleCount: number, wieldExcalibur: boolean): boolean {
    return toggleCount + (wieldExcalibur ? 1 : 0) <= 4;
}

/** Zero-drain 3-prayer flicking requires Protect from Melee (Prayer >= 43), unlocked offence prayers, and > 4 points. */
export function grailCanFlick(prayerLevel: number, offenceCount: number, points: number): boolean {
    return prayerLevel >= 43 && offenceCount > 0 && points > 4;
}

/**
 * True in the whistle room of Draynor Manor. The door stands on the north edge of its own tile (maps/m48_52.jm2 2 34 33,
 * angle 1), so the tile of the door is inside.
 */
export const inWhistleRoom = (p: { x: number; z: number; level: number }): boolean =>
    p.level === 2 && Math.max(Math.abs(p.x - WHISTLE_DOOR.x), Math.abs(p.z - WHISTLE_DOOR.z)) <= 5 && p.z <= WHISTLE_DOOR.z;

export async function runQuestGrail(): Promise<void> {
const q = await openQuest({ cap: 5000, eatAt: 60, food: [ITEM.food], lumbridgeOk: false, burst: true });
try {
    const FROM = q.stageFrom('HG_FROM');
    console.log(`HG_FROM ${FROM}`);
    const STOP = Number(process.env.HG_STOP || 99);
    let questDone = false;
    const offDone = q.s.onTick(() => { if (q.msgCount(/quest complete|completed the\s+holy grail/i) > 0) questDone = true; });
    const ms = async (k: number): Promise<void> => { q.milestone(k); if (k >= STOP) await q.end(true, `stopped at ${k}`); };
    const place = () => { const p = q.pos(); return p ? grailPlace({ x: p.worldX, z: p.worldZ }) : undefined; };
    const { nearer } = q;
    const tele = async (label: string, comp: string, landing: { x: number; z: number }, dest: { x: number; z: number }): Promise<void> => {
        if (nearer(landing, dest) && q.canCast(comp)) await q.teleport(label, comp, landing.x, landing.z);
    };
    const teleOrTravel = async (label: string, comp: string, landing: { x: number; z: number }, dest: { x: number; z: number; tol?: number }): Promise<void> => {
        if (q.canCast(comp) || !nearer(landing, dest)) {
            await tele(label, comp, landing, dest);
            await q.walk(`${label} dest`, [{ x: dest.x, z: dest.z, tol: dest.tol ?? 2 }]);
        } else {
            await q.travel(`${label} dest`, { x: dest.x, z: dest.z, tol: dest.tol ?? 2 });
        }
    };
    // Protect from Melee 14, Ultimate Strength 10, Incredible Reflexes 11 (skill_prayer/configs/prayers.dbrow order).
    const prayOn = (i: number): boolean => !!q.st()?.prayers?.activePrayers?.[i];
    const setPrayer = async (i: number, on: boolean): Promise<void> => {
        if (q.prayerGuardOn() || prayOn(i) === on) return;
        await q.step(`prayer ${i} ${on ? 'on' : 'off'}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: i, reason: 'SDK' }), () => prayOn(i) === on, 3, 3);
    };
    const setPfm = async (on: boolean): Promise<void> => {
        if (q.prayerGuardOn()) return;
        for (const i of [PFM, 10, 11]) if (prayOn(i) !== on) await q.s.direct({ type: 'togglePrayer', prayerIndex: i, reason: 'SDK' });
        await q.waitUntil(() => [PFM, 10, 11].every(i => prayOn(i) === on), 3);
        for (const i of [PFM, 10, 11]) await setPrayer(i, on);
    };
    const levelIs = (lv: number) => () => q.lvl() === lv;
    const stairs = (re: RegExp, at: { x: number; z: number }, r = 8) => () => q.findLoc(l => /stair|ladder/i.test(l.name) && Math.max(Math.abs(l.x - at.x), Math.abs(l.z - at.z)) <= r && (l.optionsWithIndex ?? []).some((o: any) => re.test(o.text)));
    const listLocs = (r = 6) => q.locs().filter((l: any) => l.distance <= r).map((l: any) => `${l.name}#${l.id}@${l.x},${l.z}:${(l.optionsWithIndex ?? []).map((o: any) => o.text).join('/')}`).join(' ');
    const ground = (id: number): any => (q.st()?.groundItems ?? []).filter((g: any) => g.id === id).sort((a: any, b: any) => (a.distance ?? 0) - (b.distance ?? 0))[0];
    const pickUp = async (label: string, id: number, n = 1): Promise<void> => {
        const want = q.cnt(id) + n;
        await q.step(label, () => { const g = ground(id); return g ? q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' }) : q.waitTicks(1); }, () => q.cnt(id) >= want, 10, 5);
    };
    const worn = (id: number) => (q.st()?.equipment ?? []).some((e: any) => e?.id === id);
    const wield = async (id: number): Promise<void> => {
        if (worn(id)) return;
        await q.step('wield', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(id)!, optionIndex: 2, reason: 'SDK' }), () => worn(id), 3, 3);
    };
    const sail = questSail(q);
    // The whistle (iop1 Blow): Karamja to the realm or back (quest_grail.rs2 opheld1 magic_whistle).
    const blow = async (label: string, arrived: () => boolean): Promise<void> => {
        await q.step(label, () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(ITEM.whistle)!, optionIndex: 1, reason: 'SDK' }), arrived, 6, 3);
    };
    const inRealm = () => (q.pos()?.worldZ ?? 0) > 4600;
    const cross = async (label: string): Promise<void> => {
        await q.walk(`${label} to crossing`, [{ x: CROSSING.x, z: CROSSING.z, tol: 0 }]);
        await blow(`${label} whistle`, inRealm);
    };
    const toRealm = async (label: string): Promise<void> => {
        if (place() === 'brimhaven') return cross(label);
        if (!nearer(CAMELOT, BARNABY)) {
            await q.walk(`${label} to barnaby`, [{ x: BARNABY.x, z: BARNABY.z + 1, tol: 2 }]);
        } else if (q.canCast('magic:ardougne_teleport')) {
            await q.teleport(`${label} ardougne teleport`, 'magic:ardougne_teleport', 2661, 3300);
            await q.walk(`${label} to barnaby`, [{ x: BARNABY.x, z: BARNABY.z + 1, tol: 2 }]);
        } else if (q.canCast('magic:camelot_teleport')) {
            await q.teleport(`${label} camelot teleport`, 'magic:camelot_teleport', 2757, 3478);
            await q.walk(`${label} to barnaby`, [{ x: BARNABY.x, z: BARNABY.z + 1, tol: 2 }]);
        } else {
            // Descend before choosing the mainland port. Port Sarim reaches the whistle without crossing the mountain.
            if (q.lvl() === 2 && q.near(WHISTLE_DOOR.x, WHISTLE_DOOR.z, 5)) {
                await q.step('leave whistle room', () => q.opLoc(q.locAt(WHISTLE_DOOR.x, WHISTLE_DOOR.z) ?? { ...WHISTLE_DOOR, id: 22 }, 1),
                    () => (q.pos()?.worldZ ?? 0) > WHISTLE_DOOR.z, 8, 3);
                await q.climb('spiral down', stairs(/climb-down/i, { x: 3104, z: 3362 }, 3), /climb-down/i, levelIs(1));
                await q.dash('manor landing', 3108, 3366, 1);
                await q.climb('manor stairs down', stairs(STAIRS_DOWN, { x: 3108, z: 3364 }, 3), STAIRS_DOWN, levelIs(0));
                await q.exitManor();
            }
            if ((q.pos()?.worldX ?? 0) >= 2900) {
                await q.walk(`${label} to Port Sarim`, [{ x: 3029, z: 3220, tol: 2 }]);
                await sail(`${label} to Musa Point`, /^(seaman (lorris|thresnor)|captain tobias)$/i, [/^yes please/i],
                    { x: 3028, z: 3218 }, { x: 2956, z: 3143 });
                return cross(label);
            }
            await q.travel(`${label} to barnaby`, { x: BARNABY.x, z: BARNABY.z + 1, tol: 2 });
        }
        await sail(`${label} barnaby`, /^captain barnaby$/i, [/^yes please/i], BARNABY, { x: 2775, z: 3234 });
        await cross(label);
    };
    // Draynor Manor level 2: the whistle door spawns two whistles while the napkin is in the pack and it holds fewer
    // than two (quest_grail.rs2:30-35); the pick-ups stop at `want`.
    const manorWhistles = async (want: number): Promise<void> => {
        if (place() !== 'manor') {
            // Stop south of the Draynor Manor dead-tree avoid corridor, then click directly up the path to the front door.
            if (q.cheb(MANOR_DOOR.x, 3326) > 55) {
                // Route via Varrock NE spirit tree (3179,3507) from Galahad when out of Falador teleports, avoiding the slow Al Kharid glider.
                if (q.pos() && q.pos()!.worldX < 2700 && q.pos()!.worldZ > 3400) {
                    await q.travel('to varrock spirit tree', { x: 3179, z: 3507, tol: 4 });
                    await q.walk('to manor gate', [{ x: MANOR_DOOR.x, z: 3326, tol: 2 }]);
                } else {
                    await q.travel('to manor gate', { x: MANOR_DOOR.x, z: 3326, tol: 2 });
                }
            } else if (!q.near(MANOR_DOOR.x, MANOR_DOOR.z - 1, 5)) {
                await q.walk('to manor gate', [{ x: MANOR_DOOR.x, z: 3326, tol: 2 }]);
            }
            await q.dash('to manor door', MANOR_DOOR.x, MANOR_DOOR.z - 1, 0, 35);
            const front = () => q.findLoc(l => l.id === 134 && l.x === MANOR_DOOR.x && l.z === MANOR_DOOR.z) ?? { id: 134, x: MANOR_DOOR.x, z: MANOR_DOOR.z };
            await q.step('manor door', () => q.opLoc(front(), 1), () => (q.pos()?.worldZ ?? 0) > MANOR_DOOR.z, 6, 4);
            // The double door still holds movement on the first interior tile.
            if (q.pos()?.worldZ === MANOR_DOOR.z + 1) await q.waitTicks(1);
        }
        if (q.lvl() === 0) {
            await q.walk('to manor stairs', [{ x: 3108, z: 3362, tol: 1 }]);
            await q.climb('manor stairs', stairs(STAIRS_UP, { x: 3108, z: 3363 }, 3), STAIRS_UP, levelIs(1));
        }
        if (q.lvl() === 1) {
            await q.walk('to spiral stairs', [{ x: 3104, z: 3364, tol: 2 }]);
            await q.climb('spiral stairs', stairs(/climb-up/i, { x: 3104, z: 3362 }, 3), /climb-up/i, levelIs(2));
        }
        const wdoor = () => q.findLoc(l => l.id === 22 && l.x === WHISTLE_DOOR.x && l.z === WHISTLE_DOOR.z) ?? { id: 22, x: WHISTLE_DOOR.x, z: WHISTLE_DOOR.z };
        // quest_grail.rs2 [oploc1,whistledoor]: each opening adds 2 whistles on 3107,3359,2 for this account.
        ownKillLootGuardOf(q.s)?.expectScriptSpawn?.(3107, 3359, 2, q.s.tick(), ITEM.whistle, 2 * 6);
        // A resumed account can stand in the whistle room: with no whistle left there, the door adds two on the way out.
        const inRoom = () => { const p = q.pos(); return !!p && inWhistleRoom({ x: p.worldX, z: p.worldZ, level: q.lvl() }); };
        if (inRoom() && !(await q.waitUntil(() => !!ground(ITEM.whistle), 2))) {
            await q.step('leave whistle room', () => q.opLoc(wdoor(), 1), () => !inRoom(), 8, 3);
        }
        if (!inRoom()) {
            await q.walk('to whistle door', [{ x: WHISTLE_DOOR.x, z: WHISTLE_DOOR.z + 1, tol: 0 }]);
            // A whistle that lies there before the door opens shows through the wall.
            const seen = !!ground(ITEM.whistle);
            await q.step('whistle door', () => q.opLoc(wdoor(), 1), () => !!ground(ITEM.whistle) && (!seen || inRoom()), 6, 4);
        }
        for (let i = q.cnt(ITEM.whistle); i < want; i++) await pickUp(`whistle ${i + 1}`, ITEM.whistle);
    };
    // A resumed account short of whistles: the napkin again from Galahad when the pack has none ("Why did you leave?"
    // at %grail 4 or more, brother_galahad.rs2:35-36, 48-51, 69-76), then the manor.
    const whistlesFor = async (want: number): Promise<void> => {
        if (q.cnt(ITEM.whistle) >= want) return;
        if (!q.has(ITEM.napkin)) {
            await teleOrTravel('camelot teleport napkin', 'magic:camelot_teleport', CAMELOT, { x: GALAHAD.x + 1, z: GALAHAD.z, tol: 2 });
            await q.talk('galahad napkin', /^galahad$/i, [/quest to find the holy grail/i, /why did you leave/i], () => q.has(ITEM.napkin), GALAHAD, 60);
        }
        await tele('falador teleport whistles', 'magic:falador_teleport', FALADOR, MANOR_DOOR);
        await manorWhistles(want);
        q.milestone('whistles again');
    };
    // A resumed account without Excalibur (an earlier run left it on the Port Sarim dock, 300 ticks, drop.rs2:22): the
    // Lady of the Lake gives it again for 500 coins when the pack, worn slots and bank hold none
    // (lady_of_the_lake.rs2:4-35); the two Brimhaven trips take 30 coins each (sailors.rs2:24-30). `passing` takes the
    // stop only when the account stands in Falador or Taverley.
    const excaliburAgain = async (passing: boolean): Promise<void> => {
        if (q.has(ITEM.excalibur) || worn(ITEM.excalibur) || (passing && !(q.lvl() === 0 && q.near(LADY.x, LADY.z, 70)))) return;
        const need = 560 - q.cnt(ITEM.coins);
        if (need > 0) {
            await tele('falador teleport coins', 'magic:falador_teleport', FALADOR, FALADOR_BANK);
            const bank = prepHandle(q), held = await openBankChecked(bank, 'excalibur coins', FALADOR_BANK);
            await withdrawIdsChecked(bank, held[ITEM.excalibur] ? [{ id: ITEM.excalibur, amount: 1 }] : [{ id: ITEM.coins, amount: Math.min(need, held[ITEM.coins] ?? 0) }]);
            await closeBankChecked(bank);
            if (q.has(ITEM.excalibur)) return;
        }
        if (q.cnt(ITEM.coins) < 560) await q.fail(`excalibur lost: the Lady of the Lake takes 500 coins and the ships 60, the pack holds ${q.cnt(ITEM.coins)}`);
        await teleOrTravel('falador teleport excalibur', 'magic:falador_teleport', FALADOR, { x: LADY.x, z: LADY.z - 1, tol: 2 });
        await q.talk('lady', /^(the )?lady of the lake$/i, [/seek the sword excalibur/i], () => q.has(ITEM.excalibur), LADY, 40);
        q.milestone('excalibur again');
    };

    // A stop on a ship: the gangplank comes first.
    const gangplank = () => q.findLoc(l => /gangplank/i.test(l.name) && (l.optionsWithIndex ?? []).length > 0 && l.distance <= 8);
    if (FROM > 0 && q.lvl() === 1 && gangplank()) await q.climb('leave the ship', gangplank, /cross|walk|disembark/i, levelIs(0), 4);

    // 1. King Arthur: the grail quest (%grail 2).
    if (FROM < 1) {
        await q.talk('arthur', /^king arthur$/i, [/tell me of this quest/i, /enjoy trying that/i], () => q.sawText(/next to the library/i), ARTHUR, 40);
        await ms(1);
    }
    // 2. Merlin: the workshop door on level 1 spawns him (%grail 3).
    if (FROM < 2) {
        if (q.lvl() === 0) {
            await q.walk('to camelot stairs', [{ x: 2752, z: 3510, tol: 1 }]);
            await q.climb('camelot stairs up', stairs(/climb-up/i, { x: 2750, z: 3510 }, 3), /climb-up/i, levelIs(1));
        }
        const door = () => q.findLoc(l => l.id === 24 && l.x === MERLIN_DOOR.x && l.z === MERLIN_DOOR.z) ?? { id: 24, x: MERLIN_DOOR.x, z: MERLIN_DOOR.z };
        const leaveWorkshop = async (): Promise<void> => {
            await q.dash('to workshop door inside', MERLIN_DOOR.x + 1, MERLIN_DOOR.z, 0, 10);
            await q.step('workshop door out', () => q.opLoc(door(), 1), () => (q.pos()?.worldX ?? 99999) <= MERLIN_DOOR.x, 6, 4);
        };
        // A resumed account can stand in the workshop: Merlin stays 500 ticks, and the next opening brings him again.
        const inWorkshop = () => q.near(MERLIN.x, MERLIN.z, 6) && (q.pos()?.worldX ?? 0) > MERLIN_DOOR.x;
        if (inWorkshop() && !(await q.waitUntil(() => !!q.npc(/^merlin$/i), 2))) await leaveWorkshop();
        if (!inWorkshop()) {
            await q.walk('to workshop door', [{ x: MERLIN_DOOR.x, z: MERLIN_DOOR.z, tol: 0 }]);
            await q.step('workshop door in', () => q.opLoc(door(), 1), () => (q.pos()?.worldX ?? 0) > MERLIN_DOOR.x, 6, 4);
        }
        await q.talk('merlin', /^merlin$/i, [/thank you for the advice/i], () => q.sawText(/speaking to sir galahad/i), MERLIN, 40);
        await leaveWorkshop();
        await q.walk('to camelot stairs top', [{ x: 2752, z: 3511, tol: 1 }]);
        await q.climb('camelot stairs down', stairs(/climb-down/i, { x: 2750, z: 3511 }, 3), /climb-down/i, levelIs(0));
        await ms(2);
    }
    // 3. Entrana: Excalibur stays on the Port Sarim dock (300 ticks, drop.rs2); the High Priest spawns the crone
    // (%grail 4).
    const onEntrana = place() === 'entrana';
    if (FROM < 3 || onEntrana) {
        const dropped: number[] = [];
        let dropAt = { x: SARIM_MONK.x, z: SARIM_MONK.z + 3 }, droppedAt: number | undefined;
        if (!onEntrana) {
            if (passingStopsOn() && q.canCast('magic:falador_teleport') && !q.near(SARIM_MONK.x, SARIM_MONK.z, 30)) {
                await tele('falador teleport', 'magic:falador_teleport', FALADOR, SARIM_MONK);
                // Both stops come before the drop: a dropped scimitar is public after 100 ticks.
                await woadStop(q);
                await bartenderStop(q);
                await q.walk('to sarim monks', [{ x: SARIM_MONK.x, z: SARIM_MONK.z + 3, tol: 1 }]);
            } else await teleOrTravel('falador teleport', 'magic:falador_teleport', FALADOR, { x: SARIM_MONK.x, z: SARIM_MONK.z + 3, tol: 1 });
            // A stop between the drop and the ship: the sword goes down again, for the full 300 ticks.
            if (!q.has(ITEM.excalibur) && ground(ITEM.excalibur)) await pickUp(`take ${ITEM.excalibur} back`, ITEM.excalibur);
            dropAt = { x: q.pos()!.worldX, z: q.pos()!.worldZ };
            droppedAt = q.T();
            for (const id of [ITEM.excalibur, ...GRAIL_MELEE_WEAPONS]) {
                if (!q.has(id)) continue;
                await q.step(`drop ${id}`, () => q.s.sdk.sendDropItem(q.slot(id)!), () => !q.has(id), 4, 3);
                dropped.push(id);
            }
            await sail('entrana monk', /^monk of entrana$/i, [/ready to go/i], SARIM_MONK, { x: 2834, z: 3331 });
        }
        if (FROM < 3) {
            await q.walk('to high priest', [{ x: PRIEST.x, z: PRIEST.z - 1, tol: 2 }]);
            await q.talk('priest', /^high priest( of entrana)?$/i, [/ok,? i will go searching/i], () => q.sawText(/good luck with that/i), PRIEST, 60);
        }
        // The dropped weapons lie 300 ticks (drop.rs2); the last glass leg, the dock and the ship take up to 60. After a
        // stop on Entrana the time of the drop is not known: the account goes straight back.
        if (droppedAt !== undefined) await entranaGlassStop(q, droppedAt + 220);
        await q.walk('to entrana monks', [{ x: ENTRANA_MONK.x, z: ENTRANA_MONK.z + 2, tol: 2 }]);
        await sail('leave entrana', /^monk of entrana$/i, [/yes,? i'm ready to go/i], ENTRANA_MONK, { x: 3048, z: 3231 });
        for (const id of dropped) {
            if (!ground(id)) await q.walk(`to ${id}`, [{ x: dropAt.x, z: dropAt.z, tol: 3 }]);
            // A dropped scimitar is public after 100 ticks: when another player took it, Excalibur fights the titan.
            if (id !== ITEM.excalibur && !(await q.waitUntil(() => !!ground(id), 3))) { console.log(`GRAIL_WEAPON_GONE ${id}`); continue; }
            await pickUp(`take ${id}`, id);
        }
        const weapon = grailMainWeapon(id => q.has(id)) ?? ITEM.excalibur;
        if (q.has(weapon)) await wield(weapon);
        await ms(3);
    }
    // After a stop on Entrana or on the dock the sword lies where the first run dropped it. The server shows an
    // untradeable drop to its owner only. A scimitar there is public and can be another player's, so it stays.
    if ((FROM === 2 || FROM === 3) && place() === 'dock' && !q.has(ITEM.excalibur) && !worn(ITEM.excalibur)) {
        if (await q.waitUntil(() => !!ground(ITEM.excalibur), 3)) await pickUp(`take ${ITEM.excalibur}`, ITEM.excalibur);
        else console.log(`GRAIL_WEAPON_GONE ${ITEM.excalibur}`);
    }
    if (FROM < 4) await excaliburAgain(true);
    // 4. Galahad, west of McGrubor's Wood: the holy table napkin. At %grail 7 he gives another only when the pack and
    // the bank have none, with no tea (brother_galahad.rs2:9-24).
    if (FROM < 4 && !q.has(ITEM.napkin)) {
        await teleOrTravel('camelot teleport 1', 'magic:camelot_teleport', CAMELOT, { x: GALAHAD.x + 1, z: GALAHAD.z, tol: 2 });
        await q.talk('galahad', /^galahad$/i, [/item from the realm of the fisher king/i, /lost the holy table napkin/i], () => q.has(ITEM.napkin) && (q.sawText(/cup of tea/i) || q.sawText(/try not to lose this one/i)), GALAHAD, 60);
        await ms(4);
        if (q.canCast('magic:falador_teleport')) await outpostPlankStop(q);
    }
    // 5. Draynor Manor level 2: the whistle door spawns two whistles while the napkin is in the pack.
    if (FROM < 5 && q.cnt(ITEM.whistle) < 2) {
        if (FROM < 4) await tele('falador teleport 2', 'magic:falador_teleport', FALADOR, MANOR_DOOR);
        await excaliburAgain(true);
        await manorWhistles(2);
        await ms(5);
    }
    // 6. The Fisher Realm: the fisherman's bell, the Black Knight Titan, the castle, the Fisher King (%grail 8).
    if (FROM < 6 && !inRealm()) {
        await excaliburAgain(false);
        await toRealm('realm 1');
    }
    // The whistle lands east of the bridge that the titan holds; all the rest of the realm is behind him.
    const titanAhead = () => (q.pos()?.worldX ?? 0) >= TITAN.x + 1 && (q.pos()?.worldZ ?? 0) >= TITAN.z - 12;
    if (FROM < 7 && titanAhead()) {
        // The best owned speed-4 scimitar does the bulk damage; Excalibur goes on at GRAIL_EXCALIBUR_SWITCH_HP or less,
        // so it is worn when the Titan dies (black_knight_titan.rs2:30 defeat_titan).
        const mainWeapon = grailMainWeapon(id => q.has(id)) ?? (GRAIL_MELEE_WEAPONS.some(worn) ? undefined : ITEM.excalibur);
        if (mainWeapon !== undefined && q.has(mainWeapon)) await wield(mainWeapon);
        await setPfm(true);
        const titanPfm = q.prayerGuardOn() ? q.protectPrayer(PFM) : null;
        const titan = () => (q.st()?.nearbyNpcs ?? []).find((n: any) => n.id === NPC.titan);
        const beaten = () => q.msgCount(/defeated the black knight titan/i) > 0;
        const prayerLevel = q.st()?.skills?.find((k: any) => k.name === 'Prayer')?.baseLevel ?? 1;
        const titanOffence = demonOffencePrayers(prayerLevel);
        const points = () => q.st()?.skills?.find((k: any) => k.name === 'Prayer')?.level ?? 0;
        const meleeXp = (): number => (q.st()?.skills ?? [])
            .filter((k: any) => k.name === 'Attack' || k.name === 'Strength' || k.name === 'Defence')
            .reduce((sum: number, k: any) => sum + (k.experience ?? 0), 0);
        try {
            await q.walk('to titan', [{ x: TITAN.x + 2, z: TITAN.z, tol: 1 }]);
            const progressing = grailTitanProgress(), started = q.s.tick();
            const titanHold = grailCanFlick(prayerLevel, titanOffence.length, points()) ? holdSessionPrayer(q.s.sdk) : undefined;
            let lastFlick = q.T() - 3;
            let lastHitTick: number | undefined;
            let prevXp = meleeXp();
            try {
                for (let t = 0; !beaten(); t++) {
                    const hp = titan()?.hp, elapsed = q.s.tick() - started;
                    if (!progressing(elapsed, hp)) {
                        console.log(`TITAN_STOP tick=${elapsed} hp=${hp ?? 'unknown'} excalibur=${worn(ITEM.excalibur)}`);
                        break;
                    }
                    await q.guard('titan');
                    const curXp = meleeXp();
                    if (curXp > prevXp) { prevXp = curXp; lastHitTick = q.T(); }
                    const n = titan();
                    const needExcalibur = !!n && typeof n.hp === 'number' && n.hp <= GRAIL_EXCALIBUR_SWITCH_HP && !worn(ITEM.excalibur) && q.has(ITEM.excalibur);
                    if (titanHold) {
                        const active = q.st()?.prayers?.activePrayers;
                        const activeOffence = titanOffence.filter(p => !!active?.[p]);
                        const sinceFlick = q.T() - lastFlick;
                        const swingTicks = worn(ITEM.excalibur) ? 5 : 4;
                        const onSwingTick = lastHitTick !== undefined && (q.T() - lastHitTick) % swingTicks === 0;
                        const needFlick = sinceFlick >= 4 || (sinceFlick >= 3 && !onSwingTick);
                        const ops = grailTitanPrayerOps({
                            protectOn: !!active?.[PFM],
                            activeOffence,
                            offence: titanOffence,
                            points: points(),
                            needFlick: !q.dialogOpen() && needFlick,
                        });
                        let sentToggles = 0;
                        if (ops.toggles.length > 0 && (!q.dialogOpen() || !active?.[PFM])) {
                            for (const idx of ops.toggles) void q.s.direct({ type: 'togglePrayer', prayerIndex: idx, reason: 'SDK' });
                            sentToggles = ops.toggles.length;
                            if (ops.flicked) lastFlick = q.T();
                        }
                        if (needExcalibur && !q.dialogOpen()) {
                            void q.s.direct({ type: 'useInventoryItem', slot: q.slot(ITEM.excalibur)!, optionIndex: 2, reason: 'SDK' });
                        }
                        if (q.dialogOpen()) await q.s.sdk.sendClickDialog(0);
                        else if (n && grailTitanAttackCapOk(sentToggles, needExcalibur) && (sentToggles > 0 || needExcalibur || (t % 4 === 0 && q.pos()?.combat?.targetIndex !== n.index))) {
                            const op = n.optionsWithIndex?.find((o: any) => /attack/i.test(o.text))?.opIndex ?? 2;
                            void q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: op, reason: 'SDK' });
                        }
                    } else {
                        if (needExcalibur) await wield(ITEM.excalibur);
                        if (q.dialogOpen()) await q.s.sdk.sendClickDialog(0);
                        else if (n && t % 4 === 0 && q.pos()?.combat?.targetIndex !== n.index) await q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: n.optionsWithIndex?.find((o: any) => /attack/i.test(o.text))?.opIndex ?? 2, reason: 'SDK' });
                    }
                    if (process.env.HG_DEBUG && t % 5 === 0) console.log(`TITAN t=${t} hp=${n?.hp} d=${n?.distance} tgt=${q.pos()?.combat?.targetIndex} exc=${worn(ITEM.excalibur)} anim=${q.pos()?.animId ?? ''} me=${q.pos()?.worldX},${q.pos()?.worldZ} pray=${[PFM, 10, 11].map(prayOn).join('/')}`);
                    await q.waitTicks(1);
                }
            } finally {
                if (titanHold) {
                    const active = q.st()?.prayers?.activePrayers;
                    for (const idx of titanOffence) {
                        if (active?.[idx]) void q.s.direct({ type: 'togglePrayer', prayerIndex: idx, reason: 'SDK' });
                    }
                    titanHold.release();
                }
            }
            if (!beaten()) await q.fail('titan');
        } finally {
            titanPfm?.release();
        }
        if (!worn(ITEM.excalibur)) await wield(ITEM.excalibur);
        q.milestone('6titan');
        await setPfm(false);
    }
    const here = () => ({ x: q.pos()!.worldX, z: q.pos()!.worldZ, level: q.lvl() });
    const reach = clientReach((q.s as any).client, here);
    // The castle wall runs along z 4693; the fisherman and the bell are north and east of it.
    const inCastle = () => q.lvl() > 0 || ((q.pos()?.worldX ?? 9999) <= 2771 && (q.pos()?.worldZ ?? 9999) <= 4692);
    if (FROM < 7 && !inCastle()) {
        if (!q.has(ITEM.bell)) {
            if (!ground(ITEM.bell)) await q.talk('fisherman', /^fisherman$/i, [/how to get into the castle/i], () => !!ground(ITEM.bell) || q.sawText(/always bells there/i), FISHERMAN, 40);
            await q.walk('to bell', [{ x: BELL.x, z: BELL.z, tol: 1 }]);
            await pickUp('take bell', ITEM.bell);
        } else if (!q.near(BELL.x, BELL.z, 10)) await q.walk('to bell', [{ x: BELL.x, z: BELL.z, tol: 1 }]);
        // The bell works only with a grail maiden (she wanders inside the wall) within 4 tiles (opheld1 grail_bell).
        const inside = () => q.near(2761, 4692, 0);
        for (let t = 0; t < 80 && !inside(); t++) {
            await q.guard('ring bell');
            if (q.dialogOpen()) await q.s.sdk.sendClickDialog(0);
            else {
                const maidens = (q.st()?.nearbyNpcs ?? []).filter((n: any) => /grail maiden/i.test(n.name));
                const tile = grailBellTile(here(), maidens, p => reach?.(p, { maxSteps: 8 }) ?? null);
                if (tile && !q.near(tile.x, tile.z, 0)) {
                    await q.s.direct({ type: 'walkTo', x: tile.x, z: tile.z, running: true, reason: 'SDK' });
                } else if (tile || t % 10 === 9) {
                    await q.s.direct({ type: 'useInventoryItem', slot: q.slot(ITEM.bell)!, optionIndex: 1, reason: 'SDK' });
                }
            }
            await q.waitTicks(1);
        }
        if (!inside()) await q.fail(`ring bell: maidens ${(q.st()?.nearbyNpcs ?? []).filter((n: any) => /maiden/i.test(n.name)).map((n: any) => `${n.x},${n.z}`).join(' ')}`);
        await q.converse([], () => !q.dialogOpen(), 10);
        q.milestone('6castle');
    }
    if (FROM < 7) {
        if (q.lvl() === 0) {
            await q.walk('to castle stairs', [{ x: 2761, z: 4682, tol: 2 }]);
            await q.climb('castle stairs', stairs(/climb-up/i, { x: 2761, z: 4680 }, 3), /climb-up/i, levelIs(1));
        }
        // The king's room: door 1530 at 2766,4684 (west wall), then the diagonal door 1530 at 2766,4688
        // (maps/m43_73.jm2 1 14 12 and 1 14 16); the SDK plan does not cross the diagonal one. A resumed account can
        // stand behind either door.
        const open = (x: number, z: number) => reach?.({ x, z, level: 1 }) === true;
        if (!open(2765, 4689)) {
            if (!open(2767, 4687)) {
                await q.walk('to king door 1', [{ x: 2765, z: 4684, tol: 0 }]);
                await q.openDoor('king door 1', 2766, 4684);
            }
            await q.dash('past king door 1', 2767, 4687, 0, 10);
            await q.openDoor('king door 2', 2766, 4688);
            await q.dash('into king room', 2765, 4689, 0, 10);
        }
        await q.talk('fisher king',/^the fisher king$/i, [/you don't look too well/i], () => q.sawText(/see if i can find him/i), FISHER_KING, 60);
        await blow('whistle back 1', () => !inRealm());
        await ms(6);
    }
    // 7. The Goblin Village sacks: Sir Percival takes a whistle (%grail 9); the restored realm needs the other.
    if (FROM < 8) {
        await whistlesFor(2);
        if (q.canCast('magic:falador_teleport') || !nearer(FALADOR, SACKS)) {
            await tele('falador teleport 3', 'magic:falador_teleport', FALADOR, SACKS);
        } else if (q.near(CROSSING.x, CROSSING.z, 8)) {
            await q.walk('Musa Point customs', [{ x: 2953, z: 3147, tol: 2 }]);
            await sail('to Port Sarim', /^customs officer$/i, [/can i journey/i, /search away/i, /^ok\.?$/i], { x: 2953, z: 3147 }, { x: 3032, z: 3217 });
        } else if ((q.pos()?.worldZ ?? 3500) < 3260) {
            await q.travel('to port sarim sacks', { x: 3029, z: 3217, tol: 4 });
        }
        await q.walk('to sacks', [{ x: SACKS.x - 1, z: SACKS.z, tol: 0 }]);
        const sacks = () => q.findLoc(l => l.id === 23) ?? { id: 23, x: SACKS.x, z: SACKS.z };
        const w0 = q.cnt(ITEM.whistle);
        await q.step('open sacks', () => q.opLoc(sacks(), 2), () => q.dialogOpen(), 8, 3);
        const sackDlg = q.s.sdk.getDialog() as any;
        const sackText = sackDlg?.isOpen ? [sackDlg.text ?? '', ...(sackDlg.allComponents ?? []).map((c: any) => c.text ?? '')].join(' ') : '';
        const percivalPlan = q.has(ITEM.whistle) && /muffled noises from the sack/i.test(sackText) ? GRAIL_PERCIVAL_SACKS_PLAN : undefined;
        await q.converse([/your father wishes to speak to you/i], () => q.cnt(ITEM.whistle) < w0 && !q.dialogOpen(), 60, true, percivalPlan);
        if (q.cnt(ITEM.whistle) >= w0) await q.talk('percival', /^sir percival$/i, [/your father wishes to speak to you/i], () => q.cnt(ITEM.whistle) < w0, SACKS, 60);
        await ms(7);
    }
    // 8. The restored realm: the Holy Grail on level 2 of the castle. A resumed account with the grail in the pack
    // goes to King Arthur (a held grail also stops a second pick-up, quest_grail.rs2:69-72).
    if (FROM < 9 && !q.has(ITEM.grail)) {
        if (!inRealm()) {
            await whistlesFor(1);
            await toRealm('realm 2');
        }
        if (q.lvl() === 0) {
            await q.walk('to grail stairs', [{ x: 2647, z: 4682, tol: 2 }]);
            await q.climb('grail stairs', stairs(/climb-up/i, { x: 2648, z: 4683 }, 3), /climb-up/i, levelIs(1));
        }
        if (q.lvl() === 1) await q.climb('grail ladder', stairs(/climb-up/i, { x: 2651, z: 4684 }, 4), /climb-up/i, levelIs(2));
        await pickUp('take grail', ITEM.grail);
        await blow('whistle back 2', () => !inRealm());
        await ms(8);
    }
    // 9. King Arthur.
    if (FROM < 10) {
        // The whistle lands across the sea from Camelot. A surface corridor cannot reach the mainland.
        if (!q.canCast('magic:camelot_teleport') && q.near(CROSSING.x, CROSSING.z, 8) && q.cnt(ITEM.coins) >= 30) {
            await q.walk('Brimhaven customs', [{ x: 2772, z: 3231, tol: 2 }]);
            await sail('to ardougne', /^customs officer$/i, [/can i journey/i, /search away/i, /^ok\.?$/i], { x: 2772, z: 3231 }, { x: 2683, z: 3268 });
        }
        await teleOrTravel('camelot teleport 9', 'magic:camelot_teleport', CAMELOT, { x: ARTHUR.x, z: ARTHUR.z, tol: 4 });
        await q.talk('arthur 2', /^king arthur$/i, [], () => questDone, ARTHUR, 40);
        await ms(9);
    }

    offDone();
    await q.end(questDone, `qp=2 grail=${!q.has(ITEM.grail)} questMsg=${questDone}`);
} catch (e) { await q.fail(String(e)); }
}

if (import.meta.main || !!(globalThis as { QUEST_SESSION?: Session }).QUEST_SESSION) await runQuestGrail();
