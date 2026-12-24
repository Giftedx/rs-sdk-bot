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
import { foodTotalHeal, selectQuestFood, totalAvailableHeal } from '../../packages/core/src/sustain';
import { openBankOrChest } from '../../packages/core/src/bank-trip';
import { depositPack } from '../../packages/core/src/deposit';
import { openBankChecked, closeBankChecked, withdrawIdsChecked, prepHandle } from '../../packages/workers/src/quest/prep-utils';
import { componentId } from '../../packages/core/src/logout';
import { sessionWalker, walkPath } from '../../packages/core/src/walk';
import { crossUndergroundPass, gridMemory, LEG, tirannwnWalker } from '../../packages/workers/src/quest/tirannwn';

const ITEM = { summons: 3206, message: 3207, pendant: 3208, sulphur: 3209, limestone: 3211, quicklime: 3213, limeDust: 3214,
    sulphurDust: 3215, barrel: 3216, lid: 3218, fused: 3219, tar: 3220, naphtha: 3221, mixS: 3222, mixQ: 3223, cloth: 3224,
    rabbit: 3228, rawRabbit: 3226, book: 3230, pestle: 233, pot: 1931, wool: 1759, coal: 453, bow: 841, unlit: 2532, lit: 2533,
    tinderbox: 590, rope: 954, spade: 952, scimitar: 1333, shark: 385, arrow: 884, iban: 1409, fire: 554, death: 560 };
// A stack of RANGED_ARROWS rune or iron arrows in the pack makes the bow the weapon of the quest (quest-upass.ts).
const RANGED_ARROWS = 50, FIGHT_ARROWS = [892, 884], FIGHT_BOW = 861;
const LATHAS = { x: 2578, z: 3293 };                        // level 1
const CASTLE_STAIRS = { id: 1722, x: 2571, z: 3295 };
const IORWERTH = { x: 2205, z: 3252 };
const TRACKER = { x: 2257, z: 3149 };
const FOOTPRINTS = { id: 3941, x: 2240, z: 3150 };
const TAR = { id: 3975, x: 2263, z: 3127 };
const LOOM = { id: 787, x: 2198, z: 3249 };
const FURNACE = { id: 2781, x: 2975, z: 3368 };             // Falador
const STILL = { id: 4026, x: 2927, z: 3212 };
const CATAPULT = { id: 3976, x: 2185, z: 3183 };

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

// The cooked rabbit is the lazy guard's quest item. The quest sustain also eats it as fallback food (heal 5), and it
// takes the first fitting food in slot order: the rabbit cooked from a Tirannwn kill sits before the Falador sharks.
// An eaten rabbit leaves the guard's rabbit bit clear, and the catapult only gives "Oi! Don't mess with that."
// (quest_regicide.rs2:500-503).
export const REGICIDE_RESERVED_FOOD: Readonly<Record<number, number>> = { [ITEM.rabbit]: 1 };

// Refill after the still frees the coal slots. Keep room for cloth, orbs and badges.
export const QUICKLIME_RESERVE = 45 + 8 + 1;
export function returnMeals(hp: number, pack: readonly {id: number; count: number}[], bank: Record<number, number>, target = 165) {
    // Supply counts every meal the eater takes, cakes and bread included. The bank refill keeps the fish list.
    const supply = hp + totalAvailableHeal(pack, resolveQuestFood(REGICIDE_FOOD), REGICIDE_RESERVED_FOOD);
    let short = target - supply, free = 28 - pack.length - 5;
    const requests: { id: number; amount: number }[] = [];
    for (const id of REGICIDE_FOOD) {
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

// The Falador bank withdrawals. A cooked rabbit in the bank comes out even when the pack holds a raw one: the cook can
// burn it (cooking_generic.dbrow cooking_generic_rabbit: 128-512 of 256, so half the time at Cooking 1).
export function regicideBankWithdrawals(hasCookedRabbit: boolean, needCoal = true): Array<[RegExp, number]> {
    return [
        [/^rope$/i, 1],
        ...(hasCookedRabbit ? [] : [[/^cooked rabbit$/i, 1] as [RegExp, number]]),
        ...(needCoal ? [[/^coal$/i, 8] as [RegExp, number]] : []),
    ];
}

const FALADOR_DEPOSITS = new Set([385, 379, 373, 365, 361, 329, 333, 2309, 2003, ITEM.pestle, ITEM.iban, ITEM.fire, ITEM.death, 35, 1305, 4587, 1333]);
export const keepForRegicide = (id: number) => !FALADOR_DEPOSITS.has(id);

// idris.rs2 releases the player and deletes both scouts together, after the last page closes.
export function ambushBusy(npcs: readonly { id: number }[], finalPage: boolean): boolean {
    return npcs.some(n => finalPage ? n.id === 1187 || n.id === 1188 : n.id === 1186);
}

const EAT_AT = 45;


export async function runQuestRegicide(): Promise<void> {
// RG_FROM names a debug stage. The quest sweep's start for a started journal (packages/workers/src/quest/resume.ts
// REGICIDE_STAGES) is jN, in King Lathas's room with %regicide_quest N: the run goes through the debug blocks from
// RESUME_BLOCK(N) and skips each step that stage N shows done.
const STAGES = ['start', 'tir1', 't8', 'falador', 'up2', 'tir2', 'home',
    'j2', 'j3', 'j4', 'j5', 'j6', 'j7', 'j8', 'j9', 'j10', 'j11', 'j12', 'j13', 'j14'];
const RESUME_BLOCK = (r: number): string => (r <= 10 ? 'start' : r === 11 ? 'falador' : 'home');

const q = await openQuest({ cap: 12000, eatAt: EAT_AT, food: [...REGICIDE_FOOD], reservedFood: REGICIDE_RESERVED_FOOD, burst: true });
const START = q.stageName('RG_FROM', STAGES);
// The journal stage of a jN start, else 0; done(n): the journal shows stage n reached.
const R = START.startsWith('j') ? Number(START.slice(1)) : 0;
const done = (n: number) => R >= n;
const FROM = R ? RESUME_BLOCK(R) : START;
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
                const engaged = !!(q.pos() as any)?.combat?.inCombat && (q.pos() as any)?.combat?.targetIndex === cur.index;
                if (!engaged) {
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
    const { goTo, leg: tw } = tirannwnWalker(q, {
        beforeWalk: dialogs, interrupted: () => q.dialogOpen() || idrisWait(),
        retried: () => { q.stats.retries++; }, walked: ticks => { q.stats.walkTicks += ticks; },
    });

    const arm = async (n: number) => {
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
    };
    const grid = gridMemory(q.s);
    const pass = (n: number) => crossUndergroundPass(q, n, { grid, arm, reserved: REGICIDE_RESERVED_FOOD });

    if (from('start')) {
        // 1. King Lathas (2, king_lathas.rs2:30-37).
        if (!done(2)) {
            await q.talk('lathas', /^king lathas$/i, [], () => q.sawText(/kill my brother tyras/i), LATHAS, 80);
            q.milestone(2);
        }
        await drop('summons', [ITEM.summons]);
        await q.walk('to lathas door', [{ x: 2576, z: 3293, tol: 0 }]);
        await q.openDoor('lathas door', 2575, 3293);
        await q.climb('castle stairs', () => q.findLoc((l: any) => /stair/i.test(l.name) && l.distance <= 12), /climb-down|^climb$|walk-down/i, () => q.lvl() === 0);
        await pass(1);
    }
    if (from('tir1')) {
        // 2. Idris comes 20-30 ticks after the bot enters map 35_49, 35_50 or 36_50 (music/scripts/move.rs2:21-41,
        // idris.rs2:6-30), beside the bot (map_findsquare radius 1-3 with line of walk); in a 1-tile forest path that
        // finds no square and he never comes (proof run 1). So the bot waits in the open ground at 2266,3198, just
        // inside map 35_49 (the timer starts again on that entry).
        await tw('to idris', LEG.E_IDRIS);
        if (!done(3)) {
            for (let i = 0; i < 40 && !q.sawText(/north west of the forest/i); i++) { await dialogs(); await q.waitTicks(1); }
            await dialogs();
        }
        await tw('to iorwerth', LEG.IDRIS_I);
        if (!done(3)) {
            if (!q.sawText(/north west of the forest/i)) await q.fail('no idris');
            q.milestone(3);
        }
        if (!done(4)) {
            await q.talk('iorwerth 1', /^lord iorwerth$/i, [], () => q.sawText(/find one of our trackers/i), IORWERTH, 60);
            q.milestone(4);
        }
        // The 2 empty barrels lie by his camp (maps/m34_50.jm2: 2205,3257 and 2208,3259); the 4 balls of wool on the
        // loom make the cloth (quest_regicide.rs2:672-691). A resumed run picks up only what its pack lacks.
        const barrels = () => q.cnt(ITEM.barrel) + q.cnt(ITEM.tar);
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
            await q.talk('iorwerth 2', /^lord iorwerth$/i, [], () => q.has(ITEM.pendant), IORWERTH, 60);
            await tw('to tracker 2', LEG.I_T);
            await q.talk('tracker 2', /^elf tracker$/i, [], () => q.sawText(/come and tell me if you find anything/i), TRACKER, 60);
            q.milestone(6);
            await drop('pendant', [ITEM.pendant]);
        } else {
            await tw('to tracker', LEG.I_T);
        }
        if (!done(7)) {
            await tw('to footprints', LEG.T_FP);
            const t0 = q.s.tick();
            await q.step('footprints', () => q.opLoc(q.findLoc((l: any) => l.id === FOOTPRINTS.id) ?? FOOTPRINTS, 1), () => msgSince(/impassable woodland/i, t0), 10, 3);
            q.milestone(7);
            await tw('to tracker 3', LEG.FP_T);
        }
        if (!done(8)) {
            await q.talk('tracker 3', /^elf tracker$/i, [], () => q.sawText(/know what you're looking for/i), TRACKER, 60);
            q.milestone(8);
        }
    }
    if (from('t8')) {
        // 3. The tar pit fills both barrels (quest_regicide.rs2:636-647); a piece of the sulphur formation, ground.
        await tw('to tar', LEG.T_TAR);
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
        // its death sets 9 (tyras_guard.rs2:36-42).
        await tw('to old camp crossing', LEG.TAR_G);
        if (!done(9)) {
            await q.waitUntil(() => !!q.npc(/^tyras guard$/i), 6);
            await kill('old camp guard', () => q.npc(/^tyras guard$/i), true);
            q.milestone(9);
            await q.waitTicks(2);
        }
        if (!done(10)) {
            // 5. Through the tripwire and 3 crossings north to the Tyras camp; its crossing sets 10 (:467-471); back out.
            await tw('to tyras camp', LEG.G_CAMP);
            await q.step('camp crossing', () => q.opLoc(q.findLoc((l: any) => l.id === 3998 && l.x === 2187 && l.z === 3169) ?? { id: 3998, x: 2187, z: 3169 }, 1), () => at(2188, 3168), 14, 4);
            q.milestone(10);
            await q.waitTicks(4);
            await q.step('camp crossing back', () => q.opLoc(q.findLoc((l: any) => l.id === 3998 && l.x === 2187 && l.z === 3169) ?? { id: 3998, x: 2187, z: 3169 }, 1), () => at(2188, 3171), 14, 4);
            await q.waitTicks(4);
            await tw('camp to iorwerth', LEG.CAMP_I);
        } else {
            // CAMP_I from the old camp crossing, where TAR_G ends.
            await tw('old camp to iorwerth', LEG.CAMP_I.slice(LEG.CAMP_I.indexOf('2231,3149')));
        }
        await q.talk('iorwerth 3', /^lord iorwerth$/i, [], () => q.has(ITEM.book), IORWERTH, 60);
        q.milestone(11);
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
        if (R === 11 || (z() < 3300 && x() < 2400)) await q.teleport('falador teleport', 'magic:falador_teleport', 2965, 3378);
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
        if (q.inv().length < 28 && (q.s.sdk.getEquipment?.() ?? []).some((e: any) => e?.slot === 3)) {
            await q.s.direct({ type: 'useEquipmentItem', slot: 3, optionIndex: 1, reason: 'SDK' });
        }
        await q.walk('to bank', [{ x: 2946, z: 3368, tol: 0 }]);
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
        const bankSet = new Set((q.st()?.bank?.items ?? []).filter((b: any) => b.count > 0).map((b: any) => (b.name ?? '').toLowerCase()));
        const free = () => 28 - q.inv().length;
        for (const [name, re] of [['shark', /^shark$/i], ['lobster', /^lobster$/i], ['swordfish', /^swordfish$/i], ['bass', /^bass$/i], ['tuna', /^tuna$/i], ['salmon', /^salmon$/i], ['trout', /^trout$/i]] as const) {
            if (!bankSet.has(name)) continue;
            const n = free();
            if (n <= 0) break;
            await q.s.bot.withdrawItem(re, n).catch(() => {});
        }
        await closeBankChecked(prepHandle(q));
        if (q.st()?.bank?.isOpen) await q.fail('Falador bank stayed open');
        if ((needNaphtha && q.cnt(ITEM.coal) < 7) || !q.has(ITEM.rope) || (!q.has(ITEM.rabbit) && !q.has(ITEM.rawRabbit))) await q.fail(`bank items coal=${q.cnt(ITEM.coal)}`);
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
        // 8. The bomb (quest_regicide.rs2:717-788).
        if (!held(ITEM.mixQ, ITEM.lid, ITEM.fused)) await q.step('mix quicklime', () => q.useOnItem(ITEM.limeDust, ITEM.naphtha), () => q.has(ITEM.mixQ), 6, 3);
        if (!held(ITEM.lid, ITEM.fused)) await q.step('mix sulphur', () => q.useOnItem(ITEM.sulphurDust, ITEM.mixQ), () => q.has(ITEM.lid), 6, 3);
        if (!q.has(ITEM.fused)) await q.step('fuse', () => q.useOnItem(ITEM.cloth, ITEM.lid), () => q.has(ITEM.fused), 6, 3);
        await drop('still junk', [ITEM.tar, ITEM.barrel, ITEM.coal]);
        q.milestone('bomb');
        await q.teleport('ardougne teleport 1', 'magic:ardougne_teleport', 2661, 3301);
        if (returnMeals(q.hp(), q.inv(), {}).supply < 165) {
            await q.walk('return provisions', [{ x: 2655, z: 3283, tol: 1 }]);
            // Use a meal before banking so its slot can carry another fish through the pass.
            const meal = selectQuestFood(q.st(), { food: [...q.food], eatAt: 79, reserved: REGICIDE_RESERVED_FOOD });
            if (meal) {
                const before = q.hp();
                await q.s.direct({ type: 'useInventoryItem', slot: meal.item.slot, optionIndex: meal.opIndex, reason: 'SDK' });
                await q.waitUntil(() => q.hp() > before, 3);
            }
            const handle = prepHandle(q);
            const bank = await openBankChecked(handle, 'return provisions');
            const { requests } = returnMeals(q.hp(), q.inv(), bank);
            await withdrawIdsChecked(handle, requests);
            await closeBankChecked(handle);
            const { supply } = returnMeals(q.hp(), q.inv(), {});
            console.log(`REGICIDE_RETURN ${JSON.stringify({ supply, requests })}`);
            if (supply < 165) await q.fail('return trip short of food');
        }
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
        // King Lathas's room; a resumed 14 talks to him there.
        if (R === 12) {
            await pass(2);
            await tw('to idris', LEG.E_IDRIS);
            await tw('to iorwerth', LEG.IDRIS_I);
        } else if (!done(12)) {
            await tw('catapult to iorwerth', LEG.CAT_I);
        }
        if (!done(13)) {
            await q.talk('iorwerth 4', /^lord iorwerth$/i, [], () => q.has(ITEM.message), IORWERTH, 60);
            q.milestone(13);
            await q.teleport('ardougne teleport 2', 'magic:ardougne_teleport', 2661, 3301);
        } else if (!done(14)) {
            await q.walk('to lathas door', [{ x: 2576, z: 3293, tol: 0 }]);
            await q.openDoor('lathas door', 2575, 3293);
            await q.climb('castle stairs', () => q.findLoc((l: any) => /stair/i.test(l.name) && l.distance <= 12), /climb-down|^climb$|walk-down/i, () => q.lvl() === 0);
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
            await q.walk('to castle stairs', [{ x: CASTLE_STAIRS.x + 1, z: CASTLE_STAIRS.z, tol: 1 }]);
            await q.climb('castle stairs up', () => q.locAt(CASTLE_STAIRS.x, CASTLE_STAIRS.z) ?? CASTLE_STAIRS, /climb-up|^climb$|walk-up/i, () => q.lvl() === 1);
            await q.walk('to lathas door 2', [{ x: 2574, z: 3293, tol: 0 }]);
            await q.openDoor('lathas door 2', 2575, 3293);
        }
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
