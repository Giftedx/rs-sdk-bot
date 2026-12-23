// The live Iron Man runs as speedrun splits: one clock for each run and the 22 boards against our best finished run.
// It reads files of the main checkout and makes no request: swarm.json, the runner state, the stage logs, the status
// files, and the Iron Man hiscore snapshot that the swarm refreshes. tools/race.ts prints the result and the
// dashboard's Race panel draws it. No worker imports this file.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IRONMAN_HISCORES_FILE, type IronSnapshot } from '../../packages/planner/src/ironman-hiscores';
import { bestRun, finishedRun, raceRun, type FinishedRun, type PlannedRow, type RaceRun } from '../../packages/planner/src/race-splits';
import { countFile, readIronmanRows, type IronmanRow } from './live-rows';
import { accountPlanSchedule } from './plan-stages';
import { stageLogDir } from './stage-logs';

const RELOG_TICKS = 6;

export interface Race { at: number; snapshotAt: number | null; best: FinishedRun | null; finished: FinishedRun[]; runs: RaceRun[] }

/** The logged-in session of a status file: its tick, the time of that tick, and the measured length of a tick. */
interface Session { tick: number; at: number; tickMs: number }

/** The most that the hiscores were ahead of the log count for each account: ticks that no health line showed. */
const drift = new Map<string, number>();

function readClock(liveDir: string, account: string, stage: string | null, session: Session | null, boardTime: number, snapshotAt: number): { clock: number; stageTicks: number } {
    let ticks = 0, logins = 0, stageTicks = 0, unlogged = 0;
    let files: string[] = [];
    try { files = readdirSync(stageLogDir(liveDir, account)).filter(f => /^plan-\d+-.*\.log$/.test(f) && !f.endsWith('.partner-prestage.log')); } catch { /* no log yet */ }
    for (const f of files) {
        const c = countFile(join(stageLogDir(liveDir, account), f));
        ticks += c.ticks;
        logins += c.logins;
        if (stage === null || f !== `${stage}.log`) continue;
        // The status file is newer than the last health line of the running stage.
        if (session && c.last !== undefined && session.tick > c.last) unlogged = session.tick - c.last;
        stageTicks = c.ticks + unlogged;
    }
    const logged = ticks + unlogged + RELOG_TICKS * Math.max(0, logins - 1);
    // A hiscore time is the clock at the last level, so it is never above the true clock at the snapshot. The ticks of
    // this session after the snapshot come on top of it.
    const since = session && boardTime > 0 ? Math.max(0, Math.min(session.tick, (session.at - snapshotAt) / session.tickMs)) : 0;
    const ahead = Math.max(drift.get(account) ?? 0, Math.round(boardTime - logged + since));
    drift.set(account, ahead);
    return { clock: logged + ahead, stageTicks };
}

/** The clock at the first read that saw a board completed by a passed row, by account and board. */
const settledAt = new Map<string, number>();
function settledBoards(account: string, order: readonly PlannedRow[], passed: ReadonlySet<string>, clock: number): Record<string, number> {
    const out: Record<string, number> = {};
    for (const row of order) if (passed.has(row.id)) for (const board of row.boards) {
        const key = `${account}/${board}`;
        if (!settledAt.has(key)) settledAt.set(key, clock);
        out[board] = settledAt.get(key)!;
    }
    return out;
}

/** The planned rows of the account's own order, each with the boards it completes. */
function plannedRows(account: string): PlannedRow[] {
    return accountPlanSchedule(account).order.map(r => ({
        id: r.id, label: r.label, ticks: r.end - r.start,
        boards: [...r.skillsCompletedHere, ...(r.completedQpHere ? ['questpoints'] : [])],
    }));
}

function passedRows(liveDir: string, account: string): Set<string> {
    const out = new Set<string>();
    for (const f of readdirSync(liveDir)) {
        if (!f.startsWith(`state-${account}-`) || !f.endsWith('.json')) continue;
        const stages = (JSON.parse(readFileSync(join(liveDir, f), 'utf8')) as { stages?: Record<string, { status?: string }> }).stages ?? {};
        for (const [id, s] of Object.entries(stages)) if (s.status === 'passed') out.add(id.replace(/^plan-\d+-/, ''));
    }
    return out;
}

function readSession(main: string, account: string): Session | null {
    try {
        const s = JSON.parse(readFileSync(join(main, '.practice', 'live', 'status', `${account}.json`), 'utf8')) as { tick?: number; at?: number; started?: number };
        return s.tick! > 0 && s.at! > s.started! ? { tick: s.tick!, at: s.at!, tickMs: (s.at! - s.started!) / s.tick! } : null;
    } catch { return null; }
}

const stateOf = (r: IronmanRow) => r.online ? 'playing' as const : r.hold ? 'held' as const : 'offline' as const;

/** Every run with a live runner job: the runs in play first, then the finished runs, best score first. */
export function readRace(main: string, now: number): Race {
    let snapshot: IronSnapshot | null = null;
    try { snapshot = JSON.parse(readFileSync(join(main, '.practice', 'live', 'specialist-launch', IRONMAN_HISCORES_FILE), 'utf8')) as IronSnapshot; } catch { /* no snapshot yet */ }
    const rows = readIronmanRows(main, null, now);
    const finished = rows.flatMap(r => finishedRun(snapshot, r.account) ?? []).sort((a, b) => a.score - b.score);
    const best = bestRun(finished);
    const takenAt = snapshot ? Date.parse(snapshot.takenAt) : NaN;
    const done = new Set(finished.map(f => f.account));
    const liveDir = join(main, '.practice', 'ironman-live-run');
    const runs = rows.filter(r => !done.has(r.account)).map(r => {
        const me = r.account.toLowerCase();
        const boardTime = Math.max(0, ...(snapshot?.boards ?? []).flatMap(b => b.rows.filter(x => x.name === me).map(x => x.ticks)));
        const session = r.online ? readSession(main, r.account) : null;
        const running = r.stage && r.stage.status !== 'passed' ? r.stage.stage : null;
        const { clock, stageTicks } = readClock(liveDir, r.account, running, session, boardTime, takenAt);
        const order = plannedRows(r.account), passed = passedRows(liveDir, r.account);
        return raceRun({
            account: r.account, state: stateOf(r), note: r.hold, clock, order, passed, settled: settledBoards(r.account, order, passed, clock),
            current: running ? { row: running.replace(/^plan-\d+-/, ''), ticks: stageTicks, idlePct: r.tail?.idlePct ?? null } : null,
        }, snapshot, best);
    });
    runs.sort((a, b) => Number(b.state === 'playing') - Number(a.state === 'playing') || b.clock - a.clock);
    return { at: now, snapshotAt: Number.isFinite(takenAt) ? takenAt : null, best, finished, runs };
}
