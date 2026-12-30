import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { attachOwnKillLootGuard } from '../src/loot';
import { forgetOwnDrop, isOwnDrop, keepOwnDrop, OWN_DROP_BACK, OWN_DROP_MS, ownDropBefore, ownDropFile, type OwnDrop } from '../src/own-drop-record';

const dir = mkdtempSync(join(tmpdir(), 'own-drop-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const drop: OwnDrop = { at: 1_000_000, x: 2557, z: 3444, level: 0, items: [{ id: 556, count: 6 }, { id: 557, count: 6 }] };
const pile = (id: number, count = 6, x = 2557) => ({ id, x, z: 3444, count });

test('a drop record holds for the drop timer of the server and no longer', () => {
    const file = join(dir, 'a.json'), s = { name: 'IrnBru' };
    expect(ownDropBefore(s, drop.at, file)).toBeUndefined();
    keepOwnDrop(s, drop, file);
    expect(ownDropBefore(s, drop.at + OWN_DROP_MS, file)).toEqual(drop);
    expect(ownDropBefore(s, drop.at + OWN_DROP_MS + 1, file)).toBeUndefined();
    expect(ownDropBefore(s, drop.at - 1, file)).toBeUndefined();
    forgetOwnDrop(s, file);
    expect(ownDropBefore(s, drop.at, file)).toBeUndefined();
    writeFileSync(file, '{"at":1');
    expect(ownDropBefore(s, drop.at, file)).toBeUndefined();
});

test('a lent session without its lifecycle keeps the record in the same file', () => {
    const config = (url: string) => ({ config: { browserLaunchUrl: url } });
    const own = ownDropFile({ name: 'IrnBru', lifecycle: { server: 'localhost:8888' } });
    expect(own).toContain('irnbru.json');
    expect(ownDropFile({ name: 'IrnBru', sdk: config('http://localhost:8888/bot') })).toBe(own!);
    expect(ownDropFile({ name: 'IrnBru', sdk: config('https://example.org/bot') })).not.toBe(own!);
    expect(ownDropFile({ name: 'IrnBru' })).toBeUndefined();
});

test('only the one pile with the tile and the count of the record is the own drop', () => {
    expect(isOwnDrop(drop, pile(556), 0, [pile(556), pile(557)])).toBe(true);
    expect(isOwnDrop(drop, pile(556), 0, [pile(556), pile(556)])).toBe(false);
    expect(isOwnDrop(drop, pile(556), 0, [pile(556, 7)])).toBe(false);
    expect(isOwnDrop(drop, pile(556), 1, [pile(556)])).toBe(false);
    expect(isOwnDrop(drop, pile(556, 6, 2558), 0, [pile(556, 6, 2558)])).toBe(false);
    expect(isOwnDrop(drop, pile(558), 0, [pile(558)])).toBe(false);
    expect(isOwnDrop(undefined, pile(556), 0, [pile(556)])).toBe(false);
});

test('the loot guard of a new login takes back the recorded runes and nothing else', async () => {
    const name = `Drop${process.pid}`, lifecycle = { server: 'localhost:8888' };
    const st: any = {
        tick: 10, player: { name, worldX: 2557, worldZ: 3444, level: 0 }, inventory: [], equipment: [], nearbyPlayers: [], nearbyNpcs: [],
        groundItems: [pile(556), pile(557, 5), pile(558)],
    };
    const client = { executeBotAction: () => ({ success: true }) };
    const s: any = { name, lifecycle, tick: () => st.tick, sdk: { getState: () => st }, onTick: () => () => {}, client, ended: new Promise(() => {}), direct: (a: unknown) => Promise.resolve((client as any).executeBotAction(a)) };
    const take = async (itemId: number, reason: string) => (await s.direct({ type: 'pickupItem', x: 2557, z: 3444, itemId, reason })).success;
    const before = process.env.IRONMAN_LIVE_STAGE;
    process.env.IRONMAN_LIVE_STAGE = '1';
    try {
        attachOwnKillLootGuard(s, { log: () => {} });
        expect(await take(556, OWN_DROP_BACK)).toBe(false);
        keepOwnDrop(s, { ...drop, at: Date.now() });
        expect(await take(556, 'SDK')).toBe(false);
        expect(await take(556, OWN_DROP_BACK)).toBe(true);
        expect(await take(557, OWN_DROP_BACK)).toBe(false);
        expect(await take(558, OWN_DROP_BACK)).toBe(false);
    } finally {
        forgetOwnDrop(s);
        if (before === undefined) delete process.env.IRONMAN_LIVE_STAGE; else process.env.IRONMAN_LIVE_STAGE = before;
    }
});
