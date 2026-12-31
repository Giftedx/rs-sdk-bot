import { test, expect } from 'bun:test';
import { isProtectedIronmanName } from '../src/ironman-accounts';
import { NAMES, pickName } from '../src/names';
import { RECYCLED_SPECIALISTS, RESERVED_ACCOUNTS, SPECIALIST_BOARDS, isActiveSpecialist } from '../src/specialist-boards';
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
        'grindmyherb', 'haggis', 'haggisagile', 'haggiscraft', 'haggisfire', 'haggisflame', 'haggisherb', 'haggismage', 'haggismaxed', 'haggisminer', 'haggisslayer', 'haggissmith', 'haggiswood',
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

test('an ordinary account never receives a specialist name', () => {
    const used = NAMES.combat.filter(n => !Object.hasOwn(SPECIALIST_BOARDS, n.toLowerCase()));
    expect(() => pickName('combat', used)).toThrow(/no names left/);
    expect(pickName('ranged', [])).not.toBe('Shaftshooter');
});
