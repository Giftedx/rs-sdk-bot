import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

describe('Family Crest quest script', () => {
    test('wild gate checks both halves at z=9944 and requires crossing north to z>=9945', () => {
        // quest-crest.ts runs top-level openQuest(), so verify the source contract directly.
        const source = readFileSync('scripts/generated/quest-crest.ts', 'utf8');
        expect(source).toContain('const shutWildGate = () => q.findLoc((l: any) => (l.x === 3105 || l.x === 3106) && l.z === 9944');
        expect(source).toContain('/^open$/i');
        expect(source).toContain("await q.step('past wild gate', async () => {");
        expect(source).toContain('() => (q.pos()?.worldZ ?? 0) >= 9945, 8, 5');
        expect(source).not.toContain('(q.pos()?.worldZ ?? 0) >= 9944 || !q.shutAt(3105, 9944)');
    });

    test('asks Caleb and Avan again for the pieces that a death took, before the pieces are joined', () => {
        const source = readFileSync('scripts/generated/quest-crest.ts', 'utf8');
        for (const [label, file] of [['caleb piece', 'crest_caleb'], ['avan piece', 'crest_man']] as const) {
            const server = readFileSync(`vendor/rs-sdk/server/content/scripts/quests/quest_crest/scripts/${file}.rs2`, 'utf8');
            const options = [.../@multi2\([^)]*I have lost[^)]*\)/.exec(server)![0].matchAll(/"([^"]*)"/g)].map(m => m[1]!);
            const [, body, flags] = new RegExp(`q\\.talk\\('${label}', \\S+, \\[/((?:[^/])+)/(i)\\]`).exec(source)!;
            expect(options.filter(o => new RegExp(body!, flags).test(o))).toEqual([options[1]!]);
        }
        const join = source.indexOf("q.step('join crest'");
        expect(source.lastIndexOf('for (const lost of lostPieces()) await lost();', join)).toBeGreaterThan(source.indexOf("q.milestone('piece');"));
    });

    test('looks for the piece of Chronozon in each loop of the fight', () => {
        // A death can leave him with few hitpoints and with the blasts of that try, so a blast of the next try kills him. The
        // loot guard takes the piece for 90 ticks after the kill, and he comes back after 60.
        const source = readFileSync('scripts/generated/quest-crest.ts', 'utf8');
        const fight = source.slice(source.indexOf('const clearAttackers = '), source.indexOf("await q.step('take piece'"));
        const loops = fight.split('\n').flatMap((line, i, all) => (/for \(let [bt] = 0;/.test(line) ? [[line, ...all.slice(i + 1, i + 3)].join('\n')] : []));
        expect(loops).toHaveLength(4);
        for (const loop of loops) expect(loop).toContain('pieceOnGround()');
    });
});
