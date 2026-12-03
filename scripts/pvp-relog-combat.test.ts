import { expect, test } from 'bun:test';
import { componentId } from '../packages/core/src/logout';
import { RANGED_ARMOUR_TIERS, boostPotionsForSkill, companionTankArgs, connectWithRetry, parsePvpSkill, rankTanksForSwing, selectMeleeWeapon, selectRangedKit, styleComponentFor } from './pvp-relog-combat';

test('companionTankArgs reads the tank role in both argument orders', () => {
    expect(companionTankArgs(['--companion-tank', 'Shaftsinker', 'bigswinger', '0', '6000'])).toEqual(['Shaftsinker', 'bigswinger', '0', '6000']);
    expect(companionTankArgs(['Shaftsinker', '--companion-tank', 'bigswinger', '0', '6000'])).toEqual(['Shaftsinker', 'bigswinger', '0', '6000']);
    expect(companionTankArgs(['Shaftsinker', 'strength', '6000'])).toBeNull();
    expect(companionTankArgs([])).toBeNull();
});

test('parsePvpSkill normalizes supported combat skills', () => {
    expect(parsePvpSkill('atk')).toBe('Attack');
    expect(parsePvpSkill('Strength')).toBe('Strength');
    expect(parsePvpSkill('def')).toBe('Defence');
    expect(parsePvpSkill('ranged')).toBe('Ranged');
    expect(() => parsePvpSkill('magic')).toThrow(/unknown skill/);
});

test('selectRangedKit respects bow and arrow tier locks', () => {
    const allHeld = new Set([841, 843, 849, 853, 857, 861, 882, 884, 886, 888, 890, 892]);
    expect(selectRangedKit(1, allHeld).bow?.id).toBe(841);
    expect(selectRangedKit(1, allHeld).arrow?.id).toBe(884);
    expect(selectRangedKit(20, allHeld).bow?.id).toBe(849);
    expect(selectRangedKit(20, allHeld).arrow?.id).toBe(888);
    expect(selectRangedKit(40, allHeld).bow?.id).toBe(857);
    expect(selectRangedKit(40, allHeld).arrow?.id).toBe(892);
    expect(selectRangedKit(50, allHeld).bow?.id).toBe(861);
    expect(selectRangedKit(50, allHeld).arrow?.id).toBe(892);
});

test('selectMeleeWeapon chooses highest usable 2h sword for attack level', () => {
    const held = new Set([1309, 1311, 1313, 1315, 1317, 1319]);
    expect(selectMeleeWeapon(1, held)?.id).toBe(1309);
    expect(selectMeleeWeapon(5, held)?.id).toBe(1311);
    expect(selectMeleeWeapon(20, held)?.id).toBe(1315);
    expect(selectMeleeWeapon(39, held)?.id).toBe(1317);
    expect(selectMeleeWeapon(40, held)?.id).toBe(1319);
});

test('styleComponentFor avoids clicks on default style 0 and selects heavysword styles for str/def', () => {
    expect(styleComponentFor('Attack', 1319)).toBeNull();
    expect(styleComponentFor('Ranged', 861)).toBeNull();
    expect(styleComponentFor('Strength', 1319)).toBe(componentId('combat_heavysword:heavy1'));
    expect(styleComponentFor('Defence', 1319)).toBe(componentId('combat_heavysword:heavy3'));
});

test('RANGED_ARMOUR_TIERS avoids clue-rare items and uses obtainable coif and leather boots', () => {
    const ids = new Set(RANGED_ARMOUR_TIERS.flatMap(g => g.items.map(i => i.id)));
    expect(ids.has(2581)).toBe(false);
    expect(ids.has(2577)).toBe(false);
    expect(ids.has(1169)).toBe(true);
    expect(ids.has(1061)).toBe(true);
});

test('rankTanksForSwing round-robins healthy keep tanks and skips dead or banking tanks', () => {
    const localState = new Map([
        ['t1', { hp: 85, banking: false }],
        ['t2', { hp: 30, banking: false }],
        ['t3', { hp: 99, banking: true }],
        ['t4', { hp: 92, banking: false }],
    ]);
    const players = [
        { index: 1, name: 't1', x: 3155, z: 3924 },
        { index: 2, name: 't2', x: 3154, z: 3923 },
        { index: 3, name: 't3', x: 3155, z: 3924 },
        { index: 4, name: 't4', x: 3154, z: 3923 },
    ];
    const lastHit = new Map([['t1', 5], ['t4', 2]]);
    const ranked = rankTanksForSwing(players, ['t1', 't2', 't3', 't4'], { x: 3154, z: 3924 }, lastHit, localState);
    expect(ranked.map(p => p.name)).toEqual(['t4', 't1']);
});

test('connectWithRetry retries transient already-logged-in errors and aborts on non-transient errors', async () => {
    let tries = 0;
    let waits = 0;
    const ok = await connectWithRetry(
        async () => {
            tries++;
            if (tries < 3) throw Error('LoginError: Account already logged in');
            return 'session';
        },
        async () => { waits++; },
        () => false,
    );
    expect(ok).toBe('session');
    expect(tries).toBe(3);
    expect(waits).toBe(2);

    let fatalWaits = 0;
    await expect(connectWithRetry(
        async () => { throw Error('Invalid credentials'); },
        async () => { fatalWaits++; },
        () => false,
    )).rejects.toThrow(/Invalid credentials/);
    expect(fatalWaits).toBe(0);
});

test('boostPotionsForSkill boosts Attack+Strength for Defence training (never Super defence)', () => {
    expect(boostPotionsForSkill('Defence').map(x => x.skill)).toEqual(['Attack', 'Strength']);
    expect(boostPotionsForSkill('Attack').map(x => x.skill)).toEqual(['Attack', 'Strength']);
    expect(boostPotionsForSkill('Strength').map(x => x.skill)).toEqual(['Attack', 'Strength']);
    expect(boostPotionsForSkill('Ranged').map(x => x.skill)).toEqual(['Ranged']);
});
