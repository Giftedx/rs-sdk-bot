import { expect, test } from 'bun:test';
import { CONTACT_STILL_TICKS, contactDialogFresh, NPC_SHOW_TILES, npcMayShow, waitNpcContact } from './quest-lib';

// A player path, one tile a tick, then still; the dialog opens at tick `dialogAt` (never when undefined).
function run(path: string[], dialogAt?: number) {
    let t = 0;
    const d = {
        at: () => path[Math.min(t, path.length - 1)]!,
        reached: () => dialogAt !== undefined && t >= dialogAt,
        tick: async () => { t++; },
    };
    return { d, ticks: () => t };
}

// Route chain 50291468678 seed 7, dig-site t14855-14875: the walk to a student ended at 3349,3411, the student had
// walked on, and the talk waited out its 20 ticks before the resend.
test('a walk that ends with no dialog ends the wait after the still ticks, not at the timeout', async () => {
    const { d, ticks } = run(['3359,3400', '3357,3401', '3355,3401', '3353,3401', '3349,3411']);
    expect(await waitNpcContact(d, 20)).toBe(false);
    expect(ticks()).toBe(4 + CONTACT_STILL_TICKS);
});

test('the dialog ends the wait at once', async () => {
    const { d, ticks } = run(['a', 'b', 'c', 'd'], 5);
    expect(await waitNpcContact(d, 20)).toBe(true);
    expect(ticks()).toBe(5);
});

test('an NPC next to the player gets the still ticks for its dialog', async () => {
    const { d, ticks } = run(['x'], 2);
    expect(await waitNpcContact(d, 20)).toBe(true);
    expect(ticks()).toBe(2);
});

test('the timeout still bounds a player that keeps moving', async () => {
    const { d, ticks } = run(Array.from({ length: 40 }, (_, i) => String(i)));
    expect(await waitNpcContact(d, 20)).toBe(false);
    expect(ticks()).toBe(20);
});

// bench extra:dig-sweep-kharid-opal-kit seed 9 (run 50295585498): findNpc waited 3 ticks for the workman 51 tiles off,
// for student 2 76 tiles off and for the expert 84 tiles off, then walked.
test('a far NPC gets no wait before the walk; a near one or one with no known spot does', () => {
    expect(npcMayShow([51, 60])).toBe(false);
    expect(npcMayShow([84])).toBe(false);
    expect(npcMayShow([76, NPC_SHOW_TILES])).toBe(true);
    expect(npcMayShow([3])).toBe(true);
    expect(npcMayShow([])).toBe(true);
});

// Qual #15 s7 t=142298 & t=142304 (Dig Site student 1 -> student 3 -> student 2 sample handoffs):
// when a previous NPC's dialog is still open on startTick, waitNpcContact must not return synchronously on that stale
// page and fire a refused ResumePauseButton behind MoveClick+OpNpcU on the same tick.
test('contactDialogFresh rejects stale open dialog on startTick and accepts fresh dialog after close or page change', () => {
    expect(contactDialogFresh({
        hadDialog: true, dialogOpen: true, tick: 100, startTick: 100,
        sawClosed: false, textSeq: 5, seqBefore: 5, sig: 'p1|chat|old', sigBefore: 'p1|chat|old',
    })).toBe(false);
    expect(contactDialogFresh({
        hadDialog: true, dialogOpen: true, tick: 101, startTick: 100,
        sawClosed: false, textSeq: 5, seqBefore: 5, sig: 'p1|chat|old', sigBefore: 'p1|chat|old',
    })).toBe(false);
    expect(contactDialogFresh({
        hadDialog: true, dialogOpen: true, tick: 101, startTick: 100,
        sawClosed: true, textSeq: 5, seqBefore: 5, sig: 'p1|chat|old', sigBefore: 'p1|chat|old',
    })).toBe(true);
    expect(contactDialogFresh({
        hadDialog: true, dialogOpen: true, tick: 101, startTick: 100,
        sawClosed: false, textSeq: 6, seqBefore: 5, sig: 'p1|chat|old', sigBefore: 'p1|chat|old',
    })).toBe(true);
    expect(contactDialogFresh({
        hadDialog: true, dialogOpen: true, tick: 101, startTick: 100,
        sawClosed: false, textSeq: 5, seqBefore: 5, sig: 'p2|chat|new', sigBefore: 'p1|chat|old',
    })).toBe(true);
    expect(contactDialogFresh({
        hadDialog: false, dialogOpen: true, tick: 100, startTick: 100,
        sawClosed: true, textSeq: 5, seqBefore: 5, sig: 'p1|chat|new', sigBefore: '',
    })).toBe(true);
});
