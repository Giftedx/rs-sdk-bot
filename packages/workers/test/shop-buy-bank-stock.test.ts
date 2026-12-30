import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { PROFILES, SHOP_STACKABLE_RE, ownStatusRow, shopTargetsMet, statusBankStock } from '../src/market/shop-buy';
import { liveStatusDir, simStatusDir } from '../../core/src/practice-paths';

const THREAD = PROFILES.varrock_fancy_dress!.items.filter(t => t.re.test('Thread'));

// A thread buy (STOCK_TARGET=2) with a pack of coins skips its first bank visit. With an empty stock map it counted
// only the pack and bought 2 thread that the bank already held.
test('a coins-only stackable buy stops at once when the last bank read holds the target', () => {
    const row = { bank: [{ id: 995, name: 'Coins', count: 26736 }, { id: 1734, name: 'Thread', count: 2 }, { id: 1733, name: 'Needle', count: 1 }] };
    const stock = statusBankStock(row, THREAD);
    expect([...stock]).toEqual([['thread', 2]]);
    const pack = [{ name: 'Coins', count: 600 }];
    expect(shopTargetsMet(THREAD, pack, stock, 2)).toBe(true);
    expect(shopTargetsMet(THREAD, pack, new Map(), 2)).toBe(false);
});

test('statusBankStock counts only target items, and only a readable bank', () => {
    expect([...statusBankStock({ bank: [{ name: 'Thread', count: 1 }, { name: 'Thread', count: 0 }, { name: 'Coins', count: 5 }] }, THREAD)]).toEqual([['thread', 1]]);
    expect(shopTargetsMet(THREAD, [], statusBankStock({ bank: [{ name: 'Thread', count: 1 }] }, THREAD), 2)).toBe(false);
    expect(statusBankStock(undefined, THREAD).size).toBe(0);
    expect(statusBankStock({ bank: 'none' }, THREAD).size).toBe(0);
    expect(statusBankStock({ bank: [{ name: 7, count: 2 }, null] }, THREAD).size).toBe(0);
});

// The rune-pickaxe row (shop-buy nurmof, no skipIfOwned) matched "rune" and took the coins-only path with no bank visit.
test('rune gear does not stack, runes and the other stackables do', () => {
    for (const name of ['Rune pickaxe', 'rune platebody', 'Rune.pickaxe', 'Rune chainbody']) expect(SHOP_STACKABLE_RE.test(name)).toBe(false);
    for (const name of ['Fire rune', 'body rune', '(Fire|Water) rune', 'Death runes', 'Rune arrow', 'Rune arrowtips', 'Feather', 'Thread', 'Fishing bait']) expect(SHOP_STACKABLE_RE.test(name)).toBe(true);
});

// A practice account writes its status row under the sim folder. A live row of the same name must not seed a practice buy.
test('ownStatusRow reads the status folder of the account server only', () => {
    const files = new Map([
        [join(simStatusDir(), 'Iron.json'), JSON.stringify({ server: '127.0.0.1', bank: [{ name: 'Thread', count: 1 }] })],
        [join(liveStatusDir(), 'Iron.json'), JSON.stringify({ server: 'w1.example', bank: [{ name: 'Thread', count: 9 }] })],
    ]);
    const read = (f: string) => { const t = files.get(f); if (t === undefined) throw new Error('missing'); return JSON.parse(t); };
    expect(statusBankStock(ownStatusRow('Iron', '127.0.0.1', read), THREAD).get('thread')).toBe(1);
    expect(statusBankStock(ownStatusRow('Iron', 'w1.example', read), THREAD).get('thread')).toBe(9);
    expect(ownStatusRow('Iron', 'w2.example', read)).toBeUndefined();
    expect(ownStatusRow('Other', '127.0.0.1', read)).toBeUndefined();
    expect(ownStatusRow('Iron', undefined, read)).toBeUndefined();
});
