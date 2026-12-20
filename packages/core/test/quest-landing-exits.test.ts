import { expect, test } from 'bun:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { contentRoot } from '../../knowledge/src/paths';
import { createWorld, rsPathLength, type Account, type Tile } from '../src/world';

// A quest script moves the player with p_teleport or p_telejump into rooms, caves and dungeons. A stop or a restart
// there leaves the next row on that tile, and live HaggisIron had no route off Thorvald's balcony after The Fremennik
// Trials. The quest locs with no check, or with only quest-stage and skill checks, are walker edges
// (knowledge/src/free-quest.ts). These are the quest folders of the plan rows from plan-47 on
// (scripts/ironman-live-run/plan-stages.ts).
const AHEAD = ['quest_runemysteries', 'quest_crest', 'quest_elena', 'quest_itwatchtower', 'quest_romeojuliet', 'quest_demon', 'quest_haunted',
    'quest_prince', 'quest_cog', 'quest_hazeelcult', 'quest_drunkmonk', 'quest_sheepherder', 'quest_fluffs', 'quest_hunt', 'quest_blackknight',
    'quest_totem', 'quest_tbwt', 'quest_biohazard', 'quest_upass', 'quest_regicide', 'quest_death', 'quest_troll', 'quest_eadgar',
    'quest_troll_love', 'quest_vampire', 'quest_priestperil', 'quest_druidspirit', 'quest_mortton', 'quest_routequest', 'quest_hauntedmine',
    'quest_sheep', 'quest_legends', 'quest_fishingcompo', 'quest_mcannon'];

// Landings of those quests that no walker edge leaves to the mainland, by the reason the loc rule does not cover.
const NO_EXIT: Record<string, string[]> = {
    // ganothbattlement checks %itwatchtower_bits (a varbit), which the walker does not read.
    quest_itwatchtower: ['2530,3029,0', '2531,3026,0'],
    // The Horror from the Deep lighthouse door is a parser gap (a while loop, quest_horror.rs2:31).
    quest_tbwt: ['2520,4568,0', '2537,4568,0'],
    // The pass beyond the entrance: obstacles with Agility rolls, the portcullis grid (a parser gap), the unicorn and
    // temple doors that change with %upass, and the Iban temple floors.
    // cavewalltunnel_upass_tocells returns to the locked cell. quest-upass.ts uses the spade on upass_mud to leave.
    quest_upass: ['2113,4729,1', '2150,4546,1', '2173,4725,1', '2305,9915,0', '2333,9866,0', '2335,9821,0', '2336,9794,0', '2370,9719,0',
        '2371,9666,0', '2376,9610,0', '2392,9646,0', '2393,9651,0', '2401,9610,0', '2418,9674,0', '2423,9660,0', '2477,9677,0', '2482,9607,0'],
    // Tirannwn and the Isafdar forest: dense forest, traps and stick traps with Agility rolls; the Underground Pass
    // well and the voyage tunnels.
    quest_regicide: ['2010,4712,1', '2183,3185,0', '2209,3201,0', '2209,3205,0', '2267,3201,0', '2267,3205,0', '2274,3172,0', '2274,3176,0',
        '2275,3262,0', '2279,3262,0', '2312,3216,0', '2314,4550,0', '2314,9624,0', '2343,9622,0'],
    // The snow piste: one way down rolls random(250), the other needs that roll's landing.
    quest_troll_love: ['2772,3834,0', '2790,3794,0', '2799,3794,0'],
    // Mort Myre: the druid jump has an Agility failure roll, and the grotto door is a parser gap.
    quest_druidspirit: ['3440,3337,0', '3442,9734,0', '3442,9734,1'],
    // The Myreque hideout's far cave and the Mort'ton boat landing.
    quest_routequest: ['3477,9845,0', '3498,3380,0'],
    // The dark stairs and the lift of the haunted mine, whose locs check the cart and lift state.
    quest_hauntedmine: ['2691,4437,0', '2712,4593,0', '2725,4456,0', '2730,4563,0', '2750,4437,0', '2758,4454,0', '2788,4454,0', '2811,4454,0'],
    // The Kharazi jungle and the Legends' cave: cut-through jungle, the ancient gate and the boulder, each with an item
    // or a dialog choice.
    quest_legends: ['2377,4712,0', '2421,4690,0', '2421,4691,0', '2760,9328,0', '2773,9341,0', '2774,9301,0', '2780,9306,0', '2781,2934,0',
        '2795,9338,0', '2799,9341,0', '2810,9314,0', '2810,9330,0'],
};

const files = (d: string, ext: string, out: string[] = []): string[] => {
    for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) files(p, ext, out); else if (n.endsWith(ext)) out.push(p); }
    return out;
};
const coord = (s: string): Tile | null => {
    const m = /^(\d)_(\d+)_(\d+)_(\d+)_(\d+)$/.exec(s.trim());
    return m ? { level: +m[1]!, x: +m[2]! * 64 + +m[4]!, z: +m[3]! * 64 + +m[5]! } : null;
};
// Each p_teleport and p_telejump of a quest script whose tile is a coord literal or a ^constant.
function questLandings(root: string): Map<string, string> {
    const consts = new Map<string, Tile>();
    for (const f of files(root, '.constant')) for (const line of readFileSync(f, 'utf8').split(/\r?\n/)) {
        const m = /^\^(\w+)\s*=\s*(\S+)/.exec(line);
        const c = m && coord(m[2]!);
        if (c) consts.set(m![1]!, c);
    }
    const quests = join(root, 'scripts', 'quests'), out = new Map<string, string>();
    for (const f of files(quests, '.rs2')) {
        const quest = relative(quests, f).split(/[\\/]/)[0]!;
        if (!AHEAD.includes(quest)) continue;
        for (const m of readFileSync(f, 'utf8').matchAll(/\bp_tele(?:port|jump|jump_safe)\(([^()]*)\)/g)) {
            const arg = m[1]!.trim();
            const t = arg.startsWith('^') ? consts.get(arg.slice(1)) : coord(arg);
            if (t) out.set(`${t.x},${t.z},${t.level}`, quest);
        }
    }
    return out;
}

test('every quest landing of the rows ahead has a walker edge out to the mainland, except the listed ones', async () => {
    const pl = await rsPathLength(), world = createWorld({ pathLength: pl }), g = world.navigationGraph!();
    const areaOf = pl.areaOf!;
    // The area flood of pocket-exits.test.ts: a loc tile is often unlabelled, so an edge starts from every area within
    // 2 tiles and lands in the nearest labelled area.
    const areasNear = (t: Tile): number[] => {
        const s = new Set<number>();
        for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) { const a = areaOf({ x: t.x + dx, z: t.z + dz, level: t.level }); if (a >= 0) s.add(a); }
        return [...s];
    };
    const areaNear = (t: Tile): number => {
        for (let r = 0; r <= 3; r++) for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
            if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
            const a = areaOf({ x: t.x + dx, z: t.z + dz, level: t.level });
            if (a >= 0) return a;
        }
        return -1;
    };
    const into = new Map<number, Set<number>>();
    const join2 = (from: Tile, to: Tile) => { const b = areaNear(to); for (const a of areasNear(from)) if (b >= 0 && a !== b) (into.get(b) ?? into.set(b, new Set()).get(b)!).add(a); };
    for (const t of g.transports) join2(t.entry ?? t.from, t.to);
    for (const t of g.travel) if (t.from) for (const to of [t.to, ...(t.lands ?? [])]) join2(t.from, to);
    const mainland = areaOf({ x: 3222, z: 3218, level: 0 }), out = new Set([mainland]), queue = [mainland];
    while (queue.length) for (const a of into.get(queue.pop()!) ?? []) if (!out.has(a)) { out.add(a); queue.push(a); }

    const landings = questLandings(contentRoot());
    expect(landings.size).toBeGreaterThan(150);
    const stuck: Record<string, string[]> = {};
    for (const [k, quest] of landings) {
        const [x, z, level] = k.split(',').map(Number) as [number, number, number];
        if (!out.has(areaNear({ x, z, level }))) (stuck[quest] ??= []).push(k);
    }
    for (const q of Object.keys(stuck)) stuck[q]!.sort();
    const listed = Object.fromEntries(Object.entries(NO_EXIT).map(([q, ts]) => [q, [...ts].sort()]));
    expect(stuck).toEqual(listed);
}, 120_000);

test('the walker plans out of the quest landings of the rows ahead by their quest locs', async () => {
    const world = createWorld({ pathLength: await rsPathLength() });
    const skills = { attack: 99, strength: 99, defence: 99, hitpoints: 99, agility: 99 };
    const account: Account = { skills, varps: {}, items: [], counts: {}, coins: 0 };
    const exits = (r: ReturnType<typeof world.route>) => (r.ok ? r.legs : []).flatMap(l => l.kind === 'travel' ? [l.travel.id.split('@')[0]] : l.kind === 'transport' ? [l.loc] : []);
    const ARDOUGNE_BANK: Tile = { x: 2655, z: 3283, level: 0 }, YANILLE_BANK: Tile = { x: 2612, z: 3092, level: 0 };
    const CANIFIS_BANK: Tile = { x: 3512, z: 3480, level: 0 }, CATHERBY_BANK: Tile = { x: 2809, z: 3441, level: 0 };
    const cases: [Tile, Tile, string, string][] = [
        // Plague City: the mud patch drops the player in the sewer (mud_patch.rs2:25); the mud pile climbs out (mud_pile.rs2:1-5).
        [{ x: 2562, z: 9737, level: 0 }, ARDOUGNE_BANK, 'loc:plaguemudpile', 'plague city sewer'],
        // Watchtower: a skavid cave (quest_itwatchtower.rs2:118) and its exit (:122).
        [{ x: 2498, z: 9418, level: 0 }, YANILLE_BANK, 'loc:cave1exit', 'watchtower skavid cave'],
        // Hazeel Cult: a raft landing in the sewer (quest_hazeelcult.rs2:28), the raft back and the stairs up (:7, :11).
        [{ x: 2593, z: 9694, level: 0 }, ARDOUGNE_BANK, 'loc:hazeelcultstairs', 'hazeel cult sewer'],
        // In Search of the Myreque: the hideout (routequest_myreque.rs2:3) and its way up.
        [{ x: 3491, z: 9824, level: 0 }, CANIFIS_BANK, 'loc:freedomfighterundergroundentrancel', 'myreque hideout'],
        // Fishing Contest: the tunnel under White Wolf Mountain (quest_fishingcompo.rs2:10) and its stairs.
        [{ x: 2820, z: 9882, level: 0 }, CATHERBY_BANK, 'loc:tunnelstairs', 'white wolf tunnel'],
    ];
    for (const [from, to, exit, name] of cases) {
        const r = world.route(from, to, account);
        expect({ name, ok: r.ok }).toEqual({ name, ok: true });
        expect(exits(r)).toContain(exit);
    }
}, 120_000);
