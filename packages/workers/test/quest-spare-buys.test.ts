import { expect, test } from 'bun:test';
import { spareBuys } from '../src/quest/sweep-plan';

type Buy = { id: number; count: number; atLeast?: number };

// Route chain 50062386793, knights-sword, all seeds: Wydin keeps 1 redberry (port_sarim.inv stock6=redberries,1,100),
// and a buy of 3 waited out two restocks offline ("bought 1 of 3 Redberries from 1 sellers wait_offline=110").
test('a buy needs only the units past its spares, so a drained shelf ends it with no restock wait', () => {
    const buys: Buy[] = [{ id: 1951, count: 3 }, { id: 1933, count: 3 }, { id: 2351, count: 2 }];
    spareBuys(buys, [{ id: 1951, count: 3, spare: 2 }, { id: 1933, count: 3, spare: 2 }, { id: 2351, count: 2 }]);
    expect(buys).toEqual([{ id: 1951, count: 3, atLeast: 1 }, { id: 1933, count: 3, atLeast: 1 }, { id: 2351, count: 2 }]);
});

test('a banked unit lowers the buy, and the spares can leave nothing needed', () => {
    const buys: Buy[] = [{ id: 1951, count: 2 }];
    spareBuys(buys, [{ id: 1951, count: 3, spare: 2 }]);
    expect(buys[0]!.atLeast).toBe(0);
});

test('a smaller atLeast already set stays', () => {
    const buys: Buy[] = [{ id: 1951, count: 3, atLeast: 0 }];
    spareBuys(buys, [{ id: 1951, count: 3, spare: 1 }]);
    expect(buys[0]!.atLeast).toBe(0);
});
