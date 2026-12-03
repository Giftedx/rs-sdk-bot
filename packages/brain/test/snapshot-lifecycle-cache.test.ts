import { afterEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { beginSessionAttempt } from '../../core/src/session-lifecycle';
import { DEFAULT_LIVE_SERVER, inspectWorldSnapshot } from '../src/index';

const NOW = 1_800_000_000_000;
let tempRoot = '';
afterEach(() => { if (tempRoot) rmSync(tempRoot, { recursive: true, force: true }); });

function writeJson(file: string, data: unknown): void {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(data));
}

test('each Brain cycle sees the current logout proof: a kept read follows an ended attempt and a new attempt', () => {
    tempRoot = mkdtempSync(join(tmpdir(), 'brain-lifecycle-cache-'));
    writeJson(join(tempRoot, '.practice', 'live', 'fleet-data', 'fleet', 'owners.json'), {
        accounts: { HelperOne: { side: 'local', server: DEFAULT_LIVE_SERVER } },
    });
    writeJson(join(tempRoot, '.practice', 'live', 'status', 'HelperOne.json'), {
        name: 'HelperOne', server: DEFAULT_LIVE_SERVER, at: NOW - 120_000, result: 'done', pos: { x: 3185, z: 3436, level: 0 },
    });
    const lcRoot = join(tempRoot, '.practice', 'live', 'session-lifecycle');
    const proof = () => inspectWorldSnapshot({ root: tempRoot, now: NOW }).accounts.helperone?.logoutState;

    expect(proof()).toBe('none');
    const first = beginSessionAttempt({ account: 'HelperOne', server: DEFAULT_LIVE_SERVER }, { root: lcRoot, now: () => NOW - 600_000 });
    first.record('ready');
    // Three reads: the first names the attempt, the second keeps the result, the third answers from it.
    for (let i = 0; i < 3; i++) expect(proof()).toBe('held');
    first.record('ended', 'logged-out');
    for (let i = 0; i < 3; i++) expect(proof()).toBe('confirmed');
    // A new attempt moves the latest pointer to another attempt file.
    const second = beginSessionAttempt({ account: 'HelperOne', server: DEFAULT_LIVE_SERVER }, { root: lcRoot, now: () => NOW - 300_000 });
    second.record('ready');
    for (let i = 0; i < 3; i++) expect(proof()).toBe('held');
    second.record('ended', 'logged-out');
    for (let i = 0; i < 3; i++) expect(proof()).toBe('confirmed');
});
