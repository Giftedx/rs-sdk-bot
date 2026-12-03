import { expect, test } from 'bun:test';
import { configBlocks, scriptTriggers } from './game-data';

const npc = ['[rat]', 'name=Rat', 'hitpoints=2', '', '[giant_rat]', 'name=Giant rat', 'hitpoints=5'].join('\n');

test('a config block is found by debug name, by its name= line or by pack id', () => {
  const ids = new Map([[47, 'rat'], [86, 'giant_rat']]);
  expect(configBlocks(npc, 'rat', ids).map(b => [b.debug, b.id, b.lines])).toEqual([['rat', 47, ['name=Rat', 'hitpoints=2']]]);
  expect(configBlocks(npc, 'Giant rat', ids).map(b => b.debug)).toEqual(['giant_rat']);
  expect(configBlocks(npc, '86', ids).map(b => b.debug)).toEqual(['giant_rat']);
});

test('a matching trigger keeps its timing and state lines only', () => {
  const rs2 = ['[oplocu,_spinning_wheel]', 'if (x) {', 'inv_del(inv, wool, 1);', 'mes("x");', 'p_delay(2);', '[opnpc1,cook]', 'p_delay(5);'].join('\n');
  expect(scriptTriggers(rs2, /spinning/)).toEqual([{ header: '[oplocu,_spinning_wheel]', line: 1, body: [{ line: 3, text: 'inv_del(inv, wool, 1);' }, { line: 5, text: 'p_delay(2);' }] }]);
});
