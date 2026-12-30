// Watches parts of the live world through the public world feed for the same sums that tools/live-crowd.ts reads from the
// tick records of our accounts: the monsters that other players fight, and the rocks, trees and stalls that they empty.
// The feed shows each place without a login, also the ones where no account of ours stood. It sends no locs of the
// Wilderness. Each pass appends one line for each region and holds no player name.
// `--tape` names places where it also records the players and fights in view, as an account that stands there sees them.
// Usage: bun tools/live-crowd-feed.ts --out <file.jsonl> --at "2904,9801 2690,3427" [--tape "2904,9808,0"] [--minutes 60] [--pass 300]
// Then: bun tools/live-crowd.ts --feed <file.jsonl> [--write] and bun tools/live-tapes.ts --feed <file.jsonl> [--write]
import { appendFileSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { RosterRow } from '../packages/core/src/roster-feed';
import { gameDialAddress, installGameWebSocketProxy, LIVE_SERVER } from '../packages/core/src/websocket-proxy';
import { crowdKey } from '../packages/practice/src/live-crowd';
import type { Place, Tape } from '../packages/practice/src/live-tapes';
import { crowdSums, EMPTY, EMPTY_ROCKS, FIGHT_TICKS, FULL, OURS, type CrowdSums, type FeedPass } from './live-crowd';
import { tapesOf, VIEW } from './live-tapes';

/** The largest side of an area that the feed takes (worldfeed.ts MAX_RECT_SIZE). */
export const SIDE = 384;
export interface Region { readonly x: number; readonly z: number }
/** The loc that the map puts on `x z level`, for each rock, tree and stall. */
export type FullLocs = ReadonlyMap<string, number>;
/** The step of each walk direction of the feed, north-west to south-east. */
const STEPS = [[-1, 1], [0, 1], [1, 1], [-1, 0], [1, 0], [-1, -1], [0, -1], [1, -1]] as const;

/** The Wilderness, where the feed sends no locs (worldfeed.ts isWilderness). */
const hidesLocs = (x: number, z: number) => x >= 2944 && x < 3392 && (z >= 3520 && z < 6400 || z >= 9920 && z < 12800);

interface Moved { x?: number; z?: number; l?: number; m?: readonly number[] }
interface Entity extends Moved { i: number; f?: 1; t?: number; fe?: number; hm?: readonly unknown[]; hp?: readonly [number, number] }
interface Zone { e: string; x: number; z: number; l: number; id?: number }
export interface FeedTick { t: 'tick'; k: number; reset?: 1; p?: Entity[]; n?: Entity[]; rp?: number[]; rn?: number[]; w?: Zone[] }

interface Fight { key: string; from: number; to: number; hit: boolean }

const place = (at: { x: number; z: number; l: number }, r: Moved) => {
    if (r.x !== undefined) { at.x = r.x; at.z = r.z!; at.l = r.l ?? at.l; }
    for (const step of r.m ?? []) if (STEPS[step]) { at.x += STEPS[step][0]; at.z += STEPS[step][1]; }
};

/**
 * Follows one region, tick by tick. A fight lasts from the first turn or hit to the last one, with no gap of more than
 * FIGHT_TICKS. `own` names the player slots of our accounts: their fights and rocks do not count.
 */
export function feedWatch(region: Region, full: FullLocs, own: ReadonlySet<number>, attackable: (id: number) => boolean,
    tape: { places: readonly Place[]; combat: ReadonlyMap<number, number> } = { places: [], combat: new Map() }) {
    const sums: CrowdSums = crowdSums();
    const players = new Map<number, { x: number; z: number; l: number }>();
    const npcs = new Map<number, { x: number; z: number; l: number; type: number; target: number; dead: boolean; hit: number; fight?: Fight }>();
    const locs = new Map<string, { id: number; since: number; empty: boolean; ours: boolean; taken: boolean }>();
    const views = tape.places.filter(p => p.x >= region.x + VIEW && p.x < region.x + SIDE - VIEW && p.z >= region.z + VIEW && p.z < region.z + SIDE - VIEW).map(at => ({ at, lines: [] as string[] }));
    /** The tick as a tick record of an account at `at` holds it. A pickpocket is no fight, so it does not show. */
    const line = (at: Place, now: number) => {
        const far = (e: { x: number; z: number; l: number }) => e.l === at.level ? Math.max(Math.abs(e.x - at.x), Math.abs(e.z - at.z)) : Infinity;
        const seen = [...players].filter(([slot, p]) => !own.has(slot) && far(p) <= VIEW)
            .map(([slot, p]) => `{"kind":"player","index":${slot},"name":"p${slot}","combatLevel":${tape.combat.get(slot) ?? 3},"x":0,"z":0,"worldX":${p.x},"worldZ":${p.z}}`);
        const near = [...npcs].filter(([, n]) => attackable(n.type) && far(n) <= VIEW)
            .map(([nid, n]) => `{"kind":"npc","id":${n.type},"index":${nid},"name":"n","combatLevel":1,"x":${n.x},"z":${n.z},"distance":${far(n)},"targetIndex":${n.fight?.hit ? n.target : -1}}`);
        return `{"k":"s","t":${now},"d":{"player":{"name":"-","worldX":${at.x},"worldZ":${at.z},"level":${at.level}},"nearbyNpcs":[${near}],"nearbyPlayers":[${seen}]}}`;
    };
    let first = -1, last = -1;
    const inside = (x: number, z: number) => x >= region.x && x < region.x + SIDE && z >= region.z && z < region.z + SIDE && !hidesLocs(x, z);
    const npcSum = (key: string) => sums.npcs.get(key) ?? sums.npcs.set(key, { seen: 0, fights: 0, deaths: 0, ticks: 0 }).get(key)!;
    // A pickpocket turns a monster to the thief too, but it does no hit.
    const endFight = (n: { fight?: Fight; dead: boolean }) => {
        const f = n.fight;
        n.fight = undefined;
        if (!f?.hit) return;
        const sum = npcSum(f.key);
        sum.fights++; sum.ticks += f.to - f.from;
        if (n.dead) sum.deaths++;
    };
    const settle = (key: string, now: number) => {
        const v = locs.get(key)!, id = full.get(key)!;
        const s = sums.stock.get(key) ?? sums.stock.set(key, { full: id, empty: 0, fullTicks: 0, emptyTicks: 0, takes: 0 }).get(key)!;
        if (v.empty) s.empty = v.id;
        if (v.ours) return;
        s[v.empty ? 'emptyTicks' : 'fullTicks'] += now - v.since;
        if (v.taken) s.takes++;
    };
    return {
        tick(m: FeedTick) {
            const passed = last < 0 ? 0 : Math.min(m.k - last, 5), start = first < 0;
            if (start) {
                first = m.k;
                for (const [key, id] of full) { const [x, z] = key.split(' ').map(Number); if (inside(x!, z!)) locs.set(key, { id, since: m.k, empty: false, ours: false, taken: false }); }
            }
            for (const n of npcs.values()) if (attackable(n.type)) npcSum(crowdKey(n.type, n.x, n.z)).seen += passed;
            last = m.k;
            for (const r of m.p ?? []) { const at = r.f || !players.has(r.i) ? { x: 0, z: 0, l: 0 } : players.get(r.i)!; place(at, r); players.set(r.i, at); }
            for (const i of m.rp ?? []) players.delete(i);
            for (const r of m.n ?? []) {
                let n = npcs.get(r.i);
                if (r.f || !n) { if (n) endFight(n); n = { x: 0, z: 0, l: 0, type: r.t ?? -1, target: -1, dead: false, hit: -1 }; npcs.set(r.i, n); }
                place(n, r);
                n.type = r.t ?? n.type;
                n.target = r.fe ?? n.target;
                if (r.hm) n.hit = m.k;
                if (r.hp) n.dead = r.hp[0] === 0;
            }
            for (const i of m.rn ?? []) { const n = npcs.get(i); if (n) endFight(n); npcs.delete(i); }
            for (const n of npcs.values()) {
                const ours = own.has(n.target - 32768), hit = n.hit === m.k;
                if (attackable(n.type) && !ours && (hit || n.target >= 32768)) {
                    n.fight ??= { key: crowdKey(n.type, n.x, n.z), from: m.k, to: m.k, hit };
                    n.fight.to = m.k;
                    n.fight.hit ||= hit;
                } else if (n.fight && (ours || m.k - n.fight.to > FIGHT_TICKS)) endFight(n);
            }
            for (const v of views) v.lines.push(line(v.at, m.k));
            for (const w of m.w ?? []) {
                if (w.e !== 'la' && w.e !== 'ld') continue;
                const key = `${w.x} ${w.z} ${w.l}`, old = locs.get(key);
                if (!old) continue;
                const id = w.e === 'la' ? w.id! : full.get(key)!, empty = id !== full.get(key);
                if (id === old.id) continue;
                settle(key, m.k);
                const ours = empty && [...own].some(i => { const p = players.get(i); return p && p.l === w.l && Math.max(Math.abs(p.x - w.x), Math.abs(p.z - w.z)) <= OURS; });
                // The first tick gives the state of each rock, not an event.
                locs.set(key, { id, since: m.k, empty, ours, taken: empty && !start });
            }
        },
        /** The sums up to the last tick, with the ticks watched and the players in the region at the end. */
        close() {
            for (const n of npcs.values()) endFight(n);
            for (const key of locs.keys()) settle(key, last);
            return { sums, ticks: Math.max(0, last - first), players: players.size, tapes: views.flatMap(v => tapesOf(v.lines)) };
        },
    };
}

/** The sums of one pass as a line of the record holds them: also each rock, tree and stall that nobody came to, or the chance of a take comes out too high. */
export const passOf = (sums: CrowdSums): FeedPass => ({ npcs: [...sums.npcs].filter(([, s]) => s.seen), stock: [...sums.stock] });

/** Regions of the largest size that hold every tile, few of them. */
export function regionsFor(tiles: readonly Region[]): Region[] {
    const left = [...tiles].sort((a, b) => a.x - b.x || a.z - b.z), out: Region[] = [], edge = 24;
    while (left.length) {
        const x = left[0]!.x - edge, column = left.filter(t => t.x < x + SIDE - edge);
        const best = column.map(t => t.z - edge).map(z => ({ x, z, holds: column.filter(t => t.z >= z + edge && t.z < z + SIDE - edge) }))
            .filter(r => r.holds.includes(left[0]!)).sort((a, b) => b.holds.length - a.holds.length)[0]!;
        out.push({ x: Math.max(0, best.x), z: Math.max(0, best.z) });
        for (const t of best.holds) left.splice(left.indexOf(t), 1);
    }
    return out;
}

/** The rocks, trees and stalls of the server maps. */
export function mapLocs(content: string): FullLocs {
    const files = (dir: string, end: string) => (readdirSync(dir, { recursive: true }) as string[]).filter(f => f.endsWith(end)).map(f => join(dir, f));
    const ids = new Map(readFileSync(join(content, 'pack/loc.pack'), 'utf8').split(/\r?\n/).map(l => l.split('=')).map(([id, name]) => [name, Number(id)] as const));
    const fullIds = new Set<number>();
    for (const file of files(join(content, 'scripts'), '.loc')) {
        let id: number | undefined;
        for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
            const head = /^\[(.+)\]$/.exec(line), name = /^name=(.+)$/.exec(line)?.[1];
            if (head) id = ids.get(head[1]!);
            else if (name && id !== undefined && FULL.test(name) && !EMPTY.test(name) && !EMPTY_ROCKS.has(id)) fullIds.add(id);
        }
    }
    const out = new Map<string, number>();
    for (const file of files(join(content, 'maps'), '.jm2')) {
        const [, mx, mz] = /m(\d+)_(\d+)\.jm2$/.exec(file) ?? [], text = readFileSync(file, 'utf8');
        const from = text.indexOf('==== LOC');
        if (!mx || from < 0) continue;
        for (const line of text.slice(from).split(/\r?\n/).slice(1)) {
            if (line.startsWith('====')) break;
            const m = /^(\d) (\d+) (\d+): (\d+)/.exec(line);
            if (m && fullIds.has(Number(m[4]))) out.set(`${64 * Number(mx) + Number(m[2])} ${64 * Number(mz) + Number(m[3])} ${m[1]}`, Number(m[4]));
        }
    }
    return out;
}

/** One pass over one region. Resolves when the time is over or the socket closes. */
function pass(region: Region, seconds: number, full: FullLocs, ownNames: ReadonlySet<string>, attackable: (id: number) => boolean, places: readonly Place[]) {
    return new Promise<ReturnType<ReturnType<typeof feedWatch>['close']>>(done => {
        const own = new Set<number>(), combat = new Map<number, number>(), watch = feedWatch(region, full, own, attackable, { places, combat }), ws = new WebSocket(gameDialAddress(`wss://${LIVE_SERVER}/worldfeed`));
        const beat = setInterval(() => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'ping' })); }, 30_000);
        const timer = setTimeout(() => ws.close(), seconds * 1000);
        ws.onopen = () => ws.send(JSON.stringify({ t: 'roster', on: true }));
        ws.onmessage = e => {
            const m = JSON.parse(String(e.data)) as FeedTick | { t: 'roster'; p?: RosterRow[]; j?: RosterRow[]; lv?: number[] };
            if (m.t === 'tick') return watch.tick(m);
            if (m.t !== 'roster') return;
            for (const slot of m.lv ?? []) own.delete(slot);
            for (const [slot, name, , , , level] of [...m.p ?? [], ...m.j ?? []]) { combat.set(slot, level); if (ownNames.has(name.toLowerCase())) own.add(slot); else own.delete(slot); }
            // The slots of our accounts are known before the first tick of the region.
            if (m.p) ws.send(JSON.stringify({ t: 'sub', x: region.x, z: region.z, w: SIDE, h: SIDE }));
        };
        ws.onclose = () => { clearInterval(beat); clearTimeout(timer); done(watch.close()); };
    });
}

if (import.meta.main) {
    const { values } = parseArgs({ options: { out: { type: 'string' }, at: { type: 'string' }, tape: { type: 'string', default: '' }, own: { type: 'string', default: '' }, minutes: { type: 'string', default: '60' }, pass: { type: 'string', default: '300' } } });
    const tiles = (values.at ?? '').split(/\s+/).filter(Boolean).map(t => { const [x, z] = t.split(',').map(Number); return { x: x!, z: z! }; });
    if (!values.out || !tiles.length || tiles.some(t => !Number.isInteger(t.x) || !Number.isInteger(t.z))) throw Error('usage: --out <file.jsonl> --at "x,z x,z"');
    const places = values.tape.split(/\s+/).filter(Boolean).map(t => { const [x, z, level] = t.split(',').map(Number); return { x: x!, z: z!, level: level ?? 0 }; });
    installGameWebSocketProxy();
    const root = resolve(import.meta.dir, '..'), full = mapLocs(join(root, 'vendor/rs-sdk/server/content')), regions = regionsFor([...tiles, ...places]);
    // A monster with no spawn on the map comes for one player, such as a quest boss: nobody can take it from an account.
    const levels = new Map((JSON.parse(readFileSync(join(root, 'knowledge/npcs.json'), 'utf8')) as { id: number; combat?: number; spawns?: unknown[] }[]).map(n => [n.id, n.spawns?.length ? n.combat ?? 0 : 0]));
    const own = new Set(values.own.split(',').filter(Boolean).map(n => n.toLowerCase())), end = Date.now() + Number(values.minutes) * 60_000;
    console.log(`${regions.length} regions, ${full.size} rocks, trees and stalls on the map`);
    let next = 0;
    const lane = async () => {
        while (Date.now() < end) {
            const region = regions[next++ % regions.length]!, at = new Date().toISOString();
            const { sums, ticks, players, tapes } = await pass(region, Number(values.pass), full, own, id => (levels.get(id) ?? 0) > 0, places);
            if (ticks < 50) { console.error(`${region.x},${region.z}: only ${ticks} ticks`); await Bun.sleep(5_000); continue; }
            appendFileSync(values.out!, JSON.stringify({ at, ...region, ticks, players, ...passOf(sums), tapes }) + '\n');
        }
    };
    // Few sockets at once: the world feed serves other viewers too.
    await Promise.all(Array.from({ length: Math.min(3, regions.length) }, lane));
}
