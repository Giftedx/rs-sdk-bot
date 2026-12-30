// Horror from the Deep from preset quest_horror (beside Larrissa outside the lighthouse; every skill 99; the rune set
// worn; planks, nails, hammer, swamp tar, molten glass, tinderbox, a bronze dagger, a bronze arrow, wave runes and 12
// sharks from a helper). Reward: 2 QP, 4,662 XP each in Magic, Strength and Ranged before 25x
// (quests/quest_horror/scripts/quest_horror.rs2:485-497).
// %horrorquest (varp 351 bits 0-10, quest_horror.constant): Larrissa 1 (horror_girlfriend.rs2:81-85); the door with
// the key and both bridge halves 2 (quest_horror.rs2:21-36); the light repaired 4 (:265-289); the junior Dagannoth
// dead 5 (horror_dagannoth.rs2:15-36); the mother dead completes it (:216-227). Stage 3 is never set.
// Every jump and bridge crossing is stat_random(agility, 5, 255) (basalt_rocks.rs2, quest_horror.rs2:101): at
// Agility 99 the value is 256, above every roll (engine PlayerOps.ts STAT_RANDOM), so no jump fails.
// HD_FROM=<stage> starts at a debug preset (packages/practice/src/presets-long.ts).
import { openQuest } from './quest-lib';
import { OWN_NPCS } from '../../packages/workers/src/quest/helpers';
import { mealIds } from '../../packages/core/src/meals';
import { componentId } from '../../packages/core/src/logout';
import { protectSessionPrayer } from '../../packages/core/src/prayer-guard';
import {
    barbarianOutpost,
    basaltJumpWaitTicks,
    createJuniorCutsceneGate,
    createJuniorFight,
    HORROR_BASALT_NORTH,
    HORROR_BASALT_SOUTH,
    horrorBridgeGapCrossed,
    horrorDoorEntered,
    horrorTorchTarred,
    juniorDefeated,
    motherTarget,
    type BasaltRockStep,
} from '../../packages/workers/src/quest/horror';

const ITEM = { plank: 960, nails: 1539, key: 3848, tar: 1939, glass: 1775, tinder: 590, dagger: 1205, arrow: 882, fire: 554, water: 555, air: 556, earth: 557 };
const LARRISSA = { x: 2508, z: 3635 };
const GUNNJORN = { x: 2540, z: 3548 };
const PIPE = { id: 2287, x: 2552, z: 3559 };              // barbarian_obstacle_pipe
const DOOR = { id: 4577, x: 2509, z: 3636 };              // horror_lighthouse_doorway (39_56 copy)
const BRIDGE_L = { id: 4615, x: 2596, z: 3608 };
const BRIDGE_R = { id: 4616, x: 2598, z: 3608 };
const SOUTH = HORROR_BASALT_SOUTH;
const NORTH = HORROR_BASALT_NORTH;
// Lighthouse, 38_71 copy before the repair (quest_horror.rs2:186-212).
const STAIRS_BASE = { id: 4568, x: 2442, z: 4600 };
const STAIRS_MID = { id: 4569, x: 2442, z: 4600 };
const STAIRS_TOP = { id: 4570, x: 2506, z: 3641 };       // 39_56 copy, where the repair teleports the bot
const COG = { id: 4588, x: 2443, z: 4599 };
const LADDER = { id: 4383, x: 2445, z: 4604 };
// Basement (39_72, level 1) and cavern (level 0).
const WALL_MID = { id: 4543, x: 2514, z: 4627 };
const WALL_OPEN = { id: 4545, x: 2516, z: 4627 };
const LADDER2 = { id: 4485, x: 2515, z: 4630 };
const JOSSIK = { x: 2518, z: 4633 };
const NPC = { junior: 1347, air: 1351, water: 1352, fire: 1353, earth: 1354, ranged: 1355, melee: 1356 };
const MOTHER_SPELLS: Record<number, readonly { comp: string; level: number; runes: readonly [number, number][] }[]> = {
    [NPC.air]: [
        { comp: 'magic:wind_wave', level: 62, runes: [[565, 1], [556, 5]] },
        { comp: 'magic:wind_blast', level: 41, runes: [[560, 1], [556, 3]] },
        { comp: 'magic:wind_bolt', level: 17, runes: [[562, 1], [556, 2]] },
        { comp: 'magic:wind_strike', level: 1, runes: [[558, 1], [556, 1]] },
    ],
    [NPC.water]: [
        { comp: 'magic:water_wave', level: 65, runes: [[565, 1], [555, 7], [556, 5]] },
        { comp: 'magic:water_blast', level: 47, runes: [[560, 1], [555, 3], [556, 3]] },
        { comp: 'magic:water_bolt', level: 23, runes: [[562, 1], [555, 2], [556, 2]] },
        { comp: 'magic:water_strike', level: 5, runes: [[558, 1], [555, 1], [556, 1]] },
    ],
    [NPC.earth]: [
        { comp: 'magic:earth_wave', level: 70, runes: [[565, 1], [557, 7], [556, 5]] },
        { comp: 'magic:earth_blast', level: 53, runes: [[560, 1], [557, 4], [556, 3]] },
        { comp: 'magic:earth_bolt', level: 29, runes: [[562, 1], [557, 3], [556, 2]] },
        { comp: 'magic:earth_strike', level: 9, runes: [[558, 1], [557, 2], [556, 1]] },
    ],
    [NPC.fire]: [
        { comp: 'magic:fire_wave', level: 75, runes: [[565, 1], [554, 7], [556, 5]] },
        { comp: 'magic:fire_blast', level: 59, runes: [[560, 1], [554, 5], [556, 4]] },
        { comp: 'magic:fire_bolt', level: 35, runes: [[562, 1], [554, 4], [556, 3]] },
        { comp: 'magic:fire_strike', level: 13, runes: [[558, 1], [554, 3], [556, 2]] },
    ],
};
const PROTECT_MISSILES = 13;

const STAGES = ['start', 'key', 'in', 'cave', 'fight', 'mother'] as const;
// The Hitpoints before Jossik calls the daughter, because no step before the Mother's death leaves the cave.
const FIGHT_START_HP = 75;
const q = await openQuest({ cap: 6000, eatAt: 50, food: [...mealIds()], burst: true });
const FROM = q.stageName('HD_FROM', STAGES);
const from = (s: (typeof STAGES)[number]) => STAGES.indexOf(FROM) <= STAGES.indexOf(s);
try {
    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete/i) > 0) questDone = true; });
    const x = () => q.pos()?.worldX ?? 0;
    const z = () => q.pos()?.worldZ ?? 0;
    const lvl = () => q.pos()?.level ?? 0;
    const closeDlg = async () => { if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 12); };
    const loc = (l: { id: number; x: number; z: number }) => q.findLoc((k: any) => k.id === l.id && k.x === l.x && k.z === l.z) ?? l;
    // The capped message buffer: compare ticks, not counts.
    const msgSince = (re: RegExp, t0: number) => (q.st()?.gameMessages ?? []).some((m: any) => m.tick >= t0 && re.test(m.text));
    // A click sent while the last jump's forcemove still runs is lost (trial 6: 13 idle ticks at 2518,3610 with a 14-tick
    // retry), so the jump and stair steps retry every 6 ticks.
    const jump = async (label: string, list: readonly BasaltRockStep[]) => {
        const sweptBack = (i: number) =>
            i > 0 && (label === 'rocks north' ? z() <= 3595 : z() >= 3619);
        for (let i = 0, slips = 0; i < list.length; ) {
            const [id, lx, lz, landed] = list[i]!;
            const sweep0 = q.msgCount(/tide sweeps you back/i);
            for (let k = 0; k < 6 && !landed(x(), z()); k++) {
                await q.guard(`${label} ${lx},${lz}`);
                if (q.msgCount(/tide sweeps you back/i) > sweep0 || sweptBack(i)) break;
                if ((q.st() as any)?.player?.delayed) {
                    await q.waitUntil(() => !(q.st() as any)?.player?.delayed || landed(x(), z()), 8);
                    if (landed(x(), z())) break;
                }
                await q.opLoc(loc({ id, x: lx, z: lz }), 1);
                await q.waitUntil(
                    () => landed(x(), z()) || q.msgCount(/tide sweeps you back/i) > sweep0 || sweptBack(i),
                    basaltJumpWaitTicks({ x: x(), z: z() }, { x: lx, z: lz }),
                );
            }
            if (landed(x(), z())) {
                i++;
                continue;
            }
            if ((q.msgCount(/tide sweeps you back/i) > sweep0 || sweptBack(i)) && ++slips <= 8) {
                i = 0;
                continue;
            }
            await q.fail(`step ${label} ${lx},${lz}`);
        }
    };
    const useOn = async (label: string, item: number, l: { id: number; x: number; z: number }, ok: () => boolean) => {
        await q.step(label, () => q.useOnLoc(item, loc(l)), ok, 10, 3);
        await closeDlg();
    };
    // Debug trial f2: 3 toggles 3 ticks apart while the junior arrived (its spawn queue holds p_delay) changed nothing.
    const prayer = async (on: boolean) => {
        if (q.prayerGuardOn()) return;
        const active = () => !!(q.st() as any)?.prayers?.activePrayers?.[PROTECT_MISSILES];
        if (active() === on) return;
        await q.waitUntil(() => !q.dialogOpen(), 6);
        await q.step(`protect missiles ${on}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: PROTECT_MISSILES, reason: 'SDK' }), () => active() === on, 6, 4);
    };

    if (from('start')) {
        // 1. Larrissa: "With what?", "But how can I help?", "Okay, I'll help!" sets 1 (horror_girlfriend.rs2:81-123).
        await q.talk('larrissa', /^larrissa$/i, [/^with what/i, /but how can i help/i, /okay, i'll help/i, /i'll see what i can do/i], () => q.sawText(/thank you so much! i know my darling/i), LARRISSA, 60);
        q.milestone(1);
    }
    // A run that goes on at stage 1 stands at or in the outpost without the key, and beside the lighthouse with it (resume.ts horrorStart).
    if (from('key') && !q.has(ITEM.key)) {
        // 2. South over the rocks to Gunnjorn, inside the Barbarian agility course: he gives the key
        // (areas/area_barbarian_outpost/scripts/gunnjorn.rs2:1-28). The obstacle pipe (2552,3559) is the only way in
        // (trial 2: no path to him); a squeeze moves 3 tiles each way (skill_agility/scripts/barbarian_course.rs2:125-147).
        // Proof attempt 2 went to the bridge first, then round by the Rellekka shore: about 350 ticks from the bridge to the key.
        if (FROM === 'start') await jump('rocks south', SOUTH);
        // The planned walk ends east of the pipe; a client-routed click reaches the north stand (barbarian_course.rs2:125-147).
        // The pipe's north stand is in the yard east of the outpost gate (2545,3569), so the bot goes out through the gate.
        const gate = async (label: string, through: () => boolean) => {
            await q.step(label, () => { const g = q.findLoc((l: any) => l.x === 2545 && l.z === 3569) ?? { id: 2116, x: 2545, z: 3569 }; return q.opLoc(g, 1); }, through, 8, 5);
        };
        const place = () => barbarianOutpost({ x: x(), z: z(), level: lvl() });
        if (!place()) {
            await q.walk('to outpost gate', [{ x: 2544, z: 3569, tol: 1 }]);
            await gate('gate out', () => (q.pos()?.worldX ?? 0) >= 2546);
        }
        if (place() !== 'course') {
            await q.dash('pipe stand', PIPE.x, PIPE.z + 2, 0, 16);
            await q.step('pipe in', () => q.opLoc(loc(PIPE), 1), () => z() <= PIPE.z - 1, 14, 4);
        }
        if (!q.has(ITEM.key) && q.inv().length >= 28) {
            if (q.has(1925)) {
                await q.step('drop bucket', () => {
                    const b = q.inv().find((i: any) => i.id === 1925);
                    return b ? q.s.direct({ type: 'dropItem', slot: b.slot, reason: 'SDK' }) : Promise.resolve();
                }, () => !q.has(1925) || q.inv().length < 28, 4, 4);
            }
            if (q.inv().length >= 28) {
                await q.step('free slot', () => q.s.bot.eatFood(), () => q.inv().length < 28, 5, 4);
            }
        }
        await q.talk('gunnjorn', /^gunnjorn$/i, [], () => q.has(ITEM.key), GUNNJORN, 40);
        await q.walk('to pipe back', [{ x: PIPE.x, z: PIPE.z - 1, tol: 1 }]);
        await q.step('pipe out', () => q.opLoc(loc(PIPE), 1), () => z() >= PIPE.z + 2, 14, 4);
        await q.dash('gate yard', 2546, 3569, 1, 16);
        await gate('gate in', () => (q.pos()?.worldX ?? 9999) <= 2545);
        q.milestone('key');
        await q.walk('to rocks', [{ x: 2522, z: 3594, tol: 1 }]);
        await jump('rocks north', NORTH);
    }
    if (from('key')) {
        // 3. East along the causeway to the bridge (the lighthouse side reaches its west half only, the shore its east
        // half only; trial 1): a plank, 4 nails and the hammer on each half. Cross jumps the gap to 2599; with both
        // halves fixed Cross walks back over it (quest_horror.rs2:62-167).
        // No plank: both halves stand. A new kit after a lost one can have a plank too many. The server then says that the
        // half stands, and only the open page counts, because the west half can say it before the east half.
        const stands = () => { const d = q.s.sdk.getDialog() as any; return !!d?.isOpen && /already fixed this half/i.test([d.text ?? '', ...(d.allComponents ?? []).map((c: any) => c.text ?? '')].join(' ')); };
        if (q.has(ITEM.plank)) {
            await q.walk('to bridge', [{ x: BRIDGE_L.x - 1, z: BRIDGE_L.z, tol: 0 }]);
            await useOn('plank west', ITEM.plank, BRIDGE_L, () => q.cnt(ITEM.plank) === 1 || q.sawText(/half a makeshift walkway/i) || stands());
            if (x() < 2598) {
                const agiXp = () => q.st()?.skills?.find((k: any) => k.name === 'Agility')?.experience ?? 0;
                const agiXp0 = agiXp();
                await q.step('cross gap', () => q.opLoc(loc(BRIDGE_L), 1), () => horrorBridgeGapCrossed(x(), agiXp(), agiXp0), 14, 3);
            }
            await useOn('plank east', ITEM.plank, BRIDGE_R, () => !q.has(ITEM.plank) || q.sawText(/now made a makeshift walkway/i) || stands());
            await q.step('bridge back', () => q.opLoc(loc(BRIDGE_R), 1), () => x() <= 2595, 14, 3);
        }
        q.milestone('bridge');
        // 4. The key unlocks the door; the next click enters the 38_71 copy (2, quest_horror.rs2:1-58).
        await q.walk('to door', [{ x: DOOR.x, z: DOOR.z - 1, tol: 0 }]);
        // The door takes the key, and Gunnjorn gives no second one: a planned stop waits until the account is inside.
        const doorway = await q.holdStop({ calm: true });
        try {
            await q.step('unlock door', () => q.opLoc(loc(DOOR), 1), () => !q.has(ITEM.key), 10, 3);
            await q.step('enter lighthouse', () => q.opLoc(loc(DOOR), 1), () => horrorDoorEntered(z()), 10, 4);
        } finally { doorway.release(); }
        q.milestone(2);
    }
    if (FROM !== 'start' && FROM !== 'key' && z() < 4000) {
        await q.walk('to door', [{ x: DOOR.x, z: DOOR.z - 1, tol: 0 }]);
        await q.step('enter lighthouse', () => q.opLoc(loc(DOOR), 1), () => horrorDoorEntered(z()), 10, 4);
        if (FROM === 'cave' || FROM === 'fight' || FROM === 'mother') {
            await q.step('basement ladder', () => q.opLoc(loc(LADDER), 1), () => lvl() === 1 && x() > 2500, 12, 4);
        }
        if (FROM === 'fight' || FROM === 'mother') {
            await q.walk('to open wall', [{ x: WALL_OPEN.x, z: WALL_OPEN.z - 1, tol: 0 }]);
            await q.step('open wall', () => q.opLoc(loc(WALL_OPEN), 1), () => z() >= WALL_OPEN.z, 10, 4);
            await q.step('cavern ladder', () => q.opLoc(loc(LADDER2), 1), () => lvl() === 0, 12, 4);
        }
    }
    if (from('in')) {
        // 5. Up the spiral stairs to the light: swamp tar, tinderbox, molten glass on the mechanism sets 4 and moves
        // the bot to the 39_56 copy (quest_horror.rs2:186-212, 245-289).
        await q.step('stairs up 1', () => q.opLoc(loc(STAIRS_BASE), 1), () => lvl() === 1, 6, 6);
        await q.step('stairs up 2', () => q.opLoc(loc(STAIRS_MID), 2), () => lvl() === 2, 6, 6);
        const t2 = q.s.tick();
        await useOn('tar', ITEM.tar, COG, () => horrorTorchTarred(q.has(ITEM.tar), q.st()?.gameMessages ?? [], t2));
        await useOn('light', ITEM.tinder, COG, () => msgSince(/light the torch|already lit/i, t2));
        await useOn('glass', ITEM.glass, COG, () => !q.has(ITEM.glass) && z() < 4000);
        q.milestone(4);
        // 6. Down: the top stairs go back to the 38_71 copy (level 1), then down and the iron ladder to the basement.
        await q.step('stairs down 1', () => q.opLoc(loc(STAIRS_TOP), 1), () => lvl() === 1 && z() > 4500, 6, 6);
        await q.step('stairs down 2', () => q.opLoc(loc(STAIRS_MID), 3), () => lvl() === 0, 6, 6);
        await q.step('basement ladder', () => q.opLoc(loc(LADDER), 1), () => lvl() === 1 && x() > 2500, 12, 4);
    }
    if (from('cave')) {
        // 7. The strange wall: a fire, water, earth and air rune, a dagger and an arrow, each confirmed with "Yes"
        // (quest_horror.rs2:332-427); the east part then opens from the south (:307-320); the ladder down.
        await q.walk('to wall', [{ x: WALL_MID.x, z: WALL_MID.z - 1, tol: 0 }]);
        for (const [name, id] of [['fire', ITEM.fire], ['water', ITEM.water], ['earth', ITEM.earth], ['air', ITEM.air], ['dagger', ITEM.dagger], ['arrow', ITEM.arrow]] as const) {
            const t3 = q.s.tick();
            // Count the item: the previous item's message can land on this tick, and it would skip this slot.
            const n0 = q.cnt(id);
            // An item that the pack does not hold went into the wall before a stop.
            if (!n0) continue;
            const placed = () => q.cnt(id) < n0 || msgSince(/no space to put/i, t3 + 1);
            for (let i = 0; i < 3 && !placed(); i++) {
                await q.guard(`wall ${name}`);
                await q.useOnLoc(id, loc(WALL_MID));
                await q.converse([/yes/i], placed, 12);
            }
            if (!placed()) await q.fail(`wall ${name}`);
            await q.waitUntil(() => !q.dialogOpen(), 3);
        }
        q.milestone('wall');
        await q.walk('to open wall', [{ x: WALL_OPEN.x, z: WALL_OPEN.z - 1, tol: 0 }]);
        await q.step('open wall', () => q.opLoc(loc(WALL_OPEN), 1), () => z() >= WALL_OPEN.z, 10, 4);
        await q.step('cavern ladder', () => q.opLoc(loc(LADDER2), 1), () => lvl() === 0, 12, 4);
    }
    if (from('mother')) {
        // 8. Jossik's talk at 4 ends by calling a junior Dagannoth (horror_lighthousekeeper.rs2:1-18, 258-301); its death
        // sets 5 and calls the mother (horror_dagannoth.rs2:15-36, 230-256).
        const junior = q.ownNpc(OWN_NPCS.dagannothJunior), mother = q.ownNpc(OWN_NPCS.dagannothMother);
        let motherProt: { release(): void } | null = null;
        let motherProtIdx = -1, steady = false;
        const releaseMotherProt = () => {
            motherProt?.release();
            motherProt = null;
            motherProtIdx = -1;
        };
        const setMotherProt = (idx: number, entry = false) => {
            if (!q.prayerGuardOn()) return;
            const prayerLvl = q.s.sdk.getSkill('Prayer')?.baseLevel ?? 1;
            const picked = idx === 14 && prayerLvl >= 43 ? 14 : prayerLvl >= 40 ? 13 : -1;
            if (picked < 0 || (picked === motherProtIdx && entry === steady)) return;
            releaseMotherProt();
            motherProt = protectSessionPrayer(q.s.sdk, picked, entry ? 'steady' : undefined);
            motherProtIdx = picked;
            steady = entry;
        };
        // The cavern has no way out that the logout step knows, and the mother reaches each tile of it. So a planned stop
        // waits for the end of the fight (packages/core/src/stop-hold.ts).
        let fight: Awaited<ReturnType<typeof q.holdStop>> | undefined;
        try {
            if (FROM !== 'mother') {
                await q.feedTo(FIGHT_START_HP, 'mother');
                fight = await q.holdStop({ closed: true });
                setMotherProt(14);
                junior.wake();
                await q.talk('jossik', /^jossik$/i, [], () => q.sawText(/back any minute now/i), JOSSIK, 80);
                await q.waitUntil(() => !!junior.find(), 12);
                if (!junior.find()) { console.log(`NPCS ${JSON.stringify((q.st()?.nearbyNpcs ?? []).map((n: any) => [n.id, n.name, n.x, n.z]))}`); await q.fail('no junior'); }
                // The guard covers junior's melee and the mother's double missiles.
                if (!q.prayerGuardOn()) await prayer(true);
                const attackLvl = q.s.sdk.getSkill('Attack')?.baseLevel ?? q.s.sdk.getSkill('Attack')?.level ?? 1;
                const strengthLvl = q.s.sdk.getSkill('Strength')?.baseLevel ?? q.s.sdk.getSkill('Strength')?.level ?? 1;
                const magicLvl = q.s.sdk.getSkill('Magic')?.baseLevel ?? q.s.sdk.getSkill('Magic')?.level ?? 1;
                // A worn or packed elemental staff stands in for its runes (q.castsWith); q.wieldCastStaff wields it.
                const JR_BLAST = [[554, 5], [556, 4]] as const, JR_BOLT = [[554, 4], [556, 3]] as const;
                const jrSpell = () => {
                    if (attackLvl >= 60 && strengthLvl >= 60) return undefined;
                    if (magicLvl >= 59 && (q.cnt(560) > 20) && q.castsWith(JR_BLAST)) return { comp: 'magic:fire_blast', runes: JR_BLAST };
                    if (magicLvl >= 35 && q.cnt(562) > 25 && q.castsWith(JR_BOLT)) return { comp: 'magic:fire_bolt', runes: JR_BOLT };
                    return undefined;
                };
                const jrCutscene = createJuniorCutsceneGate(), jrOver = createJuniorFight();
                let jrAtkAt = -10;
                for (let k = 0; k < 360 && !jrOver(junior.find(), q.st()); k++) {
                    await q.guard('junior');
                    const n = junior.find();
                    const jrReady = jrCutscene.ready(n, q.T());
                    if (juniorDefeated(n, q.st())) {
                        setMotherProt(13, true);
                    } else if (n && jrReady) {
                        const spell = jrSpell();
                        const inCombat = q.fighting(n);
                        if (spell && q.T() - jrAtkAt >= 5) {
                            jrAtkAt = q.T();
                            if (await q.wieldCastStaff(spell.runes)) await q.s.direct({ type: 'spellOnNpc', npcIndex: n.index, spellComponent: componentId(spell.comp), reason: 'SDK' });
                        } else if (!spell && (!inCombat || q.T() - jrAtkAt >= 5)) {
                            jrAtkAt = q.T();
                            await q.wieldWeaponBack();
                            await q.attack(n);
                        }
                    }
                    await q.waitTicks(1);
                }
                if (junior.find()) await q.fail('junior alive');
                q.milestone(5);
                setMotherProt(13, true);
                mother.wake();
                // She arrives a few ticks after the junior's death dialog (spawn_dagmother: p_delay 0, 1, 1, 1).
                await q.converse([], () => !!mother.find() && !q.dialogOpen(), 60);
            } else {
                fight = await q.holdStop({ closed: true });
                setMotherProt(13, true);
                if (!mother.find()) {
                    await q.feedTo(FIGHT_START_HP, 'mother');
                    await q.talk('jossik', /^jossik$/i, [], () => q.sawText(/one of its babies|not the creature/i) || !!mother.find(), JOSSIK, 80);
                    await q.converse([], () => !!mother.find() && !q.dialogOpen(), 60);
                }
                if (!q.prayerGuardOn()) await prayer(true);
            }
            // 9. The mother changes form every 30 ticks (air, water, melee, earth, fire, ranged); each form takes only its
            // own style (npc_combat.rs2:402-437).
            let lastCast = -10, lastKite = -10, kiteIdx = -1, casts = 0, absent = 0, recalls = 0;
            const KITE_PTS = [{ x: 2515, z: 4636 }, { x: 2526, z: 4636 }, { x: 2528, z: 4651 }, { x: 2515, z: 4651 }];
            const motherSpell = (id: number) => {
                const magic = q.s.sdk.getSkill('Magic')?.baseLevel ?? q.s.sdk.getSkill('Magic')?.level ?? 1;
                return (MOTHER_SPELLS[id] ?? []).find(s => magic >= s.level && q.castsWith(s.runes));
            };
            const minSegDist = (ax: number, az: number, bx: number, bz: number, px: number, pz: number) => {
                let best = Infinity;
                for (let step = 1; step <= 20; step++) {
                    const t = step / 20;
                    const sx = ax + (bx - ax) * t;
                    const sz = az + (bz - az) * t;
                    const d = Math.max(Math.abs(sx - px), Math.abs(sz - pz));
                    if (d < best) best = d;
                }
                return best;
            };
            let kitePickedAt = -10;
            for (let k = 0; k < 900 && !questDone; k++) {
                await q.guard('mother');
                if (q.dialogOpen()) { await closeDlg(); continue; }
                const n: any = mother.find();
                if (!n) {
                    await q.waitTicks(1);
                    if (++absent < 15 || questDone) continue;
                    if (++recalls > 3) break;
                    console.log(`WARN mother absent; Jossik again at ${q.T()}`);
                    const j = q.npc(/^jossik$/i);
                    mother.wake();
                    if (j) await q.talkTo(j);
                    await q.waitUntil(() => q.dialogOpen(), 10);
                    await q.converse([], () => !q.dialogOpen(), 40);
                    absent = 0;
                    continue;
                }
                absent = 0;
                const target = motherTarget(n, q.st());
                if (!target) { await q.waitTicks(1); continue; }
                const { mx, mz, edgeDist, protection } = target;
                const distToMother = Math.max(Math.abs(x() - mx), Math.abs(z() - mz));
                setMotherProt(protection);
                const scoreCorner = (idx: number) => {
                    const pt = KITE_PTS[idx]!;
                    const dx = pt.x - x(), dz = pt.z - z();
                    const mxDx = mx - x(), mzDz = mz - z();
                    const lenP = Math.hypot(dx, dz) || 1;
                    const lenM = Math.hypot(mxDx, mzDz) || 1;
                    const cos = (dx * mxDx + dz * mzDz) / (lenP * lenM);
                    return minSegDist(x(), z(), pt.x, pt.z, mx, mz) - 2 * cos;
                };
                const pickBestCorner = (exclude?: number) => {
                    const candidates = [0, 1, 2, 3].filter(i => i !== exclude && Math.max(Math.abs(KITE_PTS[i]!.x - x()), Math.abs(KITE_PTS[i]!.z - z())) > 2);
                    const pool = candidates.length > 0 ? candidates : [0, 1, 2, 3].filter(i => i !== exclude);
                    return pool.sort((a, b) => scoreCorner(b) - scoreCorner(a))[0]!;
                };
                if (kiteIdx >= 0) {
                    const kt = KITE_PTS[kiteIdx]!;
                    const atCorner = Math.max(Math.abs(x() - kt.x), Math.abs(z() - kt.z)) <= 1;
                    const cornerThreat = q.T() - kitePickedAt >= 2 && Math.max(Math.abs(kt.x - mx), Math.abs(kt.z - mz)) <= 4;
                    const segThreat = q.T() - kitePickedAt >= 2 && distToMother <= 6 && minSegDist(x(), z(), kt.x, kt.z, mx, mz) <= 4.2;
                    if (atCorner || cornerThreat) {
                        kiteIdx = pickBestCorner(kiteIdx);
                        kitePickedAt = q.T();
                    } else if (segThreat) {
                        const alt = pickBestCorner(kiteIdx);
                        if (scoreCorner(alt) > scoreCorner(kiteIdx) + 0.5) {
                            kiteIdx = alt;
                            kitePickedAt = q.T();
                        }
                    }
                } else {
                    kiteIdx = pickBestCorner();
                    kitePickedAt = q.T();
                }
                const spell = motherSpell(n.id);
                const inCombat = q.fighting(n);
                if (spell && q.T() - lastCast >= 5 && edgeDist >= 2) {
                    lastCast = q.T(); casts++;
                    if (await q.wieldCastStaff(spell.runes)) await q.s.direct({ type: 'spellOnNpc', npcIndex: n.index, spellComponent: componentId(spell.comp), reason: 'SDK' });
                } else if (n.id === NPC.melee) {
                    if (!inCombat || q.T() - lastCast >= 4) {
                        lastCast = q.T();
                        await q.wieldWeaponBack();
                        await q.attack(n);
                    }
                } else if (target.kite && q.T() - lastCast >= 1 && (q.T() === kitePickedAt || q.T() - lastCast === 1 || q.T() - lastKite >= 3)) {
                    lastKite = q.T();
                    const dest = KITE_PTS[kiteIdx]!;
                    await q.s.direct({ type: 'walkTo', x: dest.x, z: dest.z, running: true, reason: 'SDK' });
                }
                await q.waitTicks(1);
            }
            console.log(`MOTHER casts=${casts} ${q.T()}`);
        } finally {
            fight?.release();
            releaseMotherProt();
            // prayer-guard releases on tick when combat ends
        }
        if (!q.prayerGuardOn()) await prayer(false);
        await q.converse([], () => questDone, 20);
    }
    await q.waitUntil(() => questDone, 10);
    q.milestone(100);
    off();
    await q.end(questDone, 'qp=2');
} catch (e) { await q.fail(String(e)); }
