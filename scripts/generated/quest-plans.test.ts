import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

type PlanToken = 'R' | 'F' | number;
type TalkPlans = Record<string, Record<string, PlanToken[]>>;

const VALID_CHOICE_IDS = new Set([
    2461, 2462,
    2471, 2472, 2473,
    2482, 2483, 2484, 2485,
    2494, 2495, 2496, 2497, 2498,
]);

const PLANS_PATH = join(import.meta.dir, 'talk-plans.json');
const rawPlans = readFileSync(PLANS_PATH, 'utf8');
const plans: TalkPlans = JSON.parse(rawPlans);

describe('talk-plans.json integrity', () => {
    test('uses canonical 1-space formatting and alphabetically sorted quest keys', () => {
        expect(JSON.stringify(plans, null, 1) + '\n').toBe(rawPlans);
        const keys = Object.keys(plans);
        expect(keys).toEqual([...keys].sort());
    });

    test('contains only valid continue, fence, and Rev 289 choice component tokens', () => {
        for (const [quest, entries] of Object.entries(plans)) {
            expect(Object.keys(entries).length).toBeGreaterThan(0);
            for (const [label, tokens] of Object.entries(entries)) {
                expect(Array.isArray(tokens)).toBe(true);
                expect(tokens.length).toBeGreaterThan(0);
                for (const tok of tokens) {
                    const valid = tok === 'R' || tok === 'F' || (typeof tok === 'number' && VALID_CHOICE_IDS.has(tok));
                    if (!valid) throw Error(`invalid token ${JSON.stringify(tok)} in ${quest}.${label}`);
                }
            }
        }
    });

    test("Monk's Friend closes the ring directions before the door click and reaches Cedric's wood request", () => {
        const monk = plans['quest-drunkmonk']!;
        expect(monk['omad 1']).toEqual(['R', 'R', 2461, 'R', 'R', 'R', 'R', 'R', 2461, 'R', 'R', 'R', 'R']);
        expect(monk['cedric 2']!.slice(0, 10)).toEqual(['R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 2462, 'R']);
    });

    test("Monk's Friend drains the two cart pages before Cedric's next talk", () => {
        const monk = plans['quest-drunkmonk']!;
        expect(monk['cedric 2']!.slice(10)).toEqual(['R', 'R']);
        expect(monk['cedric 3']).toEqual(['R', 'R', 'R', 'R', 'R']);
    });

    test('quest-mm holds verified Rev 289 plans for all planned talks and locOps', () => {
        const mm = plans['quest-mm'];
        expect(mm).toBeDefined();
        const expectedLengths: Record<string, number> = {
            'narnode start': 18,
            'shipyard gate': 13,
            'caranock': 12,
            'narnode orders': 11,
            'daero hangar': 20,
            'daero reinit': 9,
            'waydar fly': 6,
            'waydar island': 4,
            'lumdo': 25,
            'waydar lumdo': 20,
            'garkor': 25,
            'dentures': 2,
            'hole': 3,
            'mould': 2,
            'zooknock': 55,
            'garkor monkey': 5,
            'elder kruk': 5,
            'kruk': 6,
            'awowogei mission': 20,
            'elder leave': 3,
            'lumdo out': 2,
            'waydar home': 4,
            'stronghold tree': 8,
            'minder cage': 8,
            'zoo monkey': 18,
            'minder out': 3,
            'daero return': 4,
            'waydar back': 4,
            'lumdo back': 2,
            'elder in': 3,
            'awowogei captive': 2,
            'garkor ch4': 6,
            'garkor sigil': 13,
            'varrock tree': 5,
            'village tree': 8,
        };
        for (const [label, len] of Object.entries(expectedLengths)) {
            expect(mm![label]).toHaveLength(len);
        }
        expect(mm!['narnode start']!.slice(16)).toEqual([2461, 'R']);
        expect(mm!['waydar fly']).toEqual(['R', 'R', 'R', 2461, 'R', 'R']);
        expect(mm!['waydar lumdo']![0]).toBe(2485);
        expect(mm!['dentures']).toEqual(['R', 2461]);
        expect(mm!['hole']).toEqual(['R', 2461, 'R']);
        expect(mm!['mould']).toEqual(['R', 2461]);
        expect(mm!['waydar home']).toEqual([2462, 'R', 'R', 'R']);
        expect(mm!['stronghold tree']).toEqual(['R', 'R', 2462, 'R', 'R', 'R', 2473, 'R']);
        expect(mm!['daero return']).toEqual(['R', 2461, 'R', 'R']);
        expect(mm!['waydar back']).toEqual(['R', 2461, 'R', 'R']);
        expect(mm!['varrock tree']).toEqual(['R', 'R', 2461, 'R', 'R']);
        expect(mm!['village tree']).toEqual(['R', 'R', 2462, 'R', 'R', 'R', 2473, 'R']);
    });

    test('quest-grandtree, quest-desertrescue, quest-arena, quest-tree, and quest-prince hold verified plans', () => {
        const gt = plans['quest-grandtree']!;
        expect(gt['elkoy']).toEqual(['R', 'R', 2461, 'R', 'R']);
        expect(gt['village tree']).toEqual(['R', 'R', 2462, 'R', 'R', 'R', 2473, 'R']);
        expect(gt['varrock tree']).toEqual(['R', 'R', 2461, 'R', 'R']);
        expect(gt['village tree 2']).toEqual(['R', 'R', 2462, 'R', 'R', 'R', 2473, 'R']);
        expect(gt['shipyard gate']).toEqual(['R', 'R', 'R', 2472, 'R', 'R', 'R', 'R', 2471, 'R', 2472, 'R', 2472, 'R', 'R']);
        expect(gt['charlie 2']).toHaveLength(9);

        const dr = plans['quest-desertrescue']!;
        expect(dr['bookcase']).toEqual(['R']);
        expect(dr['chest']).toEqual(['R']);
        expect(dr['empty barrel']).toEqual(['R', 2461, 'R']);
        expect(dr['low cart']).toEqual(['R', 'R', 2461]);
        expect(dr['cart back']).toEqual(['R', 'R', 2461]);
        expect(dr['ana barrel 2']).toEqual(['R', 'R']);
        expect(dr['lift']).toHaveLength(19);
        expect(dr['lift']![2]).toBe(2461);
        expect(dr['lift']![12]).toBe(2461);
        expect(dr['winch']).toEqual(['R', 'R']);
        expect(dr['up barrel']).toEqual(['R']);
        expect(dr['ride out']).toEqual(['R', 2471, 'R']);

        const arena = plans['quest-arena']!;
        expect(arena['guard 1']).toHaveLength(4);
        expect(arena['guard 2']).toHaveLength(12);
        expect(arena['hengrad']).toHaveLength(10);

        const tree = plans['quest-tree']!;
        expect(tree['elkoy in 1']).toEqual(['R', 'R', 'R', 'R', 2461, 'R', 'R']);
        expect(tree['elkoy in 2']).toEqual(['R', 'R', 'R', 'R', 'R', 2461, 'R', 'R']);
        expect(tree['bolren 3']).toHaveLength(7);

        const prince = plans['quest-prince']!;
        expect(prince['keli']).toEqual([
            'R', 'R', 2482,
            'R', 'R', 2483,
            'R', 'R', 'R', 2484,
            'R', 'R', 'R', 2471,
            'R', 'R', 'R', 2461,
            'R', 'R', 'R',
        ]);
        expect(prince['leela']).toHaveLength(3);
        expect(prince['joe']).toHaveLength(9);
        expect(prince['hassan 2']).toEqual(['R']);
    });

    test('the manual Waydar dialogue observes the delayed transfer before a retreat or retry', () => {
        const src = readFileSync(join(import.meta.dir, 'quest-mm.ts'), 'utf8');
        const manual = src.slice(src.indexOf('else if (!d?.isOpen && t > 3)'), src.indexOf('const pick ='));
        expect(manual).toContain('await q.waitUntil(() => ok() || q.dialogOpen(), planOpts.postWait)');
        expect(manual).toContain('if (ok()) return');
        expect(src).toMatch(/talkChoose\('waydar lumdo'.*cut2.*postWait: 10/);
    });

    test('a quest-mm loc op cleared by a meal is sent again at once, not after the 15-tick wait', () => {
        // Route chain 50261125121: a chocolate bomb in the bridge jump's tick cleared the op (OpHeldHandler.ts
        // clearPendingAction) and the jump waited 14 t on every seed.
        const src = readFileSync(join(import.meta.dir, 'quest-mm.ts'), 'utf8');
        expect(src).toContain('const mealSentSince = (t: number): boolean => nextBite - EAT_TICKS >= t;');
        const waitStart = src.indexOf('await q.waitUntil(() => {', src.indexOf('let dropped = false;'));
        const wait = src.slice(waitStart, src.indexOf('} finally {', waitStart));
        expect(wait.trim()).toStartWith('await q.waitUntil(() => {');
        expect(wait).toContain('if (q.dialogOpen() || ok() || inCell() || mealSentSince(sentAt)) return true;');
        expect(wait.indexOf('dropped = opClickDropped(')).toBeGreaterThan(wait.indexOf('mealSentSince(sentAt)'));
        expect(wait.trim()).toEndWith('}, 15);');
        expect(src).toMatch(/if \(mealSentSince\(sentAt\) && !q\.dialogOpen\(\) && cleared < 4\) \{\s+cleared\+\+;\s+i--;/);
        // Every meal path stamps nextBite when it sends the eat.
        expect(src.match(/nextBite = q\.T\(\) \+ EAT_TICKS/g)?.length).toBe(4);
    });

    test('a quest-mm loc op never goes out inside an eat delay, and the quest meals wait while one is pending', () => {
        // Route chain 50264772666 seed 7: the bridge jump went again 1 tick after a tangled toads legs meal, inside its
        // p_delay (consume_effects.rs2 message_delay 2), was lost, and the bot stood 18 ticks.
        const src = readFileSync(join(import.meta.dir, 'quest-mm.ts'), 'utf8');
        expect(src).toContain('const mealFree = async (): Promise<void> => { if (locOpBlocked()) await q.waitUntil(() => !locOpBlocked(), LOC_AFTER_MEAL_TICKS + 2); };');
        // Route chain 50269333298 seeds 8 and 9: the jump went 3 ticks after a meal, on the last tick of its p_delay
        // (delayedUntil = tick + 1 + n), and was lost. A loc op waits one tick more than the meal cooldown.
        expect(src).toContain('const LOC_AFTER_MEAL_TICKS = EAT_TICKS + 1;');
        expect(src).toContain('mealBusy() || q.T() < nextBite - EAT_TICKS + LOC_AFTER_MEAL_TICKS || q.T() - floorMealSeen <= 1;');
        expect(src).toContain('if (hpFloorOf(q.s)?.mealInFlight()) floorMealSeen = q.T();');
        // Both tick eaters hold while a loc op is pending.
        expect(src.match(/if \(mealBusy\(\) \|\| locOpPending\) return;/g)?.length).toBe(2);
        // locOp: no meal in flight before the op; the hold ends with the op's wait, also on a throw.
        // The hold starts before mealFree, so a quest meal cannot keep the op waiting (route chain 50293320617 seed 7).
        expect(src).toMatch(/locOpPending = true;\s+let sentAt = q\.T\(\);\s+let dropped = false;\s+try \{\s+await mealFree\(\);\s+sentAt = q\.T\(\);\s+const p0 = q\.pos\(\);\s+const from = \{ x: p0\?\.worldX \?\? 0, z: p0\?\.worldZ \?\? 0 \};\s+await q\.opLoc/);
        const cleared = src.slice(src.indexOf('if (mealSentSince(sentAt) && !q.dialogOpen() && cleared < 4) {'));
        expect(cleared.slice(0, cleared.indexOf('continue;'))).not.toContain('waitTicks(1)');
        // sprintLoc: an op goes out only with no meal in flight, and the hold covers the whole sprint.
        const sprint = src.slice(src.indexOf('const sprintLoc = async'), src.indexOf('if (inCell()) throw new Jailed(subLabel);', src.indexOf('const sprintLoc = async')));
        expect(sprint).toContain('if ((!sent || dOpen || idleTicks >= (adj ? 5 : 2)) && !locOpBlocked()) {');
        expect(sprint).toMatch(/locOpPending = true;\s+try \{/);
        expect(sprint).toMatch(/\} finally \{\s+locOpPending = false;\s+\}/);
    });

    test('the Myreque bridge confirms steady melee cover before climbing and releases it after descent', () => {
        const src = readFileSync(join(import.meta.dir, 'quest-routequest.ts'), 'utf8');
        const bridge = src.slice(src.indexOf("await q.walk('to tree'"), src.indexOf('q.milestone(52)'));
        expect(bridge).toMatch(/guardProtectsMelee\(q\.st\(\)\)\s*\? protectSessionPrayer\(q\.s\.sdk, PROTECT\.melee, 'steady'\)\s*: null;/);
        expect(bridge).toMatch(/try \{\s*if \(cover && !await q\.waitUntil\(\(\) => protectedFromMelee\(q\.st\(\)\), 4\)\) await q\.fail\([^\n]+\);\s*await q\.climb\('tree up'/);
        expect(bridge).toMatch(/await q\.guard\('rungs'\)[\s\S]*await q\.climb\('tree down'.*\);\s*\} finally \{\s*cover\?\.release\(\);\s*\}/);
    });

    test('each Lumdo crossing confirms steady melee protection before the delayed teleport through Waydar', () => {
        const src = readFileSync(join(import.meta.dir, 'quest-mm.ts'), 'utf8');
        const cover = src.slice(src.indexOf('const withCrashIslandCover ='), src.indexOf('const returnWithWaydar ='));
        expect(cover).toContain("protectSessionPrayer(q.s.sdk, PFM, 'steady')");
        expect(cover).toMatch(/try \{[\s\S]*!await q\.waitUntil\(pfmOn, 4\).*q\.fail\([\s\S]*await cross\(\);\s*\} finally \{\s*cover\?\.release\(\);/);
        const crossings = [...src.matchAll(/await withCrashIslandCover\(async \(\) => \{\s*(?:if \(place\(\) === 'landing'\) )?await talk1\('(lumdo \w+)'.*\);\s*await returnWithWaydar\(\);\s*\}\);/g)];
        expect(crossings.map(match => match[1])).toEqual(['lumdo out', 'lumdo exit', 'lumdo report']);
    });

    test('each Crash Island departure uses the verified Waydar home plan and clear interruptions per attempt', () => {
        const src = readFileSync(join(import.meta.dir, 'quest-mm.ts'), 'utf8');
        expect(src.match(/await returnWithWaydar\(\)/g)).toHaveLength(3);
        expect(src).toMatch(/await crashClear\(\);\s+await talk1\('waydar home'/);
    });

    test('Treus resumes from the last exact waypoint without cutting the required cart crossing', async () => {
        const { treusWaypoints } = await import('../../packages/workers/src/quest/treus');
        const path: Array<[number, number]> = [[2794, 4457], [2794, 4455], [2791, 4455], [2785, 4453],
            [2790, 4454], [2791, 4455], [2794, 4455], [2794, 4457], [2796, 4457]];
        expect(treusWaypoints(2794, 4457, path)).toEqual([[2796, 4457]]);
        expect(treusWaypoints(2794, 4455, path)).toEqual([[2794, 4457], [2796, 4457]]);
        expect(treusWaypoints(2796, 4457, path)).toEqual([]);
        expect(treusWaypoints(2795, 4457, path)).toEqual(path);
    });

    test('Treus reserves the door run and cannot restart at 43 HP with no food', async () => {
        const { beyondTreusDoor, treusReserve } = await import('../../packages/workers/src/quest/treus');
        expect(treusReserve(43, [], true).leave).toBe(true);
        expect(treusReserve(43, [], false).leave).toBe(true);
        const remaining = [{ id: 385, count: 3 }];
        expect(treusReserve(45, remaining, true).leave).toBe(true);
        expect(treusReserve(45, remaining, false).leave).toBe(false);
        expect(treusReserve(60, [{ id: 385, count: 5 }], true).leave).toBe(false);
        // The fight goes on with one swordfish and one salmon at 55 hitpoints. The walk to the door costs 40 at most.
        expect(treusReserve(55, [{ id: 373, count: 1 }, { id: 329, count: 1 }], false).leave).toBe(false);
        expect(treusReserve(50, [{ id: 329, count: 1 }], false).leave).toBe(true);
        expect(beyondTreusDoor(2807, 4453)).toBe(false);
        expect(beyondTreusDoor(2808, 4453)).toBe(true);
    });

    test('mine interaction follows a long walk, releases a stalled target and stops at the first effect', async () => {
        const { followMineTarget } = await import('../../packages/workers/src/quest/treus');
        for (const [lastMove, effect, expected] of [[43, 44, 44], [13, 99, 15], [0, 99, 2], [3, 1, 1], [99, 99, 48]] as const) {
            let tick = 0;
            await followMineTarget({
                pos: () => ({ worldX: 2780, worldZ: 4506 + Math.min(tick, lastMove) }),
                waitTicks: async (n: number) => { tick += n; },
            }, () => tick === effect);
            expect(tick).toBe(expected);
        }
    });

    test('mine lift queues one walk from the valve and releases the click on arrival or interruption', async () => {
        const { approachMineLift } = await import('../../packages/workers/src/quest/treus');
        for (const mode of ['arrival', 'stalled', 'rejected', 'elsewhere']) {
            let tick = 0;
            const clicks: number[][] = [];
            await approachMineLift({
                pos: () => mode === 'elsewhere' ? { worldX: 2807, worldZ: 4493 }
                    : tick >= 28 ? { worldX: 2803, worldZ: 4495 }
                    : { worldX: 2807 - (mode === 'stalled' ? 0 : tick), worldZ: 4496 },
                waitTicks: async n => { tick += n; },
            }, async (x, z) => {
                clicks.push([x, z]);
                return { success: mode !== 'rejected' };
            });
            expect(clicks, mode).toEqual(mode === 'elsewhere' ? [] : [[2807, 4493]]);
            expect(tick, mode).toBe(mode === 'arrival' ? 28 : mode === 'stalled' ? 2 : 0);
        }
    });

    test('mine landing delays are limited to the cart and flooded lift tiles', async () => {
        const { mineLandingTicks } = await import('../../packages/workers/src/quest/treus');
        expect(mineLandingTicks(3444, 3236)).toBe(3);
        expect(mineLandingTicks(3443, 3236)).toBe(0);
        expect(mineLandingTicks(2725, 4452)).toBe(1);
        expect(mineLandingTicks(2725, 4456)).toBe(0);
    });

    test('Treus requires the journal reward instruction when the kill page is missed', async () => {
        const { treusDefeated } = await import('../../packages/workers/src/quest/treus');
        expect(treusDefeated('@str@I found a key in the lower levels. I had to fight a powerful|@str@ghost who tried to prevent me from taking it.|@dbl@I should now find where to use this @dre@key@dbl@.|')).toBe(true);
        expect(treusDefeated('@dbl@Now I can continue my @dre@search@dbl@ for the @dre@crystals@dbl@.|')).toBe(false);
        expect(treusDefeated('I found a key in the lower levels.')).toBeUndefined();
        expect(treusDefeated('')).toBeUndefined();
    });

    test('Haunted Mine cart runs keep a moving path and retry only before the deadline', async () => {
        const { runMineLane } = await import('../../packages/workers/src/quest/treus');
        for (const [path, expected, arrived] of [
            [[0], [], true],
            [[8, 6, 4, 2, 1, 0], [0], true],
            [[8, 6, 6, 4, 2, 0], [0], true],
            [[8, 6, 6, 6, 4, 2, 0], [0, 3], true],
            [[8, 8, 8, 8, 8], [0, 2], false],
        ] as const) {
            const sends: number[] = [];
            let i = 0;
            const ok = await runMineLane({
                pos: () => ({ worldX: 2726, worldZ: 4496 + path[i]! }),
                waitTicks: async n => { i += n; },
            }, async () => sends.push(i), 2726, 4496, path.length - 1);
            expect(ok).toBe(arrived);
            expect(sends).toEqual([...expected]);
            expect(i).toBe(path.length - 1);
        }
    });

    test('Haunted Mine cuts on arrival in the same step, unless the reward is already observed', async () => {
        const { cutMineCrystal } = await import('../../packages/workers/src/quest/treus');
        for (const start of ['visible', 'approach', 'done on arrival', 'missing', 'complete']) {
            let visible = start === 'visible', complete = start === 'complete';
            const actions: string[] = [];
            await cutMineCrystal(
                () => visible ? { id: 4928 } : undefined,
                async () => {
                    actions.push('walk');
                    visible = start !== 'missing';
                    complete = start === 'done on arrival';
                },
                () => complete,
                c => actions.push('cut ' + c.id),
            );
            expect(actions, start).toEqual(start === 'complete' ? [] : start === 'visible' ? ['cut 4928']
                : start === 'approach' ? ['walk', 'cut 4928'] : ['walk']);
        }
    });

    test('Haunted Mine makes room before taking the key and cutting the shard', () => {
        const src = readFileSync(join(import.meta.dir, 'quest-hauntedmine.ts'), 'utf8');
        expect(src).toMatch(/await makeRewardSpace\(\);\s+await takeTreusRewardKey\(/);
        expect(src).toMatch(/await makeRewardSpace\(\);\s+const crystal =/);
        expect(src).toContain("if (q.inv().length >= 28) await q.fail('no room for mine reward')");
    });

    test('Chompy uses a partial bait load when the pack fills', () => {
        const src = readFileSync(join(import.meta.dir, 'quest-chompybird.ts'), 'utf8');
        expect(src).toMatch(/while \(q.cnt\(ITEM.toad\) < 3\)[^}]*if \(q.inv\(\).length >= 28\) \{\s+if \(q.has\(ITEM.toad\)\) return;/);
    });

    test('the storeroom route accounts for the guard moving before the next landing check', async () => {
        const { storeroomLanding } = await import('../../packages/workers/src/quest/eadgar-store');
        const here = { x: 2853, z: 10094 };
        const path = [10093, 10092, 10091, 10090].map(z => ({ x: here.x, z }));
        const east = { id: 1142, x: 2850, z: 10092, dx: 1, dz: 0 };
        expect(storeroomLanding(here, path, [])).toEqual(path[1]);
        expect(storeroomLanding(here, path, [east])).toEqual(path[0]);
        expect(storeroomLanding(path[0]!, path.slice(1), [{ ...east, x: 2851 }])).toEqual(path[2]);
    });

    test('Crest ignores adjacent idle spiders and attackers of other players after the single combat lock', async () => {
        const { findAttackerNpc } = await import('../../packages/core/src/prayer-guard');
        const npc = { name: 'Poison spider', distance: 1, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
        const nearbyNpcs = [
            { ...npc, index: 1, targetIndex: -1 },
            { ...npc, index: 2, targetIndex: 32770 },
            { ...npc, name: 'Chronozon', index: 3, targetIndex: 32769 },
            { ...npc, distance: 4, index: 4, targetIndex: 32769 },
        ];
        expect(findAttackerNpc({ nearbyNpcs }, 32769, 3)?.index).toBe(4);
        nearbyNpcs[3]!.targetIndex = -1;
        expect(findAttackerNpc({ nearbyNpcs }, 32769, 3)).toBeNull();
        const crestSrc = readFileSync(join(import.meta.dir, 'quest-crest.ts'), 'utf8');
        expect(crestSrc).toContain('findAttackerNpc(');
        // Reserve 1 law rune on the Jolly Boar -> Edgeville trapdoor leg so varrock teleport 2 fires out of Chronozon's dungeon,
        // and finish at Avan without the 162t Al Kharid -> Ardougne North Bank detour ahead of Lumbridge Rune Mysteries.
        expect(crestSrc).toContain("q.travel('to trapdoor', { x: TRAPDOOR.x, z: TRAPDOOR.z + 1, tol: 1 }, { reserve: new Map([[563, 1 + lostPieces().length]]) })");
        expect(crestSrc).not.toContain("'to ardougne bank'");
        expect(crestSrc).not.toContain("'crest end camelot'");
    });

    test('an interrupted temple repair wakes before the wall timeout without resetting a running repair', async () => {
        const { actionInterrupted } = await import('./quest-lib');
        const stopped = actionInterrupted(0, 2);
        for (let tick = 1; tick < 14; tick++) expect(stopped(tick, true)).toBe(false);
        expect(stopped(14, false)).toBe(false);
        expect(stopped(14, false)).toBe(false);
        expect(stopped(15, false)).toBe(true);
    });

    test('the goutweed click cannot cancel the walk from two tiles east', () => {
        const src = readFileSync(join(import.meta.dir, 'quest-eadgar.ts'), 'utf8');
        expect(src).toMatch(/if \(x\(\) === crateTile.x && z\(\) === crateTile.z\) \{\s*await q.opLoc\(loc\(CRATE\), 1\)/);
        expect(src.match(/q.opLoc\(loc\(CRATE\)/g)).toHaveLength(1);
    });

    test('Vampire Slayer and the on-foot Grail route hand off on the Manor exterior, clear of the moving door', () => {
        const src = readFileSync(join(import.meta.dir, 'quest-lib.ts'), 'utf8');
        expect(src).toMatch(/step\('manor east door'.*\(\) => near\(3123, 3361, 0\)/);
        for (const quest of ['vampire','grail']) {
            expect(readFileSync(join(import.meta.dir, `quest-${quest}.ts`), 'utf8')).toContain('await q.exitManor()');
        }
    });

    test('Shilo accepts a one-item debit with spare rope or candles in the pack', () => {
        const src = readFileSync(join(import.meta.dir, 'quest-zombiequeen.ts'), 'utf8');
        expect(src).toContain("for (const label of ['candle', 'rope'] as const)");
        expect(src).toContain('() => q.cnt(id) === before - 1');
    });

    test('Cairn waits past the first two tiles of the four-tile forced climb', () => {
        const src = readFileSync(join(import.meta.dir, 'quest-zombiequeen.ts'), 'utf8');
        expect(src).toContain('x() === 2791 || msgSince(/fall and hurt/i, t0 + 1)');
    });

    test('quest-mm glide requires glidermap (802) open and waydar island does not collide with glider dialogue', async () => {
        const { componentId } = await import('../../packages/core/src/logout');
        expect(componentId('glidermap')).toBe(802);
        expect(componentId('inter_199')).toBe(11104);
        const mmSource = readFileSync(join(import.meta.dir, 'quest-mm.ts'), 'utf8');
        const glideMatch = mmSource.match(/const glide = async[\s\S]*?\n    \};/);
        expect(glideMatch).not.toBeNull();
        expect(glideMatch![0]).toContain("() => isMain('glidermap')");
        expect(glideMatch![0]).not.toContain('() => !q.dialogOpen()');
        expect(mmSource).not.toContain('did our glider survive|of course');
        expect(mmSource).toContain("q.sawText(/did our glider survive/i)");
    });

    test('quest-viking holds verified Rev 289 burst plans for all deterministic Fremennik Trials talks', () => {
        const vk = plans['quest-viking'];
        expect(vk).toBeDefined();
        const expectedLengths: Record<string, number> = {
            'brundt start': 19,
            'manni start': 13,
            'manni start in chain': 14,
            'sigli start': 23,
            'sigli start in chain': 24,
            'swensen start': 15,
            'swensen start in chain': 16,
            'thorvald start': 23,
            'thorvald start in chain': 24,
            'olaf start': 11,
            'lalli 1': 11,
            'askeladden rock': 14,
            'sigmund start': 18,
            'm sailor': 10,
            'm olaf': 10,
            'm yrsa': 8,
            'm brundt': 12,
            'm sigli': 11,
            'm skulgrimen': 13,
            'm fisherman': 9,
            'm swensen': 13,
            'm peer': 9,
            'm thorvald': 13,
            'm manni': 13,
            'm thora': 20,
            'm askeladden': 10,
            'm thora cocktail': 6,
            'm manni token': 8,
            'm thorvald note': 7,
            'm peer forecast': 6,
            'm swensen map': 8,
            'm fisherman fish': 3,
            'm skulgrimen string': 4,
            'm sigli map': 4,
            'm brundt note': 4,
            'm yrsa boots': 4,
            'm olaf song': 5,
            'm sailor flower': 3,
            'sigmund vote': 3,
            'lalli fleece': 6,
            'salesman keg': 36,
            'sigli vote': 2,
            'sigli vote in chain': 3,
            'peer start': 34,
            'brundt end': 4,
        };
        expect(Object.keys(vk!).length).toBe(Object.keys(expectedLengths).length);
        for (const [label, len] of Object.entries(expectedLengths)) {
            expect(vk![label]).toHaveLength(len);
        }
        // manni contest has multi-tick p_delay sequences and stays unbursted.
        expect(vk!['manni contest']).toBeUndefined();
        // Verify choice indices for multi-option dialogs against quest_viking RS2 scripts.
        expect(vk!['brundt start']![1]).toBe(2484);
        expect(vk!['brundt start']![5]).toBe(2461);
        expect(vk!['brundt start']![15]).toBe(2461);
        expect(vk!['lalli 1']![7]).toBe(2471);
        // Brundt and Swensen open with a greeting page before the merchant p_choice2.
        expect(vk!['m brundt']!.slice(0, 2)).toEqual(['R', 2461]);
        expect(vk!['m brundt note']!.slice(0, 2)).toEqual(['R', 2461]);
        expect(vk!['m swensen']!.slice(0, 2)).toEqual(['R', 2461]);
        expect(vk!['m swensen map']!.slice(0, 2)).toEqual(['R', 2461]);
        // Peer has p_choice3 while both thorvald and sigmund are active, then p_choice2 at peer start.
        expect(vk!['m peer']![0]).toBe(2471);
        expect(vk!['m peer forecast']![0]).toBe(2471);
        expect(vk!['peer start']![0]).toBe(2461);
        expect(vk!['peer start']![17]).toBe(2461);
        expect(vk!['peer start']![31]).toBe(2461);
        // Poison salesman opens with p_choice2("Murder Mystery", "Fremennik Trials") -> 2462, then "Yes" -> 2461.
        expect(vk!['salesman keg']![0]).toBe(2462);
        expect(vk!['salesman keg']![34]).toBe(2461);
    });

    test('quest-itwatchtower holds verified Rev 289 plans for Watchtower dialogs and choices', () => {
        const wt = plans['quest-itwatchtower'];
        expect(wt).toBeDefined();
        const expectedLengths: Record<string, number> = {
            'wizard start': 25,
            'nail bush': 1,
            'wizard nails': 25,
            'og key': 8,
            'og key again': 4,
            'grew 1': 9,
            "toban's cave": 1,
            'toban 1': 10,
            'bones on toban': 4,
            "toban's chest": 1,
            'og gold': 4,
            'grew tooth': 5,
            'relic part': 3,
            'relic part final': 6,
            'relic on guard': 3,
            'battlement 1': 6,
            'battlement 2': 3,
            'chasm jump': 7,
            'death rune on guard': 2,
            'jump back': 1,
            'cave5': 17,
            'cave4': 4,
            'cave3': 4,
            'cave2': 4,
            'cave1': 4,
            'gold guard 1': 4,
            'gold guard 2': 3,
            'nightshade on guard': 1,
            'wizard potion': 5,
            'potion on wizard': 2,
            'wizard crystals': 5,
            'read scroll': 2,
        };
        expect(Object.keys(wt!).length).toBe(Object.keys(expectedLengths).length);
        for (const [label, len] of Object.entries(expectedLengths)) {
            expect(wt![label]).toHaveLength(len);
        }
        // Verify multi-option choice components against quest_itwatchtower RS2 scripts.
        // watchtower_wizard.rs2:187 wraps onto 5 lines (2 ~chatnpc pages), so choice 2 is at index 10 and choice 3 at 17.
        expect(wt!['wizard start']![1]).toBe(2461);
        expect(wt!['wizard start']![10]).toBe(2461);
        expect(wt!['wizard start']![17]).toBe(2471);
        expect(wt!['wizard nails']![9]).toBe(2461);
        expect(wt!['wizard nails']![17]).toBe(2461);
        expect(wt!['og key']![1]).toBe(2461);
        expect(wt!['og key again']![1]).toBe(2473);
        expect(wt!['grew 1']![3]).toBe(2461);
        expect(wt!['toban 1']![1]).toBe(2461);
        expect(wt!['toban 1']![6]).toBe(2461);
        expect(wt!['battlement 1']![1]).toBe(2461);
        expect(wt!['chasm jump']![3]).toBe(2461);
        expect(wt!['cave5']![9]).toBe(2462);
        expect(wt!['cave4']).toEqual(['R', 2494, 'R', 'R']);
        expect(wt!['cave3']).toEqual(['R', 2495, 'R', 'R']);
        expect(wt!['cave2']).toEqual(['R', 2496, 'R', 'R']);
        expect(wt!['cave1']).toEqual(['R', 2497, 'R', 'R']);
    });

    test('quest-zombiequeen talk-plans match RS2 Mosol, Trufitus, and Ah Za Rhoon/Cairn choices', () => {
        const plans = JSON.parse(readFileSync(join(import.meta.dir, 'talk-plans.json'), 'utf8')) as Record<string, Record<string, (string | number)[]>>;
        const zq = plans['quest-zombiequeen'];
        expect(zq).toBeDefined();
        const expectedLengths: Record<string, number> = {
            mosol: 20,
            trufitus: 18,
            fissure: 2,
            'rubble down': 2,
            book: 3,
            'read tattered': 2,
            gallows: 5,
            sacks: 1,
            'read crumpled': 2,
            'rubble up': 2,
            falls: 2,
            crawl: 2,
            dolmen: 4,
        };
        expect(Object.keys(zq!).length).toBe(Object.keys(expectedLengths).length);
        for (const [label, len] of Object.entries(expectedLengths)) {
            expect(zq![label]).toHaveLength(len);
        }
        // Mosol Rei (mosol_rei.rs2:25-107): multi4(1), multi3(1), multi3(1), multi5(4), multi3(2).
        expect([zq!.mosol![2], zq!.mosol![5], zq!.mosol![8], zq!.mosol![13], zq!.mosol![16]]).toEqual([2482, 2471, 2471, 2497, 2472]);
        // Trufitus (trufitus.rs2:87-89, 545-549, 500-504, 527-539): multi2(2), multi2(1), multi4(3), choice2(1).
        expect([zq!.trufitus![2], zq!.trufitus![6], zq!.trufitus![10], zq!.trufitus![14]]).toEqual([2462, 2461, 2484, 2461]);
        expect(zq!.gallows![1]).toBe(2462);
        expect(zq!.crawl).toEqual(['R', 2461]);
    });
});

test('Monkey Madness holds Protect from Missiles on the whole walk from the jungle edge to the ravine archers', () => {
    const src = readFileSync(join(import.meta.dir, 'quest-mm.ts'), 'utf8');
    const knockout = src.slice(src.indexOf('const knockout = async'), src.indexOf('no knockout`'));
    const hold = knockout.indexOf('q.protectPrayer(PFMISS)');
    expect(hold).toBeGreaterThan(knockout.indexOf('to jungle edge`'));
    expect(hold).toBeLessThan(knockout.indexOf('to ravine`'));
    expect(knockout.indexOf('ravinePfm?.release()')).toBeGreaterThan(knockout.indexOf('to ravine`'));
});

test('the Treus fight goes round a cart parked on the crossing of the z 4456 track (live HaggisBTW)', async () => {
    const { treusTrackCross } = await import('../../packages/workers/src/quest/treus');
    const cart = [{ x: 2794, z: 4456 }], away = [{ x: 2792, z: 4456 }, { x: 2793, z: 4453 }];
    expect(treusTrackCross(away, true)).toEqual([[2791, 4455], [2794, 4455], [2794, 4457]]);
    expect(treusTrackCross(cart, true)).toEqual([[2791, 4455], [2793, 4457], [2794, 4457]]);
    expect(treusTrackCross(cart, false)).toEqual([[2794, 4457], [2793, 4457], [2791, 4455]]);
    // A walk that did not arrive takes the other way next.
    expect(treusTrackCross(cart, true, true)).toEqual(treusTrackCross(away, true));
    expect(treusTrackCross(away, true, true)).toEqual(treusTrackCross(cart, true));
    for (const npcs of [cart, away]) expect(treusTrackCross(npcs, true).some(([, z]) => z === 4456)).toBe(false);
});
