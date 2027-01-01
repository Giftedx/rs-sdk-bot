import { test, expect } from 'bun:test';
import { isProtectedIronmanName } from '../src/ironman-accounts';
import { NAMES, pickName } from '../src/names';
import { RECYCLED_SPECIALISTS, RESERVED_ACCOUNTS, SECOND_NAMES, SPECIALIST_BOARDS, isActiveSpecialist, recordMargin, withSecondNames } from '../src/specialist-boards';
import { SPECIALIST_BOARDS as LAUNCH_BOARDS } from '../src/specialist-launch';

test('the launch gate reads the same specialist registry', () => {
    expect(LAUNCH_BOARDS).toBe(SPECIALIST_BOARDS);
});

test('each skill board has a specialist, and each specialist a name from the name lists', () => {
    const names = Object.values(NAMES).flat().map(n => n.toLowerCase());
    const boards = Object.values(SPECIALIST_BOARDS);
    expect(new Set(boards.map(b => b.name)).size).toBe(21);
    // One board has one category, whatever account plays it.
    expect(new Set(boards.map(b => `${b.name}:${b.category}`)).size).toBe(21);
    for (const account of Object.keys(SPECIALIST_BOARDS)) {
        expect(account).toBe(account.toLowerCase());
        expect(names).toContain(account);
        expect(isProtectedIronmanName(account)).toBe(false);
    }
});

test('the reserved list is the main account and every specialist that has never logged in', () => {
    expect([...RESERVED_ACCOUNTS].sort()).toEqual([
        'bigboner', 'bigswinger', 'castmyload', 'cutmyjewels', 'fullblooded',
        'grindmyherb', 'haggis', 'haggisagile', 'haggisbones', 'haggisbury', 'haggiscraft', 'haggiscrook', 'haggisfilch', 'haggisfire', 'haggisflame', 'haggisgems', 'haggisheist', 'haggisherb', 'haggisloot', 'haggismage', 'haggismaxed', 'haggismaxxed', 'haggisminer', 'haggisnick', 'haggispick', 'haggispinch', 'haggisprayer', 'haggisrunner', 'haggisslayer', 'haggisslays', 'haggissmith', 'haggisswag', 'haggisswipe', 'haggisthief', 'haggistimber', 'haggiswood',
        'morningwood', 'polevaulter', 'pouchstuffed', 'rocksolid',
        'saltysausage', 'steelrod', 'stickyfinger', 'tipmyshaft',
    ]);
    // A recycled specialist (it has logged in) keeps its board row but is a normal fleet account; retired clocks too.
    expect([...RECYCLED_SPECIALISTS].sort()).toEqual(['haggisattack', 'haggisdef', 'haggismagic', 'haggismelee', 'haggismining', 'haggisrange', 'haggisstr', 'hiltsdeep', 'lochnessrod', 'mineshafted', 'shaftshooter']);
    for (const name of [...RECYCLED_SPECIALISTS, 'justthetip', 'dipyourwick', 'nockandload', 'halfinch']) {
        expect(RESERVED_ACCOUNTS).not.toContain(name);
        expect(isActiveSpecialist(name)).toBe(false);
    }
    for (const name of RECYCLED_SPECIALISTS) expect(Object.hasOwn(SPECIALIST_BOARDS, name)).toBe(true);
    expect(isActiveSpecialist('RockSolid')).toBe(true);
    expect(SPECIALIST_BOARDS.stickyfinger).toEqual({ name: 'Thieving', category: 18 });
    expect(SPECIALIST_BOARDS.tipmyshaft).toEqual({ name: 'Fletching', category: 10 });
    expect(SPECIALIST_BOARDS.morningwood).toEqual({ name: 'Woodcutting', category: 9 });
    expect(SPECIALIST_BOARDS.haggisflame).toEqual({ name: 'Firemaking', category: 12 });
    expect(SPECIALIST_BOARDS.saltysausage).toEqual({ name: 'Cooking', category: 8 });
});

test('a second name has the board of the first one, and a name that the server takes', () => {
    for (const [second, first] of Object.entries(SECOND_NAMES)) {
        expect(second).toMatch(/^[a-z0-9]{1,12}$/);
        expect(SPECIALIST_BOARDS[second]).toEqual(SPECIALIST_BOARDS[first]!);
        expect(isActiveSpecialist(second)).toBe(true);
    }
    expect(() => withSecondNames([{ account: 'haggiswood' }], (row, account) => ({ ...row, account }))).toThrow('no row of');
});

test('an ordinary account never receives a specialist name', () => {
    const used = NAMES.combat.filter(n => !Object.hasOwn(SPECIALIST_BOARDS, n.toLowerCase()));
    expect(() => pickName('combat', used)).toThrow(/no names left/);
    expect(pickName('ranged', [])).not.toBe('Shaftshooter');
});

test('Prayer alone may start with a margin of 1 tick, and each other board needs 2 %', () => {
    expect(recordMargin('Prayer', 1149)).toBe(1);
    for (const { name } of Object.values(SPECIALIST_BOARDS)) if (name !== 'Prayer') expect([name, recordMargin(name, 1149)]).toEqual([name, 23]);
});
