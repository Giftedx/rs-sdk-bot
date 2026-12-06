import { describe, expect, test } from 'bun:test';
import type { PracticeSave } from '../../packages/core/src/player-save';
import { checkAereckStart, checkFreshGhost } from './ironman-ghost-proof';
import { IRONMAN_GHOST_FRESH, ROUTES } from './route-cases';

const entry: PracticeSave = {
    version: 10,
    position: { x: 3222, z: 3222, level: 0 },
    skills: Array.from({ length: 21 }, (_, index) =>
        ({ index, level: index === 3 ? 10 : 1, xp: index === 3 ? 980 : 0, rawExperience: index === 3 ? 9800 : 0 })),
    vars: {},
    inventories: {
        93: [{ id: 315, count: 1, slot: 0 }, { id: 2309, count: 1, slot: 1 }],
        95: [{ id: 995, count: 25, slot: 0 }],
    },
};
const exit = () => {
    const save = structuredClone(entry);
    save.vars = { 107: 5, 101: 1 };
    save.position = { x: 3249, z: 3192, level: 0 };
    save.skills[3]!.level = 9;
    save.skills[5] = { index: 5, level: 47, rawExperience: 281250, xp: 28125 };
    save.inventories[94] = [{ id: 552, count: 1, slot: 2 }];
    save.inventories[93]!.shift();
    return save;
};
const log = [
    'QUEST_TELEPORT_WALK {"label":"lumbridge teleport","ok":true}',
    'RESULT ok qp=1 xp=prayer=28125 hpMin=7 eats=1 died=false milestones=1,2,3,4,5 jumps=357:3110,9561->3104,3162,0',
    'LOGOUT logged-out',
].join('\n');

describe('fresh Ghost route', () => {
    test('loads the Ghost proof on a separate exact-save chain', () => {
        expect(ROUTES[IRONMAN_GHOST_FRESH.name]).toBe(IRONMAN_GHOST_FRESH);
        expect(IRONMAN_GHOST_FRESH.start).toBe('new-account');
        expect(IRONMAN_GHOST_FRESH.segments.map(segment => segment.id)).toEqual(['start', 'ghost']);
        expect(IRONMAN_GHOST_FRESH.segments[1]?.checkSaves).toBe(checkFreshGhost);
    });

    test('accepts an inherited save with one accounted starter meal', () => {
        expect(() => checkFreshGhost(entry, exit(), log)).not.toThrow();
    });

    test('accepts the fare float moving banked coins to the pack and rejects lost coins', () => {
        const floated = exit();
        floated.inventories[95] = [];
        floated.inventories[93]!.push({ id: 995, count: 25, slot: 1 });
        expect(() => checkFreshGhost(entry, floated, log)).not.toThrow();
        const spent = exit();
        spent.inventories[95] = [];
        spent.inventories[93]!.push({ id: 995, count: 15, slot: 1 });
        expect(() => checkFreshGhost(entry, spent, log)).toThrow('coins kept');
    });

    test('reuses the Sheep prefix and checks its saved outputs at the Ghost handoff', () => {
        const opening = ROUTES['ironman-three-quest-opening']!;
        const prefix = ROUTES['ironman-sweep1-prefix']!;
        expect(opening.segments.map(segment => segment.id)).toEqual(['start', 'aereck', 'cook', 'sheep', 'ghost']);
        expect([opening.segments[0], opening.segments[3]]).toEqual([prefix.segments[0], prefix.segments[2]]);
        expect(opening.segments[2]!.args).toEqual([...prefix.segments[1]!.args, 'COOK_ROUTE_URHNEY=1', 'COOK_ROUTE_WEST_FIRST=1']);
        const check = opening.segments[4]!.checkSaves!;

        const inherited = structuredClone(entry);
        inherited.vars = { 29: 2, 179: 22, 101: 2, 107: 2 };
        inherited.inventories[94] = [{ id: 552, count: 1, slot: 2 }];
        const completed = exit();
        completed.vars = { ...inherited.vars, ...completed.vars, 101: 3 };
        for (const save of [inherited, completed]) {
            save.skills[7] = { index: 7, rawExperience: 75000, xp: 7500, level: 30 };
            save.skills[12] = { index: 12, rawExperience: 52500, xp: 5250, level: 25 };
            save.inventories[93]!.push(...[24, 25, 26, 27].map(slot => ({ id: 1759, slot, count: 1 })));
        }
        expect(() => check(inherited, completed, log)).not.toThrow();
        const unstarted = structuredClone(inherited);
        unstarted.vars[107] = 1;
        expect(() => check(unstarted, completed, log)).toThrow('entry Ghost quest stage');
        const bare = structuredClone(inherited);
        delete bare.inventories[94];
        expect(() => check(bare, completed, log)).toThrow('entry worn amulet');
        const missingCrafting = structuredClone(inherited);
        missingCrafting.skills[12]!.rawExperience--;
        expect(() => check(missingCrafting, completed, log)).toThrow('Crafting XP');

        const guide = ROUTES['ironman-guide']!;
        const guideGhost = guide.segments.find(segment => segment.id === 'ghost')!;
        expect(guideGhost.args).toEqual(['--onion-first']);
        const withOnion = structuredClone(completed);
        withOnion.inventories[93]!.push({ id: 1957, count: 1, slot: 10 });
        const onionLog = `GHOST_ONION 12\n${log}`;
        expect(() => guideGhost.checkSaves!(inherited, withOnion, onionLog)).not.toThrow();
        expect(() => guideGhost.checkSaves!(inherited, completed, onionLog)).toThrow('one onion picked');
        expect(() => guideGhost.checkSaves!(inherited, withOnion, log)).toThrow('onion pick witness');
        expect(() => check(inherited, withOnion, log)).toThrow('inherited pack');

        completed.vars[179] = 0;
        expect(() => check(inherited, completed, log)).toThrow('Cook and Sheep exit flags');
    });

    test('Aereck checkpoint moves only the Ghost stage from 0 to 1', () => {
        const check = ROUTES['ironman-three-quest-opening']!.segments[1]!.checkSaves!;
        expect(check).toBe(checkAereckStart);
        const after = structuredClone(entry);
        after.vars = { 107: 1, 134: 40 };
        after.position = { x: 3244, z: 3207, level: 0 };
        const aereckLog = 'RESULT ok ironman-aereck xp=\nLOGOUT logged-out\n';
        expect(() => checkAereckStart(entry, after, aereckLog)).not.toThrow();
        expect(() => checkAereckStart(entry, after, '')).toThrow('Aereck result');
        const extraVar = structuredClone(after);
        extraVar.vars[29] = 1;
        expect(() => checkAereckStart(entry, extraVar, aereckLog)).toThrow('unrelated varps');
        // Special attack energy refills with time online (guide-order route seed 8: 0 -> 100 during Aereck).
        const refilled = structuredClone(after);
        refilled.vars[300] = 100;
        expect(() => checkAereckStart(entry, refilled, aereckLog)).not.toThrow();
        const amulet = structuredClone(after);
        amulet.inventories[93]!.push({ id: 552, count: 1, slot: 2 });
        expect(() => checkAereckStart(entry, amulet, aereckLog)).toThrow('no quest items');
        const started = structuredClone(entry);
        started.vars = { 107: 1 };
        expect(() => checkAereckStart(started, after, aereckLog)).toThrow('entry Ghost quest stage');
    });

    test('rejects a staged skull and an unexplained food gain', () => {
        const staged = structuredClone(entry);
        staged.inventories[95]!.push({ id: 553, count: 1, slot: 1 });
        expect(() => checkFreshGhost(staged, exit(), log)).toThrow('entry quest items');
        const extra = exit();
        extra.inventories[93]!.push({ id: 2309, count: 1, slot: 2 });
        expect(() => checkFreshGhost(entry, extra, log)).toThrow('starter food');
    });

    test('rejects missing route witnesses and the wrong reward', () => {
        expect(() => checkFreshGhost(entry, exit(), log.replace('3104,3162,0', '3221,3218,0'))).toThrow('tower ladder');
        expect(() => checkFreshGhost(entry, exit(), log.replace('milestones=1,2,3,4,5', 'milestones=4,5'))).toThrow('fresh quest sequence');
        expect(() => checkFreshGhost(entry, exit(), log.replace('LOGOUT logged-out', 'LOGOUT unconfirmed'))).toThrow('confirmed logout');
        const wrongReward = exit();
        wrongReward.skills[5]!.rawExperience--;
        expect(() => checkFreshGhost(entry, wrongReward, log)).toThrow('Prayer XP');
    });
});
