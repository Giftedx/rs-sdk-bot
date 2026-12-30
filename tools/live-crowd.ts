// Fits packages/practice/src/live-crowd.json, the other players of a practice world (SIM_LIVE_CROWD), to the live tick
// records (.practice/ticks): how many of the monsters near an account of ours another player fights, how long such a fight
// takes, how often another player uses a pipe that holds one player at a time, and how often other players empty each rock,
// tree and stall.
// The file holds monster ids and map squares, and no player name.
// Usage: bun tools/live-crowd.ts [--write] [--base <checkout with the live records>]
//        bun tools/live-crowd.ts --feed <file.jsonl> [--write] puts the places that tools/live-crowd-feed.ts watched over those
//        of the file and keeps the others.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { constants, gunzipSync } from 'node:zlib';
import { mainCheckout } from '../packages/core/src/heavy-admission';
import { CROWD_FILE, crowdKey, LOCKS, type Crowd, type CrowdFight, type CrowdStock } from '../packages/practice/src/live-crowd';

const NPC = /"kind":"npc","id":(\d+),"index":(\d+),"name":"[^"]*","combatLevel":(\d+),"x":(\d+),"z":(\d+).*?"distance":(\d+).*?"targetIndex":(-?\d+)/g;
const PLAYER = /"kind":"player","index":(\d+),"name":"([^"]*)","combatLevel":\d+,"x":\d+,"z":\d+,"worldX":(\d+),"worldZ":(\d+)/g;
const TICK = /"t":(\d+)/, SELF = /"player":\{.*?"worldX":(\d+),"worldZ":(\d+)(?:,"level":(\d))?/;
const LOC = /\{"id":(\d+),"name":"([^"]*)","x":(\d+),"z":(\d+),"level":\d+,"distance":(\d+)/g;
/** The locs that a player empties and that come back alone. A door or a chest is no stock. */
export const FULL = /^(?:Rocks\b.*|.*\b[Tt]ree|Oak|Willow|Maple|Yew|.* stall)$/; export const EMPTY = /^(?:Tree stump|Market stall)$/;
/** An empty rock has the name of a full one. */
export const EMPTY_ROCKS: ReadonlySet<number> = new Set([450, 451, 452, 453]);
/** Our account can empty what stands this near, and no message tells it apart from a player beside us. */
export const OURS = 2;
/** The server keeps a monster for its fighter for this long after a hit. A shorter look at a player is no fight: a pickpocket turns a knight for 2 ticks. */
export const FIGHT_TICKS = 8;
/** The distance at which monsters, pipes and players are in view. */
const VIEW = 14;

export interface FightSum { seen: number; fights: number; deaths: number; ticks: number }
export interface LockSum { watched: number; entries: number }
/** One rock, tree or stall: its full and empty loc, the ticks in view of each, and how often another player emptied it. */
export interface StockSum { full: number; empty: number; fullTicks: number; emptyTicks: number; takes: number }
export interface CrowdSums { npcs: Map<string, FightSum>; locks: Map<string, LockSum>; stock: Map<string, StockSum> }
export const crowdSums = (): CrowdSums => ({ npcs: new Map(), locks: new Map(), stock: new Map() });

/** Follows the rocks, trees and stalls in view of one record. What stands within OURS tiles of our account does not count, and one that was emptied there counts again when it is full. */
function stockWatch(stock: Map<string, StockSum>) {
    interface Seen { id: number; empty: boolean; since: number; ours: boolean; taken: boolean }
    const view = new Map<string, Seen>();
    const settle = (key: string, v: Seen, now: number) => {
        const s = stock.get(key) ?? stock.set(key, { full: 0, empty: 0, fullTicks: 0, emptyTicks: 0, takes: 0 }).get(key)!;
        s[v.empty ? 'empty' : 'full'] = v.id;
        if (v.ours) return;
        s[v.empty ? 'emptyTicks' : 'fullTicks'] += now - v.since;
        if (v.taken) s.takes++;
    };
    return {
        list(now: number, level: number, list: string) {
            const seen = new Set<string>();
            for (const [, id, name, x, z, far] of list.matchAll(LOC)) {
                const loc = Number(id), empty = EMPTY.test(name!) || EMPTY_ROCKS.has(loc);
                if (!empty && !FULL.test(name!)) continue;
                const key = `${x} ${z} ${level}`, old = view.get(key), near = Number(far) <= OURS;
                seen.add(key);
                const ours = near || empty && !!old?.ours;
                if (old && old.id === loc && old.ours === ours) continue;
                if (old) settle(key, old, now);
                view.set(key, { id: loc, empty, since: now, ours, taken: empty && !!old && !old.empty });
            }
            for (const [key, v] of view) if (!seen.has(key)) { settle(key, v, now); view.delete(key); }
        },
        close(now: number) { for (const [key, v] of view) settle(key, v, now); view.clear(); },
    };
}

/**
 * How often other players empty each rock, tree and stall. One of them is not in view long enough for a rate of its own, so
 * it leans on the others of its kind in the same map square with the weight of KIND_TICKS ticks.
 */
const KIND_TICKS = 1_000;
export function stockOf(stock: ReadonlyMap<string, StockSum>, minTakes = 3, kindTicks = KIND_TICKS): Record<string, CrowdStock> {
    const kind = (key: string, s: StockSum) => { const [x, z] = key.split(' ').map(Number) as [number, number]; return crowdKey(s.full, x, z); };
    const kinds = new Map<string, StockSum>();
    for (const [key, s] of stock) {
        if (!s.full) continue;
        const k = kinds.get(kind(key, s)) ?? kinds.set(kind(key, s), { full: s.full, empty: 0, fullTicks: 0, emptyTicks: 0, takes: 0 }).get(kind(key, s))!;
        k.fullTicks += s.fullTicks; k.emptyTicks += s.emptyTicks; k.takes += s.takes; k.empty ||= s.empty;
    }
    return Object.fromEntries([...stock].sort(([a], [b]) => a.localeCompare(b)).flatMap(([key, s]) => {
        const k = s.full ? kinds.get(kind(key, s))! : undefined;
        if (!k || k.takes < minTakes || !k.empty) return [];
        const hold = Math.max(1, Math.round(k.emptyTicks / k.takes));
        // A stump that stands for the whole watch shows no take, so the empty ticks give the takes when they stand for more.
        const takes = Math.max(s.takes, s.emptyTicks / hold), rate = Math.min(1, (takes + kindTicks * k.takes / Math.max(1, k.fullTicks)) / (s.fullTicks + kindTicks));
        return [[key, [s.full, s.empty || k.empty, Math.round(100_000 * rate), hold] as const]];
    }));
}

/** The part of a list in one record line: a state line holds the whole list when the list changed. */
export function part(line: string, name: string): string | undefined {
    const from = line.indexOf(`"${name}":[`);
    if (from < 0) return undefined;
    // A list of objects ends at the first `]` that follows a `}`, or at once.
    const open = from + name.length + 4;
    if (line[open] === ']') return '';
    const next = ['"nearbyNpcs":[', '"nearbyPlayers":[', '"nearbyLocs":[', '"groundItems":['].map(n => line.indexOf(n, open)).filter(i => i > 0);
    return line.slice(open, next.length ? Math.min(...next) : undefined);
}

/** Adds the lines of one live record. A monster is taken while it faces a player in view that is not our account. */
export function addRecord(lines: Iterable<string>, sums: CrowdSums): void {
    const watch = stockWatch(sums.stock);
    let level = 0;
    let tick = -1, at: { x: number; z: number } | undefined, others = new Set<number>();
    let npcs: { key: string; index: number; far: number; target: number }[] = [];
    const fights = new Map<number, { key: string; from: number; to: number; far: number }>(), inside = new Map<string, number>();
    for (const line of lines) {
        if (line[6] !== 's' && line[6] !== 'p') continue;
        const now = Number(TICK.exec(line)?.[1] ?? -1), passed = tick >= 0 && now > tick ? Math.min(now - tick, 5) : 0;
        for (const n of npcs) (sums.npcs.get(n.key) ?? sums.npcs.set(n.key, { seen: 0, fights: 0, deaths: 0, ticks: 0 }).get(n.key)!).seen += passed;
        const self = SELF.exec(line);
        if (tick >= 0 && (now < tick || now - tick > 5 || self && Number(self[3] ?? 0) !== level)) watch.close(tick);
        if (self) { at = { x: Number(self[1]), z: Number(self[2]) }; level = Number(self[3] ?? 0); }
        const locs = part(line, 'nearbyLocs');
        if (locs !== undefined) watch.list(now, level, locs);
        for (const [name, l] of Object.entries(LOCKS)) if (at && Math.max(Math.abs(at.x - l.x), Math.abs(at.z - l.z)) <= VIEW) {
            const sum = sums.locks.get(name) ?? sums.locks.set(name, { watched: 0, entries: 0 }).get(name)!;
            sum.watched += passed;
        }
        tick = now;
        const players = part(line, 'nearbyPlayers'), list = part(line, 'nearbyNpcs');
        if (players !== undefined) {
            others = new Set();
            for (const [, index, who, x, z] of players.matchAll(PLAYER)) {
                others.add(32768 + Number(index));
                for (const [name, l] of Object.entries(LOCKS)) if (Number(x) === l.x && Number(z) >= l.z && Number(z) <= l.z + l.depth) {
                    const key = `${name} ${who}`;
                    const sum = sums.locks.get(name);
                    if (sum && now - (inside.get(key) ?? -Infinity) > l.lock) sum.entries++;
                    inside.set(key, now);
                }
            }
        }
        if (list === undefined && players === undefined) continue;
        if (list !== undefined) npcs = [...list.matchAll(NPC)].filter(m => Number(m[3]) > 0)
            .map(m => ({ key: crowdKey(Number(m[1]), Number(m[4]), Number(m[5])), index: Number(m[2]), far: Number(m[6]), target: Number(m[7]) }));
        const there = new Set(npcs.map(n => n.index));
        for (const n of npcs) if (others.has(n.target)) {
            const fight = fights.get(n.index);
            if (fight) { fight.to = now; fight.far = n.far; } else fights.set(n.index, { key: n.key, from: now, to: now, far: n.far });
        }
        for (const [index, f] of fights) if (!there.has(index) || now - f.to > FIGHT_TICKS) {
            fights.delete(index);
            const sum = sums.npcs.get(f.key);
            if (!sum || f.to - f.from < FIGHT_TICKS) continue;
            sum.fights++;
            // A monster that is gone from the middle of the view is dead. One at the edge can have left the view.
            if (!there.has(index) && f.far <= VIEW - 4) sum.deaths++;
            sum.ticks += f.to - f.from;
        }
    }
    watch.close(tick);
}

/** The monsters with at least `minFights` fights of other players and a share of 1% or more, and the pipes with an entry. */
export function crowdOf(sums: CrowdSums, minFights = 5, kindTicks = KIND_TICKS): Crowd {
    const round = (n: number, by: number) => Math.round(n * by) / by;
    const npcs = [...sums.npcs].filter(([, s]) => s.fights >= minFights && s.ticks / s.seen >= 0.01)
        .sort(([a], [b]) => parseInt(a) - parseInt(b) || a.localeCompare(b))
        .map(([key, s]) => [key, { share: round(s.ticks / s.seen, 1000), hold: Math.max(1, Math.round(s.ticks / s.fights)), dies: round(s.deaths / s.fights, 100) }] as const);
    const locks = [...sums.locks].filter(([, s]) => s.entries > 0)
        .map(([name, s]) => [name, Math.max(1, Math.round(s.watched / s.entries - LOCKS[name]!.lock))] as const);
    return { npcs: Object.fromEntries(npcs), locks: Object.fromEntries(locks), stock: stockOf(sums.stock, 3, kindTicks) };
}

/** One line of tools/live-crowd-feed.ts: the sums of one pass over one region. */
export interface FeedPass { npcs: [string, FightSum][]; stock: [string, StockSum][] }
/** Adds up the passes of the world feed. */
export function addFeed(passes: Iterable<FeedPass>, sums: CrowdSums = crowdSums()): CrowdSums {
    for (const p of passes) {
        for (const [key, s] of p.npcs) {
            const sum = sums.npcs.get(key) ?? sums.npcs.set(key, { seen: 0, fights: 0, deaths: 0, ticks: 0 }).get(key)!;
            for (const k of ['seen', 'fights', 'deaths', 'ticks'] as const) sum[k] += s[k];
        }
        for (const [key, s] of p.stock) {
            const sum = sums.stock.get(key) ?? sums.stock.set(key, { full: s.full, empty: 0, fullTicks: 0, emptyTicks: 0, takes: 0 }).get(key)!;
            sum.empty ||= s.empty;
            for (const k of ['fullTicks', 'emptyTicks', 'takes'] as const) sum[k] += s[k];
        }
    }
    return sums;
}
/** The ticks of a monster, or of a rock, that a place needs before the feed replaces its row. */
const FEED_TICKS = 1_000;
/** The feed watches each rock for thousands of ticks, so a rock that nobody visits stays full beside a busy one. */
const FEED_KIND_TICKS = 100;
/**
 * The six iron rocks of the Ardougne Zoo mine get no row, because live-tapes.json.gz already plays the players there. A pack
 * of 25 ores took two live accounts 72 to 104 ticks, and a third with two rivals about 105 (4.18 ticks an ore). In practice
 * a pack takes 80 ticks alone, 88 to 100 with the recorded players, and 120 to 129 with the takes of the feed on top.
 */
export const ZOO_ROCKS = ['2602 3233 0', '2602 3234 0', '2602 3236 0', '2605 3233 0', '2605 3235 0', '2605 3237 0'];
/**
 * `base` with each place that the feed watched for long enough: a new row, or no row where no other player came. A monster of
 * `base` with too few fights for a new row keeps its hold and gets the measured share, so a bench case that names it still finds it.
 */
export function withFeed(base: Crowd, sums: CrowdSums): Crowd {
    const fresh = crowdOf(sums, 5, FEED_KIND_TICKS), npcs: Record<string, CrowdFight> = { ...base.npcs }, stock: Record<string, CrowdStock> = { ...base.stock };
    for (const [key, s] of sums.npcs) if (s.seen >= FEED_TICKS) {
        const row = fresh.npcs[key] ?? (npcs[key] && { ...npcs[key], share: Math.round(1000 * s.ticks / s.seen) / 1000 });
        if (row) npcs[key] = row;
    }
    for (const [key, s] of sums.stock) if (s.fullTicks + s.emptyTicks >= FEED_TICKS) { delete stock[key]; if (fresh.stock[key]) stock[key] = fresh.stock[key]; }
    for (const key of ZOO_ROCKS) delete stock[key];
    const sorted = <T>(rows: Record<string, T>, by: (a: string, b: string) => number) => Object.fromEntries(Object.entries(rows).sort(([a], [b]) => by(a, b)));
    return { npcs: sorted(npcs, (a, b) => parseInt(a) - parseInt(b) || a.localeCompare(b)), locks: base.locks, stock: sorted(stock, (a, b) => a.localeCompare(b)) };
}

/** The start of each gzip member that tick-record.ts writes: no flags and no time. */
const MEMBER = Buffer.from('1f8b080000000000', 'hex');
/** The lines of a tick record. */
export function* linesOf(file: string): Generator<string> {
    // A record is a row of gzip members of 256 KB (tick-record.ts). One long record holds over 1 GB of text, so one
    // member at a time is unpacked. The last member of a record that still grows can be torn.
    const packed = readFileSync(file);
    let rest = '';
    for (let at = 0; at < packed.length;) {
        const next = packed.indexOf(MEMBER, at + 1), end = next < 0 ? packed.length : next;
        const raw = gunzipSync(packed.subarray(at, end), { finishFlush: constants.Z_SYNC_FLUSH });
        at = end;
        let from = 0;
        for (let to = raw.indexOf(10); to >= 0; to = raw.indexOf(10, from)) {
            yield rest + raw.toString('latin1', from, to);
            rest = '';
            from = to + 1;
        }
        rest += raw.toString('latin1', from);
    }
    if (rest) yield rest;
}

if (import.meta.main) {
    const root = resolve(import.meta.dir, '..');
    const { values } = parseArgs({ options: { write: { type: 'boolean' }, feed: { type: 'string' }, base: { type: 'string', default: mainCheckout(root) } } });
    const dir = join(values.base, '.practice', 'ticks'), sums = crowdSums();
    let read = 0, practice = 0, torn = 0;
    const files = values.feed ? [] : (readdirSync(dir, { recursive: true }) as string[]).filter(f => f.endsWith('.ticks.ndjson.gz')).map(f => join(dir, f)).filter(f => statSync(f).size > 20_000);
    if (values.feed) addFeed(readFileSync(values.feed, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as FeedPass), sums);
    else for (const file of files) {
        try {
            const lines = linesOf(file), meta = lines.next().value as string;
            if (/"server":"(?:localhost|127\.|\[::1)/.test(meta) || !meta.includes('"server":"')) { practice++; continue; }
            addRecord(lines, sums);
            read++;
        } catch (e) { torn++; console.error(`${file}: ${String(e).slice(0, 120)}`); }
    }
    const crowd = values.feed ? withFeed(JSON.parse(readFileSync(CROWD_FILE, 'utf8')) as Crowd, sums) : crowdOf(sums), text = JSON.stringify(crowd, null, 1).replace(/\{\s+"share": ([\d.]+),\s+"hold": (\d+),\s+"dies": ([\d.]+)\s+\}/g, '{ "share": $1, "hold": $2, "dies": $3 }').replace(/\[\s+(\d+),\s+(\d+),\s+(\d+),\s+(\d+)\s+\]/g, '[$1, $2, $3, $4]') + '\n';
    console.log(`${read} live records read, ${practice} of practice left out, ${torn} not readable: ${Object.keys(crowd.npcs).length} monster places, ${Object.keys(crowd.locks).length} obstacles, ${Object.keys(crowd.stock).length} rocks, trees and stalls.`);
    const busiest = Object.entries(crowd.npcs).sort(([, a], [, b]) => b.share - a.share).slice(0, 12);
    console.log(`Most taken: ${busiest.map(([key, f]) => `${key} ${(100 * f.share).toFixed(0)}% for ${f.hold} t, ${(100 * f.dies).toFixed(0)}% die`).join(', ')}`);
    console.log(`Obstacles: ${[...sums.locks].map(([name, s]) => `${name} ${s.entries} players in ${s.watched} t`).join(', ')}`);
    if (values.write) writeFileSync(CROWD_FILE, text);
    else console.log(existsSync(CROWD_FILE) && readFileSync(CROWD_FILE, 'utf8') === text ? 'live-crowd.json is current' : 'live-crowd.json is stale: run with --write');
}
