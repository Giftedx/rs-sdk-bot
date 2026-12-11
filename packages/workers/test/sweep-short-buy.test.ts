import { describe, expect, test } from 'bun:test';
import { parseWaitOffline } from '../../core/src/wait-offline';
import { shortBuyText } from '../src/quest/sweep-travel';

describe('shortBuyText', () => {
    test('a slow rune left short by an empty last seller asks for a logged-out wait the runner can parse', () => {
        const text = shortBuyText(3, { count: 5, name: 'Law rune' }, 1, 300);
        expect(text).toBe('bought 3 of 5 Law rune from 1 sellers wait_offline=300');
        expect(parseWaitOffline(`RESULT fail quest-sweep crest ${text}`)).toBe(300);
    });

    test('any other short buy keeps the plain failure', () => {
        const text = shortBuyText(0, { count: 2, name: 'Redberries' }, 2, 0);
        expect(text).toBe('bought 0 of 2 Redberries from 2 sellers');
        expect(parseWaitOffline(text)).toBeNull();
    });
});
