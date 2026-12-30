import { describe, expect, test } from 'bun:test';
import { QUEST_RESUME, resumeStart } from '../src/quest/resume';
import { passStep, passTakes, PASS_STEPS, type PassStep } from '../src/quest/upass-resume';
import { byStill, crossToTyrasCamp, legFrom, pitTop, REGICIDE_ITEM as I, regicideGathers, regicidePart, STILL_COAL, tirannwnArea, type RegicidePart, type TirannwnArea } from '../src/quest/regicide-place';

const tile = (x: number, z: number, level = 0) => ({ x, z, level });
const holding = (...ids: number[]) => (id: number) => ids.filter(i => i === id).length;
const LAWS = [I.law, I.law, I.law, I.law, I.law];
const KIT = [I.bow, I.arrow, I.arrow, I.tinderbox, I.rope, I.spade, I.limestone, I.pestle, I.pot, I.wool, I.wool, I.wool, I.wool, ...LAWS];
const SOUTH_BANK = tile(2655, 3283), CASTLE = tile(2573, 3298), WEST_ARDOUGNE = tile(2500, 3310);

describe('a crossing of the finished pass', () => {
    // The landing tile of each obstacle (quest-regicide.ts pass) starts the next step.
    const landings: [ReturnType<typeof tile>, PassStep][] = [
        [tile(2494, 9716), 'slide 1'], [tile(2477, 9721), 'slide 2'], [tile(2466, 9723), 'slide 3'], [tile(2459, 9720), 'bridge'],
        [tile(2447, 9722), 'bridge'], [tile(2442, 9716), 'swing'], [tile(2462, 9699), 'swing'], [tile(2466, 9699), 'slide 4'],
        [tile(2491, 9690), 'slide 5'], [tile(2481, 9679), 'grid'], [tile(2472, 9677), 'grid'], [tile(2396, 9559), 'grid'],
        [tile(2464, 9677), 'well'], [tile(2433, 9676), 'well'], [tile(2423, 9660), 'cell'], [tile(2371, 9645), 'cell'],
        [tile(2392, 9646), 'ledge'], [tile(2374, 9638), 'cage 1'], [tile(2381, 9619), 'cage 2'], [tile(2404, 9620), 'pipe'],
        [tile(2390, 9605), 'unicorn'], [tile(2371, 9666), 'skull'], [tile(2370, 9718), 'skull'], [tile(2173, 4725, 1), 'north'],
        [tile(2336, 9794), 'north'], [tile(2125, 4686, 1), 'temple 1'], [tile(2162, 4662, 1), 'temple 2'], [tile(2161, 4653, 1), 'temple'],
        [tile(2010, 4712, 1), 'voyage'], [tile(2343, 9622), 'exit'],
    ];
    test('goes on at the step of the area where the account stands', () => {
        for (const [t, step] of landings) expect([t, passStep(t)]).toEqual([t, step]);
        for (const t of [CASTLE, WEST_ARDOUGNE, tile(2312, 3216), tile(3222, 3218)]) expect([t, passStep(t)]).toEqual([t, undefined]);
    });
    test('takes the steps from there on', () => {
        expect(PASS_STEPS.filter(step => passTakes('voyage', step))).toEqual(['voyage', 'exit']);
        expect(passTakes('city', 'exit')).toBe(true);
        expect(passTakes('grid', 'swing')).toBe(false);
    });
});

describe('a leg through Tirannwn', () => {
    test('the crossings divide the walk areas', () => {
        const areas: [ReturnType<typeof tile>, TirannwnArea][] = [
            [tile(2312, 3216), 'exit'], [tile(2267, 3205), 'exit'], [tile(2267, 3201), 'idris'], [tile(2238, 3181), 'idris'],
            [tile(2234, 3181), 'tracker'], [tile(2257, 3150), 'tracker'], [tile(2263, 3128), 'tracker'], [tile(2209, 3201), 'tracker'],
            [tile(2209, 3205), 'log east'], [tile(2189, 3223), 'log east'], [tile(2202, 3237), 'log east'], [tile(2196, 3237), 'iorwerth'],
            [tile(2205, 3252), 'iorwerth'], [tile(2237, 3149), 'gap 1'], [tile(2234, 3149), 'gap 2'], [tile(2231, 3149), 'old camp'],
            [tile(2220, 3152), 'old camp'], [tile(2220, 3155), 'wire'], [tile(2217, 3160), 'wire'], [tile(2217, 3163), 'gap 3'],
            [tile(2217, 3166), 'gap 4'], [tile(2217, 3169), 'catapult'], [tile(2183, 3184), 'catapult'], [tile(2188, 3168), 'tyras camp'],
        ];
        for (const [t, area] of areas) expect([t, tirannwnArea(t)]).toEqual([t, area]);
        for (const t of [CASTLE, tile(2494, 9716), tile(2267, 3201, 1)]) expect(tirannwnArea(t)).toBeUndefined();
    });
    test('a pit counts for the side of its hand hold', () => {
        expect(pitTop(tile(2354, 9657))).toEqual(tile(2267, 3205));
        expect([tile(2354, 9656), tile(2355, 9657), tile(2313, 9656), tile(2314, 9657)].map(tirannwnArea)).toEqual(['idris', 'exit', 'tracker', 'log east']);
        expect(pitTop(tile(2374, 9644))).toBeUndefined();
    });
    const LEG = '2298,3209 2284,3212 J:2267,3204:2267,3205>2267,3201 2257,3186 2238,3181 P:2235,3181:2238,3181>2234,3181 2221,3184';
    test('goes on at the next waypoint, crossing or not', () => {
        // Not started: the whole leg. Between two waypoints: the later one. At the edge of an area: its crossing.
        expect(legFrom(LEG, tile(2312, 3216))).toBe(LEG);
        expect(legFrom(LEG, tile(2290, 3211))).toBe(LEG.slice(LEG.indexOf('2284')));
        expect(legFrom(LEG, tile(2270, 3206))).toBe(LEG.slice(LEG.indexOf('J:')));
        expect(legFrom(LEG, tile(2267, 3201))).toBe(LEG.slice(LEG.indexOf('2257')));
        expect(legFrom(LEG, tile(2262, 3193))).toBe(LEG.slice(LEG.indexOf('2257')));
        expect(legFrom(LEG, tile(2245, 3183))).toBe(LEG.slice(LEG.indexOf('2238,3181 P')));
        expect(legFrom(LEG, tile(2234, 3181))).toBe('2221,3184');
    });
    test('has nothing left past its last crossing, and does not take a tile outside its areas', () => {
        expect(legFrom(LEG.slice(0, LEG.indexOf(' 2221')), tile(2221, 3184))).toBe('');
        expect(legFrom(LEG, tile(2205, 3252))).toBeUndefined();
        expect(legFrom(LEG, CASTLE)).toBeUndefined();
    });
});

describe('Regicide goes on where the account stands', () => {
    const expectPart = (stage: number, t: ReturnType<typeof tile>, held: (id: number) => number, part: RegicidePart | undefined) =>
        expect([stage, t, regicidePart(stage, t, held)]).toEqual([stage, t, part]);

    test('with the kit in Ardougne it walks on to the pass, at the bank or without the kit it stages again', () => {
        for (const stage of [1, 2]) {
            for (const t of [CASTLE, tile(2577, 3292, 1), WEST_ARDOUGNE]) expectPart(stage, t, holding(...KIT), 'castle');
            expectPart(stage, SOUTH_BANK, holding(...KIT), undefined);
            for (const lost of [I.spade, I.rope, I.limestone, I.law]) expectPart(stage, CASTLE, holding(...KIT.filter(id => id !== lost)), undefined);
        }
        expectPart(3, CASTLE, holding(...KIT), undefined);
    });
    test('in the pass it goes on when it holds what the rest of the crossing takes', () => {
        expectPart(2, tile(2442, 9716), holding(...KIT), 'pass 1');
        expectPart(4, tile(2392, 9646), holding(I.spade), 'pass 1');
        expectPart(2, tile(2447, 9722), holding(I.bow, I.tinderbox, I.lit, I.rope, I.spade), 'pass 1');
        expectPart(2, tile(2447, 9722), holding(I.bow, I.tinderbox, I.rope, I.spade), undefined);
        expectPart(2, tile(2462, 9699), holding(I.spade), undefined);
        expectPart(2, tile(2423, 9660), holding(), undefined);
        expectPart(2, tile(2129, 4732, 1), holding(), 'pass 1');
        // The messenger comes before the first crossing.
        expectPart(1, tile(2442, 9716), holding(...KIT), undefined);
    });
    test('in Tirannwn it goes on in the areas that the stage still has to walk', () => {
        const rows: [number, ReturnType<typeof tile>, boolean][] = [
            [2, tile(2266, 3198), true], [2, tile(2205, 3252), false], [3, tile(2234, 3181), true], [4, tile(2203, 3233), true],
            [5, tile(2212, 3195), true], [6, tile(2241, 3151), true], [6, tile(2205, 3252), false], [7, tile(2241, 3151), true],
            [8, tile(2263, 3128), true], [8, tile(2231, 3149), true], [9, tile(2220, 3155), true], [9, tile(2257, 3150), false],
            [10, tile(2188, 3168), true], [10, tile(2234, 3149), true], [10, tile(2196, 3237), true], [10, tile(2312, 3216), false],
        ];
        for (const [stage, t, on] of rows) expectPart(stage, t, holding(), on ? 'tirannwn 1' : undefined);
        // Falador, after the logout spell of an earlier stop.
        expectPart(10, tile(2964, 3378), holding(I.tar, I.sulphurDust, I.cloth), undefined);
    });
    test('a still that a logout emptied sends the run to the prep for new coal', () => {
        const left = [I.limeDust, I.tar, I.barrel, I.sulphurDust, I.cloth, I.rabbit], coal = (n: number) => Array.from({ length: n }, () => I.coal);
        expectPart(11, tile(2927, 3211), holding(...left, ...coal(1)), undefined);
        expectPart(11, tile(2927, 3211), holding(...left, ...coal(STILL_COAL)), 'falador');
        expectPart(11, tile(2927, 3211), holding(...left.filter(id => id !== I.barrel)), 'falador');
    });
    test('at stage 11 the parts of the bomb go to the still and the bomb goes back to the catapult', () => {
        const parts = [I.limestone, I.pestle, I.pot, I.tar, I.sulphurDust, I.cloth], bomb = [I.fused, I.rabbit];
        for (const t of [tile(2205, 3252), tile(2189, 3223), tile(2964, 3378), tile(2927, 3211)]) expectPart(11, t, holding(...parts), 'falador');
        expect(byStill(tile(2927, 3211))).toBe(true);
        for (const lost of [I.tar, I.sulphurDust, I.cloth, I.pestle]) expectPart(11, tile(2927, 3211), holding(...parts.filter(id => id !== lost)), undefined);
        for (const made of [[I.limeDust, I.naphtha, I.sulphurDust, I.cloth], [I.mixQ, I.sulphurDust, I.cloth], [I.lid, I.cloth], [I.fused]]) {
            expectPart(11, tile(2927, 3211), holding(...made), 'falador');
        }
        const kit = [I.bow, I.unlit, I.tinderbox, I.rope, I.spade];
        expectPart(11, tile(2622, 3296), holding(...bomb, ...kit), 'pass 2');
        expectPart(11, tile(2577, 3292, 1), holding(...bomb, ...kit), undefined);
        expectPart(11, tile(2622, 3296), holding(...bomb), undefined);
        expectPart(11, tile(2374, 9638), holding(...bomb), 'pass 2');
        expectPart(11, tile(2312, 3216), holding(...bomb), 'tirannwn 2');
        // The lazy guard by the catapult takes the rabbit.
        expectPart(11, tile(2183, 3184), holding(I.fused), 'tirannwn 2');
        expectPart(11, tile(2217, 3166), holding(I.fused), undefined);
    });
    test('at stage 11 a lost part of the bomb sends the run through the pass for it', () => {
        const raw = [I.tar, I.sulphurDust, I.cloth, I.rabbit];
        expect(regicideGathers(11, holding(...raw))).toBe(false);
        expect(regicideGathers(11, holding(I.fused, I.rawRabbit))).toBe(false);
        for (const lost of raw) expect(regicideGathers(11, holding(...raw.filter(id => id !== lost)))).toBe(true);
        expect(regicideGathers(11, holding(I.fused))).toBe(true);
        for (const stage of [0, 1, 10, 12, 13]) expect(regicideGathers(stage, holding())).toBe(false);
        // A stop on that crossing goes on there with the kit of the parts, and stages again without it.
        expectPart(11, tile(2442, 9716), holding(...KIT), 'pass 1');
        for (const lost of [I.rope, I.limestone, I.wool]) expectPart(11, tile(2442, 9716), holding(...KIT.filter(id => id !== lost)), undefined);
        // The kit of the start holds what the furnace, the still and the loom take.
        expect(resumeStart(QUEST_RESUME.regicide!, 'Regicide', 11, { here: tile(2655, 3283), held: holding() })).toMatchObject({ kind: 'resume', spent: [I.summons] });
    });
    test('after the catapult it walks to Iorwerth, to Arianwyn or to King Lathas', () => {
        expectPart(12, tile(2183, 3185), holding(), 'home');
        expectPart(12, tile(2205, 3252), holding(), 'home');
        expectPart(12, tile(2374, 9638), holding(), 'pass 2');
        expectPart(12, CASTLE, holding(), undefined);
        expectPart(13, tile(2205, 3252), holding(I.message), 'home');
        expectPart(13, tile(2661, 3301), holding(I.message), 'home');
        expectPart(13, tile(2661, 3301), holding(), undefined);
        expectPart(14, CASTLE, holding(), 'home');
        expectPart(14, tile(2577, 3292, 1), holding(), 'home');
        expectPart(14, tile(3222, 3218), holding(), undefined);
    });
    test('the sweep hands over in place, with no bank pass', () => {
        const r = QUEST_RESUME.regicide!;
        const at = (stage: number, here: ReturnType<typeof tile>, held: (id: number) => number) => resumeStart(r, 'Regicide', stage, { here, held });
        expect(at(4, tile(2203, 3233), holding())).toEqual({ kind: 'resume', from: r.from!(4)!, spent: [], held: [], extra: [], inPlace: true });
        expect(at(2, CASTLE, holding(...KIT))).toMatchObject({ kind: 'resume', from: r.from!(2)!, inPlace: true });
        const again = at(4, SOUTH_BANK, holding());
        expect(again).toMatchObject({ kind: 'resume', from: r.from!(4)! });
        expect(again).not.toHaveProperty('inPlace');
    });
});

// Hosted run 52807128577, regicide@38 seed 8: the guard of the old camp left after 500 ticks, the script took him for dead, and
// four clicks on the crossing at 2188,3171 only called the camp guard.
test('the crossing of the Tyras camp fights the guard that the server calls below stage 9', async () => {
    const server = (stage: number, leaves = 0) => {
        const seen: string[] = [];
        let inside = false;
        return { seen, io: {
            cross: async () => { seen.push('cross'); inside = stage >= 9; },
            inside: () => inside,
            fight: async () => { seen.push('fight'); if (leaves-- <= 0) stage = 9; },
        } };
    };
    const dead = server(9), left = server(8), twice = server(8, 1), never = server(8, 99);
    expect([await crossToTyrasCamp(dead.io), dead.seen]).toEqual([true, ['cross']]);
    expect([await crossToTyrasCamp(left.io), left.seen]).toEqual([true, ['cross', 'fight', 'cross']]);
    expect([await crossToTyrasCamp(twice.io), twice.seen.length]).toEqual([true, 5]);
    expect([await crossToTyrasCamp(never.io), never.seen.filter(a => a === 'fight').length]).toEqual([false, 3]);
});
