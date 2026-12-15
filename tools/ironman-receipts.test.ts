import { expect, test } from 'bun:test';
import { LIVE_TICK_MS } from '../packages/core/src/websocket-proxy';
import { xpForLevel } from '../packages/core/src/xp-curve';
import { boardClocks, scoreBoards, traceLength, verifyPractice } from './ironman-receipts';

test('trace numbering starts at one for each login, with a terminal newline', () => {
  const first = '[1,"idle","3094,3106","login",false,null,null]\n';
  const second = '[2,"move","3094,3107",null,false,null,"walkTo"]\r\n';
  expect(traceLength(first + second)).toBe(2);
  expect(traceLength(first)).toBe(1);
  for (const bad of ['', first.trim(), second, first + first, first.replace('idle', 'typo'), '[1,]\n', '[1,"xp"]\n']) {
    expect(() => traceLength(bad)).toThrow();
  }
});

test('Overall closes at the last enabled skill finish even if logout is later', () => {
  const levels = Array<number>(21).fill(12);
  levels[18] = levels[19] = 0;
  levels[20] = 30;
  const ms = levels.map(t => BigInt(t * LIVE_TICK_MS));
  const result = boardClocks(levels, ms, 37);
  expect(Object.keys(result.skills)).toHaveLength(19);
  expect(result.skills.Runecraft).toBe(30);
  expect(result.overall).toBe(30);
  expect(result.afterOverall).toBe(7);
  expect(() => boardClocks(levels, ms, 29)).toThrow();
  expect(() => boardClocks(levels, ms.slice(0, 20), 37)).toThrow();
  levels[0] = 0;
  expect(() => boardClocks(levels, ms, 37)).toThrow();
});

test('partial revisions and invalid seeds cannot select an artifact', () => {
  expect(() => verifyPractice('.', 'ab12', 7)).toThrow('invalid commit or seed');
  expect(() => verifyPractice('.', '1'.repeat(40), NaN)).toThrow('invalid commit or seed');
});

test('charge every open board through its finish tick, including a late quest across logins', () => {
  const levels = Array<number>(21).fill(7);
  levels[20] = 13;
  const boards = boardClocks(levels, levels.map(t => BigInt(t * LIVE_TICK_MS)), 31);
  const skills = Object.fromEntries(Object.keys(boards.skills).map(name => [name, xpForLevel(99)]));
  const first = { stage: 'skills', end: 15, checkpoint: 14, qp: 144, completedQuests: 67, skills };
  const last = { stage: 'handoff', end: 31, checkpoint: 28, qp: 145, completedQuests: 68, skills };
  const stamp = { before: 144, qp: 145, playtime: 21, playtimeMs: 21 * LIVE_TICK_MS };
  const score = 18 * 7 + 2 * 13 + 21;
  const exact = scoreBoards(boards, [first, { ...last, questClock: stamp }]);
  expect(exact.score).toBe(score);
  expect(exact.questPoints).toBe(21);
  expect(exact.scoreRange).toEqual([score, score]);
  expect(exact.stages[1]).toEqual({ stage: 'handoff', finishes: ['Quest Points'], ticks: 16, boardTicks: 6 });
  const old = scoreBoards(boards, [first, last]);
  expect(old.score).toBeNull();
  expect(old.questRange).toEqual([16, 28]);
  expect(old.scoreRange).toEqual([score - 5, score + 7]);
  expect(old.stages[1]!.boardTicks).toBeNull();
  for (const questClock of [null, { ...stamp, before: 145 }, { ...stamp, qp: 144 }, { ...stamp, playtimeMs: 0 },
    { ...stamp, playtime: 15, playtimeMs: 15 * LIVE_TICK_MS }, { ...stamp, playtime: 29, playtimeMs: 29 * LIVE_TICK_MS }]) {
    expect(() => scoreBoards(boards, [first, { ...last, questClock }])).toThrow(/QP/);
  }
  expect(() => scoreBoards(boards, [{ ...first, checkpoint: 12 }, last])).toThrow(/finish mismatch/);
  expect(() => scoreBoards(boards, [first, { ...last, completedQuests: 67 }])).toThrow(/quest count/);
});

test('a fresh login after max QP preserves the earlier finish and counts only remaining boards', () => {
  const levels = Array<number>(21).fill(7);
  levels[20] = 33;
  const boards = boardClocks(levels, levels.map(t => BigInt(t * LIVE_TICK_MS)), 40);
  const skills = Object.fromEntries(Object.keys(boards.skills).map(name => [name, xpForLevel(99)]));
  const quests = { qp: 145, completedQuests: 68 };
  const result = scoreBoards(boards, [
    { ...quests, stage: 'cannon', skills: { ...skills, Runecraft: 0 }, end: 27, checkpoint: 23,
      questClock: { before: 144, qp: 145, playtime: 21, playtimeMs: 21 * LIVE_TICK_MS } },
    { ...quests, stage: 'rc', skills, end: 40, checkpoint: 35, questClock: null },
  ]);
  expect(result.questPoints).toBe(21);
  expect(result.stages[1]).toEqual({ stage: 'rc', ticks: 13, finishes: ['Runecraft', 'Overall'], boardTicks: 12 });
  expect(result.score).toBe(18 * 7 + 2 * 33 + 21);
});
