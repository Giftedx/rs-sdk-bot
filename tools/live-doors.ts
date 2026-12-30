// Fits packages/practice/src/live-doors.json, the doors of a practice world (SIM_LIVE_DOORS), to the live tick records
// (.practice/ticks): how often a closed door or gate of the map stood open, opened by another player, when an account of
// ours came into view of it. The file holds map squares and no player name.
// Usage: bun tools/live-doors.ts [--write] [--base <checkout with the live records>]
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { mainCheckout } from '../packages/core/src/heavy-admission';
import { DOORS_FILE, type LiveDoors } from '../packages/practice/src/live-doors';
import { linesOf } from './live-crowd';

/** A closed door of the map files and the id of its open form. */
export interface MapDoor { id: number; open: number }
const CLOSED = /^(?:reverse_)?door_(?:(?:left|right)_)?closed$|^gate_(?:main|outer)_closed$/;
/** The SDK lists the locs of this distance for certain. */
const VIEW = 7;
/** The server puts a door back after 500 ticks: an own click of this age can still be the cause. */
const OWN = 520;
/** Out of view for this long, the next look counts as a new one. */
const AGAIN = 100;

/** Every closed door that only swaps its form, from the map files and the loc configs of the pinned server. */
export function mapDoors(content: string): Map<string, MapDoor> {
    const names = new Map<string, number>(), locs = new Map<number, string>(), closed = new Map<string, string>();
    for (const line of readFileSync(join(content, 'pack', 'loc.pack'), 'utf8').split(/\r?\n/)) {
        const at = line.indexOf('=');
        if (at > 0) { names.set(line.slice(at + 1), Number(line.slice(0, at))); locs.set(Number(line.slice(0, at)), line.slice(at + 1)); }
    }
    for (const f of (readdirSync(join(content, 'scripts'), { recursive: true }) as string[]).filter(f => f.endsWith('.loc'))) {
        for (const part of readFileSync(join(content, 'scripts', f), 'utf8').split(/^(?=\[)/m)) {
            const name = /^\[(.+)\]/.exec(part)?.[1], category = /^category=(\w+)/m.exec(part)?.[1], next = /^param=next_loc_stage,(\w+)/m.exec(part)?.[1];
            if (name && category && next && CLOSED.test(category)) closed.set(name, next);
        }
    }
    closed.set('loc_1528', 'loc_1529');
    const doors = new Map<string, MapDoor>();
    for (const f of readdirSync(join(content, 'maps'))) {
        const square = /^m(\d+)_(\d+)\.jm2$/.exec(f);
        if (!square) continue;
        const list = readFileSync(join(content, 'maps', f), 'utf8').split(/^==== LOC ====\r?$/m)[1]?.split(/^====/m)[0] ?? '';
        for (const [, level, x, z, id] of list.matchAll(/^(\d) (\d+) (\d+): (\d+)/gm)) {
            const next = closed.get(locs.get(Number(id)) ?? '');
            if (next) doors.set(`${Number(square[1]) * 64 + Number(x)} ${Number(square[2]) * 64 + Number(z)} ${level}`, { id: Number(id), open: names.get(next)! });
        }
    }
    return doors;
}

export interface DoorSum { looks: number; open: number }
export interface DoorSums { places: Map<string, DoorSum>; openTicks: number; shut: number }
export const doorSums = (): DoorSums => ({ places: new Map(), openTicks: 0, shut: 0 });

/** Adds one record. A door that our account clicked in the last 500 ticks does not count. */
export function addDoors(lines: Iterable<string>, doors: ReadonlyMap<string, MapDoor>, sums: DoorSums): void {
    const last = new Map<string, { t: number; open: boolean }>(), own = new Map<string, number>();
    let me: { worldX: number; worldZ: number; level?: number } | undefined;
    for (const line of lines) {
        if (line[6] === 'a') {
            const click = /"t":(\d+).*"type":"interactLoc","x":(\d+),"z":(\d+)/.exec(line);
            // A click on one leaf or on the open form moves the door beside it too.
            if (click) for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) own.set(`${Number(click[2]) + x} ${Number(click[3]) + z}`, Number(click[1]));
            continue;
        }
        if (line[6] !== 's' && line[6] !== 'p' || !line.includes('"nearbyLocs"') && !line.includes('"player"')) continue;
        const { t, d } = JSON.parse(line) as { t: number; d: { player?: typeof me; nearbyLocs?: { id: number; x: number; z: number; level: number }[] } };
        if (d.player) me = d.player;
        if (!d.nearbyLocs || !me) continue;
        const at = new Map<string, number[]>();
        for (const loc of d.nearbyLocs) (at.get(`${loc.x} ${loc.z} ${loc.level}`) ?? at.set(`${loc.x} ${loc.z} ${loc.level}`, []).get(`${loc.x} ${loc.z} ${loc.level}`)!).push(loc.id);
        const level = me.level ?? 0;
        for (let x = me.worldX - VIEW; x <= me.worldX + VIEW; x++) for (let z = me.worldZ - VIEW; z <= me.worldZ + VIEW; z++) {
            const key = `${x} ${z} ${level}`, door = doors.get(key);
            if (!door || t - (own.get(`${x} ${z}`) ?? -Infinity) < OWN) continue;
            const open = !at.get(key)?.includes(door.id);
            // The open form stands on this tile or beside it. Without it the list was cut, and the look counts for nothing.
            if (open && ![-1, 0, 1].some(i => [-1, 0, 1].some(j => at.get(`${x + i} ${z + j} ${level}`)?.includes(door.open)))) continue;
            const before = last.get(key);
            if (!before || t - before.t > AGAIN) {
                const sum = sums.places.get(key) ?? sums.places.set(key, { looks: 0, open: 0 }).get(key)!;
                sum.looks++;
                if (open) sum.open++;
            } else if (before.open) {
                sums.openTicks += t - before.t;
                if (!open) sums.shut++;
            }
            last.set(key, { t, open });
        }
    }
}

/** The odds of each place with ten looks or more; the share of all looks serves the rest. */
export function doorsOf(sums: DoorSums): LiveDoors {
    let looks = 0, open = 0;
    for (const s of sums.places.values()) { looks += s.looks; open += s.open; }
    const round = (n: number) => Math.round(n * 100) / 100;
    const places = [...sums.places].filter(([, s]) => s.looks >= 10).sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }));
    const few = [...sums.places.values()].filter(s => s.looks < 10);
    const rest = few.reduce((n, s) => n + s.looks, 0);
    return { rest: round(rest ? few.reduce((n, s) => n + s.open, 0) / rest : looks ? open / looks : 0), places: Object.fromEntries(places.map(([key, s]) => [key, round(s.open / s.looks)])) };
}

if (import.meta.main) {
    const root = resolve(import.meta.dir, '..');
    const { values } = parseArgs({ options: { write: { type: 'boolean' }, base: { type: 'string', default: mainCheckout(root) } } });
    const dir = join(values.base, '.practice', 'ticks'), sums = doorSums(), doors = mapDoors(join(root, 'vendor', 'rs-sdk', 'server', 'content'));
    let read = 0, practice = 0, torn = 0;
    const files = (readdirSync(dir, { recursive: true }) as string[]).filter(f => f.endsWith('.ticks.ndjson.gz')).map(f => join(dir, f)).filter(f => statSync(f).size > 20_000);
    for (const file of files) {
        try {
            const lines = linesOf(file), meta = lines.next().value as string;
            if (/"server":"(?:localhost|127\.|\[::1)/.test(meta) || !meta.includes('"server":"')) { practice++; continue; }
            addDoors(lines, doors, sums);
            read++;
        } catch (e) { torn++; console.error(`${file}: ${String(e).slice(0, 120)}`); }
    }
    const fit = doorsOf(sums), text = JSON.stringify(fit, null, 1) + '\n', all = [...sums.places.values()];
    const looks = all.reduce((n, s) => n + s.looks, 0), open = all.reduce((n, s) => n + s.open, 0);
    console.log(`${read} live records read, ${practice} of practice left out, ${torn} not readable: ${open} of ${looks} looks at ${all.length} of ${doors.size} closed doors found them open (${(100 * open / looks).toFixed(1)}%).`);
    console.log(`${sums.shut} open doors closed in view in ${sums.openTicks} door ticks, one in ${Math.round(sums.openTicks / Math.max(1, sums.shut))}.`);
    if (values.write) writeFileSync(DOORS_FILE, text);
    else console.log(existsSync(DOORS_FILE) && readFileSync(DOORS_FILE, 'utf8') === text ? 'live-doors.json is current' : 'live-doors.json is stale: run with --write');
}
