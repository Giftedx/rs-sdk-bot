import { expect, test } from 'bun:test';
import { Refusal } from '../src/known-name';
import { entryLines } from '../src/word-search';

const entries = [
    { name: 'extra:shilo-boat-fishing', more: 'scripts/aio-skiller.ts fishing staged fly' },
    { name: 'skiller:fishing:shark', more: 'scripts/aio-skiller.ts fishing shark' },
    { name: 'quester:quest:zombiequeen', more: 'scripts/generated/quest-zombiequeen.ts Shilo Village' },
];
const lines = (...words: string[]) => entryLines('case', entries, words, 'run <key>');

test('an entry needs every word, case does not count, and the entries with the words in their name come first', () => {
    expect(lines('SHILO')).toEqual([
        '1 of 3 cases with SHILO in the name. Run one: run <key>',
        'extra:shilo-boat-fishing  scripts/aio-skiller.ts fishing staged fly',
        '1 more with SHILO in the rest of the line:',
        'quester:quest:zombiequeen  scripts/generated/quest-zombiequeen.ts Shilo Village',
    ]);
    expect(lines('shilo', 'fishing').slice(1)).toEqual(['extra:shilo-boat-fishing  scripts/aio-skiller.ts fishing staged fly']);
    expect(lines('village')).toEqual(['0 of 3 cases with village in the name. Run one: run <key>', '1 with village in the rest of the line:', 'quester:quest:zombiequeen  scripts/generated/quest-zombiequeen.ts Shilo Village']);
    expect(lines()).toHaveLength(4);
});

test('words that no entry holds and a wrong pattern are refused, and a long line is cut', () => {
    expect(() => lines('fishing', 'shlo')).toThrow(new Refusal('no case has fishing shlo. The nearest: skiller:fishing:shark, extra:shilo-boat-fishing'));
    expect(() => lines('(')).toThrow(Refusal);
    const [, line] = entryLines('case', [{ name: 'a', more: 'x'.repeat(500) }], [], 'run <key>');
    expect(line).toHaveLength(200);
    expect(line).toEndWith(' ...');
});
