import { expect, test } from 'bun:test';
import { nearestNames, oneName, Refusal, toolArgs, unknownName } from '../src/known-name';

const accounts = ['DeadHaggis', 'HaggisNew', 'NotHaggis'];
const rows = ['cooks-assistant', 'waterfall', 'smith-superheat-shop-99', 'fletch-willow', 'fm-willows', 'fletch-banked-willows', 'qp-early-xp', 'qp-early-late', 'holy-grail', 'rune-axe', 'imp-catcher', 'pray-finish', 'arrows-own'];

test('the nearest names share the most letter pairs with the typed name, and the shorter name comes first', () => {
    expect(nearestNames('willows', rows).slice(0, 3)).toEqual(['fm-willows', 'fletch-banked-willows', 'fletch-willow']);
    expect(nearestNames('superheat shop', rows)[0]).toBe('smith-superheat-shop-99');
    expect(nearestNames('qp-erly-xp', rows)[0]).toBe('qp-early-xp');
    expect(nearestNames('zzz', rows)).toEqual([]);
});

test('a refusal names all names when they are few, and else the nearest five', () => {
    expect(unknownName('account', 'HagisNew', accounts)).toBe('No account has the name HagisNew. Known: HaggisNew, NotHaggis, DeadHaggis');
    expect(unknownName('row', 'willows', rows)).toStartWith('No row has the name willows. The nearest: fm-willows, fletch-banked-willows, fletch-willow, ');
    expect(unknownName('row', 'willows', rows).split(', ')).toHaveLength(5);
    expect([unknownName('case', 'zzz', rows), unknownName('case', 'x', [])]).toEqual(['No case has the name zzz. The nearest: none', 'No case has the name x. Known: none']);
});

test('one name comes back as the list writes it; an unknown name and two names are refused', () => {
    expect(oneName('account', ['haggisnew', 'HaggisNew'], accounts)).toBe('HaggisNew');
    expect(oneName('account', [], accounts)).toBeUndefined();
    expect(() => oneName('account', ['Nobody'], accounts)).toThrow(Refusal);
    expect(() => oneName('account', ['HaggisNew', 'NotHaggis'], accounts)).toThrow('Give one account, not 2: HaggisNew, NotHaggis');
});

test('the command line of a tool takes its own flags only', () => {
    const flags = { values: ['--account', '--trace'], switches: ['--lost', '--help'] };
    const args = toolArgs(flags, ['HaggisNew', '--trace', 'a', '--trace=b c', '--lost', '-h']);
    expect([args.names, args.value('--trace'), args.list('--trace'), args.value('--account'), args.has('--lost'), args.has('--help'), args.has('--account')]).toEqual([['HaggisNew'], 'a', ['a', 'b c'], undefined, true, true, false]);
    expect(() => toolArgs(flags, ['--acount', 'HaggisNew'])).toThrow('No flag has the name --acount. Known: --account, ');
    for (const cut of [['--account'], ['--account', '--lost'], ['--account=']]) expect(() => toolArgs(flags, cut)).toThrow('--account needs a value');
    expect(() => toolArgs(flags, ['--lost=1'])).toThrow(Refusal);
});
