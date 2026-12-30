import { expect, test } from 'bun:test';
import { attachQuestPoints } from '../src/bot/monitors';

/** The lines that a session prints when the server shows these points on each tick. */
function play(points: readonly number[]): string[] {
    const varServ: number[] = [], lines: string[] = [];
    let onTick = () => {}, tick = 0;
    varServ[101] = points[0]!;
    attachQuestPoints({ name: 'Bot', client: { varServ }, tick: () => tick, onTick: (fn: () => void) => { onTick = fn; return () => {}; } } as unknown as Parameters<typeof attachQuestPoints>[0], line => lines.push(line));
    for (; tick < points.length; tick++) { varServ[101] = points[tick]!; onTick(); }
    return lines;
}

test('each change of the Quest Points prints its tick, and a login prints none', () => {
    expect(play([0, 0, 1, 1, 3])).toEqual(['QUEST_POINTS {"bot":"Bot","before":0,"qp":1,"tick":2}', 'QUEST_POINTS {"bot":"Bot","before":1,"qp":3,"tick":4}']);
    expect(play([0, 145, 145, 147])).toEqual(['QUEST_POINTS {"bot":"Bot","before":145,"qp":147,"tick":3}']);
    expect(play([147, 0, 147])).toEqual([]);
});
