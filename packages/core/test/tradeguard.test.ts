import { describe, expect, spyOn, test } from 'bun:test';
import * as fs from 'node:fs';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IRONMAN_TRADE_ITEMS, ownedAccounts, recordOwnedAccount, tradeRefusal } from '../src/tradeguard';

const owned = new Set(['our mule']);
const state = (name: string | null) => ({ nearbyPlayers: [{ index: 7, name }], trade: { partner: name } });
test('a displayed space maps to one owned underscore on requests and both accept screens', () => {
    for (const action of [
        { type: 'interactPlayer', optionIndex: 4, playerIndex: 7 },
        { type: 'clickComponent', componentId: 3420 },
        { type: 'clickComponentWithOption', componentId: 3546 },
    ]) {
        for (const name of ['Iron Test', 'Iron\u00a0Test', 'Iron_Test']) {
            expect(tradeRefusal(action, state(name), new Set(['iron_test']))).toBeNull();
            expect(tradeRefusal(action, state(name), new Set(['irontest']))).toContain('owned');
        }
        for (const name of ['IronTest', 'Iron  Test', 'Iron-Test', 'Iron Test2']) {
            expect(tradeRefusal(action, state(name), new Set(['iron_test']))).toContain('owned');
        }
    }
});
test('trade requests require a currently visible owned account', () => {
    expect(tradeRefusal({ type: 'interactPlayer', optionIndex: 4, playerIndex: 7 }, state('Our Mule'), owned)).toBeNull();
    expect(tradeRefusal({ type: 'interactPlayer', optionIndex: 4, playerIndex: 7 }, state('Stranger'), owned)).toContain('owned');
    expect(tradeRefusal({ type: 'interactPlayer', optionIndex: 4, playerIndex: 8 }, state('Our Mule'), owned)).toContain('owned');
});
test('both accept screens refuse unknown or unowned partners', () => {
    for (const id of [3420, 3546]) {
        expect(tradeRefusal({ type: 'clickComponent', componentId: id }, state('Our Mule'), owned)).toBeNull();
        expect(tradeRefusal({ type: 'clickComponent', componentId: id }, state('Stranger'), owned)).toContain('owned');
        expect(tradeRefusal({ type: 'clickComponent', componentId: id }, state(null), owned)).toContain('owned');
    }
    expect(tradeRefusal({ type: 'walkTo' }, state(null), owned)).toBeNull();
});
test('cold ownedAccounts completes fast without scanning all bot directories', () => {
    const t0 = performance.now();
    ownedAccounts('localhost:8888');
    expect(performance.now() - t0).toBeLessThan(500);
});
test('ownedAccounts cache stays fast across repeated trade-tick lookups', () => {
    // Warm up once, then verify repeated calls take well under a single 400ms game tick.
    ownedAccounts('rs-sdk-demo.fly.dev');
    const t0 = performance.now();
    for (let i = 0; i < 20; i++) ownedAccounts('rs-sdk-demo.fly.dev');
    expect(performance.now() - t0).toBeLessThan(100);
});
test('ownedAccounts inverts lookup via statusDirs and verified entries without calling readdirSync on bots dirs', () => {
    const base = mkdtempSync(join(tmpdir(), 'tradeguard-'));
    const dir = join(base, 'bots');
    const simDir = join(base, 'sim-bots');
    const statusDir = join(base, 'status');
    const verifiedFile = join(base, 'owned-accounts.json');
    const mkBot = (parent: string, name: string, server = 'localhost:8888') => {
        mkdirSync(join(parent, name), { recursive: true });
        writeFileSync(join(parent, name, 'bot.env'), `PASSWORD=fixture-pw\nSERVER=${server}\n`);
    };
    const mkStatus = (file: string, data: Record<string, unknown>) => {
        writeFileSync(join(statusDir, file), JSON.stringify(data));
    };
    try {
        mkdirSync(statusDir, { recursive: true });
        mkBot(simDir, 'StatusBot');
        mkBot(dir, 'verifiedbot');
        mkBot(dir, 'wrongserverbot', 'rs-sdk-demo.fly.dev');
        mkBot(dir, 'EnvOnlyDecoy');
        mkBot(simDir, 'IncompleteStatusBot');
        mkStatus('StatusBot.json', { name: 'StatusBot', server: 'localhost:8888', pos: { x: 3222, z: 3218 }, skills: [{ name: 'Attack', level: 1 }] });
        mkStatus('IncompleteStatusBot.json', { name: 'IncompleteStatusBot', server: 'localhost:8888', pos: { x: 3222, z: 3218 }, skills: [] });
        mkStatus('_ignored.json', { name: 'EnvOnlyDecoy', server: 'localhost:8888', pos: { x: 3222, z: 3218 }, skills: [{ name: 'Attack', level: 1 }] });
        writeFileSync(verifiedFile, JSON.stringify({
            verifiedbot: { server: 'localhost:8888' },
            wrongserverbot: { server: 'localhost:8888' },
        }));

        const readdirSpy = spyOn(fs, 'readdirSync');
        try {
            const result = ownedAccounts('localhost:8888', { dir, simDir, statusDirs: [statusDir], verifiedFile, fresh: true });
            expect([...result].sort()).toEqual(['statusbot', 'verifiedbot']);
            const scannedPaths = readdirSpy.mock.calls.map(call => String(call[0]));
            expect(scannedPaths).toEqual([statusDir]);
            expect(scannedPaths).not.toContain(dir);
            expect(scannedPaths).not.toContain(simDir);
        } finally {
            readdirSpy.mockRestore();
        }
    } finally {
        rmSync(base, { recursive: true, force: true });
    }
});
test('ownedAccounts excludes missing bot.env entries and resolves mixed-case directories via fallback', () => {
    const base = mkdtempSync(join(tmpdir(), 'tradeguard-fallback-'));
    const dir = join(base, 'bots');
    const simDir = join(base, 'sim-bots');
    const statusDir = join(base, 'status');
    const verifiedFile = join(base, 'owned-accounts.json');
    const mkBot = (parent: string, name: string, server = 'localhost:8888') => {
        mkdirSync(join(parent, name), { recursive: true });
        writeFileSync(join(parent, name, 'bot.env'), `PASSWORD=fixture-pw\nSERVER=${server}\n`);
    };
    try {
        mkdirSync(statusDir, { recursive: true });
        mkdirSync(simDir, { recursive: true });
        mkBot(dir, 'VerifiedBot');
        mkBot(dir, 'WrongServerBot', 'rs-sdk-demo.fly.dev');
        writeFileSync(verifiedFile, JSON.stringify({
            verifiedbot: { server: 'localhost:8888' },
            wrongserverbot: { server: 'localhost:8888' },
            missingenvbot: { server: 'localhost:8888' },
        }));

        const result = ownedAccounts('localhost:8888', { dir, simDir, statusDirs: [statusDir], verifiedFile, fresh: true });
        expect([...result]).toEqual(['verifiedbot']);
    } finally {
        rmSync(base, { recursive: true, force: true });
    }
});

describe('trades on an Iron Man stage', () => {
    const accept = { type: 'clickComponent', componentId: 3546 };
    const st = (mine: number[], theirs: number[]) => ({ trade: { partner: 'Helper', myOffer: mine.map(id => ({ id })), theirOffer: theirs.map(id => ({ id })) } });
    const owned = new Set(['helper']);

    test('a trade of only Shield of Arrav hand-over items is accepted', () => {
        expect(tradeRefusal(accept, st([], [759, 763]), owned, true)).toBeNull();
    });

    test('a trade with any other item is refused, on either side', () => {
        expect(tradeRefusal(accept, st([], [767, 763]), owned, true)).toContain('767');
        expect(tradeRefusal(accept, st([995], [769]), owned, true)).toContain('995');
    });

    test('a stage that is not an Iron Man stage keeps the owned-partner rule only', () => {
        expect(tradeRefusal(accept, st([], [767]), owned, false)).toBeNull();
    });

    test('the exempt ids are the server\'s partner-quest items', async () => {
        const { loadItems } = await import('../../knowledge/src/runtime-catalog');
        const byId = new Map((loadItems() as readonly { id: number; debugname: string }[]).map(i => [i.id, i.debugname]));
        expect([...new Set([...IRONMAN_TRADE_ITEMS].map(id => byId.get(id)?.replace(/^cert_/, '')))].sort()).toEqual(
            ['arravcertificate', 'arravshield1', 'arravshield2', 'grip_keys', 'misc_key', 'petecandlestick', 'phoenixkey2'],
        );
    });
});

test('recordOwnedAccount skips redundant disk rewrites for a fresh same-server account while reflecting server changes and deletions', () => {
    const base = mkdtempSync(join(tmpdir(), 'tradeguard-rec-'));
    const verifiedFile = join(base, 'owned-accounts.json');
    try {
        recordOwnedAccount('RepeatBot', 'localhost:8888', verifiedFile);
        const firstRaw = fs.readFileSync(verifiedFile, 'utf8');
        const firstAt = JSON.parse(firstRaw).repeatbot.at;
        expect(typeof firstAt).toBe('number');
        const writeSpy = spyOn(fs, 'writeFileSync');
        try {
            recordOwnedAccount('repeatbot', 'localhost:8888', verifiedFile);
            expect(writeSpy).not.toHaveBeenCalled();
            recordOwnedAccount('repeatbot', 'localhost:8899', verifiedFile);
            expect(writeSpy).toHaveBeenCalledTimes(1);
            expect(JSON.parse(fs.readFileSync(verifiedFile, 'utf8')).repeatbot.server).toBe('localhost:8899');
        } finally {
            writeSpy.mockRestore();
        }
        rmSync(verifiedFile);
        recordOwnedAccount('repeatbot', 'localhost:8899', verifiedFile);
        expect(JSON.parse(fs.readFileSync(verifiedFile, 'utf8')).repeatbot.server).toBe('localhost:8899');
    } finally {
        rmSync(base, { recursive: true, force: true });
    }
});
