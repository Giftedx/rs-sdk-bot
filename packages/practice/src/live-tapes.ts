// Practice-only: the recordings of other players that a practice world plays back (live-crowd.ts, SIM_LIVE_CROWD=1).
// live-tapes.json.gz holds cuts of the live tick records. Each shows one place for up to TAPE_TICKS ticks: the tiles of
// each other player and the monsters that they fought.
// tools/live-tapes.ts fits the file. A place that our accounts only walked past has no tape: live-crowd.json serves it.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

export const TAPE_FILE = resolve(import.meta.dir, 'live-tapes.json.gz');
export const TAPE_TICKS = 400;
/** The combat level, the first tick and its tile from the place of the tape. Then for each step: the ticks since the last one, dx and dz. The last step is the end. */
export type TapePlayer = readonly number[];
/** First tick, last tick, monster id, dx and dz of its first tile, 1 when it died, and the player that fought it. */
export type TapeFight = [number, number, number, number, number, 0 | 1, number];
export interface Tape {
    readonly x: number; readonly z: number; readonly l: number;
    /** Ticks. */
    readonly n: number;
    readonly p: readonly TapePlayer[]; readonly f: readonly TapeFight[];
    /** The hour (UTC) of a tape from the world feed. The crowd of a place changes with the hour. */
    readonly h?: number;
}
export interface Place { readonly x: number; readonly z: number; readonly level: number }

export const spotKey = (x: number, z: number, level: number): string => `${x >> 4}_${z >> 4}_${level}`;
export const readTapes = (file = TAPE_FILE): Tape[] => JSON.parse(gunzipSync(readFileSync(file)).toString('utf8')) as Tape[];

/** A tape shows the players around its place. It serves an account that stands this near. */
export const TAPE_REACH = 12;
const far = (t: Tape, p: Place) => t.l === p.level ? Math.max(Math.abs(t.x - p.x), Math.abs(t.z - p.z)) : Infinity;

export type SiteTiles = readonly [minX: number, maxX: number, minZ: number, maxZ: number];
let quiet: { box: SiteTiles; ticks: number } | null = null;
/** A live account logs in at a contested site after the census found it empty. So for TAPE_TICKS ticks only the tapes with no player play there. */
export const clearSite = (box: SiteTiles): void => { quiet = { box, ticks: TAPE_TICKS }; };
const isQuiet = ({ x, z }: { x: number; z: number }) => !!quiet && x >= quiet.box[0] && x <= quiet.box[1] && z >= quiet.box[2] && z <= quiet.box[3];

/** What a tape does to the world. The tiles are world tiles. A player is named by a number that no two players of a run share. */
export interface TapeWorld {
    show(player: number, combat: number, x: number, z: number, level: number): void;
    move(player: number, x: number, z: number): void;
    hide(player: number): void;
    /** Takes the nearest free monster of this id, if one is near. */
    fight(player: number, npc: number, x: number, z: number, level: number, ticks: number, dies: boolean): void;
}
type Move = readonly [player: number, x: number, z: number] | readonly [player: number];

/** The moves of a tape for each tick. The first move of a player shows it, and one with no tile hides it. */
function movesOf(tape: Tape): Map<number, Move[]> {
    const moves = new Map<number, Move[]>();
    const add = (t: number, m: Move) => { (moves.get(t) ?? moves.set(t, []).get(t)!).push(m); };
    tape.p.forEach(([, from, dx, dz, ...steps], n) => {
        let t = from!, x = tape.x + dx!, z = tape.z + dz!;
        add(t, [n, x, z]);
        for (let i = 0; i < steps.length; i += 3) {
            t += steps[i]!;
            if (i + 3 >= steps.length) add(t, [n]);
            else add(t, [n, x += steps[i + 1]!, z += steps[i + 2]!]);
        }
    });
    return moves;
}

/**
 * One call for each world tick. Returns the places that no tape serves.
 * Each tape near an account counts with its ticks, so a practice world is as full as the live one over time.
 */
export function tapeTicks(tapes: readonly Tape[], world: TapeWorld, random: () => number) {
    const spots = new Map<string, Tape[]>();
    for (const t of tapes) { const key = spotKey(t.x, t.z, t.l); (spots.get(key) ?? spots.set(key, []).get(key)!).push(t); }
    const pick = (p: Place, arrival: boolean): { tape: Tape; from: number } | undefined => {
        const near: Tape[] = [];
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
            for (const t of spots.get(spotKey(p.x + dx * 16, p.z + dz * 16, p.level)) ?? []) if (far(t, p) <= TAPE_REACH && !(t.p.length && isQuiet(t))) near.push(t);
        }
        // The tapes of the nearest places show what this place looks like.
        const best = Math.min(...near.map(t => far(t, p))), list = near.filter(t => far(t, p) <= best + 4);
        if (!list.length) return undefined;
        // An account arrives at a random live moment, so a long tape is met more often. The tape after it plays from its start.
        if (!arrival) return { tape: list[Math.min(list.length - 1, Math.floor(random() * list.length))]!, from: 0 };
        let at = Math.floor(random() * list.reduce((n, t) => n + t.n, 0));
        for (const tape of list) { if (at < tape.n) return { tape, from: at }; at -= tape.n; }
        return { tape: list.at(-1)!, from: 0 };
    };
    interface Play { tape: Tape; t: number; moves: Map<number, Move[]>; shown: Map<number, number> }
    let plays: Play[] = [], people = 0;
    const stop = (play: Play) => { for (const id of play.shown.values()) world.hide(id); };
    /** Starts a tape in its middle: the players and fights of that moment are there already. */
    const join = (tape: Tape, from: number): Play => {
        const play: Play = { tape, t: from, moves: movesOf(tape), shown: new Map() }, at = new Map<number, [number, number]>();
        for (const t of [...play.moves.keys()].filter(t => t < from).sort((a, b) => a - b)) {
            for (const [n, x, z] of play.moves.get(t)!) if (x === undefined) at.delete(n); else at.set(n, [x, z!]);
        }
        for (const [n, [x, z]] of at) { play.shown.set(n, ++people); world.show(people, tape.p[n]![0]!, x, z, tape.l); }
        for (const [start, to, npc, dx, dz, dies, n] of tape.f) if (start < from && to > from) world.fight(play.shown.get(n) ?? 0, npc, tape.x + dx, tape.z + dz, tape.l, to - from, dies === 1);
        return play;
    };
    const step = (play: Play) => {
        const { tape, t, shown } = play;
        for (const [n, x, z] of play.moves.get(t) ?? []) {
            const id = shown.get(n);
            if (x === undefined) { if (id !== undefined) world.hide(id); shown.delete(n); }
            else if (id !== undefined) world.move(id, x, z!);
            else { shown.set(n, ++people); world.show(people, tape.p[n]![0]!, x, z!, tape.l); }
        }
        for (const [from, to, npc, dx, dz, dies, n] of tape.f) if (from === t) world.fight(shown.get(n) ?? 0, npc, tape.x + dx, tape.z + dz, tape.l, to - from, dies === 1);
        play.t++;
    };
    return <P extends Place>(accounts: readonly P[]): P[] => {
        if (quiet && --quiet.ticks < 0) quiet = null;
        const ended: Tape[] = [];
        plays = plays.filter(play => {
            const near = accounts.some(p => far(play.tape, p) <= TAPE_REACH + 4), on = near && play.t < play.tape.n;
            if (!on) stop(play);
            if (near && !on) ended.push(play.tape);
            return on;
        });
        const alone = accounts.filter(p => {
            if (plays.some(play => far(play.tape, p) <= TAPE_REACH + 4)) return false;
            const next = pick(p, !ended.some(t => far(t, p) <= TAPE_REACH + 4));
            if (next) plays.push(join(next.tape, next.from));
            return !next;
        });
        for (const play of plays) step(play);
        return alone;
    };
}
