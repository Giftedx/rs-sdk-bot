import { expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { currentRunLines, detectWalkLoop, packKey, placeSequence, walkLoopsFromRoot, walkTargets, xpTotal } from '../src/walk-loop';

// RearEntry's live bank-all run: Catherby -> Ardougne North, then Seers and Varrock searches over and over.
const REARENTRY = [
    'RELEASE 74cce9009a86 script=aio-logistics:bank-all',
    'WALK_PLAN_SLOW {"from":{"x":2823,"z":3442,"level":0},"to":{"x":2619,"z":3332,"level":0},"ms":2917,"budgetMs":15000,"cost":259,"bank":false}',
    'WALK_NO_ROUTE {"from":{"x":2619,"z":3332,"level":0},"to":{"x":3185,"z":3436,"level":0},"ms":15473,"budgetMs":15000,"bank":true,"coins":1096,"why":"budget"}',
    'BANK_ALL_LEG {"leg":1,"from":{"x":2619,"z":3332,"level":0},"hub":{"x":2727,"z":3492,"level":0},"after":"no route (search over 15000 ms) to 3185,3436,0"}',
    'WALK_NO_ROUTE {"from":{"x":2618,"z":3333,"level":0},"to":{"x":3185,"z":3436,"level":0},"ms":15576,"budgetMs":15000,"bank":true,"coins":1096,"why":"budget"}',
    'BANK_ALL_LEG {"leg":2,"from":{"x":2619,"z":3332,"level":0},"hub":{"x":2727,"z":3492,"level":0},"after":"no route (search over 15000 ms) to 3185,3436,0"}',
    'WALK_NO_ROUTE {"from":{"x":2618,"z":3333,"level":0},"to":{"x":3185,"z":3436,"level":0},"ms":15556,"budgetMs":15000,"bank":true,"coins":1096,"why":"budget"}',
    'BANK_ALL_LEG {"leg":3,"from":{"x":2619,"z":3332,"level":0},"hub":{"x":2727,"z":3492,"level":0},"after":"no route (search over 15000 ms) to 3185,3436,0"}',
];
const same = { xpStart: 100, xpNow: 100, packStart: '[]', packNow: '[]' };

test('the RearEntry run is a walk loop: returns between Varrock West and Seers with no progress', () => {
    const targets = walkTargets(REARENTRY);
    expect(targets.length).toBe(7);
    const { returns, places } = placeSequence(targets);
    expect(places.length).toBe(3);
    expect(returns).toBe(4);
    const loop = detectWalkLoop(REARENTRY, same);
    expect(loop?.returns).toBe(4);
    expect(loop?.detail).toStartWith('walk loop: 4 returns over 3 places');
});

test('a bank trip that gains XP or items is not a loop, and a run with no known start is not flagged', () => {
    const trips = Array.from({ length: 6 }, (_, i) => `WALK_START from=0,0,0 to=${i % 2 ? '3185,3436,0' : '3285,3365,0'}`);
    expect(placeSequence(walkTargets(trips)).returns).toBe(4);
    expect(detectWalkLoop(trips, { ...same, xpNow: 160 })).toBeNull();
    expect(detectWalkLoop(trips, { ...same, packNow: '[[440,27]]' })).toBeNull();
    expect(detectWalkLoop(trips, same)?.returns).toBe(4);
    expect(detectWalkLoop(trips, { xpNow: 100, packNow: '[]' })).toBeNull();
    // Two returns are not yet a loop.
    expect(detectWalkLoop(trips.slice(0, 4), same)).toBeNull();
});

test('only the current run counts: lines after the last RELEASE', () => {
    expect(currentRunLines(['RELEASE a', 'x', 'RELEASE b', 'y', 'z'].join('\n'))).toEqual(['y', 'z']);
    expect(currentRunLines('a\nb')).toEqual(['a', 'b']);
});

test('walkLoopsFromRoot flags a live run on its second sight with no XP change, and resets on a new run', () => {
    const root = mkdtempSync(join(tmpdir(), 'walk-loop-'));
    try {
        mkdirSync(join(root, '.practice', 'swarm-logs'), { recursive: true });
        mkdirSync(join(root, '.practice', 'fleet'), { recursive: true });
        writeFileSync(join(root, '.practice', 'swarm-logs', 'RearEntry.log'), REARENTRY.join('\n'));
        const now = Date.now();
        const row = { name: 'RearEntry', at: now, started: 1, skills: [{ name: 'Attack', xp: 50 }], inventory: [] };
        expect(walkLoopsFromRoot(root, [row], now).size).toBe(0);
        expect(walkLoopsFromRoot(root, [row], now).get('rearentry')?.returns).toBe(4);
        expect(walkLoopsFromRoot(root, [{ ...row, skills: [{ name: 'Attack', xp: 60 }] }], now).size).toBe(0);
        expect(walkLoopsFromRoot(root, [{ ...row, started: 2 }], now).size).toBe(0);
        expect(walkLoopsFromRoot(root, [{ ...row, result: 'ok' }], now).size).toBe(0);
        expect(xpTotal(row)).toBe(50);
        expect(packKey({ inventory: [{ id: 2, count: 1 }, { id: 1, count: 3 }] })).toBe('[[1,3],[2,1]]');
    } finally { rmSync(root, { recursive: true, force: true }); }
});

test('walkLoopsFromRoot reads a hosted run from its per-account host log', () => {
    const root = mkdtempSync(join(tmpdir(), 'walk-loop-host-'));
    try {
        // A swarm host job writes one prefixed log under its first account; each bot writes .practice/logs/host-<name>.log.
        mkdirSync(join(root, '.practice', 'swarm-logs'), { recursive: true });
        mkdirSync(join(root, '.practice', 'logs'), { recursive: true });
        mkdirSync(join(root, '.practice', 'fleet'), { recursive: true });
        writeFileSync(join(root, '.practice', 'swarm-logs', 'host-OtherBot.log'), REARENTRY.map(l => `[RearEntry] ${l}`).join('\n'));
        writeFileSync(join(root, '.practice', 'logs', 'host-RearEntry.log'), REARENTRY.join('\n'));
        const now = Date.now();
        const row = { name: 'RearEntry', at: now, started: 1, skills: [{ name: 'Attack', xp: 50 }], inventory: [] };
        expect(walkLoopsFromRoot(root, [row], now).size).toBe(0);
        expect(walkLoopsFromRoot(root, [row], now).get('rearentry')?.returns).toBe(4);
    } finally { rmSync(root, { recursive: true, force: true }); }
});
