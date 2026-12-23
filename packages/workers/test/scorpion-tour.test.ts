// The stop order of Scorpion Catcher with the Barcrawl (packages/workers/src/quest/barcrawl.ts SCORPION_TOUR).
import { expect, test } from 'bun:test';
import { BARCRAWL_BAR_KEYS, SCORPION_CASTS, SCORPION_TOUR, castRunes, scorpionTourReady } from '../src/quest/barcrawl';
import { QUEST_RESUME, SCORPION_CAGE_EMPTY, SCORPION_SEERS, resumeStart } from '../src/quest/resume';
import { stageQuestTeleRunes } from '../src/quest/sweep-plan';
import { planTakesSpiritTree } from '../src/quest/sweep-travel';

// The router's leg costs in tiles (packages/core/src/trip.ts planTrip; Magic 67, Tree Gnome Village and The Grand Tree
// complete), from the row's stop to each stop of STOPS. `mon` and `tav` are the monastery and the Taverley ladder.
const STOPS = ['T', 'seer', 'O', 'blurberry', 'risingsun', 'rustyanchor', 'zambo', 'deadman', 'flyinghorse', 'dragoninn', 'bluemoon', 'jollyboar', 'foresters', 'tav', 'mon'];
const LEGS: Record<string, number[]> = {
    T: [1, 121, 321, 313, 468, 490, 370, 276, 182, 406, 485, 451, 138, 373, 496],
    seer: [121, 1, 284, 307, 464, 570, 450, 356, 199, 471, 479, 447, 31, 367, 515],
    O: [320, 283, 1, 411, 643, 698, 578, 484, 274, 562, 553, 498, 296, 583, 543],
    blurberry: [311, 305, 416, 1, 312, 351, 470, 392, 181, 307, 238, 206, 324, 215, 288],
    risingsun: [492, 486, 704, 331, 1, 185, 272, 418, 436, 524, 300, 413, 505, 147, 160],
    rustyanchor: [481, 561, 699, 349, 185, 1, 140, 286, 463, 563, 318, 426, 578, 223, 258],
    zambo: [363, 443, 581, 470, 274, 142, 1, 168, 345, 507, 439, 547, 460, 292, 372],
    deadman: [269, 349, 487, 399, 420, 288, 168, 1, 251, 413, 540, 485, 366, 438, 518],
    flyinghorse: [181, 198, 274, 222, 364, 448, 342, 248, 1, 289, 326, 271, 212, 354, 316],
    dragoninn: [103, 220, 420, 309, 183, 267, 336, 375, 252, 1, 413, 358, 237, 173, 328],
    bluemoon: [493, 529, 602, 295, 300, 318, 437, 542, 331, 419, 1, 179, 543, 376, 254],
    jollyboar: [438, 474, 547, 289, 413, 426, 545, 487, 276, 364, 179, 1, 488, 461, 300],
    foresters: [137, 30, 296, 325, 482, 586, 466, 372, 212, 484, 497, 465, 1, 385, 528],
    tav: [372, 366, 584, 211, 102, 223, 290, 436, 349, 475, 376, 351, 385, 1, 224],
    mon: [472, 508, 581, 323, 160, 258, 370, 516, 310, 398, 254, 300, 522, 224, 1],
};
const LANDINGS: Record<string, number[]> = {
    'magic:falador_teleport': [484, 478, 696, 323, 14, 174, 261, 407, 428, 516, 292, 405, 497, 139, 152],
    'magic:varrock_teleport': [459, 495, 568, 308, 276, 294, 413, 508, 297, 385, 44, 145, 509, 352, 230],
    'magic:camelot_teleport': [120, 59, 336, 248, 405, 528, 449, 355, 246, 486, 420, 388, 77, 308, 493],
    'magic:lumbridge_teleport': [400, 394, 528, 155, 353, 225, 344, 490, 293, 419, 213, 295, 413, 304, 354],
};
const CAST = 12; // A cast in tiles: 6 ticks at 2 tiles a tick.
const CAVE_EXIT = 300; // The walk out from scorpion A in tiles: about 150 ticks.

// Each visit in order after Thormac: its place, and the teleport that leads to it.
type Visit = { at: string; id: string; teleport?: string };
const tourVisits: Visit[] = [
    { at: 'O', id: 'card' },
    ...SCORPION_TOUR.map((s): Visit => ({ at: s.bar ?? (s.visit === 'monastery' ? 'mon' : 'seer'), id: s.bar ?? s.visit!, teleport: s.teleport })),
    { at: 'O', id: 'b' },
    { at: 'tav', id: 'a', teleport: 'magic:falador_teleport' },
    { at: 'T', id: 'end', teleport: 'magic:camelot_teleport' },
];
const walk = (from: string, to: string) => LEGS[from]![STOPS.indexOf(to)]! + (from === 'tav' ? CAVE_EXIT : 0);
const cast = (comp: string, to: string) => CAST + LANDINGS[comp]![STOPS.indexOf(to)]!;

// The cheapest order with at most `laws` casts under the server's order rules (quest_scorpcatcher.rs2, outpost_gate.rs2).
function cheapest(laws: number): number {
    const ids = tourVisits.map((v) => v.id), n = ids.length, bit = (id: string) => 1 << ids.indexOf(id);
    const bars = BARCRAWL_BAR_KEYS.reduce((m, b) => m | bit(b), 0);
    const before = ids.map((id) => id === 'b' ? bars | bit('card') : id === 'a' ? bit('seer')
        : id === 'end' ? bit('a') | bit('b') | bit('monastery') : bars & bit(id) ? bit('card') : 0);
    const K = laws + 1, best = new Float64Array((1 << n) * n * K).fill(Infinity);
    const byCast = tourVisits.map((v) => Math.min(...Object.keys(LANDINGS).map((t) => cast(t, v.at))));
    const step = (cost: number, from: string, done: number, l: number) => {
        for (let j = 0; j < n; j++) {
            if (done >> j & 1 || (before[j]! & done) !== before[j]) continue;
            const at = ((done | 1 << j) * n + j) * K;
            best[at + l] = Math.min(best[at + l]!, cost + walk(from, tourVisits[j]!.at));
            if (l < laws) best[at + l + 1] = Math.min(best[at + l + 1]!, cost + byCast[j]!);
        }
    };
    step(0, 'T', 0, 0);
    for (let done = 1; done < 1 << n; done++) for (let i = 0; i < n; i++) if (done >> i & 1) for (let l = 0; l < K; l++) {
        const cost = best[(done * n + i) * K + l]!;
        if (cost < Infinity) step(cost, tourVisits[i]!.at, done, l);
    }
    const last = (((1 << n) - 1) * n + ids.indexOf('end')) * K;
    return Math.min(...best.slice(last, last + K));
}

test('the tour is the cheapest order for seven law runes', () => {
    let at = 'T', cost = 0;
    for (const v of tourVisits) {
        cost += v.teleport ? cast(v.teleport, v.at) : walk(at, v.at);
        at = v.at;
    }
    expect(tourVisits.filter((v) => v.teleport).length).toBe(7);
    expect(cost).toBe(cheapest(7));
});

test('the tour signs each bar once and takes each visit once, the Seer before scorpion A', () => {
    expect(SCORPION_TOUR.flatMap((s) => s.bar ?? []).sort()).toEqual([...BARCRAWL_BAR_KEYS].sort());
    expect(SCORPION_TOUR.flatMap((s) => s.visit ?? [])).toEqual(['monastery', 'seer']);
});

test('the rune bill is that of the casts, and an account short of one part keeps the plain order', () => {
    const bill = castRunes(SCORPION_CASTS.tour);
    expect(Object.fromEntries(bill)).toEqual({ 563: 7, 556: 25, 555: 3, 557: 1, 554: 1 });
    expect(Object.fromEntries(castRunes(SCORPION_CASTS.plain))).toEqual({ 563: 6, 556: 22, 555: 3, 554: 1 });
    const count = (short?: number) => (id: number) => (bill.get(id) ?? 0) - (id === short ? 1 : 0);
    expect(scorpionTourReady(count(), () => true, true)).toBe(true);
    for (const id of bill.keys()) expect(scorpionTourReady(count(id), () => true, true)).toBe(false);
    expect(scorpionTourReady(count(), () => true, false)).toBe(false);
    expect(scorpionTourReady(count(), (comp) => comp !== 'magic:camelot_teleport', true)).toBe(false);
});

test('the sweep stages the tour runes for the gliders and seven spendable laws, and the plain runes else', () => {
    const items = (runes: Record<number, number>) => Object.entries(runes).map(([id, count]) => ({ id: Number(id), count }));
    const full = { 563: 111, 556: 40, 555: 5, 557: 5, 554: 5 };
    const stage = (opts: { laws?: number; magic?: number; gliders?: boolean; bank?: Record<number, number>; pack?: Record<number, number> }) => {
        const base = new Map([[995, 268], [563, 3], [556, 11], [555, 1], [554, 1]]), food = new Map([[563, 5], [556, 20], [555, 4]]);
        stageQuestTeleRunes('scorpion', opts.magic ?? 60, opts.laws ?? 49, 1000, base, food,
            { pack: items(opts.pack ?? {}), bank: items(opts.bank ?? full), reserve: new Map(), gliders: opts.gliders ?? true });
        return { base: Object.fromEntries(base), laws: (base.get(563) ?? 0) + (food.get(563) ?? 0) };
    };
    const tour = { 995: 268, 563: 7, 556: 25, 555: 3, 557: 1, 554: 1 }, plain = { 995: 268, 563: 6, 556: 22, 555: 3, 554: 1 };
    expect(stage({})).toEqual({ base: tour, laws: 8 });
    expect(stage({ gliders: false }).base).toEqual(plain);
    expect(stage({ laws: 6 }).base).toEqual(plain);
    expect(stage({ bank: { ...full, 556: 22 } }).base).toEqual(plain);
    // From Magic 66 the Magic Guild store beside the portal sells the elemental runes.
    expect(stage({ bank: { ...full, 556: 22 }, magic: 66 }).base).toEqual(tour);
    // A card in the pack is a Barcrawl in progress: the tour is past.
    expect(stage({ pack: { 455: 1 } }).base).toEqual(plain);
});

test('a tour that stopped before the Seer goes on in place with the card, and a cage with scorpion C counts as the cage', () => {
    const r = QUEST_RESUME.scorpion!, here = { x: 3226, z: 3399, level: 0 };
    const held = (...ids: number[]) => (id: number) => (ids.includes(id) ? 1 : 0);
    expect(r.start!(1, held(455, 462), here)).toEqual(here);
    expect(r.start!(1, held(462), here)).toEqual(SCORPION_SEERS);
    expect(resumeStart(r, 'Scorpion Catcher', 1, { here, held: held(455, 462) })).toMatchObject({ kind: 'resume', from: 1, held: [] });
    expect(resumeStart(r, 'Scorpion Catcher', 1, { here, held: held(455) })).toMatchObject({ from: 1, held: [SCORPION_CAGE_EMPTY] });
});

test('the way out of the Grand Tree stays upstairs for a plan with a spirit tree only', () => {
    const plan = (name?: string) => ({ legs: [{ kind: 'walk' }, ...(name ? [{ kind: 'travel', travel: { name } }] : [])] }) as never;
    expect(planTakesSpiritTree(plan('Spirit tree (ent): Battlefield of Khazard'))).toBe(true);
    expect(planTakesSpiritTree(plan('Gnome Glider to Karamja'))).toBe(false);
    expect(planTakesSpiritTree(plan())).toBe(false);
    expect(planTakesSpiritTree(null)).toBe(false);
});
