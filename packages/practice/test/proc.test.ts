import { test, expect, spyOn } from 'bun:test';
import { commandLine, commandLineAsync, killTree, processMatches, processMatchesRecent, processStartTimes, safeKill, safeKillOne, sleeperCommand, spawnSyncTimed, POWERSHELL_TIMEOUT_MS } from '../../core/src/proc';

function alive(pid: number): boolean {
    try { process.kill(pid, 0); return true; } catch { return false; }
}

test('killTree ignores PIDs that would address a process group', async () => {
    for (const pid of [0, -1, -process.pid, NaN, 1.5]) await killTree(pid);
    expect(alive(process.pid)).toBe(true);
});

// Mutate Bun.spawnSync and process.platform; keep strictly sequential before live-process tests.
test('a PowerShell read that times out gives "not known" and carries the time limit', () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    const calls: any[] = [];
    // A timed-out spawn ends with a null exit code and whatever output it had.
    const spawn = spyOn(Bun, 'spawnSync').mockImplementation(((command: string[], options: any) => {
        calls.push({ command, options });
        return { exitCode: null, stdout: Buffer.from(''), stderr: Buffer.from(''), success: false } as any;
    }) as any);
    Object.defineProperty(process, 'platform', { value: 'win32' });
    try {
        expect(processStartTimes([process.pid])).toBeNull();
        expect(commandLine(process.pid)).toBeNull();
        expect(calls).toHaveLength(2);
        for (const call of calls) {
            expect(call.command[0]).toBe('powershell');
            expect(call.options.timeout).toBe(POWERSHELL_TIMEOUT_MS);
        }
        // A non-zero exit with stray stdout must also be treated as "not known".
        spawn.mockImplementation((() => ({ exitCode: 1, stdout: Buffer.from('partial output'), stderr: Buffer.from(''), success: false }) as any) as any);
        expect(commandLine(process.pid)).toBeNull();
    } finally {
        Object.defineProperty(process, 'platform', platform);
        spawn.mockRestore();
    }
});

test('spawnSyncTimed retries once on an immediate SIGTERM null exit and stops after two', () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    const livePid = process.pid;
    const replies: any[] = [
        { exitCode: null, signalCode: 'SIGTERM', stdout: Buffer.from(''), stderr: Buffer.from(''), success: false },
        { exitCode: 0, stdout: Buffer.from('C:\\bun.exe'), stderr: Buffer.from(''), success: true },
        { exitCode: null, signalCode: 'SIGTERM', stdout: Buffer.from(''), stderr: Buffer.from(''), success: false },
        { exitCode: 0, stdout: Buffer.from(`${livePid}|1700000000000\nread\n`), stderr: Buffer.from(''), success: true },
        { exitCode: null, signalCode: 'SIGTERM', stdout: Buffer.from(''), stderr: Buffer.from(''), success: false },
        { exitCode: null, signalCode: 'SIGTERM', stdout: Buffer.from(''), stderr: Buffer.from(''), success: false },
        { exitCode: null, signalCode: 'SIGTERM', stdout: Buffer.from(''), stderr: Buffer.from(''), success: false },
        { exitCode: null, signalCode: 'SIGTERM', stdout: Buffer.from(''), stderr: Buffer.from(''), success: false },
    ];
    let calls = 0;
    const spawn = spyOn(Bun, 'spawnSync').mockImplementation((() => replies[calls++]) as any);
    Object.defineProperty(process, 'platform', { value: 'win32' });
    try {
        expect(commandLine(livePid)).toBe('C:\\bun.exe');
        expect(calls).toBe(2);
        expect(processStartTimes([livePid])).toEqual(new Map([[livePid, 1700000000000]]));
        expect(calls).toBe(4);
        expect(commandLine(livePid)).toBeNull();
        expect(calls).toBe(6);
        expect(processStartTimes([livePid])).toBeNull();
        expect(calls).toBe(8);
    } finally {
        Object.defineProperty(process, 'platform', platform);
        spawn.mockRestore();
    }
});

// Independent live-process checks: each owns its own spawned child PID or performs uncached read-only queries.
test.concurrent('a sleeper stays alive with its label on the command line until killTree ends it', async () => {
    expect(() => sleeperCommand('bad label; rm')).toThrow('sleeper label');
    const label = 'sleeper-test-' + Date.now();
    const p = Bun.spawn(sleeperCommand(label, 30), { stdout: 'ignore', stderr: 'ignore', windowsHide: true });
    await Bun.sleep(1000);
    expect(p.exitCode).toBeNull();
    expect(processMatchesRecent(p.pid, label)).toBe(true);
    await killTree(p.pid);
    await p.exited;
    expect(alive(p.pid)).toBe(false);
}, 15000);

test.concurrent.skipIf(process.platform === 'win32')('killTree ends descendants holding inherited pipes, including a child that ignores TERM, and preserves a sibling', async () => {
    const grandchild = `process.on('SIGTERM', () => console.log('IGNORED ' + process.pid)); console.log('GRANDCHILD ' + process.pid); setInterval(() => {}, 1000);`;
    const child = `Bun.spawn([process.execPath, '-e', ${JSON.stringify(grandchild)}], {stdout:'inherit',stderr:'inherit'}); console.log('CHILD ' + process.pid); setInterval(() => {}, 1000);`;
    const parent = `Bun.spawn([process.execPath, '-e', ${JSON.stringify(child)}], {stdout:'inherit',stderr:'inherit'}); console.log('ROOT ' + process.pid); setInterval(() => {}, 1000);`;
    const p = Bun.spawn([process.execPath, '-e', parent], { stdout: 'pipe', stderr: 'inherit', windowsHide: true });
    const sibling = Bun.spawn([process.execPath, '-e', 'setInterval(() => {}, 1000)'], { stdout: 'ignore', stderr: 'ignore', windowsHide: true });
    let output = '';
    const drained = (async () => { for await (const chunk of p.stdout) output += new TextDecoder().decode(chunk); })();
    try {
        const deadline = performance.now() + 5000;
        while (!output.includes('GRANDCHILD ') && performance.now() < deadline) await Bun.sleep(10);
        expect(output).toContain('GRANDCHILD ');
        const ids = [...output.matchAll(/^(?:ROOT|CHILD|GRANDCHILD) (\d+)$/gm)].map(m => Number(m[1]));
        expect(ids).toHaveLength(3);
        await killTree(p.pid);
        await p.exited;
        let timer: ReturnType<typeof setTimeout> | undefined;
        try { await Promise.race([drained, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error('descendant retained stdout after killTree')), 3000); })]); }
        finally { clearTimeout(timer); }
        expect(output).toContain('IGNORED ');
        for (const pid of ids) expect(commandLine(pid)).toBeNull();
        expect(alive(sibling.pid)).toBe(true);
    } finally {
        for (const match of output.matchAll(/^(?:ROOT|CHILD|GRANDCHILD) (\d+)$/gm)) try { process.kill(Number(match[1]), 'SIGKILL'); } catch {}
        if (p.exitCode === null) p.kill('SIGKILL');
        sibling.kill('SIGKILL');
        await Promise.all([p.exited, sibling.exited, drained]);
    }
}, 15000);

test.concurrent.skipIf(process.platform !== 'linux')('command line observations tolerate a child exiting during repeated reads', async () => {
    const child = Bun.spawn([process.execPath, '-e', 'setTimeout(() => {}, 20)'], { stdout: 'ignore', stderr: 'ignore', windowsHide: true });
    try {
        for (let i = 0; i < 200; i++) { expect(() => commandLine(child.pid)).not.toThrow(); await Bun.sleep(1); }
        await child.exited;
        expect(commandLine(child.pid)).toBeNull();
    } finally { if (child.exitCode === null) child.kill('SIGKILL'); }
}, 5000);

test.concurrent('safeKill leaves a process alone when the marker does not match, and kills it when it does', async () => {
    const child = Bun.spawn(['bun', '-e', 'setTimeout(() => {}, 60000) // marker-sleeper'], { stdout: 'ignore', windowsHide: true });
    try {
        await Bun.sleep(500);
        expect(await safeKill(child.pid, 'some-other-program')).toBe(false);
        expect(alive(child.pid)).toBe(true);
        expect(await safeKill(child.pid, 'marker-sleeper')).toBe(true);
        await child.exited;
        expect(alive(child.pid)).toBe(false);
    } finally {
        if (child.exitCode === null) try { child.kill('SIGKILL'); } catch {}
    }
}, 30_000);

test.concurrent('commandLineAsync and safeKillOne authorize uncached and kill matching child asynchronously', async () => {
    const marker = `async-proc-marker-${Date.now()}`;
    const child = Bun.spawn(['bun', '-e', `setTimeout(() => {}, 60000) // ${marker}`], { stdout: 'ignore', stderr: 'ignore', windowsHide: true });
    try {
        await Bun.sleep(400);
        const line = await commandLineAsync(child.pid, { uncached: true });
        expect(line).toContain(marker);
        expect(await safeKillOne(child.pid, 'wrong-marker')).toBe(false);
        expect(alive(child.pid)).toBe(true);
        expect(await safeKillOne(child.pid, marker)).toBe(true);
        await child.exited;
        expect(alive(child.pid)).toBe(false);
    } finally {
        if (child.exitCode === null) try { child.kill('SIGKILL'); } catch {}
    }
}, 30_000);

test.concurrent('processMatches checks the command line, not just the PID', () => {
    expect(processMatches(process.pid, 'bun')).toBe(true);
    expect(processMatches(process.pid, 'zzz-not-in-cmdline')).toBe(false);
    expect(processMatches(999999, 'bun')).toBe(false);
}, 30_000); // each lookup is a PowerShell CIM call of ~1.5 s

test.concurrent('processStartTimes reads the start of a live PID and lists no dead PID', () => {
    const child = Bun.spawn(['bun', '-e', 'setTimeout(() => {}, 60000)'], { stdout: 'ignore', windowsHide: true });
    const spawned = Date.now();
    try {
        const starts = processStartTimes([child.pid, process.pid, 999999, 0, -1]);
        if (process.platform !== 'win32') { expect(starts).toBeNull(); return; }
        expect([...starts!.keys()].sort((a, b) => a - b)).toEqual([child.pid, process.pid].sort((a, b) => a - b));
        // The swarm relies on this order: a process starts before the caller reads the clock after the spawn.
        expect(starts!.get(child.pid)!).toBeLessThanOrEqual(spawned);
        expect(spawned - starts!.get(child.pid)!).toBeLessThan(10_000);
        expect(starts!.get(process.pid)!).toBeLessThan(starts!.get(child.pid)!);
    } finally { child.kill(); }
    expect(processStartTimes([])).toEqual(new Map());
}, 30_000);

// Timing-sensitive timeout check (1500ms / 800ms); keep sequential after concurrent PowerShell queries finish.
test.skipIf(process.platform !== 'win32')('spawnSyncTimed recovers after an async sleep longer than timeout while real hangs still time out', async () => {
    const query = ['powershell', '-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference='Stop'; foreach($p in ([wmisearcher]"SELECT CommandLine FROM Win32_Process WHERE ProcessId=${process.pid}").Get()){ $p['CommandLine'] }`];
    const warm = spawnSyncTimed(query, { stdout: 'pipe', stderr: 'ignore', windowsHide: true, timeout: 1500 });
    expect(warm.exitCode).toBe(0);
    await Bun.sleep(2000);
    const afterSleep = spawnSyncTimed(query, { stdout: 'pipe', stderr: 'ignore', windowsHide: true, timeout: 1500 });
    expect(afterSleep.exitCode).toBe(0);
    expect(afterSleep.stdout.toString().toLowerCase()).toContain('bun');
    const started = Date.now();
    const hung = spawnSyncTimed(['powershell', '-NoProfile', '-Command', 'Start-Sleep -Seconds 5'], { stdout: 'pipe', stderr: 'ignore', windowsHide: true, timeout: 800 });
    const elapsed = Date.now() - started;
    expect(hung.exitCode).toBeNull();
    expect(elapsed).toBeGreaterThanOrEqual(700);
}, 30_000);

