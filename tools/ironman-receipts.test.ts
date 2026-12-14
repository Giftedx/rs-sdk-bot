import { expect, test } from 'bun:test';
import { LIVE_TICK_MS } from '../packages/core/src/websocket-proxy';
import { boardClocks, traceLength, verifyPractice } from './ironman-receipts';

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
