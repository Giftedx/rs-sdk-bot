import { expect, test } from 'bun:test';
import type { Session } from '../../core/src/inprocess';
import { spinQuestWool } from '../src/gather/foraging';

// A wheel with the engine's single-use rules. The server handles a packet on the next tick, closes before uses. A use
// spins one ball at once and holds the player (p_delay(2)): the next use is accepted three ticks later. A use inside
// the hold, or under an open level-up box, does nothing.
function spinningWheel({ loseOutput = false, levelUpAfter = [] as number[] } = {}) {
    const wheel = { id: 2644, x: 3209, z: 3213 };
    let wool = 3;
    let balls = 2;
    let tick = 0;
    let lastSpin = -Infinity;
    let levelUp = false;
    let spun = 0;
    let closeQueued = false;
    let useQueued = false;
    const uses: { tick: number; spun: boolean }[] = [];
    const closes: number[] = [];
    const serve = () => {
        if (closeQueued) {
            closeQueued = false;
            levelUp = false;
            closes.push(tick);
        }
        if (!useQueued) return;
        useQueued = false;
        const ok = !levelUp && tick >= lastSpin + 3 && wool > 0;
        uses.push({ tick, spun: ok });
        if (!ok) return;
        wool--;
        if (!loseOutput) balls++;
        spun++;
        lastSpin = tick;
        if (levelUpAfter.includes(spun)) levelUp = true;
    };

    const session = {
        tick: () => tick,
        onTick(callback: () => void) {
            let active = true;
            const step = () => {
                if (!active) return;
                tick++;
                serve();
                callback();
                queueMicrotask(step);
            };
            queueMicrotask(step);
            return () => { active = false; };
        },
        sdk: {
            findNearbyLoc: () => wheel,
            getState: () => ({ inventory: [
                ...Array.from({ length: wool }, (_, i) => ({ name: 'Wool', count: 1, slot: i })),
                ...Array.from({ length: balls }, (_, i) => ({ name: 'Ball of wool', count: 1, slot: 20 + i })),
            ] }),
            getDialog: () => levelUp ? { isOpen: true, options: [{ index: 9, text: 'Click here to continue' }] } : null,
            async sendUseItemOnLoc(slot: number, x: number, z: number, id: number) {
                expect([x, z, id]).toEqual([wheel.x, wheel.z, wheel.id]);
                expect(slot).toBeLessThan(wool);
                useQueued = true;
                return { success: true };
            },
            async sendCloseModal() {
                expect(levelUp).toBe(true);
                closeQueued = true;
                return { success: true };
            },
        },
    } as unknown as Session;
    return { session, uses, closes, supplies: () => ({ wool, balls }) };
}

test('quest wool spins one ball every three ticks and counts only the new balls', async () => {
    const f = spinningWheel();
    expect(await spinQuestWool(f.session, () => false)).toBe(3);
    expect(f.supplies()).toEqual({ wool: 0, balls: 5 });
    expect(f.uses.filter(u => !u.spun)).toEqual([]);
    const spunAt = f.uses.filter(u => u.spun).map(u => u.tick);
    expect(spunAt[1]! - spunAt[0]!).toBe(3);
    expect(spunAt[2]! - spunAt[1]!).toBe(3);
});

test('quest wool rejects a debit without matching balls', async () => {
    const f = spinningWheel({ loseOutput: true });
    await expect(spinQuestWool(f.session, () => false)).rejects.toThrow('wool conversion unobserved');
});

test('a level-up box is closed in the same tick as the next use', async () => {
    const f = spinningWheel({ levelUpAfter: [1, 2] });
    expect(await spinQuestWool(f.session, () => false)).toBe(3);
    const spunAt = f.uses.filter(u => u.spun).map(u => u.tick);
    expect(f.uses.filter(u => !u.spun)).toEqual([]);
    expect(f.closes).toEqual([spunAt[1], spunAt[2]]);
    expect(spunAt[2]! - spunAt[0]!).toBe(6);
});
