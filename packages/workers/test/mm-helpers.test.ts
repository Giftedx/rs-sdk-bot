import { PRAYER_ALTARS } from '../../core/src/altar-catalog';
import { fleeHpLine } from '../../core/src/randomevents/combat';
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { findLongPath, initPathfinding } from '../../../vendor/rs-sdk/sdk/pathfinding';
import * as grid from '../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder';
import { guardianLoadedSight } from '../src/quest/clue-guardian-travel';
import {
    dungeonStops,
    backpackMonkeyPage,
    narnodeOpeningPage,
    childTalkTicks,
    sigilEntryHp,
    gardenEntryHp,
    atollEatAt,
    atollPrayer,
    MM_SKELETON_POINTS,
    pastSkeletons,
    tunnelPrayer,
    gardenCrossingHp,
    gardenCrossingReady,
    nearestPest,
    gardenWalkPrayer,
    gardenGuardThreat,
    GARDEN_BEND,
    templeEdgeStall,
    AUNT_LAP_TICKS,
    auntGardenExitTicks,
    auntLoginWait,
    auntTicksToGarden,
    bridgeStagingWaypoints,
    inAuntGarden,
    JAIL_FALLBACK_ITER,
    jailDashBranch,
    inJailArcherLane,
    jailExitNarrow,
    jailExitTicks,
    jailPickBranch,
    jailRelogPays,
    jailStagingTile,
    jailStagingWalkReady,
    demonOffencePrayers,
    KITE_STEADY_HP,
    KITE_STRENGTH_POINTS,
    kitePrayers,
    DAD_FLYBACK_ANIM,
    DAD_KNOCKBACK_DELAY_TICKS,
    dadKnockbackBlocked,
    HUMAN_DEATH_ANIM,
    isAtollKnockedOut,
    BERVIRIUS_TOMB_EXIT_X,
    berviriusTombExited,
    TREE_WALL_EXIT_Z,
    TREE_WALL_CUTSCENE_DELAY_TICKS,
    treeWallCutsceneDelay,
    NAZASTAROOL_SPAWN_DELAY_TICKS,
    canAttackNazastarool,
    battleWieldReady,
    inMonkeyCage,
    minderApproach,
    minderInSight,
    opClickDropped,
    opPageClosedByHit,
    planTempleEscape,
    inSleeperZone,
    patrolTimerTick,
    ropeClickWait,
    ropeExitMove,
    ropeExitPlan,
    WAREHOUSE_DOOR_FRONT,
    templeBlockingGuards,
    canReturnViaVarrock,
    mmLumbridgeCasts,
    mmTeleportRunes,
    templeBoxTicks,
    templeMove,
    templeStepMealAt,
    mmPlace,
    onTempleRoof,
    dungeonStops as mmDungeonStops,
    dungeonStopsFrom,
    mmStatueFirst,
    MM_CHILD_LENDS,
    MM_GATE_POINTS,
    demonOpeningPrayer,
    demonRetreat,
    demonStopHolds,
    mmSigilLost,
    mmWayOut,
    MM_SIGIL_POINTS,
    mmFillPoints,
    mmReturnAltar,
    mmSigilAltar,
    MM_TUNNEL_POINTS,
    mmJournal,
    mmResumeFrom,
    mmResumeKit,
    mmLostBones,
    zooknockHasIt,
    mmCastsLeft,
    mmPackWeapon,
    restockTripFits,
    tunnelFoodShort,
    templeEscapePath,
    TEMPLE_TRAPDOOR_GUARD,
    templeGuardToClear,
    tutabTravelBudget,
    tutabLawPlan, tutabResumePlan, mmResumeAltar, mmInHall,
    tutabLawOrder,
    atollBankMeals,
    atollRestock,
    battleGuideApproach,
    waiterTrading,
    tutabTravelOrder,
    tutabBananas, pageCutWatch
} from '../src/quest/mm-helpers';

describe('Monkey Madness pure helpers', () => {
    test('a boxed temple landing steps out first, and a castable Varrock Teleport with a spare law only shortens the try', () => {
        const travel = (laws: number, castable: boolean) => canReturnViaVarrock({
            cnt: id => id === 563 ? laws : 0,
            canCast: spell => spell === 'magic:varrock_teleport' && castable,
        });
        expect(travel(2, false)).toBe(false);
        expect(travel(1, true)).toBe(false);
        expect(travel(2, true)).toBe(true);
        // The teleport and the way back through the third jail take about 290 ticks: the box gets its turn first.
        expect(templeBoxTicks('spare')).toBeGreaterThan(30);
        expect(templeBoxTicks('spare')).toBeLessThan(290);
        expect(templeBoxTicks('last')).toBeGreaterThan(templeBoxTicks('spare'));
        expect(templeBoxTicks('none')).toBeGreaterThan(templeBoxTicks('last'));
    });

    test('the bank stop packs three Varrock Teleports, short of the pack, also below the laws a later row holds', () => {
        const plan = (pack: Record<number, number>, bank: Record<number, number>) => mmTeleportRunes(id => pack[id] ?? 0, id => bank[id] ?? 0);
        const all = [{ id: 563, amount: 3 }, { id: 554, amount: 3 }, { id: 556, amount: 9 }];
        expect(plan({}, { 563: 84, 554: 29, 556: 163 })).toEqual(all);
        // Live FastHaggis after The Grand Tree's 2 casts of 52 laws, with 62 held for craft-flax.
        const env = process.env.WALK_RESERVE_COUNTS;
        try {
            process.env.WALK_RESERVE_COUNTS = 'lawrune:62';
            expect(plan({}, { 563: 50, 554: 29, 556: 163 })).toEqual(all);
        } finally { if (env === undefined) delete process.env.WALK_RESERVE_COUNTS; else process.env.WALK_RESERVE_COUNTS = env; }
        expect(plan({ 563: 1, 554: 1, 556: 3 }, { 563: 84, 554: 29, 556: 163 })).toEqual([{ id: 563, amount: 2 }, { id: 554, amount: 2 }, { id: 556, amount: 6 }]);
        expect(plan({}, { 563: 1, 554: 29, 556: 163 })).toEqual([{ id: 563, amount: 1 }, { id: 554, amount: 1 }, { id: 556, amount: 3 }]);
        expect(plan({}, { 556: 19 })).toEqual([]);
    });

    test('mmLumbridgeCasts, preferLumbridge rune packing, and Lumbridge return gating', () => {
        const have = (m: Record<number, number>) => (id: number) => m[id] ?? 0;
        expect(mmLumbridgeCasts(have({ 563: 5, 557: 3, 556: 12 }))).toBe(3);
        expect(mmLumbridgeCasts(have({ 563: 5, 557: 2, 556: 12 }))).toBe(2);
        expect(mmLumbridgeCasts(have({ 563: 5, 557: 5, 556: 8 }))).toBe(2);

        const plan = (pack: Record<number, number>, bank: Record<number, number>, prefer = true) =>
            mmTeleportRunes(have(pack), have(bank), 3, prefer);
        // Uses Earth runes in place of Fire when Earth provides at least as many casts.
        expect(plan({}, { 563: 82, 554: 42, 557: 8, 556: 183 })).toEqual([
            { id: 563, amount: 3 }, { id: 557, amount: 3 }, { id: 556, amount: 9 },
        ]);
        // Accounts for already-held Earth runes.
        expect(plan({ 563: 1, 557: 1, 556: 3 }, { 563: 10, 554: 10, 557: 5, 556: 20 })).toEqual([
            { id: 563, amount: 2 }, { id: 557, amount: 2 }, { id: 556, amount: 6 },
        ]);
        // Falls back to Fire runes when Earth yields fewer casts than Varrock Teleport.
        expect(plan({}, { 563: 10, 554: 10, 557: 2, 556: 20 })).toEqual([
            { id: 563, amount: 3 }, { id: 554, amount: 3 }, { id: 556, amount: 9 },
        ]);
        // Default preferLumbridge=false keeps Varrock Teleport.
        expect(plan({}, { 563: 82, 554: 42, 557: 8, 556: 183 }, false)).toEqual([
            { id: 563, amount: 3 }, { id: 554, amount: 3 }, { id: 556, amount: 9 },
        ]);

        const lumb = (laws: number, coins: number, freeToll = false) => canReturnViaVarrock({
            cnt: id => id === 563 ? laws : id === 995 ? coins : 0,
            canCast: spell => spell === 'magic:lumbridge_teleport',
        }, freeToll);
        expect(lumb(1, 100)).toBe(false);
        expect(lumb(2, 9)).toBe(false);
        expect(lumb(2, 9, true)).toBe(true);
        expect(lumb(2, 10)).toBe(true);
    });

    test('a restock trip needs room in the pack for the meals that the crossing asks for', () => {
        expect(restockTripFits(7, 1)).toBe(true);
        expect(restockTripFits(7, -4)).toBe(false);
        expect(restockTripFits(3, 4)).toBe(false);
        expect(restockTripFits(8, 10)).toBe(false);
    });

    // bun tools/hosted-bench.ts '^extra:mm-village-food$' --seeds 7,8,9,10,11,12 plays this walk from the return with 8 meals.
    test('the landing turns back for food only when the second tunnel walk can use it all up', () => {
        // Rehearsal seed 32: two archers and a jail left 49 Hitpoints and 6 meals, and the walk ended with no meal.
        expect(tunnelFoodShort(49, 6, 16)).toBe(true);
        // Seed 33 with a full pack behind it: 123 worth of food and Hitpoints against 83 damage at most.
        expect(tunnelFoodShort(60, 7, 15)).toBe(false);
        expect(tunnelFoodShort(20, 8, 15)).toBe(false);
        expect(tunnelFoodShort(49, 3, 4)).toBe(false);
    });

    test('the backpack timer can interrupt Waydar and Lumdo before their first page', () => {
        const page = { isOpen: true, isWaiting: false, options: [{ text: 'Click here to continue' }] };
        const title = { text: 'The monkey in your backpack...' };
        for (const text of ['In the jungle, the mighty jungle...', 'Are we nearly there yet?', "*snore* ... Ook? Argh!! It's the Shaihakan!"]) {
            expect(backpackMonkeyPage({ ...page, allComponents: [title, { text }] })).toBe(true);
        }
        const reply = { ...page, allComponents: [{ text: 'The what?' }] };
        expect(backpackMonkeyPage(reply)).toBe(false);
        expect(backpackMonkeyPage(reply, true)).toBe(true);
        expect(backpackMonkeyPage({ ...page, allComponents: [{ text: 'Waydar' }, { text: 'Shall we return to Crash Island?' }] }, true)).toBe(false);
        expect(backpackMonkeyPage({ ...page, allComponents: [title], options: [{ text: 'Yes' }, { text: 'No' }] })).toBe(false);
        expect(backpackMonkeyPage({ ...page, allComponents: [title], isOpen: false })).toBe(false);
        expect(backpackMonkeyPage(null)).toBe(false);
    });

    test('extra:mm-narnode-handoff waits for the King after three queued Grand Tree rewards', () => {
        const page = { isOpen: true, isWaiting: false, options: [{ text: 'Click here to continue' }] };
        const greeting = { ...page, allComponents: [{ text: 'Adventurer! It is good to' }, { text: 'see you again.' }] };
        for (const skill of ['Agility', 'Attack', 'Magic']) {
            expect(narnodeOpeningPage({ ...page, text: '@dbl@Congratulations, you just advanced ' + skill })).toBe(false);
        }
        expect(narnodeOpeningPage(greeting)).toBe(true);
        expect(narnodeOpeningPage({ ...greeting, isWaiting: true })).toBe(false);
        expect(narnodeOpeningPage({ ...greeting, isOpen: false })).toBe(false);
        expect(narnodeOpeningPage({ ...greeting, options: [{ text: 'Yes' }, { text: 'No' }] })).toBe(false);
        expect(narnodeOpeningPage({ ...page, text: 'Are you ready to investigate the shipyard for me?' })).toBe(false);
    });
    // Guard tiles one tick after the eastern rope landing, from hosted runs 50269333298, 50293320617, 50295358473.
    test('ropeExitMove holds the door shut only for guards outside it', () => {
        // Seed 7 of 50269333298: four guards outside the south door; opening it was the jail.
        expect(ropeExitMove([{ x: 2764, z: 2762 }, { x: 2763, z: 2762 }, { x: 2763, z: 2761 }, { x: 2765, z: 2761 }])).toBe('hold');
        // Seed 8 of 50295358473: Uyoro inside at 2762,2767 races the bot to the door.
        expect(ropeExitMove([{ x: 2762, z: 2767 }, { x: 2761, z: 2766 }])).toBe('door');
        // Seed 8 of 50269333298: Ouhai north of the warehouse comes in through the open north side.
        expect(ropeExitMove([{ x: 2764, z: 2774 }])).toBe('door');
        expect(ropeExitMove([{ x: 2759, z: 2771 }])).toBe('door');
        expect(ropeExitMove([{ x: 2764, z: 2762 }, { x: 2765, z: 2770 }])).toBe('door');
        expect(ropeExitMove([])).toBe('door');
    });

    test('the walk from a south rope landing to the door front leaves the sleeping zone in one run tick', () => {
        const zone = (x: number, z: number) => x >= 2762 && x <= 2767 && z >= 2767 && z <= 2772;
        for (let x = 2762; x <= 2766; x++) for (let z = 2767; z <= 2768; z++) {
            // Two steps: one run tick.
            let px = x, pz = z, steps = 0;
            for (const turn of findLongPath(0, x, z, WAREHOUSE_DOOR_FRONT.x, WAREHOUSE_DOOR_FRONT.z)) {
                while ((px !== turn.x || pz !== turn.z) && steps < 2) {
                    px += Math.sign(turn.x - px);
                    pz += Math.sign(turn.z - pz);
                    steps++;
                }
            }
            expect(zone(px, pz)).toBe(false);
        }
    });

    test('the way out of the rope landing leaves the sleeping zone in one run tick or hides behind a meal', () => {
        const path = (from: { x: number; z: number }, to: { x: number; z: number }) => {
            const out: { x: number; z: number }[] = [], turns = findLongPath(0, from.x, from.z, to.x, to.z), end = turns.at(-1);
            if (from.x === to.x && from.z === to.z) return [];
            if (!end || end.x !== to.x || end.z !== to.z) return null;
            let { x, z } = from;
            for (const turn of turns) while (x !== turn.x || z !== turn.z) {
                x += Math.sign(turn.x - x);
                z += Math.sign(turn.z - z);
                out.push({ x, z });
            }
            return out;
        };
        const hides: string[] = [];
        for (let x = 2762; x <= 2766; x++) for (let z = 2767; z <= 2771; z++) {
            const plan = ropeExitPlan({ x, z }, path);
            expect(plan.stops.at(-1)).toMatchObject({ x: WAREHOUSE_DOOR_FRONT.x, z: WAREHOUSE_DOOR_FRONT.z });
            if (plan.hide) { hides.push(`${x},${z}`); continue; }
            const first = plan.stops[0]!;
            expect(inSleeperZone(first.x, first.z)).toBe(false);
            expect(path({ x, z }, first)!.length).toBeLessThanOrEqual(2);
        }
        expect(hides).toEqual(['2764,2769', '2764,2770', '2764,2771', '2765,2769', '2765,2770', '2765,2771', '2766,2769', '2766,2770', '2766,2771']);
    });

    test('the rope op waits for the parity of the patrol timer', () => {
        // The first step off a lane stop is a timer tick. A step of the walk, and a step outside the lane, prove nothing.
        expect(patrolTimerTick({ x: 2772, z: 2801 }, { x: 2771, z: 2801 })).toBe(true);
        expect(patrolTimerTick({ x: 2772, z: 2796 }, { x: 2772, z: 2797 })).toBe(true);
        expect(patrolTimerTick({ x: 2771, z: 2796 }, { x: 2772, z: 2796 })).toBe(true);
        expect(patrolTimerTick({ x: 2771, z: 2801 }, { x: 2770, z: 2800 })).toBe(false);
        expect(patrolTimerTick({ x: 2767, z: 2802 }, { x: 2767, z: 2801 })).toBe(false);
        expect(patrolTimerTick({ x: 2767, z: 2800 }, { x: 2768, z: 2800 })).toBe(false);
        expect(patrolTimerTick({ x: 2772, z: 2801 }, { x: 2772, z: 2801 })).toBe(false);
        // Landing in tick 104 with the timer in tick 12: the next call check is tick 106.
        expect(ropeClickWait(100, 12)).toBe(0);
        expect(ropeClickWait(101, 12)).toBe(1);
        expect(ropeClickWait(101, undefined)).toBe(0);
    });

    test('reacquire the missing squad guide near the actual sigil landing without leaving the arena', () => {
        for (const [x, z] of [[2702, 9173], [2729, 9200], [2700, 9202], [2729, 9173]] as const) {
            const entry = { x, z };
            const afterTalk = { worldX: x + 5, worldZ: z - 5, level: 1 };
            expect(battleGuideApproach(entry, afterTalk, false)).toEqual(entry);
            expect(battleGuideApproach(entry, afterTalk, true)).toBeNull();
            expect(battleGuideApproach(entry, { ...afterTalk, level: 0 }, false)).toBeNull();
            expect(battleGuideApproach(entry, { worldX: x, worldZ: z, level: 1 }, false)).toBeNull();
            expect(battleGuideApproach(undefined, afterTalk, false)).toBeNull();
        }
    });
    test('garden cover starts before the adjacent guard publishes its target', () => {
        const guard = { name: 'Monkey Guard', distance: 2, targetIndex: -1 };
        expect(gardenGuardThreat(guard, 3)).toBe(true);
        expect(gardenGuardThreat({ ...guard, name: 'Monkey Archer' }, 3)).toBe(false);
        expect(gardenGuardThreat({ ...guard, distance: 3 }, 3)).toBe(false);
        expect(gardenGuardThreat({ ...guard, distance: 3, targetIndex: 32771 }, 3)).toBe(true);
        expect(gardenGuardThreat({ ...guard, targetIndex: 32772 }, 3)).toBe(false);
        expect(gardenGuardThreat({ ...guard, distance: 4, targetIndex: 32771 }, 3)).toBe(false);
        const pursuit = { ...guard, distance: 4, targetIndex: 32771, tileX: 2788, tileZ: 2783, size: 2 };
        const turn = { worldX: 2787, worldZ: 2788 };
        expect(gardenGuardThreat(pursuit, 3, turn)).toBe(true);
        expect(gardenGuardThreat({ ...pursuit, targetIndex: 32772 }, 3, turn)).toBe(false);
        expect(gardenGuardThreat({ ...pursuit, targetIndex: -1 }, 3, turn)).toBe(false);
        expect(gardenGuardThreat({ ...pursuit, tileX: 2791, tileZ: 2787 }, 3, turn)).toBe(false);
        expect(gardenGuardThreat({ ...pursuit, tileX: 2787, tileZ: 2786 }, 3, { worldX: 2783, worldZ: 2786 })).toBe(false);
    });

    test('the 37 HP route saves a bite for real damage and keeps two market hits plus poison covered', () => {
        const pos = { worldX: 2778, worldZ: 2785 };
        expect(atollEatAt(pos, false, 37)).toBe(30);
        expect(atollEatAt(pos, false, 75)).toBe(47);
        // A 15 from the jungle scorpion outside the garden trips the 30 HP flee guard.
        expect(atollEatAt({ worldX: 2779, worldZ: 2765 }, false, 76) + 1 - 15 - 2).toBeGreaterThan(30);
        expect(atollEatAt(pos, true, 37)).toBe(0);
        expect(atollEatAt({ ...pos, worldZ: 9104 }, false, 37)).toBe(30);
    });

    test('the prayer is on before the first attack of an NPC on the way', () => {
        const at = { worldX: 2776, worldZ: 9130 };
        const npc = (name: string, dx: number) => ({ name, x: at.worldX + dx, z: at.worldZ });
        expect([4, 5].map(dx => atollPrayer(at, [npc('Monkey Zombie', dx)]))).toEqual([14, null]);
        expect(atollPrayer(at, [npc('Monkey Archer', 9), npc('Monkey Zombie', 4)])).toBe(13);
        expect(atollPrayer(at, [npc('Monkey Archer', 9), npc('Scorpion', 2)])).toBe(14);
        expect(atollPrayer(at, [npc('Monkey Archer', 9), npc('Jungle spider', 1)])).toBe(13);
        expect(atollPrayer(at, [npc('Bird', 1)])).toBeNull();
    });

    test('a meal comes before the flight in the tunnel', () => {
        // The flee guard runs at 30% of the Hitpoints, with 15 meals still in the pack (2761,9143 and 2696,9128).
        for (const at of [{ worldX: 2761, worldZ: 9143 }, { worldX: 2696, worldZ: 9128 }, { worldX: 2690, worldZ: 9100 }]) {
            expect(atollEatAt(at, false, 75) - 7).toBeGreaterThan(fleeHpLine(75, 0.3, null, 0));
            expect(atollEatAt(at, true, 75)).toBe(0);
        }
    });

    test('heal before two archer hits or a market hit can force flight on the exposed approach', () => {
        for (const [worldX, worldZ, hp] of [[2726,2743,25], [2765,2704,23], [2772,2801,28], [2801,2785,36]]) {
            const pos = { worldX, worldZ };
            const line = atollEatAt(pos, false);
            expect(line).toBeGreaterThanOrEqual(hp);
            expect(line + 1 - 14 - 2).toBeGreaterThan(2 * 14);
            expect(atollEatAt(pos, true)).toBe(0);
        }
        expect(atollEatAt({ worldX: 2445, worldZ: 3501 }, false)).toBe(0);
        expect(atollEatAt(null, false)).toBe(0);
    });
    test('a stalled temple edge stops after two movement ticks and suppresses both retries', () => {
        const stalled = templeEdgeStall();
        const tile = { worldX: 2801, worldZ: 2785 };
        let clicks = 0;
        for (let t = 5970; t < 6174; t++) {
            if (!stalled(tile,t) && !stalled(tile,t)) clicks++;
        }
        expect(clicks).toBe(2);
        expect(stalled({ ...tile, worldZ: 2784 },6174)).toBe(true);
        const south = templeEdgeStall();
        expect(south(tile,1)).toBe(false);
        expect(south(undefined,2)).toBe(false);
        expect(south(tile,3)).toBe(false);
        expect(south({ ...tile, worldZ:2784 },4)).toBe(false);
        expect(south({ ...tile, worldZ:2783 },5)).toBe(false);
    });
    test('all nine temple yard approaches turn north of the fatal market lane', () => {
        for (const startX of [2785,2786,2787]) for (const startZ of [2787,2788,2789]) {
            let x=startX, z=startZ;
            for (const target of [GARDEN_BEND, { x:2749, z:2800 }, { x:2746, z:2800 }]) {
                for (const turn of findLongPath(0,x,z,target.x,target.z)) {
                    while (x!==turn.x || z!==turn.z) {
                        x+=Math.sign(turn.x-x);
                        z+=Math.sign(turn.z-z);
                        if (x<=2762) expect(z).toBeGreaterThanOrEqual(2799);
                    }
                }
                expect([x,z]).toEqual([target.x,target.z]);
            }
        }
    });
    test('a full mixed volley at the garden cannot be covered by the general 22 HP eater', () => {
        const floor = gardenEntryHp(77);
        expect(floor).toBe(53);
        expect(gardenCrossingReady(24, floor, 46, true)).toBe(false);
        expect(gardenCrossingReady(33, floor, 46, true)).toBe(false);
        expect(gardenCrossingReady(floor - 1, floor, 46, true)).toBe(false);
        expect(gardenCrossingReady(floor, floor, 46, true)).toBe(true);
        expect(gardenCrossingReady(77, floor, 0, true)).toBe(false);
        expect(gardenCrossingReady(77, floor, 46, false)).toBe(false);
        expect(gardenWalkPrayer(true)).toBe(14);
        expect(gardenWalkPrayer(false)).toBe(13);
    });

    test('lower HP entrants cannot count an unobserved heal or just one protected hit', () => {
        expect(gardenEntryHp(37)).toBe(37);
        expect(gardenEntryHp(24)).toBeGreaterThan(24);
        expect(gardenCrossingReady(36, gardenEntryHp(37), 22, true)).toBe(false);
    });
    test('sigil entry leaves room for a full hit while retaining the higher-level reserve', () => {
        expect(sigilEntryHp(37, true)).toBe(33);
        expect(sigilEntryHp(37, false)).toBe(29);
        expect(sigilEntryHp(99, true)).toBe(91);
    });

    test('both dungeon paths avoid all timed floor, spring and wall triggers while running', () => {
        const traps = new Set<string>();
        for (const region of [42, 43]) {
            const map = readFileSync(new URL(`../../../vendor/rs-sdk/server/content/maps/m${region}_142.jm2`, import.meta.url), 'utf8');
            for (const [, x, z] of map.matchAll(/^0 (\d+) (\d+): (?:4882|4883|4886) /gm)) {
                traps.add(`${region * 64 + Number(x)},${142 * 64 + Number(z)}`);
            }
        }
        expect(traps.size).toBe(74);
        for (const direction of ['inward', 'outward'] as const) {
            let x = direction === 'inward' ? 2764 : 2804;
            let z = direction === 'inward' ? 9103 : 9145;
            for (const stop of dungeonStops(direction)) {
                expect(stop.tol).toBe(0);
                let steps = 0;
                for (const turn of findLongPath(0, x, z, stop.x, stop.z)) {
                    while (x !== turn.x || z !== turn.z) {
                        x += Math.sign(turn.x - x);
                        z += Math.sign(turn.z - z);
                        if (++steps % 2 === 0) expect(traps.has(`${x},${z}`)).toBe(false);
                    }
                }
                expect([x, z]).toEqual([stop.x, stop.z]);
                expect(traps.has(`${x},${z}`)).toBe(false);
            }
            expect([x, z]).toEqual(direction === 'inward' ? [2803, 9145] : [2763, 9104]);
        }
    });
    test('a blocked west approach moves to the gate and never loops or crosses the fence', () => {
        initPathfinding();
        const gate = { x: 2601, z: 3276 }, target = { x: 2602, z: 3274 };
        const step = (p: typeof gate, dx: number, dz: number) => grid.canTravel(0, p.x, p.z, dx, dz, 1, 0, grid.CollisionType.NORMAL);
        const visible = (p: typeof gate) => p.x === gate.x && p.z === gate.z;
        expect(minderApproach({ x: 2600, z: 3276 }, [target], visible, step)).toEqual({ tile: gate, target });
        expect(minderApproach(gate, [target], visible, step)?.tile).toBe(gate);
        expect(minderApproach(gate, [target], () => false, step)).toBeUndefined();
        expect(minderApproach({ x: 2600, z: 3273 }, [target], () => true, step)).toBeUndefined();
        expect(inMonkeyCage({ x: 2606, z: 3275 })).toBe(false);
    });
    test('route chain 50615899962 seed 8 can reach the west minder without waiting for a southern spawn', () => {
        initPathfinding();
        const gate = { x: 2601, z: 3276 };
        const west = { x: 2598, z: 3279 };
        const minders = [west, { x: 2597, z: 3274 }, { x: 2608, z: 3282 }];
        expect(minders.some(n => minderInSight(gate, n))).toBe(false);
        const step = (p: typeof gate, dx: number, dz: number) => grid.canTravel(0, p.x, p.z, dx, dz, 1, 0, grid.CollisionType.NORMAL);
        const sight = (a: typeof gate, b: typeof gate) => grid.hasLineOfSight(0, a.x, a.z, b.x, b.z, 1, 1, 1, 1, 0x100000);
        const alt = minderApproach(gate, minders, sight, step);
        expect(alt?.target).toBe(west);
        expect(alt?.tile).not.toEqual(gate);
        expect(step(gate, alt!.tile.x - gate.x, alt!.tile.z - gate.z)).toBe(true);
        const monkey = { x: 2602, z: 3282 };
        expect(minderApproach(monkey, minders, sight, step)).toEqual({ tile: monkey, target: west });
    });
    test('a blocked loaded ray cannot be replaced with a stale talk target', () => {
        const flags = new Int32Array(104 * 104);
        const ray = guardianLoadedSight({ mapBuildBaseX: 2560, mapBuildBaseZ: 3232, minusedlevel: 0, collision: [{ flags }], ensureCollision: () => {} });
        const from = { x: 2601, z: 3276 }, south = { x: 2601, z: 3274 };
        const sight = (a: typeof from, b: typeof from) => ray({ ...a, level: 0 }, { ...b, size: 1 });
        expect(minderApproach(from, [south], sight, () => false)?.target).toBe(south);
        flags[41 * 104 + 43] = 0x20000;
        expect(minderApproach(from, [south], sight, () => false)).toBeUndefined();
        expect(minderApproach(from, [from], sight, () => false)).toBeUndefined();
    });
    test('a loc click that moves nothing in 2 ticks was dropped by the server', () => {
        const door = { x: 2802, z: 2759 }, throne = { x: 2802, z: 2765 };
        // Chain 50373523891 seed 8: the click at the hall door, the player still there 2 ticks on.
        expect(opClickDropped(door, door, throne, 2, -1, false)).toBe(true);
        expect(opClickDropped(door, door, throne, 1, -1, false)).toBe(false);
        expect(opClickDropped(door, { x: 2802, z: 2761 }, throne, 2, -1, false)).toBe(false);
        expect(opClickDropped(door, door, throne, 2, 828, false)).toBe(false);
        expect(opClickDropped(door, door, throne, 2, -1, true)).toBe(false);
        // Beside the loc, the op runs where the player stands.
        expect(opClickDropped(door, door, { x: 2802, z: 2760 }, 3, -1, false)).toBe(false);
    });
    test('a hit in a crate search that closes the page before it shows counts as closed', () => {
        // Seed 8 of quester:quest:mm: the denture crate op ran at tick 524, a warehouse spider hit at 526, and no page showed.
        const at = { x: 2768, z: 2769 }, crate = { x: 2767, z: 2769 };
        expect(opPageClosedByHit(at, crate, 524, 526, 528, -1, false)).toBe(true);
        expect(opPageClosedByHit(at, crate, 524, 526, 527, -1, false)).toBe(false);
        expect(opPageClosedByHit(at, crate, 524, 526, 528, -1, true)).toBe(false);
        expect(opPageClosedByHit(at, crate, 524, 526, 528, 828, false)).toBe(false);
        // A hit before the player stopped, or no hit, closes nothing.
        expect(opPageClosedByHit(at, crate, 524, 520, 530, -1, false)).toBe(false);
        expect(opPageClosedByHit(at, crate, 524, undefined, 530, -1, false)).toBe(false);
        // Out of reach, the op has not run yet.
        expect(opPageClosedByHit({ x: 2770, z: 2769 }, crate, 524, 526, 528, -1, false)).toBe(false);
    });
    test('the minder talk waits for a minder south of the cage gate', () => {
        const call = { x: 2601, z: 3276 };
        // Fired on chain 50373523891 seeds 7, 9 and 8.
        expect(minderInSight(call, { x: 2601, z: 3274 })).toBe(true);
        expect(minderInSight(call, { x: 2602, z: 3274 })).toBe(true);
        expect(minderInSight(call, { x: 2603, z: 3274 })).toBe(true);
        // Never fired: the locs at 2602,3276 and 2603,3276 block the line.
        expect(minderInSight(call, { x: 2603, z: 3275 })).toBe(false);
        expect(minderInSight(call, { x: 2604, z: 3275 })).toBe(false);
        expect(minderInSight(call, { x: 2606, z: 3276 })).toBe(false);
        expect(minderInSight(call, { x: 2604, z: 3274 })).toBe(false);
        expect(minderInSight(call, { x: 2606, z: 3275 })).toBe(false);
        expect(minderInSight(call, { x: 2596, z: 3277 })).toBe(false);
        // Another tile: no rule, any minder.
        expect(minderInSight({ x: 2604, z: 3281 }, { x: 2606, z: 3276 })).toBe(true);
    });
    test('a meal arriving mid-purchase cannot close the waiter shop', () => {
        const waiter = {worldX:2448,worldZ:3501,level:1};
        expect(waiterTrading(true, waiter)).toBe(true);
        expect(waiterTrading(false, waiter)).toBe(false);
        expect(waiterTrading(true, {worldX:2757,worldZ:2770,level:0})).toBe(false);
    });
    test('reserved Tutab money cannot disguise a food shortage at the Grand Tree', () => {
        expect(atollRestock(true, 12, 75, 0, 2124, 2000)).toEqual({minimum:7, wanted:7, target:8, withdraw:1572});
        expect(atollRestock(true, 39, 75, 1, 2000, 2000)).toEqual({minimum:4, wanted:4, target:5, withdraw:848});
        expect(atollRestock(true, 15, 75, 6, 2000, 2000).withdraw).toBe(0);
        expect(atollRestock(false, 32, 75, 7, 2124, 2000).withdraw).toBe(2676);
    });
    test('the return before the second tunnel walk fills the pack at the bank it passes, and only a real shortage ends it', () => {
        // Practice seed 32 passed the bank with 12 meals and came out of the tunnel with none.
        expect(atollRestock(false, 50, 75, 12, 5000, 2000, true)).toEqual({ minimum: 8, wanted: 15, target: 18, withdraw: 0 });
        expect(atollRestock(false, 50, 75, 12, 5000, 2000)).toMatchObject({ minimum: 8, wanted: 8, target: 15 });
        // The monkey leg after it keeps its own small count.
        expect(atollRestock(true, 39, 75, 5, 5000, 2000, true)).toMatchObject({ minimum: 4, wanted: 4, target: 5 });
    });
    test('a return crossing takes the banked meals before the waiter\'s, the best first', () => {
        const bank = (rows: Record<number, number>) => (id: number) => rows[id] ?? 0;
        // The bank of the row after its first two crossings: 95 coins, 5 cakes and 13 salmon.
        expect(atollBankMeals(9, bank({ 329: 13, 1891: 5 }))).toEqual([{ id: 1891, amount: 5 }, { id: 329, amount: 4 }]);
        expect(atollBankMeals(9, bank({ 329: 3 }))).toEqual([{ id: 329, amount: 3 }]);
        expect(atollBankMeals(0, bank({ 329: 13 }))).toEqual([]);
        expect(atollBankMeals(-2, bank({ 329: 13 }))).toEqual([]);
    });
    test('only spare cash above the meal and Dragon Slayer budgets funds travel', () => {
        expect(tutabTravelBudget(2000, 19000)).toBe(2000);
        expect(tutabTravelBudget(2000, 18999)).toBe(0);
        expect(tutabTravelBudget(2000, 0)).toBe(0);
    });

    test('MM_LAWS buys the laws that the later rows are short of, and no more than the coins above the meals allow', () => {
        // Live Haggisnt came to the quest with 8 laws, because the shelf of Lundail held 19, and bought none here.
        expect(tutabLawPlan({ want: 60, owned: 8, casts: 3, coins: 20_000, meals: 2_000 })).toEqual({ laws: 55, coins: 2_816 });
        // Half the coins buy more than half the laws: the price rises with each unit.
        const short = tutabLawPlan({ want: 60, owned: 8, casts: 3, coins: 3_408, meals: 2_000 });
        expect(short.laws).toBeGreaterThan(28);
        expect(short.coins).toBeLessThanOrEqual(1_408);
        expect(tutabLawPlan({ want: 60, owned: 82, casts: 3, coins: 20_000, meals: 2_000 })).toEqual({ laws: 0, coins: 0 });
        expect(tutabLawPlan({ want: 60, owned: 0, casts: 3, coins: 1_900, meals: 2_000 })).toEqual({ laws: 0, coins: 0 });
        expect(tutabLawPlan({ want: 0, owned: 0, casts: 3, coins: 20_000, meals: 2_000 })).toEqual({ laws: 0, coins: 0 });
    });
    test('the law order needs one slot above the reserve, and none with a law in the pack', () => {
        expect(tutabLawOrder(7, 0, 55)).toEqual([{ id: 563, count: 55 }]);
        expect(tutabLawOrder(6, 0, 55)).toEqual([]);
        expect(tutabLawOrder(2, 4, 55)).toEqual([{ id: 563, count: 55 }]);
        expect(tutabLawOrder(20, 4, 0)).toEqual([]);
    });

    test('use surplus bananas on the zoo walk only for HP and missing Tutab slots', () => {
        const air = (id: number) => id === 556 ? 19 : 0;
        expect(tutabBananas(5, air, 4, 23)).toBe(4);
        expect(tutabBananas(4, air, 6, 22)).toBe(5);
        expect(tutabBananas(9, air, 2, 21)).toBe(0);
        expect(tutabBananas(4, air, 6, 5)).toBe(2);
        expect(tutabBananas(4, air, 6, 1)).toBe(0);
        expect(tutabBananas(4, air, 6, -1)).toBe(0);
        expect(tutabBananas(5, () => 0, 2, 23)).toBe(2);
    });
    test('buy the missing teleport runes only with room for the sigil and quest rewards', () => {
        const held = (id: number) => id === 556 ? 19 : 0;
        expect(tutabTravelOrder(10, held)).toEqual([
            { id: 563, count: 20 }, { id: 556, count: 81 }, { id: 554, count: 10 },
            { id: 555, count: 10 }, { id: 557, count: 10 },
        ]);
        expect(tutabTravelOrder(9, held)).toEqual([
            { id: 563, count: 20 }, { id: 556, count: 81 }, { id: 554, count: 10 }, { id: 555, count: 10 },
        ]);
        const empty = () => 0;
        expect(tutabTravelOrder(7, empty)).toEqual([]);
        expect(tutabTravelOrder(8, empty)).toEqual([{ id: 563, count: 20 }, { id: 556, count: 100 }]);
        expect(tutabTravelOrder(9, empty).map(x => x.id)).toEqual([563, 556, 554]);
        expect(tutabTravelOrder(8, held).map(x => x.id)).toEqual([563, 556, 554]);
        expect(tutabTravelOrder(6, held)).toEqual([]);
        expect(tutabTravelOrder(5, () => 1)).toEqual([]);
        for (let mask = 0; mask < 32; mask++) {
            const held = (id: number) => mask & (1 << [563, 556, 554, 555, 557].indexOf(id)) ? 1 : 0;
            for (let free = 6; free <= 11; free++) {
                const order = tutabTravelOrder(free, held);
                expect(order.filter(item => !held(item.id)).length).toBeLessThanOrEqual(free - 6);
            }
        }
        expect(tutabTravelOrder(15, () => 100)).toEqual([]);
    });
    test('bridgeStagingWaypoints stages at (2790,2749), 12 tiles west of Dugopul and an even number of steps from the ladder', () => {
        const dug = { x: 2802, z: 2746 };
        const fromWh = bridgeStagingWaypoints({ x: 2764, z: 2763 });
        expect(fromWh).toEqual([
            { x: 2786, z: 2758, tol: 1 },
            { x: 2790, z: 2749, tol: 0 },
        ]);
        for (const p of fromWh) {
            expect(Math.max(Math.abs(p.x - dug.x), Math.abs(p.z - dug.z))).toBeGreaterThanOrEqual(11);
        }

        const { x, z } = fromWh.at(-1)!;
        const steps = findLongPath(0, x, z, 2803, 2735).reduce((n: number, t: { x: number; z: number }, i: number, all: { x: number; z: number }[]) => {
            const last = all[i - 1] ?? { x, z };
            return n + Math.max(Math.abs(t.x - last.x), Math.abs(t.z - last.z));
        }, 0);
        expect(steps).toBe(14);

        const fromJail = bridgeStagingWaypoints({ x: 2771, z: 2796 });
        expect(fromJail[fromJail.length - 1]).toEqual({ x: 2790, z: 2749, tol: 0 });

        const fromGarden = bridgeStagingWaypoints({ x: 2746, z: 2800 });
        expect(fromGarden[0]).toEqual({ x: 2749, z: 2800, tol: 1 });
        expect(fromGarden[fromGarden.length - 1]).toEqual({ x: 2790, z: 2749, tol: 0 });
        expect(bridgeStagingWaypoints({ x: 2791, z: 2747 })).toEqual([]);
        expect(bridgeStagingWaypoints({ x: 2790, z: 2749 })).toEqual([]);
    });

    test('planTempleEscape handles Seed 9 landing, ladder-only exits, diagonal blocks, boxed trapdoor, and wait', () => {
        // Seed 9 landing (2805,2784) with guard at (2806,2783) walks directly west out to the temple floor.
        expect(planTempleEscape({ x: 2805, z: 2784 }, [{ x: 2806, z: 2783 }, { x: 2803, z: 2785 }])).toEqual({
            kind: 'floor',
            target: { x: 2801, z: 2784 },
        });

        // West & south blocked, only (2806,2785) reachable -> ladder (never walking onto ladder 2805,2785).
        expect(planTempleEscape(
            { x: 2805, z: 2784 },
            [{ x: 2803, z: 2784 }, { x: 2804, z: 2782 }, { x: 2805, z: 2782 }, { x: 2805, z: 2786 }],
        )).toEqual({ kind: 'ladder' });

        // Diagonal corner-cut prevention: (2805,2784) cannot clip NE past ladder (2805,2785) and guard (2806,2784) to reach (2806,2785).
        expect(planTempleEscape(
            { x: 2805, z: 2784 },
            [{ x: 2803, z: 2782 }, { x: 2803, z: 2784 }, { x: 2805, z: 2782 }, { x: 2806, z: 2783 }],
        )).toEqual({ kind: 'wait' });

        // At (2806,2785) hemmed in north/south -> climb ladder immediately.
        expect(planTempleEscape({ x: 2806, z: 2785 }, [{ x: 2805, z: 2783 }, { x: 2805, z: 2786 }])).toEqual({
            kind: 'ladder',
        });

        // Completely boxed at (2806,2784) with neither floor nor (2806,2785) reachable -> trapdoor retry.
        expect(planTempleEscape({ x: 2806, z: 2784 }, [{ x: 2804, z: 2783 }, { x: 2805, z: 2785 }, { x: 2806, z: 2782 }])).toEqual({
            kind: 'trapdoor',
        });

        // Boxed away from trapdoor -> wait for a guard to shift.
        expect(planTempleEscape({ x: 2805, z: 2784 }, [{ x: 2803, z: 2784 }, { x: 2805, z: 2782 }, { x: 2806, z: 2783 }, { x: 2806, z: 2785 }])).toEqual({
            kind: 'wait',
        });
    });

    test('templeGuardToClear names the guard whose death opens the floor, else the ladder', () => {
        // A way out already: no guard to kill.
        expect(templeGuardToClear({ x: 2805, z: 2784 }, [{ x: 2806, z: 2783 }, { x: 2803, z: 2785 }])).toBeNull();
        // Boxed at (2805,2784): the west guard (2803,2784) holds the floor way; with it dead the floor opens.
        const west = { x: 2803, z: 2784 };
        const box = [west, { x: 2805, z: 2782 }, { x: 2806, z: 2783 }, { x: 2806, z: 2785 }];
        expect(planTempleEscape({ x: 2805, z: 2784 }, box).kind).toBe('wait');
        expect(templeGuardToClear({ x: 2805, z: 2784 }, box)).toBe(west);
        // The floor and the ladder held, the east corridor open: walk to its top (2808,2781) by 2807,2782, kill nothing.
        const eastOpen = [{ x: 2803, z: 2781 }, { x: 2803, z: 2783 }, { x: 2803, z: 2785 }, { x: 2803, z: 2787 }, { x: 2805, z: 2785 }];
        expect(planTempleEscape({ x: 2806, z: 2783 }, eastOpen)).toEqual({ kind: 'floor', target: { x: 2808, z: 2781 } });
        expect(templeGuardToClear({ x: 2806, z: 2783 }, eastOpen)).toBeNull();
        expect(planTempleEscape({ x: 2808, z: 2782 }, [])).toEqual({ kind: 'floor', target: { x: 2808, z: 2781 } });
        // Boxed at (2806,2784): only the ladder guard's death opens a way (the ladder tile 2806,2785).
        const ladderGuard = { x: 2806, z: 2785 };
        const corner = [{ x: 2803, z: 2783 }, { x: 2804, z: 2782 }, { x: 2805, z: 2782 }, ladderGuard, { x: 2804, z: 2784 }, { x: 2807, z: 2782 }];
        expect(planTempleEscape({ x: 2806, z: 2784 }, corner).kind).not.toBe('floor');
        const pick = templeGuardToClear({ x: 2806, z: 2784 }, corner);
        expect(pick).not.toBeNull();
        expect(planTempleEscape({ x: 2806, z: 2784 }, corner.filter(g => g !== pick)).kind).not.toBe('wait');
    });

    test('templeEscapePath walks out of the plan-stages seed 9 box along z 2788', () => {
        // Run 47658414519 seed 9 (reproduced from 15-knight-coins.sav), t=2112: the bot at 2807,2787, four guards in
        // the room. The greedy step swung between 2807,2787 and 2807,2786 for 500 ticks.
        const guards = [{ x: 2805, z: 2786 }, { x: 2806, z: 2783 }, { x: 2803, z: 2784 }, { x: 2803, z: 2786 }, { x: 2800, z: 2788 }];
        const plan = planTempleEscape({ x: 2807, z: 2787 }, guards);
        expect(plan.kind).toBe('floor');
        const way = templeEscapePath({ x: 2807, z: 2787 }, guards);
        expect(way[0]).toEqual({ x: 2807, z: 2788 });
        if (plan.kind === 'floor') expect(way[way.length - 1]).toEqual(plan.target);
        for (const [i, s] of way.entries()) {
            const prev = i === 0 ? { x: 2807, z: 2787 } : way[i - 1]!;
            expect(Math.max(Math.abs(s.x - prev.x), Math.abs(s.z - prev.z))).toBe(1);
            expect(guards.some(g => s.x >= g.x && s.x < g.x + 2 && s.z >= g.z && s.z < g.z + 2)).toBe(false);
        }
        // t=2137: a guard on 2802,2788 shuts the z 2788 row at the floor's edge; the way is still out or none.
        const later = [{ x: 2805, z: 2786 }, { x: 2804, z: 2782 }, { x: 2803, z: 2784 }, { x: 2802, z: 2786 }, { x: 2802, z: 2788 }];
        const p2 = planTempleEscape({ x: 2807, z: 2786 }, later);
        expect(templeEscapePath({ x: 2807, z: 2786 }, later).length > 0).toBe(p2.kind === 'floor' || p2.kind === 'ladder');
        // On the way out: no steps.
        expect(templeEscapePath({ x: 2801, z: 2785 }, guards)).toEqual([]);
    });

    test('templeBlockingGuards keeps only the trapdoor guards, so a temple guard does not box the bot', () => {
        // Hosted run 47661331088 seed 9, t=1632: the bot at 2804,2788 with guards on 2803,2786, 2805,2787 and 2802,2788.
        // Counting all three, there is no way out; the bot walked through the guard on 2802,2788.
        const npcs = [
            { id: TEMPLE_TRAPDOOR_GUARD, name: 'Monkey Guard', x: 2804, z: 2787, tileX: 2803, tileZ: 2786, size: 2 },
            { id: TEMPLE_TRAPDOOR_GUARD, name: 'Monkey Guard', x: 2806, z: 2788, tileX: 2805, tileZ: 2787, size: 2 },
            { id: 1459, name: 'Monkey Guard', x: 2803, z: 2789, tileX: 2802, tileZ: 2788, size: 2 },
            { id: 1463, name: 'Monkey', x: 2801, z: 2786 },
        ];
        const all = npcs.filter(n => /guard/i.test(n.name)).map(n => ({ x: n.tileX!, z: n.tileZ!, size: 2 }));
        expect(templeEscapePath({ x: 2804, z: 2788 }, all)).toEqual([]);
        const blocking = templeBlockingGuards(npcs);
        expect(blocking.map(g => `${g.x},${g.z}`)).toEqual(['2803,2786', '2805,2787']);
        expect(templeEscapePath({ x: 2804, z: 2788 }, blocking)[0]).toEqual({ x: 2803, z: 2788 });
        // With no type id, the name decides.
        expect(templeBlockingGuards([{ name: 'Monkey Guard', x: 2803, z: 2789 }]).length).toBe(1);
    });

    // SW tiles from the practice traces (extra:ironman-mm-jail seeds 7-9): the active guard leaves route stop 10
    // (2772,2801) west at 2771,2801, walks down the column to stop 11 (2770,2798) and on to stop 12 (2768,2798); the
    // other guard rests at 2768,2803.
    const REST = { x: 2768, z: 2803, prevX: 2767, prevZ: 2803 };
    test('ravine staging skips exactly five delayed input passes, even if polling misses a tick', () => {
        const arrival = 24084;
        for (let t = arrival; t < arrival + 5; t++) expect(jailStagingWalkReady(arrival, t)).toBe(false);
        expect(jailStagingWalkReady(arrival, arrival + 5)).toBe(true);
        expect(jailStagingWalkReady(arrival, arrival + 7)).toBe(true);
    });

    test('the sigil camera and Garkor page block equips until the first actionable tick', () => {
        expect(battleWieldReady(3548, undefined, false)).toBe(false);
        expect(battleWieldReady(3549, 3549, false)).toBe(false);
        expect(battleWieldReady(3550, 3549, false)).toBe(true);
        expect(battleWieldReady(3550, undefined, true)).toBe(true);
    });

    test('guard re-jails and starts inside the cell accept staging on the first tick', () => {
        expect(jailStagingWalkReady(undefined, 24297)).toBe(true);
        expect(jailStagingWalkReady(undefined, 0)).toBe(true);
    });

    test('jailPickBranch picks only behind the active guard as it leaves the lane', () => {
        expect(jailPickBranch([{ x: 2771, z: 2801, prevX: 2772, prevZ: 2801 }, REST], 0)).toBe('outbound');
        expect(jailPickBranch([{ x: 2770, z: 2800, prevX: 2770, prevZ: 2801 }, REST], 0)).toBe('outbound');
        // Paused on stop 11: the last different tile (2770,2799) still says it came down the column.
        expect(jailPickBranch([{ x: 2770, z: 2798, prevX: 2770, prevZ: 2799 }, REST], 0)).toBe('outbound');
        // The next guard on its way in (stop 0 -> 1 -> 2) goes east and north up the column: no pick.
        expect(jailPickBranch([{ x: 2770, z: 2799, prevX: 2770, prevZ: 2798 }, { x: 2767, z: 2802 }], 0)).toBe('wait');
        expect(jailPickBranch([{ x: 2771, z: 2801, prevX: 2770, prevZ: 2801 }, { x: 2767, z: 2802 }], 0)).toBe('wait');
        // Paused on stop 10 (same tile as stops 2 and 6), on the door stops, on stop 12, or with no last tile: no pick.
        expect(jailPickBranch([{ x: 2772, z: 2801, prevX: 2772, prevZ: 2800 }, REST], 0)).toBe('wait');
        expect(jailPickBranch([{ x: 2771, z: 2796, prevX: 2772, prevZ: 2796 }, REST], 0)).toBe('wait');
        expect(jailPickBranch([{ x: 2768, z: 2798, prevX: 2769, prevZ: 2798 }, REST], 0)).toBe('wait');
        expect(jailPickBranch([{ x: 2770, z: 2800 }, REST], 0)).toBe('wait');
        // The other guard off the rest room (it is the active one): no pick.
        expect(jailPickBranch([{ x: 2770, z: 2800, prevX: 2770, prevZ: 2801 }, { x: 2768, z: 2799, prevX: 2768, prevZ: 2800 }], 0)).toBe('wait');
        // Stepping west off stop 11 (2770,2798 -> 2769,2798) still leaves the lane clear while the other rests.
        expect(jailPickBranch([{ x: 2769, z: 2798, prevX: 2770, prevZ: 2798 }, REST], 0)).toBe('outbound');
        // Fallback after JAIL_FALLBACK_ITER loops: no guard within 4 tiles of 2771,2796.
        expect(jailPickBranch([{ x: 2772, z: 2801, prevX: 2772, prevZ: 2800 }, REST], JAIL_FALLBACK_ITER)).toBe('fallback');
        expect(jailPickBranch([{ x: 2772, z: 2797, prevX: 2772, prevZ: 2798 }, REST], JAIL_FALLBACK_ITER)).toBe('wait');
    });

    test('jailExitTicks counts the rest of the guard shift that the live tick record shows', () => {
        // FastHaggis, second jail wait: in at 2770,2799 on tick 616, down on 628, out of the lane on 708.
        expect(jailExitTicks([{ x: 2770, z: 2799, prevX: 2770, prevZ: 2798, stood: 0 }, REST])).toEqual([92]);
        expect(jailExitTicks([{ x: 2772, z: 2801, prevX: 2771, prevZ: 2801, stood: 0 }, REST])).toEqual([88]);
        // The two rounds of the lane look the same: 40 ticks apart.
        expect(jailExitTicks([{ x: 2772, z: 2800, prevX: 2772, prevZ: 2801, stood: 0 }, REST])).toEqual([40, 80]);
        expect(jailExitTicks([{ x: 2771, z: 2796, prevX: 2772, prevZ: 2796, stood: 3 }, REST])).toEqual([25, 65]);
        expect(jailExitTicks([{ x: 2772, z: 2801, prevX: 2772, prevZ: 2800, stood: 7 }, REST])).toEqual([1, 41]);
        // First seen standing: the least that fits. Leaving or resting guards: a whole shift. No guard: nothing known.
        expect(jailExitTicks([{ x: 2771, z: 2796 }, REST])[0]).toBe(21);
        expect(jailExitTicks([{ x: 2770, z: 2799, prevX: 2770, prevZ: 2800, stood: 0 }, REST])).toEqual([94]);
        expect(jailExitTicks([])).toEqual([]);
    });

    test('jailExitNarrow keeps what an earlier look at the guards rules out', () => {
        // Hosted run 51321955230 melee seed 7: exits 4 or 44, a login 42 ticks later, and a guard first seen standing.
        expect(jailExitNarrow([13, 29, 53, 69], [4, 44], 42)).toEqual([76]);
        expect(jailExitNarrow([21, 61], [76], 11)).toEqual([65]);
        // The guard goes down the lane again and does not leave: the first of 4 and 44 is out.
        expect(jailExitNarrow([40, 80], [4, 44], 4)).toEqual([40]);
        // A failed pick: the next exit is one period after the one that the bot saw.
        expect(jailExitNarrow([94], [1], 7)).toEqual([108]);
        // Nothing known, or nothing that agrees.
        expect(jailExitNarrow([40, 80], [], 0)).toEqual([40, 80]);
        expect(jailExitNarrow([88], [30], 5)).toEqual([88]);
    });

    test('a jail relog waits out only what costs more than the relog', () => {
        expect(jailRelogPays([88], 17)).toBe(true);
        expect(jailRelogPays([19], 17)).toBe(false);
        expect(jailRelogPays([5, 45], 17)).toBe(false);
        expect(jailRelogPays([20, 60], 17)).toBe(true);
        expect(jailRelogPays([], 17)).toBe(false);
        // A near exit is waited out: past it, the other one is certain.
        expect(jailRelogPays([4, 44], 3)).toBe(false);
        expect(jailRelogPays([44], 3)).toBe(true);
    });

    test('auntLoginWait lands in the garden only while the aunt stays away', () => {
        const need = 14;
        // Live FastHaggis: the bananas go at 1580 with the aunt in her house, and she is away for 76 ticks more.
        for (const [x, z, stood] of [[2733, 2792, 0], [2742, 2794, 3], [2743, 2792, 30], [2737, 2794, 10], [2741, 2786, 1]] as const) {
            for (const dial of [3, 17]) for (const elapsed of [1, 45, 120]) {
                const wait = auntLoginWait({ x, z }, stood, elapsed, dial, need);
                expect(wait).toBeLessThan(AUNT_LAP_TICKS);
                // Her place on each arrival tick, played forward from the forecast that the garden jobs use.
                const ahead = (t: number): number => (elapsed + wait + t) % AUNT_LAP_TICKS;
                const toGarden = auntTicksToGarden({ x, z }, stood)!;
                if (toGarden > 0) {
                    const due = toGarden % AUNT_LAP_TICKS, first = ahead(Math.floor(dial / 4)), last = ahead(dial + need);
                    if (first <= last) expect(due < first || due > last).toBe(true);
                }
            }
        }
        // Off her patrol there is no forecast: log in at once.
        expect(auntLoginWait({ x: 2750, z: 2790 }, 0, 10, 17, need)).toBe(0);
    });

    test('cover the archer at launch outside the jail, then return to the normal guard', () => {
        for (const [worldX, worldZ] of [[2767, 2798], [2765, 2798], [2765, 2796], [2765, 2794], [2765, 2792]]) {
            expect(inJailArcherLane({ worldX, worldZ, level: 0 })).toBe(true);
        }
        for (const [worldX, worldZ] of [[2771, 2794], [2771, 2792], [2765, 2788], [2785, 2792]]) {
            expect(inJailArcherLane({ worldX, worldZ, level: 0 })).toBe(false);
        }
        expect(inJailArcherLane({ worldX: 2765, worldZ: 2792, level: 1 })).toBe(false);
        expect(inJailArcherLane(undefined)).toBe(false);
    });

    test('jailDashBranch runs west only when no guard can come within 1 tile of the run', () => {
        // Both guards in the rest room: the walker's way along z 2799.
        expect(jailDashBranch([{ x: 2767, z: 2801, prevX: 2767, prevZ: 2800 }, REST])).toBe('direct');
        // The leaving guard on the door row, come from the south (seed 7: held there by the resting guard): z 2798.
        expect(jailDashBranch([{ x: 2767, z: 2800, prevX: 2767, prevZ: 2799 }, { x: 2767, z: 2802, prevX: 2768, prevZ: 2802 }])).toBe('south');
        // A guard on the corridor (stop 12, or on its way up from it): hold.
        expect(jailDashBranch([{ x: 2768, z: 2798, prevX: 2769, prevZ: 2798 }, REST])).toBe('hold');
        expect(jailDashBranch([{ x: 2767, z: 2799, prevX: 2767, prevZ: 2798 }, REST])).toBe('hold');
        // The next guard stepping south out of the rest room (seed 8: 2768,2802 -> 2768,2798): hold.
        expect(jailDashBranch([{ x: 2766, z: 2802 }, { x: 2768, z: 2801, prevX: 2768, prevZ: 2802 }])).toBe('hold');
        expect(jailDashBranch([{ x: 2766, z: 2802 }, { x: 2768, z: 2800, prevX: 2768, prevZ: 2801 }])).toBe('hold');
        // The next guard past the corridor, at the lane top: the corridor is clear.
        expect(jailDashBranch([{ x: 2765, z: 2802 }, { x: 2772, z: 2801, prevX: 2771, prevZ: 2801 }])).toBe('direct');
    });

    test('auntTicksToGarden follows her patrol from the practice trace (extra:ironman-mm-garden)', () => {
        // In the garden: 0.
        expect(auntTicksToGarden({ x: 2743, z: 2792 }, 5)).toBe(0);
        expect(inAuntGarden(2740, 2794)).toBe(true);
        // Trace: she steps off 2743,2792 onto 2743,2791 at tick 51 and steps into the garden (2740,2794) at tick 127.
        expect(auntTicksToGarden({ x: 2743, z: 2791 })).toBe(76);
        // At 2733,2792 from tick 90 (stood 0): 37 ticks; stood 10: 27.
        expect(auntTicksToGarden({ x: 2733, z: 2792 }, 0)).toBe(37);
        expect(auntTicksToGarden({ x: 2733, z: 2792 }, 10)).toBe(27);
        // At 2737,2794 from tick 109: in at 127. Not seen arriving: she can step off now, in 2 ticks.
        expect(auntTicksToGarden({ x: 2737, z: 2794 }, 0)).toBe(18);
        expect(auntTicksToGarden({ x: 2737, z: 2794 }, 13)).toBe(5);
        expect(auntTicksToGarden({ x: 2737, z: 2794 })).toBe(2);
        // Walking in: 2738,2794 at tick 125, 2739,2794 at 126.
        expect(auntTicksToGarden({ x: 2738, z: 2794 })).toBe(2);
        expect(auntTicksToGarden({ x: 2739, z: 2794 })).toBe(1);
        // On the leg 2737,2786 -> 2736,2792 at 2736,2789 (tick 79): 48.
        expect(auntTicksToGarden({ x: 2736, z: 2789 })).toBe(48);
        // Off her patrol: no forecast.
        expect(auntTicksToGarden({ x: 2750, z: 2780 })).toBeNull();
    });

    test('auntGardenExitTicks: run out by 2746,2796 to 2746,2799, plus 1', () => {
        expect(auntGardenExitTicks(2746, 2800)).toBe(0);
        expect(auntGardenExitTicks(2743, 2795)).toBe(4);
        expect(auntGardenExitTicks(2746, 2796)).toBe(3);
        expect(auntGardenExitTicks(2741, 2793)).toBe(5);
    });
});

test('childTalkTicks: a planned stage takes its burst time, a fallback stage 2 ticks a page', () => {
    // Route chain 50295358473 seed 8: stage 2 (12 pages) closed 3 ticks after its first page.
    expect(childTalkTicks(12, true)).toBe(7);
    expect(childTalkTicks(7, true)).toBe(6);
    expect(childTalkTicks(4, true)).toBe(5);
    expect(childTalkTicks(12, false)).toBe(24);
    // The aunt's window for stage 2 from the child's corner (auntNeed: 0 in, 4 out): 11 ticks, not 28.
    expect(childTalkTicks(12, true) + 4).toBeLessThanOrEqual(24);
});

test('jailStagingTile stands on the door tile 2771,2795 only while all guards are clear of the south lane', () => {
    expect(jailStagingTile([{ x: 2772, z: 2801 }, { x: 2768, z: 2803 }])).toEqual({ x: 2771, z: 2795 });
    expect(jailStagingTile([{ x: 2770, z: 2798 }, { x: 2768, z: 2803 }])).toEqual({ x: 2771, z: 2795 });
    expect(jailStagingTile([{ x: 2772, z: 2797 }, { x: 2768, z: 2803 }])).toEqual({ x: 2771, z: 2794 });
    expect(jailStagingTile([{ x: 2771, z: 2796 }, { x: 2768, z: 2803 }])).toEqual({ x: 2771, z: 2794 });
    expect(jailStagingTile([{ x: 2772, z: 2796 }, { x: 2768, z: 2803 }])).toEqual({ x: 2771, z: 2794 });
});

test('the kite has Protect from Magic on for the tick of each wave only', () => {
    expect(demonOffencePrayers(43)).toEqual([10, 11]);
    expect(demonOffencePrayers(31)).toEqual([10, 5]);
    expect(demonOffencePrayers(1)).toEqual([]);
    const at = (sinceAttack: number | undefined, more: { points?: number; hp?: number } = {}) =>
        kitePrayers({ sinceAttack, attackTick: sinceAttack === 0, points: 40, hp: 70, ...more });
    // A button works one tick after its view: on in the view 3 ticks after a cast, off in the view of the next cast.
    expect([0, 1, 2, 3].map(k => at(k).protect)).toEqual([false, false, false, true]);
    // The prayer stays on until the first cast shows, and for an account that a wave could kill.
    expect(at(undefined).protect).toBe(true);
    expect([0, 1, 2, 3].map(k => at(k, { hp: KITE_STEADY_HP }).protect)).toEqual([true, true, true, true]);
    // An account of 38 Hitpoints does not pay for that at full health, and the last points go to the waves.
    expect(at(1, { hp: 37 }).protect).toBe(false);
    expect([0, 1, 2, 3].map(k => at(k, { hp: KITE_STEADY_HP, points: KITE_STRENGTH_POINTS }).protect)).toEqual([false, false, false, true]);
    // Strength is on for the swing, while the points last.
    expect([0, 1, 2, 3].map(k => at(k).strength)).toEqual([true, false, false, false]);
    expect(at(0, { points: KITE_STRENGTH_POINTS }).strength).toBe(false);
    expect(at(3, { points: 0 }).protect).toBe(false);
});

test('dadKnockbackBlocked covers both delayed processClientsIn ticks of troll_champion.rs2 p_delay(1)', () => {
    expect(DAD_FLYBACK_ANIM).toBe(1157);
    expect(DAD_KNOCKBACK_DELAY_TICKS).toBe(2);
    const st = { prevFlyback: false, until: -1 };
    expect(dadKnockbackBlocked(-1, 99, st)).toBe(false);
    // Tick 100: server emits anim(human_troll_flyback, 20) + p_delay(1) (delayedUntil = 102).
    // Both tick 100 (packets for 101) and tick 101 (packets for 102, before processPlayers clears delayed) must suppress.
    expect(dadKnockbackBlocked(1157, 100, st)).toBe(true);
    expect(dadKnockbackBlocked(-1, 101, st)).toBe(true);
    expect(dadKnockbackBlocked(-1, 102, st)).toBe(false);
    // Rising-edge safety: if animId 1157 persists across 2 client states, it does not over-extend to tick 102.
    const st2 = { prevFlyback: false, until: -1 };
    expect(dadKnockbackBlocked(1157, 200, st2)).toBe(true);
    expect(dadKnockbackBlocked(1157, 201, st2)).toBe(true);
    expect(dadKnockbackBlocked(-1, 202, st2)).toBe(false);
    const trollSrc = readFileSync(new URL('../../../scripts/generated/quest-troll.ts', import.meta.url), 'utf8');
    expect(trollSrc).toContain('dadKnockbackBlocked(');
    const deathSrc = readFileSync(new URL('../../../scripts/generated/quest-death.ts', import.meta.url), 'utf8');
    expect(deathSrc).toContain('await q.waitTicks(7);');
    expect(deathSrc).toContain('if (!q.dialogOpen() && (q.st()?.modalInterface ?? -1) >= 0)');
    const trollLoveSrc = readFileSync(new URL('../../../scripts/generated/quest-trolllove.ts', import.meta.url), 'utf8');
    expect(trollLoveSrc).toContain("if (q.xp('Agility') === agi0) await q.waitTicks(1);");
    const zanarisSrc = readFileSync(new URL('../../../scripts/generated/quest-zanaris.ts', import.meta.url), 'utf8');
    expect(zanarisSrc).toMatch(/await shut\(\);\s*await retaliate\(\);/);
    const zqSrc2 = readFileSync(new URL('../../../scripts/generated/quest-zombiequeen.ts', import.meta.url), 'utf8');
    expect(zqSrc2).toContain('() => msgSince(/you start digging/i, t0)');
});

test('cutscene hold helpers match Rev 289 Ape Atoll knockout, Bervirius handholds, and Tree Gnome Village wall timings', () => {
    expect(HUMAN_DEATH_ANIM).toBe(836);
    expect(isAtollKnockedOut(836)).toBe(true);
    expect(isAtollKnockedOut(-1)).toBe(false);
    expect(isAtollKnockedOut(undefined)).toBe(false);

    expect(BERVIRIUS_TOMB_EXIT_X).toBe(2765);
    expect(berviriusTombExited(null)).toBe(false);
    expect(berviriusTombExited({ worldX: 2765, worldZ: 9376 })).toBe(false);
    expect(berviriusTombExited({ worldX: 2764, worldZ: 2976 })).toBe(false); // mid-p_delay(1) before ~forcemove east
    expect(berviriusTombExited({ worldX: 2765, worldZ: 2976 })).toBe(true);

    expect(TREE_WALL_EXIT_Z).toBe(3255);
    expect(TREE_WALL_CUTSCENE_DELAY_TICKS).toBe(8);
    expect(treeWallCutsceneDelay(true)).toBe(8);
    expect(treeWallCutsceneDelay(false)).toBe(0);
    const jungleSrc = readFileSync(new URL('../../../scripts/generated/quest-junglepotion.ts', import.meta.url), 'utf8');
    expect(jungleSrc).toContain('else if (!q.near(TRUFITUS.x, TRUFITUS.z, 6)) await q.walk(`back from ${label}`');

    // Nazastarool spawn npc_delay(1) (2t) and death animation (hp === 0).
    expect(NAZASTAROOL_SPAWN_DELAY_TICKS).toBe(2);
    expect(canAttackNazastarool(null, 100, 105)).toBe(false);
    expect(canAttackNazastarool({ hp: 70 }, 100, 100)).toBe(false);
    expect(canAttackNazastarool({ hp: 70 }, 100, 101)).toBe(false);
    expect(canAttackNazastarool({ hp: 70 }, 100, 102)).toBe(true);
    expect(canAttackNazastarool({ hp: 0 }, 100, 105)).toBe(false);
    const zqSrc = readFileSync(new URL('../../../scripts/generated/quest-zombiequeen.ts', import.meta.url), 'utf8');
    expect(zqSrc).toContain('canAttackNazastarool(');
    const mmSrc = readFileSync(new URL('../../../scripts/generated/quest-mm.ts', import.meta.url), 'utf8');
    expect(mmSrc).toContain('for (let t = 0; t < maxTicks && !done() && !inCell() && !knockedOut(); t++)');
    expect(mmSrc).toContain('if (knockedOut()) return true;');
    expect(mmSrc).toContain('for (let i = 0; i < 6 && z() >= 2764 && !inCell() && !knockedOut(); i++)');
    expect(mmSrc).toContain('return battleWieldReady(q.T(), readyAt, visible);');
});

describe('the temple box', () => {
    const at = (x: number, z: number) => ({ x, z });
    test('live HaggisAgain landing 2806,2786: the ladder one step away comes before the floor four steps away', () => {
        // Tick 7351: the run to the floor ended on 2804,2786 between the guards and held the bot there for 640 ticks.
        const guards = [at(2805, 2786), at(2805, 2783), at(2802, 2785)];
        expect(templeMove(at(2806, 2786), guards)).toEqual({ kind: 'ladder', path: [at(2806, 2785)] });
        // On the ladder's tile the climb starts at once (live IronKilt landed there and stepped away).
        expect(templeMove(at(2806, 2785), guards)).toEqual({ kind: 'ladder', path: [] });
    });

    test('the floor comes first when one run tick reaches it, and when the ladder is shut off', () => {
        expect([templeMove(at(2803, 2787), []).kind, templeMove(at(2804, 2787), []).kind]).toEqual(['floor', 'floor']);
        expect(templeMove(at(2805, 2787), []).kind).toBe('ladder');
        const shut = templeMove(at(2807, 2783), [at(2805, 2784)]);
        expect(shut.kind).toBe('floor');
        expect(shut.path.length).toBeGreaterThan(2);
    });

    test('with no way out the trapdoor gives a new landing; the pocket west of the ladder reaches nothing', () => {
        // Live HaggisAgain tick 7366 on: guards on 2804,2783, 2804,2786 and 2802,2785.
        const pocket = [at(2804, 2783), at(2804, 2786), at(2802, 2785)];
        expect(templeMove(at(2804, 2785), pocket)).toEqual({ kind: 'wait', path: [] });
        const beside = [at(2805, 2785), at(2805, 2783), at(2805, 2787)];
        expect(templeMove(at(2807, 2784), [...beside, at(2806, 2781)]).kind).toBe('trapdoor');
    });
});

describe('a stopped Monkey Madness goes on', () => {
    const src = readFileSync(new URL('../../../vendor/rs-sdk/server/content/scripts/quests/quest_mm/scripts/mm_journal.rs2', import.meta.url), 'utf8')
        .replace(/"\);\s*(?:\/\/[^\n]*\n\s*)*\$text = append\(\$text, "/g, '');
    /** The journal line that holds `phrase`, as the server sends it (colour tags and | line breaks included). */
    const line = (phrase: string): string => {
        const plain = (t: string) => t.replace(/@\w+@/g, '').replace(/\|/g, ' ').replace(/\s+/g, ' ');
        const found = [...src.matchAll(/"([^"]*)"/g)].map(m => m[1]!).find(t => plain(t).includes(phrase));
        if (!found) throw new Error(`no journal line: ${phrase}`);
        return found;
    };
    const body = (...phrases: string[]): string => phrases.map(line).join('||');
    const stage = (...phrases: string[]) => mmJournal(body(...phrases))?.stage;
    const ch2 = ['Chapter 1:', 'Chapter 2:', 'Zooknock is capable of transforming'];
    const collecting = [...ch2, 'I am collecting items for Zooknock'];

    test('each journal text names its milestone', () => {
        expect(stage('to start this quest')).toBe(0);
        expect(stage('Chapter 1:', 'I have agreed to investigate the')).toBe(0);
        expect(stage('Chapter 1:', 'given me a copy of the Royal Seal', 'I have agreed to investigate the')).toBe(10);
        expect(stage('Chapter 1:', 'given me a copy of the Royal Seal', 'I have investigated the Karamjan shipyard')).toBe(20);
        const orders = ['Chapter 1:', 'I have investigated the Karamjan shipyard', 'given me some handwritten orders'];
        expect(stage(...orders)).toBe(30);
        expect(stage(...orders, 'taken to the Underground Military Glider Hangar')).toBe(30);
        expect(stage(...orders, 'I cannot go on the mission until reinitialisation has been')).toBe(40);
        expect(stage(...orders, 'I have completed reinitialisation')).toBe(50);
        expect(stage(...orders, 'I have completed reinitialisation', 'Waydar and I landed our glider')).toBe(60);
        expect(stage('Chapter 1:', 'Chapter 2:')).toBe(70);
        expect(stage('Chapter 1:', 'Chapter 2:', 'I must see the squad mage')).toBe(80);
        expect(stage(...collecting)).toBe(90);
        expect(stage(...ch2, 'Chapter 3:', 'I must disguise myself as a Karamjan monkey')).toBe(110);
        expect(stage('Chapter 2:', 'Chapter 3:', 'I have been asked to rescue one')).toBe(115);
        expect(stage('Chapter 2:', 'Chapter 3:', 'I have rescued one of the monkeys')).toBe(118);
        expect(stage('Chapter 3:', 'I have rescued one of the monkeys', 'not to wear the sigil')).toBe(120);
        expect(stage('Chapter 3:', 'I must now report to')).toBe(140);
        expect(stage('Chapter 3:', 'I have reported to King Narnode')).toBe(150);
        expect(stage('I have reported to King Narnode', 'QUEST COMPLETE!', 'I should find Daero')).toBe(160);
        expect(stage('QUEST COMPLETE!', 'I found Daero and enrolled')).toBe(170);
        expect(mmJournal('')).toBeUndefined();
    });

    test('the items name the steps between the two spells', () => {
        const j = mmJournal(body(...collecting))!;
        const from = (place: Parameters<typeof mmResumeFrom>[2], ...ids: number[]) => mmResumeFrom(j, id => ids.filter(i => i === id).length, place);
        // Live HaggisAgain, logged out in Varrock with the strung amulet and the mould.
        expect(from('mainland', 4021, 4020)).toBe(107);
        expect(from('fire', 4021)).toBe(105);
        expect(from('temple', 4021)).toBe(105);
        expect(from('mainland', 4007, 4020)).toBe(100);
        expect(from('mainland', 4022)).toBe(100);
        expect(from('mainland')).toBe(90);
        const met = mmJournal(body('Chapter 2:', 'I must see the squad mage'))!;
        expect(met.garkorMet).toBe(true);
        expect(mmResumeFrom(met, id => id === 4006 || id === 4020 ? 1 : 0, 'dungeon')).toBe(90);
        expect(mmResumeFrom(met, () => 0, 'village')).toBe(80);
    });

    test('the struck lines are what Zooknock holds, and the kit is what the rest still needs', () => {
        const open = mmJournal(body(...collecting) + '|@dre@ - A gold bar.|@dre@ - An authentic magical monkey talisman.')!;
        const struck = mmJournal(body(...collecting) + '|@str@ - A gold bar.|@str@ - An authentic magical monkey talisman.')!;
        expect([open.goldBarGiven, open.talismanGiven, struck.goldBarGiven, struck.talismanGiven]).toEqual([false, false, true, true]);
        const none = () => 0;
        expect(mmResumeKit(90, open, none)).toEqual([2357, 1759]);
        expect(mmResumeKit(100, struck, none)).toEqual([1759]);
        expect(mmResumeKit(107, struck, id => id === 4021 ? 1 : 0)).toEqual([]);
        expect([90, 107, 118, 140, 150].map(mmCastsLeft)).toEqual([3, 2, 1, 1, 0]);
    });

    // Stop test of the row at 25%, seed 7: the account died on Ape Atoll with the bones, and Zooknock asked for remains
    // that nothing on the way back gives.
    test('a resume takes new monkey bones until Zooknock holds them', () => {
        const open = mmJournal(body(...collecting) + '|@dre@ - Some kind of monkey remains.')!;
        const struck = mmJournal(body(...collecting) + '|@str@ - Some kind of monkey remains.')!;
        const none = () => 0;
        expect([open.bonesGiven, struck.bonesGiven]).toEqual([false, true]);
        // The Karamja trip of stage 20 takes them itself, and after stage 110 nothing asks for them.
        expect([10, 20, 80, 107, 110].map(from => mmLostBones(from, open, none))).toEqual([false, true, true, true, false]);
        expect(mmLostBones(80, open, id => id === 3183 ? 1 : 0)).toBe(false);
        expect(mmLostBones(107, struck, none)).toBe(false);
    });

    // The scroll shows 50 lines, and with the jail lines the bones are past them: 24 resumes at 107 read "not given" and
    // fetched new bones, which Zooknock refused.
    test('a journal that ends before the bones line asks for no new bones after the first spell', () => {
        const cut = mmJournal(body(...collecting) + '|@str@ - A gold bar.')!;
        const has = (id: number) => (i: number) => i === id ? 1 : 0;
        expect(cut.bonesGiven).toBeUndefined();
        expect([4007, 4021, 4022].map(id => mmLostBones(107, cut, has(id)))).toEqual([false, false, false]);
        expect(mmLostBones(90, cut, () => 0)).toBe(true);
        expect(mmLostBones(107, mmJournal(body(...collecting) + '|@dre@ - Some kind of monkey remains.')!, has(4021))).toBe(true);
    });

    test('Zooknock keeps the bones that he has and leaves the spare ones in the pack', () => {
        expect(zooknockHasIt({ text: 'You have already given me some monkey', allComponents: [{ text: 'remains. Would you like me to use these instead?' }] })).toBe(true);
        expect(zooknockHasIt({ text: '', allComponents: [{ text: 'You have already given me a gold bar.' }] })).toBe(true);
        expect(zooknockHasIt({ text: 'You hand Zooknock the monkey remains.' })).toBe(false);
        expect(zooknockHasIt(null)).toBe(false);
    });

    test('a resume with the enchanted bar and no mould goes back to the mould crate', () => {
        const j = mmJournal(body(...collecting))!, from = (...ids: number[]) => mmResumeFrom(j, id => ids.includes(id) ? 1 : 0, 'mainland');
        expect([from(4007), from(4007, 4020), from(4022), from(4021)]).toEqual([80, 100, 100, 107]);
    });

    test('the place decides the way back', () => {
        const place = (x: number, z: number, level = 0) => mmPlace({ x, z, level });
        expect(place(3211, 3425)).toBe('mainland');
        expect(place(2802, 2707)).toBe('landing');
        expect([place(2735, 2729), place(2721, 2753), place(2720, 2763)]).toEqual(['landing', 'landing', 'landing']);
        expect([place(2746, 2800), place(2791, 2747), place(2764, 2763), place(2803, 2728, 2), place(2794, 2772)]).toEqual(Array(5).fill('village'));
        expect(place(2771, 2794)).toBe('cell');
        expect([place(2806, 2786), place(2804, 2785)]).toEqual(['temple', 'temple']);
        expect([place(2807, 9201), place(2782, 9171), place(2804, 9145), place(2702, 9170, 1)]).toEqual(['fire', 'cellar', 'dungeon', 'battle']);
        expect([place(2393, 9892), place(2649, 4507), place(2893, 2725), place(2393, 3466), place(2956, 3025)])
            .toEqual(['hangar', 'hangar', 'crash', 'stronghold', 'yard']);
    });

    test('too few prayer points for the tunnel ask for the statue first, on the village side only', () => {
        // Hosted run 51764777794: the process died at 2798,2740, the character stood on the bridge for 500 ticks with
        // Protect on, and the next run went into the tunnel with 0 points.
        // The converse clicks the first option in page order that a pattern matches: the pages of a talisman that a
        // death took, from the lost toy to the promise.
        const child = readFileSync('vendor/rs-sdk/server/content/scripts/quests/quest_mm/scripts/mm_monkey_child.rs2', 'utf8');
        const pages = [...child.matchAll(/~p_choice2\(([^)]*)\)/g)].map(m => [...m[1]!.matchAll(/"([^"]*)"/g)].map(o => o[1]!));
        expect(pages.map(options => options.find(o => MM_CHILD_LENDS.some(re => re.test(o))))).toEqual([
            "I've lost that toy you gave me...", 'Wow - can I borrow it?', 'Ok, I promise!',
        ]);
        expect(mmStatueFirst(0, { x: 2803, z: 2733, level: 2 })).toBe('climb down');
        expect(mmStatueFirst(0, { x: 2798, z: 2740, level: 0 })).toBe('walk');
        expect(mmStatueFirst(MM_TUNNEL_POINTS, { x: 2798, z: 2740, level: 0 })).toBe('no');
        // Past the bridge, in the tunnel and on another upper floor no walk to the statue starts.
        for (const at of [{ x: 2803, z: 2724, level: 0 }, { x: 2787, z: 9103, level: 0 }, { x: 2764, z: 2769, level: 1 }]) expect(mmStatueFirst(0, at)).toBe('no');
    });

    test('the demon entry drinks the doses in the pack before it goes to the statue', async () => {
        const entry = (points: number, doses: number, drinks = true) => {
            const calls: string[] = [];
            const io = {
                points: () => points, hasDose: () => doses > 0,
                drink: async () => { calls.push('drink'); if (drinks) { doses--; points += 18; } return drinks; },
                statue: async () => { calls.push('statue'); points = 47; },
            };
            return { io, calls };
        };
        for (const [points, doses, calls] of [[0, 4, ['drink', 'drink']], [12, 1, ['drink']], [0, 1, ['drink', 'statue']], [0, 0, ['statue']], [30, 4, []]] as const) {
            const e = entry(points, doses);
            expect(await mmFillPoints(e.io)).toBe(true);
            expect(e.calls).toEqual([...calls]);
        }
        // A dose that does not work must not loop, and the statue does not serve a pack that holds a dose.
        const stuck = entry(0, 1, false);
        expect(await mmFillPoints(stuck.io)).toBe(false);
        expect(stuck.calls).toEqual(['drink']);
    });

    test('a start off Ape Atoll fills the points for the demon at the nearest altar', () => {
        const altar = (x: number, z: number, level = 0) => { const a = mmSigilAltar({ x, z, level }); return a && { x: a.x, z: a.z }; };
        // The logout step leaves the battle by a teleport to Lumbridge or Varrock.
        expect(altar(3221, 3218)).toEqual({ x: 3243, z: 3207 });
        expect(altar(3213, 3424)).toEqual({ x: 3259, z: 3381 });
        // The chapel of the palace is nearer to the square, but on an upper floor.
        expect(altar(3208, 3490)).toEqual({ x: 3253, z: 3486 });
        // On the atoll the Gorilla Statue serves: beside Garkor, in the cell, at the landing and below the temple.
        for (const [x, z] of [[2806, 2763], [2773, 2794], [2802, 2706], [2787, 9103]] as const) expect(altar(x, z)).toBeNull();
        const src = readFileSync(new URL('../../../scripts/generated/quest-mm.ts', import.meta.url), 'utf8');
        // The escape took the runes of the way out. A pack with none leaves the arena on foot through the village.
        const order = ['mmSigilAltar(tile)', 'await fillForDemon()', 'await resumeBank(bank, DEMON_MEALS)', "too few prayer points for the demon", "q.step('wear sigil'"].map(part => src.indexOf(part));
        expect(order.every(i => i > 0)).toBe(true);
        expect(order).toEqual(order.toSorted((a, b) => a - b));
    });

    test('a resume with no sigil gets another one from Waymottin before the battle', () => {
        const none = () => 0;
        // A death in the arena: the resume starts in Lumbridge at milestone 120 with an empty slot where the sigil was.
        expect(mmSigilLost(120, none, 'mainland')).toBe(true);
        expect(mmSigilLost(120, none, 'dungeon')).toBe(true);
        expect(mmSigilLost(120, id => id === 4035 ? 1 : 0, 'mainland')).toBe(false);
        // In the arena the worn sigil has done its work, and before 120 Garkor still has to give the first one.
        expect(mmSigilLost(120, none, 'battle')).toBe(false);
        for (const from of [115, 118, 140]) expect(mmSigilLost(from, none, 'mainland')).toBe(false);
        const src = readFileSync(new URL('../../../scripts/generated/quest-mm.ts', import.meta.url), 'utf8');
        const order = ['if (mmSigilLost(', "talk1('waymottin'", 'offFlick();\n    console.log(`NOTE atoll done', "q.step('wear sigil'"].map(part => src.replaceAll('\r', '').indexOf(part));
        expect(order.every(i => i > 0)).toBe(true);
        expect(order).toEqual(order.toSorted((a, b) => a - b));
    });

    test('the kite leaves the arena before a wave without protection can take the account below 20 Hitpoints', () => {
        const at = (points: number, hp: number, canTeleport = true) => demonRetreat({ points, hp, canTeleport });
        // Hosted run 52754094801, seed 41: 45 Hitpoints when the points ended, and four waves took 43 of them.
        expect(at(1, 45)).toBe(true);
        expect(at(0, 75)).toBe(true);
        expect(at(1, 51)).toBe(false);
        expect(at(2, 30)).toBe(false);
        expect(at(0, 30, false)).toBe(false);
        // 1 point for each 10 ticks with Strength, then 1 for each 20: the longest stored fight had 497 ticks.
        expect((MM_SIGIL_POINTS - KITE_STRENGTH_POINTS) * 10 + KITE_STRENGTH_POINTS * 20).toBeGreaterThanOrEqual(460);
    });

    test('the way out before the demon takes the Lumbridge Teleport when no fire rune is left', () => {
        const only = (...spells: string[]) => mmWayOut(c => spells.includes(c))?.spell;
        expect(only('magic:varrock_teleport', 'magic:lumbridge_teleport')).toBe('magic:varrock_teleport');
        expect(only('magic:lumbridge_teleport')).toBe('magic:lumbridge_teleport');
        expect(only()).toBeUndefined();
    });

    test('a resume with no teleport goes to the bank for one, and never into the dungeon of Waymottin without it', () => {
        const src = readFileSync(new URL('../../../scripts/generated/quest-mm.ts', import.meta.url), 'utf8').replaceAll('\r', '');
        const from = src.indexOf('const resumeAtoll = async'), resume = src.slice(from, src.indexOf('\n    };', from));
        // A law rune alone casts nothing: the spells decide on the bank pass.
        expect(resume).toContain('.length || !wayOut()))');
        const order = ['await resumeBank(KIT_BANK)', '&& !wayOut()) await q.fail(', 'await hangarToAtoll('].map(part => resume.indexOf(part));
        expect(order.every(i => i > 0)).toBe(true);
        expect(order).toEqual(order.toSorted((a, b) => a - b));
    });

    test('the guard gets the prayer back before the magic loop, and the kite takes its hold before the opening one ends', () => {
        const src = readFileSync(new URL('../../../scripts/generated/quest-mm.ts', import.meta.url), 'utf8');
        const order = ['openHold = q.prayerGuardOn()', 'const worn = wieldNext();', 'await kiteDemon(demon)', 'if (!meleeFight) openHold?.release();', 't < 1500 && !meleeFight'].map(part => src.indexOf(part));
        expect(order.every(i => i > 0)).toBe(true);
        expect(order).toEqual(order.toSorted((a, b) => a - b));
        // No release stands between the opening and the kite.
        expect(src.slice(order[0], order[2])).not.toContain('openHold?.release()');
    });

    test('Protect from Magic goes on at the page of Garkor, before the demon shows', () => {
        const ask = (o: Partial<Parameters<typeof demonOpeningPrayer>[0]>) => demonOpeningPrayer({ tick: 1405, readyAt: undefined, visible: false, on: false, points: 27, askedAt: -9, ...o });
        expect(ask({})).toBe(false);
        // Hosted run 52754094801, seed 41: the page at 1405, the demon at 1406, its first cast at 1407.
        expect(ask({ readyAt: 1405 })).toBe(true);
        expect(ask({ tick: 1406, readyAt: 1405, visible: true, askedAt: 1405 })).toBe(false);
        expect(ask({ tick: 1407, readyAt: 1405, visible: true, askedAt: 1405 })).toBe(true);
        expect(ask({ visible: true, on: true })).toBe(false);
        expect(ask({ visible: true, points: 0 })).toBe(false);
    });

    test('a planned stop waits for the end of the demon fight and for the way out of its arena', () => {
        const src = readFileSync(new URL('../../../scripts/generated/quest-mm.ts', import.meta.url), 'utf8');
        const order = ['await fillForDemon()', 'demonStop = await q.holdStop({ calm: true })', "q.step('wear sigil'", 'await kiteDemon(demon)', 'demonDown = true'].map(part => src.indexOf(part));
        expect(order.every(i => i > 0)).toBe(true);
        expect(order).toEqual(order.toSorted((a, b) => a - b));
        // Out of the arena, and at the Hitpoints of one wave, the stop goes on.
        const held = { inArena: true, down: false, hp: 60 };
        expect(demonStopHolds(held)).toBe(true);
        expect(demonStopHolds({ ...held, down: true })).toBe(true);
        expect(demonStopHolds({ inArena: false, down: true, hp: 60 })).toBe(false);
        expect(demonStopHolds({ inArena: false, down: false, hp: 60 })).toBe(true);
        expect(demonStopHolds({ ...held, hp: 31 })).toBe(false);
        expect(demonStopHolds({ ...held, hp: 32 })).toBe(true);
    });

    test('a return trip prays in the church before a leg that needs more points than are left', () => {
        const lumbridge = { x: 3243, z: 3207 }, varrock = { x: 3253, z: 3486 };
        expect(mmReturnAltar(0, 'gate', true)).toEqual(lumbridge);
        expect(mmReturnAltar(0, 'gate', false)).toEqual(varrock);
        expect(mmReturnAltar(MM_GATE_POINTS, 'gate', true)).toBeNull();
        expect(mmReturnAltar(26, 'tunnel', true)).toEqual(lumbridge);
        expect(mmReturnAltar(4, 'demon', true)).toEqual(lumbridge);
        expect(mmReturnAltar(MM_SIGIL_POINTS, 'demon', true)).toBeNull();
        // The church of Varrock is out of the way, and the Gorilla Statue serves the tunnel and the demon.
        expect(mmReturnAltar(4, 'tunnel', false)).toBeNull();
        expect(mmReturnAltar(4, 'demon', false)).toBeNull();
        for (const at of [lumbridge, varrock]) expect(PRAYER_ALTARS.some(a => a.x === at.x && a.z === at.z && a.level === 0 && a.safe)).toBe(true);
    });

    test('a start with the greegree worn finds the melee weapon in the pack', () => {
        const wield = [{ text: 'Wield' }];
        expect(mmPackWeapon([{ id: 4031, optionsWithIndex: wield }, { id: 1387, optionsWithIndex: wield }, { id: 1329, optionsWithIndex: wield }])).toBe(1329);
        expect(mmPackWeapon([{ id: 4031, optionsWithIndex: wield }])).toBeUndefined();
    });
});

test('the tunnel keeps the last prayer points for the skeletons', () => {
    const at = { worldX: 2780, worldZ: 9118 };
    const npc = (name: string, dx: number) => ({ name, x: at.worldX + dx, z: at.worldZ });
    const zombie = [npc('Monkey Zombie', 2)], skeleton = [npc('Skeleton', 6), npc('Monkey Zombie', 2)];
    expect(tunnelPrayer(at, zombie, MM_SKELETON_POINTS + 1, true)).toBe('on');
    expect(tunnelPrayer(at, zombie, MM_SKELETON_POINTS, true)).toBe('save');
    expect(tunnelPrayer(at, [], MM_SKELETON_POINTS, true)).toBe('save');
    expect(tunnelPrayer(at, skeleton, 3, true)).toBe('on');
    // Behind the skeletons the zombies get the rest.
    expect(tunnelPrayer(at, zombie, 3, false)).toBe('on');
    expect(tunnelPrayer(at, [npc('Monkey Zombie', 6)], 3, false)).toBe('free');
    expect([2764, 2736, 2704, 2700].map(worldX => pastSkeletons({ worldX }))).toEqual([false, false, false, true]);
});

test('a step out of the temple goes before a meal, unless the next hit can kill', () => {
    // The landing of run 52670562783 seed 10: three guards, 34 of 75 Hitpoints and no prayer on yet, so one tick of hits can kill.
    expect(templeStepMealAt(false, 3)).toBe(42);
    expect(templeStepMealAt(false, 0)).toBe(14);
    // Behind the prayer only a late hit lands.
    expect(templeStepMealAt(true, 3)).toBe(14);
});

test('the roof of the temple is its own place on level 1', () => {
    // A lost connection at 2806,2785,1 entered the row again in the village. The walk there ended at 2785,2794,1 with no way down.
    for (const [x, z] of [[2806, 2785], [2785, 2794], [2794, 2774]] as const) expect(onTempleRoof({ x, z, level: 1 })).toBe(true);
    expect(onTempleRoof({ x: 2806, z: 2785, level: 0 })).toBe(false);
    // The top of the ladder of the bridge.
    expect(onTempleRoof({ x: 2803, z: 2734, level: 1 })).toBe(false);
});

test('a session that starts inside the dungeon goes on along the corridor', () => {
    // Steps along the corridor itself, by the place of the nearest stop: a straight line would cut through the walls.
    const alongOf = (dir: 'inward' | 'outward') => {
        const stops = mmDungeonStops(dir), at = [0];
        for (let i = 1; i < stops.length; i++) at.push(at[i - 1]! + Math.max(Math.abs(stops[i]!.x - stops[i - 1]!.x), Math.abs(stops[i]!.z - stops[i - 1]!.z)));
        const along = (p: { x: number; z: number }) => {
            const d = stops.map(s => Math.max(Math.abs(s.x - p.x), Math.abs(s.z - p.z))), i = d.indexOf(Math.min(...d));
            return at[i]! + (d[i]! > 0 ? 3 : 0);
        };
        return (a: { x: number; z: number }, b: { x: number; z: number }) => Math.abs(along(a) - along(b));
    };
    const out = mmDungeonStops('outward');
    // The lost connection at 2782,9117 on the way out: 4 stops are left, not all 31.
    expect(dungeonStopsFrom('outward', { x: 2782, z: 9117 }, alongOf('outward'))).toEqual(out.slice(out.findIndex(s => s.x === 2782 && s.z === 9117)));
    // Past a stop, the next one: the bot does not go back.
    const i = out.findIndex(s => s.x === 2720 && s.z === 9107);
    expect(dungeonStopsFrom('outward', { x: 2721, z: 9110 }, alongOf('outward'))[0]).toEqual(out[i + 1]!);
    // At the ladder the whole way stays, and with no walk to any stop too.
    expect(dungeonStopsFrom('inward', { x: 2764, z: 9103 }, alongOf('inward'))).toEqual(mmDungeonStops('inward'));
    expect(dungeonStopsFrom('outward', { x: 1, z: 1 }, () => null)).toEqual(out);
});

test('with no meal left the garden way needs less than the reserve', () => {
    const reserve = gardenEntryHp(75);
    expect(gardenCrossingHp(reserve, 1)).toBe(53);
    expect(gardenCrossingHp(reserve, 0)).toBe(29);
    expect(gardenCrossingReady(52, gardenCrossingHp(reserve, 0), 21, true)).toBe(true);
    expect(gardenCrossingReady(28, gardenCrossingHp(reserve, 0), 21, true)).toBe(false);
});

test('a scorpion behind the rocks of Crash Island is no pest', () => {
    const at = { worldX: 2899, worldZ: 2727 }, behind = { name: 'Scorpion', x: 2902, z: 2727, reachable: false };
    expect(nearestPest([behind], /scorpion/i, at, 3)).toBeUndefined();
    const free = { name: 'Scorpion', x: 2899, z: 2724, reachable: true }, near = { name: 'Scorpion', x: 2898, z: 2727 };
    expect(nearestPest([behind, free, near, { name: 'Monkey Guard', x: 2899, z: 2727 }], /scorpion|monkey/i, at, 3)).toBe(near);
    expect(nearestPest([{ ...free, z: 2723 }], /scorpion/i, at, 3)).toBeUndefined();
});

describe('pageCutWatch', () => {
    const play = (ticks: { open: boolean; at?: string }[]) => {
        let t = 0;
        const cut = pageCutWatch({ tick: () => t, open: () => ticks[t]!.open, at: () => ticks[t]!.at ?? '5,5' });
        return ticks.map((_, i) => { t = i; return cut(); });
    };

    test('a page that closes with the player on the same tile is cut after two ticks', () => {
        expect(play([{ open: false }, { open: false }, { open: false }, { open: true }, { open: false }, { open: false }, { open: false }]))
            .toEqual([false, false, false, false, false, false, true]);
    });

    test('the next page of the script ends the count', () => {
        expect(play([{ open: true }, { open: false }, { open: true }, { open: false }, { open: false }])).toEqual([false, false, false, false, false]);
    });

    test('a script that moves the player is not cut', () => {
        expect(play([{ open: true }, { open: false, at: '7,5' }, { open: false, at: '7,5' }, { open: false, at: '9,5' }])).toEqual([false, false, false, false]);
    });
});

test('the place beside Garkor is outside the hall of Awowogei, so a resume there looks for no way out', () => {
    expect(mmInHall({ x: 2805, z: 2762 })).toBe(false);
    expect(mmInHall({ x: 2802, z: 2758 })).toBe(false);
    for (const at of [{ x: 2802, z: 2759 }, { x: 2802, z: 2762 }, { x: 2800, z: 2765 }, { x: 2804, z: 2764 }]) expect(mmInHall(at)).toBe(true);
});

describe('the prayer of a resumed quest', () => {
    const LUMBRIDGE = { x: 3222, z: 3217 }, VARROCK = { x: 3213, z: 3424 }, ARDOUGNE = { x: 2653, z: 3302 };
    const lumbridgeChurch = { x: 3243, z: 3207 }, varrockChurch = { x: 3253, z: 3486 };
    test('a stop in the tunnel leaves no points, and the way back prays in the church near the teleport', () => {
        expect(mmResumeAltar(0, 107, LUMBRIDGE)).toEqual(lumbridgeChurch);
        expect(mmResumeAltar(0, 107, VARROCK)).toEqual(varrockChurch);
        expect(mmResumeAltar(31, 90, VARROCK)).toEqual(varrockChurch);
        // An escape from the temple casts Camelot Teleport.
        expect(mmResumeAltar(0, 107, { x: 2758, z: 3477 })).toEqual({ x: 2694, z: 3462 });
        expect(mmResumeAltar(0, 107, ARDOUGNE)).toBeNull();
    });
    test('enough points, as after a respawn, make no way to a church', () => {
        expect(mmResumeAltar(32, 107, LUMBRIDGE)).toBeNull();
        // From 110 on no tunnel is left, but the archers at the ravine are.
        expect(mmResumeAltar(12, 110, LUMBRIDGE)).toBeNull();
        expect(mmResumeAltar(11, 110, LUMBRIDGE)).toEqual(lumbridgeChurch);
        expect(mmResumeAltar(0, 120, LUMBRIDGE)).toBeNull();
    });
});

describe('the laws of a resumed quest', () => {
    // The pack of a new process on the atoll after a stop: 3 laws, 7,117 coins and 12 meals (run 52775059040).
    const at = (o: Partial<Parameters<typeof tutabResumePlan>[0]> = {}) => tutabResumePlan({ from: 110, want: 106, owned: 3, casts: 1, coins: 7_117, meals: 12, ...o });
    test('a new process that still passes Tutab buys with the coins in its pack', () => {
        expect(at().laws).toBeGreaterThanOrEqual(50);
        expect(at().coins).toBeLessThanOrEqual(7_117 - 3 * 212);
        // The Grand Tree bank pass plans the order of chapter 1 itself, and from 120 on the shop is behind.
        for (const from of [0, 40, 69, 120, 140]) expect(at({ from }).laws).toBe(0);
        for (const from of [70, 100, 115, 118]) expect(at({ from }).laws).toBeGreaterThan(0);
        expect(at({ want: 0 }).laws).toBe(0);
    });
    test('an empty purse or enough laws make no way to the shop, and a pack that has bought pays only what is left', () => {
        expect(at({ owned: 51, coins: 1_147 }).coins).toBeLessThanOrEqual(1_147 - 3 * 212);
        expect(at({ coins: 35 })).toEqual({ laws: 0, coins: 0 });
        expect(at({ owned: 107 })).toEqual({ laws: 0, coins: 0 });
    });
    test('the bank stop before a second demon fight takes no coins for laws', () => {
        const src = readFileSync(new URL('../../../scripts/generated/quest-mm.ts', import.meta.url), 'utf8').replaceAll('\r', '');
        const from = src.indexOf('const resumeBank = async'), bank = src.slice(from, src.indexOf('\n    };', from));
        expect(bank).toContain('const planLaws = !food && leg.from === undefined;');
        for (const use of ['lawsShort = planLaws &&', 'if (planLaws) resumeLaws(', '(planLaws ? travelCoins : 0)']) expect(bank).toContain(use);
    });
    test('the meals that the crossing still lacks come first', () => {
        expect(at({ meals: 0 }).laws).toBeLessThan(at().laws);
        expect(at({ meals: 0 }).coins).toBeLessThanOrEqual(7_117 - 2_800);
    });
});
