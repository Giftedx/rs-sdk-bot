import { expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { getPriority } from 'node:os';
import { join } from 'node:path';
import { CPU_PRIORITY_ABOVE_NORMAL, CPU_PRIORITY_HIGH, ensureLiveProcessPriority, keepTreePriority, liveCpuPriority, PROCESS_TREE_POLL_MS, raiseToNormalPriority, windowsPriorityAccess, type PriorityAccess } from '../src/process-priority';
import { ROUTE_SERVICE_CPU_PRIORITY, raiseCpuPriority } from '../src/route-service';

const repo = join(import.meta.dir, '..', '..', '..');
const source = (path: string) => readFileSync(join(repo, path), 'utf8').replace(/\r\n/g, '\n');

// The swarm and the route service run for days. A watchdog task registered before the task priority fix starts them
// below normal, so each raises its own priority before it does work.
test('the swarm controller and the route service raise their own priority at start', () => {
    const swarm = source('packages/fleet/src/swarm.ts');
    const cli = swarm.slice(swarm.indexOf('export async function runSwarmCli('));
    const cliBody = cli.slice(0, cli.indexOf('\n}\n'));
    expect(cliBody).toMatch(/\n {4}ensureLiveProcessPriority\(\);\n/);
    expect(cliBody.indexOf('ensureLiveProcessPriority();')).toBeLessThan(cliBody.indexOf('setInterval(guardedTick'));

    const service = source('packages/core/src/route-service.ts');
    const main = service.slice(service.indexOf('\nif (import.meta.main) {'));
    const call = main.indexOf('\n    ensureLiveProcessPriority();\n');
    expect(call).toBeGreaterThan(main.indexOf("args.includes('--launch')"));
    expect(call).toBeLessThan(main.indexOf('serveRoutes('));
    const cpu = main.indexOf('raiseCpuPriority(ROUTE_SERVICE_CPU_PRIORITY)');
    expect(cpu).toBeGreaterThan(call);
    expect(cpu).toBeLessThan(main.indexOf('serveRoutes('));
});

// The dashboard server, the publisher and the fleet agent start under the same task, and their children inherit from them.
test('the dashboard server, the publisher and the fleet agent raise their own priority before they work', () => {
    const before = (path: string, from: string, call: string, work: string) => {
        const text = source(path), body = text.slice(text.indexOf(from));
        expect(body.indexOf(call)).toBeGreaterThan(0);
        expect(body.indexOf(call)).toBeLessThan(body.indexOf(work));
    };
    before('packages/dashboard/server.ts', "import { join }", '\nensureLiveProcessPriority();\n', 'await bindRetry(() => claimPort(PORT)');
    before('packages/dashboard/publish.ts', '\nif(import.meta.main){', '\n ensureLiveProcessPriority(log);\n', 'startLiveStream(');
    before('packages/fleet/src/fleet-agent.ts', 'export async function runFleetAgentCli(', '\n    ensureLiveProcessPriority(log);\n', 'takeLease(');
});

test('the route service raises its CPU priority to above normal and never lowers it', () => {
    expect(ROUTE_SERVICE_CPU_PRIORITY).toBe(-7);
    const run = (start: number | null) => {
        let v = start;
        const sets: number[] = [];
        const r = raiseCpuPriority(ROUTE_SERVICE_CPU_PRIORITY, () => v, n => { sets.push(n); v = n; return true; });
        return { r, sets };
    };
    expect(run(10)).toEqual({ r: { before: 10, after: -7, raised: true }, sets: [-7] });
    expect(run(0)).toEqual({ r: { before: 0, after: -7, raised: true }, sets: [-7] });
    expect(run(-7).sets).toEqual([]);
    expect(run(-14).sets).toEqual([]);
    expect(run(null).sets).toEqual([]);
});

function fake(start: { memory: number | null; io: number | null; cpu: number | null }) {
    const v = { ...start }, sets: string[] = [];
    const access: PriorityAccess = {
        memory: () => v.memory, setMemory: n => { sets.push(`memory=${n}`); v.memory = n; return true; },
        io: () => v.io, setIo: n => { sets.push(`io=${n}`); v.io = n; return true; },
        cpu: () => v.cpu, setCpu: n => { sets.push(`cpu=${n}`); v.cpu = n; return true; },
    };
    return { access, v, sets };
}

test('a scheduled-task process (memory 2, io 1, cpu below normal) is raised to normal on all three axes', () => {
    const f = fake({ memory: 2, io: 1, cpu: 10 });
    const r = raiseToNormalPriority(f.access);
    expect(f.sets).toEqual(['memory=5', 'io=2', 'cpu=0']);
    expect(r).toEqual({
        memory: { before: 2, after: 5, raised: true },
        io: { before: 1, after: 2, raised: true },
        cpu: { before: 10, after: 0, raised: true },
    });
});

test('an Ironman stage process goes above normal CPU priority, other live processes to normal', () => {
    expect(liveCpuPriority({ IRONMAN_LIVE_STAGE: '1' })).toBe(CPU_PRIORITY_ABOVE_NORMAL);
    expect(liveCpuPriority({})).toBe(0);
    const f = fake({ memory: 5, io: 2, cpu: 0 });
    expect(raiseToNormalPriority(f.access, CPU_PRIORITY_ABOVE_NORMAL).cpu).toEqual({ before: 0, after: -7, raised: true });
    expect(f.sets).toEqual(['cpu=-7']);
    raiseToNormalPriority(f.access, CPU_PRIORITY_ABOVE_NORMAL);
    expect(f.sets).toEqual(['cpu=-7']);
});

test('normal or higher priorities are never lowered, and unreadable axes are left alone', () => {
    const f = fake({ memory: 5, io: 3, cpu: -7 });
    raiseToNormalPriority(f.access);
    expect(f.sets).toEqual([]);
    const g = fake({ memory: null, io: 2, cpu: null });
    raiseToNormalPriority(g.access);
    expect(g.sets).toEqual([]);
});

test.skipIf(process.platform !== 'win32')('the Windows calls lower and restore this process memory and I/O priority', () => {
    const a = windowsPriorityAccess()!;
    expect(a).not.toBeNull();
    const before = { memory: a.memory(), io: a.io() };
    try {
        expect(a.setMemory(2)).toBe(true);
        expect(a.setIo(1)).toBe(true);
        expect([a.memory(), a.io()]).toEqual([2, 1]);
        const r = raiseToNormalPriority({ ...a, cpu: () => null });
        expect([r.memory.after, r.io.after]).toEqual([5, 2]);
        expect([a.memory(), a.io()]).toEqual([5, 2]);
    } finally {
        if (before.memory !== null) a.setMemory(before.memory);
        if (before.io !== null) a.setIo(before.io);
    }
});

test('ensureLiveProcessPriority swallows bun:ffi invoke thunk OOM errors instead of crashing login', () => {
    const oom = new RangeError('Out of memory: bun:ffi failed to allocate executable memory for the invoke thunk');
    const failingAccess: PriorityAccess = {
        memory: () => { throw oom; },
        setMemory: () => { throw oom; },
        io: () => { throw oom; },
        setIo: () => { throw oom; },
        cpu: () => { throw oom; },
        setCpu: () => { throw oom; },
    };
    expect(() => ensureLiveProcessPriority(() => {}, failingAccess)).not.toThrow();
    expect(ensureLiveProcessPriority(() => {}, failingAccess)).toBeNull();
});

// On a full CPU the fleet lease push took longer than its budget at normal priority, and every live run logged out.
test('a fleet Git command and each process that it starts later run at high priority until the command ends', async () => {
    const live = [7], sets: [number, number][] = [];
    let closed = 0;
    const stop = keepTreePriority(7, undefined, () => ({ pids: () => [...live], close: () => { closed++; } }), (pid, cpu) => {
        sets.push([pid, cpu]);
        if (pid === 8) throw Error('ended');
    });
    expect(sets).toEqual([[7, CPU_PRIORITY_HIGH]]);
    live.push(8, 9);
    await Bun.sleep(PROCESS_TREE_POLL_MS * 3);
    expect(sets).toEqual([[7, CPU_PRIORITY_HIGH], [8, CPU_PRIORITY_HIGH], [9, CPU_PRIORITY_HIGH]]);
    stop(); stop();
    live.push(10);
    await Bun.sleep(PROCESS_TREE_POLL_MS * 2);
    expect([sets.length, closed]).toEqual([3, 1]);
    // No child, no group, or a child that ended: nothing to raise, and Git goes on.
    keepTreePriority(undefined, undefined, () => { throw Error('not called'); })();
    keepTreePriority(7, undefined, () => null)();
    keepTreePriority(7, undefined, () => { throw Error('ended'); })();
    const git = source('packages/core/src/fleet-lease.ts');
    const body = git.slice(git.indexOf('async function spawnGitAsync('), git.indexOf('export type FleetGitAsync'));
    expect(body).toContain('const stopPriority = keepTreePriority(child.pid);');
    expect(body).toMatch(/finally \{\n {8}stopPriority\(\);/);
});

test.skipIf(process.platform !== 'win32')('a Windows child and its own child get the high priority', async () => {
    const inner = `const c = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 1500)'], { windowsHide: true }); console.log(c.pid); setTimeout(() => {}, 1500);`;
    const child = spawn(process.execPath, ['-e', inner], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    const stop = keepTreePriority(child.pid);
    try {
        const grandchild = await new Promise<number>(done => child.stdout!.once('data', d => done(Number(String(d)))));
        await Bun.sleep(PROCESS_TREE_POLL_MS * 3);
        expect([getPriority(child.pid!), getPriority(grandchild)]).toEqual([CPU_PRIORITY_HIGH, CPU_PRIORITY_HIGH]);
    } finally { stop(); child.kill(); }
});
