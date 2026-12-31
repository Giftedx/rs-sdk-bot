import { describe, expect, test } from 'bun:test';
import { offlineWaitAsk } from '../../workers/src/market/shop-buy';
import {
    OFFLINE_WAIT_MAX_RERUNS,
    OFFLINE_WAIT_MAX_TICKS,
    RESPAWN_MARGIN_TICKS,
    offlineClock,
    offlineRespawnAsk,
    offlineWaitMs,
    waitForEvent,
    parseWaitOffline,
    respawnWatch,
    shouldWaitOffline,
    waitOfflineText,
    nextWait,
    growingWait,
    shelfWaitText,
    clearWaits,
} from '../src/wait-offline';
import { LIVE_TICK_MS } from '../src/websocket-proxy';
import { OFFLINE_WAIT_LINE_MS, sleepOffline, withWaitLines } from '../../../scripts/ironman-live-run/plan-row-live';
import { STALL_MS } from '../../practice/src/supervise';

test('a RESULT line asks for a logged-out wait in ticks, capped', () => {
    expect(waitOfflineText(120)).toBe('wait_offline=120');
    expect(parseWaitOffline('RESULT ok ticks=4 boughtTotal=0 stop=stock-wait wait_offline=120')).toBe(120);
    expect(parseWaitOffline('RESULT ok ticks=4 wait_offline=99999 x=1')).toBe(OFFLINE_WAIT_MAX_TICKS);
    expect(parseWaitOffline('RESULT ok ticks=4 wait_offline=0')).toBeNull();
    expect(parseWaitOffline('RESULT ok ticks=4 nowait_offline=5')).toBeNull();
    expect(parseWaitOffline('RESULT ok ticks=4')).toBeNull();
});

test('the runner reruns a waiting step a bounded number of times', () => {
    const r = 'RESULT ok stop=stock-wait wait_offline=50';
    expect(shouldWaitOffline(r, 0)).toBe(50);
    expect(shouldWaitOffline(r, OFFLINE_WAIT_MAX_RERUNS - 1)).toBe(50);
    expect(shouldWaitOffline(r, OFFLINE_WAIT_MAX_RERUNS)).toBeNull();
});

test('a rerun that repeats the previous result stops; a rerun with progress waits again', () => {
    const empty = 'RESULT fail quest-sweep eadgar bought 0 of 9 Law rune from 1 sellers wait_offline=300';
    const some = 'RESULT fail quest-sweep eadgar bought 3 of 9 Law rune from 1 sellers wait_offline=300';
    expect(shouldWaitOffline(empty, 1, empty)).toBeNull();
    expect(shouldWaitOffline(`${empty}\n`, 1, empty)).toBeNull();
    expect(shouldWaitOffline(some, 1, empty)).toBe(300);
    expect(shouldWaitOffline(some, OFFLINE_WAIT_MAX_RERUNS, empty)).toBeNull();
});

test('shop-buy asks for the wait only on an empty shelf short of its target, and only when set', () => {
    expect(offlineWaitAsk(100, 'stock-wait', false)).toBe(' wait_offline=100');
    expect(offlineWaitAsk(100, 'stock-wait', true)).toBe('');
    expect(offlineWaitAsk(100, 'stock-target', false)).toBe('');
    expect(offlineWaitAsk(0, 'stock-wait', false)).toBe('');
});

test('the logged-out sleep ends at its time or at an abort', async () => {
    let t0 = Date.now();
    await sleepOffline(60, () => false, 10);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(55);
    t0 = Date.now();
    await sleepOffline(5_000, () => true, 10);
    expect(Date.now() - t0).toBeLessThan(500);
});

test('offlineRespawnAsk emits wait_offline only when incomplete and wait exceeds rerun cost', () => {
    expect(offlineRespawnAsk({ waitTicks: 100, rerunCostTicks: 25, targetMet: false })).toBe('wait_offline=100');
    expect(offlineRespawnAsk({ waitTicks: 100, rerunCostTicks: 25, targetMet: true })).toBeNull();
    expect(offlineRespawnAsk({ waitTicks: 20, rerunCostTicks: 25, targetMet: false })).toBeNull();
    expect(offlineRespawnAsk({ waitTicks: 8, targetMet: false })).toBeNull();
    expect(offlineRespawnAsk({ waitTicks: 99999, targetMet: false })).toBe(`wait_offline=${OFFLINE_WAIT_MAX_TICKS}`);
});

test('offlineRespawnAsk never prices a rerun below its relog (6-tick penalty plus the login ticks)', () => {
    // A worker that asks for a 2-tick rerun cost still waits in game for a 9-tick respawn: the relog costs 9.
    expect(offlineRespawnAsk({ waitTicks: 9, rerunCostTicks: 2, targetMet: false })).toBeNull();
    expect(offlineRespawnAsk({ waitTicks: 10, rerunCostTicks: 2, targetMet: false })).toBe('wait_offline=10');
});

describe('parseWaitOffline in brackets', () => {
    test('reads the token when a worker wraps it in brackets', () => {
        expect(parseWaitOffline('RESULT fail legends-prep Magic Guild Law runes drained, short 2 (wait_offline=600)')).toBe(600);
        expect(parseWaitOffline('RESULT fail x [wait_offline=300] y')).toBe(300);
    });
    test('still refuses the token glued to other text', () => {
        expect(parseWaitOffline('RESULT fail xwait_offline=300')).toBeNull();
        expect(parseWaitOffline('RESULT fail wait_offline=300x')).toBeNull();
    });
});

test('a logged-out wait lasts its ticks at the 400 ms live tick', () => {
    // Live receipts: 10,745 ticks in 4,297,860 ms (399.99 ms a tick), so a 300-tick restock wait is 120 s, not 180 s.
    expect(offlineWaitMs(300)).toBe(120_000);
    expect(offlineWaitMs(OFFLINE_WAIT_MAX_TICKS)).toBe(20 * 60_000);
});

describe('respawnWatch sizes a respawn wait', () => {
    test('a resource first seen depleted waits the full delay', () => {
        const w = respawnWatch();
        w.observe('a', false, 100);
        expect(w.remaining(2400, 130)).toBe(2400 + RESPAWN_MARGIN_TICKS);
    });
    test('a resource seen up and then depleted waits the rest of its delay', () => {
        const w = respawnWatch();
        w.observe('a', true, 100);
        w.observe('a', false, 110);
        w.observe('a', false, 150);
        expect(w.remaining(2400, 160)).toBe(2400 - 50 + RESPAWN_MARGIN_TICKS);
        expect(w.remaining(2400, 9000)).toBe(RESPAWN_MARGIN_TICKS);
    });
    test('the first resource back sets the wait, and an up resource needs none', () => {
        const w = respawnWatch();
        w.observe('a', false, 0);
        w.observe('b', true, 0);
        expect(w.remaining(2400, 0)).toBe(0);
        w.observe('b', false, 1000);
        expect(w.remaining(2400, 1100)).toBe(2300 + RESPAWN_MARGIN_TICKS);
    });
    test('nothing seen waits the full delay', () => {
        expect(respawnWatch().remaining(200, 5)).toBe(200 + RESPAWN_MARGIN_TICKS);
    });
});

test('a contested respawn wait keeps polling on the same result, up to its own cap', async () => {
    const { OFFLINE_CONTESTED_MAX_RERUNS, OFFLINE_CONTESTED_MAX_TICKS, OFFLINE_WAIT_MAX_TICKS, isContestedWait, shouldWaitOffline: should } = await import('../src/wait-offline');
    const camped = 'RESULT fail rune-axe Error: runite: depleted after 0t wait_offline=2402 contested';
    expect(isContestedWait(camped)).toBe(true);
    expect(should(camped, 1, camped)).toBe(2402);
    expect(should(camped, OFFLINE_CONTESTED_MAX_RERUNS - 1, camped)).toBe(2402);
    expect(should(camped, OFFLINE_CONTESTED_MAX_RERUNS, camped)).toBeNull();
    // While the later plays stay cheap, a day of live time is the bound, and the waits after the cap are longer.
    expect(OFFLINE_CONTESTED_MAX_TICKS * LIVE_TICK_MS).toBe(24 * 3_600_000);
    expect(should(camped, OFFLINE_CONTESTED_MAX_RERUNS - 1, camped, { waited: 84_070 })).toBe(2402);
    expect(should(camped, OFFLINE_CONTESTED_MAX_RERUNS, camped, { waited: 86_472, online: 0 })).toBe(OFFLINE_WAIT_MAX_TICKS);
    expect(should(camped, 200, camped, { waited: OFFLINE_CONTESTED_MAX_TICKS - 1, online: 500 })).toBe(OFFLINE_WAIT_MAX_TICKS);
    expect(should(camped, 80, camped, { waited: OFFLINE_CONTESTED_MAX_TICKS, online: 0 })).toBeNull();
    expect(should(camped, 40, camped, { waited: 90_000, online: 501 })).toBeNull();
    expect(should(camped, OFFLINE_CONTESTED_MAX_RERUNS, camped, { waited: 86_472 })).toBeNull();
    expect(should('RESULT fail contested shelf wait_restock=9000', 40, undefined, { waited: 0, online: 0 })).toBe(9_000);
    expect(should('RESULT fail contested, no wait', 1, undefined, { waited: 0, online: 0 })).toBeNull();
    // An ordinary wait still stops when a rerun repeats its result word for word.
    const shop = 'bought 0 of 9 Law rune wait_offline=300';
    expect(isContestedWait(shop)).toBe(false);
    expect(should(shop, 1, shop)).toBeNull();
    expect(isContestedWait('uncontested wait_offline=10')).toBe(false);
});

test('waitForEvent aims the first tick of the new session at the next event it can reach', () => {
    expect(waitForEvent([88], 114, 10, 17)).toBe(61);
    // Two places fit: the nearest one that the dial still reaches.
    expect(waitForEvent([40, 80], 114, 10, 17)).toBe(13);
    expect(waitForEvent([40, 80], 114, 30, 17)).toBe(33);
    // The claim took longer than the wait: the next repeat, logged out.
    expect(waitForEvent([40], 114, 60, 17)).toBe(77);
    expect(waitForEvent([], 114, 60, 17)).toBe(0);
});

test('offlineClock runs on the wall clock live and on the save port in a lockstep bench', async () => {
    let now = 1_000;
    const slept: number[] = [];
    const live = offlineClock({ live: true, tick: () => 0, now: () => now, sleep: async ms => { slept.push(ms); now += ms; } })!;
    now += 4_000;
    expect(live.elapsed()).toBe(10);
    await live.wait(5);
    await live.wait(0);
    expect(slept).toEqual([2_000]);
    expect(live.elapsed()).toBe(15);

    const asked: string[] = [];
    const fetchFn = (async (url: string) => { asked.push(url); return Response.json({ start: 100, tick: 130 }); }) as unknown as typeof fetch;
    let tick = 50;
    const env = { SIM_LOCKSTEP: '1', BENCH_SNAPSHOT_PORT: '9004' };
    const bench = offlineClock({ live: false, tick: () => tick, env, fetchFn })!;
    tick = 58;
    await bench.wait(30);
    expect(asked).toEqual(['http://127.0.0.1:9004/offline/30']);
    expect(bench.elapsed()).toBe(38);
    // No port, or NPCs that stop with no player near: the world cannot be timed logged out.
    expect(offlineClock({ live: false, tick: () => 0, env: { SIM_LOCKSTEP: '1' } })).toBeNull();
    expect(offlineClock({ live: false, tick: () => 0, env: { ...env, SIM_NPC_NEAR: '96' } })).toBeNull();
});

test('a shared practice world runs on the ticks of the other accounts', async () => {
    let tick = 100;
    const reads: string[] = [];
    const fetchFn = (async (url: string) => { reads.push(url); return Response.json({ tick: tick++ }); }) as unknown as typeof fetch;
    const clock = offlineClock({ live: false, tick: () => 0, env: { SIM_LOCKSTEP: '1', PRACTICE_TICK_PORT: '8912' }, fetchFn, sleep: async () => {} })!;
    await clock.wait(10);
    expect(clock.elapsed()).toBe(10);
    expect(tick).toBe(111);
    expect(new Set(reads)).toEqual(new Set(['http://127.0.0.1:8912/tick']));
});

test('a step with another way counts its logged-out waits over its reruns, by account and resource', () => {
    expect([1, 2, 3, 4, 5].map(() => nextWait('A:rock', 3))).toEqual([1, 2, 3, 0, 1]);
    expect(nextWait('B:rock', 3)).toBe(1);
    clearWaits('A:rock');
    expect(nextWait('A:rock', 3)).toBe(1);
});

test('a long logged-out wait prints lines, so the supervisor does not end it, and stops them with the wait', async () => {
    expect(OFFLINE_WAIT_LINE_MS * 2).toBeLessThan(STALL_MS);
    const lines: number[] = [];
    expect(await withWaitLines(ms => lines.push(ms), async () => { await sleepOffline(120, () => false, 10); return 'up'; }, 20)).toBe('up');
    const seen = lines.length;
    expect(seen).toBeGreaterThanOrEqual(2);
    await expect(withWaitLines(ms => lines.push(ms), async () => { throw Error('abort'); }, 20)).rejects.toThrow('abort');
    await Bun.sleep(60);
    expect(lines.length).toBe(seen);
});

test('each wait for a shelf is twice as long as the last, up to 30 minutes', () => {
    const waits = (restock: number) => [1, 2, 3, 4, 5, 6].map(n => growingWait(restock, n));
    expect(waits(10)).toEqual([10, 20, 40, 80, 160, 320]);
    expect(waits(150)).toEqual([150, 300, 600, 1_200, 2_400, 4_500]);
    expect(offlineWaitMs(growingWait(300, 40))).toBe(30 * 60_000);
    // Units that need longer than the cap keep their own restock time.
    expect(waits(6_000)).toEqual(Array(6).fill(6_000));
});

test('the waits of a step for one shelf grow in the same way', () => {
    const o = { missing: 1, every: 150 };
    expect([1, 2, 3, 4].map(() => shelfWaitText('grow', o, 3))).toEqual(['wait_restock=152 look=1/3', 'wait_restock=304 look=2/3', 'wait_restock=608 look=3/3', null]);
});
