import { expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { makeOrder, orderMeet, orderWarnings, parseWith, withdrawFleetOrder, withdrawFleetOrders } from './fleet-order';
import { validOrder } from '../packages/core/src/fleet-trade-settlement';

const server = 'rs-sdk-demo.fly.dev';
const owners = new Map([['mmthv2350', { side: 'local', server }], ['pocketpython', { side: 'local', server }], ['thefullmonty', { side: 'claude-cloud', server }], ['ironkilt', { side: 'local', server }]]) as any;
const coins = (n: number) => [{ id: 995, name: 'Coins', count: n }];

test('an order warns for a party in an enabled job on its side and for a donor short of coins; a free, funded donor warns nothing', () => {
    const plans = { local: { jobs: [{ account: 'mmthv2350', script: 'scripts/aio-market.ts', enabled: true }, { account: 'Pocketpython', script: 'scripts/goldfarm.ts', enabled: false }] }, 'claude-cloud': { jobs: [{ accounts: ['UnderMyKilt'], script: 'scripts/ranged-train.ts', enabled: true }] } };
    const snapshots = { local: { accounts: [{ name: 'mmthv2350', bank: coins(6_368_694), inventory: [] }, { name: 'Pocketpython', bank: coins(7_000_000), inventory: coins(738_877) }] }, 'claude-cloud': { accounts: [] } };
    const busy = makeOrder('mmthv2350', 'TheFullMonty', 3_000_000, 'Coins', 1_000_000, 0, 60, owners);
    expect(orderWarnings(busy, plans, snapshots, owners)).toEqual(['mmthv2350 has an enabled job on the local side (scripts/aio-market.ts): its fleet agent waits until that job is off']);
    const free = makeOrder('Pocketpython', 'TheFullMonty', 3_000_000, 'Coins', 1_000_000, 0, 60, owners);
    expect(orderWarnings(free, plans, snapshots, owners)).toEqual([]);
    const short = makeOrder('Pocketpython', 'TheFullMonty', 9_000_000, 'Coins', 1_000_000, 0, 60, owners);
    expect(orderWarnings(short, plans, snapshots, owners)).toEqual(['Pocketpython held 7738877 coins at its last snapshot, fewer than the 9000000 ordered']);
    // A receiver in an enabled host job, and no published data at all.
    const hosted = makeOrder('Pocketpython', 'TheFullMonty', 10, 'Big bones', 1_000_000, 0, 60, owners);
    expect(orderWarnings(hosted, { 'claude-cloud': { jobs: [{ accounts: ['TrouserSnake', 'TheFullMonty'], script: 'scripts/quest-chain.ts', enabled: true }] } }, {}, owners)).toEqual(['TheFullMonty has an enabled job on the claude-cloud side (scripts/quest-chain.ts): its fleet agent waits until that job is off']);
    expect(orderWarnings(hosted, {}, {}, owners)).toEqual([]);
});

test('MEET puts the trade at a known bank pair: the Ardougne north bank for the army, Varrock West by default', () => {
    const owners = new Map([['thefullmonty', { side: 'claude-cloud', server: 'rs-sdk-demo.fly.dev' }], ['underMyKilt'.toLowerCase(), { side: 'claude-cloud', server: 'rs-sdk-demo.fly.dev' }]]);
    expect(orderMeet(undefined)).toBeUndefined();
    expect(orderMeet('2619,3332')).toEqual([{ x: 2618, z: 3333, level: 0 }, { x: 2617, z: 3333, level: 0 }]);
    expect(() => orderMeet('2654,3283')).toThrow('MEET must be a bank tile');
    expect(orderMeet('draynor')).toEqual([{ x: 3093, z: 3243, level: 0 }, { x: 3093, z: 3244, level: 0 }]);
    expect(orderMeet('Ardougne-North')).toEqual(orderMeet('2619,3332'));
    expect(() => orderMeet('lumbridge')).toThrow('a bank name');
    const home = makeOrder('TheFullMonty', 'UnderMyKilt', 1, 'Staff of fire', 1_000_000, 0, 60, owners, orderMeet('2619,3332'));
    expect(home.meet).toEqual([{ x: 2618, z: 3333, level: 0 }, { x: 2617, z: 3333, level: 0 }]);
    expect(validOrder(home)).toBe(true);
    expect(validOrder({ ...home, meet: [{ x: 1, z: 2 }] })).toBe(false);
    expect(makeOrder('TheFullMonty', 'UnderMyKilt', 1, 'Staff of fire', 1_000_000, 0, 60, owners).meet).toBeUndefined();
});

test('--with adds lines that move in the same trade, and a coin line on any line is checked against the snapshot', () => {
    const { rest, extra } = parseWith(['Pocketpython', 'TheFullMonty', '40', 'Sapphire', 'ring', '--with', '74 Cosmic rune', '--with', ' 2000000 Coins ']);
    expect(rest).toEqual(['Pocketpython', 'TheFullMonty', '40', 'Sapphire', 'ring']);
    expect(extra).toEqual([{ item: 'Cosmic rune', count: 74 }, { item: 'Coins', count: 2_000_000 }]);
    expect(() => parseWith(['a', '--with', 'Cosmic rune'])).toThrow('--with takes');
    expect(() => parseWith(['a', '--with'])).toThrow('--with takes');
    const order = makeOrder('Pocketpython', 'TheFullMonty', 40, 'Sapphire ring', 1_000_000, 0, 60, owners, undefined, extra);
    expect(validOrder(order)).toBe(true);
    expect(order.extra).toEqual(extra);
    expect(makeOrder('Pocketpython', 'TheFullMonty', 40, 'Sapphire ring', 1_000_000, 0, 60, owners, undefined, []).extra).toBeUndefined();
    expect(() => makeOrder('Pocketpython', 'TheFullMonty', 40, 'Sapphire ring', 1_000_000, 0, 60, owners, undefined, [{ item: 'sapphire ring', count: 1 }])).toThrow('invalid order');
    const snapshots = { local: { accounts: [{ name: 'Pocketpython', bank: coins(1_000_000), inventory: [] }] } };
    expect(orderWarnings(order, {}, snapshots, owners)).toEqual(['Pocketpython held 1000000 coins at its last snapshot, fewer than the 2000000 ordered']);
});

test('--id and --with-id bind exact itemId without altering plain --with behavior', async () => {
    const { parseOrderArgs } = await import('./fleet-order');
    const parsed = parseOrderArgs(['Pocketpython', 'TheFullMonty', '2', 'Dragon', 'vambraces', '--id', '2491', '--with-id', '2497', '1 Dragonhide chaps']);
    expect(parsed).toEqual({
        rest: ['Pocketpython', 'TheFullMonty', '2', 'Dragon', 'vambraces'],
        itemId: 2491,
        extra: [{ item: 'Dragonhide chaps', count: 1, itemId: 2497 }],
    });
    const order = makeOrder('Pocketpython', 'TheFullMonty', 2, 'Dragon vambraces', 1_000_000, 0, 60, owners, undefined, parsed.extra, parsed.itemId);
    expect(order.itemId).toBe(2491);
    expect(order.extra).toEqual([{ item: 'Dragonhide chaps', count: 1, itemId: 2497 }]);
    expect(validOrder(order)).toBe(true);
    // Same display name with two distinct explicit itemIds is valid; colliding without IDs remains invalid.
    const twoVambs = makeOrder('Pocketpython', 'TheFullMonty', 1, 'Dragon vambraces', 1_000_000, 0, 60, owners, undefined, [{ item: 'Dragon vambraces', count: 1, itemId: 1065 }], 2491);
    expect(validOrder(twoVambs)).toBe(true);
});

test('CLI rejects missing arguments and invalid IN/MINUTES windows cleanly with exit 2', () => {
    const missing = Bun.spawnSync([process.execPath, 'scripts/fleet-order.ts', 'Pocketpython', 'TheFullMonty'], {
        cwd: process.cwd(),
        stdout: 'pipe',
        stderr: 'pipe',
        windowsHide: true,
    });
    expect(missing.exitCode).toBe(2);
    expect(missing.stderr.toString()).toContain('usage: bun scripts/fleet-order.ts');

    const badWindow = Bun.spawnSync([process.execPath, 'scripts/fleet-order.ts', 'Pocketpython', 'TheFullMonty', '10', 'Shark'], {
        cwd: process.cwd(),
        env: { ...process.env, MINUTES: '-5' },
        stdout: 'pipe',
        stderr: 'pipe',
        windowsHide: true,
    });
    expect(badWindow.exitCode).toBe(2);
    expect(badWindow.stderr.toString()).toContain('MINUTES must be finite > 0');
});

test('--withdraw deletes an order file that no held trade claim names, and keeps one that a claim names', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fleet-order-withdraw-'));
    const claim = { account: 'woodenstaff', server, side: 'local', orderId: 'xfer-1795587227524-3', role: 'from' as const, nonce: 'n1', phase: 'held' as const, at: 1 };
    const files = () => readdirSync(dir).sort();
    try {
        for (const id of ['xfer-1795587227524-3', '1795584021244-dipstick-yewfirst-2ad00dbbd11b7d21']) writeFileSync(join(dir, `${id}.json`), `{"id":"${id}"}\n`);
        // The claims are read while the file is aside: a worker that takes its claim after the read finds no order.
        let seen: string[] = [];
        expect(withdrawFleetOrder(dir, '1795584021244-dipstick-yewfirst-2ad00dbbd11b7d21.json', () => { seen = files(); return [claim]; })).toBe(join(dir, '1795584021244-dipstick-yewfirst-2ad00dbbd11b7d21.json'));
        expect(seen).toHaveLength(2);
        expect(seen).not.toContain('1795584021244-dipstick-yewfirst-2ad00dbbd11b7d21.json');
        expect(files()).toEqual(['xfer-1795587227524-3.json']);
        // The claim names the order in lower case; the id typed in upper case still matches it. The file goes back unchanged.
        expect(() => withdrawFleetOrder(dir, 'XFER-1795587227524-3', () => [claim])).toThrow('a held trade claim names order XFER-1795587227524-3 (woodenstaff from)');
        expect(files()).toEqual(['xfer-1795587227524-3.json']);
        expect(readFileSync(join(dir, 'xfer-1795587227524-3.json'), 'utf8')).toBe('{"id":"xfer-1795587227524-3"}\n');
        expect(() => withdrawFleetOrder(dir, 'xfer-1795587227524-3', () => { throw Error('ls-remote failed'); })).toThrow('the held trade claims are unreadable: Error: ls-remote failed');
        expect(files()).toEqual(['xfer-1795587227524-3.json']);
        expect(() => withdrawFleetOrder(dir, 'xfer-1795587227524-3', () => [{ ...claim, orderId: 'xfer-1795587227524-2' }])).not.toThrow();
        expect(files()).toEqual([]);
        expect(() => withdrawFleetOrder(dir, 'xfer-1795587227524-3', () => [])).toThrow('no order xfer-1795587227524-3');
        expect(() => withdrawFleetOrder(dir, '../owners', () => [])).toThrow('not an order id: ../owners');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('--withdraw without an order id prints its usage and exits 2', () => {
    const r = Bun.spawnSync([process.execPath, 'scripts/fleet-order.ts', '--withdraw'], { cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe', windowsHide: true });
    expect(r.exitCode).toBe(2);
    expect(r.stderr.toString()).toContain('usage: bun scripts/fleet-order.ts --withdraw <order id>...');
});

test('--withdraw publishes the deletion before it reports a cross-side order withdrawn', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fleet-order-withdraw-publish-'));
    const id = 'xfer-1795587227524-4';
    const events: string[] = [];
    try {
        writeFileSync(join(dir, `${id}.json`), JSON.stringify({ id, from: 'Pocketpython', to: 'TheFullMonty' }) + '\n');
        const out = withdrawFleetOrders([id], { directory: dir, owners, side: 'local',
            readHeld: () => { events.push('read'); return []; }, publish: () => { events.push(`publish ${existsSync(join(dir, `${id}.json`))}`); return 'pushed=true'; } });
        expect(events).toEqual(['read', 'publish false', 'read']);
        expect(out).toEqual([{ id, status: 'withdrawn', detail: 'deletion published' }]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('--withdraw reports a cross-side order pending while the deletion is unpublished, and a same-side order withdrawn', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fleet-order-withdraw-pending-'));
    const cross = 'xfer-1795587227524-5', same = 'xfer-1795587227524-6';
    try {
        writeFileSync(join(dir, `${cross}.json`), JSON.stringify({ id: cross, from: 'Pocketpython', to: 'TheFullMonty' }) + '\n');
        writeFileSync(join(dir, `${same}.json`), JSON.stringify({ id: same, from: 'Pocketpython', to: 'mmthv2350' }) + '\n');
        const out = withdrawFleetOrders([cross, same], { directory: dir, owners, side: 'local', readHeld: () => [], publish: () => { throw Error('push: rejected'); } });
        expect(out[0]!.status).toBe('pending');
        expect(out[0]!.detail).toContain('claude-cloud');
        expect(out[0]!.detail).toContain('push: rejected');
        expect(out[1]!.status).toBe('withdrawn');
        expect(readdirSync(dir)).toEqual([]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('--withdraw refuses an order that a claim taken during the withdrawal names, or that the publish put back', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fleet-order-withdraw-race-'));
    const raced = 'xfer-1795587227524-7', restored = 'xfer-1795587227524-8';
    const claim = { account: 'thefullmonty', server, side: 'claude-cloud', orderId: raced, role: 'to' as const, nonce: 'n2', phase: 'held' as const, at: 1 };
    try {
        for (const id of [raced, restored]) writeFileSync(join(dir, `${id}.json`), JSON.stringify({ id, from: 'Pocketpython', to: 'TheFullMonty' }) + '\n');
        let reads = 0;
        const out = withdrawFleetOrders([raced, restored], { directory: dir, owners, side: 'local',
            readHeld: () => ++reads <= 2 ? [] : [claim],
            publish: () => { writeFileSync(join(dir, `${restored}.json`), '{}\n'); return 'kept-claimed-orders=1'; } });
        expect(out.map(o => o.status)).toEqual(['refused', 'refused']);
        expect(out[0]!.detail).toContain('thefullmonty to');
        expect(out[1]!.detail).toBe(`the publish put order ${restored} back: a held trade claim taken during the withdrawal names it`);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('--withdraw reports a cross-side order pending when the sync kept its deletion out of the commit', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fleet-order-withdraw-kept-'));
    const cross = 'xfer-1795587227524-9', same = 'xfer-1795587227524-10';
    try {
        writeFileSync(join(dir, `${cross}.json`), JSON.stringify({ id: cross, from: 'Pocketpython', to: 'TheFullMonty' }) + '\n');
        writeFileSync(join(dir, `${same}.json`), JSON.stringify({ id: same, from: 'Pocketpython', to: 'mmthv2350' }) + '\n');
        // The sync's own claims read failed, so keepClaimedOrders unstaged both deletions; the later read succeeds.
        const out = withdrawFleetOrders([cross, same], { directory: dir, owners, side: 'local', readHeld: () => [],
            publish: () => 'side=local accounts=3 claims=1 lease=ours committed=false pushed=false kept-claimed-orders=2' });
        expect(out[0]!.status).toBe('pending');
        expect(out[0]!.detail).toContain('claude-cloud');
        expect(out[0]!.detail).not.toContain('deletion published');
        expect(out[1]!.status).toBe('withdrawn');
        expect(out[1]!.detail).not.toBe('deletion published');
        expect(readdirSync(dir)).toEqual([]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('--withdraw reports a cross-side order withdrawn when the sync kept only a raced order it put back', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fleet-order-withdraw-mixed-'));
    const raced = 'xfer-1795587227524-11', cross = 'xfer-1795587227524-12';
    try {
        for (const id of [raced, cross]) writeFileSync(join(dir, `${id}.json`), JSON.stringify({ id, from: 'Pocketpython', to: 'TheFullMonty' }) + '\n');
        // The sync read the claims: one names the raced order, so it put that file back from HEAD and pushed the other deletion.
        const out = withdrawFleetOrders([raced, cross], { directory: dir, owners, side: 'local', readHeld: () => [],
            publish: () => { writeFileSync(join(dir, `${raced}.json`), '{}\n'); return 'side=local committed=true pushed=true kept-claimed-orders=1'; } });
        expect(out[0]!.status).toBe('refused');
        expect(out[1]).toEqual({ id: cross, status: 'withdrawn', detail: 'deletion published' });
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('no order gives to or takes from a protected Iron Man account', () => {
    expect(() => makeOrder('Pocketpython', 'IronKilt', 10, 'Big bones', 1_000_000, 0, 60, owners)).toThrow('Iron Man account IronKilt never trades by fleet order');
    expect(() => makeOrder('IronKilt', 'Pocketpython', 10, 'Big bones', 1_000_000, 0, 60, owners)).toThrow('Iron Man account IronKilt never trades by fleet order');
});
