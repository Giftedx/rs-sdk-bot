import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gateView, requestEvidence, stageAt } from '../../evidence';
import { applyLevers, haggisActivities, haggisTravel, loadSnapshot, overallRequirementsFor, scheduleOverall, TRICKS } from '../../../planner/src/haggis';
import { IRONMAN_HISCORES_FILE } from '../../../planner/src/ironman-hiscores';
import { rowTitle, type Race } from '../../../planner/src/race-splits';
import { append, cached, FILES, NL, practice, root, sourceRoot, tailJsonl } from '../config';
import { leanBunEnv } from '../../../core/src/lean-bun-env';
import { ALL_BOARDS } from '../world';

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

// ---------- Haggis plan: research/haggis-run.md board table if it has one, else haggis-plan.json ----------
const PLAN_STATES = ['not started', 'method known', 'prep needed', 'rehearsed'];
function planFromRun(text: string): Record<string, { status: string; note: string }> {
    const out: Record<string, { status: string; note: string }> = {};
    let header: string[] | null = null;
    for (const raw of text.split(NL)) {
        const line = raw.trim();
        if (!line.startsWith('|')) { header = null; continue; }
        const cells = line.slice(1, line.endsWith('|') ? -1 : undefined).split('|').map(c => c.trim());
        if (cells.every(c => /^:?-+:?$/.test(c))) continue;
        if (!header) { header = cells.map(c => c.toLowerCase()); continue; }
        const board = ALL_BOARDS.find(b => cells.some(c => c.replace(/\*|`/g, '').toLowerCase() === b.toLowerCase() || (b === 'Runite' && /lava maze/i.test(c))));
        if (!board) continue;
        const si = header.findIndex(h => /status|state/.test(h));
        const statusText = (si >= 0 ? cells[si] : cells.join(' ')) ?? '';
        const status = PLAN_STATES.slice().reverse().find(s => statusText.toLowerCase().includes(s)) ?? (si >= 0 ? statusText.toLowerCase() : 'not started');
        const ni = header.findIndex(h => /method|plan|note/.test(h));
        out[board] = { status, note: (ni >= 0 ? cells[ni] : '') ?? '' };
    }
    return out;
}
let haggisPlanCache: { run: unknown; json: unknown; value: { source: string; boards: { board: string; status: string; note: string }[] } } | null = null;
function haggisPlan() {
    const run = existsSync(FILES.haggisRun) ? cached(FILES.haggisRun, planFromRun, {}) : EMPTY_RUN_PLAN;
    const json = cached<{ boards: { board: string; status: string; note?: string }[] }>(FILES.haggisPlan, t => JSON.parse(t), EMPTY_JSON_PLAN);
    if (haggisPlanCache && haggisPlanCache.run === run && haggisPlanCache.json === json) return haggisPlanCache.value;
    const runMap = run as Record<string, { status: string; note: string }>;
    const jsonByBoard = new Map<string, { board: string; status: string; note?: string }>();
    for (const x of json.boards) jsonByBoard.set(x.board, x);
    const fromRun = Object.keys(runMap).length > 0;
    const value = {
        source: fromRun ? 'research/haggis-run.md' : 'packages/dashboard/haggis-plan.json',
        boards: ALL_BOARDS.map(b => {
            const r = runMap[b], j = jsonByBoard.get(b);
            return { board: b, status: r?.status ?? j?.status ?? 'not started', note: r?.note ?? j?.note ?? '' };
        }),
    };
    haggisPlanCache = { run, json, value };
    return value;
}
const EMPTY_RUN_PLAN: Record<string, { status: string; note: string }> = {};
const EMPTY_JSON_PLAN: { boards: { board: string; status: string; note?: string }[] } = { boards: [] };

// ---------- main account race: the planner's schedule against the live #1 deadlines ----------
// One source of truth: exactly the options of `bun packages/planner/src/haggis-cli.ts research/hiscores-live.json`,
// scenario a (all techniques eligible, travel on). The headline is the realistic plan; the
// floor plan is shown next to it.
const SPECIALIST_HISCORES = join(root, '.practice', 'live', 'specialist-launch', 'hiscores.json');
const LIVE_HISCORES = join(root, 'research', 'hiscores-live.json');
const BOARDS_FILE = join(root, 'packages', 'planner', 'src', 'haggis-boards.json');
const TRAVEL_FILE = join(root, 'packages', 'planner', 'src', 'haggis-travel.json');
const GATE_FILE = join(practice, 'haggis-go.json');
const GAP_FILE = join(practice, 'gap-history.jsonl');
// `m: 'cli'` marks points made with the CLI's options; older points used another model (no travel) and are not shown.
type GapRec = { at: number; gap: number | null; floorGap?: number | null; wins: number; floorWins: number; m?: string };
const gapHistory: GapRec[] = tailJsonl<GapRec>(GAP_FILE, 300).filter(g => g.m === 'cli');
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
        const boards = loadSnapshot(hiscoreFile);
        const acts = haggisActivities(), travel = haggisTravel();
        const run = (mode: 'floor' | 'realistic') => scheduleOverall(boards, acts, { travel, mode, tricks: new Set(TRICKS) });
        const fl = run('floor'), re = run('realistic');
        // Evidence of the inputs behind each board: the activities (levers applied) that serve it. Overall: all of them.
        const live = applyLevers(acts, {});
        const liveById = new Map<string, (typeof live)[number]>();
        const evOverall = { measured: 0, codeRead: 0, estimate: 0 };
        const evByBoard = new Map<string, { measured: number; codeRead: number; estimate: number }>();
        for (const a of live) {
            liveById.set(a.id, a);
            const evKind = (a.ticks ?? a.train?.xpPerTick)?.evidence ?? a.evidence;
            const field = evKind === 'MEASURED' ? 'measured' : evKind === 'CODE-READ' ? 'codeRead' : evKind === 'ESTIMATE' ? 'estimate' : null;
            if (!field) continue;
            evOverall[field]++;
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
            return { id: r.id, label, holder, deadline: r.deadline, rule, evidence: ev(r.id), real: { finish: r.finish, slack: r.slack, status: r.status }, floor: { finish: f.finish, slack: f.slack, status: f.status } };
        });
        const overall = rows.find(r => r.id === 'overall');
        // The board that finishes last in the realistic plan (Overall aside) and the activity that finishes it.
        const clock = rows.filter(r => r.rule.kind === 'clock' && r.id !== 'overall' && r.real.finish != null);
        const lastB = clock.reduce((a, r) => (!a || r.real.finish! > a.real.finish! ? r : a), null as (typeof rows)[number] | null);
        const lastAct = lastB ? [...re.order].reverse().find(p => liveById.get(p.id)?.serves.includes(lastB.id as any)) : null;
        const n = (l: typeof rows, k: 'real' | 'floor') => l.filter(r => r[k].status === 'WIN').length;
        const value = {
            supplies: re.overallFinish === null ? null : overallRequirementsFor(acts, {travel, mode:'realistic', tricks:new Set(TRICKS)}, re)
                .supplies.map(({consumers,...supply}) => supply),
            rows, unmeasured: (readFileSync(BOARDS_FILE, 'utf8').match(/"evidence":\s*"(ESTIMATE|CODE-READ)"/g) ?? []).length,
            wins: n(rows, 'real'), floorWins: n(rows, 'floor'), gap: overall?.real.slack ?? null, floorGap: overall?.floor.slack ?? null,
            qpEnd: { realistic: re.qp, floor: fl.qp },
            last: lastB ? { board: lastB.label, finish: lastB.real.finish, slack: lastB.real.slack, activity: lastAct?.label ?? null } : null,
            at: Date.now(), source: 'research/hiscores-live.json', sourceAt: Date.parse(readFileSync(LIVE_HISCORES, 'utf8').match(/"takenAt"\s*:\s*"([^"]+)"/)?.[1] ?? '') || 0,
            options: 'Planner CLI scenario a. Travel on. Supplies require acquisition. Relaxed scheduling deadlines: ' + (re.boards.filter(b => b.sacrificed).map(b => b.id).join(', ') || 'none'),
        };
        raceCache = { key, value };
        const last = gapHistory[gapHistory.length - 1];
        if (!last || last.gap !== value.gap || last.floorGap !== value.floorGap || last.wins !== value.wins) {
            const rec = { at: Date.now(), gap: value.gap, floorGap: value.floorGap, wins: value.wins, floorWins: value.floorWins, m: 'cli' };
            gapHistory.push(rec); if (gapHistory.length > 300) gapHistory.shift();
            append(GAP_FILE, rec);
        }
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
// The title of the race stage that gave each result, for the page of the owner.
function resultStages(): (r: { name: string; at: number }) => string | undefined {
    let files: string[] = [];
    try { files = readdirSync(RUN_DIR).filter(f => /^state-.*\.json$/.test(f)); } catch { /* no run yet */ }
    return r => {
        for (const f of files) if (f.startsWith(`state-${r.name}-`)) {
            const row = stageAt(cached(join(RUN_DIR, f), t => (JSON.parse(t) as { stages?: Parameters<typeof stageAt>[0] }).stages ?? {}, {}), r.at);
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
            splits = { ...(splits ?? { at: now, snapshotAt: null, target: null, best: null, gold: null, finished: [], runs: [] }), faults: [`No new race numbers. ${e instanceof Error ? e.message : String(e)}`] };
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
    gapHistory,
    gates,
    haggisPlan,
    race,
    raceSplits,
    resultStages,
    requests,
    runGate,
    swarm,
    type SwarmJob,
};
