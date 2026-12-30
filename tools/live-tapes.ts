// Fits packages/practice/src/live-tapes.json.gz, the recordings of other players that a practice world plays back
// (SIM_LIVE_CROWD), from the live tick records (.practice/ticks): where each player in view stood on each tick, which
// monster it fought, and whether that monster died.
// The file holds map tiles, monster ids and combat levels, and no player name.
// Usage: bun tools/live-tapes.ts [--write] [--base <checkout with the live records>] [--ticks 1500] [--square 45_153] [--feed <file.jsonl>]
//   --ticks   the ticks that each spot keeps. A camp where an account stays for hours needs 6000 to show each live crowd
//   --feed    puts the tapes of tools/live-crowd-feed.ts over those near the same places and keeps the others
//   --square  fits the tapes of that map square alone and keeps the others of the file, so no other place of a route changes
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import { mainCheckout } from '../packages/core/src/heavy-admission';
import { shelfRandom } from '../packages/practice/src/live-shelves';
import { readTapes, spotKey, TAPE_FILE, TAPE_REACH, TAPE_TICKS, type Tape, type TapeFight, type TapePlayer } from '../packages/practice/src/live-tapes';
import { linesOf, part } from './live-crowd';

const PLAYER = /"kind":"player","index":(\d+),"name":"([^"]*)","combatLevel":(\d+),"x":\d+,"z":\d+,"worldX":(\d+),"worldZ":(\d+)/g;
const NPC = /"kind":"npc","id":(\d+),"index":(\d+),"name":"[^"]*","combatLevel":(\d+),"x":(\d+),"z":(\d+).*?"distance":(\d+).*?"targetIndex":(-?\d+)/g;
const SELF = /"player":\{"name":"([^"]*)".*?"worldX":(\d+),"worldZ":(\d+),"level":(\d)/;
const TICK = /"t":(\d+)/;
/** A tape needs the view of a whole room: a shorter look at a place is a walk past it. */
const MIN_TICKS = 20;
/** Players in view leave it at 15 tiles. */
export const VIEW = 15;

interface Track { nth: number; path: number[]; at: [number, number]; seen: number }
/** Cuts one live record into tapes of at most TAPE_TICKS ticks, each from one place. */
export function tapesOf(lines: Iterable<string>): Tape[] {
    const out: Tape[] = [];
    let self = '', at: { x: number; z: number; level: number } | undefined, now = -1, start = -1;
    let players = new Map<number, { c: number; x: number; z: number }>();
    let npcs = new Map<number, { id: number; x: number; z: number; far: number; target: number }>();
    let tracks = new Map<number, Track>(), all: number[][] = [], fights: TapeFight[] = [];
    const open = new Map<number, TapeFight & { last: number }>();
    let place: { x: number; z: number; level: number } | undefined;
    const close = () => {
        if (place && now - start >= MIN_TICKS) {
            for (const f of open.values()) fights.push([f[0], now - start, f[2], f[3], f[4], 0, f[6]]);
            for (const t of tracks.values()) t.path.push(now - start - t.seen, 0, 0);
            out.push({ x: place.x, z: place.z, l: place.level, n: now - start, p: all as unknown as TapePlayer[], f: fights });
        }
        tracks = new Map(); all = []; fights = []; open.clear(); place = undefined;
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
        if (t < now || t - now > 5) { close(); players.clear(); npcs.clear(); }
        now = t;
        const me = SELF.exec(line);
        if (me) { self = me[1]!; at = { x: Number(me[2]), z: Number(me[3]), level: Number(me[4]) }; }
        const p = part(line, 'nearbyPlayers'), n = part(line, 'nearbyNpcs');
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
    }
    close();
    return out;
}

/** The players that a tape shows, as a mean over its ticks. */
const crowdedness = (t: Tape): number => t.p.reduce((n, p) => { for (let i = 4; i < p.length; i += 3) n += p[i]!; return n; }, 0) / t.n;

/**
 * Keeps for each spot about `ticks` ticks of all tapes: the empty ones count too, or the world is too full. A spot keeps a
 * few tapes of up to TAPE_TICKS ticks, so a free draw can show a busy place empty. The tapes of a spot are ordered by the players that they
 * show, and each n-th one is kept.
 */
export function sample(tapes: readonly Tape[], ticks: number, random: () => number): Tape[] {
    const spots = new Map<string, Tape[]>();
    for (const t of tapes) { const key = spotKey(t.x, t.z, t.l); (spots.get(key) ?? spots.set(key, []).get(key)!).push(t); }
    return [...spots.keys()].sort().flatMap(key => {
        const list = spots.get(key)!.map(t => ({ t, busy: crowdedness(t), r: random() })).sort((a, b) => a.busy - b.busy || a.r - b.r).map(({ t }) => t);
        const every = list.reduce((n, t) => n + t.n, 0) / ticks;
        if (every <= 1) return list;
        const kept: Tape[] = [];
        for (let at = random() * every; at < list.length; at += every) kept.push(list[Math.floor(at)]!);
        return kept.length ? kept : [list[Math.floor(random() * list.length)]!];
    });
}

/** The tapes of `file` with those of one map square replaced. */
export const withSquare = (file: readonly Tape[], square: string, tapes: readonly Tape[]): Tape[] => {
    const inside = (t: Tape) => `${t.x >> 6}_${t.z >> 6}` === square;
    return [...file.filter(t => !inside(t)), ...tapes.filter(inside)];
};

/** The tapes of one pass of the feed, with the hour (UTC) in which it ran. */
export const feedTapes = (pass: { at: string; tapes: readonly Tape[] }): Tape[] => pass.tapes.map(t => ({ ...t, h: new Date(pass.at).getUTCHours() }));
/** The ticks of a place that the feed must show before its tapes replace those of the file. */
const FEED_TICKS = 1_000;
/** The tapes of `file` with those near each place of `feed` replaced, so the old and the new crowd never play at one place. */
export function withFeed(file: readonly Tape[], feed: readonly Tape[]): Tape[] {
    const ticks = new Map<string, number>(), key = (t: Tape) => `${t.x} ${t.z} ${t.l}`;
    for (const t of feed) ticks.set(key(t), (ticks.get(key(t)) ?? 0) + t.n);
    const fresh = feed.filter(t => ticks.get(key(t))! >= FEED_TICKS), places = [...new Map(fresh.map(t => [key(t), t])).values()];
    return [...file.filter(t => !places.some(p => p.l === t.l && Math.max(Math.abs(p.x - t.x), Math.abs(p.z - t.z)) <= TAPE_REACH)), ...fresh];
}

if (import.meta.main) {
    const root = resolve(import.meta.dir, '..');
    const { values } = parseArgs({ options: { write: { type: 'boolean' }, base: { type: 'string', default: mainCheckout(root) }, ticks: { type: 'string', default: '1500' }, part: { type: 'string' }, square: { type: 'string' }, feed: { type: 'string' } } });
    const dir = join(values.base, '.practice', 'ticks');
    const files = values.feed ? [] : (readdirSync(dir, { recursive: true }) as string[]).filter(f => f.endsWith('.ticks.ndjson.gz')).sort().map(f => join(dir, f)).filter(f => statSync(f).size > 20_000);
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
        const parts = values.feed ? [{ torn: 0, tapes: readFileSync(values.feed, 'utf8').split('\n').filter(Boolean).flatMap(l => feedTapes(JSON.parse(l) as { at: string; tapes: Tape[] })) }] : await Promise.all(Array.from({ length: PARTS }, async (_, k) => {
            const proc = Bun.spawn([process.execPath, import.meta.path, '--part', `${k}/${PARTS}`, '--base', values.base], { stdout: 'pipe', stderr: 'inherit', windowsHide: true });
            return JSON.parse(await new Response(proc.stdout).text()) as { torn: number; tapes: Tape[] };
        }));
        const all = parts.flatMap(p => p.tapes), fair = sample(all, Number(values.ticks), shelfRandom('live tapes'));
        const kept = values.feed ? withFeed(readTapes(), fair) : values.square ? withSquare(readTapes(), values.square, fair) : fair;
        const sum = (list: readonly Tape[]) => {
            const ticks = list.reduce((n, t) => n + t.n, 0), seen = list.reduce((n, t) => n + t.p.reduce((m, p) => { let s = 0; for (let i = 4; i < p.length; i += 3) s += p[i]!; return m + s; }, 0), 0);
            return `${list.length} tapes, ${ticks} ticks, ${(seen / ticks).toFixed(2)} players in view, ${list.reduce((n, t) => n + t.f.length, 0)} fights`;
        };
        const zip = gzipSync(JSON.stringify(kept), { level: 9 });
        console.log(`${values.feed ?? `${files.length} records`}, ${parts.reduce((n, p) => n + p.torn, 0)} not readable: ${sum(all)}`);
        console.log(`Kept: ${sum(kept)}, ${new Set(kept.map(t => spotKey(t.x, t.z, t.l))).size} spots, ${(zip.length / 1024).toFixed(0)} KB`);
        if (values.write) writeFileSync(TAPE_FILE, zip);
    }
}
