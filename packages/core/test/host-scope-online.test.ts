import { expect, test } from 'bun:test';
import { executionContext } from '../../../vendor/rs-sdk/sdk/execution-context';
import { accountOnline, bindHostedScope } from '../src/bot';

test('a hosted scope tells a quest script which account is online already', () => {
    // Route chain 50271303922 seed 7: the Arrav main of a plan row was online at the bank, but the quest script saw only
    // the sweep handover and started the main after the helper's login (no main command from t=19995 to t=20052).
    const log = () => {};
    bindHostedScope(log, {
        name: 'Main',
        log: () => {},
        finish: async () => new Promise<never>(() => {}),
        openBot: async () => { throw Error('unexpected login'); },
        isOnline: name => name.toLowerCase() === 'main',
        exit: () => { throw Error('unexpected exit'); },
    });
    const ac = new AbortController();
    executionContext.run({ signal: ac.signal, log }, () => {
        expect(accountOnline('Main')).toBe(true);
        expect(accountOnline('Helper')).toBe(false);
    });
    // Outside a hosted scope (a bench run of the script alone) no account reads as online.
    expect(accountOnline('Main')).toBe(false);
});
