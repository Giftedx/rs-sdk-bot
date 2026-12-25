// Keeps autonomous fleet controllers, publisher, status pruning, and standalone session recovery running with zero LLM Coordinator dependency.
// Honors .practice/stop-coordinator, .practice/stop-swarm, and .practice/live/stop-* owner stop files.
// Usage: bun packages/fleet/src/watchdog.ts
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CONTROLLERS, controllerState, readLaunch, type Controller, type Launch } from '../../core/src/controllers';
import { leanBunEnv } from '../../core/src/lean-bun-env';
import { appendLog, optionalWrite, rotateLog } from '../../core/src/log-rotate';
import { hasStopFile } from '../../core/src/practice-paths';
import { pidStartedAfter } from '../../core/src/proc';
import { lastResult } from '../../core/src/run-child';
import { ensureHostedQualification, type QualifyDeps } from './recovery-qualify';
import { QUALIFICATION_MISSING, runStandaloneRecoveryPass, type StandaloneRecoveryPassResult } from './session-recovery';
import { pruneStatus } from './status-prune';

const root = resolve(import.meta.dir, '../../..');
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code !== 'ESRCH'; } };

function spawnDetached(args: string[], cwd: string, stdout: string, stderr: string, env: NodeJS.ProcessEnv = process.env): number {
    const out = openSync(stdout, 'w'), err = openSync(stderr, 'w');
    try {
        const child = spawn(args[0]!, args.slice(1), { cwd, env, detached: true, windowsHide: true, stdio: ['ignore', out, err] });
        child.unref();
        if (!child.pid) throw Error('detached child did not start');
        return child.pid;
    } finally {
        closeSync(out);
        closeSync(err);
    }
}

export function restartCommand(name: Controller['name'], launch: Launch, exists: (path: string) => boolean = existsSync): string[] | string {
    if (name === 'fleet-agent') return ['scripts/fleet-agent.ts', '--daemon'];
    const plan = launch.args[0];
    if (launch.args.length !== 1 || plan === undefined || plan.startsWith('--') || !exists(plan)) return `its recorded plan is not a file: ${launch.args.join(' ').slice(0, 160)}`;
    return ['scripts/swarm.ts', plan];
}

/** The publisher writes its lock once, at its start, so a process that started later only got the same id. */
export function publisherState(lock: string, reused: typeof pidStartedAfter = pidStartedAfter): { pid: number; running: boolean } {
    const pid = existsSync(lock) ? Number(readFileSync(lock, 'utf8')) : 0;
    return { pid, running: pid > 0 && alive(pid) && !reused(pid, statSync(lock).mtimeMs) };
}

export function publisherRepo(remote: string): string | null {
    const m = /github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(remote.trim());
    return m ? m[1]! : null;
}

export type WatchdogDeps = {
    hasStop?: (flag: string) => boolean;
    prune?: (base: string, opts: { now: number }) => { moved: string[]; logs?: string[]; kept: number; failed: number };
    recover?: () => Promise<Pick<StandaloneRecoveryPassResult, 'skipped'> | void>;
    restartController?: (c: Controller, start: string[], env: NodeJS.ProcessEnv) => void;
    log?: (line: string) => void;
    now?: () => number;
    qualify?: QualifyDeps;
    // True when the live process with a lease's id started after the lease's last heartbeat (pidStartedAfter).
    reused?: (pid: number, savedAt: number) => boolean;
    // One fleet-health pass (scripts/fleet-health.ts --fix --pause-only --clear-resolved); returns its output.
    health?: () => string;
    spawn?: typeof spawnDetached;
};

// The lines of a fleet-health pass worth a watchdog log line: what it paused or cleared, each walk loop and each run
// that ignored its operator override.
export function healthLogLines(output: string): string[] {
    return output.split('\n').map(l => l.trim()).filter(l => l.startsWith('FIX ') || /\b(?:walk_loop|override_ignored):/.test(l)).slice(0, 20);
}

// The files that a pass keeps under the cap of rotateLog, because their writers are in the worker release: an edit there
// logs each live run out once. Their readers start again on a file that got shorter.
export const CAPPED_LOGS = ['route-service/service.log', 'swarm-repair.json.results.jsonl', 'live/loop-lag.jsonl'] as const;

/**
 * The log of one pass. A line that the pass before also had is left out, and the first pass of a day writes all its lines.
 * watchdog-last.json holds the time and all lines of the newest pass, so a quiet log is no sign of a dead watchdog.
 */
export function passLog(dir: string, now: number): (line: string) => void {
    const file = join(dir, 'watchdog.log'), state = join(dir, 'watchdog-last.json'), at = new Date(now).toISOString(), lines: string[] = [];
    let last: { at?: string; lines?: string[] } = {};
    try { last = JSON.parse(readFileSync(state, 'utf8')); } catch { /* the first pass */ }
    const before = new Set(last.at?.slice(0, 10) === at.slice(0, 10) ? last.lines : []);
    const save = () => optionalWrite(state, () => writeFileSync(state, JSON.stringify({ at, lines })));
    rotateLog(file);
    save();
    return line => {
        lines.push(line);
        save();
        if (!before.has(line)) appendLog(file, `${at} ${line}\n`);
    };
}

export const HOUSEKEEPING_MS = 24 * 3600_000;
/**
 * Once a day the old output of the tools moves from .practice to an archive (tools/practice-hygiene.ts --generated).
 * .practice/fleet/housekeeping.json names the archive folder: {"archiveDir": "<folder on another drive>"}. A side without
 * that file moves nothing. The log holds one run, and its last write is the time of that run.
 */
export function startHousekeeping(base: string, now: number, log: (line: string) => void, start: typeof spawnDetached = spawnDetached): void {
    const dir = join(base, '.practice', 'fleet'), config = join(dir, 'housekeeping.json'), out = join(dir, 'housekeeping.log');
    if (!existsSync(config)) return;
    if (existsSync(out)) {
        const result = lastResult(readFileSync(out, 'utf8'));
        log(`housekeeping: ${result === 'RESULT fail no result' ? 'no result yet' : result.slice(0, 300)}`);
        if (now - statSync(out).mtimeMs < HOUSEKEEPING_MS) return;
    }
    const { archiveDir } = JSON.parse(readFileSync(config, 'utf8')) as { archiveDir?: unknown };
    if (typeof archiveDir !== 'string' || !archiveDir) { log(`housekeeping not started: ${config} names no archiveDir`); return; }
    const pid = start([process.execPath, '--smol', 'tools/practice-hygiene.ts', '--generated', '--apply', '--archive-dir', archiveDir], base, out, join(dir, 'housekeeping.err.log'), leanBunEnv(process.env));
    log(`housekeeping started pid=${pid}`);
}

export async function runWatchdogPass(base = root, deps: WatchdogDeps = {}): Promise<{ stoppedByOwner: boolean; pruned: number }> {
    const now = (deps.now ?? Date.now)();
    const baseLogDir = join(base, '.practice', 'fleet');
    mkdirSync(baseLogDir, { recursive: true });
    const log = deps.log ?? passLog(baseLogDir, now);
    const stopped = deps.hasStop ?? (flag => hasStopFile(flag, base));
    const prac = join(base, '.practice'), clone = join(prac, 'fleet-command', 'repo'), pubLock = join(prac, 'dashboard-publish.lock');
    for (const file of CAPPED_LOGS) rotateLog(join(prac, file));

    let prunedCount = 0;
    try {
        const pruned = (deps.prune ?? pruneStatus)(base, { now });
        prunedCount = pruned.moved.length;
        if (pruned.moved.length || pruned.failed) {
            log(`status rows: moved ${pruned.moved.length} old practice rows to status-archive, kept ${pruned.kept}${pruned.failed ? `, ${pruned.failed} not moved` : ''}`);
        }
        if (pruned.logs?.length) log(`logs: removed ${pruned.logs.length} logs of ended swarm and pool processes`);
    } catch (e) {
        log(`status rows not pruned: ${String(e).slice(0, 200)}`);
    }

    if (!stopped('housekeeping')) {
        try { startHousekeeping(base, now, log, deps.spawn); } catch (e) { log(`housekeeping failed: ${String(e).slice(0, 200)}`); }
    }

    if (!stopped('dashboard-publish') && existsSync(join(clone, '.git'))) {
        const { pid, running } = publisherState(pubLock, deps.reused);
        if (!running) {
            const remote = Bun.spawnSync(['git', '-C', clone, 'remote', 'get-url', 'origin'], { stdout: 'pipe', stderr: 'ignore', timeout: 15_000, windowsHide: true }).stdout.toString();
            const repo = publisherRepo(remote);
            if (!repo) log(`publisher not restarted: no GitHub origin in ${clone}`);
            else {
                const r = Bun.spawnSync([process.execPath, '--smol', 'packages/dashboard/publish.ts', '--daemon'], { cwd: base, env: leanBunEnv({ ...process.env, FLEET_COMMAND_REPO: repo }), stdout: 'pipe', stderr: 'pipe', timeout: 30_000, windowsHide: true });
                log(`publisher restarted for ${repo} (previous pid=${pid || 'none'}): ${(r.stdout.toString() + r.stderr.toString()).trim().slice(0, 200)}`);
            }
        }
    }

    if (stopped('coordinator') || stopped('swarm')) {
        log('owner stop present; nothing started');
        return { stoppedByOwner: true, pruned: prunedCount };
    }

    for (const c of CONTROLLERS) {
        // A process that got the id of an ended fleet agent does not keep the fleet agent down for the lease lifetime.
        // Only a controller whose own takeLease makes the same check gets it: a restarted swarm would still find the
        // reused id live in its takeLease and exit, and the watchdog would start it again on each pass.
        const reused = c.name === 'fleet-agent' ? deps.reused ?? pidStartedAfter : undefined;
        if (controllerState(base, c, { now, reused }).state !== 'down') continue;
        const launch = readLaunch(join(base, c.launch));
        if (!launch) continue;
        const start = restartCommand(c.name, launch, p => existsSync(resolve(base, p)));
        if (typeof start === 'string') { log(`${c.name} not restarted: ${start}`); continue; }
        const env = leanBunEnv({ ...process.env, ...launch.env });
        if (deps.restartController) {
            deps.restartController(c, start, env);
            continue;
        }
        if (c.name === 'fleet-agent') {
            const r = Bun.spawnSync([process.execPath, '--smol', ...start], { cwd: base, env, stdout: 'pipe', stderr: 'pipe', timeout: 30_000, windowsHide: true });
            log(`fleet-agent restarted: ${(r.stdout.toString() + r.stderr.toString()).trim().slice(0, 200)}`);
        } else {
            mkdirSync(join(prac, 'swarm-logs'), { recursive: true });
            const swarmArgs = ['--smol', ...start, `--nonce=${randomUUID()}`];
            const pid = spawnDetached([process.execPath, ...swarmArgs], base, join(prac, 'swarm-logs', `daemon-${now}.out.log`), join(prac, 'swarm-logs', `daemon-${now}.err.log`), env);
            log(`swarm restarted pid=${pid} plan=${start[1]}`);
        }
    }

    if ((process.env.FLEET_SIDE || 'local') === 'local' && !stopped('session-recovery')) {
        try {
            const pass = deps.recover
                ? await deps.recover()
                : await runStandaloneRecoveryPass({
                    root: base,
                    log: msg => log(`session recovery: ${msg.slice(0, 400)}`),
                });
            const waiting = pass?.skipped.filter(s => s.reason.startsWith(QUALIFICATION_MISSING)) ?? [];
            if (waiting.length) {
                const newestEnd = Math.max(0, ...waiting.map(s => s.endedAt ?? 0));
                ensureHostedQualification(base, deps.now ?? Date.now, log, deps.qualify, newestEnd);
            }
        } catch (e) {
            log(`session recovery failed: ${String(e).slice(0, 200)}`);
        }
    }

    // Live-behavior guard: pause runs that loop (fast-fail loops, error statuses, walk loops with no XP or item
    // change) and clear holds that resolved. It starts no extraction run. A stop-fleet-health file turns it off.
    if ((process.env.FLEET_SIDE || 'local') === 'local' && !stopped('fleet-health')) {
        try {
            const out = deps.health
                ? deps.health()
                : (() => {
                    const r = Bun.spawnSync([process.execPath, '--smol', 'scripts/fleet-health.ts', '--fix', '--pause-only', '--clear-resolved'], { cwd: base, env: leanBunEnv(process.env), stdout: 'pipe', stderr: 'pipe', timeout: 120_000, windowsHide: true });
                    return `${r.stdout.toString()}\n${r.stderr.toString()}`;
                })();
            for (const line of healthLogLines(out)) log(`fleet health: ${line.slice(0, 300)}`);
        } catch (e) {
            log(`fleet health failed: ${String(e).slice(0, 200)}`);
        }
    }

    if ((process.env.FLEET_SIDE || 'local') === 'local' && existsSync(join(prac, 'cloud-launch', 'config.json')) && !stopped('cloud-launch')) {
        const r = Bun.spawnSync([process.execPath, '--smol', 'scripts/cloud-launch.ts', '--once'], { cwd: base, env: leanBunEnv(process.env), stdout: 'pipe', stderr: 'pipe', timeout: 240_000, windowsHide: true });
        for (const line of `${r.stdout.toString()}\n${r.stderr.toString()}`.split('\n').map(l => l.trim()).filter(Boolean).slice(-6)) {
            log(line.slice(0, 300));
        }
    }

    return { stoppedByOwner: false, pruned: prunedCount };
}

export const WATCHDOG_USAGE = 'usage: bun packages/fleet/src/watchdog.ts (no arguments: one pass of status pruning, controller restarts and standalone session recovery)';

// A pass starts each controller that it finds down as a child of the caller. So an argument never runs a pass:
// --help or -h shows the usage, and any other argument is refused.
export function watchdogArgs(argv: readonly string[]): 'run' | 'help' | 'refuse' {
    if (argv.length === 0) return 'run';
    return argv.every(a => a === '--help' || a === '-h') ? 'help' : 'refuse';
}

if (import.meta.main) {
    const mode = watchdogArgs(process.argv.slice(2));
    if (mode === 'run') await runWatchdogPass(root);
    else if (mode === 'help') console.log(WATCHDOG_USAGE);
    else { console.error(WATCHDOG_USAGE); process.exit(2); }
}
