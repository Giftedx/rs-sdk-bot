import { expect, test } from 'bun:test';
import { assessQuestReadiness, resolveQuestScript } from '../src/quest/modes';
import { QUEST_RESUME, resumeStart } from '../src/quest/resume';
import { questDefinitions } from '../../core/src/quest-status';
import { castleStairs, crossLibraries } from '../src/quest/fenk';

test('the east library door is out of scan range from the marble bookcase until the gallery crossing', async () => {
    let x = 3542, z = 3557;
    const path: string[] = [];
    await crossLibraries({
        async openDoor(_, dx, dz) {
            expect(Math.max(Math.abs(x - dx), Math.abs(z - dz))).toBeLessThanOrEqual(15);
            path.push(`open ${dx},${dz}`);
        },
        async dash(_, dx, dz) {
            x = dx; z = dz;
            path.push(`walk ${x},${z}`);
        },
    });
    expect(path).toEqual(['open 3539,3554', 'walk 3555,3549', 'open 3558,3554']);
});

test('both castle stairs cross each closed door in order and come back through the lab passage', async () => {
    for (const east of [false, true]) {
        const path: string[] = [];
        let level = 0;
        const io = {
            async openDoor(_: string, x: number, z: number) { path.push(`${level}:${x},${z}`); },
            async climb(l: { id: number; x: number; z: number }, to: number) {
                path.push(`${level}:${l.x},${l.z}#${l.id}`);
                level = to;
            },
        };
        await castleStairs(io, true, east);
        await castleStairs(io, false, east);
        expect(path).toEqual(east ? [
            '0:3548,3551', '0:3552,3555', '0:3557,3555', '0:3559,3551#5206', '1:3558,3554',
            '1:3558,3554', '1:3559,3552#5207', '0:3557,3555', '0:3552,3555', '0:3548,3551',
        ] : [
            '0:3548,3551', '0:3545,3555', '0:3540,3555', '0:3537,3551#5206', '1:3539,3554',
            '1:3539,3554', '1:3537,3552#5207', '0:3540,3555', '0:3545,3555', '0:3548,3551',
        ]);
    }
});

const title = 'Creature of Fenkenstrain';
const entry = QUEST_RESUME.fenk!;

test('Fenkenstrain resolves the transmitted journal and requires both quests and the whole kit', () => {
    expect(questDefinitions().find(d => d.key === entry.key)?.name).toBe(title);
    expect(resolveQuestScript(title)).toBe('scripts/generated/quest-fenk.ts');
    const kit = { 552: 1, 952: 1, 995: 50, 1733: 1, 1734: 5, 1794: 3, 2355: 1 };
    const skills = { Crafting: 20, Thieving: 25 };
    const done = new Set(['The Restless Ghost', 'Priest in Peril']);
    expect(assessQuestReadiness('fenk', kit, done, skills).ready).toBe(true);
    expect(assessQuestReadiness('fenk', kit, new Set(), skills).blockers).toHaveLength(2);
    expect(assessQuestReadiness('fenk', kit, done, { Crafting: 19, Thieving: 24 }).blockers).toHaveLength(2);
    expect(assessQuestReadiness('fenk', { ...kit, 1794: 2, 552: 0 }, done, skills).missingItems).toEqual({ 1794: 1, 552: 1 });
});

test('Fenkenstrain reads all reachable journal checkpoints and skips spent materials', () => {
    for (const [stage, body] of [
        [0, 'I can start this quest by reading the signpost'],
        [1, 'I need to find these body parts for @dre@Fenkenstrain'],
        [2, 'I need to bring @dre@Fenkenstrain@dbl@ a @dre@needle@dbl@ and @dre@5 quantities'],
        [3, 'Fenkenstrain has ordered me to repair the lightning|conductor.'],
        [4, 'Fenkenstrain wants to talk to me.'],
        [5, 'me to go up the @dre@Tower@dbl@ to destroy it.'],
        [6, "I must find a way to stop Fenkenstrain's experiments."],
        [8, '@red@QUEST COMPLETE!'],
    ] as const) expect(entry.stage(body)).toBe(stage);
    expect(entry.stage('unknown')).toBeUndefined();
    expect(resumeStart(entry, title, 4)).toMatchObject({ kind: 'resume', spent: [952, 995, 1733, 1734, 1794, 2355] });
    expect(resumeStart(entry, title, 8).kind).toBe('refuse');
});
