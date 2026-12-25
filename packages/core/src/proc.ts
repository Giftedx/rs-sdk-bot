import { readFileSync } from 'node:fs';
import { uptime } from 'node:os';

// A PowerShell read that hangs ends after this time. The exit code is then null, and the readers below report "not known":
// commandLine gives null and processStartTimes gives null. A controller loop must not wait on a hung read for good.
export const POWERSHELL_TIMEOUT_MS = 20_000;
export const PROCESS_QUERY_CACHE_MS = 5_000;

async function killSpawnTree(proc: Bun.Subprocess<'ignore', 'pipe', 'ignore'>): Promise<void> {
    if (process.platform === 'win32' && Number.isSafeInteger(proc.pid) && proc.pid > 0) {
        try {
            const killer = Bun.spawn(['taskkill', '/PID', String(proc.pid), '/T', '/F'], { stdout: 'ignore', stderr: 'ignore', windowsHide: true });
            await Promise.race([killer.exited, Bun.sleep(1500)]);
        } catch { /* fallback below */ }
    }
    try { proc.kill('SIGKILL'); } catch { /* already exited */ }
}

// Non-blocking subprocess execution with bounded timeout and tree kill on expiry.
export async function spawnAsyncTimed(cmd: string[], timeoutMs = POWERSHELL_TIMEOUT_MS): Promise<{ exitCode: number | null; stdout: string }> {
    let proc: Bun.Subprocess<'ignore', 'pipe', 'ignore'>;
    try {
        proc = Bun.spawn(cmd, { stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', windowsHide: true });
    } catch {
        return { exitCode: null, stdout: '' };
    }
    const stdoutP = new Response(proc.stdout).text().catch(() => '');
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        const raced = await Promise.race([
            Promise.all([stdoutP, proc.exited]).then(([stdout, exitCode]) => ({ stdout, exitCode })),
            new Promise<null>(resolve => {
                timer = setTimeout(() => { timedOut = true; resolve(null); }, timeoutMs);
            }),
        ]);
        if (timer) clearTimeout(timer);
        if (!raced || timedOut) {
            await killSpawnTree(proc);
            await Promise.race([stdoutP, Bun.sleep(250)]);
            return { exitCode: null, stdout: '' };
        }
        return raced;
    } catch {
        if (timer) clearTimeout(timer);
        await killSpawnTree(proc);
        return { exitCode: null, stdout: '' };
    }
}

export type ProcessTableInfo = { createdAt: number | null; commandLine: string | null };
const processInfoCache = new Map<number, { at: number; info: ProcessTableInfo }>();
let inFlightBatch: { key: string; promise: Promise<Map<number, ProcessTableInfo> | null> } | null = null;

export function clearProcessInfoCache(): void {
    processInfoCache.clear();
}

// Non-blocking batch read of CreationDate and CommandLine for live PIDs on Windows (Linux reads /proc synchronously
// in microseconds). Uses a short TTL cache unless `uncached` is true so concurrent pool logins do not spawn
// redundant PowerShell processes while kill authorization checks never trust stale entries.
export async function processInfoBatchAsync(
    pids: readonly number[],
    now = Date.now(),
    opts: { uncached?: boolean } = {},
): Promise<Map<number, ProcessTableInfo> | null> {
    const ids = [...new Set(pids.filter(p => Number.isSafeInteger(p) && p > 0))];
    const out = new Map<number, ProcessTableInfo>();
    if (!ids.length) return out;
    const liveIds = ids.filter(pidAlive);
    if (!liveIds.length) return out;

    if (process.platform === 'linux') {
        for (const pid of liveIds) {
            let line: string | null = null;
            try { line = readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ').trim() || null; } catch { /* exited */ }
            out.set(pid, { createdAt: null, commandLine: line });
        }
        return out;
    }
    if (process.platform !== 'win32') return null;

    const missing: number[] = [];
    for (const pid of liveIds) {
        const hit = opts.uncached ? undefined : processInfoCache.get(pid);
        if (hit && now - hit.at < PROCESS_QUERY_CACHE_MS) out.set(pid, hit.info);
        else missing.push(pid);
    }
    if (!missing.length) return out;

    const key = missing.slice().sort((a, b) => a - b).join(',');
    let batchP: Promise<Map<number, ProcessTableInfo> | null>;
    if (!opts.uncached && inFlightBatch && inFlightBatch.key === key) {
        batchP = inFlightBatch.promise;
    } else {
        const where = missing.map(p => `ProcessId=${p}`).join(' OR ');
        const script = `$ErrorActionPreference='Stop'; $s=[wmisearcher]"SELECT ProcessId,CreationDate,CommandLine FROM Win32_Process WHERE ${where}"; foreach($p in $s.Get()){ $cd=$p['CreationDate']; $c=if($cd){([DateTimeOffset][Management.ManagementDateTimeConverter]::ToDateTime($cd)).ToUnixTimeMilliseconds()}else{''}; $cl=$p['CommandLine']; $cmd=if($cl){($cl -replace "[\\r\\n]+",' ')}else{''}; '{0}|{1}|{2}' -f $p['ProcessId'],$c,$cmd }; 'read'`;
        const run = (async (): Promise<Map<number, ProcessTableInfo> | null> => {
            const r = await spawnAsyncTimed(['powershell', '-NoProfile', '-NonInteractive', '-Command', script], POWERSHELL_TIMEOUT_MS);
            const lines = r.stdout.trim().split(/\r?\n/);
            if (r.exitCode !== 0 || lines.pop() !== 'read') return null;
            const fetched = new Map<number, ProcessTableInfo>();
            for (const line of lines) {
                const first = line.indexOf('|');
                if (first <= 0) continue;
                const second = line.indexOf('|', first + 1);
                if (second < 0) continue;
                const pid = Number(line.slice(0, first));
                const rawAt = line.slice(first + 1, second).trim();
                const at = rawAt ? Number(rawAt) : null;
                const cmd = line.slice(second + 1).trim() || null;
                if (Number.isSafeInteger(pid) && pid > 0) {
                    fetched.set(pid, { createdAt: at !== null && Number.isFinite(at) ? at : null, commandLine: cmd });
                }
            }
            const stamp = Date.now();
            if (processInfoCache.size > 512) {
                for (const [k, v] of processInfoCache) if (stamp - v.at >= PROCESS_QUERY_CACHE_MS) processInfoCache.delete(k);
            }
            for (const pid of missing) {
                const info = fetched.get(pid);
                if (info) processInfoCache.set(pid, { at: stamp, info });
            }
            return fetched;
        })();
        if (opts.uncached) {
            batchP = run;
        } else {
            inFlightBatch = { key, promise: run };
            batchP = run.finally(() => { if (inFlightBatch?.promise === run) inFlightBatch = null; });
        }
    }
    const fetched = await batchP;
    if (!fetched) return null;
    for (const [pid, info] of fetched) out.set(pid, info);
    return out;
}

export async function processStartTimesAsync(pids: readonly number[]): Promise<Map<number, number> | null> {
    const ids = [...new Set(pids.filter(p => Number.isSafeInteger(p) && p > 0))];
    if (!ids.length) return new Map();
    if (process.platform !== 'win32') return null;
    const batch = await processInfoBatchAsync(ids);
    if (!batch) return null;
    const out = new Map<number, number>();
    for (const [pid, info] of batch) if (info.createdAt !== null) out.set(pid, info.createdAt);
    return out;
}

export async function pidStartedAfterAsync(
    pid: number,
    savedAt: number,
    read: typeof processStartTimesAsync = processStartTimesAsync,
): Promise<boolean> {
    return laterProcessHolds(pid, savedAt, await read([pid]));
}

export async function processMatchesRecentAsync(pid: number, marker: string, now = Date.now()): Promise<boolean> {
    const hit = recentCommandLines.get(pid);
    const line = hit && now - hit.at < PROCESS_MATCH_CACHE_MS ? hit.line : await commandLineAsync(pid);
    if (!hit || now - hit.at >= PROCESS_MATCH_CACHE_MS) {
        if (recentCommandLines.size > 256) {
            for (const [k, v] of recentCommandLines) if (now - v.at >= PROCESS_MATCH_CACHE_MS) recentCommandLines.delete(k);
        }
        recentCommandLines.set(pid, { at: now, line });
    }
    return line?.includes(marker) ?? false;
}

export async function commandLineAsync(pid: number, opts: { uncached?: boolean } = {}): Promise<string | null> {
    if (!Number.isInteger(pid) || pid <= 0) return null;
    if (!pidAlive(pid)) return null;
    if (process.platform === 'linux') {
        try { return readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ').trim() || null; }
        catch { return null; }
    }
    if (process.platform === 'win32') {
        const batch = await processInfoBatchAsync([pid], Date.now(), opts);
        return batch?.get(pid)?.commandLine ?? null;
    }
    const r = await spawnAsyncTimed(['ps', '-o', 'command=', '-p', String(pid)], POWERSHELL_TIMEOUT_MS);
    return r.stdout.trim() || null;
}

export type TimedSpawnSyncOptions<
    In extends Bun.SpawnOptions.Writable = 'ignore',
    Out extends Bun.SpawnOptions.Readable = 'pipe',
    Err extends Bun.SpawnOptions.Readable = 'pipe',
> = Bun.SpawnOptions.SpawnSyncOptions<In, Out, Err> & { timeout: number };

// In Bun v1.3.14 on Windows, Bun.spawnSync reuses a sync libuv loop whose cached clock lags behind after an async sleep
// or external wait, so the first call with a timeout can fail immediately with null exitCode and SIGTERM even when the
// process completes quickly. A single immediate retry runs with a refreshed clock while real hangs still time out.
export function spawnSyncTimed<
    const In extends Bun.SpawnOptions.Writable = 'ignore',
    const Out extends Bun.SpawnOptions.Readable = 'pipe',
    const Err extends Bun.SpawnOptions.Readable = 'pipe',
>(cmd: string[], options: TimedSpawnSyncOptions<In, Out, Err>): Bun.SyncSubprocess<Out, Err> {
    const started = Date.now();
    const first = Bun.spawnSync(cmd, { ...options, windowsHide: true });
    if (first.exitCode === null && first.signalCode === 'SIGTERM' && Date.now() - started < options.timeout / 2) {
        return Bun.spawnSync(cmd, { ...options, windowsHide: true });
    }
    return first;
}

export const pidAlive = (pid: number): boolean => {
    if (!Number.isSafeInteger(pid) || pid <= 0) return false;
    try { process.kill(pid, 0); return true; }
    catch (e) { return (e as NodeJS.ErrnoException)?.code === 'EPERM'; }
};

// The command line of a live process, or null. Used to check that a saved PID is still our process:
// Windows reuses PIDs, so a stale pids.json could otherwise point at an unrelated program.
export function commandLine(pid: number): string | null {
    if (!Number.isInteger(pid) || pid <= 0) return null;
    if (process.platform === 'win32') {
        if (!pidAlive(pid)) return null;
        const r = spawnSyncTimed(
            ['powershell', '-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference='Stop'; foreach($p in ([wmisearcher]"SELECT CommandLine FROM Win32_Process WHERE ProcessId=${pid}").Get()){ $p['CommandLine'] }`],
            { stdout: 'pipe', stderr: 'ignore', windowsHide: true, timeout: POWERSHELL_TIMEOUT_MS },
        );
        if (r.exitCode !== 0) return null;
        const out = r.stdout.toString().trim();
        return out.length > 0 ? out : null;
    }
    if (process.platform === 'linux') {
        try { return readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ').trim() || null; }
        catch { return null; } // A process can end between observation and the read.
    }
    const r = Bun.spawnSync(['ps', '-o', 'command=', '-p', String(pid)], { stdout: 'pipe', stderr: 'ignore' ,windowsHide:true});
    return r.stdout.toString().trim() || null;
}

// Uncached: every kill path (safeKill, safeKillOne, killTree callers) authorizes with this, and a reused PID must
// never pass on an old command line.
export function processMatches(pid: number, marker: string): boolean {
    return commandLine(pid)?.includes(marker) ?? false;
}

// Observation only, never authorization to kill. One PowerShell start per lookup costs about 1.4 s on this PC, and a
// recovery authority check asks for the same command lines across permit issue, child binding, and lease sweeps, so a
// command line is reused from recentCommandLines or processInfoCache for a short window.
const recentCommandLines = new Map<number, { at: number; line: string | null }>();
export const PROCESS_MATCH_CACHE_MS = 8_000;

export function clearRecentCommandLines(): void {
    recentCommandLines.clear();
}

export function recentCommandLine(
    pid: number,
    now = Date.now(),
    read: (pid: number) => string | null = commandLine,
): string | null {
    if (!Number.isInteger(pid) || pid <= 0) return null;
    const hit = recentCommandLines.get(pid);
    if (hit && now - hit.at < PROCESS_MATCH_CACHE_MS) return hit.line;
    const infoHit = processInfoCache.get(pid);
    if (infoHit && now - infoHit.at < PROCESS_QUERY_CACHE_MS) {
        recentCommandLines.set(pid, { at: now, line: infoHit.info.commandLine });
        return infoHit.info.commandLine;
    }
    const line = read(pid);
    if (recentCommandLines.size > 256) {
        for (const [k, v] of recentCommandLines) if (now - v.at >= PROCESS_MATCH_CACHE_MS) recentCommandLines.delete(k);
    }
    recentCommandLines.set(pid, { at: now, line });
    return line;
}

export function processMatchesRecent(pid: number, marker: string, now = Date.now()): boolean {
    return recentCommandLine(pid, now)?.includes(marker) ?? false;
}

// The start time (Unix ms) of each listed PID that runs, from one read of the process table. A process that started
// after a PID was saved is not the saved process. A PID that does not run has no entry. null: the read failed or the
// platform has no reader, so the result proves nothing. One PowerShell start: call it at a slow interval only.
export function processStartTimes(pids: readonly number[]): Map<number, number> | null {
    const ids = [...new Set(pids.filter(p => Number.isSafeInteger(p) && p > 0))], out = new Map<number, number>();
    if (!ids.length) return out;
    if (process.platform !== 'win32') return null;
    const liveIds = ids.filter(pidAlive);
    if (!liveIds.length) return out;
    const now = Date.now();
    const missing: number[] = [];
    for (const pid of liveIds) {
        const hit = processInfoCache.get(pid);
        if (hit && now - hit.at < PROCESS_QUERY_CACHE_MS) {
            if (hit.info.createdAt !== null) out.set(pid, hit.info.createdAt);
        } else {
            missing.push(pid);
        }
    }
    if (!missing.length) return out;
    // The last line proves that the query ran to its end: a failed query stops the script before it.
    const where = missing.map(p => `ProcessId=${p}`).join(' OR ');
    const script = `$ErrorActionPreference='Stop'; $s=[wmisearcher]"SELECT ProcessId,CreationDate FROM Win32_Process WHERE ${where}"; foreach($p in $s.Get()){ $cd=$p['CreationDate']; if($cd){ '{0}|{1}' -f $p['ProcessId'],([DateTimeOffset][Management.ManagementDateTimeConverter]::ToDateTime($cd)).ToUnixTimeMilliseconds() } }; 'read'`;
    const r = spawnSyncTimed(['powershell', '-NoProfile', '-NonInteractive', '-Command', script], { stdout: 'pipe', stderr: 'ignore', windowsHide: true, timeout: POWERSHELL_TIMEOUT_MS });
    const lines = r.stdout.toString().trim().split(/\r?\n/);
    if (r.exitCode !== 0 || lines.pop() !== 'read') return null;
    for (const line of lines) {
        const [pid, at] = line.split('|').map(Number);
        if (Number.isSafeInteger(pid) && Number.isFinite(at)) out.set(pid!, at!);
    }
    return out;
}

// The system gives the id of an ended process to a later process. A record that a process wrote at `savedAt`, about
// itself or about a child that it started, names a process that started before `savedAt`. So a process that holds the
// id and started after `savedAt` is a different process. The slack covers a clock step between the two times.
// `starts` is one processStartTimes read: null, an id that it does not list, or a record with no time proves nothing.
export const PID_START_SLACK_MS = 5000;
export function laterProcessHolds(pid: number, savedAt: number, starts: ReadonlyMap<number, number> | null): boolean {
    const start = starts?.get(pid);
    return start !== undefined && Number.isFinite(savedAt) && start > savedAt + PID_START_SLACK_MS;
}

/** The start of this PC, from its uptime counter. A start that keeps the counter (Windows Fast Startup) gives an older
 * time, which proves less and never more. */
export const bootedAt = (): number => Date.now() - uptime() * 1000;

/** Whether `at` lies before the start of this PC. Each process that ran then has ended, whatever process holds its id. */
export const beforeBoot = (at: number, boot = bootedAt()): boolean => Number.isFinite(at) && at < boot - PID_START_SLACK_MS;

// laterProcessHolds with its own read of the process table: one PowerShell start on Windows. A failed read proves
// nothing and gives false.
export function pidStartedAfter(pid: number, savedAt: number, read: typeof processStartTimes = processStartTimes): boolean {
    return laterProcessHolds(pid, savedAt, read([pid]));
}

// A light process that sleeps `seconds` and carries `label` on its command line, for a check that matches a live
// process by command line (processMatchesRecent). On Windows its cmd.exe and ping tree measured 21 MB, where a Bun
// runtime that sleeps measured 74 MB. End it with killTree: the sleep is a child process.
export function sleeperCommand(label: string, seconds = 900): string[] {
    if (!/^[-A-Za-z0-9_.]+$/.test(label)) throw Error('sleeper label must be letters, digits, dots, dashes or underscores');
    return process.platform === 'win32'
        // `rem` makes the rest of its line a comment, so the label comes after the sleep.
        ? ['cmd.exe', '/d', '/s', '/c', `ping -n ${seconds + 1} -w 1000 127.0.0.1 >nul & rem ${label}`]
        : ['sh', '-c', `sleep ${seconds} # ${label}`];
}

type UnixProcess = { pid: number; parent: number; birth: string };
function unixProcess(pid: number): UnixProcess | null {
    if (process.platform === 'linux') {
        try {
            // comm can contain spaces and parentheses. The fields after its closing parenthesis start with state.
            const stat = readFileSync(`/proc/${pid}/stat`, 'utf8'), fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
            if (fields[0] === 'Z' || fields[0] === 'X' || !fields[19]) return null;
            return { pid, parent: Number(fields[1]), birth: fields[19] };
        } catch { return null; }
    }
    const r = Bun.spawnSync(['ps', '-o', 'ppid=,lstart=', '-p', String(pid)], { stdout: 'pipe', stderr: 'ignore', windowsHide: true });
    const row = /^(\d+)\s+(.+)$/.exec(r.stdout.toString().trim());
    return r.exitCode === 0 && row ? { pid, parent: Number(row[1]), birth: row[2]! } : null;
}

// Snapshot descendants before their parent ends and they are reparented. Each signal checks the birth identity
// again: an exited child whose PID has been reused is never a target. No process-group ownership is assumed.
function unixTree(pid: number): UnixProcess[] {
    const root = unixProcess(pid);
    if (!root) return [];
    const r = Bun.spawnSync(['ps', '-ax', '-o', 'pid=,ppid='], { stdout: 'pipe', stderr: 'ignore', windowsHide: true });
    if (unixProcess(pid)?.birth !== root.birth) return [];
    const children = new Map<number, number[]>();
    if (r.exitCode === 0) for (const line of r.stdout.toString().trim().split(/\r?\n/)) {
        const [child, parent] = line.trim().split(/\s+/).map(Number);
        if (!Number.isSafeInteger(child) || !Number.isSafeInteger(parent)) continue;
        const entries = children.get(parent!) ?? []; entries.push(child!); children.set(parent!, entries);
    }
    const tree = [root], seen = new Set([pid]);
    for (let i = 0; i < tree.length; i++) for (const child of children.get(tree[i]!.pid) ?? []) {
        if (seen.has(child)) continue;
        seen.add(child);
        const identity = unixProcess(child);
        if (identity?.parent === tree[i]!.pid) tree.push(identity);
    }
    return tree.reverse();
}
const sameUnixProcess = (p: UnixProcess) => unixProcess(p.pid)?.birth === p.birth;
function signalUnixProcess(p: UnixProcess, signal: NodeJS.Signals): void {
    if (sameUnixProcess(p)) try { process.kill(p.pid, signal); } catch { /* exited after the identity check */ }
}

// ownsProcessGroup is valid only for a child launched with detached:true on POSIX. Its group remains addressable
// when the child exits before its descendants; ordinary callers authorize individual descendant identities instead.
export async function killTree(pid: number, ownsProcessGroup = false): Promise<void> {
    // POSIX treats zero and negative PIDs as process groups, which this function never owns.
    if (!Number.isSafeInteger(pid) || pid <= 0) return;
    processInfoCache.delete(pid);
    recentCommandLines.delete(pid);
    if (process.platform === 'win32') {
        await spawnAsyncTimed(['taskkill', '/PID', String(pid), '/T', '/F'], 5_000);
    } else if (ownsProcessGroup) {
        const signal = (value: NodeJS.Signals | 0) => { try { process.kill(-pid, value); return true; } catch { return false; } };
        if (!signal('SIGTERM')) return;
        const deadline = performance.now() + 1000;
        while (signal(0) && performance.now() < deadline) await Bun.sleep(50);
        signal('SIGKILL');
    } else {
        const tree = unixTree(pid);
        for (const p of tree) signalUnixProcess(p, 'SIGTERM');
        const deadline = performance.now() + 1000;
        while (tree.some(sameUnixProcess) && performance.now() < deadline) await Bun.sleep(50);
        for (const p of tree) signalUnixProcess(p, 'SIGKILL');
    }
}

// Kills the tree only if the PID still runs a command containing `marker`. Returns whether it killed.
// The matching process alone, not its children: a controller whose detached runs must outlive it.
export async function safeKillOne(pid: number, marker: string): Promise<boolean> {
    const line = await commandLineAsync(pid, { uncached: true });
    if (!line?.includes(marker)) return false;
    processInfoCache.delete(pid);
    recentCommandLines.delete(pid);
    if (process.platform === 'win32') await spawnAsyncTimed(['taskkill', '/PID', String(pid), '/F'], 5_000);
    else { try { process.kill(pid, 'SIGTERM'); } catch {} }
    for (let i = 0; i < 40 && pidAlive(pid) && (await commandLineAsync(pid, { uncached: true })) !== null; i++) await Bun.sleep(100);
    return true;
}
export async function safeKill(pid: number, marker: string): Promise<boolean> {
    const line = await commandLineAsync(pid, { uncached: true });
    if (!line?.includes(marker)) return false;
    await killTree(pid);
    for (let i = 0; i < 40 && pidAlive(pid) && (await commandLineAsync(pid, { uncached: true })) !== null; i++) await Bun.sleep(100);
    return true;
}
