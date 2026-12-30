import { expect, test } from 'bun:test';
import { applyOpenBoardStyle, openBoardFocus, openBoardStyle } from '../src/open-board-style';

const sword = (currentStyle: number) => ({
    known: true,
    currentStyle,
    styles: [
        { index: 0, trainsSkills: ['Attack'] },
        { index: 1, trainsSkills: ['Strength'] },
        { index: 2, trainsSkills: ['Attack', 'Strength', 'Defence'] },
        { index: 3, trainsSkills: ['Defence'] },
    ],
});
const levels = (l: Record<string, number>) => (skill: string) => l[skill] ?? 1;

test('Accurate after Attack 99 switches to the open melee board with the lowest level', () => {
    expect(openBoardStyle(sword(0), levels({ Attack: 99, Strength: 90, Defence: 70 }))).toBe(3);
    expect(openBoardStyle(sword(0), levels({ Attack: 99, Strength: 80, Defence: 99 }))).toBe(1);
});

test('a style that trains an open board stays', () => {
    expect(openBoardStyle(sword(1), levels({ Attack: 99, Strength: 90, Defence: 70 }))).toBeUndefined();
    expect(openBoardStyle(sword(2), levels({ Attack: 99, Strength: 99, Defence: 70 }))).toBeUndefined();
});

test('Slayer concentrates controlled XP on the last melee board only if a dedicated style exists', () => {
    const defence = levels({ Attack: 99, Strength: 99, Defence: 90 });
    expect(openBoardStyle(sword(2), defence, 'focus-last-melee')).toBe(3);
    expect(openBoardStyle(sword(3), defence, 'focus-last-melee')).toBeUndefined();
    expect(openBoardStyle(sword(2), levels({ Attack: 99, Strength: 90, Defence: 90 }), 'focus-last-melee')).toBeUndefined();
    expect(openBoardStyle(sword(2), levels({ Attack: 99, Strength: 99, Defence: 99 }), 'focus-last-melee')).toBeUndefined();
    const noStrength = { ...sword(2), styles: sword(2).styles.filter(s => s.index !== 1) };
    expect(openBoardStyle(noStrength, levels({ Attack: 99, Strength: 80, Defence: 99 }), 'focus-last-melee')).toBeUndefined();
});

test('no open melee board, or an unknown tab, keeps the style', () => {
    expect(openBoardStyle(sword(0), levels({ Attack: 99, Strength: 99, Defence: 99, Hitpoints: 80 }))).toBeUndefined();
    expect(openBoardStyle({ ...sword(0), known: false }, levels({ Attack: 99 }))).toBeUndefined();
    expect(openBoardStyle(undefined, levels({}))).toBeUndefined();
});

test('applyOpenBoardStyle sends the style once and reports it', async () => {
    const sent: number[] = [];
    const sdk = {
        getState: () => ({ combatStyle: sword(0) }),
        getSkill: (n: string) => ({ baseLevel: ({ Attack: 99, Strength: 99, Defence: 60 } as Record<string, number>)[n] ?? 1 }),
        sendSetCombatStyle: async (i: number) => void sent.push(i),
    };
    expect(await applyOpenBoardStyle(sdk, 'test')).toBe(3);
    expect(sent).toEqual([3]);
});

const bow = (currentStyle: number) => ({
    known: true,
    currentStyle,
    styles: [
        { index: 0, trainsSkills: ['Ranged'] },
        { index: 1, trainsSkills: ['Ranged'] },
        { index: 2, trainsSkills: ['Ranged', 'Defence'] },
    ],
});

test('a bow keeps Rapid while Ranged is open, and takes Longrange when only Defence is open', () => {
    expect(openBoardStyle(bow(1), levels({ Attack: 99, Strength: 99, Defence: 99, Ranged: 80 }))).toBeUndefined();
    expect(openBoardStyle(bow(1), levels({ Attack: 99, Strength: 99, Defence: 70, Ranged: 99 }))).toBe(2);
    expect(openBoardStyle(bow(1), levels({ Attack: 99, Strength: 99, Defence: 99, Ranged: 99 }))).toBeUndefined();
});

const typedBow = (currentStyle: number) => ({
    known: true,
    currentStyle,
    styles: [
        { index: 0, trainsSkills: ['Ranged'], type: 'Accurate' },
        { index: 1, trainsSkills: ['Ranged'], type: 'Rapid' },
        { index: 2, trainsSkills: ['Ranged', 'Defence'], type: 'Longrange' },
    ],
});

test('a bow on Accurate takes Rapid while Ranged is open: one tick less a shot for the same XP', () => {
    const rangedOpen = levels({ Attack: 99, Strength: 99, Defence: 99, Ranged: 90 });
    expect(openBoardStyle(typedBow(0), rangedOpen)).toBe(1);
    expect(openBoardStyle(typedBow(1), rangedOpen)).toBeUndefined();
    // Longrange also trains the open Defence board, so it stays; no Rapid trains Ranged and Defence.
    expect(openBoardStyle(typedBow(2), levels({ Attack: 99, Strength: 99, Defence: 70, Ranged: 90 }))).toBeUndefined();
    // A sword tab has no Rapid style: Accurate stays.
    expect(openBoardStyle({ ...sword(0), styles: sword(0).styles.map((s) => ({ ...s, type: 'Accurate' })) }, levels({ Attack: 90 }))).toBeUndefined();
});

test('openBoardFocus: melee while a melee board is open, whatever kit is held', () => {
    expect(openBoardFocus(levels({ Attack: 99, Strength: 99, Defence: 98, Ranged: 60, Magic: 60 }), { ranged: true, magic: true })).toBe('melee');
});

test('openBoardFocus: with every melee board complete, the open board with the less XP among the held kits', () => {
    const lv = levels({ Attack: 99, Strength: 99, Defence: 99, Ranged: 90, Magic: 80 });
    expect(openBoardFocus(lv, { ranged: true, magic: true })).toBe('magic');
    expect(openBoardFocus(lv, { ranged: true, magic: false })).toBe('ranged');
    expect(openBoardFocus(lv, { ranged: false, magic: true })).toBe('magic');
    const xp = (s: string) => ({ Ranged: 400_000, Magic: 600_000 } as Record<string, number>)[s];
    expect(openBoardFocus(lv, { ranged: true, magic: true }, xp)).toBe('ranged');
});

test('openBoardFocus: a closed board or no kit falls back to melee', () => {
    expect(openBoardFocus(levels({ Attack: 99, Strength: 99, Defence: 99, Ranged: 99, Magic: 80 }), { ranged: true })).toBe('melee');
    expect(openBoardFocus(levels({ Attack: 99, Strength: 99, Defence: 99, Ranged: 50, Magic: 50 }), {})).toBe('melee');
    expect(openBoardFocus(levels({ Attack: 99, Strength: 99, Defence: 99, Ranged: 99, Magic: 99 }), { ranged: true, magic: true })).toBe('melee');
});

test('REWARDED_LATER leaves a skill to a later quest reward, so the fight trains the lowest other board', async () => {
    const sent: number[] = [];
    const sdk = {
        getState: () => ({ combatStyle: { known: true, currentStyle: 0, styles: [{ index: 0, trainsSkills: ['Attack'] }, { index: 1, trainsSkills: ['Strength'] }, { index: 3, trainsSkills: ['Defence'] }] } }),
        getSkill: (name: string) => ({ baseLevel: name === 'Attack' ? 98 : name === 'Strength' ? 83 : 1 }),
        sendSetCombatStyle: async (style: number) => { sent.push(style); },
    };
    expect(await applyOpenBoardStyle(sdk, 'test', 'keep-open', {})).toBeUndefined();
    expect(await applyOpenBoardStyle(sdk, 'test', 'keep-open', { REWARDED_LATER: 'Attack' })).toBe(3);
    expect(sent).toEqual([3]);
});
