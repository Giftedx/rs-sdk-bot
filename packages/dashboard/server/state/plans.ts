import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gateView, requestEvidence, stageAt, stageSpans, type StageSpan } from '../../evidence';
import { boardsFromSnapshot, haggisActivities, haggisTravel, overallInputs, scheduleOverall, stagedOverallOptions } from '../../../planner/src/haggis';
import { activityEvidence } from '../../../planner/src/haggis/supplies';
import practiceRuns from '../../../planner/src/haggis-practice.json';
import { chooseVariants } from '../../../planner/src/haggis/model';
import { IRONMAN_HISCORES_FILE } from '../../../planner/src/ironman-hiscores';
import { rowTitle, type Race } from '../../../planner/src/race-splits';
import { cached, FILES, NL, practice, root, sourceRoot } from '../config';
import { leanBunEnv } from '../../../core/src/lean-bun-env';

// ---------- swarm controller (scripts/swarm.ts) ----------
type SwarmJob = { account: string; script: string; role: string; goal: string; enabled: boolean; repeat: boolean; note: string; state: string; since: number | null };
type Swarm = { at: number; freeGB: number; running: number; externalRunning?: number; pendingStartup?: number; pendingStarts?: number; pendingReserveGB?: number; minFreeGB?: number; maxBots: number; jobs: SwarmJob[] };
const swarm = () => cached<Swarm | null>(FILES.swarm, t => JSON.parse(t) as Swarm, null);

// ---------- owner request queue (research/owner-requests.md) ----------
type Req = { id: string; date: string; request: string; status: string; kind: string; evidence: string; next: string; section: string; line: number };
const KINDS: [RegExp, string][] = [[/^done/i, 'DONE'], [/^partial/i, 'PARTIAL'], [/^not started/i, 'NOT STARTED'], [/^blocked/i, 'BLOCKED'], [/^new/i, 'NEW'], [/^rule/i, 'RULE'], [/^dropped/i, 'DONE'], [/^(open|in progress)/i, 'PARTIAL']];
const kindOf = (status: string) => KINDS.find(([re]) => re.test(status))?.[1] ?? status.toUpperCase();
// Every numbered table row of owner-requests.md. A table's first row is its header only when a separator row
// follows it; a row appended under a paragraph (no header of its own) is read by position: # | request | status | ...
// One id can appear more than once (a later correction): the row furthest down the file wins.
function parseRequests(text: string): Req[] {
    const byId = new Map<string, Req>();
    let section = '', header: string[] | null = null;
    const lines = text.split(NL);
    const cellsOf = (line: string) => line.slice(1, line.endsWith('|') ? -1 : undefined).split('|').map(c => c.trim());
    const isSep = (line: string | undefined) => !!line && line.trim().startsWith('|') && cellsOf(line.trim()).every(c => /^:?-+:?$/.test(c));
    lines.forEach((raw, i) => {
        const line = raw.trim();
        if (line.startsWith('#')) { section = line.replace(/^#+\s*/, ''); header = null; return; }
        if (!line.startsWith('|')) { header = null; return; }
        if (isSep(line)) return;
        const cells = cellsOf(line);
        if (!header && isSep(lines[i + 1])) { header = cells.map(c => c.toLowerCase()); return; }
        if (!/^\d+$/.test(cells[0] ?? '')) return;
        let r: Req;
        if (header) {
            const h = header;
            const col = (re: RegExp) => { const j = h.findIndex(x => re.test(x)); return j >= 0 ? cells[j] ?? '' : ''; };
            r = { id: cells[0]!, date: col(/^date$/), request: col(/^request/), status: col(/^status$/), kind: '', evidence: col(/^evidence/), next: col(/^next/), section, line: i + 1 };
        } else {
            const si = cells.findIndex((c, j) => j > 0 && KINDS.some(([re]) => re.test(c)));
            if (si < 0) return;
            r = { id: cells[0]!, date: '', request: cells.slice(1, si).find(c => c) ?? '', status: cells[si]!, kind: '', evidence: cells[si + 1] ?? '', next: '', section, line: i + 1 };
        }
        if (!r.status) return;
        r.kind = kindOf(r.status);
        byId.delete(r.id); // re-insert so file order = position of the latest row
        byId.set(r.id, r);
    });
    return [...byId.values()];
}
// The newest changes to the request rows: added or changed numbered rows in the last commits of the file and in the
// working tree, newest first. Read with git, cached on the file's mtime.
type ReqChange = { id: string; kind: string; request: string; at: number; where: string };
let changesCache: { mtime: number; value: ReqChange[] } = { mtime: -1, value: [] };
let changesRefreshing = false;
let changesAttemptedMtime = -1;
async function spawnText(cmd: string[]): Promise<string> {
    const p = Bun.spawn(cmd, { cwd: root, stdout: 'pipe', stderr: 'ignore', windowsHide: true, timeout: 60_000 });
    const text = p.stdout ? await new Response(p.stdout).text() : '';
    await p.exited;
    return text;
}
async function refreshRequestChanges(all: Req[], mtime: number): Promise<void> {
    const byId = new Map<string, Req>(all.map(x => [x.id, x]));
    const out: ReqChange[] = [], seen = new Set<string>();
    const take = (diff: string, at: number, where: string) => {
        for (const l of diff.split(NL).reverse()) {
            const m = l.match(/^\+\|\s*(\d+)\s*\|/);
            if (!m || seen.has(m[1]!)) continue;
            const r = byId.get(m[1]!);
            if (!r) continue;
            seen.add(m[1]!);
            out.push({ id: r.id, kind: r.kind, request: r.request, at, where });
        }
    };
    try {
        const rel = 'research/owner-requests.md';
        const wt = await spawnText(['git', 'diff', '-U0', '--', rel]);
        if (wt.trim()) take(wt, mtime, 'uncommitted');
        const log = await spawnText(['git', 'log', '-n', '8', '-p', '-U0', '--format=@@C %h %ct', '--', rel]);
        for (const part of log.split(/^@@C /m).filter(Boolean)) {
            const [head, ...rest] = part.split(NL);
            const [hash, ct] = head!.split(' ');
            take(rest.join(NL), Number(ct) * 1000, hash!);
            if (out.length >= 3) break;
        }
    } catch { /* no git */ }
    changesCache = { mtime, value: out.slice(0, 3) };
}
function requestChanges(all: Req[], mtime: number): ReqChange[] {
    if (changesCache.mtime === mtime) return changesCache.value;
    if (!changesRefreshing && changesAttemptedMtime !== mtime) {
        changesRefreshing = true;
        changesAttemptedMtime = mtime;
        void refreshRequestChanges(all, mtime).finally(() => { changesRefreshing = false; });
    }
    return changesCache.value;
}
const EMPTY_REQUEST_DOC = { all: [] as Req[], evidence: requestEvidence('') };
function requests() {
    const doc = cached(FILES.requests, text => ({ all: parseRequests(text), evidence: requestEvidence(text) }), EMPTY_REQUEST_DOC);
    const all = doc.all;
    const counts: Record<string, number> = {};
    for (const r of all) counts[r.kind] = (counts[r.kind] ?? 0) + 1;
    // File order is priority order ("most important to the Haggis goal first", then later additions).
    const open = all.filter(r => !['DONE', 'RULE'].includes(r.kind));
    let mtime = 0; try { mtime = statSync(FILES.requests).mtimeMs; } catch { /* missing */ }
    return { counts, open, total: all.length, mtime, changes: requestChanges(all, mtime), ...doc.evidence };
}


// ---------- main account race: the planner's schedule against the live #1 deadlines ----------
// One source of truth: exactly the options of `bun packages/planner/src/haggis-cli.ts research/hiscores-live.json`,
// scenario a (all techniques eligible, travel on). The headline is the realistic plan; the
// floor plan is shown next to it.
const SPECIALIST_HISCORES = join(root, '.practice', 'live', 'specialist-launch', 'hiscores.json');
const LIVE_HISCORES = join(root, 'research', 'hiscores-live.json');
const BOARDS_FILE = join(root, 'packages', 'planner', 'src', 'haggis-boards.json');
const TRAVEL_FILE = join(root, 'packages', 'planner', 'src', 'haggis-travel.json');
const GATE_FILE = join(practice, 'haggis-go.json');
let raceCache: { key: string; value: any } | null = null;
const mt = (f: string) => { try { return statSync(f).mtimeMs; } catch { return 0; } };
function race() {
    const specMt = mt(SPECIALIST_HISCORES);
    const hiscoreFile = specMt ? SPECIALIST_HISCORES : LIVE_HISCORES;
    const liveMt = specMt || mt(LIVE_HISCORES);
    if (!liveMt) return null;
    const key = `${hiscoreFile}|${liveMt}|${mt(BOARDS_FILE)}|${mt(TRAVEL_FILE)}`;
    if (raceCache?.key === key) return raceCache.value;
    try {
        const snapshot = JSON.parse(readFileSync(hiscoreFile, 'utf8'));
        const boards = boardsFromSnapshot(snapshot);
        const acts = haggisActivities(BOARDS_FILE), travel = haggisTravel(BOARDS_FILE, TRAVEL_FILE);
        const options = stagedOverallOptions(boards, travel);
        const fl = scheduleOverall(boards, acts, stagedOverallOptions(boards, travel, 'floor'));
        const re = scheduleOverall(boards, acts, options);
        const inputs = re.overallFinish === null ? null : overallInputs(acts, options, re);
        const active = new Set(re.order.filter(p => p.ticks > 0 || p.landsAt > p.start).map(p => p.id));
        const overallIds = new Set(inputs?.selected.map(a => a.id));
        const live = chooseVariants(acts, { ...options, force: re.route }).filter(a => active.has(a.id));
        const liveById = new Map<string, (typeof live)[number]>();
        const evOverall = { measured: 0, codeRead: 0, estimate: 0 };
        const evByBoard = new Map<string, { measured: number; codeRead: number; estimate: number }>();
        for (const a of live) {
            liveById.set(a.id, a);
            const evKind = activityEvidence(a);
            const field = evKind === 'MEASURED' ? 'measured' : evKind === 'CODE-READ' ? 'codeRead' : 'estimate';
            if (overallIds.has(a.id)) evOverall[field]++;
            for (const s of a.serves) {
                let bEv = evByBoard.get(s);
                if (!bEv) { bEv = { measured: 0, codeRead: 0, estimate: 0 }; evByBoard.set(s, bEv); }
                bEv[field]++;
            }
        }
        const ev = (id: string) => id === 'overall' ? evOverall : (evByBoard.get(id) ?? { measured: 0, codeRead: 0, estimate: 0 });
        const flById = new Map(fl.boards.map(x => [x.id, x]));
        const boardById = new Map(boards.map(x => [x.id, x]));
        const rows = re.boards.map(r => {
            const f = flById.get(r.id)!, b = boardById.get(r.id)!;
            const label = r.label.replace(/\s*\(.*\)$/, ''), holder = (r.label.match(/\(#1 ([^,)]+)/) ?? [])[1] ?? null;
            const rule = b.rule.kind === 'clock' ? { kind: 'clock' } : b.rule.kind === 'qp' ? { kind: 'qp', points: b.rule.leaderPoints, ticks: b.rule.leaderTicks } : { kind: 'value', note: b.rule.note };
            const practice = options.force && Object.hasOwn(practiceRuns.clocks, r.id)
                ? practiceRuns.clocks[r.id as keyof typeof practiceRuns.clocks] : undefined;
            return { id: r.id, label, holder, practice, deadline: r.deadline, rule, evidence: ev(r.id), real: { finish: r.finish, slack: r.slack, status: r.status }, floor: { finish: f.finish, slack: f.slack, status: f.status } };
        });
        const overall = rows.find(r => r.id === 'overall');
        // The board that finishes last in the realistic plan (Overall aside) and the activity that finishes it.
        const clock = rows.filter(r => r.rule.kind === 'clock' && r.id !== 'overall' && r.real.finish != null);
        const lastB = clock.reduce((a, r) => (!a || r.real.finish! > a.real.finish! ? r : a), null as (typeof rows)[number] | null);
        const lastAct = lastB ? [...re.order].reverse().find(p => liveById.get(p.id)?.serves.includes(lastB.id as any)) : null;
        const n = (l: typeof rows, k: 'real' | 'floor') => l.filter(r => r[k].status === 'WIN').length;
        const value = {
            supplies: inputs?.requirements.supplies.map(({consumers,...supply}) => supply) ?? null,
            practiceSource: options.force ? practiceRuns.source : undefined,
            rows, unmeasured: inputs?.unmeasured.length ?? null,
            wins: n(rows, 'real'), floorWins: n(rows, 'floor'), gap: overall?.real.slack ?? null, floorGap: overall?.floor.slack ?? null,
            qpEnd: { realistic: re.qp, floor: fl.qp },
            last: lastB ? { board: lastB.label, finish: lastB.real.finish, slack: lastB.real.slack, activity: lastAct?.label ?? null } : null,
            at: Date.now(), source: specMt ? '.practice/live/specialist-launch/hiscores.json' : 'research/hiscores-live.json',
            sourceAt: Date.parse(snapshot.takenAt) || 0,
            options: 'Planner CLI scenario a. Travel on. Supplies require acquisition. Relaxed scheduling deadlines: ' + (re.boards.filter(b => b.sacrificed).map(b => b.id).join(', ') || 'none'),
        };
        raceCache = { key, value };
        Bun.gc(true);
        return value;
    } catch (e) { const value = { error: String(e) }; raceCache = { key, value }; return value; }
}
// The live Iron Man runs as splits (packages/planner/src/race-splits.ts). The reader needs the stage plan of scripts/, so
// it runs as its own process, about 0.7 s of CPU for each read. A failed read keeps the last good race.
// News is a new stage or a closed board (the state file of a run), a changed job, or new hiscores: it is read within
// SPLITS_NEWS_MS. The status and the stage log of an account in play change all the time, but they move only its clock.
// The page runs that clock on for 60 s (race.js RUN_ON_MS), so a read each SPLITS_MS keeps it going.
const SPLITS_NEWS_MS = 15_000, SPLITS_MS = 45_000, SPLITS_LIMIT_MS = 60_000;
const RUN_DIR = join(practice, 'ironman-live-run');
const splitsNews = (): string => {
    let runs: string[] = [];
    try { runs = readdirSync(RUN_DIR).filter(f => /^state-.*\.json$/.test(f)).map(f => join(RUN_DIR, f)); } catch { /* no run yet */ }
    return runs.length ? [join(root, 'swarm.json'), join(practice, 'live', 'specialist-launch', IRONMAN_HISCORES_FILE), ...runs].map(mt).join() : '';
};
// The title of the race stage that gave each result, for the page of the owner. One build looks at each state file once.
function resultStages(): (r: { name: string; at: number }) => string | undefined {
    let files: string[] = [];
    try { files = readdirSync(RUN_DIR).filter(f => /^state-.*\.json$/.test(f)); } catch { /* no run yet */ }
    const read = new Map<string, StageSpan[]>();
    const spans = (f: string): StageSpan[] => {
        let list = read.get(f);
        if (!list) read.set(f, list = cached<StageSpan[]>(join(RUN_DIR, f), t => stageSpans((JSON.parse(t) as { stages?: Parameters<typeof stageSpans>[0] }).stages), []));
        return list;
    };
    return r => {
        for (const f of files) if (f.startsWith(`state-${r.name}-`)) {
            const row = stageAt(spans(f), r.at);
            if (row) return rowTitle(row, '');
        }
        return undefined;
    };
}
let splits: Race | null = null, splitsAt = 0, splitsSeen = '', splitsReading = false;
async function readSplits(): Promise<void> {
    const p = Bun.spawn([process.execPath, '--smol', join(sourceRoot, 'tools', 'race.ts'), '--json', `--root=${root}`],
        { cwd: sourceRoot, stdout: 'pipe', stderr: 'pipe', env: leanBunEnv(process.env), windowsHide: true, timeout: SPLITS_LIMIT_MS });
    const [text, error] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
    await p.exited;
    if (p.signalCode) throw Error(`The reader did not end in ${SPLITS_LIMIT_MS / 1000} s, because the PC is busy. The next try comes by itself.`);
    if (p.exitCode !== 0) throw Error(/^\w*Error: .*$/m.exec(error)?.[0] ?? (error.trim().slice(-200) || `exit ${p.exitCode}`));
    splits = JSON.parse(text) as Race;
}
function raceSplits(now: number): Race | null {
    const news = splitsReading || now - splitsAt < SPLITS_NEWS_MS ? '' : splitsNews();
    if (news && (news !== splitsSeen || now - splitsAt >= SPLITS_MS)) {
        splitsReading = true;
        splitsAt = now;
        splitsSeen = news;
        void readSplits().catch(e => {
            splitsSeen = '';
            console.error(`race splits not read: ${String(e)}`);
            // The page keeps the last numbers with their own time, and says why no newer ones come.
            splits = { ...(splits ?? { at: now, snapshotAt: null, target: null, second: null, best: null, gold: null, finished: [], runs: [] }), faults: [`No new race numbers. ${e instanceof Error ? e.message : String(e)}`] };
        }).finally(() => { splitsReading = false; });
    }
    return splits;
}
// Readiness report only: no --authorize here. A dashboard refresh must never authorize login.
async function runGate() {
    if (process.env.DASH_READ_ONLY === '1') return;
    try { await Bun.spawn([process.execPath, '--smol', join(root, 'scripts', 'haggis-gate.ts')], { stdout: 'ignore', stderr: 'ignore', cwd: root, env: leanBunEnv(process.env), windowsHide: true, timeout: 60_000 }).exited; } catch { /* next round */ }
}
// Gate details name files by absolute path; the page shows only the file name.
const gateReport = (file:string) => gateView(cached<{ go: boolean; at: number; gates: { name: string; pass: boolean; detail: string }[] } | null>(file, t => {
    const g = JSON.parse(t);
    for (const x of g?.gates ?? []) x.detail = String(x.detail ?? '').replace(/[A-Za-z]:[\\/](?:[^\s\\/]+[\\/])*/g, '');
    return g;
}, null));
const gates = () => { const authorization=gateReport(GATE_FILE); return authorization.go?authorization:gateReport(join(practice,'haggis-readiness.json')); };

export {
    gates,
    race,
    raceSplits,
    resultStages,
    requests,
    runGate,
    swarm,
    type SwarmJob,
};
