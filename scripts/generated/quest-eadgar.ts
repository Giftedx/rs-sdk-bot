// Eadgar's Ruse from preset quest_eadgar (beside Parroty Pete at the Ardougne zoo; every skill 99; Druidic Ritual,
// Death Plateau and Troll Stronghold done, Eadgar freed; the troll preset's worn set with climbing boots; helper items
// below). Reward: 1 QP, 11,000 Herblore XP before 25x (stat_advance 110000 in tenths; the proofs gained 275,000), the
// Trollheim teleport (quest_eadgar.rs2:592-598).
// %eadgar_quest (varp 335, quest_eadgar.constant): Sanfew 10 (area_taverly/scripts/sanfew.rs2:130-136), Burntmeat
// first 20 (eadgar_troll_chief_cook.rs2:12-62), Eadgar 30 and with the parrot 50 (quest_eadgar.rs2:31-66,69-96), the
// parrot under the rack 60 (:166-179), Eadgar 70 with the logs, grain, chickens (:181-357), the dirty robe 80 (:369-386),
// the troll potion 85 (:388-405), the parrot back 86 (:147-165), the fake man 87 (:413-436), Burntmeat 90
// (eadgar_troll_chief_cook.rs2:24-40), the storeroom door with the drawer key 100 (quest_eadgar.rs2:459-508), the
// goutweed to Sanfew (sanfew.rs2:6-7,158-160).
// The parrot: Pete's two talks set %eadgar_bits 0 and 11, pineapple chunks on vodka make alco-chunks, the chunks on the
// aviary hatch catch it; this works before the quest starts (eadgar_zoo_keeper_aviary.rs2:18-101), so the run starts here.
// Tegid gives the dirty robe only at stage 70 (eadgar_druid_washing.rs2:7-16), so Taverley is visited twice more.
// EA_FROM=<stage> starts at a debug preset (packages/practice/src/presets-long.ts).
import { trollLocationStep } from '../../packages/workers/src/quest/troll-rocks';
import { mealIds } from '../../packages/core/src/meals';
import { openQuest } from './quest-lib';
import { expandPath, sessionWalker, walkPath } from '../../packages/core/src/walk';
import { eadgarGivesAgain, storeroomLanding } from '../../packages/workers/src/quest/eadgar-store';
import { takeGiven } from '../../packages/workers/src/quest/overflow-pickup';

const SGUARDS = new Set([1142, 1143, 1144, 1145, 1146, 1147, 1148, 1149]);

const ITEM = { chunks: 2116, vodka: 2015, alco: 3270, parrot: 3266, logs: 1511, grain: 1947, chicken: 2138,
    tinderbox: 590, pestle: 233, ranarr: 99, thistle: 3262, dried: 3263, ground: 3264, potion: 3265, robe: 3267,
    fakeMan: 3268, key: 3269, goutweed: 3261, burnt: 2146 };
const PETE = { x: 2611, z: 3285 };
const HATCH = { id: 4043, x: 2611, z: 3287 };
const SANFEW = { x: 2897, z: 3426 };                         // level 1
const SANFEW_STAIRS = { id: 1738, x: 2898, z: 3428 };        // spiralstairs, level 0
const TEGID = { x: 2913, z: 3417 };
const DEATH_ROCKS_BOTTOM = { id: 3723, x: 2880, z: 3594 };
const DEATH_ROCKS_TOP = { id: 3722, x: 2880, z: 3595 };
const ROCKS_S = { id: 3748, x: 2856, z: 3612 };
const ROCKS_BACK = { id: 3748, x: 2833, z: 3628 };
const SECRET = { id: 3762, x: 2827, z: 3647 };              // troll_stronghold_entrance -> 2823,10050 level 0
const BACK_EXIT = { id: 3761, x: 2823, z: 10048 };          // troll_stronghold_exit -> 2827,3646 level 0
const L0_STAIRS = { id: 3788, x: 2852, z: 10106 };          // level 0 -> 2852,10109 level 1 (prison side)
const PRISON_DOOR = { id: 3780, x: 2848, z: 10107 };        // level 1
const L1_STAIRS_TOP = { id: 3789, x: 2852, z: 10107 };      // level 1 -> 2852,10105 level 0
const L1_STAIRS_S = { id: 3788, x: 2842, z: 10051 };        // level 1 -> 2845,10051 level 2
const L2_STAIRS_N = { id: 3789, x: 2843, z: 10108 };        // level 2 -> 2841,10108 level 1
const L1_KITCHEN_DOWN = { id: 3789, x: 2852, z: 10061 };    // level 1 -> 2852,10064 level 0 (storeroom side)
const TOP_EXIT = { id: 3774, x: 2838, z: 10090 };           // level 2 -> 2840,3690
const SH_DOOR = { id: 3771, x: 2839, z: 3689 };             // -> 2837,10090 level 2
const CAVE_IN = { id: 3759, x: 2892, z: 3672 };             // -> 2893,10074 level 2 (Eadgar freed)
const CAVE_OUT = { id: 3760, x: 2892, z: 10072 };           // level 2 -> 2893,3671
// troll_mountain_shortcut_climbingrocks2 (Agility 15, as the other troll rocks): 2887,3660 <-> 2887,3662. The way from the
// stronghold door to the cave is 117 tiles over it and 145 around it (findLongPath).
const CAVE_ROCK = { id: 3804, x: 2887, z: 3661 };
const EADGAR = { x: 2890, z: 10086 };                       // level 2
const BURNTMEAT = { x: 2844, z: 10057 };                    // level 1
const DRAWERS = { id: 3816, x: 2852, z: 10049 };            // level 1
const RACK = { id: 3821, x: 2828, z: 10096 };               // level 0
const STORE_DOOR = { id: 3810, x: 2869, z: 10085 };         // level 0, south wall
const CRATE = { id: 3822, x: 2856, z: 10074 };              // level 0

// EA_FROM names a debug stage. The quest sweep's start for a started journal (packages/workers/src/quest/resume.ts
// EADGAR_STAGES) is jN, beside Parroty Pete with %eadgar_quest N: the run teleports to Falador, goes on to the place
// where stage N continues (resumeTo below), and runs the debug block RESUME_BLOCK[N] without the steps that stage N
// shows done.
const STAGES = ['start', 'sanfew', 'leg1', 'rack1', 'items', 'robe', 'potion', 'rack2', 'fakeman', 'store',
    'j10', 'j15', 'j20', 'j30', 'j50', 'j60', 'j70', 'j71', 'j80', 'j85', 'j86', 'j87', 'j90', 'j100', 'j101'];
const RESUME_BLOCK: Readonly<Record<number, string>> = {
    10: 'leg1', 15: 'leg1', 20: 'leg1', 30: 'leg1', 50: 'rack1', 60: 'items', 70: 'robe', 71: 'items', 80: 'potion', 85: 'rack2', 86: 'rack2',
    87: 'fakeman', 90: 'fakeman', 100: 'store', 101: 'store',
};

const q = await openQuest({ cap: 7000, eatAt: 40, food: [...mealIds()], burst: true });
const START = q.stageName('EA_FROM', STAGES);
// The journal stage of a jN start, else 0; done(n): the journal shows stage n reached.
const R = START.startsWith('j') ? Number(START.slice(1)) : 0;
const done = (n: number) => R >= n;
const FROM = R ? RESUME_BLOCK[R]! : START;
const from = (s: string) => STAGES.indexOf(FROM) <= STAGES.indexOf(s);
try {
    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete/i) > 0) questDone = true; });
    const x = () => q.pos()?.worldX ?? 0;
    const z = () => q.pos()?.worldZ ?? 0;
    const lv = () => q.lvl();
    const loc = (l: { id: number; x: number; z: number }) => q.locAt(l.x, l.z) ?? q.findLoc((k: any) => k.id === l.id && Math.abs(k.x - l.x) <= 1 && Math.abs(k.z - l.z) <= 1) ?? l;
    const msgSince = (re: RegExp, t: number) => (q.st()?.gameMessages ?? []).some((m: any) => m.type === 0 && m.tick >= t && re.test(m.text));
    const closeDlg = async () => { if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 20); };
    const op = trollLocationStep(q, loc, closeDlg);
    const useLoc = async (label: string, item: number, l: { id: number; x: number; z: number }, done: () => boolean, ticks = 12) => {
        await q.step(label, async () => { if (q.dialogOpen()) await closeDlg(); return q.useOnLoc(item, loc(l)); }, done, ticks, 4);
        await closeDlg();
    };
    const useItem = async (label: string, a: number, b: number, done: () => boolean) => {
        await q.step(label, async () => { if (q.dialogOpen()) await closeDlg(); return q.useOnItem(a, b); }, done, 8, 4);
        await closeDlg();
    };
    const falador = async (dest: { x: number; z: number }) => {
        await closeDlg();
        if (q.has(563) && q.cnt(556) >= 3 && q.has(555)) {
            await q.teleport('falador teleport', 'magic:falador_teleport', 2965, 3378);
            return;
        }
        if (z() > 10070 && lv() === 2) {
            await q.walk('to cave exit', [{ x: CAVE_OUT.x + 1, z: CAVE_OUT.z + 1, tol: 1 }]);
            await op('cave exit', CAVE_OUT, () => z() < 4000);
            await q.walk('to stronghold door', [{ x: SH_DOOR.x + 2, z: SH_DOOR.z, tol: 1 }]);
            await op('stronghold door', SH_DOOR, () => z() > 10000 && lv() === 2);
            await q.walk('to l2 stairs', [{ x: L2_STAIRS_N.x, z: L2_STAIRS_N.z - 1, tol: 1 }]);
            await op('l2 stairs', L2_STAIRS_N, () => lv() === 1);
            await l1ToL0();
            await q.walk('to back exit', [{ x: BACK_EXIT.x + 1, z: BACK_EXIT.z + 1, tol: 1 }]);
            await op('back exit', BACK_EXIT, () => z() < 4000);
        } else if (lv() === 0 && z() > 10000) {
            if (!(z() < 10074 || (x() >= 2867 && z() < STORE_DOOR.z))) {
                await q.walk('to store door out', [{ x: STORE_DOOR.x, z: STORE_DOOR.z, tol: 1 }]);
                await op('store door out', STORE_DOOR, () => z() < 10074 || (x() >= 2867 && z() < STORE_DOOR.z));
            }
            await q.walk('to kitchen stairs up', [{ x: L1_KITCHEN_DOWN.x, z: L1_KITCHEN_DOWN.z + 3, tol: 1 }]);
            await q.climb('kitchen stairs up', () => q.findLoc((l: any) => /stair/i.test(l.name) && l.distance <= 6), /climb-up|^climb$/i, () => lv() === 1);
            await l1ToL0();
            await q.walk('to back exit', [{ x: BACK_EXIT.x + 1, z: BACK_EXIT.z + 1, tol: 1 }]);
            await op('back exit', BACK_EXIT, () => z() < 4000);
        }
        if (z() >= 3629) {
            await q.walk('to back rocks', [{ x: ROCKS_BACK.x, z: ROCKS_BACK.z + 1, tol: 0 }]);
            await op('back rocks', ROCKS_BACK, () => z() <= 3627);
        }
        if (z() >= 3596) {
            await withMissiles(async () => {
                if (z() >= 3613) {
                    await q.walk('to troll rocks top', [{ x: ROCKS_S.x, z: ROCKS_S.z + 1, tol: 0 }]);
                    await op('troll rocks down', ROCKS_S, () => z() <= 3611);
                }
                if (z() >= 3596) {
                    await q.walk('to death rocks top', [{ x: DEATH_ROCKS_TOP.x, z: DEATH_ROCKS_TOP.z + 1, tol: 0 }]);
                    await op('death rocks down', DEATH_ROCKS_TOP, () => z() <= 3593);
                }
            });
        }
        if (q.cheb(dest.x, dest.z) <= 220) {
            await q.walk('burthorpe to taverley', [{ x: 2898, z: 3547, tol: 3 }, { x: 2896, z: 3475, tol: 4 }, { x: dest.x, z: dest.z, tol: 2 }]);
            return;
        }
        // The Falador Teleport runes are optional (sweep-needs.ts): a strict Ironman finds the Magic Guild law runes sold
        // out. With no runes, the routed walk takes the leg.
        if (!q.has(563)) {
            await q.walk('to taverley', [{ x: dest.x, z: dest.z, tol: 2 }]);
            return;
        }
        await q.teleport('falador teleport', 'magic:falador_teleport', 2965, 3378);
    };

    // ---- Moves between the hubs ----
    // Taverley (or Falador) to the stronghold's back door (level 0, 2823,10050): the Death Plateau rocks, the troll
    // rocks south and north of the plateau path, the secret door (open after Troll Stronghold, quest_troll.rs2:105-110).
    // The thrower trolls on the plateau path (2851-2870, 3598-3600) took the bot from 99 to 40 hp in 10 ticks at seed 9,
    // and the storeroom guards then killed it. Protect from Missiles stays on for that crossing when the level allows.
    const MISSILES = 13;
    const missiles = async (on: boolean) => {
        if (q.prayerGuardOn()) return;
        const p: any = q.st()?.prayers;
        if ((q.s.sdk.getSkill('Prayer')?.level ?? 0) < 40 || !!p?.activePrayers?.[MISSILES] === on || (on && (p?.prayerPoints ?? 0) <= 0)) return;
        await q.step(`missiles ${on}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: MISSILES, reason: 'SDK' }), () => !!(q.st() as any)?.prayers?.activePrayers?.[MISSILES] === on, 3, 3);
    };
    const withMissiles = async (fn: () => Promise<void>) => {
        const p: any = q.st()?.prayers;
        const can = (q.s.sdk.getSkill('Prayer')?.level ?? 0) >= 40 && (p?.prayerPoints ?? 0) > 0;
        if (q.prayerGuardOn() && can) {
            const pm = q.protectPrayer(MISSILES, 'steady');
            try {
                await q.waitUntil(() => !!(q.st() as any)?.prayers?.activePrayers?.[MISSILES], 4);
                await fn();
            } finally {
                pm.release();
            }
            return;
        }
        await missiles(true);
        try { await fn(); } finally { await missiles(false); }
    };
    const toStronghold = async () => {
        // On before the walk to the rocks: the throwers reach the last tiles of that walk.
        await withMissiles(async () => {
            await q.walk('to death rocks', [{ x: DEATH_ROCKS_BOTTOM.x, z: DEATH_ROCKS_BOTTOM.z - 1, tol: 0 }]);
            await op('death rocks up', DEATH_ROCKS_BOTTOM, () => z() >= 3596);
            await q.walk('to troll rocks', [{ x: ROCKS_S.x, z: ROCKS_S.z - 1, tol: 0 }]);
            await op('troll rocks', ROCKS_S, () => z() >= 3613);
        });
        await q.walk('to back rocks', [{ x: ROCKS_BACK.x, z: ROCKS_BACK.z - 1, tol: 0 }]);
        await op('back rocks', ROCKS_BACK, () => z() >= 3629);
        await q.walk('to secret door', [{ x: SECRET.x, z: SECRET.z - 1, tol: 1 }]);
        await op('secret door', SECRET, () => z() > 10000);
    };
    // A jN start that ends its walk on level 0 (resumeL0) goes up from there for its first block only; every later block
    // comes from Eadgar's cave. Any climb from level 0 clears it.
    let resumeL0 = false;
    // Level 0 (back part) to level 1 west of the prison door.
    const l0ToL1 = async () => {
        resumeL0 = false;
        await q.walk('to l0 stairs', [{ x: L0_STAIRS.x, z: L0_STAIRS.z - 1, tol: 1 }]);
        await op('l0 stairs', L0_STAIRS, () => lv() === 1);
        await q.walk('to prison door in', [{ x: PRISON_DOOR.x, z: PRISON_DOOR.z, tol: 0 }]);
        await op('prison door out', PRISON_DOOR, () => x() < PRISON_DOOR.x);
    };
    // Level 1 (west part) to level 0 by the cells.
    const l1ToL0 = async () => {
        await q.walk('to prison door', [{ x: PRISON_DOOR.x - 1, z: PRISON_DOOR.z, tol: 0 }]);
        await op('prison door', PRISON_DOOR, () => x() >= PRISON_DOOR.x);
        await q.walk('to l1 stairs down', [{ x: 2852, z: 10109, tol: 0 }]);
        await op('l1 stairs down', L1_STAIRS_TOP, () => lv() === 0);
    };
    // Level 1 to the top exit on level 2 and out (2840,3690).
    const l1Out = async () => {
        if (z() > 10085) {
            await q.walk('to l1 stairs north', [{ x: 2841, z: 10108, tol: 1 }]);
            const nUp = q.findLoc((l: any) => /stair/i.test(l.name ?? '') && Math.abs(l.x - 2842) <= 2 && Math.abs(l.z - 10108) <= 2 && (l.optionsWithIndex ?? []).some((o: any) => /climb-up|^climb$/i.test(o.text)));
            if (nUp) {
                await q.climb('l1 stairs north up', () => q.findLoc((l: any) => /stair/i.test(l.name ?? '') && Math.abs(l.x - 2842) <= 2 && Math.abs(l.z - 10108) <= 2 && (l.optionsWithIndex ?? []).some((o: any) => /climb-up|^climb$/i.test(o.text))), /climb-up|^climb$/i, () => lv() === 2);
            }
        }
        if (lv() === 1) {
            await q.walk('to l1 stairs', [{ x: L1_STAIRS_S.x - 1, z: L1_STAIRS_S.z, tol: 1 }]);
            await op('l1 stairs up', L1_STAIRS_S, () => lv() === 2);
        }
        await q.walk('to top exit', [{ x: TOP_EXIT.x - 1, z: TOP_EXIT.z, tol: 0 }]);
        await op('top exit', TOP_EXIT, () => z() < 4000);
    };
    // From the stronghold door's side of the mountain over the rock to the cave's side. Does nothing by the cave.
    const overRock = async () => {
        if (z() > 4000 || x() >= 2880) return;
        await q.walk('to cave rock', [{ x: CAVE_ROCK.x, z: CAVE_ROCK.z - 1, tol: 0 }]);
        await op('cave rock up', CAVE_ROCK, () => z() > CAVE_ROCK.z);
    };
    // Outside (north of the stronghold) to Eadgar's cave, level 2.
    const toEadgar = async () => {
        await overRock();
        await q.walk('to eadgar cave', [{ x: CAVE_IN.x, z: CAVE_IN.z - 1, tol: 1 }]);
        await op('eadgar cave', CAVE_IN, () => z() > 10000 && lv() === 2);
    };
    // Eadgar's cave to level 1 of the stronghold (2841,10108).
    const eadgarToL1 = async () => {
        await q.walk('to cave exit', [{ x: CAVE_OUT.x + 1, z: CAVE_OUT.z + 1, tol: 1 }]);
        await op('cave exit', CAVE_OUT, () => z() < 4000);
        await q.walk('to cave rock top', [{ x: CAVE_ROCK.x, z: CAVE_ROCK.z + 1, tol: 0 }]);
        await op('cave rock down', CAVE_ROCK, () => z() < CAVE_ROCK.z);
        await q.walk('to stronghold door', [{ x: SH_DOOR.x + 2, z: SH_DOOR.z, tol: 1 }]);
        await op('stronghold door', SH_DOOR, () => z() > 10000 && lv() === 2);
        await q.walk('to l2 stairs', [{ x: L2_STAIRS_N.x, z: L2_STAIRS_N.z - 1, tol: 1 }]);
        await op('l2 stairs', L2_STAIRS_N, () => lv() === 1);
    };
    const eadgar = async (label: string, pats: RegExp[], ok: () => boolean) => {
        // The menu about the scarecrow, which Eadgar opens after he gives the parrot back, has no goodbye: More leads to
        // the menu that has it (quest_eadgar.rs2 eadgar_scarecrow_tree). Bench '^extra:sweep-eadgar-cave-lost-parrot'.
        const bye = [/no thanks, eadgar/i, /^more$/i];
        await q.talk(label, /^eadgar$/i, [...pats, ...bye], ok, EADGAR, 100);
        if (q.dialogOpen()) await q.converse(bye, () => !q.dialogOpen(), 20);
    };
    const toRack = async () => {
        await q.walk('to rack', [{ x: RACK.x, z: RACK.z - 1, tol: 1 }]);
    };
    // Picks the thistle by Eadgar's cave, dries it on a new fire, grinds it (eadgar_troll_thistle.rs2:1-35,
    // skill_cooking/configs/cooking_source/cooking_generic.dbrow:679-688).
    const thistle = async () => {
        await overRock();
        // The thistle moves to one of 5 spots after each pick (eadgar_troll_thistle.rs2:9-23); the bot walks the spots
        // until it sees it.
        const SPOTS = [[2887, 3675], [2883, 3670], [2891, 3676], [2902, 3674], [2892, 3686]] as const;
        for (let i = 0; i < 12 && !q.has(ITEM.thistle); i++) {
            const n = q.npc(/^thistle$/i);
            if (!n) { const [sx, sz] = SPOTS[i % SPOTS.length]!; await q.walk('to thistle', [{ x: sx, z: sz, tol: 2 }]); continue; }
            const opi = (n.optionsWithIndex ?? []).find((o: any) => /pick/i.test(o.text))?.opIndex ?? (n.optionsWithIndex ?? [])[0]?.opIndex ?? 1;
            const pick = () => q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: opi, reason: 'SDK' });
            if (!await takeGiven(q, 'thistle', pick, () => q.has(ITEM.thistle), 15)) console.log(`WARN thistle try ${i} npc ${n.x},${n.z} opts ${JSON.stringify(n.optionsWithIndex ?? [])} me ${x()},${z()} op=${JSON.stringify(q.st()?.opFeedback ?? {})}`);
        }
        if (!q.has(ITEM.thistle)) await q.fail('thistle');
        // A fire needs a tile with no loc (firemaking.rs2:133-143); most tiles by the cave hold scenery, so the bot
        // tries 2 bare tiles that a walk reaches from the cave mouth (maps/m45_57.jm2; 2895,3672 lit in trial 2, a walk
        // to the bare but closed-off 2894,3673 idled 196 ticks), the nearer first.
        let lit = false;
        const tiles = ([[2895, 3672], [2894, 3676]] as const).slice().sort((a, b) => q.cheb(a[0], a[1]) - q.cheb(b[0], b[1]));
        for (const [fx, fz] of tiles) {
            await q.walk('to fire tile', [{ x: fx, z: fz, tol: 0 }]);
            const t0 = q.s.tick();
            await q.useOnItem(ITEM.tinderbox, ITEM.logs);
            await q.waitUntil(() => msgSince(/fire catches|can't light a fire/i, t0), 12);
            if (msgSince(/fire catches/i, t0)) { lit = true; break; }
        }
        if (!lit) await q.fail('fire');
        const fire = () => q.findLoc((l: any) => /^fire$/i.test(l.name) && l.distance <= 3);
        await q.step('dry thistle', async () => { const f = fire(); if (f) await q.useOnLoc(ITEM.thistle, f); }, () => q.has(ITEM.dried), 10, 4);
        await closeDlg();
        await useItem('grind', ITEM.pestle, ITEM.dried, () => q.has(ITEM.ground));
    };

    // Pete: "When did you add it?" (bit 0), "What do you feed them?" (bit 11); the chunks on the vodka; the alco-chunks
    // on the hatch catch the drunk parrot (queued).
    const catchParrot = async () => {
        await q.talk('pete 1', /^parroty pete$/i, [/when did you add it/i], () => q.sawText(/vet had to nurse/i), PETE, 40);
        await q.talk('pete 2', /^parroty pete$/i, [/what do you feed them/i], () => q.sawText(/pineapple chunks/i), PETE, 40);
        await useItem('alco chunks', ITEM.chunks, ITEM.vodka, () => q.has(ITEM.alco));
        await q.walk('to hatch', [{ x: HATCH.x - 1, z: HATCH.z, tol: 1 }]);
        await useLoc('hatch', ITEM.alco, HATCH, () => q.has(ITEM.parrot), 15);
        await q.waitUntil(() => q.has(ITEM.parrot), 10);
        if (!q.has(ITEM.parrot)) await q.fail('no parrot');
        q.milestone('parrot');
    };

    // A jN start: Falador, then Taverley and the stronghold's back door (level 0), and for some stages on to Eadgar or
    // to level 1. The robe stage (70) talks to Tegid from Falador, and 101 takes the goutweed straight to Sanfew.
    // A death drops the parrot: Pete's aviary has a new one until Eadgar has seen it, and then Eadgar has caught it
    // (quest_eadgar.rs2 eadgar_lost_parrot, eadgar_zoo_keeper_aviary.rs2 eadgar_catch_parrot).
    // A fake man that was lost before Burntmeat took it also comes from Eadgar again. Burntmeat takes only one in the pack.
    // Bench extra:sweep-eadgar-lost-fake-man.
    const again = eadgarGivesAgain(R, q.cnt);
    if (R) {
        if (R < 50 && !q.has(ITEM.parrot)) await catchParrot();
        await falador(R === 70 ? TEGID : SANFEW_STAIRS);
        if (R !== 70 && R !== 101) {
            await q.walk('to sanfew stairs', [{ x: SANFEW_STAIRS.x + 1, z: SANFEW_STAIRS.z + 1, tol: 1 }]);
            await toStronghold();
        }
        if (R === 60 || R === 71 || R === 80 || R === 86 || again !== undefined) {
            await l0ToL1();
            await l1Out();
            if (R === 80 && !q.has(ITEM.ground)) await thistle();
            await toEadgar();
            if (again !== undefined) {
                // With a full pack Eadgar keeps the parrot and drops the fake man on the ground.
                await q.overflow.makeRoom(`eadgar again ${again}`);
                await eadgar(`eadgar again ${again}`, [], () => q.has(again));
            }
        }
        if (R === 100) await l0ToL1();
        resumeL0 = R !== 70 && R !== 101 && lv() === 0 && z() > 10000;
        q.milestone(`resume ${R}`);
    }
    if (from('start')) {
        // 1. The drunk parrot.
        // The sweep starts a run that has the parrot beside Sanfew (resume.ts caughtBeforeStart).
        if (!q.has(ITEM.parrot)) await catchParrot();
        if (q.cheb(SANFEW_STAIRS.x, SANFEW_STAIRS.z) > 40) await falador(SANFEW_STAIRS);
    }
    if (from('sanfew')) {
        // 2. Sanfew (level 1 of his house): "Have you any more work for me...", "I'll do it." (10).
        await q.walk('to sanfew stairs', [{ x: SANFEW_STAIRS.x + 1, z: SANFEW_STAIRS.z + 1, tol: 1 }]);
        await q.climb('sanfew up', () => q.findLoc((l: any) => /stair/i.test(l.name) && l.distance <= 4), /climb-up|^climb$/i, () => lv() === 1);
        await q.talk('sanfew', /^sanfew$/i, [/any more work for me/i, /i'll do it/i], () => q.sawText(/thank you, adventurer/i), SANFEW, 60);
        q.milestone(10);
        await q.climb('sanfew down', () => q.findLoc((l: any) => /stair/i.test(l.name) && l.distance <= 4), /climb-down|^climb$/i, () => lv() === 0);
        await toStronghold();
    }
    if (from('leg1')) {
        // 3. Burntmeat first (20), out of the top exit, Eadgar twice (30, then the parrot: 50).
        await l0ToL1();
        if (!done(20)) {
            await q.talk('burntmeat 1', /^burntmeat$/i, [], () => q.sawText(/go fetch that for you then/i), BURNTMEAT, 60);
            q.milestone(20);
        }
        await l1Out();
        if (!q.has(ITEM.ground)) await thistle();
        await toEadgar();
        if (!done(30)) {
            await eadgar('eadgar 1', [], () => q.sawText(/first of all, i will need a parrot/i));
            q.milestone(30);
        }
        await eadgar('eadgar 2', [], () => q.sawText(/that's the plan/i));
        q.milestone(50);
    }
    if (from('rack1')) {
        // 4. The parrot under the rack in the prison (60).
        if (resumeL0) await l0ToL1();
        else await eadgarToL1();
        await l1ToL0();
        await toRack();
        let t0 = q.s.tick();
        await useLoc('hide parrot', ITEM.parrot, RACK, () => msgSince(/hide the parrot/i, t0));
        q.milestone(60);
        await l0ToL1();
        await l1Out();
        await toEadgar();
    }
    if (from('items')) {
        // 5. Eadgar takes the logs, 10 grain and 5 chickens (70); the robe is still missing. At 71 he owes part of them
        // and takes only that part (quest_eadgar.rs2 eadgar_scarecrow_items), so the talk ends on his line for the
        // items that are left, not on an empty grain stack. Bench: extra:sweep-eadgar-resume-71, extra:sweep-eadgar-resume-15.
        await eadgar('eadgar items', [], () => q.sawText(/you now need no logs,\s+no chickens,\s+no grain/i));
        q.milestone(70);
        await falador(TEGID);
    }
    if (from('robe')) {
        // 6. Tegid: "Sanfew won't be happy..." gives the robe (queued).
        await q.talk('tegid', /^tegid$/i, [/sanfew won't be happy/i], () => q.has(ITEM.robe), TEGID, 60);
        q.milestone('robe');
        await toStronghold();
        await l0ToL1();
        await l1Out();
        // The thistle grows by Eadgar's cave; a resumed run can come without the ground thistle.
        if (!q.has(ITEM.ground)) await thistle();
        await toEadgar();
    }
    if (from('potion')) {
        // 7. The robe (80), the ground thistle into the ranarr potion, the potion (85).
        if (!done(80)) {
            await eadgar('eadgar robe', [], () => q.sawText(/back with that soon/i));
            q.milestone(80);
        }
        await useItem('troll potion', ITEM.ground, ITEM.ranarr, () => q.has(ITEM.potion));
        await eadgar('eadgar potion', [], () => !q.has(ITEM.potion));
        q.milestone(85);
    }
    if (from('rack2')) {
        // 8. The parrot back from the rack (86), Eadgar's fake man (87, queued).
        if (!done(86)) {
            if (resumeL0) await l0ToL1();
            else await eadgarToL1();
            await l1ToL0();
            await toRack();
            await op('rack', RACK, () => q.has(ITEM.parrot), 10);
            await closeDlg();
            q.milestone(86);
            await l0ToL1();
            await l1Out();
            await toEadgar();
        }
        await eadgar('eadgar parrot', [], () => q.has(ITEM.fakeMan));
        q.milestone(87);
    }
    if (from('fakeman')) {
        // 9. Burntmeat takes the fake man (90); the drawer's fake bottom holds the storeroom key.
        if (resumeL0) await l0ToL1();
        else await eadgarToL1();
        await q.walk('to burntmeat', [{ x: BURNTMEAT.x, z: BURNTMEAT.z + 1, tol: 2 }]);
        if (!done(90)) {
            await q.talk('burntmeat 2', /^burntmeat$/i, [/i'll be going now/i], () => q.has(ITEM.burnt), BURNTMEAT, 60);
            q.milestone(90);
        }
        await q.walk('to drawers', [{ x: DRAWERS.x, z: DRAWERS.z + 1, tol: 1 }]);
        for (let i = 0; i < 4 && !q.has(ITEM.key); i++) {
            const d = q.findLoc((l: any) => /drawers/i.test(l.name) && Math.abs(l.x - DRAWERS.x) <= 2 && Math.abs(l.z - DRAWERS.z) <= 1);
            if (!d) { await q.waitTicks(1); continue; }
            await q.opLoc(d, q.opIndex(d, /search/i) === 1 && !(d.optionsWithIndex ?? []).some((o: any) => /search/i.test(o.text)) ? q.opIndex(d, /open/i) : q.opIndex(d, /search/i));
            await q.waitUntil(() => q.has(ITEM.key), 6);
        }
        if (!q.has(ITEM.key)) await q.fail('storeroom key');
        q.milestone('key');
    }
    if (from('store')) {
        if (!done(101)) {
            // 10. Down the kitchen stairs, the storeroom door (100), the goutweed crate (the sleeping guard's club only
            // knocks the bot out after the goutweed is in the pack, quest_eadgar.rs2:547-568).
            await q.walk('to kitchen stairs', [{ x: L1_KITCHEN_DOWN.x, z: L1_KITCHEN_DOWN.z - 1, tol: 1 }]);
            await op('kitchen stairs', L1_KITCHEN_DOWN, () => lv() === 0);
            await q.walk('to store door', [{ x: STORE_DOOR.x, z: STORE_DOOR.z - 1, tol: 0 }]);
            const t0 = q.s.tick();
            await op('store door', STORE_DOOR, () => msgSince(/you unlock the door/i, t0) || z() >= STORE_DOOR.z);
            q.milestone(100);
            // The patrolling guards throw a club at a player on or ahead of their path; the knock-out puts the bot at
            // 2865,10088 (quest_eadgar.rs2:510-590), so the walk and the crate are tried again from there.
            // After a knock-out the SDK walker can leave by this door and stop at 2856,10070, south of the crate's wall,
            // where neither walk reaches the crate. The door opens freely once unlocked (quest_eadgar.rs2:492-493).
            const outsideStore = () => z() < 10074 || (x() >= 2867 && z() < STORE_DOOR.z);
            const crateTile = { x: CRATE.x, z: CRATE.z + 1 };
            const guardWalker = await sessionWalker(q.s as any);
            const heading = new Map<number, { id: number; x: number; z: number; dx: number; dz: number }>();
            const offGuards = q.s.onTick(() => {
                for (const n of (q.st()?.nearbyNpcs ?? []) as any[]) {
                    if (!SGUARDS.has(n.id)) continue;
                    const nx = n.tileX ?? n.x, nz = n.tileZ ?? n.z;
                    const h = heading.get(n.index);
                    const mx = h ? nx - h.x : 0, mz = h ? nz - h.z : 0;
                    const ew = Math.abs(mx) >= Math.abs(mz);
                    heading.set(n.index, { id: n.id, x: nx, z: nz, dx: mx || mz ? (ew ? Math.sign(mx) : 0) : h?.dx ?? 0, dz: mx || mz ? (ew ? 0 : Math.sign(mz)) : h?.dz ?? 0 });
                }
            });
            const guardDanger = () => {
                const out: { x: number; z: number }[] = [];
                for (const h of heading.values()) {
                    out.push({ x: h.x, z: h.z });
                    for (let k = 1; k <= 2; k++) out.push({ x: h.x + h.dx * k, z: h.z + h.dz * k });
                }
                return out;
            };
            try {
                let blocked = 0, stood = '';
                const tCrate0 = q.T();
                while (!q.has(ITEM.goutweed) && q.T() - tCrate0 < 240) {
                    await q.guard('crate');
                    if (q.dialogOpen()) await closeDlg();
                    if (outsideStore()) {
                        await q.walk('back to store door', [{ x: STORE_DOOR.x, z: STORE_DOOR.z - 1, tol: 0 }]);
                        await op('store door back', STORE_DOOR, () => z() >= STORE_DOOR.z);
                        blocked = 0; stood = '';
                        continue;
                    }
                    if (x() === crateTile.x && z() === crateTile.z) {
                        await q.opLoc(loc(CRATE), 1);
                        await q.waitUntil(() => q.has(ITEM.goutweed), 6);
                        continue;
                    }
                    const p = { x: x(), z: z() };
                    const shut = q.findLoc((l: any) => /door/i.test(l.name ?? '') && l.distance <= 3 && (l.optionsWithIndex ?? []).some((o: any) => /^open$/i.test(o.text)));
                    if (shut && Math.abs(shut.x - 2861) <= 2 && Math.abs(shut.z - 10092) <= 2) {
                        await q.opLoc(shut, q.opIndex(shut, /^open$/i));
                        await q.waitUntil(() => !q.findLoc((l: any) => l.x === shut.x && l.z === shut.z && (l.optionsWithIndex ?? []).some((o: any) => /^open$/i.test(o.text))), 4);
                        continue;
                    }
                    if (heading.size && blocked < 4) {
                        const path = expandPath(p, guardWalker.plan(0, p, crateTile, []));
                        const landing = storeroomLanding(p, path, heading.values());
                        if (landing) {
                            const hold = landing.x === p.x && landing.z === p.z;
                            if (!hold || !stood) await guardWalker.walk(landing.x, landing.z);
                            stood = hold ? `${p.x},${p.z}` : '';
                            blocked = hold ? blocked + 1 : 0;
                            await q.waitTicks(1);
                            continue;
                        }
                    }
                    const avoid = blocked >= 4 ? [] : guardDanger().filter(t => !(t.x === p.x && t.z === p.z) && !(t.x === crateTile.x && t.z === crateTile.z));
                    let corners: { x: number; z: number }[] = [];
                    try { corners = guardWalker.plan(0, p, crateTile, avoid); } catch { corners = []; }
                    if (!corners.length) {
                        if (stood !== `${p.x},${p.z}`) { await guardWalker.walk(p.x, p.z); stood = `${p.x},${p.z}`; }
                        blocked++;
                        await q.waitTicks(1);
                        continue;
                    }
                    blocked = 0; stood = '';
                    const tiles = expandPath(p, corners);
                    const step = tiles[Math.min(tiles.length - 1, 3)]!;
                    await guardWalker.walk(step.x, step.z);
                    // The crate interaction sends its own approach and can cancel this final move.
                    // Dispatch it from the observed crate tile at the top of the loop.
                    await q.waitTicks(1);
                }
            } finally { offGuards(); }
            if (!q.has(ITEM.goutweed)) await q.fail('goutweed');
            q.milestone('goutweed');
            await falador(SANFEW_STAIRS);
        }
        await q.walk('to sanfew stairs 2', [{ x: SANFEW_STAIRS.x + 1, z: SANFEW_STAIRS.z + 1, tol: 1 }]);
        await q.climb('sanfew up 2', () => q.findLoc((l: any) => /stair/i.test(l.name) && l.distance <= 4), /climb-up|^climb$/i, () => lv() === 1);
        await q.talk('sanfew end', /^sanfew$/i, [], () => questDone, SANFEW, 60);
        await q.waitUntil(() => questDone, 10);
    }
    off();
    if (!questDone) await q.fail('no quest complete message');
    q.milestone(110);
    if (q.cnt(563) >= 1 && q.cnt(556) >= 5 && (q.s.sdk.getSkill('Magic')?.level ?? 0) >= 45) {
        if (q.st()?.modalOpen) {
            await q.s.direct({ type: 'closeModal', reason: 'eadgar exit close modal' });
            await q.waitUntil(() => !q.st()?.modalOpen, 4);
        }
        await q.waitUntil(() => !(q.st() as any)?.player?.delayed, 6);
        await q.teleport('eadgar camelot exit', 'magic:camelot_teleport', 2757, 3477, { noWalkFallback: true });
    }
    await q.end(true, 'qp=1');
} catch (e) {
    await q.fail(`error ${(e as Error).message}`);
}
