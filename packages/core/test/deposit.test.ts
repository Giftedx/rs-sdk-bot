import { expect, test, spyOn } from 'bun:test';
import { depositObserved, depositPack } from '../src/deposit';
import { isNoProgressFailure } from '../../practice/src/supervise';

function fixture(mode: string, id = 995, name = 'Coins') {
    let held = 23, bank = 100, generation = 2, tick = 0, calls = 0;
    const callbacks = new Set<() => void>();
    const s: any = {
        name: 'fixture', tick: () => tick,
        sdk: { getState: () => ({ inventory: mode === 'missing-pack' && calls ? undefined : held ? [{ id, name, count: held, slot: 0 }] : [] }) },
        bankObservation: () => mode === 'missing' || mode === 'closed' && calls ? null : ({ generation, at: 1000 + tick, items: [{ id: id === 334 ? 333 : id, name, count: bank }] }),
        onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
        bot: { depositItem: async (item: any) => {
            calls++; expect(item.id).toBe(id);
            if (mode !== 'no-debit') held = mode === 'partial' ? 3 : 0;
            if (!['no-credit', 'delayed'].includes(mode)) bank += mode === 'excess' ? 24 : 23;
            if (mode !== 'stale') generation++;
            if (mode === 'thrown') throw Error('lost reply');
            return { success: mode !== 'sdk-false', amountDeposited: 99999 };
        } },
    };
    return { s, calls: () => calls, advance: () => {
        tick++;
        if (mode === 'delayed' && tick === 3) { bank += 23; generation++; }
        for (const cb of [...callbacks]) cb();
    } };
}

for (const mode of ['matched', 'delayed', 'sdk-false', 'thrown', 'missing', 'missing-pack', 'closed', 'no-debit', 'no-credit', 'partial', 'excess', 'stale']) {
    test(`deposit receipt: ${mode}`, async () => {
        const f = fixture(mode);
        const result = depositObserved(f.s, { id: 995, name: 'Coins' }).then(value => ({ value }), error => ({ error: String(error) }));
        for (let i = 0; i < 30; i++) { await Promise.resolve(); f.advance(); }
        const r = await result;
        if (['matched', 'delayed', 'sdk-false', 'thrown'].includes(mode)) expect(r).toEqual({ value: 23 });
        else { expect('error' in r).toBe(true); expect(isNoProgressFailure('RESULT fail ' + (r as any).error)).toBe(true); }
        expect(f.calls()).toBe(mode === 'missing' ? 0 : 1);
    });
}

for (const [name, run] of [['one item', (s: any) => depositObserved(s, { id: 333, name: 'Trout' })], ['whole pack', (s: any) => depositPack(s)]] as const) {
    for (const opens of [true, false]) {
        test(`a bank that closed before the deposit opens once more: ${name}, ${opens ? 'opens' : 'stays closed'}`, async () => {
            const f = fixture('matched', 333, 'Trout'), seen = f.s.bankObservation;
            let open = false, tries = 0;
            f.s.bankObservation = () => open ? seen() : null;
            f.s.bot.openBank = async () => { tries++; open = opens; return { success: opens }; };
            f.s.sdk.getInventory = () => f.s.sdk.getState().inventory;
            const result = run(f.s).then(value => ({ value }), error => ({ error: String(error) }));
            for (let i = 0; i < 40; i++) { await Promise.resolve(); await Promise.resolve(); f.advance(); }
            const r = await result;
            expect(tries).toBe(1);
            expect(f.calls()).toBe(opens ? 1 : 0);
            if (opens) expect(r).toEqual({ value: name === 'one item' ? 23 : 1 });
            else expect(isNoProgressFailure('RESULT fail ' + (r as any).error)).toBe(true);
        });
    }
}

test('noted food debits its pack ID and credits the unnoted bank item', async () => {
    const f = fixture('matched', 334, 'Trout');
    expect(await depositObserved(f.s, { id: 334, name: 'Trout' })).toBe(23);
});

for (const mode of ['matched', 'delayed', 'no-debit', 'no-credit', 'partial', 'stale']) {
    test(`whole-pack deposit requires a settled debit and credit: ${mode}`, async () => {
        const f = fixture(mode, 333, 'Trout');
        f.s.sdk.getInventory = () => f.s.sdk.getState().inventory;
        const result = depositPack(f.s).then(value => ({ value }), error => ({ error: String(error) }));
        for (let i = 0; i < 30; i++) { await Promise.resolve(); f.advance(); }
        const r = await result;
        if (['matched', 'delayed'].includes(mode)) expect(r).toEqual({ value: 1 });
        else {
            expect(r).toEqual({ error: expect.stringContaining('no deposit progress: pack debit/bank credit unobserved 333') });
            expect(f.calls()).toBe(1);
        }
    });
}

test('whole-pack deposit leaves an item the bank refuses in the pack', async () => {
    // Route chain 50068779204 seed 7: a Bloated toad (bank.rs2 param=unbankable) failed the craft-flax deposit.
    const f = fixture('matched', 2875, 'Bloated toad');
    f.s.sdk.getInventory = () => f.s.sdk.getState().inventory;
    expect(await depositPack(f.s)).toBe(0);
    expect(f.calls()).toBe(0);
});

test('whole-pack deposit preserves explicitly kept supplies', async () => {
    const f = fixture('matched', 333, 'Trout');
    f.s.sdk.getInventory = () => f.s.sdk.getState().inventory;
    expect(await depositPack(f.s, item => item.id === 333)).toBe(0);
    expect(f.calls()).toBe(0);
});

test('carried 1902 coins with bank 15606 records dispatch and containers without accepting debit alone', async () => {
    let tick = 0, held = 1902;
    const callbacks = new Set<() => void>(), rows: string[] = [];
    const pack = () => ({ linkObjType: held ? [996] : [0], linkObjNumber: [held] });
    const bank = { linkObjType: [996], linkObjNumber: [15606] };
    const s: any = {
        name: 'fixture', tick: () => tick,
        client: { ifType: (id: number) => id === 5382 ? bank : pack() },
        sdk: { getState: () => ({ inventory: held ? [{ id: 995, name: 'Coins', slot: 0, count: held }] : [] }) },
        bankObservation: () => ({ generation: 1, at: 1000, items: [{ id: 995, name: 'Coins', count: 15606 }] }),
        onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
        bot: { depositItem: async (item: any, amount: number) => {
            expect(item).toEqual({ id: 995, name: 'Coins', slot: 0, count: 1902 });expect(amount).toBe(-1);
            held = 0;return { success: true };
        } },
    };
    const log = spyOn(console, 'log').mockImplementation(line => { rows.push(String(line)); });
    try {
        const work = depositObserved(s, { id: 995, name: 'Coins' }).then(() => 'accepted', e => String(e));
        for (let i = 0; i < 30; i++) { await Promise.resolve(); tick++; for (const cb of [...callbacks]) cb(); }
        expect(await work).toContain('no deposit progress: pack debit/bank credit unobserved 995');
        const observations = rows.filter(l => l.startsWith('DEPOSIT_OBSERVATION ')).map(l => JSON.parse(l.slice('DEPOSIT_OBSERVATION '.length)));
        expect(observations[0]).toMatchObject({ phase: 'dispatch', amount: 1902, bankBefore: 15606, target: { id: 995, slot: 0 } });
        expect(observations.at(-1)).toMatchObject({ phase: 'exit', pack: [], bank: { generation: 1, items: [{ id: 995, name: 'Coins', count: 15606 }] } });
        expect(observations[0].containers).toContainEqual({ componentId: 2006, items: [{ slot: 0, id: 995, count: 1902 }] });
        expect(rows.some(l => l.startsWith('DEPOSIT_RECEIPT '))).toBe(false);
        expect(callbacks.size).toBe(0);
    } finally { log.mockRestore(); }
});

// An accepted coin deposit prints its receipt only; DEPOSIT_TRACE=1 prints the observations at once.
for (const trace of [false, true]) {
    test(`an accepted coin deposit ${trace ? 'prints' : 'does not print'} observations${trace ? ' with DEPOSIT_TRACE=1' : ''}`, async () => {
        let tick = 0, held = 1902, generation = 1, stored = 15606;
        const callbacks = new Set<() => void>(), rows: string[] = [];
        const s: any = {
            name: 'fixture', tick: () => tick, client: { ifType: () => undefined },
            sdk: { getState: () => ({ inventory: held ? [{ id: 995, name: 'Coins', slot: 0, count: held }] : [] }) },
            bankObservation: () => ({ generation, at: 1000, items: [{ id: 995, name: 'Coins', count: stored }] }),
            onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
            bot: { depositItem: async () => { stored += held; held = 0; generation++; return { success: true }; } },
        };
        const log = spyOn(console, 'log').mockImplementation(line => { rows.push(String(line)); });
        const prior = process.env.DEPOSIT_TRACE;
        if (trace) process.env.DEPOSIT_TRACE = '1'; else delete process.env.DEPOSIT_TRACE;
        try {
            const work = depositObserved(s, { id: 995, name: 'Coins' });
            for (let i = 0; i < 5; i++) { await Promise.resolve(); tick++; for (const cb of [...callbacks]) cb(); }
            expect(await work).toBe(1902);
            expect(rows.filter(l => l.startsWith('DEPOSIT_RECEIPT ')).length).toBe(1);
            expect(rows.some(l => l.startsWith('DEPOSIT_OBSERVATION '))).toBe(trace);
        } finally { log.mockRestore(); if (prior === undefined) delete process.env.DEPOSIT_TRACE; else process.env.DEPOSIT_TRACE = prior; }
    });
}
