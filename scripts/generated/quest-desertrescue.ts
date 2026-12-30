// The Tourist Trap from preset quest_desertrescue (beside Irena south of the Shantay Pass; every skill 99; a worn rune
// scimitar and desert clothes; a hammer, 3 bronze bars, 40 feathers, 2 waterskins and 6 sharks from a helper).
// Reward: 2 QP and 2 x 46,500 XP picks (quest_desertrescue/scripts/irena.rs2:77-102, quest_desertrescue.rs2:902-905).
// %desertrescue (varp 197) stages (desertrescue.constant): Irena 1 (irena.rs2:62-66); the Mercenary Captain 3 and his
// death 4 with the metal key (mercenary_captain.rs2:13-27,203-216); the gate 5 (quest_desertrescue.rs2:119-130); the
// slave 6-8 (mining_slave.rs2:79-200); the mine doors 9 (quest_desertrescue.rs2:417-445); the mine guard 10
// (camp_guard.rs2:105-121); Al Shabim's key 11 (al_shabim.rs2:117-141); Captain Siad's chest 12
// (quest_desertrescue.rs2:308-345, captain_siad.rs2:43-81); Al Shabim 13, the anvil 14, the feathers 15, Al Shabim 16
// (al_shabim.rs2:168-186,42-74; quest_desertrescue.rs2:577-672); the pineapple 17 (camp_guard.rs2:149-156); the mine
// cart 18, Ana in a barrel 19-21, the lift 22, the winch 23-24, the cart 25-26 (quest_desertrescue.rs2:708-894,
// ana.rs2:56-89, camp_guard.rs2:177-206, mine_cart_driver.rs2); Irena 27-30.
// Every skill roll here (Thieving lock 20/250, Smithing 61/245, Fletching 61/254, Agility 100/250) can fail at 99 with
// a small chance; the bot repeats the action.
// TT_FROM=<%desertrescue> starts at a debug preset (packages/practice/src/presets-long.ts). For a started quest the sweep
// gives the stage of its journal (packages/workers/src/quest/resume.ts); the place and the pack say the rest.
import { openQuest, type PlanToken } from './quest-lib';
import { runFeathers } from '../../packages/workers/src/gather/foraging';
import { ROLL_PACK, refillTries, rollTries, statRandomChance } from '../../packages/workers/src/quest/sweep-plan';
import { desertrescueStep } from '../../packages/workers/src/quest/resume';
import { captainFightActive, captainStyle, nextPickMatcher, safeLockPick, touristTrapPicks, trapCoinTake, TRAP_GOODS_COINS, TRAP_PASS_COINS } from '../../packages/workers/src/quest/tourist-trap-picks';
import { shopFailure } from '../route/errand-kit';
import { inMineJail, leaveMineJail } from '../../packages/core/src/walk';
import { setCombatStyleSeen } from '../../packages/core/src/open-board-style';

const ITEM = {
    scimitar: 1333, dShirt: 1833, dRobe: 1835, dBoots: 1837, sShirt: 1844, sRobe: 1845, sBoots: 1846, hammer: 2347,
    bar: 2349, feather: 314, metalKey: 1839, bedKey: 1852, plans: 1850, tip: 1853, dart: 1849, pineapple: 1851,
    barrel: 1841, ana: 1842, bronzeDart: 806, goodKey: 1840,
};
const IRENA = { x: 3303, z: 3113 };
const CAPTAIN = { x: 3270, z: 3029 };
const GATE = { id: 2673, x: 3273, z: 3029 };            // miningcampgateclosedl; the camp is x >= 3274
const SLAVE = { x: 3302, z: 3030 };
const MINE_IN = { id: 2675, x: 3301, z: 3036 };         // thttmineentrancel -> 3278,9426 underground
const MINE_OUT = { id: 2690, x: 3278, z: 9426 };        // thttmineexitl -> 3301,3036 surface
const CAVE_W = { id: 2699, x: 3281, z: 9415 };          // thminecavel, from the west -> 3286,9415 (pineapple given)
const CAVE_E = { id: 2698, x: 3283, z: 9415 };          // thminecaver, from the east -> 3278,9415
const SHABIM = { x: 3171, z: 3025 };
const BED_GUARD = { x: 3170, z: 3045 };
const ANVIL = { id: 2672, x: 3171, z: 3048 };
const TENT_DOOR = { id: 2700, x: 3169, z: 3046 };
const LADDER = { id: 1747, x: 3290, z: 3036 };
const LADDER_TOP = { id: 1746, x: 3290, z: 3036 };
const BOOKCASE = { id: 2678, x: 3284, z: 3032 };
const CHEST = { id: 2677, x: 3292, z: 3033 };
const LOW_CART = { id: 2684, x: 3303, z: 9417 };        // lower minecart -> 3319,9431 (Ana's side)
const ANA_CART = { id: 2684, x: 3318, z: 9430 };        // -> 3302,9417 (barrel room)
const LOW_BARREL = { id: 2681, x: 3303, z: 9418 };      // empty barrels within 3 of 3303,9417
const LIFT = { id: 2668, x: 3292, z: 9423 };
const WINCH = { id: 2667, x: 3279, z: 3017 };
const UP_BARREL = { id: 2680, x: 3278, z: 3017 };
const CART = { id: 2682, x: 3287, z: 3023 };
const ANA = { x: 3302, z: 9466 };
// Each mine cart rolls stat_random(agility, 100, 250) and costs 2 Hitpoints on a fail (quest_desertrescue.rs2:820-824):
// 101 of 256 at Agility 1. 12 tries miss 1 cart in 400 (hosted run 51749075537, seed 8), 24 tries 1 in 170,000.
// 24 misses cost 48 of the 75 Hitpoints of the row.
const CART_TRIES = 24;

const SHANTAY_PASS = 1854, COINS = 995;
const SLAVE_CLOTHES = [ITEM.sShirt, ITEM.sRobe, ITEM.sBoots];
// The steps of the way with Ana, from the empty barrel to Irena.
const ANA_WAY = ['barrel', 'ana', 'load', 'ride', 'find', 'lift', 'exit', 'winch', 'cart', 'driver', 'irena'] as const;
type AnaStep = typeof ANA_WAY[number];

const q = await openQuest({ cap: 6000, eatAt: 50, food: [385], burst: true });
try {
    const STAGE = q.stageFrom('TT_FROM');
    // A death at 12 to 15 took the plans, the dart tip or the dart: the run makes them again
    // (bench '^extra:sweep-desertrescue-lost-').
    const FROM = desertrescueStep(STAGE, id => q.cnt(id));
    if (FROM !== STAGE) console.log(`TRAP_AGAIN ${JSON.stringify({ stage: STAGE, from: FROM })}`);
    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete/i) > 0) questDone = true; });
    const x = () => q.pos()?.worldX ?? 0;
    const z = () => q.pos()?.worldZ ?? 0;
    const under = () => z() > 9000;
    const north = () => !under() && z() >= 3117;
    // Captain Siad's building: the curtain is on the south edge of 3291,3031 and the office on level 1.
    const office = () => q.lvl() === 1;
    const indoors = () => x() >= 3285 && x() <= 3292 && z() >= 3031 && z() <= 3037;
    const inTent = () => x() >= 3167 && x() <= 3172 && z() >= 3046 && z() <= 3049;
    // The three parts of the mine: the way in to the caves, the barrel room east of them, and Ana's side by cart.
    const minePart = () => (x() <= 3283 ? 'west' : z() >= 9428 || x() >= 3310 ? 'ana' : 'barrels');
    const exitTent = async () => {
        await q.step('tent out', () => q.opLoc(loc(TENT_DOOR), 1), () => z() <= 3045, 10, 4);
        // bedabin_nomad_guard.rs2 teleports before p_delay(3). Movement resumes on the fourth tick.
        await q.waitTicks(4);
    };
    // A close, not continue clicks: a Talk-to queued before a Rowdy Guard's fight opens the slave's talk during it, and
    // continues lead to his choice page (mining_slave.rs2:32), which refuses a continue. closeModal ends the suspended
    // dialogue on any page (engine Player.closeModal, PAUSEBUTTON); campTalk starts the talk again after the fight.
    const closeDlg = async () => {
        if (!q.dialogOpen()) return;
        await q.s.direct({ type: 'closeModal', reason: 'SDK' });
        await q.waitUntil(() => !q.dialogOpen(), 3);
    };
    const worn = (id: number) => (q.st()?.equipment ?? []).some((e: any) => e?.id === id);
    const use = (id: number, op: number) => q.s.direct({ type: 'useInventoryItem', slot: q.slot(id)!, optionIndex: op, reason: 'SDK' });
    // Batch equip/unequip up to 3 slave pieces in one tick (USER_EVENT limit is 5/tick); InvButtonHandler requires no modal open.
    const wearAll = async (ids: number[]) => {
        const need = ids.filter(id => !worn(id) && q.slot(id) !== undefined);
        if (!need.length) return;
        await q.step(`wear ${need.join(',')}`, async () => {
            for (const id of need) {
                if (worn(id) || q.slot(id) === undefined) continue;
                const op = (q.inv().find((i: any) => i.id === id)?.optionsWithIndex ?? []).find((o: any) => /wield|wear/i.test(o.text))?.opIndex ?? 2;
                await use(id, op);
            }
        }, () => need.every(id => worn(id)), 4, 3);
    };
    const weapon = (): number[] => (q.st()?.equipment ?? []).filter((e: any) => e?.slot === 3).map((e: any) => e.id);
    const removeAll = async (ids: number[]) => {
        const need = ids.filter(id => worn(id));
        if (!need.length) return;
        if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 8, true, ['R']);
        await q.step(`remove ${need.join(',')}`, async () => {
            for (const id of need) {
                const e = (q.st()?.equipment ?? []).find((k: any) => k?.id === id);
                if (e) await q.s.direct({ type: 'useEquipmentItem', slot: e.slot, optionIndex: 1, reason: 'SDK' });
            }
        }, () => need.every(id => !worn(id)), 4, 3);
    };
    const loc = (l: { id: number; x: number; z: number }) => q.locAt(l.x, l.z) ?? l;
    // A loc op that opens a dialog: sends the op, bursts its verified plan on try 0, then finishes until ok().
    const locTalk = async (label: string, send: () => unknown, pats: RegExp[], ok: () => boolean, tries = 4, ticks = 40, stopOpen = false, plan?: readonly PlanToken[]) => {
        const done = () => ok() && (stopOpen || !q.dialogOpen());
        for (let i = 0, cut = 0; i < tries && !ok(); i++) {
            await q.guard(label);
            if (rowdy()) await fightRowdy(label);
            if (i > 0) q.stats.retries++;
            await send();
            await q.waitUntil(() => q.dialogOpen() || done() || !!rowdy(), 15);
            if (done()) return;
            const planned = i === 0 ? (plan ?? q.planFor(label)) : undefined;
            if (q.dialogOpen() || !done()) {
                // Polls can share a tick. The ride closes the page before p_delay(1) and the teleport.
                let closedAt: number | undefined;
                await q.converse(pats, () => {
                    if (q.dialogOpen()) closedAt = undefined;
                    else closedAt ??= q.s.tick();
                    return done() || !!rowdy() || (closedAt !== undefined && q.s.tick() - closedAt >= 2);
                }, ticks, !stopOpen, planned);
            }
            // A try that a Rowdy Guard ended does not count (4 such at most).
            if (!ok() && rowdy() && cut++ < 4) i--;
        }
        if (!ok()) await q.fail(`step ${label}`);
    };
    const inCamp = () => x() >= 3274 && x() <= 3306 && z() >= 3011 && z() <= 3043;
    // The metal key opens the camp gate both ways (quest_desertrescue.rs2:68-131). Out of the camp, a guard within 4 of
    // a player in any slave clothes jails him (:110-118), so the slave clothes come off first.
    const gateIn = async () => {
        if (inCamp()) return;
        if (!q.has(ITEM.metalKey)) await captain();
        // The camp guards jail a player with a weapon.
        await removeAll([...weapon(), ...SLAVE_CLOTHES]);
        await q.walk('to gate', [{ x: 3272, z: 3029, tol: 0 }]);
        await q.step('gate in', () => q.opLoc(loc(GATE), 1), () => x() >= 3274, 12, 4);
    };
    const gateOut = async () => {
        await removeAll(SLAVE_CLOTHES);
        if (!inCamp()) return;
        await q.walk('to gate inside', [{ x: 3274, z: 3029, tol: 0 }]);
        await q.step('gate out', () => q.opLoc(loc(GATE), 1), () => x() <= 3273, 12, 4);
    };
    const mineIn = async () => {
        if (under()) return;
        await gateIn();
        if (!SLAVE_CLOTHES.every(id => worn(id) || q.has(id))) await slave();
        await wearAll(SLAVE_CLOTHES);
        await q.walk('to mine doors', [{ x: MINE_IN.x, z: MINE_IN.z - 1, tol: 0 }]);
        await q.step('mine doors', () => q.opLoc(loc(MINE_IN), 1), () => z() > 9000, 12, 4);
        await q.waitUntil(() => z() >= 9427 || q.dialogOpen(), 3);
    };
    // The exit door op from anywhere near: the server routes to it. (Trial 1: a walkPath to the tile south of the door
    // opened the door itself, landed on the surface and then walked off toward the underground goal.)
    const mineOut = async () => {
        // Cross the bend by walk click. A door interaction from the cave competes with the prayer guard's movement.
        if (x() < 3275 || z() < 9427) await q.dash('mine bend', 3277, 9458, 1, 35);
        await q.step('mine exit', () => q.opLoc(loc(MINE_OUT), 1), () => z() < 4000, 25, 4);
    };
    // Rowdy Guards (desertrescue.npc:364-400, huntmode=cowardly, huntrange=1) attack a player within 1 tile; three
    // wander 3 tiles from 3280,3026, 3287,3030 and 3296,3026 (m51_47.jm2), next to the path from the gate to the slave.
    // Each swing closes the player's dialog (npc_combat_melee.rs2:36), so no talk ends while one fights. Its first
    // swing sets %npc_attacking_uid (npc_combat.rs2:379), and the Attack op then starts the fight with no "Are you sure"
    // box (camp_guard.rs2:82-86), whose yes would call the guards. The bot kills it unarmed; the prayer guard protects
    // when no dialog is open.
    const rowdy = (): any => (q.st()?.nearbyNpcs ?? []).find((n: any) => /^rowdy guard$/i.test(n.name) && n.distance <= 2 && n.hp !== 0 && n.targetIndex >= 32768);
    const fightRowdy = async (label: string) => {
        const foe = rowdy();
        if (!foe) return;
        console.log(`NOTE ${label}: Rowdy Guard ${foe.index} attacks at ${q.T()}`);
        // The first click waits 4 ticks for the guard's first swing (a hunt targets the player before it).
        for (let t = 0, last = 0; t < 160; t++) {
            await q.guard(`${label} rowdy guard`);
            if (q.dialogOpen()) {
                const d: any = q.s.sdk.getDialog();
                const no = (d?.options ?? []).find((o: any) => /no thanks, i've had second/i.test(o.text));
                if (no) { console.log(`WARN ${label}: Rowdy Guard asked "are you sure"; declined`); await q.s.sdk.sendClickDialog(no.index); last = t; continue; }
                await closeDlg();
            }
            const n = (q.st()?.nearbyNpcs ?? []).find((m: any) => m.index === foe.index);
            if (!n || n.hp === 0) break;
            if (!q.fighting(n) && t - last >= 4) { last = t; await q.attack(n); }
            await q.waitTicks(1);
        }
        await q.waitTicks(1);
    };
    // A talk in the camp or the mine: a Rowdy Guard's fight ends the talk, and the talk starts again after the fight.
    const campTalk = async (label: string, re: RegExp, pats: RegExp[], ok: () => boolean, home: { x: number; z: number }, ticks: number, before?: () => Promise<unknown>, tries = 5, startedMessage?: RegExp, retry?: () => boolean) => {
        for (let k = 0; k < tries && !ok(); k++) {
            if (rowdy()) await fightRowdy(label);
            if (await before?.() === false) continue;
            await q.talk(label, re, pats, () => ok() || !!rowdy() || !!retry?.(), home, ticks, false, undefined, startedMessage);
        }
        if (!ok()) await q.fail(`talk ${label}`);
    };
    const shabim = (label: string, pats: RegExp[], ok: () => boolean) => q.talk(label, /^al shabim$/i, pats, ok, SHABIM, 80);

    // The Mercenary Captain: "It's a funny captain who can't fight his own battles!" starts a duel (npc_retaliate,
    // mercenary_captain.rs2:62-67). An attack before he hits first asks "Are you sure" and sends the guards (:218-241),
    // so the bot waits for his first swing; his death sets 4 and adds the key (:193-216), also for an account that has
    // no key later.
    const captain = async () => {
        await q.walk('to captain', [{ x: CAPTAIN.x + 2, z: CAPTAIN.z, tol: 2 }]);
        const tab = q.s.sdk.getState()?.combatStyle;
        const style = captainStyle(tab, process.env.TOURIST_TRAP_STRENGTH === '1');
        const change = (index: number) => setCombatStyleSeen(q.s, () => q.s.sdk.sendSetCombatStyle(index),
            () => q.s.sdk.getState()?.combatStyle?.currentStyle === index);
        if (style !== undefined && !await change(style)) await q.fail('captain Strength style unavailable');
        await q.talk('captain', /^mercenary captain$/i, [/wow! a real captain/i, /love to work for a tough guy/i, /can't i do something for a strong captain/i, /sorry sir, i don't think/i, /funny captain who can't fight/i],
            () => q.sawText(/guards gather around to watch the fight/i), CAPTAIN, 80);
        const hp0 = q.hp();
        // Detect a 0-damage first swing via combat state so a splash does not stall 8 ticks.
        await q.waitUntil(() => {
            const c = q.npc(/^mercenary captain$/i);
            return q.hp() < hp0 || !!c?.inCombat || (c?.targetIndex ?? -1) >= 32768 || !!(q.pos() as any)?.combat?.inCombat;
        }, 8);
        // Level-up dialogs can interrupt every swing from Strength 1. Count dry ticks, not dialog iterations.
        const started = q.T();
        const xp = () => q.s.sdk.getSkillXp('Hitpoints') ?? 0;
        let lastDamage = started, lastXp = xp();
        while (!q.has(ITEM.metalKey)) {
            if (xp() > lastXp) { lastDamage = q.T(); lastXp = xp(); }
            if (!captainFightActive(q.T() - started, q.T() - lastDamage)) break;
            await q.guard('captain fight');
            if (q.dialogOpen()) {
                const d: any = q.s.sdk.getDialog();
                const no = (d?.options ?? []).find((o: any) => /no thanks, i've had second/i.test(o.text));
                if (no) { console.log('WARN captain asked "are you sure"; declined'); await q.s.sdk.sendClickDialog(no.index); await q.waitTicks(4); continue; }
                await closeDlg();
            }
            const n = q.npc(/^mercenary captain$/i);
            if (!n) { await q.waitTicks(2); continue; }
            if (!q.fighting(n)) await q.attack(n);
            await q.waitUntil(() => q.has(ITEM.metalKey) || q.dialogOpen() || !q.npc(/^mercenary captain$/i), 6);
        }
        if (!q.has(ITEM.metalKey)) await q.fail('no metal key');
        // Close the metal key objbox before InvButtonHandler un-equips the scimitar.
        await q.waitUntil(() => q.dialogOpen(), 3);
        if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 8, true, ['R']);
        if (style !== undefined && tab && !await change(tab.currentStyle)) await q.fail('captain style restore failed');
    };
    // A male slave on the surface: the lock (Thieving) sets 7; the trade swaps the worn desert clothes for his
    // (8, mining_slave.rs2:145-200). From 8 on he trades again for an account that does not wear his clothes (:21-26).
    // Each failed pick of his lock counts; from the third fail on, a fail with a Mercenary within 10 tiles sends the
    // player to the cell (mining_slave.rs2:111-126; route run 47659957265 seed 8 at Thieving 1). After two fails the
    // bot picks again only with no Mercenary within 13 tiles (the mesbox between the choice and the roll lets a guard
    // walk in); otherwise it tries something different and waits for the guards to move before the next talk.
    const slave = async () => {
        const fails0 = q.msgCount(/^you fail!$/i);
        const guardNear = () => (q.st()?.nearbyNpcs ?? []).some((n: any) => /^mercenary$/i.test(n.name) && n.distance <= 13);
        const pickSafe = () => FROM === 7 || safeLockPick(q.msgCount(/^you fail!$/i) - fails0, FROM === 6, guardNear());
        const interrupted = () => q.msgCount(/you decide to try something else|a nearby guard spots you/i);
        const jailed = () => inMineJail({ worldX: x(), worldZ: z(), level: q.lvl() });
        let seen = interrupted();
        const again = { test: (t: string) => /give it another go/i.test(t) && pickSafe() } as unknown as RegExp;
        const stepBack = { test: (t: string) => /try something different/i.test(t) && !pickSafe() } as unknown as RegExp;
        // The recorded plan has the pages of 5: at 6 and later his talk starts elsewhere.
        await campTalk(FROM < 6 ? 'slave' : 'slave again', /^male slave$/i, [/i've just arrived/i, /oh yes, that sounds interesting/i, /what's that then/i, /i can try to undo them/i, /funny you should say that/i, /let's give it a go/i, again, stepBack, /yes, i'll trade/i],
            () => SLAVE_CLOTHES.every(worn), SLAVE, 120, async () => {
                if (jailed()) {
                    if (await leaveMineJail(q.s, { ...CAPTAIN, level: 0 }) !== 'out') await q.fail('prison escape');
                    await gateIn();
                }
                await q.walk('to slave', [{ x: SLAVE.x - 1, z: SLAVE.z, tol: 1 }]);
                if (!pickSafe()) await q.waitUntil(pickSafe, 40);
                seen = interrupted();
                return pickSafe() && !jailed();
            }, 15, undefined, () => interrupted() > seen || jailed());
    };
    // The curtain (loc_1528 at 3291,3031) closes Siad's building and the planner treats it as open (rs-stun-toolkit
    // `q-the-tourist-trap.ts`, MIT, research/stun-toolkit-LICENSE.txt).
    const curtain = async () => {
        const shut = () => q.findLoc((l: any) => l.id === 1528 && l.x === 3291 && l.z === 3031);
        if (!shut()) return;
        await q.step('curtain', () => { const c = shut(); return c ? q.opLoc(c, 1) : q.waitTicks(1); }, () => !shut(), 12, 4);
    };
    // Out of the camp from the mine, from Siad's office or from the ground.
    const campOut = async () => {
        if (under()) await mineOut();
        if (office()) {
            await q.walk('to ladder top', [{ x: LADDER_TOP.x, z: LADDER_TOP.z - 1, tol: 0 }]);
            await q.climb('ladder down', () => q.locAt(LADDER_TOP.x, LADDER_TOP.z) ?? LADDER_TOP, /climb-down|^climb/i, () => q.lvl() === 0);
        }
        if (indoors()) {
            await q.dash('to curtain inside', 3291, 3031, 0, 14);
            await curtain();
            await q.dash('out of curtain', 3291, 3029, 1, 8);
        }
        await gateOut();
    };

    if (FROM < 1) {
        // 1. Irena: "Is there a reward if I get her back?", then "Okay Irena, calm down." sets 1 (irena.rs2:1-66).
        await q.talk('irena', /^irena$/i, [/what's the matter/i, /is there a reward/i, /okay irena, calm down/i], () => q.sawText(/red silk scarf/i), IRENA, 80);
        q.milestone(1);
    }
    if (FROM < 4) {
        // 2. The Mercenary Captain: the talk sets 3 and his death 4, with the metal key.
        await captain();
        q.milestone(4);
    }
    if (FROM < 8) {
        // 3. The gate sets 5. 4. The slave: 6, his lock 7, the clothes 8.
        await gateIn();
        q.milestone(5);
        await slave();
        q.milestone(8);
    }
    if (FROM < 10) {
        // 5. The mine doors (9); the mine guard by the caves names the pineapple (10, camp_guard.rs2:3-17,105-121; the
        // player must stand in 0_51_147_10_5..20_15).
        await mineIn();
        q.milestone(9);
        await campTalk('cave guard', /^mercenary$/i, [/mine in a different area/i, /you're quite right sir/i, /we understand each other perfectly/i], () => q.sawText(/winks at you knowingly/i), { x: 3280, z: 9415 }, 60,
            () => q.walk('to cave guard', [{ x: 3280, z: 9415, tol: 1 }]));
        q.milestone(10);
    }
    if (FROM < 11) {
        await campOut();
        // 6. Al Shabim: "I am looking for a pineapple." gives the Bedabin key (11, al_shabim.rs2:117-141).
        await shabim('shabim key', [/looking for a pineapple/i, /yes, i'm interested/i], () => q.has(ITEM.bedKey));
        q.milestone(11);
    }
    if (FROM === 11 && !q.has(ITEM.bedKey)) {
        await campOut();
        // Without the plans too, he closes the page and thinks for five ticks before he gives the key (al_shabim.rs2:157-170).
        await q.talk('shabim lost key', /^al shabim$/i, [/i've lost the key/i], () => q.has(ITEM.bedKey), SHABIM, 80, false, undefined, undefined, () => true);
    }
    if (FROM < 12) {
        // 7. Captain Siad (level 1 of the camp office): the bookcase's sailing books open "So, you're interested in
        // sailing?"; "the cut of your jib" distracts him; the chest opens with the key while he is distracted
        // (captain_siad.rs2:43-81, quest_desertrescue.rs2:308-351) (12).
        if (!office()) {
            if (!indoors()) {
                await gateIn();
                await q.walk('to curtain', [{ x: 3291, z: 3030, tol: 0 }]);   // the curtain is on the south edge of its tile (maps/m51_47.jm2 `0 27 23: 1528 0 3`)
                await curtain();
                await q.dash('through curtain', 3291, 3032, 0, 8);
            }
            await q.dash('to ladder', LADDER.x, LADDER.z - 1, 1, 12);
            await q.climb('ladder up', () => q.locAt(LADDER.x, LADDER.z) ?? LADDER, /climb-up|^climb/i, () => q.lvl() === 1);
        }
        await q.walk('to bookcase', [{ x: 3285, z: 3032, tol: 0 }]);
        await locTalk('bookcase', () => { const b = loc(BOOKCASE); return q.opLoc(b, q.opIndex(b, /search/i) === 1 ? 2 : q.opIndex(b, /search/i)); }, [], () => q.sawText(/subject of sailing/i), 4, 20);
        for (let i = 0; i < 4 && !q.has(ITEM.plans); i++) {
            await campTalk('siad', /^captain siad$/i, [/wanted to have a chat/i, /you seem to have a lot of books/i, /interested in sailing/i, /cut of your jib/i], () => q.sawText(/looks quite distracted/i), { x: 3291, z: 3032 }, 80, undefined, 5, /captain looks up from his work/i);
            await locTalk('chest', () => { const c = loc(CHEST); return q.opLoc(c, q.opIndex(c, /open/i)); }, [], () => q.has(ITEM.plans) || q.sawText(/spots you before you manage/i), 2);
        }
        if (!q.has(ITEM.plans)) await q.fail('no plans');
        q.milestone(12);
    }
    if (FROM < 13) {
        await campOut();
        // 8. Al Shabim sees the plans; the bar and 10 feathers in the pack lead to "Yes, I'm kind of curious." (13).
        if (STAGE < 13) await shabim('shabim plans', [/yes, i'm very interested/i, /kind of curious/i], () => q.sawText(/anvil in the other tent/i));
        q.milestone(13);
    }

    // The Shantay Pass north and south, with the bank and Shantay's shop on its north side.
    const passLoc = () => q.findLoc((l: any) => /shantay pass/i.test(l.name ?? '')) ?? { id: 2693, x: 3304, z: 3116 };
    const northward = async () => {
        if (north()) return;
        if (inTent()) await exitTent();
        await q.walk('to shantay pass north', [{ x: 3304, z: 3115, tol: 1 }]);
        await q.step('pass north', () => q.opLoc(passLoc(), 1), () => z() >= 3118, 12, 4);
    };
    // Each caller goes south again, so the pass comes before the goods: its 5 coins are not left for feathers to take. The
    // chest beside Shantay holds the coins of the account. Without a pass the gate stays shut, so the script stops here with
    // the words that make the row farm the coins and play the step again.
    const shantayStock = async (itemId: number, want: number, shopPat?: RegExp, purse = TRAP_PASS_COINS) => {
        await q.walk('to shantay restock', [{ x: 3306, z: 3121, tol: 2 }]);
        if ((await q.s.bot.openBank()).success && (await q.waitUntil(() => !!q.st()?.bank?.isOpen, 8))) {
            const inBank = (id: number) => (q.st()?.bank?.items ?? []).find((b: any) => b.id === id && b.count > 0);
            const row = inBank(itemId);
            if (row) {
                await q.s.bot.withdrawItem(row, Math.min(want, row.count), { asNote: false });
                await q.waitTicks(2);
            }
            const purchase = !q.has(SHANTAY_PASS) || (shopPat !== undefined && q.cnt(itemId) < want);
            const coins = purchase ? inBank(COINS) : undefined, held = q.cnt(COINS);
            const take = trapCoinTake(held, coins?.count ?? 0, purse);
            if (coins && take > 0) {
                await q.s.bot.withdrawItem(coins, take, { asNote: false });
                await q.waitUntil(() => q.cnt(COINS) > held, 4);
                console.log(`TRAP_COINS ${JSON.stringify({ held, took: q.cnt(COINS) - held, purse })}`);
            }
            await q.s.bot.closeBank();
            await q.waitUntil(() => !q.st()?.bank?.isOpen, 8);
        }
        if ((shopPat && q.cnt(itemId) < want) || !q.has(SHANTAY_PASS)) {
            const shopRes = await q.s.bot.openShop(/^shantay$/i);
            if (shopRes.success) {
                if (!q.has(SHANTAY_PASS)) await q.s.bot.buyFromShop(/^shantay pass$/i, 1);
                if (shopPat && q.cnt(itemId) < want) await q.s.bot.buyFromShop(shopPat, want - q.cnt(itemId));
                await q.s.bot.closeShop();
            }
        }
        if (!q.has(SHANTAY_PASS)) await q.fail(shopFailure('The Tourist Trap has no Shantay pass', q.cnt(COINS), TRAP_PASS_COINS));
    };
    const southward = async () => {
        if (!north()) return;
        if (!q.has(SHANTAY_PASS)) await shantayStock(SHANTAY_PASS, 1);
        await q.walk('to shantay pass south', [{ x: 3304, z: 3119, tol: 1 }]);
        await locTalk('pass south', () => q.opLoc(passLoc(), 1), [/that poster doesn't scare me/i], () => z() <= 3115, 4, 25);
    };
    // 9. [opnpcu,bedabin_guard] with thcaptplans from 3169,3045 teleports 1 tile north (3169,3046) inside the tent
    // with zero p_delay after 1 chat page (bedabin_nomad_guard.rs2:79-91).
    const toTent = async () => {
        if (inTent()) return;
        await southward();
        await q.walk('to bedabin guard', [{ x: 3169, z: 3045, tol: 0 }]);
        const bedGuard = q.npc(/^bedabin nomad guard$/i);
        if (bedGuard && q.has(ITEM.plans)) {
            await q.useOnNpc(ITEM.plans, bedGuard);
            await q.waitUntil(() => q.dialogOpen() || z() >= 3046, 10);
            if (q.dialogOpen()) await q.converse([], () => z() >= 3046, 8, true, ['R']);
        }
        if (z() < 3046) await q.talk('bedabin guard', /^bedabin nomad guard$/i, [], () => z() >= 3046, BED_GUARD, 30);
    };
    if (FROM < 14) {
        // 10. A bar on the anvil (14; a failed roll wastes the bar), 10 feathers on the tip (15; a failed roll wastes them).
        // The bar goes first and the roll lands about 8-12 ticks after "Yes" (quest_desertrescue.rs2:608-633), so each try
        // waits for the tip or the waste message: a click sent while the forge runs burns another bar.
        // The waste message counts only after this try's bar is gone (inv_del comes first): the last try's message lands on
        // the tick the next try starts, which ended tries 2-5 with no click (hosted run 47490625856 seed 9).
        const forgeTip = async () => {
            for (let i = 0; i < 12 && !q.has(ITEM.tip) && q.has(ITEM.bar); i++) {
                const wasted = () => q.msgCount(/waste the bronze bar/i);
                const failures = wasted(), bars0 = q.cnt(ITEM.bar);
                const rolled = () => q.has(ITEM.tip) || (q.cnt(ITEM.bar) < bars0 && wasted() > failures);
                await q.guard('anvil');
                await q.useOnLoc(ITEM.bar, loc(ANVIL));
                await q.waitUntil(() => q.dialogOpen() || rolled(), 15);
                if (q.dialogOpen()) await q.converse([/yes, i'd like to try/i], () => !q.dialogOpen(), 20, true, ['R', 2461]);
                // Six p_delay(2) calls precede the tip. Losing the bar alone does not mean failure.
                await q.waitUntil(rolled, 19);
                if (q.has(ITEM.tip) && q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 4);
                console.log(`NOTE anvil try ${i + 1}: tip=${q.has(ITEM.tip)} bars=${q.cnt(ITEM.bar)}`);
            }
        };
        for (let trip = 0; trip < 3 && !q.has(ITEM.tip); trip++) {
            if (!q.has(ITEM.bar)) {
                await northward();
                await shantayStock(ITEM.bar, 5, /^bronze bar$/i);
            }
            if (!q.has(ITEM.bar)) await q.fail(shopFailure('no bronze bar for the dart tip', q.cnt(COINS), TRAP_PASS_COINS));
            await toTent();
            await forgeTip();
        }
        if (!q.has(ITEM.tip)) await q.fail('no dart tip');
        q.milestone(14);
    }
    if (FROM < 15) {
        // [opheldu,thprotodarttip] triggers on tip-on-feather first (quest_desertrescue.rs2:643-673); OpHeldUHandler clears
        // L633. It has no test of the place.
        const fletchDart = async () => {
            for (let i = 0; i < 25 && !q.has(ITEM.dart) && q.cnt(ITEM.feather) >= 10; i++) {
                await q.guard('feathers');
                const f0 = q.cnt(ITEM.feather);
                await (i % 2 === 0 ? q.useOnItem(ITEM.tip, ITEM.feather) : q.useOnItem(ITEM.feather, ITEM.tip));
                await q.waitUntil(() => q.dialogOpen() || q.has(ITEM.dart), 6);
                // A failed roll has two pages. Only a successful roll opens the third.
                if (q.dialogOpen()) await q.converse([], () => q.has(ITEM.dart) || q.cnt(ITEM.feather) < f0 || !q.dialogOpen(), 20, true, ['R', 'R']);
                await q.waitUntil(() => q.has(ITEM.dart) || q.cnt(ITEM.feather) < f0, 5);
                console.log(`NOTE fletch try ${i + 1}: dart=${q.has(ITEM.dart)} feathers=${q.cnt(ITEM.feather)}`);
            }
        };
        // Keep the expected-cost opening pack. On a miss, price the risk of
        // another crossing and collect complete rolls from our own kills.
        const rule = ROLL_PACK.desertrescue![0]!;
        const chance = () => statRandomChance(q.s.sdk.getSkill('Fletching')?.level ?? 10, rule.low, rule.high);
        const featherTarget = () => rule.each * refillTries(chance());
        // Shantay sells the rest at the pass. A short shelf that gives the opening pack sends the account back too.
        const featherLeast = () => rule.each * rollTries(chance(), rule.each, rule.unitTicks, rule.missTicks);
        const gatherLumbridgeFeathers = async () => {
            const target = featherTarget();
            await q.walk('to lumbridge chickens', [{ x: 3229, z: 3298, tol: 3 }]);
            await runFeathers(q.s, {
                pen: '3229,3298', target, ticks: 6 * target,
                guard: () => q.guard('chicken feathers'),
                stop: () => q.stats.died || q.T() >= 6000,
            });
            await q.guard('chicken feathers');
            if (q.cnt(ITEM.feather) < target) await q.fail(`feather refill short: ${q.cnt(ITEM.feather)}/${target}`);
        };
        await fletchDart();
        // The rolls go on beside the chickens: a miss there costs no second crossing. A stop can leave the account on the
        // way to them, past the bank and the shop at the pass.
        for (let trip = 0; trip < 3 && !q.has(ITEM.dart); trip++) {
            await northward();
            if (q.near(3306, 3121, 15)) await shantayStock(ITEM.feather, featherTarget(), /^feather$/i, TRAP_GOODS_COINS);
            if (q.cnt(ITEM.feather) < featherLeast()) await gatherLumbridgeFeathers();
            await fletchDart();
        }
        if (!q.has(ITEM.dart)) await q.fail('no dart');
        q.milestone(15);
    }
    if (FROM < 16) {
        await southward();
        if (inTent()) await exitTent();
        // 11. Al Shabim takes the dart and plans via [opnpcu,al_shabim] (al_shabim.rs2:35-75), skipping 2 greeting pages
        // and the post-pineapple objbox (L74), split across the L55 p_delay(2).
        let shabimNpc = q.npc(/^al shabim$/i);
        if (!shabimNpc) { await q.walk('to shabim dart', [{ x: SHABIM.x, z: SHABIM.z, tol: 4 }]); shabimNpc = q.npc(/^al shabim$/i); }
        if (shabimNpc && q.has(ITEM.dart)) {
            const hadPlans = q.has(ITEM.plans);
            await q.useOnNpc(ITEM.dart, shabimNpc);
            await q.waitUntil(() => q.dialogOpen() || q.has(ITEM.pineapple), 15);
            if (hadPlans && q.dialogOpen()) {
                await q.converse([], () => !q.has(ITEM.plans), 10, true, ['R', 'R', 'R', 'R']);
                await q.waitUntil(() => !q.has(ITEM.plans) && q.dialogOpen(), 10);
            }
            if (!q.has(ITEM.pineapple) && q.dialogOpen()) {
                const p2Len = (hadPlans ? 4 : 6) + (q.has(ITEM.bronzeDart) ? 0 : 2) + (q.has(ITEM.bedKey) ? 1 : 0);
                const p2: PlanToken[] = Array.from({ length: p2Len }, () => 'R');
                await q.converse([], () => q.has(ITEM.pineapple), 20, false, p2);
            }
        }
        if (!q.has(ITEM.pineapple)) await shabim('shabim dart', [], () => q.has(ITEM.pineapple));
        q.milestone(16);
    }
    if (FROM < 17) {
        // At 16 Al Shabim gives another pineapple to an account that owns none (al_shabim.rs2:4-11,108-115).
        if (!q.has(ITEM.pineapple)) {
            await campOut();
            await shabim('shabim pineapple', [/looking for a pineapple/i], () => q.has(ITEM.pineapple));
        }
        // 12. Back in: the mine guard takes the pineapple (17, camp_guard.rs2:149-156).
        await mineIn();
        await campTalk('pineapple', /^mercenary$/i, [], () => !q.has(ITEM.pineapple) && q.sawText(/a deal's a deal/i), { x: 3280, z: 9415 }, 60,
            () => q.walk('to cave guard', [{ x: 3280, z: 9415, tol: 1 }]));
        q.milestone(17);
    }

    // Where Ana is after a stop: the text of the journal is the same from 19 to 26.
    const anaStep = (): AnaStep => {
        if (FROM >= 27) return 'irena';
        const ana = q.has(ITEM.ana);
        if (under() && minePart() === 'ana') return ana ? 'load' : q.has(ITEM.barrel) ? 'ana' : 'ride';
        if (FROM < 19) return 'barrel';
        if (under()) return ana ? 'lift' : minePart() === 'barrels' && x() >= 3298 ? 'find' : 'exit';
        if (inCamp()) return ana ? 'cart' : 'winch';
        return ana ? 'irena' : 'barrel';
    };
    const search = (l: { id: number; x: number; z: number }, re = /search/i) => { const c = loc(l); return q.opLoc(c, q.opIndex(c, re) === 1 ? 2 : q.opIndex(c, re)); };
    const lowBarrel = () => search(q.findLoc((l: any) => l.id === 2681 && Math.abs(l.x - 3303) <= 3 && Math.abs(l.z - 9417) <= 3) ?? LOW_BARREL, /search|take/i);
    const rode = () => q.has(ITEM.ana) && x() < 3270;
    const rescue = async (at: AnaStep): Promise<void> => {
        const first = at;
        const due = (step: AnaStep) => ANA_WAY.indexOf(at) <= ANA_WAY.indexOf(step);
        if (due('barrel')) {
            // 13. The cave east (quest_desertrescue.rs2:471-489).
            await mineIn();
            if (minePart() === 'west') {
                await q.walk('to cave', [{ x: CAVE_W.x - 1, z: CAVE_W.z, tol: 0 }]);
                await q.step('cave east', () => q.opLoc(loc(CAVE_W), 1), () => x() >= 3285, 12, 4);
            }
            // 14. An empty barrel by the lower cart; the cart to Ana's side (18, quest_desertrescue.rs2:741-778,808-835).
            await q.walk('to barrels', [{ x: 3302, z: 9418, tol: 1 }]);
            await locTalk('empty barrel', lowBarrel, [/yeah, cool/i], () => q.has(ITEM.barrel));
            await locTalk('low cart', () => search(LOW_CART), [/yes, of course/i], () => z() >= 9428 && x() >= 3310, CART_TRIES, 40, true);
            q.milestone(18);
        }
        if (due('ana')) {
            // 15. The barrel on Ana: [opnpcu,ana] opens chatnpc before inv_add(thanainabarrel) (ana.rs2:75-87).
            await q.walk('to ana', [{ x: ANA.x, z: ANA.z - 1, tol: 3 }]);
            for (let i = 0; i < 4 && !q.has(ITEM.ana); i++) {
                await q.guard('ana barrel');
                if (i > 0) q.stats.retries++;
                const n = q.npc(/^ana$/i);
                if (!n) { await q.waitTicks(1); continue; }
                await q.useOnNpc(ITEM.barrel, n);
                await q.waitUntil(() => q.dialogOpen() || q.has(ITEM.ana), 10);
                if (q.dialogOpen()) await q.converse([], () => q.has(ITEM.ana), 8, true, ['R']);
            }
            if (!q.has(ITEM.ana)) await q.fail('step ana barrel');
            q.milestone(19);
            // ana.rs2 adds the barrel before p_delay(1). The next chat page marks the end of the delay.
            await q.waitUntil(() => q.dialogOpen(), 2);
        }
        // 16. Ana in the cart (20); the cart back; the barrel by the lower cart (21).
        if (due('ride')) await q.walk('to ana cart', [{ x: 3319, z: 9431, tol: 1 }]);
        if (due('load')) await q.step('ana in cart', () => q.useOnLoc(ITEM.ana, loc(ANA_CART)), () => !q.has(ITEM.ana), 12, 3);
        if (due('ride')) await locTalk('cart back', () => search(ANA_CART), [/yes, of course/i], () => z() <= 9420, CART_TRIES, 40);
        if (due('find')) {
            // The offer of an empty barrel says that Ana left with the lift (quest_desertrescue.rs2:741-773).
            const gone = () => first === 'find' && q.sawText(/you may be able to carry one/i);
            await locTalk('ana barrel 2', lowBarrel, [], () => q.has(ITEM.ana) || gone(), 4, 40, first === 'find');
            if (q.has(ITEM.ana)) q.milestone(21);
            else { await closeDlg(); at = 'exit'; }
        }
        if (due('lift')) {
            // 17. The barrel on the lift; the guard helps (22, camp_guard.rs2:177-206).
            await q.walk('to lift', [{ x: LIFT.x, z: LIFT.z - 1, tol: 1 }]);
            await locTalk('lift', () => q.useOnLoc(ITEM.ana, loc(LIFT)), [/yes please/i, /very gregarious/i], () => !q.has(ITEM.ana) && q.sawText(/no one operating the lift/i));
            q.milestone(22);
        }
        if (due('exit')) {
            // 18. The cave west, the mine exit; the winch (23) and the barrel up top (24).
            if (minePart() !== 'west') {
                await q.walk('to cave back', [{ x: CAVE_E.x + 1, z: CAVE_E.z, tol: 0 }]);
                await q.step('cave west', () => q.opLoc(loc(CAVE_E), 1), () => x() <= 3279, 12, 4);
            }
            await mineOut();
        }
        const toCart = () => q.walk('to cart', [{ x: CART.x - 1, z: CART.z, tol: 1 }]);
        if (due('winch')) {
            const stone0 = q.msgCount(/heavy barrel filled with stone/i), empty0 = q.msgCount(/you search the mine cart/i);
            const stone = () => q.msgCount(/heavy barrel filled with stone/i) > stone0;
            const noAna = () => q.msgCount(/you search the mine cart/i) > empty0;
            // A look at the driver's cart: "You can see the barrel with Ana in it", or a seat when the driver is ready.
            const onCart = async (): Promise<boolean> => {
                await toCart();
                await locTalk('cart look', () => search(CART), [/yes, i'll get on/i], () => rode() || noAna() || q.sawText(/see the barrel with ana in it on the cart/i));
                return !noAna();
            };
            const winch = async (): Promise<boolean> => {
                await q.walk('to winch', [{ x: 3280, z: 3018, tol: 0 }]);
                await locTalk('winch', () => search(WINCH, /operate|pull|use/i), [], () => q.sawText(/get me out of here|barrel seems quite heavy/i) || stone());
                if (stone()) {
                    // The lift was empty: Ana can be in the barrel beside the winch, which gives no answer without her.
                    await search(UP_BARREL);
                    if (!await q.waitUntil(() => q.dialogOpen(), 6)) return false;
                }
                await locTalk('up barrel', () => search(UP_BARREL), [], () => q.has(ITEM.ana));
                q.milestone(24);
                return true;
            };
            const cartFirst = first === 'winch' && q.near(CART.x - 1, CART.z, 3);
            if (cartFirst && await onCart()) at = 'driver';
            else if (!await winch()) {
                if (cartFirst || !await onCart()) return rescue('barrel');
                at = 'driver';
            }
        }
        if (due('cart')) {
            // 19. Ana on the cart (25, inv_del runs before L397 mesbox); the driver's riot story; the ride out (26).
            await toCart();
            await locTalk('ana on cart', () => q.useOnLoc(ITEM.ana, loc(CART)), [], () => !q.has(ITEM.ana), 4, 20);
            q.milestone(25);
        }
        if (due('driver') && !rode()) {
            await campTalk('driver', /^mine cart driver$/i, [/^nice cart/i, /one wagon wheel/i, /one good turn/i, /fired\.\.\. no, shot/i, /in for a penny/i, /it's like this/i, /prison riot/i, /you can't leave me here/i],
                () => q.sawText(/jump in the cart then/i), { x: 3287, z: 3022 }, 80);
            await locTalk('ride out', () => search(CART), [/yes, i'll get on/i], rode, 4, 40, true);
            q.milestone(26);
        }
    };
    await rescue(anaStep());
    // 20. Irena (27) -> Ana (key + p_delay(2)) -> Irena's two skill picks, TOURIST_TRAP_PICKS (Agility twice when
    // unset; irena.rs2:22-24,73-102; ana.rs2:3-17).
    await q.walk('to irena', [{ x: IRENA.x, z: IRENA.z - 1, tol: 2 }]);
    const advanced0 = q.msgCount(/you advance your stat in/i);
    // At 28 she offers one more skill: a stop came after the first pick (irena.rs2:37-39).
    const made = () => Math.max(q.msgCount(/you advance your stat in/i) - advanced0, q.sawText(/knowledge in one of the following areas/i) ? 1 : 0);
    const pick = nextPickMatcher(touristTrapPicks(process.env), made);
    const irenaNpc = q.npc(/^irena$/i);
    if (irenaNpc && q.has(ITEM.ana)) {
        await q.talkTo(irenaNpc);
        await q.waitUntil(() => q.dialogOpen() || questDone, 15);
        if (!questDone && q.dialogOpen()) {
            await q.converse([pick], () => !q.dialogOpen() || questDone, 25);
        }
        await q.waitUntil(() => q.dialogOpen() || questDone, 15);
        if (!questDone && q.dialogOpen()) {
            await q.converse([pick], () => questDone, 25);
        }
    }
    if (!questDone) {
        await q.talk('irena end', /^irena$/i, [pick], () => questDone, IRENA, 80);
        await q.converse([pick], () => questDone, 20);
    }
    await q.waitUntil(() => questDone, 10);
    q.milestone(100);
    off();
    await q.end(questDone, 'qp=2');
} catch (e) { await q.fail(String(e)); }
