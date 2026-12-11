// Starts cloud fleet sessions from the PC when accounts need a running side: a Claude Code cloud session (a scheduled
// task's API trigger, or `claude --cloud`) or a Codex cloud task (`codex cloud exec`), each told only to run
// scripts/cloud-side.ts. The local watchdog calls `--once` each pass (packages/fleet/src/watchdog.ts); a person can run
// it by hand. .practice/stop-cloud-launch keeps it off.
// Config: .practice/cloud-launch/config.json (local only; it may name token files):
//   { "enabled": true, "maxClaude": 1, "maxCodex": 1,
//     "sides": [ { "side": "claude-cloud", "kind": "claude", "via": "routine", "routine": "trig_...", "tokenFile": ".practice/cloud-launch/claude-cloud.token" },
//                { "side": "cloud", "kind": "codex", "env": "<codex environment id or label>" } ] }
//   via "routine": POST the trigger's /fire with its bearer token (tokenFile, or tokenEnv naming a variable). The
//     scheduled task holds the prompt (`--prompt claude <side>` prints it) and pins the environment and model.
//   via "cli": `claude --cloud "<prompt>"` from this checkout (the default environment of `/remote-env`).
// A side launches when its controller lease is silent (no renewal within LIVE_MS), it owns accounts or some side's
// accounts are stranded, its last launch is older than COOLDOWN_MS, fewer than its kind's cap of sessions are live or
// starting, and it has had fewer than MAX_PER_DAY launches in 24 hours. Each launch is recorded in
// .practice/cloud-launch/state.json as pending before it runs and with its outcome once it returns, so a pass killed
// mid-launch still counts that side as starting. One pass ends within PASS_BUDGET_MS of its start.
// Usage: bun scripts/cloud-launch.ts --once | --dry | --prompt <claude|codex> <side>
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { FLEET_DIR, SIDE_NAME } from '../packages/core/src/fleet';
import { allLeaseLastSeen, fleetGitWindow } from '../packages/core/src/fleet-lease';
import { LIVE_MS, STRANDED_MS, exempt } from '../packages/core/src/fleet-assign';
import { sessionPrompt } from '../packages/fleet/src/cloud-side';

const root = resolve(import.meta.dir, '..');
const dir = join(root, '.practice', 'cloud-launch');
export const COOLDOWN_MS = 40 * 60_000;
export const MAX_PER_DAY = 12;
export const ROUTINE_BETA = 'experimental-cc-routine-2026-04-01';
// The watchdog kills `--once` at 240 s (packages/fleet/src/watchdog.ts). The pass, its fleet git window included,
// stops launching before that, and each launch gets at most the time left.
export const PASS_BUDGET_MS = 200_000;
const MIN_LAUNCH_MS = 15_000;

// `bin`: the CLI's executable when `claude` or `codex` is not one Node can start by name (on Windows npm installs a
// .cmd shim, which needs a shell that would split the prompt; name the native .exe). `watchMinutes`: the watch of a
// launched session's command (cloud-side.ts), for a Codex task that must end within its time limit.
export type SideConfig = { side: string; kind: 'claude' | 'codex'; via?: 'routine' | 'cli'; routine?: string; tokenFile?: string; tokenEnv?: string; env?: string; bin?: string; watchMinutes?: number };
export type Config = { enabled?: boolean; maxClaude?: number; maxCodex?: number; sides: SideConfig[] };
// `pending`: written before the launch runs and replaced by its outcome. A pending row counts as admitted (ok), since
// the session may have been submitted by a pass that was killed before the outcome came back.
export type Launch = { side: string; kind: string; via: string; at: number; ok: boolean; pending?: true; detail: string };

export function readConfig(text: string): Config {
    const c = JSON.parse(text) as Config;
    if (!Array.isArray(c?.sides)) throw Error('cloud-launch: config has no sides list');
    const names = new Set<string>();
    for (const s of c.sides) {
        if (typeof s?.side !== 'string' || !SIDE_NAME.test(s.side) || s.side === 'local') throw Error(`cloud-launch: bad side ${s?.side}`);
        if (names.has(s.side)) throw Error(`cloud-launch: side ${s.side} is configured more than once`);
        names.add(s.side);
        if (s.via !== undefined && s.via !== 'routine' && s.via !== 'cli') throw Error(`cloud-launch: ${s.side} via must be routine or cli, not ${s.via}`);
        if (s.watchMinutes !== undefined && !(s.watchMinutes > 0 && s.watchMinutes <= 1440)) throw Error(`cloud-launch: ${s.side} watchMinutes must be 1..1440`);
        if (s.kind === 'codex') { if (!s.env) throw Error(`cloud-launch: ${s.side} needs a Codex env`); }
        else if (s.kind === 'claude') { if ((s.via ?? 'routine') === 'routine' && (!/^trig_[A-Za-z0-9]+$/.test(s.routine ?? '') || !(s.tokenFile || s.tokenEnv))) throw Error(`cloud-launch: ${s.side} needs a routine trigger id and a token file or variable`); }
        else throw Error(`cloud-launch: ${s.side} kind must be claude or codex`);
    }
    return c;
}

// Which configured sides to start now. `seen`: each side's newest lease renewal. `owned`: accounts each side owns,
// the main and specialist accounts aside. `stranded`: accounts whose side has been silent STRANDED_MS.
type LaunchInput = { config: Config; seen: ReadonlyMap<string, number>; owned: ReadonlyMap<string, number>; stranded: number; history: readonly Launch[]; now: number };
export type LaunchDecision = { config: SideConfig; reason: 'due' | 'disabled' | 'controller-recent' | 'starting' | 'no-demand' | 'cooldown' | 'daily-cap' | 'provider-cap'; leaseAgeMs: number | null; retryMs: number | null; attempts24h: number; budgeted24h: number; lastOk: boolean | null; busy: number; cap: number };

// The native bridge throws this exact refusal before creating its journal or calling AddUserMessage.
// Every admitted, ambiguous or other failed attempt still reserves an admission slot.
const refusedBeforeAdmission = (l: Launch) => l.ok === false && l.kind === 'codex' && l.via === 'codex'
    && l.detail === 'exit 1 CLOUD_NATIVE fail Target Cloud thread is busy; no fleet prompt was sent.';

// Admission and its report share this selector. A submitted session proves no controller renewal or useful work.
export function launchDecisions(v: LaunchInput): LaunchDecision[] {
    const { config, seen, now } = v;
    const live = (side: string) => { const s = seen.get(side); return s !== undefined && now - s < LIVE_MS; };
    const starting = (side: string) => v.history.some(l => l.side === side && l.ok && now - l.at < COOLDOWN_MS);
    const cap = { claude: config.maxClaude ?? 1, codex: config.maxCodex ?? 1 };
    const busy = { claude: 0, codex: 0 };
    const sides = [...new Map(config.sides.map(s => [s.side, s])).values()];
    for (const s of sides) if (live(s.side) || starting(s.side)) busy[s.kind]++;
    const out: LaunchDecision[] = [];
    for (const s of sides) {
        const history = v.history.filter(l => l.side === s.side).sort((a,b) => b.at-a.at);
        const recent = history.filter(l => now-l.at < 24*60*60_000);
        const budgeted = recent.filter(l => !refusedBeforeAdmission(l));
        const record = (reason: LaunchDecision['reason'], retryMs: number | null = null) => out.push({ config:s, reason,
            leaseAgeMs:seen.has(s.side)?now-seen.get(s.side)!:null, retryMs, attempts24h:recent.length, budgeted24h:budgeted.length,
            lastOk:history[0]?.ok??null, busy:busy[s.kind], cap:cap[s.kind] });
        if (config.enabled === false) { record('disabled'); continue; }
        if (live(s.side)) { record('controller-recent'); continue; }
        if (starting(s.side)) { record('starting', Math.max(...history.filter(l=>l.ok).map(l=>l.at+COOLDOWN_MS))-now); continue; }
        if ((v.owned.get(s.side) ?? 0) === 0 && v.stranded === 0) { record('no-demand'); continue; }
        if (history.some(l => now-l.at < COOLDOWN_MS)) { record('cooldown',history[0]!.at+COOLDOWN_MS-now); continue; }
        if (budgeted.length >= MAX_PER_DAY) { record('daily-cap',budgeted.map(l=>l.at).sort((a,b)=>a-b)[budgeted.length-MAX_PER_DAY]!+24*60*60_000-now); continue; }
        if (busy[s.kind] >= cap[s.kind]) { record('provider-cap'); continue; }
        record('due'); busy[s.kind]++;
    }
    return out;
}

export function planLaunches(v: LaunchInput): SideConfig[] {
    return launchDecisions(v).filter(d=>d.reason==='due').map(d=>d.config);
}

export function launchDecisionLine(d: LaunchDecision): string {
    const retry=`retry in ${Math.ceil((d.retryMs??0)/1000)}s`;
    const reason = d.reason==='controller-recent' ? `controller renewal ${Math.floor(d.leaseAgeMs!/1000)}s old (launch silence threshold ${LIVE_MS/1000}s)`
        : d.reason==='starting' ? `admitted launch awaiting controller renewal; ${retry}`
        : d.reason==='cooldown' ? `last attempt ${d.lastOk?'admitted':'failed'}; ${retry}`
        : d.reason==='daily-cap' ? `24h admission budget ${d.budgeted24h}/${MAX_PER_DAY} (${d.attempts24h} attempts); ${retry}`
        : d.reason==='provider-cap' ? `${d.config.kind} session cap ${d.busy}/${d.cap}`
        : d.reason==='no-demand' ? 'no owned or stranded accounts'
        : d.reason==='disabled' ? 'launcher disabled in config' : 'launch due';
    return `CLOUD_LAUNCH ${d.reason==='due'?'due':'hold'} ${d.config.side}: ${reason}`;
}

// The command or request of one launch. Returned rather than run, so a test checks it without starting anything.
export function launchRequest(s: SideConfig, token?: string): { kind: 'http'; url: string; headers: Record<string, string>; body: string } | { kind: 'exec'; cmd: string[] } {
    if (s.kind === 'codex') return { kind: 'exec', cmd: [s.bin ?? 'codex', 'cloud', 'exec', '--env', s.env!, sessionPrompt('codex', s.side, s.watchMinutes)] };
    if ((s.via ?? 'routine') === 'cli') return { kind: 'exec', cmd: [s.bin ?? 'claude', '--cloud', sessionPrompt('claude', s.side, s.watchMinutes)] };
    if (!token) throw Error(`cloud-launch: no token for ${s.side}`);
    return { kind: 'http', url: `https://api.anthropic.com/v1/claude_code/routines/${s.routine}/fire`,
        // The API refuses a request with no anthropic-version (HTTP 400 "anthropic-version: header is required").
        headers: { authorization: `Bearer ${token}`, 'anthropic-version': '2023-06-01', 'anthropic-beta': ROUTINE_BETA, 'content-type': 'application/json' },
        body: JSON.stringify({ text: `fleet side ${s.side}` }) };
}

function token(s: SideConfig): string | undefined {
    if (s.tokenEnv) return process.env[s.tokenEnv]?.trim() || undefined;
    if (s.tokenFile) { try { return readFileSync(resolve(root, s.tokenFile), 'utf8').trim() || undefined; } catch { return undefined; } }
    return undefined;
}

// The longest one launch may take: an HTTP fire 30 s, a CLI launch 180 s.
export const launchBudgetMs = (s: SideConfig): number => s.kind === 'claude' && (s.via ?? 'routine') === 'routine' ? 30_000 : 180_000;

type LaunchOutcome = { ok: boolean; detail: string };
async function launch(s: SideConfig, budgetMs: number): Promise<LaunchOutcome> {
    const req = launchRequest(s, s.kind === 'claude' && (s.via ?? 'routine') === 'routine' ? token(s) : undefined);
    const timeout = Math.min(launchBudgetMs(s), budgetMs);
    if (req.kind === 'http') {
        const r = await fetch(req.url, { method: 'POST', headers: req.headers, body: req.body, signal: AbortSignal.timeout(timeout) });
        const text = (await r.text()).replace(/\s+/g, ' ');
        const url = text.match(/https:\/\/claude\.ai\/code\/[A-Za-z0-9_\/-]+/)?.[0];
        return { ok: r.ok, detail: r.ok ? `fired${url ? ' ' + url : ''}` : `HTTP ${r.status} ${text.slice(0, 160)}` };
    }
    const p = spawnSync(req.cmd[0]!, req.cmd.slice(1), { cwd: root, encoding: 'utf8', timeout, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const out = `${p.stdout ?? ''} ${p.stderr ?? ''}`.replace(/\s+/g, ' ').trim();
    return { ok: p.status === 0, detail: p.status === 0 ? out.slice(-200) : `exit ${p.status ?? p.error?.message} ${out.slice(-200)}` };
}

export function writeLaunchState(stateFile: string, history: readonly Launch[], now: number): void {
    const dirPath = resolve(stateFile, '..');
    mkdirSync(dirPath, { recursive: true });
    const retained = history.filter(l => now - l.at < 7 * 24 * 60 * 60_000);
    const tmp = join(dirPath, `.state-${process.pid}-${Date.now()}.tmp`);
    try {
        writeFileSync(tmp, JSON.stringify({ launches: retained }, null, 1) + '\n');
        renameSync(tmp, stateFile);
    } finally {
        rmSync(tmp, { force: true });
    }
}

// Launch each due side in turn. Its pending row is saved before the launch runs and replaced by the outcome after it.
// A side whose turn comes with less than MIN_LAUNCH_MS left before `deadline` waits for the next pass.
export async function runLaunches(due: readonly SideConfig[], history: Launch[], stateFile: string,
    run: (s: SideConfig, budgetMs: number) => Promise<LaunchOutcome>, now: () => number, deadline: number,
    log: (line: string) => void = () => {}): Promise<Launch[]> {
    for (const s of due) {
        const left = deadline - now();
        if (left < MIN_LAUNCH_MS) { log(`CLOUD_LAUNCH ${s.side} skipped: ${Math.max(0, Math.floor(left / 1000))}s left in this pass`); continue; }
        const via = s.kind === 'codex' ? 'codex' : s.via ?? 'routine';
        const pending: Launch = { side: s.side, kind: s.kind, via, at: now(), ok: true, pending: true, detail: 'pending: outcome unknown until the launch returns' };
        history.push(pending);
        writeLaunchState(stateFile, history, pending.at);
        let r: LaunchOutcome;
        try { r = await run(s, left); } catch (e) { r = { ok: false, detail: String(e).slice(0, 200) }; }
        const attemptedAt = now();
        history.splice(history.indexOf(pending), 1, { side: s.side, kind: s.kind, via, at: attemptedAt, ok: r.ok, detail: r.detail });
        writeLaunchState(stateFile, history, attemptedAt);
        log(`CLOUD_LAUNCH ${s.side} ${r.ok ? 'admitted' : 'failed'}: ${r.detail}`);
    }
    return history;
}

if (import.meta.main) {
    const passStart = Date.now();
    const args = process.argv.slice(2);
    if (args[0] === '--prompt') {
        const kind = args[1];
        const side = args[2];
        if ((kind !== 'claude' && kind !== 'codex') || !side) {
            console.error('usage: bun scripts/cloud-launch.ts --prompt <claude|codex> <side>');
            process.exit(2);
        }
        console.log(sessionPrompt(kind, side));
        process.exit(0);
    }
    if (!args.includes('--once') && !args.includes('--dry')) { console.log('usage: bun scripts/cloud-launch.ts --once | --dry | --prompt <claude|codex> <side>'); process.exit(2); }
    try {
        if (existsSync(join(root, '.practice', 'stop-cloud-launch'))) { console.log('CLOUD_LAUNCH stopped by .practice/stop-cloud-launch'); process.exit(0); }
        const configFile = join(dir, 'config.json');
        if (!existsSync(configFile)) { console.log(`CLOUD_LAUNCH no config (${configFile})`); process.exit(0); }
        const config = readConfig(readFileSync(configFile, 'utf8'));
        const seen = allLeaseLastSeen(fleetGitWindow(root, 'cloud launch', 60_000), join(FLEET_DIR(), 'leases'));
        const owners = JSON.parse(readFileSync(join(FLEET_DIR(), 'owners.json'), 'utf8')).accounts as Record<string, { side: string }>;
        const owned = new Map<string, number>();
        let stranded = 0;
        const now = Date.now();
        for (const [name, o] of Object.entries(owners)) {
            if (exempt(name)) continue;
            owned.set(o.side, (owned.get(o.side) ?? 0) + 1);
            const s = seen.get(o.side);
            if (s === undefined || now - s >= STRANDED_MS) stranded++;
        }
        const stateFile = join(dir, 'state.json');
        const history: Launch[] = (() => { try { return JSON.parse(readFileSync(stateFile, 'utf8')).launches ?? []; } catch { return []; } })();
        const decisions = launchDecisions({ config, seen, owned, stranded, history, now });
        const due = decisions.filter(d=>d.reason==='due').map(d=>d.config);
        const liveSides = config.sides.filter(s => { const t = seen.get(s.side); return t !== undefined && now - t < LIVE_MS; }).map(s => s.side);
        console.log(`CLOUD_LAUNCH controllers-recent=${liveSides.join(',') || 'none'} stranded=${stranded} due=${due.map(s => s.side).join(',') || 'none'}${args.includes('--dry') ? ' (dry)' : ''}`);
        for (const decision of decisions) console.log(launchDecisionLine(decision));
        if (args.includes('--dry')) process.exit(0);
        await runLaunches(due, history, stateFile, launch, Date.now, passStart + PASS_BUDGET_MS, console.log);
        writeLaunchState(stateFile, history, now);
    } catch (e) { console.log(`CLOUD_LAUNCH fail ${String(e).replace(/\s+/g, ' ').slice(0, 240)}`); process.exit(1); }
}
