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

if (import.meta.main) {
    const quests = JSON.parse(readFileSync(join(ROOT, 'knowledge', 'quests.json'), 'utf8')) as { varp: string; complete: number }[];
    const varps = Object.fromEntries(quests.map(q => [q.varp, q.complete]));
    const skillNames = ['Attack', 'Defence', 'Strength', 'Hitpoints', 'Ranged', 'Prayer', 'Magic', 'Cooking', 'Woodcutting', 'Fletching', 'Fishing', 'Firemaking', 'Crafting', 'Smithing', 'Mining', 'Herblore', 'Agility', 'Thieving', 'Runecraft'];
    const skills = Object.fromEntries(skillNames.map(n => [n, 99]));
    const acct = { skills, baseSkills: skills, combatLevel: 126, varps, items: [], coins: 100000 };
    const world = await getWorld();
    const places = Object.keys(PLACE_HUBS);
    const tiles: Record<string, Record<string, number | null>> = {};
    for (const a of places) {
        tiles[a] = {};
        for (const b of places) {
            if (a === b) continue;
            const p = planTrip(world, PLACE_HUBS[a]!, PLACE_HUBS[b]!, acct, undefined, [], 3);
            tiles[a]![b] = p ? p.cost : null;
            console.log(`${a.padEnd(10)} > ${b.padEnd(10)} ${p ? `${p.cost} (${p.legs.map(l => l.kind).join(',')})` : 'no route'}`);
        }
    }
    // A pair with no planner route (the planner has no way into Morytania) gets the median ratio of planner tiles to the
    // straight-line (Chebyshev) distance of the routed pairs, and is listed under "estimated".
    const ratios: number[] = [];
    const cheb = (a: Tile, b: Tile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
    for (const a of places) for (const b of places) if (a !== b && tiles[a]![b]) ratios.push(tiles[a]![b]! / cheb(PLACE_HUBS[a]!, PLACE_HUBS[b]!));
    ratios.sort((x, y) => x - y);
    const ratio = ratios[Math.floor(ratios.length / 2)]!;
    const estimated: string[] = [];
    for (const a of places) for (const b of places) {
        if (a === b || tiles[a]![b] !== null) continue;
        tiles[a]![b] = Math.ceil(ratio * cheb(PLACE_HUBS[a]!, PLACE_HUBS[b]!));
        estimated.push(`${a}>${b}`);
    }
    console.log(`median planner tiles per straight-line tile ${ratio.toFixed(3)} over ${ratios.length} routed pairs; ${estimated.length} pairs estimated`);
    if (process.argv.includes('--write')) {
        const out = {
            about: 'Planner tiles between the Ironman place hubs (tools/ironman-travel.ts): every quest complete, skills 99, coins, no runes or jewellery. Ticks = tiles x ticksPerTile. Pairs in "estimated" have no planner route and use the median ratio of planner tiles to the straight-line distance.',
            ticksPerTile: TICKS_PER_TILE,
            hubs: PLACE_HUBS,
            estimatedRatio: Number(ratio.toFixed(3)),
            estimated,
            tiles,
        };
        writeFileSync(TRAVEL_PATH, JSON.stringify(out, null, 2) + '\n');
        console.log(`wrote ${TRAVEL_PATH}`);
    }
    process.exit(0);
}
