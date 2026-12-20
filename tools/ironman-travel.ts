// Travel ticks between the Ironman plan's place hubs, from the world planner (packages/core/src/trip.ts planTrip), for
// packages/planner/src/ironman-travel.json. The account has every quest complete (knowledge/quests.json varps), skills
// 99 and coins for fares, and no runes or jewellery, so it walks and takes transports but never teleports.
// A running account covers about 2 tiles a tick: planner cost 195/196/48/78 against measured 103/101/24/39 ticks
// (extra:walk-falador-bank-to-nurmof and back, extra:walk-varrock-bank-to-aubury, extra:rc-fire-walk's outbound leg).
//
// Usage: bun tools/ironman-travel.ts [--write]
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { getWorld } from '../packages/core/src/bot/open';
import { planTrip } from '../packages/core/src/trip';
import { TRANSPORT_COST } from '../packages/core/src/world/model';
import type { Tile } from '../packages/core/src/world';

const ROOT = resolve(import.meta.dir, '..');
export const TRAVEL_PATH = join(ROOT, 'packages', 'planner', 'src', 'ironman-travel.json');

// One tile for each place in ironman-boards.json "places": the bank or hub the place's steps use.
export const PLACE_HUBS: Readonly<Record<string, Tile>> = {
    lumbridge: { x: 3222, z: 3218, level: 0 },
    varrock: { x: 3185, z: 3436, level: 0 },
    falador: { x: 2964, z: 3380, level: 0 },
    ardougne: { x: 2662, z: 3305, level: 0 },
    'al-kharid': { x: 3293, z: 3182, level: 0 },
    shilo: { x: 2852, z: 2955, level: 0 },
    draynor: { x: 3092, z: 3243, level: 0 },
    catherby: { x: 2809, z: 3441, level: 0 },
    edgeville: { x: 3094, z: 3491, level: 0 },
    karamja: { x: 2760, z: 3178, level: 0 },
    morytania: { x: 3512, z: 3480, level: 0 },
    fremennik: { x: 2660, z: 3657, level: 0 },
    yanille: { x: 2613, z: 3092, level: 0 },
};

// Ticks from planner tiles: the measured walks give 0.50-0.53 ticks a tile.
export const TICKS_PER_TILE = { floor: 0.5, realistic: 0.53 } as const;

type Matrix = { tiles: Record<string, Record<string, number | null>>; fixed: Record<string, Record<string, number>>; laws: Record<string, Record<string, number>> };

if (import.meta.main) {
    const quests = JSON.parse(readFileSync(join(ROOT, 'knowledge', 'quests.json'), 'utf8')) as { varp: string; complete: number }[];
    const varps = Object.fromEntries(quests.map(q => [q.varp, q.complete]));
    const skillNames = ['Attack', 'Defence', 'Strength', 'Hitpoints', 'Ranged', 'Prayer', 'Magic', 'Cooking', 'Woodcutting', 'Fletching', 'Fishing', 'Firemaking', 'Crafting', 'Smithing', 'Mining', 'Herblore', 'Agility', 'Thieving', 'Runecraft', 'Slayer'];
    // Travel requirements read lowercase skill keys (travel.ts travelAllowed); other checks read capitalised names.
    const skills = Object.fromEntries(skillNames.flatMap(n => [[n, 99], [n.toLowerCase(), 99]]));
    const walker = { skills, baseSkills: skills, combatLevel: 126, varps, items: [] as string[], coins: 100000 };
    // The teleport account holds the runes the Magic Guild shop sells (law and the four elementals), so the planner may
    // cast the standard teleports.
    const runes = ['lawrune', 'airrune', 'firerune', 'waterrune', 'earthrune'];
    // A quest's `complete` value is one short of its spell: Ardougne teleport needs elenaquest 30 and Watchtower teleport
    // itwatchtower 14, the values after the reward scroll is read (teleport.rs2, quest_elena.constant,
    // quest_itwatchtower.constant).
    const caster = { ...walker, varps: { ...varps, elenaquest: 30, itwatchtower: 14 }, items: runes, counts: Object.fromEntries(runes.map(r => [r, 1000])) };
    const world = await getWorld();
    const places = Object.keys(PLACE_HUBS);
    // The planner cost adds walked tiles to fixed ticks: a travel leg's own cost and TRANSPORT_COST for each
    // transport (packages/core/src/world/search.ts). Only the walked tiles take the running factor.
    const matrix = (acct: typeof walker): Matrix => {
        const m: Matrix = { tiles: {}, fixed: {}, laws: {} };
        for (const a of places) {
            m.tiles[a] = {}; m.fixed[a] = {}; m.laws[a] = {};
            for (const b of places) {
                if (a === b) continue;
                const p = planTrip(world, PLACE_HUBS[a]!, PLACE_HUBS[b]!, acct, undefined, [], 3);
                const fixedTicks = p ? p.legs.reduce((n, l) => n + (l.kind === 'travel' ? l.travel.cost : l.kind === 'transport' ? TRANSPORT_COST : 0), 0) : 0;
                const laws = p ? p.legs.reduce((n, l) => n + (l.kind === 'travel' ? l.travel.runes.filter(r => r.item === 'lawrune').reduce((k, r) => k + r.count, 0) : 0), 0) : 0;
                m.tiles[a]![b] = p ? p.cost - fixedTicks : null;
                m.fixed[a]![b] = fixedTicks;
                m.laws[a]![b] = laws;
                console.log(`${a.padEnd(10)} > ${b.padEnd(10)} ${p ? `${p.cost - fixedTicks} tiles + ${fixedTicks} ticks, ${laws} law (${p.legs.map(l => l.kind).join(',')})` : 'no route'}`);
            }
        }
        return m;
    };
    const walk = matrix(walker);
    const tele = matrix(caster);
    // The caster before any quest: the standard teleports that need no quest (Varrock, Lumbridge, Falador, Camelot;
    // magic_spells.dbrow) and walks with no quest shortcut. The planner casts it with the law runes of lundail-runes
    // while quests are still open.
    const teleEarly = matrix({ ...caster, varps: {} });
    // Walking levels: the four quests whose shortcuts the all-quest routes use (spirit trees, gnome gliders, the Shilo
    // cart, the troll climbing rocks), added in plan order. The planner takes the highest level whose plan steps are
    // all done, so a move never counts on a shortcut whose quest is still open.
    const LEVEL_QUESTS: readonly { after: string; varp: string }[] = [
        { after: 'tree-gnome-village', varp: 'treequest' },
        { after: 'grand-tree', varp: 'grandtree' },
        { after: 'shilo-village', varp: 'zombiequeen' },
        { after: 'qp-troll-chain', varp: 'troll_quest' },
    ];
    const levels = [{ after: [] as string[], m: matrix({ ...walker, varps: {} }) }];
    for (let i = 0; i < LEVEL_QUESTS.length; i++) {
        const done = LEVEL_QUESTS.slice(0, i + 1);
        levels.push({ after: done.map(q => q.after), m: matrix({ ...walker, varps: Object.fromEntries(done.map(q => [q.varp, varps[q.varp]!])) }) });
    }
    // A pair with no planner route (the planner has no way into Morytania) gets the median ratio of walked tiles to the
    // straight-line (Chebyshev) distance of the walk-only pairs, and is listed under "estimated"; the teleport matrix
    // takes the walking value there.
    const ratios: number[] = [];
    const cheb = (a: Tile, b: Tile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
    for (const a of places) for (const b of places) if (a !== b && walk.tiles[a]![b] !== null && walk.fixed[a]![b] === 0) ratios.push(walk.tiles[a]![b]! / cheb(PLACE_HUBS[a]!, PLACE_HUBS[b]!));
    ratios.sort((x, y) => x - y);
    const ratio = ratios[Math.floor(ratios.length / 2)]!;
    const estimated: string[] = [];
    for (const a of places) for (const b of places) {
        if (a === b) continue;
        if (walk.tiles[a]![b] === null) {
            walk.tiles[a]![b] = Math.ceil(ratio * cheb(PLACE_HUBS[a]!, PLACE_HUBS[b]!));
            estimated.push(`${a}>${b}`);
        }
        if (tele.tiles[a]![b] === null) {
            tele.tiles[a]![b] = walk.tiles[a]![b]; tele.fixed[a]![b] = walk.fixed[a]![b]; tele.laws[a]![b] = 0;
        }
        for (const l of levels) {
            if (l.m.tiles[a]![b] !== null) continue;
            l.m.tiles[a]![b] = Math.ceil(ratio * cheb(PLACE_HUBS[a]!, PLACE_HUBS[b]!));
            l.m.fixed[a]![b] = 0;
        }
        // A pair the early caster cannot reach takes the no-quest walk.
        if (teleEarly.tiles[a]![b] === null) {
            teleEarly.tiles[a]![b] = levels[0]!.m.tiles[a]![b]; teleEarly.fixed[a]![b] = levels[0]!.m.fixed[a]![b]; teleEarly.laws[a]![b] = 0;
        }
    }
    console.log(`median planner tiles per straight-line tile ${ratio.toFixed(3)} over ${ratios.length} walk-only pairs; ${estimated.length} pairs estimated`);
    if (process.argv.includes('--write')) {
        const out = {
            about: 'Walked planner tiles and fixed transport ticks between the Ironman place hubs (tools/ironman-travel.ts): skills 99, coins. "tiles"/"fixed" walk with every quest complete and no runes or jewellery; "levels" walk with none, then each of the four shortcut quests added in plan order; "teleport" holds law and elemental runes, and "laws" counts the law runes a move casts; "teleportEarly" casts the same runes with no quest done (no quest teleport and no quest shortcut). Ticks = tiles x ticksPerTile + fixed. Pairs in "estimated" have no planner route and use the median ratio of walked tiles to the straight-line distance over the walk-only pairs.',
            ticksPerTile: TICKS_PER_TILE,
            hubs: PLACE_HUBS,
            estimatedRatio: Number(ratio.toFixed(3)),
            estimated,
            tiles: walk.tiles,
            fixed: walk.fixed,
            teleport: tele,
            teleportEarly: teleEarly,
            levels: levels.map(l => ({ after: l.after, tiles: l.m.tiles, fixed: l.m.fixed })),
        };
        writeFileSync(TRAVEL_PATH, JSON.stringify(out, null, 2) + '\n');
        console.log(`wrote ${TRAVEL_PATH}`);
    }
    process.exit(0);
}
