import { describe, expect, test } from 'bun:test';
import { fetchIronmanStatus, ironmanStatusUrl, ironmanVerdict, type IronmanStatus } from '../src/ironman-status';

const status = (ironman: boolean, reason = 'none'): IronmanStatus => ({ username: 'kilt', ironman, reason, pvpXp: 0, shopAdvantageGp: 0 });

describe('Iron Man status from the server', () => {
    test('the live server is asked at its public web address, practice at its local port', () => {
        expect(ironmanStatusUrl('rs-sdk-demo.fly.dev', 'IronKilt')).toBe('https://rs-sdk.maxbittker.com/api/ironman?player=ironkilt');
        expect(ironmanStatusUrl('127.0.0.1:8888', 'IronKilt')).toBe('http://127.0.0.1:8888/api/ironman?player=ironkilt');
    });

    test('a run that started as an Iron Man and ends without it has lost it', () => {
        expect(ironmanVerdict(status(true), status(false, 'trade'))).toBe('lost');
        expect(ironmanVerdict(status(true), status(true))).toBe('kept');
        expect(ironmanVerdict(status(false, 'legacy'), status(false, 'legacy'))).toBe('legacy');
        expect(ironmanVerdict(status(true), null)).toBe('unknown');
    });

    test('the reply is read, and a bad reply is no status', async () => {
        const reply = (body: unknown, ok = true) => (async () => new Response(JSON.stringify(body), { status: ok ? 200 : 404 })) as unknown as typeof fetch;
        expect(await fetchIronmanStatus('http://x', reply({ username: 'kilt', ironman: false, reason: 'legacy', pvpXp: 0, shopAdvantageGp: 0, source: 'database' })))
            .toEqual({ username: 'kilt', ironman: false, reason: 'legacy', pvpXp: 0, shopAdvantageGp: 0, source: 'database' });
        expect(await fetchIronmanStatus('http://x', reply({ error: 'Player not found' }, false))).toBeNull();
        expect(await fetchIronmanStatus('http://x', reply({ username: 'kilt' }))).toBeNull();
    });
});
