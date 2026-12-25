import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acquireExclusiveLease } from '../src/exclusive-lease';
import { acquireExclusiveLease as logisticsLease } from '../../workers/src/logistics/admission';

let dir = '', file = '';
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'exclusive-lease-')); file = join(dir, 'account.lock'); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

// No process has this id: Windows ids are multiples of 4, and Linux ids end far below it.
const DEAD_PID = 2_147_483_645;
const holder = (pid: number) => ({ pid, runId: 'other', token: crypto.randomUUID() as string });
const put = (path: string, value: object) => writeFileSync(path, JSON.stringify(value));

test('a live owner keeps the lease, a dead owner loses it, and the release removes only its own lock', () => {
    const release = acquireExclusiveLease(file, 'first');
    expect(() => acquireExclusiveLease(file, 'second')).toThrow('lease conflict');
    release();
    expect(existsSync(file)).toBe(false);
    put(file, holder(DEAD_PID));
    acquireExclusiveLease(file, 'third');
    expect(JSON.parse(readFileSync(file, 'utf8')).runId).toBe('third');
    release();
    expect(existsSync(file)).toBe(true);
});

test('an owner whose process id belongs to a later process has ended; with no time in the lease it counts as alive', () => {
    // This test process runs under the id.
    const started = Date.parse('2026-12-24T12:00:00Z'), at = (ms: number) => ({ ...holder(process.pid), at: started + ms });
    const read = () => new Map([[process.pid, started]]);
    put(file, at(-60_000));
    acquireExclusiveLease(file, 'next', read);
    const mine = JSON.parse(readFileSync(file, 'utf8'));
    expect(mine.runId).toBe('next');
    expect(Math.abs(Date.now() - mine.at)).toBeLessThan(60_000);
    // The owner wrote the lease after its start; the start time cannot be read; the lease holds no time.
    for (const [live, starts] of [[at(60_000), read], [at(-60_000), () => null], [holder(process.pid), read], [{ ...holder(process.pid), at: 'soon' }, read]] as const) {
        put(file, live);
        expect(() => acquireExclusiveLease(file, 'other', starts)).toThrow('lease conflict');
        expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(live);
    }
});

test('a lease file that a power cut emptied is set aside; one that this PC wrote since its start is refused', () => {
    for (const left of ['', '\0\0\0\0', '{"pid":12']) {
        writeFileSync(file, left);
        expect(() => acquireExclusiveLease(file, 'next')).toThrow('lease conflict');
        const before = new Date('2020-01-01T00:00:00Z');
        utimesSync(file, before, before);
        acquireExclusiveLease(file, 'next')();
        const aside = readdirSync(dir).filter(f => f.includes('.damaged-') && !f.includes('.reaped-'));
        expect(aside.map(f => readFileSync(join(dir, f), 'utf8'))).toEqual([left]);
        for (const f of readdirSync(dir)) rmSync(join(dir, f));
    }
});

test('a takeover that died before it removed the lock does not block the lease for good', () => {
    const owner = holder(DEAD_PID), reaper = holder(DEAD_PID), second = holder(DEAD_PID);
    put(file, owner);
    put(`${file}.reaped-${owner.token}`, reaper);
    put(`${file}.reaped-${reaper.token}`, second);
    acquireExclusiveLease(file, 'next');
    expect(JSON.parse(readFileSync(file, 'utf8')).runId).toBe('next');
    expect(existsSync(`${file}.reaped-${second.token}`)).toBe(true);
});

test('a takeover in progress by a live process wins', () => {
    const owner = holder(DEAD_PID);
    put(file, owner);
    put(`${file}.reaped-${owner.token}`, holder(process.pid));
    expect(() => acquireExclusiveLease(file, 'next')).toThrow('lease conflict');
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(owner);
});

test('the owned transfers use this same lease', () => {
    expect(logisticsLease).toBe(acquireExclusiveLease);
});
