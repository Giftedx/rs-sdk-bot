import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { validateSupplies } from '../packages/core/src/launch-evidence';
import { RESERVED_ACCOUNTS } from '../packages/core/src/specialist-boards';
import { observedSupplies } from '../packages/practice/src/specialist-rehearsal';
import { FIGHTER_PROFILES } from './aio-fighter';
import {
    DEFENCE_SPECIALIST_KIT,
    HP_ANTIPOISON_ACCEPT_IDS,
    HP_SPECIALIST_KIT,
    KIT_BY_BOARD,
    SPECIALIST_TARGETS,
    STRENGTH_SPECIALIST_KIT,
    assertNonReservedAccount,
    connectWithTransientRetry,
    countAntipoisonDoses,
    countById,
    hasAtLeastKit,
    hasExactKit,
    kitRequirements,
    kitSlotTotal,
    pickCourtyardMagicTarget,
    rankKeepRelogTanks,
    rubRingOfDueling,
    companionStops,
    runSpecialistWaterfall,
    specialistWaterfallSteps,
    walkCastleWarsNorth,
} from './combat-quest-specialists';
import { runQuestBall } from './generated/quest-ball';
import { runQuestGrandTree } from './generated/quest-grandtree';
import { runQuestMM } from './generated/quest-mm';
import { runQuestTree } from './generated/quest-tree';
import { runWaterfall } from './generated/waterfall';
import { benchCases } from './measure/aio-bench-cases';
import {
    SPECIALIST_COMBAT_QUESTS_CASES,
    buildCombatSpecialistRehearsalSegment,
    kitToSaveInventory,
    supplierPresetConfig,
    tankPostPresetConfig,
    tankSupplierPresetConfig,
} from './measure/specialist-combat-quests-cases';
import { checkSpecialistSegment, resolveSegmentSuppliers } from '../packages/practice/src/rehearse';
import {
    hasExactKit as supplierHasExactKit,
    resolveBaseId,
    resolveSupplierKitPlan,
} from '../packages/workers/src/logistics';

const ROOT = resolve(import.meta.dir, '..');

function loadObjPack(): Map<number, string> {
    const map = new Map<number, string>();
    const raw = readFileSync(join(ROOT, 'vendor', 'rs-sdk', 'server', 'content', 'pack', 'obj.pack'), 'utf8');
    for (const line of raw.split(/\r?\n/)) {
        const eq = line.indexOf('=');
        if (eq <= 0) continue;
        const id = Number(line.slice(0, eq));
        if (Number.isSafeInteger(id)) map.set(id, line.slice(eq + 1).trim());
    }
    return map;
}

function loadItemsById(): Map<number, { id: number; name: string; tradeable: boolean }> {
    const arr = JSON.parse(readFileSync(join(ROOT, 'knowledge', 'items.json'), 'utf8')) as {
        id: number;
        name: string;
        tradeable: boolean;
    }[];
    return new Map(arr.map(x => [x.id, x]));
}

function rev289XpForLevel(level: number): number {
    let acc = 0;
    for (let i = 1; i < level; i++) {
        acc += Math.floor(i + Math.pow(2.0, i / 10.0) * 300.0);
    }
    return Math.floor(acc / 4);
}

describe('Combat-quest specialists: targets, kits, and saves', () => {
    test('Castle Wars north exit crosses the east bridge before the long walk without adding route tiles', async () => {
        const { findLongPath } = await import('../vendor/rs-sdk/sdk/pathfinding');
        const { expandPath } = await import('../packages/core/src/walk');
        const starts = [
            { x: 2438, z: 3091 }, { x: 2439, z: 3089 }, { x: 2441, z: 3088 },
            { x: 2439, z: 3090 }, { x: 2442, z: 3090 }, { x: 2439, z: 3091 },
        ];
        for (const goal of [{ x: 2522, z: 3494, tol: 1 }, { x: 2557, z: 3444, tol: 2 }]) {
            for (const start of starts) {
                let at = start, elapsed = 0, calls = 0;
                const session = { tick: () => elapsed, sdk: { getState: () => ({ player: { worldX: at.x, worldZ: at.z, level: 0 } }) } } as unknown as Parameters<typeof walkCastleWarsNorth>[0];
                const extra = () => {};
                const tiles: typeof starts = [];
                await walkCastleWarsNorth(session, goal, 300, () => false, 'waterfall', extra,
                    async (_, points, budget, _stop, _label, opts) => {
                        expect(opts?.onTickExtra).toBe(calls === 0 ? undefined : extra);
                        expect(budget).toBe(300 - elapsed);
                        if (calls++ === 0) {
                            expect(points).toEqual([{ x: 2453, z: 3090, tol: 0 }]);
                        } else {
                            expect(at).toMatchObject({ x: 2453, z: 3090 });
                            expect(points[0]).toMatchObject({ x: 2454, z: 3110 });
                        }
                        for (const p of points) {
                            const leg = expandPath(at, findLongPath(0, at.x, at.z, p.x, p.z));
                            expect(leg.length).toBeGreaterThan(0);
                            tiles.push(...leg);
                            at = leg.at(-1)!;
                        }
                        elapsed = Math.ceil(tiles.length / 2);
                    });
                expect(calls).toBe(2);
                expect(Math.max(Math.abs(at.x - goal.x), Math.abs(at.z - goal.z))).toBeLessThanOrEqual(goal.tol);
                expect(tiles).toContainEqual({ x: 2453, z: 3090 });
                expect(tiles).not.toContainEqual({ x: 2434, z: 3117 });
                expect(tiles.length).toBe(expandPath(start, findLongPath(0, start.x, start.z, goal.x, goal.z)).length);
            }
        }
    });

    test('both Waterfall barrel rides wait for the river landing before any retry', async () => {
        for (const arrival of [0, 4, 5, 6, 10]) {
            let tick = 0;
            const sent: number[] = [];
            const listeners = new Set<() => void>();
            const session = {
                tick: () => tick,
                onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
                sdk: { getState: () => ({ player: tick >= arrival
                    ? { worldX: 2527, worldZ: 3413, level: 0 }
                    : { worldX: 2511, worldZ: 3463, level: 0 } }) },
                direct: async (action: unknown) => {
                    expect(action).toEqual({ type: 'interactLoc', x: 2512, z: 3463, locId: 2022, optionIndex: 1, reason: 'SDK' });
                    sent.push(tick);
                },
            } as unknown as Parameters<typeof specialistWaterfallSteps>[0];
            const { rideBarrel } = specialistWaterfallSteps(session, () => false);
            const ride = rideBarrel(arrival === 5 ? 'return barrel' : 'barrel');
            for (; tick < arrival;) {
                await Promise.resolve();
                tick++;
                for (const cb of [...listeners]) cb();
            }
            await ride;
            expect(listeners.size).toBe(0);
            expect(sent).toEqual(arrival === 0 ? [] : arrival <= 6 ? [0] : [0, 6]);
        }
    });

    test('a walk that starts north of Castle Wars does not go back to the bridge', async () => {
        const session = { tick: () => 0, sdk: { getState: () => ({ player: { worldX: 2500, worldZ: 3300, level: 0 } }) } } as unknown as Parameters<typeof walkCastleWarsNorth>[0];
        const walks: unknown[] = [];
        await walkCastleWarsNorth(session, { x: 2522, z: 3494 }, 340, () => false, 'back', () => {}, async (_, points) => { walks.push(points); });
        expect(walks).toEqual([[{ x: 2522, z: 3494 }]]);
    });

    test('Castle Wars bridge failure, stop or exhausted budget prevents the onward click', async () => {
        for (const reason of ['refused', 'stopped', 'budget exhausted']) {
            let calls = 0;
            const session = { tick: () => reason === 'budget exhausted' ? calls * 30 : 0, sdk: { getState: () => null } } as unknown as Parameters<typeof walkCastleWarsNorth>[0];
            await expect(walkCastleWarsNorth(session, { x: 2522, z: 3494 }, 30, () => reason === 'stopped' && calls > 0,
                'waterfall', () => {}, async () => {
                    calls++;
                    if (reason === 'refused') throw Error(reason);
                })).rejects.toThrow(reason);
            expect(calls).toBe(1);
        }
    });

    test('board targets enforce >=2% margin under live #1 records', () => {
        expect(SPECIALIST_TARGETS.attack).toEqual({
            board: 'attack',
            liveChampion: 'nickhaymaker',
            liveTicks: 2056,
            targetTicks: 2014,
        });
        expect(SPECIALIST_TARGETS.hitpoints).toEqual({
            board: 'hitpoints',
            liveChampion: 'nicktough',
            liveTicks: 4205,
            targetTicks: 4120,
        });
        expect(SPECIALIST_TARGETS.strength).toEqual({
            board: 'strength',
            liveChampion: 'nicktough',
            liveTicks: 1928,
            targetTicks: 1889,
        });
        expect(SPECIALIST_TARGETS.defence).toEqual({
            board: 'defence',
            liveChampion: 'nickbastion',
            liveTicks: 2179,
            targetTicks: 2135,
        });
        for (const t of Object.values(SPECIALIST_TARGETS)) {
            expect(t.targetTicks).toBeLessThanOrEqual(Math.floor(t.liveTicks * 0.98));
        }
    });

    test('every specialist supply kit fits 28 slots and holds tradeable rev 289 IDs', () => {
        const objPack = loadObjPack();
        const itemsById = loadItemsById();

        for (const board of ['hitpoints', 'strength', 'defence'] as const) {
            const kit = KIT_BY_BOARD[board];
            expect(kitSlotTotal(kit)).toBeLessThanOrEqual(28);
            const saveInv = kitToSaveInventory(kit);
            expect(saveInv.length).toBe(kitSlotTotal(kit));
            expect(saveInv.length).toBeLessThanOrEqual(28);

            for (const entry of kit) {
                const debugName = objPack.get(entry.id);
                expect(debugName).toBeDefined();
                const isNoted = debugName!.startsWith('cert_');
                const baseId = isNoted ? entry.id - 1 : entry.id;
                const baseItem = itemsById.get(baseId);
                expect(baseItem).toBeDefined();
                expect(baseItem!.tradeable).toBe(true);
                expect(baseItem!.name.toLowerCase()).toBe(entry.name.toLowerCase());
                if (isNoted) {
                    expect(entry.stackable).toBe(true);
                    expect(objPack.get(baseId)).toBe(debugName!.slice('cert_'.length));
                }
            }

            const dragonBones = kit.find(k => k.id === 536)?.count ?? 0;
            expect(dragonBones * 72 * 25).toBeGreaterThanOrEqual(rev289XpForLevel(43));
        }

        expect(HP_SPECIALIST_KIT.find(k => k.id === 386)?.count).toBeGreaterThanOrEqual(3 + 2 + 3 + 8);
        expect(HP_SPECIALIST_KIT.find(k => k.id === 2435)?.count).toBeGreaterThanOrEqual(1 + 2 + 3 + 9);
        expect(countAntipoisonDoses(HP_SPECIALIST_KIT)).toBeGreaterThanOrEqual(8);
        expect(countAntipoisonDoses([{ id: 2449, count: 2 }])).toBe(8);
        expect(HP_ANTIPOISON_ACCEPT_IDS).toContain(175);
        expect(HP_ANTIPOISON_ACCEPT_IDS).toContain(2449);
        expect(HP_SPECIALIST_KIT.find(k => k.id === 563)?.count).toBeGreaterThanOrEqual(18);
        expect(STRENGTH_SPECIALIST_KIT).toBe(KIT_BY_BOARD.strength);
        expect(DEFENCE_SPECIALIST_KIT).toBe(KIT_BY_BOARD.defence);
        for (const kit of [STRENGTH_SPECIALIST_KIT, DEFENCE_SPECIALIST_KIT]) {
            expect(kit.find(k => k.id === 1319)?.count).toBe(1);
            expect(kit.find(k => k.id === 2434)?.count).toBeGreaterThanOrEqual(2);
            expect(kit.some(k => k.id === 3016)).toBe(false);
        }
        expect(typeof runSpecialistWaterfall).toBe('function');
        expect(kitRequirements(STRENGTH_SPECIALIST_KIT).length).toBe(STRENGTH_SPECIALIST_KIT.length);
    });

    test('inventory kit matchers and companion save presets are consistent', () => {
        const hpInv = kitToSaveInventory(HP_SPECIALIST_KIT).map((x, slot) => ({ ...x, slot }));
        expect(hasAtLeastKit(hpInv, HP_SPECIALIST_KIT)).toBe(true);
        expect(hasExactKit(hpInv, HP_SPECIALIST_KIT)).toBe(true);
        expect(countById(hpInv, 386)).toBe(20);
        expect(countById([{ id: 386, baseId: 385, count: 20 }], 385)).toBe(20);

        const mutated = [...hpInv, { id: 9999, count: 1, slot: 27 }];
        expect(hasExactKit(mutated, HP_SPECIALIST_KIT)).toBe(false);

        const sup = supplierPresetConfig(HP_SPECIALIST_KIT);
        expect(sup.inventory?.length).toBe(28);
        const tankSup = tankSupplierPresetConfig(STRENGTH_SPECIALIST_KIT);
        expect(tankSup.skills?.Defence).toBe(1);
        expect(tankSup.skills?.Magic).toBe(45);
        expect(tankSup.skills?.Ranged).toBe(99);
        expect(tankSup.bank?.some(b => b.id === 563 && b.count >= 50)).toBe(true);
        expect(tankSup.bank?.some(b => b.id === 391 && b.count >= 500)).toBe(true);
        const tankPost = tankPostPresetConfig();
        expect(tankPost.position?.z).toBeGreaterThanOrEqual(3900);
        expect(tankPost.equipment?.some(e => e.id === 2552 && e.slot === 12)).toBe(true);
        expect(tankPost.inventory?.length).toBe(28);
        expect(tankPost.inventory?.every(i => i.id === 391)).toBe(true);

        const ranked = rankKeepRelogTanks(
            [
                { index: 1, name: 'tankA', x: 3154, z: 3924, hp: 99 },
                { index: 2, name: 'tankB', x: 3155, z: 3923, hp: 99 },
                { index: 3, name: 'tankDiag', x: 3154, z: 3923, hp: 99 },
                { index: 4, name: 'tankNorth', x: 3155, z: 3925, hp: 99 },
                { index: 5, name: 'tankFar', x: 3157, z: 3924, hp: 99 },
                { index: 6, name: 'tankDead', x: 3154, z: 3923, hp: 0 },
            ],
            ['tankA', 'tankB', 'tankDiag', 'tankNorth', 'tankFar', 'tankDead'],
            new Map([['tanka', 5], ['tankb', 2]]),
        );
        expect(ranked.map(r => r.name)).toEqual(['tankNorth', 'tankB', 'tankA', 'tankDiag']);
    });
});

describe('Combat-quest specialists: safety, targeting, and registration', () => {
    test('assertNonReservedAccount refuses every reserved specialist account', () => {
        for (const name of RESERVED_ACCOUNTS) {
            expect(() => assertNonReservedAccount(name)).toThrow(/reserved/);
        }
        expect(assertNonReservedAccount('benchtest1')).toBe('benchtest1');
    });

    test('pickCourtyardMagicTarget prefers engaged, then incoming attacker, then Man/Woman in zone', () => {
        const zoneOk = (x: number, z: number) => x >= 3217 && x <= 3225 && z >= 3210 && z <= 3229;
        const man = { index: 1, name: 'Man', x: 3220, z: 3220, distance: 4, hp: 7, inCombat: false, optionsWithIndex: [{ text: 'Attack' }] };
        const rat = { index: 2, name: 'Giant rat', x: 3221, z: 3221, distance: 1, hp: 5, inCombat: false, optionsWithIndex: [{ text: 'Attack' }] };
        const goblin = { index: 3, name: 'Goblin', x: 3219, z: 3219, distance: 1, hp: 5, inCombat: false, optionsWithIndex: [{ text: 'Attack' }] };
        const attacker = { index: 4, name: 'Goblin', x: 3222, z: 3222, distance: 2, hp: 5, inCombat: true, targetIndex: 32768 + 12, optionsWithIndex: [{ text: 'Attack' }] };
        const outside = { index: 5, name: 'Man', x: 3240, z: 3220, distance: 1, hp: 7, inCombat: false, optionsWithIndex: [{ text: 'Attack' }] };

        expect(pickCourtyardMagicTarget([outside, rat, goblin, man], { avoid: new Set(), zoneOk })?.index).toBe(1);
        expect(pickCourtyardMagicTarget([goblin, attacker, man], { selfSlot: 12, avoid: new Set(), zoneOk })?.index).toBe(4);
        expect(pickCourtyardMagicTarget([goblin, attacker, man], { selfSlot: 12, engagedTargetIndex: 1, avoid: new Set(), zoneOk })?.index).toBe(1);
    });

    test('composable quest runners export cleanly and catalog/bench registration matches', () => {
        for (const fn of [runQuestBall, runQuestTree, runQuestGrandTree, runQuestMM, runWaterfall]) {
            expect(typeof fn).toBe('function');
        }
        for (const target of ['specialist-hp', 'specialist-strength', 'specialist-defence']) {
            expect(FIGHTER_PROFILES.some(p => p.target === target)).toBe(true);
            const bench = benchCases().find(c => c.key === `fighter:${target}`);
            expect(bench).toBeDefined();
            expect(bench?.presetConfig).toEqual({});
        }
        expect(SPECIALIST_COMBAT_QUESTS_CASES.map(c => c.key)).toEqual([
            'extra:specialist-setup',
            'extra:specialist-three-boards',
            'extra:specialist-three-boards-def40',
            'extra:specialist-duel-boards',
            'extra:specialist-duel-boards-def99',
            'extra:specialist-duel-hitpoints',
            'extra:specialist-duel-defence',
            'extra:specialist-duel-defence-def99',
            'extra:specialist-duel-ranged',
            'extra:specialist-slayer-melee',
            'extra:specialist-slayer-opening',
            'fighter:specialist-slayer',
            'extra:specialist-slayer-cuts',
            'extra:specialist-launch-duel',
            'extra:specialist-launch-duel-cut-tank',
            'extra:specialist-launch-duel-cut-specialist',
            'extra:specialist-launch-duel-stop',
            'extra:tomb-visits',
            'extra:tomb-visits-strict-far',
            'extra:tomb-visits-strict-near',
            'extra:tomb-visits-strict-shield',
            'extra:specialist-swings-def1',
            'extra:specialist-swings-def40',
            'extra:specialist-swings-killer',
            'fighter:specialist-hp',
            'fighter:specialist-strength',
            'fighter:specialist-defence',
            'extra:specialist-attack-pvp',
            'extra:specialist-hp-pvp',
        ]);

        for (const [acc, board, minSup] of [
            ['FullBlooded', 'Hitpoints', 3],
            ['BigSwinger', 'Strength', 3],
            ['RockSolid', 'Defence', 3],
            ['HiltsDeep', 'Attack', 3],
            ['Shaftshooter', 'Ranged', 3],
        ] as const) {
            const seg = buildCombatSpecialistRehearsalSegment(acc);
            expect(checkSpecialistSegment(seg, acc)).toBe(board);
            expect(resolveSegmentSuppliers(seg).length).toBe(minSup);
        }
    });

    test('observedSupplies and validateSupplies round-trip for combat specialist kits', () => {
        const root = resolve(import.meta.dir, '..');
        const items: { id: number; name: string }[] = JSON.parse(readFileSync(join(root, 'knowledge', 'items.json'), 'utf8'));
        const cases = [
            { recipient: 'fullblooded', kit: HP_SPECIALIST_KIT },
            { recipient: 'bigswinger', kit: STRENGTH_SPECIALIST_KIT },
            { recipient: 'rocksolid', kit: DEFENCE_SPECIALIST_KIT },
        ] as const;

        for (const { recipient, kit } of cases) {
            const ledger = JSON.stringify({
                tick: 100,
                from: 'Moneyshot',
                to: recipient,
                fromItems: kit.map(k => ({ id: k.id, count: k.count })),
                toItems: [],
            });
            const observed = observedSupplies(ledger + '\n', recipient, items);
            const expected = [...kit]
                .map(k => ({ item: k.name, count: k.count, itemId: resolveBaseId(k.id) }))
                .sort((a, b) => a.itemId - b.itemId);
            expect(observed).toEqual(expected);

            const now = 1_000_000;
            const context = 'a'.repeat(64);
            const bankItems = kit.map(k => ({ id: resolveBaseId(k.id), count: k.count }));
            const refs = new Map<string, any>([
                ['bank', { name: 'Moneyshot', server: 'rs-sdk-demo.fly.dev', bankAt: now - 1000, bank: bankItems }],
                [
                    'delivery',
                    {
                        ok: true,
                        observed: true,
                        server: 'rs-sdk-demo.fly.dev',
                        from: 'Helper',
                        to: 'Moneyshot',
                        at: now - 2000,
                        before: [],
                        after: bankItems,
                        items: bankItems,
                    },
                ],
            ]);
            const manifest = {
                version: 2,
                context,
                at: now - 1000,
                allocations: observed.map(req => ({
                    item: req.item,
                    itemId: req.itemId,
                    count: req.count,
                    holder: 'Moneyshot',
                    recipient,
                    bank: { path: 'bank' },
                    delivery: { path: 'delivery' },
                })),
            };
            expect(() => validateSupplies(manifest, context, observed, items, ['Helper', 'Moneyshot'], now, ref => refs.get(ref.path), recipient)).not.toThrow();
        }
    });

    test('resolveSupplierKitPlan and supplierHasExactKit handle hitpoints, strength, and defence kits', () => {
        const hpPlan = resolveSupplierKitPlan('hitpoints');
        expect(hpPlan.name).toBe('hitpoints');
        expect(resolveSupplierKitPlan('hp')).toEqual(hpPlan);
        expect(hpPlan.legs.length).toBe(1);
        expect(hpPlan.combined).toEqual(HP_SPECIALIST_KIT);

        const strPlan = resolveSupplierKitPlan('strength');
        expect(strPlan.name).toBe('strength');
        expect(strPlan.legs.length).toBe(1);
        expect(strPlan.combined).toEqual(STRENGTH_SPECIALIST_KIT);

        const defPlan = resolveSupplierKitPlan('defence');
        expect(defPlan.name).toBe('defence');
        expect(defPlan.legs.length).toBe(1);
        expect(defPlan.combined).toEqual(DEFENCE_SPECIALIST_KIT);

        const notedInv = HP_SPECIALIST_KIT.map(k => ({ id: k.id, baseId: resolveBaseId(k.id), count: k.count }));
        expect(supplierHasExactKit(notedInv, HP_SPECIALIST_KIT)).toBe(true);

        const unnotedInv = HP_SPECIALIST_KIT.map(k => ({ id: resolveBaseId(k.id), baseId: resolveBaseId(k.id), count: k.count }));
        expect(supplierHasExactKit(unnotedInv, HP_SPECIALIST_KIT)).toBe(false);
    });

    test('connectWithTransientRetry retries transient login rejections and aborts on fatal or stop', async () => {
        const waits: number[] = [];
        let calls = 0;
        const ok = await connectWithTransientRetry(
            async () => {
                calls++;
                if (calls === 1) throw Error('Your account is already logged in');
                if (calls === 2) throw Error('Error connecting to server, please try again');
                if (calls === 3) throw Error('Too many incorrect logins from your address');
                return 'session-ok';
            },
            () => false,
            6,
            async attempt => { waits.push(attempt); },
        );
        expect(ok).toBe('session-ok');
        expect(calls).toBe(4);
        expect(waits).toEqual([0, 1, 2]);

        let fatalCalls = 0;
        await expect(connectWithTransientRetry(
            async () => {
                fatalCalls++;
                throw Error('Invalid username or password');
            },
            () => false,
            6,
            async () => { throw Error('should not sleep on non-retryable failure'); },
        )).rejects.toThrow('Invalid username or password');
        expect(fatalCalls).toBe(1);

        let capCalls = 0;
        const capWaits: number[] = [];
        await expect(connectWithTransientRetry(
            async () => {
                capCalls++;
                throw Error('Your account is already logged in');
            },
            () => false,
            3,
            async attempt => { capWaits.push(attempt); },
        )).rejects.toThrow('already logged in');
        expect(capCalls).toBe(3);
        expect(capWaits).toEqual([0, 1]);

        let stoppedCalls = 0;
        await expect(connectWithTransientRetry(
            async () => {
                stoppedCalls++;
                throw Error('Try again later');
            },
            () => true,
            5,
            async () => { throw Error('should not sleep when stopped'); },
        )).rejects.toThrow('Try again later');
        expect(stoppedCalls).toBe(1);
    });

    test('HP PvP kit constant matches MELEE_PVP_CORE_KIT 21-slot no-energy contract', async () => {
        const { HITPOINTS_PVP_SPECIALIST_KIT } = await import('./hp-specialist');
        const { MELEE_PVP_CORE_KIT, planTankFoodWithdrawals } = await import('./combat-quest-specialists');
        expect(HITPOINTS_PVP_SPECIALIST_KIT).toEqual(MELEE_PVP_CORE_KIT);
        expect(kitSlotTotal(HITPOINTS_PVP_SPECIALIST_KIT)).toBe(21);
        expect(HITPOINTS_PVP_SPECIALIST_KIT.some(k => k.id === 3016)).toBe(false);

        expect(planTankFoodWithdrawals([{ id: 391, count: 50 }], 27)).toEqual([
            { id: 391, name: 'Manta ray', count: 27 },
        ]);
        expect(planTankFoodWithdrawals([{ id: 385, count: 50 }], 27)).toEqual([
            { id: 385, name: 'Shark', count: 27 },
        ]);
        expect(planTankFoodWithdrawals([{ id: 391, count: 10 }, { id: 385, count: 40 }], 27)).toEqual([
            { id: 391, name: 'Manta ray', count: 10 },
            { id: 385, name: 'Shark', count: 17 },
        ]);
        expect(() => planTankFoodWithdrawals([{ id: 385, count: 10 }], 27)).toThrow(/missing bank tank food stock/);
    });

    test('a tank ends its role on a stop that its session asked for, such as a lost lease', () => {
        const o = { ticks: 10, cap: 4_000, requested: false, stopFiles: [resolve(import.meta.dir, 'no-such-stop-file')] };
        expect(companionStops(o)).toBe(false);
        expect(companionStops({ ...o, requested: true })).toBe(true);
        expect(companionStops({ ...o, ticks: 4_000 })).toBe(true);
        expect(companionStops({ ...o, stopFiles: [import.meta.path] })).toBe(true);
        expect(readFileSync(resolve(import.meta.dir, 'companion-tank.ts'), 'utf8')).toContain('stopRequested: () => stopped');
    });

    test('rubRingOfDueling clears stale non-ring dialogs cleanly without hanging on the same tick', async () => {
        let t = 53;
        let dialogOpen: any = { isOpen: true, isWaiting: false, options: [{ index: 0, text: 'Click here to continue' }] };
        let pos = { worldX: 3222, worldZ: 3222, level: 0 };
        const listeners = new Set<() => void>();
        const advance = () => {
            t++;
            for (const cb of [...listeners]) cb();
        };
        const fakeSess: any = {
            tick: () => t,
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            direct: async (a: { type: string }) => {
                if (a.type === 'closeModal') dialogOpen = { isOpen: false, options: [] };
                if (a.type === 'useInventoryItem') {
                    setTimeout(() => {
                        dialogOpen = { isOpen: true, isWaiting: false, options: [{ index: 2, text: 'Castle Wars Arena.' }] };
                        advance();
                    }, 1);
                }
            },
            sdk: {
                getState: () => ({ player: pos, dialog: dialogOpen }),
                getDialog: () => dialogOpen,
                getInventory: () => [{ id: 2552, slot: 0, optionsWithIndex: [{ text: 'Rub', opIndex: 4 }] }],
                sendClickDialog: async () => {
                    setTimeout(() => {
                        pos = { worldX: 2440, worldZ: 3090, level: 0 };
                        advance();
                    }, 1);
                },
            },
        };
        await rubRingOfDueling(fakeSess, /castle wars/i, { x: 2440, z: 3090 }, () => false);
        expect(pos).toEqual({ worldX: 2440, worldZ: 3090, level: 0 });
        expect(t).toBeLessThan(60);
    });

    test.each([0, 1, 2, 3])('rubRingOfDueling leaves while a hit closes the menu on tick %i of each 4', async beat => {
        let t = 100, menuAt = -1, clicked = false, running = true;
        const closed = { isOpen: false, options: [] };
        let dialog: any = closed;
        let pos = { worldX: 3217, worldZ: 3209, level: 0 };
        const listeners = new Set<() => void>();
        const step = () => {
            t++;
            if (clicked && dialog.isOpen) pos = { worldX: 2440, worldZ: 3090, level: 0 };
            clicked = false;
            if (t === menuAt) dialog = { isOpen: true, isWaiting: false, options: [{ index: 2, text: 'Castle Wars Arena.' }] };
            if (t % 4 === beat) dialog = closed;
            for (const cb of [...listeners]) cb();
            if (running) setImmediate(step);
        };
        setImmediate(step);
        const session: any = {
            tick: () => t,
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            direct: async (a: { type: string }) => { if (a.type === 'useInventoryItem' && menuAt <= t) menuAt = t + 3; },
            sdk: {
                getState: () => ({ player: pos, dialog }),
                getDialog: () => dialog,
                getInventory: () => [{ id: 2552, slot: 0, optionsWithIndex: [{ text: 'Rub', opIndex: 4 }] }],
                sendClickDialog: async () => { clicked = true; },
            },
        };
        try {
            await rubRingOfDueling(session, /castle wars/i, { x: 2440, z: 3090 }, () => false);
        } finally { running = false; }
        expect(pos.worldX).toBe(2440);
    });

    test('pickBankDuelingRingId prefers lowest remaining charge before fresh rings', async () => {
        const { canUseFastKeepRebank, pickBankDuelingRingId } = await import('./combat-quest-specialists');
        expect(pickBankDuelingRingId([])).toBeNull();
        expect(pickBankDuelingRingId([{ id: 2552, count: 3 }])).toBe(2552);
        expect(pickBankDuelingRingId([{ id: 2552, count: 3 }, { id: 2564, count: 1 }, { id: 2558, count: 2 }])).toBe(2564);
        expect(pickBankDuelingRingId([{ id: 2566, count: 0 }, { id: 2554, count: 1 }])).toBe(2554);

        expect(canUseFastKeepRebank(45, true)).toBe(true);
        expect(canUseFastKeepRebank(44, true)).toBe(false);
        expect(canUseFastKeepRebank(99, false)).toBe(false);
    });

    test('RANGED_TANK_SKILLS stays within Wildy 51 combat range for both Prayer 1 (CB 3) and Prayer 43 (CB 8)', async () => {
        const { RANGED_TANK_SKILLS } = await import('./measure/specialist-combat-quests-cases');
        const { combatLevel } = await import('../packages/core/src/danger');
        const tankCb = combatLevel({
            attack: RANGED_TANK_SKILLS.Attack,
            strength: RANGED_TANK_SKILLS.Strength,
            defence: RANGED_TANK_SKILLS.Defence,
            hitpoints: RANGED_TANK_SKILLS.Hitpoints,
            prayer: RANGED_TANK_SKILLS.Prayer,
            magic: RANGED_TANK_SKILLS.Magic,
            ranged: RANGED_TANK_SKILLS.Ranged,
        });
        const cbPray1 = combatLevel({ hitpoints: 10, prayer: 1 });
        const cbPray43 = combatLevel({ hitpoints: 10, prayer: 43 });
        const cb99 = combatLevel({ hitpoints: 75, prayer: 1, ranged: 99 });
        expect(tankCb).toBe(53);
        expect(Math.abs(tankCb - cbPray1)).toBeLessThanOrEqual(51);
        expect(Math.abs(tankCb - cbPray43)).toBeLessThanOrEqual(51);
        expect(Math.abs(tankCb - cb99)).toBeLessThanOrEqual(51);
    });

    test('resolveMeleeWeaponId, meleePvpCoreKit, meleeStyleComponent, and scimitar supplier kits support 1333 cleanly', async () => {
        const {
            DEFAULT_MELEE_WEAPON_ID,
            MELEE_PVP_CORE_KIT,
            MELEE_PVP_SCIM_KIT,
            SCIMITAR_MELEE_WEAPON_ID,
            meleePvpCoreKit,
            meleeStyleComponent,
            resolveMeleeWeaponId,
        } = await import('./combat-quest-specialists');
        const { componentId } = await import('../packages/core/src/logout');

        expect(resolveMeleeWeaponId(undefined)).toBe(DEFAULT_MELEE_WEAPON_ID);
        expect(resolveMeleeWeaponId('')).toBe(DEFAULT_MELEE_WEAPON_ID);
        expect(resolveMeleeWeaponId('1319')).toBe(1319);
        expect(resolveMeleeWeaponId('1333')).toBe(1333);
        expect(() => resolveMeleeWeaponId('1303')).toThrow('invalid WEAPON_ID');

        expect(meleePvpCoreKit(1319)).toEqual(MELEE_PVP_CORE_KIT);
        expect(MELEE_PVP_SCIM_KIT.find(i => i.id === SCIMITAR_MELEE_WEAPON_ID)?.name).toBe('Rune scimitar');
        expect(MELEE_PVP_SCIM_KIT.some(i => i.id === 1319)).toBe(false);
        // Three sharks: at 10 Hitpoints the session floor ends the route when the last food is gone.
        expect(MELEE_PVP_SCIM_KIT.find(i => i.id === 385)?.count).toBe(3);
        expect(kitSlotTotal(MELEE_PVP_SCIM_KIT)).toBe(23);

        expect(meleeStyleComponent('attack', 1319, 83)).toBeNull();
        expect(meleeStyleComponent('attack', 1333, 83)).toBeNull();
        expect(meleeStyleComponent('strength', 1319, 83)).toBe(componentId('combat_heavysword:heavy1'));
        expect(meleeStyleComponent('defence', 1319, 83)).toBe(componentId('combat_heavysword:heavy3'));
        expect(meleeStyleComponent('strength', 1333, 83)).toBe(componentId('combat_hacksword:hack1'));
        expect(meleeStyleComponent('defence', 1333, 83)).toBe(componentId('combat_hacksword:hack3'));
        expect(meleeStyleComponent('hitpoints', 1333, 83)).toBe(componentId('combat_hacksword:hack1'));
        expect(meleeStyleComponent('hitpoints', 1333, 99)).toBeNull();

        for (const kitName of ['attack-pvp-scim', 'strength-scim', 'defence-scim', 'hitpoints-pvp-scim'] as const) {
            const plan = resolveSupplierKitPlan(kitName);
            expect(plan.combined).toEqual(MELEE_PVP_SCIM_KIT);
        }
        expect(resolveSupplierKitPlan('hp-pvp-scim')).toEqual(resolveSupplierKitPlan('hitpoints-pvp-scim'));
    });

    test('the whip has a Defence and an Attack style, swings normally and brings super strength', async () => {
        const { MELEE_PVP_WHIP_KIT, normalSwingStyle, resolveMeleeWeaponId, resolveSwingMode } = await import('./combat-quest-specialists');
        const { componentId } = await import('../packages/core/src/logout');
        expect(resolveMeleeWeaponId('4151')).toBe(4151);
        expect(resolveSwingMode(4151, '')).toBe('normal');
        expect(normalSwingStyle('defence', 4151, 83)).toBe(componentId('combat_whip:whip2'));
        expect(normalSwingStyle('attack', 4151, 83)).toBe(componentId('combat_whip:whip0'));
        expect(() => normalSwingStyle('strength', 4151, 83)).toThrow('no Strength style');
        expect(kitSlotTotal(MELEE_PVP_WHIP_KIT)).toBe(27);
        expect(resolveSupplierKitPlan('defence-whip').combined).toEqual(MELEE_PVP_WHIP_KIT);
    });

    test('NEXT_WEAPON_ID trains Strength with the scimitar and the next board with the whip', async () => {
        const { MELEE_PVP_SCIM_KIT, MELEE_PVP_SCIM_WHIP_KIT, boardWeapon, meleeRunKit, resolveNextWeaponId } = await import('./combat-quest-specialists');
        expect([resolveNextWeaponId(''), resolveNextWeaponId('4151')]).toEqual([null, 4151]);
        expect([boardWeapon('strength', 1333, 4151), boardWeapon('hitpoints', 1333, 4151), boardWeapon('hitpoints', 1333, null)]).toEqual([1333, 4151, 1333]);
        expect(meleeRunKit(1333, null)).toEqual(MELEE_PVP_SCIM_KIT);
        expect(meleeRunKit(1333, 4151)).toBe(MELEE_PVP_SCIM_WHIP_KIT);
        expect(() => meleeRunKit(1319, 4151)).toThrow('no kit holds');
        expect(kitSlotTotal(MELEE_PVP_SCIM_WHIP_KIT)).toBe(28);
        expect(resolveSupplierKitPlan('hitpoints-scim-whip').combined).toEqual(MELEE_PVP_SCIM_WHIP_KIT);
    });

    test('a scimitar swings normally and a Rune 2h relogs, unless SWING_MODE says otherwise', async () => {
        const { normalSwingStyle, resolveBoardOrder, resolveNextBoards, resolveSwingMode, resolveSwingPotions } = await import('./combat-quest-specialists');
        const { componentId } = await import('../packages/core/src/logout');
        expect(resolveSwingMode(1333, '')).toBe('normal');
        expect(resolveSwingMode(1319, '')).toBe('relog');
        expect(resolveSwingMode(1319, 'normal')).toBe('normal');
        expect(() => resolveSwingMode(1333, 'fast')).toThrow('invalid SWING_MODE');
        expect(resolveNextBoards('strength', '')).toEqual([]);
        expect(resolveNextBoards('strength', 'defence, hitpoints')).toEqual(['defence', 'hitpoints']);
        expect(() => resolveNextBoards('strength', 'defence,strength')).toThrow('twice');
        expect(() => resolveNextBoards('strength', 'magic')).toThrow('unknown board');
        expect(resolveBoardOrder('hitpoints', { FIRST_BOARDS: 'strength,defence' })).toEqual(['strength', 'defence', 'hitpoints']);
        expect(resolveBoardOrder('strength', { NEXT_BOARDS: 'defence' })).toEqual(['strength', 'defence']);
        expect(() => resolveBoardOrder('hitpoints', { FIRST_BOARDS: 'strength', NEXT_BOARDS: 'strength' })).toThrow('in FIRST_BOARDS and in NEXT_BOARDS');
        expect([resolveSwingPotions(''), resolveSwingPotions('1'), resolveSwingPotions('0')]).toEqual([true, true, false]);
        expect(() => resolveSwingPotions('no')).toThrow('SWING_POTIONS must be 0 or 1');
        // The style of the board before stays on in one session, so each board names its own. Hitpoints takes the highest hit.
        expect(normalSwingStyle('strength', 1333, 83)).toBe(componentId('combat_hacksword:hack1'));
        expect(normalSwingStyle('defence', 1333, 99)).toBe(componentId('combat_hacksword:hack3'));
        expect(normalSwingStyle('hitpoints', 1333, 99)).toBe(componentId('combat_hacksword:hack1'));
        expect(normalSwingStyle('attack', 1333, 83)).toBe(componentId('combat_hacksword:hack0'));
    });

    test('a duel starts with an empty stake and No Movement set once', async () => {
        const { duelWindowClicks, inDuelLobby, inDuelPit, resolveSwingPlace } = await import('./combat-quest-specialists');
        const ui = { options: 1, rule: 2, accept: 3, confirm: 4, confirmAccept: 5, keepOpen: [7] };
        const first = duelWindowClicks(1, true, false, ui);
        expect(first).toEqual({ clicks: [2, 3], close: false, ruleSet: true });
        // A second click on the rule clears it, so only the accept repeats.
        expect(duelWindowClicks(1, true, first.ruleSet, ui).clicks).toEqual([3]);
        expect(duelWindowClicks(1, false, false, ui).clicks).toEqual([3]);
        expect(duelWindowClicks(4, true, true, ui)).toEqual({ clicks: [5], close: false, ruleSet: true });
        expect(duelWindowClicks(9, true, true, ui)).toEqual({ clicks: [], close: true, ruleSet: false });
        expect(duelWindowClicks(7, true, true, ui).close).toBe(false);
        expect(duelWindowClicks(-1, true, true, ui)).toEqual({ clicks: [], close: false, ruleSet: false });
        expect([inDuelPit({ worldX: 3345, worldZ: 3250 }), inDuelLobby({ worldX: 3345, worldZ: 3250 })]).toEqual([true, false]);
        expect([inDuelPit({ worldX: 3376, worldZ: 3269 }), inDuelLobby({ worldX: 3376, worldZ: 3269 })]).toEqual([false, true]);
        expect(inDuelLobby({ worldX: 3315, worldZ: 3235 })).toBe(false);
        expect([resolveSwingPlace(''), resolveSwingPlace('duel')]).toEqual(['keep', 'duel']);
        expect(() => resolveSwingPlace('arena')).toThrow('SWING_PLACE');
    });

    test('the walk from the ring landing to the duel chest needs no planner', async () => {
        const { DUEL_MEET, DUEL_RING_LAND, DUEL_RING_WALK } = await import('./combat-quest-specialists');
        const { expandPath } = await import('../packages/core/src/walk');
        const { findLongPath, getDoorAt } = await import('../vendor/rs-sdk/sdk/pathfinding');
        const steps = (a: { x: number; z: number }, b: { x: number; z: number }) => {
            const way = findLongPath(0, a.x, a.z, b.x, b.z);
            expect(way.at(-1)).toMatchObject({ x: b.x, z: b.z });
            const tiles = expandPath(a, way);
            expect(tiles.filter(q => getDoorAt(0, q.x, q.z))).toEqual([]);
            return tiles.length;
        };
        for (const [dx, dz] of [[0, 0], [-2, -2], [2, -2], [-2, 2], [2, 2]] as const) {
            const start = { x: DUEL_RING_LAND.x + dx, z: DUEL_RING_LAND.z + dz };
            let at = start, walked = 0;
            for (const p of DUEL_RING_WALK) { walked += steps(at, p); at = p; }
            expect(walked).toBeLessThanOrEqual(steps(start, DUEL_MEET) + 6);
        }
    });

    test('a run without potions challenges the next tank at once, and a run with potions waits for the kit', async () => {
        const { DUEL_KIT_WAIT, waitsForDuelKit } = await import('./combat-quest-specialists');
        expect(waitsForDuelKit({ potions: false, waited: 0, doses: 0 })).toBe(false);
        expect(waitsForDuelKit({ potions: true, waited: 0, doses: 1 })).toBe(true);
        expect(waitsForDuelKit({ potions: true, waited: 0, doses: 2 })).toBe(false);
        expect(waitsForDuelKit({ potions: true, waited: DUEL_KIT_WAIT, doses: 0 })).toBe(false);
    });

    test('a waiting tank is in view of each tile where a duel can end', async () => {
        const { DUEL_MEET, DUEL_TANK_SPOT, inDuelLobby } = await import('./combat-quest-specialists');
        const { findLongPath } = await import('../vendor/rs-sdk/sdk/pathfinding');
        for (const x of [3355, 3379]) for (const z of [3267, 3279]) {
            expect(Math.max(Math.abs(x - DUEL_TANK_SPOT.x), Math.abs(z - DUEL_TANK_SPOT.z))).toBeLessThan(15);
        }
        expect(inDuelLobby({ worldX: DUEL_TANK_SPOT.x, worldZ: DUEL_TANK_SPOT.z })).toBe(true);
        expect(findLongPath(0, DUEL_MEET.x, DUEL_MEET.z, DUEL_TANK_SPOT.x, DUEL_TANK_SPOT.z).at(-1)).toMatchObject({ x: DUEL_TANK_SPOT.x, z: DUEL_TANK_SPOT.z });
    });

    test('the specialist challenges a tank that asked, and never a stranger', async () => {
        const { pickDuelTank, strengthDoses } = await import('./combat-quest-specialists');
        const view = [{ name: 'Stranger' }, { name: 'Tank A' }, { name: 'Tank B' }];
        const tanks = ['tank a', 'tank b'];
        expect(pickDuelTank(view, tanks, new Set(['stranger', 'tank b']), null)?.name).toBe('Tank B');
        expect(pickDuelTank(view, tanks, new Set(), 'tank a')?.name).toBe('Tank B');
        expect(pickDuelTank(view, tanks, new Set(['tank a']), 'tank a')?.name).toBe('Tank A');
        expect(pickDuelTank([{ name: 'Stranger' }], tanks, new Set(['stranger']), null)).toBeUndefined();
        expect(strengthDoses([{ id: 2440 }, { id: 161 }, { id: 2436 }])).toBe(5);
    });

    test('planSwingUpkeep keeps both prayers and both super potions up with one drink a tick', async () => {
        const { INCREDIBLE_REFLEXES_INDEX, KEEP_POTION_KIT, ULTIMATE_STRENGTH_INDEX, planSwingUpkeep, superBoost } = await import('./combat-quest-specialists');
        expect(superBoost(83)).toBe(17);
        expect(superBoost(99)).toBe(19);
        expect(kitSlotTotal(KEEP_POTION_KIT)).toBe(22);
        const both = new Set([ULTIMATE_STRENGTH_INDEX, INCREDIBLE_REFLEXES_INDEX]);
        const inventory = [{ id: 2434, slot: 0 }, { id: 143, slot: 1 }, { id: 2440, slot: 2 }, { id: 2436, slot: 3 }, { id: 229, slot: 4 }];
        const full = { prayerPoints: 43, prayerBase: 43, strength: { level: 100, baseLevel: 83 }, attack: { level: 100, baseLevel: 83 }, active: both, inventory };
        expect(planSwingUpkeep(full)).toEqual({ drinkSlot: null, prayers: [], dropSlot: 4 });
        expect(planSwingUpkeep({ ...full, active: new Set() }).prayers).toEqual([ULTIMATE_STRENGTH_INDEX, INCREDIBLE_REFLEXES_INDEX]);
        expect(planSwingUpkeep({ ...full, active: new Set(), prayerPoints: 0 })).toEqual({ drinkSlot: 1, prayers: [], dropSlot: null });
        expect(planSwingUpkeep({ ...full, strength: { level: 99, baseLevel: 83 } }).drinkSlot).toBeNull();
        expect(planSwingUpkeep({ ...full, oneDosePerDuel: true, strength: { level: 92, baseLevel: 83 } }).drinkSlot).toBeNull();
        const off = { ...full, active: new Set<number>() };
        expect([planSwingUpkeep(off).prayers.length, planSwingUpkeep({ ...off, noAttackPrayer: true }).prayers.length]).toEqual([2, 1]);
        expect(planSwingUpkeep({ ...full, oneDosePerDuel: true, strength: { level: 83, baseLevel: 83 } }).drinkSlot).toBe(2);
        expect(planSwingUpkeep({ ...full, strength: { level: 98, baseLevel: 83 }, attack: { level: 83, baseLevel: 83 } }).drinkSlot).toBe(2);
        expect(planSwingUpkeep({ ...full, attack: { level: 83, baseLevel: 83 } }).drinkSlot).toBe(3);
        expect(planSwingUpkeep({ ...full, inventory: [], strength: { level: 83, baseLevel: 83 } })).toEqual({ drinkSlot: null, prayers: [], dropSlot: null });
    });

    test('the prayer sustainer does not switch Protect from Melee off again before the state shows it on', async () => {
        const { PROTECT_MELEE_INDEX, createPfmSustainer } = await import('./combat-quest-specialists');
        let tick = 10;
        const active: boolean[] = [];
        const sent: string[] = [];
        const sync = createPfmSustainer({
            tick: () => tick,
            direct: async (a: { type: string }) => { sent.push(`${tick}:${a.type}`); },
            sdk: { getState: () => ({ prayers: { prayerPoints: 43, activePrayers: active } }), getInventory: () => [] },
        } as never);
        sync(true);
        sync(true);
        tick = 11;
        sync(true);
        expect(sent).toEqual(['10:togglePrayer']);
        active[PROTECT_MELEE_INDEX] = true;
        sync(true);
        sync(false);
        expect(sent).toEqual(['10:togglePrayer', '11:togglePrayer']);
        active[PROTECT_MELEE_INDEX] = false;
        tick = 20;
        sync(true);
        tick = 23;
        sync(true);
        expect(sent.slice(2)).toEqual(['20:togglePrayer', '23:togglePrayer']);
    });

    test('handoverDrops makes the room that the next potion kit needs', async () => {
        const { handoverDrops, leavesForStranger } = await import('./combat-quest-specialists');
        const inv = [2434, 2436, 145, 143, 385, 2440, 2552, 159].map((id, slot) => ({ id, slot }));
        expect(handoverDrops(inv, 20)).toEqual([]);
        expect(handoverDrops(inv, 22)).toEqual([6, 2]);
        expect(handoverDrops(inv, 25)).toEqual([6, 2, 7, 3, 1]);
        expect(handoverDrops(inv, 28)).toEqual([6, 2, 7, 3, 1, 5, 0, 4]);
        expect([{ hp: 48, food: 2 }, { hp: 48, food: 1 }, { hp: 30, food: 3 }].map(leavesForStranger)).toEqual([false, true, true]);
    });

    test('a tank for normal swings leaves when its food is gone or when another tank takes the swings', async () => {
        const { stickyTank, tankWantsRebank } = await import('./combat-quest-specialists');
        const t = { food: 12, otherTanks: 2, idleTicks: 0, holdsKit: false };
        expect(tankWantsRebank(t)).toBe(false);
        expect(tankWantsRebank({ ...t, food: 3 })).toBe(true);
        expect(tankWantsRebank({ ...t, food: 3, otherTanks: 0 })).toBe(false);
        expect(tankWantsRebank({ ...t, food: 1, otherTanks: 0 })).toBe(true);
        expect(tankWantsRebank({ ...t, idleTicks: 30 })).toBe(true);
        expect(tankWantsRebank({ ...t, idleTicks: 30, food: 27 })).toBe(false);
        expect(tankWantsRebank({ ...t, food: 3, holdsKit: true })).toBe(false);
        expect(tankWantsRebank({ ...t, food: 1, holdsKit: true })).toBe(true);
        expect(stickyTank([{ name: 'A' }, { name: 'B' }], 'b')?.name).toBe('B');
        expect(stickyTank([{ name: 'A' }, { name: 'B' }], 'c')?.name).toBe('A');
        expect(stickyTank([], 'b')).toBeUndefined();
    });

    test('keepStrangers names only players that are not ours and can attack at the Keep', async () => {
        const { facing, keepStrangers, lostSwingTicks } = await import('./combat-quest-specialists');
        const at = { x: 3156, z: 3926 };
        const players = [
            { name: 'Tank1', combatLevel: 101, ...at },
            { name: 'Killer', combatLevel: 87, ...at },
            { name: 'TooHigh', combatLevel: 126, ...at },
            { name: 'Ardougne', combatLevel: 87, x: 2561, z: 3311 },
            { name: 'FarOff', combatLevel: 87, x: 3190, z: 3926 },
        ];
        expect(keepStrangers(players, ['tank1'], 62).map(p => p.name)).toEqual(['Killer']);
        expect(keepStrangers([{ name: 'Haggisnt', combatLevel: 87, ...at }], [], 62)).toEqual([]);
        const strangers = [{ index: 5 }, { index: 6 }];
        const client = { players: { 5: { faceEntity: 32768 + 9 }, 6: { faceEntity: 32768 + 7 } } };
        expect(facing(strangers, client, 7)).toEqual([{ index: 6 }]);
        expect(facing(strangers, undefined, 7)).toEqual([]);
        expect([4, 8, 12, 5, 11, 0].map(gap => lostSwingTicks(gap, 4))).toEqual([0, 0, 0, 1, 3, 0]);
    });

    test('no Iron Man account joins the Keep crew', async () => {
        const { assertNoIronmanAtKeep } = await import('./combat-quest-specialists');
        const { PROTECTED_IRONMAN_ACCOUNTS } = await import('../packages/core/src/ironman-accounts');
        expect(() => assertNoIronmanAtKeep(['tank1', 'tank2'])).not.toThrow();
        for (const name of PROTECTED_IRONMAN_ACCOUNTS) expect(() => assertNoIronmanAtKeep(['tank1', name])).toThrow('Iron Man account');
    });

    test('the three-board case passes only when each board beats its live first place by 2%', () => {
        const c = SPECIALIST_COMBAT_QUESTS_CASES.find(x => x.key === 'extra:specialist-three-boards')!;
        const line = (a: number, b: number, h: number) => `RESULT ok strength=99@${a} defence=99@${b} hitpoints=99@${h} ticks=${h}\n`;
        expect(c.pass!(line(4759, 6855, 15532))).toBe(true);
        expect(c.pass!(line(4760, 6855, 15532))).toBe(false);
        expect(c.pass!(line(4000, 6856, 15532))).toBe(false);
        expect(c.pass!('RESULT ok strength=99@4000 ticks=4000\n')).toBe(false);
        const swings = SPECIALIST_COMBAT_QUESTS_CASES.find(x => x.key === 'extra:specialist-swings-def1')!;
        expect(swings.pass!('RESULT ok rate=280 restRate=1\n')).toBe(true);
        expect(swings.pass!('RESULT ok rate=279 restRate=900\n')).toBe(false);
    });

    test('rankKeepRelogTanks filters Wildy 51 bracket and prefers highest pvp_xp_multiplier tier', async () => {
        const { rankKeepRelogTanks } = await import('./combat-quest-specialists');
        const { RANGED_MID_TANK_SKILLS, TANK_SKILLS } = await import('./measure/specialist-combat-quests-cases');
        const { combatLevel } = await import('../packages/core/src/danger');
        expect(combatLevel({
            attack: RANGED_MID_TANK_SKILLS.Attack,
            strength: RANGED_MID_TANK_SKILLS.Strength,
            defence: RANGED_MID_TANK_SKILLS.Defence,
            hitpoints: RANGED_MID_TANK_SKILLS.Hitpoints,
            prayer: RANGED_MID_TANK_SKILLS.Prayer,
            magic: RANGED_MID_TANK_SKILLS.Magic,
            ranged: RANGED_MID_TANK_SKILLS.Ranged,
        })).toBe(80);
        expect(combatLevel({
            attack: TANK_SKILLS.Attack,
            strength: TANK_SKILLS.Strength,
            defence: TANK_SKILLS.Defence,
            hitpoints: TANK_SKILLS.Hitpoints,
            prayer: TANK_SKILLS.Prayer,
            magic: TANK_SKILLS.Magic,
            ranged: TANK_SKILLS.Ranged,
        })).toBe(101);

        const players = [
            { index: 1, name: 'tank53', combatLevel: 53, x: 3154, z: 3924, hp: 99 },
            { index: 2, name: 'tank80', combatLevel: 80, x: 3155, z: 3923, hp: 99 },
            { index: 3, name: 'tank101', combatLevel: 101, x: 3155, z: 3925, hp: 99 },
        ];
        const names = ['tank53', 'tank80', 'tank101'];
        expect(rankKeepRelogTanks(players, names, undefined, 3).map(p => p.name)).toEqual(['tank53']);
        expect(rankKeepRelogTanks(players, names, undefined, 30).map(p => p.name)).toEqual(['tank80', 'tank53']);
        expect(rankKeepRelogTanks(players, names, undefined, 50).map(p => p.name)).toEqual(['tank101', 'tank80', 'tank53']);
    });

    test('runWildyPvpRelogLoop stops status before clearing led and opens finalSess without silencing logs', async () => {
        const { readFileSync } = await import('node:fs');
        const { join } = await import('node:path');
        const src = readFileSync(join(import.meta.dir, 'combat-quest-specialists.ts'), 'utf8');
        const stopIdx = src.indexOf('const stopMonitors =');
        expect(stopIdx).toBeGreaterThan(-1);
        const stopSlice = src.slice(stopIdx, stopIdx + 280);
        expect(stopSlice.indexOf('status.stop()')).toBeGreaterThan(-1);
        expect(stopSlice.indexOf('status.stop()')).toBeLessThan(stopSlice.indexOf('led = undefined'));
        expect(src).toContain('const curLed = startLedger(');
        expect(src).toContain('const finalSess = await openBot(opts.botName);');
        expect(src).toContain('if (opts.skipGuardWalk) walker.danger = undefined;');
        expect(src).toContain('p.worldZ <= 3270 || p.worldZ >= 3380');
    });

    test('configureSpecialistGuardEnv preserves DEATH_RECOVERY and explicit caller overrides', async () => {
        const { configureSpecialistGuardEnv } = await import('./combat-quest-specialists');
        const keys = ['FLEE_GUARD', 'EAT_GUARD', 'PRAYER_GUARD', 'DEATH_RECOVERY', 'VALUE_GUARD', 'LOOT_WATCH', 'RANDOM_EVENTS'] as const;
        const saved = Object.fromEntries(keys.map(k => [k, process.env[k]]));
        try {
            for (const k of keys) delete process.env[k];
            configureSpecialistGuardEnv();
            expect(process.env.DEATH_RECOVERY).toBeUndefined();
            expect(process.env.FLEE_GUARD).toBe('0');
            expect(process.env.EAT_GUARD).toBe('0');
            expect(process.env.PRAYER_GUARD).toBe('0');
            expect(process.env.VALUE_GUARD).toBe('0');
            expect(process.env.LOOT_WATCH).toBe('0');
            expect(process.env.RANDOM_EVENTS).toBe('0');

            process.env.DEATH_RECOVERY = '1';
            process.env.PRAYER_GUARD = '1';
            process.env.EAT_GUARD = '1';
            configureSpecialistGuardEnv();
            expect(process.env.DEATH_RECOVERY).toBe('1');
            expect(process.env.PRAYER_GUARD).toBe('1');
            expect(process.env.EAT_GUARD).toBe('1');
        } finally {
            for (const k of keys) {
                if (saved[k] === undefined) delete process.env[k];
                else process.env[k] = saved[k];
            }
        }
    });
});

describe('duels with a separate holder', () => {
    test('the specialist logs in only when the holder stands at the hand-over place with a pack', async () => {
        const { awaitHolderBeforeLogin, holderReady } = await import('./combat-quest-specialists');
        const row = { at: 1_000, result: null, pos: { x: 3223, z: 3221, level: 0 }, inventory: [{ id: 1333 }] };
        expect(holderReady(row, 2_000)).toBe(true);
        expect(holderReady(row, 60_000)).toBe(false);
        expect(holderReady({ ...row, pos: { x: 3185, z: 3440, level: 0 } }, 2_000)).toBe(false);
        expect(holderReady({ ...row, inventory: [] }, 2_000)).toBe(false);
        expect(holderReady({ ...row, result: 'fail' }, 2_000)).toBe(false);
        expect(holderReady(null, 2_000)).toBe(false);

        const root = mkdtempSync(join(tmpdir(), 'holder-wait-'));
        const kept = process.env.PRACTICE_SUPPLIER;
        delete process.env.PRACTICE_SUPPLIER;
        try {
            const dir = join(root, '.practice/sim/status');
            mkdirSync(dir, { recursive: true });
            const o = { root, bot: 'spec', supplierName: 'hold', stop: () => false, server: '127.0.0.1:1', waitMs: 30, pollMs: 5 };
            await expect(awaitHolderBeforeLogin(o)).rejects.toThrow('did not log in');
            writeFileSync(join(dir, 'hold.json'), JSON.stringify({ ...row, at: Date.now() }));
            await awaitHolderBeforeLogin(o);
            // After its first login the specialist does not wait again.
            rmSync(join(dir, 'hold.json'));
            writeFileSync(join(dir, 'spec.json'), '{}');
            await awaitHolderBeforeLogin(o);
        } finally {
            if (kept !== undefined) process.env.PRACTICE_SUPPLIER = kept;
            rmSync(root, { recursive: true, force: true });
        }
    });

    test('the second tank trades the potions when the supplier is no tank', async () => {
        const { potionCarrier } = await import('./combat-quest-specialists');
        expect(potionCarrier('Holder', ['TankA', 'TankB'])).toBe('TankB');
        expect(potionCarrier('tanka', ['TankA', 'TankB', 'TankC'])).toBe('tanka');
        expect(potionCarrier('Holder', ['TankA'])).toBe('TankA');
    });

    test('a stop waits for the end of the duel, but not for ever', async () => {
        const { stopAfterDuel } = await import('./combat-quest-specialists');
        let tick = 100;
        let pit = true;
        let asked = false;
        const stop = stopAfterDuel(() => tick, () => pit, () => asked);
        expect(stop()).toBe(false);
        asked = true;
        expect(stop()).toBe(false);
        tick = 399;
        expect(stop()).toBe(false);
        pit = false;
        expect(stop()).toBe(true);
        // A duel that does not end holds the stop for 300 ticks only.
        pit = true;
        tick = 100;
        const long = stopAfterDuel(() => tick, () => pit, () => asked);
        expect(long()).toBe(false);
        tick = 399;
        expect(long()).toBe(false);
        tick = 400;
        expect(long()).toBe(true);
    });

    test('a route goes on at the step that the lost connection interrupted', async () => {
        const { newRouteMemo, routeSteps } = await import('./combat-quest-specialists');
        const memo = newRouteMemo();
        const ran: string[] = [];
        let alive = true, amount = 6;
        const pass = async (name: string) => {
            const { behind, beforeNext, keep, once } = routeSteps(memo, () => alive);
            await once('walk', async () => { ran.push(`${name} walk`); });
            await beforeNext(async () => { ran.push(`${name} pray on`); });
            const kept = keep('runes', () => amount);
            await once('drop', async () => { ran.push(`${name} drop ${kept}`); });
            await beforeNext(async () => { ran.push(`${name} pray off`); });
            if (!behind()) ran.push(`${name} check`);
            await once('tomb', async () => { ran.push(`${name} tomb`); if (name === 'a') alive = false; });
            await once('chest', async () => { ran.push(`${name} chest`); });
        };
        await expect(pass('a')).rejects.toThrow('session ended in route step tomb');
        alive = true;
        amount = 0;
        await pass('b');
        // Pass b sets only the last prayer of the steps that it skips.
        expect(ran).toEqual(['a walk', 'a pray on', 'a drop 6', 'a pray off', 'a check', 'a tomb', 'b pray off', 'b check', 'b tomb', 'b chest']);
        expect([...memo.done]).toEqual(['walk', 'drop', 'tomb', 'chest']);
    });

    test('a session goes on with the swings only after the Waterfall route', async () => {
        const { resumesAtSwings } = await import('./combat-quest-specialists');
        expect(resumesAtSwings({ attack: 83, prayer: 43, items: [{ id: 1333 }] }, 1333)).toBe(true);
        expect(resumesAtSwings({ attack: 83, prayer: 43, items: [] }, 1333)).toBe(false);
        expect(resumesAtSwings({ attack: 1, prayer: 43, items: [{ id: 1333 }] }, 1333)).toBe(false);
    });
});

describe('companion tank launcher', () => {
    test('a run plays on after a lost connection, at most five times', async () => {
        const { playAcrossLostConnections, CUT_RETURNS } = await import('./combat-quest-specialists');
        const { MAX_SPECIALIST_RETURNS } = await import('../packages/core/src/specialist-launch');
        expect(CUT_RETURNS).toBe(MAX_SPECIALIST_RETURNS);
        const never = new Promise<{ ok: boolean; detail: string }>(() => {});
        let lose: (() => void)[] = [];
        const lost = () => new Promise<void>(r => lose.push(r));
        const done = await playAcrossLostConnections({
            session: 1, lost, stopped: () => false, relog: async s => s + 1,
            play: async s => { if (s === 1) { lose.at(-1)!(); return never; } return { ok: true, detail: 'done' }; },
        });
        expect(done).toEqual({ session: 2, ok: true, detail: 'done' });
        lose = [];
        const ended = await playAcrossLostConnections({ session: 0, lost, stopped: () => false, relog: async s => s + 1, play: async () => { lose.at(-1)!(); return never; } });
        expect([ended.session, ended.ok]).toEqual([CUT_RETURNS, false]);
        const stopped = await playAcrossLostConnections({ session: 0, lost, stopped: () => true, relog: async s => s + 1, play: async () => { lose.at(-1)!(); throw Error('gone'); } });
        expect([stopped.session, stopped.ok]).toEqual([0, false]);
        const refused = await playAcrossLostConnections({ session: 0, lost, stopped: () => false, relog: async () => { throw Error('gate'); }, play: async () => { lose.at(-1)!(); return never; } });
        expect(refused).toEqual({ session: 0, ok: false, detail: 'connection lost, no new login: Error: gate' });
    });

    test('the pass of a lost session learns that its session is gone', async () => {
        const { playAcrossLostConnections } = await import('./combat-quest-specialists');
        let lose = () => {};
        const passes: (() => boolean)[] = [];
        await playAcrossLostConnections({
            session: 1, lost: () => new Promise<void>(r => { lose = r; }), stopped: () => false, relog: async s => s + 1,
            play: async (s, lost) => { passes.push(lost); if (s === 1) { lose(); return new Promise(() => {}); } return { ok: true, detail: '' }; },
        });
        expect(passes.map(lost => lost())).toEqual([true, false]);
    });

    test('a return waits for the server, and ends at the limit or at a stop', async () => {
        const { awaitServerAnswer } = await import('./combat-quest-specialists');
        const asked: string[] = [];
        await awaitServerAnswer('localhost:8888', { pauseMs: 1, ask: async url => { asked.push(url); if (asked.length === 1) throw Error('refused'); return asked.length > 2; } });
        expect(asked).toEqual(Array(3).fill('http://localhost:8888/crc'));
        await expect(awaitServerAnswer('localhost:8888', { pauseMs: 1, limitMs: 5, ask: async () => false })).rejects.toThrow('no answer after the connection was lost');
        await expect(awaitServerAnswer('localhost:8888', { pauseMs: 1, stopped: () => true, ask: async () => false })).rejects.toThrow('stopped while');
    });

    test('it takes the swing mode, the place and the potion kit from the environment', async () => {
        const { tankSwingOptions } = await import('./companion-tank');
        const { DUEL_POTION_KIT, KEEP_POTION_KIT, swingKitsNeeded } = await import('./combat-quest-specialists');
        expect(tankSwingOptions({})).toEqual({ swingMode: 'relog', place: 'keep' });
        expect(tankSwingOptions({ SWING_MODE: 'normal', TANK_KIT: '1' })).toEqual({ swingMode: 'normal', place: 'keep', keepKit: KEEP_POTION_KIT });
        expect(tankSwingOptions({ SWING_MODE: 'normal', SWING_PLACE: 'duel', TANK_KIT: '1' }).keepKit).toEqual(DUEL_POTION_KIT);
        expect(() => tankSwingOptions({ SWING_PLACE: 'duel' })).toThrow('SWING_MODE=normal');
        expect([swingKitsNeeded(['strength', 'defence', 'hitpoints'], 'keep'), swingKitsNeeded(['strength', 'defence', 'hitpoints'], 'duel')]).toEqual([5, 3]);
    });
});
