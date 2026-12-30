import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
    AHOY, AHOY_ITEM as I, ahoyJournalStage, ahoyKit, ahoyMove, ahoyNeeds, ahoyResumeInPlace, ahoyState, BOAT, dyeKit, dyesLeft, FLAG_DYE, freeTile, gameCoins, inPhasmatys, mixedDyes, runeDraw, runeDrawPlan, tokenLoad, tokensReserved, tokensWanted,
    worshipsWanted, type AhoyState,
} from '../src/quest/ahoy';

const CONTENT = new URL('../../../vendor/rs-sdk/server/content/', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, CONTENT), 'utf8');
const pack = (...ids: (number | [number, number])[]) => {
    const m = new Map<number, number>();
    for (const i of ids) { const [id, n] = typeof i === 'number' ? [i, 1] : i; m.set(id, (m.get(id) ?? 0) + n); }
    return (id: number) => m.get(id) ?? 0;
};
const none = pack();
const at = (o: Partial<AhoyState>): AhoyState => ({ ...ahoyState(0, 0), ...o });
const TEMPLE = { x: 3654, z: 3519 }, TOWN = { x: 3680, z: 3495 }, ISLAND = { x: 3791, z: 3560 };

describe('Ghosts Ahoy', () => {
    test('the state reads the bits of quest_ghostsahoy.varbit', () => {
        const varbits = new Map([...read('scripts/quests/quest_ghostsahoy/configs/quest_ghostsahoy.varbit').replaceAll('\r', '')
            .matchAll(/\[(\w+)\]\nbasevar=(\w+)\nstartbit=(\d+)\nendbit=(\d+)/g)].map(m => [m[1]!, { base: m[2]!, from: Number(m[3]) }]));
        const words = (values: Record<string, number>) => {
            const w: Record<string, number> = {};
            for (const [name, value] of Object.entries(values)) { const v = varbits.get(name)!; w[v.base] = ((w[v.base] ?? 0) | (value << v.from)) >>> 0; }
            return w;
        };
        const w = words({
            ahoy_ectotokens_to_collect: 35, ahoy_given_robes: 1, ahoy_signaturecounter: 31, ahoy_subquest_nettletea: 3, ahoy_subquest_bow: 8,
            ahoy_templedoor_unlocked: 1, ahoy_subquest_toyboat: 2, ahoy_killed_lobster: 1, ahoy_questvar: 8,
            ahoy_flag_top_actual: 6, ahoy_flag_bottom_actual: 1, ahoy_flag_skull_actual: 4, ahoy_flag_top: 2, ahoy_flag_bottom: 1, ahoy_flag_skull: 5,
        });
        expect(ahoyState(w.ahoy_varbits_1!, w.ahoy_varbits_2!)).toEqual({
            tokensWaiting: 35, given: { manual: false, robes: true, book: false }, signatures: 31, tea: 3, bow: 8, doorUnlocked: true, boat: 2, lobsterKilled: true,
            stage: 8, wreck: [6, 1, 4], own: [2, 1, 5],
        });
        const r = words({ runedraw_runes_picked: 0b1000000101, runedraw_next_slot_right: 1, runedraw_next_slot_left: 2, runedraw_score_left: 45, runedraw_score_right: 3, runedraw_gameover: 1 });
        expect(runeDraw(r.runedraw_varp_1!, r.runedraw_varp_2!)).toEqual({ picked: 0b1000000101, hisDraws: 1, myDraws: 2, mine: 45, his: 3, over: true });
    });

    test('the items are those of the server', () => {
        const id = new Map(read('pack/obj.pack').split('\n').map(l => l.trim().split('=')).map(([n, name]) => [name!, Number(n)]));
        const names: Record<keyof typeof I, string> = {
            coins: 'coins', amulet: 'amulet_of_ghostspeak', amuletEnchanted: 'amulet_of_ghostspeak_enchanted', tokens: 'ectotoken',
            bowlWater: 'bowl_water', nettles: 'nettles_picked', nettleWater: 'bowl_nettlewater', tea: 'bowl_nettletea', teaMilky: 'bowl_nettletea_milky',
            milk: 'bucket_milk', cup: 'chinacup_empty', cupTea: 'chinacup_of_nettletea', cupMilky: 'chinacup_of_nettletea_milky',
            gloves: 'leather_gloves', logs: 'logs', tinderbox: 'tinderbox', silk: 'silk', needle: 'needle', thread: 'thread', knife: 'knife',
            boat: 'ahoy_toy_boat', boatFlag: 'ahoy_toy_boat_repaired', red: 'reddye', yellow: 'yellowdye', blue: 'bluedye', orange: 'orangedye',
            green: 'greendye', purple: 'purpledye', chestKey: 'ahoy_chest_key', scrap1: 'ahoy_map_scrap_1', scrap2: 'ahoy_map_scrap_2', scrap3: 'ahoy_map_scrap_3',
            map: 'ahoy_map_complete', spade: 'spade', book: 'ahoy_book_of_haricanto', bow: 'oak_longbow', bowSigned: 'oak_longbow_signed',
            manual: 'ahoy_translation_manual', sheet: 'ahoy_bedsheet', sheetGreen: 'ahoy_bedsheetgreen', slime: 'bucket_ectoplasm', bucket: 'bucket_empty',
            petition: 'ahoy_petition', boneKey: 'ahoy_bone_key', robes: 'ahoy_robes_of_necrovarus', ectophial: 'ectophial',
        };
        for (const [key, name] of Object.entries(names)) expect([name, id.get(name)]).toEqual([name, I[key as keyof typeof I]]);
    });

    test('the dyes of the flag: each colour before the start, the exact ones after it', () => {
        const total = (m: Map<number, number>) => Object.fromEntries(m);
        expect(total(dyeKit(at({}), none))).toEqual({ [I.red]: 3, [I.yellow]: 3, [I.blue]: 3 });
        const s = at({ stage: AHOY.started, wreck: [0, 4, 6] });
        expect(total(dyeKit(s, none))).toEqual({ [I.red]: 1, [I.yellow]: 2, [I.blue]: 1 });
        expect(total(dyeKit(s, pack(I.orange)))).toEqual({ [I.yellow]: 1, [I.blue]: 1 });
        // A bank stop keeps the mixed dyes that the kit then leaves out, and no more than the flag takes.
        expect(mixedDyes(s, pack(I.orange))).toEqual([{ id: I.orange, amount: 1 }]);
        expect(mixedDyes(at({ stage: AHOY.started, wreck: [4, 4, 1] }), id => id === I.orange || id === I.green ? 3 : 0)).toEqual([{ id: I.orange, amount: 2 }]);
        expect(mixedDyes(at({ stage: AHOY.started, wreck: [0, 4, 6], boat: BOAT.swapped }), pack(I.orange))).toEqual([]);
        // A colour of an earlier game counts only when the boat has its flag.
        const half = at({ stage: AHOY.gather, wreck: [0, 4, 6], own: [0, 4, 2] });
        expect(dyesLeft(half, false).map(p => p.part)).toEqual([1, 2]);
        expect(dyesLeft(half, true)).toEqual([{ part: 2, colour: 6 }]);
        const source = read('scripts/skill_crafting/scripts/dye_cape/dye_cape.rs2'), name: Record<number, string> = { [I.red]: 'reddye', [I.yellow]: 'yellowdye', [I.blue]: 'bluedye', [I.orange]: 'orangedye', [I.green]: 'greendye', [I.purple]: 'purpledye' };
        for (const { dye, mix } of Object.values(FLAG_DYE)) if (mix)
            expect(source.split(`[opheldu,${name[mix[0]]}]`)[1]!.split('\n[')[0]).toContain(`case ${name[mix[1]]} : @craft_dyes(${name[dye]});`);
    });

    test('the tokens: three tolls, the boat and the signatures', () => {
        expect(tokensReserved(at({}), none, false)).toBe(31);
        expect(tokensWanted(at({}), none, false)).toBe(40);
        expect(worshipsWanted(at({}), none, false)).toBe(8);
        expect(worshipsWanted(at({ tokensWaiting: 35 }), pack([I.tokens, 5]), false)).toBe(0);
        // In the town with the book: only signatures are left, and nothing is held back.
        const s = at({ stage: AHOY.gather, signatures: 8, bow: 8 });
        expect(tokensReserved(s, pack(I.book, I.manual), true)).toBe(0);
        expect(tokensWanted(s, pack(I.book, I.manual), true)).toBe(3);
        expect(tokensWanted(at({ stage: AHOY.commanded }), none, false)).toBe(0);
    });

    test('the kit follows the work that is left', () => {
        const keys = (s: AhoyState, held = none) => [...new Set(ahoyKit(s, held).map(n => n.key))].join(' ');
        expect(keys(at({}))).toBe('amulet bowl gloves logs tinderbox milk flag dye spade bow coins');
        expect(ahoyKit(at({}), none).reduce((n, k) => n + (k.id === I.coins ? 1 : k.count), 0)).toBeLessThanOrEqual(23);
        const s = at({ stage: AHOY.gather, wreck: [1, 0, 0] });
        expect(keys(s, pack(I.amulet))).toBe('flag dye spade bow coins bucket');
        expect(keys(s, pack(I.amulet, I.boatFlag, I.slime))).toBe('dye spade bow coins');
        expect(keys({ ...s, boat: 2, bow: 7 }, pack(I.amulet, I.bowSigned, I.sheetGreen))).toBe('spade');
        expect(keys(at({ stage: AHOY.gather, given: { manual: true, robes: true, book: true } }), pack(I.amulet))).toBe('');
        expect(keys(at({ stage: AHOY.commanded }), pack(I.amulet))).toBe('');
    });

    test('the errands from the start to the end', () => {
        const moves: string[] = [];
        const see = (o: Partial<AhoyState>, held: (id: number) => number, where = TEMPLE) => { const m = ahoyMove(at(o), held, where); moves.push(m); return m; };
        see({}, none); see({ stage: 1 }, none); see({ stage: 2 }, none, TOWN); see({ stage: 3 }, none); see({ stage: 3 }, pack(I.teaMilky));
        const g: Partial<AhoyState> = { stage: 4, wreck: [1, 0, 2] };
        see(g, none); see({ ...g, boat: 1 }, pack(I.boat)); see({ ...g, boat: 1 }, pack(I.boatFlag));
        see({ ...g, boat: 1, own: [1, 0, 2] }, pack(I.boatFlag)); see({ ...g, boat: 1, own: [1, 0, 2] }, pack(I.boatFlag, I.scrap2));
        see({ ...g, boat: 2 }, pack(I.scrap2, I.chestKey)); see({ ...g, boat: 3 }, pack(I.scrap2, I.scrap1)); see({ ...g, boat: 3 }, pack(I.scrap2, I.scrap1, I.scrap3));
        const b = { ...g, boat: 3 };
        see(b, pack(I.map)); see(b, pack(I.map, I.slime)); see({ ...b, signatures: 1 }, pack(I.map, I.slime, I.petition), TOWN);
        const p = [I.map, I.petition];
        see({ ...b, signatures: 1, bow: 1 }, pack(...p, I.slime), TOWN); see({ ...b, signatures: 1, bow: 1 }, pack(...p, I.slime, I.sheet), TOWN);
        see({ ...b, signatures: 1, bow: 1 }, pack(...p, I.sheetGreen), TOWN); see({ ...b, signatures: 1, bow: 7 }, pack(...p, I.sheetGreen, I.bowSigned), TOWN);
        const m = { ...b, bow: 8 }, q = [I.petition, I.sheetGreen, I.manual];
        see({ ...m, signatures: 1 }, pack(...q, I.map), TOWN); see({ ...m, signatures: 1 }, pack(...q, I.map), ISLAND); see({ ...m, signatures: 1 }, pack(...q, I.map, I.book), ISLAND);
        see({ ...m, signatures: 5 }, pack(...q, I.book), TOWN); see({ ...m, signatures: 11 }, pack(...q, I.book), TOWN);
        see({ ...m, signatures: 31 }, pack(I.manual, I.book)); see({ ...m, signatures: 31 }, pack(I.manual, I.book, I.boneKey));
        see({ ...m, signatures: 31, doorUnlocked: true }, pack(I.manual, I.book)); see({ ...m, signatures: 31, doorUnlocked: true }, pack(I.manual, I.book, I.robes));
        see({ stage: 5 }, none); see({ stage: 6 }, pack(I.amuletEnchanted)); see({ stage: 6 }, pack(I.amulet)); see({ stage: 7 }, none); see({ stage: 8 }, none);
        expect(moves).toEqual([
            'velorina', 'necrovarus', 'velorina', 'tea', 'crone', 'crone-boat', 'flag', 'flag', 'lobster', 'old-man', 'captain', 'rocks', 'join',
            'slime', 'petition', 'ak-haranu', 'sheet', 'dip', 'robin', 'ak-haranu', 'island', 'dig', 'sail-back', 'signatures', 'key', 'key', 'door', 'coffin', 'crone',
            'crone', 'necrovarus', 'crone', 'velorina', 'done',
        ]);
    });

    test('the worships of a trip keep to one way down to the pool while the tolls and the boat are paid', () => {
        const start = at({});
        expect(worshipsWanted(start, none, false)).toBe(8);
        // Seven worships give the 31 tokens of three tolls and the boat, and one bucket is for the bedsheet.
        expect(tokenLoad(start, none, 9, true)).toEqual({ worships: 8, shop: false });
        expect(tokenLoad(start, none, 8, true)).toEqual({ worships: 7, shop: false });
        expect(tokenLoad(start, none, 6, true, 2)).toEqual({ worships: 7, shop: true });
        expect(tokenLoad(start, none, 6, true)).toEqual({ worships: 8, shop: false });
        // The worships of an earlier row wait with the disciples.
        expect(tokenLoad(at({ tokensWaiting: 40 }), none, 1, true)).toEqual({ worships: 0, shop: false });
    });

    test('the fire for the tea burns on the nearest tile without a nettle', () => {
        const nettles = [[3529, 3491], [3530, 3491], [3528, 3491], [3529, 3490], [3528, 3490], [3529, 3492]].map(([x, z]) => ({ x: x!, z: z! }));
        const at = freeTile({ x: 3529, z: 3491 }, nettles)!;
        expect(nettles).not.toContainEqual(at);
        expect(Math.max(Math.abs(at.x - 3529), Math.abs(at.z - 3491))).toBe(1);
        expect(freeTile({ x: 1, z: 1 }, [])).toEqual({ x: 1, z: 1 });
    });

    test('the kit pays six games for each win that the bow still needs', () => {
        expect([at({}), at({ bow: 5 }), at({ bow: 8 })].map(s => ahoyKit(s, none).find(n => n.id === I.coins)?.count ?? 0)).toEqual([600, 150, 0]);
        expect(gameCoins(at({}))).toBe(600);
        // A pack with the coins of 16 games starts no trip.
        expect([399, 400, 450].map(n => ahoyKit(at({}), pack([I.coins, n])).find(k => k.id === I.coins)?.count)).toEqual([600, undefined, undefined]);
        expect([0, 450, 5_000].map(n => ahoyNeeds(new Map(), undefined, [{ id: I.coins, count: n }]).get(I.coins))).toEqual([400, 450, 600]);
    });

    test('the need of the sweep: the kit of the state, the finds, and no amulet that the account owns', () => {
        const base = new Map([[I.red, 3], [I.silk, 1], [I.coins, 400], [385, 2]]);
        const fresh = ahoyNeeds(base, undefined, [{ id: I.amulet, count: 1 }]);
        expect([fresh.get(I.red), fresh.get(I.spade), fresh.get(385), fresh.has(I.amulet)]).toEqual([3, 1, 2, false]);
        expect(ahoyNeeds(base, undefined, []).get(I.amulet)).toBe(1);
        const vars = Array(410).fill(0) as number[];
        vars[408] = (4 << 28) | (3 << 24) | (8 << 19) | (31 << 10);
        const late = ahoyNeeds(base, vars, [{ id: I.book, count: 1 }, { id: I.manual, count: 1 }, { id: I.amulet, count: 1 }]);
        expect([...late].sort((a, b) => a[0] - b[0])).toEqual([[385, 2], [I.book, 1], [I.manual, 1]]);
    });

    test('a resume in the town waits for the kit until the crone has her tea', () => {
        const town = { x: 3677, z: 3508, level: 0 };
        expect([ahoyResumeInPlace(3, town, none), ahoyResumeInPlace(3, town, pack(I.silk)), ahoyResumeInPlace(4, town, none)]).toEqual([undefined, 3, 4]);
        expect(ahoyResumeInPlace(4, { x: 3222, z: 3218, level: 0 }, none)).toBeUndefined();
    });

    test('the journal names the stage by its last finished line', () => {
        const text = read('scripts/quests/quest_ghostsahoy/scripts/ahoy_journal.rs2').split('[proc,ahoy_journal_text]')[1]!.split('[proc,')[0]!;
        const lines = [...text.matchAll(/(?:append\(\$x, |= )"(@str@[^"]+)"/g)].map(m => m[1]!);
        expect(ahoyJournalStage('@dbl@To start this quest I need to speak to @dre@Velorina@dbl@,')).toBe(0);
        // The line of stage 4 comes before the list of the items, and each other line is one stage.
        for (let n = 1; n <= 7; n++) expect(ahoyJournalStage(lines.slice(0, n).join('|'))).toBe(n);
    });

    test('the town lies inside the two barriers, and the house of Velorina north of their line', () => {
        expect([{ x: 3659, z: 3507 }, { x: 3678, z: 3510 }, { x: 3703, z: 3487 }, { x: 3689, z: 3465 }].map(inPhasmatys)).toEqual([true, true, true, true]);
        expect([{ x: 3659, z: 3509 }, { x: 3651, z: 3485 }, { x: 3654, z: 3519 }, ISLAND].map(inPhasmatys)).toEqual([false, false, false, false]);
    });

    test('Rune-Draw: the plan wins about every second game and holds on a good lead', () => {
        const plan = runeDrawPlan();
        expect(plan.winChance).toBeGreaterThan(0.45);
        expect(plan.move(0, 0, 0)).toBe('draw');
        // Three runes left with the Death rune, and he needs more than one of them.
        expect(plan.move(0b0111111000, 39, 0)).toBe('hold');
        // Only the Death rune is left: a draw loses, and a hold never ends.
        expect(plan.move(0b0111111111, 25, 20)).toBe('close');
        // Behind, a hold is not allowed.
        for (const [mine, his] of [[3, 9], [1, 11]] as const) expect(plan.move((1 << (mine - 1)) | (1 << (his > 9 ? 1 : 8)), mine, his)).not.toBe('hold');
    });
});
