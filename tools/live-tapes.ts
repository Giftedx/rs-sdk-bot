// Fits packages/practice/src/live-tapes.json.gz, the recordings of other players that a practice world plays back
// (SIM_LIVE_GHOSTS), from the live tick records (.practice/ticks): where each player in view stood on each tick, which
// monster it fought and whether that monster died, and which rocks, trees and stalls other players emptied.
// The file holds map tiles, monster ids and combat levels, and no player name.
// Usage: bun tools/live-tapes.ts [--write] [--base <checkout with the live records>]
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { constants, gunzipSync, gzipSync } from 'node:zlib';
import { mainCheckout } from '../packages/core/src/heavy-admission';
import { shelfRandom } from '../packages/practice/src/live-shelves';
import { spotKey, TAPE_FILE, TAPE_TICKS, type Tape, type TapeFight, type TapeLoc, type TapePlayer } from '../packages/practice/src/live-tapes';

const PLAYER = /"kind":"player","index":(\d+),"name":"([^"]*)","combatLevel":(\d+),"x":\d+,"z":\d+,"worldX":(\d+),"worldZ":(\d+)/g;
const NPC = /"kind":"npc","id":(\d+),"index":(\d+),"name":"[^"]*","combatLevel":(\d+),"x":(\d+),"z":(\d+).*?"distance":(\d+).*?"targetIndex":(-?\d+)/g;
const LOC = /\{"id":(\d+),"name":"([^"]*)","x":(\d+),"z":(\d+),"level":\d+,"distance":(\d+)/g;
const SELF = /"player":\{"name":"([^"]*)".*?"worldX":(\d+),"worldZ":(\d+),"level":(\d)/;
const TICK = /"t":(\d+)/;
/** What our own account emptied: the message comes on the tick of the change or one tick apart. */
const OWN = /You manage to mine|You get some|You just mined|You steal|swing your/;
/** The locs that a player empties and that come back alone. A door or a chest is no stock. */
const EMPTY = /^(?:Rocks|Tree stump|Market stall)$/;
/** A tape needs the view of a whole room: a shorter look at a place is a walk past it. */
const MIN_TICKS = 20;
/** Players in view leave it at 15 tiles. */
const VIEW = 15;

const LISTS = ['nearbyNpcs', 'nearbyPlayers', 'nearbyLocs', 'groundItems'].map(n => `"${n}":[`);
/** The text of one list in a record line: a line holds the whole list when the list changed. */
function part(line: string, name: string): string | undefined {
    const from = line.indexOf(`"${name}":[`);
    if (from < 0) return undefined;
    const open = from + name.length + 4;
    if (line[open] === ']') return '';
    const next = LISTS.map(n => line.indexOf(n, open)).filter(i => i > 0);
    return line.slice(open, next.length ? Math.min(...next) : undefined);
}

interface Track { nth: number; path: number[]; at: [number, number]; seen: number }
/** Cuts one live record into tapes of at most TAPE_TICKS ticks, each from one place. */
export function tapesOf(lines: Iterable<string>): Tape[] {
    const out: Tape[] = [];
    let self = '', at: { x: number; z: number; level: number } | undefined, now = -1, start = -1;
    let players = new Map<number, { c: number; x: number; z: number }>();
    let npcs = new Map<number, { id: number; x: number; z: number; far: number; target: number }>();
    let locs = new Map<string, { id: number; name: string; far: number }>(), own = -9;
    let tracks = new Map<number, Track>(), all: number[][] = [], fights: TapeFight[] = [], stock: TapeLoc[] = [];
    const open = new Map<number, TapeFight & { last: number }>();
    let place: { x: number; z: number; level: number } | undefined;
    const close = () => {
        if (place && now - start >= MIN_TICKS) {
            for (const f of open.values()) fights.push([f[0], now - start, f[2], f[3], f[4], 0, f[6]]);
            for (const t of tracks.values()) t.path.push(now - start - t.seen, 0, 0);
            out.push({ x: place.x, z: place.z, l: place.level, n: now - start, p: all as unknown as TapePlayer[], f: fights, s: stock });
        }
        tracks = new Map(); all = []; fights = []; stock = []; open.clear(); place = undefined;
    };
    const frame = () => {
        if (!at) return;
        if (place && (place.level !== at.level || Math.max(Math.abs(place.x - at.x), Math.abs(place.z - at.z)) > 8 || now - start >= TAPE_TICKS)) close();
        if (!place) { place = { ...at }; start = now; }
        const t = now - start;
        for (const [index, k] of tracks) if (!players.has(index)) { k.path.push(t - k.seen, 0, 0); tracks.delete(index); }
        for (const [index, p] of players) {
            const k = tracks.get(index);
            if (!k) {
                const path = [p.c, t, p.x - place.x, p.z - place.z];
                tracks.set(index, { nth: all.push(path) - 1, path, at: [p.x, p.z], seen: t });
                continue;
            }
            if (k.at[0] === p.x && k.at[1] === p.z) continue;
            k.path.push(t - k.seen, p.x - k.at[0], p.z - k.at[1]);
            k.at = [p.x, p.z]; k.seen = t;
        }
        for (const [index, n] of npcs) {
            const by = n.target >= 32768 ? tracks.get(n.target - 32768) : undefined, f = open.get(index);
            if (by && f) f.last = t;
            else if (by) open.set(index, Object.assign([t, t, n.id, n.x - place.x, n.z - place.z, 0, by.nth] as TapeFight, { last: t }));
        }
        for (const [index, f] of open) {
            const n = npcs.get(index);
            if (n && t - f.last <= 8) continue;
            open.delete(index);
            // A pickpocket turns a knight for 2 ticks and a monster that leaves the edge of the view is not dead.
            if (f.last - f[0] >= 8) fights.push([f[0], f.last, f[2], f[3], f[4], n ? 0 : 1, f[6]]);
        }
    };
    for (const line of lines) {
        if (line[6] !== 's' && line[6] !== 'p') continue;
        const t = Number(TICK.exec(line)?.[1] ?? -1);
        if (t < now || t - now > 5) { close(); players.clear(); npcs.clear(); locs.clear(); }
        now = t;
        const me = SELF.exec(line);
        if (me) { self = me[1]!; at = { x: Number(me[2]), z: Number(me[3]), level: Number(me[4]) }; }
        if (OWN.test(line)) own = t;
        const p = part(line, 'nearbyPlayers'), n = part(line, 'nearbyNpcs'), l = part(line, 'nearbyLocs');
        if (p !== undefined) players = new Map([...p.matchAll(PLAYER)].filter(m => m[2]!.toLowerCase() !== self.toLowerCase())
            .map(m => [Number(m[1]), { c: Number(m[3]), x: Number(m[4]), z: Number(m[5])}]));
        if (n !== undefined) {
            const seen = new Map([...n.matchAll(NPC)].filter(m => Number(m[3]) > 0)
                .map(m => [Number(m[2]), { id: Number(m[1]), x: Number(m[4]), z: Number(m[5]), far: Number(m[6]), target: Number(m[7]) }]));
            // At the edge of the view a monster that is gone can have walked away: its fight ends with no death.
            for (const [index, old] of npcs) if (!seen.has(index) && old.far > VIEW - 4 && open.has(index)) {
                const f = open.get(index)!;
                open.delete(index);
                if (f.last - f[0] >= 8) fights.push([f[0], f.last, f[2], f[3], f[4], 0, f[6]]);
            }
            npcs = seen;
        }
        frame();
        if (l !== undefined && place) {
            const seen = new Map([...l.matchAll(LOC)].map(m => [`${m[3]} ${m[4]}`, { id: Number(m[1]), name: m[2]!, far: Number(m[5]) }]));
            for (const [key, v] of seen) {
                const old = locs.get(key);
                if (!old || old.id === v.id) continue;
                const [x, z] = key.split(' ').map(Number) as [number, number];
                const back = stock.findLast(s => s[1] === x - place!.x && s[2] === z - place!.z && s[5] < 0);
                if (back && back[3] === v.id) back[5] = now - start - back[0];
                else if (EMPTY.test(v.name) && !EMPTY.test(old.name) && !(old.far <= 2 && now - own <= 1)) stock.push([now - start, x - place.x, z - place.z, old.id, v.id, -1]);
            }
            for (const [key, v] of seen) locs.set(key, v);
            if (locs.size > 6_000) locs = seen;
        }
    }
    close();
    // A change with no end in view can be a door that stays open or a rock that comes back: only a pair is a taken stock.
    for (const tape of out) tape.s.splice(0, Infinity, ...tape.s.filter(s => s[5] > 0));
    return out;
}

/** Keeps for each spot a fair sample of `ticks` ticks from all tapes: the empty ones count too, or the world is too full. */
export function sample(tapes: readonly Tape[], ticks: number, random: () => number): Tape[] {
    const spots = new Map<string, Tape[]>();
    for (const t of tapes) { const key = spotKey(t.x, t.z, t.l); (spots.get(key) ?? spots.set(key, []).get(key)!).push(t); }
    return [...spots.keys()].sort().flatMap(key => {
        const list = spots.get(key)!.map(t => ({ t, r: random() })).sort((a, b) => a.r - b.r);
        let sum = 0;
        return list.filter(({ t }) => sum < ticks && (sum += t.n) > 0).map(({ t }) => t);
    });
}

function* linesOf(file: string): Generator<string> {
    const raw = gunzipSync(readFileSync(file), { finishFlush: constants.Z_SYNC_FLUSH });
    for (let from = 0; from < raw.length;) {
        let to = raw.indexOf(10, from);
        if (to < 0) to = raw.length;
        yield raw.toString('latin1', from, to);
        from = to + 1;
    }
}

if (import.meta.main) {
    const root = resolve(import.meta.dir, '..');
    const { values } = parseArgs({ options: { write: { type: 'boolean' }, base: { type: 'string', default: mainCheckout(root) }, ticks: { type: 'string', default: '1500' }, part: { type: 'string' } } });
    const dir = join(values.base, '.practice', 'ticks');
    const files = (readdirSync(dir, { recursive: true }) as string[]).filter(f => f.endsWith('.ticks.ndjson.gz')).sort().map(f => join(dir, f)).filter(f => statSync(f).size > 20_000);
    if (values.part) {
        const [k, of] = values.part.split('/').map(Number) as [number, number], tapes: Tape[] = [];
        let torn = 0;
        for (const file of files.filter((_, i) => i % of === k)) {
            try {
                const lines = linesOf(file), meta = lines.next().value as string;
                if (meta.includes('"server":"') && !/"server":"(?:localhost|127\.|\[::1)/.test(meta)) tapes.push(...tapesOf(lines));
            } catch { torn++; }
        }
        process.stdout.write(JSON.stringify({ torn, tapes }));
    } else {
        const PARTS = 3;
        const parts = await Promise.all(Array.from({ length: PARTS }, async (_, k) => {
            const proc = Bun.spawn([process.execPath, import.meta.path, '--part', `${k}/${PARTS}`, '--base', values.base], { stdout: 'pipe', stderr: 'inherit', windowsHide: true });
            return JSON.parse(await new Response(proc.stdout).text()) as { torn: number; tapes: Tape[] };
        }));
        const all = parts.flatMap(p => p.tapes), kept = sample(all, Number(values.ticks), shelfRandom('live tapes'));
        const sum = (list: readonly Tape[]) => {
            const ticks = list.reduce((n, t) => n + t.n, 0), seen = list.reduce((n, t) => n + t.p.reduce((m, p) => { let s = 0; for (let i = 4; i < p.length; i += 3) s += p[i]!; return m + s; }, 0), 0);
            return `${list.length} tapes, ${ticks} ticks, ${(seen / ticks).toFixed(2)} players in view, ${list.reduce((n, t) => n + t.f.length, 0)} fights, ${list.reduce((n, t) => n + t.s.length, 0)} taken stocks`;
        };
        const zip = gzipSync(JSON.stringify(kept), { level: 9 });
        console.log(`${files.length} records, ${parts.reduce((n, p) => n + p.torn, 0)} not readable: ${sum(all)}`);
        console.log(`Kept: ${sum(kept)}, ${new Set(kept.map(t => spotKey(t.x, t.z, t.l))).size} spots, ${(zip.length / 1024).toFixed(0)} KB`);
        if (values.write) writeFileSync(TAPE_FILE, zip);
    }
}
