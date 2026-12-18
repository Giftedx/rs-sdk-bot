import { describe, expect, test } from 'bun:test';
import { fetchIronmanStatus, ironmanStatusUrl, ironmanVerdict, markLegacyIronman, type IronmanStatus } from '../src/ironman-status';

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
        // A new account: no status before its first login, then a loss with a real reason.
        expect(ironmanVerdict(null, status(false, 'ground_pickup'))).toBe('lost');
        expect(ironmanVerdict(null, status(true))).toBe('kept');
        expect(ironmanVerdict(null, status(false, 'legacy'))).toBe('legacy');
    });

    test('a run that starts without the status has none to lose', () => {
        // HaggisIron lost its status before this run: its stages go on as an unofficial run.
        expect(ironmanVerdict(status(false, 'ground_pickup'), status(false, 'ground_pickup'))).toBe('unofficial');
        expect(ironmanVerdict(status(false, 'trade'), status(false, 'trade'))).toBe('unofficial');
        expect(ironmanVerdict(status(false, 'legacy'), status(false, 'legacy'))).toBe('legacy');
    });

    test('the reply is read, and a bad reply is no status', async () => {
        const reply = (body: unknown, ok = true) => (async () => new Response(JSON.stringify(body), { status: ok ? 200 : 404 })) as unknown as typeof fetch;
        expect(await fetchIronmanStatus('http://x', reply({ username: 'kilt', ironman: false, reason: 'legacy', pvpXp: 0, shopAdvantageGp: 0, source: 'database' })))
            .toEqual({ username: 'kilt', ironman: false, reason: 'legacy', pvpXp: 0, shopAdvantageGp: 0, source: 'database' });
        expect(await fetchIronmanStatus('http://x', reply({ error: 'Player not found' }, false))).toBeNull();
        expect(await fetchIronmanStatus('http://x', reply({ username: 'kilt' }))).toBeNull();
    });
});

describe('a legacy account plays its route stages without the Iron Man guards', () => {
    const status = (ironman: boolean, reason: string): IronmanStatus => ({ username: 'a', ironman, reason, pvpXp: 0, shopAdvantageGp: 0 });

    test('only a legacy answer turns the guards off', async () => {
        for (const [answer, legacy] of [[status(false, 'legacy'), '1'], [status(true, 'none'), undefined], [status(false, 'trade'), undefined], [null, undefined]] as const) {
            const env: Record<string, string | undefined> = { IRONMAN_LIVE_STAGE: '1' };
            await markLegacyIronman('IronKilt', env, async () => answer, 'rs-sdk-demo.fly.dev');
            expect(env.IRONMAN_LEGACY).toBe(legacy);
        }
    });

    test('no server, or an explicit Iron Man practice run, reads nothing', async () => {
        let reads = 0;
        const read = async () => { reads++; return status(false, 'legacy'); };
        const env: Record<string, string | undefined> = { IRONMAN_ELIGIBLE: '1' };
        await markLegacyIronman('IronKilt', env, read, 'rs-sdk-demo.fly.dev');
        await markLegacyIronman('IronKilt', {}, read, null);
        expect(reads).toBe(0);
        expect(env.IRONMAN_LEGACY).toBeUndefined();
    });
});
