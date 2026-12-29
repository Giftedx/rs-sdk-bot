import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { atEctofuntus, bonesToTake, BUCKET, ECTO_BONES, ectoMove, ectoPlace, POT, SLIME, worshipsNeeded, type EctoPlace } from '../src/gather/ectofuntus';

const CONTENT = new URL('../../../vendor/rs-sdk/server/content/', import.meta.url);
const pack = (o: Record<number, number>) => (id: number) => o[id] ?? 0;
const DRAGON = 536, DRAGON_MEAL = 4261;

describe('the Ectofuntus', () => {
    test('the bones, the pots of bonemeal and the XP are those of the server', () => {
        const enums = readFileSync(new URL('scripts/areas/area_port_phasmatys/configs/port_phasmatys.enum', CONTENT), 'utf8');
        const names = new Map(readFileSync(new URL('pack/obj.pack', CONTENT), 'utf8').split('\n').map(l => l.trim().split('=') as [string, string]).map(([id, name]) => [name, Number(id)]));
        const values = (name: string) => new Map([...enums.split(`[${name}]`)[1]!.split('\n[')[0]!.matchAll(/^val=(\d+),(\S+)/gm)].map(m => [Number(m[1]), m[2]!]));
        const bones = values('ahoy_grinder_bones'), meals = values('ahoy_grinder_bonemeal'), xp = values('ahoy_worship_xp');
        for (const b of ECTO_BONES) {
            const key = [...bones].find(([, name]) => names.get(name) === b.bone)![0];
            expect([names.get(meals.get(key)!), Number(xp.get(key)) * 2.5]).toEqual([b.meal, b.xp]);
        }
        expect([names.get('pot_empty'), names.get('bucket_empty'), names.get('bucket_ectoplasm')]).toEqual([POT, BUCKET, SLIME]);
    });

    test('eight dragon bones: the fewest worships whose rest is buried', () => {
        // Prayer after Priest in Peril without the burial of 8 bones, less three picks of Legends' Quest (run 52378149396).
        expect([51_608, 46_208, 57_008].map(short => worshipsNeeded(short, pack({ [DRAGON]: 8 })))).toEqual([7, 6, 8]);
        expect(worshipsNeeded(60_000, pack({ [DRAGON]: 8 }))).toBe(8);
        expect(worshipsNeeded(0, pack({ [DRAGON]: 8 }))).toBe(0);
        // A pot of bonemeal cannot be buried.
        expect(worshipsNeeded(1_800, pack({ [DRAGON]: 1 }))).toBe(0);
        expect(worshipsNeeded(1_800, pack({ [DRAGON_MEAL]: 1 }))).toBe(1);
    });

    test('the bank gives the best bones, and no more than the XP and the pack take', () => {
        expect(bonesToTake(51_608, pack({ [DRAGON]: 12 }))).toEqual([{ id: DRAGON, amount: 8 }]);
        expect(bonesToTake(30_000, pack({ [DRAGON]: 12 }))).toEqual([{ id: DRAGON, amount: 6 }]);
        expect(bonesToTake(51_608, pack({ [DRAGON]: 5, 532: 30 }))).toEqual([{ id: DRAGON, amount: 5 }, { id: 532, amount: 4 }]);
        expect(bonesToTake(58_808, pack({ [DRAGON]: 12 }))).toEqual([{ id: DRAGON, amount: 9 }]);
        expect(bonesToTake(0, pack({ [DRAGON]: 12 }))).toEqual([]);
    });

    /** Plays the moves on a pack of `pots`, `buckets` and dragon bones, as the server does. */
    const play = (bones: number, pots: number, buckets: number, short: number) => {
        const p: Record<number, number> = { [DRAGON]: bones, [POT]: pots, [BUCKET]: buckets, [DRAGON_MEAL]: 0, [SLIME]: 0 };
        const log: string[] = [];
        let place: EctoPlace = 'ground';
        for (let i = 0; i < 200; i++) {
            const move = ectoMove(place, pack(p), short);
            if (move === 'done' || move === 'no-pot' || move === 'no-bucket') return { log, move, short, left: p[DRAGON]! };
            if (move === 'fill') { p[BUCKET]!--; p[SLIME]!++; }
            else if (move === 'grind') { p[POT]!--; p[DRAGON]!--; p[DRAGON_MEAL]!++; }
            else if (move === 'worship') { p[DRAGON_MEAL]!--; p[SLIME]!--; p[POT]!++; p[BUCKET]!++; short -= 7_200; }
            else if (move === 'bury') { p[DRAGON]!--; short -= 1_800; }
            else { place = move.slice(3) as EctoPlace; log.push(place); }
        }
        throw new Error('no end');
    };
    test('one way down and one way up with enough pots and buckets', () => {
        expect(play(8, 7, 8, 51_608)).toMatchObject({ log: ['cellar', 'ground', 'loft', 'ground'], move: 'done', left: 0, short: -592 });
    });
    test('short of pots goes up again, and short of buckets goes down again', () => {
        expect(play(8, 6, 8, 51_608)).toMatchObject({ log: ['cellar', 'ground', 'loft', 'ground', 'loft', 'ground'], move: 'done' });
        expect(play(8, 7, 6, 51_608)).toMatchObject({ log: ['cellar', 'ground', 'loft', 'ground', 'cellar', 'ground'], move: 'done' });
        expect(play(8, 0, 8, 51_608).move).toBe('no-pot');
        expect(play(8, 7, 0, 51_608).move).toBe('no-bucket');
    });
    test('the places of the temple', () => {
        expect(ectoPlace({ worldX: 3683, worldZ: 9888, level: 0 })).toBe('cellar');
        expect(ectoPlace({ worldX: 3669, worldZ: 9888, level: 3 })).toBe('cellar');
        expect(ectoPlace({ worldX: 3659, worldZ: 3524, level: 1 })).toBe('loft');
        expect(ectoPlace({ worldX: 3659, worldZ: 3517, level: 0 })).toBe('ground');
        expect([atEctofuntus({ worldX: 3683, worldZ: 9888 }), atEctofuntus({ worldX: 3512, worldZ: 3480 })]).toEqual([true, false]);
    });
});
