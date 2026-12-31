import { expect, test } from 'bun:test';
import { holdLateWrites, lateAfter, lateRule, lateShare, LIVE_LATE_SHARE } from '../src/late-clicks';
import { engineCommand } from '../src/stack';
import { parseHostedProbe } from '../../../scripts/measure/route-probe';

/** A player whose decodeIn reads all bytes, as the engine's does. */
const rig = (late: (name: string, tick: number) => boolean) => {
    const world = { currentTick: 0, simAnchorTick: 0 }, read: [number, number][] = [], lines: string[] = [];
    class FakePlayer {
        username = 'aiob1'; userPath: number[] = [9]; opcalled = true; lastConnected = -1;
        client = { available: 0 };
        decodeIn(): boolean { read.push([world.currentTick, this.client.available]); this.client.available = 0; return true; }
    }
    holdLateWrites(FakePlayer.prototype, world, late, line => lines.push(line));
    const player = new FakePlayer();
    const tick = (bytes: number) => { player.client.available += bytes; const ok = player.decodeIn(); world.currentTick++; return ok; };
    return { player, read, lines, tick };
};

test('the writes of a late tick reach the server with the writes of the next tick', () => {
    const { player, read, lines, tick } = rig((_, t) => t === 1);
    expect([tick(5), tick(7), tick(3), tick(4)]).toEqual([true, true, true, true]);
    expect(read).toEqual([[0, 5], [2, 10], [3, 4]]);
    expect(player.lastConnected).toBe(1);
    expect([player.userPath, player.opcalled]).toEqual([[], false]);
    expect(lines.map(l => JSON.parse(l))).toEqual([{ t: 1, player: 'aiob1', bytes: 7 }]);
});

test('a tick with the lone answer of an idle bot is not held', () => {
    const { read, lines, tick } = rig(() => true);
    tick(1);
    expect([read, lines]).toEqual([[[0, 1]], []]);
});

test('the seed picks the late ticks, at the asked share, the same way each time and whatever the account name', () => {
    const picks = (seed: number, name: string) => { const late = lateRule(0.04, seed); return Array.from({ length: 50_000 }, (_, t) => t).filter(t => late(name, t)); };
    expect(picks(7, 'aiobf_a')).toEqual(picks(7, 'aiobf_b'));
    expect(picks(7, 'a')).not.toEqual(picks(8, 'a'));
    expect(picks(7, 'a').length / 50_000).toBeCloseTo(0.04, 2);
    const late = lateRule(0.5, 7), both = Array.from({ length: 200 }, (_, t) => [late('a', t), late('b', t)]);
    expect(both.some(([a, b]) => a !== b)).toBe(true);
});

test('the setting takes 0, 1 for the live share, or a share', () => {
    expect([undefined, '0', '1', '0.04'].map(lateShare)).toEqual([0, 0, LIVE_LATE_SHARE, 0.04]);
    for (const bad of ['2', 'x', '-0.1', '0.9']) expect(() => lateShare(bad)).toThrow('SIM_LATE_CLICKS');
});

test('an answer that comes later after the tick packet is late more often', () => {
    expect([0, 30, 170, 215, 900].map(lateAfter)).toEqual([LIVE_LATE_SHARE, LIVE_LATE_SHARE, 0.5, 1, 1]);
    expect(lateAfter(97.5)).toBeCloseTo((0.046 + 0.16) / 2, 5);
    const late = lateRule(lateAfter, 7), share = (ms: number) => Array.from({ length: 4_000 }, (_, t) => t).filter(t => late('a', t, ms)).length / 4_000;
    expect(share(10)).toBeLessThan(0.015);
    expect(share(170)).toBeCloseTo(0.5, 1);
});

test('the time runs from the packets of a tick to the last bytes of the player', () => {
    const seen: number[] = [];
    class FakePlayer {
        username = 'a'; userPath: number[] = []; opcalled = false; lastConnected = 0;
        client = { available: 9, lastRecvAt: 0 };
        decodeIn(): boolean { return true; }
        encodeOut(): void {}
    }
    holdLateWrites(FakePlayer.prototype, { currentTick: 1, simAnchorTick: 0 }, (_, __, ms) => { seen.push(ms!); return false; }, () => {});
    const player = new FakePlayer();
    player.decodeIn();
    player.encodeOut();
    player.client.lastRecvAt = performance.now() + 50;
    player.decodeIn();
    expect(seen[0]).toBe(0);
    expect(seen[1]).toBeCloseTo(50, -1);
});

test('the lockstep engine alone gets the late clicks', () => {
    const launch = (late: string | undefined, lockstep = true) =>
        engineCommand(lockstep ? { lockstep: { seed: 7 } } : {}, 8888, 'linux', undefined, false, undefined, undefined, undefined, late);
    expect(launch('1').cmd.join(' ')).toMatch(/--preload \S*late-clicks\.ts/);
    expect(launch('1').env).toMatchObject({ SIM_ENGINE_LATE_CLICKS: String(LIVE_LATE_SHARE) });
    expect(launch('live').env).toMatchObject({ SIM_ENGINE_LATE_CLICKS: 'live' });
    for (const off of [launch(undefined), launch('0'), launch('1', false)]) expect(off.cmd.join(' ')).not.toContain('late-clicks');
});

test('a probe takes the setting with a share', () => {
    const sets = (value: string) => parseHostedProbe(`--probe mine-zoo-iron --hydrate-run 12 --set SIM_LATE_CLICKS=${value}`).sets;
    expect(['0', '1', '0.04'].map(sets)).toEqual([['SIM_LATE_CLICKS=0'], ['SIM_LATE_CLICKS=1'], ['SIM_LATE_CLICKS=0.04']]);
    expect(() => sets('4')).toThrow('SIM_LATE_CLICKS');
});
