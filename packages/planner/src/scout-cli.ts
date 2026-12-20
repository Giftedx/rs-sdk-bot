import { isFleetAccountName } from '../../core/src/account-name';
import { LIVE_BASE } from '../../core/src/websocket-proxy';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { accountsOffIronBoards, fetchIronmanBoard, fetchOtherAccount, ironmanAccounts, ironmanBoards, mergePoints, type IronBoard, type IronSnapshot, type OtherAccount } from './ironman-hiscores';
import { fetchBoard, observeProfile, type BoardRow } from './scout';

// Usage: bun packages/planner/src/scout-cli.ts [base=https://<LIVE_SERVER>] (--out=path | --dry-run) [--fresh-account=name ...] [--max-age-ms=N] [--ironman-out=path]
// Saves a complete snapshot of the time-ranked boards. One request per board,
// one second apart. Category ids: skill index + 1 from server/engine/src/web/utils.ts:80 SKILL_NAMES
// (index 18 is Slayer, index 19 is unused). Quest Points is 100.
// --max-age-ms=N exits with no request when the --out file holds a snapshot of the same base under N ms old (and a
// profile observation of each --fresh-account under N ms old), so a scheduled caller can run it often.
// The profile observations of an earlier --out file of the same base stay for each account that this run does not
// observe: each keeps its own `at`, and its reader checks that age.
export type ScoutArgs = { base: string; output?: string; ironmanOutput?: string; freshAccounts: string[]; maxAgeMs?: number; dryRun?: boolean };

export function parseScoutArgs(args: readonly string[]): ScoutArgs {
    const base = args.find(a => !a.startsWith('--')) ?? LIVE_BASE;
    const freshAccounts = [...new Set(args.filter(a => a.startsWith('--fresh-account=')).map(a => a.slice('--fresh-account='.length).toLowerCase()))];
    if (freshAccounts.some(name => !isFleetAccountName(name))) throw Error('invalid fresh account name');
    const output = args.find(a => a.startsWith('--out='))?.slice('--out='.length);
    const ironmanOutput = args.find(a => a.startsWith('--ironman-out='))?.slice('--ironman-out='.length);
    const dryRun = args.includes('--dry-run');
    const age = args.find(a => a.startsWith('--max-age-ms='))?.slice('--max-age-ms='.length);
    const maxAgeMs = age === undefined ? undefined : Number(age);
    if (maxAgeMs !== undefined && (!Number.isSafeInteger(maxAgeMs) || maxAgeMs <= 0)) throw Error('invalid --max-age-ms');
    return { base, ...(output ? { output } : {}), ...(ironmanOutput ? { ironmanOutput } : {}), freshAccounts, ...(maxAgeMs !== undefined ? { maxAgeMs } : {}), ...(dryRun ? { dryRun: true } : {}) };
}

export type SnapshotFile = { base?: unknown; takenAt?: unknown; boards?: unknown; profiles?: unknown };

export function readSnapshotFile(file: string): SnapshotFile | null {
    try {
        const json = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
        return json && typeof json === 'object' && !Array.isArray(json) ? json : null;
    } catch { return null; }
}

const profileList = (s: SnapshotFile | null): any[] => (Array.isArray(s?.profiles) ? s.profiles : []);

function fullBoardSet(rows: unknown): boolean {
    if (!Array.isArray(rows)) return false;
    const expected = ironmanBoards();
    return rows.length === expected.length && expected.every(({ category, board }) =>
        rows.some(r => r?.category === category && r.board === board && Array.isArray(r.rows)));
}

// True when `previous` is a snapshot of `base` with boards, taken under `maxAgeMs` before `now`, that holds a profile
// observation of each of `freshAccounts` under `maxAgeMs` old.
export function snapshotIsFresh(previous: SnapshotFile | null, base: string, freshAccounts: readonly string[], maxAgeMs: number, now: number): boolean {
    if (!previous || previous.base !== base || !fullBoardSet(previous.boards)) return false;
    const fresh = (at: number) => Number.isFinite(at) && now - at >= 0 && now - at < maxAgeMs;
    if (!fresh(typeof previous.takenAt === 'string' ? Date.parse(previous.takenAt) : NaN)) return false;
    const profiles = profileList(previous);
    return freshAccounts.every(name => profiles.some(p => p?.name === name && fresh(typeof p.at === 'number' ? p.at : NaN)));
}

// True when `previous` is an Iron Man snapshot of `base` taken under `maxAgeMs` before `now`.
export function ironmanSnapshotIsFresh(previous: SnapshotFile | null, base: string, maxAgeMs: number, now: number): boolean {
    const at = typeof previous?.takenAt === 'string' ? Date.parse(previous.takenAt) : NaN;
    return previous?.base === base && fullBoardSet(previous.boards) && Number.isFinite(at) && now - at >= 0 && now - at < maxAgeMs;
}

function writeJson(file: string, value: unknown): void {
    mkdirSync(dirname(file), { recursive: true });
    const temporary = file + '.' + process.pid + '.tmp';
    try {
        writeFileSync(temporary, JSON.stringify(value, null, 2) + '\n');
        renameSync(temporary, file);
    } finally { rmSync(temporary, { force: true }); }
}

// The profile observations to save: those of `previous` (when it is a snapshot of `base`) for the accounts that
// `observed` does not hold, then `observed`.
export function keptProfiles(previous: SnapshotFile | null, base: string, observed: readonly { name: string }[]): unknown[] {
    const names = new Set(observed.map(p => p.name));
    const old = previous?.base === base ? profileList(previous) : [];
    return [...old.filter(p => typeof p?.name === 'string' && !names.has(p.name)), ...observed];
}

if (import.meta.main) {
    const { base, output, ironmanOutput, freshAccounts, maxAgeMs, dryRun } = parseScoutArgs(process.argv.slice(2));
    if (!dryRun && !output) {
        console.error('Refusing to write without explicit --out=path (pass --dry-run to preview without saving).');
        process.exit(1);
    }
    const tickMs = 400;
    const boards = ironmanBoards();

    const takenAt = new Date().toISOString();
    const file = output ? resolve(output) : null;
    const ironmanFile = ironmanOutput ? resolve(ironmanOutput) : null;
    if (file && maxAgeMs !== undefined) {
        const previous = readSnapshotFile(file);
        const ironmanFresh = !ironmanFile || ironmanSnapshotIsFresh(readSnapshotFile(ironmanFile), base, maxAgeMs, Date.now());
        if (ironmanFresh && snapshotIsFresh(previous, base, freshAccounts, maxAgeMs, Date.now())) {
            console.log(`kept ${file}: taken at ${String(previous!.takenAt)}, under ${maxAgeMs} ms old`);
            process.exit(0);
        }
    }
    const out: { board: string; category: number; rows: BoardRow[] }[] = [];
    for (const b of boards) {
        out.push({ ...b, rows: await fetchBoard(base, b.category, 'main', tickMs) });
        await Bun.sleep(1000);
    }
    const observed: { name: string }[] = [];
    for (const name of freshAccounts) observed.push(await observeProfile(base, name));
    if (file && !dryRun) {
        const profiles = keptProfiles(readSnapshotFile(file), base, observed);
        writeJson(file, { base, takenAt, tickMs, boards: out, ...(profiles.length ? { profiles } : {}) });
    }
    if (ironmanFile) {
        // The Iron Man boards: the JSON API of the same server, one request a board at the same pace as the boards above.
        const iron: IronBoard[] = [];
        for (const b of ironmanBoards()) {
            iron.push({ ...b, ...(await fetchIronmanBoard(base, b.category)) });
            await Bun.sleep(1000);
        }
        // The live-runner accounts of this checkout's swarm.json (the swarm starts this command in the repo root) that
        // the Iron Man boards do not list: their Iron Man status and their all-players ranks.
        const others: OtherAccount[] = [];
        for (const name of accountsOffIronBoards(iron, ironmanAccounts(readSnapshotFile(resolve('swarm.json'))))) others.push(await fetchOtherAccount(base, name));
        const previous = readSnapshotFile(ironmanFile) as Partial<IronSnapshot> | null;
        const snapshot: IronSnapshot = { base, takenAt, boards: iron, points: mergePoints(previous?.base === base ? previous.points : undefined, iron), ...(others.length ? { others } : {}) };
        if (!dryRun) writeJson(ironmanFile, snapshot);
        for (const o of others) console.log(`not on the iron boards: ${o.name} ironman=${String(o.ironman)} reason=${String(o.reason)} on ${o.boards.length} all-players boards`);
        for (const b of iron) console.log(`iron ${b.board.padEnd(12)} #1 ${b.rows[0] ? `${b.rows[0].name} lvl ${b.rows[0].level} ${b.rows[0].ticks} ticks` : 'empty'} of ${b.total}`);
    }
    for (const b of out) {
        const top = b.rows[0];
        console.log(`${b.board.padEnd(12)} #1 ${top ? `${top.name} lvl ${top.level} ${top.ticks} ticks (${(top.ticks * tickMs / 60_000).toFixed(1)} min at ${tickMs} ms)` : 'empty'}`);
    }
    console.log(dryRun || !file ? 'dry-run: snapshot not saved' : `saved ${file}`);
}
