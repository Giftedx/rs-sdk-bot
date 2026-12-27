// How near is a practice world to the live one? Reads the tick records of both and lists what the account met in each
// stage: the server messages, the players in view, and the rocks, trees and stalls that changed. What only one side has is a gap.
// Usage: bun tools/live-parity.ts --practice <folder with *.ticks.ndjson.gz> [--accounts WeeHaggis,HaggisNew] [--base <checkout with the live records>] [--top 20]
//   A hosted run's records: bun tools/run-files.ts <run id> ticks.ndjson --artifact <name> --get
import { readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { mainCheckout } from '../packages/core/src/heavy-admission';
import { linesOf } from './live-crowd';

const MESSAGE = /"text":"((?:[^"\\]|\\.)*)","sender":"","tick":(\d+)/g, LOC = /\{"id":(\d+),"name":"([^"]*)","x":(\d+),"z":(\d+),"level":\d+,"distance":(\d+)/g;
const STOCK = /^(?:Rocks|Tree|Willow|Oak|Maple|Yew|Baker's stall|Tree stump|Market stall)/;
export interface World { ticks: number; stages: Set<string>; seen: Map<string, number> }
export const emptyWorld = (): World => ({ ticks: 0, stages: new Set(), seen: new Map() });

/** Adds one record. `only` leaves out the stages that the other world did not play. */
export function addWorld(lines: Iterable<string>, world: World, only?: ReadonlySet<string>): void {
    let stage = '', last = -1, players = 0;
    const told = new Set<string>(), locs = new Map<string, string>();
    const add = (key: string, n = 1) => { world.seen.set(key, (world.seen.get(key) ?? 0) + n); };
    for (const line of lines) {
        if (line.startsWith('{"k":"m"')) { stage = /"row":"([^"]+)"/.exec(line)?.[1] ?? stage; continue; }
        if (line[6] !== 's' && line[6] !== 'p') continue;
        const tick = Number(/"t":(\d+)/.exec(line)?.[1] ?? -1), passed = last >= 0 && tick > last ? Math.min(tick - last, 5) : 0;
        last = tick;
        if (only && !only.has(stage)) continue;
        world.stages.add(stage);
        world.ticks += passed;
        add('players in view', players * passed);
        const at = line.indexOf('"nearbyPlayers":[');
        if (at >= 0) players = line.slice(at).split('"kind":"player"').length - 1;
        if (line.includes('"gameMessages":[')) for (const [, text, when] of line.matchAll(MESSAGE)) {
            const key = `${when} ${text}`;
            if (told.has(key)) continue;
            told.add(key);
            add(`message: ${text!.replace(/\d[\d,]*/g, '#').slice(0, 70)}`);
        }
        if (line.includes('"nearbyLocs":[')) for (const [, id, name, x, z, far] of line.matchAll(LOC)) {
            if (Number(far) > 10 || !STOCK.test(name!)) continue;
            const key = `${x} ${z}`, old = locs.get(key);
            if (old && old !== id) add('change of a rock, tree or stall');
            locs.set(key, id!);
        }
    }
}

export interface Gap { what: string; live: number; practice: number; ratio: number }
/** Both counts for each 100,000 ticks. A gap is 3 times or more and 5 or more: a rare message has no rate. */
export function gapsOf(live: World, practice: World): Gap[] {
    const rate = (w: World, key: string) => 100_000 * (w.seen.get(key) ?? 0) / Math.max(1, w.ticks);
    return [...new Set([...live.seen.keys(), ...practice.seen.keys()])]
        .map(what => ({ what, live: rate(live, what), practice: rate(practice, what) }))
        .map(g => ({ ...g, ratio: (Math.max(g.live, g.practice) + 1) / (Math.min(g.live, g.practice) + 1) }))
        .filter(g => g.ratio >= 3 && Math.max(g.live, g.practice) >= 5)
        .sort((a, b) => Math.abs(b.live - b.practice) - Math.abs(a.live - a.practice));
}

const records = (dir: string) => (readdirSync(dir, { recursive: true }) as string[]).filter(f => f.endsWith('.ticks.ndjson.gz')).map(f => join(dir, f)).filter(f => statSync(f).size > 5_000);

if (import.meta.main) {
    const { values } = parseArgs({ options: { practice: { type: 'string' }, accounts: { type: 'string', default: 'WeeHaggis,HaggisNew' }, base: { type: 'string', default: mainCheckout(resolve(import.meta.dir, '..')) }, top: { type: 'string', default: '20' } } });
    if (!values.practice) throw Error('--practice needs the folder of the practice records');
    const read = (files: string[], only?: ReadonlySet<string>) => {
        const world = emptyWorld();
        for (const f of files) try { addWorld(linesOf(f), world, only); } catch (e) { console.error(`${f}: ${String(e).slice(0, 100)}`); }
        return world;
    };
    const practice = read(records(values.practice)), names = new RegExp(`[\\\\/](?:${values.accounts.replaceAll(',', '|')})-`, 'i');
    const live = read(records(join(values.base, '.practice', 'ticks')).filter(f => names.test(f)), practice.stages);
    const players = (w: World) => ((w.seen.get('players in view') ?? 0) / Math.max(1, w.ticks)).toFixed(2);
    const stocks = (w: World) => (100_000 * (w.seen.get('change of a rock, tree or stall') ?? 0) / Math.max(1, w.ticks)).toFixed(0);
    console.log(`${practice.stages.size} stages. Live ${live.ticks} ticks, practice ${practice.ticks} ticks.`);
    console.log(`Players in view: live ${players(live)}, practice ${players(practice)}. Changes of rocks, trees and stalls per 100,000 ticks: live ${stocks(live)}, practice ${stocks(practice)}.`);
    const gaps = gapsOf(live, practice);
    console.log(`${gaps.length} gaps of 3 times or more, counts per 100,000 ticks:`);
    for (const g of gaps.slice(0, Number(values.top))) console.log(`  live ${g.live.toFixed(0).padStart(6)}  practice ${g.practice.toFixed(0).padStart(6)}  ${g.what}`);
}
