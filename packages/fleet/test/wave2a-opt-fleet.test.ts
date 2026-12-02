import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FleetTradeClaim } from '../../core/src/fleet-trade-claim';
import { type Order, writePreloginFailure } from '../../core/src/fleet-trade-settlement';
import { CLAIM_SERIALIZE_WAIT_MS, waitForClaimRegistration } from '../src/fleet-agent';
import { releasePublishedTradeClaims } from '../src/fleet-sync';
import { brainPlannerBlocker, ORPHAN_SETTLE_MS } from '../src/swarm';
import { tradePreflight } from '../src/trade-preflight';

const tempDirs: string[] = [];
const NOW = 1_800_000_000_000;

function makeTempDir(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
}

afterEach(() => {
    while (tempDirs.length > 0) {
        rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
});

describe('OPT-007 / OPT-008 / OPT-009 Fleet optimizations', () => {
    test('OPT-007 / OPT-008: worker preflight blocker recognized and ORPHAN_SETTLE_MS is shortened to 15s', () => {
        expect(brainPlannerBlocker('worker preflight blocked: minLevel Runecraft')).toBe(true);
        expect(ORPHAN_SETTLE_MS).toBe(15_000);
    });

    test('OPT-009: tradePreflight blocks stranded positions and previous no-route status results before login', () => {
        const base = makeTempDir('opt-tp-');
        const dir = join(base, 'fleet');
        mkdirSync(dir, { recursive: true });
        const order: Order = {
            id: 'xfer-opt-1',
            server: 'rs-sdk-demo.fly.dev',
            from: 'Giver',
            to: 'Taker',
            item: 'Coins',
            count: 5000,
            start: NOW,
            end: NOW + 900_000,
            meet: [{ x: 3183, z: 3440, level: 0 }, { x: 3182, z: 3440, level: 0 }],
        };

        const checkStranded = tradePreflight({
            base,
            dir,
            now: NOW,
            env: () => ({}),
            release: () => {},
            status: () => ({
                pos: { x: 3102, z: 3110, level: 0 },
                inventory: [{ id: 995, name: 'Coins', count: 5000 }],
                bank: [{ id: 995, name: 'Coins', count: 5000 }],
                bankAt: NOW - 1000,
                started: NOW - 2000,
            }),
            noRoutes: () => undefined,
        });
        expect(checkStranded('Giver', order, 'from')).toMatch(/stranded|cannot reach/i);

        const checkNoRouteResult = tradePreflight({
            base,
            dir,
            now: NOW,
            env: () => ({}),
            release: () => {},
            status: () => ({
                pos: { x: 2654, z: 3283, level: 0 },
                inventory: [],
                bank: [{ id: 995, name: 'Coins', count: 5000 }],
                bankAt: NOW - 1000,
                started: NOW - 2000,
                result: 'RESULT fail precondition no route to 3182,3440,0',
            }),
            noRoutes: () => undefined,
        });
        expect(checkNoRouteResult('Taker', order, 'to')).toMatch(/no route/i);
    });

    test('OPT-009: waitForClaimRegistration exits once receipt/prelogin/child exit appears', async () => {
        expect(CLAIM_SERIALIZE_WAIT_MS).toBe(5_000);
        let registered = false;
        setTimeout(() => { registered = true; }, 15);
        const okRegistered = await waitForClaimRegistration({
            done: () => registered,
            maxWaitMs: 500,
            pollMs: 5,
        });
        expect(okRegistered).toBe(true);

        const startedAt = Date.now();
        const okTimedOut = await waitForClaimRegistration({
            done: () => false,
            maxWaitMs: 30,
            pollMs: 5,
        });
        expect(okTimedOut).toBe(false);
        expect(Date.now() - startedAt).toBeLessThan(200);
    });

    test('OPT-009: releasePublishedTradeClaims releases paired zero-transfer reconcile claims immediately before order.end', () => {
        const order: Order = {
            id: 'xfer-opt-zero',
            server: 'rs-sdk-demo.fly.dev',
            from: 'Giver',
            to: 'Taker',
            item: 'Coins',
            count: 500,
            start: NOW - 30_000,
            end: NOW + 600_000,
        };
        const fromNonce = '031e494c-b42e-4ce8-908c-36b32c7e0ac8';
        const toNonce = '131e494c-b42e-4ce8-908c-36b32c7e0ac9';
        const fromClaim: FleetTradeClaim = {
            account: 'giver',
            server: order.server,
            side: 'local',
            orderId: order.id,
            role: 'from',
            nonce: fromNonce,
            phase: 'held',
            at: NOW - 20_000,
        };
        const toClaim: FleetTradeClaim = {
            account: 'taker',
            server: order.server,
            side: 'local',
            orderId: order.id,
            role: 'to',
            nonce: toNonce,
            phase: 'held',
            at: NOW - 20_000,
        };
        const files: Record<string, any> = {
            [`orders/${order.id}.json`]: order,
            [`receipts/${order.id}.from.json`]: {
                version: 2,
                state: 'reconcile',
                id: order.id,
                account: 'Giver',
                partner: 'Taker',
                role: 'from',
                side: 'local',
                server: order.server,
                item: 'Coins',
                requested: 500,
                claim: fromNonce,
                count: 0,
                ok: false,
                at: NOW - 1_000,
                screen: true,
                inventory: { before: 500, after: 500 },
                logout: { attemptId: '1795587743317-0000026384-0000000001', at: NOW - 1_000, sha256: 'a'.repeat(64) },
            },
            [`receipts/${order.id}.to.json`]: {
                version: 2,
                state: 'reconcile',
                id: order.id,
                account: 'Taker',
                partner: 'Giver',
                role: 'to',
                side: 'local',
                server: order.server,
                item: 'Coins',
                requested: 500,
                claim: toNonce,
                count: 0,
                ok: false,
                at: NOW - 1_000,
                screen: true,
                inventory: { before: 0, after: 0 },
                logout: { attemptId: '1795587743317-0000026384-0000000002', at: NOW - 1_000, sha256: 'b'.repeat(64) },
            },
        };
        const releasedPairs: FleetTradeClaim[][] = [];
        const singles: FleetTradeClaim[] = [];
        const count = releasePublishedTradeClaims(
            [fromClaim, toClaim],
            'local',
            (p) => files[p] ?? null,
            (c) => singles.push(c),
            NOW,
            () => true,
            (pair) => releasedPairs.push([...pair]),
        );
        expect(count).toBe(2);
        expect(releasedPairs).toHaveLength(1);
        expect(singles).toEqual([]);
    });
});
