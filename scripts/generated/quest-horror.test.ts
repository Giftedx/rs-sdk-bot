import { readFileSync } from 'node:fs';
import { expect, test } from 'bun:test';
import {
    basaltJumpWaitTicks,
    createJuniorCutsceneGate,
    createJuniorFight,
    HORROR_BASALT_NORTH,
    HORROR_BASALT_SOUTH,
    horrorBridgeGapCrossed,
    horrorDoorEntered,
    horrorTorchTarred,
    JUNIOR_GONE_TICKS,
    juniorDefeated,
    motherTarget,
    razmireVisitPlanks,
} from '../../packages/workers/src/quest/horror';
import { chooseFluffsBoy } from './quest-fluffs';

test('a visit to Razmire buys the planks of the lighthouse bridge only while Horror from the Deep is open', () => {
    expect(razmireVisitPlanks(6, false, 20, 5000)).toBe(8);
    expect(razmireVisitPlanks(6, true, 20, 5000)).toBe(6);
    expect(razmireVisitPlanks(0, false, 20, 5000)).toBe(0);
    // Free slots and coins limit the extra planks, never those of In Search of the Myreque.
    expect(razmireVisitPlanks(6, false, 7, 5000)).toBe(7);
    expect(razmireVisitPlanks(6, false, 20, 600)).toBe(6);
});

test('the torch of the lighthouse is tarred when the tar is gone, or when the server says that it had tar before', () => {
    expect(horrorTorchTarred(false, [], 10)).toBe(true);
    expect(horrorTorchTarred(true, [], 10)).toBe(false);
    // A login on the top floor brings new tar to a torch that took the first one before the stop.
    expect(horrorTorchTarred(true, [{ tick: 12, text: 'You have already put tar on the torch.' }], 10)).toBe(true);
    expect(horrorTorchTarred(true, [{ tick: 8, text: 'You have already put tar on the torch.' }], 10)).toBe(false);
});

test('a planned stop waits for the end of the fight below the lighthouse', () => {
    // The cavern has no way out that the logout step knows, and the mother reaches each tile of it.
    const src = readFileSync('scripts/generated/quest-horror.ts', 'utf8');
    const order = ['FIGHT_START_HP, \'mother\'', 'await q.holdStop({ closed: true })', 'junior.wake()', 'mother.wake()', 'MOTHER casts=', 'fight?.release()'].map(part => src.indexOf(part));
    expect(order).toEqual(order.toSorted((a, b) => a - b));
    expect(order[0]).toBeGreaterThan(0);
    // A login that finds the mother holds the stop too.
    expect(src.split('await q.holdStop({ closed: true })').length - 1).toBe(2);
});

test('a planned stop does not fall between the unlocked door and the lighthouse', () => {
    // The door takes the key, and Gunnjorn gives no second one: a login outside with the door unlocked stops the quest.
    const src = readFileSync('scripts/generated/quest-horror.ts', 'utf8');
    const order = ['doorway = await q.holdStop({ calm: true })', "q.step('unlock door'", "q.step('enter lighthouse'", 'doorway.release()', 'q.milestone(2)'].map(part => src.indexOf(part));
    expect(order).toEqual(order.toSorted((a, b) => a - b));
    expect(order[0]).toBeGreaterThan(0);
});

test('only a fresh lethal hit on the final junior starts missile cover before the camera lock', () => {
    const junior = { id: 1347, hp: 0, lastCombatTick: 9439 };
    const st = { tick: 9440 };
    expect(juniorDefeated(junior, st)).toBe(true);
    expect(juniorDefeated({ ...junior, id: 1346 }, st)).toBe(false);
    expect(juniorDefeated({ ...junior, hp: 1 }, st)).toBe(false);
    expect(juniorDefeated({ ...junior, lastCombatTick: 9420 }, st)).toBe(false);
    expect(juniorDefeated(undefined, st)).toBe(false);
});

test('one state without the junior does not end its fight, and its death ends it on the next tick', () => {
    const over = createJuniorFight(), st = { tick: 100 };
    const alive = { id: 1344, hp: 70, lastCombatTick: 0 };
    expect(over(alive, st)).toBe(false);
    expect(over(undefined, st)).toBe(false);
    expect(over({ ...alive, id: 1345 }, st)).toBe(false);
    // Each look at the junior starts the count again.
    for (let i = 1; i < JUNIOR_GONE_TICKS; i++) expect(over(undefined, st)).toBe(false);
    expect(over({ ...alive, id: 1347 }, st)).toBe(false);
    expect(over({ id: 1347, hp: 0, lastCombatTick: 99 }, st)).toBe(false);
    expect(over(undefined, st)).toBe(true);
    // A death that no state showed ends the fight too.
    const unseen = createJuniorFight();
    expect(unseen(alive, st)).toBe(false);
    expect(Array.from({ length: JUNIOR_GONE_TICKS }, () => unseen(undefined, st))).toEqual([...Array(JUNIOR_GONE_TICKS - 1).fill(false), true]);
});

test('the emergence animation does not trigger movement or melee protection', () => {
    for (const id of [1348, 1349, 1350]) {
        expect(motherTarget({ id, x: 2507, z: 4643 }, { player: { worldX: 2505, worldZ: 4643 } })).toBeNull();
    }
});

test('kite from the true centre and retain double-shot protection even at all four contact edges', () => {
    for (const id of [1351, 1352, 1353, 1354, 1355, 1356]) {
        const npc = { id, x: 2522, z: 4645, tileX: 2521, tileZ: 4644 };
        for (const [dx, dz] of [[0, 1], [1, 0], [0, -1], [-1, 0]] as const) {
            for (const d of [2, 3, 6, 7, 11]) {
                const player = { worldX: 2522 + d * dx, worldZ: 4645 + d * dz };
                const target = { mx: 2522, mz: 4645, edgeDist: d - 1, kite: d <= 6, protection: 13 } as const;
                expect(motherTarget(npc, { player })).toEqual(target);
                expect(motherTarget({ ...npc, x: 2523, z: 4646 }, { player })).toEqual(target);
                expect(motherTarget({ id, x: 2522, z: 4645 }, { player })).toEqual(target);
            }
        }
    }
});

test('junior spawn cutscene holds attacks across jr1-jr3 and 3 ticks after jr4 appears, then attacks immediately', () => {
    // Run 50675551064 s7/s9 (horror_lighthousekeeper.rs2:274-301): jr1 (1344) -> jr2 (1345) -> jr3 (1346) -> jr4 (1347)
    // across p_delay(1) steps, then p_delay(1), npc_tele, p_delay(0), npc_setmode(opplayer2).
    // Attacking during the cutscene sent 17 refused OpNpc/MoveClick packets in s7 (11 in s9).
    const gate = createJuniorCutsceneGate();
    // Fresh spawn observed from jr1 (t=2636) through jr3 (t=2641): never ready.
    expect(gate.ready({ id: 1344 }, 2636)).toBe(false);
    expect(gate.ready({ id: 1344 }, 2637)).toBe(false);
    expect(gate.ready({ id: 1345 }, 2638)).toBe(false);
    expect(gate.ready({ id: 1345 }, 2639)).toBe(false);
    expect(gate.ready({ id: 1346 }, 2640)).toBe(false);
    expect(gate.ready({ id: 1346 }, 2641)).toBe(false);
    // jr4 (1347) appears at t=2642: delayed through p_delay(1) (2642, 2643) and npc_tele + p_delay(0) (2644).
    expect(gate.ready({ id: 1347 }, 2642)).toBe(false);
    expect(gate.ready({ id: 1347 }, 2643)).toBe(false);
    expect(gate.ready({ id: 1347 }, 2644)).toBe(false);
    // t=2645 (jr4At + 3): first tick accepted by engine (t=2646 delayed=false).
    expect(gate.ready({ id: 1347 }, 2645)).toBe(true);
    expect(gate.ready({ id: 1347 }, 2646)).toBe(true);
    expect(gate.ready(undefined, 2647)).toBe(false);

    // Re-entry when jr4 is already active (lines 260-264 return with no p_delay): ready on first tick.
    const alreadyActive = createJuniorCutsceneGate();
    expect(alreadyActive.ready({ id: 1347 }, 500)).toBe(true);
});

test('basaltJumpWaitTicks sizes waitUntil above the 13-tick spot-5 approach+jump while keeping adjacent retries fast', () => {
    // Qual #7 s7 (t=83983..83996 & t=84213..84226): spot 5 (4554 at 2518,3611) from 2522,3603 takes 6t walk +
    // 3t coord!=$start p_delay(0)+p_delay(1) + 4t exactmove+forcemove = 13t total. Fixed 8/10t retries fired mid-jump.
    expect(basaltJumpWaitTicks({ x: 2522, z: 3603 }, { x: 2518, z: 3611 })).toBe(15);
    expect(basaltJumpWaitTicks({ x: 2518, z: 3610 }, { x: 2522, z: 3602 })).toBe(15);
    expect(basaltJumpWaitTicks({ x: 2522, z: 3594 }, { x: 2522, z: 3595 })).toBe(10);
    expect(basaltJumpWaitTicks(undefined, { x: 2518, z: 3611 })).toBe(10);
    // 26-tile Larrissa (2504,3635) -> spot 10 (2514,3619) approach takes 13t run + 3t align + 4t jump = 20t.
    expect(basaltJumpWaitTicks({ x: 2504, z: 3635 }, { x: 2514, z: 3619 })).toBe(22);
    expect(basaltJumpWaitTicks({ x: 2500, z: 3550 }, { x: 2522, z: 3600 })).toBe(24);
    expect(readFileSync('scripts/generated/quest-horror.ts', 'utf8')).toContain('basaltJumpWaitTicks(');
    expect(readFileSync('packages/workers/src/quest/sweep-travel.ts', 'utf8')).toContain('basaltJumpWaitTicks(');
});

test('Hazeel Cult cupboard plan matches exact 28 RS2 pages and Gertrude start closes before Varrock Teleport', () => {
    const hazeelSrc = readFileSync('scripts/generated/quest-hazeelcult.ts', 'utf8');
    expect(hazeelSrc).toContain("const CUPBOARD_PLAN: readonly PlanToken[] = Array(28).fill('R');");
    const fluffsSrc = readFileSync('scripts/generated/quest-fluffs.ts', 'utf8');
    expect(fluffsSrc).toContain("() => !q.dialogOpen() && q.sawText(/shilop and wilough/i)");
    expect(fluffsSrc).toContain('chooseFluffsBoy(');
});

test("Hazeel Cult reads its stage from Ceril's answer", async () => {
    const { cerilStage } = await import('./quest-hazeelcult');
    const at = (...pages: string[]) => cerilStage(re => pages.some(p => re.test(p)));
    // ceril_carnillean.rs2:33 (start), :45-48 (2 and 3), :49-60 (4), :69-76 (6 without the armour), :85-88 (7).
    expect(at("Ok. I'll see what I can do.")).toBe(2);
    expect(at("That's SIR Ceril to you, you impudent scamp. Show a bit of respect to your betters. And shouldn't you be recovering my armour?")).toBe(2);
    expect(at('Have you had any luck yet?')).toBe(4);
    expect(at("I'm fine. Where's my armour?")).toBeUndefined();
    expect(at("I'm fine. Where's my armour?", "Well what are you waiting for? I'm not paying you to blooming sight see you know!")).toBe(6);
    expect(at('You owe me money.', "I owe you nothing you scoundrel! Now get out or I'll have Jones throw you out!")).toBe(7);
    expect(at('Hello there.')).toBeUndefined();
});

test('chooseFluffsBoy picks the boy with directional line of sight around the Varrock oak tree and rotates on retry', () => {
    const shilop = { name: 'Shilop', x: 3223, z: 3433, distance: 1 };
    const wilough = { name: 'Wilough', x: 3222, z: 3434, distance: 2 };
    // Asymmetric oak-tree LoS (50773291973 s8): (3223,3433)->(3222,3434) is blocked, reverse is clear.
    const oakLos = (from: { x: number; z: number }, to: { x: number; z: number }) =>
        !(from.x === 3223 && from.z === 3433 && to.x === 3222 && to.z === 3434);
    expect(chooseFluffsBoy(shilop, wilough, oakLos)).toBe(wilough);
    // Mutual LoS block (e.g. Shilop 3223,3433 vs Wilough 3222,3436 across the 2x2 oak): wait instead of freezing Shilop.
    expect(chooseFluffsBoy(shilop, { ...wilough, z: 3436 }, () => false)).toBeUndefined();
    // Out of 3-tile .npc_find range: wait.
    expect(chooseFluffsBoy(shilop, { ...wilough, z: 3437 }, () => true)).toBeUndefined();
    // Mutual LoS: prefer closer boy initially, rotate away from a boy whose previous attempt did not pay.
    expect(chooseFluffsBoy(shilop, wilough, () => true)).toBe(shilop);
    expect(chooseFluffsBoy(shilop, wilough, () => true, 'Shilop')).toBe(wilough);
    expect(chooseFluffsBoy(shilop, wilough, () => true, 'Wilough')).toBe(shilop);
});

test('Horror basalt spot 6, bridge gap, and lighthouse doorway wait for post-p_delay completion before next op', () => {
    // basalt_rocks.rs2:6 spot 6 (4555): $dest=2518,3611 is still delayed=true during ~forcemove($final_dest=2518,3610).
    const spot6 = HORROR_BASALT_SOUTH.find(([id]) => id === 4555)!;
    expect(spot6[3](2518, 3611)).toBe(false);
    expect(spot6[3](2518, 3610)).toBe(true);
    expect(HORROR_BASALT_NORTH.find(([id]) => id === 4554)![3](2516, 3611)).toBe(false);
    expect(HORROR_BASALT_NORTH.find(([id]) => id === 4554)![3](2515, 3611)).toBe(true);

    // quest_horror.rs2:101-108: BRIDGE_L exactmove lands at x=2598 while still delayed; stat_advance(agility, 5) runs
    // on the final tick of both pass (~forcemove to 2599) and fail (damage at 2598).
    expect(horrorBridgeGapCrossed(2598, 5000, 5000)).toBe(false);
    expect(horrorBridgeGapCrossed(2599, 5000, 5000)).toBe(false);
    expect(horrorBridgeGapCrossed(2599, 5125, 5000)).toBe(true);
    expect(horrorBridgeGapCrossed(2598, 5125, 5000)).toBe(true);
    expect(horrorBridgeGapCrossed(2596, 5125, 5000)).toBe(false);

    // quest_horror.rs2:24-26: p_teleport(2445,4595) -> p_delay(0) -> p_teleport(2445,4596).
    expect(horrorDoorEntered(3635)).toBe(false);
    expect(horrorDoorEntered(4595)).toBe(false);
    expect(horrorDoorEntered(4596)).toBe(true);

    const src = readFileSync('scripts/generated/quest-horror.ts', 'utf8');
    expect(src).toContain('HORROR_BASALT_SOUTH');
    expect(src).toContain('horrorBridgeGapCrossed(');
    expect(src).toContain('horrorDoorEntered(');
    expect(src).toContain("if ((q.st() as any)?.player?.delayed)");
});

test('Monkey Madness narnode start / offPoison / prayerPot delay guards and Prince Ali Keli rope stale-dialog wait', () => {
    const mmSrc = readFileSync('scripts/generated/quest-mm.ts', 'utf8');
    const poisonIdx = mmSrc.indexOf('const offPoison = addTick');
    expect(poisonIdx).toBeGreaterThan(-1);
    expect(mmSrc.slice(poisonIdx, poisonIdx + 220)).toContain('if (q.dialogOpen() || (q.st() as any)?.player?.delayed) return;');

    const startIdx = mmSrc.indexOf("await talkChoose('narnode start'");
    expect(startIdx).toBeGreaterThan(-1);
    const startSlice = mmSrc.slice(startIdx, startIdx + 360);
    expect(startSlice).toContain('await shutDialog();');
    expect(startSlice).toContain('await q.waitUntil(() => !(q.st() as any)?.player?.delayed, 5);');

    const princeSrc = readFileSync('scripts/generated/quest-prince.ts', 'utf8');
    const ropeIdx = princeSrc.indexOf('q.useOnNpc(ITEM.rope');
    expect(ropeIdx).toBeGreaterThan(-1);
    const ropeSlice = princeSrc.slice(ropeIdx - 80, ropeIdx + 600);
    expect(ropeSlice).toContain('const t0 = q.T();');
    expect(ropeSlice).toContain('(q.T() > t0 && q.dialogOpen()) || tied()');
});
