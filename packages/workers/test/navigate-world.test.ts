import { expect, mock, test } from 'bun:test';

// mock.module replaces the walk module for every file in the process, so the cases run in their own child process.
if (process.env.NAVIGATE_WORLD_TEST !== '1') test('navigate cases run in an isolated process', () => {
    const child = Bun.spawnSync([process.execPath, 'test', import.meta.path, '--test-name-pattern', '^navigate:', '--timeout', '15000'],
        { env: { ...process.env, NAVIGATE_WORLD_TEST: '1' }, timeout: 60_000, stdout: 'pipe', stderr: 'pipe' });
    const out = child.stderr.toString();
    expect(out).toContain(' 0 fail');
    expect(out).not.toContain(' 0 pass');
    expect(child.exitCode).toBe(0);
});
else {
    type Call = { kind: 'walk' | 'goTo'; opts: any };
    const calls: Call[] = [];
    let onWalk: (opts: any) => { ok: boolean; detail?: string } = () => ({ ok: false, detail: 'no route' });
    const real = await import('../../core/src/walk');
    mock.module('../../core/src/walk', () => ({
        ...real,
        sessionWalker: async () => ({}),
        walkPath: async (_walker: unknown, _points: unknown, opts: any) => { calls.push({ kind: 'walk', opts }); return onWalk(opts); },
        goTo: async (_s: unknown, _world: unknown, _goal: unknown, _account: unknown, opts: any) => { calls.push({ kind: 'goTo', opts }); return { ok: false, detail: 'fake' }; },
    }));
    const realBot = await import('../../core/src/bot');
    mock.module('../../core/src/bot', () => ({ ...realBot, getWorld: async () => ({}), accountOf: () => ({}) }));
    const { navigateWorld, restockAtBank, rubTeleport } = await import('../src/shared/specialist-common');
    const { navigateWorld: libNavigateWorld } = await import('../../../scripts/fast-skills-lib');

    const session = (x: number, z: number): any => ({
        tick: () => 0,
        sdk: { getState: () => ({ player: { worldX: x, worldZ: z, level: 0 }, bank: { isOpen: false } }), getInventory: () => [] },
    });
    const reset = () => { calls.length = 0; onWalk = () => ({ ok: false, detail: 'no route' }); };

    test('navigate: a glory arrival on the last awaited tick counts and a missing arrival fails', async () => {
        for (const arrival of [20, 21]) {
            let tick = 0;
            const s = session(0, 0);
            s.tick = () => tick;
            s.onTick = (cb: () => void) => { queueMicrotask(() => { tick++; cb(); }); return () => {}; };
            s.sdk.getState = () => ({ player: { worldX: tick >= arrival ? 3105 : 3229, worldZ: 3251, level: 0 } });
            s.sdk.getInventory = () => [{ id: 1712, slot: 0 }];
            s.sdk.getDialog = () => null;
            s.direct = async () => {};
            const trip = rubTeleport(s, [1712], /draynor/i, p => p.worldX === 3105, () => false);
            if (arrival === 20) await trip;
            else await expect(trip).rejects.toThrow('rubTeleport failed');
            expect(tick).toBe(20);
        }
    });

    test('navigate: an abort during the short walk to a bank stops the restock before any long route', async () => {
        reset();
        const ac = new AbortController();
        onWalk = opts => { ac.abort(); return opts.signal?.aborted ? { ok: false, detail: 'stopped' } : { ok: false, detail: 'no route' }; };
        const got = await restockAtBank(session(3180, 3430), { x: 3185, z: 3436 }, 995, 10, new Set(), () => false, 300, ac.signal);
        expect(got).toBe(false);
        expect(calls.map(c => c.kind)).toEqual(['walk']);
        expect(calls[0]!.opts.signal).toBe(ac.signal);
    });

    test('navigate: an aborted signal sends no walk at all', async () => {
        reset();
        const ac = new AbortController();
        ac.abort();
        await navigateWorld(session(3180, 3430), 3185, 3436, 0, 250, ac.signal);
        expect(calls).toEqual([]);
    });

    test('navigate: the default path keeps its short-walk radius, walk cap and route options', async () => {
        reset();
        await expect(navigateWorld(session(3185 - 24, 3436), 3185, 3436, 0, 250)).rejects.toThrow('goTo failed to 3185,3436,0');
        expect(calls.map(c => [c.kind, c.kind === 'walk' ? c.opts.maxTicks : c.opts])).toEqual([
            ['walk', 120], ['goTo', { maxRetriesPerLeg: 1, legTimeoutTicks: 250, signal: undefined }]]);
        reset();
        await expect(navigateWorld(session(3185 - 25, 3436), 3185, 3436, 0, 250)).rejects.toThrow();
        expect(calls.map(c => c.kind)).toEqual(['goTo']);
        expect(libNavigateWorld).toBe(navigateWorld);
    });

    test('navigate: the bank restock keeps its 40-tile short walk, 180-tick walk cap and default route options', async () => {
        reset();
        await expect(restockAtBank(session(3185 - 40, 3436), { x: 3185, z: 3436 }, 995, 10, new Set(), () => false, 300))
            .rejects.toThrow('goTo failed to 3185,3436,0');
        expect(calls.map(c => [c.kind, c.kind === 'walk' ? c.opts.maxTicks : c.opts])).toEqual([['walk', 180], ['goTo', { signal: undefined }]]);
        reset();
        await expect(restockAtBank(session(3185 - 41, 3436), { x: 3185, z: 3436 }, 995, 10, new Set(), () => false, 300)).rejects.toThrow();
        expect(calls.map(c => c.kind)).toEqual(['goTo']);
    });
}
