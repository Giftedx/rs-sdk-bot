// Estimate melee and altar ticks from the start of Slayer 89 through 99.
// Use bun tools/slayer-boost-model.ts. Combat estimates exclude banking, travel between tasks and setup.
//
// Server formula sources (under vendor/rs-sdk/server/):
//   Effective stat:   content/scripts/skill_combat/scripts/combat.rs2:4-5 (scale), player_combat_stat.rs2:62-71
//   Attack/Def rolls: player_combat_stat.rs2:84, combat.rs2:11-12, npc_combat.rs2:394-403, player_combat.rs2:52-58
//   Max hit:          combat.rs2:7-8, player_combat_stat.rs2:92,97, player_melee.rs2:24-28 (randominc)
//   Prayers:          player_combat_stat.rs2:212-228 (115% UltStr/IncRef, 110% Superhuman), prayers.enum:4-19 (drain)
//   Drain mechanics:  prayer.rs2:33-38,173-197, equip.rs2:193 (resistance = 60 + 2 * prayerbonus), World.ts:1031-1054,1947-1957
//   Weapon speed:     scimitars.obj:204-231 (dragon_scimitar), combat.param:76-78 (default attackrate=4), player_melee.rs2:56-60
//   Gear bonuses:     scimitars.obj:221,224 (+67 slash, +66 str), quest_zombiequeen.obj:207,216,218 (Beads +1/+1/+1),
//                     enchanted_jewelry.obj:439-460 (Amulet of strength +10 str)
//   Monsters:         _unpack/225/all.npc:2834-2864 (firegiant), 2014-2043 (lesser_demon), 2044-2075 (greater_demon)
//   Potions:          brew_potion.struct:91-97 (Super attack lvl 45), 116-122 (Super strength lvl 55),
//                     consume_effects.dbrow:25-31,41-47 (+5 + 15%), login.rs2:39 + stat.rs2:45-55 (-1/100t)
//   Slayer masters:   slayer_master_tasks.dbrow, slayer_tasks.dbrow, slayer_req.enum, slayer_task.rs2:14-73, slayer_master.rs2:120
//   Altar trip cost:  packages/workers/src/combat/slayer-training.ts:3067-3068 (~200t Lumbridge altar round-trip;
//                     corroborated by planTrip: ~197t Waterfall Dungeon, ~196t Karamja Volcano)

import { xpForLevel } from '../packages/core/src/xp-curve';
import { masterTable, odds, PLURAL } from '../packages/workers/src/combat/slayer-task-odds';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { SLAYER_SKIP_MARGIN, TASK_PACE, TURAEL_SKIP, slayerBoostPlan, slayerMandatoryAltarTrips, slayerProtectNeed, slayerSkipGain, slayerSuperhumanTaskPays } from '../packages/workers/src/combat/slayer-training';

const ROOT = resolve(import.meta.dir, '..');
const SCRIPTS = join(ROOT, 'vendor/rs-sdk/server/content/scripts');

// Server integer ops (NumberOps.ts:28-40,116-119)
const scale = (a: number, b: number, c: number): number => Math.trunc((a * c) / b);
export const combatEffectiveStat = (level: number, prayerPct: number): number => scale(Math.max(100, prayerPct), 100, level);
export const combatStat = (effective: number, bonus: number): number => effective * (bonus + 64);
export const combatMaxHit = (meleeStrength: number): number => Math.trunc((meleeStrength + 320) / 640);

/** Exact P(randominc(A) > randominc(D)) (player_combat.rs2:55, NumberOps.ts:37-40). */
export function meleeHitChance(attackRoll: number, defenceRoll: number): number {
    if (attackRoll > defenceRoll) return 1 - (defenceRoll + 2) / (2 * (attackRoll + 1));
    return attackRoll / (2 * (defenceRoll + 1));
}

/** Exact expected melee swings to reduce HP from `hp` to <= 0, accounting for overkill and 0-damage hits. */
export function expectedSwingsToKill(hp: number, pHit: number, maxHit: number): number {
    if (hp <= 0) return 0;
    if (maxHit <= 0 || pHit <= 0) return Infinity;
    const pZero = (1 - pHit) + pHit / (maxHit + 1);
    const pPos = pHit / (maxHit + 1);
    const E = new Float64Array(hp + 1);
    for (let h = 1; h <= hp; h++) {
        let sum = 0;
        for (let d = 1; d <= maxHit; d++) sum += E[Math.max(0, h - d)]!;
        E[h] = (1 + pPos * sum) / (1 - pZero);
    }
    return E[hp]!;
}

export interface MonsterSpec {
    name: string;
    hp: number;
    defence: number;
    slashDefence: number;
    attackRate: number;
    source: string;
}

export const MONSTERS: readonly MonsterSpec[] = [
    { name: 'Fire giant', hp: 111, defence: 65, slashDefence: 3, attackRate: 5, source: 'all.npc:2834-2864' },
    { name: 'Lesser demon', hp: 79, defence: 71, slashDefence: 0, attackRate: 4, source: 'all.npc:2014-2043' },
    { name: 'Greater demon', hp: 87, defence: 81, slashDefence: 0, attackRate: 4, source: 'all.npc:2044-2075' },
];

export const STAGE_XP = xpForLevel(99) - xpForLevel(89);
export const WEAPON_SPEED = 4; // Dragon scimitar (combat.param:76-78)
export const PRAYER_BASE = 81;
export const USABLE_PRAYER_PER_TRIP = PRAYER_BASE - 6; // slayerAltarDue (<8 between kills, <4 mid-fight) => ~75 usable pts/trip
export const ALTAR_TRIP_TICKS = 200; // packages/workers/src/combat/slayer-training.ts:3067-3068

export interface CombatRule {
    label: string;
    atkLevel: number;
    strLevel: number;
    slashAttack: number;
    strengthBonus: number;
    prayerBonus: number;
    atkStyle: number;
    strStyle: number;
    atkPrayerPct: number;
    strPrayerPct: number;
    atkDrain: number;
    strDrain: number;
    /** 'none': 0 ticks; 'continuous': all 4 ticks of each swing; 'roll_tick': 1 tick per swing (tick of hit roll). */
    boostMode: 'none' | 'continuous' | 'roll_tick';
}

export interface KillEval {
    maxHit: number;
    hitChance: number;
    swings: number;
    fightTicks: number;
    protPts: number;
    boostPts: number;
    totalPts: number;
    altarTicks: number;
    totalTicksPerKill: number;
    stageTicks: number;
    stageFightTicks: number;
    stageAltarTicks: number;
    stageTrips: number;
    xpPerTick: number;
}

export function evaluateRule(m: MonsterSpec, r: CombatRule, altarTripTicks = ALTAR_TRIP_TICKS): KillEval {
    const effAtk = combatEffectiveStat(r.atkLevel, r.atkPrayerPct) + 8 + r.atkStyle;
    const effStr = combatEffectiveStat(r.strLevel, r.strPrayerPct) + 8 + r.strStyle;
    const A = combatStat(effAtk, r.slashAttack);
    const D = combatStat(combatEffectiveStat(m.defence, 100) + 9, m.slashDefence);
    const p = meleeHitChance(A, D);
    const maxHit = combatMaxHit(combatStat(effStr, r.strengthBonus));
    const swings = expectedSwingsToKill(m.hp, p, maxHit);
    const fightTicks = swings * WEAPON_SPEED;
    const resistance = 60 + 2 * r.prayerBonus;
    // Protect from Melee pulsed 1 tick per NPC attackRate ticks (drain 12/tick)
    const protPts = (fightTicks / m.attackRate) * (12 / resistance);
    const boostDrain = r.atkDrain + r.strDrain;
    const boostOnTicks = r.boostMode === 'none' ? 0 : r.boostMode === 'continuous' ? fightTicks : swings;
    const boostPts = boostOnTicks * (boostDrain / resistance);
    const totalPts = protPts + boostPts;
    const altarTicks = (totalPts / USABLE_PRAYER_PER_TRIP) * altarTripTicks;
    const totalTicksPerKill = fightTicks + altarTicks;
    const killsForStage = STAGE_XP / (m.hp * 10);
    return {
        maxHit,
        hitChance: p,
        swings,
        fightTicks,
        protPts,
        boostPts,
        totalPts,
        altarTicks,
        totalTicksPerKill,
        stageTicks: totalTicksPerKill * killsForStage,
        stageFightTicks: fightTicks * killsForStage,
        stageAltarTicks: altarTicks * killsForStage,
        stageTrips: (totalPts * killsForStage) / USABLE_PRAYER_PER_TRIP,
        xpPerTick: (m.hp * 10) / totalTicksPerKill,
    };
}

// Baseline account: 99 Att/Str/Def/HP, Prayer 81, Dragon scimitar (+67 slash, +66 str) + Beads of the dead (+1/+1/+1), aggressive (+3 str)
const BASE_GEAR = { atkLevel: 99, strLevel: 99, slashAttack: 68, strengthBonus: 67, prayerBonus: 1, atkStyle: 0, strStyle: 3 };
const STR_AMMY_GEAR = { atkLevel: 99, strLevel: 99, slashAttack: 67, strengthBonus: 76, prayerBonus: 0, atkStyle: 0, strStyle: 3 };

const PRAYER_RULES: readonly CombatRule[] = [
    { ...BASE_GEAR, label: 'No boost (Beads)', atkPrayerPct: 100, strPrayerPct: 100, atkDrain: 0, strDrain: 0, boostMode: 'none' },
    { ...BASE_GEAR, label: 'UltStr continuous (4t/sw)', atkPrayerPct: 100, strPrayerPct: 115, atkDrain: 0, strDrain: 12, boostMode: 'continuous' },
    { ...BASE_GEAR, label: 'UltStr+IncRef continuous', atkPrayerPct: 115, strPrayerPct: 115, atkDrain: 12, strDrain: 12, boostMode: 'continuous' },
    { ...BASE_GEAR, label: 'UltStr roll-tick (1t/sw)', atkPrayerPct: 100, strPrayerPct: 115, atkDrain: 0, strDrain: 12, boostMode: 'roll_tick' },
    { ...BASE_GEAR, label: 'UltStr+IncRef roll-tick', atkPrayerPct: 115, strPrayerPct: 115, atkDrain: 12, strDrain: 12, boostMode: 'roll_tick' },
    { ...BASE_GEAR, label: 'SuperhumanStr roll-tick', atkPrayerPct: 100, strPrayerPct: 110, atkDrain: 0, strDrain: 6, boostMode: 'roll_tick' },
];

const LEVER_RULES: readonly CombatRule[] = [
    { ...STR_AMMY_GEAR, label: 'Amulet of strength (alone)', atkPrayerPct: 100, strPrayerPct: 100, atkDrain: 0, strDrain: 0, boostMode: 'none' },
    { ...STR_AMMY_GEAR, label: 'Str Ammy + SuperhumanStr 1t', atkPrayerPct: 100, strPrayerPct: 110, atkDrain: 0, strDrain: 6, boostMode: 'roll_tick' },
    { ...STR_AMMY_GEAR, label: 'Str Ammy + UltStr 1t', atkPrayerPct: 100, strPrayerPct: 115, atkDrain: 0, strDrain: 12, boostMode: 'roll_tick' },
    { ...BASE_GEAR, label: 'Super Attack only (mean 112)', atkLevel: 112, atkPrayerPct: 100, strPrayerPct: 100, atkDrain: 0, strDrain: 0, boostMode: 'none' },
    { ...BASE_GEAR, label: 'Reg Str Pot (lvl12, mean 107)', strLevel: 107, atkPrayerPct: 100, strPrayerPct: 100, atkDrain: 0, strDrain: 0, boostMode: 'none' },
];

/** Scan all server .obj files for non-weapon wearable items with strengthbonus > 0. */
function scanNonWeaponStrengthGear(): { file: string; key: string; name: string; slot: string; str: number; line: number }[] {
    const out: { file: string; key: string; name: string; slot: string; str: number; line: number }[] = [];
    const walk = (dir: string) => {
        for (const e of readdirSync(dir, { withFileTypes: true })) {
            const p = join(dir, e.name);
            if (e.isDirectory()) walk(p);
            else if (e.name.endsWith('.obj')) {
                const lines = readFileSync(p, 'utf8').split(/\r?\n/);
                let key = '', name = '', slot = '', str = 0, strLine = 0;
                const flush = () => {
                    if (key && str > 0 && slot && slot !== 'righthand') {
                        out.push({ file: p.slice(ROOT.length + 1).replace(/\\/g, '/'), key, name, slot, str, line: strLine });
                    }
                };
                lines.forEach((l, i) => {
                    const m = l.match(/^\[([^\]]+)\]/);
                    if (m) { flush(); key = m[1]!; name = ''; slot = ''; str = 0; strLine = 0; }
                    else if (l.startsWith('name=')) name = l.slice(5).trim();
                    else if (l.startsWith('wearpos=')) slot = l.slice(8).trim();
                    else if (l.startsWith('param=strengthbonus,')) { str = Number(l.slice(20)); strLine = i + 1; }
                });
                flush();
            }
        }
    };
    walk(SCRIPTS);
    return out;
}

/** Assumes the combat requirement is met. Unpriced tasks use the Turael estimate. */
function evaluateMasters(level: number, closedQuests: ReadonlySet<string>) {
    const results: Record<string, { skipProb: number; xpPerTick: number; stageTicks: number; topTasks: string[] }> = {};
    for (const master of ['chaeldar', 'duradel', 'vannaka'] as const) {
        const dist = odds(masterTable(master), level, closedQuests);
        let expXp = 0, expTicks = 0, skipProb = 0;
        const topTasks: string[] = [];
        for (const r of dist) {
            const name = PLURAL[r.task] ?? r.task;
            const pace = TASK_PACE[name];
            let keptAny = false;
            for (let k = r.min; k <= r.max; k++) {
                const p = r.p / (r.max - r.min + 1);
                const kept = !!pace && (slayerSkipGain(name, k) ?? 0) <= SLAYER_SKIP_MARGIN;
                if (kept) keptAny = true;
                else skipProb += p;
                expXp += p * (kept ? k * pace!.xp : TURAEL_SKIP.xp);
                expTicks += p * (kept ? k * pace!.kill + pace!.way : TURAEL_SKIP.ticks);
            }

            if (r.p >= 0.04) topTasks.push(`${r.task}:${(r.p * 100).toFixed(1)}%${keptAny ? '' : '(SKIP)'}`);
        }
        const xpPerTick = expXp / expTicks;
        results[master] = { skipProb, xpPerTick, stageTicks: STAGE_XP / xpPerTick, topTasks };
    }
    return results;
}

if (import.meta.main) {
    console.log(`Slayer 89 to 99 estimates for ${STAGE_XP} XP`);
    console.log(`Account: Att/Str/Def/HP 99, Prayer ${PRAYER_BASE} (${USABLE_PRAYER_PER_TRIP} usable pts/trip), Magic 76, Herblore 47, Smithing 83, Crafting 67`);
    console.log(`Baseline gear: Dragon scimitar (67 slash, 66 str, 4t) + Beads of the dead (+1/+1/+1, res=62), Aggressive (+3 str)`);
    console.log(`Assumed altar trip: ${ALTAR_TRIP_TICKS} ticks`);

    const fmtRow = (label: string, x: KillEval, base: KillEval) => {
        const fightSaved = Math.round(base.stageFightTicks - x.stageFightTicks);
        const altarDelta = Math.round(x.stageAltarTicks - base.stageAltarTicks);
        const netSaved = Math.round(base.stageTicks - x.stageTicks);
        return (
            `${label.padEnd(30)} | max=${String(x.maxHit).padStart(2)} p=${(x.hitChance * 100).toFixed(2)}% ` +
            `sw=${x.swings.toFixed(2).padStart(5)} fight=${x.fightTicks.toFixed(1).padStart(4)}t | ` +
            `pts=${x.totalPts.toFixed(2).padStart(5)} (P:${x.protPts.toFixed(2)}+B:${x.boostPts.toFixed(2).padStart(5)}) | ` +
            `altar=${x.altarTicks.toFixed(1).padStart(4)}t tot=${x.totalTicksPerKill.toFixed(1).padStart(4)}t | ` +
            `${STAGE_XP} XP=${Math.round(x.stageTicks).toString().padStart(5)}t ` +
            `(fight:${fightSaved >= 0 ? '+' : ''}${fightSaved}t altar:${altarDelta >= 0 ? '-' : '+'}${Math.abs(altarDelta)}t net:${netSaved >= 0 ? '+' : ''}${netSaved}t)`
        );
    };

    for (const m of MONSTERS) {
        console.log(`--- ${m.name} (HP=${m.hp}, def=${m.defence}, slashDef=${m.slashDefence}, npcRate=${m.attackRate}, ${m.source}) ---`);
        const base = evaluateRule(m, PRAYER_RULES[0]!);
        for (const r of [...PRAYER_RULES, ...LEVER_RULES]) {
            console.log(fmtRow(r.label, evaluateRule(m, r), base));
        }
        console.log('');
    }

    console.log('--- Break-even Lumbridge altar trip cost (per 75 usable Prayer pts at Prayer 81) ---');
    for (const m of MONSTERS) {
        const baseBeads = evaluateRule(m, PRAYER_RULES[0]!, 0);
        const baseAmmy = evaluateRule(m, LEVER_RULES[0]!, 0);
        for (const [r, ref] of [
            [PRAYER_RULES[1]!, baseBeads],
            [PRAYER_RULES[2]!, baseBeads],
            [PRAYER_RULES[3]!, baseBeads],
            [PRAYER_RULES[4]!, baseBeads],
            [PRAYER_RULES[5]!, baseBeads],
            [LEVER_RULES[1]!, baseAmmy],
            [LEVER_RULES[2]!, baseAmmy],
        ] as const) {
            const x = evaluateRule(m, r, 0);
            const saved = ref.fightTicks - x.fightTicks;
            const extraPts = x.totalPts - ref.totalPts;
            const tPerPt = saved / extraPts;
            console.log(
                `${m.name.padEnd(14)} ${r.label.padEnd(30)} saved=${saved.toFixed(2)}t/k extraPts=${extraPts.toFixed(2)}/k ` +
                `=> ${tPerPt.toFixed(2)} t/pt => break-even trip = ${Math.round(tPerPt * USABLE_PRAYER_PER_TRIP)}t`,
            );
        }
    }

    console.log('\n--- Lever 3b: Non-weapon wearable items with strengthbonus > 0 in server configs ---');
    const gear = scanNonWeaponStrengthGear();
    for (const g of gear) {
        console.log(`  ${g.slot.padEnd(6)} +${g.str} str  ${g.name.padEnd(20)} (${g.file}:${g.line})`);
    }

    console.log('\n--- Lever 3c: Super potions at Herblore 47 (solo Iron Man) ---');
    console.log('  Super strength (3dose2strength): requires Herblore 55 (brew_potion.struct:116-122) for brewing.');
    const iritRate = (35 / 128) * (8 / 128); // chaos_druid.rs2:24-25 * shared_droptables.rs2:22-23
    const killsPerIrit = 1 / iritRate;
    const dosesNeeded = Math.ceil(24_000 / 1_300); // ~19 doses at 1,300t/dose (SLAYER_BOOST_REDRINK_DELTA=6, -1/100t)
    const iritsNeeded = Math.ceil(dosesNeeded / 3); // 7 three-dose potions
    const druidTicksPerKill = 12; // 20 HP Chaos druid (~2 swings = 8t + 4t death/pickup)
    const gatherTicks = Math.round(iritsNeeded * killsPerIrit * druidTicksPerKill + 250);
    console.log(
        `  Super attack (3dose2attack): requires Herblore 45 (brew_potion.struct:91-97) => ALLOWED at 47. ` +
        `Needs ~${dosesNeeded} doses (${iritsNeeded} irits). Chaos druid irit rate = 35/128 * 8/128 = ${(iritRate * 100).toFixed(2)}% ` +
        `(${killsPerIrit.toFixed(1)} kills/irit => ~${gatherTicks}t to farm+brew under the assumed travel and kill times).`,
    );

    console.log('\n--- Lever 3d: Chaeldar vs Duradel at Slayer 89 (slayer_master_tasks.dbrow + slayer_task.rs2) ---');
    for (const [label, closed] of [
        ['Standard (no Horror/dagannoth)', new Set(['dagannoth'])],
        ['All quests open', new Set<string>()],
    ] as const) {
        console.log(`  [${label}]`);
        const res = evaluateMasters(89, closed);
        for (const m of ['chaeldar', 'duradel', 'vannaka'] as const) {
            const r = res[m]!;
            console.log(
                `    ${m.padEnd(9)} skip=${(r.skipProb * 100).toFixed(1)}% xp/t=${r.xpPerTick.toFixed(2)} ` +
                `${STAGE_XP} XP=${Math.round(r.stageTicks)}t | ${r.topTasks.slice(0, 7).join(', ')}`,
            );
        }
        const diff = Math.round(res.duradel!.stageTicks - res.chaeldar!.stageTicks);
        console.log(`    Duradel minus Chaeldar, excluding quest time: ${diff} ticks`);
    }

    // Compare a protection reserve with the boost budget for tasks of 55 to 85 kills.
    console.log('\n--- Implemented prayer rule (slayerBoostPlan + firstSwing) vs reserve slayerProtectNeed (tasks 55..85, Prayer 81, 200t altar, 10t Chaeldar top-up) ---');
    const simImplemented = (m: MonsterSpec, gearSpec: typeof BASE_GEAR, mode: 'reserve' | 'budget') => {
        const res = 60 + 2 * gearSpec.prayerBonus;
        const D = combatStat(combatEffectiveStat(m.defence, 100) + 9, m.slashDefence);
        const p0 = meleeHitChance(combatStat(combatEffectiveStat(99, 100) + 8, gearSpec.slashAttack), D);
        const p15 = meleeHitChance(combatStat(combatEffectiveStat(99, 115) + 8, gearSpec.slashAttack), D);
        const m0 = combatMaxHit(combatStat(combatEffectiveStat(99, 100) + 11, gearSpec.strengthBonus));
        const m10 = combatMaxHit(combatStat(combatEffectiveStat(99, 110) + 11, gearSpec.strengthBonus));
        const m15 = combatMaxHit(combatStat(combatEffectiveStat(99, 115) + 11, gearSpec.strengthBonus));
        const sw0 = expectedSwingsToKill(m.hp, p0, m0);
        const sw10 = expectedSwingsToKill(m.hp, p0, m10);
        const sw15 = expectedSwingsToKill(m.hp, p0, m15);
        const swBoth = expectedSwingsToKill(m.hp, p15, m15);
        const sw15Miss1 = 1 + expectedSwingsToKill(Math.max(1, Math.round(m.hp - p0 * m0 / 2)), p0, m15);
        const superhumanGear = gearSpec.strengthBonus >= 76;
        let sumFight = 0, sumTot = 0, sumTrips = 0, sumBoostSw = 0, sumSw = 0, sumKills = 0;
        const killModel = 4 + m.hp / 2.6;
        for (let kills = 55; kills <= 85; kills++) {
            let pts = PRAYER_BASE, protTicks = 0, trips = 0;
            const mand = slayerMandatoryAltarTrips(killModel, kills, true, PRAYER_BASE, m.attackRate, gearSpec.prayerBonus);
            const superCommitted = superhumanGear && slayerSuperhumanTaskPays(killModel, kills, WEAPON_SPEED, true, PRAYER_BASE, m.attackRate, gearSpec.prayerBonus);
            for (let k = 0; k < kills; k++) {
                const left = kills - k;
                let ult = false, ir = false, sup = false;
                if (mode === 'reserve') {
                    ult = pts > slayerProtectNeed(killModel, left, true, { onTicks: protTicks, kills: k });
                } else {
                    const plan = slayerBoostPlan({
                        points: pts, basePrayer: PRAYER_BASE, left, killTicks: killModel, weaponSpeed: WEAPON_SPEED,
                        pulsed: true, npcAttackRate: m.attackRate, potionDoses: 0,
                        seen: { onTicks: protTicks, kills: k }, mandatoryTripsLeft: Math.max(0, mand - trips),
                        prayerBonus: gearSpec.prayerBonus, superhumanCommitted: superCommitted,
                    });
                    ult = plan.ultimate; ir = plan.reflexes; sup = plan.superhuman;
                }
                const sw = ult && ir ? swBoth : ult ? (mode === 'reserve' ? sw15Miss1 : sw15) : sup ? sw10 : sw0;
                const ft = sw * WEAPON_SPEED;
                const pOn = ft / m.attackRate;
                const bSw = ult || sup ? (mode === 'reserve' ? Math.max(0, sw - 1) : sw) : 0;
                const bDrain = (ult ? 12 : sup ? 6 : 0) + (ir ? 12 : 0);
                pts -= pOn * (12 / res) + bSw * (bDrain / res);
                protTicks += pOn;
                sumFight += ft;
                sumSw += sw;
                sumBoostSw += bSw;
                if (pts < 8 && k < kills - 1) { trips++; pts = PRAYER_BASE; }
            }
            const topUp = PRAYER_BASE - pts >= 20 ? 10 : 0;
            sumTrips += trips;
            sumTot += trips * ALTAR_TRIP_TICKS + topUp;
            sumKills += kills;
        }
        const totalAll = sumFight + sumTot;
        return {
            stageTicks: (totalAll / (sumKills * m.hp * 10)) * STAGE_XP,
            tripsPerTask: sumTrips / 31,
            boostPct: (sumBoostSw / sumSw) * 100,
        };
    };
    for (const [gName, gSpec] of [['Beads', BASE_GEAR], ['Str Ammy', STR_AMMY_GEAR]] as const) {
        for (const m of MONSTERS) {
            const oldR = simImplemented(m, gSpec, 'reserve');
            const newR = simImplemented(m, gSpec, 'budget');
            const saved = Math.round(oldR.stageTicks - newR.stageTicks);
            console.log(
                `  ${gName.padEnd(9)} ${m.name.padEnd(14)} reserve=${Math.round(oldR.stageTicks)}t (trips=${oldR.tripsPerTask.toFixed(2)}, boost=${oldR.boostPct.toFixed(1)}%)` +
                ` -> budget=${Math.round(newR.stageTicks)}t (trips=${newR.tripsPerTask.toFixed(2)}, boost=${newR.boostPct.toFixed(1)}%) => ${saved >= 0 ? '+' : ''}${saved}t saved`,
            );
        }
    }
}
