import { expect, test } from 'bun:test';
import { fightCount } from './quest-vampire';

const STAKE = 1549;
/** The Count with `hits` blows to live. `boxAt`: ticks after the stake at which a chat box opens. The quest ends in a queue
 *  three ticks after the stake, and the server runs no queue while a box is open (Player.ts canAccess). */
function crypt(hits: number, boxAt?: number) {
    let tick = 0, left = hits, stakedAt = -1, box = false, over = false, engaged = false;
    const sent: string[] = [];
    const q = {
        s: { direct: async (a: { type: string }) => { sent.push(a.type); if (a.type === 'closeModal') box = false; return { success: true }; } },
        attack: async () => { sent.push('interactNpc'); engaged = true; return { success: true }; },
        guard: async () => {}, opLoc: async () => { sent.push('coffin'); }, dialogOpen: () => box,
        npc: () => (stakedAt < 0 ? { index: 4 } : undefined), engaged: () => engaged, has: (id: number) => id === STAKE && stakedAt < 0,
        waitTicks: async () => {
            tick++;
            if (stakedAt < 0 && engaged && --left === 0) stakedAt = tick;
            if (stakedAt >= 0 && boxAt !== undefined && tick === stakedAt + boxAt) box = true;
            if (stakedAt >= 0 && tick >= stakedAt + 3 && !box) over = true;
        },
    };
    return { q: q as unknown as Parameters<typeof fightCount>[0], sent, done: () => over, ticks: () => tick };
}

test('the quest ends three ticks after the stake with one attack click', async () => {
    const c = crypt(5);
    await fightCount(c.q, c.done);
    expect([c.done(), c.ticks(), c.sent]).toEqual([true, 8, ['interactNpc']]);
});

test('a chat box that opens after the last blow is closed, so the quest still ends', async () => {
    for (const at of [0, 1, 2, 3]) {
        const c = crypt(5, at);
        await fightCount(c.q, c.done);
        expect([at, c.done(), c.sent]).toEqual([at, true, ['interactNpc', 'closeModal']]);
        expect(c.ticks()).toBeLessThanOrEqual(9);
    }
});
