import { expect, test } from 'bun:test';
import { geClearPlan, type GeOfferView } from '../src/logistics/ge-clear';
import { findLogisticsRole } from '../src/logistics/types';

const offer = (o: Partial<GeOfferView>): GeOfferView => ({ id: 1, item: 1, name: 'x', side: 'buy', state: 'open', items: 0, coins: 0, quantity: 1, filled: 0, ...o });

test('ge-clear cancels open offers and collects every offer with a balance', () => {
    const offers = [
        offer({ id: 1, side: 'buy', state: 'open', coins: 0 }),
        offer({ id: 2, side: 'sell', state: 'open', items: 0 }),
        offer({ id: 3, side: 'buy', state: 'completed', items: 50 }),
        offer({ id: 4, side: 'sell', state: 'cancelled', items: 10, coins: 400 }),
        offer({ id: 5, side: 'sell', state: 'completed', items: 0, coins: 0 }),
    ];
    expect(geClearPlan(offers)).toEqual({ cancel: [1, 2], collect: [3, 4] });
    expect(geClearPlan([])).toEqual({ cancel: [], collect: [] });
    expect(findLogisticsRole('ge-clear')?.operation).toBe('walk');
});
