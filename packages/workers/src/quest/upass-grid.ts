import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isLocalServer } from '../../../core/src/localserver';
import { componentId } from '../../../core/src/logout';
import { holdSessionPrayer } from '../../../core/src/prayer-guard';
import { unwrapGuarded } from '../../../core/src/worker-execution';

// upass_grid.rs2 picks one of five bands, then two more within one band of the
// previous column. Probe interior bands first while another column remains:
// an edge leaves only two choices. This caps a fresh search at six falls.
export function gridTrials(col: number, prev?: number): number[] {
    if (!col || prev === undefined) return [3, 4, 2, 5, 1];
    const adjacent = [prev, prev + 1, prev - 1].filter(b => b >= 1 && b <= 5);
    const edge = (b: number) => Number(b === 1 || b === 5);
    return col === 1 ? adjacent.sort((a, b) => edge(a) - edge(b)) : adjacent;
}

function valid(path: unknown): path is number[] {
    return Array.isArray(path) && path.length === 3 && path.every((b, i) =>
        Number.isInteger(b) && b >= 1 && b <= 5 && (!i || Math.abs(b - path[i - 1]) <= 1));
}

type GridOwner = { name: string; lifecycle?: { server?: string } };
type Crossing = { name: string; server: string; path?: number[] };

// A generated quest runs in a dynamic import outside the caller's async context.
// Bind each real login to one rehearsal. Keep the observation across a relog only
// for that rehearsal's account and engine, without reading or writing a live file.
const rehearsals = new WeakMap<GridOwner, Crossing>();
export function practiceGrid(account: string) {
    const name = account.toLowerCase();
    let crossing: Crossing | undefined;
    return (session: GridOwner) => {
        const owner = unwrapGuarded(session);
        const server = owner.lifecycle?.server?.trim().toLowerCase();
        if (!name || owner.name.toLowerCase() !== name || !server || !isLocalServer(server)) return;
        if (crossing?.server !== server) crossing = { name, server };
        rehearsals.set(owner, crossing);
    };
}

export function passGrid(session: GridOwner, dir = resolve(import.meta.dir, '../../../../.practice/upass-grid')) {
    const s = unwrapGuarded(session);
    const server = s.lifecycle?.server?.trim().toLowerCase();
    const run = rehearsals.get(s);
    if (run && run.server === server && run.name === s.name.toLowerCase()) {
        return {
            read: () => run.path?.slice() ?? null,
            save(path: number[]) { if (valid(path)) run.path = path.slice(); },
        };
    }
    if (!server || isLocalServer(server) || !s.name) return;
    const key = createHash('sha256').update(JSON.stringify([server, s.name.toLowerCase()])).digest('hex');
    const file = join(dir, key + '.json');
    return {
        read(): number[] | null {
            try {
                const path = JSON.parse(readFileSync(file, 'utf8'));
                if (valid(path)) return path;
            } catch { /* No recorded crossing. */ }
            return null;
        },
        save(path: number[]) {
            if (!valid(path)) return;
            try {
                mkdirSync(dir, { recursive: true });
                writeFileSync(file, JSON.stringify(path));
            } catch { /* A read-only directory only costs another search. */ }
        },
    };
}

export const SPIKE_GRID_XS: readonly (readonly number[])[] = [
    [2476, 2475, 2474],
    [2473, 2472, 2471, 2470],
    [2469, 2468, 2467],
];

export const spikeGridBandZ = (band: number): number => 9673 + 2 * (band - 1);

// Keep every turn. A diagonal shortcut can cross a different band.
export function gridRunTargets(start: [number, number], tiles: Array<[number, number]>): Array<[number, number]> {
    return tiles.filter((_, i) => {
        const next = tiles[i + 1];
        const prev = tiles[i - 1] ?? start;
        return !next || (next[0] !== prev[0] && next[1] !== prev[1]);
    });
}

export function spikeGridColumnTiles(col: number, band: number, prevBand?: number): Array<[number, number]> {
    const tiles: Array<[number, number]> = [];
    if (col > 0 && prevBand !== undefined && prevBand !== band) {
        const px = SPIKE_GRID_XS[col - 1]![SPIKE_GRID_XS[col - 1]!.length - 1]!;
        const step = band > prevBand ? 1 : -1;
        for (let zz = spikeGridBandZ(prevBand) + step; zz !== spikeGridBandZ(band) + step; zz += step) tiles.push([px, zz]);
    }
    for (const xx of SPIKE_GRID_XS[col]!) tiles.push([xx, spikeGridBandZ(band)]);
    return tiles;
}

export function buildSpikeGridReplayTiles(path: readonly number[]): Array<[number, number]> {
    if (path.length !== SPIKE_GRID_XS.length) {
        throw Error(`invalid Underground Pass spike grid path length ${path.length}`);
    }
    const tiles: Array<[number, number]> = [];
    for (let c = 0; c < path.length; c++) {
        tiles.push(...spikeGridColumnTiles(c, path[c]!, path[c - 1]));
    }
    return tiles;
}

interface GridSession {
    pos(): { worldX: number; worldZ: number } | undefined;
    guard(label: string): Promise<void>;
    waitTicks(ticks: number): Promise<unknown>;
    waitUntil(done: () => boolean, ticks: number): Promise<unknown>;
    fail(message: string): Promise<never>;
    s: { direct(action: { type: 'walkTo'; x: number; z: number; running: boolean; reason: 'SDK' }): Promise<unknown> };
}

// The first quest discovers the character's path. Both Regicide visits can
// reuse it. Persist only after reaching the lever outside the grid.
export async function crossSpikeGrid(q: GridSession, climbOut: () => Promise<void>, savedGridPath?: readonly number[] | null): Promise<number[]> {
    const x = () => q.pos()?.worldX ?? 0;
    const z = () => q.pos()?.worldZ ?? 0;
    const at = (tx: number, tz: number) => x() === tx && z() === tz;
    const band = spikeGridBandZ;
    const fell = () => z() < 9600;
    const tread = async (tiles: Array<[number, number]>, confirmed = false): Promise<boolean> => {
        for (const [tx, tz] of gridRunTargets([x(), z()], tiles)) {
            await q.guard('grid');
            for (let k = 0; k < 6 && !at(tx, tz) && !fell(); k++) {
                await q.s.direct({ type: 'walkTo', x: tx, z: tz, running: true, reason: 'SDK' });
                await q.waitUntil(() => at(tx, tz) || fell(), 7);
            }
            if (fell()) return true;
            if (!at(tx, tz)) await q.fail(`grid step ${tx},${tz}`);
        }
        // A failed trial stops movement and takes two p_delay(0) calls to reach the pit.
        if (!confirmed) await q.waitTicks(3);
        return fell();
    };
    const east = async (zz: number) => {
        for (let k = 0; k < 6 && !at(2477, zz); k++) {
            // A run that goes east from a tile of the grid can fall on its way.
            if (fell()) await climbOut();
            await q.s.direct({ type: 'walkTo', x: 2477, z: zz, running: false, reason: 'SDK' });
            await q.waitUntil(() => at(2477, zz) || fell(), 8);
        }
        if (!at(2477, zz)) await q.fail('grid alignment');
    };
    const seg = spikeGridColumnTiles;
    let path: number[] = [];
    if (valid(savedGridPath)) {
        const tiles = buildSpikeGridReplayTiles(savedGridPath);
        // A run that stands on a tile of the path walks what is left of it.
        const here = tiles.findIndex(([tx, tz]) => at(tx, tz));
        if (here < 0) await east(band(savedGridPath[0]!));
        if (!await tread(tiles.slice(here + 1), true)) {
            path = [...savedGridPath];
            console.log(`GRID replay ${path.join(',')} crossed`);
        } else {
            console.log(`GRID replay ${savedGridPath.join(',')} fell; falling back to trial`);
        }
    }
    if (!path.length && !fell() && x() < 2477) await east(z());
    for (let col = 0; col < 3 && path.length < 3; col++) {
        const prev = path[col - 1];
        let found = 0;
        for (const r of gridTrials(col, prev)) {
            if (fell() || x() > 2476) {
                await east(band(path[0] ?? r));
                let replay: Array<[number, number]> = [];
                for (let c = 0; c < path.length; c++) replay = replay.concat(seg(c, path[c]!, path[c - 1]));
                if (replay.length && await tread(replay, true)) await q.fail('grid replay fell');
            }
            if (await tread(seg(col, r, prev))) { console.log(`GRID col ${col + 1} band ${r} fell`); continue; }
            found = r;
            break;
        }
        if (!found) await q.fail(`grid col ${col + 1}`);
        path.push(found);
    }
    const r3 = band(path[2]!);
    if (await tread([[2466, r3], [2466, 9673]], true)) await q.fail('grid exit fell');
    return path;
}

export interface JournalWalk {
    pos(): { worldX: number; worldZ: number } | undefined;
    waitTicks(ticks: number): Promise<unknown>;
    /** Clicks the lever at 2466,9672: the click walks the bot there. */
    pull(): Promise<unknown>;
    journalOpen(): boolean;
    openJournal(): Promise<unknown>;
    closeJournal(): Promise<unknown>;
}
/**
 * Walks straight over the spike grid to the lever with the quest journal open, and pulls it.
 * upass_grid.rs2 [timer,upass_grid_traps] is a normal timer, and Player.ts processTimers runs one only with no window
 * open. The walk of a click on a loc goes on under a window that opens in a later tick than the click (MoveClickHandler.ts,
 * Player.ts updateMovement), and the lever runs when the window closes. Method: rs2b0t, defs/upass/stall.ts (MIT).
 * False: the bot is in the pit or did not get past the portcullis, and crossSpikeGrid or the lever goes on from there.
 */
export async function crossGridUnderJournal(q: JournalWalk): Promise<boolean> {
    const x = () => q.pos()?.worldX ?? 0, fell = () => (q.pos()?.worldZ ?? 0) < 9600, past = () => x() <= 2464 && !fell();
    const from = JSON.stringify(q.pos());
    await q.pull();
    for (let i = 0; i < 5 && JSON.stringify(q.pos()) === from; i++) await q.waitTicks(1);
    if (JSON.stringify(q.pos()) === from) return false;
    let sent = -9;
    for (let t = 0; t < 40 && !past() && !fell(); t++) {
        // West of x 2467 no tile is a trap. A window takes two ticks to show or to go.
        const want = x() > 2466;
        if (q.journalOpen() !== want && t - sent >= 2) { sent = t; await (want ? q.openJournal() : q.closeJournal()); }
        await q.waitTicks(1);
    }
    if (q.journalOpen()) await q.closeJournal();
    console.log(`GRID journal ${past() ? 'crossed' : 'lost'} at ${x()},${q.pos()?.worldZ}`);
    return past();
}

type JournalQuest = { pos: JournalWalk['pos']; waitTicks: JournalWalk['waitTicks']; s: { client?: unknown; sdk: Parameters<typeof holdSessionPrayer>[0]; direct(action: any): Promise<unknown> } };
/** crossGridUnderJournal in a quest script. A prayer click closes the window, so the prayer guard holds for the walk. */
export async function questGridUnderJournal(q: JournalQuest, pull: () => Promise<unknown>): Promise<boolean> {
    const hold = holdSessionPrayer(q.s.sdk);
    try {
        return await crossGridUnderJournal({
            pos: q.pos, waitTicks: q.waitTicks, pull,
            journalOpen: () => ((q.s.client as { mainModalId?: number } | undefined)?.mainModalId ?? -1) !== -1,
            openJournal: () => q.s.direct({ type: 'clickComponent', componentId: componentId('questlist:upass'), reason: 'SDK' }),
            closeJournal: () => q.s.direct({ type: 'closeModal', reason: 'SDK' }),
        });
    } finally {
        hold.release();
    }
}
