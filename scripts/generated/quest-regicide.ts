// Regicide from preset quest_regicide (King Lathas's room, Ardougne castle level 1; every skill 99; Underground Pass
// done, %regicide_quest 1 with the King's summons: in a real run the messenger brings it during the quests before,
// regicide_kings_messenger.rs2:1-13, login_logout/login.rs2:74). Reward: 3 QP, 15,000 coins, 137,500 Agility XP before
// 25x (quest_regicide.rs2:850-855).
// %regicide_quest (varp 328, quest_regicide.constant): King Lathas 2 (king_lathas.rs2:30-37), Idris 3 (idris.rs2:6-72),
// Lord Iorwerth 4, the tracker 5, the pendant from Iorwerth, the tracker 6, the footprints 7, the tracker 8
// (lord_iorwerth.rs2, regicide_camp_tracker.rs2, quest_regicide.rs2:483-493), the guard that the 2232,3148 crossing
// spawns killed 9 (:464-466,602-610, tyras_guard.rs2:36-42), the Tyras camp crossing 10 (:467-471), Iorwerth and the
// Big Book o' Bangs 11, the fused barrel on the catapult 12 (:495-599), Iorwerth's message 13, Arianwyn by the castle 14
// (:792-830), King Lathas (king_lathas.rs2:6-16).
// Route. The way west: the whole Underground Pass again; with %regicide_quest >= 2 Iban's temple door puts the bot in
// the temple of the well of voyage (quest_upass.rs2:574-588); the well and the temple exit lead to Tirannwn
// (quest_regicide.rs2:10-29). The naphtha needs the fractionalizing still in the Rimmington chemist's house
// (2927,3212), and the gate at Arandar opens from the north only after Tyras dies (regicide_arandar_gate_guard.rs2:4-6),
// so the pass is crossed twice: once for stages 2-11 and the tar, once with the fused barrel. Between the two: the
// Falador teleport, the furnace there for the quicklime (any furnace: smelting.rs2:23), the Falador west bank (coal,
// the second rope, the rabbit, food), the still, the Ardougne teleport.
// Tirannwn traps (pits, the woodspring, the tripwire) trigger on their tiles (regicide_zones.rs2); the legs below come
// from a planner that keeps every shortest path between two waypoints off those tiles (scratchpad up/tir.ts).
// RG_FROM=<stage> starts at a debug preset (packages/practice/src/presets-long.ts).
import { openQuest, resolveQuestFood } from './quest-lib';
import { foodTotalHeal, oneBiteFood, selectQuestFood, totalAvailableHeal } from '../../packages/core/src/sustain';
import { openBankOrChest } from '../../packages/core/src/bank-trip';
import { depositPack } from '../../packages/core/src/deposit';
import { getWorld } from '../../packages/core/src/bot';
import { countById } from '../../packages/core/src/inventory-count';
import { questFlags } from '../../packages/core/src/quest-status';
import { waitOfflineText } from '../../packages/core/src/wait-offline';
import type { Buy } from '../../packages/workers/src/quest/sweep-plan';
import { buyFromShops } from '../../packages/workers/src/quest/sweep-travel';
import { stealAtBakerTuck } from '../../packages/workers/src/gather/baker-tuck';
import { openBankChecked, closeBankChecked, withdrawIdsChecked, prepHandle } from '../../packages/workers/src/quest/prep-utils';
import { crossPassBridge, inRatPit, LEDGE_ATTEMPTS, LEDGE_STAND, PASS_TUNNELS, passBridgeOps } from '../../packages/workers/src/quest/upass-ledge';
import { componentId } from '../../packages/core/src/logout';
import { sessionWalker, walkPath } from '../../packages/core/src/walk';
import { crossSpikeGrid, passGrid, questGridUnderJournal } from '../../packages/workers/src/quest/upass-grid';
import { BRIDGE_SHOT_TICKS, ROPE_MISS_RE, shootBridge } from '../../packages/workers/src/quest/upass-bow';
import { crossPassTraps } from '../../packages/workers/src/quest/upass-traps';
import { inUpassCellRoom, passStep, passTakes, type PassStep } from '../../packages/workers/src/quest/upass-resume';
import { byStill, legFrom, pitTop, regicidePart, STILL_COAL, tirannwnArea, type RegicidePart } from '../../packages/workers/src/quest/regicide-place';

const ITEM = { summons: 3206, message: 3207, pendant: 3208, sulphur: 3209, limestone: 3211, quicklime: 3213, limeDust: 3214,
    sulphurDust: 3215, barrel: 3216, lid: 3218, fused: 3219, tar: 3220, naphtha: 3221, mixS: 3222, mixQ: 3223, cloth: 3224,
    rabbit: 3228, rawRabbit: 3226, book: 3230, pestle: 233, pot: 1931, wool: 1759, coal: 453, bow: 841, unlit: 2532, lit: 2533,
    tinderbox: 590, rope: 954, spade: 952, scimitar: 1333, shark: 385, arrow: 884, iban: 1409, fire: 554, death: 560 };
// A stack of RANGED_ARROWS rune or iron arrows in the pack makes the bow the weapon of the quest (quest-upass.ts).
const RANGED_ARROWS = 50, FIGHT_ARROWS = [892, 884], FIGHT_BOW = 861;
const LATHAS = { x: 2578, z: 3293 };                        // level 1
const CASTLE_STAIRS = { id: 1722, x: 2571, z: 3295 };
const ENTRANCE = { id: 3213, x: 2433, z: 3313 };            // upass_caveentrance2
const ROPE = { id: 3340, x: 2443, z: 9718 };
const KOFTIK = { x: 2450, z: 9722 };                        // caveguide2 by the bridge, 3 tiles from the shot tile
const DAMP_CLOTH = 1485;
const SWING = { id: 2276, x: 2460, z: 9699 };
const LEVER = { id: 3337, x: 2466, z: 9672 };
const HOLDS = { id: 3365, x: 2395, z: 9559 };
const VOYAGE_WELL = { id: 4004, x: 2008, z: 4711 };         // level 1 -> 2343,9622 level 0 (quest_regicide.rs2:10-17)
const TEMPLE_EXIT = { id: 4007, x: 2312, z: 9623 };         // -> 2312,3216 (quest_regicide.rs2:28-29)
const IORWERTH = { x: 2205, z: 3252 };
const TRACKER = { x: 2257, z: 3149 };
const FOOTPRINTS = { id: 3941, x: 2240, z: 3150 };
const TAR = { id: 3975, x: 2263, z: 3127 };
const LOOM = { id: 787, x: 2198, z: 3249 };
const FURNACE = { id: 2781, x: 2975, z: 3368 };             // Falador
const STILL = { id: 4026, x: 2927, z: 3212 };
const CATAPULT = { id: 3976, x: 2185, z: 3183 };

// Tirannwn legs (scratchpad up/tir.ts): "x,z" walk (every shortest path off trap tiles), "K:loc:from>to" a loc op:
// C cross_over (Agility 56, %regicide_quest >= 8, quest_regicide.rs2:388-477), L log balance (:341-386), J pit jump
// (:237-281), P woodspring pass (:31-77), W step over the tripwire (:136-226).
export const LEG = {
    E_IDRIS: '2298,3209 2284,3212 2270,3209 2267,3205 J:2267,3204:2267,3205>2267,3201 2266,3198',
    IDRIS_I: '2257,3186 2243,3182 2238,3181 P:2235,3181:2238,3181>2234,3181 2221,3184 2211,3198 2209,3201 J:2209,3202:2209,3201>2209,3205 2206,3219 2205,3233 2202,3237 L:2201,3237:2202,3237>2196,3237 2197,3251 2205,3251',
    I_T: '2196,3246 2196,3237 L:2197,3237:2196,3237>2202,3237 2203,3223 2208,3209 2209,3205 J:2209,3204:2209,3205>2209,3201 2219,3187 2231,3178 2239,3164 2253,3152 2257,3150',
    T_I: '2243,3160 2233,3174 2221,3183 2212,3197 2209,3201 J:2209,3202:2209,3201>2209,3205 2206,3219 2205,3233 2202,3237 L:2201,3237:2202,3237>2196,3237 2197,3251 2205,3251',
    T_FP: '2243,3150 2241,3151',
    FP_T: '2255,3151 2257,3150',
    T_TAR: '2257,3136 2263,3128',
    TAR_G: '2254,3142 2241,3148 2240,3149 C:2238,3148:2240,3149>2237,3149 C:2235,3148:2237,3149>2234,3149 C:2232,3148:2234,3149>2231,3149',
    G_CAMP: '2221,3151 2220,3152 W:2220,3153:2220,3152>2220,3155 2217,3159 2217,3160 C:2216,3161:2217,3160>2217,3163 C:2216,3164:2217,3163>2217,3166 C:2216,3167:2217,3166>2217,3169 2204,3178 2191,3176 2188,3171',
    CAMP_I: '2199,3178 2212,3174 2216,3170 2217,3169 C:2216,3167:2217,3169>2217,3166 C:2216,3164:2217,3166>2217,3163 C:2216,3161:2217,3163>2217,3160 2220,3155 W:2220,3153:2220,3155>2220,3152 2230,3148 2231,3149 C:2232,3148:2231,3149>2234,3149 C:2235,3148:2234,3149>2237,3149 C:2238,3148:2237,3149>2240,3149 2240,3163 2232,3177 2220,3186 2210,3200 2209,3201 J:2209,3202:2209,3201>2209,3205 2206,3219 2205,3233 2202,3237 L:2201,3237:2202,3237>2196,3237 2197,3251 2205,3251',
    E_CAMP: '2298,3209 2284,3212 2270,3209 2267,3205 J:2267,3204:2267,3205>2267,3201 2260,3187 2246,3183 2238,3181 P:2235,3181:2238,3181>2234,3181 2237,3167 2240,3153 2240,3150 2240,3149 C:2238,3148:2240,3149>2237,3149 C:2235,3148:2237,3149>2234,3149 C:2232,3148:2234,3149>2231,3149 2221,3151 2220,3152 W:2220,3153:2220,3152>2220,3155 2217,3159 2217,3160 C:2216,3161:2217,3160>2217,3163 C:2216,3164:2217,3163>2217,3166 C:2216,3167:2217,3166>2217,3169 2204,3178 2191,3176 2188,3171',
    CAT_I: '2194,3185 2208,3179 2216,3170 2217,3169 C:2216,3167:2217,3169>2217,3166 C:2216,3164:2217,3166>2217,3163 C:2216,3161:2217,3163>2217,3160 2220,3155 W:2220,3153:2220,3155>2220,3152 2230,3148 2231,3149 C:2232,3148:2231,3149>2234,3149 C:2235,3148:2234,3149>2237,3149 C:2238,3148:2237,3149>2240,3149 2240,3163 2232,3177 2220,3186 2210,3200 2209,3201 J:2209,3202:2209,3201>2209,3205 2206,3219 2205,3233 2202,3237 L:2201,3237:2202,3237>2196,3237 2197,3251 2205,3251',
};
// A failed pit jump (Agility below 68, regicide_pitfall_falldown) costs 15 Hitpoints and drops the bot into a pit by z 9656.
// Spikes block each pit tile, so the bot climbs the hand hold of the tile where it lands (regicide_trap_hand_holds): out
// on the far side after a jump south, and on the near side after a jump north, where it jumps again.
const HAND_HOLDS = 3927;
const PIT_FALLS = 8;
const LOC_IDS: Record<string, number[]> = { C: [3937, 3938, 3939, 3998, 3999], L: [3931, 3932, 3933], J: [3925], P: [3922], W: [3921] };

// The still (regicide_fractionalizing_still.rs2): every 2 ticks the pressure needle moves by the valve (-2 at the
// middle setting) plus the tar regulator (+2 fully open), so one valve click and two regulator clicks hold it; the heat
// needle rises while %temp > 50 (by 3 above 80) and falls at 0; a coal click adds 60; the total gains 2 per step while
// the regulator is open and the heat is in bits 19-24; 26 gives the naphtha when the interface closes. A heat needle
// past its top resets everything. This coal schedule (one entry per 2-tick step) reaches 26 in 16 steps and stays
// safe when any click lands one step late (scratchpad up/still3.ts).
const COAL_PLAN = '1110001010101000';


export const REGICIDE_FOOD: readonly number[] = [385, 379, 373, 365, 361, 329, 333, 2309, 2003];
// quest_regicide.rs2:513-528 takes ~3t approach + p_delay(0) + forcewalk2 + 2*p_delay(1) + forcewalk2 + p_delay(0)
// (~17t) before inv_del(regicide_barrel_lid_fused), and :594-597 runs p_teleport(2183,3185) + p_delay(3) (4 delayed ticks).
export const REGICIDE_CATAPULT_WAIT_TICKS = 24;
export const REGICIDE_CATAPULT_POST_TELEPORT_TICKS = 4;

/** The bank food of a refill: the fish list, then cakes and a meat pizza. */
const RETURN_BANK_FOOD = [...REGICIDE_FOOD, 1891, 2293, 1893, 1895];
// Refill after the still frees the coal slots. Keep room for cloth, orbs and badges.
export const QUICKLIME_RESERVE = 45 + 8 + 1;
export function returnMeals(hp: number, pack: readonly {id: number; count: number}[], bank: Record<number, number>, target = RETURN_SUPPLY) {
    // Supply counts every meal the eater takes, cakes and bread included.
    const supply = hp + totalAvailableHeal(pack, resolveQuestFood(REGICIDE_FOOD));
    let short = target - supply, free = 28 - pack.length - 5;
    const requests: { id: number; amount: number }[] = [];
    for (const id of RETURN_BANK_FOOD) {
        const heal = foodTotalHeal(id);
        if (!heal || short <= 0 || free <= 0) continue;
        const amount = Math.min(free, bank[id] ?? 0, Math.ceil(short / heal));
        if (amount > 0) {
            requests.push({ id, amount });
            free -= amount;
            short -= amount * heal;
        }
    }
    return { supply, requests };
}

/** Hitpoints and meals that a bank pass before the second pass takes. */
export const RETURN_SUPPLY = 165;
/**
 * Hitpoints and meals that are enough to go. Seven live runs and 15 practice runs of the quest fell to 45 Hitpoints at the
 * lowest, and one of them ate one meal, so the most damage was about 74. A run between the two goes on when the bank has
 * no more: another shop trip costs ticks on each open board.
 */
export const RETURN_FLOOR = 140;
/** World ticks for new bread on an empty Baker's shelf. The runner waits them logged out. */
const BAKER_RESTOCK_WAIT = 300;
// The items of the second pass, the catapult and the last teleport.
const RETURN_KIT = new Set([ITEM.fused, ITEM.rabbit, ITEM.rope, ITEM.spade, ITEM.bow, ITEM.arrow, ITEM.unlit, ITEM.lit, ITEM.tinderbox, 555, 563, 995]);
export const keepForReturn = (id: number) => RETURN_KIT.has(id) || (id !== ITEM.rawRabbit && resolveQuestFood(REGICIDE_FOOD).includes(id));
/** Coins for the Baker's meals below. */
const BAKER_COINS = 400;
const STALL_THIEVING = 5, STALL_CAP = 300;
/**
 * The next buy at the Baker of the Ardougne market, 30 tiles from the bank, when the bank has no more meals: cakes, then
 * bread. An empty shelf buys nothing (`atLeast: 0`). A steal from his stall would lock his shop for 1,500 ticks, and
 * Death Plateau buys its bread there.
 */
export function bakerMeal(id: 1891 | 2309, supply: number, pack: number): Buy | undefined {
    const count = Math.min(28 - pack - 5, Math.ceil((RETURN_SUPPLY - supply) / (foodTotalHeal(id) ?? 1)));
    return count > 0 ? { id, name: id === 1891 ? 'Cake' : 'Bread', count, npcId: 571, npc: 'Baker', tile: { x: 2654, z: 3311, level: 0 }, atLeast: 0 } : undefined;
}

const BREAD = 2309, COINS = 995, CHADWELL = 971;
/** The free slots that the crossing needs for the cloth, the orbs and the badges. */
const CROSSING_SLOTS = 5;
/** Coins for the bread below: 5 loaves cost about 80 at Chadwell's full shelf. */
const BREAD_COINS = 100;
/**
 * The bread to buy from Chadwell in West Ardougne on the way to the cave. Death Plateau, a later row, takes 10 loaves. The
 * Baker is often empty, and then its prep trip walks to this shop for about 130 ticks. His shelf holds 5.
 */
export function chadwellBread(owned: number, pack: number, coins: number): Buy | undefined {
    const count = coins < BREAD_COINS ? 0 : Math.min(5, 10 - owned, 28 - pack - CROSSING_SLOTS);
    return count > 0 ? { npcId: CHADWELL, npc: 'Chadwell', tile: { x: 2464, z: 3287, level: 0 }, id: BREAD, name: 'Bread', count, atLeast: 0 } : undefined;
}

// The Falador bank withdrawals. A cooked rabbit in the bank comes out even when the pack holds a raw one: the cook can
// burn it (cooking_generic.dbrow cooking_generic_rabbit: 128-512 of 256, so half the time at Cooking 1).
export function regicideBankWithdrawals(hasCookedRabbit: boolean, needCoal = true): Array<[RegExp, number]> {
    return [
        [/^rope$/i, 1],
        ...(hasCookedRabbit ? [] : [[/^cooked rabbit$/i, 1] as [RegExp, number]]),
        ...(needCoal ? [[/^coal$/i, 8] as [RegExp, number]] : []),
    ];
}

/** A sweep start at journal stage 11 with the fused bomb and the cooked rabbit in the pack: Falador has no work left. */
export const regicideBombReady = (journalStage: number, has: (id: number) => boolean): boolean =>
    journalStage === 11 && has(ITEM.fused) && has(ITEM.rabbit);

const FALADOR_DEPOSITS = new Set([385, 379, 373, 365, 361, 329, 333, 2309, 2003, ITEM.pestle, ITEM.iban, ITEM.fire, ITEM.death, 35, 1305, 4587, 1333]);
export const keepForRegicide = (id: number) => !FALADOR_DEPOSITS.has(id);

// idris.rs2 releases the player and deletes both scouts together, after the last page closes.
export function ambushBusy(npcs: readonly { id: number }[], finalPage: boolean): boolean {
    return npcs.some(n => finalPage ? n.id === 1187 || n.id === 1188 : n.id === 1186);
}

const EAT_AT = 45;

// quest_regicide.rs2 uses p_delay(3) for cross-over and agility_exactmove
// with delay 1 for pit jumps. Input precedes script resumption by one tick.
// The six-tile log also has a mid-crossing pause.
export function crossingRecoveryTicks(kind: string, sent: number | undefined, now: number): number {
    if (sent === undefined) return 0;
    const duration = kind === 'C' ? 5 : kind === 'J' ? 3 : kind === 'L' ? 8 : kind === 'P' ? 6 : kind === 'W' ? 9 : 0;
    const remaining = Math.max(0, sent + duration - now);
    return kind === 'L' || kind === 'P' ? Math.min(1, remaining) : remaining;
}

export async function runQuestRegicide(): Promise<void> {
// RG_FROM names a debug stage. The quest sweep's start for a started journal (packages/workers/src/quest/resume.ts
// REGICIDE_STAGES) is jN, in King Lathas's room with %regicide_quest N: the run goes through the debug blocks from
// RESUME_BLOCK(N) and skips each step that stage N shows done.
const STAGES = ['start', 'tir1', 't8', 'falador', 'up2', 'tir2', 'home',
    'j2', 'j3', 'j4', 'j5', 'j6', 'j7', 'j8', 'j9', 'j10', 'j11', 'j12', 'j13', 'j14'];
const RESUME_BLOCK = (r: number): string => (r <= 10 ? 'start' : r === 11 ? 'falador' : 'home');
// The block of a run that goes on where the account stands (regicide-place.ts).
const PART_BLOCK = (part: RegicidePart, r: number): string => ({
    castle: 'start', 'pass 1': 'start', 'tirannwn 1': r >= 8 ? 't8' : 'tir1', falador: 'falador', 'pass 2': r === 12 ? 'home' : 'up2', 'tirannwn 2': 'tir2', home: 'home',
})[part];

const q = await openQuest({ cap: 12000, eatAt: EAT_AT, food: [...REGICIDE_FOOD], burst: true });
const START = q.stageName('RG_FROM', STAGES);
// The journal stage of a jN start, else 0; done(n): the journal shows stage n reached.
const R = START.startsWith('j') ? Number(START.slice(1)) : 0;
const done = (n: number) => R >= n;
const standing = () => ({ x: q.pos()?.worldX ?? 0, z: q.pos()?.worldZ ?? 0, level: q.lvl() });
const heldOrWorn = (id: number) => q.cnt(id) + (q.s.sdk.getEquipment?.() ?? []).filter((e: any) => e?.id === id).length;
const part = R || START === 'start' ? regicidePart(R || 1, standing(), heldOrWorn) : undefined;
console.log(`REGICIDE_PART ${JSON.stringify({ stage: R || 1, part: part ?? null, at: standing(), area: tirannwnArea(standing()), step: passStep(standing()) })}`);
const FROM = part ? PART_BLOCK(part, R) : R ? RESUME_BLOCK(R) : START;
const from = (s: string) => STAGES.indexOf(FROM) <= STAGES.indexOf(s);
try {
    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete|you have completed the/i) > 0) questDone = true; });
    const x = () => q.pos()?.worldX ?? 0;
    const z = () => q.pos()?.worldZ ?? 0;
    const at = (tx: number, tz: number) => x() === tx && z() === tz;
    const use = (id: number, op: number) => q.s.direct({ type: 'useInventoryItem', slot: q.slot(id)!, optionIndex: op, reason: 'SDK' });
    const equipped = (id: number) => (q.s.sdk.getEquipment?.() ?? []).some((e: any) => e?.id === id);
    const wield = async (label: string, id: number) => {
        if (equipped(id)) return;
        const op = (q.inv().find((i: any) => i.id === id)?.optionsWithIndex ?? []).find((o: any) => /wield|wear/i.test(o.text))?.opIndex ?? 2;
        await q.step(label, () => use(id, op), () => equipped(id), 4, 3);
    };
    const msgSince = (re: RegExp, t: number) => (q.st()?.gameMessages ?? []).some((m: any) => m.type === 0 && m.tick >= t && re.test(m.text));
    const drop = async (label: string, ids: number[]) => {
        for (let i = 0; i < 8 && ids.some(id => q.has(id)); i++) {
            const it = q.inv().find((e: any) => ids.includes(e.id));
            if (it) await q.s.direct({ type: 'dropItem', slot: it.slot, reason: 'SDK' });
            await q.waitTicks(1);
        }
        if (ids.some(id => q.has(id))) console.log(`WARN drop ${label}`);
    };
    const pickup = async (label: string, id: number, gx: number, gz: number, want = 1) => {
        const c0 = q.cnt(id);
        for (let i = 0; i < 20 && q.cnt(id) < c0 + want; i++) {
            await q.guard(label);
            const g = (q.st()?.groundItems ?? []).filter((o: any) => o.id === id && Math.abs(o.x - gx) <= 1 && Math.abs(o.z - gz) <= 1)[0]
                ?? (q.st()?.groundItems ?? []).filter((o: any) => o.id === id).sort((a: any, b: any) => a.distance - b.distance)[0];
            if (g && i % 3 === 0) await q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: id, reason: 'SDK' });
            await q.waitTicks(1);
        }
        if (q.cnt(id) < c0 + want) console.log(`WARN pickup ${label}: ${q.cnt(id) - c0}/${want}`);
    };
    const slide = async (label: string, lx: number, lz: number) => {
        const t0 = q.s.tick();
        await q.step(label, () => q.opLoc(q.locAt(lx, lz) ?? { id: 3309, x: lx, z: lz }, 1), () => msgSince(/step down the other side/i, t0), 20, 4);
        await q.waitTicks(3);
    };
    const cross = async (label: string, lx: number, lz: number, id: number, op: RegExp, done: () => boolean, ticks = 15) => {
        await q.step(label, () => { const l = q.locAt(lx, lz) ?? q.findLoc((k: any) => k.id === id && Math.abs(k.x - lx) <= 1 && Math.abs(k.z - lz) <= 1) ?? { id, x: lx, z: lz }; return q.opLoc(l, q.opIndex(l, op)); }, done, ticks, 4);
    };
    const bridges = passBridgeOps(q, cross, msgSince);
    const kill = async (label: string, pick: () => any, useIban = false) => {
        const regWalker = await sessionWalker(q.s as any);
        const ibanComp = componentId('magic:iban_blast');
        let lastCastTick = -10;
        for (let i = 0; i < 6; i++) {
            await q.guard(label);
            const n = pick();
            if (!n) { await q.waitTicks(2); continue; }
            const canCastIban = () => useIban && equipped(ITEM.iban) && q.cnt(ITEM.fire) >= 5 && q.cnt(ITEM.death) >= 1;
            if (!canCastIban() && n.distance > 2) await walkPath(regWalker, [{ x: n.x, z: n.z, tol: 2 }], { maxTicks: 12 });
            const alive = () => (q.st()?.nearbyNpcs ?? []).some((m: any) => m.index === n.index);
            for (let k = 0; k < 45 && alive(); k++) {
                await q.guard(label);
                const cur = (q.st()?.nearbyNpcs ?? []).find((m: any) => m.index === n.index) ?? n;
                if (canCastIban()) {
                    if (q.s.tick() - lastCastTick >= 5) {
                        await q.s.direct({ type: 'spellOnNpc', npcIndex: cur.index, spellComponent: ibanComp, reason: 'SDK' });
                        lastCastTick = q.s.tick();
                    }
                    await q.waitUntil(() => !alive(), 2);
                    continue;
                }
                if (!q.fighting(cur)) {
                    if (cur.distance > 2 && cur.reachable !== true) await walkPath(regWalker, [{ x: cur.x, z: cur.z, tol: 2 }], { maxTicks: 12 });
                    await q.attack(cur);
                }
                await q.waitUntil(() => !alive(), 2);
            }
            if (!alive()) return;
        }
        await q.fail(`kill ${label}`);
    };
    // A dialog page (Idris's ambush, Arianwyn) is clicked through; the walk goes on after it closes.
    const lastPage = () => q.sawText(/north west of the forest/i);
    const idrisWait = () => ambushBusy(q.st()?.nearbyNpcs ?? [], lastPage());
    const dialogs = async () => {
        if (!q.dialogOpen() && !idrisWait()) return;
        let shut = 0, escaping = false;
        for (let i = 0; i < 150 && shut < 4; i++) {
            if (lastPage() && idrisWait()) escaping = true;
            if (q.dialogOpen()) { shut = 0; await q.converse([], () => !q.dialogOpen(), 1); }
            else if (!idrisWait()) {
                if (escaping) return;
                shut++;
            }
            await q.waitTicks(1);
        }
        if (idrisWait()) await q.fail('Idris ambush did not release movement');
    };
    const goTo = async (label: string, tx: number, tz: number, running = true, tol = 0) => {
        const nearTarget = () => tol === 0 ? at(tx, tz) : Math.max(Math.abs(x() - tx), Math.abs(z() - tz)) <= tol;
        const rejected = () => (q.st() as any)?.opFeedback?.opRejectedCount ?? 0;
        for (let k = 0; k < 5 && !nearTarget(); k++) {
            await q.guard(label);
            await dialogs();
            // Isafdar crossings (e.g. pit jump J:2267,3204>2267,3201) can still be in server p_delay
            // when goTo starts; wait for !player.delayed so MoveClick is never refused.
            if ((q.st() as any)?.player?.delayed) await q.waitUntil(() => !(q.st() as any)?.player?.delayed, 5);
            if (k > 0) q.stats.retries++;
            const r0 = rejected();
            await q.s.direct({ type: 'walkTo', x: tx, z: tz, running, reason: 'SDK' });
            let still = 0, p0 = '';
            for (let w = 0; w < 30 && !nearTarget() && still < 2; w++) {
                await q.waitTicks(1);
                if (q.dialogOpen() || idrisWait() || rejected() > r0) break;
                const p = `${x()},${z()}`; still = p === p0 ? still + 1 : 0; p0 = p;
            }
        }
        if (!nearTarget()) await q.fail(`walk ${label} to ${tx},${tz}`);
    };
    // A run that goes on in Tirannwn walks what is left of its first leg. The legs before it do not pass the tile.
    let goesOn = !!part && tirannwnArea(standing()) !== undefined;
    const outOfPit = async () => {
        if (!pitTop(standing())) return;
        await q.step('pit out', () => q.opLoc(q.findLoc((o: any) => o.id === HAND_HOLDS && at(o.x, o.z)) ?? { id: HAND_HOLDS, x: x(), z: z() }, 1), () => z() < 9000, 10, 4);
    };
    const tw = async (label: string, whole: string) => {
        let leg: string | undefined = whole;
        if (goesOn) {
            await outOfPit();
            leg = legFrom(whole, standing());
            goesOn = leg === undefined;
        }
        if (!leg) return;
        const t1 = q.T();
        const toks = leg.split(' ');
        let pitFalls = 0;
        for (let i = 0; i < toks.length; i++) {
            const tok = toks[i]!;
            const m = tok.match(/^([CLJPW]):(\d+),(\d+):(\d+),(\d+)>(\d+),(\d+)$/);
            if (!m) {
                const [tx, tz] = tok.split(',').map(Number);
                const nextIsWalk = i + 1 < toks.length && !/^[CLJPW]:/.test(toks[i + 1]!);
                await goTo(label, tx!, tz!, true, nextIsWalk ? 1 : 0);
                continue;
            }
            const [k, lx, lz, fx, fz, dx, dz] = [m[1]!, ...m.slice(2).map(Number)] as [string, number, number, number, number, number, number];
            await goTo(label, fx, fz);
            // Step over W at any HP. Walking into it guarantees both hits and poison.
            let sent: number | undefined;
            await q.step(`${label} ${tok}`, async () => {
                await dialogs();
                if (at(dx, dz)) return;
                const l = q.findLoc((o: any) => o.x === lx && o.z === lz && (LOC_IDS[k] ?? []).includes(o.id)) ?? { id: LOC_IDS[k]![0]!, x: lx, z: lz };
                sent = q.T();
                return q.opLoc(l, 1);
            // The woodspring trap rolls stat_random(agility, 30, 155) on 256 (quest_regicide.rs2:32): 46 in 100 at
            // Agility 69 and 60 in 100 at 99, so four tries fail 1 run in 12. A failed try leaves the bot on its tile.
            }, () => at(dx, dz) || (k === 'J' && z() > 9000), k === 'P' ? 5 : 14, k === 'P' ? 12 : 4);
            if (!at(dx, dz)) {
                console.log(`PIT fell ${tok} fall ${++pitFalls}`);
                if (pitFalls >= PIT_FALLS) await q.fail(`${pitFalls} falls into the pits, ${label}`);
                await q.step(`${label} pit out`, () => q.opLoc(q.findLoc((o: any) => o.id === HAND_HOLDS && at(o.x, o.z)) ?? { id: HAND_HOLDS, x: x(), z: z() }, 1), () => z() < 9000, 10, 4);
                if (!at(dx, dz)) {
                    i--;
                    continue;
                }
            }
            if (i + 1 < toks.length) {
                const remaining = crossingRecoveryTicks(k, sent, q.T());
                if (remaining) await q.waitTicks(remaining);
            }
        }
        q.stats.walkTicks += q.T() - t1;
    };

    // The Underground Pass from West Ardougne to Tirannwn (quest-upass.ts route; the obstacles stay as they are after
    // the quest: a lit arrow for the bridge rope, a rope for the swing, the spike grid by trial, the orbs' well, the
    // cells, the unicorn's door at 2375,9611 straight to the paladins (quest_upass.rs2:318-327), the skull door with
    // the badges in the well (:340-405), then Iban's temple door).
    const grid = passGrid(q.s);
    let savedGridPath = grid?.read() ?? null;
    // A crossing that goes on starts at the step where the account stands (upass-resume.ts passStep).
    // The bread in the bank at the last bank pass of this run.
    let bankBread = 0;
    const deathAhead = () => questFlags((q.s as { client?: unknown }).client)?.find((f) => f.name === 'Death Plateau')?.state === 'not started';
    const pass = async (n: number) => {
        const from: PassStep = (part === `pass ${n}` ? passStep(standing()) : undefined) ?? 'city';
        const takes = (step: PassStep) => passTakes(from, step);
        if (takes('city')) {
            if (x() > 2556) {
                await q.walk(`to city doors ${n}`, [{ x: 2559, z: 3300, tol: 1 }]);
                await q.step(`city doors ${n}`, () => { const d = q.findLoc((l: any) => /door/i.test(l.name) && l.x >= 2557 && l.x <= 2558 && l.z >= 3299 && l.z <= 3300); return d ? q.opLoc(d, q.opIndex(d, /open/i)) : q.waitTicks(1); }, () => x() <= 2556, 12, 4);
            }
            const bread = n === 2 && deathAhead() ? chadwellBread(bankBread + q.cnt(BREAD), q.inv().length, q.cnt(COINS)) : undefined;
            if (bread) {
                const why = await buyFromShops(q.s, await getWorld(), [bread]);
                console.log(`REGICIDE_BREAD ${JSON.stringify({ want: bread.count, held: q.cnt(BREAD), ...(why ? { why } : {}) })}`);
            }
            await q.walk(`to entrance ${n}`, [{ x: 2435, z: 3313, tol: 2 }]);
            await q.step(`cave ${n}`, () => q.opLoc(q.locAt(ENTRANCE.x, ENTRANCE.z) ?? ENTRANCE, 1), () => z() > 9000, 15, 4);
        }
        if (takes('slide 1')) await slide(`slide 1.${n}`, 2478, 9721);
        if (takes('slide 2')) await slide(`slide 2.${n}`, 2467, 9723);
        if (takes('slide 3')) await slide(`slide 3.${n}`, 2460, 9720);
        // With no carried unlit arrow: Koftik by the bridge gives a damp cloth after Underground Pass (koftik.rs2
        // caveguide2, the default case) and the cloth on an iron arrow makes it (upass_bridge.rs2 make_clotharrow).
        // Free the slot for Koftik's cloth before spending a meal to make room.
        if (takes('bridge')) await wield(`bow ${n}`, ITEM.bow);
        // The shot uses up the arrow, also when it misses the rope: a miss needs a new cloth and a new arrow. The
        // held arrows bound the loop.
        if (takes('bridge')) await shootBridge({
            across: () => x() <= 2442,
            light: async () => {
                if (!q.has(ITEM.unlit) && !q.has(ITEM.lit) && !equipped(ITEM.lit)) {
                    if (!q.has(ITEM.arrow)) await q.fail(`no iron arrow for the bridge ${n}`);
                    if (!q.has(DAMP_CLOTH)) await q.talk(`koftik ${n}`, /^koftik$/i, [], () => q.has(DAMP_CLOTH), KOFTIK, 40);
                    // With more than one arrow held the unlit arrow needs a free slot (upass_bridge.rs2 make_clotharrow:14):
                    // eat one meal that frees its slot, or drop one.
                    if (q.inv().length >= 28 && q.cnt(ITEM.arrow) > 1) {
                        const meal = selectQuestFood(q.st(), { food: oneBiteFood(q.food), eatAt: 999 });
                        const before = q.inv().length;
                        if (meal) await q.s.direct({ type: 'useInventoryItem', slot: meal.item.slot, optionIndex: meal.opIndex, reason: 'SDK' });
                        else {
                            const it = q.inv().find((e: any) => q.food.includes(e.id) && e.id !== ITEM.rabbit);
                            if (it) await q.s.direct({ type: 'dropItem', slot: it.slot, reason: 'SDK' });
                        }
                        await q.waitUntil(() => q.inv().length < before, 4);
                    }
                    await q.step(`cloth arrow ${n}`, () => q.useOnItem(ITEM.arrow, DAMP_CLOTH), () => q.has(ITEM.unlit), 4, 3);
                }
                if (!equipped(ITEM.lit)) {
                    await q.step(`light arrow ${n}`, () => q.useOnItem(ITEM.tinderbox, ITEM.unlit), () => q.has(ITEM.lit), 4, 3);
                    await wield(`lit arrow ${n}`, ITEM.lit);
                }
                await q.walk(`to shot ${n}`, [{ x: 2447, z: 9722, tol: 0 }]);
            },
            shoot: async () => {
                const t0 = q.s.tick();
                const missed = () => !equipped(ITEM.lit) && msgSince(ROPE_MISS_RE, t0);
                await q.step(`shoot rope ${n}`, () => q.opLoc(q.locAt(ROPE.x, ROPE.z) ?? ROPE, 1), () => x() <= 2442 || missed(), BRIDGE_SHOT_TICKS, 3);
            },
        });
        // An account that brings RANGED_ARROWS arrows keeps a bow for the fights of the quest, in the style that trains
        // only Ranged (quest-upass.ts has the same rule).
        const arrows = FIGHT_ARROWS.find(id => q.cnt(id) >= RANGED_ARROWS);
        const magicLvl = q.s.sdk.getSkill('Magic')?.baseLevel ?? q.s.sdk.getSkill('Magic')?.level ?? 1;
        const canIban = n === 1 && (q.has(ITEM.iban) || equipped(ITEM.iban)) && q.cnt(ITEM.fire) >= 25 && q.cnt(ITEM.death) >= 5 && magicLvl >= 50;
        if (canIban) {
            await wield(`iban staff ${n}`, ITEM.iban);
        } else if (arrows !== undefined) {
            if (q.has(FIGHT_BOW)) await wield(`fight bow ${n}`, FIGHT_BOW);
            await wield(`arrows ${n}`, arrows);
            await q.styleOnly(`bow ${n}`, 'Ranged');
        } else {
            const meleeWep = [1305, 4587, 1333, 35, 1329, 1303].find(id => q.has(id) || equipped(id));
            if (meleeWep !== undefined) {
                await wield(`melee ${n}`, meleeWep);
            } else {
                const eqBow = (q.s.sdk.getEquipment?.() ?? []).find((e: any) => e?.slot === 3 && e?.id === ITEM.bow);
                if (eqBow) {
                    await q.step(`unequip bow ${n}`, () => q.s.direct({ type: 'useEquipmentItem', slot: 3, optionIndex: 1, reason: 'SDK' }), () => !((q.s.sdk.getEquipment?.() ?? []).some((e: any) => e?.slot === 3)), 4, 3);
                }
            }
        }
        q.milestone(`bridge${n}`);
        if (takes('swing')) {
            await q.walk(`to swing ${n}`, [{ x: 2462, z: 9699, tol: 1 }]);
            await q.step(`swing ${n}`, () => q.useOnLoc(ITEM.rope, q.locAt(SWING.x, SWING.z) ?? SWING), () => x() >= 2465, 15, 3);
        }
        if (takes('slide 4')) await slide(`slide 4.${n}`, 2491, 9691);
        if (takes('slide 5')) await slide(`slide 5.${n}`, 2482, 9679);
        // The spike grid (upass_grid.rs2:62-106): the path is kept in %ibanmulti bits 22-31 from the Underground Pass
        // run. Replay the observed crossing, or search by trial when there is no usable record.
        const climbOut = async () => {
            await q.waitTicks(2);
            await q.step('hand holds', () => q.opLoc(q.findLoc((l: any) => l.id === HOLDS.id) ?? HOLDS, 1), () => z() > 9600, 10, 4);
            await q.waitTicks(1);
        };
        if (takes('grid')) {
            // The last column of the grid (x 2466) is the way to the lever.
            const pull = () => q.opLoc(q.locAt(LEVER.x, LEVER.z) ?? LEVER, 1);
            const crossed = !savedGridPath && z() > 9600 && x() > 2466 && await questGridUnderJournal(q, pull);
            if (!crossed && (z() < 9600 || x() > 2466)) {
                const path = await crossSpikeGrid(q, climbOut, savedGridPath);
                savedGridPath = [...path];
                grid?.save(path);
            }
            await q.step(`lever ${n}`, () => crossed ? q.waitTicks(1) : pull(), () => at(2464, 9677), 15, 3);
            q.milestone(`grid${n}`);
            await q.waitTicks(1);
        }
        if (takes('well')) {
            // The well takes the bot down while all 4 orb bits are set (quest_upass.rs2:119-131).
            // A run that goes on in the spear corridor does not walk back to the stops behind it.
            await crossPassTraps(async (label, points) => { if (points[0]!.x <= x()) await q.walk(label, points); }, 'west');
            await q.step(`well ${n}`, () => q.opLoc(q.findLoc((l: any) => l.id === 3264) ?? { id: 3264, x: 2416, z: 9674 }, 1), () => z() < 9665, 12, 3);
        }
        // A failed Agility roll on the ledge drops the bot into the rat pit (upass_obstacles.rs2:272-280), which joins the
        // corridor outside the cell: the bot picks the lock and digs the mud again (packages/workers/src/quest/upass-ledge.ts).
        for (let attempt = 1; takes('ledge'); attempt++) {
            if (attempt > 1 || takes('cell')) {
                if (!inUpassCellRoom({ x: x(), z: z(), level: q.lvl() })) {
                    await q.walk(`to cell ${n}`, [{ x: 2393, z: 9656, tol: 0 }]);
                    await cross(`cell lock ${n}`, 2393, 9655, 3266, /pick|open/i, () => z() <= 9654);
                }
                await q.step(`mud ${n}`, () => q.useOnLoc(ITEM.spade, q.findLoc((l: any) => l.id === 3216) ?? { id: 3216, x: 2393, z: 9650 }), () => z() <= 9647, 12, 3);
            }
            await q.walk(`to ledge ${n}`, [{ x: LEDGE_STAND.x, z: LEDGE_STAND.z, tol: 0 }]);
            await cross(`ledge ${n}`, 2374, 9644, 3238, /.*/, () => z() <= 9639 || inRatPit(x(), z()), 20);
            if (!inRatPit(x(), z())) break;
            console.log(`LEDGE fell attempt ${attempt}`);
            if (attempt >= LEDGE_ATTEMPTS) await q.fail(`ledge rat pit ${n}`);
        }
        if (takes('cage 1')) {
            await q.walk(`to cage door 1.${n}`, [{ x: 2379, z: 9619, tol: 0 }]);
            const firstLock = q.xp('Thieving');
            await cross(`cage door 1.${n}`, 2380, 9619, 3268, /pick|open/i, () => x() >= 2381);
            await q.waitUntil(() => q.xp('Thieving') > firstLock, 2);
        }
        if (takes('cage 2')) {
            await q.walk(`to cage door 2.${n}`, [{ x: 2403, z: 9620, tol: 0 }]);
            const secondLock = q.xp('Thieving');
            await cross(`cage door 2.${n}`, 2404, 9620, 3268, /pick|open/i, () => x() >= 2404);
            await q.waitUntil(() => q.xp('Thieving') > secondLock, 2);
        }
        if (takes('pipe')) {
            await q.walk(`to pipe ${n}`, [{ x: 2419, z: 9605, tol: 0 }]);
            const pipeXp = q.xp('Agility');
            await cross(`pipe ${n}`, 2417, 9605, 3237, /.*/, () => x() <= 2413, 25);
            // upass_pipe6 awards Agility after the last squeeze and its trailing delay.
            await q.waitUntil(() => q.xp('Agility') > pipeXp, 6);
        }
        if (takes('unicorn')) {
            // The pipe ends at 2390,9605 by the unicorn's cage; its door (upass_unicorn_doorl 2375,9611, angle south) puts
            // the bot at 2371,9666 once the unicorn is dead (quest_upass.rs2:318-327).
            await q.walk(`to unicorn door ${n}`, [{ x: 2375, z: 9610, tol: 1 }]);
            await cross(`unicorn door ${n}`, 2375, 9611, 3219, /.*/, () => z() > 9660, 12);
            q.milestone(`area2.${n}`);
        }
        if (takes('skull')) {
            await q.walk(`to skull door ${n}`, [{ x: 2370, z: 9718, tol: 1 }]);
            await cross(`skull door ${n}`, 2368, 9717, 3220, /open/i, () => q.lvl() === 1, 15);
        }
        // Main cavern (2173,4725 level 1): the bridge east at 2121,4686, two bridges south, Iban's temple door.
        if (takes('north')) {
            if (bridges.below()) await bridges.climb(`tunnel up.${n}`, PASS_TUNNELS.north);
            await q.walk(`to bridge north ${n}`, [{ x: 2120, z: 4686, tol: 0 }]);
        }
        for (const b of ['north', 'temple 1', 'temple 2'] as const) if (takes(b)) await crossPassBridge(b, bridges, { tag: `.${n}` });
        if (takes('temple')) {
            await q.walk(`to temple door ${n}`, [{ x: 2145, z: 4647, tol: 1 }]);
            await cross(`temple door ${n}`, 2143, 4647, 3334, /open/i, () => x() < 2100, 12);
            q.milestone(`temple${n}`);
        }
        if (takes('voyage')) await q.step(`voyage well ${n}`, () => q.opLoc(q.findLoc((l: any) => l.id === VOYAGE_WELL.id) ?? VOYAGE_WELL, 1), () => z() > 9000, 15, 4);
        await q.step(`temple exit ${n}`, () => q.opLoc(q.findLoc((l: any) => l.id === TEMPLE_EXIT.id) ?? TEMPLE_EXIT, 1), () => z() < 4000, 20, 4);
        q.milestone(`tirannwn${n}`);
    };

    const downFromLathas = async () => {
        await q.walk('to lathas door', [{ x: 2576, z: 3293, tol: 0 }]);
        await q.openDoor('lathas door', 2575, 3293);
        await q.climb('castle stairs', () => q.findLoc((l: any) => /stair/i.test(l.name) && l.distance <= 12), /climb-down|^climb$|walk-down/i, () => q.lvl() === 0);
    };
    const upToLathas = async () => {
        if (q.lvl() === 0) {
            await q.walk('to castle stairs', [{ x: CASTLE_STAIRS.x + 1, z: CASTLE_STAIRS.z, tol: 1 }]);
            await q.climb('castle stairs up', () => q.locAt(CASTLE_STAIRS.x, CASTLE_STAIRS.z) ?? CASTLE_STAIRS, /climb-up|^climb$|walk-up/i, () => q.lvl() === 1);
        }
        if (x() <= 2575) {
            await q.walk('to lathas door 2', [{ x: 2574, z: 3293, tol: 0 }]);
            await q.openDoor('lathas door 2', 2575, 3293);
        }
    };
    if (from('start')) {
        // 1. King Lathas (2, king_lathas.rs2:30-37).
        if (!done(2)) {
            if (part) await upToLathas();
            await q.talk('lathas', /^king lathas$/i, [], () => q.sawText(/kill my brother tyras/i), LATHAS, 80);
            q.milestone(2);
        }
        await drop('summons', [ITEM.summons]);
        if (part !== 'pass 1' && q.lvl() === 1) await downFromLathas();
        await pass(1);
    }
    if (from('tir1')) {
        // 2. Idris comes 20-30 ticks after the bot enters map 35_49, 35_50 or 36_50 (music/scripts/move.rs2:21-41,
        // idris.rs2:6-30), beside the bot (map_findsquare radius 1-3 with line of walk); in a 1-tile forest path that
        // finds no square and he never comes (proof run 1). So the bot waits in the open ground at 2266,3198, just
        // inside map 35_49 (the timer starts again on that entry).
        // The 2 empty barrels lie by Iorwerth's camp (maps/m34_50.jm2: 2205,3257 and 2208,3259); the 4 balls of wool on the
        // loom make the cloth (quest_regicide.rs2:672-691). A resumed run picks up only what its pack lacks.
        const barrels = () => q.cnt(ITEM.barrel) + q.cnt(ITEM.tar);
        const campWork = () => barrels() < 2 || !q.has(ITEM.cloth);
        if (!done(3)) {
            await tw('to idris', LEG.E_IDRIS);
            for (let i = 0; i < 40 && !q.sawText(/north west of the forest/i); i++) { await dialogs(); await q.waitTicks(1); }
            await dialogs();
            await tw('to iorwerth', LEG.IDRIS_I);
            if (!q.sawText(/north west of the forest/i)) await q.fail('no idris');
            q.milestone(3);
        } else if (!goesOn || !done(4) || campWork()) {
            await tw('to iorwerth', `${LEG.E_IDRIS} ${LEG.IDRIS_I}`);
        }
        if (!done(4)) {
            await q.talk('iorwerth 1', /^lord iorwerth$/i, [], () => q.sawText(/find one of our trackers/i), IORWERTH, 60);
            q.milestone(4);
        }
        if (barrels() < 2) {
            await goTo('to barrel 1', 2205, 3257);
            await pickup('barrel 1', ITEM.barrel, 2205, 3257);
        }
        if (barrels() < 2) {
            await goTo('to barrel 2', 2208, 3259);
            await pickup('barrel 2', ITEM.barrel, 2208, 3259);
        }
        if (!q.has(ITEM.cloth)) {
            await goTo('to loom', 2205, 3251);
            await q.step('loom', () => q.useOnLoc(ITEM.wool, q.findLoc((l: any) => l.id === LOOM.id) ?? LOOM), () => q.has(ITEM.cloth), 15, 3);
        }
        if (!done(5)) {
            await tw('to tracker 1', LEG.I_T);
            await q.talk('tracker 1', /^elf tracker$/i, [], () => q.sawText(/have no time for brigands or outlaws/i), TRACKER, 60);
            q.milestone(5);
            await tw('back to iorwerth', LEG.T_I);
        }
        if (!done(6)) {
            if (goesOn && !q.has(ITEM.pendant)) await tw('back to iorwerth', LEG.T_I);
            await q.talk('iorwerth 2', /^lord iorwerth$/i, [], () => q.has(ITEM.pendant), IORWERTH, 60);
            await tw('to tracker 2', LEG.I_T);
            await q.talk('tracker 2', /^elf tracker$/i, [], () => q.sawText(/come and tell me if you find anything/i), TRACKER, 60);
            q.milestone(6);
            await drop('pendant', [ITEM.pendant]);
        } else if (tirannwnArea(standing()) !== 'tracker') {
            await tw('to tracker', LEG.I_T);
        }
        if (!done(7)) {
            await tw('to footprints', LEG.T_FP);
            const t0 = q.s.tick();
            await q.step('footprints', () => q.opLoc(q.findLoc((l: any) => l.id === FOOTPRINTS.id) ?? FOOTPRINTS, 1), () => msgSince(/impassable woodland/i, t0), 10, 3);
            q.milestone(7);
        }
        if (!done(8)) {
            if (!done(7) || goesOn) await tw('to tracker 3', LEG.FP_T);
            await q.talk('tracker 3', /^elf tracker$/i, [], () => q.sawText(/know what you're looking for/i), TRACKER, 60);
            q.milestone(8);
        }
    }
    if (from('t8')) {
        await drop('pendant', [ITEM.pendant]);
        // 3. The tar pit fills both barrels (quest_regicide.rs2:636-647); a piece of the sulphur formation, ground.
        if (!goesOn || q.has(ITEM.barrel) || !q.has(ITEM.sulphurDust)) await tw('to tar', LEG.T_TAR);
        for (let i = 0; i < 2 && q.has(ITEM.barrel); i++) {
            const c = q.cnt(ITEM.tar);
            await q.step(`tar ${i}`, () => q.useOnLoc(ITEM.barrel, q.locAt(TAR.x, TAR.z) ?? TAR), () => q.cnt(ITEM.tar) > c, 10, 3);
        }
        // Of the tar tiles only 2263,3127 is in reach (from 2263,3128); the formation at 2261,3130 from 2262,3130.
        if (!q.has(ITEM.sulphurDust)) {
            await q.step('sulphur', () => q.opLoc(q.locAt(2261, 3130) ?? { id: 3963, x: 2261, z: 3130 }, 1), () => q.has(ITEM.sulphur), 12, 3);
            await q.step('grind sulphur', () => q.useOnItem(ITEM.pestle, ITEM.sulphur), () => q.has(ITEM.sulphurDust), 6, 3);
        }
        q.milestone('tar');
        // 4. West over the 3 crossings: the last one spawns a Tyras guard at stage 8 (quest_regicide.rs2:464-466,602-610);
        // its death sets 9 (tyras_guard.rs2:36-42). He comes once and stays 500 ticks. A run that finds him gone meets the
        // guard of the Tyras camp instead: he stands by the crossing there, which spawns one at each stage below 9 (:397-405).
        // The safe stop of a session casts a teleport out of a fight, and only the pass leads back here. So a planned stop
        // waits for the end of this fight (packages/core/src/stop-hold.ts).
        const stop = done(9) ? undefined : await q.holdStop();
        if (!goesOn || !done(9)) await tw('to old camp crossing', LEG.TAR_G);
        // Several npc types share the name "Tyras guard". The death of the old camp guard (1200) or the camp guard (1203) counts.
        const guard = () => (q.st()?.nearbyNpcs ?? []).filter((n: any) => n.id === 1200 || n.id === 1203).sort((a: any, b: any) => a.distance - b.distance)[0];
        let guardDead = done(9);
        const fightGuard = async (label: string) => {
            await kill(label, guard, true);
            guardDead = true;
            q.milestone(9);
            await stop?.safePoint();
            stop?.release();
            await q.waitTicks(2);
        };
        if (!guardDead) {
            await q.waitUntil(() => !!guard(), 6);
            if (guard()) await fightGuard('old camp guard');
        }
        if (!done(10)) {
            // 5. Through the tripwire and 3 crossings north to the Tyras camp; its crossing sets 10 (:467-471); back out.
            await tw('to tyras camp', LEG.G_CAMP);
            if (!guardDead) {
                await q.step('camp guard', () => q.opLoc(q.findLoc((l: any) => l.id === 3998 && l.x === 2187 && l.z === 3169) ?? { id: 3998, x: 2187, z: 3169 }, 1), () => !!guard(), 14, 4);
                await fightGuard('camp guard');
            }
            await q.step('camp crossing', () => q.opLoc(q.findLoc((l: any) => l.id === 3998 && l.x === 2187 && l.z === 3169) ?? { id: 3998, x: 2187, z: 3169 }, 1), () => at(2188, 3168), 14, 4);
            q.milestone(10);
            await q.waitTicks(4);
            await q.step('camp crossing back', () => q.opLoc(q.findLoc((l: any) => l.id === 3998 && l.x === 2187 && l.z === 3169) ?? { id: 3998, x: 2187, z: 3169 }, 1), () => at(2188, 3171), 14, 4);
            await q.waitTicks(4);
            await tw('camp to iorwerth', LEG.CAMP_I);
        } else if (goesOn) {
            if (tirannwnArea(standing()) === 'tyras camp') {
                await q.step('camp crossing back', () => q.opLoc(q.findLoc((l: any) => l.id === 3998 && l.x === 2187 && l.z === 3169) ?? { id: 3998, x: 2187, z: 3169 }, 1), () => at(2188, 3171), 14, 4);
                await q.waitTicks(4);
            }
            await tw('camp to iorwerth', LEG.CAMP_I);
        } else {
            // CAMP_I from the old camp crossing, where TAR_G ends.
            await tw('old camp to iorwerth', LEG.CAMP_I.slice(LEG.CAMP_I.indexOf('2231,3149')));
        }
        await q.talk('iorwerth 3', /^lord iorwerth$/i, [], () => q.has(ITEM.book), IORWERTH, 60);
        q.milestone(11);
    }
    // A run that goes on in Tirannwn at stage 11 has the book and hunts the rabbit that it does not hold.
    if (from('t8') || (part === 'falador' && goesOn)) {
        await drop('book', [ITEM.book]);
        if (!q.has(ITEM.rabbit) && !q.has(ITEM.rawRabbit)) {
            await tw('to rabbit clearing', '2196,3246 2196,3237 L:2197,3237:2196,3237>2202,3237 2208,3217');
            await q.walk('to rabbit spawns', [{ x: 2189, z: 3223, tol: 2 }]);
            for (let attempt = 0; attempt < 25 && !q.has(ITEM.rawRabbit); attempt++) {
                await q.guard('hunt rabbit');
                const rab = (q.st()?.nearbyNpcs ?? [])
                    .filter((n: any) => /^rabbit$/i.test(n.name ?? '') && n.z >= 3205)
                    .sort((a: any, b: any) => (a.distance ?? 999) - (b.distance ?? 999))[0];
                if (!rab) { await q.waitTicks(2); continue; }
                let rx = rab.x, rz = rab.z;
                const idx = rab.index;
                await q.attack(rab);
                for (let w = 0; w < 20; w++) {
                    await q.guard('kill rabbit');
                    const cur = (q.st()?.nearbyNpcs ?? []).find((m: any) => m.index === idx);
                    if (!cur) break;
                    rx = cur.x; rz = cur.z;
                    await q.waitTicks(1);
                }
                await q.waitTicks(1);
                await pickup('raw rabbit', ITEM.rawRabbit, rx, rz, 1);
            }
            if (!q.has(ITEM.rawRabbit)) await q.fail('no raw rabbit in tirannwn');
        }
    }
    if (from('falador')) {
        // 6. Falador: the furnace makes the quicklime at stage 11 (quest_regicide.rs2:649-670; 8 damage without gloves),
        // ground into the empty pot (:696-712); the bank.
        // A resume by the Ardougne bank with the bomb ready has its bank pass there and needs neither teleport.
        const crossNext = regicideBombReady(R, id => q.has(id)) && q.cheb(2655, 3283) <= 60;
        goesOn = false;
        if (!crossNext && q.cheb(2946, 3368) > 40 && !(part && byStill(standing())) && (R === 11 || (z() < 3300 && x() < 2400))) await q.teleport('falador teleport', 'magic:falador_teleport', 2965, 3378);
        // A stage-11 resume can hold any part of the bomb: each step runs only while neither its product nor a later one
        // is in the pack (the journal shows 11 from the quicklime to the catapult).
        const held = (...ids: number[]) => ids.some(id => q.has(id));
        if (!held(ITEM.limeDust, ITEM.mixQ, ITEM.lid, ITEM.fused)) {
            if (!q.has(ITEM.quicklime)) {
                if (returnMeals(q.hp(), q.inv(), {}).supply < QUICKLIME_RESERVE) {
                    await q.walk('quicklime provisions', [{ x: 2946, z: 3368, tol: 1 }]);
                    const handle = prepHandle(q);
                    const bank = await openBankChecked(handle, 'quicklime provisions');
                    const { requests } = returnMeals(q.hp(), q.inv(), bank, QUICKLIME_RESERVE);
                    await withdrawIdsChecked(handle, requests);
                    await closeBankChecked(handle);
                    if (returnMeals(q.hp(), q.inv(), {}).supply < QUICKLIME_RESERVE) await q.fail('quicklime short of food');
                }
                await q.walk('to furnace', [{ x: 2974, z: 3369, tol: 2 }]);
                // A carried meal cannot absorb the furnace hit. Confirm the heal before using the limestone.
                for (let tries = 0; tries < 5 && q.hp() <= 45; tries++) {
                    await q.guard('quicklime heal');
                    if (q.hp() <= 45) await q.waitTicks(1);
                }
                if (q.hp() <= 45) await q.fail('quicklime heal unconfirmed');
                await q.step('quicklime', () => q.useOnLoc(ITEM.limestone, q.findLoc((l: any) => l.id === FURNACE.id) ?? FURNACE), () => q.has(ITEM.quicklime), 12, 3);
            }
            await q.step('grind quicklime', () => q.useOnItem(ITEM.pestle, ITEM.quicklime), () => q.has(ITEM.limeDust), 6, 3);
        }
        const needNaphtha = !held(ITEM.naphtha, ITEM.mixQ, ITEM.lid, ITEM.fused);
        // Store the pestle during the Falador pass for the next quest's herb preparation.
        await drop('limestone', [ITEM.limestone]);
        // A run that goes on past the bank holds what the bank gives.
        const banked = part === 'falador' && (!needNaphtha || q.cnt(ITEM.coal) >= STILL_COAL) && q.has(ITEM.rope) && held(ITEM.rabbit, ITEM.rawRabbit);
        if (!banked) {
            if (q.inv().length < 28 && (q.s.sdk.getEquipment?.() ?? []).some((e: any) => e?.slot === 3)) {
                await q.s.direct({ type: 'useEquipmentItem', slot: 3, optionIndex: 1, reason: 'SDK' });
            }
            await q.walk('to bank', [crossNext ? { x: 2655, z: 3283, tol: 1 } : { x: 2946, z: 3368, tol: 0 }]);
            await q.guard('open bank');
            const opened = await openBankOrChest(q.s);
            if (!opened.success || !await q.waitUntil(() => !!q.st()?.bank?.isOpen && Array.isArray(q.st()?.bank?.items), 4))
                await q.fail(`Falador bank not observed: ${opened.message ?? 'no bank rows'}`);
            // Meals and finished combat kit go in first so the pack has room for 8 coal, the second rope, rabbit and food.
            await depositPack(q.s, item => keepForRegicide(item.id));
            for (const [re, n] of regicideBankWithdrawals(q.has(ITEM.rabbit), needNaphtha)) {
                const w = await q.s.bot.withdrawItem(re, n);
                if (!w.success && !(/rabbit/.test(re.source) && q.has(ITEM.rawRabbit))) console.log(`WARN withdraw ${re}: ${w.message}`);
            }
            bankBread = countById(q.st()?.bank?.items ?? [], BREAD);
            const loaves = deathAhead() ? chadwellBread(bankBread + q.cnt(BREAD), 0, BREAD_COINS)?.count ?? 0 : 0;
            if (loaves && q.cnt(COINS) < BREAD_COINS) await q.s.bot.withdrawItem(/^coins$/i, BREAD_COINS - q.cnt(COINS));
            const bankSet = new Set((q.st()?.bank?.items ?? []).filter((b: any) => b.count > 0).map((b: any) => (b.name ?? '').toLowerCase()));
            // A run that crosses next uses up no coal and no bomb part, so nothing frees the slots of the crossing.
            const free = () => 28 - q.inv().length - loaves - (loaves && crossNext ? CROSSING_SLOTS : 0);
            for (const [name, re] of [['shark', /^shark$/i], ['lobster', /^lobster$/i], ['swordfish', /^swordfish$/i], ['bass', /^bass$/i], ['tuna', /^tuna$/i], ['salmon', /^salmon$/i], ['trout', /^trout$/i]] as const) {
                if (!bankSet.has(name)) continue;
                const n = free();
                if (n <= 0) break;
                await q.s.bot.withdrawItem(re, n).catch(() => {});
            }
            await closeBankChecked(prepHandle(q));
            if (q.st()?.bank?.isOpen) await q.fail('Falador bank stayed open');
        }
        if ((needNaphtha && q.cnt(ITEM.coal) < STILL_COAL) || !q.has(ITEM.rope) || (!q.has(ITEM.rabbit) && !q.has(ITEM.rawRabbit))) await q.fail(`bank items coal=${q.cnt(ITEM.coal)}`);
        q.milestone('bank');
        // 7. Cook raw rabbit at Rimmington range if Falador bank had no cooked rabbit, then the chemist's still.
        if (q.has(ITEM.rabbit)) {
            await drop('raw rabbit', [ITEM.rawRabbit]);
        } else if (q.has(ITEM.rawRabbit)) {
            await q.walk('to rimmington range', [{ x: 2969, z: 3209, tol: 1 }]);
            await q.step('cook rabbit', () => {
                const range = q.findLoc((l: any) => /^range$/i.test(l.name ?? '') && l.distance <= 5);
                return range ? q.useOnLoc(ITEM.rawRabbit, range) : q.waitTicks(1);
            }, () => q.has(ITEM.rabbit) || !q.has(ITEM.rawRabbit), 12, 3);
            if (!q.has(ITEM.rabbit)) await q.fail('failed to cook rabbit');
        }
        if (needNaphtha) {
            await q.walk('to rimmington', [{ x: 2932, z: 3214, tol: 1 }]);
            await q.openDoor('chemist door', 2932, 3213);
            await q.walk('to still', [{ x: 2927, z: 3211, tol: 1 }]);
        }
        const click = (com: number) => q.s.direct({ type: 'clickComponent', componentId: componentId(`regicide_still:com_${com}`), reason: 'SDK' });
        // A logout empties the still: the tar and the burnt coal are gone. So a planned stop waits for the naphtha.
        const still = needNaphtha ? await q.holdStop() : undefined;
        for (let attempt = 0; needNaphtha && attempt < 2 && !q.has(ITEM.naphtha) && q.has(ITEM.tar); attempt++) {
            const t0 = q.s.tick();
            await q.step(`still ${attempt}`, () => q.useOnLoc(ITEM.tar, q.findLoc((l: any) => l.id === STILL.id) ?? STILL), () => msgSince(/add the coal tar to the still/i, t0), 12, 3);
            await q.waitTicks(1);
            await click(130);                // pressure valve to the middle (-2)
            await click(132);                // tar regulator half open
            await click(132);                // fully open (+2)
            await q.waitTicks(1);
            for (const c of COAL_PLAN) {
                if (c === '1') await click(120);
                await q.waitTicks(2);
            }
            await q.waitTicks(4);
            await q.s.sdk.sendCloseModal();
            await q.waitUntil(() => q.has(ITEM.naphtha), 4);
            console.log(`STILL attempt ${attempt} naphtha=${q.has(ITEM.naphtha)} coal=${q.cnt(ITEM.coal)}`);
        }
        if (!held(ITEM.naphtha, ITEM.mixQ, ITEM.lid, ITEM.fused)) await q.fail('no naphtha');
        q.milestone('naphtha');
        await still?.safePoint();
        still?.release();
        // 8. The bomb (quest_regicide.rs2:717-788).
        if (!held(ITEM.mixQ, ITEM.lid, ITEM.fused)) await q.step('mix quicklime', () => q.useOnItem(ITEM.limeDust, ITEM.naphtha), () => q.has(ITEM.mixQ), 6, 3);
        if (!held(ITEM.lid, ITEM.fused)) await q.step('mix sulphur', () => q.useOnItem(ITEM.sulphurDust, ITEM.mixQ), () => q.has(ITEM.lid), 6, 3);
        if (!q.has(ITEM.fused)) await q.step('fuse', () => q.useOnItem(ITEM.cloth, ITEM.lid), () => q.has(ITEM.fused), 6, 3);
        await drop('still junk', [ITEM.tar, ITEM.barrel, ITEM.coal]);
        q.milestone('bomb');
        if (!crossNext) await q.teleport('ardougne teleport 1', 'magic:ardougne_teleport', 2661, 3301);
    }
    if (from('falador') || (part === 'pass 2' && R === 11 && z() < 4000 && x() > 2556)) {
        const supply = () => returnMeals(q.hp(), q.inv(), {}).supply;
        const eat = async (eatAt: number) => {
            const meal = selectQuestFood(q.st(), { food: [...q.food], eatAt });
            if (!meal) return false;
            const before = q.hp();
            await q.s.direct({ type: 'useInventoryItem', slot: meal.item.slot, optionIndex: meal.opIndex, reason: 'SDK' });
            return q.waitUntil(() => q.hp() > before, 3);
        };
        // A run that goes on in Ardougne had its bank pass before the stop.
        if (supply() < (part === 'pass 2' ? RETURN_FLOOR : RETURN_SUPPLY)) {
            await q.walk('return provisions', [{ x: 2655, z: 3283, tol: 1 }]);
            const handle = prepHandle(q), full = q.s.sdk.getSkill('Hitpoints')?.baseLevel ?? 99;
            // Use a meal before banking so its slot can carry another fish through the pass.
            await eat(79);
            // A pack that is full of other items has no room for the fish. Then a second round eats up and stores what the
            // way back does not use.
            for (const store of [false, true]) {
                if (supply() >= (store ? RETURN_FLOOR : RETURN_SUPPLY)) break;
                while (store && await eat(full - 9)) await q.waitTicks(2);
                let bank = await openBankChecked(handle, 'return provisions');
                if (store && await depositPack(q.s, item => keepForReturn(item.id))) bank = await openBankChecked(handle, 'return provisions');
                const { requests } = returnMeals(q.hp(), q.inv(), bank);
                await withdrawIdsChecked(handle, requests);
                if (store && supply() < RETURN_FLOOR) await withdrawIdsChecked(handle, [{ id: 995, amount: Math.min(BAKER_COINS, bank[995] ?? 0) }]);
                await closeBankChecked(handle);
                console.log(`REGICIDE_RETURN ${JSON.stringify({ supply: supply(), requests })}`);
            }
        }
        for (const id of [1891, 2309] as const) {
            const buy = supply() < RETURN_FLOOR ? bakerMeal(id, supply(), q.inv().length) : undefined;
            if (!buy) continue;
            const why = await buyFromShops(q.s, await getWorld(), [buy]);
            console.log(`REGICIDE_BAKER ${JSON.stringify({ id, count: buy.count, supply: supply(), ...(why ? { why } : {}) })}`);
        }
        // Other players empty the Baker's shop. His stall beside it fills again in 8 ticks.
        if (supply() < RETURN_FLOOR && (q.s.sdk.getSkill('Thieving')?.baseLevel ?? 1) >= STALL_THIEVING) {
            const stolen = await stealAtBakerTuck(q.s, {
                done: () => supply() >= RETURN_SUPPLY || q.inv().length >= 28 - 5,
                deadline: q.s.tick() + STALL_CAP,
                hpLow: () => q.hp() < 50,
                walkTo: t => q.walk('to the baker stall', [{ x: t.x, z: t.z, tol: 0 }]),
            });
            console.log(`REGICIDE_STALL ${JSON.stringify({ stolen: stolen.stolen, supply: supply(), ticks: stolen.ticks, why: stolen.why })}`);
        }
        if (supply() < RETURN_FLOOR) await q.fail(`return trip short of food ${waitOfflineText(BAKER_RESTOCK_WAIT)}`);
    }
    if (from('up2')) {
        await pass(2);
    }
    if (from('tir2')) {
        // 9. To the catapult clearing; the cooked rabbit to the lazy guard (regicide_tyras_lazy_guard.rs2:30-41) after the
        // last cross_over3 (a cross_over3 in map 34_49 clears the rabbit bit, quest_regicide.rs2:472-477); the fused
        // barrel on the catapult (12, :495-599).
        await tw('to catapult', LEG.E_CAMP);
        await q.walk('to lazy guard', [{ x: 2183, z: 3184, tol: 1 }]);
        // Three npc types share the name "Tyras guard"; the lazy one is type 1205 (npc.pack).
        const lazy = () => (q.st()?.nearbyNpcs ?? []).filter((n: any) => n.id === 1205).sort((a: any, b: any) => a.distance - b.distance)[0];
        // The rabbit leaves the pack on the guard's page after the bot's (regicide_tyras_lazy_guard.rs2:30-36).
        await q.step('rabbit', async () => {
            const g = lazy();
            if (!q.dialogOpen() && g) { await q.useOnNpc(ITEM.rabbit, g); await q.waitUntil(() => q.dialogOpen(), 12); }
            await q.converse([], () => !q.has(ITEM.rabbit), 8);
        }, () => !q.has(ITEM.rabbit), 4, 4);
        await q.converse([], () => !q.dialogOpen(), 20);
        await q.step('catapult', () => q.useOnLoc(ITEM.fused, q.findLoc((l: any) => l.id === CATAPULT.id) ?? CATAPULT), () => !q.has(ITEM.fused), REGICIDE_CATAPULT_WAIT_TICKS, 3);
        await q.waitUntil(() => x() >= 2300, 12);
        await q.waitUntil(() => at(2183, 3185), 25);
        await q.waitTicks(REGICIDE_CATAPULT_POST_TELEPORT_TICKS);
        q.milestone(12);
    }
    if (from('home')) {
        // 10. Iorwerth's message (13); the Ardougne teleport; Arianwyn in zone 2584-2591,3296-3303 (14); King Lathas.
        // A resumed 12 crosses the pass again and walks to Iorwerth from the temple exit; a resumed 13 walks down from
        // King Lathas's room; a resumed 14 talks to him there. A run that goes on in Tirannwn walks or teleports from there.
        const area = part === 'home' ? tirannwnArea(standing()) : undefined;
        if (R === 12 && part !== 'home') await pass(2);
        if (R === 12 && (part !== 'home' || area === 'exit' || area === 'idris')) {
            await tw('to iorwerth', `${LEG.E_IDRIS} ${LEG.IDRIS_I}`);
        } else if (!done(13)) {
            await tw('catapult to iorwerth', LEG.CAT_I);
        }
        if (!done(13)) {
            await q.talk('iorwerth 4', /^lord iorwerth$/i, [], () => q.has(ITEM.message), IORWERTH, 60);
            q.milestone(13);
            await q.teleport('ardougne teleport 2', 'magic:ardougne_teleport', 2661, 3301);
        } else if (!done(14)) {
            if (area) await q.teleport('ardougne teleport 2', 'magic:ardougne_teleport', 2661, 3301);
            else if (q.lvl() === 1) await downFromLathas();
        }
        if (!done(14)) {
            // The zone fires on entry only; in proof trial 3 she never came (her spawn needs a free square in line of
            // sight, quest_regicide.rs2:798-800), so the bot steps out of the zone and in again.
            for (let k = 0; k < 4 && !q.sawText(/deliver your message, act normal/i); k++) {
                if (k > 0 && !q.npc(/^arianwyn$/i)) await goTo('out of arianwyn zone', 2595, 3297);
                await q.walk('to arianwyn zone', [{ x: 2589 - k, z: 3297, tol: 0 }]);
                for (let i = 0; i < 50 && !q.sawText(/deliver your message, act normal/i); i++) {
                    if (q.dialogOpen()) {
                        await q.converse([], () => !q.dialogOpen() || q.sawText(/deliver your message, act normal/i), 40);
                        continue;
                    }
                    if (i > 12 && !q.npc(/^arianwyn$/i)) break;
                    await q.waitTicks(1);
                }
            }
            if (!q.sawText(/deliver your message, act normal/i)) await q.fail('no arianwyn');
            await q.converse([], () => !q.dialogOpen(), 10);
            q.milestone(14);
        }
        await upToLathas();
        await q.talk('lathas 2', /^king lathas$/i, [], () => questDone, LATHAS, 120, true);
        await q.converse([], () => !q.dialogOpen(), 10);
        if (q.lvl() === 1) {
            if ((q.pos()?.worldX ?? 0) >= 2575) {
                await q.walk('to lathas door out', [{ x: 2576, z: 3293, tol: 0 }]);
                await q.openDoor('lathas door out', 2575, 3293);
            }
            await q.walk('to castle stairs down', [{ x: CASTLE_STAIRS.x + 1, z: CASTLE_STAIRS.z, tol: 1 }]);
            await q.climb('castle stairs down', () => q.findLoc((l: any) => /stair/i.test(l.name) && l.distance <= 12), /climb-down|^climb$|walk-down/i, () => q.lvl() === 0);
        }
        q.milestone(100);
        off();
        await q.end(questDone, 'qp=3');
    }
    off();
    await q.end(false, 'stage end');
} catch (e) { await q.fail(String(e)); }
}

if (import.meta.main || !!(globalThis as { QUEST_SESSION?: unknown }).QUEST_SESSION) {
    await runQuestRegicide();
}
