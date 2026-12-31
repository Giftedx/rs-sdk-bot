import { expect, test } from 'bun:test';
import { tombShield, tombStep, TOMB_WAIT_TICKS, type TombTile } from '../src/quest/tomb-shield';

const steps = (me: TombTile) => (t: TombTile) => Math.max(Math.abs(t.x - me.x), Math.abs(t.z - me.z));
const me = { x: 2543, z: 9826 }, ahead = [{ x: 2543, z: 9824 }, { x: 2543, z: 9822 }, { x: 2543, z: 9820 }];
const seen = (o: Partial<Parameters<typeof tombStep>[0]>) => tombStep({ me, giants: [{ x: 2542, z: 9819 }], others: [], sinceBlow: 99, ...o }, ahead, steps(me));

test('the walk in the tomb goes to a skeleton before it passes a guardian, and waits there for the blow', () => {
    expect(seen({ others: [{ x: 2546, z: 9827 }] })).toEqual({ x: 2545, z: 9827 });
    expect(seen({ others: [{ x: 2544, z: 9827 }] })).toBe('hold');
    // The blow keeps the guardian off for the ticks of the look.
    expect(seen({ others: [{ x: 2544, z: 9827 }], sinceBlow: 0 })).toBe('go');
    expect(seen({ others: [{ x: 2544, z: 9827 }], sinceBlow: 4 })).toBe('hold');
});

test('the walk in the tomb waits with no skeleton near, and goes on when no guardian is on the way or one can hunt already', () => {
    expect(seen({})).toBe('hold');
    expect(seen({ others: [{ x: 2553, z: 9826 }] })).toBe('hold');
    expect(seen({ others: [{ x: 2544, z: 9827 }], giants: [{ x: 2536, z: 9819 }] })).toBe('go');
    expect(seen({ others: [{ x: 2544, z: 9827 }], giants: [{ x: 2542, z: 9824 }] })).toBe('go');
    // A skeleton whose side tiles are in the reach of the guardian does not help.
    expect(seen({ others: [{ x: 2543, z: 9820 }] })).toBe('hold');
});

/** A corridor with a guardian that never leaves the way, and a skeleton beside the start that never strikes. */
function tomb() {
    let tick = 100, goal: TombTile | null = null;
    const at = { x: 2553, z: 9844 };
    const listeners = new Set<() => void>();
    const step = () => {
        if (!listeners.size) return;
        tick++;
        for (let k = 0; k < 2 && goal; k++) { at.x += Math.sign(goal.x - at.x); at.z += Math.sign(goal.z - at.z); }
        for (const f of [...listeners]) f();
    };
    const line = (from: TombTile, to: TombTile) => { const out: TombTile[] = []; for (let { x, z } = from; x !== to.x || z !== to.z;) out.push({ x: x += Math.sign(to.x - x), z: z += Math.sign(to.z - z) }); return out; };
    const s: any = {
        tick: () => tick,
        sdk: { getState: () => ({ tick, player: { worldX: at.x, worldZ: at.z, level: 0 }, combatEvents: [], nearbyNpcs: [{ id: 1681, x: 2549, z: 9844 }, { id: 92, x: 2554, z: 9844 }] }) },
        direct: async (a: any) => { if (a.x === at.x && a.z === at.z) goal = null; else goal = { x: a.x, z: a.z }; return { success: true }; },
        onTick: (f: () => void) => { listeners.add(f); setTimeout(step, 0); return () => listeners.delete(f); },
    };
    return { s, at, line, ticks: () => tick - 100 };
}

test('one visit waits no more than its bound, and then walks on', async () => {
    const t = tomb(), shield = await tombShield(t.s, () => false, t.line);
    await shield.walk({ x: 2531, z: 9844 });
    expect(shield.waited()).toBe(TOMB_WAIT_TICKS);
    // The bound is spent, so the plain walk of the caller takes over from the same tile.
    expect(t.ticks()).toBe(TOMB_WAIT_TICKS);
    expect(t.at.x).toBe(2553);
    const before = t.ticks();
    await shield.walk({ x: 2531, z: 9844 });
    expect(t.ticks()).toBe(before);
});

test('the walk stops at once on a stop, and for a goal with no path', async () => {
    const stopped = tomb(), shield = await tombShield(stopped.s, () => true, stopped.line);
    await shield.walk({ x: 2531, z: 9844 });
    const lost = tomb(), none = await tombShield(lost.s, () => false, () => null);
    await none.walk({ x: 2531, z: 9844 });
    expect([stopped.ticks(), lost.ticks()]).toEqual([0, 0]);
});
