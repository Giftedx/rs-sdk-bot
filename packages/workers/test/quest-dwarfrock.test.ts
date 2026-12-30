import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    CENTRE_FLAMES, CHAMBERS, COPPER_ROCKS, GOLD_ROCKS, ROCK, ROCK_ITEM as I, avatarPrayer, chamberAt, goldLeft, goldTrips, inRock, pagesLeft, pickaxeToBuy, rockCasts, rockRunes, rockState, rockStep, rockWord,
    schematicPresses, sheetOf, type PuzzleButton, type Sheet,
} from '../src/quest/dwarfrock';
import { groundSteps } from '../src/quest/tirannwn-walk';

const pack = (name: string) => new Map(readFileSync(join(import.meta.dir, `../../../vendor/rs-sdk/server/content/pack/${name}.pack`), 'utf8').split(/\r?\n/).filter(Boolean).map(l => l.split('=') as [string, string]).map(([id, n]) => [n, Number(id)]));
const held = (...ids: number[]) => (id: number): number => ids.filter(i => i === id).length;
const at = (stage: number, heard = false) => ({ stage, heard });

describe('Between a Rock', () => {
    test('the ids are those of the content', () => {
        const obj = pack('obj'), loc = pack('loc'), seq = pack('seq');
        const names: Record<keyof typeof I, string> = {
            coins: 'coins', mould: 'ammo_mould', hammer: 'hammer', ore: 'gold_ore', bar: 'gold_bar', runePickaxe: 'rune_pickaxe', helmet: 'dwarf_goldrock_helmet', book: 'dwarf_rock_book', page1: 'dwarf_rock_page1',
            page2: 'dwarf_rock_page2', page3: 'dwarf_rock_page3', pages: 'dwarf_rock_pagex3', base: 'dwarf_rock_base_schematic', part1: 'dwarf_rock_schematic1', part2: 'dwarf_rock_schematic2', part3: 'dwarf_rock_schematic3',
            assembled: 'dwarf_rock_schematic_assembled', ball: 'dwarf_rock_cannonball_gold',
        };
        for (const [key, name] of Object.entries(names)) expect([key, obj.get(name)]).toEqual([key, I[key as keyof typeof I]]);
        expect(GOLD_ROCKS).toEqual(['dwarf_gold_mine', 'dwarf_gold_mine_r', 'dwarf_gold_mine_l', 'goldrock1', 'goldrock2'].map(n => loc.get(n)!));
        expect(COPPER_ROCKS).toEqual(['copperrock1', 'copperrock2'].map(n => loc.get(n)!));
        expect([...CENTRE_FLAMES, 5977, 5978]).toEqual(['centre_straight', 'centre_diagonal', 'straight', 'diagonal'].map(n => loc.get(`dwarf_firewall_${n}`)!));
        expect(sheetOf(2, { x: -40, y: 35, modelAnim: seq.get('dwarf_rock_schematic3_rot4')! })).toEqual({ across: 0, down: 15, turn: 3 });
    });

    test('the state word gives the stage and what Rolad said', () => {
        expect(rockState(rockWord(at(80, true)) | (1 << 31) | (3 << 27))).toEqual(at(80, true));
        expect(rockState(30 | (1 << 8))).toEqual(at(30));
    });

    test('each state has one next step', () => {
        const steps = ([
            [0], [10], [20], [30], [30, I.page2], [30, I.page1, I.page2], [30, I.page1, I.page2, I.page3], [30, I.pages], [40, I.book], [40], [50, I.book], [60], [60, I.ball], [70],
        ] as const).map(([stage, ...ids]) => rockStep(at(stage), held(...ids)));
        expect(steps).toEqual(['offer', 'engineer', 'scholar', 'cart', 'scorpion', 'rock', 'return pages', 'return pages', 'read', 'another book', 'tell', 'cast ball', 'fire ball', 'fire me']);
        expect(pagesLeft(held(I.page3))).toEqual({ scorpion: true, cart: true, rock: false });
    });

    test('after the ball the parts come in the order of the way, and a lost part is fetched again', () => {
        const parts = [I.part1, I.part2, I.base] as const, s = at(80, true);
        expect(rockStep(at(80), held())).toBe('part 1');
        expect(rockStep(at(80), held(I.part1))).toBe('part 2');
        expect(rockStep(at(80), held(I.part1, I.part2, I.book))).toBe('ask schematics');
        expect(rockStep(s, held(I.part1, I.part2, I.book))).toBe('tear');
        expect(rockStep(s, held(I.part1, I.part2))).toBe('another book');
        expect(rockStep(s, held(...parts))).toBe('helmet');
        expect(rockStep(s, held(...parts, I.helmet))).toBe('part 3');
        expect(rockStep(s, held(...parts, I.helmet, I.part3))).toBe('assemble');
        expect([rockStep(s, held(I.assembled, I.helmet)), rockStep(s, held(I.assembled))]).toEqual(['launch', 'helmet']);
        expect([rockStep(at(90), held(I.helmet)), rockStep(at(90), held()), rockStep(at(100), held()), rockStep(at(110), held())]).toEqual(['inside', 'helmet', 'reward', 'done']);
    });

    test('the quest uses four pieces of gold, and what is made or fired needs none', () => {
        expect([goldLeft(at(0), held()), goldLeft(at(50), held(I.ore, I.bar)), goldLeft(at(60), held(I.ball)), goldLeft(at(80), held(I.bar, I.bar)), goldLeft(at(80), held(I.helmet))]).toEqual([4, 2, 3, 1, 0]);
    });

    test('the trips to the vein end when they give no ore', async () => {
        let ore = 0, trips = 0;
        const give = (...gains: number[]) => { ore = 0; trips = 0; return () => { ore += gains[trips++] ?? 0; return Promise.resolve(); }; };
        // Another player can empty the vein for a while, so one trip without ore is no end.
        const now = give(1, 0, 0, 1, 1);
        expect([await goldTrips(() => ore < 3, () => ore, now), trips]).toEqual([true, 5]);
        const none = give(1);
        expect([await goldTrips(() => ore < 3, () => ore, none), trips]).toEqual([false, 4]);
        expect(await goldTrips(() => false, () => 0, () => Promise.reject(Error('no trip is due')))).toBe(true);
    });

    test('a missing mould is bought after the way off the north bank', () => {
        const script = readFileSync(join(import.meta.dir, '../../../scripts/generated/quest-dwarfrock.ts'), 'utf8');
        const cast = script.slice(script.indexOf("'cast ball': async"), script.indexOf("'fire ball': async"));
        expect(cast.indexOf('await toFalador()')).toBeGreaterThan(0);
        expect(cast.indexOf('await mould()')).toBeGreaterThan(cast.indexOf('await toFalador()'));
    });

    test('the runes pay for the casts that are left', () => {
        expect([0, 30, 50, 60, 70].map(stage => rockCasts(at(stage), held()))).toEqual([{ falador: 3, camelot: 5 }, { falador: 2, camelot: 5 }, { falador: 2, camelot: 5 }, { falador: 2, camelot: 4 }, { falador: 1, camelot: 3 }]);
        expect(rockRunes(at(0), held())).toEqual([[563, 8], [556, 34], [555, 3]]);
        expect(rockCasts(at(80), held(I.assembled, I.helmet))).toEqual({ falador: 0, camelot: 1 });
        expect(rockCasts(at(110), held())).toEqual({ falador: 0, camelot: 1 });
    });

    test('a faster pickaxe is bought only when the coins allow it and it saves two ticks a try', () => {
        expect([pickaxeToBuy(held(1265), 4_000), pickaxeToBuy(held(1265), 2_000), pickaxeToBuy(held(1265), 500)]).toEqual([1271, 1273, undefined]);
        expect([pickaxeToBuy(held(1275), 90_000), pickaxeToBuy(held(1273), 90_000), pickaxeToBuy(held(), 100)]).toEqual([undefined, undefined, 1265]);
    });

    test('from each landing the bot walks to its own wall of flame, and the ring behind it is no chamber', async () => {
        const can = await groundSteps();
        for (const c of CHAMBERS) {
            expect(chamberAt(can, c.landing)).toBe(c);
            const { stand, flame } = c, inward = { x: flame.id === 5978 ? 2357 : stand.x > flame.x ? flame.x - 1 : flame.x + 1, z: flame.id === 5978 ? 4973 : flame.z };
            expect([inRock(inward), chamberAt(can, inward)]).toEqual([true, undefined]);
        }
    });

    test('the prayer follows the avatar that came', () => {
        expect(['Magic', 'Ranging', 'Strength'].map(n => avatarPrayer(`Arzinian Avatar of ${n}`))).toEqual([12, 13, 14]);
    });

    /** dwarfrock_move_sheets: a press moves each selected sheet, and the edge stops it. */
    const play = (sheets: Sheet[], on: boolean[], row: PuzzleButton[]) => {
        const s = sheets.map(k => ({ ...k })), sel = [...on], edge = (n: number) => Math.max(0, Math.min(15, n));
        for (const b of row) {
            if (b.startsWith('f4_select')) { const i = Number(b.slice(-1)) - 1; sel[i] = !sel[i]; continue; }
            s.forEach((k, i) => {
                if (!sel[i]) return;
                if (b === 'dr_rotate_button') k.turn = (k.turn + 1) % 4;
                else if (b === 'dr_move_left' || b === 'dr_move_right') k.across = edge(k.across + (b === 'dr_move_right' ? 1 : -1));
                else k.down = edge(k.down + (b === 'dr_move_down' ? 1 : -1));
            });
        }
        return s;
    };

    test('the presses lay every draw of the sheets in place', () => {
        let seed = 7, total = 0, most = 0;
        const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
        for (let k = 0; k < 150; k++) {
            const sheets = [0, 1, 2].map(() => ({ across: rnd(16), down: rnd(16), turn: rnd(4) })), on = [k % 3 === 0, k % 2 === 0, k % 5 === 0];
            const row = schematicPresses(sheets, on);
            total += row.length;
            most = Math.max(most, row.length);
            expect(play(sheets, on, row)).toEqual([0, 1, 2].map(() => ({ across: 8, down: 8, turn: 0 })));
        }
        console.log(`presses: mean ${(total / 150).toFixed(1)}, most ${most}`);
        expect(schematicPresses([0, 1, 2].map(() => ({ across: 8, down: 8, turn: 0 })), [true, false, false])).toEqual([]);
        expect(most).toBeLessThan(50);
    });
});
