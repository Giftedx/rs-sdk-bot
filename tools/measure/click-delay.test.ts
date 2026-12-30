import { expect, test } from 'bun:test';
import { clickDelays, DELAY_CAP, lateTicks, summarizeDelays } from './click-delay';

const s = (t: number, ...keys: string[]) => ({ k: 's', t, d: Object.fromEntries(['tick', ...keys].map(k => [k, 1])) });
const a = (t: number, type: string) => ({ k: 'a', t, i: t, a: { type } });

test('a click that shows on the next tick has delay 1; one a tick later has delay 2', () => {
    const rows = [s(1), a(1, 'bankDeposit'), s(2, 'inventory'), s(3), a(3, 'dropItem'), s(4), s(5, 'inventory')];
    expect(clickDelays(rows).map(d => [d.type, d.delay])).toEqual([['bankDeposit', 1], ['dropItem', 2]]);
});

test('a click whose key also changed on its send tick is skipped, and other click types are ignored', () => {
    const rows = [s(1, 'inventory'), a(1, 'bankWithdraw'), a(1, 'walkTo'), s(2, 'inventory')];
    expect(clickDelays(rows)).toEqual([]);
});

test('a prayer toggle counts only when it is alone in its tick', () => {
    const rows = [s(1), a(1, 'togglePrayer'), a(1, 'togglePrayer'), s(2), a(2, 'togglePrayer'), s(3, 'prayers')];
    expect(clickDelays(rows).map(d => [d.sent, d.delay])).toEqual([[2, 1]]);
});

test('a click with no change in the cap window is lost; the summary counts late ticks above 1', () => {
    const rows = [s(1), a(1, 'useInventoryItem'), ...Array.from({ length: DELAY_CAP }, (_, i) => s(2 + i)), a(20, 'bankDeposit'), s(21), s(22), s(23, 'inventory')];
    const ds = clickDelays(rows);
    expect(ds.map(d => d.delay)).toEqual([null, 3]);
    expect(summarizeDelays(ds)).toEqual({ clicks: 2, onTime: 0, late: 1, lost: 1, lateTicks: 2, histogram: { [`>${DELAY_CAP}`]: 1, '3': 1 } });
});

const at = (t: number, x: number) => ({ k: 's', t, d: { tick: 1, player: { worldX: x, worldZ: 1 } } });

test('a late tick is one tick, whatever number of its clicks show it', () => {
    const rows = [s(1), s(2), a(2, 'bankDeposit'), a(2, 'togglePrayer'), s(3), s(4, 'inventory', 'prayers'), s(5), s(6), a(6, 'dropItem'), s(7, 'inventory')];
    expect(lateTicks(rows)).toEqual({ onTime: 1, late: 1, later: 0, ticks: [2] });
});

test('a toggle that the bot sent again before the effect says nothing about the line', () => {
    const rows = [s(1), s(2), a(2, 'togglePrayer'), s(3), a(3, 'togglePrayer'), s(4, 'prayers')];
    expect(lateTicks(rows)).toEqual({ onTime: 0, late: 0, later: 0, ticks: [] });
});

test('a walk counts from a stand, by the first step', () => {
    const stand = [at(1, 5), at(2, 5), at(3, 5), at(4, 5)];
    expect(lateTicks([...stand, a(4, 'walkTo'), at(5, 6)])).toMatchObject({ onTime: 1, late: 0 });
    expect(lateTicks([...stand, a(4, 'walkTo'), at(5, 5), at(6, 6)])).toMatchObject({ onTime: 0, late: 1 });
    expect(lateTicks([at(1, 5), at(2, 5), at(3, 6), a(3, 'walkTo'), at(4, 7)])).toMatchObject({ onTime: 0, late: 0 });
});
