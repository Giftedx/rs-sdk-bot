import { expect, test } from 'bun:test';
import type { Session } from '../../core/src/inprocess';
import { openStrongholdGateSouth, strongholdGateLoc } from '../src/quest/sweep-travel';

const GATE = { id: 190, name: 'Gate', x: 2459, z: 3383, level: 0, options: ['Open'] };

// Server model of gnome_gate.rs2 from the north entrance: an accepted OPLOC moves the player
// 1 tile after 4 ticks and lands 3 tiles south after 6; the gate is gone for those ticks.
// The server drops an OPLOC for a loc that is not there or while the player is delayed.
function world(o: { openUntil?: number; dropFirst?: number; id?: number; never?: boolean }) {
    let tick = 0, player = { worldX: 2461, worldZ: 3385, level: 0 }, openUntil = o.openUntil ?? -1, accepted = -1, dropped = 0;
    const gate = { ...GATE, id: o.id ?? GATE.id };
    const clicks: any[] = [];
    const listeners = new Set<() => void>();
    const s = {
        sdk: { getState: () => ({ player, nearbyLocs: tick < openUntil ? [] : [gate], gameMessages: [] }) },
        tick: () => tick,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async (a: any) => {
            clicks.push({ ...a, tick });
            const there = tick >= openUntil && a.locId === gate.id && a.x === gate.x && a.z === gate.z;
            if (there && !o.never && dropped++ >= (o.dropFirst ?? 0)) { accepted = tick; openUntil = tick + 7; }
            return { success: true };
        },
    } as unknown as Session;
    const timer = setInterval(() => {
        tick++;
        if (accepted >= 0 && tick - accepted === 4) player = { ...player, worldZ: 3384 };
        if (accepted >= 0 && tick - accepted === 6) player = { ...player, worldZ: 3382 };
        for (const cb of listeners) cb();
    }, 1);
    return { s, clicks, stop: () => clearInterval(timer) };
}

test('the gate finder takes any named gate with Open inside the footprint', () => {
    expect(strongholdGateLoc(undefined)).toBeUndefined();
    expect(strongholdGateLoc([])).toBeNull();
    expect(strongholdGateLoc([{ ...GATE, x: 2458 }])).toBeNull();
    expect(strongholdGateLoc([{ ...GATE, options: [] }])).toBeNull();
    expect(strongholdGateLoc([{ id: 1, name: 'Tree', x: 2460, z: 3383, options: ['Open'] }, { ...GATE, id: 777, x: 2463, z: 3384 }])).toEqual({ id: 777, x: 2463, z: 3384 });
});

test('a gate another player has open is waited for, then opened once', async () => {
    const w = world({ openUntil: 4 });
    try {
        const r = await openStrongholdGateSouth(w.s);
        expect(r.ok).toBe(true);
        expect(w.clicks.map((c) => [c.locId, c.x, c.z, c.optionIndex])).toEqual([[190, 2459, 3383, 1]]);
        expect(w.clicks[0].tick).toBeGreaterThanOrEqual(4);
    } finally { w.stop(); }
});

test('a dropped click is sent again', async () => {
    const w = world({ dropFirst: 1 });
    try {
        expect((await openStrongholdGateSouth(w.s)).ok).toBe(true);
        expect(w.clicks).toHaveLength(2);
    } finally { w.stop(); }
});

test('the click names the gate variant seen at the gate position', async () => {
    const w = world({ id: 9190 });
    try {
        expect((await openStrongholdGateSouth(w.s)).ok).toBe(true);
        expect(w.clicks.map((c) => c.locId)).toEqual([9190]);
    } finally { w.stop(); }
});

test('a gate that never opens fails after the bounded tries with the evidence', async () => {
    const w = world({ never: true });
    try {
        const r = await openStrongholdGateSouth(w.s);
        expect(r.ok).toBe(false);
        expect(r.tries).toHaveLength(3);
        expect(w.clicks).toHaveLength(3);
        expect(JSON.parse(r.detail!)).toMatchObject({ tries: 3, messages: [] });
    } finally { w.stop(); }
});
