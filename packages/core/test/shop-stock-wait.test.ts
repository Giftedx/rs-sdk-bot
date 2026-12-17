import { expect, test } from 'bun:test';
import { waitShelfBuying } from '../src/shop-stock-wait';

const VIAL = 227;

// One shop shelf in the engine's tick order (World.ts): processClientsIn runs the buy packets in arrival order,
// processClientsOut sends each client the state, processCleanup adds the restocked unit last. A reactive rival
// queues its buy when its state shows a unit, and its packet goes in ahead of ours.
function shelfRace(restockAt: number) {
    let tick = 0;
    let shelf = 0;
    let shown = 0;
    const held = { bot: 0, rival: 0 };
    let botShown = 0;
    const packets: ('bot' | 'rival')[] = [];
    const sentAt: number[] = [];
    let visibleAt = -1;
    const listeners = new Set<() => void>();
    const step = () => {
        tick++;
        for (const who of packets.splice(0)) if (shelf > 0) { shelf--; held[who]++; }
        shown = shelf;
        botShown = held.bot;
        if (shown > 0 && visibleAt < 0) visibleAt = tick;
        if (shown > 0) packets.push('rival');
        for (const fn of [...listeners]) fn();
        if (tick === restockAt) shelf++;
    };
    const s = {
        tick: () => tick,
        onTick: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
        sdk: { getState: () => ({ shop: { isOpen: true, shopItems: [{ id: VIAL, slot: 4, count: shown }] }, inventory: [{ id: VIAL, count: botShown }] }) },
        direct: async (a: { type: string; slot: number; amount: number }) => {
            expect(a).toMatchObject({ type: 'shopBuy', slot: 4, amount: 1 });
            sentAt.push(tick);
            packets.push('bot');
        },
    };
    return { s, step, held, sentAt, botHeld: () => botShown, visibleAt: () => visibleAt, tick: () => tick };
}

async function drive<T>(race: ReturnType<typeof shelfRace>, run: Promise<T>): Promise<T> {
    let settled = false;
    void run.finally(() => { settled = true; });
    for (let i = 0; i < 200 && !settled; i++) {
        race.step();
        await new Promise(r => setTimeout(r, 0));
    }
    return run;
}

test('a buy sent each tick takes the restocked unit before a rival that buys when it sees the unit', async () => {
    const race = shelfRace(5);
    const res = await drive(race, waitShelfBuying(race.s, { itemId: VIAL, held: race.botHeld, timeoutTicks: 20 }));
    expect(res.end).toBe('held');
    expect(race.held).toEqual({ bot: 1, rival: 0 });
    // The buy went in on the restock tick, whose state still read 0: no client saw the unit.
    expect(race.sentAt).toContain(5);
    expect(race.visibleAt()).toBe(-1);
    // One request a tick at most.
    expect(new Set(race.sentAt).size).toBe(race.sentAt.length);
});

test('the reactive wait loses the same unit to the rival', async () => {
    const race = shelfRace(5);
    // The old wait: watch for the unit, then buy it.
    const s = race.s;
    let seen = false;
    const listen = s.onTick(() => {
        if (seen) return;
        const row = s.sdk.getState().shop.shopItems[0]!;
        if (row.count > 0) { seen = true; void s.direct({ type: 'shopBuy', slot: row.slot, amount: 1 }); }
    });
    for (let i = 0; i < 10; i++) race.step();
    listen();
    // The unit shows on the tick after the restock: the tick on which the test above had its unit already.
    expect(race.visibleAt()).toBe(6);
    expect(race.held).toEqual({ bot: 0, rival: 1 });
});

test('the wait ends when the shop closes or the time runs out, and sends nothing on its last tick', async () => {
    const race = shelfRace(1000);
    const res = await drive(race, waitShelfBuying(race.s, { itemId: VIAL, held: race.botHeld, timeoutTicks: 6 }));
    expect(res.end).toBe('timeout');
    expect(res.sent).toBe(6);
    expect(race.sentAt).toEqual([0, 1, 2, 3, 4, 5]);

    const closed = shelfRace(1000);
    const st = closed.s.sdk.getState;
    let open = true;
    closed.s.sdk.getState = () => ({ ...st(), shop: { ...st().shop, isOpen: open } });
    const run = waitShelfBuying(closed.s, { itemId: VIAL, held: closed.botHeld, timeoutTicks: 50 });
    closed.step();
    open = false;
    expect((await drive(closed, run)).end).toBe('closed');
});

test('a unit on the shelf ends the wait at once with no request, and a session with no direct only waits', async () => {
    const race = shelfRace(1000);
    race.step();
    const st = race.s.sdk.getState;
    race.s.sdk.getState = () => ({ ...st(), shop: { isOpen: true, shopItems: [{ id: VIAL, slot: 4, count: 2 }] } });
    expect(await waitShelfBuying(race.s, { itemId: VIAL, held: race.botHeld, timeoutTicks: 5 })).toMatchObject({ end: 'stock', sent: 0 });

    const quiet = shelfRace(3);
    const { direct: _d, ...noDirect } = quiet.s;
    const res = await drive(quiet, waitShelfBuying(noDirect, { itemId: VIAL, held: quiet.botHeld, timeoutTicks: 10 }));
    expect(res).toMatchObject({ end: 'stock', sent: 0 });
});
