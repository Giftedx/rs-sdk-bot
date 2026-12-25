import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONTROLLERS } from '../../core/src/controllers';
import { SWARM_LOG_MAX_BYTES } from '../../core/src/log-rotate';
import { importClosure } from '../src/live-update/inspect';
import { QUALIFY_SCRIPT, qualifyStateFile } from '../src/recovery-qualify';
import { QUALIFICATION_MISSING } from '../src/session-recovery';
import {
    CAPPED_LOGS,
    passLog,
    publisherRepo,
    publisherState,
    restartCommand,
    runWatchdogPass,
    startHousekeeping,
    watchdogArgs,
} from '../src/watchdog';
import { launcherScript } from '../src/watchdog-install';

const dirs: string[] = [];
const scratch = () => {
    const d = mkdtempSync(join(tmpdir(), 'fleet-watchdog-test-'));
    dirs.push(d);
    return d;
};

afterEach(() => {
    while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

// A pass runs session recovery only on the local fleet side (watchdog.ts reads FLEET_SIDE). These cases test the PC
// watchdog, so they pin that side instead of inheriting it from the session that runs them (a cloud side sets it).
const fleetSide = process.env.FLEET_SIDE;
beforeAll(() => { process.env.FLEET_SIDE = 'local'; });
afterAll(() => {
    if (fleetSide === undefined) delete process.env.FLEET_SIDE;
    else process.env.FLEET_SIDE = fleetSide;
});

describe('fleet watchdog', () => {
    test('the publisher is down when its lock names a process that started after the lock was written', () => {
        const lock = join(scratch(), 'dashboard-publish.lock');
        expect(publisherState(lock, () => false)).toEqual({ pid: 0, running: false });
        writeFileSync(lock, String(process.pid));
        expect(publisherState(lock, () => false)).toEqual({ pid: process.pid, running: true });
        expect(publisherState(lock, (pid, at) => pid === process.pid && at > 0)).toEqual({ pid: process.pid, running: false });
        // A lock cut short by a power loss names no process.
        writeFileSync(lock, '');
        expect(publisherState(lock, () => false).running).toBe(false);
    });

    test('builds controller restart commands and parses the publisher repo', () => {
        expect(restartCommand('fleet-agent', { args: [], env: {} })).toEqual(['scripts/fleet-agent.ts', '--daemon']);
        expect(restartCommand('swarm', { args: ['plans/p1.json'], env: {} }, () => true)).toEqual([
            'scripts/swarm.ts',
            'plans/p1.json',
        ]);
        expect(restartCommand('swarm', { args: ['plans/missing.json'], env: {} }, () => false)).toContain(
            'its recorded plan is not a file',
        );

        expect(publisherRepo('https://github.com/Giftedx/rs-fleet-dashboard.git')).toBe('Giftedx/rs-fleet-dashboard');
        expect(publisherRepo('git@github.com:Giftedx/rs-fleet-dashboard.git')).toBe('Giftedx/rs-fleet-dashboard');
        expect(publisherRepo('https://example.com/other/repo.git')).toBeNull();
    });

    test('honors owner stops without coordinator restart or coordinator dependency', async () => {
        const root = scratch();
        mkdirSync(join(root, '.practice', 'fleet'), { recursive: true });
        writeFileSync(join(root, '.practice', 'stop-coordinator'), 'owner pause');

        const logs: string[] = [];
        const restarted: string[] = [];
        let recoverCalled = false;

        const res = await runWatchdogPass(root, {
            now: () => 2_000_000,
            hasStop: flag => flag === 'coordinator',
            prune: () => ({ moved: [], kept: 0, failed: 0 }),
            restartController: c => restarted.push(c.name),
            recover: async () => { recoverCalled = true; },
            health: () => '',
            log: line => logs.push(line),
        });

        expect(res).toEqual({ stoppedByOwner: true, pruned: 0 });
        expect(restarted).toEqual([]);
        expect(recoverCalled).toBe(false);
        expect(logs).toContain('owner stop present; nothing started');
    });

    test('restarts a controller whose fresh lease names a live process that started after the last heartbeat', async () => {
        const now = 1_800_000_000_000;
        const pass = async (reused: boolean) => {
            const root = scratch();
            mkdirSync(join(root, '.practice', 'fleet'), { recursive: true });
            writeFileSync(join(root, '.practice', 'fleet-agent.launch.json'), JSON.stringify({ args: [], env: { FLEET_SIDE: 'local' } }));
            // The id is this test process, so it is alive. The heartbeat is one minute old, so the lease is fresh.
            // The swarm has the same kind of lease, but its own takeLease has no reuse check, so it is not restarted.
            writeFileSync(join(root, 'plan.json'), '{}');
            writeFileSync(join(root, '.practice', 'swarm.launch.json'), JSON.stringify({ args: ['plan.json'], env: {} }));
            for (const name of ['fleet-agent.lock', 'swarm.lock']) {
                const lock = join(root, '.practice', name);
                writeFileSync(lock, String(process.pid));
                utimesSync(lock, (now - 60_000) / 1000, (now - 60_000) / 1000);
            }
            const restarted: string[] = [], asked: [number, number][] = [];
            await runWatchdogPass(root, {
                now: () => now,
                hasStop: () => false,
                prune: () => ({ moved: [], kept: 0, failed: 0 }),
                restartController: c => restarted.push(c.name),
                recover: async () => {},
                health: () => '',
                log: () => {},
                reused: (pid, savedAt) => { asked.push([pid, savedAt]); return reused; },
            });
            return { restarted, asked };
        };
        const held = await pass(false);
        expect(held.restarted).toEqual([]);
        expect(held.asked).toEqual([[process.pid, now - 60_000]]);
        const reusedPass = await pass(true);
        expect(reusedPass.restarted).toEqual(['fleet-agent']);
        expect(reusedPass.asked).toEqual([[process.pid, now - 60_000]]);
    });

    test('restarts down controllers from saved launch record and invokes standalone recovery with zero coordinator source reference', async () => {
        const root = scratch();
        mkdirSync(join(root, '.practice', 'fleet'), { recursive: true });
        writeFileSync(join(root, '.practice', 'fleet-agent.launch.json'), JSON.stringify({ args: [], env: { FLEET_SIDE: 'local' } }));
        utimesSync(join(root, '.practice', 'fleet-agent.launch.json'), new Date(1_000_000), new Date(1_000_000));

        const restarted: { name: string; start: string[] }[] = [];
        let recoverCount = 0;

        const res = await runWatchdogPass(root, {
            now: () => 2_000_000,
            hasStop: () => false,
            prune: () => ({ moved: ['sim.json'], kept: 1, failed: 0 }),
            restartController: (c, start) => restarted.push({ name: c.name, start }),
            recover: async () => { recoverCount++; },
            health: () => '',
            log: () => {},
        });

        expect(res.stoppedByOwner).toBe(false);
        expect(res.pruned).toBe(1);
        expect(restarted).toEqual([{ name: 'fleet-agent', start: ['scripts/fleet-agent.ts', '--daemon'] }]);
        expect(recoverCount).toBe(1);

        for (const c of CONTROLLERS) {
            const cmd = restartCommand(c.name, { args: ['plan.json'], env: {} }, () => true);
            expect(Array.isArray(cmd)).toBe(true);
            expect((cmd as string[])[0]).not.toContain('coordinator-cli');
        }
        const closure = importClosure(['packages/fleet/src/watchdog.ts']);
        expect(closure.length).toBeGreaterThan(0);
        expect(closure.some(f => f.includes('coordinator-cli') || f.includes('packages/router'))).toBe(false);
        expect(launcherScript('C:\\bun.exe', 'D:\\repo')).toContain('watchdog.ts');
    });

    test('creates .practice/fleet inside base rather than module root when logging', async () => {
        const customBase = scratch();
        const res = await runWatchdogPass(customBase, {
            now: () => 2_500_000,
            hasStop: flag => flag === 'swarm',
            prune: () => ({ moved: [], kept: 0, failed: 0 }),
        });
        expect(res.stoppedByOwner).toBe(true);
        const logFile = join(customBase, '.practice', 'fleet', 'watchdog.log');
        expect(existsSync(logFile)).toBe(true);
        expect(readFileSync(logFile, 'utf8')).toContain('owner stop present; nothing started');
    });

    test('a line that the pass before also had is written once a day, and the state file holds the newest pass', () => {
        const dir = scratch(), at = Date.parse('2026-12-25T10:00:00Z'), hold = 'CLOUD_LAUNCH hold cloud: no owned or stranded accounts';
        const pass = (minutes: number, ...lines: string[]) => { const log = passLog(dir, at + minutes * 60_000); lines.forEach(log); };
        const written = () => readFileSync(join(dir, 'watchdog.log'), 'utf8').trim().split('\n').map(l => l.slice(11, 16) + l.slice(24));
        pass(0, hold, 'swarm restarted pid=1');
        pass(5, hold);
        pass(10, hold, 'CLOUD_LAUNCH hold cloud: held by its owner');
        expect(written()).toEqual([`10:00 ${hold}`, '10:00 swarm restarted pid=1', '10:10 CLOUD_LAUNCH hold cloud: held by its owner']);
        // A line that was away for one pass is news again.
        pass(15);
        expect(JSON.parse(readFileSync(join(dir, 'watchdog-last.json'), 'utf8'))).toEqual({ at: '2026-12-25T10:15:00.000Z', lines: [] });
        pass(20, hold);
        pass(14 * 60 + 5, hold);
        expect(written().slice(3)).toEqual([`10:20 ${hold}`, `00:05 ${hold}`]);
    });

    test('a pass moves a full log to its old part: its own log, and the logs whose writers are in the worker release', async () => {
        const base = scratch(), files = ['fleet/watchdog.log', ...CAPPED_LOGS].map(f => join(base, '.practice', f));
        const full = Buffer.alloc(SWARM_LOG_MAX_BYTES + 1, 'x');
        for (const file of files) { mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, full); }
        await runWatchdogPass(base, { hasStop: flag => flag === 'swarm', prune: () => ({ moved: [], kept: 0, failed: 0 }) });
        expect(files.map(f => statSync(`${f}.1`).size)).toEqual(files.map(() => full.length));
        expect(files.map(f => existsSync(f))).toEqual([true, false, false, false]);
    });

    test('housekeeping starts once a day, only on a side that names an archive folder and has no stop file', async () => {
        const base = scratch(), dir = join(base, '.practice', 'fleet'), out = join(dir, 'housekeeping.log'), now = Date.now(), lines: string[] = [], starts: string[][] = [];
        mkdirSync(dir, { recursive: true });
        const start = (args: string[], _cwd: string, log: string) => { starts.push(args); writeFileSync(log, 'RESULT ok practice-hygiene generated moved 3 entries\n'); return 7; };
        const pass = (at = now) => startHousekeeping(base, at, l => lines.push(l), start);
        pass();
        expect(starts).toEqual([]);
        writeFileSync(join(dir, 'housekeeping.json'), JSON.stringify({ archiveDir: 'X:/archive' }));
        pass();
        expect(starts.map(a => a.slice(2))).toEqual([['tools/practice-hygiene.ts', '--generated', '--apply', '--archive-dir', 'X:/archive']]);
        pass();
        expect(starts).toHaveLength(1);
        expect(lines).toEqual(['housekeeping started pid=7', 'housekeeping: RESULT ok practice-hygiene generated moved 3 entries']);
        pass(now + 25 * 3600_000);
        expect(starts).toHaveLength(2);
        utimesSync(out, new Date(0), new Date(0));
        const deps = { prune: () => ({ moved: [], kept: 0, failed: 0 }), spawn: start, log: () => {} };
        await runWatchdogPass(base, { ...deps, hasStop: flag => flag === 'swarm' || flag === 'housekeeping' });
        expect(starts).toHaveLength(2);
        await runWatchdogPass(base, { ...deps, hasStop: flag => flag === 'swarm' });
        expect(starts).toHaveLength(3);
    });

    test('resolves relative swarm plan paths against base and isolates recovery errors', async () => {
        const customBase = scratch();
        mkdirSync(join(customBase, '.practice', 'fleet'), { recursive: true });
        writeFileSync(join(customBase, 'custom-swarm.json'), JSON.stringify({ maxBots: 2, minFreeGB: 4, jobs: [] }));
        writeFileSync(join(customBase, '.practice', 'swarm.launch.json'), JSON.stringify({ args: ['custom-swarm.json'], env: { FLEET_SIDE: 'local' } }));
        utimesSync(join(customBase, '.practice', 'swarm.launch.json'), new Date(1_000_000), new Date(1_000_000));

        const restarted: string[][] = [];
        const logs: string[] = [];
        const res = await runWatchdogPass(customBase, {
            now: () => 2_500_000,
            hasStop: () => false,
            prune: () => ({ moved: [], kept: 0, failed: 0 }),
            restartController: (_c, start) => restarted.push(start),
            recover: async () => { throw new Error('transient recovery boom'); },
            health: () => '',
            log: line => logs.push(line),
        });

        expect(res.stoppedByOwner).toBe(false);
        expect(restarted).toEqual([['scripts/swarm.ts', 'custom-swarm.json']]);
        expect(logs.some(l => l.includes('session recovery failed: Error: transient recovery boom'))).toBe(true);
    });

    test('only a recovery deferred for a missing qualification asks for the hosted qualification, and nothing runs on the PC', async () => {
        const root = scratch();
        mkdirSync(join(root, '.practice', 'fleet'), { recursive: true });
        let reason = `${QUALIFICATION_MISSING} for source cccccccccccc`;
        const calls: string[] = [];
        const pass = () => runWatchdogPass(root, {
            now: () => 30_000_000,
            hasStop: () => false,
            prune: () => ({ moved: [], kept: 0, failed: 0 }),
            restartController: () => {},
            recover: async () => ({ skipped: [{ account: 'magicwanda', reason }] }),
            health: () => '',
            log: () => {},
            qualify: { source: () => 'c'.repeat(64), exec: cmd => { calls.push(cmd.join(' ')); return { ok: true, out: cmd[0] === 'git' ? 'x\n' : 'https://github.com/o/r/actions/runs/9\n' }; } },
        });
        await pass();
        expect(calls).toContain(`gh workflow run CI --ref master -f measure_script=${QUALIFY_SCRIPT}`);
        expect(calls.every(c => c.startsWith('git ') || c.startsWith('gh '))).toBe(true);
        calls.length = 0;
        reason = 'attempt budget reached (2/2)';
        rmSync(qualifyStateFile(root));
        await pass();
        expect(calls).toEqual([]);
    });

    test('only a call without arguments runs a pass: --help shows the usage, and any other argument is refused', () => {
        expect(watchdogArgs([])).toBe('run');
        expect(watchdogArgs(['--help'])).toBe('help');
        expect(watchdogArgs(['-h'])).toBe('help');
        expect(watchdogArgs(['--once'])).toBe('refuse');
        expect(watchdogArgs(['--help', '--dry'])).toBe('refuse');
    });
});

test('the watchdog pass logs the fleet-health actions and walk loops, and a stop-fleet-health file skips it', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { runWatchdogPass, healthLogLines } = await import('../src/watchdog');
    const out = [
        'FLEET_HEALTH side=local total=3 healthy=2 flagged=1',
        '  RearEntry     at=2619,3332,0 action=pause_looping     walk_loop:walk loop: 4 returns over 3 places with no XP or item change (x)',
        '  FIX RearEntry paused: walk loop: 4 returns over 3 places with no XP or item change (x)',
    ].join('\n');
    expect(healthLogLines(out)).toEqual([out.split('\n')[1]!.trim(), out.split('\n')[2]!.trim()]);
    const root = mkdtempSync(join(tmpdir(), 'wd-health-'));
    try {
        const lines: string[] = [];
        let calls = 0;
        const base = { prune: () => ({ moved: [], kept: 0, failed: 0 }), recover: async () => {}, restartController: () => {}, log: (l: string) => lines.push(l), health: () => { calls++; return out; } };
        await runWatchdogPass(root, { ...base, hasStop: () => false });
        expect(calls).toBe(1);
        expect(lines.filter(l => l.startsWith('fleet health: ')).length).toBe(2);
        await runWatchdogPass(root, { ...base, hasStop: flag => flag === 'fleet-health' });
        expect(calls).toBe(1);
    } finally { rmSync(root, { recursive: true, force: true }); }
});
